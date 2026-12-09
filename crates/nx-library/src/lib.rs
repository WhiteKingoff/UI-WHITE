//! Asset packs (`.nxpack`): textures, icons, menus and palettes taken out of one
//! project to be kept in the library, shared, and installed into another.
//!
//! A pack is a ZIP (the same stored-only format as `.nxs` sprites):
//!
//! ```text
//! manifest.json          name, author, version, licence, tags, what is inside
//! preview.png            optional
//! textures/<name>.nxs    sprites/textures/<name>.nxs in a project
//! icons/<name>.nxs       sprites/icons/<name>.nxs
//! menus/<id>.json        menus/<id>.json
//! palettes/<id>.json     one entry of palettes/palettes.json
//! ```
//!
//! Installing never overwrites: an asset whose name is taken in the project gets
//! a free one, and the pack's menus are rewritten to follow (their own id, their
//! background, and the menus they open).

use nx_ir::{ActionKind, Menu};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Newest pack layout this version writes and reads.
pub const FORMAT: u32 = 1;
const MANIFEST: &str = "manifest.json";
const PREVIEW: &str = "preview.png";
const MAX_ASSETS: usize = 2000;

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum LibraryError {
    #[error("not an asset pack: {0}")]
    Format(String),
    #[error("pack made by a newer version (format {0})")]
    TooNew(u32),
    #[error("bad asset name: {0}")]
    BadName(String),
    #[error("the same asset twice: {0}")]
    Duplicate(String),
    #[error("a pack needs at least one asset")]
    Empty,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Texture,
    Icon,
    Menu,
    Palette,
}

impl Kind {
    pub const ALL: [Kind; 4] = [Kind::Texture, Kind::Icon, Kind::Menu, Kind::Palette];

    /// Folder inside the pack and file extension.
    fn place(self) -> (&'static str, &'static str) {
        match self {
            Kind::Texture => ("textures", "nxs"),
            Kind::Icon => ("icons", "nxs"),
            Kind::Menu => ("menus", "json"),
            Kind::Palette => ("palettes", "json"),
        }
    }

    /// Where the asset goes in a project. Palettes have no file of their own.
    pub fn project_path(self, name: &str) -> Option<String> {
        match self {
            Kind::Texture => Some(format!("sprites/textures/{name}.nxs")),
            Kind::Icon => Some(format!("sprites/icons/{name}.nxs")),
            Kind::Menu => Some(format!("menus/{name}.json")),
            Kind::Palette => None,
        }
    }

    fn valid(self, name: &str) -> bool {
        match self {
            Kind::Menu => nx_ir::is_valid_id(name),
            _ => is_safe_name(name),
        }
    }
}

/// A name that is a safe single file name everywhere: sprites may use spaces and
/// any script, but nothing a file system treats specially.
fn is_safe_name(name: &str) -> bool {
    !name.is_empty()
        && name.chars().count() <= 64
        && name != "."
        && name != ".."
        && !name.starts_with(' ')
        && !name.ends_with(['.', ' '])
        && !name.chars().any(|c| c.is_control() || r#"/\<>:"|?*"#.contains(c))
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Manifest {
    pub format: u32,
    pub name: String,
    pub author: String,
    pub version: String,
    pub license: String,
    pub description: String,
    pub tags: Vec<String>,
    /// Unix seconds.
    pub created: u64,
    /// Filled in by [`build`]; what a reader can expect inside.
    pub contents: Vec<Entry>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub kind: Kind,
    pub name: String,
    pub size: u64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Asset {
    pub kind: Kind,
    pub name: String,
    pub bytes: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Pack {
    pub manifest: Manifest,
    pub preview: Option<Vec<u8>>,
    pub assets: Vec<Asset>,
}

/// Writes a pack. `manifest.contents` and `format` are filled in here.
pub fn build(mut manifest: Manifest, assets: &[Asset], preview: Option<&[u8]>) -> Result<Vec<u8>, LibraryError> {
    if assets.is_empty() {
        return Err(LibraryError::Empty);
    }
    if assets.len() > MAX_ASSETS {
        return Err(LibraryError::Format("too many assets".into()));
    }
    let mut seen = std::collections::BTreeSet::new();
    for a in assets {
        if !a.kind.valid(&a.name) {
            return Err(LibraryError::BadName(a.name.clone()));
        }
        if !seen.insert((a.kind, a.name.as_str())) {
            return Err(LibraryError::Duplicate(a.name.clone()));
        }
    }
    manifest.format = FORMAT;
    manifest.name = manifest.name.trim().to_string();
    manifest.tags = clean_tags(&manifest.tags);
    manifest.contents = assets.iter().map(|a| Entry { kind: a.kind, name: a.name.clone(), size: a.bytes.len() as u64 }).collect();

    let mut zip = nx_pixel::ZipWriter::new();
    let json = serde_json::to_vec_pretty(&manifest).map_err(|e| LibraryError::Format(e.to_string()))?;
    zip.add(MANIFEST, &json);
    if let Some(png) = preview.filter(|p| !p.is_empty()) {
        zip.add(PREVIEW, png);
    }
    for a in assets {
        let (dir, ext) = a.kind.place();
        zip.add(&format!("{dir}/{}.{ext}", a.name), &a.bytes);
    }
    Ok(zip.finish())
}

/// Lower case, trimmed, no empties or repeats, in the order given.
fn clean_tags(tags: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for tag in tags {
        let tag = tag.trim().to_lowercase();
        if !tag.is_empty() && tag.chars().count() <= 32 && !out.contains(&tag) {
            out.push(tag);
        }
    }
    out.truncate(16);
    out
}

/// Reads a pack, checking that everything the manifest lists is there and named safely.
pub fn read(bytes: &[u8]) -> Result<Pack, LibraryError> {
    let entries = nx_pixel::read_zip(bytes).map_err(|e| LibraryError::Format(e.to_string()))?;
    let find = |name: &str| entries.iter().find(|(n, _)| n == name).map(|(_, d)| *d);
    let json = find(MANIFEST).ok_or_else(|| LibraryError::Format("no manifest.json".into()))?;
    let manifest: Manifest = serde_json::from_slice(json).map_err(|e| LibraryError::Format(e.to_string()))?;
    if manifest.format == 0 {
        return Err(LibraryError::Format("no format number".into()));
    }
    if manifest.format > FORMAT {
        return Err(LibraryError::TooNew(manifest.format));
    }
    let mut assets = Vec::with_capacity(manifest.contents.len());
    for entry in &manifest.contents {
        if !entry.kind.valid(&entry.name) {
            return Err(LibraryError::BadName(entry.name.clone()));
        }
        let (dir, ext) = entry.kind.place();
        let path = format!("{dir}/{}.{ext}", entry.name);
        let data = find(&path).ok_or_else(|| LibraryError::Format(format!("{path} is missing")))?;
        assets.push(Asset { kind: entry.kind, name: entry.name.clone(), bytes: data.to_vec() });
    }
    if assets.is_empty() {
        return Err(LibraryError::Empty);
    }
    Ok(Pack { manifest, preview: find(PREVIEW).map(<[u8]>::to_vec), assets })
}

/// Names already used in the project, by kind.
pub type Taken = BTreeMap<Kind, Vec<String>>;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Renamed {
    pub kind: Kind,
    pub from: String,
    pub to: String,
}

/// What installing a pack writes. Palettes come back as JSON entries for the
/// project's palette file, the rest as files.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Install {
    pub files: Vec<(String, Vec<u8>)>,
    pub palettes: Vec<serde_json::Value>,
    pub renamed: Vec<Renamed>,
}

/// `name`, or the first of `name_2`, `name_3`… not in `taken`. Menu ids stay within their length limit.
fn free_name(kind: Kind, name: &str, taken: &[String]) -> String {
    if !taken.iter().any(|t| t == name) {
        return name.to_string();
    }
    (2..)
        .map(|n| {
            let suffix = format!("_{n}");
            let room = if kind == Kind::Menu { 48 - suffix.len() } else { 64 - suffix.chars().count() };
            let stem: String = name.chars().take(room).collect();
            format!("{stem}{suffix}")
        })
        .find(|c| !taken.contains(c))
        .unwrap()
}

/// The named assets only, plus the background textures (from the pack) of the chosen menus.
pub fn subset(pack: &Pack, only: &[(Kind, String)]) -> Pack {
    let mut keep: Vec<(Kind, String)> = only.to_vec();
    for asset in pack.assets.iter().filter(|a| a.kind == Kind::Menu && only.iter().any(|(k, n)| *k == Kind::Menu && *n == a.name)) {
        if let Some(bg) = serde_json::from_slice::<Menu>(&asset.bytes).ok().and_then(|m| m.background) {
            keep.push((Kind::Texture, bg));
        }
    }
    let assets = pack.assets.iter().filter(|a| keep.iter().any(|(k, n)| *k == a.kind && *n == a.name)).cloned().collect();
    Pack { manifest: pack.manifest.clone(), preview: None, assets }
}

/// Plans an install: free names for everything, and menus rewritten to match.
pub fn install(pack: &Pack, taken: &Taken) -> Result<Install, LibraryError> {
    let none = Vec::new();
    let mut names: BTreeMap<(Kind, &str), String> = BTreeMap::new();
    let mut out = Install::default();
    for kind in Kind::ALL {
        // Taken includes what this install already handed out.
        let mut used = taken.get(&kind).unwrap_or(&none).clone();
        for asset in pack.assets.iter().filter(|a| a.kind == kind) {
            let name = free_name(kind, &asset.name, &used);
            if name != asset.name {
                out.renamed.push(Renamed { kind, from: asset.name.clone(), to: name.clone() });
            }
            used.push(name.clone());
            names.insert((kind, &asset.name), name);
        }
    }
    let new_name = |kind: Kind, old: &str| names.get(&(kind, old)).cloned();

    for asset in &pack.assets {
        let name = new_name(asset.kind, &asset.name).unwrap_or_else(|| asset.name.clone());
        match asset.kind {
            Kind::Menu => {
                let mut menu: Menu = serde_json::from_slice(&asset.bytes).map_err(|e| LibraryError::Format(format!("menu {}: {e}", asset.name)))?;
                menu.id = name.clone();
                if let Some(bg) = &menu.background {
                    if let Some(to) = new_name(Kind::Texture, bg) {
                        menu.background = Some(to);
                    }
                }
                // Links to other menus of the same pack follow their renames; others stay as they were.
                let follow = |actions: &mut Vec<nx_ir::Action>| {
                    for a in actions.iter_mut().filter(|a| a.kind == ActionKind::OpenMenu) {
                        if let Some(to) = new_name(Kind::Menu, a.value.trim()) {
                            a.value = to;
                        }
                    }
                };
                let mut lists: Vec<&mut Vec<nx_ir::Action>> = vec![&mut menu.on_open, &mut menu.on_close];
                for item in &mut menu.items {
                    let a = &mut item.actions;
                    lists.extend([&mut a.left, &mut a.right, &mut a.shift_left, &mut a.shift_right, &mut a.middle]);
                    let g = &mut item.gates;
                    lists.extend([&mut g.left.deny, &mut g.right.deny, &mut g.shift_left.deny, &mut g.shift_right.deny, &mut g.middle.deny]);
                }
                lists.into_iter().for_each(follow);
                let mut json = serde_json::to_vec_pretty(&menu).map_err(|e| LibraryError::Format(e.to_string()))?;
                json.push(b'\n');
                out.files.push((Kind::Menu.project_path(&name).unwrap(), json));
            }
            Kind::Palette => {
                let mut value: serde_json::Value = serde_json::from_slice(&asset.bytes).map_err(|e| LibraryError::Format(format!("palette {}: {e}", asset.name)))?;
                if let Some(obj) = value.as_object_mut() {
                    obj.insert("id".into(), serde_json::Value::String(name));
                }
                out.palettes.push(value);
            }
            kind => out.files.push((kind.project_path(&name).unwrap(), asset.bytes.clone())),
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use nx_ir::{Action, Item};

    fn asset(kind: Kind, name: &str, bytes: &[u8]) -> Asset {
        Asset { kind, name: name.into(), bytes: bytes.to_vec() }
    }

    fn menu_json(id: &str, background: &str, opens: &str) -> Vec<u8> {
        let mut item = Item { id: "go".into(), slots: vec![0], ..Item::default() };
        item.actions.left = vec![Action { kind: ActionKind::OpenMenu, value: opens.into() }];
        let menu = Menu { id: id.into(), background: Some(background.into()), items: vec![item], ..Menu::default() };
        serde_json::to_vec(&menu).unwrap()
    }

    fn sample() -> Vec<u8> {
        let manifest = Manifest { name: " Shop kit ".into(), author: "me".into(), tags: vec!["Shop".into(), "shop".into(), " ".into(), "Dark".into()], ..Manifest::default() };
        let assets = [
            asset(Kind::Texture, "Фон магазина", b"tex"),
            asset(Kind::Icon, "coin", b"icon"),
            asset(Kind::Menu, "shop", &menu_json("shop", "Фон магазина", "confirm")),
            asset(Kind::Menu, "confirm", &menu_json("confirm", "elsewhere", "hub")),
            asset(Kind::Palette, "warm", br#"{"id":"warm","name":"Warm","colors":["FFAA00"]}"#),
        ];
        build(manifest, &assets, Some(b"png")).unwrap()
    }

    #[test]
    fn round_trip() {
        let pack = read(&sample()).unwrap();
        assert_eq!((pack.manifest.format, pack.manifest.name.as_str()), (FORMAT, "Shop kit"));
        assert_eq!(pack.manifest.tags, ["shop", "dark"]);
        assert_eq!(pack.manifest.contents.iter().map(|e| (e.kind, e.size)).collect::<Vec<_>>()[..2], [(Kind::Texture, 3), (Kind::Icon, 4)]);
        assert_eq!(pack.preview.as_deref(), Some(&b"png"[..]));
        assert_eq!(pack.assets[1], asset(Kind::Icon, "coin", b"icon"));
    }

    #[test]
    fn install_renames_clashes_and_follows_them() {
        let pack = read(&sample()).unwrap();
        let mut taken = Taken::new();
        taken.insert(Kind::Texture, vec!["Фон магазина".into()]);
        taken.insert(Kind::Menu, vec!["shop".into(), "shop_2".into()]);
        taken.insert(Kind::Palette, vec!["warm".into()]);
        let out = install(&pack, &taken).unwrap();

        let paths: Vec<&str> = out.files.iter().map(|(p, _)| p.as_str()).collect();
        assert_eq!(paths, ["sprites/textures/Фон магазина_2.nxs", "sprites/icons/coin.nxs", "menus/shop_3.json", "menus/confirm.json"]);
        assert_eq!(
            out.renamed.iter().map(|r| (r.from.as_str(), r.to.as_str())).collect::<Vec<_>>(),
            [("Фон магазина", "Фон магазина_2"), ("shop", "shop_3"), ("warm", "warm_2")]
        );
        let shop: Menu = serde_json::from_slice(&out.files[2].1).unwrap();
        assert_eq!((shop.id.as_str(), shop.background.as_deref()), ("shop_3", Some("Фон магазина_2")));
        assert_eq!(shop.items[0].actions.left[0].value, "confirm");
        // A background and a link outside the pack are left alone.
        let confirm: Menu = serde_json::from_slice(&out.files[3].1).unwrap();
        assert_eq!((confirm.background.as_deref(), confirm.items[0].actions.left[0].value.as_str()), (Some("elsewhere"), "hub"));
        assert_eq!(out.palettes[0]["id"], "warm_2");
        assert_eq!(out.palettes[0]["name"], "Warm");
    }

    #[test]
    fn a_menu_alone_brings_its_background() {
        let pack = read(&sample()).unwrap();
        let part = subset(&pack, &[(Kind::Menu, "shop".into())]);
        assert_eq!(part.assets.iter().map(|a| (a.kind, a.name.as_str())).collect::<Vec<_>>(), [(Kind::Texture, "Фон магазина"), (Kind::Menu, "shop")]);
        let part = subset(&pack, &[(Kind::Icon, "coin".into())]);
        assert_eq!(part.assets.len(), 1);
        let out = install(&subset(&pack, &[(Kind::Menu, "confirm".into())]), &Taken::new()).unwrap();
        // Its background is not in the pack, so nothing else comes along.
        assert_eq!(out.files.iter().map(|(p, _)| p.as_str()).collect::<Vec<_>>(), ["menus/confirm.json"]);
    }

    #[test]
    fn links_follow_a_renamed_menu() {
        let assets = [asset(Kind::Menu, "a", &menu_json("a", "x", "b")), asset(Kind::Menu, "b", &menu_json("b", "x", "a"))];
        let pack = read(&build(Manifest::default(), &assets, None).unwrap()).unwrap();
        let taken = Taken::from([(Kind::Menu, vec!["b".to_string()])]);
        let out = install(&pack, &taken).unwrap();
        let a: Menu = serde_json::from_slice(&out.files[0].1).unwrap();
        assert_eq!(a.items[0].actions.left[0].value, "b_2");
        assert!(read(&build(Manifest::default(), &assets, None).unwrap()).unwrap().preview.is_none());
    }

    #[test]
    fn bad_packs_are_refused() {
        assert_eq!(build(Manifest::default(), &[], None), Err(LibraryError::Empty));
        assert_eq!(build(Manifest::default(), &[asset(Kind::Icon, "../x", b"")], None), Err(LibraryError::BadName("../x".into())));
        assert_eq!(build(Manifest::default(), &[asset(Kind::Menu, "My Menu", b"{}")], None), Err(LibraryError::BadName("My Menu".into())));
        assert_eq!(build(Manifest::default(), &[asset(Kind::Icon, "a", b""), asset(Kind::Icon, "a", b"")], None), Err(LibraryError::Duplicate("a".into())));
        assert!(matches!(read(b"nope"), Err(LibraryError::Format(_))));

        // A manifest that lists a file the archive lacks, or comes from the future.
        let mut zip = nx_pixel::ZipWriter::new();
        zip.add(MANIFEST, br#"{"format":1,"contents":[{"kind":"icon","name":"a","size":1}]}"#);
        assert!(matches!(read(&zip.finish()), Err(LibraryError::Format(m)) if m.contains("icons/a.nxs")));
        let mut zip = nx_pixel::ZipWriter::new();
        zip.add(MANIFEST, br#"{"format":9}"#);
        assert_eq!(read(&zip.finish()), Err(LibraryError::TooNew(9)));
    }

    #[test]
    fn long_names_stay_within_limits() {
        let long = "a".repeat(48);
        assert_eq!(free_name(Kind::Menu, &long, std::slice::from_ref(&long)), format!("{}_2", "a".repeat(46)));
        assert_eq!(free_name(Kind::Icon, "x.", &["x.".into()]), "x._2");
    }
}
