//! Reading Aseprite files (`.ase` / `.aseprite`).
//!
//! Written from Aseprite's published file format description. Image layers
//! become layers (bottom to top, as in the file), frames become frames with
//! their durations. Groups are flattened: a hidden group hides its layers and
//! its opacity multiplies theirs. What this editor has no equivalent for is
//! approximated and reported as a warning: blend modes other than normal are
//! drawn as normal, tilemap layers are left out.

use crate::{Document, Layer, PixelError, MAX_FRAMES, MAX_LAYERS};

const HEADER_MAGIC: u16 = 0xA5E0;
const FRAME_MAGIC: u16 = 0xF1FA;
const CHUNK_OLD_PALETTE: u16 = 0x0004;
const CHUNK_LAYER: u16 = 0x2004;
const CHUNK_CEL: u16 = 0x2005;
const CHUNK_PALETTE: u16 = 0x2019;

/// Something in the file this editor shows differently; the UI explains each.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum AseWarning {
    /// Layers or groups used a blend mode other than normal.
    BlendModes,
    /// Tilemap layers were left out.
    Tilemaps,
    /// Groups were flattened into their layers.
    Groups,
}

impl AseWarning {
    pub fn key(self) -> &'static str {
        match self {
            AseWarning::BlendModes => "aseBlendModes",
            AseWarning::Tilemaps => "aseTilemaps",
            AseWarning::Groups => "aseGroups",
        }
    }
}

fn bad(m: &str) -> PixelError {
    PixelError::Format(format!("Aseprite: {m}"))
}

/// Little-endian reader over a byte slice that fails instead of panicking.
struct Reader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Reader { data, pos: 0 }
    }
    fn take(&mut self, n: usize) -> Result<&'a [u8], PixelError> {
        let end = self.pos.checked_add(n).filter(|&e| e <= self.data.len()).ok_or_else(|| bad("file ends too early"))?;
        let out = &self.data[self.pos..end];
        self.pos = end;
        Ok(out)
    }
    fn u8(&mut self) -> Result<u8, PixelError> {
        Ok(self.take(1)?[0])
    }
    fn u16(&mut self) -> Result<u16, PixelError> {
        let b = self.take(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }
    fn i16(&mut self) -> Result<i16, PixelError> {
        Ok(self.u16()? as i16)
    }
    fn u32(&mut self) -> Result<u32, PixelError> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }
    fn string(&mut self) -> Result<String, PixelError> {
        let n = self.u16()? as usize;
        Ok(String::from_utf8_lossy(self.take(n)?).into_owned())
    }
    fn rest(&mut self) -> &'a [u8] {
        let out = &self.data[self.pos..];
        self.pos = self.data.len();
        out
    }
}

/// A layer chunk as read, before groups are flattened.
struct AseLayer {
    name: String,
    visible: bool,
    opacity: u8,
    kind: u16,
    level: u16,
    blend: u16,
}

/// A cel's pixels as stored: RGBA after colour conversion, with its place.
#[derive(Clone)]
struct Cel {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    rgba: Vec<u8>,
}

/// Converts stored pixels to RGBA8 for the file's colour depth.
fn to_rgba(raw: &[u8], depth: u16, palette: &[[u8; 4]], transparent: u8, count: usize) -> Result<Vec<u8>, PixelError> {
    let need = count * (depth as usize / 8);
    if raw.len() < need {
        return Err(bad("cel has too few pixels"));
    }
    Ok(match depth {
        32 => raw[..need].to_vec(),
        16 => raw[..need].chunks_exact(2).flat_map(|p| [p[0], p[0], p[0], p[1]]).collect(),
        8 => raw[..need]
            .iter()
            .flat_map(|&i| if i == transparent { [0; 4] } else { palette.get(i as usize).copied().unwrap_or([0, 0, 0, 255]) })
            .collect(),
        _ => return Err(bad("unknown colour depth")),
    })
}

fn inflate(data: &[u8], expected: usize) -> Result<Vec<u8>, PixelError> {
    miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(data, expected).map_err(|_| bad("compressed cel is damaged"))
}

impl Document {
    /// A new document from an Aseprite file, with what had to be approximated.
    pub fn from_aseprite(bytes: &[u8]) -> Result<(Document, Vec<AseWarning>), PixelError> {
        let mut r = Reader::new(bytes);
        let _file_size = r.u32()?;
        if r.u16()? != HEADER_MAGIC {
            return Err(bad("not an Aseprite file"));
        }
        let frame_count = r.u16()? as usize;
        let width = r.u16()? as u32;
        let height = r.u16()? as u32;
        let depth = r.u16()?;
        let flags = r.u32()?;
        r.take(2 + 4 + 4)?; // speed, two reserved
        let transparent = r.u8()?;
        r.take(128 - r.pos)?;
        if !matches!(depth, 8 | 16 | 32) {
            return Err(bad("unknown colour depth"));
        }
        if frame_count == 0 {
            return Err(bad("no frames"));
        }
        if frame_count > MAX_FRAMES {
            return Err(PixelError::TooManyFrames);
        }
        // Layer opacity is only meaningful when the file says so.
        let layer_opacity_valid = flags & 1 != 0;
        let mut doc = Document::empty(width, height)?;
        let n = (width * height * 4) as usize;

        let mut layers: Vec<AseLayer> = Vec::new();
        let mut palette: Vec<[u8; 4]> = Vec::new();
        // Files carry the old palette chunk too, for old readers; the new one wins.
        let mut new_palette = false;
        let mut durations = Vec::with_capacity(frame_count);
        // cels[frame][layer index in the file]
        let mut cels: Vec<Vec<Option<Cel>>> = Vec::with_capacity(frame_count);
        let mut warnings = Vec::new();

        for _ in 0..frame_count {
            let start = r.pos;
            let frame_bytes = r.u32()? as usize;
            if r.u16()? != FRAME_MAGIC {
                return Err(bad("frame header is damaged"));
            }
            let old_chunks = r.u16()? as usize;
            let duration = r.u16()? as u32;
            r.take(2)?;
            let new_chunks = r.u32()? as usize;
            let chunks = if new_chunks != 0 { new_chunks } else { old_chunks };
            durations.push(if duration == 0 { 100 } else { duration.clamp(10, 60_000) });
            let mut row: Vec<Option<Cel>> = Vec::new();

            for _ in 0..chunks {
                let chunk_size = r.u32()? as usize;
                if chunk_size < 6 {
                    return Err(bad("chunk is damaged"));
                }
                let kind = r.u16()?;
                let mut c = Reader::new(r.take(chunk_size - 6)?);
                match kind {
                    CHUNK_LAYER => {
                        let lflags = c.u16()?;
                        let ltype = c.u16()?;
                        let level = c.u16()?;
                        c.take(4)?; // default width and height
                        let blend = c.u16()?;
                        let opacity = c.u8()?;
                        c.take(3)?;
                        let name = c.string()?;
                        layers.push(AseLayer {
                            name,
                            visible: lflags & 1 != 0,
                            opacity: if layer_opacity_valid { opacity } else { 255 },
                            kind: ltype,
                            level,
                            blend,
                        });
                    }
                    CHUNK_CEL => {
                        let layer = c.u16()? as usize;
                        let x = c.i16()? as i32;
                        let y = c.i16()? as i32;
                        let opacity = c.u8()?;
                        let ctype = c.u16()?;
                        c.take(2 + 5)?; // z-index, reserved
                        let cel = match ctype {
                            0 | 2 => {
                                let w = c.u16()? as u32;
                                let h = c.u16()? as u32;
                                let count = (w as usize) * (h as usize);
                                if count > crate::MAX_SIZE as usize * crate::MAX_SIZE as usize {
                                    return Err(bad("cel is too large"));
                                }
                                let size = count * (depth as usize / 8);
                                let raw = if ctype == 0 { c.take(size)?.to_vec() } else { inflate(c.rest(), size)? };
                                let mut rgba = to_rgba(&raw, depth, &palette, transparent, count)?;
                                if opacity < 255 {
                                    for p in rgba.chunks_exact_mut(4) {
                                        p[3] = ((p[3] as u32 * opacity as u32 + 127) / 255) as u8;
                                    }
                                }
                                Some(Cel { x, y, w, h, rgba })
                            }
                            1 => {
                                let linked = c.u16()? as usize;
                                cels.get(linked).and_then(|f: &Vec<Option<Cel>>| f.get(layer).cloned().flatten())
                            }
                            _ => None, // tilemap cels
                        };
                        if row.len() <= layer {
                            row.resize(layer + 1, None);
                        }
                        row[layer] = cel;
                    }
                    CHUNK_PALETTE => {
                        new_palette = true;
                        let size = c.u32()? as usize;
                        let first = c.u32()? as usize;
                        let last = c.u32()? as usize;
                        c.take(8)?;
                        if size > 256 || last < first || last >= 256 {
                            return Err(bad("palette is damaged"));
                        }
                        palette.resize(size.max(palette.len()), [0, 0, 0, 255]);
                        for i in first..=last {
                            let eflags = c.u16()?;
                            let rgba = c.take(4)?;
                            if eflags & 1 != 0 {
                                c.string()?;
                            }
                            if i < palette.len() {
                                palette[i] = [rgba[0], rgba[1], rgba[2], rgba[3]];
                            }
                        }
                    }
                    CHUNK_OLD_PALETTE if !new_palette => {
                        let packets = c.u16()?;
                        let mut index = 0usize;
                        for _ in 0..packets {
                            index += c.u8()? as usize;
                            let count = match c.u8()? {
                                0 => 256,
                                k => k as usize,
                            };
                            for _ in 0..count {
                                let rgb = c.take(3)?;
                                if index < 256 {
                                    if palette.len() <= index {
                                        palette.resize(index + 1, [0, 0, 0, 255]);
                                    }
                                    palette[index] = [rgb[0], rgb[1], rgb[2], 255];
                                }
                                index += 1;
                            }
                        }
                    }
                    _ => {}
                }
            }
            cels.push(row);
            // Trust the frame's own size over its chunk count, if it is sane.
            if frame_bytes >= 16 && start + frame_bytes <= bytes.len() {
                r.pos = start + frame_bytes;
            }
        }

        // Flatten groups: each image layer inherits its ancestors' visibility and opacity.
        let mut stack: Vec<(u16, bool, u32)> = Vec::new(); // (level, visible, opacity 0..255)
        let mut kept: Vec<(usize, String, bool, u8)> = Vec::new(); // file index, name, visible, opacity
        for (i, l) in layers.iter().enumerate() {
            while stack.last().is_some_and(|&(level, _, _)| level >= l.level) {
                stack.pop();
            }
            let (parent_visible, parent_opacity) = stack.last().map(|&(_, v, o)| (v, o)).unwrap_or((true, 255));
            let visible = parent_visible && l.visible;
            let opacity = (parent_opacity * l.opacity as u32 + 127) / 255;
            if l.blend != 0 && !warnings.contains(&AseWarning::BlendModes) {
                warnings.push(AseWarning::BlendModes);
            }
            match l.kind {
                0 => kept.push((i, l.name.clone(), visible, opacity as u8)),
                1 => {
                    if !warnings.contains(&AseWarning::Groups) {
                        warnings.push(AseWarning::Groups);
                    }
                    stack.push((l.level, visible, opacity));
                }
                _ => {
                    if !warnings.contains(&AseWarning::Tilemaps) {
                        warnings.push(AseWarning::Tilemaps);
                    }
                }
            }
        }
        if kept.is_empty() {
            return Err(bad("no image layers"));
        }
        if kept.len() > MAX_LAYERS {
            return Err(PixelError::TooManyLayers);
        }

        doc.durations = durations;
        let place = |cel: &Cel, out: &mut [u8]| {
            for sy in 0..cel.h as i32 {
                let dy = cel.y + sy;
                if dy < 0 || dy >= height as i32 {
                    continue;
                }
                for sx in 0..cel.w as i32 {
                    let dx = cel.x + sx;
                    if dx < 0 || dx >= width as i32 {
                        continue;
                    }
                    let s = ((sy as usize) * cel.w as usize + sx as usize) * 4;
                    let d = ((dy as usize) * width as usize + dx as usize) * 4;
                    out[d..d + 4].copy_from_slice(&cel.rgba[s..s + 4]);
                }
            }
        };
        for (file_index, name, visible, opacity) in kept {
            let mut frames: Vec<Vec<u8>> = (0..frame_count)
                .map(|f| {
                    let mut px = vec![0u8; n];
                    if let Some(Some(cel)) = cels[f].get(file_index) {
                        place(cel, &mut px);
                    }
                    px
                })
                .collect();
            let pixels = std::mem::take(&mut frames[0]);
            let id = doc.next_id;
            doc.next_id += 1;
            let name: String = name.trim().chars().take(64).collect();
            doc.layers.push(Layer {
                id,
                name: if name.is_empty() { crate::layer_name(id) } else { name },
                visible,
                locked: false,
                opacity,
                pixels,
                cels: frames,
            });
        }
        doc.active = doc.layers.len() - 1;
        warnings.sort();
        Ok((doc, warnings))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frames::DEFAULT_DURATION;

    /// Builds an Aseprite file from chunks per frame.
    fn file(width: u16, height: u16, depth: u16, frames: &[(u16, Vec<(u16, Vec<u8>)>)]) -> Vec<u8> {
        let mut body = Vec::new();
        for (duration, chunks) in frames {
            let mut f = Vec::new();
            for (kind, data) in chunks {
                f.extend_from_slice(&((data.len() + 6) as u32).to_le_bytes());
                f.extend_from_slice(&kind.to_le_bytes());
                f.extend_from_slice(data);
            }
            body.extend_from_slice(&((f.len() + 16) as u32).to_le_bytes());
            body.extend_from_slice(&FRAME_MAGIC.to_le_bytes());
            body.extend_from_slice(&(chunks.len() as u16).to_le_bytes());
            body.extend_from_slice(&duration.to_le_bytes());
            body.extend_from_slice(&[0, 0]);
            body.extend_from_slice(&(chunks.len() as u32).to_le_bytes());
            body.extend_from_slice(&f);
        }
        let mut h = Vec::new();
        h.extend_from_slice(&((128 + body.len()) as u32).to_le_bytes());
        h.extend_from_slice(&HEADER_MAGIC.to_le_bytes());
        h.extend_from_slice(&(frames.len() as u16).to_le_bytes());
        h.extend_from_slice(&width.to_le_bytes());
        h.extend_from_slice(&height.to_le_bytes());
        h.extend_from_slice(&depth.to_le_bytes());
        h.extend_from_slice(&1u32.to_le_bytes()); // layer opacity valid
        h.extend_from_slice(&[0; 10]);
        h.push(0); // transparent index
        h.resize(128, 0);
        h.extend_from_slice(&body);
        h
    }

    fn layer(name: &str, kind: u16, level: u16, visible: bool, opacity: u8, blend: u16) -> (u16, Vec<u8>) {
        let mut d = Vec::new();
        d.extend_from_slice(&(if visible { 1u16 } else { 0 }).to_le_bytes());
        d.extend_from_slice(&kind.to_le_bytes());
        d.extend_from_slice(&level.to_le_bytes());
        d.extend_from_slice(&[0; 4]);
        d.extend_from_slice(&blend.to_le_bytes());
        d.push(opacity);
        d.extend_from_slice(&[0; 3]);
        d.extend_from_slice(&(name.len() as u16).to_le_bytes());
        d.extend_from_slice(name.as_bytes());
        (CHUNK_LAYER, d)
    }

    fn cel_head(layer: u16, x: i16, y: i16, opacity: u8, kind: u16) -> Vec<u8> {
        let mut d = Vec::new();
        d.extend_from_slice(&layer.to_le_bytes());
        d.extend_from_slice(&x.to_le_bytes());
        d.extend_from_slice(&y.to_le_bytes());
        d.push(opacity);
        d.extend_from_slice(&kind.to_le_bytes());
        d.extend_from_slice(&[0; 7]);
        d
    }

    fn raw_cel(layer: u16, x: i16, y: i16, w: u16, h: u16, pixels: &[u8]) -> (u16, Vec<u8>) {
        let mut d = cel_head(layer, x, y, 255, 0);
        d.extend_from_slice(&w.to_le_bytes());
        d.extend_from_slice(&h.to_le_bytes());
        d.extend_from_slice(pixels);
        (CHUNK_CEL, d)
    }

    fn zip_cel(layer: u16, x: i16, y: i16, w: u16, h: u16, pixels: &[u8]) -> (u16, Vec<u8>) {
        let mut d = cel_head(layer, x, y, 255, 2);
        d.extend_from_slice(&w.to_le_bytes());
        d.extend_from_slice(&h.to_le_bytes());
        d.extend_from_slice(&miniz_oxide::deflate::compress_to_vec_zlib(pixels, 6));
        (CHUNK_CEL, d)
    }

    fn linked_cel(layer: u16, frame: u16) -> (u16, Vec<u8>) {
        let mut d = cel_head(layer, 0, 0, 255, 1);
        d.extend_from_slice(&frame.to_le_bytes());
        (CHUNK_CEL, d)
    }

    const RED: [u8; 4] = [255, 0, 0, 255];
    const BLUE: [u8; 4] = [0, 0, 255, 255];

    #[test]
    fn layers_frames_and_cels() {
        let bytes = file(
            4,
            3,
            32,
            &[
                (
                    120,
                    vec![
                        layer("Back", 0, 0, true, 255, 0),
                        layer("Group", 1, 0, false, 128, 0),
                        layer("Inside", 0, 1, true, 255, 0),
                        layer("Top", 0, 0, true, 200, 3),
                        raw_cel(0, 0, 0, 1, 1, &RED),
                        zip_cel(2, 3, 2, 2, 2, &[BLUE, BLUE, BLUE, BLUE].concat()),
                        raw_cel(3, -1, 1, 2, 1, &[RED, BLUE].concat()),
                    ],
                ),
                (0, vec![linked_cel(0, 0)]),
            ],
        );
        let (doc, warnings) = Document::from_aseprite(&bytes).unwrap();
        assert_eq!(warnings, [AseWarning::BlendModes, AseWarning::Groups]);
        assert_eq!((doc.width(), doc.height()), (4, 3));
        let names: Vec<_> = doc.layers().iter().map(|l| (l.name.as_str(), l.visible, l.opacity)).collect();
        assert_eq!(names, [("Back", true, 255), ("Inside", false, 128), ("Top", true, 200)]);
        assert_eq!(doc.durations(), [120, DEFAULT_DURATION]);
        let px = |l: &[u8], x: usize, y: usize| -> [u8; 4] { l[(y * 4 + x) * 4..][..4].try_into().unwrap() };
        assert_eq!(px(&doc.layers()[0].pixels, 0, 0), RED);
        // The compressed cel is cut off at the canvas edge.
        assert_eq!(px(&doc.layers()[1].pixels, 3, 2), BLUE);
        // A cel starting left of the canvas keeps only what lands on it.
        assert_eq!(px(&doc.layers()[2].pixels, 0, 1), BLUE);
        // The linked cel repeats frame 0 in frame 1; the other layers are empty there.
        assert_eq!(px(doc.layers()[0].at(1, 0), 0, 0), RED);
        assert_eq!(px(doc.layers()[2].at(1, 0), 0, 1), [0; 4]);
        // It saves and loads like any sprite.
        let again = Document::load_nxs(&doc.save_nxs().unwrap()).unwrap();
        assert_eq!(again.frame_count(), 2);
    }

    #[test]
    fn indexed_and_grayscale() {
        let mut pal = Vec::new();
        pal.extend_from_slice(&3u32.to_le_bytes());
        pal.extend_from_slice(&0u32.to_le_bytes());
        pal.extend_from_slice(&2u32.to_le_bytes());
        pal.extend_from_slice(&[0; 8]);
        for c in [[0, 0, 0, 255], [10, 20, 30, 255], [40, 50, 60, 128]] {
            pal.extend_from_slice(&0u16.to_le_bytes());
            pal.extend_from_slice(&c);
        }
        let bytes = file(3, 1, 8, &[(100, vec![(CHUNK_PALETTE, pal), layer("L", 0, 0, true, 255, 0), raw_cel(0, 0, 0, 3, 1, &[0, 1, 2])])]);
        let (doc, _) = Document::from_aseprite(&bytes).unwrap();
        assert_eq!(doc.layers()[0].pixels, [0, 0, 0, 0, 10, 20, 30, 255, 40, 50, 60, 128]);

        let bytes = file(2, 1, 16, &[(100, vec![layer("G", 0, 0, true, 255, 0), raw_cel(0, 0, 0, 2, 1, &[200, 255, 7, 0])])]);
        let (doc, _) = Document::from_aseprite(&bytes).unwrap();
        assert_eq!(doc.layers()[0].pixels, [200, 200, 200, 255, 7, 7, 7, 0]);
    }

    #[test]
    fn damaged_files_are_errors() {
        assert!(Document::from_aseprite(b"not an aseprite file at all").is_err());
        let good = file(2, 2, 32, &[(100, vec![layer("L", 0, 0, true, 255, 0), raw_cel(0, 0, 0, 1, 1, &RED)])]);
        for cut in [10, 130, good.len() - 2] {
            assert!(Document::from_aseprite(&good[..cut]).is_err(), "cut at {cut}");
        }
        let tiles = file(2, 2, 32, &[(100, vec![layer("T", 2, 0, true, 255, 0)])]);
        assert!(Document::from_aseprite(&tiles).is_err(), "only a tilemap: nothing to show");
    }
}
