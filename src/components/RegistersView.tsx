// Traceability: every coded hazard, cause, consequence and safeguard, where it is used and how
// they relate (e.g. how many different consequences one safeguard protects against).
import { Fragment, useEffect, useMemo, useState } from "react";
import { classRank, usage } from "../groups";
import { riskClass, rowRefs } from "../risk";
import { ITEM_FIELD, ITEM_KINDS, ITEM_LABEL, type Item, type ItemKind, type RiskClass, type Row, type Study } from "../types";
import { RiskBadge } from "./fields";

interface Props {
  study: Study;
  update: (fn: (s: Study) => Study) => void;
  /** Item to show (e.g. from a code in the worksheet). */
  itemId?: string;
  onOpenRow: (row: Row) => void;
  notify: (text: string) => void;
}

const PLURAL: Record<ItemKind, string> = { hazard: "Hazards", cause: "Causes", consequence: "Consequences", safeguard: "Safeguards" };

/** Columns counting the related items of the other kinds, in a sensible order per register. */
const RELATED: Record<ItemKind, ItemKind[]> = {
  safeguard: ["consequence", "cause", "hazard"],
  consequence: ["cause", "safeguard", "hazard"],
  cause: ["consequence", "hazard", "safeguard"],
  hazard: ["cause", "consequence", "safeguard"],
};

type Sort = "code" | "lines" | "risk";

export function RegistersView({ study, update, itemId, onOpenRow, notify }: Props) {
  const initialKind = study.items.find((i) => i.id === itemId)?.kind ?? "safeguard";
  const [kind, setKind] = useState<ItemKind>(initialKind);
  const [open, setOpen] = useState<string | null>(itemId ?? null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("lines");
  const m = study.matrix;
  const refs = useMemo(() => rowRefs(study), [study]);
  const uses = useMemo(() => usage(study), [study]);
  const items = useMemo(() => new Map(study.items.map((i) => [i.id, i])), [study.items]);
  const nodeIndex = useMemo(() => new Map(study.nodes.map((n, i) => [n.id, i])), [study.nodes]);

  useEffect(() => {
    if (!itemId) return;
    const it = items.get(itemId);
    if (it) {
      setKind(it.kind);
      setOpen(it.id);
      requestAnimationFrame(() => document.getElementById(`item-${it.id}`)?.scrollIntoView({ block: "center" }));
    }
  }, [itemId]); // eslint-disable-line react-hooks/exhaustive-deps

  const worst = (rows: Row[], f: (r: Row) => RiskClass | undefined, best = false) => {
    const list = rows.map(f).filter(Boolean) as RiskClass[];
    list.sort((a, b) => (best ? classRank(study, a) - classRank(study, b) : classRank(study, b) - classRank(study, a)));
    return list[0];
  };

  const q = query.trim().toLowerCase();
  const list = study.items
    .filter((i) => i.kind === kind)
    .filter((i) => !q || `${i.code} ${i.text}`.toLowerCase().includes(q))
    .map((item) => {
      const rows = uses.get(item.id) ?? [];
      const related = Object.fromEntries(
        RELATED[kind].map((k) => [k, new Set(rows.map((r) => r[ITEM_FIELD[k]]).filter(Boolean)).size]),
      ) as Record<ItemKind, number>;
      const nodes = [...new Set(rows.map((r) => r.nodeId))].sort((a, b) => (nodeIndex.get(a) ?? 0) - (nodeIndex.get(b) ?? 0));
      const initial = worst(rows, (r) => riskClass(m, r.likelihood, r.severity));
      return { item, rows, related, nodes, initial };
    })
    .sort((a, b) =>
      sort === "lines"
        ? b.related[RELATED[kind][0]] - a.related[RELATED[kind][0]] || b.rows.length - a.rows.length
        : sort === "risk"
          ? classRank(study, b.initial) - classRank(study, a.initial)
          : a.item.code.localeCompare(b.item.code),
    );

  const setText = (id: string, text: string) =>
    update((s) => ({ ...s, items: s.items.map((i) => (i.id === id ? { ...i, text } : i)) }));

  /** Replaces one item by another everywhere (e.g. two codes written for the same safeguard). */
  const merge = (from: Item, into: Item) => {
    const field = ITEM_FIELD[from.kind];
    update((s) => ({ ...s, rows: s.rows.map((r) => (r[field] === from.id ? { ...r, [field]: into.id } : r)) }));
    setOpen(into.id);
    notify(`${from.code} merged into ${into.code}`);
  };

  const label = (id: string) => {
    const it = items.get(id);
    return it ? (
      <span className="trace-item">
        <span className="code-chip static">{it.code}</span> {it.text}
      </span>
    ) : (
      <span className="muted">—</span>
    );
  };

  const firstRelated = RELATED[kind][0];

  return (
    <div className="page wide registers">
      <div className="page-head">
        <h1>Traceability</h1>
        <div className="head-tools">
          <input className="search" placeholder="Search code or text…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select className="sort-select" value={sort} onChange={(e) => setSort(e.target.value as Sort)} title="Sort">
            <option value="lines">Most {PLURAL[firstRelated].toLowerCase()} first</option>
            <option value="risk">Highest initial risk first</option>
            <option value="code">By code</option>
          </select>
        </div>
      </div>
      <p className="muted">
        Every coded item and where it is used. A safeguard written once and picked again elsewhere keeps its code, so you can see
        how many consequences it protects against. Click a row for its lines; texts edited here change everywhere.
      </p>
      <div className="mode-tabs" role="tablist">
        {(["safeguard", "consequence", "cause", "hazard"] as ItemKind[]).map((k) => (
          <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? "active" : ""} onClick={() => setKind(k)}>
            {PLURAL[k]} <span className="count">{study.items.filter((i) => i.kind === k).length}</span>
          </button>
        ))}
      </div>

      {list.length === 0 && (
        <p className="empty-note">
          {q ? "Nothing matches." : `No ${PLURAL[kind].toLowerCase()} yet. They get a code when written in a worksheet.`}
        </p>
      )}
      {list.length > 0 && (
        <table className="simple-table trace-table">
          <thead>
            <tr>
              <th className="t-code">Code</th>
              <th>{ITEM_LABEL[kind]}</th>
              <th className="num">Lines</th>
              {RELATED[kind].map((k) => (
                <th key={k} className="num">{PLURAL[k]}</th>
              ))}
              <th>Nodes</th>
              <th title="Highest initial risk among the scenarios where it appears">Highest risk</th>
            </tr>
          </thead>
          <tbody>
            {list.map(({ item, rows, related, nodes, initial }) => {
              const expanded = open === item.id;
              return (
                <Fragment key={item.id}>
                  <tr
                    id={`item-${item.id}`}
                    className={`clickable ${expanded ? "expanded" : ""}`}
                    onClick={() => setOpen(expanded ? null : item.id)}
                  >
                    <td className="t-code">
                      <span className="code-chip static">{item.code}</span>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <input className="trace-text" value={item.text} onChange={(e) => setText(item.id, e.target.value)} />
                    </td>
                    <td className="num">{rows.length}</td>
                    {RELATED[kind].map((k) => (
                      <td key={k} className={`num ${k === firstRelated && related[k] > 1 ? "strong" : ""}`}>
                        {related[k]}
                      </td>
                    ))}
                    <td className="trace-nodes">
                      {nodes.map((n) => `${(nodeIndex.get(n) ?? -1) + 1}. ${study.nodes[nodeIndex.get(n) ?? -1]?.name ?? ""}`).join(", ")}
                    </td>
                    <td className="dash-badge">{initial ? <RiskBadge cls={initial} /> : <span className="muted">—</span>}</td>
                  </tr>
                  {expanded && (
                    <tr className="trace-detail">
                      <td colSpan={5 + RELATED[kind].length}>
                        <table className="simple-table trace-lines">
                          <thead>
                            <tr>
                              <th>Line</th>
                              <th>Node</th>
                              {ITEM_KINDS.filter((k) => k !== kind).map((k) => (
                                <th key={k}>{ITEM_LABEL[k]}</th>
                              ))}
                              <th>Initial</th>
                              <th>Residual</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map((r) => (
                              <tr key={r.id}>
                                <td>
                                  <button className="link-btn inline" onClick={() => onOpenRow(r)} title="Open in the worksheet">
                                    {refs.get(r.id)}
                                  </button>
                                </td>
                                <td>{study.nodes[nodeIndex.get(r.nodeId) ?? -1]?.name}</td>
                                {ITEM_KINDS.filter((k) => k !== kind).map((k) => (
                                  <td key={k}>{label(r[ITEM_FIELD[k]])}</td>
                                ))}
                                <td className="dash-badge"><RiskBadge cls={riskClass(m, r.likelihood, r.severity)} /></td>
                                <td className="dash-badge"><RiskBadge cls={riskClass(m, r.residualLikelihood, r.residualSeverity)} /></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        <div className="trace-actions">
                          <label>
                            <span className="muted">Same {ITEM_LABEL[kind].toLowerCase()} as another code? Merge {item.code} into</span>
                            <select
                              value=""
                              onChange={(e) => {
                                const into = items.get(e.target.value);
                                if (into) merge(item, into);
                              }}
                            >
                              <option value="">Choose…</option>
                              {study.items
                                .filter((i) => i.kind === kind && i.id !== item.id)
                                .map((i) => (
                                  <option key={i.id} value={i.id}>
                                    {i.code} {i.text.slice(0, 60)}
                                  </option>
                                ))}
                            </select>
                          </label>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
