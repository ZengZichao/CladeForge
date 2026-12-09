// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
// Shared plumbing between the reconciliation workspace and the DTL solver.
//
// The user-facing workspace used to call `solveDtl` only from tests: the solver
// existed, was documented and was priced, but no production component could
// reach it after the rail was retired. These helpers are the single place that
// translates a project's stored reconciliation model into solver options and
// gene-tip mappings, so the button, the report and the tests cannot drift apart.

import { dtlScenarioToAssumptions, type DtlOptions, type DtlScenario } from './dtl';
import { mapTipsByLabel } from './reconciliation';
import {
  DEFAULT_RECON_COSTS,
  type GeneNodeAssumption,
  type GeneTreeEntry,
  type NodeId,
  type Project,
  type ReconCosts,
  type ReconEventType,
  type ReconOptions,
} from './types';

/** The DTL options a project currently asks for (stored, not hidden defaults). */
export function dtlOptionsFromProject(project: Project): DtlOptions {
  const o: ReconOptions = project.reconOptions ?? {};
  return {
    // The solver's default is the anchored root; a stored `true` is the only
    // way to float it, and the fee is part of the comparison (not an afterthought).
    allowFreeRoot: o.freeRoot === true,
    rootTransferCost: o.rootTransferCost ?? 0,
    originCost: o.originCost ?? 0,
    timeAware: o.timeAware !== false,
    ...(o.tiePriority?.length ? { tiePriority: o.tiePriority } : {}),
  };
}

/**
 * Gene-tip → species placement for a solve.
 *
 * An explicit assumption on a tip wins (the user may have re-targeted it); the
 * rest come from the shared label map, the same map the canvas draws. Without
 * this, a gene family whose tips are named `aR`/`aAB` (the built-in sample)
 * would hand the solver an all-null override and produce no scenario.
 */
export function dtlTipMapping(
  project: Project,
  entry: GeneTreeEntry,
): Record<NodeId, NodeId | null> {
  const mapping = { ...mapTipsByLabel(project, entry.doc).mappings };
  for (const [gid, a] of Object.entries(entry.assumptions)) {
    const node = entry.doc.nodes[gid];
    if (node && node.childrenIds.length === 0 && a?.speciesNode) {
      mapping[gid] = a.speciesNode;
    }
  }
  return mapping;
}

/** The project's costs, with the documented unit default when unset. */
export function reconCostsOf(project: Project): ReconCosts {
  return project.reconCosts ?? DEFAULT_RECON_COSTS;
}

/**
 * Convert a solved scenario into the editable assumption map for an entry.
 * Kept here (rather than inline in the React component) so the E2E test and the
 * button run exactly the same conversion.
 */
export function scenarioAssumptions(
  project: Project,
  entry: GeneTreeEntry,
  scenario: DtlScenario,
): Record<NodeId, GeneNodeAssumption> {
  return dtlScenarioToAssumptions(project, entry.doc, scenario, entry.assumptions);
}

/** Event-class counts of a solved scenario (S/D/T) plus its loss total. */
export function scenarioCounts(scenario: DtlScenario): {
  speciation: number;
  duplication: number;
  transfer: number;
  losses: number;
} {
  const counts = { speciation: 0, duplication: 0, transfer: 0, losses: scenario.totalLosses };
  for (const ev of Object.values(scenario.events) as ReconEventType[]) {
    if (ev === 'speciation') counts.speciation += 1;
    else if (ev === 'duplication') counts.duplication += 1;
    else if (ev === 'transfer') counts.transfer += 1;
  }
  return counts;
}