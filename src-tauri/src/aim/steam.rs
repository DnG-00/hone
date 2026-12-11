//! Video for aim recordings from Steam Game Recording (background recording).
//!
//! Steam keeps a rolling buffer of the game as MPEG-DASH: per session a folder
//! `gamerecordings/video/bg_<appid>_<date>_<time>/` with `init-stream<N>.m4s` and
//! `chunk-stream<N>-<number>.m4s` (fragmented MP4). None of this is documented, so
//! everything here is defensive: anything unexpected means "no video".
//!
//! For a recording, the chunks covering it are copied into one MP4 (video only,
//! timestamps moved to start at 0) in Hone's own folder, because Steam deletes old
//! footage. Wall-clock time comes from the chunk files' modified times: a chunk is
//! finished being written right when its last frame was captured, so
//! `mtime − media end` is the same for every chunk, give or take write jitter; the
//! median over all chunks is used.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

// ---- MP4 boxes --------------------------------------------------------------

/// Boxes in `b[start..end]` as (type, offset, size).
fn boxes(b: &[u8], start: usize, end: usize) -> Vec<([u8; 4], usize, usize)> {
    let mut out = Vec::new();
    let mut o = start;
    while o + 8 <= end {
        let mut size = u32::from_be_bytes(b[o..o + 4].try_into().unwrap()) as usize;
        let ty: [u8; 4] = b[o + 4..o + 8].try_into().unwrap();
        if size == 1 && o + 16 <= end {
            size = u64::from_be_bytes(b[o + 8..o + 16].try_into().unwrap()) as usize;
        } else if size == 0 {
            size = end - o;
        }
        if size < 8 || o + size > end {
            break;
        }
        out.push((ty, o, size));
        o += size;
    }
    out
}

/// The first box with this path of types, as (offset, size).
fn find(b: &[u8], path: &[&[u8; 4]]) -> Option<(usize, usize)> {
    let (mut start, mut end) = (0, b.len());
    let mut found = None;
    for ty in path {
        let (_, o, s) = boxes(b, start, end).into_iter().find(|(t, _, _)| t == *ty)?;
        found = Some((o, s));
        start = o + 8;
        end = o + s;
    }
    found
}

fn be_u32(b: &[u8], o: usize) -> Option<u64> {
    Some(u32::from_be_bytes(b.get(o..o + 4)?.try_into().ok()?) as u64)
}

fn be_u64(b: &[u8], o: usize) -> Option<u64> {
    Some(u64::from_be_bytes(b.get(o..o + 8)?.try_into().ok()?))
}

/// What the init segment says about the track.
#[derive(Debug, Clone, PartialEq)]
pub struct Track {
    pub video: bool,
    /// Media time units per second.
    pub timescale: u64,
    /// Media time shown at presentation time 0 (edit list), in timescale units.
    pub shift: i64,
}

pub fn parse_init(b: &[u8]) -> Option<Track> {
    let (h, _) = find(b, &[b"moov", b"trak", b"mdia", b"hdlr"])?;
    let video = b.get(h + 16..h + 20)? == b"vide";
    let (m, _) = find(b, &[b"moov", b"trak", b"mdia", b"mdhd"])?;
    let timescale = if b[m + 8] == 1 { be_u32(b, m + 28)? } else { be_u32(b, m + 20)? };
    let shift = match find(b, &[b"moov", b"trak", b"edts", b"elst"]) {
        Some((e, _)) if be_u32(b, e + 12)? > 0 => {
            if b[e + 8] == 1 { be_u64(b, e + 24)? as i64 } else { be_u32(b, e + 20)? as u32 as i32 as i64 }
        }
        _ => 0,
    };
    // An empty edit (media time −1) only delays the start: treat as no shift.
    Some(Track { video, timescale: timescale.max(1), shift: shift.max(0) })
}

/// Decode time of the first fragment in a chunk (`moof/traf/tfdt`).
pub fn chunk_start(b: &[u8]) -> Option<u64> {
    let (t, _) = find(b, &[b"moof", b"traf", b"tfdt"])?;
    if b[t + 8] == 1 { be_u64(b, t + 12) } else { be_u32(b, t + 12) }
}

/// A chunk with its fragments' decode times moved back by `base`, and the boxes
/// that only make sense in separate files (`styp`, `sidx`) left out.
pub fn rebase_chunk(b: &[u8], base: u64) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(b.len());
    for (ty, o, s) in boxes(b, 0, b.len()) {
        match &ty {
            b"styp" | b"sidx" | b"prft" => {}
            b"moof" => {
                let start = out.len();
                out.extend_from_slice(&b[o..o + s]);
                let m = &mut out[start..];
                for (t, to, ts) in boxes(m, 8, s) {
                    if &t != b"traf" {
                        continue;
                    }
                    for (t2, fo, _) in boxes(m, to + 8, to + ts) {
                        if &t2 != b"tfdt" {
                            continue;
                        }
                        if m[fo + 8] == 1 {
                            let v = be_u64(m, fo + 12)?.checked_sub(base)?;
                            m[fo + 12..fo + 20].copy_from_slice(&v.to_be_bytes());
                        } else {
                            let v = be_u32(m, fo + 12)?.checked_sub(base)?;
                            m[fo + 12..fo + 16].copy_from_slice(&(v as u32).to_be_bytes());
                        }
                    }
                }
            }
            _ => out.extend_from_slice(&b[o..o + s]),
        }
    }
    Some(out)
}

/// The init segment without the fragment duration (`mvex/mehd`, which describes the
/// whole session, not the clip). The box is turned into `free` so no sizes change.
pub fn clean_init(b: &[u8]) -> Vec<u8> {
    let mut out = b.to_vec();
    if let Some((o, _)) = find(b, &[b"moov", b"mvex", b"mehd"]) {
        out[o + 4..o + 8].copy_from_slice(b"free");
    }
    out
}

// ---- Remux ------------------------------------------------------------------------
//
// Steam's footage is fragmented MP4, made for streaming: a `moov` with empty tables,
// then a `moof`+`mdat` per frame. A player opening a saved clip had to read the whole
// file to find its frames (WebView2: about 6 s for 180 MB). A `sidx` index made it
// open fast, but then WebView2 played any part it had already played once at under
// half the frames: every loop of an evidence clip, every scrub back. So a clip is
// saved as a regular MP4 instead: the same frames, untouched, in one `mdat`, with
// the `moov`'s tables listing every frame's place, length, timing and key frames.
// Players open it from the `moov` alone and seek straight to any frame. Nothing is
// re-encoded.

/// One frame of a fragmented clip.
struct Sample {
    pos: usize,
    size: usize,
    duration: u32,
    /// Composition (display) time minus decode time.
    cto: i64,
    /// A key frame: decoding can start here.
    key: bool,
}

/// Reads big-endian numbers one after another.
struct Reader<'a> {
    b: &'a [u8],
    p: usize,
}

impl Reader<'_> {
    fn u32(&mut self) -> Option<u32> {
        let v = be_u32(self.b, self.p)? as u32;
        self.p += 4;
        Some(v)
    }
    fn u64(&mut self) -> Option<u64> {
        let v = be_u64(self.b, self.p)?;
        self.p += 8;
        Some(v)
    }
    /// The next u32 if the flag says it's there.
    fn opt(&mut self, there: bool) -> Option<Option<u32>> {
        if there { self.u32().map(Some) } else { Some(None) }
    }
}

/// Defaults for every fragment (`moov/mvex/trex`): duration, size, flags.
type Defaults = (Option<u32>, Option<u32>, Option<u32>);

fn trex_defaults(b: &[u8]) -> Defaults {
    match find(b, &[b"moov", b"mvex", b"trex"]) {
        Some((t, _)) => (be_u32(b, t + 20).map(|v| v as u32), be_u32(b, t + 24).map(|v| v as u32), be_u32(b, t + 28).map(|v| v as u32)),
        None => (None, None, None),
    }
}

/// Adds the frames of the `moof` at `o` (one track). Its `tfhd` says where its data
/// starts and overrides the defaults; each `trun` lists frames with what differs.
fn moof_samples(b: &[u8], o: usize, s: usize, defaults: Defaults, out: &mut Vec<Sample>) -> Option<()> {
    let trafs: Vec<_> = boxes(b, o + 8, o + s).into_iter().filter(|(t, _, _)| t == b"traf").collect();
    let [(_, to, ts)] = trafs[..] else { return None };
    let (mut dur, mut size, mut flags) = defaults;
    // Without a base offset, data is counted from the start of the moof.
    let mut base = o;
    let mut next = None;
    for (t, bo, _) in boxes(b, to + 8, to + ts) {
        let version = b[bo + 8];
        let f = be_u32(b, bo + 8)? as u32 & 0xff_ffff;
        let mut r = Reader { b, p: bo + 12 };
        match &t {
            b"tfhd" => {
                r.u32()?; // track
                if f & 1 != 0 {
                    base = usize::try_from(r.u64()?).ok()?;
                }
                r.opt(f & 2 != 0)?; // sample description index
                dur = r.opt(f & 8 != 0)?.or(dur);
                size = r.opt(f & 0x10 != 0)?.or(size);
                flags = r.opt(f & 0x20 != 0)?.or(flags);
            }
            b"trun" => {
                let count = r.u32()? as usize;
                let offset = r.opt(f & 1 != 0)?;
                let first = r.opt(f & 4 != 0)?;
                // At the offset from the base, or straight after the previous run.
                let mut pos = match offset {
                    Some(d) => base.checked_add_signed(d as i32 as isize)?,
                    None => next.unwrap_or(base),
                };
                for k in 0..count {
                    let duration = r.opt(f & 0x100 != 0)?.or(dur)?;
                    let size = r.opt(f & 0x200 != 0)?.or(size)? as usize;
                    let fl = r.opt(f & 0x400 != 0)?.or(if k == 0 { first } else { None }).or(flags).unwrap_or(0);
                    let cto = match r.opt(f & 0x800 != 0)? {
                        Some(c) if version == 1 => c as i32 as i64,
                        Some(c) => c as i64,
                        None => 0,
                    };
                    if pos.checked_add(size)? > b.len() {
                        return None;
                    }
                    out.push(Sample { pos, size, duration, cto, key: fl & 0x0001_0000 == 0 });
                    pos += size;
                }
                next = Some(pos);
            }
            _ => {}
        }
    }
    Some(())
}

/// A box from its type and contents.
fn mk(ty: &[u8], body: &[u8]) -> Vec<u8> {
    let mut v = Vec::with_capacity(8 + body.len());
    v.extend_from_slice(&((8 + body.len()) as u32).to_be_bytes());
    v.extend_from_slice(ty);
    v.extend_from_slice(body);
    v
}

/// A table box (version 0 or 1, no flags) of entries of u32 fields.
fn table(ty: &[u8; 4], version: u8, head: &[u32], entries: impl IntoIterator<Item = u32>) -> Vec<u8> {
    let mut body = vec![version, 0, 0, 0];
    for v in head.iter().copied().chain(entries) {
        body.extend_from_slice(&v.to_be_bytes());
    }
    mk(ty, &body)
}

/// Runs of equal values: (count, value).
fn runs<T: PartialEq + Copy>(v: impl Iterator<Item = T>) -> Vec<(u32, T)> {
    let mut out: Vec<(u32, T)> = Vec::new();
    for x in v {
        match out.last_mut() {
            Some((n, y)) if *y == x => *n += 1,
            _ => out.push((1, x)),
        }
    }
    out
}

/// The sample tables for these frames, stored one after another from `data_at`.
fn sample_tables(samples: &[Sample], data_at: u64) -> Vec<u8> {
    let n = samples.len() as u32;
    let mut out = Vec::new();
    let stts = runs(samples.iter().map(|s| s.duration));
    out.extend(table(b"stts", 0, &[stts.len() as u32], stts.iter().flat_map(|&(c, d)| [c, d])));
    if samples.iter().any(|s| s.cto != 0) {
        let ctts = runs(samples.iter().map(|s| s.cto));
        let version = u8::from(samples.iter().any(|s| s.cto < 0));
        out.extend(table(b"ctts", version, &[ctts.len() as u32], ctts.iter().flat_map(|&(c, o)| [c, o as u32])));
    }
    out.extend(table(b"stsc", 0, &[1], [1, n, 1])); // one chunk holding every frame
    out.extend(table(b"stsz", 0, &[0, n], samples.iter().map(|s| s.size as u32)));
    out.extend(table(b"co64", 0, &[1], [(data_at >> 32) as u32, data_at as u32]));
    if samples.iter().any(|s| !s.key) {
        let keys: Vec<u32> = (1..=n).filter(|&k| samples[k as usize - 1].key).collect();
        out.extend(table(b"stss", 0, &[keys.len() as u32], keys));
    }
    out
}

/// A child box's replacement (empty drops it), or None to keep it.
type Edit<'a> = &'a dyn Fn(&[u8; 4], &[u8]) -> Option<Vec<u8>>;

/// The container box at `o` rebuilt from its children: `edit` gives a child's
/// replacement (empty drops it); other containers on the way down are rebuilt the
/// same way, and anything else is copied.
fn rebuild(b: &[u8], o: usize, s: usize, edit: Edit) -> Vec<u8> {
    let mut body = Vec::with_capacity(s);
    for (t, co, cs) in boxes(b, o + 8, o + s) {
        if let Some(r) = edit(&t, &b[co..co + cs]) {
            body.extend(r);
        } else if matches!(&t, b"trak" | b"edts" | b"mdia" | b"minf" | b"stbl") {
            body.extend(rebuild(b, co, cs, edit));
        } else {
            body.extend_from_slice(&b[co..co + cs]);
        }
    }
    mk(&b[o + 4..o + 8], &body)
}

/// A copy of a full box with the duration (32-bit at `at32` in version 0, 64-bit at
/// `at64` in version 1) set to `d`.
fn with_duration(bx: &[u8], at32: usize, at64: usize, d: u64) -> Vec<u8> {
    let mut v = bx.to_vec();
    if v[8] == 1 {
        v[at64..at64 + 8].copy_from_slice(&d.to_be_bytes());
    } else {
        v[at32..at32 + 4].copy_from_slice(&(d as u32).to_be_bytes());
    }
    v
}

/// A fragmented clip (one track) as a regular MP4: `ftyp`, the `moov` with every
/// frame in its tables, and one `mdat` with the frames in the same order. Presents
/// the same frames at the same times. None if it isn't a complete fragmented clip.
pub fn progressive(b: &[u8]) -> Option<Vec<u8>> {
    let top = boxes(b, 0, b.len());
    if top.last().map(|&(_, o, s)| o + s) != Some(b.len()) {
        return None;
    }
    let &(_, mo, ms) = top.iter().find(|(t, _, _)| t == b"moov")?;
    if boxes(b, mo + 8, mo + ms).iter().filter(|(t, _, _)| t == b"trak").count() != 1 {
        return None;
    }
    let defaults = trex_defaults(b);
    let mut samples = Vec::new();
    for &(t, o, s) in &top {
        match &t {
            b"moof" => moof_samples(b, o, s, defaults, &mut samples)?,
            b"ftyp" | b"moov" | b"mdat" | b"free" | b"skip" | b"sidx" | b"styp" | b"prft" => {}
            _ => return None,
        }
    }
    if samples.is_empty() {
        return None;
    }

    // Durations: the track's in its own units; the movie's (and the edit's) in the
    // movie's, from where the edit list starts showing it.
    let track = parse_init(b)?;
    let media: u64 = samples.iter().map(|s| s.duration as u64).sum();
    let (h, _) = find(b, &[b"moov", b"mvhd"])?;
    let movie_scale = be_u32(b, if b[h + 8] == 1 { h + 28 } else { h + 20 })?.max(1);
    let shown = media.saturating_sub(track.shift as u64);
    let movie = u64::try_from((shown as u128 * movie_scale as u128).div_ceil(track.timescale as u128)).ok()?;
    if media > u32::MAX as u64 || movie > u32::MAX as u64 {
        return None; // over an hour at Steam's time scale: kept as it was
    }

    let payload: u64 = samples.iter().map(|s| s.size as u64).sum();
    let large = payload + 8 > u32::MAX as u64;
    let ftyp = mk(b"ftyp", b"isom\0\0\x02\0isomiso6mp41");
    let moov = |data_at: u64| {
        rebuild(b, mo, ms, &|t, bx| match t {
            b"mvex" | b"ctts" | b"stss" | b"stsc" | b"stsz" | b"stco" | b"co64" => Some(Vec::new()),
            b"stts" => Some(sample_tables(&samples, data_at)),
            b"mvhd" => Some(with_duration(bx, 24, 32, movie)),
            b"tkhd" => Some(with_duration(bx, 28, 36, movie)),
            b"mdhd" => Some(with_duration(bx, 24, 32, media)),
            // One edit: it now lasts as long as the frames it shows.
            b"elst" if be_u32(bx, 12) == Some(1) => Some(with_duration(bx, 16, 16, movie)),
            _ => None,
        })
    };
    // The tables' size doesn't depend on where the frames start.
    let data_at = (ftyp.len() + moov(0).len() + if large { 16 } else { 8 }) as u64;
    let mut out = Vec::with_capacity((data_at + payload) as usize);
    out.extend(ftyp);
    out.extend(moov(data_at));
    if large {
        out.extend_from_slice(&1u32.to_be_bytes());
        out.extend_from_slice(b"mdat");
        out.extend_from_slice(&(payload + 16).to_be_bytes());
    } else {
        out.extend_from_slice(&((payload + 8) as u32).to_be_bytes());
        out.extend_from_slice(b"mdat");
    }
    for s in &samples {
        out.extend_from_slice(&b[s.pos..s.pos + s.size]);
    }
    Some(out)
}

/// Whether the file at `path` is still fragmented: a `moof` (or the `sidx` earlier
/// versions added) comes before any `mdat`. Reads only box headers.
fn is_fragmented(path: &Path) -> bool {
    use std::io::{Read, Seek, SeekFrom};
    let Ok(mut f) = fs::File::open(path) else { return false };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let mut o = 0u64;
    let mut h = [0u8; 16];
    while o + 16 <= len {
        if f.seek(SeekFrom::Start(o)).is_err() || f.read_exact(&mut h).is_err() {
            return false;
        }
        match &h[4..8] {
            b"moof" | b"sidx" => return true,
            b"mdat" => return false,
            _ => {}
        }
        let size = match u32::from_be_bytes(h[..4].try_into().unwrap()) {
            1 => u64::from_be_bytes(h[8..16].try_into().unwrap()),
            s => s as u64,
        };
        if size < 8 {
            return false;
        }
        o += size;
    }
    false
}

/// Rewrite a clip saved fragmented (by earlier versions) as a regular MP4.
/// Ok(false) if it is one already, or can't be. Written beside it and renamed over
/// it, so a failure leaves it as it was.
pub fn remux_file(path: &Path) -> Result<bool, String> {
    if !is_fragmented(path) {
        return Ok(false);
    }
    let b = fs::read(path).map_err(|e| e.to_string())?;
    let Some(out) = progressive(&b) else { return Ok(false) };
    let tmp = path.with_extension("remux.part");
    fs::write(&tmp, &out).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })?;
    Ok(true)
}

// ---- Sessions -----------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct Chunk {
    pub path: PathBuf,
    /// Decode time of its first frame, ms (media clock).
    pub media_ms: f64,
    /// File modified time, epoch ms.
    pub mtime: f64,
}

#[derive(Debug, Clone)]
pub struct Session {
    pub init: PathBuf,
    pub track: Track,
    /// Ordered by media time.
    pub chunks: Vec<Chunk>,
    /// Epoch ms minus media ms (`None` with fewer than two chunks).
    pub offset: Option<f64>,
}

fn mtime_ms(p: &Path) -> Option<f64> {
    let m = fs::metadata(p).ok()?.modified().ok()?;
    Some(m.duration_since(UNIX_EPOCH).ok()?.as_secs_f64() * 1000.0)
}

/// Reads only the start of a chunk: enough for the first `moof`.
fn read_head(p: &Path) -> Option<Vec<u8>> {
    use std::io::Read;
    let mut f = fs::File::open(p).ok()?;
    let mut buf = vec![0; 64 * 1024];
    let n = f.read(&mut buf).ok()?;
    buf.truncate(n);
    Some(buf)
}

fn median(mut v: Vec<f64>) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(f64::total_cmp);
    let n = v.len();
    Some(if n % 2 == 1 { v[n / 2] } else { (v[n / 2 - 1] + v[n / 2]) / 2.0 })
}

/// Reads one `bg_*` folder: the video stream and its chunks.
pub fn read_session(dir: &Path) -> Option<Session> {
    let names: Vec<String> = fs::read_dir(dir).ok()?.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    for name in names.iter().filter(|n| n.starts_with("init-stream") && n.ends_with(".m4s")) {
        let id = &name["init-stream".len()..name.len() - 4];
        let init = dir.join(name);
        let Some(track) = fs::read(&init).ok().and_then(|b| parse_init(&b)) else { continue };
        if !track.video {
            continue;
        }
        let prefix = format!("chunk-stream{id}-");
        let mut chunks: Vec<Chunk> = names
            .iter()
            .filter(|n| n.starts_with(&prefix) && n.ends_with(".m4s"))
            .filter_map(|n| {
                let path = dir.join(n);
                let media = chunk_start(&read_head(&path)?)?;
                Some(Chunk { media_ms: media as f64 * 1000.0 / track.timescale as f64, mtime: mtime_ms(&path)?, path })
            })
            .collect();
        chunks.sort_by(|a, b| a.media_ms.total_cmp(&b.media_ms));
        // Chunk n is written when chunk n+1's first frame is about to be captured.
        let offset = median(chunks.windows(2).map(|w| w[0].mtime - w[1].media_ms).collect());
        return Some(Session { init, track, chunks, offset });
    }
    None
}

/// The `bg_*` session folders under a `gamerecordings` folder.
pub fn session_dirs(root: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(root.join("video")) else { return Vec::new() };
    let mut out: Vec<PathBuf> = entries
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("bg_") && e.path().is_dir())
        .map(|e| e.path())
        .collect();
    out.sort();
    out
}

/// A folder the user picked: the `gamerecordings` folder itself or a folder holding one.
pub fn resolve_root(dir: &Path) -> Option<PathBuf> {
    if dir.join("video").is_dir() && dir.file_name().is_some_and(|n| n.eq_ignore_ascii_case("gamerecordings")) {
        return Some(dir.to_path_buf());
    }
    let inner = dir.join("gamerecordings");
    if inner.is_dir() {
        return Some(inner);
    }
    if dir.join("video").is_dir() { Some(dir.to_path_buf()) } else { None }
}

// ---- Finding Steam ---------------------------------------------------------------

/// Quoted values in Steam's config files whose key mentions recording and that look
/// like folders (the recording folder can be moved in Steam's settings).
pub fn vdf_record_paths(text: &str) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for line in text.lines() {
        let parts: Vec<&str> = line.split('"').collect();
        // `"key"   "value"` → ["", key, ws, value, ""]
        if parts.len() >= 5 && parts[1].to_ascii_lowercase().contains("record") {
            let v = parts[3].replace("\\\\", "\\");
            if v.contains('\\') || v.contains('/') {
                out.push(PathBuf::from(v));
            }
        }
    }
    out
}

/// `gamerecordings` folders found on this computer, most recently used first.
pub fn find_roots() -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    for steam in crate::steam::steam_roots() {
        let mut configs = vec![steam.join("config").join("config.vdf")];
        if let Ok(users) = fs::read_dir(steam.join("userdata")) {
            for u in users.flatten() {
                candidates.push(u.path().join("gamerecordings"));
                configs.push(u.path().join("config").join("localconfig.vdf"));
            }
        }
        for c in configs {
            if let Ok(text) = fs::read_to_string(c) {
                candidates.extend(vdf_record_paths(&text));
            }
        }
    }
    let mut out: Vec<PathBuf> = Vec::new();
    for c in candidates {
        if let Some(r) = resolve_root(&c).filter(|r| !out.contains(r)) {
            out.push(r);
        }
    }
    out.sort_by_cached_key(|r| std::cmp::Reverse(session_dirs(r).iter().filter_map(|d| mtime_ms(d)).fold(0.0, f64::max) as u64));
    out
}

// ---- Clips ------------------------------------------------------------------------

/// Chunks of a session that overlap `[from, to]` (epoch ms), with their wall-clock
/// start. Only finished chunks count: ones followed by another, or the last one once
/// the session has been quiet for `quiet_ms`.
/// (chunk index, wall start, wall end).
type Cover = Vec<(usize, f64, f64)>;

fn covering(s: &Session, from: f64, to: f64, now: f64, quiet_ms: f64) -> Cover {
    let Some(off) = s.offset else { return Vec::new() };
    let n = s.chunks.len();
    let mut out = Vec::new();
    for (i, c) in s.chunks.iter().enumerate() {
        let start = c.media_ms + off;
        let end = if i + 1 < n {
            s.chunks[i + 1].media_ms + off
        } else if now - c.mtime > quiet_ms {
            c.mtime
        } else {
            continue; // still being written
        };
        if end > from && start < to {
            out.push((i, start, end));
        }
    }
    out
}

#[derive(Debug, Clone, PartialEq)]
pub enum Clip {
    /// Written to this path; first frame at `start`, last at `end` (epoch ms).
    Ready { path: PathBuf, start: f64, end: f64, bytes: u64 },
    /// Steam is still writing the footage: try again later.
    Pending,
    /// No footage covers the recording: why, for the user.
    None(Why),
}

/// Copy the footage for `[start, end]` (epoch ms, with 1 s either side) from any of
/// `roots` into `out_dir` as `<first>-<last>.mp4`.
/// Why there is no clip, and what footage there is (epoch ms ranges).
#[derive(Debug, Clone, PartialEq, Default, serde::Serialize)]
pub struct Why {
    pub reason: String,
    pub spans: Vec<(f64, f64)>,
}

fn why(reason: impl Into<String>, spans: Vec<(f64, f64)>) -> Clip {
    Clip::None(Why { reason: reason.into(), spans })
}

/// File names in a folder, for reporting a layout Hone doesn't understand.
fn sample_names(dir: &Path) -> String {
    let mut names: Vec<String> = fs::read_dir(dir).map(|e| e.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect()).unwrap_or_default();
    names.sort();
    let n = names.len();
    names.truncate(6);
    format!("{}{}", names.join(", "), if n > 6 { format!(" … ({n} files)") } else { String::new() })
}

/// How long after a frame is captured Steam has written it to disk (encoding and
/// buffering). Chunk file times are this much later than the frames in them.
/// Measured by lining up a KovaaK's replay by hand; the replay's Sync control
/// corrects what is left.
// Testing automatic video sync: no fixed delay, the measurement should find it.
// pub const CAPTURE_DELAY_MS: f64 = 133.0;
pub const CAPTURE_DELAY_MS: f64 = 0.0;

pub fn make_clip(roots: &[PathBuf], start: f64, end: f64, out_dir: &Path, now: f64) -> Result<Clip, String> {
    const PAD: f64 = 1000.0;
    const QUIET: f64 = 10_000.0;
    let (from, to) = (start - PAD, end + PAD);
    let mut pending = false;
    let mut best: Option<(Session, Cover)> = None;
    let mut spans = Vec::new();
    let mut sessions = 0;
    let mut unreadable: Option<PathBuf> = None;
    if roots.is_empty() {
        return Ok(why("Steam's game recording folder wasn't found. Choose it in Aim settings → Video.", spans));
    }
    for root in roots {
        for dir in session_dirs(root) {
            sessions += 1;
            // Skip folders untouched since well before the recording.
            if mtime_ms(&dir).is_some_and(|m| m < from - 3_600_000.0) {
                continue;
            }
            let Some(s) = read_session(&dir) else {
                unreadable = Some(dir);
                continue;
            };
            if let (Some(o), Some(a), Some(b)) = (s.offset, s.chunks.first(), s.chunks.last()) {
                spans.push((a.media_ms + o, b.mtime));
            } else if unreadable.is_none() && !s.chunks.is_empty() {
                unreadable = Some(s.init.parent().map(Path::to_path_buf).unwrap_or_default());
            }
            let cover = covering(&s, from, to, now, QUIET);
            let last_write = s.chunks.iter().map(|c| c.mtime).fold(0.0, f64::max);
            let reaches_end = cover.last().is_some_and(|&(_, _, e)| e >= end);
            if !reaches_end && now - last_write < QUIET && s.offset.is_some_and(|o| s.chunks.first().is_some_and(|c| c.media_ms + o < end)) {
                pending = true; // the session is still recording this part
            }
            let span = |c: &Cover| c.iter().map(|&(_, a, b)| b.min(end) - a.max(start)).sum::<f64>();
            if !cover.is_empty() && best.as_ref().is_none_or(|(_, bc)| span(&cover) > span(bc)) {
                best = Some((s, cover));
            }
        }
    }
    if pending {
        return Ok(Clip::Pending);
    }
    let Some((s, cover)) = best else {
        let folders = roots.iter().map(|r| r.to_string_lossy().into_owned()).collect::<Vec<_>>().join(", ");
        let reason = if sessions == 0 {
            format!("No Steam recordings in {folders} (no video\\bg_* folders). Is background recording on in Steam?")
        } else if spans.is_empty() {
            match unreadable {
                Some(d) => format!("Hone couldn't read Steam's recording in {} (files: {}).", d.to_string_lossy(), sample_names(&d)),
                None => "Steam has no footage from around the time of this recording.".into(),
            }
        } else {
            "Steam's footage doesn't cover this recording.".into()
        };
        return Ok(why(reason, spans));
    };
    // At least half of the recording must be on video.
    let covered: f64 = cover.iter().map(|&(_, a, b)| (b.min(end) - a.max(start)).max(0.0)).sum();
    if covered < (end - start) * 0.5 {
        return Ok(why("Steam's footage covers less than half of this recording.", spans));
    }

    let init = fs::read(&s.init).map_err(|e| e.to_string())?;
    let mut out = clean_init(&init);
    let base = (s.chunks[cover[0].0].media_ms * s.track.timescale as f64 / 1000.0).round() as u64;
    for &(i, _, _) in &cover {
        let b = fs::read(&s.chunks[i].path).map_err(|e| e.to_string())?;
        out.extend(rebase_chunk(&b, base).ok_or("unexpected chunk layout")?);
    }
    // As fragments, the player reads the whole file before it can play.
    let out = progressive(&out).unwrap_or(out);
    // Presentation time 0 shows media time `shift` (edit list).
    let shift_ms = s.track.shift as f64 * 1000.0 / s.track.timescale as f64;
    let first = (cover[0].1 + shift_ms - CAPTURE_DELAY_MS).round();
    let last = (cover[cover.len() - 1].2 - CAPTURE_DELAY_MS).round();
    fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;
    let path = out_dir.join(format!("{}-{}.mp4", first as u64, last as u64));
    let tmp = out_dir.join(format!("{}.part", first as u64));
    fs::write(&tmp, &out).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(Clip::Ready { path, start: first, end: last, bytes: out.len() as u64 })
}

/// Newest chunk write time under these roots, epoch ms (to tell whether Steam records).
pub fn newest_write(roots: &[PathBuf]) -> Option<f64> {
    let mut newest: Option<f64> = None;
    for root in roots {
        for dir in session_dirs(root) {
            let Ok(entries) = fs::read_dir(&dir) else { continue };
            for e in entries.flatten() {
                if let Some(m) = mtime_ms(&e.path()) {
                    newest = Some(newest.map_or(m, |n: f64| n.max(m)));
                }
            }
        }
    }
    newest
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    const FIXTURE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/steam");

    /// A copy of the fixture whose chunk n (1 s each) was written at `t0 + n·1000 + jitter`.
    fn fixture(t0: f64) -> PathBuf {
        let root = std::env::temp_dir().join(format!("hone-steam-{}-{}", std::process::id(), t0 as u64)).join("gamerecordings");
        let src = Path::new(FIXTURE).join("video/bg_1234_20261204_101500");
        let dst = root.join("video/bg_1234_20261204_101500");
        fs::create_dir_all(&dst).unwrap();
        for e in fs::read_dir(&src).unwrap().flatten() {
            let to = dst.join(e.file_name());
            fs::copy(e.path(), &to).unwrap();
            let name = e.file_name().to_string_lossy().into_owned();
            if let Some(n) = name.strip_prefix("chunk-stream0-").and_then(|s| s.strip_suffix(".m4s")) {
                let n: f64 = n.parse().unwrap();
                let jitter = [12.0, -8.0, 25.0, 3.0, -15.0, 9.0][(n as usize - 1) % 6];
                let t = UNIX_EPOCH + Duration::from_secs_f64((t0 + n * 1000.0 + jitter) / 1000.0);
                fs::File::options().write(true).open(&to).unwrap().set_modified(t).unwrap();
            }
        }
        root
    }

    #[test]
    fn reads_the_video_track_and_chunks() {
        let root = fixture(1_700_000_000_000.0);
        let s = read_session(&session_dirs(&root)[0]).unwrap();
        assert!(s.track.video);
        assert_eq!(s.chunks.len(), 6);
        // Chunks are 1 s apart on the media clock.
        let d: Vec<f64> = s.chunks.windows(2).map(|w| (w[1].media_ms - w[0].media_ms).round()).collect();
        assert!(d.iter().all(|&x| x == 1000.0), "{d:?}");
        // Wall clock of media 0 ≈ t0 (median of jitter is small).
        let off = s.offset.unwrap() + s.chunks[0].media_ms;
        assert!((off - 1_700_000_000_000.0).abs() < 20.0, "{off}");
        fs::remove_dir_all(root.parent().unwrap()).unwrap();
    }

    #[test]
    fn rebases_fragments_to_zero() {
        let dir = Path::new(FIXTURE).join("video/bg_1234_20261204_101500");
        let b = fs::read(dir.join("chunk-stream0-00003.m4s")).unwrap();
        let base = chunk_start(&b).unwrap();
        assert!(base > 0);
        let r = rebase_chunk(&b, base).unwrap();
        assert_eq!(chunk_start(&r), Some(0));
        assert!(find(&r, &[b"styp"]).is_none());
        assert!(rebase_chunk(&b, base + 1).is_none()); // would go negative
    }

    #[test]
    fn clips_the_footage_around_a_recording() {
        let t0 = 1_700_000_100_000.0;
        let root = fixture(t0);
        let out = root.parent().unwrap().join("out");
        let now = t0 + 60_000.0;
        // Recording from 2.2 s to 3.5 s → chunks 1..4 (1.2 s to 4.5 s with padding).
        let clip = make_clip(std::slice::from_ref(&root), t0 + 2200.0, t0 + 3500.0, &out, now).unwrap();
        let Clip::Ready { path, start, end, bytes } = clip else { panic!("{clip:?}") };
        // Chunk 2 (media 1 s) plus the edit-list shift of the B-frame delay (0.2 s
        // here), minus Steam's capture delay (the fixture's files have none).
        assert!((start - (t0 + 1200.0 - CAPTURE_DELAY_MS)).abs() < 30.0, "{}", start - t0);
        assert!(end >= t0 + 4500.0 - CAPTURE_DELAY_MS, "{}", end - t0);
        assert_eq!(fs::metadata(&path).unwrap().len(), bytes);
        let b = fs::read(&path).unwrap();
        assert!(parse_init(&b).unwrap().video);
        // Still shows from the B-frame delay on (0.2 s), which `start` counts in.
        assert_eq!(parse_init(&b).unwrap().shift, parse_init(&fragmented(&root, 1, 4)).unwrap().shift);
        assert!(parse_init(&b).unwrap().shift > 0);
        // Nothing before the footage.
        let Clip::None(w) = make_clip(std::slice::from_ref(&root), t0 - 60_000.0, t0 - 50_000.0, &out, now).unwrap() else { panic!() };
        assert!(w.reason.contains("doesn't cover"));
        // It says what footage there is: media 0 → last chunk written.
        assert!((w.spans[0].0 - t0).abs() < 20.0 && (w.spans[0].1 - (t0 + 6000.0)).abs() < 20.0, "{:?}", w.spans);
        // No folder at all.
        let Clip::None(w) = make_clip(&[], t0, t0 + 1000.0, &out, now).unwrap() else { panic!() };
        assert!(w.reason.contains("wasn't found"));
        fs::remove_dir_all(root.parent().unwrap()).unwrap();
    }

    /// A clip as it was saved before it was remuxed: init plus the chunks covering it.
    fn fragmented(root: &Path, first: usize, last: usize) -> Vec<u8> {
        let s = read_session(&session_dirs(root)[0]).unwrap();
        let mut out = clean_init(&fs::read(&s.init).unwrap());
        let base = (s.chunks[first].media_ms * s.track.timescale as f64 / 1000.0).round() as u64;
        for c in &s.chunks[first..=last] {
            out.extend(rebase_chunk(&fs::read(&c.path).unwrap(), base).unwrap());
        }
        out
    }

    /// The u32 fields of a table box in `moov/trak/mdia/minf/stbl`, after version and flags.
    fn fields(b: &[u8], ty: &[u8; 4]) -> Option<Vec<u32>> {
        let (o, s) = find(b, &[b"moov", b"trak", b"mdia", b"minf", b"stbl", ty])?;
        Some((o + 12..o + s).step_by(4).map(|p| be_u32(b, p).unwrap() as u32).collect())
    }

    #[test]
    fn saves_clips_as_regular_mp4() {
        let t0 = 1_700_000_300_000.0;
        let root = fixture(t0);
        let out = root.parent().unwrap().join("out");
        let Clip::Ready { path, .. } = make_clip(std::slice::from_ref(&root), t0 + 2200.0, t0 + 3500.0, &out, t0 + 60_000.0).unwrap() else { panic!() };
        let b = fs::read(&path).unwrap();
        let top: Vec<[u8; 4]> = boxes(&b, 0, b.len()).into_iter().map(|(t, _, _)| t).collect();
        assert_eq!(top, [*b"ftyp", *b"moov", *b"mdat"]);
        assert!(find(&b, &[b"moov", b"mvex"]).is_none());
        assert!(!is_fragmented(&path));

        // The same frames as the fragments (chunks 1..4), in order, where the tables say.
        let frag = fragmented(&root, 1, 4);
        let mut frames = Vec::new();
        for (t, o, s) in boxes(&frag, 0, frag.len()) {
            if &t == b"moof" {
                moof_samples(&frag, o, s, trex_defaults(&frag), &mut frames).unwrap();
            }
        }
        let n = frames.len();
        assert!(n > 10);
        let stsz = fields(&b, b"stsz").unwrap();
        assert_eq!(stsz[..2], [0, n as u32]);
        let co64 = fields(&b, b"co64").unwrap();
        let mut at = ((co64[1] as u64) << 32 | co64[2] as u64) as usize;
        let (mdat, _) = find(&b, &[b"mdat"]).unwrap();
        assert_eq!(at, mdat + 8);
        for (k, f) in frames.iter().enumerate() {
            assert_eq!(stsz[2 + k] as usize, f.size);
            assert_eq!(&b[at..at + f.size], &frag[f.pos..f.pos + f.size], "frame {k}");
            at += f.size;
        }
        assert_eq!(at, b.len());
        assert_eq!(fields(&b, b"stsc").unwrap(), [1, 1, n as u32, 1]);

        // Their timing: durations adding up to the 4 s of chunks, and display offsets.
        let stts = fields(&b, b"stts").unwrap();
        let durations: Vec<u32> = stts[1..].chunks(2).flat_map(|r| std::iter::repeat_n(r[1], r[0] as usize)).collect();
        assert_eq!(durations, frames.iter().map(|f| f.duration).collect::<Vec<_>>());
        let timescale = parse_init(&b).unwrap().timescale;
        assert_eq!(durations.iter().map(|&d| d as u64).sum::<u64>(), 4 * timescale);
        let (m, _) = find(&b, &[b"moov", b"trak", b"mdia", b"mdhd"]).unwrap();
        assert_eq!(be_u32(&b, m + 24), Some(4 * timescale));
        if let Some(ctts) = fields(&b, b"ctts") {
            let offsets: Vec<i64> = ctts[1..].chunks(2).flat_map(|r| std::iter::repeat_n(r[1] as i32 as i64, r[0] as usize)).collect();
            assert_eq!(offsets, frames.iter().map(|f| f.cto).collect::<Vec<_>>());
        } else {
            assert!(frames.iter().all(|f| f.cto == 0));
        }
        // Key frames: some frames aren't, and the table lists exactly those that are.
        let keys: Vec<u32> = (1..=n as u32).filter(|&k| frames[k as usize - 1].key).collect();
        assert!(!keys.is_empty() && keys.len() < n, "{} key frames of {n}", keys.len());
        assert_eq!(fields(&b, b"stss").unwrap()[1..], keys[..]);
        // The edit list still starts at the same media time, now with the length it shows.
        assert_eq!(parse_init(&b).unwrap().shift, parse_init(&frag).unwrap().shift);

        // Already regular: nothing to do.
        assert!(progressive(&b).is_none());
        assert_eq!(remux_file(&path), Ok(false));
        fs::remove_dir_all(root.parent().unwrap()).unwrap();
    }

    #[test]
    fn remuxes_clips_saved_as_fragments() {
        let t0 = 1_700_000_400_000.0;
        let root = fixture(t0);
        let out = root.parent().unwrap().join("out");
        let Clip::Ready { path, .. } = make_clip(std::slice::from_ref(&root), t0 + 2200.0, t0 + 3500.0, &out, t0 + 60_000.0).unwrap() else { panic!() };
        let saved = fs::read(&path).unwrap();
        let frag = fragmented(&root, 1, 4);
        // As saved before: fragments; and fragments with a mark and an index after the moov.
        let (mo, ms) = find(&frag, &[b"moov"]).unwrap();
        let mut indexed = frag[..mo + ms].to_vec();
        indexed.extend(mk(b"free", b"hone-index-2"));
        indexed.extend(mk(b"sidx", &[0; 32]));
        indexed.extend_from_slice(&frag[mo + ms..]);
        for old in [frag, indexed] {
            fs::write(&path, &old).unwrap();
            assert!(is_fragmented(&path));
            assert_eq!(remux_file(&path), Ok(true));
            assert_eq!(fs::read(&path).unwrap(), saved);
            assert_eq!(remux_file(&path), Ok(false)); // only once
            assert!(!path.with_extension("remux.part").exists());
        }
        fs::remove_dir_all(root.parent().unwrap()).unwrap();
    }

    #[test]
    fn waits_while_steam_is_still_writing() {
        let t0 = 1_700_000_200_000.0;
        let root = fixture(t0);
        let out = root.parent().unwrap().join("out");
        // Just after the last chunk was written; the recording ends after it.
        let now = t0 + 6500.0;
        assert_eq!(make_clip(std::slice::from_ref(&root), t0 + 4000.0, t0 + 8000.0, &out, now).unwrap(), Clip::Pending);
        fs::remove_dir_all(root.parent().unwrap()).unwrap();
    }

    #[test]
    fn finds_folders_named_in_steam_config() {
        let vdf = "\t\"BackgroundRecordPath\"\t\t\"D:\\\\Videos\\\\Steam\"\n\t\"Other\"\t\"C:\\\\x\"\n";
        assert_eq!(vdf_record_paths(vdf), vec![PathBuf::from("D:\\Videos\\Steam")]);
    }
}
