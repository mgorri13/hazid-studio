use serde::{Deserialize, Serialize};

/// A complete HAZID study. Mirrors `src/types.ts` on the frontend.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Study {
    pub info: StudyInfo,
    pub team: Vec<TeamMember>,
    pub nodes: Vec<Node>,
    pub rows: Vec<Row>,
    /// The study's own copy of the risk database (categories of hazardous scenarios).
    pub categories: Vec<RiskCategory>,
    pub matrix: RiskMatrix,
    /// Metadata only; file contents live in the attachment store while the study is open.
    #[serde(default)]
    pub attachments: Vec<Attachment>,
    /// Operating modes the study assesses (normal operation, maintenance…).
    #[serde(default = "default_modes")]
    pub modes: Vec<String>,
    /// Boxes drawn on P&IDs, each linking an area of a drawing to a node.
    #[serde(default)]
    pub markups: Vec<Markup>,
    /// Next number for automatic action identifiers (A-001, A-002…). Numbers are never reused.
    #[serde(default = "one")]
    pub next_action: u32,
    /// Record of every modification, oldest first.
    #[serde(default)]
    pub changelog: Vec<ChangeEntry>,
    /// Named snapshots of the study.
    #[serde(default)]
    pub versions: Vec<Version>,
}

fn one() -> u32 {
    1
}

pub fn default_modes() -> Vec<String> {
    ["Normal operation", "Start-up / shutdown", "Maintenance", "Testing / inspection", "Abnormal / emergency"]
        .iter()
        .map(|s| s.to_string())
        .collect()
}

/// A rectangle on a page of a P&ID, in fractions (0–1) of the page size.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Markup {
    pub id: String,
    pub attachment_id: String,
    /// 1-based page for PDFs; 1 for images.
    pub page: u32,
    pub node_id: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeEntry {
    pub id: String,
    /// ISO 8601 date-time.
    pub time: String,
    #[serde(default)]
    pub author: String,
    /// add, edit, delete, restore…
    pub action: String,
    /// What was changed, e.g. "Row 2.3 · Hazard".
    pub target: String,
    #[serde(default)]
    pub node_id: String,
    #[serde(default)]
    pub row_id: String,
    #[serde(default)]
    pub field: String,
    #[serde(default)]
    pub before: String,
    #[serde(default)]
    pub after: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub note: String,
    /// ISO 8601 date-time.
    pub created: String,
    #[serde(default)]
    pub author: String,
    /// The study content at that time (without changelog and versions), as the frontend sent it.
    pub snapshot: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub id: String,
    pub node_id: String,
    pub name: String,
    pub mime: String,
    pub size: u64,
    /// ISO 8601 date-time.
    pub added: String,
    /// "" for a node document, "pid" for a P&ID shown in the drawing viewer.
    #[serde(default)]
    pub kind: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StudyInfo {
    pub title: String,
    pub facility: String,
    pub reference: String,
    pub revision: String,
    pub date: String,
    pub facilitator: String,
    pub scribe: String,
    pub scope: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamMember {
    pub id: String,
    pub name: String,
    pub role: String,
    pub organisation: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    pub id: String,
    pub name: String,
    pub description: String,
    pub drawings: String,
    /// Operating modes assessed for this node.
    #[serde(default)]
    pub modes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub id: String,
    pub node_id: String,
    /// Name of the hazardous scenario from the risk database.
    pub scenario: String,
    pub hazard: String,
    pub cause: String,
    pub consequence: String,
    /// One entry per safeguard. Older files stored a single text; each line becomes an entry.
    #[serde(deserialize_with = "safeguards_compat")]
    pub safeguards: Vec<String>,
    pub likelihood: Option<i64>,
    pub severity: Option<i64>,
    pub recommendations: String,
    pub residual_likelihood: Option<i64>,
    pub residual_severity: Option<i64>,
    pub owner: String,
    pub status: String,
    pub comments: String,
    /// Operating mode; empty when the row applies to every mode.
    #[serde(default)]
    pub mode: String,
    /// Automatic action identifier such as `A-004`, given when a recommendation is first written.
    #[serde(default)]
    pub action_id: String,
}

/// Splits a legacy safeguards text into one entry per non-empty line.
pub fn split_safeguards(text: &str) -> Vec<String> {
    text.lines().map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect()
}

fn safeguards_compat<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<String>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Compat {
        List(Vec<String>),
        Text(String),
    }
    Ok(match Compat::deserialize(d)? {
        Compat::List(v) => v,
        Compat::Text(t) => split_safeguards(&t),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RiskCategory {
    pub id: String,
    pub name: String,
    pub scenarios: Vec<HazardousScenario>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HazardousScenario {
    pub id: String,
    pub name: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RiskMatrix {
    /// Ordered from lowest (index 0 = level 1) to highest.
    pub likelihood: Vec<Level>,
    /// Ordered from lowest (index 0 = level 1) to highest.
    pub severity: Vec<Level>,
    /// `cells[l - 1][s - 1]` holds the risk class code for likelihood `l` and severity `s`.
    pub cells: Vec<Vec<String>>,
    pub classes: Vec<RiskClass>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Level {
    pub code: String,
    pub label: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RiskClass {
    pub code: String,
    pub label: String,
    /// Hex colour, e.g. `#d9f2e3`.
    pub color: String,
}

impl RiskMatrix {
    pub fn class_of(&self, likelihood: Option<i64>, severity: Option<i64>) -> Option<&RiskClass> {
        let (l, s) = (likelihood?, severity?);
        let code = self
            .cells
            .get(usize::try_from(l - 1).ok()?)?
            .get(usize::try_from(s - 1).ok()?)?;
        self.classes.iter().find(|c| &c.code == code)
    }

    pub fn likelihood_code(&self, l: Option<i64>) -> String {
        level_code(&self.likelihood, l)
    }

    pub fn severity_code(&self, s: Option<i64>) -> String {
        level_code(&self.severity, s)
    }
}

fn level_code(levels: &[Level], value: Option<i64>) -> String {
    value
        .and_then(|v| usize::try_from(v - 1).ok())
        .and_then(|i| levels.get(i))
        .map(|lvl| lvl.code.clone())
        .unwrap_or_default()
}

/// Reference such as `2.3` (node 2, third scenario of that node), in the order the rows appear.
pub fn row_refs(study: &Study) -> Vec<(usize, String)> {
    let mut out = Vec::new();
    for (ni, node) in study.nodes.iter().enumerate() {
        let mut n = 0;
        for (ri, row) in study.rows.iter().enumerate() {
            if row.node_id == node.id {
                n += 1;
                out.push((ri, format!("{}.{}", ni + 1, n)));
            }
        }
    }
    out
}
