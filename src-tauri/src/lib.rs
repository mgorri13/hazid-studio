mod attachments;
mod database;
mod export;
mod menu;
mod model;
mod recovery;
mod storage;
mod upgrade;

use std::path::PathBuf;
use std::sync::Mutex;

use base64::Engine;

use attachments::Store;
use model::{Attachment, RiskCategory, RiskMatrix, Study};
use tauri::{AppHandle, Emitter, Manager, State};

/// Opening extracts attachments into a fresh store, which replaces the current one only if
/// the whole file was read, so a failed open leaves the current study intact.
#[tauri::command]
fn load_study(app: AppHandle, store: State<Store>, path: String) -> Result<Study, String> {
    let dir = attachments::new_dir(&app)?;
    match storage::load(&PathBuf::from(path), &dir) {
        Ok(study) => {
            store.replace(dir);
            Ok(study)
        }
        Err(e) => {
            let _ = std::fs::remove_dir_all(dir);
            Err(e)
        }
    }
}

#[tauri::command]
fn save_study(store: State<Store>, path: String, study: Study) -> Result<(), String> {
    storage::save(&PathBuf::from(path), &study, &store.dir())
}

/// Starts an empty store for a new study.
#[tauri::command]
fn reset_attachments(app: AppHandle, store: State<Store>) -> Result<(), String> {
    store.replace(attachments::new_dir(&app)?);
    Ok(())
}

#[tauri::command]
fn add_attachments(
    store: State<Store>,
    node_id: String,
    paths: Vec<String>,
    kind: Option<String>,
) -> Result<Vec<Attachment>, String> {
    attachments::add(&store.dir(), &node_id, kind.as_deref().unwrap_or(""), &paths)
}

/// Raw bytes of an attachment, delivered to the frontend as an `ArrayBuffer`.
#[tauri::command]
fn attachment_bytes(store: State<Store>, id: String) -> Result<tauri::ipc::Response, String> {
    attachments::bytes(&store.dir(), &id).map(tauri::ipc::Response::new)
}

/// Writes a `data:` URL (e.g. a marked-up P&ID rendered as PNG) to a file the user chose.
#[tauri::command]
fn save_data_url(path: String, data_url: String) -> Result<(), String> {
    let b64 = data_url.split_once(",").map(|(_, d)| d).ok_or("Invalid image data")?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| e.to_string())?;
    std::fs::write(path, bytes).map_err(|e| format!("Could not save the image: {e}"))
}

#[tauri::command]
fn save_recovery(app: AppHandle, store: State<Store>, study: Study, path: Option<String>) -> Result<(), String> {
    recovery::save(&app, &study, path, &store.dir())
}

#[tauri::command]
fn recovery_info(app: AppHandle) -> Result<Option<recovery::RecoveryInfo>, String> {
    recovery::info(&app)
}

/// Loads the recovery copy, replacing the attachment store like `load_study`.
#[tauri::command]
fn load_recovery(app: AppHandle, store: State<Store>) -> Result<Study, String> {
    let dir = attachments::new_dir(&app)?;
    match recovery::load(&app, &dir) {
        Ok(study) => {
            store.replace(dir);
            Ok(study)
        }
        Err(e) => {
            let _ = std::fs::remove_dir_all(dir);
            Err(e)
        }
    }
}

#[tauri::command]
fn clear_recovery(app: AppHandle) -> Result<(), String> {
    recovery::clear(&app)
}

/// Name of the signed-in OS user, used as the default author in the change log.
#[tauri::command]
fn user_name() -> String {
    std::env::var("USER").or_else(|_| std::env::var("USERNAME")).unwrap_or_default()
}

/// Rebuilds the native menu with the user's shortcuts (`id` → Tauri accelerator string).
#[tauri::command]
fn set_menu_accelerators(
    app: AppHandle,
    keys: State<Mutex<menu::Accelerators>>,
    accelerators: menu::Accelerators,
) -> Result<(), String> {
    let mut current = keys.lock().unwrap();
    if *current == accelerators {
        return Ok(());
    }
    let built = menu::build(&app, &accelerators).map_err(|e| e.to_string())?;
    app.set_menu(built).map_err(|e| e.to_string())?;
    *current = accelerators;
    Ok(())
}

#[tauri::command]
fn attachment_data_url(store: State<Store>, id: String, mime: String) -> Result<String, String> {
    attachments::data_url(&store.dir(), &id, &mime)
}

#[tauri::command]
fn open_attachment(app: AppHandle, store: State<Store>, id: String, name: String) -> Result<(), String> {
    attachments::open(&app, &store.dir(), &id, &name)
}

#[tauri::command]
fn export_attachment(store: State<Store>, id: String, path: String) -> Result<(), String> {
    attachments::export(&store.dir(), &id, &PathBuf::from(path))
}

#[tauri::command]
fn export_excel(path: String, study: Study) -> Result<(), String> {
    export::excel(&PathBuf::from(path), &study)
}

#[tauri::command]
fn load_risk_database(app: AppHandle) -> Result<Option<Vec<RiskCategory>>, String> {
    database::load_database(&app)
}

#[tauri::command]
fn save_risk_database(app: AppHandle, categories: Vec<RiskCategory>) -> Result<(), String> {
    database::save_database(&app, categories)
}

#[tauri::command]
fn load_default_matrix(app: AppHandle) -> Result<Option<RiskMatrix>, String> {
    database::load_matrix(&app)
}

#[tauri::command]
fn save_default_matrix(app: AppHandle, matrix: RiskMatrix) -> Result<(), String> {
    database::save_matrix(&app, matrix)
}

/// A `.hazid` path passed on the command line, e.g. when the OS opens the app via file association.
#[tauri::command]
fn launch_file() -> Option<String> {
    std::env::args().skip(1).find(|a| a.to_lowercase().ends_with(".hazid"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            app.manage(attachments::init(app.handle())?);
            let keys = menu::defaults();
            app.set_menu(menu::build(app.handle(), &keys)?)?;
            app.manage(Mutex::new(keys));
            Ok(())
        })
        // Menu actions are handled in the frontend, which owns the study state.
        .on_menu_event(|app, event| {
            let _ = app.emit("menu", event.id().0.as_str());
        })
        .invoke_handler(tauri::generate_handler![
            load_study,
            save_study,
            export_excel,
            load_risk_database,
            save_risk_database,
            load_default_matrix,
            save_default_matrix,
            reset_attachments,
            add_attachments,
            attachment_data_url,
            open_attachment,
            export_attachment,
            attachment_bytes,
            save_data_url,
            save_recovery,
            recovery_info,
            load_recovery,
            clear_recovery,
            user_name,
            set_menu_accelerators,
            launch_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXAMPLE: &str = include_str!("../tests-fixtures/example-study.json");

    /// The fixture predates v5 (texts and safeguard lists), so it goes through the upgrade.
    fn example() -> Study {
        let mut v: serde_json::Value = serde_json::from_str(EXAMPLE).unwrap();
        assert!(upgrade::upgrade_json(&mut v).unwrap());
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn save_load_roundtrip_and_export() {
        let study = example();
        let dir = std::env::temp_dir().join(format!("hazid-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let blobs = dir.join("blobs");
        std::fs::create_dir_all(&blobs).unwrap();
        let mut study = study;
        let pdf = dir.join("P&ID 001.pdf");
        std::fs::write(&pdf, b"%PDF-1.4 fake").unwrap();
        study.attachments =
            attachments::add(&blobs, &study.nodes[0].id, "pid", &[pdf.to_string_lossy().into_owned()]).unwrap();

        let file = dir.join("example.hazid");
        storage::save(&file, &study, &blobs).unwrap();
        // Saving twice must replace the file, not fail on existing tables.
        storage::save(&file, &study, &blobs).unwrap();
        let reopened = dir.join("reopened");
        let loaded = storage::load(&file, &reopened).unwrap();
        assert_eq!(serde_json::to_value(&loaded).unwrap(), serde_json::to_value(&study).unwrap());
        let a = &loaded.attachments[0];
        assert_eq!((a.name.as_str(), a.mime.as_str(), a.size), ("P&ID 001.pdf", "application/pdf", 13));
        assert_eq!(std::fs::read(reopened.join(&a.id)).unwrap(), b"%PDF-1.4 fake");

        export::excel(&dir.join("example.xlsx"), &loaded).unwrap();
        println!("written to {}", dir.display());
    }

    /// Exactly what the app sends for "New study" (src/defaults.ts `newStudy`), which must save.
    #[test]
    fn saves_and_exports_a_new_study() {
        let study: Study = serde_json::from_str(include_str!("../tests-fixtures/new-study.json")).unwrap();
        let dir = std::env::temp_dir().join(format!("hazid-new-{}", std::process::id()));
        let blobs = dir.join("blobs");
        std::fs::create_dir_all(&blobs).unwrap();
        let file = dir.join("new.hazid");
        storage::save(&file, &study, &blobs).unwrap();
        let loaded = storage::load(&file, &blobs).unwrap();
        assert_eq!(serde_json::to_value(&loaded).unwrap(), serde_json::to_value(&study).unwrap());
        assert!(loaded.categories.is_empty());
        export::excel(&dir.join("new.xlsx"), &loaded).unwrap();
    }

    #[test]
    fn opens_v1_files() {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests-fixtures/v1-example.hazid");
        let study = storage::load(&path, &std::env::temp_dir().join("hazid-v1-blobs")).unwrap();
        assert!(study.attachments.is_empty());
        assert_eq!(study.categories.len(), 7);
        assert_eq!(study.categories[0].name, "Radiological");
        assert!(study.categories[0].scenarios.iter().any(|s| s.name == "Decay heat"));
        assert_eq!(study.rows[0].scenario, "Decay heat");
        assert_eq!(study.modes, model::default_modes());
        // Texts became coded items.
        assert!(study.items.iter().any(|i| i.code == "SG-001"));
        assert!(study.items.iter().all(|i| i.kind != "hazard"), "hazards are not items any more");
    }

    #[test]
    fn upgrades_example_json_and_roundtrips_new_fields() {
        let mut study = example();
        // The fixture's first row had two safeguards in one text: now two lines with one coded safeguard each.
        let sg = |i: usize| study.item_text(&study.rows[i].safeguard_id).to_string();
        assert_eq!((sg(0).as_str(), sg(1).as_str()), ("Redundant cooling trains", "Level and temperature alarms"));
        assert_eq!(study.rows[0].scenario, study.rows[1].scenario);
        assert_eq!(study.rows[0].cause_id, study.rows[1].cause_id);
        assert_eq!(study.item_code(&study.rows[1].safeguard_id), "SG-002");
        study.nodes[0].modes = vec!["Maintenance".into()];
        study.rows[0].mode = "Maintenance".into();
        storage::assign_action_ids(&mut study);
        assert_eq!(study.rows[0].action_id, "A-001");
        study.markups.push(model::Markup {
            id: "m1".into(),
            attachment_id: "a1".into(),
            page: 2,
            node_id: study.nodes[0].id.clone(),
            x: 0.1,
            y: 0.2,
            w: 0.3,
            h: 0.25,
            note: "Pool cooling loop".into(),
            color: "#2563eb".into(),
        });
        study.changelog.push(model::ChangeEntry {
            id: "c1".into(),
            time: "2026-12-16T10:00:00Z".into(),
            author: "MG".into(),
            action: "edit".into(),
            target: "Row 1.1 · Hazard".into(),
            node_id: study.nodes[0].id.clone(),
            row_id: study.rows[0].id.clone(),
            field: "hazard".into(),
            before: "a".into(),
            after: "b".into(),
        });
        study.versions.push(model::Version {
            id: "v1".into(),
            name: "Session 1".into(),
            note: "".into(),
            created: "2026-12-16T10:00:00Z".into(),
            author: "MG".into(),
            // A snapshot in the pre-v5 layout, as v4 files hold.
            snapshot: serde_json::json!({"nodes": [], "rows": [{"id": "x", "nodeId": "n", "hazard": "Fire", "safeguards": ["Sprinklers"],
                "likelihood": null, "severity": null, "residualLikelihood": null, "residualSeverity": null}]}),
        });
        let dir = std::env::temp_dir().join(format!("hazid-v4-{}", std::process::id()));
        let blobs = dir.join("blobs");
        std::fs::create_dir_all(&blobs).unwrap();
        let file = dir.join("v4.hazid");
        storage::save(&file, &study, &blobs).unwrap();
        let loaded = storage::load(&file, &dir.join("reopened")).unwrap();
        assert_eq!(serde_json::to_value(&loaded).unwrap(), serde_json::to_value(&study).unwrap());
        export::excel(&dir.join("v4.xlsx"), &loaded).unwrap();

        // Version snapshots of old files are upgraded too.
        let mut snap = study.versions[0].snapshot.clone();
        assert!(upgrade::upgrade_json(&mut snap).unwrap());
        // The old row had a hazard but no scenario: the hazard became the scenario.
        assert_eq!(snap["rows"][0]["scenario"], "Fire");
        assert_eq!(snap["items"][0]["code"], "SG-001");
        assert_eq!(snap["rows"][0]["safeguardId"], snap["items"][0]["id"]);
        assert!(!upgrade::upgrade_json(&mut snap).unwrap(), "upgrading twice changes nothing");
    }

    #[test]
    fn rejects_non_hazid_file() {
        let file = std::env::temp_dir().join(format!("not-hazid-{}.hazid", std::process::id()));
        std::fs::write(&file, "hello").unwrap();
        let blobs = std::env::temp_dir().join("hazid-bad-blobs");
        assert!(storage::load(&file, &blobs).unwrap_err().contains("not a valid .hazid file"));
    }
}

