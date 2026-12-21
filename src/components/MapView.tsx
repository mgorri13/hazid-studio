import { useMemo, useState } from "react";
import { scenarios } from "../groups";
import type { Study } from "../types";
import { MatrixGrid } from "./MatrixGrid";

export function MapView({ study, onEditMatrix }: { study: Study; onEditMatrix: () => void }) {
  const [mode, setMode] = useState<"current" | "residual">("current");

  // One count per cause–consequence scenario; its residual is the lowest reached by its safeguards.
  const list = useMemo(() => scenarios(study), [study]);
  const pairs = list.map((sc) => {
    if (mode === "current") return [sc.first.likelihood, sc.first.severity];
    const best = sc.rows.find((r) => sc.residual && r.residualLikelihood != null && r.residualSeverity != null &&
      study.matrix.cells[r.residualLikelihood - 1]?.[r.residualSeverity - 1] === sc.residual.code);
    return best ? [best.residualLikelihood, best.residualSeverity] : [null, null];
  });
  const count = (li: number, si: number) => pairs.filter(([l, s]) => l === li + 1 && s === si + 1).length;
  const unrated = pairs.filter(([l, s]) => l == null || s == null).length;

  return (
    <div className="page">
      <div className="page-head">
        <h1>Risk map</h1>
        <div className="head-tools">
          <div className="segmented">
            <button className={mode === "current" ? "active" : ""} onClick={() => setMode("current")}>Initial</button>
            <button className={mode === "residual" ? "active" : ""} onClick={() => setMode("residual")}>Residual</button>
          </div>
          <button className="btn" onClick={onEditMatrix}>Edit matrix</button>
        </div>
      </div>
      <p className="muted">
        Number of cause–consequence scenarios in each cell of this study's risk matrix
        {mode === "residual" && " (each with the lowest residual risk its safeguards reach)"}
        {unrated > 0 && ` · ${unrated} not yet rated`}
      </p>
      <MatrixGrid
        matrix={study.matrix}
        cell={(li, si) => {
          const n = count(li, si);
          return n > 0 ? n : "";
        }}
      />
    </div>
  );
}
