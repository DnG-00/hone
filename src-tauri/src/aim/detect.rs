//! Target detection on captured frames: colour mask -> connected blobs ->
//! targets tracked across frames. Pure functions over BGRA pixel buffers, so
//! they are tested on synthetic images.

use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

/// A colour range in HSV. Hue in degrees (0..360, may wrap: `h_min > h_max`),
/// saturation and value in 0..1.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct ColorRange {
    pub h_min: f32,
    pub h_max: f32,
    pub s_min: f32,
    pub v_min: f32,
    /// Most saturation allowed: low for white/grey targets (any hue). 1 by default.
    #[serde(default = "one")]
    pub s_max: f32,
}

fn one() -> f32 {
    1.0
}

impl ColorRange {
    /// Bright white targets (e.g. KovaaK's Tile Frenzy): any hue, almost no colour.
    pub const WHITE: ColorRange = ColorRange { h_min: 0.0, h_max: 360.0, s_min: 0.0, v_min: 0.85, s_max: 0.2 };

    pub fn contains(&self, h: f32, s: f32, v: f32) -> bool {
        if s < self.s_min || s > self.s_max || v < self.v_min {
            return false;
        }
        if self.h_min <= self.h_max {
            h >= self.h_min && h <= self.h_max
        } else {
            h >= self.h_min || h <= self.h_max
        }
    }
}

/// RGB (0..255) to HSV (h in degrees, s and v in 0..1).
pub fn rgb_to_hsv(r: u8, g: u8, b: u8) -> (f32, f32, f32) {
    let (r, g, b) = (r as f32 / 255.0, g as f32 / 255.0, b as f32 / 255.0);
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let d = max - min;
    let h = if d == 0.0 {
        0.0
    } else if max == r {
        60.0 * (((g - b) / d).rem_euclid(6.0))
    } else if max == g {
        60.0 * ((b - r) / d + 2.0)
    } else {
        60.0 * ((r - g) / d + 4.0)
    };
    let s = if max == 0.0 { 0.0 } else { d / max };
    (h, s, max)
}

/// A view of a BGRA image (as returned by DXGI desktop duplication).
pub struct Image<'a> {
    pub data: &'a [u8],
    pub width: usize,
    pub height: usize,
    /// Bytes per row (may exceed width * 4).
    pub stride: usize,
}

impl Image<'_> {
    #[inline]
    fn bgr(&self, x: usize, y: usize) -> (u8, u8, u8) {
        let i = y * self.stride + x * 4;
        (self.data[i], self.data[i + 1], self.data[i + 2])
    }
}

/// Binary mask of pixels in `range`, sampling every `step` pixels in both
/// directions. Returns (mask, mask_width, mask_height).
pub fn mask(img: &Image, range: &ColorRange, step: usize) -> (Vec<bool>, usize, usize) {
    let step = step.max(1);
    let (mw, mh) = (img.width / step, img.height / step);
    let mut out = vec![false; mw * mh];
    for my in 0..mh {
        for mx in 0..mw {
            let (b, g, r) = img.bgr(mx * step, my * step);
            let (h, s, v) = rgb_to_hsv(r, g, b);
            out[my * mw + mx] = range.contains(h, s, v);
        }
    }
    (out, mw, mh)
}

/// A connected group of masked pixels, in mask coordinates.
#[derive(Clone, Debug, PartialEq)]
pub struct Blob {
    pub cx: f32,
    pub cy: f32,
    /// Radius of a circle with the same area.
    pub r: f32,
    /// Outline: distance from the centre to the edge in SHAPE_DIRS directions
    /// (direction k at (k + 0.5)·360/SHAPE_DIRS degrees from +x, towards +y).
    pub shape: [f32; SHAPE_DIRS],
    pub pixels: usize,
    /// Share of the bounding box covered (a circle covers ~0.785).
    pub fill: f32,
    pub aspect: f32,
}

/// A blob wider than tall, its height under this share of its width, is a bar.
const BAR_ASPECT: f32 = 0.35;

/// 8-connected components of `mask`, keeping compact, target-like blobs.
pub fn blobs(mask: &[bool], w: usize, h: usize, min_pixels: usize, max_pixels: usize) -> Vec<Blob> {
    let mut seen = vec![false; mask.len()];
    let mut out = Vec::new();
    let mut stack = Vec::new();
    let mut pixels: Vec<usize> = Vec::new();
    for start in 0..mask.len() {
        if !mask[start] || seen[start] {
            continue;
        }
        seen[start] = true;
        stack.push(start);
        pixels.clear();
        let (mut n, mut sx, mut sy) = (0usize, 0f64, 0f64);
        let (mut x0, mut x1, mut y0, mut y1) = (usize::MAX, 0, usize::MAX, 0);
        while let Some(i) = stack.pop() {
            let (x, y) = (i % w, i / w);
            pixels.push(i);
            n += 1;
            sx += x as f64;
            sy += y as f64;
            x0 = x0.min(x);
            x1 = x1.max(x);
            y0 = y0.min(y);
            y1 = y1.max(y);
            for dy in -1i32..=1 {
                for dx in -1i32..=1 {
                    let (nx, ny) = (x as i32 + dx, y as i32 + dy);
                    if nx < 0 || ny < 0 || nx >= w as i32 || ny >= h as i32 {
                        continue;
                    }
                    let j = ny as usize * w + nx as usize;
                    if mask[j] && !seen[j] {
                        seen[j] = true;
                        stack.push(j);
                    }
                }
            }
        }
        if n < min_pixels || n > max_pixels {
            continue;
        }
        let (bw, bh) = ((x1 - x0 + 1) as f32, (y1 - y0 + 1) as f32);
        let fill = n as f32 / (bw * bh);
        let aspect = bw.min(bh) / bw.max(bh);
        // Targets are compact (circles, squares, pills, bodies): reject thin lines,
        // text and sparse noise.
        if fill < 0.4 || aspect < 0.2 {
            continue;
        }
        // Wide and flat: a health bar or HUD strip over a target, not the target.
        if bw > bh && aspect < BAR_ASPECT {
            continue;
        }
        let (cx, cy) = ((sx / n as f64) as f32, (sy / n as f64) as f32);
        out.push(Blob {
            cx,
            cy,
            shape: outline(&pixels, w, cx, cy),
            r: (n as f32 / std::f32::consts::PI).sqrt(),
            pixels: n,
            fill,
            aspect,
        });
    }
    out
}

/// Directions in a target's outline.
pub const SHAPE_DIRS: usize = 16;

/// Distance from (cx, cy) to the far edge of the pixels in each direction sector
/// (pixel centres + half a pixel). Sectors no pixel falls in (thin parts) take the
/// mean of their neighbours.
fn outline(pixels: &[usize], w: usize, cx: f32, cy: f32) -> [f32; SHAPE_DIRS] {
    let mut out = [0f32; SHAPE_DIRS];
    let mut hit = [false; SHAPE_DIRS];
    let sector = std::f32::consts::TAU / SHAPE_DIRS as f32;
    for &i in pixels {
        let (dx, dy) = ((i % w) as f32 - cx, (i / w) as f32 - cy);
        let k = ((dy.atan2(dx).rem_euclid(std::f32::consts::TAU) / sector) as usize).min(SHAPE_DIRS - 1);
        let d = (dx * dx + dy * dy).sqrt() + 0.5;
        if d > out[k] {
            out[k] = d;
        }
        hit[k] = true;
    }
    let filled = out;
    for k in 0..SHAPE_DIRS {
        if !hit[k] {
            out[k] = ((filled[(k + SHAPE_DIRS - 1) % SHAPE_DIRS] + filled[(k + 1) % SHAPE_DIRS]) / 2.0).max(0.5);
        }
    }
    out
}

/// A detected target in screen pixels relative to the crosshair (screen or
/// game-window centre); +x right, +y down.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Target {
    pub id: u32,
    pub x: f32,
    pub y: f32,
    pub r: f32,
    /// Outline in pixels (see `Blob::shape`); all zero when unknown.
    #[serde(default)]
    pub shape: [f32; SHAPE_DIRS],
}

/// Gives targets stable ids across frames by nearest-centroid matching.
pub struct Tracker {
    next_id: u32,
    prev: Vec<Target>,
}

impl Default for Tracker {
    fn default() -> Self {
        Self { next_id: 1, prev: Vec::new() }
    }
}

impl Tracker {
    /// `found` are this frame's targets (ids ignored). A target keeps the id of
    /// the closest previous target within `max_jump` pixels plus its radius.
    pub fn update(&mut self, found: &[Target], max_jump: f32) -> Vec<Target> {
        // All candidate pairs, closest first; greedy one-to-one assignment.
        let mut pairs: Vec<(f32, usize, usize)> = Vec::new();
        for (i, t) in found.iter().enumerate() {
            for (j, p) in self.prev.iter().enumerate() {
                let d = ((t.x - p.x).powi(2) + (t.y - p.y).powi(2)).sqrt();
                if d <= max_jump + p.r {
                    pairs.push((d, i, j));
                }
            }
        }
        pairs.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut id_of = vec![None; found.len()];
        let mut used = vec![false; self.prev.len()];
        for (_, i, j) in pairs {
            if id_of[i].is_none() && !used[j] {
                id_of[i] = Some(self.prev[j].id);
                used[j] = true;
            }
        }
        let out: Vec<Target> = found
            .iter()
            .zip(id_of)
            .map(|(t, id)| {
                let id = id.unwrap_or_else(|| {
                    let id = self.next_id;
                    self.next_id += 1;
                    id
                });
                Target { id, ..*t }
            })
            .collect();
        self.prev = out.clone();
        out
    }
}

/// Pick the target colour before there is any aim to go by: of the candidate
/// colours, the one whose pixels form the most target-like blobs (so a health
/// bar or HUD colour that is always on screen doesn't win). Ties go to the
/// colour listed first. None when nothing fits.
pub fn dominant_hue(img: &Image, step: usize) -> Option<ColorRange> {
    let mut best: Option<(ColorRange, usize)> = None;
    for range in colour_candidates(img, step) {
        let (m, w, h) = mask(img, &range, step);
        let score: usize = blobs(&m, w, h, 2, (w * h) / 4).iter().map(|b| b.pixels).sum();
        if score > 0 && best.is_none_or(|(_, s)| score > s) {
            best = Some((range, score));
        }
    }
    best.map(|(r, _)| r)
}

/// Colours that could be the target's: white, and the most common strongly
/// coloured hues (in 15° bins; aim-trainer backgrounds are mostly grey/dark).
/// Most common first, white before hues.
pub fn colour_candidates(img: &Image, step: usize) -> Vec<ColorRange> {
    const S_MIN: f32 = 0.45;
    const V_MIN: f32 = 0.35;
    let mut bins = [0usize; 24];
    let step = step.max(1);
    let mut total = 0usize;
    let mut white = 0usize;
    for y in (0..img.height).step_by(step) {
        for x in (0..img.width).step_by(step) {
            let (b, g, r) = img.bgr(x, y);
            let (h, s, v) = rgb_to_hsv(r, g, b);
            total += 1;
            if ColorRange::WHITE.contains(h, s, v) {
                white += 1;
            }
            if s >= S_MIN && v >= V_MIN {
                bins[((h / 15.0) as usize).min(23)] += 1;
            }
        }
    }
    // Need a meaningful amount of colour (a target), but not a coloured background.
    let plausible = |n: usize| n >= 12 && n * 2 <= total;
    let mut out = Vec::new();
    if plausible(white) {
        out.push(ColorRange::WHITE);
    }
    let mut order: Vec<usize> = (0..bins.len()).filter(|&b| plausible(bins[b])).collect();
    order.sort_by_key(|&b| std::cmp::Reverse(bins[b]));
    for &b in order.iter().take(HUE_CANDIDATES) {
        let centre = b as f32 * 15.0 + 7.5;
        out.push(ColorRange {
            h_min: (centre - 20.0).rem_euclid(360.0),
            h_max: (centre + 20.0).rem_euclid(360.0),
            s_min: S_MIN,
            v_min: V_MIN,
            s_max: 1.0,
        });
    }
    out
}

/// Hues tried as the target colour, most common first.
const HUE_CANDIDATES: usize = 3;

/// How a manually set target colour is doing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ManualColour {
    /// Fine, or not known yet.
    Ok,
    /// Not under your crosshair while you shoot; another colour is, and is used instead.
    Replaced,
    /// Not under your crosshair while you shoot, and nothing else is either.
    NotFound,
}

/// A colour's recent record: was a blob of it under the crosshair while you shot?
struct Candidate {
    range: ColorRange,
    near: VecDeque<bool>,
}

impl Candidate {
    fn share(&self) -> f32 {
        self.near.iter().filter(|&&n| n).count() as f32 / self.near.len().max(1) as f32
    }
}

/// Shooting samples kept per colour, and needed before judging one.
const CHOOSER_WINDOW: usize = 60;
const CHOOSER_MIN: usize = 20;
/// Share of shooting samples with the colour under the crosshair: the target's
/// colour is there most of the time; HUD, health bars and walls rarely.
const CHOOSER_GOOD: f32 = 0.5;
const CHOOSER_BAD: f32 = 0.2;
/// Colours remembered at once.
const CHOOSER_MAX: usize = 8;

/// Chooses the target colour from what you aim at: while you shoot, the target
/// is on or right next to your crosshair. Each candidate colour is checked for
/// a target-like blob there; the one that keeps being there is the target's.
/// A manually set colour is checked the same way.
#[derive(Default)]
pub struct ColourChooser {
    cands: Vec<Candidate>,
}

impl ColourChooser {
    /// One frame while shooting: `img` is the area around the crosshair, `origin`
    /// its top-left relative to the crosshair, `near_px` how far outside a blob's
    /// edge the crosshair may be and still count as on it.
    pub fn observe(&mut self, img: &Image, origin: (f32, f32), step: usize, near_px: f32, manual: Option<ColorRange>) {
        for range in manual.into_iter().chain(colour_candidates(img, step * 2)) {
            if self.cands.iter().any(|c| c.range == range) {
                continue;
            }
            if self.cands.len() >= CHOOSER_MAX {
                // Forget the colour least often under the crosshair (never the manual one).
                let worst = (0..self.cands.len())
                    .filter(|&k| Some(self.cands[k].range) != manual)
                    .min_by(|&a, &b| self.cands[a].share().total_cmp(&self.cands[b].share()));
                if let Some(k) = worst {
                    self.cands.remove(k);
                }
            }
            self.cands.push(Candidate { range, near: VecDeque::new() });
        }
        for c in &mut self.cands {
            let on = detect_targets(img, &c.range, step, origin).iter().any(|t| t.x.hypot(t.y) - t.r <= near_px);
            c.near.push_back(on);
            if c.near.len() > CHOOSER_WINDOW {
                c.near.pop_front();
            }
        }
    }

    /// The colour to use, and how the manual one is doing. None: not sure yet
    /// (no manual colour, and no colour proven to be under your aim).
    pub fn choice(&self, manual: Option<ColorRange>) -> (Option<ColorRange>, ManualColour) {
        let judged = |c: &&Candidate| c.near.len() >= CHOOSER_MIN;
        let best = self.cands.iter().filter(judged).max_by(|a, b| a.share().total_cmp(&b.share()));
        let proven = best.filter(|c| c.share() >= CHOOSER_GOOD).map(|c| c.range);
        let Some(m) = manual else { return (proven, ManualColour::Ok) };
        let failing = self.cands.iter().filter(judged).find(|c| c.range == m).is_some_and(|c| c.share() < CHOOSER_BAD);
        match (failing, proven) {
            (false, _) => (Some(m), ManualColour::Ok),
            (true, Some(p)) if p != m => (Some(p), ManualColour::Replaced),
            (true, _) => (Some(m), ManualColour::NotFound),
        }
    }
}

/// Detect targets in a crop and express them relative to the crosshair.
/// `crop_origin` is the crop's top-left in screen pixels relative to the
/// crosshair, so target = crop_origin + blob centre * step.
pub fn detect_targets(img: &Image, range: &ColorRange, step: usize, crop_origin: (f32, f32)) -> Vec<Target> {
    let (m, w, h) = mask(img, range, step);
    let area = w * h;
    let s = step.max(1) as f32;
    blobs(&m, w, h, 4, area / 4)
        .into_iter()
        .map(|b| Target { id: 0, x: crop_origin.0 + b.cx * s, y: crop_origin.1 + b.cy * s, r: b.r * s, shape: b.shape.map(|d| d * s) })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A grey BGRA image with filled circles: (cx, cy, r, (r, g, b)).
    fn image(w: usize, h: usize, circles: &[(f32, f32, f32, (u8, u8, u8))]) -> Vec<u8> {
        let mut data = vec![0u8; w * h * 4];
        for y in 0..h {
            for x in 0..w {
                let i = (y * w + x) * 4;
                let mut px = (60u8, 60u8, 60u8);
                for &(cx, cy, r, c) in circles {
                    if (x as f32 - cx).powi(2) + (y as f32 - cy).powi(2) <= r * r {
                        px = c;
                    }
                }
                data[i] = px.2;
                data[i + 1] = px.1;
                data[i + 2] = px.0;
                data[i + 3] = 255;
            }
        }
        data
    }

    const RED: ColorRange = ColorRange { h_min: 340.0, h_max: 20.0, s_min: 0.5, v_min: 0.3, s_max: 1.0 };

    #[test]
    fn hsv_conversion() {
        assert_eq!(rgb_to_hsv(255, 0, 0), (0.0, 1.0, 1.0));
        let (h, s, v) = rgb_to_hsv(0, 255, 255);
        assert!((h - 180.0).abs() < 0.01 && s == 1.0 && v == 1.0);
        assert_eq!(rgb_to_hsv(60, 60, 60).1, 0.0);
    }

    #[test]
    fn wrapping_hue_range() {
        assert!(RED.contains(350.0, 1.0, 1.0));
        assert!(RED.contains(10.0, 1.0, 1.0));
        assert!(!RED.contains(120.0, 1.0, 1.0));
        assert!(!RED.contains(0.0, 0.1, 1.0)); // grey
    }

    #[test]
    fn finds_circles_and_rejects_noise() {
        let data = image(200, 100, &[(50.0, 50.0, 10.0, (220, 30, 30)), (150.0, 30.0, 6.0, (230, 20, 40)), (100.0, 80.0, 6.0, (30, 200, 30))]);
        let img = Image { data: &data, width: 200, height: 100, stride: 800 };
        let (m, w, h) = mask(&img, &RED, 1);
        let mut found = blobs(&m, w, h, 4, 5000);
        found.sort_by(|a, b| a.cx.total_cmp(&b.cx));
        assert_eq!(found.len(), 2); // the green circle is ignored
        assert!((found[0].cx - 50.0).abs() < 0.5 && (found[0].cy - 50.0).abs() < 0.5);
        assert!((found[0].r - 10.0).abs() < 1.0);
        assert!((found[1].cx - 150.0).abs() < 0.5);
    }

    #[test]
    fn rejects_lines() {
        let mut m = vec![false; 100 * 10];
        for x in 0..100 {
            m[5 * 100 + x] = true; // a 1px horizontal line
        }
        assert!(blobs(&m, 100, 10, 4, 1000).is_empty());
    }

    #[test]
    fn detects_relative_to_crosshair_with_downscale() {
        // 200x100 crop whose top-left is (-100, -50) from the crosshair; circle at the crop centre.
        let data = image(200, 100, &[(100.0, 50.0, 12.0, (220, 30, 30))]);
        let img = Image { data: &data, width: 200, height: 100, stride: 800 };
        let t = detect_targets(&img, &RED, 2, (-100.0, -50.0));
        assert_eq!(t.len(), 1);
        assert!(t[0].x.abs() < 1.5 && t[0].y.abs() < 1.5, "{:?}", t[0]);
        assert!((t[0].r - 12.0).abs() < 1.5);
    }

    #[test]
    fn tracks_ids_across_frames() {
        let mut tr = Tracker::default();
        let t = |x: f32, y: f32| Target { id: 0, x, y, r: 5.0, shape: [5.0; SHAPE_DIRS] };
        let a = tr.update(&[t(0.0, 0.0), t(100.0, 0.0)], 20.0);
        assert_eq!((a[0].id, a[1].id), (1, 2));
        // Both move a little; order swapped in the input.
        let b = tr.update(&[t(104.0, 1.0), t(3.0, -2.0)], 20.0);
        assert_eq!((b[0].id, b[1].id), (2, 1));
        // One disappears, a new one spawns far away.
        let c = tr.update(&[t(5.0, -2.0), t(-200.0, 50.0)], 20.0);
        assert_eq!((c[0].id, c[1].id), (1, 3));
    }

    #[test]
    fn picks_dominant_hue() {
        let data = image(100, 100, &[(50.0, 50.0, 15.0, (30, 60, 230))]); // blue target on grey
        let img = Image { data: &data, width: 100, height: 100, stride: 400 };
        let r = dominant_hue(&img, 1).unwrap();
        assert!(r.contains(rgb_to_hsv(30, 60, 230).0, 0.9, 0.9));
        assert!(!r.contains(0.0, 0.9, 0.9));
        // A plain grey frame has no target colour.
        let grey = image(50, 50, &[]);
        assert!(dominant_hue(&Image { data: &grey, width: 50, height: 50, stride: 200 }, 1).is_none());
    }

    #[test]
    fn picks_and_finds_white_targets() {
        // White tiles with a cyan glow on grey walls (KovaaK's Tile Frenzy).
        let data = image(200, 100, &[(50.0, 50.0, 20.0, (120, 230, 240)), (50.0, 50.0, 15.0, (250, 250, 250)), (150.0, 40.0, 12.0, (245, 250, 250))]);
        let img = Image { data: &data, width: 200, height: 100, stride: 800 };
        let r = dominant_hue(&img, 1).unwrap();
        assert_eq!(r, ColorRange::WHITE);
        let t = detect_targets(&img, &r, 2, (-100.0, -50.0));
        assert_eq!(t.len(), 2, "{t:?}");
        assert!(t.iter().any(|t| (t.x + 50.0).abs() < 1.5 && t.y.abs() < 1.5 && (t.r - 15.0).abs() < 2.0), "{t:?}");
        // Grey walls and coloured targets are not white.
        assert!(!r.contains(0.0, 0.0, 0.25));
        assert!(!r.contains(180.0, 0.6, 0.95));
    }

    #[test]
    fn health_bars_are_not_targets() {
        // A white capsule with an orange health bar above it, the bar bigger in
        // pixels than the capsule (KovaaK's Cata IC).
        let data = capsule_with_bar(200, 120);
        let img = Image { data: &data, width: 200, height: 120, stride: 800 };
        assert_eq!(dominant_hue(&img, 1), Some(ColorRange::WHITE));
        // Even when looking for orange, the bar isn't a target.
        assert!(detect_targets(&img, &orange(), 2, (0.0, 0.0)).is_empty());
        // The tall capsule still is.
        let t = detect_targets(&img, &ColorRange::WHITE, 2, (-100.0, -60.0));
        assert_eq!(t.len(), 1, "{t:?}");
    }

    #[test]
    fn chooses_the_colour_you_aim_at() {
        // A red target at the crosshair; a bigger blue blob always off to the side.
        let data = image(200, 200, &[(100.0, 100.0, 8.0, (230, 30, 30)), (40.0, 40.0, 25.0, (30, 60, 230))]);
        let img = Image { data: &data, width: 200, height: 200, stride: 800 };
        let mut c = ColourChooser::default();
        assert_eq!(c.choice(None), (None, ManualColour::Ok), "nothing judged yet");
        for _ in 0..CHOOSER_MIN {
            c.observe(&img, (-100.0, -100.0), 2, 3.0, None);
        }
        let (chosen, _) = c.choice(None);
        let red = rgb_to_hsv(230, 30, 30).0;
        assert!(chosen.unwrap().contains(red, 0.9, 0.9), "{chosen:?}");
        // On its own, the blob count would have picked blue.
        assert!(!dominant_hue(&img, 1).unwrap().contains(red, 0.9, 0.9));
    }

    #[test]
    fn checks_a_manual_colour() {
        let data = capsule_with_bar(200, 120);
        let img = Image { data: &data, width: 200, height: 120, stride: 800 };
        let shoot = |c: &mut ColourChooser, manual| {
            for _ in 0..CHOOSER_MIN {
                c.observe(&img, (-100.0, -75.0), 2, 3.0, manual);
            }
        };
        // Set to orange (the health bar): white is used instead, with a warning.
        let mut c = ColourChooser::default();
        shoot(&mut c, Some(orange()));
        assert_eq!(c.choice(Some(orange())), (Some(ColorRange::WHITE), ManualColour::Replaced));
        // Set to white: fine.
        let mut c = ColourChooser::default();
        shoot(&mut c, Some(ColorRange::WHITE));
        assert_eq!(c.choice(Some(ColorRange::WHITE)), (Some(ColorRange::WHITE), ManualColour::Ok));
        // Set to green, and nothing is at the crosshair: kept, with a warning.
        let green = ColorRange { h_min: 100.0, h_max: 140.0, s_min: 0.45, v_min: 0.35, s_max: 1.0 };
        let grey = image(200, 120, &[]);
        let mut c = ColourChooser::default();
        for _ in 0..CHOOSER_MIN {
            c.observe(&Image { data: &grey, width: 200, height: 120, stride: 800 }, (-100.0, -75.0), 2, 3.0, Some(green));
        }
        assert_eq!(c.choice(Some(green)), (Some(green), ManualColour::NotFound));
    }

    /// A white capsule (two circles, centred at (100, 75)) with a wide orange bar above it.
    fn capsule_with_bar(w: usize, h: usize) -> Vec<u8> {
        let mut data = image(w, h, &[(100.0, 70.0, 9.0, (250, 250, 250)), (100.0, 80.0, 9.0, (250, 250, 250))]);
        for y in 40..50 {
            for x in 60..140 {
                let i = (y * w + x) * 4;
                data[i..i + 3].copy_from_slice(&[30, 110, 240]); // BGR
            }
        }
        data
    }

    fn orange() -> ColorRange {
        let hue = rgb_to_hsv(240, 110, 30).0;
        ColorRange { h_min: hue - 15.0, h_max: hue + 15.0, s_min: 0.45, v_min: 0.35, s_max: 1.0 }
    }

    /// A mask from a predicate over (x, y).
    fn mask_of(w: usize, h: usize, f: impl Fn(f32, f32) -> bool) -> Vec<bool> {
        (0..w * h).map(|i| f((i % w) as f32, (i / w) as f32)).collect()
    }

    #[test]
    fn outlines_follow_the_shape() {
        // A 21×21 square centred at (30, 30): ~10.5 to the sides, ~14.8 to the corners.
        let m = mask_of(60, 60, |x, y| (x - 30.0).abs() <= 10.0 && (y - 30.0).abs() <= 10.0);
        let b = &blobs(&m, 60, 60, 4, 3000)[0];
        let side = b.shape[0]; // sector 0..22.5°
        let corner = b.shape[1].max(b.shape[2]); // around 45°
        assert!((10.5..11.6).contains(&side), "{:?}", b.shape);
        assert!((14.0..15.2).contains(&corner), "{:?}", b.shape);

        // A tall pill (10 wide, 40 high): accepted now, ~5 to the sides, ~20 up and down.
        let m = mask_of(60, 60, |x, y| {
            let dy = (y - 30.0).abs().max(15.0) - 15.0;
            ((x - 30.0).powi(2) + dy.powi(2)).sqrt() <= 5.0
        });
        let pills = blobs(&m, 60, 60, 4, 3000);
        assert_eq!(pills.len(), 1);
        let p = &pills[0];
        assert!(p.shape[0] < 6.5 && p.shape[15] < 6.5, "{:?}", p.shape); // right
        assert!(p.shape[4] > 18.0 && p.shape[11] > 18.0 && p.shape[12] > 18.0, "{:?}", p.shape); // down, up

        // A rough body: head on a taller torso.
        let m = mask_of(60, 80, |x, y| {
            ((x - 30.0).powi(2) + (y - 15.0).powi(2)).sqrt() <= 6.0 || ((x - 30.0).abs() <= 8.0 && (21.0..60.0).contains(&y))
        });
        assert_eq!(blobs(&m, 60, 80, 4, 4000).len(), 1);
    }

    #[test]
    fn older_colour_settings_still_load() {
        let r: ColorRange = serde_json::from_str(r#"{"h_min":0,"h_max":20,"s_min":0.5,"v_min":0.3}"#).unwrap();
        assert_eq!(r.s_max, 1.0);
    }
}
