// Optimal DTL reconciliation via dynamic programming (asymmetric model).
//
// State per (gene node, species node): minimal cost of placing the gene node
// ON that species node. Internal gene nodes consider duplication, speciation
// and transfer events at their mapping; transfers may not receive into own
// subtree or proper ancestors (discrete analogue of temporal feasibility).
// Absence of a lineage under a region costs one loss event — the standard
// convention.
//
// Requires BINARY gene trees (polytomies blow up the lineage bookkeeping;
// users are pointed at resolving them first). Gene nodes with a single child
// ("unary") are tolerated but have an explicit, documented meaning: they are
// never a speciation, so the DP chooses between (a) a duplication whose extra
// copy is lost at the same species node, (b) a plain pass-through into exactly
// one species child, and (c) a relocation out of that subtree. BOOKKEEPING OF
// (b): the pass-through is RECORDED as 'speciation' in `scenario.events`
// (cost 0, no extra lineage created) because the event catalogue has no
// separate "continuation" entry — semantically it is a lineage continuation,
// not a bifurcation, and `validateScenario` deliberately skips the
// two-branch classification check for unary nodes. Species trees
// may have any arity: speciation enumerates ordered distinct child pairs, and
// unconstrained branches are not charged speculative losses (their clades
// simply did not carry this gene's ancestry).
//
// COMPARABILITY OF THE ABSOLUTE NUMBERS: this is a minimum-cost
// parsimony reconciliation, not a likelihood, and three deliberate choices make
// its event/loss totals systematically LOWER than RAINIEFF / RaGTeP / Treerecon
// output:
//   * the gene-tree root is anchored at the species root by default; enabling
//     the free-root option lets it be placed on any species node, and the
//     candidate cost then includes `rootTransferCost`;
//   * lineages that pass a species-node junction without entering one of its
//     sibling branches are not charged per junction the way an explicit
//     "loss set" enumeration would be;
//   * unconstrained species clades are not charged speculative losses at all.
// Losses on a gene TIP's incoming branch ARE counted, so the "LCA suggestion"
// and "apply DP optimum" paths price the same scenario identically.
// Quote the numbers as "events under this model", not as counts comparable with
// another program's output.
//
// Pure module: solve() returns the optimal cost plus a back-traced scenario
// suitable as the starting point for manual refinement.

import { tr } from '../ui/strings';
import type {
  GeneNodeAssumption,
  NodeId,
  Project,
  ReconCosts,
  ReconEventType,
} from './types';
import { mapTipsByLabel, minLossesBetween, type TipMapping } from './reconciliation';

/** One gene node whose event class was not uniquely determined by the costs. */
export interface AmbiguousGeneNode {
  nodeId: NodeId;
  /** Species placement of the gene root / node when the tie was resolved. */
  speciesNode: NodeId;
  /** Every event class achieving the optimum at this node, in tie-priority order. */
  alternatives: ReconEventType[];
  /** The transfer's receiver/donor roles are interchangeable at equal cost. */
  directionTie?: boolean;
}

export interface DtlScenario {
  /** Optimal scenario cost: Σ events·cost + Σ losses·cost (+ root/origin fees). */
  cost: number;
  /** Event class per resolved internal gene node. */
  events: Record<NodeId, ReconEventType>;
  /** Species-tree placement of every resolved gene node (tips included). */
  placements: Record<NodeId, NodeId>;
  /** Number of individual loss events. */
  totalLosses: number;
  /**
   * Species node where each loss occurred, PLUS the gene node whose incoming
   * lineage it prunes. The gene node is what lets the loss set be written back
   * into a document: without it the converted scenario keeps the DP's cost but
   * loses the events, i.e. it is only a partial trace. Losses price EMPTY
   * lineages only (a unary node's surplus copy, a species branch the lineage
   * never enters) — a lineage ancestral to sampled gene tips can never be
   * bought off with one loss, so every sampled gene node keeps a placement.
   */
  lossMarks: { at: NodeId; geneNode: NodeId }[];
  /**
   * Root/origin fees included in `cost` that a manual-assumption document cannot
   * express (there is no "the family arrived here" field on a gene node). The
   * applied-vs-optimal invariant is therefore stated against `cost - rootFees`.
   */
  rootFees: number;
  /**
   * Gene nodes where another event class costs exactly the same: the classic
   * duplication/speciation non-identifiability (and the mirror-image transfer
   * direction). `events` reports ONE of them under the documented priority
   * duplication > speciation > transfer, but the alternatives are recorded so
   * the UI can say "k equally optimal scenarios exist".
   */
  ambiguous: AmbiguousGeneNode[];
  /** True when the gene root was allowed to float below the species root. */
  freeRoot: boolean;
  /** Species node carrying the gene root. */
  rootSpeciesNode: NodeId;
}

/** Optional explicit pricing of the events the plain model leaves free. */
export interface DtlOptions {
  /**
   * Charged once for the existence of the gene family (a "gene origin" event).
   * Default 0 = not charged, matching the parsimony convention of the solver.
   */
  originCost?: number;
  /**
   * Charged when the optimum places the gene root somewhere other than the
   * species root. Default 0.
   */
  rootTransferCost?: number;
  /**
   * Allow the gene root to FLOAT below the species root when that is cheaper.
   * Default FALSE (changed from the original free-floating behaviour): a free
   * root systematically lowers the absolute event totals and biases the family
   * origin toward the deepest nodes, which is one of the documented reasons
   * the numbers are not comparable with standard DTL tools. When it wins, its
   * candidate cost includes `rootTransferCost` — the fee is part of the
   * fixed-vs-free comparison, never added afterwards. Turn it on explicitly
   * when that convention is what you want.
   */
  allowFreeRoot?: boolean;
  /**
   * Priority order used when several event classes tie at one cell. Default
   * `duplication > speciation > transfer` — a documented convention, NOT
   * evidence, and the wrong prior for transfer-rich (microbial) data, which is
   * why it is selectable.
   */
  tiePriority?: ReconEventType[];
  /**
   * Enforce transfer time feasibility from species-node ages: a transfer needs
   * the donor and receiver lineages to overlap in time. When the tree carries
   * ages the DP uses them (strict); without ages it can only apply the
   * topological approximation (never into own subtree/ancestors). Default true
   * — it only ever tightens when data exists.
   */
  timeAware?: boolean;
  /**
   * Include, for every internal gene node, the placement cost list (sorted by
   * cost) so the UI can show ΔE pseudo-posteriors instead of a single
   * unqualified optimum.
   */
  includeCellCosts?: boolean;
}

export interface DtlSolveResult {
  scenario?: DtlScenario;
  error?: string;
  /** Labels that collide after normalization and were therefore left unmapped. */
  ambiguousLabels?: string[];
  /**
   * Per internal gene node: the placement costs of every species node, sorted
   * ascending, with ΔE relative to the optimum and the exp(−ΔE) pseudo-posterior
   * (EXPLICITLY a heuristic — it is not a likelihood). Only present when
   * `options.includeCellCosts` was set.
   */
  cellCosts?: Record<NodeId, { speciesNode: NodeId; cost: number; delta: number; pseudoPosterior: number }[]>;
  /**
   * Time feasibility source for this solve: 'ages' when EVERY species node
   * carries an age, 'partial' when some do (aged pairs constrained, the rest
   * falling back to the topological rule), 'topology' when none do. The
   * distinction matters: 'ages' on a partially dated tree would overstate the
   * constraint the scenario actually faced.
   */
  timeFeasibility?: 'ages' | 'partial' | 'topology';
  /** Species nodes carrying an age, and the total number of species nodes. */
  agedSpeciesNodes?: number;
  speciesNodes?: number;
}

const INF = Number.POSITIVE_INFINITY;

/** One DP cell with just enough backtrace info to replay the decision. */
interface Cell {
  cost: number;
  kind: 'dup' | 'sigma' | 'transfer' | 'leaf' | 'none';
  /** sigma: chosen ordered pair indices into species.childrenIds. */
  argI?: number;
  argJ?: number;
  /** sigma / transfer: gene children roles were swapped relative to ids order. */
  flip?: boolean;
  /** Event classes that achieve exactly this cost (length > 1 ⇒ a tie). */
  ties?: ReconEventType[];
  /** Receiver and donor children are interchangeable at equal cost. */
  directionTie?: boolean;
}

const NONE_CELL: Cell = { cost: INF, kind: 'none' };

/** Event class a cell kind reports, or null for the non-event kinds. */
const KIND_EVENT: Record<Cell['kind'], ReconEventType | null> = {
  dup: 'duplication',
  sigma: 'speciation',
  transfer: 'transfer',
  leaf: null,
  none: null,
};

/** Priority used when several event classes tie (documented, not evidence). */
const DEFAULT_TIE_PRIORITY: ReconEventType[] = ['duplication', 'speciation', 'transfer'];

export function solveDtl(
  species: Project,
  gene: Project,
  costs: ReconCosts,
  tipOverride?: TipMapping,
  options: DtlOptions = {},
): DtlSolveResult {
  const auto = tipOverride
    ? { mappings: tipOverride, unmatchedLabels: [] as string[], ambiguousLabels: [] as string[] }
    : mapTipsByLabel(species, gene);
  const tipMap = auto.mappings;
  const ambiguousLabels = auto.ambiguousLabels;
  const badCosts = (['dup', 'transfer', 'loss'] as const).filter((k) => {
    const v = costs?.[k];
    return typeof v !== 'number' || !Number.isFinite(v) || v < 0;
  });
  if (badCosts.length > 0) {
    const shown = badCosts.map((k) => `${k}=${String(costs?.[k])}`).join(', ');
    return {
      error: tr(
        `协调代价参数无效（${shown}）：dup / transfer / loss 必须是有限非负数。请在协调面板修正代价向量后重试。`,
        `Invalid reconciliation costs (${shown}): dup / transfer / loss must be finite, non-negative numbers. Fix the cost vector in the reconciliation panel and retry.`,
      ),
    };
  }
  const originCost = Number.isFinite(options.originCost) ? Math.max(0, options.originCost as number) : 0;
  const rootTransferCost = Number.isFinite(options.rootTransferCost)
    ? Math.max(0, options.rootTransferCost as number)
    : 0;
  const tiePriority: ReconEventType[] = (() => {
    const raw = options.tiePriority;
    if (
      Array.isArray(raw) &&
      raw.length === 3 &&
      new Set(raw).size === 3 &&
      raw.every((e) => e === 'duplication' || e === 'speciation' || e === 'transfer')
    ) {
      return [...raw];
    }
    return DEFAULT_TIE_PRIORITY;
  })();

  // --- structural guards -----------------------------------------------------
  if (!species.nodes[species.rootId]) {
    return { error: tr('物种树缺少有效根节点', 'The species tree has no valid root node') };
  }
  if (!gene.nodes[gene.rootId]) {
    return { error: tr('基因树缺少有效根节点', 'The gene tree has no valid root node') };
  }
  // Mirror the species-tree reachability guard: a gene document with a
  // detached fragment used to solve "successfully" while silently dropping the
  // whole fragment from the assumption rows (9 nodes in, 7 rows out, cost 0).
  {
    const reachable = new Set<NodeId>([gene.rootId]);
    const stack: NodeId[] = [gene.rootId];
    while (stack.length) {
      const id = stack.pop() as NodeId;
      for (const c of gene.nodes[id]?.childrenIds ?? []) {
        if (!gene.nodes[c] || reachable.has(c)) continue;
        reachable.add(c);
        stack.push(c);
      }
    }
    const total = Object.keys(gene.nodes).length;
    if (reachable.size < total) {
      const stranded = Object.keys(gene.nodes).filter((id) => !reachable.has(id));
      return {
        error: tr(
          `基因树有 ${total - reachable.size} 个无法从根到达的节点（如 ${stranded
            .slice(0, 3)
            .map((id) => gene.nodes[id]?.label || id.slice(0, 5))
            .join(', ')}），请先修复树结构`,
          `The gene tree has ${total - reachable.size} node${total - reachable.size === 1 ? '' : 's'} unreachable from the root (e.g. ${stranded
            .slice(0, 3)
            .map((id) => gene.nodes[id]?.label || id.slice(0, 5))
            .join(', ')}); fix the tree structure first`,
        ),
      };
    }
  }
  const polytomies = Object.values(gene.nodes).filter((n) => n.childrenIds.length > 2);
  if (polytomies.length > 0) {
    return {
      error: tr(
        `基因树存在 ${polytomies.length} 处多歧分支（polytomy）；动态规划需要二叉基因树。请使用「解析多歧枝」将其随机二叉化（可在协调面板选择重复次数），或导入已解析的二叉树`,
        `The gene tree has ${polytomies.length} polytomies; the dynamic program needs a binary gene tree. Use “Resolve polytomies” to split them into random binary resolutions (repeat count selectable in the reconciliation panel), or import an already-resolved binary tree`,
      ),
    };
  }
  const unmappedTips = Object.values(gene.nodes).filter(
    (n) => n.childrenIds.length === 0 && !tipMap[n.id],
  );
  if (unmappedTips.length > 0) {
    const ambiguousNote =
      ambiguousLabels.length > 0
        ? tr(
            `（其中 ${ambiguousLabels.length} 个因物种树中标签冲突而无法自动匹配，请手工映射）`,
            ` (${ambiguousLabels.length} of them collide with several species labels and need a manual mapping)`,
          )
        : '';
    return {
      error: tr(
        `${unmappedTips.length} 个基因末端无法映射到物种树（如 ${unmappedTips
          .slice(0, 3)
          .map((n) => n.label || n.id.slice(0, 5))
          .join(', ')}）${ambiguousNote}，无法求解`,
        `${unmappedTips.length} gene tip${unmappedTips.length === 1 ? '' : 's'} cannot be mapped (e.g. ${unmappedTips
          .slice(0, 3)
          .map((n) => n.label || n.id.slice(0, 5))
          .join(', ')})${ambiguousNote}`,
      ),
      ambiguousLabels,
    };
  }
  const danglingTargets = Object.values(gene.nodes).filter(
    (n) => n.childrenIds.length === 0 && tipMap[n.id] && !species.nodes[tipMap[n.id] as NodeId],
  );
  if (danglingTargets.length > 0) {
    return {
      error: tr(
        `${danglingTargets.length} 个基因末端映射到物种树中已不存在的节点，请重新映射`,
        `${danglingTargets.length} gene tip${danglingTargets.length === 1 ? '' : 's'} map to species nodes that no longer exist; re-map them`,
      ),
    };
  }

  // --- species-tree indices ----------------------------------------------------
  // Only nodes reachable from the species root take part in the DP. The rest are
  // reported as a structural error rather than left to produce `undefined`
  // lookups that throw a raw `TypeError` far away from the cause.
  const spIds: NodeId[] = [];
  const childrenOf = new Map<NodeId, NodeId[]>();
  {
    const seenSpecies = new Set<NodeId>([species.rootId]);
    const walk: NodeId[] = [species.rootId];
    while (walk.length) {
      const id = walk.pop() as NodeId;
      spIds.push(id);
      const kids = (species.nodes[id].childrenIds ?? []).filter((c) => {
        if (!species.nodes[c] || seenSpecies.has(c)) return false;
        seenSpecies.add(c);
        return true;
      });
      childrenOf.set(id, kids);
      walk.push(...kids);
    }
    const unreachable = Object.keys(species.nodes).length - seenSpecies.size;
    if (unreachable > 0) {
      return {
        error: tr(
          `物种树有 ${unreachable} 个无法从根到达的节点，请先修复树结构`,
          `The species tree has ${unreachable} node${unreachable === 1 ? '' : 's'} unreachable from the root; repair its structure first`,
        ),
      };
    }
  }

  // DFS pre-order intervals: `z ∈ subtree(s)` and "`z` is an ancestor-or-self of
  // `s`" become O(1) numeric tests, avoiding the per-node copies of every
  // ancestor chain (O(n²) time and memory).
  const inTime = new Map<NodeId, number>();
  const outTime = new Map<NodeId, number>();
  {
    let clock = 0;
    for (const id of spIds) {
      inTime.set(id, clock);
      clock += 1;
    }
    // spIds is a pre-order list, so walking it backwards visits children first.
    for (let i = spIds.length - 1; i >= 0; i -= 1) {
      const id = spIds[i];
      let last = inTime.get(id) as number;
      for (const c of childrenOf.get(id) ?? []) last = Math.max(last, outTime.get(c) ?? last);
      outTime.set(id, last);
    }
  }
  /** Is `z` inside (or equal to) the subtree of `s`? */
  const inSubtree = (s: NodeId, z: NodeId): boolean =>
    (inTime.get(s) ?? INF) <= (inTime.get(z) ?? -INF) && (inTime.get(z) ?? INF) <= (outTime.get(s) ?? -INF);
  /** Is `z` an ancestor-or-self of `s`? */
  const isAncestorOf = (z: NodeId, s: NodeId): boolean =>
    (inTime.get(z) ?? INF) <= (inTime.get(s) ?? -INF) && (inTime.get(s) ?? INF) <= (outTime.get(z) ?? -INF);
  /** A transfer may not land inside subtree(s) ∪ ancestors(s) of its own node. */
  const forbiddenTopological = (s: NodeId, z: NodeId): boolean =>
    inSubtree(s, z) || isAncestorOf(z, s);

  // Time-aware feasibility: when the species tree carries ages (time before
  // present), a transfer needs the donor and receiver lineages to OVERLAP in
  // time. A lineage's interval is [age(node), age(parent(node))] (the node's
  // incoming branch); the topological rule alone cannot see that a transfer
  // from the Palaeozoic into the Recent is impossible. Absent ages fall back
  // to the topological approximation and the result says which rule ran.
  const timeAware = options.timeAware !== false;
  const lineageInterval = (s: NodeId): [number, number] | null => {
    const n = species.nodes[s];
    if (!n || typeof n.age !== 'number' || !Number.isFinite(n.age)) return null;
    const p = n.parentId ? species.nodes[n.parentId] : undefined;
    const pa = p && typeof p.age === 'number' && Number.isFinite(p.age) ? p.age : n.age;
    // Ages run root→tip as max→0; order the pair defensively.
    return pa >= n.age ? [n.age, pa] : [pa, n.age];
  };
  const intervalsOverlap = (a: [number, number], b: [number, number]): boolean =>
    a[0] <= b[1] + 1e-12 && b[0] <= a[1] + 1e-12;
  const timeFeasible = (s: NodeId, z: NodeId): boolean => {
    if (!timeAware) return true;
    const is = lineageInterval(s);
    const iz = lineageInterval(z);
    if (!is || !iz) return true; // no age on one side — no time information
    return intervalsOverlap(is, iz);
  };
  const forbiddenFor = (s: NodeId, z: NodeId): boolean =>
    forbiddenTopological(s, z) || !timeFeasible(s, z);
  /** How many reachable species nodes carry a usable age. */
  const agedSpeciesNodes = spIds.filter((id) => lineageInterval(id) !== null).length;

  const kidsOf = new Map<NodeId, NodeId[]>();
  for (const n of Object.values(gene.nodes)) kidsOf.set(n.id, n.childrenIds);

  // --- DP tables ----------------------------------------------------------------
  const M = new Map<string, Cell>();
  /** min M over nodes inside subtree(s) — used by free-root placement only. */
  const MinM = new Map<string, number>();
  /**
   * Loss-aware child-linage tables. A loss is an EMPTY species branch: when a
   * lineage enters a region and descends past a junction it drops the other
   * branches, and every such drop costs λ. `enter` is the cost of entering a
   * species child from its parent (charging the child's own dropped branches if
   * it descends further); `down` is the cost of a lineage already AT the parent
   * and free to stay or descend (the parent's own siblings are other gene
   * nodes' business, so staying/descending does not charge them).
   */
  const Enter = new Map<string, number>();
  const EnterChoice = new Map<string, NodeId>();
  const DownLoss = new Map<string, number>();
  const DownChoice = new Map<string, NodeId>();
  const Out = new Map<string, number>();
  const OutChoice = new Map<string, NodeId>();
  /** Per gene node: species placements ordered by their exact-placement cost. */
  const ranked = new Map<NodeId, { z: NodeId; cost: number }[]>();

  const key = (g: NodeId, s: NodeId) => `${g}|${s}`;
  /** Branches dropped when a lineage passes THROUGH a junction. */
  const lossW = (s: NodeId): number => Math.max(0, (childrenOf.get(s)?.length ?? 0) - 1);
  /** Branches dropped by a lateral move THROUGH its MRCA (both sides used). */
  const mrcaExtra = (a: NodeId): number => Math.max(0, (childrenOf.get(a)?.length ?? 0) - 2);

  /**
   * Cells of gene node `g` ordered by cost. Scanning this from the front and
   * skipping forbidden regions avoids a per-query sweep over EVERY species
   * node — O(|G|·|S|²) for the whole DP, unusable at a thousand tips — giving a
   * memoised lookup that is O(1) in the common case.
   */
  function rankedCells(g: NodeId): { z: NodeId; cost: number }[] {
    let list = ranked.get(g);
    if (!list) {
      list = spIds
        .map((z) => ({ z, cost: cellFor(g, z).cost }))
        .sort((a, b) => a.cost - b.cost || a.z.localeCompare(b.z));
      ranked.set(g, list);
    }
    return list;
  }

  /**
   * Recursion guard. `downOf` walks the species tree with an
   * explicit stack and `trace`/`descArgmin` are iterative, so species depth does
   * not contribute to the JavaScript call stack at all. What remains is the
   * cell recursion through NESTED GENE LEVELS (a cell of gene node g needs the
   * child lineage optima of g's children, and so on down to the tips), which a
   * pathologically unbalanced gene tree could still make too deep. Rather than
   * die with an uncatchable `RangeError` in the middle of a solve, the chain is
   * counted and the solve refused with a readable message.
   */
  const MAX_CELL_DEPTH = 1500;
  let cellDepth = 0;
  let depthExceeded = false;

  // Cheap pre-pass: refuse a pathologically nested gene tree BEFORE the DP
  // spends seconds computing cells it can never use (the in-DP counter below
  // stays as the belt-and-braces for mid-solve recursion, e.g. rerooted or
  // polytomy-resolved inputs whose shape is only known after preprocessing).
  const geneNestingDepth = (): number => {
    let max = 0;
    const stack: Array<{ id: NodeId; d: number }> = [{ id: gene.rootId, d: 1 }];
    const visited = new Set<NodeId>();
    while (stack.length) {
      const { id, d } = stack.pop() as { id: NodeId; d: number };
      if (d > max) max = d;
      if (visited.has(id)) continue;
      visited.add(id);
      for (const c of kidsOf.get(id) ?? []) stack.push({ id: c, d: d + 1 });
    }
    return max;
  };

  function cellFor(g: NodeId, s: NodeId): Cell {
    const k = key(g, s);
    const cached = M.get(k);
    if (cached) return cached;
    if (cellDepth >= MAX_CELL_DEPTH) {
      depthExceeded = true;
      return NONE_CELL;
    }
    cellDepth += 1;
    try {
      return computeCell(g, s, k);
    } finally {
      cellDepth -= 1;
    }
  }

  function computeCell(g: NodeId, s: NodeId, k: string): Cell {

    // A fresh object: `cell` is mutated with its tie set below, so it must never
    // alias a shared constant.
    let cell: Cell = { cost: INF, kind: 'none' };
    const kids = kidsOf.get(g) ?? [];

    if (kids.length === 0) {
      cell = tipMap[g] === s ? { cost: 0, kind: 'leaf' } : { cost: INF, kind: 'none' };
      M.set(k, cell);
      return cell;
    }
    const unary = kids.length === 1;

    // Evaluate every event class as a candidate, then report the one chosen by
    // `tiePriority` among the candidates that actually achieve the optimum.
    // Previously `kind` was decided by evaluation order (dup first, sigma and
    // transfer only replacing on STRICTLY smaller), so the option could never
    // change the reported event even when it was documented to.
    const cands: { cell: Cell; ev: ReconEventType }[] = [];
    const add = (cost: number, ev: ReconEventType, make: () => Omit<Cell, 'cost'>): void => {
      if (Number.isFinite(cost)) cands.push({ cell: { cost, ...make() }, ev });
    };

    // 1) Duplication: coexistence at s, each lineage proceeds below-or-lost.
    const dupCost =
      costs.dup + downLossOf(kids[0], s) + (unary ? costs.loss : downLossOf(kids[1], s));
    add(dupCost, 'duplication', () => ({ kind: 'dup' }));

    // 2) Speciation: lineages diverge into distinct species-children of s.
    const spKids = childrenOf.get(s) ?? [];
    if (spKids.length >= 2 && !unary) {
      let best = INF;
      let bi = -1;
      let bj = -1;
      let flip = false;
      for (let i = 0; i < spKids.length; i += 1) {
        for (let j = 0; j < spKids.length; j += 1) {
          if (i === j) continue;
          const vStraight = enterOf(kids[0], spKids[i]) + enterOf(kids[1], spKids[j]);
          const vFlipped = enterOf(kids[1], spKids[i]) + enterOf(kids[0], spKids[j]);
          if (vStraight < best) {
            best = vStraight;
            bi = i;
            bj = j;
            flip = false;
          }
          if (vFlipped < best) {
            best = vFlipped;
            bi = i;
            bj = j;
            flip = true;
          }
        }
      }
      add(best, 'speciation', () => ({ kind: 'sigma', argI: bi, argJ: bj, flip }));
    } else if (spKids.length >= 1 && unary) {
      // Unary pass-through: the lineage continues into exactly one branch.
      // Booked as 'sigma' (→ 'speciation' in the scenario, cost 0) purely for
      // want of a separate continuation entry — see the file header, (b).
      let best = INF;
      let bi = -1;
      for (let i = 0; i < spKids.length; i += 1) {
        const v = enterOf(kids[0], spKids[i]);
        if (v < best) {
          best = v;
          bi = i;
        }
      }
      add(best, 'speciation', () => ({ kind: 'sigma', argI: bi }));
    }

    // 3) Transfer: one lineage stays with s, the other arrives from beyond
    //    subtree(s)∪ancestors(s). Unary form = plain relocation outward.
    const jumpCost = (leave: NodeId): number => {
      const outMin = outLossOf(leave, s);
      return outMin === INF ? INF : costs.transfer + outMin;
    };
    if (unary) {
      add(jumpCost(kids[0]), 'transfer', () => ({ kind: 'transfer', flip: false }));
    } else {
      const vAB = costs.transfer + downLossOf(kids[0], s) + outLossOf(kids[1], s);
      const vBA = costs.transfer + downLossOf(kids[1], s) + outLossOf(kids[0], s);
      add(vAB, 'transfer', () => ({ kind: 'transfer', flip: false }));
      add(vBA, 'transfer', () => ({ kind: 'transfer', flip: true }));
    }

    const bestCost = cands.reduce((m, c) => Math.min(m, c.cell.cost), INF);
    if (!Number.isFinite(bestCost)) {
      cell = { cost: INF, kind: 'none', ties: [] };
      M.set(k, cell);
      return cell;
    }
    const optimal = cands.filter((c) => c.cell.cost === bestCost);
    const present = new Set(optimal.map((c) => c.ev));
    const alts = tiePriority.filter((e) => present.has(e));
    const chosenEv = alts[0] ?? optimal[0].ev;
    const chosen = optimal.find((c) => c.ev === chosenEv) as { cell: Cell; ev: ReconEventType };
    cell = chosen.cell;
    cell.ties = alts;
    // Receiver/donor exchanged at identical cost: which gene child is the
    // immigrant cannot be told from the costs alone.
    cell.directionTie =
      chosenEv === 'transfer' && optimal.filter((c) => c.ev === 'transfer').length >= 2;
    M.set(k, cell);
    return cell;
  }

  /**
   * min M(g, x) over the subtree of species node `s`, WITHOUT loss prices.
   * Used only by the free-root choice: a family origin is not charged for the
   * empty branches above where it starts.
   */
  function minMOf(g: NodeId, s: NodeId): number {
    const k = key(g, s);
    if (MinM.has(k)) return MinM.get(k) as number;
    const fresh: NodeId[] = [];
    const exact = new Map<NodeId, number>();
    const walk: NodeId[] = [s];
    while (walk.length) {
      const x = walk.pop() as NodeId;
      if (MinM.has(key(g, x))) continue;
      exact.set(x, cellFor(g, x).cost);
      fresh.push(x);
      for (const c of childrenOf.get(x) ?? []) walk.push(c);
    }
    for (let i = fresh.length - 1; i >= 0; i -= 1) {
      const x = fresh[i];
      let best = exact.get(x) as number;
      for (const c of childrenOf.get(x) ?? []) {
        const v = MinM.get(key(g, c));
        if (v !== undefined && v < best) best = v;
      }
      MinM.set(key(g, x), best);
    }
    return MinM.get(k) as number;
  }

  /**
   * Fill `enter`/`down` for every species node in subtree(region) not yet
   * cached, in post-order (iterative — a pectinate species tree must not
   * overflow the stack). `cellFor` only descends into gene CHILDREN, so there
   * is no same-gene cycle here.
   */
  function ensureLossTables(g: NodeId, region: NodeId): void {
    const fresh: NodeId[] = [];
    const exact = new Map<NodeId, number>();
    const walk: NodeId[] = [region];
    while (walk.length) {
      const x = walk.pop() as NodeId;
      if (DownLoss.has(key(g, x))) continue;
      exact.set(x, cellFor(g, x).cost);
      fresh.push(x);
      for (const c of childrenOf.get(x) ?? []) walk.push(c);
    }
    for (let i = fresh.length - 1; i >= 0; i -= 1) {
      const x = fresh[i];
      const kids = childrenOf.get(x) ?? [];
      let deep = INF;
      let deepChild: NodeId | null = null;
      for (const c of kids) {
        const e = Enter.get(key(g, c));
        if (e !== undefined && e < deep) {
          deep = e;
          deepChild = c;
        }
      }
      const m = exact.get(x) as number;
      const via = kids.length > 0 ? costs.loss * lossW(x) + deep : INF;
      let enter = m;
      let enterZ = x;
      if (Number.isFinite(via) && via < enter) {
        enter = via;
        enterZ = deepChild ? (EnterChoice.get(key(g, deepChild)) ?? deepChild) : x;
      }
      Enter.set(key(g, x), enter);
      EnterChoice.set(key(g, x), enterZ);
      let down = m;
      let downZ = x;
      if (Number.isFinite(deep) && deep < down) {
        down = deep;
        downZ = deepChild ? (EnterChoice.get(key(g, deepChild)) ?? deepChild) : x;
      }
      DownLoss.set(key(g, x), down);
      DownChoice.set(key(g, x), downZ);
    }
  }

  /** Cost of entering species child `s` from its parent (losses at s included). */
  function enterOf(g: NodeId, s: NodeId): number {
    const k = key(g, s);
    const cached = Enter.get(k);
    if (cached !== undefined) return cached;
    ensureLossTables(g, s);
    return Enter.get(k) as number;
  }

  /** Cost of a lineage already at `s`, free to stay or descend (no loss at s). */
  function downLossOf(g: NodeId, s: NodeId): number {
    const k = key(g, s);
    const cached = DownLoss.get(k);
    if (cached !== undefined) return cached;
    ensureLossTables(g, s);
    return DownLoss.get(k) as number;
  }

  /**
   * Cheapest placement outside subtree(s) ∪ ancestors(s), INCLUDING the loss
   * price of the lateral move. In topological mode all species nodes are
   * precomputed in one pre-order sweep:
   *   out(c) = min( out(parent) + λ·w(parent), λ·extra(parent) + off(parent,c) )
   * where `off(parent,c)` is the cheapest enter() among the OTHER children of
   * the parent. That makes the whole table O(|S|·arity) per gene instead of
   * O(|S|²). When ages exist the feasible set is not a union of whole subtrees,
   * so it falls back to an exact per-node scan.
   */
  function outLossOf(g: NodeId, s: NodeId): number {
    if (agedSpeciesNodes === 0) {
      ensureOut(g);
      return Out.get(key(g, s)) ?? INF;
    }
    const k = key(g, s);
    const cached = Out.get(k);
    if (cached !== undefined) return cached;
    let best = INF;
    let bestZ: NodeId | null = null;
    for (const z of spIds) {
      if (forbiddenFor(s, z)) continue;
      const m = cellFor(g, z).cost;
      if (!Number.isFinite(m)) continue;
      const lat = minLossesBetween(species, s, z);
      if (!Number.isFinite(lat)) continue;
      const v = m + costs.loss * lat;
      if (v < best) {
        best = v;
        bestZ = z;
      }
    }
    Out.set(k, best);
    if (bestZ) OutChoice.set(k, bestZ);
    return best;
  }

  const outReady = new Set<NodeId>();
  function ensureOut(g: NodeId): void {
    if (outReady.has(g)) return;
    outReady.add(g);
    // Fill enter() for every species node first: the sweep below only reads it.
    ensureLossTables(g, species.rootId);
    for (const s of spIds) {
      const k = key(g, s);
      if (s === species.rootId) {
        Out.set(k, INF);
        continue;
      }
      const p = species.nodes[s]?.parentId ?? null;
      if (!p) {
        Out.set(k, INF);
        continue;
      }
      // Two cheapest enter() among p's children, so excluding the path child s
      // is O(1).
      let b1 = INF;
      let b2 = INF;
      let b1Child: NodeId | null = null;
      let b2Child: NodeId | null = null;
      for (const d of childrenOf.get(p) ?? []) {
        const e = Enter.get(key(g, d)) ?? INF;
        if (e < b1) {
          b2 = b1;
          b2Child = b1Child;
          b1 = e;
          b1Child = d;
        } else if (e < b2) {
          b2 = e;
          b2Child = d;
        }
      }
      const off = b1Child === s ? b2 : b1;
      const offChild = b1Child === s ? b2Child : b1Child;
      const viaAnc = (Out.get(key(g, p)) ?? INF) + costs.loss * lossW(p);
      const viaP = Number.isFinite(off) ? costs.loss * mrcaExtra(p) + off : INF;
      if (viaAnc <= viaP) {
        Out.set(k, viaAnc);
        const z = OutChoice.get(key(g, p));
        if (z) OutChoice.set(k, z);
      } else {
        Out.set(k, viaP);
        const z = offChild ? (EnterChoice.get(key(g, offChild)) ?? offChild) : null;
        if (z) OutChoice.set(k, z);
      }
    }
  }

  // Reject before spending the DP: a pre-processed gene tree whose nesting is
  // already past the cell-recursion ceiling can only end in depthExceeded.
  if (geneNestingDepth() > MAX_CELL_DEPTH) {
    return {
      error: tr(
        `基因树嵌套过深（超过 ${MAX_CELL_DEPTH} 层），动态规划已中止以避免栈溢出。请先分解该基因家族、解析多歧枝，或使用「解析多歧枝」对深层枝做随机二叉化`,
        `The gene tree nests deeper than ${MAX_CELL_DEPTH} levels; the dynamic program was stopped instead of overflowing the stack. Split the family, resolve polytomies, or random-binary-resolve the deep branches first`,
      ),
    };
  }

  const rootCell = cellFor(gene.rootId, species.rootId);
  const rootDown = minMOf(gene.rootId, species.rootId);
  if (depthExceeded) {
    return {
      error: tr(
        `基因树嵌套过深（超过 ${MAX_CELL_DEPTH} 层），动态规划已中止以避免栈溢出。请先分解该基因家族、解析多歧枝，或使用「解析多歧枝」对深层枝做随机二叉化`,
        `The gene tree nests deeper than ${MAX_CELL_DEPTH} levels; the dynamic program was stopped instead of overflowing the stack. Split the family, resolve polytomies, or random-binary-resolve the deep branches first`,
      ),
    };
  }
  // Free-root is now OPT-IN (default false): letting the gene root float
  // anywhere for free systematically lowers the absolute totals and pushes the
  // family origin deep, which is one of the documented reasons the numbers are
  // not comparable with standard DTL implementations. The anchor-at-root
  // default keeps counts comparable; turn `allowFreeRoot` on for the old
  // behaviour, and the panel states which convention ran.
  // A free-floating root pays `rootTransferCost` (default 0) because the model
  // otherwise gets the arrival of the whole family at that depth for nothing,
  // which is what makes the absolute totals incomparable with standard DTL
  // implementations. The fee is part of the CANDIDATE's cost: comparing the
  // bare `rootDown` against the fixed-root cell first, and adding the fee only
  // to the winner, let an expensive fee (5) still crown a cheaper-but-fee'd
  // free root (0) over the genuinely better fixed root (1).
  const freeRootTotal = rootDown + rootTransferCost;
  const freeRoot = options.allowFreeRoot === true && freeRootTotal < rootCell.cost;
  // `originCost` prices the family origin on either mode.
  const optimal =
    (freeRoot ? freeRootTotal : rootCell.cost) + originCost;
  if (!Number.isFinite(optimal)) {
    const singleNode = Object.keys(gene.nodes).length === 1;
    return {
      error: singleNode
        ? tr(
            '单末端基因树在“锚定根”约定下没有可行解：唯一的基因节点映射到了非根物种节点，而默认要求基因根落在物种根。请启用“自由根（allowFreeRoot）”，或为该基因树增加至少一个额外末端。',
            'A single-node gene tree has no solution under the anchored-root convention: the only gene node maps to a non-root species node, while the gene root is required to sit at the species root. Enable “free root” (allowFreeRoot), or add at least one more tip to this gene tree.',
          )
        : tr('无可行协调方案', 'No feasible reconciliation exists'),
    };
  }

  // Deepest-free starting placement when the root itself need not sit at the
  // species root: walk down to the argmin mapping (iterative; the ties are
  // broken by species pre-order so the result never depends on object key
  // insertion order).
  const descArgmin = (g: NodeId, region: NodeId): NodeId => {
    let bestS = region;
    let bestV = cellFor(g, region).cost;
    const walk: NodeId[] = [region];
    while (walk.length) {
      const x = walk.pop() as NodeId;
      for (const c of childrenOf.get(x) ?? []) {
        const v = cellFor(g, c).cost;
        if (v < bestV) {
          bestV = v;
          bestS = c;
        }
        walk.push(c);
      }
    }
    return bestS;
  };

  const startS = freeRoot ? descArgmin(gene.rootId, species.rootId) : species.rootId;

  const scenario: DtlScenario = {
    cost: optimal,
    events: {},
    placements: {},
    totalLosses: 0,
    lossMarks: [],
    ambiguous: [],
    freeRoot,
    rootFees: (freeRoot ? rootTransferCost : 0) + originCost,
    rootSpeciesNode: startS,
  };

  /**
   * Realise the optimal cells into a concrete scenario.
   *
   * Two properties this walk guarantees:
   *  * it is ITERATIVE (explicit stack), so a deep gene tree cannot overflow;
   *  * every gene node is accounted for — it either gets a placement or a loss
   *    mark naming ITSELF. Returning early when a region holds no placement
   *    (`direct === INF`) would leave the subtree below it unreached, so the
   *    converted document could hold a fraction of the gene nodes while the DP had
   *    already charged losses for the rest; `scenarioSummary` would then price a
   *    nearly empty document and the "current" cost would come out BELOW the
   *    reported optimum.
   */
  type TraceTask =
    | { t: 'place'; g: NodeId; s: NodeId }
    | { t: 'lineage'; g: NodeId; region: NodeId; entered?: boolean }
    | { t: 'loss'; g: NodeId; at: NodeId };

  const registerLoss = (g: NodeId, at: NodeId): void => {
    scenario.totalLosses += 1;
    scenario.lossMarks.push({ at, geneNode: g });
  };

  const walk: TraceTask[] = [{ t: 'place', g: gene.rootId, s: startS }];
  while (walk.length) {
    const task = walk.pop() as TraceTask;
    // LIFO, so continuations are pushed in reverse document order, preserving the
    // pre-order a recursive tracer would produce.
    if (task.t === 'loss') {
      registerLoss(task.g, task.at);
      continue;
    }
    if (task.t === 'lineage') {
      // `entered` distinguishes "arriving from the parent" (the species-child
      // junction itself may drop branches) from "already at this region"
      // (siblings belong to other gene nodes and are not charged here).
      const direct = task.entered
        ? enterOf(task.g, task.region)
        : downLossOf(task.g, task.region);
      // The DP only routes a lineage here when it can actually be placed below
      // the entry point, so a finite cost always places. INF (no placement
      // anywhere below — e.g. a time-infeasible region reached only through a
      // defensive path) is written down as a loss instead of silently dropping
      // the subtree.
      if (!Number.isFinite(direct)) {
        registerLoss(task.g, task.region);
      } else {
        const chosen = task.entered
          ? EnterChoice.get(key(task.g, task.region))
          : DownChoice.get(key(task.g, task.region));
        walk.push({ t: 'place', g: task.g, s: chosen ?? task.region });
      }
      continue;
    }

    const { g, s } = task;
    const cell = cellFor(g, s);
    const kids = kidsOf.get(g) ?? [];
    scenario.placements[g] = s;
    if (cell.kind === 'leaf') continue;

    // Ties at the placement actually taken: record every equally optimal event
    // class so the UI can say "k equally optimal scenarios exist" instead of
    // presenting the priority-ordered pick as the only answer.
    const reported = KIND_EVENT[cell.kind];
    const alts = cell.ties ?? [];
    if ((reported && alts.length > 1) || cell.directionTie) {
      scenario.ambiguous.push({
        nodeId: g,
        speciesNode: s,
        alternatives: alts.length > 0 ? alts : reported ? [reported] : [],
        directionTie: cell.directionTie,
      });
    }

    const first = cell.flip && kids.length === 2 ? kids[1] : kids[0];
    const second = cell.flip && kids.length === 2 ? kids[0] : kids[1];

    if (cell.kind === 'dup') {
      scenario.events[g] = 'duplication';
      if (kids.length === 1) {
        // Unary duplication keeps one continuation; the surplus copy of THIS
        // node's lineage dies at s, so that loss rides on g's incoming branch.
        walk.push({ t: 'lineage', g: kids[0], region: s }, { t: 'loss', g, at: s });
      } else {
        walk.push({ t: 'lineage', g: kids[1], region: s }, { t: 'lineage', g: first, region: s });
      }
      continue;
    }

    if (cell.kind === 'sigma') {
      scenario.events[g] = 'speciation';
      const spKids = childrenOf.get(s) ?? [];
      const ci = spKids[cell.argI ?? -1];
      const cj = spKids[cell.argJ ?? -1];
      if (!ci) {
        // No usable branch (dirty data): record the lineages that cannot proceed
        // as losses, rather than letting them vanish from the document.
        walk.push({ t: 'loss', g: second ?? g, at: s }, { t: 'loss', g: first, at: s });
        continue;
      }
      if (kids.length === 1) {
        walk.push({ t: 'lineage', g: first, region: ci, entered: true });
        continue;
      }
      // `first` is pushed last so it is popped (and therefore processed) first.
      if (cj) walk.push({ t: 'lineage', g: second, region: cj, entered: true });
      else walk.push({ t: 'loss', g: second, at: s });
      walk.push({ t: 'lineage', g: first, region: ci, entered: true });
      continue;
    }

    // transfer
    scenario.events[g] = 'transfer';
    const stayKid = kids.length === 1 ? null : first;
    const leaveKid = kids.length === 1 ? kids[0] : second;
    // Cheapest donor placement outside subtree(s) ∪ ancestors(s) — the SAME
    // loss-aware choice the DP priced, so trace and objective cannot disagree.
    outLossOf(leaveKid, s);
    const donorZ: NodeId | null = OutChoice.get(key(leaveKid, s)) ?? null;
    if (donorZ) walk.push({ t: 'place', g: leaveKid, s: donorZ });
    // A relocation with nowhere to land must still be written down: one loss at
    // the entry point, naming the lineage that never arrived.
    else walk.push({ t: 'loss', g: leaveKid, at: s });
    if (stayKid) walk.push({ t: 'lineage', g: stayKid, region: s });
  }

  if (depthExceeded) {
    return {
      error: tr(
        `基因树嵌套过深（超过 ${MAX_CELL_DEPTH} 层），动态规划已中止以避免栈溢出。请先分解该基因家族、解析多歧枝，或使用「解析多歧枝」对深层枝做随机二叉化`,
        `The gene tree nests deeper than ${MAX_CELL_DEPTH} levels; the dynamic program was stopped instead of overflowing the stack. Split the family, resolve polytomies, or random-binary-resolve the deep branches first`,
      ),
    };
  }
  // Losses are priced per gene edge (the same convention `scenarioSummary`
  // uses) plus explicit marks. Recompute from the traced placements so the
  // reported total is exactly what applying the scenario writes into the
  // document — the DP objective and the delivered document cannot drift apart.
  {
    let total = scenario.lossMarks.length;
    for (const [gid, place] of Object.entries(scenario.placements)) {
      const n = gene.nodes[gid];
      const parent = n?.parentId ? scenario.placements[n.parentId] : undefined;
      if (!parent) continue;
      const edge = minLossesBetween(species, parent, place);
      if (Number.isFinite(edge)) total += edge;
    }
    scenario.totalLosses = total;
  }
  // Placement-cost lists (ΔE pseudo-posteriors): for every internal gene node,
  // the sorted cell costs with the delta to the optimum and exp(−ΔE) — a
  // HEURISTIC weight, not a likelihood, and the UI must label it as one.
  let cellCosts: DtlSolveResult['cellCosts'];
  if (options.includeCellCosts) {
    cellCosts = {};
    for (const n of Object.values(gene.nodes)) {
      if (n.childrenIds.length === 0) continue;
      const ordered = rankedCells(n.id);
      const list = ordered
        .filter((e) => Number.isFinite(e.cost))
        .slice(0, 24)
        .map((e) => {
          const best = ordered[0]?.cost ?? e.cost;
          const delta = e.cost - best;
          return { speciesNode: e.z, cost: e.cost, delta, pseudoPosterior: Math.exp(-Math.max(0, delta)) };
        });
      if (list.length > 0) cellCosts[n.id] = list;
    }
  }

  return {
    scenario,
    ambiguousLabels: ambiguousLabels.length > 0 ? ambiguousLabels : undefined,
    ...(cellCosts ? { cellCosts } : {}),
    timeFeasibility:
      agedSpeciesNodes === 0 ? 'topology' : agedSpeciesNodes === spIds.length ? 'ages' : 'partial',
    agedSpeciesNodes,
    speciesNodes: spIds.length,
  };
}

export function dtlTipMap(species: Project, gene: Project): TipMapping {
  return mapTipsByLabel(species, gene).mappings;
}

/**
 * Convert a solved scenario into the manual-assumption shape so it can be
 * applied through store.apply() and refined by hand.
 *
 * Losses are attributed to the incoming branch of EVERY mapped gene node that
 * has a parent — gene TIPS included. Skipping tips here or in the cost tally,
 * while `suggestLcaScenario` writes tip losses, would make the two ways of
 * populating a document price the same scenario differently and leave the losses
 * a lineage really must have suffered on its way to a terminal species node
 * counted nowhere.
 *
 * THE DP'S OWN LOSS SET IS WRITTEN TOO. Each `scenario.lossMarks` entry names the
 * gene node whose lineage was bought out, so a lineage the solver declared absent
 * is recorded in the document as one loss on that node's incoming branch — and a
 * node that was never placed is written down at the species node where its
 * lineage ended, event-free. Together with the trace's rule that every gene node
 * is placed or explicitly lost, the converted document is never a partial
 * scenario whose recomputed cost sits BELOW the optimum the solver just reported.
 *
 * The invariant the tests pin:
 *   scenarioSummary(gene, these, costs).cost >= scenario.cost - scenario.rootFees
 * with equality whenever the DP never had to pass a species-node junction on the
 * way down. `>=` is the honest direction: the DP prices an absences region-wise
 * (a lineage that skips junctions is not charged for them — see the module
 * header), the applied tally prices the same document edge-wise via
 * `minLossesBetween`, which charges one loss per un-taken junction. The two
 * root/origin fees cannot be expressed on a gene node at all, hence `rootFees`.
 */
export function dtlScenarioToAssumptions(
  species: Project,
  gene: Project,
  scenario: DtlScenario,
  previousAssumptions?: Record<NodeId, GeneNodeAssumption>,
): Record<NodeId, GeneNodeAssumption> {
  const out: Record<NodeId, GeneNodeAssumption> = {};
  /** Explicit DP losses per gene node: how many, and where the lineage ended. */
  const marks = new Map<NodeId, { count: number; at: NodeId }>();
  for (const m of scenario.lossMarks ?? []) {
    if (!m || !m.geneNode || !m.at) continue;
    const hit = marks.get(m.geneNode);
    if (hit) hit.count += 1;
    else marks.set(m.geneNode, { count: 1, at: m.at });
  }
  for (const n of Object.values(gene.nodes)) {
    const place = scenario.placements[n.id];
    if (place && species.nodes[place]) {
      const a: GeneNodeAssumption = { speciesNode: place };
      const ev = scenario.events[n.id];
      // Only internal nodes carry an event, and only when the solver resolved one:
      // writing `event: undefined` explicitly would make the row indistinguishable
      // from "never set" after a JSON round-trip.
      if (ev && n.childrenIds.length > 0) a.event = ev;
      // Visual path fields survive an applied scenario ONLY while the mapping
      // target is unchanged: a `branchFraction` measured on the old branch
      // would point into the wrong wood on a new one (plan §4.2).
      const prev = previousAssumptions?.[n.id];
      if (prev) {
        // Meta (confidence / support / evidence) describes the GENE node, not
        // the species placement, so it survives even when the solver moves the
        // node. The visual fields below are placement-specific and only ride
        // along while the target species node is unchanged.
        if (prev.meta) a.meta = { ...prev.meta };
        if (prev.speciesNode === place) {
          if (prev.branchFraction !== undefined) a.branchFraction = prev.branchFraction;
          if (prev.transferDonor !== undefined) a.transferDonor = prev.transferDonor;
        }
      }
      out[n.id] = a;
      continue;
    }
    const lost = marks.get(n.id);
    if (lost && species.nodes[lost.at]) {
      // An extinct lineage: recorded at the species node where it entered and
      // died, with no event (validation reports it as merely "unresolved").
      out[n.id] = { speciesNode: lost.at };
    }
  }
  // Canonical per-edge loss minimums — on tip branches too — plus the DP's own
  // loss set. The gene ROOT can carry a mark as well (a unary duplication's
  // surplus copy dies on the branch entering it), so the root is not skipped.
  for (const n of Object.values(gene.nodes)) {
    const self = out[n.id];
    if (!self) continue;
    const parentPlace = n.parentId ? out[n.parentId]?.speciesNode : undefined;
    const edge = parentPlace
      ? minLossesBetween(species, parentPlace, self.speciesNode)
      : 0;
    const total = (Number.isFinite(edge) ? edge : 0) + (marks.get(n.id)?.count ?? 0);
    if (total > 0) self.losses = total;
  }
  return out;
}
