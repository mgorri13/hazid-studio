//! Converts worksheets of earlier versions to the current layout.
//!
//! Before v5 rows held free texts and several safeguards; v5 coded them as items, one safeguard per
//! line. v6 drops the hazard column: the hazardous scenario is the top group of the worksheet.
//!
//! Identical texts (ignoring case and spacing) become the same item, so a safeguard written in
//! several rows gets one code. A row with several safeguards becomes one line per safeguard: every
//! line keeps the hazard, cause, consequence, ratings and residual risk; the recommendation, owner,
//! status, comments and action id stay on the first line only, so no action is duplicated.

use std::collections::HashMap;

use serde_json::Value;

use crate::attachments::unique_id;
use crate::model::{row_refs_of, Codes, HazardousScenario, Item, LegacyRow, Node, RiskCategory, Row};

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

/// Category that holds hazardous scenarios written in a worksheet (or found in old files) that
/// were not in the risk database.
pub const ADDED_CATEGORY: &str = "Added from worksheet";

/// Adds each scenario name that is in no category to `ADDED_CATEGORY` (created when needed).
pub fn ensure_scenarios(categories: &mut Vec<RiskCategory>, names: &[String]) {
    for name in names {
        let key = norm(name);
        if key.is_empty() || categories.iter().any(|c| c.scenarios.iter().any(|s| norm(&s.name) == key)) {
            continue;
        }
        let at = match categories.iter().position(|c| c.name == ADDED_CATEGORY) {
            Some(i) => i,
            None => {
                categories.push(RiskCategory { id: unique_id(), name: ADDED_CATEGORY.into(), scenarios: Vec::new() });
                categories.len() - 1
            }
        };
        categories[at].scenarios.push(HazardousScenario { id: unique_id(), name: name.trim().into(), description: String::new() });
    }
}

/// Removes coded hazards (v5): a line without a hazardous scenario takes the hazard's text as its
/// scenario (added to the study's database when new); otherwise the text goes to the comments of
/// the first line of the hazard's group, so nothing is lost. Rows must be in file order.
pub fn drop_hazards(rows: &mut [Row], items: &mut Vec<Item>, categories: &mut Vec<RiskCategory>) {
    let text: HashMap<String, String> =
        items.iter().filter(|i| i.kind == "hazard").map(|i| (i.id.clone(), i.text.trim().to_string())).collect();
    let mut previous: HashMap<String, String> = HashMap::new();
    let mut scenarios = Vec::new();
    for r in rows.iter_mut() {
        let hazard = std::mem::take(&mut r.hazard_id);
        let first_of_group = previous.get(&r.node_id) != Some(&hazard);
        previous.insert(r.node_id.clone(), hazard.clone());
        let Some(t) = text.get(&hazard).filter(|t| !t.is_empty()) else { continue };
        if r.scenario.trim().is_empty() {
            r.scenario = t.clone();
            scenarios.push(t.clone());
        } else if first_of_group && norm(t) != norm(&r.scenario) {
            r.comments = if r.comments.trim().is_empty() { format!("Hazard: {t}") } else { format!("Hazard: {t}\n{}", r.comments) };
        }
    }
    items.retain(|i| i.kind != "hazard");
    ensure_scenarios(categories, &scenarios);
}

/// Upgrades study JSON (a whole study or a version snapshot) in place; returns whether anything changed.
pub fn upgrade_json(study: &mut Value) -> Result<bool, String> {
    let rows_json = study.get("rows").cloned().unwrap_or(Value::Array(vec![]));
    let first = rows_json.as_array().and_then(|r| r.first().cloned());
    let legacy = study.get("items").is_none() && first.as_ref().is_some_and(|r| r.get("causeId").is_none());
    let v5 = first.as_ref().is_some_and(|r| r.get("hazardId").is_some())
        || study.get("items").and_then(Value::as_array).is_some_and(|i| i.iter().any(|x| x["kind"] == "hazard"));
    if !legacy && !v5 {
        return Ok(false);
    }
    let err = |e: serde_json::Error| e.to_string();
    let nodes: Vec<Node> = serde_json::from_value(study.get("nodes").cloned().unwrap_or(Value::Array(vec![]))).map_err(err)?;
    let mut categories: Vec<RiskCategory> =
        serde_json::from_value(study.get("categories").cloned().unwrap_or(Value::Array(vec![]))).map_err(err)?;
    let (mut rows, mut items, codes) = if legacy {
        let old: Vec<LegacyRow> = serde_json::from_value(rows_json).map_err(err)?;
        upgrade_rows(old, &nodes)
    } else {
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Ids {
            #[serde(default)]
            hazard_id: String,
        }
        let ids: Vec<Ids> = serde_json::from_value(rows_json.clone()).map_err(err)?;
        let mut rows: Vec<Row> = serde_json::from_value(rows_json).map_err(err)?;
        for (r, id) in rows.iter_mut().zip(ids) {
            r.hazard_id = id.hazard_id;
        }
        let items: Vec<Item> = serde_json::from_value(study.get("items").cloned().unwrap_or(Value::Array(vec![]))).map_err(err)?;
        let codes: Codes = serde_json::from_value(study.get("nextCodes").cloned().unwrap_or_default()).unwrap_or_default();
        (rows, items, codes)
    };
    drop_hazards(&mut rows, &mut items, &mut categories);
    let obj = study.as_object_mut().ok_or("study is not an object")?;
    obj.insert("rows".into(), serde_json::to_value(rows).map_err(err)?);
    obj.insert("items".into(), serde_json::to_value(items).map_err(err)?);
    obj.insert("nextCodes".into(), serde_json::to_value(codes).map_err(err)?);
    if study.get("categories").is_some() {
        study["categories"] = serde_json::to_value(categories).map_err(err)?;
    }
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
        assert_eq!(code(&lines[0].hazard_id), "H-001", "v5 still coded hazards; drop_hazards removes them");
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

#[cfg(test)]
mod drop_tests {
    use super::*;

    fn line(id: &str, scenario: &str, hazard: &str, comments: &str) -> Row {
        Row {
            id: id.into(),
            node_id: "n1".into(),
            scenario: scenario.into(),
            mode: "".into(),
            hazard_id: hazard.into(),
            cause_id: "".into(),
            consequence_id: "".into(),
            safeguard_id: "".into(),
            likelihood: None,
            severity: None,
            residual_likelihood: None,
            residual_severity: None,
            recommendations: "".into(),
            owner: "".into(),
            status: "Open".into(),
            comments: comments.into(),
            action_id: "".into(),
        }
    }

    #[test]
    fn hazard_becomes_scenario_or_comment() {
        let item = |id: &str, kind: &str, text: &str| Item { id: id.into(), kind: kind.into(), code: "X".into(), text: text.into() };
        let mut items = vec![item("h1", "hazard", "Loss of cooling"), item("h2", "hazard", "Dropped load"), item("c1", "cause", "Pump trip")];
        let mut rows = vec![
            line("a", "", "h1", ""),
            line("b", "", "h1", ""),
            line("c", "Fire", "h2", "Check"),
            line("d", "Fire", "h2", ""),
            line("e", "Loss of cooling", "h1", ""),
        ];
        let mut categories = vec![RiskCategory {
            id: "k".into(),
            name: "Thermal".into(),
            scenarios: vec![HazardousScenario { id: "s".into(), name: "Fire".into(), description: "".into() }],
        }];
        drop_hazards(&mut rows, &mut items, &mut categories);
        assert_eq!((rows[0].scenario.as_str(), rows[1].scenario.as_str()), ("Loss of cooling", "Loss of cooling"));
        assert_eq!(rows[2].comments, "Hazard: Dropped load\nCheck");
        assert_eq!(rows[3].comments, "", "only the first line of a hazard group gets the note");
        assert_eq!(rows[4].comments, "", "same text as the scenario: nothing to keep");
        assert!(rows.iter().all(|r| r.hazard_id.is_empty()));
        assert_eq!(items.len(), 1);
        assert_eq!(categories[1].name, ADDED_CATEGORY);
        assert_eq!(categories[1].scenarios.len(), 1);
        assert_eq!(categories[1].scenarios[0].name, "Loss of cooling");
    }
}
