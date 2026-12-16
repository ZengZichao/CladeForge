import { describe, expect, it, vi } from 'vitest';
import { parseNewick } from '../io/newick';
import { createEmptyProject } from './sampleTree';
import { addChildren } from './treeOps';
import {
  addCalibrationPoint,
  addCustomEdge,
  getCalibrationForNode,
  rerootAtNode,
  rerootOnBranch,
} from './treeOps';
import { dtlScenarioToAssumptions, solveDtl } from './dtl';
import { solveDtlWithPolytomies } from './geneTrees';
import { mapTipsByLabel, minLossesBetween, scenarioSummary } from './reconciliation';
import { reconstructMk } from './asr';
import { parsimony, presetCostMatrix } from './parsimony';
import { discreteSignal, fritzPurvisD } from './stats';
import type { Character, GeneNodeAssumption, Project, ReconCosts } from './types';

const COSTS: ReconCosts = { dup: 2, transfer: 3, loss: 1 };

function nodeByLabel(p: Project, label: string): string {
  const n = Object.values(p.nodes).find((x) => x.label === label);
  if (!n) throw new Error(`no node labelled ${label}`);
  return n.id;
}

function twoState(name = 'c1'): Character {
  return {
    id: name,
    name,
    type: 'discrete',
    states: [
      { id: '0', label: '0', color: '#000' },
      { id: '1', label: '1', color: '#fff' },
    ],
  } as Character;
}

function threeState(name = 'c1'): Character {
  return {
    id: name,
    name,
    type: 'discrete',
    states: [
      { id: '0', label: '0', color: '#000' },
      { id: '1', label: '1', color: '#fff' },
      { id: '2', label: '2', color: '#888' },
    ],
  } as Character;
}

describe('2026-12-15 review fixes', () => {
  it('#1 λ enters the DP: reported optimum equals the applied document', () => {
    const species = parseNewick('(((A:1,B:1):1,C:1):1,(D:1,(E:1,F:1):1):1);');
    const gene = parseNewick('(((F:1,E:1):1,D:1):1,(A:1,(B:1,C:1):1):1);');
    const { mappings } = mapTipsByLabel(species, gene);
    const run = (loss: number) => {
      const r = solveDtl(species, gene, { ...COSTS, loss }, mappings, {});
      expect(r.error).toBeUndefined();
      return r.scenario!;
    };
    const cheap = run(0.5);
    const expensive = run(500);
    for (const sc of [cheap, expensive]) {
      const ass = dtlScenarioToAssumptions(species, gene, sc);
      const applied = scenarioSummary(gene, ass, sc.cost > 100 ? { ...COSTS, loss: 500 } : { ...COSTS, loss: 0.5 });
      expect(sc.cost).toBeCloseTo(applied.cost + sc.rootFees, 9);
      expect(sc.totalLosses).toBe(applied.losses);
    }
    expect(cheap.totalLosses).toBeGreaterThan(0);
    expect(expensive.cost).toBeGreaterThan(cheap.cost);
  });

  it('#2 exact-zero likelihood is refused, not reported as an underflow rate', () => {
    const p = createEmptyProject();
    const [a, b] = addChildren(p, p.rootId, 2);
    const c = twoState();
    p.characters.push(c);
    p.nodes[a].branchLength = 0;
    p.nodes[b].branchLength = 0;
    p.nodes[a].charStates = { c1: '0' };
    p.nodes[b].charStates = { c1: '1' };
    const r = reconstructMk(p, c)!;
    expect(r.warnings.some((w) => w.kind === 'model-data-incompatible')).toBe(true);
    expect(Number.isNaN(r.rate.rate)).toBe(true);
    expect(r.probs.size).toBe(0);
  });

  it('#3 polytomy joiner events are collapsed onto the applied document', () => {
    const species = parseNewick('((A:1,B:1):1,(C:1,D:1):1);');
    const gene = parseNewick('(A:1,B:1,C:1,D:1);');
    const { mappings } = mapTipsByLabel(species, gene);
    const r = solveDtlWithPolytomies(species, gene, COSTS, mappings, {}, 8, 20260919);
    expect(r.error).toBeUndefined();
    const sc = r.scenario!;
    const ass = dtlScenarioToAssumptions(species, gene, sc);
    const applied = scenarioSummary(gene, ass, COSTS);
    expect(sc.cost).toBeCloseTo(applied.cost + sc.rootFees, 9);
    expect(sc.totalLosses).toBe(applied.losses);
    for (const id of Object.keys(sc.events)) expect(gene.nodes[id]).toBeTruthy();
    for (const id of Object.keys(sc.placements)) expect(gene.nodes[id]).toBeTruthy();
  });

  it('#4 Dollo mpStates contains every state of an optimal reconstruction', () => {
    const p = createEmptyProject();
    const [tip] = addChildren(p, p.rootId, 1);
    const c = { ...twoState(), model: 'dollo' } as Character;
    p.characters.push(c);
    p.nodes[tip].charStates = { c1: '1' };
    const r = parsimony(p, c);
    expect(r.cost).toBe(1);
    expect(r.mpStates.get(p.rootId)?.sort()).toEqual(['0', '1']);
  });

  it('#5 wagner is ordered and multi-state dollo uses Camin–Sokal', () => {
    const build = (model: Character['model'], matrix?: number[][]) => {
      const p = createEmptyProject();
      const [a, b, c, d] = addChildren(p, p.rootId, 4);
      const ch = { ...threeState(), model, costMatrix: matrix } as Character;
      p.characters.push(ch);
      p.nodes[a].charStates = { c1: '0' };
      p.nodes[b].charStates = { c1: '1' };
      p.nodes[c].charStates = { c1: '2' };
      p.nodes[d].charStates = { c1: '0' };
      return parsimony(p, ch);
    };
    expect(build('unordered').cost).toBe(2);
    expect(build('wagner').cost).toBe(3);
    expect(build('dollo').cost).toBe(2);
    const m = presetCostMatrix('dollo', 3);
    expect(m[0][1]).toBe(1);
    expect(m[0][2]).toBe(1);
    expect(m[1][0]).toBe(Number.POSITIVE_INFINITY);
  });

  it('#6 Dollo / Wagner no longer emit equal-weight CI/RI', () => {
    const build = (model: Character['model']) => {
      const p = createEmptyProject();
      const [x, y] = addChildren(p, p.rootId, 2);
      const [a, b] = addChildren(p, x, 2);
      const [c, d] = addChildren(p, y, 2);
      const ch = { ...twoState(), model } as Character;
      p.characters.push(ch);
      p.nodes[a].charStates = { c1: '1' };
      p.nodes[b].charStates = { c1: '0' };
      p.nodes[c].charStates = { c1: '1' };
      p.nodes[d].charStates = { c1: '0' };
      return { model, signal: discreteSignal(p, ch) };
    };
    expect(build('dollo').signal).toBeNull();
    expect(build('wagner').signal).toBeNull();
    const unordered = build('unordered').signal;
    expect(unordered).not.toBeNull();
    expect(unordered!.ri).toBeGreaterThanOrEqual(0);
    expect(unordered!.ri).toBeLessThanOrEqual(1);
  });

  it('#7 tiePriority chooses the reported event when a real tie exists', () => {
    const species = parseNewick('(A:1,B:1);');
    const gene = parseNewick('(A:1,B:1);');
    const { mappings } = mapTipsByLabel(species, gene);
    const costs = { dup: 0, transfer: 3, loss: 1 } as ReconCosts;
    const dupFirst = solveDtl(species, gene, costs, mappings, {
      tiePriority: ['duplication', 'speciation', 'transfer'],
    });
    const specFirst = solveDtl(species, gene, costs, mappings, {
      tiePriority: ['speciation', 'duplication', 'transfer'],
    });
    expect(dupFirst.scenario!.cost).toBe(0);
    expect(specFirst.scenario!.cost).toBe(0);
    expect(dupFirst.scenario!.events[gene.rootId]).toBe('duplication');
    expect(specFirst.scenario!.events[gene.rootId]).toBe('speciation');
    // A malformed priority is rejected by validation and falls back to default;
    // the alternatives list must not contain duplicate classes.
    const bad = solveDtl(species, gene, costs, mappings, {
      tiePriority: ['duplication', 'speciation', 'speciation'],
    });
    const alts = bad.scenario!.ambiguous[0]?.alternatives ?? [];
    expect(new Set(alts).size).toBe(alts.length);
  });

  it('#8 applying an optimum preserves GeneNodeAssumption.meta', () => {
    const species = parseNewick('((A:1,B:1):1,(C:1,D:1):1);');
    const gene = parseNewick('((A:1,B:1):1,(C:1,D:1):1);');
    const { mappings } = mapTipsByLabel(species, gene);
    const sc = solveDtl(species, gene, COSTS, mappings, {}).scenario!;
    const prev: Record<string, GeneNodeAssumption> = {};
    for (const [id, place] of Object.entries(sc.placements)) {
      prev[id] = { speciesNode: place, meta: { confidence: 'high' }, branchFraction: 0.4 };
    }
    const out = dtlScenarioToAssumptions(species, gene, sc, prev);
    const rows = Object.values(out).filter((a) => a.meta);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBe(Object.keys(out).length);
  });

  it('#9 single-node gene tree explains the anchored-root convention', () => {
    const species = parseNewick('(((A:1,B:1):1,C:1):1,(D:1,(E:1,F:1):1):1);');
    const gene = parseNewick('A;');
    const { mappings } = mapTipsByLabel(species, gene);
    const r = solveDtl(species, gene, COSTS, mappings, {});
    expect(r.error).toMatch(/自由根|allowFreeRoot/);
  });

  it('#10 Dollo tolerates an unreachable node instead of throwing', () => {
    const p = createEmptyProject();
    const [a, b] = addChildren(p, p.rootId, 2);
    const c = { ...twoState(), model: 'dollo' } as Character;
    p.characters.push(c);
    p.nodes[a].charStates = { c1: '0' };
    p.nodes[b].charStates = { c1: '0' };
    p.nodes.orphan = { id: 'orphan', label: 'orphan', parentId: 'ghost', childrenIds: [] };
    expect(() => parsimony(p, c)).not.toThrow();
  });

  it('#11 an unreachable gene fragment is a structural error, not silence', () => {
    const species = parseNewick('((A:1,B:1):1,(C:1,D:1):1);');
    const gene = parseNewick('((A:1,B:1):1,(C:1,D:1):1);');
    gene.nodes.strayI = { id: 'strayI', label: 'stray', parentId: null, childrenIds: ['strayT'] };
    gene.nodes.strayT = { id: 'strayT', label: 'A', parentId: 'strayI', childrenIds: [] };
    const { mappings } = mapTipsByLabel(species, gene);
    const r = solveDtl(species, gene, COSTS, mappings, {});
    expect(r.error).toMatch(/无法从根到达|unreachable/);
  });

  it('#12 invalid cost vectors are rejected with an explicit error', () => {
    const species = parseNewick('((A:1,B:1):1,(C:1,D:1):1);');
    const gene = parseNewick('((A:1,B:1):1,(C:1,D:1):1);');
    const { mappings } = mapTipsByLabel(species, gene);
    for (const bad of [
      { dup: Number.NaN, transfer: 3, loss: 1 },
      { dup: 2, transfer: Number.NaN, loss: 1 },
      { dup: -5, transfer: 3, loss: 1 },
    ]) {
      const r = solveDtl(species, gene, bad as ReconCosts, mappings, {});
      expect(r.error).toMatch(/代价参数无效|Invalid reconciliation costs/);
    }
  });

  it('#13 a short or negative matrix is infeasible, not mixed with Fitch', () => {
    const build = (matrix: number[][]) => {
      const p = createEmptyProject();
      const [a, b] = addChildren(p, p.rootId, 2);
      const ch = { ...threeState(), costMatrix: matrix } as Character;
      p.characters.push(ch);
      p.nodes[a].charStates = { c1: '0' };
      p.nodes[b].charStates = { c1: '2' };
      return parsimony(p, ch);
    };
    const short = build([[0, 5], [5, 0]]);
    expect(short.feasible).toBe(false);
    expect(short.cost).toBe(Number.POSITIVE_INFINITY);
    const negative = build([[0, -3], [-3, 0]]);
    expect(negative.feasible).toBe(false);
  });

  it('#14 permutation p-values use the +1 correction and never print 0', () => {
    const p = parseNewick('((A:0.1,B:0.1):1,(C:0.1,D:0.1):1);');
    const c = twoState('b');
    p.characters.push(c);
    for (const [label, state] of [['A', '1'], ['B', '1'], ['C', '0'], ['D', '0']] as const) {
      p.nodes[nodeByLabel(p, label)].charStates = { b: state };
    }
    const r = fritzPurvisD(p, 'b', 200, 7)!;
    expect(r.pValue).toBeGreaterThan(0);
    expect(r.pValue).toBeGreaterThanOrEqual(1 / 201);
    expect(r.pBrownian).toBeGreaterThan(0);
  });

  it('#15 a lateral move through a polytomy MRCA drops m−2 branches', () => {
    const species = parseNewick('(A:1,B:1,C:1,D:1);');
    const A = nodeByLabel(species, 'A');
    const B = nodeByLabel(species, 'B');
    expect(minLossesBetween(species, A, B)).toBe(2);
  });

  it('#16 Worker construction failure is observable and falls back synchronously', async () => {
    const species = parseNewick('((A:1,B:1):1,C:1);');
    const gene = parseNewick('((A:1,B:1):1,C:1);');
    const { mappings } = mapTipsByLabel(species, gene);
    const g = globalThis as { Worker?: unknown };
    const originalWorker = g.Worker;
    const warnings: unknown[][] = [];
    const spy = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
      warnings.push(args);
    });
    try {
      vi.resetModules();
      g.Worker = class {
        constructor() {
          throw new Error('CSP blocked Worker');
        }
      };
      const mod = await import('./dtlAsync');
      const r = await mod.solveDtlAsync(species, gene, COSTS, mappings, {});
      expect(r.error).toBeUndefined();
      expect(r.scenario!.cost).toBe(0);
      expect(warnings.some((args) => String(args[0]).includes('worker unavailable'))).toBe(true);
    } finally {
      spy.mockRestore();
      g.Worker = originalWorker;
    }
  });

  it('#17 rerooting cannot leave a self-loop or duplicate custom edge', () => {
    const p = parseNewick('((A,B)X,C)R;');
    const R = nodeByLabel(p, 'R');
    const C = nodeByLabel(p, 'C');
    addCustomEdge(p, R, C, { color: '#000', width: 1, dash: 'solid', arrow: false, curvature: 0 });
    expect(rerootAtNode(p, nodeByLabel(p, 'A'))).toBe(true);
    expect(p.customEdges.every((e) => e.sourceId !== e.targetId)).toBe(true);
    const keys = p.customEdges.map((e) => `${e.sourceId}|${e.targetId}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('#18 rerooting merges colliding calibration points on one node', () => {
    const p = parseNewick('((A,B)X:2,C)R;');
    const R = nodeByLabel(p, 'R');
    const X = nodeByLabel(p, 'X');
    addCalibrationPoint(p, { id: 'c1', nodeId: R, minAge: 90, maxAge: 110 });
    addCalibrationPoint(p, { id: 'c2', nodeId: X, minAge: 40, maxAge: 60 });
    expect(rerootAtNode(p, X)).toBe(true);
    const points = p.calibrationPoints.filter((cp) => cp.nodeId === X);
    expect(points).toHaveLength(1);
    expect(getCalibrationForNode(p, X)).toBe(points[0]);
    expect(points[0].minAge).toBe(40);
    expect(points[0].maxAge).toBe(60);
  });

  it('#19 rerootOnBranch refuses a two-node tree instead of losing half its length', () => {
    const p = parseNewick('(A:4)R;');
    const A = nodeByLabel(p, 'A');
    const before = Object.values(p.nodes).reduce((sum, n) => sum + (n.branchLength ?? 0), 0);
    expect(rerootOnBranch(p, A, 0.5)).toBe(false);
    const after = Object.values(p.nodes).reduce((sum, n) => sum + (n.branchLength ?? 0), 0);
    expect(after).toBe(before);
  });
});
