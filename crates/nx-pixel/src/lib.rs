//! Pixel document engine.
//!
//! Pure Rust with no platform dependencies: the same crate runs inside the
//! window as WebAssembly (zero-latency drawing) and natively (export, batch jobs).
//!
//! Pixels are straight (non-premultiplied) RGBA8, row-major, top-left origin.

mod ase;
mod draw;
mod frames;
mod io;
mod resize;
mod select;
mod transform;
mod zip;

pub use ase::AseWarning;
pub use draw::{StrokeOpts, Tool};
pub use frames::{DEFAULT_DURATION, MAX_FRAMES, TICK_MS};
pub use select::SelectMode;
pub use resize::Fill;
pub use transform::Turn;
pub use io::{decode_png, encode_png};
pub use zip::{read as read_zip, ZipWriter};

pub const MAX_SIZE: u32 = 4096;
pub const MAX_LAYERS: usize = 256;
const UNDO_LIMIT: usize = 200;

pub type Rgba = [u8; 4];

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum PixelError {
    #[error("canvas size must be between 1 and {MAX_SIZE} pixels")]
    BadSize,
    #[error("layer does not exist")]
    NoSuchLayer,
    #[error("layer is locked")]
    LayerLocked,
    #[error("layer is hidden")]
    LayerHidden,
    #[error("a document needs at least one layer")]
    LastLayer,
    #[error("too many layers")]
    TooManyLayers,
    #[error("there is no layer below to merge into")]
    NothingBelow,
    #[error("frame does not exist")]
    NoSuchFrame,
    #[error("an animation needs at least one frame")]
    LastFrame,
    #[error("too many frames")]
    TooManyFrames,
    #[error("PNG error: {0}")]
    Png(String),
    #[error("file is damaged or not a sprite: {0}")]
    Format(String),
}

/// Integer rectangle; empty when `w <= 0 || h <= 0`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl Rect {
    pub const EMPTY: Rect = Rect { x: 0, y: 0, w: 0, h: 0 };

    pub fn new(x: i32, y: i32, w: i32, h: i32) -> Self {
        Rect { x, y, w, h }
    }

    /// Inclusive bounding box of two points, in any order.
    pub fn from_points(x0: i32, y0: i32, x1: i32, y1: i32) -> Self {
        let (ax, bx) = (x0.min(x1), x0.max(x1));
        let (ay, by) = (y0.min(y1), y0.max(y1));
        Rect::new(ax, ay, bx - ax + 1, by - ay + 1)
    }

    pub fn is_empty(&self) -> bool {
        self.w <= 0 || self.h <= 0
    }

    pub fn union(self, o: Rect) -> Rect {
        if self.is_empty() {
            return o;
        }
        if o.is_empty() {
            return self;
        }
        let x = self.x.min(o.x);
        let y = self.y.min(o.y);
        let r = (self.x + self.w).max(o.x + o.w);
        let b = (self.y + self.h).max(o.y + o.h);
        Rect::new(x, y, r - x, b - y)
    }

    pub fn intersect(self, o: Rect) -> Rect {
        let x = self.x.max(o.x);
        let y = self.y.max(o.y);
        let r = (self.x + self.w).min(o.x + o.w);
        let b = (self.y + self.h).min(o.y + o.h);
        if r <= x || b <= y {
            Rect::EMPTY
        } else {
            Rect::new(x, y, r - x, b - y)
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Layer {
    /// Stable for the lifetime of the document; survives reordering.
    pub id: u32,
    pub name: String,
    pub visible: bool,
    pub locked: bool,
    pub opacity: u8,
    /// The current frame's pixels.
    pub pixels: Vec<u8>,
    /// Every frame's pixels, by frame; the current frame's entry is empty because
    /// its pixels are in `pixels`. See the `frames` module.
    pub(crate) cels: Vec<Vec<u8>>,
}

impl Layer {
    /// Frame `f`'s pixels, when `current` is the frame held in `pixels`.
    pub(crate) fn at(&self, f: usize, current: usize) -> &[u8] {
        if f == current { &self.pixels } else { &self.cels[f] }
    }

    pub(crate) fn at_mut(&mut self, f: usize, current: usize) -> &mut Vec<u8> {
        if f == current { &mut self.pixels } else { &mut self.cels[f] }
    }
}

/// One undoable step. Each variant stores exactly what is needed to go both ways.
#[derive(Debug)]
enum Edit {
    Pixels { layer: u32, rect: Rect, before: Vec<u8>, after: Vec<u8> },
    /// Layer inserted at `index`.
    Insert { index: usize, layer: Layer },
    /// Layer removed from `index`.
    Remove { index: usize, layer: Layer },
    Move { from: usize, to: usize },
    /// Layer at `index` merged into the one below it, in every frame.
    Merge { index: usize, upper: Layer, lower_before: Layer, lower_after: Layer },
    /// Canvas size changed; every layer's pixels in every frame on both sides,
    /// by layer (bottom to top), then by frame.
    Resize { from: (u32, u32), to: (u32, u32), before: Vec<Vec<Vec<u8>>>, after: Vec<Vec<Vec<u8>>> },
    /// Frame inserted at `index`, with each layer's pixels for it.
    FrameInsert { index: usize, cels: Vec<Vec<u8>>, duration: u32 },
    /// Frame removed from `index`.
    FrameRemove { index: usize, cels: Vec<Vec<u8>>, duration: u32 },
    FrameMove { from: usize, to: usize },
}

/// An edit and the frame shown before and after it: undo and redo return there.
#[derive(Debug)]
struct Step {
    before: usize,
    after: usize,
    edit: Edit,
}

/// How new layers are named, in the UI's language: `{}` stands for the number
/// in `layer` and for the original name in `copy`. English until the UI says otherwise.
static LAYER_WORDS: std::sync::RwLock<(String, String)> = std::sync::RwLock::new((String::new(), String::new()));

/// Sets the names given to new layers (`"Слой {}"`) and to copies (`"{} (копия)"`).
pub fn set_layer_words(layer: &str, copy: &str) {
    if let Ok(mut words) = LAYER_WORDS.write() {
        *words = (layer.to_string(), copy.to_string());
    }
}

fn fill_in(template: &str, fallback: &str, value: &str) -> String {
    let t = if template.contains("{}") { template } else { fallback };
    t.replacen("{}", value, 1)
}

pub(crate) fn layer_name(n: impl std::fmt::Display) -> String {
    let words = LAYER_WORDS.read().map(|w| w.0.clone()).unwrap_or_default();
    fill_in(&words, "Layer {}", &n.to_string())
}

pub(crate) fn copy_name(name: &str) -> String {
    let words = LAYER_WORDS.read().map(|w| w.1.clone()).unwrap_or_default();
    fill_in(&words, "{} copy", name)
}

#[derive(Debug)]
pub struct Document {
    width: u32,
    height: u32,
    /// Bottom to top.
    layers: Vec<Layer>,
    active: usize,
    next_id: u32,
    composite: Vec<u8>,
    dirty: Rect,
    undo: Vec<Step>,
    redo: Vec<Step>,
    stroke: Option<draw::Stroke>,
    /// Milliseconds per frame; one entry per frame.
    durations: Vec<u32>,
    /// The frame whose pixels are in the layers' `pixels`.
    frame: usize,
    /// One byte per pixel, 1 = selected. Not saved and not undone.
    selection: Option<Vec<u8>>,
    selection_rev: u32,
    /// Bumped on every change that affects what gets saved.
    revision: u32,
}

/// Source-over for straight-alpha pixels.
#[inline]
pub fn over(d: Rgba, s: Rgba) -> Rgba {
    let sa = s[3] as u32;
    if sa == 0 {
        return d;
    }
    if sa == 255 || d[3] == 0 {
        return s;
    }
    let da = d[3] as u32;
    let oa = sa * 255 + da * (255 - sa); // out alpha * 255
    let ch = |sc: u8, dc: u8| ((sc as u32 * sa * 255 + dc as u32 * da * (255 - sa) + oa / 2) / oa) as u8;
    [ch(s[0], d[0]), ch(s[1], d[1]), ch(s[2], d[2]), ((oa + 127) / 255) as u8]
}

pub(crate) fn copy_rect(pixels: &[u8], width: u32, r: Rect) -> Vec<u8> {
    let mut out = Vec::with_capacity((r.w * r.h * 4) as usize);
    for y in r.y..r.y + r.h {
        let start = (y as usize * width as usize + r.x as usize) * 4;
        out.extend_from_slice(&pixels[start..start + r.w as usize * 4]);
    }
    out
}

pub(crate) fn paste_rect(pixels: &mut [u8], width: u32, r: Rect, data: &[u8]) {
    let row = r.w as usize * 4;
    for (i, y) in (r.y..r.y + r.h).enumerate() {
        let start = (y as usize * width as usize + r.x as usize) * 4;
        pixels[start..start + row].copy_from_slice(&data[i * row..(i + 1) * row]);
    }
}

impl Document {
    pub fn new(width: u32, height: u32) -> Result<Self, PixelError> {
        let mut doc = Self::empty(width, height)?;
        let layer = doc.blank_layer(layer_name(1));
        doc.layers.push(layer);
        Ok(doc)
    }

    fn empty(width: u32, height: u32) -> Result<Self, PixelError> {
        if width == 0 || height == 0 || width > MAX_SIZE || height > MAX_SIZE {
            return Err(PixelError::BadSize);
        }
        Ok(Document {
            width,
            height,
            layers: Vec::new(),
            active: 0,
            next_id: 1,
            composite: vec![0; (width * height * 4) as usize],
            dirty: Rect::new(0, 0, width as i32, height as i32),
            undo: Vec::new(),
            redo: Vec::new(),
            stroke: None,
            durations: vec![frames::DEFAULT_DURATION],
            frame: 0,
            selection: None,
            selection_rev: 0,
            revision: 0,
        })
    }

    fn blank_layer(&mut self, name: String) -> Layer {
        let id = self.next_id;
        self.next_id += 1;
        Layer {
            id,
            name,
            visible: true,
            locked: false,
            opacity: 255,
            pixels: vec![0; (self.width * self.height * 4) as usize],
            cels: self.blank_cels(),
        }
    }

    pub fn width(&self) -> u32 {
        self.width
    }
    pub fn height(&self) -> u32 {
        self.height
    }
    pub fn layers(&self) -> &[Layer] {
        &self.layers
    }
    pub fn active(&self) -> usize {
        self.active
    }
    pub fn revision(&self) -> u32 {
        self.revision
    }
    pub fn can_undo(&self) -> bool {
        !self.undo.is_empty()
    }
    pub fn can_redo(&self) -> bool {
        !self.redo.is_empty()
    }
    pub fn bounds(&self) -> Rect {
        Rect::new(0, 0, self.width as i32, self.height as i32)
    }

    pub(crate) fn mark_dirty(&mut self, r: Rect) {
        self.dirty = self.dirty.union(r.intersect(self.bounds()));
    }

    fn touch_all(&mut self) {
        self.mark_dirty(self.bounds());
        self.revision = self.revision.wrapping_add(1);
    }

    fn check_index(&self, index: usize) -> Result<(), PixelError> {
        if index < self.layers.len() {
            Ok(())
        } else {
            Err(PixelError::NoSuchLayer)
        }
    }

    // ---- compositing -----------------------------------------------------

    fn composite_pixel(&self, i: usize) -> Rgba {
        self.composite_at(self.frame, i)
    }

    /// Pixel `i` of frame `f`, all visible layers blended.
    pub(crate) fn composite_at(&self, f: usize, i: usize) -> Rgba {
        let mut out = [0u8; 4];
        for layer in &self.layers {
            if !layer.visible || layer.opacity == 0 {
                continue;
            }
            let p = &layer.at(f, self.frame)[i * 4..i * 4 + 4];
            if p[3] == 0 {
                continue;
            }
            let a = if layer.opacity == 255 {
                p[3]
            } else {
                ((p[3] as u32 * layer.opacity as u32 + 127) / 255) as u8
            };
            out = over(out, [p[0], p[1], p[2], a]);
        }
        out
    }

    /// Recomposites whatever changed since the last call and returns that area.
    pub fn flush(&mut self) -> Option<Rect> {
        let r = std::mem::replace(&mut self.dirty, Rect::EMPTY);
        if r.is_empty() {
            return None;
        }
        let w = self.width as usize;
        for y in r.y as usize..(r.y + r.h) as usize {
            for x in r.x as usize..(r.x + r.w) as usize {
                let i = y * w + x;
                let px = self.composite_pixel(i);
                self.composite[i * 4..i * 4 + 4].copy_from_slice(&px);
            }
        }
        Some(r)
    }

    /// Flattened image as of the last [`flush`](Self::flush).
    pub fn composite(&self) -> &[u8] {
        &self.composite
    }

    /// Flattened image, always up to date.
    pub fn render(&self) -> Vec<u8> {
        let n = (self.width * self.height) as usize;
        let mut out = Vec::with_capacity(n * 4);
        for i in 0..n {
            out.extend_from_slice(&self.composite_pixel(i));
        }
        out
    }

    /// Colour under the cursor as the user sees it; transparent outside the canvas.
    pub fn pick(&self, x: i32, y: i32) -> Rgba {
        if x < 0 || y < 0 || x >= self.width as i32 || y >= self.height as i32 {
            return [0; 4];
        }
        self.composite_pixel(y as usize * self.width as usize + x as usize)
    }

    // ---- layers ----------------------------------------------------------

    pub fn set_active(&mut self, index: usize) -> Result<(), PixelError> {
        self.check_index(index)?;
        self.active = index;
        Ok(())
    }

    fn push_edit(&mut self, edit: Edit) {
        self.push_step(self.frame, edit);
    }

    /// Records an edit already applied; `before` is the frame shown before it.
    pub(crate) fn push_step(&mut self, before: usize, edit: Edit) {
        self.undo.push(Step { before, after: self.frame, edit });
        if self.undo.len() > UNDO_LIMIT {
            self.undo.remove(0);
        }
        self.redo.clear();
        self.revision = self.revision.wrapping_add(1);
    }

    fn insert_layer(&mut self, index: usize, layer: Layer) -> Result<(), PixelError> {
        if self.layers.len() >= MAX_LAYERS {
            return Err(PixelError::TooManyLayers);
        }
        self.layers.insert(index, layer.clone());
        self.active = index;
        self.push_edit(Edit::Insert { index, layer });
        self.mark_dirty(self.bounds());
        Ok(())
    }

    /// Adds an empty layer above the active one and selects it.
    pub fn add_layer(&mut self) -> Result<usize, PixelError> {
        let name = layer_name(self.next_id);
        let layer = self.blank_layer(name);
        let index = self.active + 1;
        self.insert_layer(index, layer)?;
        Ok(index)
    }

    /// Adds a layer with the given pixels (already sized to the canvas).
    pub(crate) fn add_layer_with(&mut self, name: String, pixels: Vec<u8>) -> Result<usize, PixelError> {
        let mut layer = self.blank_layer(name);
        layer.pixels = pixels;
        let index = self.active + 1;
        self.insert_layer(index, layer)?;
        Ok(index)
    }

    pub fn duplicate_layer(&mut self, index: usize) -> Result<usize, PixelError> {
        self.check_index(index)?;
        let mut copy = self.layers[index].clone();
        copy.id = self.next_id;
        self.next_id += 1;
        copy.name = copy_name(&copy.name);
        self.insert_layer(index + 1, copy)?;
        Ok(index + 1)
    }

    pub fn remove_layer(&mut self, index: usize) -> Result<(), PixelError> {
        self.check_index(index)?;
        if self.layers.len() == 1 {
            return Err(PixelError::LastLayer);
        }
        let layer = self.layers.remove(index);
        if self.active >= index {
            self.active = self.active.saturating_sub(1);
        }
        self.push_edit(Edit::Remove { index, layer });
        self.mark_dirty(self.bounds());
        Ok(())
    }

    pub fn move_layer(&mut self, from: usize, to: usize) -> Result<(), PixelError> {
        self.check_index(from)?;
        self.check_index(to)?;
        if from == to {
            return Ok(());
        }
        let layer = self.layers.remove(from);
        self.layers.insert(to, layer);
        self.active = to;
        self.push_edit(Edit::Move { from, to });
        self.mark_dirty(self.bounds());
        Ok(())
    }

    /// Flattens layer `index` into the layer below, baking both opacities' effect
    /// on the upper layer. The lower layer keeps its own opacity.
    pub fn merge_down(&mut self, index: usize) -> Result<(), PixelError> {
        self.check_index(index)?;
        if index == 0 {
            return Err(PixelError::NothingBelow);
        }
        if self.layers[index - 1].locked {
            return Err(PixelError::LayerLocked);
        }
        let upper = self.layers.remove(index);
        let current = self.frame;
        let lower = &mut self.layers[index - 1];
        let lower_before = lower.clone();
        for f in 0..self.durations.len() {
            let src = upper.at(f, current);
            for (d, s) in lower.at_mut(f, current).chunks_exact_mut(4).zip(src.chunks_exact(4)) {
                let a = ((s[3] as u32 * upper.opacity as u32 + 127) / 255) as u8;
                let out = over([d[0], d[1], d[2], d[3]], [s[0], s[1], s[2], a]);
                d.copy_from_slice(&out);
            }
        }
        let lower_after = lower.clone();
        self.active = index - 1;
        self.push_edit(Edit::Merge { index, upper, lower_before, lower_after });
        self.mark_dirty(self.bounds());
        Ok(())
    }

    // View-ish properties are deliberately not part of undo history, as in Aseprite.

    pub fn set_layer_visible(&mut self, index: usize, visible: bool) -> Result<(), PixelError> {
        self.check_index(index)?;
        self.layers[index].visible = visible;
        self.touch_all();
        Ok(())
    }

    pub fn set_layer_locked(&mut self, index: usize, locked: bool) -> Result<(), PixelError> {
        self.check_index(index)?;
        self.layers[index].locked = locked;
        self.revision = self.revision.wrapping_add(1);
        Ok(())
    }

    pub fn set_layer_opacity(&mut self, index: usize, opacity: u8) -> Result<(), PixelError> {
        self.check_index(index)?;
        self.layers[index].opacity = opacity;
        self.touch_all();
        Ok(())
    }

    pub fn set_layer_name(&mut self, index: usize, name: &str) -> Result<(), PixelError> {
        self.check_index(index)?;
        let name = name.trim();
        if !name.is_empty() {
            self.layers[index].name = name.chars().take(64).collect();
            self.revision = self.revision.wrapping_add(1);
        }
        Ok(())
    }

    /// A small copy of one layer for the layer list: at most `max` pixels on
    /// its longer side, sampled without smoothing. Returns width, height, RGBA.
    pub fn layer_thumbnail(&self, index: usize, max: u32) -> Option<(u32, u32, Vec<u8>)> {
        Some(self.thumbnail(&self.layers.get(index)?.pixels, max))
    }

    /// `src` (a canvas-sized image) shrunk to at most `max` pixels on its longer side.
    pub(crate) fn thumbnail(&self, src: &[u8], max: u32) -> (u32, u32, Vec<u8>) {
        let max = max.max(1);
        let longer = self.width.max(self.height);
        let (tw, th) = if longer <= max { (self.width, self.height) } else { ((self.width * max / longer).max(1), (self.height * max / longer).max(1)) };
        let mut out = Vec::with_capacity((tw * th * 4) as usize);
        for y in 0..th {
            for x in 0..tw {
                // The pixel under the centre of each thumbnail pixel.
                let sx = ((2 * x + 1) * self.width / (2 * tw)) as usize;
                let sy = ((2 * y + 1) * self.height / (2 * th)) as usize;
                let i = (sy * self.width as usize + sx) * 4;
                out.extend_from_slice(&src[i..i + 4]);
            }
        }
        (tw, th, out)
    }

    // ---- undo / redo -----------------------------------------------------

    fn layer_index_by_id(&self, id: u32) -> Option<usize> {
        self.layers.iter().position(|l| l.id == id)
    }

    fn apply(&mut self, edit: &Edit, forward: bool) {
        match edit {
            Edit::Pixels { layer, rect, before, after } => {
                if let Some(i) = self.layer_index_by_id(*layer) {
                    let data = if forward { after } else { before };
                    paste_rect(&mut self.layers[i].pixels, self.width, *rect, data);
                    self.active = i;
                    self.mark_dirty(*rect);
                    return;
                }
            }
            Edit::Insert { index, layer } => {
                if forward {
                    self.layers.insert(*index, layer.clone());
                    self.active = *index;
                } else {
                    self.layers.remove(*index);
                    self.active = index.saturating_sub(1);
                }
            }
            Edit::Remove { index, layer } => {
                if forward {
                    self.layers.remove(*index);
                    self.active = index.saturating_sub(1);
                } else {
                    self.layers.insert(*index, layer.clone());
                    self.active = *index;
                }
            }
            Edit::Move { from, to } => {
                let (a, b) = if forward { (*from, *to) } else { (*to, *from) };
                let layer = self.layers.remove(a);
                self.layers.insert(b, layer);
                self.active = b;
            }
            Edit::Resize { from, to, before, after } => {
                if forward {
                    self.set_canvas(*to, after);
                } else {
                    self.set_canvas(*from, before);
                }
            }
            Edit::Merge { index, upper, lower_before, lower_after } => {
                if forward {
                    self.layers.remove(*index);
                    self.layers[*index - 1] = lower_after.clone();
                    self.active = *index - 1;
                } else {
                    self.layers[*index - 1] = lower_before.clone();
                    self.layers.insert(*index, upper.clone());
                    self.active = *index;
                }
            }
            Edit::FrameInsert { .. } | Edit::FrameRemove { .. } | Edit::FrameMove { .. } => self.apply_frames(edit, forward),
        }
        self.active = self.active.min(self.layers.len().saturating_sub(1));
        self.mark_dirty(self.bounds());
    }

    pub fn undo(&mut self) -> bool {
        self.stroke_cancel();
        let Some(step) = self.undo.pop() else { return false };
        self.go_to(step.after);
        self.apply(&step.edit, false);
        self.go_to(step.before);
        self.redo.push(step);
        self.revision = self.revision.wrapping_add(1);
        true
    }

    pub fn redo(&mut self) -> bool {
        self.stroke_cancel();
        let Some(step) = self.redo.pop() else { return false };
        self.go_to(step.before);
        self.apply(&step.edit, true);
        self.go_to(step.after);
        self.undo.push(step);
        self.revision = self.revision.wrapping_add(1);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rect_math() {
        let a = Rect::from_points(5, 5, 2, 3);
        assert_eq!(a, Rect::new(2, 3, 4, 3));
        assert_eq!(a.union(Rect::EMPTY), a);
        assert_eq!(a.union(Rect::new(0, 0, 1, 1)), Rect::new(0, 0, 6, 6));
        assert_eq!(a.intersect(Rect::new(4, 4, 10, 10)), Rect::new(4, 4, 2, 2));
        assert!(a.intersect(Rect::new(50, 50, 1, 1)).is_empty());
    }

    #[test]
    fn over_blending() {
        assert_eq!(over([10, 20, 30, 255], [0, 0, 0, 0]), [10, 20, 30, 255]);
        assert_eq!(over([10, 20, 30, 255], [1, 2, 3, 255]), [1, 2, 3, 255]);
        assert_eq!(over([0, 0, 0, 0], [9, 9, 9, 100]), [9, 9, 9, 100]);
        // 50% white over opaque black is mid grey, still opaque.
        assert_eq!(over([0, 0, 0, 255], [255, 255, 255, 128]), [128, 128, 128, 255]);
        // Two half-transparent layers accumulate alpha.
        assert_eq!(over([255, 0, 0, 128], [255, 0, 0, 128])[3], 192);
    }

    #[test]
    fn size_limits() {
        assert_eq!(Document::new(0, 4).unwrap_err(), PixelError::BadSize);
        assert_eq!(Document::new(4, MAX_SIZE + 1).unwrap_err(), PixelError::BadSize);
        assert!(Document::new(MAX_SIZE, 1).is_ok());
    }

    fn set(doc: &mut Document, layer: usize, x: u32, y: u32, c: Rgba) {
        let i = ((y * doc.width + x) * 4) as usize;
        doc.layers[layer].pixels[i..i + 4].copy_from_slice(&c);
        doc.mark_dirty(Rect::new(x as i32, y as i32, 1, 1));
    }

    #[test]
    fn composite_respects_order_visibility_opacity() {
        let mut doc = Document::new(2, 1).unwrap();
        doc.add_layer().unwrap();
        set(&mut doc, 0, 0, 0, [0, 0, 0, 255]);
        set(&mut doc, 1, 0, 0, [255, 255, 255, 255]);
        doc.flush();
        assert_eq!(&doc.composite()[0..4], [255, 255, 255, 255]);

        doc.set_layer_opacity(1, 128).unwrap();
        assert_eq!(doc.flush(), Some(Rect::new(0, 0, 2, 1)));
        assert_eq!(&doc.composite()[0..4], [128, 128, 128, 255]);
        assert_eq!(doc.pick(0, 0), [128, 128, 128, 255]);

        doc.set_layer_visible(1, false).unwrap();
        doc.flush();
        assert_eq!(&doc.composite()[0..4], [0, 0, 0, 255]);
        assert_eq!(doc.flush(), None);
        assert_eq!(doc.pick(-1, 0), [0; 4]);
    }

    #[test]
    fn layer_ops_undo_redo() {
        let mut doc = Document::new(2, 2).unwrap();
        let first = doc.layers[0].id;
        assert_eq!(doc.add_layer().unwrap(), 1);
        assert_eq!(doc.duplicate_layer(1).unwrap(), 2);
        assert_eq!(doc.layers.len(), 3);
        doc.move_layer(0, 2).unwrap();
        assert_eq!(doc.layers[2].id, first);
        assert_eq!(doc.active(), 2);
        doc.remove_layer(2).unwrap();
        assert_eq!(doc.layers.len(), 2);
        assert_eq!(doc.active(), 1);

        // Undo everything, back to a single original layer.
        while doc.undo() {}
        assert_eq!(doc.layers.len(), 1);
        assert_eq!(doc.layers[0].id, first);
        assert_eq!(doc.active(), 0);

        // Redo everything.
        while doc.redo() {}
        assert_eq!(doc.layers.len(), 2);
        assert!(doc.layers.iter().all(|l| l.id != first));

        assert_eq!(doc.remove_layer(9).unwrap_err(), PixelError::NoSuchLayer);
        doc.remove_layer(0).unwrap();
        assert_eq!(doc.remove_layer(0).unwrap_err(), PixelError::LastLayer);
    }

    #[test]
    fn merge_down_and_undo() {
        let mut doc = Document::new(1, 1).unwrap();
        doc.add_layer().unwrap();
        set(&mut doc, 0, 0, 0, [0, 0, 0, 255]);
        set(&mut doc, 1, 0, 0, [255, 255, 255, 255]);
        doc.set_layer_opacity(1, 128).unwrap();
        let before = doc.render();

        assert_eq!(doc.merge_down(0).unwrap_err(), PixelError::NothingBelow);
        doc.merge_down(1).unwrap();
        assert_eq!(doc.layers.len(), 1);
        assert_eq!(doc.render(), before, "merging must not change the picture");

        assert!(doc.undo());
        assert_eq!(doc.layers.len(), 2);
        assert_eq!(doc.layers[0].pixels, [0, 0, 0, 255]);
        assert_eq!(doc.render(), before);
        assert!(doc.redo());
        assert_eq!(doc.layers.len(), 1);
    }

    #[test]
    fn new_edit_clears_redo_and_revision_moves() {
        let mut doc = Document::new(1, 1).unwrap();
        let r0 = doc.revision();
        doc.add_layer().unwrap();
        doc.undo();
        assert!(doc.can_redo());
        doc.add_layer().unwrap();
        assert!(!doc.can_redo());
        assert_ne!(doc.revision(), r0);
    }
}
