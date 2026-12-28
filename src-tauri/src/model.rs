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
    /// Coded hazards, causes, consequences and safeguards that worksheet lines refer to.
    #[serde(default)]
    pub items: Vec<Item>,
    /// Next number for each kind of item code. Numbers are never reused.
    #[serde(default)]
    pub next_codes: Codes,
}

/// A cause, consequence or safeguard with a code that stays the same wherever it is used.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    /// "cause", "consequence" or "safeguard" ("hazard" only in v5 files, see `upgrade::drop_hazards`).
    pub kind: String,
    /// e.g. `SG-004`.
    pub code: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
// The app only keeps the kinds it uses, so a kind missing from its data starts at 1.
#[serde(rename_all = "camelCase", default)]
pub struct Codes {
    pub hazard: u32,
    pub cause: u32,
    pub consequence: u32,
    pub safeguard: u32,
}

impl Default for Codes {
    fn default() -> Self {
        Codes { hazard: 1, cause: 1, consequence: 1, safeguard: 1 }
    }
}

pub fn code_prefix(kind: &str) -> &'static str {
    match kind {
        "hazard" => "H",
        "cause" => "CA",
        "consequence" => "CO",
        _ => "SG",
    }
}

impl Codes {
    /// Takes the next code for `kind`, e.g. `CA-007`.
    pub fn take(&mut self, kind: &str) -> String {
        let n = match kind {
            "hazard" => &mut self.hazard,
            "cause" => &mut self.cause,
            "consequence" => &mut self.consequence,
            _ => &mut self.safeguard,
        };
        let code = format!("{}-{:03}", code_prefix(kind), *n);
        *n += 1;
        code
    }
}

impl Study {
    /// Text of the item `id` ("" for none).
    pub fn item_text(&self, id: &str) -> &str {
        self.item(id).map(|i| i.text.as_str()).unwrap_or("")
    }

    pub fn item_code(&self, id: &str) -> &str {
        self.item(id).map(|i| i.code.as_str()).unwrap_or("")
    }

    pub fn item(&self, id: &str) -> Option<&Item> {
        if id.is_empty() {
            return None;
        }
        self.items.iter().find(|i| i.id == id)
    }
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
    /// Operating mode; empty when the line applies to every mode.
    #[serde(default)]
    pub mode: String,
    /// Only while upgrading files of v5 (when lines also referred to a coded hazard); never sent
    /// to the app nor saved. See `upgrade::drop_hazards`.
    #[serde(skip)]
    pub hazard_id: String,
    /// Items this line refers to ("" when not filled in). Lines that share the scenario, mode, cause
    /// and consequence of the line above are shown as one group in the worksheet.
    #[serde(default)]
    pub cause_id: String,
    #[serde(default)]
    pub consequence_id: String,
    #[serde(default)]
    pub safeguard_id: String,
    /// Initial (unmitigated) risk of the cause–consequence scenario.
    pub likelihood: Option<i64>,
    pub severity: Option<i64>,
    /// Risk once this line's safeguard is credited.
    pub residual_likelihood: Option<i64>,
    pub residual_severity: Option<i64>,
    pub recommendations: String,
    pub owner: String,
    pub status: String,
    pub comments: String,
    /// Automatic action identifier such as `A-004`, given when a recommendation is first written.
    #[serde(default)]
    pub action_id: String,
}

/// A worksheet row as stored before v5: free texts and a list of safeguards in one row.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyRow {
    pub id: String,
    pub node_id: String,
    #[serde(default)]
    pub scenario: String,
    #[serde(default)]
    pub hazard: String,
    #[serde(default)]
    pub cause: String,
    #[serde(default)]
    pub consequence: String,
    #[serde(default, deserialize_with = "safeguards_compat")]
    pub safeguards: Vec<String>,
    pub likelihood: Option<i64>,
    pub severity: Option<i64>,
    #[serde(default)]
    pub recommendations: String,
    pub residual_likelihood: Option<i64>,
    pub residual_severity: Option<i64>,
    #[serde(default)]
    pub owner: String,
    #[serde(default = "open")]
    pub status: String,
    #[serde(default)]
    pub comments: String,
    #[serde(default)]
    pub mode: String,
    #[serde(default)]
    pub action_id: String,
}

fn open() -> String {
    "Open".into()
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
    row_refs_of(&study.nodes, study.rows.iter().map(|r| r.node_id.as_str()))
}

/// Worksheet references ("2.3") in worksheet order: (index of the row, reference).
pub fn row_refs_of<'a>(nodes: &[Node], row_nodes: impl Iterator<Item = &'a str> + Clone) -> Vec<(usize, String)> {
    let mut out = Vec::new();
    for (ni, node) in nodes.iter().enumerate() {
        let mut n = 0;
        for (ri, node_id) in row_nodes.clone().enumerate() {
            if node_id == node.id {
                n += 1;
                out.push((ri, format!("{}.{}", ni + 1, n)));
            }
        }
    }
    out
}
