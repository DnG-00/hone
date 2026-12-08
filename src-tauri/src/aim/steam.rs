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
pub const CAPTURE_DELAY_MS: f64 = 133.0;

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
        assert_eq!(chunk_start(&b[find(&b, &[b"moof"]).unwrap().0..]), Some(0));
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
