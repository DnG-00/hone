//! In-memory ring buffer of derived frames (no images): target positions,
//! mouse movement and clicks, with wall-clock timestamps.

use super::detect::Target;
use serde::Serialize;
use std::collections::VecDeque;

/// One processed capture frame.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Frame {
    /// Wall-clock time in ms since the Unix epoch.
    pub t: f64,
    pub targets: Vec<Target>,
    /// Raw mouse counts moved since the previous frame.
    pub dx: i32,
    pub dy: i32,
}

/// A mouse button change.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Click {
    pub t: f64,
    /// true = left button pressed, false = released.
    pub down: bool,
}

/// What the frontend receives when it drains the buffer.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Batch {
    pub frames: Vec<Frame>,
    pub clicks: Vec<Click>,
    /// Size of the area the crosshair is centred in (game window or screen), px.
    pub screen_w: u32,
    pub screen_h: u32,
    /// Process name of the game being captured.
    pub game: Option<String>,
}

pub struct Recorder {
    frames: VecDeque<Frame>,
    clicks: VecDeque<Click>,
    /// Keep this many ms of history.
    window_ms: f64,
}

impl Recorder {
    pub fn new(window_ms: f64) -> Self {
        Self { frames: VecDeque::new(), clicks: VecDeque::new(), window_ms }
    }

    pub fn push_frame(&mut self, f: Frame) {
        let cutoff = f.t - self.window_ms;
        self.frames.push_back(f);
        while self.frames.front().is_some_and(|x| x.t < cutoff) {
            self.frames.pop_front();
        }
        while self.clicks.front().is_some_and(|x| x.t < cutoff) {
            self.clicks.pop_front();
        }
    }

    pub fn push_click(&mut self, c: Click) {
        self.clicks.push_back(c);
    }

    /// Frames and clicks strictly after `since` (ms).
    pub fn since(&self, since: f64) -> (Vec<Frame>, Vec<Click>) {
        (
            self.frames.iter().filter(|f| f.t > since).cloned().collect(),
            self.clicks.iter().filter(|c| c.t > since).copied().collect(),
        )
    }

    pub fn clear(&mut self) {
        self.frames.clear();
        self.clicks.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(t: f64) -> Frame {
        Frame { t, targets: vec![], dx: 1, dy: 0 }
    }

    #[test]
    fn keeps_a_time_window_and_drains_since() {
        let mut r = Recorder::new(1000.0);
        for t in [0.0, 400.0, 900.0, 1500.0] {
            r.push_frame(frame(t));
        }
        r.push_click(Click { t: 1450.0, down: true });
        let (f, c) = r.since(0.0);
        assert_eq!(f.iter().map(|f| f.t).collect::<Vec<_>>(), vec![900.0, 1500.0]); // 0 and 400 expired
        assert_eq!(c.len(), 1);
        let (f, c) = r.since(900.0);
        assert_eq!(f.len(), 1);
        assert_eq!(c.len(), 1);
    }
}
