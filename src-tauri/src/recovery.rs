//! Crash recovery. While a study has unsaved changes the frontend periodically writes a copy
//! (attachments included) to the app data folder; it is offered back on the next start and
//! removed whenever the study is saved, discarded or closed cleanly.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::model::Study;
use crate::storage;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryInfo {
    /// File the study was opened from, if any.
    pub path: Option<String>,
    pub title: String,
    /// ISO 8601 date-time of the copy.
    pub saved: String,
}

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("recovery"))
}

fn files(dir: &Path) -> (PathBuf, PathBuf) {
    (dir.join("recovery.hazid"), dir.join("recovery.json"))
}

pub fn save(app: &AppHandle, study: &Study, path: Option<String>, blobs: &Path) -> Result<(), String> {
    let dir = dir(app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let (data, info) = files(&dir);
    storage::save(&data, study, blobs)?;
    let meta = RecoveryInfo { path, title: study.info.title.clone(), saved: crate::attachments::now_iso() };
    fs::write(info, serde_json::to_string(&meta).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

pub fn info(app: &AppHandle) -> Result<Option<RecoveryInfo>, String> {
    let (data, info) = files(&dir(app)?);
    if !data.exists() || !info.exists() {
        return Ok(None);
    }
    let text = fs::read_to_string(info).map_err(|e| e.to_string())?;
    Ok(serde_json::from_str(&text).ok())
}

pub fn load(app: &AppHandle, blobs: &Path) -> Result<Study, String> {
    let (data, _) = files(&dir(app)?);
    storage::load(&data, blobs)
}

pub fn clear(app: &AppHandle) -> Result<(), String> {
    let (data, info) = files(&dir(app)?);
    let _ = fs::remove_file(data);
    let _ = fs::remove_file(info);
    Ok(())
}
