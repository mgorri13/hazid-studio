//! `.hazid` files are SQLite databases. Saving writes a fresh database next to the
//! target and renames it over the original, so a crash never leaves a half-written study.

use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, params};

use crate::model::{
    Attachment, HazardousScenario, Item, LegacyRow, Markup, Node, RiskCategory, Row, Study, TeamMember, Version,
    default_modes, split_safeguards,
};

/// v1: flat `guidewords` table, `rows.guideword`.
/// v2: `categories` + `scenarios` tables, `rows.scenario`.
/// v3: `attachments` table holding node files as blobs.
/// v4: operating modes (study, nodes, rows), safeguards as a JSON list, action ids, P&IDs
///     (`attachments.kind`), markups, change log and named versions.
/// v5: coded `items` (hazards, causes, consequences, safeguards); rows refer to them and hold
///     one safeguard each.
/// v6: no hazard column (the hazardous scenario is the top group); `rows.hazard_id` removed.
pub const SCHEMA_VERSION: i64 = 6;

const SCHEMA: &str = "
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE team (
    id TEXT PRIMARY KEY, position INTEGER NOT NULL,
    name TEXT NOT NULL, role TEXT NOT NULL, organisation TEXT NOT NULL
);
CREATE TABLE nodes (
    id TEXT PRIMARY KEY, position INTEGER NOT NULL,
    name TEXT NOT NULL, description TEXT NOT NULL, drawings TEXT NOT NULL,
    modes TEXT NOT NULL
);
CREATE TABLE categories (
    id TEXT PRIMARY KEY, position INTEGER NOT NULL, name TEXT NOT NULL
);
CREATE TABLE scenarios (
    id TEXT PRIMARY KEY, category_id TEXT NOT NULL, position INTEGER NOT NULL,
    name TEXT NOT NULL, description TEXT NOT NULL
);
CREATE TABLE items (
    id TEXT PRIMARY KEY, position INTEGER NOT NULL, kind TEXT NOT NULL, code TEXT NOT NULL, text TEXT NOT NULL
);
CREATE TABLE rows (
    id TEXT PRIMARY KEY, position INTEGER NOT NULL,
    node_id TEXT NOT NULL, scenario TEXT NOT NULL, mode TEXT NOT NULL,
    cause_id TEXT NOT NULL, consequence_id TEXT NOT NULL, safeguard_id TEXT NOT NULL,
    likelihood INTEGER, severity INTEGER,
    residual_likelihood INTEGER, residual_severity INTEGER,
    recommendations TEXT NOT NULL, owner TEXT NOT NULL, status TEXT NOT NULL, comments TEXT NOT NULL,
    action_id TEXT NOT NULL
);
CREATE TABLE attachments (
    id TEXT PRIMARY KEY, position INTEGER NOT NULL, node_id TEXT NOT NULL,
    name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, added TEXT NOT NULL,
    data BLOB NOT NULL, kind TEXT NOT NULL
);
CREATE TABLE markups (
    id TEXT PRIMARY KEY, position INTEGER NOT NULL, attachment_id TEXT NOT NULL, page INTEGER NOT NULL,
    node_id TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,
    note TEXT NOT NULL, color TEXT NOT NULL
);
CREATE TABLE versions (
    id TEXT PRIMARY KEY, position INTEGER NOT NULL, name TEXT NOT NULL, note TEXT NOT NULL,
    created TEXT NOT NULL, author TEXT NOT NULL, snapshot TEXT NOT NULL
);
";

/// `blobs` is the attachment store: a folder holding each attachment's contents under its id.
pub fn save(path: &Path, study: &Study, blobs: &Path) -> Result<(), String> {
    let tmp = tmp_path(path);
    let _ = fs::remove_file(&tmp);
    write_db(&tmp, study, blobs).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Could not save study: {e}")
    })?;
    fs::rename(&tmp, path).map_err(|e| format!("Could not save study: {e}"))
}

/// Reads a study and extracts its attachment contents into `blobs`.
pub fn load(path: &Path, blobs: &Path) -> Result<Study, String> {
    read_db(path, blobs).map_err(|e| format!("Could not open study: {e}"))
}

enum LoadError {
    Db(rusqlite::Error),
    Format(String),
    Io(std::io::Error),
}

impl From<std::io::Error> for LoadError {
    fn from(e: std::io::Error) -> Self {
        LoadError::Io(e)
    }
}

impl From<rusqlite::Error> for LoadError {
    fn from(e: rusqlite::Error) -> Self {
        match e {
            rusqlite::Error::SqliteFailure(..) => LoadError::Format("not a valid .hazid file".into()),
            other => LoadError::Db(other),
        }
    }
}

impl std::fmt::Display for LoadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            LoadError::Db(e) => write!(f, "{e}"),
            LoadError::Format(msg) => f.write_str(msg),
            LoadError::Io(e) => write!(f, "{e}"),
        }
    }
}

fn tmp_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".saving");
    path.with_file_name(name)
}

fn write_db(path: &Path, study: &Study, blobs: &Path) -> Result<(), String> {
    write_db_inner(path, study, blobs).map_err(|e| e.to_string())
}

fn write_db_inner(path: &Path, study: &Study, blobs: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let mut conn = Connection::open(path)?;
    conn.execute_batch(SCHEMA)?;
    let tx = conn.transaction()?;
    {
        let mut meta = tx.prepare("INSERT INTO meta (key, value) VALUES (?1, ?2)")?;
        meta.execute(params!["schema_version", SCHEMA_VERSION.to_string()])?;
        meta.execute(params!["info", to_json(&study.info)])?;
        meta.execute(params!["matrix", to_json(&study.matrix)])?;
        meta.execute(params!["modes", to_json(&study.modes)])?;
        meta.execute(params!["next_action", study.next_action.to_string()])?;
        meta.execute(params!["changelog", to_json(&study.changelog)])?;
        meta.execute(params!["next_codes", to_json(&study.next_codes)])?;

        let mut items = tx.prepare("INSERT INTO items VALUES (?1, ?2, ?3, ?4, ?5)")?;
        for (i, it) in study.items.iter().enumerate() {
            items.execute(params![it.id, i, it.kind, it.code, it.text])?;
        }

        let mut team = tx.prepare("INSERT INTO team VALUES (?1, ?2, ?3, ?4, ?5)")?;
        for (i, m) in study.team.iter().enumerate() {
            team.execute(params![m.id, i, m.name, m.role, m.organisation])?;
        }

        let mut nodes = tx.prepare("INSERT INTO nodes VALUES (?1, ?2, ?3, ?4, ?5, ?6)")?;
        for (i, n) in study.nodes.iter().enumerate() {
            nodes.execute(params![n.id, i, n.name, n.description, n.drawings, to_json(&n.modes)])?;
        }

        let mut cats = tx.prepare("INSERT INTO categories VALUES (?1, ?2, ?3)")?;
        let mut scens = tx.prepare("INSERT INTO scenarios VALUES (?1, ?2, ?3, ?4, ?5)")?;
        for (i, c) in study.categories.iter().enumerate() {
            cats.execute(params![c.id, i, c.name])?;
            for (j, sc) in c.scenarios.iter().enumerate() {
                scens.execute(params![sc.id, c.id, j, sc.name, sc.description])?;
            }
        }

        let mut rows = tx.prepare(
            "INSERT INTO rows VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
        )?;
        for (i, r) in study.rows.iter().enumerate() {
            rows.execute(params![
                r.id,
                i,
                r.node_id,
                r.scenario,
                r.mode,
                r.cause_id,
                r.consequence_id,
                r.safeguard_id,
                r.likelihood,
                r.severity,
                r.residual_likelihood,
                r.residual_severity,
                r.recommendations,
                r.owner,
                r.status,
                r.comments,
                r.action_id
            ])?;
        }

        let mut atts = tx.prepare("INSERT INTO attachments VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")?;
        for (i, a) in study.attachments.iter().enumerate() {
            let data = fs::read(blobs.join(&a.id)).map_err(|e| format!("attachment \"{}\" is missing: {e}", a.name))?;
            atts.execute(params![a.id, i, a.node_id, a.name, a.mime, a.size as i64, a.added, data, a.kind])?;
        }

        let mut marks = tx.prepare("INSERT INTO markups VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)")?;
        for (i, m) in study.markups.iter().enumerate() {
            marks.execute(params![m.id, i, m.attachment_id, m.page, m.node_id, m.x, m.y, m.w, m.h, m.note, m.color])?;
        }

        let mut versions = tx.prepare("INSERT INTO versions VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")?;
        for (i, v) in study.versions.iter().enumerate() {
            versions.execute(params![v.id, i, v.name, v.note, v.created, v.author, v.snapshot.to_string()])?;
        }
    }
    tx.commit()?;
    conn.close().map_err(|(_, e)| e)?;
    Ok(())
}

fn read_db(path: &Path, blobs: &Path) -> Result<Study, LoadError> {
    let conn = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;

    let meta = |key: &str| -> Result<String, LoadError> {
        Ok(conn.query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0))?)
    };
    let version: i64 = meta("schema_version")?.parse().unwrap_or(0);
    if version > SCHEMA_VERSION {
        return Err(LoadError::Format(format!(
            "this file was created by a newer version of HAZID Studio (schema {version})"
        )));
    }
    let info = from_json(&meta("info")?)?;
    let matrix = from_json(&meta("matrix")?)?;
    let v4 = version >= 4;

    let team = conn
        .prepare("SELECT id, name, role, organisation FROM team ORDER BY position")?
        .query_map([], |r| {
            Ok(TeamMember { id: r.get(0)?, name: r.get(1)?, role: r.get(2)?, organisation: r.get(3)? })
        })?
        .collect::<Result<_, _>>()?;

    let modes_col = if v4 { "modes" } else { "'[]'" };
    let nodes: Vec<(Node, String)> = conn
        .prepare(&format!("SELECT id, name, description, drawings, {modes_col} FROM nodes ORDER BY position"))?
        .query_map([], |r| {
            Ok((
                Node { id: r.get(0)?, name: r.get(1)?, description: r.get(2)?, drawings: r.get(3)?, modes: Vec::new() },
                r.get::<_, String>(4)?,
            ))
        })?
        .collect::<Result<_, _>>()?;
    let nodes = nodes
        .into_iter()
        .map(|(n, modes)| Ok(Node { modes: from_json(&modes)?, ..n }))
        .collect::<Result<Vec<_>, LoadError>>()?;

    let categories = if version >= 2 { read_categories(&conn)? } else { read_v1_guidewords(&conn)? };
    let scenario_col = if version >= 2 { "scenario" } else { "guideword" };

    let v5 = version >= 5;
    let (rows, items, next_codes) = if v5 {
        (read_rows(&conn, version >= 6)?, read_items(&conn)?, from_json(&meta("next_codes")?)?)
    } else {
        let legacy = read_legacy_rows(&conn, scenario_col, v4)?;
        crate::upgrade::upgrade_rows(legacy, &nodes)
    };

    let attachments = if version >= 3 { read_attachments(&conn, blobs, v4)? } else { Vec::new() };

    let (modes, next_action, changelog, markups, versions) = if v4 {
        (
            from_json(&meta("modes")?)?,
            meta("next_action")?.parse().unwrap_or(1),
            from_json(&meta("changelog")?)?,
            read_markups(&conn)?,
            read_versions(&conn, version >= 6)?,
        )
    } else {
        (default_modes(), 1, Vec::new(), Vec::new(), Vec::new())
    };
    let mut study = Study {
        info,
        team,
        nodes,
        rows,
        categories,
        matrix,
        attachments,
        modes,
        markups,
        next_action,
        changelog,
        versions,
        items,
        next_codes,
    };
    if !v4 {
        assign_action_ids(&mut study);
    }
    if version < 6 {
        crate::upgrade::drop_hazards(&mut study.rows, &mut study.items, &mut study.categories);
    }
    Ok(study)
}

/// Gives every row with a recommendation an action id, in worksheet order (used for older files).
pub fn assign_action_ids(study: &mut Study) {
    let order: Vec<usize> = crate::model::row_refs(study).into_iter().map(|(i, _)| i).collect();
    for i in order {
        let row = &mut study.rows[i];
        if row.action_id.is_empty() && !row.recommendations.trim().is_empty() {
            row.action_id = format!("A-{:03}", study.next_action);
            study.next_action += 1;
        }
    }
}

fn read_markups(conn: &Connection) -> Result<Vec<Markup>, LoadError> {
    Ok(conn
        .prepare("SELECT id, attachment_id, page, node_id, x, y, w, h, note, color FROM markups ORDER BY position")?
        .query_map([], |r| {
            Ok(Markup {
                id: r.get(0)?,
                attachment_id: r.get(1)?,
                page: r.get(2)?,
                node_id: r.get(3)?,
                x: r.get(4)?,
                y: r.get(5)?,
                w: r.get(6)?,
                h: r.get(7)?,
                note: r.get(8)?,
                color: r.get(9)?,
            })
        })?
        .collect::<Result<_, _>>()?)
}

fn read_versions(conn: &Connection, current: bool) -> Result<Vec<Version>, LoadError> {
    let raw: Vec<(String, String, String, String, String, String)> = conn
        .prepare("SELECT id, name, note, created, author, snapshot FROM versions ORDER BY position")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))?
        .collect::<Result<_, _>>()?;
    raw.into_iter()
        .map(|(id, name, note, created, author, snapshot)| {
            let mut snapshot: serde_json::Value = from_json(&snapshot)?;
            // Versions saved before v6 hold an older worksheet layout.
            if !current {
                crate::upgrade::upgrade_json(&mut snapshot).map_err(LoadError::Format)?;
            }
            Ok(Version { id, name, note, created, author, snapshot })
        })
        .collect()
}

fn read_attachments(conn: &Connection, blobs: &Path, v4: bool) -> Result<Vec<Attachment>, LoadError> {
    fs::create_dir_all(blobs)?;
    let kind = if v4 { "kind" } else { "''" };
    let mut stmt = conn.prepare(&format!(
        "SELECT id, node_id, name, mime, size, added, data, {kind} FROM attachments ORDER BY position"
    ))?;
    let mut rows = stmt.query([])?;
    let mut out = Vec::new();
    while let Some(r) = rows.next()? {
        let a = Attachment {
            id: r.get(0)?,
            node_id: r.get(1)?,
            name: r.get(2)?,
            mime: r.get(3)?,
            size: r.get::<_, i64>(4)? as u64,
            added: r.get(5)?,
            kind: r.get(7)?,
        };
        let data: Vec<u8> = r.get(6)?;
        fs::write(blobs.join(&a.id), data)?;
        out.push(a);
    }
    Ok(out)
}

fn read_categories(conn: &Connection) -> Result<Vec<RiskCategory>, LoadError> {
    let mut categories: Vec<RiskCategory> = conn
        .prepare("SELECT id, name FROM categories ORDER BY position")?
        .query_map([], |r| Ok(RiskCategory { id: r.get(0)?, name: r.get(1)?, scenarios: Vec::new() }))?
        .collect::<Result<_, _>>()?;
    let mut stmt = conn.prepare("SELECT category_id, id, name, description FROM scenarios ORDER BY position")?;
    let scenarios = stmt.query_map([], |r| {
        Ok((r.get::<_, String>(0)?, HazardousScenario { id: r.get(1)?, name: r.get(2)?, description: r.get(3)? }))
    })?;
    for item in scenarios {
        let (category_id, scenario) = item?;
        if let Some(c) = categories.iter_mut().find(|c| c.id == category_id) {
            c.scenarios.push(scenario);
        }
    }
    Ok(categories)
}

/// v1 stored a flat guideword list with the category name on each entry.
fn read_v1_guidewords(conn: &Connection) -> Result<Vec<RiskCategory>, LoadError> {
    let mut categories: Vec<RiskCategory> = Vec::new();
    let mut stmt = conn.prepare("SELECT id, category, name, prompt FROM guidewords ORDER BY position")?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(1)?,
            HazardousScenario { id: r.get(0)?, name: r.get(2)?, description: r.get(3)? },
        ))
    })?;
    for item in rows {
        let (category, scenario) = item?;
        match categories.iter_mut().find(|c| c.name == category) {
            Some(c) => c.scenarios.push(scenario),
            None => categories.push(RiskCategory {
                id: format!("v1-{}", categories.len()),
                name: category,
                scenarios: vec![scenario],
            }),
        }
    }
    Ok(categories)
}

fn to_json<T: serde::Serialize>(value: &T) -> String {
    serde_json::to_string(value).expect("study metadata is always serialisable")
}

fn from_json<T: serde::de::DeserializeOwned>(s: &str) -> Result<T, LoadError> {
    serde_json::from_str(s).map_err(|e| LoadError::Format(format!("corrupt study metadata: {e}")))
}

fn read_items(conn: &Connection) -> Result<Vec<Item>, LoadError> {
    Ok(conn
        .prepare("SELECT id, kind, code, text FROM items ORDER BY position")?
        .query_map([], |r| Ok(Item { id: r.get(0)?, kind: r.get(1)?, code: r.get(2)?, text: r.get(3)? }))?
        .collect::<Result<_, _>>()?)
}

/// Rows of v5 and later. v5 lines also referred to a coded hazard (removed by `drop_hazards`).
fn read_rows(conn: &Connection, v6: bool) -> Result<Vec<Row>, LoadError> {
    let hazard = if v6 { "''" } else { "hazard_id" };
    Ok(conn
        .prepare(&format!(
            "SELECT id, node_id, scenario, mode, {hazard}, cause_id, consequence_id, safeguard_id, likelihood, severity,
                    residual_likelihood, residual_severity, recommendations, owner, status, comments, action_id
             FROM rows ORDER BY position"
        ))?
        .query_map([], |r| {
            Ok(Row {
                id: r.get(0)?,
                node_id: r.get(1)?,
                scenario: r.get(2)?,
                mode: r.get(3)?,
                hazard_id: r.get(4)?,
                cause_id: r.get(5)?,
                consequence_id: r.get(6)?,
                safeguard_id: r.get(7)?,
                likelihood: r.get(8)?,
                severity: r.get(9)?,
                residual_likelihood: r.get(10)?,
                residual_severity: r.get(11)?,
                recommendations: r.get(12)?,
                owner: r.get(13)?,
                status: r.get(14)?,
                comments: r.get(15)?,
                action_id: r.get(16)?,
            })
        })?
        .collect::<Result<_, _>>()?)
}

/// Rows of files before v5 (texts, several safeguards per row).
fn read_legacy_rows(conn: &Connection, scenario_col: &str, v4: bool) -> Result<Vec<LegacyRow>, LoadError> {
    let extra_cols = if v4 { "mode, action_id" } else { "'', ''" };
    Ok(conn
        .prepare(&format!(
            "SELECT id, node_id, {scenario_col}, hazard, cause, consequence, safeguards, likelihood, severity,
                    recommendations, residual_likelihood, residual_severity, owner, status, comments, {extra_cols}
             FROM rows ORDER BY position"
        ))?
        .query_map([], |r| {
            let safeguards: String = r.get(6)?;
            Ok(LegacyRow {
                id: r.get(0)?,
                node_id: r.get(1)?,
                scenario: r.get(2)?,
                hazard: r.get(3)?,
                cause: r.get(4)?,
                consequence: r.get(5)?,
                // v4 stores a JSON list; earlier versions a free text with one safeguard per line.
                safeguards: if v4 {
                    serde_json::from_str(&safeguards).unwrap_or_else(|_| split_safeguards(&safeguards))
                } else {
                    split_safeguards(&safeguards)
                },
                likelihood: r.get(7)?,
                severity: r.get(8)?,
                recommendations: r.get(9)?,
                residual_likelihood: r.get(10)?,
                residual_severity: r.get(11)?,
                owner: r.get(12)?,
                status: r.get(13)?,
                comments: r.get(14)?,
                mode: r.get(15)?,
                action_id: r.get(16)?,
            })
        })?
        .collect::<Result<_, _>>()?)
}
