//! Pasting pixels and transforming the selection: flips, quarter turns and
//! nearest-neighbour scaling.
//!
//! A transform lifts the selected pixels of the active layer (or, with nothing
//! selected, everything drawn on it), clears where they were and puts the
//! result down like the move tool does: transparent pixels cover nothing.

use crate::{over, Document, Edit, PixelError, Rect};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Turn {
    FlipX = 0,
    FlipY = 1,
    /// A quarter turn clockwise.
    Right = 2,
    /// A quarter turn counter-clockwise.
    Left = 3,
}

impl Turn {
    pub fn from_u8(v: u8) -> Option<Turn> {
        Some(match v {
            0 => Turn::FlipX,
            1 => Turn::FlipY,
            2 => Turn::Right,
            3 => Turn::Left,
            _ => return None,
        })
    }
}

impl Document {
    /// Records the difference between `before` and the layer as one undo step.
    fn commit(&mut self, layer: usize, before: Vec<u8>) -> bool {
        if self.layers[layer].pixels == before {
            return false;
        }
        let rect = self.bounds();
        let after = self.layers[layer].pixels.clone();
        let id = self.layers[layer].id;
        self.mark_dirty(rect);
        self.push_edit(Edit::Pixels { layer: id, rect, before, after });
        true
    }

    /// Draws a `w`×`h` RGBA image over the active layer with its top-left at
    /// (x, y), inside the selection only. Returns true when anything changed.
    pub fn paste(&mut self, x: i32, y: i32, w: u32, h: u32, rgba: &[u8]) -> Result<bool, PixelError> {
        self.stroke_cancel();
        let layer = self.editable_layer()?;
        if rgba.len() != (w as usize) * (h as usize) * 4 {
            return Err(PixelError::BadSize);
        }
        let dw = self.width as i32;
        let area = Rect::new(x, y, w as i32, h as i32).intersect(self.bounds());
        let before = self.layers[layer].pixels.clone();
        let mask = self.selection.as_deref();
        let px = &mut self.layers[layer].pixels;
        for dy in area.y..area.y + area.h {
            for dx in area.x..area.x + area.w {
                let d = (dy * dw + dx) as usize;
                if mask.is_some_and(|m| m[d] == 0) {
                    continue;
                }
                let s = (((dy - y) * w as i32 + (dx - x)) * 4) as usize;
                let out = over([px[d * 4], px[d * 4 + 1], px[d * 4 + 2], px[d * 4 + 3]], [rgba[s], rgba[s + 1], rgba[s + 2], rgba[s + 3]]);
                px[d * 4..d * 4 + 4].copy_from_slice(&out);
            }
        }
        Ok(self.commit(layer, before))
    }

    /// What a copy takes: the selected pixels of the active layer (or all of
    /// it), cut to their bounds. None when there is nothing to take.
    pub fn copy_selected(&self) -> Option<(Rect, Vec<u8>)> {
        let rect = self.transform_bounds();
        if rect.is_empty() {
            return None;
        }
        let w = self.width as i32;
        let mut out = crate::copy_rect(&self.layers[self.active].pixels, self.width, rect);
        if let Some(mask) = &self.selection {
            for y in 0..rect.h {
                for x in 0..rect.w {
                    if mask[((rect.y + y) * w + rect.x + x) as usize] == 0 {
                        let i = ((y * rect.w + x) * 4) as usize;
                        out[i..i + 4].fill(0);
                    }
                }
            }
        }
        // A selection over empty pixels has nothing to give.
        out.chunks_exact(4).any(|p| p[3] != 0).then_some((rect, out))
    }

    /// Puts a `w`×`h` RGBA image on a new layer above the active one with its
    /// top-left at (x, y), and selects what was pasted so the move tool carries
    /// it. Returns false when none of it lands on the canvas.
    pub fn paste_layer(&mut self, x: i32, y: i32, w: u32, h: u32, rgba: &[u8]) -> Result<bool, PixelError> {
        self.stroke_cancel();
        if rgba.len() != (w as usize) * (h as usize) * 4 {
            return Err(PixelError::BadSize);
        }
        let dw = self.width as i32;
        let area = Rect::new(x, y, w as i32, h as i32).intersect(self.bounds());
        let mut pixels = vec![0u8; (self.width * self.height * 4) as usize];
        let mut mask = vec![0u8; (self.width * self.height) as usize];
        for dy in area.y..area.y + area.h {
            for dx in area.x..area.x + area.w {
                let s = (((dy - y) * w as i32 + (dx - x)) * 4) as usize;
                if rgba[s + 3] == 0 {
                    continue;
                }
                let d = (dy * dw + dx) as usize;
                pixels[d * 4..d * 4 + 4].copy_from_slice(&rgba[s..s + 4]);
                mask[d] = 1;
            }
        }
        if !mask.contains(&1) {
            return Ok(false);
        }
        let name = format!("Paste {}", self.next_id);
        self.add_layer_with(name, pixels)?;
        self.selection = Some(mask);
        self.selection_rev = self.selection_rev.wrapping_add(1);
        Ok(true)
    }

    /// What a transform would act on: the bounds of the selection, or of
    /// everything drawn on the active layer when nothing is selected.
    pub fn transform_bounds(&self) -> Rect {
        let w = self.width as i32;
        let Some(layer) = self.layers.get(self.active) else { return Rect::EMPTY };
        let mut r = Rect::EMPTY;
        for i in 0..(self.width * self.height) as usize {
            let inside = match &self.selection {
                Some(mask) => mask[i] == 1,
                None => layer.pixels[i * 4 + 3] != 0,
            };
            if inside {
                r = r.union(Rect::new(i as i32 % w, i as i32 / w, 1, 1));
            }
        }
        r
    }

    /// Moves what [`transform_bounds`](Self::transform_bounds) covers into
    /// `dst`; `map` gives, for a pixel of `dst`, the source pixel inside the
    /// bounds it is taken from.
    fn remap(&mut self, dst: Rect, map: impl Fn(i32, i32) -> (i32, i32)) -> Result<bool, PixelError> {
        self.stroke_cancel();
        let layer = self.editable_layer()?;
        let src = self.transform_bounds();
        if src.is_empty() || dst.is_empty() {
            return Ok(false);
        }
        let (w, h) = (self.width as i32, self.height as i32);
        let before = self.layers[layer].pixels.clone();
        let old_mask = self.selection.take();
        let lifted = |i: usize| old_mask.as_ref().map_or(true, |m| m[i] == 1);

        let px = &mut self.layers[layer].pixels;
        for y in src.y..src.y + src.h {
            for x in src.x..src.x + src.w {
                let i = (y * w + x) as usize;
                if lifted(i) {
                    px[i * 4..i * 4 + 4].fill(0);
                }
            }
        }
        let mut mask = old_mask.as_ref().map(|_| vec![0u8; (w * h) as usize]);
        for v in 0..dst.h {
            for u in 0..dst.w {
                let (x, y) = (dst.x + u, dst.y + v);
                if x < 0 || y < 0 || x >= w || y >= h {
                    continue;
                }
                let (s, t) = map(u, v);
                if s < 0 || t < 0 || s >= src.w || t >= src.h {
                    continue;
                }
                let from = ((src.y + t) * w + src.x + s) as usize;
                if !lifted(from) {
                    continue;
                }
                let to = (y * w + x) as usize;
                if let Some(mask) = &mut mask {
                    mask[to] = 1;
                }
                if before[from * 4 + 3] != 0 {
                    px[to * 4..to * 4 + 4].copy_from_slice(&before[from * 4..from * 4 + 4]);
                }
            }
        }
        if old_mask.is_some() {
            self.selection = mask.filter(|m| m.contains(&1));
            self.selection_rev = self.selection_rev.wrapping_add(1);
        }
        Ok(self.commit(layer, before))
    }

    /// Flips or turns the selection in place; a turn keeps its centre.
    pub fn turn(&mut self, turn: Turn) -> Result<bool, PixelError> {
        let src = self.transform_bounds();
        let (sw, sh) = (src.w, src.h);
        // Kept inside the canvas where it fits, so a turn near the edge loses nothing.
        let fit = |at: i32, len: i32, max: i32| if len <= max { at.clamp(0, max - len) } else { at };
        let turned = Rect::new(fit(src.x + (sw - sh) / 2, sh, self.width as i32), fit(src.y + (sh - sw) / 2, sw, self.height as i32), sh, sw);
        match turn {
            Turn::FlipX => self.remap(src, |u, v| (sw - 1 - u, v)),
            Turn::FlipY => self.remap(src, |u, v| (u, sh - 1 - v)),
            Turn::Right => self.remap(turned, |u, v| (v, sh - 1 - u)),
            Turn::Left => self.remap(turned, |u, v| (sw - 1 - v, u)),
        }
    }

    /// Stretches the selection to fill `dst`, without smoothing.
    pub fn scale_to(&mut self, dst: Rect) -> Result<bool, PixelError> {
        let src = self.transform_bounds();
        if dst.w <= 0 || dst.h <= 0 {
            return Ok(false);
        }
        let (sw, sh, dw, dh) = (src.w as i64, src.h as i64, dst.w as i64, dst.h as i64);
        self.remap(dst, |u, v| ((u as i64 * sw / dw) as i32, (v as i64 * sh / dh) as i32))
    }
}

#[cfg(test)]
mod paste_tests {
    use crate::{Document, StrokeOpts, Tool, Rect, SelectMode};

    #[test]
    fn copy_and_paste_as_a_selected_layer() {
        let mut doc = Document::new(4, 4).unwrap();
        doc.stroke_begin(StrokeOpts { size: 2, ..StrokeOpts::new(Tool::Pencil, [9, 9, 9, 255]) }, 1, 1).unwrap();
        doc.stroke_end();
        doc.select_rect(Rect::new(0, 0, 1, 4), SelectMode::Replace);
        let (rect, px) = doc.copy_selected().unwrap();
        assert_eq!(rect, Rect::new(0, 0, 1, 4));
        assert_eq!(px.chunks(4).filter(|p| p[3] != 0).count(), 2);
        doc.select_none();
        let (rect, px) = doc.copy_selected().unwrap();
        assert_eq!(rect, Rect::new(0, 0, 2, 2));
        assert!(doc.paste_layer(2, 2, 2, 2, &px).unwrap());
        assert_eq!(doc.layers().len(), 2);
        assert_eq!(doc.active(), 1);
        assert_eq!(doc.selection().unwrap().iter().filter(|m| **m == 1).count(), 4);
        assert_eq!(doc.pick(3, 3), [9, 9, 9, 255]);
        assert!(!doc.paste_layer(10, 10, 2, 2, &px).unwrap(), "off the canvas");
        doc.select_rect(Rect::new(3, 0, 1, 1), SelectMode::Replace);
        doc.set_active(0).unwrap();
        assert!(doc.copy_selected().is_none(), "nothing drawn there");
        doc.select_none();
        doc.undo();
        assert_eq!(doc.layers().len(), 1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::SelectMode;

    const R: [u8; 4] = [255, 0, 0, 255];
    const G: [u8; 4] = [0, 255, 0, 255];

    /// One letter per pixel of the first layer.
    fn show(doc: &Document) -> String {
        let px = &doc.layers()[0].pixels;
        px.chunks_exact(4).map(|p| if p[3] == 0 { '.' } else if p[0] == 255 { 'r' } else { 'g' }).collect()
    }

    /// 4×3 with "rg" on the first row and "r." on the second.
    fn sample() -> Document {
        let mut doc = Document::new(4, 3).unwrap();
        let image = [R, G, R, [0; 4]].concat();
        assert!(doc.paste(0, 0, 2, 2, &image).unwrap());
        assert_eq!(show(&doc), "rg..r.......");
        doc
    }

    #[test]
    fn paste_clips_and_undoes() {
        let mut doc = sample();
        assert!(doc.paste(3, 2, 2, 2, &[G, G, G, G].concat()).unwrap());
        assert_eq!(show(&doc), "rg..r......g");
        assert!(doc.undo());
        doc.select_rect(Rect::new(2, 0, 1, 3), SelectMode::Replace);
        assert!(doc.paste(1, 1, 2, 1, &[G, G].concat()).unwrap());
        assert_eq!(show(&doc), "rg..r.g.....");
        assert!(doc.paste(0, 0, 3, 1, &[0; 8]).is_err());
    }

    #[test]
    fn flips_and_turns() {
        let mut doc = sample();
        assert!(doc.turn(Turn::FlipX).unwrap());
        assert_eq!(show(&doc), "gr...r......");
        assert!(doc.turn(Turn::FlipY).unwrap());
        assert_eq!(show(&doc), ".r..gr......");
        assert!(doc.undo() && doc.undo());
        // rg / r.  turned clockwise is  rr / .g
        assert!(doc.turn(Turn::Right).unwrap());
        assert_eq!(show(&doc), "rr...g......");
        assert!(doc.turn(Turn::Left).unwrap());
        assert_eq!(show(&doc), "rg..r.......");
        // A 4×1 row at the top would stick out when turned, so it is pushed back in.
        let mut doc = Document::new(4, 4).unwrap();
        doc.paste(0, 0, 4, 1, &[R, G, G, G].concat()).unwrap();
        assert!(doc.turn(Turn::Right).unwrap());
        assert_eq!(show(&doc), ".r...g...g...g..");
    }

    #[test]
    fn scale_moves_the_selection_too() {
        let mut doc = sample();
        doc.select_rect(Rect::new(0, 0, 2, 1), SelectMode::Replace);
        assert!(doc.scale_to(Rect::new(0, 2, 4, 1)).unwrap());
        assert_eq!(show(&doc), "....r...rrgg");
        assert_eq!(doc.transform_bounds(), Rect::new(0, 2, 4, 1));
        assert!(!doc.scale_to(Rect::new(0, 2, 0, 1)).unwrap());
    }
}
