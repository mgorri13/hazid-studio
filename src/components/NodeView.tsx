import { useEffect, useState } from "react";
import { newRow } from "../defaults";
import { load, store } from "../settings";
import { findScenario, withScenario } from "../groups";
import type { Markup, Node, RiskCategory, Study } from "../types";
import { markupColor } from "../markup";
import { Worksheet } from "./Worksheet";

interface Props {
  study: Study;
  node: Node;
  update: (fn: (s: Study) => Study) => void;
  /** Row to scroll to and flash, e.g. when coming from the risk landscape. */
  highlightId?: string;
  notify: (text: string) => void;
  /** Shows a coded item in the traceability view. */
  onOpenItem: (itemId: string) => void;
  onOpenMarkup: (m: Markup) => void;
  /** Opens the P&ID viewer, to box this node on a drawing. */
  onOpenPids: () => void;
  /** A hazardous scenario typed in the worksheet that is new: added to the shared risk database. */
  onNewScenario: (name: string) => void;
  /** Suggested hazards (the shared database), hidden until asked for. */
  library: RiskCategory[];
  showSuggested: boolean;
  onShowSuggested: (show: boolean) => void;
}

export function NodeView({ study, node, update, highlightId, notify, onOpenItem, onOpenMarkup, onOpenPids, onNewScenario, library, showSuggested, onShowSuggested }: Props) {
  const [showChecklist, setShowChecklist] = useState(() => !highlightId && load("panel.checklist", true));
  // "" shows every row; a mode shows that mode's rows (and new rows get it).
  const [mode, setMode] = useState("");
  useEffect(() => store("panel.checklist", showChecklist), [showChecklist]);

  useEffect(() => {
    if (highlightId) document.getElementById(`row-${highlightId}`)?.scrollIntoView({ block: "center" });
  }, [highlightId]);

  const nodeRows = study.rows.filter((r) => r.nodeId === node.id);
  const rows = mode ? nodeRows.filter((r) => r.mode === mode) : nodeRows;
  const markups = study.markups.filter((m) => m.nodeId === node.id);
  const pidName = (id: string) => study.attachments.find((a) => a.id === id)?.name ?? "P&ID";

  const setNode = (patch: Partial<Node>) =>
    update((s) => ({ ...s, nodes: s.nodes.map((n) => (n.id === node.id ? { ...n, ...patch } : n)) }));

  const toggleMode = (md: string) => {
    const on = node.modes.includes(md);
    // Keep the study's order of modes.
    setNode({ modes: on ? node.modes.filter((x) => x !== md) : study.modes.filter((x) => x === md || node.modes.includes(x)) });
    if (on && mode === md) setMode("");
  };

  const addScenarioRow = (scenario: string) =>
    update((s) => {
      const row = newRow(node.id, scenario, mode);
      const last = s.rows.map((r) => r.nodeId).lastIndexOf(node.id);
      const at = last === -1 ? s.rows.length : last + 1;
      return { ...s, categories: withScenario(s.categories, scenario, library), rows: [...s.rows.slice(0, at), row, ...s.rows.slice(at)] };
    });

  const usage = new Map<string, number>();
  for (const r of rows) usage.set(r.scenario, (usage.get(r.scenario) ?? 0) + 1);
  const allScenarios = study.categories.flatMap((c) => c.scenarios);
  const covered = allScenarios.filter((sc) => usage.has(sc.name)).length;
  // Suggestions already in the study are listed with the study's own hazards.
  const suggested = showSuggested
    ? library
        .map((c) => ({ ...c, scenarios: c.scenarios.filter((sc) => sc.name.trim() && !findScenario(study.categories, sc.name)) }))
        .filter((c) => c.scenarios.length > 0)
    : [];
  const tabModes = node.modes.filter((md) => study.modes.includes(md));
  const otherModes = [...new Set(nodeRows.map((r) => r.mode).filter((md) => md && !tabModes.includes(md)))];

  const toggleSuggested = () => {
    if (!showSuggested) setShowChecklist(true);
    onShowSuggested(!showSuggested);
  };

  const group = (cat: RiskCategory) => (
    <div key={cat.id} className="checklist-group">
      <div className="checklist-cat">{cat.name}</div>
      <div className="chips">
        {cat.scenarios.map((sc) => (
          <button
            key={sc.id}
            className={`chip ${usage.has(sc.name) ? "used" : ""}`}
            title={`${sc.description}\n\nClick to add a row for this hazardous scenario.`}
            onClick={() => addScenarioRow(sc.name)}
          >
            {sc.name}
            {usage.has(sc.name) && <span className="chip-count">{usage.get(sc.name)}</span>}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div className="page wide">
      <div className="node-header">
        <input className="node-title" value={node.name} onChange={(e) => setNode({ name: e.target.value })} />
        <div className="node-meta">
          <input
            placeholder="Description of the node / area / operation"
            value={node.description}
            onChange={(e) => setNode({ description: e.target.value })}
          />
          <input placeholder="Drawings / documents" value={node.drawings} onChange={(e) => setNode({ drawings: e.target.value })} />
        </div>
        <div className="node-row">
          <span className="node-row-label">Operating modes</span>
          <div className="chips">
            {study.modes.map((md) => (
              <button
                key={md}
                className={`chip ${node.modes.includes(md) ? "used" : ""}`}
                title={node.modes.includes(md) ? "Assessed for this node — click to remove" : "Click to assess this node in this mode"}
                onClick={() => toggleMode(md)}
              >
                {md}
              </button>
            ))}
            {study.modes.length === 0 && <span className="muted">Define operating modes in Study details.</span>}
          </div>
        </div>
        <div className="node-row">
          <span className="node-row-label">On P&IDs</span>
          <div className="chips">
            {markups.map((m) => (
              <button key={m.id} className="chip pid-chip" title={m.note || "Show on the P&ID"} onClick={() => onOpenMarkup(m)}>
                <i style={{ background: markupColor(m, study.nodes) }} />
                {pidName(m.attachmentId)}
                {m.note && <span className="muted"> · {m.note.length > 40 ? `${m.note.slice(0, 40)}…` : m.note}</span>}
              </button>
            ))}
            {markups.length === 0 && (
              <button className="chip" title="Open the P&IDs to box this node on a drawing" onClick={onOpenPids}>
                Not marked yet · mark on a P&ID
              </button>
            )}
          </div>
        </div>
      </div>

      <section className="checklist-panel">
        <div className="checklist-head">
          <button className="panel-toggle" onClick={() => setShowChecklist((v) => !v)}>
            <span>{showChecklist ? "▾" : "▸"} Hazards in this study{mode && ` · ${mode}`}</span>
            {allScenarios.length > 0 && (
              <span className="muted">
                {covered} of {allScenarios.length} addressed
              </span>
            )}
          </button>
          <button className={`btn ${showSuggested ? "active" : ""}`} aria-pressed={showSuggested} onClick={toggleSuggested}>
            {showSuggested ? "Hide suggested hazards" : "Show suggested hazards"}
          </button>
        </div>
        {showChecklist && (
          <div className="checklist-groups">
            {allScenarios.length === 0 && (
              <p className="muted checklist-empty">
                No hazards yet. Write them in the “Hazardous scenario” column of the worksheet, or show the suggested ones and click those that apply.
              </p>
            )}
            {study.categories.filter((c) => c.scenarios.length > 0).map(group)}
            {showSuggested && (
              <div className="checklist-suggested">
                <span>Suggested hazards</span>
                <span className="muted">Click one to add it to the worksheet and to this study.</span>
              </div>
            )}
            {suggested.map(group)}
          </div>
        )}
      </section>

      {(tabModes.length > 0 || otherModes.length > 0) && (
        <div className="mode-tabs" role="tablist">
          {["", ...tabModes, ...otherModes].map((md) => {
            const n = md ? nodeRows.filter((r) => r.mode === md).length : nodeRows.length;
            return (
              <button key={md || "all"} role="tab" aria-selected={mode === md} className={mode === md ? "active" : ""} onClick={() => setMode(md)}>
                {md || "All modes"} <span className="count">{n}</span>
              </button>
            );
          })}
          {mode && <span className="muted mode-note">New rows are assigned to “{mode}”.</span>}
        </div>
      )}

      <Worksheet
        study={study}
        node={node}
        rows={rows}
        update={update}
        mode={mode}
        highlightId={highlightId}
        notify={notify}
        onOpenItem={onOpenItem}
        onNewScenario={onNewScenario}
        library={library}
        showSuggested={showSuggested}
      />
    </div>
  );
}
