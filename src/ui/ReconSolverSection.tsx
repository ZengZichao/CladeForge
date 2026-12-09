// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
// The reconciliation workspace's DTL solver controls: prices, model options,
// "compute optimum" and "apply optimum".
//
// This is the production call chain the workspace was missing. The solver
// (`solveDtl`/`solveDtlAsync`) had unit tests but no mounted component: the
// panel edited manual assumptions only, so the optimum described in the
// documentation could not be computed from the interface at all. The section
// lives in the inspector's scenario overview, where the current scenario and
// its cost are already shown, and it writes nothing into the document until the
// user presses “Apply optimum”.

import { useState } from 'react';
import { useStore } from '../model/store';
import { solveDtlAsync, solveDtlWithPolytomiesAsync } from '../model/dtlAsync';
import type { DtlScenario, DtlSolveResult } from '../model/dtl';
import { dtlOptionsFromProject, dtlTipMapping, reconCostsOf, scenarioAssumptions, scenarioCounts } from '../model/reconSolve';
import { RECON_COST_PRESETS, type GeneTreeEntry, type ReconCosts, type ReconEventType } from '../model/types';
import { Field, NumberField, SwitchField } from './fields';
import { Section } from './Section';
import { S, tr } from './strings';
import { notify } from './toast';

interface SolverRun {
  geneId: string;
  result: DtlSolveResult;
}

// Ids only at module scope: the labels are translated text and are resolved at
// render time, so switching the interface language does not freeze this list.
const TIE_IDS: ReconEventType[][] = [
  ['duplication', 'speciation', 'transfer'],
  ['transfer', 'duplication', 'speciation'],
];

export function ReconSolverSection({ entry }: { entry: GeneTreeEntry }) {
  const project = useStore((s) => s.project);
  const apply = useStore((s) => s.apply);
  const setReconDp = useStore((s) => s.setReconDp);
  const reconDp = useStore((s) => s.reconDp);
  const [solving, setSolving] = useState(false);
  const [run, setRun] = useState<SolverRun | null>(null);

  const costs = reconCostsOf(project);
  const options = project.reconOptions ?? {};
  const tieChoices = TIE_IDS.map((id) => ({
    id,
    label: id[0] === 'duplication' ? S.recon.tieDupFirst : S.recon.tieTransferFirst,
  }));
  // A result belongs to the gene tree it was computed for. Switching the tree
  // shows no result instead of a stale scenario with another family's numbers.
  const result = run && run.geneId === entry.id ? run.result : null;
  // The store holds the scenario that was applied (or last computed) for this
  // gene tree, so the section still shows it after a remount and the rest of
  // the workspace can read the same value instead of a component-local copy.
  const stored = reconDp && reconDp.geneId === entry.id ? reconDp.scenario : null;
  const scenario: DtlScenario | null = result?.scenario ?? stored;

  const setCost = (key: keyof ReconCosts, v: number | undefined) => {
    if (v === undefined || !Number.isFinite(v) || v < 0) return;
    apply((d) => {
      d.reconCosts = { ...(d.reconCosts ?? reconCostsOf(project)), [key]: v };
    }, tr('协调代价', 'Reconciliation costs'));
  };

  const setOption = (patch: Record<string, unknown>) => {
    apply((d) => {
      d.reconOptions = { ...(d.reconOptions ?? {}), ...patch };
    }, tr('模型选项', 'Model options'));
  };

  const onSolve = async () => {
    if (solving) return;
    setSolving(true);
    try {
      // A polytomic gene tree is resolved at run time by the dedicated entry
      // point (several random binary resolutions, best scenario kept); calling
      // the binary-only solver there would reject the tree instead.
      const polytomic = Object.values(entry.doc.nodes).some((n) => n.childrenIds.length > 2);
      const args = [
        project,
        entry.doc,
        costs,
        dtlTipMapping(project, entry),
        dtlOptionsFromProject(project),
      ] as const;
      const res = polytomic
        ? await solveDtlWithPolytomiesAsync(args[0], args[1], args[2], args[3], args[4])
        : await solveDtlAsync(args[0], args[1], args[2], args[3], args[4]);
      setRun({ geneId: entry.id, result: res });
      setReconDp(res.scenario ? { geneId: entry.id, scenario: res.scenario } : null);
    } finally {
      setSolving(false);
    }
  };

  const onApply = () => {
    if (!scenario) return;
    apply((d) => {
      const g = d.geneTrees?.find((x) => x.id === entry.id);
      if (!g) return;
      g.assumptions = scenarioAssumptions(d, g, scenario);
    }, tr('应用 DTL 最优解', 'Apply DTL optimum'));
    notify.info(S.recon.solverApplied);
  };

  const counts = scenario ? scenarioCounts(scenario) : null;
  const fromStore = !result?.scenario && !!stored;
  const rootLabel = scenario ? project.nodes[scenario.rootSpeciesNode]?.label ?? scenario.rootSpeciesNode.slice(0, 6) : '';
  const timeLabel = result
    ? result.timeFeasibility === 'ages'
      ? S.recon.timeAges
      : result.timeFeasibility === 'partial'
        ? S.recon.timePartial(result.agedSpeciesNodes ?? 0, result.speciesNodes ?? 0)
        : S.recon.timeTopology
    : '';

  return (
    <Section title={S.recon.solverTitle} pinable>
      <div className="hint">{S.recon.solverHint}</div>

      <Field label={S.recon.solverPreset}>
        <select
          value=""
          onChange={(e) => {
            const preset = RECON_COST_PRESETS.find((p) => p.id === e.target.value);
            if (!preset) return;
            apply((d) => {
              d.reconCosts = { ...preset.costs };
            }, tr('协调代价', 'Reconciliation costs'));
          }}
          aria-label={S.recon.solverPreset}
        >
          <option value="">—</option>
          {RECON_COST_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </Field>

      <Field label={S.recon.costDup}>
        <NumberField value={costs.dup} min={0} step={0.5} onCommit={(v) => setCost('dup', v)} ariaLabel={S.recon.costDup} />
      </Field>
      <Field label={S.recon.costTransfer}>
        <NumberField
          value={costs.transfer}
          min={0}
          step={0.5}
          onCommit={(v) => setCost('transfer', v)}
          ariaLabel={S.recon.costTransfer}
        />
      </Field>
      <Field label={S.recon.costLoss}>
        <NumberField value={costs.loss} min={0} step={0.5} onCommit={(v) => setCost('loss', v)} ariaLabel={S.recon.costLoss} />
      </Field>

      <SwitchField
        label={S.recon.optFreeRoot}
        checked={options.freeRoot === true}
        onChange={(v) => setOption({ freeRoot: v })}
      />
      <SwitchField
        label={S.recon.optTimeAware}
        checked={options.timeAware !== false}
        onChange={(v) => setOption({ timeAware: v })}
      />
      <Field label={S.recon.optRootTransfer}>
        <NumberField
          value={options.rootTransferCost ?? 0}
          min={0}
          step={0.5}
          onCommit={(v) => setOption({ rootTransferCost: v ?? 0 })}
          ariaLabel={S.recon.optRootTransfer}
        />
      </Field>
      <Field label={S.recon.optOriginCost}>
        <NumberField
          value={options.originCost ?? 0}
          min={0}
          step={0.5}
          onCommit={(v) => setOption({ originCost: v ?? 0 })}
          ariaLabel={S.recon.optOriginCost}
        />
      </Field>
      <Field label={S.recon.optTie}>
        <select
          value={JSON.stringify(options.tiePriority ?? tieChoices[0].id)}
          onChange={(e) => {
            const choice = tieChoices.find((c) => JSON.stringify(c.id) === e.target.value);
            if (choice) setOption({ tiePriority: choice.id });
          }}
          aria-label={S.recon.optTie}
        >
          {tieChoices.map((c) => (
            <option key={c.label} value={JSON.stringify(c.id)}>
              {c.label}
            </option>
          ))}
        </select>
      </Field>

      <div className="field row-actions">
        <button className="btn" onClick={() => void onSolve()} disabled={solving}>
          {solving ? S.recon.solverSolving : S.recon.solverSolve}
        </button>
        <button className="btn" onClick={onApply} disabled={!scenario}>
          {S.recon.solverApply}
        </button>
      </div>

      {result?.error && (
        <div className="issue issue-warning">
          <span className="issue-tag">[{S.recon.solverError}]</span> {result.error}
        </div>
      )}
      {result && !result.error && !scenario && <div className="hint">{S.recon.solverNoScenario}</div>}
      {scenario && counts && (
        <>
          <div className="recon-stat-grid">
            <span className="recon-chip">
              {S.recon.solverResult} {scenario.cost}
            </span>
            {scenario.rootFees > 0 && (
              <span className="recon-chip">
                {S.recon.solverRootFees} {scenario.rootFees}
              </span>
            )}
            <span className="recon-chip chip-sigma">S {counts.speciation}</span>
            <span className="recon-chip chip-dup">D {counts.duplication}</span>
            <span className="recon-chip chip-transfer">T {counts.transfer}</span>
            <span className="recon-chip chip-loss">L {counts.losses}</span>
            {scenario.ambiguous.length > 0 && (
              <span className="recon-chip">
                {S.recon.solverAmbiguous} {scenario.ambiguous.length}
              </span>
            )}
          </div>
          {fromStore && <div className="hint">{tr('显示的是已应用的存储结果；重新计算可刷新。', 'Showing the stored applied result; recompute to refresh it.')}</div>}
          <div className="hint">
            {S.recon.solverRoot}: {rootLabel} · {scenario.freeRoot ? S.recon.solverRootFree : S.recon.solverRootFixed}
          </div>
          {timeLabel && <div className="hint">{timeLabel}</div>}
        </>
      )}
    </Section>
  );
}