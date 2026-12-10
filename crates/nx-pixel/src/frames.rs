//! Animation frames.
//!
//! Every layer has pixels for every frame. The current frame's live in
//! [`Layer::pixels`], where every tool already works on them; the others wait in
//! `Layer::cels`, whose entry for the current frame stays empty. Adding, removing
//! and moving a frame is one undo step each. Switching frames is not, but undoing
//! an edit first returns to the frame it was made in.
//!
//! Minecraft animates a texture drawn as a vertical strip of frames with a
//! `.png.mcmeta` next to it that gives the frame times in ticks.

use crate::{encode_png, Document, Edit, PixelError};
use std::mem::take;

pub const MAX_FRAMES: usize = 256;
/// One game tick: the unit of Minecraft's animation times.
pub const TICK_MS: u32 = 50;
/// A new document's frame time: two ticks.
pub const DEFAULT_DURATION: u32 = 100;

impl Document {
    pub fn frame_count(&self) -> usize {
        self.durations.len()
    }

    /// Index of the frame being edited.
    pub fn frame(&self) -> usize {
        self.frame
    }

    /// How long each frame shows, in milliseconds.
    pub fn durations(&self) -> &[u32] {
        &self.durations
    }

    fn check_frame(&self, f: usize) -> Result<(), PixelError> {
        if f < self.frame_count() {
            Ok(())
        } else {
            Err(PixelError::NoSuchFrame)
        }
    }

    /// Shows and edits another frame. Not an undo step.
    pub fn set_frame(&mut self, f: usize) -> Result<(), PixelError> {
        self.check_frame(f)?;
        self.stroke_cancel();
        self.go_to(f);
        Ok(())
    }

    /// Swaps frame `f` into the layers' pixels.
    pub(crate) fn go_to(&mut self, f: usize) {
        if f == self.frame || f >= self.frame_count() {
            return;
        }
        let current = self.frame;
        for layer in &mut self.layers {
            layer.cels[current] = take(&mut layer.pixels);
            layer.pixels = take(&mut layer.cels[f]);
        }
        self.frame = f;
        self.mark_dirty(self.bounds());
    }

    /// A blank layer's frames: empty for the current one, transparent for the rest.
    pub(crate) fn blank_cels(&self) -> Vec<Vec<u8>> {
        let n = (self.width * self.height * 4) as usize;
        (0..self.frame_count()).map(|f| if f == self.frame { Vec::new() } else { vec![0; n] }).collect()
    }

    /// Adds a frame after the current one and shows it: a copy of the current
    /// frame, or an empty one.
    pub fn add_frame(&mut self, duplicate: bool) -> Result<usize, PixelError> {
        if self.frame_count() >= MAX_FRAMES {
            return Err(PixelError::TooManyFrames);
        }
        self.stroke_cancel();
        let n = (self.width * self.height * 4) as usize;
        let cels = self.layers.iter().map(|l| if duplicate { l.pixels.clone() } else { vec![0; n] }).collect();
        let before = self.frame;
        let edit = Edit::FrameInsert { index: before + 1, cels, duration: self.durations[before] };
        self.apply(&edit, true);
        self.push_step(before, edit);
        Ok(self.frame)
    }

    pub fn remove_frame(&mut self, f: usize) -> Result<(), PixelError> {
        self.check_frame(f)?;
        if self.frame_count() == 1 {
            return Err(PixelError::LastFrame);
        }
        self.stroke_cancel();
        self.go_to(f);
        let cels = self.layers.iter().map(|l| l.pixels.clone()).collect();
        let edit = Edit::FrameRemove { index: f, cels, duration: self.durations[f] };
        self.apply(&edit, true);
        self.push_step(f, edit);
        Ok(())
    }

    pub fn move_frame(&mut self, from: usize, to: usize) -> Result<(), PixelError> {
        self.check_frame(from)?;
        self.check_frame(to)?;
        if from == to {
            return Ok(());
        }
        self.stroke_cancel();
        self.go_to(from);
        let edit = Edit::FrameMove { from, to };
        self.apply(&edit, true);
        self.push_step(from, edit);
        Ok(())
    }

    /// Not an undo step, like a layer's opacity.
    pub fn set_frame_duration(&mut self, f: usize, ms: u32) -> Result<(), PixelError> {
        self.check_frame(f)?;
        self.durations[f] = ms.clamp(10, 60_000);
        self.revision = self.revision.wrapping_add(1);
        Ok(())
    }

    /// Part of [`apply`](Self::apply) for the frame edits. Every frame is moved
    /// into `cels` first, so they can all be rearranged alike.
    pub(crate) fn apply_frames(&mut self, edit: &Edit, forward: bool) {
        let current = self.frame;
        for layer in &mut self.layers {
            layer.cels[current] = take(&mut layer.pixels);
        }
        let target = match (edit, forward) {
            (Edit::FrameInsert { index, cels, duration }, true) | (Edit::FrameRemove { index, cels, duration }, false) => {
                for (layer, cel) in self.layers.iter_mut().zip(cels) {
                    layer.cels.insert(*index, cel.clone());
                }
                self.durations.insert(*index, *duration);
                *index
            }
            (Edit::FrameInsert { index, .. }, false) | (Edit::FrameRemove { index, .. }, true) => {
                for layer in &mut self.layers {
                    layer.cels.remove(*index);
                }
                self.durations.remove(*index);
                index.saturating_sub(1)
            }
            (Edit::FrameMove { from, to }, _) => {
                let (a, b) = if forward { (*from, *to) } else { (*to, *from) };
                for layer in &mut self.layers {
                    let cel = layer.cels.remove(a);
                    layer.cels.insert(b, cel);
                }
                let d = self.durations.remove(a);
                self.durations.insert(b, d);
                b
            }
            _ => current,
        };
        let target = target.min(self.frame_count() - 1);
        for layer in &mut self.layers {
            layer.pixels = take(&mut layer.cels[target]);
        }
        self.frame = target;
    }

    /// Frame `f` flattened.
    pub fn render_frame(&self, f: usize) -> Option<Vec<u8>> {
        (f < self.frame_count()).then(|| (0..(self.width * self.height) as usize).flat_map(|i| self.composite_at(f, i)).collect())
    }

    /// Layer `l`'s pixels in frame `f` (a cel); `None` when either does not exist.
    fn cel(&self, l: usize, f: usize) -> Option<&[u8]> {
        let layer = self.layers.get(l)?;
        if f >= self.frame_count() {
            return None;
        }
        Some(if f == self.frame { &layer.pixels } else { &layer.cels[f] })
    }

    /// Which cels have anything drawn: one byte (0 or 1) per cel, layer by layer
    /// from the bottom, frames in order within a layer.
    pub fn cel_map(&self) -> Vec<u8> {
        let frames = self.frame_count();
        (0..self.layers.len())
            .flat_map(|l| (0..frames).map(move |f| (l, f)))
            .map(|(l, f)| u8::from(self.cel(l, f).is_some_and(|px| px.iter().skip(3).step_by(4).any(|&a| a != 0))))
            .collect()
    }

    /// A small copy of frame `f` for the timeline; see [`Document::layer_thumbnail`].
    pub fn frame_thumbnail(&self, f: usize, max: u32) -> Option<(u32, u32, Vec<u8>)> {
        Some(self.thumbnail(&self.render_frame(f)?, max))
    }

    /// Every frame flattened and stacked top to bottom: an animated Minecraft texture.
    pub fn export_strip(&self) -> Result<Vec<u8>, PixelError> {
        let pixels: Vec<u8> = (0..self.frame_count()).flat_map(|f| self.render_frame(f).unwrap_or_default()).collect();
        encode_png(self.width, self.height * self.frame_count() as u32, &pixels)
    }

    /// The `.png.mcmeta` for [`export_strip`](Self::export_strip): one frame time
    /// when every frame lasts the same, otherwise a time per frame. At least a tick.
    pub fn animation_mcmeta(&self) -> String {
        let ticks: Vec<u32> = self.durations.iter().map(|&ms| ((ms + TICK_MS / 2) / TICK_MS).max(1)).collect();
        if ticks.iter().all(|&t| t == ticks[0]) {
            format!("{{\n  \"animation\": {{\n    \"frametime\": {}\n  }}\n}}\n", ticks[0])
        } else {
            let frames: Vec<String> = ticks.iter().enumerate().map(|(i, t)| format!("      {{ \"index\": {i}, \"time\": {t} }}")).collect();
            format!("{{\n  \"animation\": {{\n    \"frames\": [\n{}\n    ]\n  }}\n}}\n", frames.join(",\n"))
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::{Document, StrokeOpts, Tool};

    fn dot(doc: &mut Document, x: i32, y: i32, color: [u8; 4]) {
        let opts = StrokeOpts::new(Tool::Pencil, color);
        doc.stroke_begin(opts, x, y).unwrap();
        doc.stroke_end();
    }

    fn at(doc: &Document, f: usize, x: usize) -> [u8; 4] {
        let p = doc.render_frame(f).unwrap();
        [p[x * 4], p[x * 4 + 1], p[x * 4 + 2], p[x * 4 + 3]]
    }

    const RED: [u8; 4] = [255, 0, 0, 255];
    const BLUE: [u8; 4] = [0, 0, 255, 255];

    #[test]
    fn frames_keep_their_own_pixels() {
        let mut doc = Document::new(4, 1).unwrap();
        assert_eq!((doc.frame_count(), doc.frame()), (1, 0));
        dot(&mut doc, 0, 0, RED);
        assert_eq!(doc.add_frame(true), Ok(1));
        dot(&mut doc, 1, 0, BLUE);
        assert_eq!(doc.add_frame(false), Ok(2));
        assert_eq!(doc.durations(), [100, 100, 100]);

        assert_eq!((at(&doc, 0, 0), at(&doc, 0, 1)), (RED, [0; 4]));
        assert_eq!((at(&doc, 1, 0), at(&doc, 1, 1)), (RED, BLUE));
        assert_eq!(at(&doc, 2, 0), [0; 4]);

        // A layer added now has every frame, all empty.
        doc.set_frame(1).unwrap();
        doc.add_layer().unwrap();
        dot(&mut doc, 3, 0, BLUE);
        assert_eq!(at(&doc, 1, 3), BLUE);
        assert_eq!(at(&doc, 0, 3), [0; 4]);
        doc.set_frame(0).unwrap();
        assert_eq!(doc.render(), doc.render_frame(0).unwrap());
    }

    #[test]
    fn undo_returns_to_the_frame_of_the_edit() {
        let mut doc = Document::new(2, 1).unwrap();
        doc.add_frame(false).unwrap();
        dot(&mut doc, 0, 0, RED);
        doc.set_frame(0).unwrap();
        assert!(doc.undo());
        assert_eq!(doc.frame(), 1);
        assert_eq!(at(&doc, 1, 0), [0; 4]);
        assert!(doc.redo());
        assert_eq!(at(&doc, 1, 0), RED);

        // Removing, moving and adding frames undo as single steps.
        doc.remove_frame(0).unwrap();
        assert_eq!((doc.frame_count(), at(&doc, 0, 0)), (1, RED));
        assert!(doc.undo());
        assert_eq!((doc.frame_count(), doc.frame()), (2, 0));
        assert_eq!((at(&doc, 0, 0), at(&doc, 1, 0)), ([0; 4], RED));
        doc.move_frame(1, 0).unwrap();
        assert_eq!((doc.frame(), at(&doc, 0, 0)), (0, RED));
        assert!(doc.undo());
        assert_eq!(at(&doc, 1, 0), RED);
        while doc.undo() {}
        assert_eq!(doc.frame_count(), 1);
        // Redo replays the frame, the dot and the move (the removal was undone before the move).
        while doc.redo() {}
        assert_eq!((doc.frame_count(), at(&doc, 0, 0), at(&doc, 1, 0)), (2, RED, [0; 4]));
        assert_eq!(doc.remove_frame(5), Err(crate::PixelError::NoSuchFrame));
    }

    #[test]
    fn merge_and_resize_cover_every_frame() {
        let mut doc = Document::new(2, 1).unwrap();
        doc.add_layer().unwrap();
        dot(&mut doc, 0, 0, RED);
        doc.add_frame(true).unwrap();
        dot(&mut doc, 1, 0, BLUE);
        doc.merge_down(1).unwrap();
        assert_eq!(doc.layers().len(), 1);
        assert_eq!((at(&doc, 0, 0), at(&doc, 0, 1)), (RED, [0; 4]));
        assert_eq!((at(&doc, 1, 0), at(&doc, 1, 1)), (RED, BLUE));
        assert!(doc.undo());
        assert_eq!(doc.layers().len(), 2);

        doc.resize_canvas(3, 1, 1, 0).unwrap();
        assert_eq!((at(&doc, 0, 1), at(&doc, 1, 2)), (RED, BLUE));
        assert!(doc.undo());
        assert_eq!(doc.width(), 2);
        assert_eq!(at(&doc, 1, 1), BLUE);
    }

    #[test]
    fn animated_sprites_survive_saving() {
        let mut doc = Document::new(2, 1).unwrap();
        dot(&mut doc, 0, 0, RED);
        doc.add_frame(false).unwrap();
        dot(&mut doc, 1, 0, BLUE);
        doc.set_frame_duration(1, 250).unwrap();
        let loaded = Document::load_nxs(&doc.save_nxs().unwrap()).unwrap();
        assert_eq!((loaded.frame_count(), loaded.frame(), loaded.durations()), (2, 0, &[100, 250][..]));
        assert_eq!(loaded.render_frame(0), doc.render_frame(0));
        assert_eq!(loaded.render_frame(1), doc.render_frame(1));
        // Single-frame sprites keep the old format, so older versions still open them.
        let single = Document::new(1, 1).unwrap().save_nxs().unwrap();
        let entries = crate::zip::read(&single).unwrap();
        let json = entries.iter().find(|(n, _)| n == "doc.json").unwrap().1;
        assert!(String::from_utf8_lossy(json).contains("\"version\": 1"));
    }

    #[test]
    fn strip_and_mcmeta() {
        let mut doc = Document::new(1, 1).unwrap();
        dot(&mut doc, 0, 0, RED);
        doc.add_frame(false).unwrap();
        let (w, h, pixels) = crate::decode_png(&doc.export_strip().unwrap()).unwrap();
        assert_eq!((w, h, pixels), (1, 2, vec![255, 0, 0, 255, 0, 0, 0, 0]));
        assert_eq!(doc.animation_mcmeta(), "{\n  \"animation\": {\n    \"frametime\": 2\n  }\n}\n");
        doc.set_frame_duration(1, 520).unwrap();
        assert_eq!(
            doc.animation_mcmeta(),
            "{\n  \"animation\": {\n    \"frames\": [\n      { \"index\": 0, \"time\": 2 },\n      { \"index\": 1, \"time\": 10 }\n    ]\n  }\n}\n"
        );
    }
}

#[cfg(test)]
mod cel_tests {
    use crate::Document;

    #[test]
    fn cel_map_tells_drawn_cels() {
        let mut doc = Document::new(4, 4).unwrap();
        doc.add_layer().unwrap();
        doc.add_frame(false).unwrap();
        // Draw on the top layer in frame 1 only.
        let top = doc.layers.len() - 1;
        doc.layers[top].pixels[3] = 255;
        assert_eq!(doc.cel_map(), vec![0, 0, 0, 1]);
        doc.set_frame(0).unwrap();
        assert_eq!(doc.cel_map(), vec![0, 0, 0, 1]);
    }
}

#[cfg(test)]
mod name_tests {
    use crate::{set_layer_words, Document};

    #[test]
    fn layers_are_named_in_the_ui_language() {
        set_layer_words("Слой {}", "{} (копия)");
        let mut doc = Document::new(2, 2).unwrap();
        doc.add_layer().unwrap();
        doc.duplicate_layer(1).unwrap();
        let names: Vec<_> = doc.layers.iter().map(|l| l.name.clone()).collect();
        assert_eq!(names, ["Слой 1", "Слой 2", "Слой 2 (копия)"]);
        // A template without its placeholder falls back to English.
        set_layer_words("Слой", "");
        assert_eq!(crate::layer_name(3), "Layer 3");
        set_layer_words("", "");
    }
}
