//! Listing, reading and watching the stats folder.

use notify_debouncer_mini::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{DebounceEventResult, Debouncer, new_debouncer};
use serde::Serialize;
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// Event sent to the frontend with the names of new or changed stats files.
pub const CHANGED_EVENT: &str = "stats-files-changed";

/// Cheap filter; the frontend parser does the full filename check.
pub fn is_stats_file(name: &str) -> bool {
    name.ends_with(" Stats.csv") && !name.contains(['/', '\\'])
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
            // KovaaK's writes UTF-8; fall back to a lossy decode instead of failing.
            match std::fs::read(dir.join(&name)) {
                Ok(bytes) => StatsFile { text: Some(String::from_utf8_lossy(&bytes).into_owned()), name, error: None },
                Err(e) => StatsFile { name, text: None, error: Some(e.to_string()) },
            }
        })
        .collect()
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
    }

    #[test]
    fn read_rejects_other_files() {
        let out = read(Path::new("."), vec!["Cargo.toml".into()]);
        assert!(out[0].text.is_none());
    }
}
