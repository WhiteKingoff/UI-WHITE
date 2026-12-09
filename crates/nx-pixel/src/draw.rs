//! Drawing tools.
//!
//! A stroke keeps a copy of the layer as it was when the stroke began. Every
//! painted pixel is computed from that copy, which gives three things for free:
//! translucent colours never build up inside one stroke, shape previews can be
//! redrawn as the cursor moves, and the undo patch is just "before vs after".

use crate::{copy_rect, over, paste_rect, Document, Edit, PixelError, Rect, Rgba};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Tool {
    Pencil = 0,
    Eraser = 1,
    Line = 2,
    Rect = 3,
    Ellipse = 4,
    /// Shifts the whole layer, or just the selected pixels.
    Move = 5,
    /// A pencil that paints every other pixel, in a checkerboard.
    Dither = 6,
    /// Lightens painted pixels (or darkens, with `darken`), shifting their hue
    /// the way pixel artists do: lighter towards yellow, darker towards blue.
    Shade = 7,
    /// Drags a gradient from `color` to `color2` over the layer or the selection.
    Gradient = 8,
}

impl Tool {
    pub fn from_u8(v: u8) -> Option<Tool> {
        Some(match v {
            0 => Tool::Pencil,
            1 => Tool::Eraser,
            2 => Tool::Line,
            3 => Tool::Rect,
            4 => Tool::Ellipse,
            5 => Tool::Move,
            6 => Tool::Dither,
            7 => Tool::Shade,
            8 => Tool::Gradient,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, Copy)]
pub struct StrokeOpts {
    pub tool: Tool,
    /// For the eraser only alpha matters: it is the erase strength.
    pub color: Rgba,
    /// Brush diameter in pixels, 1..=64.
    pub size: u32,
    pub round: bool,
    /// Rect / ellipse: fill the inside.
    pub filled: bool,
    /// Freehand 1px strokes: drop the extra pixel of every L-shaped corner.
    pub pixel_perfect: bool,
    pub mirror_x: bool,
    pub mirror_y: bool,
    /// Paint only where something is drawn already, keeping its transparency.
    pub alpha_lock: bool,
    /// The gradient's end colour.
    pub color2: Rgba,
    /// Shade: darken instead of lighten.
    pub darken: bool,
    /// Gradient: two colours in an ordered-dither pattern instead of a blend.
    pub dither: bool,
}

impl StrokeOpts {
    /// A 1px square pencil with nothing switched on.
    pub fn new(tool: Tool, color: Rgba) -> Self {
        StrokeOpts {
            tool,
            color,
            size: 1,
            round: false,
            filled: false,
            pixel_perfect: false,
            mirror_x: false,
            mirror_y: false,
            alpha_lock: false,
            color2: color,
            darken: false,
            dither: false,
        }
    }
}

/// 4×4 Bayer matrix: the order pixels switch colour in an ordered dither.
const BAYER: [u8; 16] = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

fn to_hsv(c: Rgba) -> (f32, f32, f32) {
    let [r, g, b] = [c[0] as f32 / 255.0, c[1] as f32 / 255.0, c[2] as f32 / 255.0];
    let max = r.max(g).max(b);
    let d = max - r.min(g).min(b);
    let h = if d == 0.0 {
        0.0
    } else if max == r {
        60.0 * ((g - b) / d).rem_euclid(6.0)
    } else if max == g {
        60.0 * ((b - r) / d + 2.0)
    } else {
        60.0 * ((r - g) / d + 4.0)
    };
    (h, if max == 0.0 { 0.0 } else { d / max }, max)
}

fn from_hsv(h: f32, s: f32, v: f32, a: u8) -> Rgba {
    let c = v * s;
    let x = c * (1.0 - ((h / 60.0).rem_euclid(2.0) - 1.0).abs());
    let (r, g, b) = match (h.rem_euclid(360.0) / 60.0) as u32 {
        0 => (c, x, 0.0),
        1 => (x, c, 0.0),
        2 => (0.0, c, x),
        3 => (0.0, x, c),
        4 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    let m = v - c;
    let f = |u: f32| ((u + m) * 255.0).round().clamp(0.0, 255.0) as u8;
    [f(r), f(g), f(b), a]
}

/// One step lighter or darker, with the hue turned towards warm light or cool shadow.
pub fn shade(c: Rgba, darken: bool) -> Rgba {
    let (h, s, v) = to_hsv(c);
    // Greys have no hue to turn.
    let toward = |target: f32| {
        if s < 0.05 {
            return h;
        }
        let diff = (target - h + 540.0).rem_euclid(360.0) - 180.0;
        h + diff.clamp(-8.0, 8.0)
    };
    let out = if darken {
        from_hsv(toward(240.0), (s + 0.05).min(1.0), (v - 0.12).max(0.0), c[3])
    } else {
        from_hsv(toward(60.0), (s - 0.04).max(0.0), (v + 0.12).min(1.0), c[3])
    };
    if out[..3] == c[..3] && !darken && v >= 1.0 && s > 0.0 {
        // Already as bright as it gets: wash it out instead.
        return from_hsv(h, (s - 0.12).max(0.0), 1.0, c[3]);
    }
    out
}

fn lerp(a: Rgba, b: Rgba, t: f32) -> Rgba {
    let f = |i: usize| (a[i] as f32 + (b[i] as f32 - a[i] as f32) * t).round() as u8;
    [f(0), f(1), f(2), f(3)]
}

#[derive(Debug)]
pub(crate) struct Stroke {
    opts: StrokeOpts,
    layer: usize,
    before: Vec<u8>,
    /// How many times each pixel was painted in this stroke (0 = untouched).
    count: Vec<u8>,
    /// Inclusive bounds of touched pixels: x0, y0, x1, y1. Empty when x1 < x0.
    touched: [i32; 4],
    start: (i32, i32),
    last: (i32, i32),
    /// Last points of a pixel-perfect path.
    path: Vec<(i32, i32)>,
}

const NO_TOUCH: [i32; 4] = [i32::MAX, i32::MAX, i32::MIN, i32::MIN];

fn touched_rect(t: [i32; 4]) -> Rect {
    if t[2] < t[0] {
        Rect::EMPTY
    } else {
        Rect::new(t[0], t[1], t[2] - t[0] + 1, t[3] - t[1] + 1)
    }
}

struct Painter<'a> {
    w: i32,
    h: i32,
    px: &'a mut [u8],
    s: &'a mut Stroke,
    /// The selection: pixels outside it are left alone.
    mask: Option<&'a [u8]>,
}

impl Painter<'_> {
    /// Paints (or un-paints) one pixel and its mirror images.
    fn put(&mut self, x: i32, y: i32, add: bool) {
        let (mx, my) = (self.s.opts.mirror_x, self.s.opts.mirror_y);
        self.put1(x, y, add);
        if mx {
            self.put1(self.w - 1 - x, y, add);
        }
        if my {
            self.put1(x, self.h - 1 - y, add);
        }
        if mx && my {
            self.put1(self.w - 1 - x, self.h - 1 - y, add);
        }
    }

    fn put1(&mut self, x: i32, y: i32, add: bool) {
        let color = self.s.opts.color;
        self.paint(x, y, add, color);
    }

    fn paint(&mut self, x: i32, y: i32, add: bool, c: Rgba) {
        if x < 0 || y < 0 || x >= self.w || y >= self.h {
            return;
        }
        let i = (y * self.w + x) as usize;
        if self.mask.is_some_and(|m| m[i] == 0) || (self.s.opts.tool == Tool::Dither && (x + y) & 1 != 0) {
            return;
        }
        let p = i * 4;
        let tool = self.s.opts.tool;
        // Shading needs something to shade; the alpha lock keeps empty pixels empty.
        if (tool == Tool::Shade || (self.s.opts.alpha_lock && tool != Tool::Eraser)) && self.s.before[p + 3] == 0 {
            return;
        }
        if add {
            if self.s.count[i] == 0 {
                let b = [self.s.before[p], self.s.before[p + 1], self.s.before[p + 2], self.s.before[p + 3]];
                let mut out = match tool {
                    Tool::Eraser => {
                        let a = (b[3] as u32 * (255 - c[3] as u32) + 127) / 255;
                        if a == 0 {
                            [0; 4]
                        } else {
                            [b[0], b[1], b[2], a as u8]
                        }
                    }
                    Tool::Shade => shade(b, self.s.opts.darken),
                    _ => over(b, c),
                };
                if self.s.opts.alpha_lock && tool != Tool::Eraser {
                    out[3] = b[3];
                }
                self.px[p..p + 4].copy_from_slice(&out);
            }
            self.s.count[i] = self.s.count[i].saturating_add(1);
        } else if self.s.count[i] > 0 {
            self.s.count[i] -= 1;
            if self.s.count[i] == 0 {
                self.px[p..p + 4].copy_from_slice(&self.s.before[p..p + 4]);
            }
        }
        let t = &mut self.s.touched;
        t[0] = t[0].min(x);
        t[1] = t[1].min(y);
        t[2] = t[2].max(x);
        t[3] = t[3].max(y);
    }

    /// One brush footprint centred on (cx, cy).
    fn stamp(&mut self, cx: i32, cy: i32, add: bool) {
        let size = self.s.opts.size.clamp(1, 64) as i32;
        if size == 1 {
            return self.put(cx, cy, add);
        }
        let o = size / 2;
        let round = self.s.opts.round && size > 2;
        let r = size as f32 / 2.0;
        let r2 = r * r - 0.5;
        for dy in 0..size {
            for dx in 0..size {
                if round {
                    let (fx, fy) = (dx as f32 + 0.5 - r, dy as f32 + 0.5 - r);
                    if fx * fx + fy * fy > r2 {
                        continue;
                    }
                }
                self.put(cx - o + dx, cy - o + dy, add);
            }
        }
    }

    /// Every pixel of the layer (inside the selection) along the line from
    /// (x0, y0) to (x1, y1): the start colour before it, the end colour past it.
    fn gradient(&mut self, x0: i32, y0: i32, x1: i32, y1: i32) {
        let (dx, dy) = ((x1 - x0) as f32, (y1 - y0) as f32);
        let len2 = dx * dx + dy * dy;
        let (c0, c1, dither) = (self.s.opts.color, self.s.opts.color2, self.s.opts.dither);
        for y in 0..self.h {
            for x in 0..self.w {
                let t = if len2 == 0.0 { 0.0 } else { (((x - x0) as f32 * dx + (y - y0) as f32 * dy) / len2).clamp(0.0, 1.0) };
                let c = if dither {
                    let threshold = (BAYER[((y & 3) * 4 + (x & 3)) as usize] as f32 + 0.5) / 16.0;
                    if t > threshold { c1 } else { c0 }
                } else {
                    lerp(c0, c1, t)
                };
                self.paint(x, y, true, c);
            }
        }
    }

    fn line(&mut self, x0: i32, y0: i32, x1: i32, y1: i32) {
        bresenham(x0, y0, x1, y1, |x, y| self.stamp(x, y, true));
    }

    fn rect(&mut self, x0: i32, y0: i32, x1: i32, y1: i32) {
        let r = Rect::from_points(x0, y0, x1, y1);
        let (l, t, rt, b) = (r.x, r.y, r.x + r.w - 1, r.y + r.h - 1);
        if self.s.opts.filled {
            // Clip first: a huge off-canvas drag must not loop over millions of pixels.
            let c = r.intersect(Rect::new(0, 0, self.w, self.h));
            for y in c.y..c.y + c.h {
                for x in c.x..c.x + c.w {
                    self.put(x, y, true);
                }
            }
        } else {
            self.line(l, t, rt, t);
            self.line(l, b, rt, b);
            self.line(l, t, l, b);
            self.line(rt, t, rt, b);
        }
    }

    fn ellipse(&mut self, x0: i32, y0: i32, x1: i32, y1: i32) {
        if self.s.opts.filled {
            // Collect the horizontal extent of every row, then fill spans.
            let r = Rect::from_points(x0, y0, x1, y1);
            let mut spans = vec![(i32::MAX, i32::MIN); r.h as usize];
            ellipse_points(x0, y0, x1, y1, |x, y| {
                if let Some(s) = spans.get_mut((y - r.y) as usize) {
                    s.0 = s.0.min(x);
                    s.1 = s.1.max(x);
                }
            });
            for (i, (a, b)) in spans.into_iter().enumerate() {
                let y = r.y + i as i32;
                if y < 0 || y >= self.h {
                    continue;
                }
                for x in a.max(0)..=b.min(self.w - 1) {
                    self.put(x, y, true);
                }
            }
        } else {
            ellipse_points(x0, y0, x1, y1, |x, y| self.stamp(x, y, true));
        }
    }
}

fn bresenham(mut x0: i32, mut y0: i32, x1: i32, y1: i32, mut plot: impl FnMut(i32, i32)) {
    let dx = (x1 - x0).abs();
    let dy = -(y1 - y0).abs();
    let sx = if x0 < x1 { 1 } else { -1 };
    let sy = if y0 < y1 { 1 } else { -1 };
    let mut err = dx + dy;
    loop {
        plot(x0, y0);
        if x0 == x1 && y0 == y1 {
            break;
        }
        let e2 = 2 * err;
        if e2 >= dy {
            err += dy;
            x0 += sx;
        }
        if e2 <= dx {
            err += dx;
            y0 += sy;
        }
    }
}

/// Outline of the ellipse inscribed in the given box (Alois Zingl's algorithm).
/// Exact for even and odd sizes, so a 16×16 box gives a symmetric circle.
fn ellipse_points(x0: i32, y0: i32, x1: i32, y1: i32, mut plot: impl FnMut(i32, i32)) {
    let (mut x0, mut y0, mut x1, mut y1) = (x0 as i64, y0 as i64, x1 as i64, y1 as i64);
    let mut a = (x1 - x0).abs();
    let b = (y1 - y0).abs();
    let mut b1 = b & 1;
    let mut dx = 4.0 * (1.0 - a as f64) * (b * b) as f64;
    let mut dy = 4.0 * (b1 + 1) as f64 * (a * a) as f64;
    let mut err = dx + dy + (b1 * a * a) as f64;

    if x0 > x1 {
        x0 = x1;
        x1 += a;
    }
    if y0 > y1 {
        y0 = y1;
    }
    y0 += (b + 1) / 2;
    y1 = y0 - b1;
    a *= 8 * a;
    b1 = 8 * b * b;

    let mut p = |x: i64, y: i64| plot(x as i32, y as i32);
    loop {
        p(x1, y0);
        p(x0, y0);
        p(x0, y1);
        p(x1, y1);
        let e2 = 2.0 * err;
        if e2 <= dy {
            y0 += 1;
            y1 -= 1;
            dy += a as f64;
            err += dy;
        }
        if e2 >= dx || 2.0 * err > dy {
            x0 += 1;
            x1 -= 1;
            dx += b1 as f64;
            err += dx;
        }
        if x0 > x1 {
            break;
        }
    }
    // Flat ellipses: finish the tips.
    while y0 - y1 <= b {
        p(x0 - 1, y0);
        p(x1 + 1, y0);
        y0 += 1;
        p(x0 - 1, y1);
        p(x1 + 1, y1);
        y1 -= 1;
    }
}

fn same_color(a: &[u8], b: &[u8]) -> bool {
    // All fully transparent pixels are the same colour to the user.
    (a[3] == 0 && b[3] == 0) || a == b
}

impl Document {
    pub(crate) fn editable_layer(&self) -> Result<usize, PixelError> {
        let layer = self.layers.get(self.active).ok_or(PixelError::NoSuchLayer)?;
        if layer.locked {
            return Err(PixelError::LayerLocked);
        }
        if !layer.visible {
            return Err(PixelError::LayerHidden);
        }
        Ok(self.active)
    }

    /// Runs `f` with a painter over the active stroke, then marks what it touched as dirty.
    fn with_painter(&mut self, f: impl FnOnce(&mut Painter)) {
        let Some(mut stroke) = self.stroke.take() else { return };
        let before_touch = touched_rect(stroke.touched);
        let (w, h) = (self.width as i32, self.height as i32);
        {
            let mut painter = Painter { w, h, px: &mut self.layers[stroke.layer].pixels, s: &mut stroke, mask: self.selection.as_deref() };
            f(&mut painter);
        }
        self.mark_dirty(before_touch.union(touched_rect(stroke.touched)));
        self.stroke = Some(stroke);
    }

    pub fn stroke_begin(&mut self, opts: StrokeOpts, x: i32, y: i32) -> Result<(), PixelError> {
        self.stroke_cancel();
        let layer = self.editable_layer()?;
        self.stroke = Some(Stroke {
            opts,
            layer,
            before: self.layers[layer].pixels.clone(),
            count: vec![0; (self.width * self.height) as usize],
            touched: NO_TOUCH,
            start: (x, y),
            last: (x, y),
            path: vec![(x, y)],
        });
        match opts.tool {
            Tool::Move => {}
            Tool::Pencil | Tool::Eraser | Tool::Dither | Tool::Shade => self.with_painter(|p| p.stamp(x, y, true)),
            Tool::Line | Tool::Rect | Tool::Ellipse | Tool::Gradient => self.redraw_shape(x, y),
        }
        Ok(())
    }

    pub fn stroke_move(&mut self, x: i32, y: i32) {
        let Some(stroke) = &self.stroke else { return };
        if stroke.last == (x, y) {
            return;
        }
        match stroke.opts.tool {
            Tool::Pencil | Tool::Eraser | Tool::Dither | Tool::Shade => self.freehand_to(x, y),
            Tool::Line | Tool::Rect | Tool::Ellipse | Tool::Gradient => self.redraw_shape(x, y),
            Tool::Move => self.shift_layer(x, y),
        }
        if let Some(stroke) = &mut self.stroke {
            stroke.last = (x, y);
        }
    }

    fn freehand_to(&mut self, x: i32, y: i32) {
        self.with_painter(|p| {
            let (lx, ly) = p.s.last;
            let pixel_perfect = p.s.opts.pixel_perfect && p.s.opts.size == 1;
            let mut first = true;
            bresenham(lx, ly, x, y, |px, py| {
                if std::mem::take(&mut first) {
                    return; // already painted by the previous segment
                }
                p.stamp(px, py, true);
                if !pixel_perfect {
                    return;
                }
                p.s.path.push((px, py));
                let n = p.s.path.len();
                if n >= 3 {
                    let (a, b, c) = (p.s.path[n - 3], p.s.path[n - 2], p.s.path[n - 1]);
                    let corner = (a.0 == b.0 || a.1 == b.1) && (b.0 == c.0 || b.1 == c.1) && a.0 != c.0 && a.1 != c.1;
                    if corner {
                        p.stamp(b.0, b.1, false);
                        p.s.path.remove(n - 2);
                    }
                }
                let n = p.s.path.len();
                if n > 2 {
                    p.s.path.drain(..n - 2);
                }
            });
        });
    }

    fn redraw_shape(&mut self, x: i32, y: i32) {
        let width = self.width;
        let bounds = self.bounds();
        self.with_painter(|p| {
            // Erase the previous preview.
            let old = touched_rect(p.s.touched).intersect(bounds);
            if !old.is_empty() {
                let saved = copy_rect(&p.s.before, width, old);
                paste_rect(p.px, width, old, &saved);
                for row in old.y..old.y + old.h {
                    let i = (row * p.w + old.x) as usize;
                    p.s.count[i..i + old.w as usize].fill(0);
                }
            }
            // with_painter marks old ∪ new as dirty, so just start a fresh extent.
            let (sx, sy) = p.s.start;
            p.s.touched = NO_TOUCH;
            match p.s.opts.tool {
                Tool::Line => p.line(sx, sy, x, y),
                Tool::Rect => p.rect(sx, sy, x, y),
                Tool::Ellipse => p.ellipse(sx, sy, x, y),
                Tool::Gradient => p.gradient(sx, sy, x, y),
                _ => {}
            }
        });
    }

    fn shift_layer(&mut self, x: i32, y: i32) {
        let Some(stroke) = &mut self.stroke else { return };
        let (w, h) = (self.width as i32, self.height as i32);
        let (dx, dy) = (x - stroke.start.0, y - stroke.start.1);
        let px = &mut self.layers[stroke.layer].pixels;
        if let Some(mask) = &self.selection {
            // Lift the selected pixels out and put them down shifted, over what is there.
            px.copy_from_slice(&stroke.before);
            for (i, _) in mask.iter().enumerate().filter(|(_, m)| **m == 1) {
                px[i * 4..i * 4 + 4].fill(0);
            }
            for sy in 0..h {
                for sx in 0..w {
                    let s = (sy * w + sx) as usize;
                    let (tx, ty) = (sx + dx, sy + dy);
                    if mask[s] == 1 && stroke.before[s * 4 + 3] != 0 && tx >= 0 && ty >= 0 && tx < w && ty < h {
                        let d = (ty * w + tx) as usize;
                        px[d * 4..d * 4 + 4].copy_from_slice(&stroke.before[s * 4..s * 4 + 4]);
                    }
                }
            }
            stroke.touched = [0, 0, w - 1, h - 1];
            self.mark_dirty(Rect::new(0, 0, w, h));
            return;
        }
        px.fill(0);
        let src_x0 = (-dx).max(0);
        let src_x1 = (w - dx).min(w);
        if src_x1 > src_x0 {
            let len = ((src_x1 - src_x0) * 4) as usize;
            for sy in (-dy).max(0)..(h - dy).min(h) {
                let s = ((sy * w + src_x0) * 4) as usize;
                let d = (((sy + dy) * w + src_x0 + dx) * 4) as usize;
                px[d..d + len].copy_from_slice(&stroke.before[s..s + len]);
            }
        }
        stroke.touched = [0, 0, w - 1, h - 1];
        self.mark_dirty(Rect::new(0, 0, w, h));
    }

    /// Finishes the stroke. Returns true when the layer actually changed.
    pub fn stroke_end(&mut self) -> bool {
        let Some(stroke) = self.stroke.take() else { return false };
        if stroke.opts.tool == Tool::Move {
            self.shift_selection(stroke.last.0 - stroke.start.0, stroke.last.1 - stroke.start.1);
        }
        let rect = touched_rect(stroke.touched).intersect(self.bounds());
        if rect.is_empty() {
            return false;
        }
        let before = copy_rect(&stroke.before, self.width, rect);
        let after = copy_rect(&self.layers[stroke.layer].pixels, self.width, rect);
        if before == after {
            return false;
        }
        let layer = self.layers[stroke.layer].id;
        self.push_edit(Edit::Pixels { layer, rect, before, after });
        true
    }

    /// Abandons the stroke and restores the layer (Esc, or a second button press).
    pub fn stroke_cancel(&mut self) {
        if let Some(stroke) = self.stroke.take() {
            self.layers[stroke.layer].pixels = stroke.before;
            self.mark_dirty(self.bounds());
        }
    }

    /// Draws a 1px outline in `color` around everything on the active layer
    /// (inside the selection only): empty pixels that touch a drawn one, by a
    /// side or, with `corners`, also diagonally. Returns true when anything changed.
    pub fn outline(&mut self, color: Rgba, corners: bool) -> Result<bool, PixelError> {
        self.stroke_cancel();
        let layer = self.editable_layer()?;
        let (w, h) = (self.width as i32, self.height as i32);
        let before = self.layers[layer].pixels.clone();
        let drawn = |x: i32, y: i32| x >= 0 && y >= 0 && x < w && y < h && before[((y * w + x) * 4 + 3) as usize] != 0;
        let mask = self.selection.as_deref();
        let px = &mut self.layers[layer].pixels;
        let mut t = NO_TOUCH;
        for y in 0..h {
            for x in 0..w {
                let i = (y * w + x) as usize;
                if before[i * 4 + 3] != 0 || mask.is_some_and(|m| m[i] == 0) {
                    continue;
                }
                let side = drawn(x - 1, y) || drawn(x + 1, y) || drawn(x, y - 1) || drawn(x, y + 1);
                let corner = corners && (drawn(x - 1, y - 1) || drawn(x + 1, y - 1) || drawn(x - 1, y + 1) || drawn(x + 1, y + 1));
                if side || corner {
                    px[i * 4..i * 4 + 4].copy_from_slice(&color);
                    t = [t[0].min(x), t[1].min(y), t[2].max(x), t[3].max(y)];
                }
            }
        }
        let rect = touched_rect(t);
        if rect.is_empty() {
            return Ok(false);
        }
        let b = copy_rect(&before, self.width, rect);
        let a = copy_rect(&self.layers[layer].pixels, self.width, rect);
        let id = self.layers[layer].id;
        self.mark_dirty(rect);
        self.push_edit(Edit::Pixels { layer: id, rect, before: b, after: a });
        Ok(true)
    }

    /// Paint bucket on the active layer. Returns true when anything changed.
    pub fn fill(&mut self, x: i32, y: i32, color: Rgba, contiguous: bool) -> Result<bool, PixelError> {
        self.stroke_cancel();
        let layer = self.editable_layer()?;
        let (w, h) = (self.width as i32, self.height as i32);
        if x < 0 || y < 0 || x >= w || y >= h {
            return Ok(false);
        }
        let before = self.layers[layer].pixels.clone();
        let at = |x: i32, y: i32| ((y * w + x) * 4) as usize;
        let target: [u8; 4] = before[at(x, y)..at(x, y) + 4].try_into().unwrap();
        let px = &mut self.layers[layer].pixels;
        let mask = self.selection.as_deref();
        let mut t = NO_TOUCH;
        let mut paint = |px: &mut [u8], x: i32, y: i32| {
            if mask.is_some_and(|m| m[(y * w + x) as usize] == 0) {
                return;
            }
            let p = at(x, y);
            let out = over([before[p], before[p + 1], before[p + 2], before[p + 3]], color);
            px[p..p + 4].copy_from_slice(&out);
            t = [t[0].min(x), t[1].min(y), t[2].max(x), t[3].max(y)];
        };

        if contiguous {
            // Scanline flood fill with an explicit stack.
            let mut seen = vec![false; (w * h) as usize];
            let matches = |x: i32, y: i32| same_color(&before[at(x, y)..at(x, y) + 4], &target);
            let mut stack = vec![(x, y)];
            while let Some((sx, sy)) = stack.pop() {
                if seen[(sy * w + sx) as usize] || !matches(sx, sy) {
                    continue;
                }
                let mut l = sx;
                while l > 0 && matches(l - 1, sy) {
                    l -= 1;
                }
                let mut r = sx;
                while r < w - 1 && matches(r + 1, sy) {
                    r += 1;
                }
                for cx in l..=r {
                    seen[(sy * w + cx) as usize] = true;
                    paint(px, cx, sy);
                }
                for ny in [sy - 1, sy + 1] {
                    if ny < 0 || ny >= h {
                        continue;
                    }
                    let mut cx = l;
                    while cx <= r {
                        if !seen[(ny * w + cx) as usize] && matches(cx, ny) {
                            stack.push((cx, ny));
                            // Skip the rest of this run; the pop will expand it.
                            while cx <= r && matches(cx, ny) {
                                cx += 1;
                            }
                        } else {
                            cx += 1;
                        }
                    }
                }
            }
        } else {
            for cy in 0..h {
                for cx in 0..w {
                    if same_color(&before[at(cx, cy)..at(cx, cy) + 4], &target) {
                        paint(px, cx, cy);
                    }
                }
            }
        }

        let rect = touched_rect(t);
        let b = copy_rect(&before, self.width, rect);
        let a = copy_rect(&self.layers[layer].pixels, self.width, rect);
        if a == b {
            return Ok(false);
        }
        let id = self.layers[layer].id;
        self.mark_dirty(rect);
        self.push_edit(Edit::Pixels { layer: id, rect, before: b, after: a });
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RED: Rgba = [255, 0, 0, 255];
    const BLUE: Rgba = [0, 0, 255, 255];

    fn opts(tool: Tool) -> StrokeOpts {
        StrokeOpts::new(tool, RED)
    }

    #[test]
    fn shade_lightens_and_darkens_drawn_pixels_once() {
        let mut doc = Document::new(3, 1).unwrap();
        drag(&mut doc, opts(Tool::Pencil), &[(0, 0), (1, 0)]);
        // Back and forth over the same pixels: each changes once per stroke.
        assert!(drag(&mut doc, opts(Tool::Shade), &[(0, 0), (2, 0), (0, 0)]));
        let light = doc.pick(0, 0);
        assert!(light[1] > 0 && light[0] == 255, "lighter and warmer: {light:?}");
        assert_eq!(doc.pick(1, 0), light);
        assert_eq!(doc.pick(2, 0)[3], 0, "empty pixels stay empty");
        drag(&mut doc, StrokeOpts { darken: true, ..opts(Tool::Shade) }, &[(0, 0)]);
        drag(&mut doc, StrokeOpts { darken: true, ..opts(Tool::Shade) }, &[(0, 0)]);
        let dark = doc.pick(0, 0);
        assert!(dark[0] < 255 && dark[2] > 0, "darker and cooler: {dark:?}");
    }

    #[test]
    fn alpha_lock_paints_only_drawn_pixels() {
        let mut doc = Document::new(3, 1).unwrap();
        drag(&mut doc, StrokeOpts { color: [0, 0, 255, 128], ..opts(Tool::Pencil) }, &[(1, 0)]);
        drag(&mut doc, StrokeOpts { alpha_lock: true, ..opts(Tool::Pencil) }, &[(0, 0), (2, 0)]);
        assert_eq!(ascii(&doc), ".#.\n");
        assert_eq!(doc.pick(1, 0)[3], 128);
        assert!(doc.pick(1, 0)[0] > 200);
    }

    #[test]
    fn gradient_blends_or_dithers_between_colours() {
        let mut doc = Document::new(5, 1).unwrap();
        let o = StrokeOpts { color2: BLUE, ..opts(Tool::Gradient) };
        assert!(drag(&mut doc, o, &[(0, 0), (2, 0), (4, 0)]));
        assert_eq!(doc.pick(0, 0), RED);
        assert_eq!(doc.pick(4, 0), BLUE);
        assert_eq!(doc.pick(2, 0), [128, 0, 128, 255]);
        let mut d = Document::new(16, 4).unwrap();
        drag(&mut d, StrokeOpts { dither: true, ..o }, &[(0, 0), (15, 0)]);
        let pixels: Vec<Rgba> = (0..16).flat_map(|x| (0..4).map(move |y| (x, y))).map(|(x, y)| d.pick(x, y)).collect();
        assert!(pixels.iter().all(|p| *p == RED || *p == BLUE), "only the two colours");
        let blues = |x: i32| (0..4).filter(|y| d.pick(x, *y) == BLUE).count();
        assert!(blues(0) == 0 && blues(15) == 4 && blues(4) < blues(11));
    }

    #[test]
    fn outline_rings_drawn_pixels() {
        let mut doc = Document::new(5, 5).unwrap();
        drag(&mut doc, opts(Tool::Pencil), &[(2, 2)]);
        assert!(doc.outline(BLUE, false).unwrap());
        assert_eq!(ascii(&doc), ".....\n..#..\n.###.\n..#..\n.....\n");
        assert_eq!(doc.pick(2, 1), BLUE);
        doc.undo();
        doc.outline(BLUE, true).unwrap();
        assert_eq!(ascii(&doc), ".....\n.###.\n.###.\n.###.\n.....\n");
    }

    /// Layer 0 as a grid of '#' (any alpha) and '.'.
    fn ascii(doc: &Document) -> String {
        let mut s = String::new();
        for y in 0..doc.height() {
            for x in 0..doc.width() {
                let a = doc.layers()[doc.active()].pixels[((y * doc.width() + x) * 4 + 3) as usize];
                s.push(if a > 0 { '#' } else { '.' });
            }
            s.push('\n');
        }
        s
    }

    fn drag(doc: &mut Document, o: StrokeOpts, points: &[(i32, i32)]) -> bool {
        doc.stroke_begin(o, points[0].0, points[0].1).unwrap();
        for p in &points[1..] {
            doc.stroke_move(p.0, p.1);
        }
        doc.stroke_end()
    }

    #[test]
    fn pencil_draws_connected_line_and_undoes() {
        let mut doc = Document::new(5, 3).unwrap();
        assert!(drag(&mut doc, opts(Tool::Pencil), &[(0, 0), (4, 2)]));
        assert_eq!(ascii(&doc), "#....\n.##..\n...##\n");
        assert_eq!(doc.pick(0, 0), RED);
        assert!(doc.undo());
        assert_eq!(ascii(&doc), ".....\n.....\n.....\n");
        assert!(doc.redo());
        assert_eq!(ascii(&doc), "#....\n.##..\n...##\n");
    }

    #[test]
    fn click_without_change_makes_no_undo_step() {
        let mut doc = Document::new(2, 2).unwrap();
        assert!(!drag(&mut doc, opts(Tool::Eraser), &[(0, 0)]), "erasing nothing");
        assert!(!doc.can_undo());
        assert!(!drag(&mut doc, opts(Tool::Pencil), &[(-5, -5)]), "outside the canvas");
        assert!(!doc.can_undo());
    }

    #[test]
    fn pixel_perfect_removes_l_corners() {
        let path = [(0, 0), (1, 0), (1, 1), (2, 1), (2, 2)];
        let mut plain = Document::new(3, 3).unwrap();
        drag(&mut plain, opts(Tool::Pencil), &path);
        assert_eq!(ascii(&plain), "##.\n.##\n..#\n");

        let mut pp = Document::new(3, 3).unwrap();
        drag(&mut pp, StrokeOpts { pixel_perfect: true, ..opts(Tool::Pencil) }, &path);
        assert_eq!(ascii(&pp), "#..\n.#.\n..#\n");
    }

    #[test]
    fn translucent_stroke_does_not_build_up() {
        let mut doc = Document::new(3, 1).unwrap();
        let o = StrokeOpts { color: [255, 0, 0, 128], ..opts(Tool::Pencil) };
        // Scrub back and forth over the same pixels.
        drag(&mut doc, o, &[(0, 0), (2, 0), (0, 0), (2, 0)]);
        assert_eq!(doc.pick(1, 0), [255, 0, 0, 128]);
        // A second stroke does add up.
        drag(&mut doc, o, &[(1, 0)]);
        assert_eq!(doc.pick(1, 0)[3], 192);
    }

    #[test]
    fn eraser_strength() {
        let mut doc = Document::new(2, 1).unwrap();
        drag(&mut doc, opts(Tool::Pencil), &[(0, 0), (1, 0)]);
        drag(&mut doc, opts(Tool::Eraser), &[(0, 0)]);
        assert_eq!(doc.pick(0, 0), [0; 4]);
        drag(&mut doc, StrokeOpts { color: [0, 0, 0, 128], ..opts(Tool::Eraser) }, &[(1, 0)]);
        assert_eq!(doc.pick(1, 0), [255, 0, 0, 127]);
    }

    #[test]
    fn brush_sizes() {
        let mut sq = Document::new(5, 5).unwrap();
        drag(&mut sq, StrokeOpts { size: 3, ..opts(Tool::Pencil) }, &[(2, 2)]);
        assert_eq!(ascii(&sq), ".....\n.###.\n.###.\n.###.\n.....\n");

        let mut round = Document::new(5, 5).unwrap();
        drag(&mut round, StrokeOpts { size: 3, round: true, ..opts(Tool::Pencil) }, &[(2, 2)]);
        assert_eq!(ascii(&round), ".....\n..#..\n.###.\n..#..\n.....\n");
    }

    #[test]
    fn mirror_draws_all_quadrants() {
        let mut doc = Document::new(4, 4).unwrap();
        drag(&mut doc, StrokeOpts { mirror_x: true, mirror_y: true, ..opts(Tool::Pencil) }, &[(0, 0), (1, 0)]);
        assert_eq!(ascii(&doc), "####\n....\n....\n####\n");
    }

    #[test]
    fn shape_preview_leaves_no_trail() {
        let mut doc = Document::new(5, 5).unwrap();
        drag(&mut doc, opts(Tool::Pencil), &[(4, 4)]); // existing art must survive previews
        doc.stroke_begin(opts(Tool::Line), 0, 0).unwrap();
        doc.stroke_move(4, 4);
        doc.stroke_move(4, 0);
        doc.stroke_move(2, 0);
        assert!(doc.stroke_end());
        assert_eq!(ascii(&doc), "###..\n.....\n.....\n.....\n....#\n");
        doc.undo();
        assert_eq!(ascii(&doc), ".....\n.....\n.....\n.....\n....#\n");
    }

    #[test]
    fn rect_and_ellipse() {
        let mut doc = Document::new(5, 4).unwrap();
        drag(&mut doc, opts(Tool::Rect), &[(4, 3), (0, 0)]);
        assert_eq!(ascii(&doc), "#####\n#...#\n#...#\n#####\n");

        let mut filled = Document::new(5, 4).unwrap();
        drag(&mut filled, StrokeOpts { filled: true, ..opts(Tool::Rect) }, &[(1, 1), (100, 100)]);
        assert_eq!(ascii(&filled), ".....\n.####\n.####\n.####\n");

        let mut circle = Document::new(6, 6).unwrap();
        drag(&mut circle, opts(Tool::Ellipse), &[(0, 0), (5, 5)]);
        assert_eq!(ascii(&circle), "..##..\n.#..#.\n#....#\n#....#\n.#..#.\n..##..\n");

        let mut disc = Document::new(5, 5).unwrap();
        drag(&mut disc, StrokeOpts { filled: true, ..opts(Tool::Ellipse) }, &[(0, 0), (4, 4)]);
        assert_eq!(ascii(&disc), ".###.\n#####\n#####\n#####\n.###.\n");
    }

    #[test]
    fn move_shifts_layer_and_clips() {
        let mut doc = Document::new(3, 3).unwrap();
        drag(&mut doc, opts(Tool::Pencil), &[(0, 0), (1, 0)]);
        assert!(drag(&mut doc, opts(Tool::Move), &[(0, 0), (2, 1)]));
        assert_eq!(ascii(&doc), "...\n..#\n...\n");
        doc.undo();
        assert_eq!(ascii(&doc), "##.\n...\n...\n");
        // Moving back to the start is not a change.
        assert!(!drag(&mut doc, opts(Tool::Move), &[(0, 0), (2, 2), (0, 0)]));
    }

    #[test]
    fn cancel_restores_layer() {
        let mut doc = Document::new(3, 1).unwrap();
        doc.stroke_begin(opts(Tool::Pencil), 0, 0).unwrap();
        doc.stroke_move(2, 0);
        doc.stroke_cancel();
        assert_eq!(ascii(&doc), "...\n");
        assert!(!doc.can_undo());
    }

    #[test]
    fn locked_and_hidden_layers_refuse_edits() {
        let mut doc = Document::new(2, 2).unwrap();
        doc.set_layer_locked(0, true).unwrap();
        assert_eq!(doc.stroke_begin(opts(Tool::Pencil), 0, 0).unwrap_err(), PixelError::LayerLocked);
        assert_eq!(doc.fill(0, 0, RED, true).unwrap_err(), PixelError::LayerLocked);
        doc.set_layer_locked(0, false).unwrap();
        doc.set_layer_visible(0, false).unwrap();
        assert_eq!(doc.stroke_begin(opts(Tool::Pencil), 0, 0).unwrap_err(), PixelError::LayerHidden);
    }

    #[test]
    fn fill_contiguous_vs_global() {
        // A vertical wall splits the canvas in two.
        let mut doc = Document::new(5, 3).unwrap();
        drag(&mut doc, opts(Tool::Pencil), &[(2, 0), (2, 2)]);

        assert!(doc.fill(0, 0, BLUE, true).unwrap());
        assert_eq!(doc.pick(1, 2), BLUE);
        assert_eq!(doc.pick(2, 1), RED);
        assert_eq!(doc.pick(3, 1), [0; 4], "the wall stops a contiguous fill");
        assert!(!doc.fill(0, 0, BLUE, true).unwrap(), "same colour again is not a change");

        doc.undo();
        assert_eq!(doc.pick(0, 0), [0; 4]);
        assert!(doc.fill(0, 0, BLUE, false).unwrap());
        assert_eq!(doc.pick(4, 2), BLUE, "global fill crosses the wall");
        assert_eq!(doc.pick(2, 1), RED);
        assert!(!doc.fill(9, 9, BLUE, true).unwrap());
    }

    #[test]
    fn fill_handles_concave_regions() {
        // U-shaped corridor: a naive single-direction scanline misses the far arm.
        let mut doc = Document::new(5, 4).unwrap();
        drag(&mut doc, opts(Tool::Pencil), &[(2, 0), (2, 2)]);
        doc.fill(0, 0, BLUE, true).unwrap();
        for (x, y) in [(0, 0), (1, 2), (0, 3), (4, 3), (3, 0), (4, 0)] {
            assert_eq!(doc.pick(x, y), BLUE, "({x},{y})");
        }
    }
}
