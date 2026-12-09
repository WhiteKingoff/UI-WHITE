//! Pictures for a BetterHud compass: the eight directions, the dots between
//! them and the marker over the middle. Drawn here in a small pixel font of our
//! own, so nothing of the plugin's or the game's is copied. Every picture is
//! 16×16; the letters sit in its middle, so none needs a `y` offset.
//!
//! `apps/desktop/src/features/hud/compass.ts` draws the same for the preview.

/// 5×7 letters, `#` for ink.
const N: [&str; 7] = ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"];
const S: [&str; 7] = [".###.", "#...#", "#....", ".###.", "....#", "#...#", ".###."];
const E: [&str; 7] = ["#####", "#....", "#....", "####.", "#....", "#....", "#####"];
const W: [&str; 7] = ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"];

const SIZE: usize = 16;
const SHADOW: [u8; 4] = [0x3F, 0x3F, 0x3F, 0xFF];
const NORTH: [u8; 4] = [0xFF, 0x55, 0x55, 0xFF];
const MAIN: [u8; 4] = [0xFF, 0xFF, 0xFF, 0xFF];
const SIDE: [u8; 4] = [0xAA, 0xAA, 0xAA, 0xFF];
const MARK: [u8; 4] = [0xFF, 0xFF, 0x55, 0xFF];

/// The keys BetterHud reads under `file`, in the order the pictures come.
pub const KEYS: [&str; 10] = ["n", "s", "e", "w", "ne", "nw", "se", "sw", "chain", "point"];

/// How far up the marker goes, so it sits over the letters.
pub const POINT_Y: i32 = -10;

struct Canvas([u8; SIZE * SIZE * 4]);

impl Canvas {
    fn new() -> Self {
        Self([0; SIZE * SIZE * 4])
    }

    fn dot(&mut self, x: usize, y: usize, color: [u8; 4]) {
        if x < SIZE && y < SIZE {
            let i = (y * SIZE + x) * 4;
            self.0[i..i + 4].copy_from_slice(&color);
        }
    }

    /// A block of `scale`×`scale` pixels, with its shadow one pixel down and right.
    fn ink(&mut self, x: usize, y: usize, scale: usize, color: [u8; 4], shadow: bool) {
        for dy in 0..scale {
            for dx in 0..scale {
                if shadow {
                    self.dot(x + dx + 1, y + dy + 1, SHADOW);
                } else {
                    self.dot(x + dx, y + dy, color);
                }
            }
        }
    }

    fn letter(&mut self, glyph: &[&str; 7], x: usize, y: usize, scale: usize, color: [u8; 4]) {
        // Shadows of the whole letter first, so they never cover its ink.
        for shadow in [true, false] {
            for (row, line) in glyph.iter().enumerate() {
                for (col, c) in line.chars().enumerate() {
                    if c == '#' {
                        self.ink(x + col * scale, y + row * scale, scale, color, shadow);
                    }
                }
            }
        }
    }
}

fn glyph(c: char) -> &'static [&'static str; 7] {
    match c {
        'n' => &N,
        's' => &S,
        'e' => &E,
        _ => &W,
    }
}

/// RGBA pixels of one picture, by its key.
pub fn rgba(key: &str) -> Vec<u8> {
    let mut c = Canvas::new();
    match key {
        "n" | "s" | "e" | "w" => {
            let ch = key.chars().next().unwrap_or('n');
            c.letter(glyph(ch), 3, 1, 2, if ch == 'n' { NORTH } else { MAIN });
        }
        "ne" | "nw" | "se" | "sw" => {
            for (i, ch) in key.chars().enumerate() {
                c.letter(glyph(ch), 2 + i * 6, 4, 1, SIDE);
            }
        }
        "chain" => c.ink(7, 7, 2, SIDE, false),
        _ => {
            // A small downward triangle.
            for (row, (from, to)) in [(4, 11), (5, 10), (6, 9), (7, 8)].into_iter().enumerate() {
                for x in from..=to {
                    c.dot(x + 1, row + 1, SHADOW);
                }
            }
            for (row, (from, to)) in [(4, 11), (5, 10), (6, 9), (7, 8)].into_iter().enumerate() {
                for x in from..=to {
                    c.dot(x, row, MARK);
                }
            }
        }
    }
    c.0.to_vec()
}

/// Every picture as PNG, by key.
pub fn pictures() -> Vec<(&'static str, Vec<u8>)> {
    KEYS.iter().map(|k| (*k, nx_pixel::encode_png(SIZE as u32, SIZE as u32, &rgba(k)).unwrap_or_default())).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pictures_are_png_with_ink() {
        let all = pictures();
        assert_eq!(all.len(), 10);
        for (key, png) in &all {
            assert!(png.starts_with(&[0x89, b'P', b'N', b'G']), "{key}");
            let (w, h, pixels) = nx_pixel::decode_png(png).unwrap();
            assert_eq!((w, h), (16, 16));
            assert!(pixels.chunks(4).any(|p| p[3] == 255), "{key} is empty");
        }
        // North is red, the others white.
        let n = rgba("n");
        assert!(n.chunks(4).any(|p| p == NORTH));
        assert!(!rgba("s").chunks(4).any(|p| p == NORTH));
    }
}
