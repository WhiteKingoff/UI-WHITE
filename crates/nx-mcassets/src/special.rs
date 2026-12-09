//! Models the game builds in code instead of JSON: chests, heads, shulker boxes
//! and beds. Each is rebuilt here from boxes over the game's entity textures.
//!
//! Entity textures are unwrapped boxes: for a box `w`×`h`×`d` whose sheet starts
//! at (u, v), the top is at (u+d, v), and below it, left to right, come the
//! right side, front, left side and back.

use crate::model::{Assets, Element, Face, Special};

const DOWN: usize = 0;
const UP: usize = 1;
const NORTH: usize = 2;
const SOUTH: usize = 3;
const WEST: usize = 4;
const EAST: usize = 5;

struct Sheet {
    id: String,
    w: f32,
    h: f32,
}

impl Sheet {
    fn open(assets: &mut Assets, id: String) -> Option<Sheet> {
        let image = assets.texture(&id)?;
        Some(Sheet { id, w: image.w as f32, h: image.h as f32 })
    }

    /// A face showing the texture rectangle from (x0, y0) to (x1, y1), in pixels.
    /// Swapped coordinates mirror the image.
    fn face(&self, dir: usize, [x0, y0, x1, y1]: [f32; 4], rotation: u32) -> Face {
        let uv = [x0 / self.w * 16., y0 / self.h * 16., x1 / self.w * 16., y1 / self.h * 16.];
        Face { dir, uv: Some(uv), texture: self.id.clone(), rotation, tint: -1 }
    }
}

fn element(from: [f32; 3], to: [f32; 3], faces: Vec<Face>) -> Element {
    Element { from, to, rotation: None, shade: true, faces }
}

/// A chest part. The chest model is drawn upside down in the game, so the
/// sheet's "bottom" strip is the visible top and the sides are flipped.
fn chest_box(s: &Sheet, from: [f32; 3], to: [f32; 3], u: f32, v: f32, [w, h, d]: [f32; 3]) -> Element {
    element(
        from,
        to,
        vec![
            s.face(UP, [u + d + w, v, u + d + 2. * w, v + d], 0),
            s.face(DOWN, [u + d, v + d, u + d + w, v], 0),
            // The front (with the lock) faces south, towards the viewer.
            s.face(SOUTH, [u + 2. * d + 2. * w, v + d + h, u + 2. * d + w, v + d], 0),
            s.face(NORTH, [u + d + w, v + d + h, u + d, v + d], 0),
            s.face(WEST, [u + d, v + d + h, u, v + d], 0),
            s.face(EAST, [u + 2. * d + w, v + d + h, u + d + w, v + d], 0),
        ],
    )
}

fn chest(s: &Sheet) -> Vec<Element> {
    vec![
        chest_box(s, [1., 0., 1.], [15., 10., 15.], 0., 19., [14., 10., 14.]),
        chest_box(s, [1., 9., 1.], [15., 14., 15.], 0., 0., [14., 5., 14.]),
        chest_box(s, [7., 7., 15.], [9., 11., 16.], 0., 0., [2., 4., 1.]),
    ]
}

/// A head resting on the floor, face towards the viewer's left as in the inventory.
/// `u` is where the box's sheet starts, `grow` inflates it (the hat layer).
fn head_box(s: &Sheet, u: f32, w: f32, grow: f32) -> Element {
    let (x0, x1) = (4. - grow, 12. + grow);
    let (z0, z1) = (8. - w / 2. - grow, 8. + w / 2. + grow);
    element(
        [x0, -grow, z0],
        [x1, 8. + grow, z1],
        vec![
            s.face(UP, [u + 8., 0., u + 8. + w, 8.], 90),
            s.face(WEST, [u + 8., 8., u + 8. + w, 16.], 0),
            s.face(SOUTH, [u + 8. + w, 8., u + 16. + w, 16.], 0),
            s.face(EAST, [u + 16. + w, 8., u + 16. + 2. * w, 16.], 0),
            s.face(NORTH, [u, 8., u + 8., 16.], 0),
            s.face(DOWN, [u + 8. + w, 0., u + 8. + 2. * w, 8.], 90),
        ],
    )
}

/// Lid over base, both the full width of the block.
fn shulker(s: &Sheet) -> Vec<Element> {
    let part = |from: [f32; 3], to: [f32; 3], v: f32, h: f32| {
        let side = |dir, n: f32| s.face(dir, [n * 16., v + 16., (n + 1.) * 16., v + 16. + h], 0);
        element(from, to, vec![s.face(UP, [16., v, 32., v + 16.], 0), side(EAST, 0.), side(NORTH, 1.), side(WEST, 2.), side(SOUTH, 3.)])
    };
    vec![part([0., 0., 0.], [16., 8., 16.], 28., 8.), part([0., 4., 0.], [16., 16., 16.], 0., 12.)]
}

/// Two mattress halves, 16×16×6 each, lying one after the other along z, on legs.
fn bed(s: &Sheet) -> Vec<Element> {
    let half = |z: f32, v: f32, end: usize| {
        element(
            [0., 3., z],
            [16., 9., z + 16.],
            vec![
                s.face(UP, [6., v + 6., 22., v + 22.], if end == NORTH { 180 } else { 0 }),
                s.face(WEST, [0., v + 6., 6., v + 22.], 90),
                s.face(EAST, [22., v + 6., 28., v + 22.], 270),
                s.face(end, [6., v, 22., v + 6.], 0),
                s.face(DOWN, [28., v + 6., 44., v + 22.], 0),
            ],
        )
    };
    let leg = |x: f32, z: f32, v: f32| {
        let side = |dir, n: f32| s.face(dir, [50. + n * 3., v + 3., 53. + n * 3., v + 6.], 0);
        element([x, 0., z], [x + 3., 3., z + 3.], vec![side(NORTH, 0.), side(EAST, 1.), side(SOUTH, 2.), side(WEST, 3.)])
    };
    vec![half(-8., 0., NORTH), half(8., 22., SOUTH), leg(0., -8., 0.), leg(13., -8., 6.), leg(0., 21., 12.), leg(13., 21., 18.)]
}

/// Boxes for a model the game draws in code, or `None` for the ones not rebuilt
/// here (banners, shields, the dragon head, conduits, decorated pots).
pub fn build(assets: &mut Assets, special: &Special) -> Option<Vec<Element>> {
    let mut sheet = |path: String| Sheet::open(assets, format!("minecraft:entity/{path}"));
    match special.kind.as_str() {
        "chest" => Some(chest(&sheet(format!("chest/{}", special.arg))?)),
        "shulker_box" => Some(shulker(&sheet(format!("shulker/{}", special.arg))?)),
        "bed" => Some(bed(&sheet(format!("bed/{}", special.arg))?)),
        "player_head" => {
            let s = sheet("player/wide/steve".into())?;
            Some(vec![head_box(&s, 0., 8., 0.), head_box(&s, 32., 8., 0.5)])
        }
        "head" => {
            let (path, width) = match special.arg.as_str() {
                "zombie" => ("zombie/zombie", 8.),
                "skeleton" => ("skeleton/skeleton", 8.),
                "wither_skeleton" => ("skeleton/wither_skeleton", 8.),
                "creeper" => ("creeper/creeper", 8.),
                "piglin" => ("piglin/piglin", 10.),
                _ => return None,
            };
            Some(vec![head_box(&sheet(path.into())?, 0., width, 0.)])
        }
        _ => None,
    }
}

/// Before 1.21.4 nothing in the jar says which code-drawn model an item uses.
pub fn legacy(id: &str) -> Option<Special> {
    let colour = |suffix: &str| id.strip_suffix(suffix).map(str::to_string);
    let (kind, arg, base) = match id {
        "chest" => ("chest", "normal".to_string(), "chest"),
        "trapped_chest" => ("chest", "trapped".to_string(), "trapped_chest"),
        "ender_chest" => ("chest", "ender".to_string(), "ender_chest"),
        "player_head" => ("player_head", String::new(), "template_skull"),
        "skeleton_skull" => ("head", "skeleton".to_string(), "template_skull"),
        "wither_skeleton_skull" => ("head", "wither_skeleton".to_string(), "template_skull"),
        "shulker_box" => ("shulker_box", "shulker".to_string(), "template_shulker_box"),
        _ => match (colour("_head"), colour("_shulker_box"), colour("_bed")) {
            (Some(mob), _, _) => ("head", mob, "template_skull"),
            (_, Some(c), _) => ("shulker_box", format!("shulker_{c}"), "template_shulker_box"),
            (_, _, Some(c)) => ("bed", c, "template_bed"),
            _ => return None,
        },
    };
    Some(Special { base: format!("minecraft:item/{base}"), kind: kind.to_string(), arg })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn older_versions_map_item_ids_to_code_drawn_models() {
        let get = |id: &str| legacy(id).map(|s| (s.kind, s.arg, s.base));
        let some = |kind: &str, arg: &str, base: &str| Some((kind.to_string(), arg.to_string(), format!("minecraft:item/{base}")));
        assert_eq!(get("trapped_chest"), some("chest", "trapped", "trapped_chest"));
        assert_eq!(get("zombie_head"), some("head", "zombie", "template_skull"));
        assert_eq!(get("wither_skeleton_skull"), some("head", "wither_skeleton", "template_skull"));
        assert_eq!(get("light_blue_shulker_box"), some("shulker_box", "shulker_light_blue", "template_shulker_box"));
        assert_eq!(get("red_bed"), some("bed", "red", "template_bed"));
        assert_eq!(get("stone"), None);
    }

    #[test]
    fn faces_map_texture_pixels_to_model_units() {
        let sheet = Sheet { id: "t".into(), w: 64., h: 32. };
        let head = head_box(&sheet, 0., 8., 0.);
        let face = head.faces.iter().find(|f| f.dir == WEST).unwrap();
        assert_eq!(face.uv, Some([2., 4., 4., 8.]));
        assert_eq!((head.from, head.to), ([4., 0., 4.], [12., 8., 12.]));
    }
}
