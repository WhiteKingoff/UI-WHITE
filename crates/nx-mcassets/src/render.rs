//! A tiny software renderer for inventory icons: layered sprites for flat items,
//! an orthographic z-buffered rasteriser for models made of boxes.
//!
//! Model space is the game's: one block is 16 units, x east, y up, z south.

use crate::model::{Display, Element};
use std::rc::Rc;

pub struct Image {
    pub w: u32,
    pub h: u32,
    pub rgba: Vec<u8>,
}

impl Image {
    /// Animated textures stack their frames vertically; icons use the first one.
    fn frame_height(&self) -> u32 {
        if self.h > self.w && self.h % self.w == 0 {
            self.w
        } else {
            self.h
        }
    }

    /// Nearest texel for `u`, `v` in 0..1.
    fn texel(&self, u: f32, v: f32) -> [u8; 4] {
        let x = ((u * self.w as f32) as i64).clamp(0, self.w as i64 - 1) as usize;
        let y = ((v * self.frame_height() as f32) as i64).clamp(0, self.frame_height() as i64 - 1) as usize;
        let i = (y * self.w as usize + x) * 4;
        [self.rgba[i], self.rgba[i + 1], self.rgba[i + 2], self.rgba[i + 3]]
    }
}

type V3 = [f32; 3];

fn rotate(p: V3, axis: usize, degrees: f32) -> V3 {
    let (s, c) = degrees.to_radians().sin_cos();
    match axis {
        0 => [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c],
        1 => [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c],
        _ => [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]],
    }
}

/// Corners of each face in the order top-left, top-right, bottom-right, bottom-left
/// of its texture, as indices into (from, to) per axis. Order: down, up, north, south, west, east.
const CORNERS: [[[usize; 3]; 4]; 6] = [
    [[0, 0, 1], [1, 0, 1], [1, 0, 0], [0, 0, 0]],
    [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]],
    [[1, 1, 0], [0, 1, 0], [0, 0, 0], [1, 0, 0]],
    [[0, 1, 1], [1, 1, 1], [1, 0, 1], [0, 0, 1]],
    [[0, 1, 0], [0, 1, 1], [0, 0, 1], [0, 0, 0]],
    [[1, 1, 1], [1, 1, 0], [1, 0, 0], [1, 0, 1]],
];

const NORMALS: [V3; 6] = [[0., -1., 0.], [0., 1., 0.], [0., 0., -1.], [0., 0., 1.], [-1., 0., 0.], [1., 0., 0.]];

/// The texture area a face shows when the model gives none: its own outline on the block.
fn default_uv(dir: usize, a: V3, b: V3) -> [f32; 4] {
    match dir {
        0 => [a[0], 16. - b[2], b[0], 16. - a[2]],
        1 => [a[0], a[2], b[0], b[2]],
        2 => [16. - b[0], 16. - b[1], 16. - a[0], 16. - a[1]],
        3 => [a[0], 16. - b[1], b[0], 16. - a[1]],
        4 => [a[2], 16. - b[1], b[2], 16. - a[1]],
        _ => [16. - b[2], 16. - b[1], 16. - a[2], 16. - a[1]],
    }
}

/// Brightness of a face: top lit, the icon's left side lighter than its right.
fn shade(n: V3) -> f32 {
    let pick = |v: f32, positive: f32, negative: f32| v * v * if v > 0. { positive } else { negative };
    pick(n[0], 0.8, 0.6) + pick(n[1], 1.0, 0.5) + pick(n[2], 0.8, 0.6)
}

pub struct Canvas {
    pub size: u32,
    pub rgba: Vec<u8>,
    depth: Vec<f32>,
}

impl Canvas {
    pub fn new(size: u32) -> Self {
        let n = (size * size) as usize;
        Canvas { size, rgba: vec![0; n * 4], depth: vec![f32::NEG_INFINITY; n] }
    }

    pub fn is_blank(&self) -> bool {
        self.rgba.chunks_exact(4).all(|p| p[3] == 0)
    }

    fn blend(&mut self, index: usize, c: [u8; 4]) {
        let d = &mut self.rgba[index * 4..index * 4 + 4];
        let (sa, da) = (c[3] as u32, d[3] as u32);
        let out = sa * 255 + da * (255 - sa);
        if out == 0 {
            return;
        }
        for i in 0..3 {
            d[i] = ((c[i] as u32 * sa * 255 + d[i] as u32 * da * (255 - sa)) / out) as u8;
        }
        d[3] = (out / 255) as u8;
    }

    /// Draws a sprite over everything, stretched to the whole canvas.
    pub fn flat(&mut self, image: &Image, tint: Option<[u8; 3]>) {
        for y in 0..self.size {
            for x in 0..self.size {
                let c = image.texel((x as f32 + 0.5) / self.size as f32, (y as f32 + 0.5) / self.size as f32);
                self.blend((y * self.size + x) as usize, tinted(c, tint, 1.0));
            }
        }
    }

    /// Draws box elements the way the inventory shows them.
    pub fn solid(
        &mut self,
        elements: &[Element],
        gui: &Display,
        lit: bool,
        mut texture: impl FnMut(&str) -> Option<Rc<Image>>,
        tint: impl Fn(i32) -> Option<[u8; 3]>,
    ) {
        let px = self.size as f32 / 16.;
        for e in elements {
            // Model space → screen, and the same without translation for normals.
            let spin = |mut p: V3| {
                if let Some(r) = &e.rotation {
                    p = rotate(p, r.axis, r.angle);
                }
                p
            };
            let place = |p: V3| {
                let mut p = p;
                if let Some(r) = &e.rotation {
                    let mut q = [p[0] - r.origin[0], p[1] - r.origin[1], p[2] - r.origin[2]];
                    q = rotate(q, r.axis, r.angle);
                    if r.rescale {
                        let k = 1. / r.angle.to_radians().cos().abs().max(0.01);
                        for (axis, v) in q.iter_mut().enumerate() {
                            if axis != r.axis {
                                *v *= k;
                            }
                        }
                    }
                    p = [q[0] + r.origin[0], q[1] + r.origin[1], q[2] + r.origin[2]];
                }
                let mut p = [(p[0] - 8.) * gui.scale[0], (p[1] - 8.) * gui.scale[1], (p[2] - 8.) * gui.scale[2]];
                // The game composes the rotation as X · Y · Z, so Z applies first.
                p = rotate(rotate(rotate(p, 2, gui.rotation[2]), 1, gui.rotation[1]), 0, gui.rotation[0]);
                [(p[0] + gui.translation[0] + 8.) * px, (8. - p[1] - gui.translation[1]) * px, p[2]]
            };

            for face in &e.faces {
                let Some(image) = texture(&face.texture) else { continue };
                let uv = face.uv.unwrap_or_else(|| default_uv(face.dir, e.from, e.to));
                let corners_uv = [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]];
                let turns = (face.rotation / 90 % 4) as usize;
                let light = if lit && e.shade { shade(spin(NORMALS[face.dir])) } else { 1.0 };
                let colour = tint(face.tint);

                let mut quad = [[0f32; 5]; 4];
                for (i, corner) in CORNERS[face.dir].iter().enumerate() {
                    let pick = |axis: usize| if corner[axis] == 0 { e.from[axis] } else { e.to[axis] };
                    let p = place([pick(0), pick(1), pick(2)]);
                    let t = corners_uv[(i + 4 - turns) % 4];
                    quad[i] = [p[0], p[1], p[2], t[0] / 16., t[1] / 16.];
                }
                for tri in [[0, 1, 2], [0, 2, 3]] {
                    self.triangle([quad[tri[0]], quad[tri[1]], quad[tri[2]]], &image, colour, light);
                }
            }
        }
    }

    fn triangle(&mut self, v: [[f32; 5]; 3], image: &Image, tint: Option<[u8; 3]>, light: f32) {
        let edge = |a: &[f32; 5], b: &[f32; 5], x: f32, y: f32| (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
        let area = edge(&v[0], &v[1], v[2][0], v[2][1]);
        if area.abs() < 1e-6 {
            return;
        }
        let bound = |f: fn(f32, f32) -> f32, i: usize, start: f32| v.iter().map(|p| p[i]).fold(start, f);
        let limit = self.size as f32;
        let (x0, x1) = (bound(f32::min, 0, limit).floor().max(0.), bound(f32::max, 0, 0.).ceil().min(limit));
        let (y0, y1) = (bound(f32::min, 1, limit).floor().max(0.), bound(f32::max, 1, 0.).ceil().min(limit));

        for y in y0 as u32..y1 as u32 {
            for x in x0 as u32..x1 as u32 {
                let (cx, cy) = (x as f32 + 0.5, y as f32 + 0.5);
                let w = [edge(&v[1], &v[2], cx, cy) / area, edge(&v[2], &v[0], cx, cy) / area, edge(&v[0], &v[1], cx, cy) / area];
                // Slightly generous so neighbouring faces leave no gaps between them.
                if w.iter().any(|&k| k < -1e-4) {
                    continue;
                }
                let mix = |i: usize| w[0] * v[0][i] + w[1] * v[1][i] + w[2] * v[2][i];
                let index = (y * self.size + x) as usize;
                let z = mix(2);
                // Ties go to the later face: overlays are listed after what they cover.
                if z < self.depth[index] - 1e-3 {
                    continue;
                }
                let c = image.texel(mix(3), mix(4));
                if c[3] == 0 {
                    continue;
                }
                self.depth[index] = z;
                self.blend(index, tinted(c, tint, light));
            }
        }
    }
}

fn tinted(c: [u8; 4], tint: Option<[u8; 3]>, light: f32) -> [u8; 4] {
    let t = tint.unwrap_or([255; 3]);
    let ch = |i: usize| (c[i] as f32 * t[i] as f32 / 255. * light).round().min(255.) as u8;
    [ch(0), ch(1), ch(2), c[3]]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Display, Element, Face};

    fn cube() -> Element {
        let names = ["down", "up", "north", "south", "west", "east"];
        Element {
            from: [0.; 3],
            to: [16.; 3],
            rotation: None,
            shade: true,
            faces: (0..6).map(|dir| Face { dir, uv: None, texture: names[dir].into(), rotation: 0, tint: -1 }).collect(),
        }
    }

    fn colour(name: &str) -> Option<Rc<Image>> {
        let c = match name {
            "up" => [255, 0, 0, 255],
            "north" => [0, 255, 0, 255],
            "east" => [0, 0, 255, 255],
            _ => [255, 255, 0, 255],
        };
        Some(Rc::new(Image { w: 1, h: 1, rgba: c.to_vec() }))
    }

    #[test]
    fn block_icon_shows_top_and_two_shaded_sides() {
        let mut canvas = Canvas::new(32);
        canvas.solid(&[cube()], &Display::BLOCK, true, colour, |_| None);
        let at = |x: usize, y: usize| canvas.rgba[(y * 32 + x) * 4..][..4].to_vec();
        // Top in the upper middle at full brightness, east on the left, north on the right.
        assert_eq!(at(16, 8), [255, 0, 0, 255]);
        assert_eq!(at(9, 20), [0, 0, 204, 255]);
        assert_eq!(at(23, 20), [0, 153, 0, 255]);
        // Corners of the icon stay empty; no hidden face shows through.
        assert_eq!(at(0, 0)[3], 0);
        assert_eq!(at(31, 31)[3], 0);
        assert!(canvas.rgba.chunks_exact(4).all(|p| p[3] == 0 || p[..3] != [255, 255, 0]));
        // The silhouette is the game's: 2 px margin at the sides of a 32 px icon.
        let row: Vec<bool> = (0..32).map(|x| at(x, 16)[3] != 0).collect();
        assert_eq!((row.iter().position(|&v| v), row.iter().rposition(|&v| v)), (Some(2), Some(29)));
    }

    #[test]
    fn flat_layers_tint_and_keep_transparency() {
        let mut canvas = Canvas::new(4);
        let base = Image { w: 2, h: 2, rgba: [[200, 200, 200, 255], [0, 0, 0, 0], [0, 0, 0, 0], [200, 200, 200, 255]].concat() };
        canvas.flat(&base, Some([255, 128, 0]));
        assert_eq!(&canvas.rgba[..4], [200, 100, 0, 255]);
        assert_eq!(canvas.rgba[2 * 4 + 3], 0);
        assert!(!canvas.is_blank() && Canvas::new(4).is_blank());
    }

    #[test]
    fn animated_textures_use_the_first_frame() {
        let strip = Image { w: 1, h: 2, rgba: vec![1, 2, 3, 255, 9, 9, 9, 255] };
        assert_eq!(strip.texel(0.5, 0.99), [1, 2, 3, 255]);
    }
}
