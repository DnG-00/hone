//! Finds the KovaaK's stats folder through the Steam install.
//!
//! Steam root: Windows registry (HKCU\Software\Valve\Steam\SteamPath), else
//! well-known paths. Every Steam library is listed in
//! `<root>/steamapps/libraryfolders.vdf`; KovaaK's can be in any of them.

use std::path::{Path, PathBuf};

const STATS_SUBDIR: [&str; 5] = ["steamapps", "common", "FPSAimTrainer", "FPSAimTrainer", "stats"];

/// Candidate Steam install folders, most likely first.
pub fn steam_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();

    #[cfg(windows)]
    {
        use winreg::RegKey;
        use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
        if let Ok(key) = RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Valve\Steam") {
            if let Ok(p) = key.get_value::<String, _>("SteamPath") {
                roots.push(PathBuf::from(p));
            }
        }
        if let Ok(key) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(r"SOFTWARE\WOW6432Node\Valve\Steam") {
            if let Ok(p) = key.get_value::<String, _>("InstallPath") {
                roots.push(PathBuf::from(p));
            }
        }
        roots.push(PathBuf::from(r"C:\Program Files (x86)\Steam"));
    }

    if let Some(home) = dirs::home_dir() {
        // Linux (native, Flatpak) and macOS.
        roots.push(home.join(".steam/steam"));
        roots.push(home.join(".local/share/Steam"));
        roots.push(home.join(".var/app/com.valvesoftware.Steam/.local/share/Steam"));
        roots.push(home.join("Library/Application Support/Steam"));
    }

    roots
}

/// Extract the `"path"` values from a libraryfolders.vdf file.
pub fn parse_library_folders(vdf: &str) -> Vec<PathBuf> {
    vdf.lines()
        .filter_map(|line| {
            let mut parts = line.split('"').filter(|s| !s.trim().is_empty());
            match (parts.next(), parts.next()) {
                (Some(key), Some(value)) if key.eq_ignore_ascii_case("path") => {
                    Some(PathBuf::from(value.replace("\\\\", "\\")))
                }
                _ => None,
            }
        })
        .collect()
}

/// All Steam library folders reachable from the given roots, deduplicated.
fn library_folders(roots: &[PathBuf]) -> Vec<PathBuf> {
    let mut libs: Vec<PathBuf> = Vec::new();
    let mut push = |p: PathBuf| {
        if !libs.iter().any(|l| same_path(l, &p)) {
            libs.push(p);
        }
    };
    for root in roots {
        if !root.is_dir() {
            continue;
        }
        push(root.clone());
        let vdf = root.join("steamapps").join("libraryfolders.vdf");
        if let Ok(text) = std::fs::read_to_string(vdf) {
            parse_library_folders(&text).into_iter().for_each(&mut push);
        }
    }
    libs
}

fn same_path(a: &Path, b: &Path) -> bool {
    match (a.canonicalize(), b.canonicalize()) {
        (Ok(a), Ok(b)) => a == b,
        _ => a == b,
    }
}

pub fn stats_dir_in(library: &Path) -> PathBuf {
    STATS_SUBDIR.iter().fold(library.to_path_buf(), |p, part| p.join(part))
}

/// The first existing KovaaK's stats folder, if any.
pub fn find_stats_dir() -> Option<PathBuf> {
    library_folders(&steam_roots())
        .iter()
        .map(|lib| stats_dir_in(lib))
        .find(|p| p.is_dir())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_library_paths() {
        let vdf = r#"
"libraryfolders"
{
	"0"
	{
		"path"		"C:\\Program Files (x86)\\Steam"
		"label"		""
		"apps"
		{
			"228980"		"401527890"
		}
	}
	"1"
	{
		"path"		"D:\\SteamLibrary"
	}
}
"#;
        assert_eq!(
            parse_library_folders(vdf),
            vec![PathBuf::from(r"C:\Program Files (x86)\Steam"), PathBuf::from(r"D:\SteamLibrary")]
        );
    }

    #[test]
    fn builds_stats_path() {
        let p = stats_dir_in(Path::new("lib"));
        assert!(p.ends_with("steamapps/common/FPSAimTrainer/FPSAimTrainer/stats"));
    }

    #[test]
    fn finds_stats_dir_through_vdf() {
        let tmp = std::env::temp_dir().join(format!("hone-test-{}", std::process::id()));
        let root = tmp.join("Steam");
        let other = tmp.join("OtherLibrary");
        std::fs::create_dir_all(root.join("steamapps")).unwrap();
        std::fs::create_dir_all(stats_dir_in(&other)).unwrap();
        let vdf = format!("\"libraryfolders\"\n{{\n\t\"1\"\n\t{{\n\t\t\"path\"\t\t\"{}\"\n\t}}\n}}\n",
            other.display().to_string().replace('\\', "\\\\"));
        std::fs::write(root.join("steamapps/libraryfolders.vdf"), vdf).unwrap();

        let found = library_folders(&[root.clone()])
            .iter()
            .map(|l| stats_dir_in(l))
            .find(|p| p.is_dir());
        assert_eq!(found, Some(stats_dir_in(&other)));
        std::fs::remove_dir_all(tmp).unwrap();
    }
}
