// Overview of the study: progress, risk profile, actions, coverage of nodes and operating modes.
import { useMemo } from "react";
import { classRank, itemLabel, scenarioRef, scenarios as scenarioList, type Scenario } from "../groups";
import { relativeTime } from "../history";
import { rowRefs } from "../risk";
import type { RiskClass, Row, Study } from "../types";
import { RiskBadge } from "./fields";

interface Props {
  study: Study;
  onOpenNode: (id: string) => void;
  onOpenRow: (row: Row) => void;
  onGo: (kind: "actions" | "landscape" | "pids" | "history" | "study" | "registers") => void;
}

const pct = (n: number, d: number) => (d === 0 ? 0 : Math.round((n / d) * 100));

export function Dashboard({ study, onOpenNode, onOpenRow, onGo }: Props) {
  const m = study.matrix;
  const refs = useMemo(() => rowRefs(study), [study]);
  const rows = study.rows;
  // Risk figures count cause–consequence scenarios; a scenario's residual is the lowest its safeguards reach.
  const scs = useMemo(() => scenarioList(study), [study]);
  const items = useMemo(() => new Map(study.items.map((x) => [x.id, x])), [study.items]);
  const rank = (c?: RiskClass) => classRank(study, c);
  const current = (sc: Scenario) => sc.initial;
  const residual = (sc: Scenario) => sc.residual;
  const top = m.classes[m.classes.length - 1];

  const rated = scs.filter((sc) => current(sc)).length;
  const actions = rows.filter((r) => r.recommendations.trim());
  const openActions = actions.filter((r) => r.status !== "Closed");
  const inProgress = actions.filter((r) => r.status === "In progress").length;
  const topNow = top ? scs.filter((sc) => current(sc)?.code === top.code).length : 0;
  const topAfter = top ? scs.filter((sc) => residual(sc)?.code === top.code).length : 0;
  const scenarios = study.categories.flatMap((c) => c.scenarios.map((s) => s.name));
  const used = new Set(rows.map((r) => r.scenario));
  const checklist = scenarios.filter((s) => used.has(s)).length;
  const marked = new Set(study.markups.map((x) => x.nodeId));
  const nodesMarked = study.nodes.filter((n) => marked.has(n.id)).length;
  const noSafeguards = scs.filter((sc) => sc.safeguards.length === 0).length;
  const safeguards = study.items.filter((x) => x.kind === "safeguard");
  // Distinct consequences each safeguard protects against.
  const covers = safeguards.map((sg) => new Set(rows.filter((r) => r.safeguardId === sg.id && r.consequenceId).map((r) => r.consequenceId)).size);
  const shared = covers.filter((n) => n > 1).length;
  const nodeName = new Map(study.nodes.map((n, i) => [n.id, `${i + 1}. ${n.name || "Unnamed"}`]));

  const topRisks = scs
    .filter((r) => current(r))
    .sort((a, b) => rank(current(b)) - rank(current(a)) || rank(residual(b)) - rank(residual(a)))
    .slice(0, 8);

  const anyModes = study.nodes.some((n) => n.modes.length > 0) || rows.some((r) => r.mode);
  const modes = study.modes.filter((md) => study.nodes.some((n) => n.modes.includes(md)) || rows.some((r) => r.mode === md));

  const i = study.info;
  return (
    <div className="page wide dash">
      <div className="dash-head">
        <div>
          <h1>{i.title || "Untitled study"}</h1>
          <p className="muted">
            {[i.facility, i.reference && `${i.reference}${i.revision ? ` rev. ${i.revision}` : ""}`, i.date, i.facilitator && `Facilitator: ${i.facilitator}`]
              .filter(Boolean)
              .join(" · ") || (
              <button className="link-btn inline" onClick={() => onGo("study")}>Fill in the study details</button>
            )}
          </p>
        </div>
      </div>

      <div className="tiles">
        <Tile label="Nodes" value={study.nodes.length} sub={`${nodesMarked} marked on P&IDs`} onClick={() => onGo("pids")} />
        <Tile label="Scenarios assessed" value={scs.length} sub={`${pct(rated, scs.length)}% rated · ${noSafeguards} without safeguards`} progress={pct(rated, scs.length)} onClick={() => onGo("landscape")} />
        <Tile label="Safeguards" value={safeguards.length} sub={`${shared} protect more than one consequence`} onClick={() => onGo("registers")} />
        <Tile label="Open actions" value={openActions.length} sub={`${inProgress} in progress · ${actions.length - openActions.length} of ${actions.length} closed`} progress={pct(actions.length - openActions.length, actions.length)} onClick={() => onGo("actions")} />
        {top && <Tile label={`${top.label} risks`} value={topNow} sub={`${topAfter} still ${top.label.toLowerCase()} after safeguards`} swatch={top.color} onClick={() => onGo("landscape")} />}
        <Tile label="Checklist coverage" value={`${pct(checklist, scenarios.length)}%`} sub={`${checklist} of ${scenarios.length} hazardous scenarios used`} progress={pct(checklist, scenarios.length)} />
      </div>

      <div className="dash-grid">
        <section className="card">
          <h2>Risk profile</h2>
          <ProfileBar label="Initial" rows={scs} classOf={current} classes={m.classes} />
          <ProfileBar label="Residual" rows={scs} classOf={residual} classes={m.classes} />
          <div className="legend inline dash-legend">
            {m.classes.map((c) => (
              <span key={c.code} className="legend-item">
                <i style={{ background: c.color }} /> {c.label}
              </span>
            ))}
            <span className="legend-item">
              <i className="unrated" /> Not rated
            </span>
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <h2>Highest risks</h2>
            <button className="link-btn inline" onClick={() => onGo("landscape")}>Risk landscape →</button>
          </div>
          {topRisks.length === 0 && <p className="muted">No rated scenarios yet.</p>}
          <div className="dash-list">
            {topRisks.map((r) => (
              <button key={r.id} className="dash-risk" onClick={() => onOpenRow(r.first)}>
                <span className="ref">{scenarioRef(refs, r)}</span>
                <span className="dash-risk-text">
                  <b>{itemLabel(items, r.first.consequenceId) || itemLabel(items, r.first.hazardId) || r.first.scenario || "—"}</b>
                  <span className="muted">
                    {itemLabel(items, r.first.hazardId)} · {nodeName.get(r.nodeId)}
                    {r.first.mode && ` · ${r.first.mode}`}
                  </span>
                </span>
                <span className="dash-risk-badges">
                  <RiskBadge cls={current(r)} />
                  <span className="muted">→</span>
                  <RiskBadge cls={residual(r)} />
                </span>
              </button>
            ))}
          </div>
        </section>
      </div>

      <section className="card">
        <h2>Progress by node</h2>
        {study.nodes.length === 0 ? (
          <p className="muted">No nodes yet. Add one in the sidebar, or box areas on a P&ID.</p>
        ) : (
          <table className="simple-table dash-nodes">
            <thead>
              <tr>
                <th>Node</th>
                <th className="num">Scenarios</th>
                <th>Rated</th>
                <th>With safeguards</th>
                <th className="num">Open actions</th>
                <th>Initial risk</th>
                <th>Highest residual</th>
                <th>P&ID</th>
              </tr>
            </thead>
            <tbody>
              {study.nodes.map((n, ni) => {
                const rs = scs.filter((sc) => sc.nodeId === n.id);
                const rt = rs.filter((sc) => current(sc)).length;
                const sg = rs.filter((sc) => sc.safeguards.length > 0).length;
                const open = rows.filter((r) => r.nodeId === n.id && r.recommendations.trim() && r.status !== "Closed").length;
                const worst = rs.map(residual).filter(Boolean).sort((a, b) => rank(b) - rank(a))[0];
                return (
                  <tr key={n.id} className="clickable" onClick={() => onOpenNode(n.id)}>
                    <td>
                      <span className="node-num">{ni + 1}</span> {n.name || "Unnamed"}
                    </td>
                    <td className="num">{rs.length}</td>
                    <td><Meter value={pct(rt, rs.length)} /></td>
                    <td><Meter value={pct(sg, rs.length)} /></td>
                    <td className="num">{open || <span className="muted">0</span>}</td>
                    <td className="dash-mini"><ProfileBar rows={rs} classOf={current} classes={m.classes} mini /></td>
                    <td className="dash-badge">{worst ? <RiskBadge cls={worst} /> : <span className="muted">—</span>}</td>
                    <td>{marked.has(n.id) ? "✓" : <span className="muted">—</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <div className="dash-grid">
        <section className="card">
          <h2>Operating modes</h2>
          {!anyModes || modes.length === 0 ? (
            <p className="muted">
              Select the operating modes of each node (normal operation, maintenance…) in its worksheet to track which have been assessed.
            </p>
          ) : (
            <table className="simple-table mode-grid">
              <thead>
                <tr>
                  <th>Node</th>
                  {modes.map((md) => (
                    <th key={md} className="num">{md}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {study.nodes.map((n, ni) => (
                  <tr key={n.id} className="clickable" onClick={() => onOpenNode(n.id)}>
                    <td>
                      <span className="node-num">{ni + 1}</span> {n.name || "Unnamed"}
                    </td>
                    {modes.map((md) => {
                      const k = scs.filter((sc) => sc.nodeId === n.id && sc.first.mode === md).length;
                      const applies = n.modes.includes(md);
                      return (
                        <td
                          key={md}
                          className={`num ${applies && k === 0 ? "gap" : ""} ${k > 0 ? "done" : ""}`}
                          title={applies ? (k ? `${k} scenario(s)` : "Not assessed yet") : "Not applicable to this node"}
                        >
                          {k > 0 ? k : applies ? "to do" : ""}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <h2>Recent changes</h2>
            <button className="link-btn inline" onClick={() => onGo("history")}>History →</button>
          </div>
          {study.changelog.length === 0 && <p className="muted">No changes recorded yet.</p>}
          <div className="dash-list">
            {study.changelog
              .slice(-8)
              .reverse()
              .map((c) => (
                <div key={c.id} className="dash-change">
                  <span className={`chg-action ${c.action}`}>{c.action}</span>
                  <span className="dash-change-text">
                    {c.target}
                    {c.after && <span className="muted"> — {c.after.length > 60 ? `${c.after.slice(0, 60)}…` : c.after}</span>}
                  </span>
                  <span className="muted dash-change-time">{relativeTime(c.time)}</span>
                </div>
              ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function Tile(props: { label: string; value: number | string; sub: string; progress?: number; swatch?: string; onClick?: () => void }) {
  const Tag = props.onClick ? "button" : "div";
  return (
    <Tag className={`tile ${props.onClick ? "clickable" : ""}`} onClick={props.onClick}>
      <span className="tile-label">
        {props.swatch && <i style={{ background: props.swatch }} />}
        {props.label}
      </span>
      <span className="tile-value">{props.value}</span>
      {props.progress != null && (
        <span className="tile-progress">
          <span style={{ width: `${props.progress}%` }} />
        </span>
      )}
      <span className="tile-sub">{props.sub}</span>
    </Tag>
  );
}

function Meter({ value }: { value: number }) {
  return (
    <span className="meter" title={`${value}%`}>
      <span className="meter-track">
        <span style={{ width: `${value}%` }} />
      </span>
      <span className="meter-value">{value}%</span>
    </span>
  );
}

/** Scenarios split by risk class, lowest class first, unrated at the end. */
function ProfileBar<T>(props: { label?: string; rows: T[]; classOf: (r: T) => RiskClass | undefined; classes: RiskClass[]; mini?: boolean }) {
  const total = props.rows.length;
  const counts = props.classes.map((c) => ({ c, n: props.rows.filter((r) => props.classOf(r)?.code === c.code).length }));
  const unrated = total - counts.reduce((a, x) => a + x.n, 0);
  if (total === 0) return props.mini ? <span className="muted">—</span> : <p className="muted">No scenarios yet.</p>;
  return (
    <div className={`profile ${props.mini ? "mini" : ""}`}>
      {props.label && <span className="profile-label">{props.label}</span>}
      <span className="profile-bar">
        {counts
          .filter((x) => x.n > 0)
          .map((x) => (
            <span key={x.c.code} style={{ flexGrow: x.n, background: x.c.color }} title={`${x.c.label}: ${x.n} (${pct(x.n, total)}%)`}>
              {!props.mini && pct(x.n, total) >= 8 && x.n}
            </span>
          ))}
        {unrated > 0 && (
          <span className="unrated" style={{ flexGrow: unrated }} title={`Not rated: ${unrated}`}>
            {!props.mini && pct(unrated, total) >= 8 && unrated}
          </span>
        )}
      </span>
    </div>
  );
}
