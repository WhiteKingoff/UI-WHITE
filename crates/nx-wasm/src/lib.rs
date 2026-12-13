//! Plain C-ABI exports over `nx-pixel`.
//!
//! No wasm-bindgen: the UI reads pixels straight out of linear memory, so a thin
//! numeric ABI is both the fastest option and needs no extra build tooling.
//!
//! Conventions
//! - Documents are addressed by a small integer handle.
//! - Functions that can fail return `0` on success or an error code (see `code`).
//! - Variable-length output (JSON, file bytes) goes to a shared result buffer:
//!   call the function, then read `nx_result_ptr()` / `nx_result_len()`.
//! - Colours are packed as `r | g << 8 | b << 16 | a << 24`.

use nx_pixel::{Document, Fill, PixelError, Rect, SelectMode, StrokeOpts, Tool, Turn};
use std::cell::RefCell;

#[derive(Default)]
struct State {
    docs: Vec<Option<Document>>,
    result: Vec<u8>,
    /// Second output channel for binary results that accompany a JSON result.
    blob: Vec<u8>,
    /// Default font of the loaded server resource pack.
    fonts: Option<nx_mcassets::Fonts>,
    dirty: [i32; 4],
}

thread_local! {
    static STATE: RefCell<State> = RefCell::new(State::default());
}

const ERR_BAD_HANDLE: i32 = 100;
const ERR_BAD_ARG: i32 = 101;
const ERR_BAD_JSON: i32 = 102;

fn code(e: &PixelError) -> i32 {
    match e {
        PixelError::BadSize => 1,
        PixelError::NoSuchLayer => 2,
        PixelError::LayerLocked => 3,
        PixelError::LayerHidden => 4,
        PixelError::LastLayer => 5,
        PixelError::TooManyLayers => 6,
        PixelError::NothingBelow => 7,
        PixelError::Png(_) => 8,
        PixelError::Format(_) => 9,
        PixelError::NoSuchFrame => 10,
        PixelError::LastFrame => 11,
        PixelError::TooManyFrames => 12,
    }
}

fn with_doc<T>(id: i32, default: T, f: impl FnOnce(&mut Document, &mut State2) -> T) -> T {
    STATE.with(|s| {
        let s = &mut *s.borrow_mut();
        let State { docs, result, dirty, .. } = s;
        match docs.get_mut(id as usize).and_then(|d| d.as_mut()) {
            Some(doc) if id >= 0 => f(doc, &mut State2 { result, dirty }),
            _ => default,
        }
    })
}

/// The parts of the state a document operation may write to.
struct State2<'a> {
    result: &'a mut Vec<u8>,
    dirty: &'a mut [i32; 4],
}

fn status(id: i32, f: impl FnOnce(&mut Document, &mut State2) -> Result<(), PixelError>) -> i32 {
    with_doc(id, ERR_BAD_HANDLE, |doc, st| match f(doc, st) {
        Ok(()) => 0,
        Err(e) => code(&e),
    })
}

fn store(doc: Result<Document, PixelError>) -> i32 {
    match doc {
        Ok(doc) => STATE.with(|s| {
            let docs = &mut s.borrow_mut().docs;
            let slot = docs.iter().position(|d| d.is_none()).unwrap_or_else(|| {
                docs.push(None);
                docs.len() - 1
            });
            docs[slot] = Some(doc);
            slot as i32
        }),
        Err(e) => -code(&e),
    }
}

/// # Safety
/// `ptr..ptr+len` must be a live allocation from `nx_alloc`.
unsafe fn input<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if ptr.is_null() || len == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(ptr, len)
    }
}

fn unpack(rgba: u32) -> [u8; 4] {
    rgba.to_le_bytes()
}

// ---- memory ---------------------------------------------------------------

#[no_mangle]
pub extern "C" fn nx_alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len.max(1));
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// # Safety
/// `ptr` must come from `nx_alloc(len)` with the same `len`, and not be freed twice.
#[no_mangle]
pub unsafe extern "C" fn nx_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
    }
}

#[no_mangle]
pub extern "C" fn nx_result_ptr() -> *const u8 {
    STATE.with(|s| s.borrow().result.as_ptr())
}

#[no_mangle]
pub extern "C" fn nx_result_len() -> usize {
    STATE.with(|s| s.borrow().result.len())
}

#[no_mangle]
pub extern "C" fn nx_blob_ptr() -> *const u8 {
    STATE.with(|s| s.borrow().blob.as_ptr())
}

#[no_mangle]
pub extern "C" fn nx_blob_len() -> usize {
    STATE.with(|s| s.borrow().blob.len())
}

// ---- documents ------------------------------------------------------------

/// Returns a handle (>= 0) or a negated error code.
#[no_mangle]
pub extern "C" fn nx_doc_new(width: u32, height: u32) -> i32 {
    store(Document::new(width, height))
}

/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_doc_from_png(ptr: *const u8, len: usize) -> i32 {
    store(Document::from_png(input(ptr, len)))
}

/// A document from an Aseprite file. On success the result buffer holds a JSON
/// list of warning keys (what had to be approximated).
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_doc_from_aseprite(ptr: *const u8, len: usize) -> i32 {
    match Document::from_aseprite(input(ptr, len)) {
        Ok((doc, warnings)) => {
            let keys: Vec<&str> = warnings.iter().map(|w| w.key()).collect();
            let json = serde_json::to_vec(&keys).unwrap_or_default();
            STATE.with(|s| s.borrow_mut().result = json);
            store(Ok(doc))
        }
        Err(e) => store(Err(e)),
    }
}

/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_doc_load(ptr: *const u8, len: usize) -> i32 {
    store(Document::load_nxs(input(ptr, len)))
}

#[no_mangle]
pub extern "C" fn nx_doc_free(id: i32) {
    STATE.with(|s| {
        if let Some(slot) = s.borrow_mut().docs.get_mut(id as usize) {
            *slot = None;
        }
    });
}

#[no_mangle]
pub extern "C" fn nx_doc_save(id: i32) -> i32 {
    status(id, |doc, st| {
        *st.result = doc.save_nxs()?;
        Ok(())
    })
}

#[no_mangle]
pub extern "C" fn nx_doc_export_png(id: i32, scale: u32) -> i32 {
    status(id, |doc, st| {
        *st.result = doc.export_png(scale)?;
        Ok(())
    })
}

/// Writes the panel state as JSON to the result buffer.
#[no_mangle]
pub extern "C" fn nx_doc_state(id: i32) -> i32 {
    status(id, |doc, st| {
        *st.result = doc.state_json().into_bytes();
        Ok(())
    })
}

#[no_mangle]
pub extern "C" fn nx_doc_revision(id: i32) -> u32 {
    with_doc(id, 0, |doc, _| doc.revision())
}

/// Pointer to the flattened RGBA image (`width * height * 4` bytes), valid until
/// the document is freed. Call `nx_doc_flush` first to bring it up to date.
#[no_mangle]
pub extern "C" fn nx_doc_composite_ptr(id: i32) -> *const u8 {
    with_doc(id, std::ptr::null(), |doc, _| doc.composite().as_ptr())
}

/// Recomposites changed pixels. Returns 1 and stores the changed rectangle
/// (read it with `nx_dirty(0..4)` = x, y, w, h), or 0 when nothing changed.
#[no_mangle]
pub extern "C" fn nx_doc_flush(id: i32) -> i32 {
    with_doc(id, 0, |doc, st| match doc.flush() {
        Some(r) => {
            *st.dirty = [r.x, r.y, r.w, r.h];
            1
        }
        None => 0,
    })
}

#[no_mangle]
pub extern "C" fn nx_dirty(index: u32) -> i32 {
    STATE.with(|s| s.borrow().dirty.get(index as usize).copied().unwrap_or(0))
}

// ---- drawing --------------------------------------------------------------

pub const FLAG_ROUND: u32 = 1;
pub const FLAG_FILLED: u32 = 2;
pub const FLAG_PIXEL_PERFECT: u32 = 4;
pub const FLAG_MIRROR_X: u32 = 8;
pub const FLAG_MIRROR_Y: u32 = 16;
pub const FLAG_ALPHA_LOCK: u32 = 32;
pub const FLAG_DARKEN: u32 = 64;
pub const FLAG_DITHER: u32 = 128;

#[no_mangle]
pub extern "C" fn nx_stroke_begin(id: i32, tool: u32, rgba: u32, size: u32, flags: u32, x: i32, y: i32, rgba2: u32) -> i32 {
    let Some(tool) = u8::try_from(tool).ok().and_then(Tool::from_u8) else {
        return ERR_BAD_ARG;
    };
    let opts = StrokeOpts {
        tool,
        color: unpack(rgba),
        size,
        round: flags & FLAG_ROUND != 0,
        filled: flags & FLAG_FILLED != 0,
        pixel_perfect: flags & FLAG_PIXEL_PERFECT != 0,
        mirror_x: flags & FLAG_MIRROR_X != 0,
        mirror_y: flags & FLAG_MIRROR_Y != 0,
        alpha_lock: flags & FLAG_ALPHA_LOCK != 0,
        color2: unpack(rgba2),
        darken: flags & FLAG_DARKEN != 0,
        dither: flags & FLAG_DITHER != 0,
    };
    status(id, |doc, _| doc.stroke_begin(opts, x, y))
}

#[no_mangle]
pub extern "C" fn nx_stroke_move(id: i32, x: i32, y: i32) {
    with_doc(id, (), |doc, _| doc.stroke_move(x, y));
}

/// Returns 1 when the stroke changed the layer (an undo step was recorded).
#[no_mangle]
pub extern "C" fn nx_stroke_end(id: i32) -> i32 {
    with_doc(id, 0, |doc, _| doc.stroke_end() as i32)
}

#[no_mangle]
pub extern "C" fn nx_stroke_cancel(id: i32) {
    with_doc(id, (), |doc, _| doc.stroke_cancel());
}

#[no_mangle]
pub extern "C" fn nx_fill(id: i32, x: i32, y: i32, rgba: u32, contiguous: u32) -> i32 {
    status(id, |doc, _| doc.fill(x, y, unpack(rgba), contiguous != 0).map(|_| ()))
}

#[no_mangle]
pub extern "C" fn nx_pick(id: i32, x: i32, y: i32) -> u32 {
    with_doc(id, 0, |doc, _| u32::from_le_bytes(doc.pick(x, y)))
}

#[no_mangle]
pub extern "C" fn nx_undo(id: i32) -> i32 {
    with_doc(id, 0, |doc, _| doc.undo() as i32)
}

#[no_mangle]
pub extern "C" fn nx_redo(id: i32) -> i32 {
    with_doc(id, 0, |doc, _| doc.redo() as i32)
}

// ---- layers ---------------------------------------------------------------

#[no_mangle]
pub extern "C" fn nx_layer_add(id: i32) -> i32 {
    status(id, |doc, _| doc.add_layer().map(|_| ()))
}

#[no_mangle]
pub extern "C" fn nx_layer_duplicate(id: i32, index: u32) -> i32 {
    status(id, |doc, _| doc.duplicate_layer(index as usize).map(|_| ()))
}

#[no_mangle]
pub extern "C" fn nx_layer_remove(id: i32, index: u32) -> i32 {
    status(id, |doc, _| doc.remove_layer(index as usize))
}

#[no_mangle]
pub extern "C" fn nx_layer_move(id: i32, from: u32, to: u32) -> i32 {
    status(id, |doc, _| doc.move_layer(from as usize, to as usize))
}

#[no_mangle]
pub extern "C" fn nx_layer_merge_down(id: i32, index: u32) -> i32 {
    status(id, |doc, _| doc.merge_down(index as usize))
}

#[no_mangle]
pub extern "C" fn nx_layer_set_active(id: i32, index: u32) -> i32 {
    status(id, |doc, _| doc.set_active(index as usize))
}

#[no_mangle]
pub extern "C" fn nx_layer_set_visible(id: i32, index: u32, visible: u32) -> i32 {
    status(id, |doc, _| doc.set_layer_visible(index as usize, visible != 0))
}

#[no_mangle]
pub extern "C" fn nx_layer_set_locked(id: i32, index: u32, locked: u32) -> i32 {
    status(id, |doc, _| doc.set_layer_locked(index as usize, locked != 0))
}

#[no_mangle]
pub extern "C" fn nx_layer_set_opacity(id: i32, index: u32, opacity: u32) -> i32 {
    status(id, |doc, _| doc.set_layer_opacity(index as usize, opacity.min(255) as u8))
}

/// # Safety
/// Names for new layers and copies in the UI's language: `"Слой {}\n{} (копия)"`.
///
/// # Safety
/// See [`input`]. The bytes must be UTF-8; invalid sequences are replaced.
#[no_mangle]
pub unsafe extern "C" fn nx_set_layer_words(ptr: *const u8, len: usize) -> i32 {
    let text = String::from_utf8_lossy(input(ptr, len)).into_owned();
    let (layer, copy) = text.split_once('\n').unwrap_or((&text, ""));
    nx_pixel::set_layer_words(layer, copy);
    0
}

/// See [`input`]. The bytes must be UTF-8; invalid sequences are replaced.
#[no_mangle]
pub unsafe extern "C" fn nx_layer_set_name(id: i32, index: u32, ptr: *const u8, len: usize) -> i32 {
    let name = String::from_utf8_lossy(input(ptr, len)).into_owned();
    status(id, |doc, _| doc.set_layer_name(index as usize, &name))
}

/// Adds a PNG as a new layer above the active one.
///
/// # Safety
/// See [`input`] for both buffers.
#[no_mangle]
pub unsafe extern "C" fn nx_layer_import_png(
    id: i32,
    name_ptr: *const u8,
    name_len: usize,
    ptr: *const u8,
    len: usize,
    x: i32,
    y: i32,
) -> i32 {
    let name = String::from_utf8_lossy(input(name_ptr, name_len)).into_owned();
    let bytes = input(ptr, len);
    status(id, |doc, _| doc.import_png_layer_at(&name, bytes, x, y).map(|_| ()))
}

// ---- export ---------------------------------------------------------------

#[derive(serde::Deserialize)]
struct ExportInput {
    project: nx_pack::PackSettings,
    /// How background textures reach the client: `vanilla`, `nexo`, `oraxen` or `itemsadder`.
    #[serde(default)]
    delivery: nx_pack::Delivery,
    menus: Vec<nx_ir::Menu>,
    /// Background textures as handles of open documents.
    #[serde(default)]
    textures: Vec<TextureRef>,
    /// Chat symbols as handles of open documents, each with its character.
    #[serde(default)]
    symbols: Vec<SymbolRef>,
}

#[derive(serde::Deserialize)]
struct SymbolRef {
    name: String,
    doc: i32,
    codepoint: u32,
}

#[derive(serde::Deserialize)]
struct TextureRef {
    name: String,
    doc: i32,
}

#[derive(serde::Serialize)]
struct ExportOutput<'a> {
    #[serde(flatten)]
    export: &'a nx_export::Export,
    /// Whether a resource pack zip is waiting in the blob buffer.
    pack: bool,
}

/// Exports every menu for a target plugin and builds the resource pack.
///
/// Input: `{"project":{name,namespace,mcVersion,codepointStart},"delivery":"vanilla","menus":[…],"textures":[{name,doc}]}`.
/// Result buffer: `{"files":[{path,content}],"warnings":[…],"titles":{…},"pack_name":"…","pack":bool}`.
/// Blob buffer: the resource pack zip when `pack` is true.
/// Targets: 0 = DeluxeMenus, 1 = CommandPanels.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_export(target: i32, ptr: *const u8, len: usize) -> i32 {
    let Ok(input) = serde_json::from_slice::<ExportInput>(input(ptr, len)) else {
        return ERR_BAD_JSON;
    };
    let target = match target {
        0 => nx_export::Target::DeluxeMenus,
        1 => nx_export::Target::CommandPanels,
        _ => return ERR_BAD_ARG,
    };
    STATE.with(|s| {
        let s = &mut *s.borrow_mut();
        // Flatten each referenced document once; unknown handles just leave the texture missing.
        let images: Vec<(&str, u32, u32, Vec<u8>)> = input
            .textures
            .iter()
            .filter_map(|t| {
                let doc = s.docs.get(usize::try_from(t.doc).ok()?)?.as_ref()?;
                Some((t.name.as_str(), doc.width(), doc.height(), doc.render()))
            })
            .collect();
        let textures: Vec<nx_pack::Texture> =
            images.iter().map(|(name, width, height, rgba)| nx_pack::Texture { name, width: *width, height: *height, rgba }).collect();
        let drawn: Vec<(&SymbolRef, u32, u32, Vec<u8>)> = input
            .symbols
            .iter()
            .filter_map(|r| {
                let doc = s.docs.get(usize::try_from(r.doc).ok()?)?.as_ref()?;
                Some((r, doc.width(), doc.height(), doc.render()))
            })
            .collect();
        let symbols: Vec<nx_pack::Symbol> = drawn
            .iter()
            .map(|(r, width, height, rgba)| nx_pack::Symbol { texture: nx_pack::Texture { name: &r.name, width: *width, height: *height, rgba }, codepoint: r.codepoint })
            .collect();
        let mut export = nx_export::export(target, input.delivery, &input.project, &input.menus, &textures, &symbols);
        s.blob = export.pack.take().unwrap_or_default();
        s.result = serde_json::to_vec(&ExportOutput { export: &export, pack: !s.blob.is_empty() }).unwrap_or_default();
    });
    0
}

// ---- HUD -----------------------------------------------------------------------------

#[derive(serde::Deserialize)]
struct HudInput {
    namespace: String,
    huds: Vec<nx_ir::hud::Hud>,
    /// Each sprite's `.nxs` follows in the binary part, in this order.
    sprites: Vec<HudSpriteIn>,
}

#[derive(serde::Deserialize)]
struct HudSpriteIn {
    kind: nx_ir::hud::SpriteKind,
    name: String,
    len: usize,
}

/// HUD files for BetterHud (`target` 0) or MythicHUD (1).
///
/// Input: framed `{"namespace","huds":[…],"sprites":[{kind,name,len}]}` + the sprites' `.nxs` bytes.
/// Result buffer: `{"files":[{path,content}],"warnings":[…],"assets":[[path,len]]}`; blob buffer: the PNGs in that order.
/// Sprites that do not open are left out, and reported as missing by the exporter.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_hud_export(target: i32, ptr: *const u8, len: usize) -> i32 {
    let target = match target {
        0 => nx_export::hud::HudTarget::BetterHud,
        1 => nx_export::hud::HudTarget::MythicHud,
        _ => return ERR_BAD_ARG,
    };
    let Some((json, mut rest)) = unframe(input(ptr, len)) else { return ERR_BAD_ARG };
    let Ok(head) = serde_json::from_slice::<HudInput>(json) else { return ERR_BAD_JSON };
    let mut sprites = Vec::new();
    for s in &head.sprites {
        if rest.len() < s.len {
            return ERR_BAD_ARG;
        }
        let (bytes, tail) = rest.split_at(s.len);
        rest = tail;
        let Ok(doc) = Document::load_nxs(bytes) else { continue };
        let frames: Vec<(Vec<u8>, u32)> = (0..doc.frame_count())
            .filter_map(|f| {
                let rgba = doc.render_frame(f)?;
                let png = nx_pixel::encode_png(doc.width(), doc.height(), &rgba).ok()?;
                Some((png, doc.durations().get(f).copied().unwrap_or(100)))
            })
            .collect();
        if frames.is_empty() {
            continue;
        }
        sprites.push((s, doc.width(), doc.height(), frames));
    }
    let sprites: Vec<nx_export::hud::HudSprite> = sprites
        .into_iter()
        .map(|(s, width, height, frames)| nx_export::hud::HudSprite { kind: s.kind, name: &s.name, width, height, frames })
        .collect();
    let out = nx_export::hud::export(target, &head.namespace, &head.huds, &sprites);

    #[derive(serde::Serialize)]
    struct Out<'a> {
        #[serde(flatten)]
        export: &'a nx_export::hud::HudExport,
        assets: Vec<(&'a str, usize)>,
    }
    STATE.with(|st| {
        let st = &mut *st.borrow_mut();
        st.blob = out.assets.iter().flat_map(|(_, png)| png.iter().copied()).collect();
        st.result = serde_json::to_vec(&Out { export: &out, assets: out.assets.iter().map(|(p, b)| (p.as_str(), b.len())).collect() }).unwrap_or_default();
    });
    0
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct DialogInput {
    /// `"vanilla"` (a data pack, the default) or `"dialogmaster"`.
    #[serde(default)]
    plugin: String,
    namespace: String,
    mc_version: String,
    dialogs: Vec<nx_ir::dialog::Dialog>,
}

/// Dialogs as a data pack, or DialogMaster menus. Input: `{"plugin","namespace","mcVersion","dialogs":[…]}`.
/// Result buffer: `{"files":[{path,content}],"warnings":[…],"commands":{id: command}}`.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_dialog_export(ptr: *const u8, len: usize) -> i32 {
    let Ok(head) = serde_json::from_slice::<DialogInput>(input(ptr, len)) else { return ERR_BAD_JSON };
    let out = if head.plugin == "dialogmaster" {
        nx_export::dialogmaster::export(&head.dialogs)
    } else {
        nx_export::dialog::export(&head.namespace, &head.mc_version, &head.dialogs)
    };
    STATE.with(|st| st.borrow_mut().result = serde_json::to_vec(&out).unwrap_or_default());
    0
}

/// Holograms for DecentHolograms. Input: `[hologram…]`.
/// Result buffer: `{"files":[{path,content}],"warnings":[…],"commands":["/dh reload",…]}`.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_holo_export(ptr: *const u8, len: usize) -> i32 {
    let Ok(list) = serde_json::from_slice::<Vec<nx_ir::holo::Hologram>>(input(ptr, len)) else { return ERR_BAD_JSON };
    let out = nx_export::holo::export(&list);
    STATE.with(|st| st.borrow_mut().result = serde_json::to_vec(&out).unwrap_or_default());
    0
}

/// The keys of a plugin config (YAML text). Result buffer: `[{path,kind,value,comment,line}]`.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_config_outline(ptr: *const u8, len: usize) -> i32 {
    let Ok(text) = std::str::from_utf8(input(ptr, len)) else { return ERR_BAD_ARG };
    let out = nx_config::outline(text);
    STATE.with(|st| st.borrow_mut().result = serde_json::to_vec(&out).unwrap_or_default());
    0
}

const ERR_CONFIG_NOT_A_MAP: i32 = 130;
const ERR_CONFIG_NOT_EDITABLE: i32 = 131;
const ERR_CONFIG_BAD_VALUE: i32 = 132;

#[derive(serde::Deserialize)]
struct ConfigSet {
    text: String,
    path: Vec<String>,
    value: serde_json::Value,
}

/// One value of a plugin config changed in place. Input: `{"text","path":[…],"value"}`.
/// Result buffer: the new text.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_config_set(ptr: *const u8, len: usize) -> i32 {
    let Ok(req) = serde_json::from_slice::<ConfigSet>(input(ptr, len)) else { return ERR_BAD_JSON };
    match nx_config::set(&req.text, &req.path, &req.value) {
        Ok(text) => {
            STATE.with(|st| st.borrow_mut().result = text.into_bytes());
            0
        }
        Err(nx_config::SetError::NotAMap) => ERR_CONFIG_NOT_A_MAP,
        Err(nx_config::SetError::NotEditable) => ERR_CONFIG_NOT_EDITABLE,
        Err(nx_config::SetError::BadValue) => ERR_CONFIG_BAD_VALUE,
    }
}

/// A ZIP of the given files. Input: framed `[[path,len]]` + their bytes. Blob buffer: the archive.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_zip(ptr: *const u8, len: usize) -> i32 {
    let Some((json, mut rest)) = unframe(input(ptr, len)) else { return ERR_BAD_ARG };
    let Ok(list) = serde_json::from_slice::<Vec<(String, usize)>>(json) else { return ERR_BAD_JSON };
    let mut zip = nx_pixel::ZipWriter::new();
    for (path, n) in list {
        if rest.len() < n {
            return ERR_BAD_ARG;
        }
        let (bytes, tail) = rest.split_at(n);
        rest = tail;
        zip.add(&path, bytes);
    }
    STATE.with(|st| st.borrow_mut().blob = zip.finish());
    0
}

/// The files of a ZIP written by [`nx_zip`] or the pack builder (stored entries).
/// Result buffer: `[[path,len]]`; blob buffer: their bytes in that order.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_unzip(ptr: *const u8, len: usize) -> i32 {
    let Ok(entries) = nx_pixel::read_zip(input(ptr, len)) else { return ERR_BAD_ARG };
    let list: Vec<(&str, usize)> = entries.iter().map(|(p, b)| (p.as_str(), b.len())).collect();
    STATE.with(|s| {
        let s = &mut *s.borrow_mut();
        s.result = serde_json::to_vec(&list).unwrap_or_default();
        s.blob = entries.iter().flat_map(|(_, b)| b.iter().copied()).collect();
    });
    0
}

// ---- import --------------------------------------------------------------------

#[derive(serde::Deserialize)]
struct ImportInput {
    files: Vec<ImportFile>,
    /// Menu ids already in the project; imported menus never take one of them.
    #[serde(default)]
    taken: Vec<String>,
}

#[derive(serde::Deserialize)]
struct ImportFile {
    name: String,
    text: String,
}

#[derive(serde::Serialize)]
struct ImportOutput {
    menus: Vec<nx_ir::Menu>,
    warnings: Vec<nx_ir::Warning>,
    /// Files that are not menus at all, with the reason.
    failed: Vec<(String, String)>,
}

/// Reads DeluxeMenus menu files into neutral menus.
///
/// Input: `{"files":[{name,text}],"taken":["id",…]}`.
/// Result buffer: `{"menus":[…],"warnings":[…],"failed":[[name,reason],…]}`.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_import_deluxemenus(ptr: *const u8, len: usize) -> i32 {
    let Ok(input) = serde_json::from_slice::<ImportInput>(input(ptr, len)) else {
        return ERR_BAD_JSON;
    };
    let mut taken = input.taken;
    let mut out = ImportOutput { menus: Vec::new(), warnings: Vec::new(), failed: Vec::new() };
    for file in input.files {
        match nx_import::deluxemenus::import(&file.name, &file.text, &taken) {
            Ok(got) => {
                taken.push(got.menu.id.clone());
                out.menus.push(got.menu);
                out.warnings.extend(got.warnings);
            }
            Err(reason) => out.failed.push((file.name, reason)),
        }
    }
    STATE.with(|s| s.borrow_mut().result = serde_json::to_vec(&out).unwrap_or_default());
    0
}

#[derive(serde::Deserialize)]
struct GuiPackInput {
    /// Menu ids and texture names already in the project.
    #[serde(default)]
    menus: Vec<String>,
    #[serde(default)]
    textures: Vec<String>,
    /// The pack plugin the project delivers through, whose copy of the menus is taken.
    #[serde(default)]
    prefer: Option<String>,
}

#[derive(serde::Serialize)]
struct GuiPackTexture {
    name: String,
    width: u32,
    height: u32,
    /// Length of its sprite file in the blob, which holds them one after another.
    size: usize,
}

#[derive(serde::Serialize)]
struct GuiPackOutput {
    menus: Vec<nx_ir::Menu>,
    warnings: Vec<nx_ir::Warning>,
    failed: Vec<(String, String)>,
    textures: Vec<GuiPackTexture>,
    flavour: String,
}

/// Reads a GUI pack (a zip): its menus as JSON in the result, its backgrounds
/// as sprite files in the blob.
///
/// # Safety
/// Both pointers must be valid for their lengths.
#[no_mangle]
pub unsafe extern "C" fn nx_import_guipack(zip: *const u8, zip_len: usize, opts: *const u8, opts_len: usize) -> i32 {
    let Ok(options) = serde_json::from_slice::<GuiPackInput>(input(opts, opts_len)) else {
        return ERR_BAD_JSON;
    };
    match nx_import::guipack::import(input(zip, zip_len), &options.menus, &options.textures, options.prefer.as_deref()) {
        Ok(got) => {
            let out = GuiPackOutput {
                textures: got.textures.iter().map(|t| GuiPackTexture { name: t.name.clone(), width: t.width, height: t.height, size: t.nxs.len() }).collect(),
                menus: got.menus,
                warnings: got.warnings,
                failed: got.failed,
                flavour: got.flavour,
            };
            STATE.with(|s| {
                let s = &mut *s.borrow_mut();
                s.result = serde_json::to_vec(&out).unwrap_or_default();
                s.blob = got.textures.into_iter().flat_map(|t| t.nxs).collect();
            });
            0
        }
        Err(_) => ERR_NOT_A_PACK_ZIP,
    }
}

const ERR_NOT_A_PACK_ZIP: i32 = 140;

// ---- asset library ---------------------------------------------------------------

const ERR_PACK_FORMAT: i32 = 120;
const ERR_PACK_TOO_NEW: i32 = 121;
const ERR_PACK_BAD_NAME: i32 = 122;
const ERR_PACK_DUPLICATE: i32 = 123;
const ERR_PACK_EMPTY: i32 = 124;

fn library_code(e: &nx_library::LibraryError) -> i32 {
    use nx_library::LibraryError as E;
    match e {
        E::Format(_) => ERR_PACK_FORMAT,
        E::TooNew(_) => ERR_PACK_TOO_NEW,
        E::BadName(_) => ERR_PACK_BAD_NAME,
        E::Duplicate(_) => ERR_PACK_DUPLICATE,
        E::Empty => ERR_PACK_EMPTY,
    }
}

/// Splits `[u32 LE length][JSON][bytes]`: a JSON header followed by the binary parts it describes.
fn unframe(data: &[u8]) -> Option<(&[u8], &[u8])> {
    let len = u32::from_le_bytes(data.get(..4)?.try_into().ok()?) as usize;
    let json = data.get(4..4 + len)?;
    Some((json, &data[4 + len..]))
}

#[derive(serde::Deserialize)]
struct BuildInput {
    manifest: nx_library::Manifest,
    /// Each asset's bytes follow the preview in the binary part, in this order.
    assets: Vec<BuildAsset>,
    preview: usize,
}

#[derive(serde::Deserialize)]
struct BuildAsset {
    kind: nx_library::Kind,
    name: String,
    len: usize,
}

/// Writes an asset pack.
///
/// Input: framed `{"manifest":{…},"assets":[{kind,name,len}],"preview":len}` + preview + asset bytes.
/// Result buffer: the `.nxpack` file.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_library_build(ptr: *const u8, len: usize) -> i32 {
    let Some((json, mut rest)) = unframe(input(ptr, len)) else { return ERR_BAD_ARG };
    let Ok(head) = serde_json::from_slice::<BuildInput>(json) else { return ERR_BAD_JSON };
    let mut take = |n: usize| -> Option<&[u8]> {
        let (part, tail) = rest.split_at_checked(n)?;
        rest = tail;
        Some(part)
    };
    let Some(preview) = take(head.preview) else { return ERR_BAD_ARG };
    let mut assets = Vec::with_capacity(head.assets.len());
    for a in head.assets {
        let Some(bytes) = take(a.len) else { return ERR_BAD_ARG };
        assets.push(nx_library::Asset { kind: a.kind, name: a.name, bytes: bytes.to_vec() });
    }
    match nx_library::build(head.manifest, &assets, Some(preview)) {
        Ok(zip) => {
            STATE.with(|s| s.borrow_mut().result = zip);
            0
        }
        Err(e) => library_code(&e),
    }
}

/// What a pack is, without unpacking it.
///
/// Result buffer: the manifest as JSON. Blob buffer: the preview PNG, empty when there is none.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_library_info(ptr: *const u8, len: usize) -> i32 {
    match nx_library::read(input(ptr, len)) {
        Ok(pack) => STATE.with(|s| {
            let s = &mut *s.borrow_mut();
            s.result = serde_json::to_vec(&pack.manifest).unwrap_or_default();
            s.blob = pack.preview.unwrap_or_default();
            0
        }),
        Err(e) => library_code(&e),
    }
}

#[derive(serde::Serialize)]
struct InstallOutput {
    /// Project-relative paths; each file's bytes follow the previous one's in the blob buffer.
    files: Vec<(String, usize)>,
    palettes: Vec<serde_json::Value>,
    renamed: Vec<nx_library::Renamed>,
}

#[derive(serde::Deserialize)]
struct InstallInput {
    /// What the project has, by kind.
    taken: nx_library::Taken,
    /// Only these assets (and the backgrounds of chosen menus); everything when missing.
    #[serde(default)]
    only: Option<Vec<(nx_library::Kind, String)>>,
}

/// Plans installing a pack, or part of it, into a project.
///
/// Input: framed `{"taken":{"texture":[names],"icon":[…],"menu":[…],"palette":[…]},"only":[[kind,name]]}` + the pack.
/// Result buffer: `{"files":[[path,len]],"palettes":[…],"renamed":[{kind,from,to}]}`; blob buffer: the files' bytes.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_library_install(ptr: *const u8, len: usize) -> i32 {
    let Some((json, zip)) = unframe(input(ptr, len)) else { return ERR_BAD_ARG };
    let Ok(head) = serde_json::from_slice::<InstallInput>(json) else { return ERR_BAD_JSON };
    let plan = match nx_library::read(zip).and_then(|pack| {
        let pack = match &head.only {
            Some(only) => nx_library::subset(&pack, only),
            None => pack,
        };
        nx_library::install(&pack, &head.taken)
    }) {
        Ok(plan) => plan,
        Err(e) => return library_code(&e),
    };
    STATE.with(|s| {
        let s = &mut *s.borrow_mut();
        s.blob = plan.files.iter().flat_map(|(_, b)| b.iter().copied()).collect();
        let out = InstallOutput { files: plan.files.iter().map(|(p, b)| (p.clone(), b.len())).collect(), palettes: plan.palettes, renamed: plan.renamed };
        s.result = serde_json::to_vec(&out).unwrap_or_default();
    });
    0
}

/// Everything in a pack, for showing its assets.
///
/// Result buffer: `{"manifest":{…},"assets":[[kind,name,len]]}`; blob buffer: the assets' bytes in that order.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_library_unpack(ptr: *const u8, len: usize) -> i32 {
    #[derive(serde::Serialize)]
    struct Out<'a> {
        manifest: &'a nx_library::Manifest,
        assets: Vec<(nx_library::Kind, &'a str, usize)>,
    }
    match nx_library::read(input(ptr, len)) {
        Ok(pack) => STATE.with(|s| {
            let s = &mut *s.borrow_mut();
            s.blob = pack.assets.iter().flat_map(|a| a.bytes.iter().copied()).collect();
            let out = Out { manifest: &pack.manifest, assets: pack.assets.iter().map(|a| (a.kind, a.name.as_str(), a.bytes.len())).collect() };
            s.result = serde_json::to_vec(&out).unwrap_or_default();
            0
        }),
        Err(e) => library_code(&e),
    }
}

// ---- Minecraft assets -------------------------------------------------------

const ERR_NOT_A_JAR: i32 = 110;
const ERR_NO_ITEMS: i32 = 111;

/// Reads a Minecraft client jar and renders every item's inventory icon.
///
/// Result buffer: `{"version":"1.21.8","icon":48,"columns":32,"items":[{id,name,block,approx}]}`.
/// Blob buffer: one PNG with all icons, item `i` at column `i % columns`, row `i / columns`.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_mc_atlas(ptr: *const u8, len: usize, icon: u32) -> i32 {
    match nx_mcassets::build(input(ptr, len), icon) {
        Ok(atlas) => STATE.with(|s| {
            let s = &mut *s.borrow_mut();
            s.blob = atlas.png();
            s.result = serde_json::to_vec(&atlas).unwrap_or_default();
            0
        }),
        Err(nx_mcassets::Error::NotAJar) => ERR_NOT_A_JAR,
        Err(nx_mcassets::Error::NoItems) => ERR_NO_ITEMS,
        Err(nx_mcassets::Error::BadSize | nx_mcassets::Error::NoFont) => ERR_BAD_ARG,
    }
}

const ERR_NO_FONT: i32 = 112;

/// Loads the default font of a server resource pack (zip), replacing the previous one.
/// Result buffer: `{"glyphs":123}`.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_font_load(ptr: *const u8, len: usize) -> i32 {
    match nx_mcassets::Fonts::load(input(ptr, len)) {
        Ok(fonts) => STATE.with(|s| {
            let s = &mut *s.borrow_mut();
            s.result = format!("{{\"glyphs\":{}}}", fonts.len()).into_bytes();
            s.fonts = Some(fonts);
            0
        }),
        Err(nx_mcassets::Error::NotAJar) => ERR_NOT_A_JAR,
        Err(_) => ERR_NO_FONT,
    }
}

#[no_mangle]
pub extern "C" fn nx_font_clear() {
    STATE.with(|s| s.borrow_mut().fonts = None);
}

/// Draws the pack-defined characters of a string (a menu title).
/// Result buffer: `{"x":-8,"y":-6,"width":176,"height":166,"textX":8,"glyphs":3}` in GUI pixels
/// relative to the start of the text; blob buffer: a PNG of that size, empty when nothing is drawn.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_font_render(ptr: *const u8, len: usize) -> i32 {
    let Ok(text) = std::str::from_utf8(input(ptr, len)) else { return ERR_BAD_ARG };
    STATE.with(|s| {
        let s = &mut *s.borrow_mut();
        let Some(fonts) = &s.fonts else { return ERR_NO_FONT };
        let title = fonts.render(text);
        s.blob = if title.width > 0 && title.height > 0 { nx_pixel::encode_png(title.width, title.height, &title.rgba).unwrap_or_default() } else { Vec::new() };
        s.result = serde_json::to_vec(&title).unwrap_or_default();
        0
    })
}

/// Lists the loaded pack's custom characters.
/// Result buffer: `[{"code":57344,"image":true,"advance":177,"width":256,"height":256}]`.
#[no_mangle]
pub extern "C" fn nx_font_list() -> i32 {
    STATE.with(|s| {
        let s = &mut *s.borrow_mut();
        let Some(fonts) = &s.fonts else { return ERR_NO_FONT };
        s.result = serde_json::to_vec(&fonts.list()).unwrap_or_default();
        0
    })
}

// ---- selection --------------------------------------------------------------

fn select(id: i32, mode: u32, f: impl FnOnce(&mut Document, SelectMode)) -> i32 {
    let Some(mode) = u8::try_from(mode).ok().and_then(SelectMode::from_u8) else {
        return ERR_BAD_ARG;
    };
    with_doc(id, ERR_BAD_HANDLE, |doc, _| {
        f(doc, mode);
        0
    })
}

/// `mode`: 0 replace, 1 add, 2 subtract. Corners are inclusive.
#[no_mangle]
pub extern "C" fn nx_select_rect(id: i32, x0: i32, y0: i32, x1: i32, y1: i32, mode: u32) -> i32 {
    select(id, mode, |doc, mode| doc.select_rect(Rect::from_points(x0, y0, x1, y1), mode))
}

/// The outline is `len` bytes of little-endian `i32` pairs: x, y, x, y, ...
///
/// # Safety
/// `ptr` must point to `len` readable bytes.
#[no_mangle]
pub unsafe extern "C" fn nx_select_lasso(id: i32, ptr: *const u8, len: usize, mode: u32) -> i32 {
    let bytes = std::slice::from_raw_parts(ptr, len);
    let num = |b: &[u8]| i32::from_le_bytes([b[0], b[1], b[2], b[3]]);
    let points: Vec<(i32, i32)> = bytes.chunks_exact(8).map(|c| (num(&c[..4]), num(&c[4..]))).collect();
    select(id, mode, |doc, mode| doc.select_polygon(&points, mode))
}

#[no_mangle]
pub extern "C" fn nx_select_wand(id: i32, x: i32, y: i32, contiguous: u32, mode: u32) -> i32 {
    select(id, mode, |doc, mode| doc.select_similar(x, y, contiguous != 0, mode))
}

#[no_mangle]
pub extern "C" fn nx_select_all(id: i32) {
    with_doc(id, (), |doc, _| doc.select_all());
}

#[no_mangle]
pub extern "C" fn nx_select_none(id: i32) {
    with_doc(id, (), |doc, _| doc.select_none());
}

/// Erases the selected pixels of the active layer.
#[no_mangle]
pub extern "C" fn nx_select_clear(id: i32) -> i32 {
    status(id, |doc, _| doc.clear_selected().map(|_| ()))
}

#[no_mangle]
pub extern "C" fn nx_selection_revision(id: i32) -> u32 {
    with_doc(id, 0, |doc, _| doc.selection_revision())
}

/// Copies the mask (one byte per pixel, 1 = selected) to the result buffer.
/// Returns 1 when there is a selection, 0 when there is none.
#[no_mangle]
pub extern "C" fn nx_selection(id: i32) -> i32 {
    with_doc(id, 0, |doc, st| match doc.selection() {
        Some(mask) => {
            *st.result = mask.to_vec();
            1
        }
        None => 0,
    })
}

// ---- paste and transform ----------------------------------------------------

/// Draws a `w`×`h` RGBA image over the active layer with its top-left at (x, y).
///
/// # Safety
/// `ptr` must point to `len` readable bytes.
#[no_mangle]
pub unsafe extern "C" fn nx_paste(id: i32, x: i32, y: i32, w: u32, h: u32, ptr: *const u8, len: usize) -> i32 {
    let rgba = std::slice::from_raw_parts(ptr, len);
    status(id, |doc, _| doc.paste(x, y, w, h, rgba).map(|_| ()))
}

/// Puts the image on a new layer, selected. Returns 0, or 1 when nothing landed on the canvas.
///
/// # Safety
/// See [`input`].
#[no_mangle]
pub unsafe extern "C" fn nx_paste_layer(id: i32, x: i32, y: i32, w: u32, h: u32, ptr: *const u8, len: usize) -> i32 {
    let rgba = input(ptr, len);
    let mut landed = true;
    let code = status(id, |doc, _| doc.paste_layer(x, y, w, h, rgba).map(|ok| landed = ok));
    if code == 0 && !landed { 1 } else { code }
}

/// Copies the selected pixels of the active layer. Result buffer: `{"x","y","w","h"}`
/// (w = 0 when there is nothing); blob buffer: their RGBA.
#[no_mangle]
pub extern "C" fn nx_copy(id: i32) -> i32 {
    // The state is borrowed while the document is: take the pixels first, store them after.
    let Some(copied) = with_doc(id, None, |doc, _| Some(doc.copy_selected())) else { return ERR_BAD_HANDLE };
    let (r, px) = copied.unwrap_or((nx_pixel::Rect::EMPTY, Vec::new()));
    STATE.with(|st| {
        let st = &mut *st.borrow_mut();
        st.result = format!(r#"{{"x":{},"y":{},"w":{},"h":{}}}"#, r.x, r.y, r.w, r.h).into_bytes();
        st.blob = px;
    });
    0
}

/// A 1px outline in `rgba` around what is drawn; `corners` != 0 also fills diagonal gaps.
#[no_mangle]
pub extern "C" fn nx_outline(id: i32, rgba: u32, corners: u32) -> i32 {
    status(id, |doc, _| doc.outline(unpack(rgba), corners != 0).map(|_| ()))
}

/// `turn`: 0 flip horizontally, 1 flip vertically, 2 quarter turn right, 3 left.
#[no_mangle]
pub extern "C" fn nx_turn(id: i32, turn: u32) -> i32 {
    let Some(turn) = u8::try_from(turn).ok().and_then(Turn::from_u8) else {
        return ERR_BAD_ARG;
    };
    status(id, |doc, _| doc.turn(turn).map(|_| ()))
}

/// Stretches the selection (or the layer's contents) to the given rectangle.
#[no_mangle]
pub extern "C" fn nx_scale_to(id: i32, x: i32, y: i32, w: i32, h: i32) -> i32 {
    status(id, |doc, _| doc.scale_to(Rect::new(x, y, w, h)).map(|_| ()))
}

/// New canvas size, the old content placed at (`dx`, `dy`).
#[no_mangle]
pub extern "C" fn nx_resize_canvas(id: i32, w: u32, h: u32, dx: i32, dy: i32) -> i32 {
    status(id, |doc, _| doc.resize_canvas(w, h, dx, dy))
}

/// 9-slice resize; `tile` repeats the edges and middle instead of stretching them.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn nx_nine_slice(id: i32, w: u32, h: u32, left: u32, top: u32, right: u32, bottom: u32, tile: u32) -> i32 {
    let fill = if tile != 0 { Fill::Tile } else { Fill::Stretch };
    status(id, |doc, _| doc.nine_slice(w, h, left, top, right, bottom, fill))
}

/// Small copy of a layer for the layer list. Result buffer: width, height
/// (one byte each, so `max` is at most 255), then RGBA rows.
// ---- animation frames ---------------------------------------------------------

#[no_mangle]
pub extern "C" fn nx_frame_add(id: i32, duplicate: u32) -> i32 {
    status(id, |doc, _| doc.add_frame(duplicate != 0).map(|_| ()))
}

#[no_mangle]
pub extern "C" fn nx_frame_remove(id: i32, index: u32) -> i32 {
    status(id, |doc, _| doc.remove_frame(index as usize))
}

#[no_mangle]
pub extern "C" fn nx_frame_move(id: i32, from: u32, to: u32) -> i32 {
    status(id, |doc, _| doc.move_frame(from as usize, to as usize))
}

#[no_mangle]
pub extern "C" fn nx_frame_set(id: i32, index: u32) -> i32 {
    status(id, |doc, _| doc.set_frame(index as usize))
}

#[no_mangle]
pub extern "C" fn nx_frame_duration(id: i32, index: u32, ms: u32) -> i32 {
    status(id, |doc, _| doc.set_frame_duration(index as usize, ms))
}

/// Result buffer: width, height (one byte each), then RGBA.
#[no_mangle]
pub extern "C" fn nx_frame_thumbnail(id: i32, index: u32, max: u32) -> i32 {
    with_doc(id, ERR_BAD_HANDLE, |doc, st| match doc.frame_thumbnail(index as usize, max.min(255)) {
        Some((w, h, rgba)) => {
            *st.result = [&[w as u8, h as u8][..], &rgba].concat();
            0
        }
        None => ERR_BAD_ARG,
    })
}

/// Which cels hold pixels, one byte each, layer by layer from the bottom, in the result buffer.
#[no_mangle]
pub extern "C" fn nx_cel_map(id: i32) -> i32 {
    with_doc(id, ERR_BAD_HANDLE, |doc, st| {
        *st.result = doc.cel_map();
        0
    })
}

/// Frame `index` flattened, in the result buffer (canvas-sized RGBA).
#[no_mangle]
pub extern "C" fn nx_frame_render(id: i32, index: u32) -> i32 {
    with_doc(id, ERR_BAD_HANDLE, |doc, st| match doc.render_frame(index as usize) {
        Some(rgba) => {
            *st.result = rgba;
            0
        }
        None => ERR_BAD_ARG,
    })
}

/// Every frame stacked top to bottom (an animated Minecraft texture), as PNG.
#[no_mangle]
pub extern "C" fn nx_frame_strip(id: i32) -> i32 {
    status(id, |doc, st| {
        *st.result = doc.export_strip()?;
        Ok(())
    })
}

/// The strip's `.png.mcmeta`, as UTF-8.
#[no_mangle]
pub extern "C" fn nx_frame_mcmeta(id: i32) -> i32 {
    status(id, |doc, st| {
        *st.result = doc.animation_mcmeta().into_bytes();
        Ok(())
    })
}

#[no_mangle]
pub extern "C" fn nx_layer_thumbnail(id: i32, index: u32, max: u32) -> i32 {
    with_doc(id, ERR_BAD_HANDLE, |doc, st| match doc.layer_thumbnail(index as usize, max.min(255)) {
        Some((w, h, rgba)) => {
            *st.result = [&[w as u8, h as u8][..], &rgba].concat();
            0
        }
        None => ERR_BAD_ARG,
    })
}
