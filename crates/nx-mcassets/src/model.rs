//! Finds out what an item looks like: its item definition (1.21.4+), the model
//! parent chain, textures and tints.

use crate::jar::Jar;
use crate::render::Image;
use serde_json::Value;
use std::collections::HashMap;
use std::rc::Rc;

pub struct Display {
    pub rotation: [f32; 3],
    pub translation: [f32; 3],
    pub scale: [f32; 3],
}

impl Display {
    /// What `block/block` gives every ordinary block.
    pub const BLOCK: Display = Display { rotation: [30., 225., 0.], translation: [0.; 3], scale: [0.625; 3] };
    const FRONT: Display = Display { rotation: [0.; 3], translation: [0.; 3], scale: [1.; 3] };
}

pub struct Rotation {
    pub origin: [f32; 3],
    pub axis: usize,
    pub angle: f32,
    pub rescale: bool,
}

pub struct Face {
    /// down, up, north, south, west, east
    pub dir: usize,
    pub uv: Option<[f32; 4]>,
    /// A texture variable (`#side`) or a texture id.
    pub texture: String,
    pub rotation: u32,
    pub tint: i32,
}

pub struct Element {
    pub from: [f32; 3],
    pub to: [f32; 3],
    pub rotation: Option<Rotation>,
    pub shade: bool,
    pub faces: Vec<Face>,
}

/// A model with its parents folded in.
pub struct Model {
    textures: HashMap<String, String>,
    pub elements: Vec<Element>,
    /// Flat item: sprites `layer0`, `layer1`, … on top of each other.
    pub generated: bool,
    pub gui: Display,
    /// Lit from the front (no face shading) rather than as a block.
    pub front_lit: bool,
}

impl Model {
    /// Follows `#variable` references to a texture id.
    pub fn texture<'a>(&'a self, mut key: &'a str) -> Option<&'a str> {
        for _ in 0..8 {
            match key.strip_prefix('#') {
                Some(name) => key = self.textures.get(name)?,
                None => return Some(key),
            }
        }
        None
    }

    /// A full block wearing the model's particle texture: a stand-in for models the
    /// game draws in code (chests, beds, banners, heads).
    pub fn stand_in(&mut self) -> bool {
        if !self.textures.contains_key("particle") {
            return false;
        }
        let faces = (0..6).map(|dir| Face { dir, uv: None, texture: "#particle".into(), rotation: 0, tint: -1 }).collect();
        self.elements = vec![Element { from: [0.; 3], to: [16.; 3], rotation: None, shade: true, faces }];
        self.gui = Display::BLOCK;
        self.front_lit = false;
        true
    }
}

/// One model of an item with the colours for its tint indices.
pub struct Layer {
    pub model: String,
    pub tints: Vec<Option<[u8; 3]>>,
}

/// A part the game draws in code.
pub struct Special {
    /// Model that supplies the inventory transform and a particle texture.
    pub base: String,
    /// `chest`, `head`, `bed`, …
    pub kind: String,
    /// What tells one of a kind from another: a texture, a mob, a colour.
    pub arg: String,
}

#[derive(Default)]
pub struct Look {
    pub layers: Vec<Layer>,
    pub special: Option<Special>,
}

/// `minecraft:block/stone` → (`minecraft`, `block/stone`).
fn split(id: &str) -> (&str, &str) {
    id.split_once(':').unwrap_or(("minecraft", id))
}

fn vec3(v: Option<&Value>) -> Option<[f32; 3]> {
    let a = v?.as_array()?;
    Some([a.first()?.as_f64()? as f32, a.get(1)?.as_f64()? as f32, a.get(2)?.as_f64()? as f32])
}

fn rgb(packed: i64) -> [u8; 3] {
    [(packed >> 16) as u8, (packed >> 8) as u8, packed as u8]
}

/// A colour written as a packed integer or as three 0..1 floats.
fn colour(v: Option<&Value>) -> Option<[u8; 3]> {
    let v = v?;
    v.as_i64().map(rgb).or_else(|| vec3(Some(v)).map(|c| c.map(|x| (x.clamp(0., 1.) * 255.).round() as u8)))
}

fn element(v: &Value) -> Option<Element> {
    const DIRS: [&str; 6] = ["down", "up", "north", "south", "west", "east"];
    let faces = v.get("faces")?.as_object()?;
    let rotation = v.get("rotation").and_then(|r| {
        Some(Rotation {
            origin: vec3(r.get("origin")).unwrap_or([8.; 3]),
            axis: ["x", "y", "z"].iter().position(|a| Some(*a) == r.get("axis").and_then(Value::as_str))?,
            angle: r.get("angle")?.as_f64()? as f32,
            rescale: r.get("rescale").and_then(Value::as_bool).unwrap_or(false),
        })
    });
    Some(Element {
        from: vec3(v.get("from"))?,
        to: vec3(v.get("to"))?,
        rotation,
        shade: v.get("shade").and_then(Value::as_bool).unwrap_or(true),
        faces: DIRS
            .iter()
            .enumerate()
            .filter_map(|(dir, name)| {
                let f = faces.get(*name)?;
                let uv = f.get("uv").and_then(Value::as_array).filter(|a| a.len() == 4).map(|a| {
                    let n = |i: usize| a[i].as_f64().unwrap_or(0.) as f32;
                    [n(0), n(1), n(2), n(3)]
                });
                Some(Face {
                    dir,
                    uv,
                    texture: f.get("texture")?.as_str()?.to_string(),
                    rotation: f.get("rotation").and_then(Value::as_u64).unwrap_or(0) as u32,
                    tint: f.get("tintindex").and_then(Value::as_i64).unwrap_or(-1) as i32,
                })
            })
            .collect(),
    })
}

pub struct Assets<'a> {
    pub jar: &'a Jar<'a>,
    textures: HashMap<String, Option<Rc<Image>>>,
}

impl<'a> Assets<'a> {
    pub fn new(jar: &'a Jar<'a>) -> Self {
        Assets { jar, textures: HashMap::new() }
    }

    pub fn json(&self, path: &str) -> Option<Value> {
        serde_json::from_slice(&self.jar.read(path)?).ok()
    }

    pub fn texture(&mut self, id: &str) -> Option<Rc<Image>> {
        if let Some(cached) = self.textures.get(id) {
            return cached.clone();
        }
        let (ns, path) = split(id);
        let image = self
            .jar
            .read(&format!("assets/{ns}/textures/{path}.png"))
            .and_then(|png| nx_pixel::decode_png(&png).ok())
            .map(|(w, h, rgba)| Rc::new(Image { w, h, rgba }));
        self.textures.insert(id.to_string(), image.clone());
        image
    }

    /// Grass colour for a climate, from the game's own colour map.
    fn grass(&mut self, temperature: f32, downfall: f32) -> Option<[u8; 3]> {
        let map = self.texture("minecraft:colormap/grass")?;
        let t = temperature.clamp(0., 1.);
        let d = downfall.clamp(0., 1.) * t;
        let (x, y) = (((1. - t) * 255.) as u32, ((1. - d) * 255.) as u32);
        let i = ((y.min(map.h - 1) * map.w + x.min(map.w - 1)) * 4) as usize;
        Some([map.rgba[i], map.rgba[i + 1], map.rgba[i + 2]])
    }

    fn tint(&mut self, v: &Value) -> Option<[u8; 3]> {
        match split(v.get("type")?.as_str()?).1 {
            "constant" => colour(v.get("value")),
            "grass" => {
                let n = |key: &str| v.get(key).and_then(Value::as_f64).unwrap_or(0.5) as f32;
                self.grass(n("temperature"), n("downfall"))
            }
            // Dye, potion, firework, map colour, team colour, custom model data.
            _ => colour(v.get("default")),
        }
    }

    /// Walks an item definition down to the models shown for a plain, unmodified
    /// item sitting in an inventory.
    fn walk(&mut self, v: &Value, look: &mut Look, depth: u32) {
        if depth > 16 {
            return;
        }
        let kind = v.get("type").and_then(Value::as_str).map_or("", |t| split(t).1);
        let mut next = |assets: &mut Self, child: Option<&Value>| {
            if let Some(child) = child {
                assets.walk(child, look, depth + 1);
            }
        };
        match kind {
            "model" => {
                let Some(model) = v.get("model").and_then(Value::as_str) else { return };
                let tints = v.get("tints").and_then(Value::as_array).map_or(Vec::new(), |t| t.iter().map(|t| self.tint(t)).collect());
                look.layers.push(Layer { model: model.to_string(), tints });
            }
            "composite" => {
                for child in v.get("models").and_then(Value::as_array).into_iter().flatten() {
                    next(self, Some(child));
                }
            }
            "condition" => next(self, v.get("on_false")),
            "select" => {
                let cases = v.get("cases").and_then(Value::as_array);
                // Some items are flat in the inventory and 3D in the hand.
                let in_gui = cases.into_iter().flatten().find(|c| match c.get("when") {
                    Some(Value::String(s)) => s == "gui",
                    Some(Value::Array(a)) => a.iter().any(|s| s == "gui"),
                    _ => false,
                });
                let by_context = v.get("property").and_then(Value::as_str).is_some_and(|p| split(p).1 == "display_context");
                let chosen = in_gui
                    .filter(|_| by_context)
                    .and_then(|c| c.get("model"))
                    .or_else(|| v.get("fallback"))
                    .or_else(|| cases?.first()?.get("model"));
                next(self, chosen);
            }
            "range_dispatch" => {
                let first = v.get("entries").and_then(Value::as_array).and_then(|e| e.first()).and_then(|e| e.get("model"));
                next(self, v.get("fallback").or(first));
            }
            "special" => {
                let text = |v: Option<&Value>| v.and_then(Value::as_str).map(|s| split(s).1.to_string());
                let inner = v.get("model");
                let arg = ["texture", "kind", "color"].iter().find_map(|key| text(inner.and_then(|m| m.get(*key))));
                if let (Some(base), Some(kind)) = (v.get("base").and_then(Value::as_str), text(inner.and_then(|m| m.get("type")))) {
                    look.special = Some(Special { base: base.to_string(), kind, arg: arg.unwrap_or_default() });
                }
            }
            _ => {}
        }
    }

    /// The look of `minecraft:<id>` from `assets/minecraft/items/<id>.json`.
    pub fn item(&mut self, id: &str) -> Look {
        let mut look = Look::default();
        if let Some(definition) = self.json(&format!("assets/minecraft/items/{id}.json")) {
            if let Some(model) = definition.get("model") {
                self.walk(model, &mut look, 0);
            }
        }
        look
    }

    /// Before 1.21.4 the model was `item/<id>` and tints were hard-coded in the game.
    pub fn legacy_item(&mut self, id: &str) -> Look {
        let grassy = ["grass_block", "grass", "short_grass", "tall_grass", "fern", "large_fern"];
        let foliage = ["oak_leaves", "jungle_leaves", "acacia_leaves", "dark_oak_leaves", "mangrove_leaves", "vine"];
        let tint = match id {
            _ if grassy.contains(&id) => self.grass(0.5, 1.0),
            _ if foliage.contains(&id) => Some(rgb(0x48B518)),
            "spruce_leaves" => Some(rgb(0x619961)),
            "birch_leaves" => Some(rgb(0x80A755)),
            "lily_pad" => Some(rgb(0x71C35C)),
            _ if id.starts_with("leather_") => Some(rgb(0xA06540)),
            _ => None,
        };
        match crate::special::legacy(id) {
            Some(special) => Look { layers: Vec::new(), special: Some(special) },
            None => Look { layers: vec![Layer { model: format!("minecraft:item/{id}"), tints: vec![tint] }], special: None },
        }
    }

    /// Loads a model and folds its parents in; the child's values win.
    pub fn model(&mut self, id: &str) -> Option<Model> {
        let mut model = Model { textures: HashMap::new(), elements: Vec::new(), generated: false, gui: Display::FRONT, front_lit: false };
        let (mut has_elements, mut has_gui, mut has_light) = (false, false, false);
        let mut current = id.to_string();
        for depth in 0..24 {
            let (ns, path) = split(&current);
            if path.starts_with("builtin/") {
                model.generated = path == "builtin/generated";
                break;
            }
            let Some(json) = self.json(&format!("assets/{ns}/models/{path}.json")) else {
                // A missing parent still leaves a usable child; a missing model does not.
                if depth == 0 {
                    return None;
                }
                break;
            };
            for (key, value) in json.get("textures").and_then(Value::as_object).into_iter().flatten() {
                if let Some(value) = value.as_str() {
                    model.textures.entry(key.clone()).or_insert_with(|| value.to_string());
                }
            }
            if let Some(list) = json.get("elements").and_then(Value::as_array).filter(|_| !has_elements) {
                model.elements = list.iter().filter_map(element).collect();
                has_elements = true;
            }
            if let Some(gui) = json.get("display").and_then(|d| d.get("gui")).filter(|_| !has_gui) {
                model.gui = Display {
                    rotation: vec3(gui.get("rotation")).unwrap_or([0.; 3]),
                    translation: vec3(gui.get("translation")).unwrap_or([0.; 3]).map(|t| t.clamp(-80., 80.)),
                    scale: vec3(gui.get("scale")).unwrap_or([1.; 3]).map(|s| s.clamp(-4., 4.)),
                };
                has_gui = true;
            }
            if let Some(light) = json.get("gui_light").and_then(Value::as_str).filter(|_| !has_light) {
                model.front_lit = light == "front";
                has_light = true;
            }
            match json.get("parent").and_then(Value::as_str) {
                Some(parent) => current = parent.to_string(),
                None => break,
            }
        }
        Some(model)
    }
}
