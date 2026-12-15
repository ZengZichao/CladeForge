// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
// Async DTL solving on a dedicated Web Worker, with a synchronous fallback for
// environments without Worker (tests, SSR, restricted webviews).
//
// The 2026-11-08 reconciliation-lag analysis (§3.5/§7) found the DP button runs
// the solver on the main thread; a large polytomic tree freezes the window for
// the whole solve. Requests are plain data, results are plain data, so the
// worker round-trip is a structured clone away.

import { solveDtl } from './dtl';
import { tr } from '../ui/strings';
import type { DtlOptions } from './dtl';
import { solveDtlWithPolytomies } from './geneTrees';
import type { Project, ReconCosts } from './types';
import type { TipMapping } from './reconciliation';
import type { DtlWorkerRequest, DtlWorkerResponse, DtlWorkerResult } from './dtlWorker';

export type AsyncDtlResult = DtlWorkerResult;

interface PendingSolve {
  request: DtlWorkerRequest;
  resolve: (result: AsyncDtlResult) => void;
}

let worker: Worker | null = null;
let workerUnavailable = false;
let nextRequestId = 1;
const pending = new Map<number, PendingSolve>();

/** Run a request on the main thread — the fallback path. */
function runSync(request: DtlWorkerRequest): AsyncDtlResult {
  try {
    return request.kind === 'polytomies'
      ? solveDtlWithPolytomies(
          request.species,
          request.gene,
          request.costs,
          request.tipOverride,
          request.options,
          request.replicates ?? 8,
          request.seed,
        )
      : solveDtl(request.species, request.gene, request.costs, request.tipOverride, request.options);
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** Fail every in-flight request over to the synchronous solver. */
function drainToSync(reason: unknown): void {
  workerUnavailable = true;
  try {
    worker?.terminate();
  } catch {
    /* ignore */
  }
  worker = null;
  const stalled = [...pending.values()];
  pending.clear();
  for (const p of stalled) p.resolve(runSync(p.request));
  if (reason) console.warn('[dtl] worker unavailable, fell back to sync:', reason);
  // The fallback solves on the MAIN thread: without this message the user only
  // sees the window freeze with no explanation (M6). Late-imported to keep the
  // model layer free of a static ui dependency.
  void import('../ui/toast').then(({ notify }) =>
    notify.info(
      tr(
        '后台求解线程不可用，DTL 求解已在主线程回退执行：大树上求解时界面可能短暂无响应。',
        'The background solve thread is unavailable; DTL solving fell back to the main thread — the interface may briefly freeze on large trees.',
      ),
    ),
  );
}

function getWorker(): Worker | null {
  if (workerUnavailable) return null;
  if (typeof Worker === 'undefined') {
    // Restricted webviews / SSR / tests: fall back silently was the old
    // behaviour, but the user deserves the same explanation as the clone
    // failure path below. `drainToSync` sets the flag, warns and notifies once.
    drainToSync(new Error('Worker is not available in this environment'));
    return null;
  }
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./dtlWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<DtlWorkerResponse>) => {
      const { id, ...result } = e.data;
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      p.resolve(result);
    };
    worker.onerror = (e) => drainToSync(e);
    worker.onmessageerror = (e) => drainToSync(e);
  } catch (err) {
    // Construction can throw under CSP / restricted webviews. Route it through
    // the SAME observable fallback (console warning + toast) instead of
    // setting the flag silently.
    drainToSync(err);
    return null;
  }
  return worker;
}

/** Keep only the fields the DTL solver reads before structured-cloning a
 *  request. A full Project carries gene trees, characters and analysis results
 *  that the worker never touches; cloning them on every solve was pure lag. */
function leanProject(p: Project): Project {
  const nodes: Record<string, unknown> = {};
  for (const [id, n] of Object.entries(p.nodes)) {
    nodes[id] = {
      id: n.id,
      label: n.label,
      parentId: n.parentId,
      childrenIds: n.childrenIds,
      branchLength: n.branchLength,
      age: n.age,
    };
  }
  return {
    ...p,
    nodes: nodes as Project['nodes'],
    geneTrees: [],
    characters: [],
    analysisResults: [],
    events: [],
    customEdges: [],
    calibrationPoints: [],
    layerStore: {},
  };
}

function run(request: Omit<DtlWorkerRequest, 'id'>): Promise<AsyncDtlResult> {
  const w = getWorker();
  const id = nextRequestId++;
  const full: DtlWorkerRequest = {
    ...request,
    id,
    species: leanProject(request.species),
    gene: leanProject(request.gene),
  };
  if (!w) return Promise.resolve(runSync(full));
  return new Promise((resolve) => {
    pending.set(id, { request: full, resolve });
    try {
      w.postMessage(full);
    } catch (err) {
      pending.delete(id);
      resolve(runSync(full));
      drainToSync(err);
    }
  });
}

/** Async `solveDtl`; never rejects — solver errors ride in `result.error`. */
export function solveDtlAsync(
  species: Project,
  gene: Project,
  costs: ReconCosts,
  tipOverride?: TipMapping,
  options: DtlOptions = {},
): Promise<AsyncDtlResult> {
  return run({ kind: 'solve', species, gene, costs, tipOverride, options });
}

/** Async `solveDtlWithPolytomies`; never rejects. */
export function solveDtlWithPolytomiesAsync(
  species: Project,
  gene: Project,
  costs: ReconCosts,
  tipOverride?: TipMapping,
  options: DtlOptions = {},
  replicates = 8,
  seed = 20260919,
): Promise<AsyncDtlResult> {
  return run({ kind: 'polytomies', species, gene, costs, tipOverride, options, replicates, seed });
}
