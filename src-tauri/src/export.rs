use std::collections::HashMap;
use std::path::Path;

use rust_xlsxwriter::{Color, Format, FormatAlign, FormatBorder, Workbook, Worksheet, XlsxError};

use crate::model::{RiskClass, Row, Study, row_refs};

const HEADER_BG: u32 = 0x1F2937;
const NODE_BG: u32 = 0xF3F4F6;
const GRID: u32 = 0xD1D5DB;

pub fn excel(path: &Path, study: &Study) -> Result<(), String> {
    build(study)
        .and_then(|mut wb| wb.save(path))
        .map_err(|e| format!("Could not export to Excel: {e}"))
}

fn build(study: &Study) -> Result<Workbook, XlsxError> {
    let mut wb = Workbook::new();
    wb.push_worksheet(study_sheet(study)?);
    wb.push_worksheet(worksheet_sheet(study)?);
    wb.push_worksheet(actions_sheet(study)?);
    for (kind, title) in [("safeguard", "Safeguards"), ("consequence", "Consequences"), ("cause", "Causes"), ("scenario", "Scenarios")] {
        wb.push_worksheet(register_sheet(study, kind, title)?);
    }
    wb.push_worksheet(matrix_sheet(study)?);
    wb.push_worksheet(risk_database_sheet(study)?);
    if !study.changelog.is_empty() {
        wb.push_worksheet(changelog_sheet(study)?);
    }
    Ok(wb)
}

struct Formats {
    title: Format,
    header: Format,
    label: Format,
    cell: Format,
    center: Format,
    node: Format,
}

impl Formats {
    fn new() -> Self {
        let cell = Format::new()
            .set_text_wrap()
            .set_align(FormatAlign::Top)
            .set_border(FormatBorder::Thin)
            .set_border_color(Color::RGB(GRID))
            .set_font_size(10);
        Formats {
            title: Format::new().set_bold().set_font_size(16),
            header: Format::new()
                .set_bold()
                .set_font_size(10)
                .set_font_color(Color::White)
                .set_background_color(Color::RGB(HEADER_BG))
                .set_text_wrap()
                .set_align(FormatAlign::VerticalCenter)
                .set_border(FormatBorder::Thin)
                .set_border_color(Color::RGB(GRID)),
            label: Format::new().set_bold().set_font_size(10).set_align(FormatAlign::Top),
            center: cell.clone().set_align(FormatAlign::Center),
            node: cell.clone().set_bold().set_background_color(Color::RGB(NODE_BG)),
            cell,
        }
    }

    fn risk(&self, class: Option<&RiskClass>) -> Format {
        match class.and_then(|c| parse_hex(&c.color)) {
            Some(rgb) => self.center.clone().set_bold().set_background_color(Color::RGB(rgb)),
            None => self.center.clone(),
        }
    }
}

fn parse_hex(hex: &str) -> Option<u32> {
    u32::from_str_radix(hex.trim_start_matches('#'), 16).ok()
}

fn headers(ws: &mut Worksheet, row: u32, cols: &[(&str, f64)], f: &Formats) -> Result<(), XlsxError> {
    for (c, (name, width)) in cols.iter().enumerate() {
        let c = c as u16;
        ws.write_string_with_format(row, c, *name, &f.header)?;
        ws.set_column_width(c, *width)?;
    }
    ws.set_row_height(row, 28)?;
    Ok(())
}

fn study_sheet(study: &Study) -> Result<Worksheet, XlsxError> {
    let f = Formats::new();
    let mut ws = Worksheet::new();
    ws.set_name("Study")?;
    ws.set_column_width(0, 22)?;
    ws.set_column_width(1, 70)?;
    ws.set_column_width(2, 30)?;
    ws.set_column_width(3, 40)?;
    ws.set_column_width(4, 26)?;

    let title = if study.info.title.is_empty() { "HAZID Study" } else { &study.info.title };
    ws.write_string_with_format(0, 0, title, &f.title)?;

    let i = &study.info;
    let fields = [
        ("Facility", &i.facility),
        ("Reference", &i.reference),
        ("Revision", &i.revision),
        ("Date", &i.date),
        ("Facilitator", &i.facilitator),
        ("Scribe", &i.scribe),
        ("Scope", &i.scope),
    ];
    let mut r = 2;
    for (label, value) in fields {
        ws.write_string_with_format(r, 0, label, &f.label)?;
        ws.write_string_with_format(r, 1, value.as_str(), &f.cell)?;
        r += 1;
    }

    r += 1;
    ws.write_string_with_format(r, 0, "Team", &f.label)?;
    r += 1;
    for (c, name) in ["Name", "Role", "Organisation"].iter().enumerate() {
        ws.write_string_with_format(r, c as u16, *name, &f.header)?;
    }
    for m in &study.team {
        r += 1;
        ws.write_string_with_format(r, 0, &m.name, &f.cell)?;
        ws.write_string_with_format(r, 1, &m.role, &f.cell)?;
        ws.write_string_with_format(r, 2, &m.organisation, &f.cell)?;
    }

    r += 2;
    ws.write_string_with_format(r, 0, "Nodes", &f.label)?;
    r += 1;
    for (c, name) in ["Node", "Description", "Drawings", "Attachments", "Operating modes"].iter().enumerate() {
        ws.write_string_with_format(r, c as u16, *name, &f.header)?;
    }
    for (n, node) in study.nodes.iter().enumerate() {
        r += 1;
        ws.write_string_with_format(r, 0, format!("{}. {}", n + 1, node.name), &f.cell)?;
        ws.write_string_with_format(r, 1, &node.description, &f.cell)?;
        ws.write_string_with_format(r, 2, &node.drawings, &f.cell)?;
        let files: Vec<&str> =
            study.attachments.iter().filter(|a| a.node_id == node.id).map(|a| a.name.as_str()).collect();
        ws.write_string_with_format(r, 3, files.join("\n"), &f.cell)?;
        ws.write_string_with_format(r, 4, node.modes.join("\n"), &f.cell)?;
    }
    Ok(ws)
}

/// Start of each group of consecutive lines that share a hazardous scenario and mode (level 0), a cause (1) or a
/// consequence (2), as the worksheet shows them: `starts[level][i]` is true when line `i` opens a
/// new group. Same rule as the app (`src/groups.ts`).
fn group_starts(rows: &[&Row]) -> [Vec<bool>; 3] {
    let mut starts = [vec![true; rows.len()], vec![true; rows.len()], vec![true; rows.len()]];
    for i in 1..rows.len() {
        let (a, b) = (rows[i - 1], rows[i]);
        let h = !b.scenario.trim().is_empty() && a.scenario == b.scenario && a.mode == b.mode;
        let c = h && !b.cause_id.is_empty() && a.cause_id == b.cause_id;
        let q = c && !b.consequence_id.is_empty() && a.consequence_id == b.consequence_id;
        starts[0][i] = !h;
        starts[1][i] = !c;
        starts[2][i] = !q;
    }
    starts
}

/// Rows of a node in worksheet order.
fn node_rows<'a>(study: &'a Study, node_id: &str) -> Vec<(usize, &'a Row)> {
    study.rows.iter().enumerate().filter(|(_, r)| r.node_id == node_id).collect()
}

fn worksheet_sheet(study: &Study) -> Result<Worksheet, XlsxError> {
    let f = Formats::new();
    let m = &study.matrix;
    let mut ws = Worksheet::new();
    ws.set_name("HAZID Worksheet")?;
    let cols = [
        ("Ref", 6.0),
        ("Hazardous scenario", 18.0),
        ("Mode", 13.0),
        ("Cause ID", 8.0),
        ("Cause", 26.0),
        ("Consequence ID", 9.0),
        ("Consequence", 26.0),
        ("L", 5.0),
        ("S", 5.0),
        ("Risk", 9.0),
        ("Safeguard ID", 9.0),
        ("Safeguard", 28.0),
        ("Res. L", 6.0),
        ("Res. S", 6.0),
        ("Res. risk", 9.0),
        ("Recommendations", 30.0),
        ("Action", 8.0),
        ("Owner", 14.0),
        ("Status", 11.0),
        ("Comments", 24.0),
    ];
    // Columns merged over each group level: scenario and mode, cause, consequence (with its initial risk).
    let level_of = |c: usize| match c {
        1 | 2 => Some(0),
        3 | 4 => Some(1),
        5..=9 => Some(2),
        _ => None,
    };
    headers(&mut ws, 0, &cols, &f)?;
    let last_col = (cols.len() - 1) as u16;

    let refs: HashMap<usize, String> = row_refs(study).into_iter().collect();
    let mut r = 0u32;
    for (ni, node) in study.nodes.iter().enumerate() {
        r += 1;
        let title = if node.description.is_empty() {
            format!("Node {}: {}", ni + 1, node.name)
        } else {
            format!("Node {}: {} — {}", ni + 1, node.name, node.description)
        };
        ws.merge_range(r, 0, r, last_col, &title, &f.node)?;

        let lines = node_rows(study, &node.id);
        let only: Vec<&Row> = lines.iter().map(|(_, x)| *x).collect();
        let starts = group_starts(&only);
        let first = r + 1;
        for (li, (ri, row)) in lines.iter().enumerate() {
            let at = first + li as u32;
            let risk = m.class_of(row.likelihood, row.severity);
            let res = m.class_of(row.residual_likelihood, row.residual_severity);
            let cells: Vec<(String, Format)> = vec![
                (refs.get(ri).cloned().unwrap_or_default(), f.center.clone()),
                (row.scenario.clone(), f.cell.clone()),
                (row.mode.clone(), f.cell.clone()),
                (study.item_code(&row.cause_id).into(), f.center.clone()),
                (study.item_text(&row.cause_id).into(), f.cell.clone()),
                (study.item_code(&row.consequence_id).into(), f.center.clone()),
                (study.item_text(&row.consequence_id).into(), f.cell.clone()),
                (m.likelihood_code(row.likelihood), f.center.clone()),
                (m.severity_code(row.severity), f.center.clone()),
                (risk.map(|c| c.label.clone()).unwrap_or_default(), f.risk(risk)),
                (study.item_code(&row.safeguard_id).into(), f.center.clone()),
                (study.item_text(&row.safeguard_id).into(), f.cell.clone()),
                (m.likelihood_code(row.residual_likelihood), f.center.clone()),
                (m.severity_code(row.residual_severity), f.center.clone()),
                (res.map(|c| c.label.clone()).unwrap_or_default(), f.risk(res)),
                (row.recommendations.clone(), f.cell.clone()),
                (row.action_id.clone(), f.center.clone()),
                (row.owner.clone(), f.cell.clone()),
                (row.status.clone(), f.cell.clone()),
                (row.comments.clone(), f.cell.clone()),
            ];
            for (c, (text, format)) in cells.iter().enumerate() {
                match level_of(c) {
                    // Grouped columns: written once per group, merged over its lines.
                    Some(level) => {
                        if !starts[level][li] {
                            continue;
                        }
                        let span = (li + 1..lines.len()).take_while(|&k| !starts[level][k]).count() as u32;
                        if span == 0 {
                            ws.write_string_with_format(at, c as u16, text, format)?;
                        } else {
                            ws.merge_range(at, c as u16, at + span, c as u16, text, format)?;
                        }
                    }
                    None => {
                        ws.write_string_with_format(at, c as u16, text, format)?;
                    }
                }
            }
        }
        r += lines.len() as u32;
    }
    ws.set_freeze_panes(1, 0)?;
    ws.set_landscape();
    ws.set_repeat_rows(0, 0)?;
    Ok(ws)
}

/// One sheet per kind: where each coded cause, consequence or safeguard (or each hazardous
/// scenario) is used.
fn register_sheet(study: &Study, kind: &str, title: &str) -> Result<Worksheet, XlsxError> {
    let f = Formats::new();
    let m = &study.matrix;
    let mut ws = Worksheet::new();
    ws.set_name(title)?;
    let refs: HashMap<usize, String> = row_refs(study).into_iter().collect();
    let kinds: Vec<(&str, &str)> = [("scenario", "Scenarios"), ("cause", "Causes"), ("consequence", "Consequences"), ("safeguard", "Safeguards")]
        .into_iter()
        .filter(|(k, _)| *k != kind)
        .collect();
    let mut cols: Vec<(&str, f64)> = vec![("Code", 9.0), (title.trim_end_matches('s'), 40.0), ("Lines", 7.0)];
    cols.extend(kinds.iter().map(|(_, label)| (*label, 13.0)));
    cols.extend([("Nodes", 26.0), ("Highest initial risk", 12.0), ("References", 30.0)]);
    headers(&mut ws, 0, &cols, &f)?;

    let id_of = |row: &Row, k: &str| -> String {
        match k {
            "scenario" => row.scenario.trim().to_string(),
            "cause" => row.cause_id.clone(),
            "consequence" => row.consequence_id.clone(),
            _ => row.safeguard_id.clone(),
        }
    };
    let rank = |c: Option<&RiskClass>| c.and_then(|c| m.classes.iter().position(|x| x.code == c.code));
    let mut r = 0u32;
    // Hazardous scenarios have no code: they are listed by name.
    let entries: Vec<(String, String, String)> = if kind == "scenario" {
        let mut names: Vec<String> = study.rows.iter().map(|r| r.scenario.trim().to_string()).filter(|n| !n.is_empty()).collect();
        names.sort();
        names.dedup();
        names.into_iter().map(|n| (n.clone(), String::new(), n)).collect()
    } else {
        study.items.iter().filter(|i| i.kind == kind).map(|i| (i.id.clone(), i.code.clone(), i.text.clone())).collect()
    };
    for (id, code, text) in &entries {
        let used: Vec<(usize, &Row)> = study.rows.iter().enumerate().filter(|(_, row)| &id_of(row, kind) == id).collect();
        if used.is_empty() {
            continue;
        }
        r += 1;
        let distinct = |k: &str| {
            let mut ids: Vec<String> = used.iter().map(|(_, row)| id_of(row, k)).filter(|x| !x.is_empty()).collect();
            ids.sort();
            ids.dedup();
            ids.len()
        };
        let mut nodes: Vec<&str> = Vec::new();
        for n in &study.nodes {
            if used.iter().any(|(_, row)| row.node_id == n.id) {
                nodes.push(&n.name);
            }
        }
        let worst = used.iter().map(|(_, row)| m.class_of(row.likelihood, row.severity)).max_by_key(|c| rank(*c)).flatten();
        let mut reference: Vec<&str> = used.iter().filter_map(|(i, _)| refs.get(i).map(String::as_str)).collect();
        reference.dedup();
        let mut c = 0u16;
        ws.write_string_with_format(r, c, code, &f.center)?;
        c += 1;
        ws.write_string_with_format(r, c, text, &f.cell)?;
        c += 1;
        ws.write_number_with_format(r, c, used.len() as f64, &f.center)?;
        for (k, _) in &kinds {
            c += 1;
            ws.write_number_with_format(r, c, distinct(k) as f64, &f.center)?;
        }
        ws.write_string_with_format(r, c + 1, nodes.join("\n"), &f.cell)?;
        ws.write_string_with_format(r, c + 2, worst.map(|x| x.label.as_str()).unwrap_or(""), &f.risk(worst))?;
        ws.write_string_with_format(r, c + 3, reference.join(", "), &f.cell)?;
    }
    if r > 0 {
        ws.autofilter(0, 0, r, (cols.len() - 1) as u16)?;
    }
    ws.set_freeze_panes(1, 2)?;
    Ok(ws)
}

fn actions_sheet(study: &Study) -> Result<Worksheet, XlsxError> {
    let f = Formats::new();
    let m = &study.matrix;
    let mut ws = Worksheet::new();
    ws.set_name("Actions")?;
    let cols = [
        ("Action", 8.0),
        ("Ref", 6.0),
        ("Node", 20.0),
        ("Hazardous scenario", 30.0),
        ("Recommendation", 50.0),
        ("Owner", 16.0),
        ("Status", 12.0),
        ("Risk", 9.0),
        ("Res. risk", 9.0),
    ];
    headers(&mut ws, 0, &cols, &f)?;

    let mut r = 0u32;
    for (ri, reference) in row_refs(study) {
        let row = &study.rows[ri];
        if row.recommendations.trim().is_empty() {
            continue;
        }
        r += 1;
        let node = study.nodes.iter().find(|n| n.id == row.node_id).map(|n| n.name.as_str()).unwrap_or("");
        let risk = m.class_of(row.likelihood, row.severity);
        let res = m.class_of(row.residual_likelihood, row.residual_severity);
        ws.write_string_with_format(r, 0, &row.action_id, &f.center)?;
        ws.write_string_with_format(r, 1, &reference, &f.center)?;
        ws.write_string_with_format(r, 2, node, &f.cell)?;
        ws.write_string_with_format(r, 3, &row.scenario, &f.cell)?;
        ws.write_string_with_format(r, 4, &row.recommendations, &f.cell)?;
        ws.write_string_with_format(r, 5, &row.owner, &f.cell)?;
        ws.write_string_with_format(r, 6, &row.status, &f.cell)?;
        ws.write_string_with_format(r, 7, risk.map(|c| c.label.as_str()).unwrap_or(""), &f.risk(risk))?;
        ws.write_string_with_format(r, 8, res.map(|c| c.label.as_str()).unwrap_or(""), &f.risk(res))?;
    }
    if r > 0 {
        ws.autofilter(0, 0, r, (cols.len() - 1) as u16)?;
    }
    ws.set_freeze_panes(1, 0)?;
    Ok(ws)
}

fn matrix_sheet(study: &Study) -> Result<Worksheet, XlsxError> {
    let f = Formats::new();
    let m = &study.matrix;
    let mut ws = Worksheet::new();
    ws.set_name("Risk Map")?;
    ws.set_column_width(0, 26)?;
    for c in 1..=m.severity.len() as u16 {
        ws.set_column_width(c, 16)?;
    }

    ws.write_string_with_format(0, 0, "Risk map — scenarios per cell (initial / residual)", &f.title)?;
    let scen = scenarios(study);

    // Likelihood rows are listed from highest to lowest, as matrices are usually drawn.
    let top = 2u32;
    ws.write_string_with_format(top, 0, "Likelihood \\ Severity", &f.header)?;
    for (si, s) in m.severity.iter().enumerate() {
        ws.write_string_with_format(top, si as u16 + 1, format!("{} {}", s.code, s.label), &f.header)?;
    }
    for (offset, li) in (0..m.likelihood.len()).rev().enumerate() {
        let r = top + 1 + offset as u32;
        let l = &m.likelihood[li];
        ws.write_string_with_format(r, 0, format!("{} {}", l.code, l.label), &f.header)?;
        for si in 0..m.severity.len() {
            let (lv, sv) = (Some(li as i64 + 1), Some(si as i64 + 1));
            let current = scen.iter().filter(|x| x.initial == (lv, sv)).count();
            let residual = scen.iter().filter(|x| x.residual == (lv, sv)).count();
            let class = m.class_of(lv, sv);
            let text = format!("{current} / {residual}");
            ws.write_string_with_format(r, si as u16 + 1, &text, &f.risk(class))?;
        }
        ws.set_row_height(r, 30)?;
    }

    let mut r = top + m.likelihood.len() as u32 + 3;
    for (title, levels) in [("Likelihood", &m.likelihood), ("Severity", &m.severity)] {
        ws.write_string_with_format(r, 0, title, &f.header)?;
        ws.merge_range(r, 1, r, m.severity.len() as u16, "Description", &f.header)?;
        for lvl in levels {
            r += 1;
            ws.write_string_with_format(r, 0, format!("{} {}", lvl.code, lvl.label), &f.label)?;
            ws.merge_range(r, 1, r, m.severity.len() as u16, &lvl.description, &f.cell)?;
            ws.set_row_height(r, 30)?;
        }
        r += 2;
    }
    Ok(ws)
}

fn changelog_sheet(study: &Study) -> Result<Worksheet, XlsxError> {
    let f = Formats::new();
    let mut ws = Worksheet::new();
    ws.set_name("Change Log")?;
    let cols = [("Date", 18.0), ("Author", 16.0), ("Action", 9.0), ("What", 34.0), ("Before", 40.0), ("After", 40.0)];
    headers(&mut ws, 0, &cols, &f)?;
    // Newest first, as in the app.
    for (i, c) in study.changelog.iter().rev().enumerate() {
        let r = i as u32 + 1;
        let time = c.time.replace('T', " ").trim_end_matches('Z').chars().take(16).collect::<String>();
        for (col, text) in [time.as_str(), &c.author, &c.action, &c.target, &c.before, &c.after].iter().enumerate() {
            ws.write_string_with_format(r, col as u16, *text, &f.cell)?;
        }
    }
    ws.set_freeze_panes(1, 0)?;
    Ok(ws)
}

fn risk_database_sheet(study: &Study) -> Result<Worksheet, XlsxError> {
    let f = Formats::new();
    let mut ws = Worksheet::new();
    ws.set_name("Risk Database")?;
    headers(&mut ws, 0, &[("Category", 26.0), ("Hazardous scenario", 32.0), ("Description", 70.0)], &f)?;
    let mut r = 0u32;
    for c in &study.categories {
        for sc in &c.scenarios {
            r += 1;
            ws.write_string_with_format(r, 0, &c.name, &f.cell)?;
            ws.write_string_with_format(r, 1, &sc.name, &f.cell)?;
            ws.write_string_with_format(r, 2, &sc.description, &f.cell)?;
        }
    }
    ws.set_freeze_panes(1, 0)?;
    Ok(ws)
}

struct Scenario {
    initial: (Option<i64>, Option<i64>),
    /// The lowest residual risk reached by any of the scenario's safeguards.
    residual: (Option<i64>, Option<i64>),
}

/// Cause–consequence scenarios: the consequence groups of every node.
fn scenarios(study: &Study) -> Vec<Scenario> {
    let m = &study.matrix;
    let rank = |l: Option<i64>, s: Option<i64>| m.class_of(l, s).and_then(|c| m.classes.iter().position(|x| x.code == c.code));
    let mut out = Vec::new();
    for node in &study.nodes {
        let lines: Vec<&Row> = node_rows(study, &node.id).into_iter().map(|(_, r)| r).collect();
        let starts = group_starts(&lines);
        let mut i = 0;
        while i < lines.len() {
            let end = (i + 1..lines.len()).find(|&k| starts[2][k]).unwrap_or(lines.len());
            let group = &lines[i..end];
            let residual = group
                .iter()
                .filter(|r| rank(r.residual_likelihood, r.residual_severity).is_some())
                .min_by_key(|r| rank(r.residual_likelihood, r.residual_severity))
                .map(|r| (r.residual_likelihood, r.residual_severity))
                .unwrap_or((None, None));
            out.push(Scenario { initial: (group[0].likelihood, group[0].severity), residual });
            i = end;
        }
    }
    out
}
