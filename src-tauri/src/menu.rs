//! Native menu bar. Each custom item's id is sent to the frontend as a `menu` event.
//!
//! Accelerators are user-configurable: the frontend owns the key map and sends it with
//! `set_menu_accelerators`, which rebuilds the menu. Until then the defaults below apply.

use std::collections::HashMap;

use tauri::menu::{Menu, MenuItem, MenuItemBuilder, Submenu, SubmenuBuilder};
use tauri::{AppHandle, Wry};

pub type Accelerators = HashMap<String, String>;

/// Accelerators used before the frontend has sent the user's key map.
pub fn defaults() -> Accelerators {
    [
        ("new", "CmdOrCtrl+N"),
        ("open", "CmdOrCtrl+O"),
        ("save", "CmdOrCtrl+S"),
        ("save-as", "CmdOrCtrl+Shift+S"),
        ("export", "CmdOrCtrl+E"),
        ("undo", "CmdOrCtrl+Z"),
        ("redo", "CmdOrCtrl+Shift+Z"),
        ("view-dashboard", "CmdOrCtrl+0"),
        ("view-study", "CmdOrCtrl+1"),
        ("view-landscape", "CmdOrCtrl+2"),
        ("view-actions", "CmdOrCtrl+3"),
        ("view-map", "CmdOrCtrl+4"),
        ("view-pids", "CmdOrCtrl+5"),
        ("view-history", "CmdOrCtrl+6"),
        ("db-open", "CmdOrCtrl+7"),
        ("mx-default", "CmdOrCtrl+8"),
        ("view-registers", "CmdOrCtrl+9"),
        ("toggle-sidebar", "CmdOrCtrl+B"),
        ("toggle-theme", "CmdOrCtrl+Shift+D"),
        ("shortcuts", "CmdOrCtrl+K"),
        ("ws-add-row", "CmdOrCtrl+Enter"),
        ("ws-continue", "CmdOrCtrl+Shift+Enter"),
        ("ws-fill-down", "CmdOrCtrl+D"),
        ("ws-delete-row", "CmdOrCtrl+Shift+Backspace"),
        ("next-node", "CmdOrCtrl+Alt+Down"),
        ("prev-node", "CmdOrCtrl+Alt+Up"),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_string(), v.to_string()))
    .collect()
}

/// Builds a menu item; an accelerator the platform cannot parse is dropped rather than
/// failing the whole menu (the frontend still handles the key itself).
fn item(app: &AppHandle, keys: &Accelerators, id: &str, text: &str) -> tauri::Result<MenuItem<Wry>> {
    if let Some(a) = keys.get(id).filter(|a| !a.is_empty()) {
        if let Ok(built) = MenuItemBuilder::with_id(id, text).accelerator(a).build(app) {
            return Ok(built);
        }
    }
    MenuItemBuilder::with_id(id, text).build(app)
}

pub fn build(app: &AppHandle, keys: &Accelerators) -> tauri::Result<Menu<Wry>> {
    let it = |id: &str, text: &str| item(app, keys, id, text);

    let file = SubmenuBuilder::new(app, "File")
        .item(&it("new", "New Study")?)
        .item(&it("open", "Open…")?)
        .separator()
        .item(&it("save", "Save")?)
        .item(&it("save-as", "Save As…")?)
        .item(&it("toggle-autosave", "Autosave")?)
        .separator()
        .item(&it("export", "Export to Excel…")?);
    // macOS has Quit in the application menu instead.
    #[cfg(not(target_os = "macos"))]
    let file = file.separator().item(&it("quit", "Exit")?);
    let file = file.build()?;

    // Undo and redo act on the whole study (not just the text field), so they are custom items.
    let edit = SubmenuBuilder::new(app, "Edit")
        .item(&it("undo", "Undo")?)
        .item(&it("redo", "Redo")?)
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&it("shortcuts", "Keyboard Shortcuts…")?)
        .build()?;

    let worksheet = SubmenuBuilder::new(app, "Worksheet")
        .item(&it("ws-add-row", "New Hazard")?)
        .item(&it("ws-continue", "Another Safeguard for This Consequence")?)
        .item(&it("ws-fill-down", "Same as the Line Above")?)
        .item(&it("ws-delete-row", "Delete Line")?)
        .separator()
        .item(&it("next-node", "Next Node")?)
        .item(&it("prev-node", "Previous Node")?)
        .build()?;

    let view = SubmenuBuilder::new(app, "View")
        .item(&it("view-dashboard", "Dashboard")?)
        .item(&it("view-study", "Study Details")?)
        .item(&it("view-landscape", "Risk Landscape")?)
        .item(&it("view-actions", "Action Register")?)
        .item(&it("view-map", "Risk Map")?)
        .item(&it("view-pids", "P&IDs")?)
        .item(&it("view-history", "History and Versions")?)
        .item(&it("view-registers", "Traceability")?)
        .separator()
        .item(&it("toggle-sidebar", "Toggle Sidebar")?)
        .item(&it("toggle-theme", "Toggle Dark Mode")?)
        .build()?;

    let database = SubmenuBuilder::new(app, "Risk Database")
        .item(&it("db-open", "Open Risk Database")?)
        .item(&it("db-study", "Edit This Study's Risks")?)
        .separator()
        .item(&it("db-to-study", "Add Database Risks to This Study")?)
        .item(&it("study-to-db", "Save This Study's Risks to Database")?)
        .build()?;

    let matrix = SubmenuBuilder::new(app, "Risk Matrix")
        .item(&it("mx-default", "Edit Default Matrix")?)
        .item(&it("mx-study", "Edit This Study's Matrix")?)
        .separator()
        .item(&it("mx-to-study", "Apply Default Matrix to This Study")?)
        .item(&it("study-to-mx", "Save This Study's Matrix as Default")?)
        .build()?;

    let mut menus: Vec<Submenu<Wry>> = Vec::new();
    #[cfg(target_os = "macos")]
    menus.push(
        SubmenuBuilder::new(app, "HAZID Studio")
            .about(None)
            .separator()
            .services()
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            // Custom quit so unsaved changes can be confirmed first.
            .item(&MenuItemBuilder::with_id("quit", "Quit HAZID Studio").accelerator("CmdOrCtrl+Q").build(app)?)
            .build()?,
    );
    menus.extend([file, edit, worksheet, view, database, matrix]);

    let refs: Vec<&dyn tauri::menu::IsMenuItem<Wry>> = menus.iter().map(|m| m as _).collect();
    Menu::with_items(app, &refs)
}
