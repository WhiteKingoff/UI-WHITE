//! Exporters: neutral menus in, plugin files out.
//!
//! Exporters never touch the disk. They return file paths (relative to the
//! server folder) with their contents, so the same code runs natively and in WASM.

pub mod deluxemenus;
mod yaml;

use nx_ir::Warning;
use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ExportFile {
    pub path: String,
    pub content: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct Export {
    pub files: Vec<ExportFile>,
    pub warnings: Vec<Warning>,
}
