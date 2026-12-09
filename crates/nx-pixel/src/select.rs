//! Selection: a per-pixel mask that limits where tools paint and what the move
//! tool carries.
//!
//! The mask is editor state, not part of the image: it is neither saved nor
//! undone.

use crate::{copy_rect, Document, Edit, PixelError, Rect};

/// How a new shape combines with the selection already there.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum SelectMode {
    Replace = 0,
    Add = 1,
    Subtract = 2,
}

impl SelectMode {
    pub fn from_u8(v: u8) -> Option<SelectMode> {
        Some(match v {
            0 => SelectMode::Replace,
            1 => SelectMode::Add,
            2 => SelectMode::Subtract,
            _ => return None,
        })
    }
}

fn line(x0: i32, y0: i32, x1: i32, y1: i32, mut plot: impl FnMut(i32, i32)) {
    let (dx, dy) = ((x1 - x0).abs(), -(y1 - y0).abs());
    let (sx, sy) = (if x0 < x1 { 1 } else { -1 }, if y0 < y1 { 1 } else { -1 });
    let (mut x, mut y, mut err) = (x0, y0, dx + dy);
    loop {
        plot(x, y);
        if x == x1 && y == y1 {
            break;
        }
        let e2 = 2 * err;
        if e2 >= dy {
            err += dy;
            x += sx;
        }
        if e2 <= dx {
            err += dx;
            y += sy;
        }
    }
}

impl Document {
    /// One byte per pixel, 1 = selected; `None` when nothing is selected.
    pub fn selection(&self) -> Option<&[u8]> {
        self.selection.as_deref()
    }

    /// Changes whenever the selection does, so a view knows when to redraw it.
    pub fn selection_revision(&self) -> u32 {
        self.selection_rev
    }

    fn combine(&mut self, shape: Vec<u8>, mode: SelectMode) {
        let mask = match (self.selection.take(), mode) {
            (Some(mut old), SelectMode::Add) => {
                old.iter_mut().zip(&shape).for_each(|(o, s)| *o |= s);
                old
            }
            (Some(mut old), SelectMode::Subtract) => {
                old.iter_mut().zip(&shape).for_each(|(o, s)| *o &= 1 - s);
                old
            }
            (None, SelectMode::Subtract) => Vec::new(),
            (_, _) => shape,
        };
        self.selection = mask.contains(&1).then_some(mask);
        self.selection_rev = self.selection_rev.wrapping_add(1);
    }

    fn blank_mask(&self) -> Vec<u8> {
        vec![0; (self.width * self.height) as usize]
    }

    pub fn select_rect(&mut self, rect: Rect, mode: SelectMode) {
        let r = rect.intersect(self.bounds());
        let mut shape = self.blank_mask();
        let w = self.width as i32;
        for y in r.y..r.y + r.h {
            shape[(y * w + r.x) as usize..(y * w + r.x + r.w) as usize].fill(1);
        }
        self.combine(shape, mode);
    }

    /// Selects what a freehand outline encloses, together with the outline itself.
    pub fn select_polygon(&mut self, points: &[(i32, i32)], mode: SelectMode) {
        let (w, h) = (self.width as i32, self.height as i32);
        let mut shape = self.blank_mask();
        let n = points.len();
        if n == 0 {
            return self.combine(shape, mode);
        }
        // Even-odd fill, sampled at pixel centres; vertices sit at pixel centres too.
        let mut xs: Vec<f32> = Vec::new();
        for y in 0..h {
            xs.clear();
            for i in 0..n {
                let (a, b) = (points[i], points[(i + 1) % n]);
                let (ay, by) = (a.1 as f32, b.1 as f32);
                let fy = y as f32 + 0.01; // off the vertices, so none is counted twice
                if (ay <= fy) != (by <= fy) {
                    xs.push(a.0 as f32 + (fy - ay) / (by - ay) * (b.0 - a.0) as f32);
                }
            }
            xs.sort_by(|a, b| a.total_cmp(b));
            for pair in xs.chunks_exact(2) {
                let (x0, x1) = (pair[0].ceil().max(0.) as i32, pair[1].floor().min((w - 1) as f32) as i32);
                if x0 <= x1 {
                    shape[(y * w + x0) as usize..=(y * w + x1) as usize].fill(1);
                }
            }
        }
        for i in 0..n {
            let (a, b) = (points[i], points[(i + 1) % n]);
            line(a.0, a.1, b.0, b.1, |x, y| {
                if x >= 0 && y >= 0 && x < w && y < h {
                    shape[(y * w + x) as usize] = 1;
                }
            });
        }
        self.combine(shape, mode);
    }

    /// Magic wand: pixels of the active layer with the colour found at (x, y).
    pub fn select_similar(&mut self, x: i32, y: i32, contiguous: bool, mode: SelectMode) {
        let (w, h) = (self.width as i32, self.height as i32);
        let mut shape = self.blank_mask();
        let Some(layer) = self.layers.get(self.active) else { return };
        if x < 0 || y < 0 || x >= w || y >= h {
            return self.combine(shape, mode);
        }
        let px = &layer.pixels;
        let at = |i: usize| &px[i * 4..i * 4 + 4];
        let target = at((y * w + x) as usize).to_vec();
        let same = |i: usize| (at(i)[3] == 0 && target[3] == 0) || at(i) == &target[..];
        if contiguous {
            let mut stack = vec![(x, y)];
            while let Some((cx, cy)) = stack.pop() {
                if cx < 0 || cy < 0 || cx >= w || cy >= h {
                    continue;
                }
                let i = (cy * w + cx) as usize;
                if shape[i] == 1 || !same(i) {
                    continue;
                }
                shape[i] = 1;
                stack.extend([(cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)]);
            }
        } else {
            for (i, cell) in shape.iter_mut().enumerate() {
                *cell = same(i) as u8;
            }
        }
        self.combine(shape, mode);
    }

    pub fn select_all(&mut self) {
        self.selection = Some(vec![1; (self.width * self.height) as usize]);
        self.selection_rev = self.selection_rev.wrapping_add(1);
    }

    pub fn select_none(&mut self) {
        if self.selection.take().is_some() {
            self.selection_rev = self.selection_rev.wrapping_add(1);
        }
    }

    /// Moves the mask along with the pixels the move tool carried.
    pub(crate) fn shift_selection(&mut self, dx: i32, dy: i32) {
        let Some(old) = self.selection.take() else { return };
        let (w, h) = (self.width as i32, self.height as i32);
        let mut mask = self.blank_mask();
        for y in 0..h {
            for x in 0..w {
                let (nx, ny) = (x + dx, y + dy);
                if old[(y * w + x) as usize] == 1 && nx >= 0 && ny >= 0 && nx < w && ny < h {
                    mask[(ny * w + nx) as usize] = 1;
                }
            }
        }
        self.selection = mask.contains(&1).then_some(mask);
        self.selection_rev = self.selection_rev.wrapping_add(1);
    }

    /// Erases the selected pixels of the active layer. Returns true when anything changed.
    pub fn clear_selected(&mut self) -> Result<bool, PixelError> {
        self.stroke_cancel();
        let layer = self.editable_layer()?;
        let Some(mask) = &self.selection else { return Ok(false) };
        let rect = self.bounds();
        let before = copy_rect(&self.layers[layer].pixels, self.width, rect);
        let px = &mut self.layers[layer].pixels;
        for (i, _) in mask.iter().enumerate().filter(|(_, m)| **m == 1) {
            px[i * 4..i * 4 + 4].fill(0);
        }
        if *px == before {
            return Ok(false);
        }
        let after = px.clone();
        let id = self.layers[layer].id;
        self.mark_dirty(rect);
        self.push_edit(Edit::Pixels { layer: id, rect, before, after });
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{StrokeOpts, Tool};

    fn opts(tool: Tool) -> StrokeOpts {
        StrokeOpts { tool, color: [255, 0, 0, 255], size: 1, round: false, filled: true, pixel_perfect: false, mirror_x: false, mirror_y: false }
    }

    fn selected(doc: &Document) -> Vec<usize> {
        doc.selection().map_or(Vec::new(), |m| m.iter().enumerate().filter(|(_, v)| **v == 1).map(|(i, _)| i).collect())
    }

    fn painted(doc: &Document) -> Vec<usize> {
        doc.layers()[0].pixels.chunks_exact(4).enumerate().filter(|(_, p)| p[3] != 0).map(|(i, _)| i).collect()
    }

    #[test]
    fn rect_modes_combine() {
        let mut doc = Document::new(4, 4).unwrap();
        doc.select_rect(Rect::new(0, 0, 2, 2), SelectMode::Replace);
        assert_eq!(selected(&doc), [0, 1, 4, 5]);
        doc.select_rect(Rect::new(3, 3, 5, 5), SelectMode::Add);
        assert_eq!(selected(&doc), [0, 1, 4, 5, 15]);
        doc.select_rect(Rect::new(0, 0, 1, 4), SelectMode::Subtract);
        assert_eq!(selected(&doc), [1, 5, 15]);
        doc.select_rect(Rect::new(0, 0, 4, 4), SelectMode::Subtract);
        assert!(doc.selection().is_none());
        doc.select_rect(Rect::new(9, 9, 2, 2), SelectMode::Replace);
        assert!(doc.selection().is_none());
    }

    #[test]
    fn tools_stay_inside_the_selection() {
        let mut doc = Document::new(4, 4).unwrap();
        doc.select_rect(Rect::new(1, 1, 2, 2), SelectMode::Replace);
        doc.stroke_begin(opts(Tool::Rect), 0, 0).unwrap();
        doc.stroke_move(3, 3);
        assert!(doc.stroke_end());
        assert_eq!(painted(&doc), [5, 6, 9, 10]);

        doc.select_rect(Rect::new(0, 0, 4, 1), SelectMode::Replace);
        assert!(doc.fill(0, 0, [0, 0, 255, 255], false).unwrap());
        assert_eq!(painted(&doc), [0, 1, 2, 3, 5, 6, 9, 10]);

        doc.select_rect(Rect::new(0, 0, 2, 2), SelectMode::Replace);
        assert!(doc.clear_selected().unwrap());
        assert_eq!(painted(&doc), [2, 3, 6, 9, 10]);
        assert!(doc.undo());
        assert_eq!(painted(&doc), [0, 1, 2, 3, 5, 6, 9, 10]);
    }

    #[test]
    fn move_carries_only_the_selection() {
        let mut doc = Document::new(4, 2).unwrap();
        doc.fill(0, 0, [255, 0, 0, 255], false).unwrap(); // everything red
        doc.select_rect(Rect::new(0, 0, 1, 1), SelectMode::Replace);
        doc.clear_selected().unwrap();
        doc.select_rect(Rect::new(1, 0, 1, 2), SelectMode::Replace);
        doc.stroke_begin(opts(Tool::Move), 1, 0).unwrap();
        doc.stroke_move(0, 0);
        assert!(doc.stroke_end());
        // The column moved one left, leaving a hole where it was.
        assert_eq!(painted(&doc), [0, 2, 3, 4, 6, 7]);
        assert_eq!(selected(&doc), [0, 4]);
    }

    #[test]
    fn wand_and_lasso() {
        let mut doc = Document::new(4, 4).unwrap();
        doc.select_rect(Rect::new(0, 0, 2, 4), SelectMode::Replace);
        doc.fill(0, 0, [255, 0, 0, 255], false).unwrap();
        doc.select_rect(Rect::new(3, 3, 1, 1), SelectMode::Replace);
        doc.fill(3, 3, [255, 0, 0, 255], false).unwrap();

        doc.select_similar(0, 0, true, SelectMode::Replace);
        assert_eq!(selected(&doc), [0, 1, 4, 5, 8, 9, 12, 13]);
        doc.select_similar(0, 0, false, SelectMode::Replace);
        assert_eq!(selected(&doc), [0, 1, 4, 5, 8, 9, 12, 13, 15]);
        doc.select_similar(2, 0, true, SelectMode::Replace);
        assert_eq!(selected(&doc), [2, 3, 6, 7, 10, 11, 14]);

        // A triangle: its outline and what it encloses.
        doc.select_polygon(&[(0, 0), (3, 0), (0, 3)], SelectMode::Replace);
        assert_eq!(selected(&doc), [0, 1, 2, 3, 4, 5, 6, 8, 9, 12]);
        doc.select_none();
        assert!(doc.selection().is_none());
    }

    #[test]
    fn dither_paints_every_other_pixel() {
        let mut doc = Document::new(4, 1).unwrap();
        doc.stroke_begin(opts(Tool::Dither), 0, 0).unwrap();
        doc.stroke_move(3, 0);
        assert!(doc.stroke_end());
        assert_eq!(painted(&doc), [0, 2]);
    }
}
