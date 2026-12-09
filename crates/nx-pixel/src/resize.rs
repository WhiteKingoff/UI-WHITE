//! Changing the canvas size: plain (content stays put, edges are cut or
//! padded) and 9-slice (corners kept as drawn, edges and middle stretched or
//! repeated to fill), as GUI panels and buttons are resized.
//!
//! Both apply to every layer at once and are one undo step.

use crate::{Document, Edit, PixelError, MAX_SIZE};

/// How the edges and the middle of a 9-slice fill their new length.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fill {
    /// Nearest-neighbour stretch.
    Stretch,
    /// The original strip repeated.
    Tile,
}

/// Where each new coordinate takes its pixel from along one axis, for a
/// 9-slice: the first `start` and the last `end` pixels are copied as they are.
fn slice_axis(old: u32, new: u32, start: u32, end: u32, fill: Fill) -> Vec<Option<u32>> {
    let middle_old = old - start - end;
    let middle_new = new - start - end;
    (0..new)
        .map(|x| {
            Some(if x < start {
                x
            } else if x >= new - end {
                old - (new - x)
            } else if middle_old == 0 {
                // Nothing in between: carry the nearer border pixel on.
                if x - start < middle_new / 2 { start.saturating_sub(1) } else { old - end }
            } else {
                let m = x - start;
                start
                    + match fill {
                        Fill::Stretch => (u64::from(m) * u64::from(middle_old) / u64::from(middle_new)) as u32,
                        Fill::Tile => m % middle_old,
                    }
            })
        })
        .collect()
}

/// Plain resize along one axis: content moved by `offset`, the rest empty.
fn shift_axis(old: u32, new: u32, offset: i32) -> Vec<Option<u32>> {
    (0..new as i64).map(|x| u32::try_from(x - i64::from(offset)).ok().filter(|&s| s < old)).collect()
}

impl Document {
    /// New canvas size; the old content is placed at (`dx`, `dy`) in it.
    pub fn resize_canvas(&mut self, width: u32, height: u32, dx: i32, dy: i32) -> Result<(), PixelError> {
        check_size(width, height)?;
        let xs = shift_axis(self.width, width, dx);
        let ys = shift_axis(self.height, height, dy);
        self.remap_canvas(width, height, &xs, &ys);
        Ok(())
    }

    /// 9-slice resize: `left`, `top`, `right` and `bottom` pixels from the
    /// edges are borders that keep their size; they must fit in both the old
    /// and the new size.
    #[allow(clippy::too_many_arguments)]
    pub fn nine_slice(&mut self, width: u32, height: u32, left: u32, top: u32, right: u32, bottom: u32, fill: Fill) -> Result<(), PixelError> {
        check_size(width, height)?;
        let fits = |a: u32, b: u32, old: u32, new: u32| a.checked_add(b).is_some_and(|sum| sum <= old && sum <= new);
        if !fits(left, right, self.width, width) || !fits(top, bottom, self.height, height) {
            return Err(PixelError::BadSize);
        }
        let xs = slice_axis(self.width, width, left, right, fill);
        let ys = slice_axis(self.height, height, top, bottom, fill);
        self.remap_canvas(width, height, &xs, &ys);
        Ok(())
    }

    /// Rebuilds every layer at the new size, taking pixel (x, y) from
    /// (`xs[x]`, `ys[y]`) of the old one, or leaving it empty.
    fn remap_canvas(&mut self, width: u32, height: u32, xs: &[Option<u32>], ys: &[Option<u32>]) {
        self.stroke_cancel();
        let (frames, current) = (self.frame_count(), self.frame());
        let before: Vec<Vec<Vec<u8>>> = self.layers.iter().map(|l| (0..frames).map(|f| l.at(f, current).to_vec()).collect()).collect();
        let ow = self.width as usize;
        let remap = |old: &Vec<u8>| {
                let mut out = vec![0u8; (width * height * 4) as usize];
                for (y, sy) in ys.iter().enumerate() {
                    let Some(sy) = sy else { continue };
                    for (x, sx) in xs.iter().enumerate() {
                        let Some(sx) = sx else { continue };
                        let s = (*sy as usize * ow + *sx as usize) * 4;
                        let d = (y * width as usize + x) * 4;
                        out[d..d + 4].copy_from_slice(&old[s..s + 4]);
                    }
                }
                out
        };
        let after: Vec<Vec<Vec<u8>>> = before.iter().map(|layer| layer.iter().map(remap).collect()).collect();
        let edit = Edit::Resize { from: (self.width, self.height), to: (width, height), before, after };
        self.apply(&edit, true);
        self.push_edit(edit);
    }

    /// Part of [`apply`](Self::apply): switches the canvas to one side of a resize.
    pub(crate) fn set_canvas(&mut self, (width, height): (u32, u32), pixels: &[Vec<Vec<u8>>]) {
        self.width = width;
        self.height = height;
        let current = self.frame();
        for (layer, frames) in self.layers.iter_mut().zip(pixels) {
            for (f, p) in frames.iter().enumerate() {
                layer.at_mut(f, current).clone_from(p);
            }
        }
        self.composite = vec![0; (width * height * 4) as usize];
        // Whatever was pending refers to the old size; `apply` marks the whole new canvas.
        self.dirty = crate::Rect::EMPTY;
        // The mask was for the old size.
        self.select_none();
    }
}

fn check_size(width: u32, height: u32) -> Result<(), PixelError> {
    if width == 0 || height == 0 || width > MAX_SIZE || height > MAX_SIZE {
        Err(PixelError::BadSize)
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc_from(w: u32, h: u32, rows: &[&str]) -> Document {
        let mut doc = Document::new(w, h).unwrap();
        for (y, row) in rows.iter().enumerate() {
            for (x, ch) in row.chars().enumerate() {
                let v = ch.to_digit(10).unwrap() as u8;
                let i = (y * w as usize + x) * 4;
                doc.layers[0].pixels[i..i + 4].copy_from_slice(&[v, 0, 0, if v == 0 { 0 } else { 255 }]);
            }
        }
        doc
    }

    fn rows(doc: &Document) -> Vec<String> {
        let w = doc.width() as usize;
        doc.layers()[0].pixels.chunks(w * 4).map(|row| row.chunks(4).map(|p| char::from(b'0' + p[0])).collect()).collect()
    }

    #[test]
    fn plain_resize_pads_and_cuts() {
        let mut doc = doc_from(3, 2, &["123", "456"]);
        doc.resize_canvas(4, 3, 1, 1).unwrap();
        assert_eq!(rows(&doc), ["0000", "0123", "0456"]);
        doc.resize_canvas(2, 2, -2, -1).unwrap();
        assert_eq!(rows(&doc), ["23", "56"]);
        assert!(doc.undo() && doc.undo());
        assert_eq!((doc.width(), doc.height()), (3, 2));
        assert_eq!(rows(&doc), ["123", "456"]);
        assert!(doc.redo());
        assert_eq!(rows(&doc), ["0000", "0123", "0456"]);
    }

    #[test]
    fn nine_slice_keeps_corners() {
        // 1-pixel border, a 2-pixel middle: 1 and 2 alternate in it.
        let mut doc = doc_from(4, 3, &["5665", "7127", "5885"]);
        doc.nine_slice(7, 4, 1, 1, 1, 1, Fill::Tile).unwrap();
        assert_eq!(rows(&doc), ["5666665", "7121217", "7121217", "5888885"]);
        doc.undo();
        doc.nine_slice(6, 3, 1, 1, 1, 1, Fill::Stretch).unwrap();
        assert_eq!(rows(&doc), ["566665", "711227", "588885"]);
        // Shrinking works too, as long as the borders fit.
        doc.undo();
        doc.nine_slice(2, 2, 1, 1, 1, 1, Fill::Stretch).unwrap();
        assert_eq!(rows(&doc), ["55", "55"]);
    }

    #[test]
    fn nine_slice_rejects_borders_that_do_not_fit() {
        let mut doc = Document::new(4, 4).unwrap();
        assert_eq!(doc.nine_slice(3, 8, 2, 1, 2, 1, Fill::Stretch), Err(PixelError::BadSize));
        assert_eq!(doc.nine_slice(8, 8, 3, 1, 2, 1, Fill::Stretch), Err(PixelError::BadSize));
        assert_eq!(doc.nine_slice(0, 8, 1, 1, 1, 1, Fill::Stretch), Err(PixelError::BadSize));
        assert!(!doc.can_undo());
    }

    #[test]
    fn resize_drops_the_selection() {
        let mut doc = Document::new(4, 4).unwrap();
        doc.select_all();
        doc.resize_canvas(5, 5, 0, 0).unwrap();
        assert!(doc.selection().is_none());
    }
}
