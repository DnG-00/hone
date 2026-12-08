//! Names of recording video files (pure, so they are tested on every platform).

/// A finished video file name: `<start>-<end>.mp4` (epoch ms).
pub fn parse_video_name(name: &str) -> Option<(u64, u64)> {
    let stem = name.strip_suffix(".mp4")?;
    let (a, b) = stem.split_once('-')?;
    Some((a.parse().ok()?, b.parse().ok()?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_finished_video_names() {
        assert_eq!(parse_video_name("1700000000000-1700000060000.mp4"), Some((1_700_000_000_000, 1_700_000_060_000)));
        assert_eq!(parse_video_name("1700000000000.part"), None);
        assert_eq!(parse_video_name("notes.txt"), None);
    }
}
