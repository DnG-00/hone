//! Listing, reading and watching the stats folder.

use notify_debouncer_mini::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{DebounceEventResult, Debouncer, new_debouncer};
use serde::Serialize;
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// Event sent to the frontend with the names of new or changed stats files.
pub const CHANGED_EVENT: &str = "stats-files-changed";

/// Cheap filter; the frontend parser does the full filename check. A plain file
/// name only: no folders, and no drive (on Windows "D:x Stats.csv" would join as
/// a path on drive D, outside the stats folder).
pub fn is_stats_file(name: &str) -> bool {
    name.ends_with(" Stats.csv") && !name.contains(['/', '\\', ':'])
}

/// Largest stats file read (bytes). Real ones are a few KB to a few hundred.
pub const MAX_FILE_BYTES: u64 = 4 << 20;

/// Where KovaaK's keeps them, for error messages.
const USUAL: &str = r"...\steamapps\common\FPSAimTrainer\FPSAimTrainer\stats";

/// Whether `dir` is KovaaK's stats folder: a folder holding stats files, or the
/// `FPSAimTrainer\stats` folder of an install with no runs yet. Hone only uses a
/// folder that passes, so nothing else is listed, read or watched.
pub fn check_dir(dir: &Path) -> Result<(), String> {
    if !dir.is_absolute() || !dir.is_dir() {
        return Err(format!("{} isn't a folder.", dir.display()));
    }
    let named = |p: Option<&Path>, n: &str| p.and_then(|p| p.file_name()).is_some_and(|f| f.eq_ignore_ascii_case(n));
    if named(Some(dir), "stats") && named(dir.parent(), "FPSAimTrainer") {
        return Ok(());
    }
    let has_stats = std::fs::read_dir(dir)
        .map_err(|e| format!("Can't read {}: {e}", dir.display()))?
        .flatten()
        .any(|e| e.file_type().is_ok_and(|t| t.is_file()) && e.file_name().to_str().is_some_and(is_stats_file));
    if has_stats {
        Ok(())
    } else {
        Err(format!("This isn't KovaaK's stats folder: it has no \"... Stats.csv\" files. It's usually {USUAL}."))
    }
}

pub fn list(dir: &Path) -> std::io::Result<Vec<String>> {
    let mut names = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        if !entry.file_type()?.is_file() {
            continue;
        }
        if let Some(name) = entry.file_name().to_str() {
            if is_stats_file(name) {
                names.push(name.to_owned());
            }
        }
    }
    Ok(names)
}

#[derive(Serialize)]
pub struct StatsFile {
    pub name: String,
    pub text: Option<String>,
    pub error: Option<String>,
}

/// Read the named files from `dir`. Names must be plain stats filenames,
/// so a caller cannot use this to read anything else on disk.
pub fn read(dir: &Path, names: Vec<String>) -> Vec<StatsFile> {
    names
        .into_iter()
        .map(|name| {
            if !is_stats_file(&name) {
                return StatsFile { name, text: None, error: Some("not a stats file".into()) };
            }
            // A plain file (not a link to somewhere else) of a stats file's size.
            let path = dir.join(&name);
            match std::fs::symlink_metadata(&path) {
                Ok(m) if !m.is_file() => return StatsFile { name, text: None, error: Some("not a stats file".into()) },
                Ok(m) if m.len() > MAX_FILE_BYTES => return StatsFile { name, text: None, error: Some("too large for a stats file".into()) },
                Err(e) => return StatsFile { name, text: None, error: Some(e.to_string()) },
                _ => {}
            }
            match std::fs::read(&path) {
                Ok(bytes) => StatsFile { text: Some(decode(&bytes)), name, error: None },
                Err(e) => StatsFile { name, text: None, error: Some(e.to_string()) },
            }
        })
        .collect()
}

/// Decode a stats file. Unreal Engine may write UTF-8 or UTF-16, so detect the
/// encoding from the BOM or the byte pattern. Invalid sequences are replaced.
pub fn decode(bytes: &[u8]) -> String {
    let utf16 = |b: &[u8], le: bool| {
        let units = b.chunks_exact(2).map(|c| if le { u16::from_le_bytes([c[0], c[1]]) } else { u16::from_be_bytes([c[0], c[1]]) });
        char::decode_utf16(units).map(|r| r.unwrap_or(char::REPLACEMENT_CHARACTER)).collect::<String>()
    };
    match bytes {
        [0xff, 0xfe, rest @ ..] => return utf16(rest, true),
        [0xfe, 0xff, rest @ ..] => return utf16(rest, false),
        [0xef, 0xbb, 0xbf, rest @ ..] => return String::from_utf8_lossy(rest).into_owned(),
        _ => {}
    }
    // No BOM: ASCII text in UTF-16 has a zero in every other byte.
    let sample = &bytes[..bytes.len().min(200)];
    let zeros_at = |parity: usize| sample.iter().enumerate().filter(|(i, b)| i % 2 == parity && **b == 0).count();
    if zeros_at(1) > sample.len() / 4 {
        utf16(bytes, true)
    } else if zeros_at(0) > sample.len() / 4 {
        utf16(bytes, false)
    } else {
        String::from_utf8_lossy(bytes).into_owned()
    }
}

/// Watch `dir` and emit [`CHANGED_EVENT`] once writes have settled.
pub fn watch(app: AppHandle, dir: &Path) -> notify_debouncer_mini::notify::Result<Debouncer<RecommendedWatcher>> {
    let mut debouncer = new_debouncer(Duration::from_millis(1500), move |res: DebounceEventResult| {
        let Ok(events) = res else { return };
        let mut names: Vec<String> = events
            .iter()
            .filter(|e| e.path.is_file())
            .filter_map(|e| e.path.file_name()?.to_str().map(str::to_owned))
            .filter(|n| is_stats_file(n))
            .collect();
        names.sort();
        names.dedup();
        if !names.is_empty() {
            let _ = app.emit(CHANGED_EVENT, names);
        }
    })?;
    debouncer.watcher().watch(dir, RecursiveMode::NonRecursive)?;
    Ok(debouncer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_stats_files() {
        assert!(is_stats_file("A - Challenge - 2026.01.02-03.04.05 Stats.csv"));
        assert!(!is_stats_file("notes.txt"));
        assert!(!is_stats_file("../x Stats.csv"));
        assert!(!is_stats_file("..\\x Stats.csv"));
        assert!(!is_stats_file("D:x Stats.csv"));
    }

    #[test]
    fn accepts_only_stats_folders() {
        let root = std::env::temp_dir().join(format!("hone-statsdir-{}", std::process::id()));
        let other = root.join("Documents");
        let fresh = root.join("FPSAimTrainer").join("stats");
        std::fs::create_dir_all(&other).unwrap();
        std::fs::create_dir_all(&fresh).unwrap();
        std::fs::write(other.join("notes.txt"), b"x").unwrap();
        assert!(check_dir(&other).is_err());
        assert!(check_dir(&root.join("missing")).is_err());
        assert!(check_dir(Path::new("relative")).is_err());
        // A new install's empty stats folder, and any folder with stats files.
        assert!(check_dir(&fresh).is_ok());
        std::fs::write(other.join("A - Challenge - 2026.01.02-03.04.05 Stats.csv"), b"x").unwrap();
        assert!(check_dir(&other).is_ok());
        // Too large to be a stats file.
        let big = "B - Challenge - 2026.01.02-03.04.05 Stats.csv";
        std::fs::write(other.join(big), vec![b'x'; MAX_FILE_BYTES as usize + 1]).unwrap();
        assert_eq!(read(&other, vec![big.into()])[0].error.as_deref(), Some("too large for a stats file"));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn decodes_utf8_and_utf16() {
        let text = "Score:,7740.0\r\nScenario:,Ünïcode";
        let le: Vec<u8> = text.encode_utf16().flat_map(u16::to_le_bytes).collect();
        let be: Vec<u8> = text.encode_utf16().flat_map(u16::to_be_bytes).collect();
        assert_eq!(decode(text.as_bytes()), text);
        assert_eq!(decode(&[[0xef, 0xbb, 0xbf].as_slice(), text.as_bytes()].concat()), text);
        assert_eq!(decode(&[[0xff, 0xfe].as_slice(), &le].concat()), text);
        assert_eq!(decode(&[[0xfe, 0xff].as_slice(), &be].concat()), text);
        assert_eq!(decode(&le), text);
    }

    #[test]
    fn read_rejects_other_files() {
        let out = read(Path::new("."), vec!["Cargo.toml".into()]);
        assert!(out[0].text.is_none());
    }
}
