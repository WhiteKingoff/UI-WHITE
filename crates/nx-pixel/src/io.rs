//! PNG import/export and the `.nxs` sprite format.
//!
//! `.nxs` is a zip with `doc.json` (structure) and one PNG per layer, so a sprite
//! can be inspected or rescued with ordinary tools.

use crate::zip::{self, ZipWriter};
use crate::{Document, Layer, PixelError, MAX_LAYERS, MAX_SIZE};
use serde::{Deserialize, Serialize};
use std::io::Cursor;

/// 2 added animation frames; files without them are still written as 1.
const FORMAT_VERSION: u32 = 2;

fn png_err(e: impl std::fmt::Display) -> PixelError {
    PixelError::Png(e.to_string())
}

pub fn encode_png(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, PixelError> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, width, height);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        let mut writer = enc.write_header().map_err(png_err)?;
        writer.write_image_data(rgba).map_err(png_err)?;
    }
    Ok(out)
}

/// Decodes any PNG to straight RGBA8.
pub fn decode_png(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), PixelError> {
    let mut decoder = png::Decoder::new(Cursor::new(bytes));
    // Palette → RGB, <8 bit → 8 bit, tRNS → alpha, 16 bit → 8 bit.
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().map_err(png_err)?;
    let (width, height) = {
        let info = reader.info();
        (info.width, info.height)
    };
    if width == 0 || height == 0 || width > MAX_SIZE || height > MAX_SIZE {
        return Err(PixelError::BadSize);
    }
    let size = reader.output_buffer_size().ok_or_else(|| png_err("image is too large"))?;
    let mut buf = vec![0; size];
    let frame = reader.next_frame(&mut buf).map_err(png_err)?;
    buf.truncate(frame.buffer_size());

    let n = (width * height) as usize;
    let rgba = match frame.color_type {
        png::ColorType::Rgba => buf,
        png::ColorType::Rgb => buf.chunks_exact(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect(),
        png::ColorType::GrayscaleAlpha => buf.chunks_exact(2).flat_map(|p| [p[0], p[0], p[0], p[1]]).collect(),
        png::ColorType::Grayscale => buf.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        png::ColorType::Indexed => return Err(png_err("unexpanded palette image")),
    };
    if rgba.len() != n * 4 {
        return Err(png_err("unexpected pixel data size"));
    }
    Ok((width, height, rgba))
}

#[derive(Serialize, Deserialize)]
struct DocJson {
    version: u32,
    width: u32,
    height: u32,
    active: usize,
    layers: Vec<LayerJson>,
    /// Missing in single-frame files, which then hold one frame of the default length.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    frames: Vec<FrameJson>,
}

#[derive(Serialize, Deserialize)]
struct FrameJson {
    /// Milliseconds.
    duration: u32,
}

#[derive(Serialize, Deserialize)]
struct LayerJson {
    id: u32,
    name: String,
    visible: bool,
    locked: bool,
    opacity: u8,
    file: String,
}

/// What the UI needs to draw its panels; cheap to produce after every action.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StateJson<'a> {
    width: u32,
    height: u32,
    active: usize,
    revision: u32,
    can_undo: bool,
    can_redo: bool,
    layers: Vec<LayerState<'a>>,
    frame: usize,
    /// Milliseconds per frame.
    frames: &'a [u32],
}

#[derive(Serialize)]
struct LayerState<'a> {
    id: u32,
    name: &'a str,
    visible: bool,
    locked: bool,
    opacity: u8,
}

impl Document {
    pub fn state_json(&self) -> String {
        let state = StateJson {
            width: self.width,
            height: self.height,
            active: self.active,
            revision: self.revision,
            can_undo: self.can_undo(),
            can_redo: self.can_redo(),
            layers: self
                .layers
                .iter()
                .map(|l| LayerState { id: l.id, name: &l.name, visible: l.visible, locked: l.locked, opacity: l.opacity })
                .collect(),
            frame: self.frame(),
            frames: self.durations(),
        };
        serde_json::to_string(&state).expect("state is always serialisable")
    }

    /// Flattened PNG, optionally upscaled by an integer factor with hard pixel edges.
    pub fn export_png(&self, scale: u32) -> Result<Vec<u8>, PixelError> {
        let scale = scale.max(1);
        let (w, h) = (self.width, self.height);
        if w.saturating_mul(scale) > 16_384 || h.saturating_mul(scale) > 16_384 {
            return Err(PixelError::BadSize);
        }
        let flat = self.render();
        if scale == 1 {
            return encode_png(w, h, &flat);
        }
        let (sw, sh) = (w * scale, h * scale);
        let mut out = Vec::with_capacity((sw * sh * 4) as usize);
        for y in 0..sh {
            let row = ((y / scale) * w * 4) as usize;
            for x in 0..sw {
                let p = row + ((x / scale) * 4) as usize;
                out.extend_from_slice(&flat[p..p + 4]);
            }
        }
        encode_png(sw, sh, &out)
    }

    /// New single-layer document from a PNG.
    pub fn from_png(bytes: &[u8]) -> Result<Document, PixelError> {
        let (w, h, rgba) = decode_png(bytes)?;
        let mut doc = Document::new(w, h)?;
        doc.layers[0].pixels = rgba;
        Ok(doc)
    }

    /// Adds a PNG as a new layer, placed at the top-left and clipped to the canvas.
    pub fn import_png_layer(&mut self, name: &str, bytes: &[u8]) -> Result<usize, PixelError> {
        self.import_png_layer_at(name, bytes, 0, 0)
    }

    /// A PNG as a new layer with its top-left corner at (`x`, `y`); what falls outside the canvas is cut off.
    pub fn import_png_layer_at(&mut self, name: &str, bytes: &[u8], x: i32, y: i32) -> Result<usize, PixelError> {
        let (w, h, rgba) = decode_png(bytes)?;
        let (dw, dh) = (self.width as i64, self.height as i64);
        let mut pixels = vec![0u8; (dw * dh * 4) as usize];
        for sy in 0..h as i64 {
            let dy = sy + i64::from(y);
            if !(0..dh).contains(&dy) {
                continue;
            }
            // Columns of this row that land on the canvas.
            let from = (-i64::from(x)).max(0);
            let to = (w as i64).min(dw - i64::from(x));
            if from >= to {
                continue;
            }
            let s = ((sy * w as i64 + from) * 4) as usize;
            let d = ((dy * dw + from + i64::from(x)) * 4) as usize;
            let n = ((to - from) * 4) as usize;
            pixels[d..d + n].copy_from_slice(&rgba[s..s + n]);
        }
        let name = if name.trim().is_empty() { "Image" } else { name.trim() };
        self.add_layer_with(name.chars().take(64).collect(), pixels)
    }

    pub fn save_nxs(&self) -> Result<Vec<u8>, PixelError> {
        let mut zip = ZipWriter::new();
        let mut layers = Vec::with_capacity(self.layers.len());
        for layer in &self.layers {
            let file = format!("layers/{}.png", layer.id);
            layers.push(LayerJson {
                id: layer.id,
                name: layer.name.clone(),
                visible: layer.visible,
                locked: layer.locked,
                opacity: layer.opacity,
                file,
            });
        }
        // Single-frame sprites stay readable by versions that predate animation.
        let animated = self.frame_count() > 1;
        let frames = if animated { self.durations().iter().map(|&duration| FrameJson { duration }).collect() } else { Vec::new() };
        let version = if animated { FORMAT_VERSION } else { 1 };
        let json = DocJson { version, width: self.width, height: self.height, active: self.active, layers, frames };
        let text = serde_json::to_vec_pretty(&json).map_err(|e| PixelError::Format(e.to_string()))?;
        zip.add("doc.json", &text);
        // Frame 0 where single-frame files keep it; the others under `frames/<n>/`.
        for (layer, meta) in self.layers.iter().zip(&json.layers) {
            for f in 0..self.frame_count() {
                let path = if f == 0 { meta.file.clone() } else { format!("frames/{f}/{}.png", layer.id) };
                zip.add(&path, &encode_png(self.width, self.height, layer.at(f, self.frame()))?);
            }
        }
        Ok(zip.finish())
    }

    pub fn load_nxs(bytes: &[u8]) -> Result<Document, PixelError> {
        let bad = |m: &str| PixelError::Format(m.into());
        let entries = zip::read(bytes)?;
        let find = |name: &str| entries.iter().find(|(n, _)| n == name).map(|(_, d)| *d);

        let json: DocJson = serde_json::from_slice(find("doc.json").ok_or_else(|| bad("doc.json is missing"))?)
            .map_err(|e| PixelError::Format(e.to_string()))?;
        if json.version > FORMAT_VERSION {
            return Err(bad("sprite was saved by a newer version of the app"));
        }
        if json.layers.is_empty() || json.layers.len() > MAX_LAYERS {
            return Err(bad("bad layer count"));
        }

        if json.frames.len() > crate::MAX_FRAMES {
            return Err(bad("bad frame count"));
        }
        let mut doc = Document::empty(json.width, json.height)?;
        if !json.frames.is_empty() {
            doc.durations = json.frames.iter().map(|f| f.duration.clamp(10, 60_000)).collect();
        }
        let image = |path: &str| -> Result<Vec<u8>, PixelError> {
            let (w, h, pixels) = decode_png(find(path).ok_or_else(|| bad("layer image is missing"))?)?;
            if (w, h) != (json.width, json.height) {
                return Err(bad("layer size does not match the canvas"));
            }
            Ok(pixels)
        };
        for meta in json.layers {
            let pixels = image(&meta.file)?;
            let mut cels = vec![Vec::new()];
            for f in 1..doc.durations.len() {
                cels.push(image(&format!("frames/{f}/{}.png", meta.id))?);
            }
            if doc.layers.iter().any(|l| l.id == meta.id) {
                return Err(bad("duplicate layer id"));
            }
            doc.next_id = doc.next_id.max(meta.id + 1);
            doc.layers.push(Layer {
                id: meta.id,
                name: meta.name,
                visible: meta.visible,
                locked: meta.locked,
                opacity: meta.opacity,
                pixels,
                cels,
            });
        }
        doc.active = json.active.min(doc.layers.len() - 1);
        Ok(doc)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{StrokeOpts, Tool};

    fn sample() -> Document {
        let mut doc = Document::new(4, 3).unwrap();
        let o = StrokeOpts {
            tool: Tool::Pencil,
            color: [10, 200, 30, 255],
            size: 1,
            round: false,
            filled: false,
            pixel_perfect: false,
            mirror_x: false,
            mirror_y: false,
        };
        doc.stroke_begin(o, 0, 0).unwrap();
        doc.stroke_move(3, 2);
        doc.stroke_end();
        doc.add_layer().unwrap();
        doc.stroke_begin(StrokeOpts { color: [0, 0, 255, 77], ..o }, 1, 1).unwrap();
        doc.stroke_end();
        doc.set_layer_name(1, "Тень").unwrap();
        doc.set_layer_opacity(1, 200).unwrap();
        doc.set_layer_visible(0, false).unwrap();
        doc.set_layer_locked(0, true).unwrap();
        doc
    }

    #[test]
    fn layers_land_where_they_are_dropped() {
        let mut src = crate::Document::new(2, 2).unwrap();
        src.import_png_layer("x", &encode_png(2, 2, &[255; 16]).unwrap()).unwrap();
        let png = src.export_png(1).unwrap();
        let mut doc = crate::Document::new(3, 3).unwrap();
        doc.import_png_layer_at("a", &png, 2, -1).unwrap();
        let alpha: Vec<u8> = doc.layers[1].pixels.chunks(4).map(|p| p[3]).collect();
        assert_eq!(alpha, [0, 0, 255, 0, 0, 0, 0, 0, 0]);
        doc.import_png_layer_at("b", &png, -5, 0).unwrap();
        assert!(doc.layers[2].pixels.iter().all(|&b| b == 0));
    }

    #[test]
    fn png_roundtrip_keeps_translucent_pixels_exact() {
        let rgba: Vec<u8> = (0..4 * 2 * 4).map(|i| (i * 37 % 256) as u8).collect();
        let png = encode_png(4, 2, &rgba).unwrap();
        assert_eq!(decode_png(&png).unwrap(), (4, 2, rgba));
        assert!(matches!(decode_png(b"nope"), Err(PixelError::Png(_))));
    }

    #[test]
    fn nxs_roundtrip() {
        let doc = sample();
        let bytes = doc.save_nxs().unwrap();
        let loaded = Document::load_nxs(&bytes).unwrap();
        assert_eq!(loaded.layers(), doc.layers());
        assert_eq!((loaded.width(), loaded.height(), loaded.active()), (4, 3, 1));
        assert!(!loaded.can_undo(), "history is not part of the file");

        // New layers must not reuse ids from the file.
        let mut loaded = loaded;
        let i = loaded.add_layer().unwrap();
        assert!(loaded.layers()[i].id > doc.layers().iter().map(|l| l.id).max().unwrap());
    }

    #[test]
    fn nxs_rejects_bad_files() {
        assert!(matches!(Document::load_nxs(b"hello"), Err(PixelError::Format(_))));
        let mut z = ZipWriter::new();
        z.add("other.txt", b"x");
        assert!(matches!(Document::load_nxs(&z.finish()), Err(PixelError::Format(_))));
    }

    #[test]
    fn export_scales_with_hard_edges() {
        let mut doc = sample();
        doc.set_layer_visible(0, true).unwrap();
        let (w, h, px) = decode_png(&doc.export_png(3).unwrap()).unwrap();
        assert_eq!((w, h), (12, 9));
        let flat = doc.render();
        for (x, y) in [(0, 0), (5, 4), (11, 8)] {
            let big = &px[((y * 12 + x) * 4) as usize..][..4];
            let small = &flat[(((y / 3) * 4 + x / 3) * 4) as usize..][..4];
            assert_eq!(big, small);
        }
        assert_eq!(decode_png(&doc.export_png(0).unwrap()).unwrap().2, flat);
    }

    #[test]
    fn png_import_as_document_and_layer() {
        let src = sample();
        let png = src.export_png(1).unwrap();
        let doc = Document::from_png(&png).unwrap();
        assert_eq!((doc.width(), doc.height()), (4, 3));
        assert_eq!(doc.render(), src.render());

        // Bigger image into a smaller canvas is clipped; undo removes the layer.
        let mut small = Document::new(2, 2).unwrap();
        let i = small.import_png_layer("  ", &png).unwrap();
        assert_eq!(small.layers()[i].name, "Image");
        assert_eq!(small.layers().len(), 2);
        assert_eq!(small.pick(1, 1), src.pick(1, 1));
        assert!(small.undo());
        assert_eq!(small.layers().len(), 1);
    }

    #[test]
    fn state_json_shape() {
        let v: serde_json::Value = serde_json::from_str(&sample().state_json()).unwrap();
        assert_eq!(v["width"], 4);
        assert_eq!(v["active"], 1);
        assert_eq!(v["canUndo"], true);
        assert_eq!(v["layers"][1]["name"], "Тень");
        assert_eq!(v["layers"][0]["visible"], false);
    }
}
