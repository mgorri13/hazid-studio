//! Converts worksheets written before v5 (free texts, several safeguards per row) to coded items
//! with one safeguard per line.
//!
//! Identical texts (ignoring case and spacing) become the same item, so a safeguard written in
//! several rows gets one code. A row with several safeguards becomes one line per safeguard: every
//! line keeps the hazard, cause, consequence, ratings and residual risk; the recommendation, owner,
//! status, comments and action id stay on the first line only, so no action is duplicated.

use std::collections::HashMap;

use serde_json::Value;

use crate::attachments::unique_id;
use crate::model::{row_refs_of, Codes, Item, LegacyRow, Node, Row};

struct Registry {
    items: Vec<Item>,
    codes: Codes,
    by_text: HashMap<(String, String), String>,
}

fn norm(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

impl Registry {
    fn id_for(&mut self, kind: &str, text: &str) -> String {
        let key = norm(text);
        if key.is_empty() {
            return String::new();
        }
        if let Some(id) = self.by_text.get(&(kind.to_string(), key.clone())) {
            return id.clone();
        }
        let item = Item { id: unique_id(), kind: kind.into(), code: self.codes.take(kind), text: text.trim().to_string() };
        let id = item.id.clone();
        self.items.push(item);
        self.by_text.insert((kind.to_string(), key), id.clone());
        id
    }
}

/// Lines and items for legacy rows. Codes are given in worksheet order (node by node).
pub fn upgrade_rows(legacy: Vec<LegacyRow>, nodes: &[Node]) -> (Vec<Row>, Vec<Item>, Codes) {
    let mut reg = Registry { items: Vec::new(), codes: Codes::default(), by_text: HashMap::new() };
    // Assign codes in the order a reader goes through the worksheet.
    let order: Vec<usize> = row_refs_of(nodes, legacy.iter().map(|r| r.node_id.as_str())).into_iter().map(|(i, _)| i).collect();
    let mut ids: HashMap<usize, (String, String, String, Vec<String>)> = HashMap::new();
    let visit = |r: &LegacyRow, reg: &mut Registry| {
        let h = reg.id_for("hazard", &r.hazard);
        let ca = reg.id_for("cause", &r.cause);
        let co = reg.id_for("consequence", &r.consequence);
        let sg = r.safeguards.iter().map(|s| reg.id_for("safeguard", s)).filter(|s| !s.is_empty()).collect();
        (h, ca, co, sg)
    };
    for &i in &order {
        let v = visit(&legacy[i], &mut reg);
        ids.insert(i, v);
    }
    // Rows of nodes that no longer exist keep their place in the file.
    for (i, r) in legacy.iter().enumerate() {
        if !ids.contains_key(&i) {
            let v = visit(r, &mut reg);
            ids.insert(i, v);
        }
    }

    let mut rows = Vec::new();
    for (i, r) in legacy.into_iter().enumerate() {
        let (h, ca, co, sgs) = ids.remove(&i).unwrap_or_default();
        let lines = if sgs.is_empty() { vec![String::new()] } else { sgs };
        for (n, sg) in lines.into_iter().enumerate() {
            let first = n == 0;
            rows.push(Row {
                id: if first { r.id.clone() } else { unique_id() },
                node_id: r.node_id.clone(),
                scenario: r.scenario.clone(),
                mode: r.mode.clone(),
                hazard_id: h.clone(),
                cause_id: ca.clone(),
                consequence_id: co.clone(),
                safeguard_id: sg,
                likelihood: r.likelihood,
                severity: r.severity,
                residual_likelihood: r.residual_likelihood,
                residual_severity: r.residual_severity,
                recommendations: if first { r.recommendations.clone() } else { String::new() },
                owner: if first { r.owner.clone() } else { String::new() },
                status: if first { r.status.clone() } else { "Open".into() },
                comments: if first { r.comments.clone() } else { String::new() },
                action_id: if first { r.action_id.clone() } else { String::new() },
            });
        }
    }
    (rows, reg.items, reg.codes)
}

/// True for study JSON (a whole study or a version snapshot) written before v5.
fn is_legacy(study: &Value) -> bool {
    study.get("items").is_none()
        && study.get("rows").and_then(Value::as_array).is_some_and(|rows| {
            rows.first().is_none_or(|r| r.get("hazardId").is_none())
        })
}

/// Upgrades study JSON in place; returns whether anything changed.
pub fn upgrade_json(study: &mut Value) -> Result<bool, String> {
    if !is_legacy(study) {
        return Ok(false);
    }
    let legacy: Vec<LegacyRow> =
        serde_json::from_value(study.get("rows").cloned().unwrap_or(Value::Array(vec![]))).map_err(|e| e.to_string())?;
    let nodes: Vec<Node> = serde_json::from_value(study.get("nodes").cloned().unwrap_or(Value::Array(vec![])))
        .map_err(|e| e.to_string())?;
    let (rows, items, codes) = upgrade_rows(legacy, &nodes);
    let obj = study.as_object_mut().ok_or("study is not an object")?;
    obj.insert("rows".into(), serde_json::to_value(rows).map_err(|e| e.to_string())?);
    obj.insert("items".into(), serde_json::to_value(items).map_err(|e| e.to_string())?);
    obj.insert("nextCodes".into(), serde_json::to_value(codes).map_err(|e| e.to_string())?);
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn legacy(id: &str, hazard: &str, cause: &str, safeguards: &[&str], rec: &str) -> LegacyRow {
        LegacyRow {
            id: id.into(),
            node_id: "n1".into(),
            scenario: "Decay heat".into(),
            hazard: hazard.into(),
            cause: cause.into(),
            consequence: "Pool boiling".into(),
            safeguards: safeguards.iter().map(|s| s.to_string()).collect(),
            likelihood: Some(3),
            severity: Some(4),
            recommendations: rec.into(),
            residual_likelihood: Some(2),
            residual_severity: Some(4),
            owner: "Ops".into(),
            status: "Open".into(),
            comments: "".into(),
            mode: "".into(),
            action_id: if rec.is_empty() { "".into() } else { "A-001".into() },
        }
    }

    #[test]
    fn splits_safeguards_and_shares_identical_texts() {
        let nodes = vec![Node { id: "n1".into(), name: "Pool".into(), description: "".into(), drawings: "".into(), modes: vec![] }];
        let rows = vec![
            legacy("r1", "Loss of cooling", "Pump trip", &["Redundant train", "Level alarm"], "Add a third pump"),
            legacy("r2", "loss of  cooling", "Pipe break", &["Level alarm"], ""),
        ];
        let (lines, items, codes) = upgrade_rows(rows, &nodes);
        assert_eq!(lines.len(), 3);
        // Same hazard and consequence in both rows (case and spacing ignored), one code each.
        assert_eq!(items.iter().filter(|i| i.kind == "hazard").count(), 1);
        assert_eq!(items.iter().filter(|i| i.kind == "consequence").count(), 1);
        assert_eq!(items.iter().filter(|i| i.kind == "safeguard").count(), 2);
        assert_ne!(lines[0].safeguard_id, lines[1].safeguard_id);
        assert_eq!(lines[1].safeguard_id, lines[2].safeguard_id, "the level alarm is one safeguard");
        assert_eq!(lines[0].id, "r1");
        assert_eq!(lines[0].action_id, "A-001");
        assert_eq!(lines[1].recommendations, "");
        assert_eq!(lines[1].likelihood, Some(3));
        assert_eq!(lines[1].residual_likelihood, Some(2));
        let code = |id: &str| items.iter().find(|i| i.id == id).unwrap().code.clone();
        assert_eq!(code(&lines[0].hazard_id), "H-001");
        assert_eq!(code(&lines[0].safeguard_id), "SG-001");
        assert_eq!(code(&lines[1].safeguard_id), "SG-002");
        assert_eq!(code(&lines[2].cause_id), "CA-002");
        assert_eq!(codes, Codes { hazard: 2, cause: 3, consequence: 2, safeguard: 3 });
    }

    #[test]
    fn keeps_a_line_for_rows_without_safeguards() {
        let (lines, items, _) = upgrade_rows(vec![legacy("r1", "", "", &[], "")], &[]);
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].hazard_id, "");
        assert!(items.iter().all(|i| i.kind == "consequence"));
    }
}
