import { useMemo, useState } from "react";
import { itemLabel } from "../groups";
import { riskClass, rowRefs } from "../risk";
import { STATUSES, type Row, type Study } from "../types";
import { RiskBadge, TextCell } from "./fields";

export function ActionsView({
  study,
  update,
  onOpenRow,
}: {
  study: Study;
  update: (fn: (s: Study) => Study) => void;
  onOpenRow: (row: Row) => void;
}) {
  const [filter, setFilter] = useState("All");
  const refs = useMemo(() => rowRefs(study), [study]);
  const nodeName = new Map(study.nodes.map((n) => [n.id, n.name]));
  const items = useMemo(() => new Map(study.items.map((i) => [i.id, i])), [study.items]);

  const actions = study.nodes
    .flatMap((n) => study.rows.filter((r) => r.nodeId === n.id))
    .filter((r) => r.recommendations.trim() !== "")
    .filter((r) => filter === "All" || r.status === filter);

  const setRow = (id: string, patch: Partial<Row>) =>
    update((s) => ({ ...s, rows: s.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));

  const m = study.matrix;
  return (
    <div className="page wide">
      <div className="page-head">
        <h1>Action register</h1>
        <div className="segmented">
          {["All", ...STATUSES].map((s) => (
            <button key={s} className={filter === s ? "active" : ""} onClick={() => setFilter(s)}>
              {s}
            </button>
          ))}
        </div>
      </div>
      <p className="muted">
        Every scenario with a recommendation, with its automatic action identifier. Edit recommendations in the node worksheet (click
        the reference).
      </p>
      <div className="sheet-wrap">
        <table className="sheet">
          <thead>
            <tr>
              <th className="c-action">Action</th>
              <th className="c-ref">Ref</th>
              <th className="c-gw">Node</th>
              <th>Scenario · cause · consequence · safeguard</th>
              <th>Recommendation</th>
              <th className="c-owner">Owner</th>
              <th className="c-status">Status</th>
              <th className="c-risk" title="Initial risk">Risk</th>
              <th className="c-risk" title="Residual risk with the line's safeguard">Res. risk</th>
            </tr>
          </thead>
          <tbody>
            {actions.map((r) => (
              <tr key={r.id}>
                <td className="c-action ref">{r.actionId}</td>
                <td className="c-ref ref">
                  <button className="link-btn inline" title="Open in the worksheet" onClick={() => onOpenRow(r)}>{refs.get(r.id)}</button>
                </td>
                <td className="c-gw text">
                  {nodeName.get(r.nodeId)}
                  {r.mode && <div className="muted">{r.mode}</div>}
                </td>
                <td className="text">
                  {r.scenario && <div className="trace-line">{r.scenario}</div>}
                  {[r.causeId, r.consequenceId, r.safeguardId].map((id) =>
                    itemLabel(items, id) ? (
                      <div key={id} className="trace-line">
                        {itemLabel(items, id)}
                      </div>
                    ) : null,
                  )}
                </td>
                <td className="text">{r.recommendations}</td>
                <td className="c-owner"><TextCell value={r.owner} onChange={(v) => setRow(r.id, { owner: v })} /></td>
                <td className="c-status">
                  <select value={r.status} onChange={(e) => setRow(r.id, { status: e.target.value })}>
                    {STATUSES.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </td>
                <td className="c-risk"><RiskBadge cls={riskClass(m, r.likelihood, r.severity)} /></td>
                <td className="c-risk"><RiskBadge cls={riskClass(m, r.residualLikelihood, r.residualSeverity)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {actions.length === 0 && <p className="empty-note">No actions.</p>}
      </div>
    </div>
  );
}
