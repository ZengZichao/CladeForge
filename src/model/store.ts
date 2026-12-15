// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
// Central application store (Zustand + Immer), organised as two slices:
//
//   * DocumentSlice — the Project document, reference-based undo/redo history,
//     the begin/live/commit interaction transaction and `draggingId` (used by
//     the canvas to skip full layout recomputes while a node is being dragged).
//   * UISlice — selection, canvas view transform and viewport measurement.
//
// The slice split keeps domain concerns (traits / events / hypotheses) on
// obvious seams instead of inflating a single monolithic state.
// Discrete edits go through `apply`; drag-style interactions use
// begin/live/commit so they collapse into a single undo step.

import { create, type StateCreator } from 'zustand';
import { produce, freeze, setAutoFreeze } from 'immer';
import type {
  AnalysisResult,
  BranchStyle,
  CharacterColorTarget,
  EdgeId,
  NodeId,
  NodeStyle,
  Project,
  ProjectProvenance,
  ReconSection,
  ReconViewOptions,
  ViewTransform,
} from './types';

/**
 * Explicit figure-export settings. The historical exporter read the LIVE UI
 * state, so clicking "export SVG" captured whatever happened to be on screen —
 * the active character, the event toggle, the ASR run. Decoupling the two is
 * what makes "re-export the same figure twice" possible.
 */
export interface ExportSettings {
  /** Export exactly what the screen shows (legacy behaviour) instead of the preset. */
  followView: boolean;
  /** Target resolution in DPI for PNG (96 = screen size, 300/600 = journal). */
  dpi: number;
  showEvents: boolean;
  showEras: boolean;
  eraLevel: EraLevel;
  /** Print support values as figure text (canvas shows them only as tooltips). */
  showSupportValues: boolean;
  includeLegend: boolean;
  includeScaleBar: boolean;
  grayscale: boolean;
  /** White background regardless of theme (the default for publication). */
  whiteBackground: boolean;
  /** Transparent PNG background instead of any fill (publication compositing). */
  transparentBackground: boolean;
}

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  followView: true,
  dpi: 300,
  showEvents: true,
  showEras: false,
  eraLevel: 'both',
  showSupportValues: false,
  includeLegend: true,
  includeScaleBar: true,
  grayscale: false,
  whiteBackground: true,
  transparentBackground: false,
};

/** A user-named snapshot of the export settings (2026-11-15 P-7 / OP-12). */
export interface ExportPreset {
  id: string;
  name: string;
  settings: ExportSettings;
}

// --- persisted export settings ----------------------------------------------
// The settings used to live only in memory: restarting the app silently reset
// DPI / legend / support-value choices, so "same figure again" needed the same
// re-dialing every time. They are global (not per document) and now survive a
// restart; named presets layer on top for one-click switching.
const EXPORT_SETTINGS_KEY = 'cladeforge:exportSettings';
const EXPORT_PRESETS_KEY = 'cladeforge:exportPresets';

export function loadExportSettings(): ExportSettings {
  try {
    const raw = localStorage.getItem(EXPORT_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_EXPORT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<ExportSettings>;
    // Merge over the defaults so a setting added in a later version keeps its
    // documented default instead of reading as `undefined` downstream.
    return { ...DEFAULT_EXPORT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_EXPORT_SETTINGS };
  }
}

function persistExportSettings(settings: ExportSettings): void {
  try {
    localStorage.setItem(EXPORT_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* storage blocked / quota — the in-memory settings still work */
  }
}

export function loadExportPresets(): ExportPreset[] {
  try {
    const raw = localStorage.getItem(EXPORT_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is ExportPreset =>
        Boolean(p) &&
        typeof p === 'object' &&
        typeof (p as ExportPreset).id === 'string' &&
        typeof (p as ExportPreset).name === 'string' &&
        Boolean((p as ExportPreset).settings),
    );
  } catch {
    return [];
  }
}

function persistExportPresets(presets: ExportPreset[]): void {
  try {
    localStorage.setItem(EXPORT_PRESETS_KEY, JSON.stringify(presets));
  } catch {
    /* ignore */
  }
}
import { DEFAULT_RECON_VIEW_OPTIONS, IDENTITY_VIEW } from './types';
import { HISTORY_LIMIT, pushSnapshot, type HistoryEntry } from './history';
import { STYLE_PRESETS } from './presets';
import { createEmptyProject, SAMPLE_PROJECTS } from './sampleTree';
import { applyDisplayThreshold, reconstructMk, type AsrDisplayNode, type AsrResult, type AsrOptions, DEFAULT_ASR_OPTIONS } from './asr';
import type { DtlScenario } from './dtl';
import { applyReplacements, type Replacement } from './replace';
import { S, tr } from '../ui/strings';
// Side-effectful import ON PURPOSE: i18n.ts resolves the stored / OS locale at
// module load and swaps the string catalogue via setLanguage(). ESM evaluates
// imports before this module body, so the initial document seeded below —
// `createSampleProject()` bakes its labels through `tr()` — is built in the
// user's language instead of the `zh` fallback. Without it, an English-locale
// first run would open a Chinese-labelled sample.
import '../ui/i18n';
import type { EraLevel } from '../layout/timescale';
import { notify } from '../ui/toast';
import { documentHasTree } from '../ui/documentContent';

// History keeps immutable Project snapshots by reference (no per-edit clone),
// which is only safe if every retained state is frozen. Immer freezes the
// states it produces; freeze(...) at the document boundaries below covers the
// initial / loaded / new projects. Pinning autofreeze on makes the invariant
// explicit so a future setAutoFreeze(false) can't silently corrupt undo.
setAutoFreeze(true);

export type Recipe = (draft: Project) => void;

/** 用户反馈: where the on-canvas legend docks (样式 › 图例设置). */
export type LegendPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
/** 用户反馈: how legend items flow — one/two vertical columns or one/two horizontal rows. */
export type LegendLayout = 'one-column' | 'two-columns' | 'one-row' | 'two-rows';
/** 用户反馈: which editing surface the reconciliation workspace shows.
 *  'species' / 'gene' hand the respective tree to the STANDARD editor (same
 *  side panels, same click / drag / right-click gestures); 'recon' is the
 *  side-by-side coordination canvas where the species↔gene node mappings are
 *  defined; 'embedded' is the nested preview of the same reconciliation
 *  (gene tree drawn inside the species-branch tubes). */
export type ReconEditTarget = 'species' | 'gene' | 'recon' | 'embedded';

/** Per-tab workspace view state persisted alongside the project documents. */
export interface WorkspaceTabState {
  reconMode: boolean;
  reconEditTarget: ReconEditTarget;
  activeGeneTreeId: string | null;
}

/**
 * While 「基因树编辑」 is active, the gene tree's standalone document is
 * swapped INTO `project`, so the standard canvas, panels and context menu edit
 * it with no duplicated interaction code. The backup holds everything that
 * displacement pushed aside; leaving the mode writes the edited doc back into
 * the reconciliation and restores the species project untouched.
 */
export interface GeneEditBackup {
  /** The species project the reconciliation belongs to. */
  project: Project;
  /** The edited gene-tree entry inside `project.geneTrees`. */
  geneId: string;
  /** Gene pointer / selection to restore (healed against the project). */
  activeGeneTreeId: string | null;
  geneSelection: NodeId[];
  /** Species-doc undo history, parked for the duration of the mode. */
  past: HistoryEntry[];
  future: HistoryEntry[];
  view: ViewTransform;
  selection: NodeId[];
  selectedEdgeId: EdgeId | null;
  savedProject: Project | null;
  lastSavedRevision: number;
  /** ⌘S succeeded while swapped: exit then pins the merged project as saved. */
  savedInMode: boolean;
}

/**
 * The project the session should PERSIST: while 「基因树编辑」 is swapped, the
 * species project with the edited gene doc merged back in — never the bare
 * gene doc, or a crash would resurrect it as a standalone document.
 */
export function persistedProject(s: Pick<AppState, 'project' | 'geneEditBackup'>): Project {
  const b = s.geneEditBackup;
  if (!b) return s.project;
  return produce(b.project, (d) => {
    const g = d.geneTrees?.find((x) => x.id === b.geneId);
    if (g) g.doc = s.project;
  });
}

/**
 * Whether the reconciliation workspace has the same usable active gene tree
 * that its canvas uses to choose content versus the empty state. While the gene
 * document is swapped into `project`, both live on the species-tree backup.
 */
export function reconWorkspaceHasContent(
  s: Pick<AppState, 'project' | 'geneEditBackup' | 'activeGeneTreeId'>,
): boolean {
  return hasActiveGeneTree({
    project: s.geneEditBackup?.project ?? s.project,
    activeGeneTreeId: s.activeGeneTreeId,
  });
}

/**
 * Whether the ACTIVE workspace can render side panels. The standard workspace
 * needs tree content; every reconciliation surface needs the effective active
 * gene tree, including species/gene editing. Shared by the header, its keyboard
 * shortcut and the reconciliation workspace so they cannot drift.
 */
export function workspaceHasPanels(s: AppState): boolean {
  if (!s.reconMode) return documentHasTree(s.project);
  if (!reconWorkspaceHasContent(s)) return false;
  // The tree-edit surfaces embed StandardWorkspace, whose panels also require
  // content in the document actually being edited (species backup or gene doc).
  if (s.reconEditTarget === 'species') {
    return documentHasTree(s.geneEditBackup?.project ?? s.project);
  }
  if (s.reconEditTarget === 'gene') return documentHasTree(s.project);
  return true;
}

/** Capture documents and per-tab view state through the one autosave path. */
export function captureWorkspace(s: AppState): {
  projects: Project[];
  activeIndex: number;
  tabStates: WorkspaceTabState[];
} {
  const projects: Project[] = [];
  const tabStates: WorkspaceTabState[] = [];
  for (const id of s.tabs) {
    if (id === s.activeTabId) {
      projects.push(persistedProject(s));
      tabStates.push({
        reconMode: s.reconMode,
        reconEditTarget: s.reconEditTarget,
        activeGeneTreeId: s.activeGeneTreeId,
      });
    } else {
      const snap = s.tabStore[id];
      if (!snap) continue;
      projects.push(snap.project);
      tabStates.push({
        reconMode: snap.reconMode,
        reconEditTarget: snap.reconEditTarget,
        activeGeneTreeId: snap.activeGeneTreeId,
      });
    }
  }
  return { projects, activeIndex: Math.max(0, s.tabs.indexOf(s.activeTabId)), tabStates };
}

const LS_LEGEND_POSITION = 'cladeforge:legendPosition';
const LS_LEGEND_LAYOUT = 'cladeforge:legendLayout';
const LS_HISTORY_LIMIT = 'cladeforge:historyLimit';

function normalizeHistoryLimit(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? Math.max(10, Math.min(5000, Math.round(n))) : HISTORY_LIMIT;
}

function loadHistoryLimit(): number {
  try {
    const raw = localStorage.getItem(LS_HISTORY_LIMIT);
    return raw === null ? HISTORY_LIMIT : normalizeHistoryLimit(raw);
  } catch {
    return HISTORY_LIMIT;
  }
}

function persistHistoryLimit(value: number): void {
  try {
    localStorage.setItem(LS_HISTORY_LIMIT, String(value));
  } catch {
    /* storage blocked / quota — the in-memory setting still works */
  }
}

function readLegendPreference<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    if (v && (allowed as readonly string[]).includes(v)) return v as T;
  } catch {
    /* storage unavailable */
  }
  return fallback;
}

function pruneSelection(project: Project, selection: NodeId[]): NodeId[] {
  return selection.filter((id) => project.nodes[id]);
}

/**
 * Prune to ids that still exist, but keep the SAME array reference when nothing
 * dropped — so the per-frame `live()` path does not hand every subscriber a new
 * array and force a re-render for no reason.
 */
function keptSelection(project: Project, selection: NodeId[]): NodeId[] {
  const kept = pruneSelection(project, selection);
  return kept.length === selection.length ? selection : kept;
}

/**
 * Capture the slices that undo/redo restore together: the document plus the
 * view of it the user was looking at — restoring only the document would
 * teleport the canvas and switch the coloured character back on every step.
 */
/** m6/S23 (Sonus+UI_UX_REVIEW): 134 `apply(` call sites, 3 labels — the history
 *  panel was a wall of "编辑". When a caller passes no label, derive one from
 *  the top-level document fields the edit actually touched (reference compare
 *  per field; nodes compare per node id and report add/rename/delete counts). */
function autoEditLabel(prev: Project, next: Project): string | undefined {
  const fields: [keyof Project, string][] = [
    ['name', tr('项目名', 'Project name')],
    ['provenance', tr('来源信息', 'Provenance')],
    ['layout', tr('布局设置', 'Layout settings')],
    ['defaults', tr('全局样式', 'Global styles')],
    ['canvas', tr('画布设置', 'Canvas settings')],
    ['characters', tr('性状', 'Characters')],
    ['events', tr('事件', 'Events')],
    ['customEventTypes', tr('事件类型', 'Event types')],
    ['customEdges', tr('自定义连线', 'Custom links')],
    ['environmentalEvents', tr('环境事件', 'Environmental events')],
    ['calibrationPoints', tr('校准点', 'Calibration points')],
    ['layers', tr('假说层', 'Hypothesis layers')],
    ['activeLayerId', tr('切换假说层', 'Active hypothesis layer')],
    ['layerStore', tr('假说层内容', 'Layer contents')],
    ['geneTrees', tr('基因树', 'Gene trees')],
    ['reconCosts', tr('协调代价', 'Reconciliation costs')],
    ['analysisResults', tr('分析记录', 'Analysis records')],
  ];
  const changed: string[] = [];
  for (const [key, name] of fields) {
    if (prev[key] !== next[key]) changed.push(name);
  }
  if (prev.nodes !== next.nodes) {
    const prevIds = new Set(Object.keys(prev.nodes));
    const nextIds = new Set(Object.keys(next.nodes));
    let added = 0;
    let removed = 0;
    let renamed = 0;
    let aged = 0;
    for (const id of nextIds) {
      if (!prevIds.has(id)) {
        added += 1;
        continue;
      }
      const a = prev.nodes[id];
      const b = next.nodes[id];
      if (a.label !== b.label) renamed += 1;
      if (a.age !== b.age) aged += 1;
    }
    for (const id of prevIds) {
      if (!nextIds.has(id)) removed += 1;
    }
    const bits: string[] = [];
    if (added) bits.push(tr(`新增 ${added}`, `${added} added`));
    if (removed) bits.push(tr(`删除 ${removed}`, `${removed} removed`));
    if (renamed) bits.push(tr(`重命名 ${renamed}`, `${renamed} renamed`));
    if (aged) bits.push(tr(`改年龄 ${aged}`, `${aged} re-aged`));
    // D-P18: the node summary used full-width brackets/comma even in English
    // ("Nodes（3 added）"), so the whole label read as Chinese punctuation with
    // English words. Each language gets its own punctuation: the Chinese branch
    // keeps 「（…，）」, English uses "(…, )".
    changed.push(
      bits.length
        ? tr(`节点（${bits.join('，')}）`, `Nodes (${bits.join(', ')})`)
        : tr('节点', 'Nodes'),
    );
  }
  if (changed.length === 0) return undefined;
  // Same rule for the list separator: 「、」 in Chinese, ", " in English.
  const head = changed.slice(0, 3).join(tr('、', ', '));
  const more = changed.length > 3 ? tr(` 等 ${changed.length} 处`, ` +${changed.length - 3} more`) : '';
  return `${tr('修改：', 'Edit: ')}${head}${more}`;
}

function entryOf(
  s: {
    project: Project;
    selection: NodeId[];
    selectedEdgeId: EdgeId | null;
    view: ViewTransform;
    activeCharacterId: string | null;
  },
  label?: string,
): HistoryEntry {
  return {
    project: s.project,
    // Copied AND frozen: `history.ts` reasons that storing these fields by
    // reference is safe because everything is frozen, but the selection array
    // handed to it is the live one.
    selection: freeze(s.selection.slice()),
    selectedEdgeId: s.selectedEdgeId,
    view: s.view,
    activeCharacterId: s.activeCharacterId,
    at: Date.now(),
    ...(label && label.trim() ? { label } : {}),
  };
}

/**
 * Which style preset (样式 › 预设) the document currently matches, if any.
 *
 * The preset button's `aria-pressed` / active state lives outside the history
 * entry (presets write document defaults through a normal edit), so undo/redo
 * used to restore the document while leaving the previously applied preset
 * highlighted. Re-deriving the id from the restored document keeps the two in
 * step — and makes redo light the button up again.
 */
function presetIdForProject(project: Project): string | null {
  for (const preset of STYLE_PRESETS) {
    if (project.canvas.background !== preset.background) continue;
    const node = project.defaults.node;
    if (
      node.fill !== preset.nodeFill ||
      node.stroke !== preset.nodeStroke ||
      node.labelColor !== preset.labelColor
    ) {
      continue;
    }
    const branch = project.defaults.branch;
    if (branch.color !== preset.branchColor) continue;
    if (preset.branch) {
      if (preset.branch.shape !== undefined && branch.shape !== preset.branch.shape) continue;
      if (preset.branch.width !== undefined && branch.width !== preset.branch.width) continue;
      if (preset.branch.opacity !== undefined && branch.opacity !== preset.branch.opacity) continue;
      if (preset.branch.dash !== undefined && branch.dash !== preset.branch.dash) continue;
    }
    if (preset.gradient) {
      const gradient = project.defaults.branchGradient;
      if (preset.gradient.enabled !== undefined && gradient.enabled !== preset.gradient.enabled) continue;
      if (preset.gradient.from !== undefined && gradient.from !== preset.gradient.from) continue;
      if (preset.gradient.to !== undefined && gradient.to !== preset.gradient.to) continue;
    }
    return preset.id;
  }
  return null;
}

// NOTE on modification timestamps: they are NOT baked into the Project
// snapshots. Undo/redo and the saved-dirty check depend on restoring the EXACT
// object that was captured (`savedProject === project`, delete targets, …);
// adding a fresh timestamp to every produced document broke that identity. The
// session's "last modified" therefore lives in the UI slice (`modifiedAt`) and
// the FILE keeps its own `modifiedAt`/`savedAt` stamps written at save time.

// --- tabs (multi-document) ---------------------------------------------------
// Each open document is a tab. The ACTIVE tab's state lives in the top-level
// document/UI fields; inactive tabs are parked as snapshots in `tabStore` and
// swapped in on switch (the same capture/restore pattern as hypothesis layers).

let TAB_SEQ = 1;
const INITIAL_TAB_ID = 'tab_1';
function newTabId(): string {
  TAB_SEQ += 1;
  return `tab_${TAB_SEQ}`;
}

interface TabSnapshot {
  project: Project;
  past: HistoryEntry[];
  future: HistoryEntry[];
  /** Document revision at capture; 0 = freshly loaded. */
  revision: number;
  /** Revision the tab last wrote to disk. */
  lastSavedRevision: number;
  /** The document object that was on disk when the tab was last saved. */
  savedProject: Project | null;
  selection: NodeId[];
  selectedEdgeId: EdgeId | null;
  view: ViewTransform;
  activeCharacterId: string | null;
  showTransitions: boolean;
  characterColorTarget: CharacterColorTarget;
  showEvents: boolean;
  showEras: boolean;
  eraLevel: EraLevel;
  /**
   * M8 (review finding 14): the Mk reconstruction belongs to THIS document, so
   * a tab switch used to silently discard it (`asr: null` on restore) and the
   * user came back to a bare canvas with no notice. The result and its options
   * now travel with the tab snapshot.
   */
  asr: AsrResult | null;
  asrOptions: AsrOptions;
  reconMode: boolean;
  /**
   * BUG-01 follow-up: which edit surface the reconciliation workspace was on.
   * Without it, switching away from 基因树编辑 left `reconEditTarget='gene'`
   * while the target tab's `reconMode` may be true, so returning rendered the
   * standard editor where the coordination canvas was expected.
   */
  reconEditTarget: ReconEditTarget;
  activeGeneTreeId: string | null;
  geneSelection: NodeId[];
}

/** Freeze the per-tab state of the currently active document. */
function captureTab(s: AppState): TabSnapshot {
  return {
    project: s.project,
    past: s.past,
    future: s.future,
    revision: s.revision,
    lastSavedRevision: s.lastSavedRevision,
    savedProject: s.savedProject,
    selection: s.selection,
    selectedEdgeId: s.selectedEdgeId,
    view: s.view,
    activeCharacterId: s.activeCharacterId,
    showTransitions: s.showTransitions,
    characterColorTarget: s.characterColorTarget,
    showEvents: s.showEvents,
    showEras: s.showEras,
    eraLevel: s.eraLevel,
    asr: s.asr,
    asrOptions: s.asrOptions,
    reconMode: s.reconMode,
    reconEditTarget: s.reconEditTarget,
    activeGeneTreeId: s.activeGeneTreeId,
    geneSelection: s.geneSelection,
  };
}

/** Validate persisted view pointers against the document being restored. */
function workspaceTabState(project: Project, state?: WorkspaceTabState): WorkspaceTabState {
  const trees = project.geneTrees ?? [];
  const activeGeneTreeId = state?.activeGeneTreeId && trees.some((g) => g.id === state.activeGeneTreeId)
    ? state.activeGeneTreeId
    : trees[0]?.id ?? null;
  const requestedTarget = state?.reconEditTarget ?? 'recon';
  return {
    reconMode: state?.reconMode === true,
    // A restored gene-edit surface without a gene document cannot perform its
    // swap. Keep the tab on the coordination surface instead of claiming an
    // impossible editor; valid saved gene targets still restore below.
    reconEditTarget: requestedTarget === 'gene' && !activeGeneTreeId ? 'recon' : requestedTarget,
    activeGeneTreeId,
  };
}

/** A fresh snapshot for a project parked as an inactive tab. */
function snapshotFor(project: Project, viewState?: WorkspaceTabState): TabSnapshot {
  const view = workspaceTabState(project, viewState);
  return {
    project: freeze(project, true),
    past: [],
    future: [],
    revision: 0,
    lastSavedRevision: 0,
    savedProject: project,
    selection: [],
    selectedEdgeId: null,
    view: { ...IDENTITY_VIEW },
    activeCharacterId: project.characters[0]?.id ?? null,
    showTransitions: true,
    characterColorTarget: 'node',
    showEvents: true,
    showEras: false,
    eraLevel: 'both',
    // A parked tab has no reconstruction yet; a fresh snapshot starts clean.
    asr: null as AsrResult | null,
    asrOptions: DEFAULT_ASR_OPTIONS,
    reconMode: view.reconMode,
    reconEditTarget: view.reconEditTarget,
    activeGeneTreeId: view.activeGeneTreeId,
    geneSelection: [],
  };
}

/** Top-level fields written when a project becomes the active tab (fresh doc). */
function docStateFor(project: Project, viewState?: WorkspaceTabState): Partial<AppState> {
  const view = workspaceTabState(project, viewState);
  return {
    project: freeze(project, true),
    past: [] as HistoryEntry[],
    future: [] as HistoryEntry[],
    interactionBase: null as HistoryEntry | null,
    draggingId: null as NodeId | null,
    // Dirty tracking: a document loaded from disk starts clean; every applied
    // edit bumps `revision`, and a successful save pins `lastSavedRevision`.
    revision: 0 as number,
    lastSavedRevision: 0 as number,
    modifiedAt: null as string | null,
    savedProject: project as Project | null,
    selection: [] as NodeId[],
    selectedEdgeId: null as EdgeId | null,
    view: { ...IDENTITY_VIEW },
    activeCharacterId: project.characters[0]?.id ?? null,
    showTransitions: true,
    characterColorTarget: 'node',
    showEvents: true,
    showEras: false,
    eraLevel: 'both',
    stylePresetId: null,
    focusTarget: null,
    renameRequest: null,
    searchQuery: '',
    asr: null,
    asrRunning: false,
    asrOptions: DEFAULT_ASR_OPTIONS,
    reconMode: view.reconMode,
    activeGeneTreeId: view.activeGeneTreeId,
    geneSelection: [] as NodeId[],
    reconSection: 'trees' as ReconSection,
    reconEditTarget: view.reconEditTarget as ReconEditTarget,
    geneEditBackup: null as GeneEditBackup | null,
    reconViewOptions: {
      ...DEFAULT_RECON_VIEW_OPTIONS,
      layoutMode: view.reconEditTarget === 'embedded' ? 'embedded' : 'side-by-side',
    },
    reconHoverGeneId: null as NodeId | null,
    reconFocusTarget: null,
    /** Last DTL optimum for the active gene tree — shared by the panel and
     *  the overview so both entries show the same result (2026-11-15 OP-14). */
    reconDp: null,
  };
}

/** Top-level fields written when an inactive-tab snapshot is swapped in. */
function restoreState(snap: TabSnapshot, viewOptions: ReconViewOptions): Partial<AppState> {
  return {
    project: snap.project,
    past: snap.past,
    future: snap.future,
    interactionBase: null as HistoryEntry | null,
    draggingId: null as NodeId | null,
    revision: snap.revision,
    lastSavedRevision: snap.lastSavedRevision,
    // A parked tab carries the timestamp its document had on disk; the
    // session's own edits update the active copy only.
    modifiedAt: snap.project.modifiedAt ?? null,
    savedProject: snap.savedProject,
    selection: pruneSelection(snap.project, snap.selection),
    selectedEdgeId: snap.selectedEdgeId,
    view: snap.view,
    activeCharacterId: snap.activeCharacterId,
    showTransitions: snap.showTransitions,
    characterColorTarget: snap.characterColorTarget,
    showEvents: snap.showEvents,
    showEras: snap.showEras,
    eraLevel: snap.eraLevel,
    focusTarget: null,
    renameRequest: null,
    searchQuery: '',
    // M8: the reconstruction travels with the tab instead of being dropped —
    // previously this line hard-nulled `asr`, so returning to a tab lost the
    // Mk result with no notice (review finding 14).
    asr: snap.asr ?? null,
    asrRunning: false,
    // Old in-session snapshots (pre-M8) may lack the field; fall back cleanly.
    asrOptions: snap.asrOptions ?? DEFAULT_ASR_OPTIONS,
    reconMode: snap.reconMode,
    // Old in-session snapshots (pre-fix) may lack the field; default to the
    // coordination canvas.
    reconEditTarget: snap.reconEditTarget ?? ('recon' as ReconEditTarget),
    // Drop a stale gene-tree pointer (e.g. removed while tab was parked).
    activeGeneTreeId:
      snap.activeGeneTreeId && snap.project.geneTrees?.some((g) => g.id === snap.activeGeneTreeId)
        ? snap.activeGeneTreeId
        : snap.project.geneTrees?.[0]?.id ?? null,
    geneSelection: snap.geneSelection.filter(
      (id) =>
        Boolean(snap.project.geneTrees?.find((g) => g.id === snap.activeGeneTreeId)?.doc.nodes[id]),
    ),
    // The DP optimum belongs to the document that produced it; a parked tab's
    // result must not resurface when an unrelated tab is swapped in.
    reconDp: null,
    // 用户反馈 (2026-11-23): the canvas layout follows the edit target, but
    // reconEditTarget is per-tab while reconViewOptions is session-global —
    // reconcile the layout mode so a tab restored onto the mapping editor
    // never inherits a stale embedded mode from another tab's preview.
    reconViewOptions: {
      ...viewOptions,
      layoutMode: (snap.reconEditTarget ?? 'recon') === 'embedded' ? 'embedded' : 'side-by-side',
    },
  };
}

// --- document slice ----------------------------------------------------------

export interface DocumentSlice {
  project: Project;
  past: HistoryEntry[];
  future: HistoryEntry[];
  interactionBase: HistoryEntry | null;
  /** Id of the node being dragged, or null outside a drag interaction. */
  draggingId: NodeId | null;
  /**
   * Monotonic edit counter for the active document (0 right after load).
   * "Unsaved" is `revision !== lastSavedRevision` — NOT "the undo stack has
   * depth", which misreports an undo-back-to-clean document as dirty and a
   * history-limit-truncated one as clean.
   */
  revision: number;
  /** Value `revision` had at the last successful disk save. */
  lastSavedRevision: number;
  /**
   * When the ACTIVE document last changed in this session (UI state, not part
   * of the Project snapshot — see the note above `entryOf`). Null until the
   * first edit after load.
   */
  modifiedAt: string | null;
  /**
   * The exact document object that was last written to disk (or loaded from
   * it). Undo/redo compares against this reference: a pure revision counter
   * misreports "undo back to the saved content" as dirty, because the undo
   * itself bumps the revision past `lastSavedRevision`. All document states
   * are frozen and structurally shared, so reaching the saved state again can
   * only happen by restoring this very reference.
   */
  savedProject: Project | null;

  apply: (recipe: Recipe, label?: string) => void;
  beginInteraction: (dragId?: NodeId) => void;
  live: (recipe: Recipe) => void;
  /**
   * Finish a begin/live interaction, recording ONE undo step.
   * An optional final recipe is applied atomically before committing
   * (e.g. reparent + unpin on drop).
   */
  commitInteraction: (finalRecipe?: Recipe, label?: string) => void;
  /** Abort an interaction, reverting to the pre-interaction snapshot. */
  cancelInteraction: () => void;

  undo: () => void;
  redo: () => void;
  /** Jump several steps at once (history panel). Clamped to the stack depth. */
  undoSteps: (n: number) => void;
  redoSteps: (n: number) => void;
  canUndo: () => boolean;
  canRedo: () => boolean;

  loadProject: (project: Project) => void;
  newProject: () => void;
  /** Pin the current revision as the last-saved one (called after a disk save). */
  markSaved: () => void;
  /**
   * M21 (UI_UX_REVIEW): stamp savedAt/modifiedAt (and adopt a source path)
   * WITHOUT pushing an undo step — saving is not an edit. The old path wrote
   * the stamps through `apply`, so ⌘S pushed a history row, the first ⌘Z after
   * a save restored an un-stamped object ≠ savedProject (content-identical but
   * flagged dirty), and the history panel grew a meaningless "编辑" row.
   */
  stampSaved: (adopt?: { sourcePath?: string }) => void;
  /** Rename the document (undoable like any other edit). Empty names refused. */
  renameProject: (name: string) => void;
  /** Merge fields into the document provenance record (undoable). */
  setProvenance: (patch: Partial<ProjectProvenance>) => void;
  /** Store a completed analysis run on the document (one undo-able step). */
  recordAnalysis: (result: AnalysisResult) => void;
  /**
   * Apply a batched find & replace across documents. `jobs` maps a tab id to
   * the replacements collected for it; the ACTIVE tab goes through `apply`
   * (history + dirty bookkeeping), parked tabs are rewritten in `tabStore`.
   * Returns how many replacements actually landed.
   */
  applyReplaceJobs: (jobs: Record<string, Replacement[]>) => number;
}

// --- UI slice ------------------------------------------------------------------

export interface UISlice {
  selection: NodeId[];
  selectedEdgeId: EdgeId | null;
  view: ViewTransform;
  /** Bumped whenever a fresh document is loaded, so the canvas can re-fit. */
  loadCounter: number;
  /** Bumped to request the canvas to fit the tree into the viewport. */
  fitRequests: number;
  /**
   * D-P9/G-P7: maximum zoom the canvas may use for a fit. `requestFit` carries
   * it so an entry point that must not zoom past 100% (e.g. the starter tree)
   * can pass `1`, while ordinary fits keep the default of 8.
   */
  fitMaxScale: number;
  viewport: { w: number; h: number };
  /** Character whose states currently colour the tree (null = style colours). */
  activeCharacterId: string | null;
  /** Whether state-change markers are drawn on branches for the active character. */
  showTransitions: boolean;
  /** Where the active character paints its colours: node markers or branches. */
  characterColorTarget: CharacterColorTarget;
  /** Whether evolutionary-event badges and causal-chain arrows are drawn. */
  showEvents: boolean;
  /** Whether geological-era bands are drawn behind the time-calibrated layout. */
  showEras: boolean;
  /** Which rank of the geological time scale to draw: eons, periods or both. */
  eraLevel: EraLevel;
  /** m1 (UI_UX_REVIEW): last-applied style preset id (session-level) so the
   *  preset row can show WHICH preset is active instead of four equal buttons. */
  stylePresetId: string | null;
  /** 用户反馈: legend placement on the canvas (样式 › 图例设置). */
  legendPosition: LegendPosition;
  /** 用户反馈: legend item arrangement — vertical columns or horizontal rows. */
  legendLayout: LegendLayout;
  /**
   * A14 (review §4.2): draw each node's calibration interval as an error bar on
   * the time-calibrated axis. Transient UI state like the era toggle — the
   * intervals themselves live in `project.calibrationPoints`.
   */
  showCalibrationBars: boolean;
  /** A node the canvas should pan to (bumped `seq` re-triggers the same id). */
  focusTarget: { id: NodeId; seq: number } | null;
  /** A node whose label the canvas should switch into inline rename (bumped `seq` re-triggers). */
  renameRequest: { id: NodeId; seq: number } | null;
  /**
   * GUI-B OBS-03: the live node-search text. Kept in the store (not in
   * CanvasControls) because the tree itself must highlight its matches; empty
   * means "no search active". Cleared with every document swap.
   */
  searchQuery: string;
  /** Probabilistic ancestral-state reconstruction for the active character (transient). */
  asr: AsrResult | null;
  /** True while the (synchronous) Mk fit is in flight — the UI disables the run buttons. */
  asrRunning: boolean;
  /**
   * Undo-stack depth (A-12). Entries share structure with the document, so the
   * memory cost of a deeper stack is the delta per edit, not a full copy —
   * long editing sessions (batch renames, per-node state assignment) ran out
   * of the fixed 100 too early with no way to widen it.
   */
  historyLimit: number;
  /** ASR model and display threshold options. */
  asrOptions: AsrOptions;
  /** Figure-export settings (decoupled from the live view; see ExportSettings). */
  exportSettings: ExportSettings;
  /** Named export-setting snapshots, persisted alongside the settings. */
  exportPresets: ExportPreset[];
  /**
   * Style clipboard for copy/paste between nodes (2026-11-15 ID-11). Session
   * only: it is a convenience, not document data, and never enters history or
   * autosave.
   */
  styleClipboard: {
    node?: Partial<NodeStyle>;
    branch?: Partial<BranchStyle>;
  } | null;
  // --- gene-tree / species-tree reconciliation -------------------------------
  /** Whether the canvas shows the side-by-side reconciliation view. */
  reconMode: boolean;
  /** Gene tree currently being reconciled (id into project.geneTrees). */
  activeGeneTreeId: string | null;
  /** Selection within the active gene tree's canvas pane. */
  geneSelection: NodeId[];
  /** Which section of the reconciliation left panel is shown (UI state only). */
  reconSection: ReconSection;
  /** 用户反馈: which tree edit gestures target in the reconciliation workspace. */
  reconEditTarget: ReconEditTarget;
  /** Non-null exactly while 「基因树编辑」 has the gene doc swapped into `project`. */
  geneEditBackup: GeneEditBackup | null;
  /** Transient reconciliation canvas display options (UI state only). */
  reconViewOptions: ReconViewOptions;
  /** Gene node currently hovered (mapping-line highlight); null = none. */
  reconHoverGeneId: NodeId | null;
  /** Bumped to request the gene pane to centre a node (left-panel locate). */
  reconFocusTarget: { id: NodeId; seq: number } | null;
  /**
   * The last DTL optimum for the active gene tree. Shared between the left
   * panel and the overview (both used to keep their own copy, so an optimum
   * computed in one was invisible in the other). Cleared whenever the
   * document changes under it.
   */
  reconDp: { geneId: string; scenario: DtlScenario } | null;

  select: (id: NodeId | null, additive?: boolean) => void;
  selectMany: (ids: NodeId[]) => void;
  selectEdge: (id: EdgeId | null) => void;
  clearSelection: () => void;
  isSelected: (id: NodeId) => boolean;

  setView: (view: ViewTransform) => void;
  /** `maxScale` caps the zoom used by the fit (default 8). */
  requestFit: (maxScale?: number) => void;
  setViewport: (w: number, h: number) => void;
  zoomBy: (factor: number) => void;
  setActiveCharacter: (id: string | null) => void;
  /** GUI-B OBS-03: live node-search text; empty clears the canvas highlight. */
  setSearchQuery: (q: string) => void;
  setShowTransitions: (v: boolean) => void;
  setCharacterColorTarget: (v: CharacterColorTarget) => void;
  setShowEvents: (v: boolean) => void;
  setShowEras: (v: boolean) => void;
  setEraLevel: (v: EraLevel) => void;
  /** m1: remember which style preset was applied (session-level). */
  setStylePresetId: (id: string | null) => void;
  setLegendPosition: (v: LegendPosition) => void;
  setLegendLayout: (v: LegendLayout) => void;
  setShowCalibrationBars: (v: boolean) => void;
  setExportSettings: (patch: Partial<ExportSettings>) => void;
  /** Save the CURRENT settings under a name (creates or replaces). */
  saveExportPreset: (name: string) => void;
  /** Replace the current settings with a stored preset. */
  applyExportPreset: (id: string) => void;
  deleteExportPreset: (id: string) => void;
  /** Copy one node's resolved node/branch style for pasting elsewhere (ID-11). */
  copyStyle: (style: { node?: Partial<NodeStyle>; branch?: Partial<BranchStyle> }) => void;
  clearStyleClipboard: () => void;
  focusNode: (id: NodeId) => void;
  /** Open the inline rename editor for a node (keyboard F2 path). */
  requestRename: (id: NodeId) => void;
  /** Run the Mk reconstruction. `force` continues past the missing-branch guard. */
  runAsr: (force?: boolean) => void;
  clearAsr: () => void;
  setAsrOptions: (opts: Partial<AsrOptions>) => void;

  setHistoryLimit: (n: number) => void;
  /** Clear the stored preference and restore the default (local-data reset). */
  resetHistoryLimit: () => void;
  setReconMode: (v: boolean) => void;
  setActiveGeneTree: (id: string | null) => void;
  selectGeneNode: (id: NodeId | null, additive?: boolean) => void;
  clearGeneSelection: () => void;
  setReconSection: (s: ReconSection) => void;
  setReconEditTarget: (t: ReconEditTarget) => void;
  /** Swap the active gene tree's doc into `project` for standard-style editing. */
  enterGeneDocEdit: () => void;
  /** Write the edited gene doc back into the reconciliation and restore the species project. */
  exitGeneDocEdit: () => void;
  setReconViewOptions: (patch: Partial<ReconViewOptions>) => void;
  setReconHoverGene: (id: NodeId | null) => void;
  focusGeneNode: (id: NodeId) => void;
  /** Store / clear the shared DTL optimum for a gene tree. */
  setReconDp: (v: { geneId: string; scenario: DtlScenario } | null) => void;
  /**
   * Open the reconciliation WORKSPACE (the single mode switch): pick the first
   * surviving gene tree when none is active, then set `reconMode`. With no gene
   * tree at all it still enters — the workspace renders its empty state there.
   */
  enterReconWorkspace: () => void;
  /** Leave the reconciliation workspace; the active gene tree is preserved. */
  exitReconWorkspace: () => void;
}

// --- tabs slice ----------------------------------------------------------------

export interface TabsSlice {
  /** Ordered tab ids. */
  tabs: string[];
  /** The active tab whose document is in the top-level fields. */
  activeTabId: string;
  /** Parked snapshots for the INACTIVE tabs. */
  tabStore: Record<string, TabSnapshot>;

  /** Open a fresh empty document in a new tab and activate it. */
  newTab: () => void;
  /** Open the given project in a new tab and activate it. */
  openInNewTab: (project: Project) => void;
  /** Switch to an existing tab, preserving its saved view. */
  switchTab: (id: string) => void;
  /** Close a tab; the last remaining tab cannot be closed. */
  closeTab: (id: string) => void;
  /** Replace all tabs with the given projects (used to restore a workspace). */
  loadWorkspace: (projects: Project[], activeIndex: number, tabStates?: WorkspaceTabState[]) => void;
  /**
   * Atomically stamp and pin the exact active or parked document that was
   * written. Optional identity guards make a deferred save harmless after a tab
   * switch, edit, close, or workspace replacement. Returns false when stale.
   */
  markTabSaved: (
    tabId: string,
    expected?: { revision: number; project: Project },
    adopt?: { sourcePath?: string },
  ) => boolean;
  /**
   * Rebuild every UNTOUCHED sample document in the current UI language.
   *
   * A sample document bakes its labels (project name, characters, states,
   * layers, events, calibrations) in the language that was active when the
   * sample card was clicked, because they are document DATA. Documents that
   * came from a sample card and have no undo / redo history are pure sample
   * content, so on a locale switch they are rebuilt from the catalogue and
   * follow the new language; anything the user has edited is left alone.
   */
  relocalizeSamples: () => void;
}

export type AppState = DocumentSlice & UISlice & TabsSlice;

/**
 * Is the reconciliation view what the user is looking at right now?
 *
 * Exported as a plain function of state, not as a hook, because two different
 * callers need the same rule: the React render (which subscribes through
 * `useStore`) and the global keyboard handler (which must call it against
 * `useStore.getState()`). The handler is installed once with `[]` deps, so a
 * value closed over from the first render never updates — which is why the
 * handler reads this live rather than capturing a stale boolean (otherwise a
 * branch such as "tell the user ⌘F is unavailable here" would never fire).
 */
export function isReconActive(state: Pick<AppState, 'reconMode' | 'activeGeneTreeId' | 'project'>): boolean {
  return (
    state.reconMode &&
    Boolean(state.activeGeneTreeId) &&
    state.project.geneTrees?.some((g) => g.id === state.activeGeneTreeId) === true
  );
}

/**
 * Does a usable active gene tree exist, regardless of whether the
 * reconciliation WORKSPACE is open?
 *
 * The workspace switch itself reads only `reconMode` (one mode, one workspace —
 * entering with no gene tree shows the reconciliation empty state instead of a
 * dead toast). This predicate is the reconciliation workspace's internal
 * "content vs empty state" gate, used by renders and helpers alike.
 */
export function hasActiveGeneTree(
  state: Pick<AppState, 'activeGeneTreeId' | 'project'>,
): boolean {
  return (
    Boolean(state.activeGeneTreeId) &&
    state.project.geneTrees?.some((g) => g.id === state.activeGeneTreeId) === true
  );
}

/**
 * Repair the reconciliation pointers against a new document: drop a stale
 * active-gene-tree id (deleted tree, undo of a creation, …) to the first
 * surviving tree, and prune gene selections that no longer exist.
 *
 * Called after every document mutation path (`apply`, `live`, commit,
 * undo / redo) so "delete the last gene tree" lands on the empty state IN the
 * reconciliation workspace, and "undo that deletion" restores a usable active
 * tree — instead of the old half-reconciled state where the toolbar claimed
 * reconciliation while the canvas showed the standard tree.
 */
function reconciledGenePointers(
  project: Project,
  activeGeneTreeId: string | null,
  geneSelection: NodeId[],
): { activeGeneTreeId: string | null; geneSelection: NodeId[] } {
  const trees = project.geneTrees ?? [];
  const activeOk =
    activeGeneTreeId !== null && trees.some((g) => g.id === activeGeneTreeId);
  const nextActive = activeOk ? activeGeneTreeId : (trees[0]?.id ?? null);
  const activeEntry = trees.find((g) => g.id === nextActive);
  const nextSelection = activeEntry
    ? geneSelection.filter((id) => Boolean(activeEntry.doc.nodes[id]))
    : [];
  const sameActive = nextActive === activeGeneTreeId;
  const sameSelection =
    nextSelection.length === geneSelection.length &&
    nextSelection.every((id, i) => id === geneSelection[i]);
  if (sameActive && sameSelection) {
    // Same values by identity so a no-op cannot dirty the state (and re-render
    // subscribers) on every keystroke.
    return { activeGeneTreeId, geneSelection };
  }
  return { activeGeneTreeId: nextActive, geneSelection: nextSelection };
}

const createDocumentSlice: StateCreator<AppState, [], [], DocumentSlice> = (set, get) => ({
  // Cold start = a BLANK untitled document: the empty-state canvas (open /
  // new tree file / sample cards) is the front page, and no sample loads
  // until the user picks one. The sample used to auto-load here.
  project: freeze(createEmptyProject(), true),
  past: [],
  future: [],
  interactionBase: null,
  draggingId: null,
  revision: 0,
  lastSavedRevision: 0,
  modifiedAt: null,
  savedProject: null,

  apply: (recipe, label) =>
    set((s) => {
      // Wrap so a treeOp's return value is ignored (Immer forbids returning
      // a value *and* mutating the draft).
      const next = produce(s.project, (d) => {
        recipe(d);
      });
      if (next === s.project) return {};
      // Undo / redo / cancel all prune the selection; `apply` does too, so an
      // edit that folds away the selected node cannot leave a dangling id that
      // makes the status bar keep reporting "1 selected" for a node that no
      // longer exists.
      // The past entry keeps the PRE-edit selection so undo restores it faithfully.
      // Gene pointers heal here too: deleting the active gene tree (or undoing
      // its creation) must leave a usable pointer, never a dangling id.
      const pointers = reconciledGenePointers(next, s.activeGeneTreeId, s.geneSelection);
      return {
        project: next,
        revision: s.revision + 1,
        modifiedAt: new Date().toISOString(),
        selection: keptSelection(next, s.selection),
        activeGeneTreeId: pointers.activeGeneTreeId,
        geneSelection: pointers.geneSelection,
        // Inside an unfinished interaction the live states are NOT history:
        // `commitInteraction` collapses the whole begin→…→commit span into ONE
        // undo step anchored at the pre-interaction snapshot. Pushing the
        // mid-drag state here made the first undo resurrect a half-finished
        // drag (e.g. begin → live move → apply delete → commit → undo restored
        // the dragged position instead of the pre-drag document).
        past: s.interactionBase
          ? s.past
          : pushSnapshot(s.past, entryOf(s, label ?? autoEditLabel(s.project, next)), s.historyLimit),
        future: [],
        // A completed ASR is marked STALE, not deleted: the posterior was
        // computed from data that just changed, but the reader may still want
        // to see (and export) it — the UI renders the stale badge and offers a
        // one-click recompute instead of silently discarding the result.
        asr: s.asr ? { ...s.asr, stale: true } : null,
        // A solved optimum was computed against the pre-edit assumptions;
        // after the document moves it is no longer the optimum of anything.
        reconDp: null,
      };
    }),

  beginInteraction: (dragId) =>
    set((s) => ({ interactionBase: entryOf(s), draggingId: dragId ?? null })),

  live: (recipe) =>
    set((s) => {
      const next = produce(s.project, (d) => {
        recipe(d);
      });
      if (next === s.project) return {};
      // A caller that forgot `beginInteraction` used to leave its live edits
      // with no base, so the later commit could not push history (M10): the
      // change silently bypassed undo AND the dirty counter. Capture the base
      // here instead of trusting the contract — the interaction semantics then
      // hold no matter who calls.
      const base = s.interactionBase ?? entryOf(s);
      const pointers = reconciledGenePointers(next, s.activeGeneTreeId, s.geneSelection);
      return {
        project: next,
        selection: keptSelection(next, s.selection),
        activeGeneTreeId: pointers.activeGeneTreeId,
        geneSelection: pointers.geneSelection,
        interactionBase: base,
        reconDp: null,
      };
    }),

  commitInteraction: (finalRecipe) =>
    set((s) => {
      const base = s.interactionBase;
      const current = finalRecipe
        ? produce(s.project, (d) => {
            finalRecipe(d);
          })
        : s.project;
      if (!base) {
        return current === s.project
          ? { draggingId: null }
          : { project: current, draggingId: null, modifiedAt: new Date().toISOString() };
      }
      // Structural sharing means an unchanged interaction yields the very same
      // Project reference, so a cheap identity check is enough — no O(n) deep
      // comparison is needed to tell whether anything actually moved.
      const changed = current !== base.project;
      const pointers = reconciledGenePointers(current, s.activeGeneTreeId, s.geneSelection);
      return {
        project: current,
        selection: keptSelection(current, s.selection),
        activeGeneTreeId: pointers.activeGeneTreeId,
        geneSelection: pointers.geneSelection,
        interactionBase: null,
        draggingId: null,
        ...(changed
          ? {
              revision: s.revision + 1,
              modifiedAt: new Date().toISOString(),
              asr: s.asr ? { ...s.asr, stale: true } : null,
              past: pushSnapshot(s.past, base, s.historyLimit),
              future: [],
              reconDp: null,
            }
          : {}),
      };
    }),

  cancelInteraction: () =>
    set((s) =>
      s.interactionBase
        ? {
            project: s.interactionBase.project,
            selection: pruneSelection(s.interactionBase.project, s.interactionBase.selection),
            selectedEdgeId: s.interactionBase.selectedEdgeId,
            // Cancel restores the view too — the same fields undo/redo restore —
            // so aborting a drag cannot leave the canvas (or the coloured
            // character) somewhere the reverted document does not match.
            view: s.interactionBase.view,
            activeCharacterId: s.interactionBase.activeCharacterId,
            interactionBase: null,
            draggingId: null,
            // The abort must also restore the DIRTY bookkeeping: the reverted
            // document is bit-identical to the base, so if the base was the
            // last-saved document the tab is clean again — same rule undo
            // applies when it restores a saved state (M10).
            revision: s.revision + 1,
            lastSavedRevision:
              s.interactionBase.project === s.savedProject ? s.revision + 1 : s.lastSavedRevision,
          }
        : { draggingId: null },
    ),

  undo: () =>
    set((s) => {
      // ⌘Z during a drag / held-arrow gesture must CLOSE the transaction first.
      // Leaving it open meant the next edit found `interactionBase` set and was
      // never recorded, and the eventual commit then pushed the pre-gesture
      // snapshot on top of a stack the undo had already shortened (one undo
      // resurrected the edit the user had just undone).
      const base = s.interactionBase;
      if (s.past.length === 0) {
        if (!base) return {};
        // Nothing older to restore: the shortcut aborts the gesture instead.
        return {
          project: base.project,
          selection: pruneSelection(base.project, base.selection),
          selectedEdgeId: base.selectedEdgeId,
          view: base.view,
          activeCharacterId: base.activeCharacterId,
          interactionBase: null,
          draggingId: null,
          revision: s.revision + 1,
          lastSavedRevision: base.project === s.savedProject ? s.revision + 1 : s.lastSavedRevision,
        };
      }
      const previous = s.past[s.past.length - 1];
      // Undo can resurrect gene trees (e.g. undo of a deletion). Heal the
      // pointers against the restored document so the reconciliation workspace
      // — still open if `reconMode` says so — shows the restored tree again
      // instead of silently dropping to the standard canvas.
      const pointers = reconciledGenePointers(previous.project, s.activeGeneTreeId, s.geneSelection);
      return {
        project: previous.project,
        past: s.past.slice(0, -1),
        // Redo must return to the state the shortcut left behind: the gesture's
        // base when one was open (its live edits are being discarded), not the
        // half-dragged document.
        future: [...(base ? (base.project !== previous.project ? [base] : []) : [entryOf(s)]), ...s.future],
        selection: pruneSelection(previous.project, previous.selection),
        selectedEdgeId: previous.selectedEdgeId,
        view: previous.view,
        activeCharacterId: previous.activeCharacterId,
        activeGeneTreeId: pointers.activeGeneTreeId,
        geneSelection: pointers.geneSelection,
        interactionBase: null,
        draggingId: null,
        stylePresetId: presetIdForProject(previous.project),
        revision: s.revision + 1,
        modifiedAt: new Date().toISOString(),
        // Restoring the exact document that was last saved means the document
        // is clean again, whatever the revision counter says (the undo itself
        // bumped it past `lastSavedRevision`).
        lastSavedRevision: previous.project === s.savedProject ? s.revision + 1 : s.lastSavedRevision,
        asr: s.asr ? { ...s.asr, stale: true } : null,
        // A solved optimum was computed against the pre-edit assumptions;
        // after the document moves it is no longer the optimum of anything.
        reconDp: null,
      };
    }),

  redo: () =>
    set((s) => {
      if (s.future.length === 0) return {};
      const base = s.interactionBase;
      const nextEntry = s.future[0];
      const pointers = reconciledGenePointers(nextEntry.project, s.activeGeneTreeId, s.geneSelection);
      return {
        project: nextEntry.project,
        past: pushSnapshot(s.past, base ?? entryOf(s), s.historyLimit),
        future: s.future.slice(1),
        selection: pruneSelection(nextEntry.project, nextEntry.selection),
        selectedEdgeId: nextEntry.selectedEdgeId,
        view: nextEntry.view,
        activeCharacterId: nextEntry.activeCharacterId,
        activeGeneTreeId: pointers.activeGeneTreeId,
        geneSelection: pointers.geneSelection,
        interactionBase: null,
        draggingId: null,
        stylePresetId: presetIdForProject(nextEntry.project),
        revision: s.revision + 1,
        modifiedAt: new Date().toISOString(),
        lastSavedRevision: nextEntry.project === s.savedProject ? s.revision + 1 : s.lastSavedRevision,
        asr: s.asr ? { ...s.asr, stale: true } : null,
        // A solved optimum was computed against the pre-edit assumptions;
        // after the document moves it is no longer the optimum of anything.
        reconDp: null,
      };
    }),

  /**
   * Multi-step undo/redo in ONE state update (the history panel jumps to a
   * specific step). Doing N separate `undo()` calls would re-render N times
   * and, worse, push N intermediate snapshots onto the redo stack; slicing the
   * stacks here keeps the jump atomic and leaves exactly one chronological
   * path back.
   */
  undoSteps: (n) =>
    set((s) => {
      const count = Math.max(0, Math.min(Math.floor(n), s.past.length));
      if (count === 0) return {};
      const idx = s.past.length - count;
      const target = s.past[idx];
      const pointers = reconciledGenePointers(target.project, s.activeGeneTreeId, s.geneSelection);
      // Chronological redo path from the target: every past snapshot after it,
      // then the state we are leaving (the gesture base when one is open, since
      // its live edits are discarded), then whatever was already redoable.
      const future = [...s.past.slice(idx + 1), s.interactionBase ?? entryOf(s), ...s.future];
      return {
        project: target.project,
        past: s.past.slice(0, idx),
        future,
        selection: pruneSelection(target.project, target.selection),
        selectedEdgeId: target.selectedEdgeId,
        view: target.view,
        activeCharacterId: target.activeCharacterId,
        activeGeneTreeId: pointers.activeGeneTreeId,
        geneSelection: pointers.geneSelection,
        interactionBase: null,
        draggingId: null,
        stylePresetId: presetIdForProject(target.project),
        revision: s.revision + count,
        modifiedAt: new Date().toISOString(),
        lastSavedRevision:
          target.project === s.savedProject ? s.revision + count : s.lastSavedRevision,
        asr: s.asr ? { ...s.asr, stale: true } : null,
        reconDp: null,
      };
    }),

  redoSteps: (n) =>
    set((s) => {
      const count = Math.max(0, Math.min(Math.floor(n), s.future.length));
      if (count === 0) return {};
      const target = s.future[count - 1];
      const pointers = reconciledGenePointers(target.project, s.activeGeneTreeId, s.geneSelection);
      return {
        project: target.project,
        past: [...s.past, s.interactionBase ?? entryOf(s), ...s.future.slice(0, count - 1)],
        future: s.future.slice(count),
        selection: pruneSelection(target.project, target.selection),
        selectedEdgeId: target.selectedEdgeId,
        view: target.view,
        activeCharacterId: target.activeCharacterId,
        activeGeneTreeId: pointers.activeGeneTreeId,
        geneSelection: pointers.geneSelection,
        interactionBase: null,
        draggingId: null,
        stylePresetId: presetIdForProject(target.project),
        revision: s.revision + count,
        modifiedAt: new Date().toISOString(),
        lastSavedRevision:
          target.project === s.savedProject ? s.revision + count : s.lastSavedRevision,
        asr: s.asr ? { ...s.asr, stale: true } : null,
        reconDp: null,
      };
    }),

  canUndo: () => get().past.length > 0,
  canRedo: () => get().future.length > 0,

  markSaved: () =>
    set((s) =>
      // While 「基因树编辑」 is swapped, the on-disk document is the MERGED
      // project (saved through `persistedProject`); pin that fact on the
      // backup so `exitGeneDocEdit` can restore a clean dirty flag.
      s.geneEditBackup
        ? { geneEditBackup: { ...s.geneEditBackup, savedInMode: true } }
        : { lastSavedRevision: s.revision, savedProject: s.project },
    ),

  // M21: implemented with set+produce like markTabSaved — same no-history
  // contract, one undo-step-shaped mutation fewer per save.
  stampSaved: (adopt) =>
    set((s) => {
      const next = produce(s.project, (d) => {
        const now = new Date().toISOString();
        d.savedAt = now;
        d.modifiedAt = now;
        if (adopt?.sourcePath) d.sourcePath = adopt.sourcePath;
      });
      if (next === s.project) return {};
      return { project: next, modifiedAt: next.modifiedAt };
    }),

  renameProject: (name) => {
    const next = name.trim();
    // An empty name would leave the tab bar, window title and exports showing
    // "Untitled" through three different code paths; refuse it instead.
    if (!next) return;
    get().apply(
      (d) => {
        d.name = next;
      },
      tr('重命名项目', 'Rename project'),
    );
  },

  setProvenance: (patch) =>
    get().apply((d) => {
      d.provenance = { ...d.provenance, ...patch };
    }, tr('编辑项目出处', 'Edit project provenance')),

  recordAnalysis: (result) =>
    get().apply((d) => {
      d.analysisResults = [...(d.analysisResults ?? []), result].slice(-100);
    }),

  applyReplaceJobs: (jobs) => {
    let applied = 0;
    const activeId = get().activeTabId;
    // Parked tabs first: they are plain snapshots, so the rewrite is a pure
    // project replacement (their revision moves but they have no history).
    const hasInactive = Object.keys(jobs).some((id) => id !== activeId && jobs[id].length > 0);
    if (hasInactive) {
      set((s) => {
        const tabStore = { ...s.tabStore };
        for (const [tabId, reps] of Object.entries(jobs)) {
          if (tabId === activeId) continue;
          const snap = tabStore[tabId];
          if (!snap || reps.length === 0) continue;
          const project = produce(snap.project, (d) => {
            applied += applyReplacements(d, reps);
          });
          if (project !== snap.project) {
            tabStore[tabId] = { ...snap, project, revision: snap.revision + 1 };
          }
        }
        return { tabStore };
      });
    }
    const activeReps = jobs[activeId] ?? [];
    if (activeReps.length > 0) {
      get().apply(
        (d) => {
          applied += applyReplacements(d, activeReps);
        },
        tr('批量替换', 'Find & replace'),
      );
    }
    return applied;
  },

  loadProject: (project) => {
    // Merge a pending gene-doc edit back before the document is replaced.
    get().exitGeneDocEdit();
    set((s) => ({
      // Reuse the one canonical per-document reset (`docStateFor`) rather than a
      // second, shorter copy that omits reconMode / activeGeneTreeId /
      // geneSelection and the view — an incomplete reset could leave the
      // reconciliation state pointing at a gene tree of the previous document.
      ...docStateFor(project),
      // PM-23: loading REPLACED the document with no way back — ⌘O on the wrong
      // file destroyed the working copy with the undo stack. Keep ONE undo step
      // pointing at the outgoing document so ⌘Z right after an import restores
      // it (deep history stays reset: this is a document boundary, not an edit).
      past:
        s.project.nodes && Object.keys(s.project.nodes).length > 0
          ? [entryOf(s)]
          : [],
      future: [],
      loadCounter: s.loadCounter + 1,
      fitRequests: s.fitRequests + 1,
    }));
  },

  newProject: () =>
    // Same single reset set as `loadProject` (`docStateFor`), so a new empty
    // document can never inherit the previous one's reconciliation view through a
    // shorter hand-written list. Every UI entry point goes through
    // `openInNewTab`, so this path is rarely hit — which is exactly why it shares
    // the canonical reset rather than relying on being unused.
    set((s) => ({
      ...docStateFor(freeze(createEmptyProject(), true)),
      loadCounter: s.loadCounter + 1,
      fitRequests: s.fitRequests + 1,
    })),
});

const createUISlice: StateCreator<AppState, [], [], UISlice> = (set, get) => ({
  selection: [],
  selectedEdgeId: null,
  view: { ...IDENTITY_VIEW },
  loadCounter: 0,
  fitRequests: 0,
  fitMaxScale: 8,
  viewport: { w: 0, h: 0 },
  activeCharacterId: null,
  showTransitions: true,
  characterColorTarget: 'node',
  showEvents: true,
  showEras: false,
  eraLevel: 'both',
  stylePresetId: null,
  legendPosition: readLegendPreference(LS_LEGEND_POSITION, ['top-left', 'top-right', 'bottom-left', 'bottom-right'], 'top-left'),
  legendLayout: readLegendPreference(LS_LEGEND_LAYOUT, ['one-column', 'two-columns', 'one-row', 'two-rows'], 'one-column'),
  showCalibrationBars: false,
  focusTarget: null,
  asr: null,
  asrRunning: false,
  historyLimit: loadHistoryLimit(),
  asrOptions: DEFAULT_ASR_OPTIONS,
  exportSettings: loadExportSettings(),
  exportPresets: loadExportPresets(),
  styleClipboard: null,
  renameRequest: null,
  searchQuery: '',
  reconMode: false,
  activeGeneTreeId: null,
  geneSelection: [],
  reconSection: 'trees',
  reconEditTarget: 'recon',
  geneEditBackup: null,
  reconViewOptions: { ...DEFAULT_RECON_VIEW_OPTIONS },
  reconHoverGeneId: null,
  reconFocusTarget: null,
  reconDp: null,

  select: (id, additive = false) =>
    set((s) => {
      if (id === null) return { selection: [], selectedEdgeId: null };
      if (!additive) return { selection: [id], selectedEdgeId: null };
      const has = s.selection.includes(id);
      return {
        selection: has ? s.selection.filter((x) => x !== id) : [...s.selection, id],
        selectedEdgeId: null,
      };
    }),

  selectMany: (ids) => set({ selection: ids, selectedEdgeId: null }),

  selectEdge: (id) => set({ selectedEdgeId: id, selection: [] }),

  clearSelection: () => set({ selection: [], selectedEdgeId: null }),

  isSelected: (id) => get().selection.includes(id),

  setView: (view) => set({ view }),

  requestFit: (maxScale) =>
    // One update: the counter and the cap travel together, so a canvas effect
    // keyed on `fitRequests` always sees the cap this request asked for.
    set((s) => ({ fitMaxScale: maxScale ?? 8, fitRequests: s.fitRequests + 1 })),

  setViewport: (w, h) => set({ viewport: { w, h } }),

  zoomBy: (factor) =>
    set((s) => {
      const { view, viewport } = s;
      // Before the canvas has been measured there is no centre to zoom around;
      // the old 800×600 fallback zoomed around (400,300) of a window that may be
      // nothing like that size. Nothing to do yet is the honest answer.
      if (!(viewport.w > 0) || !(viewport.h > 0)) return {};
      const cx = viewport.w / 2;
      const cy = viewport.h / 2;
      const scale = Math.max(0.1, Math.min(8, view.scale * factor));
      const k = scale / view.scale;
      return { view: { scale, tx: cx - (cx - view.tx) * k, ty: cy - (cy - view.ty) * k } };
    }),

  setActiveCharacter: (id) => set({ activeCharacterId: id, asr: null }),

  setSearchQuery: (q) => set({ searchQuery: q }),

  setShowTransitions: (v) => set({ showTransitions: v }),

  setCharacterColorTarget: (v) => set({ characterColorTarget: v }),

  setShowEvents: (v) => set({ showEvents: v }),

  setShowEras: (v) => set({ showEras: v }),

  setEraLevel: (v) => set({ eraLevel: v }),
  setStylePresetId: (id) => set({ stylePresetId: id }),

  setLegendPosition: (v) => {
    try { localStorage.setItem(LS_LEGEND_POSITION, v); } catch { /* ignore */ }
    set({ legendPosition: v });
  },

  setLegendLayout: (v) => {
    try { localStorage.setItem(LS_LEGEND_LAYOUT, v); } catch { /* ignore */ }
    set({ legendLayout: v });
  },

  setShowCalibrationBars: (v) => set({ showCalibrationBars: v }),

  setExportSettings: (patch) =>
    set((s) => {
      const exportSettings = { ...s.exportSettings, ...patch };
      persistExportSettings(exportSettings);
      return { exportSettings };
    }),

  saveExportPreset: (name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    set((s) => {
      const settings = { ...s.exportSettings };
      persistExportSettings(settings);
      const existing = s.exportPresets.find((p) => p.name === trimmed);
      const preset: ExportPreset = {
        id: existing?.id ?? `preset_${Date.now().toString(36)}`,
        name: trimmed,
        settings,
      };
      const exportPresets = existing
        ? s.exportPresets.map((p) => (p.id === existing.id ? preset : p))
        : [...s.exportPresets, preset];
      persistExportPresets(exportPresets);
      return { exportPresets };
    });
  },

  applyExportPreset: (id) =>
    set((s) => {
      const preset = s.exportPresets.find((p) => p.id === id);
      if (!preset) return {};
      const exportSettings = { ...DEFAULT_EXPORT_SETTINGS, ...preset.settings };
      persistExportSettings(exportSettings);
      return { exportSettings };
    }),

  deleteExportPreset: (id) =>
    set((s) => {
      const exportPresets = s.exportPresets.filter((p) => p.id !== id);
      persistExportPresets(exportPresets);
      return { exportPresets };
    }),

  copyStyle: (style) => set({ styleClipboard: style }),
  clearStyleClipboard: () => set({ styleClipboard: null }),

  focusNode: (id) =>
    set((s) => ({ focusTarget: { id, seq: (s.focusTarget?.seq ?? 0) + 1 } })),

  requestRename: (id) =>
    set((s) => ({ renameRequest: { id, seq: (s.renameRequest?.seq ?? 0) + 1 } })),

  runAsr: (force = false) => {
    const s = get();
    const c = s.project.characters.find((x) => x.id === s.activeCharacterId);
    if (!c || c.type !== 'discrete') {
      // G-P10: the palette command used to return silently here, so a user on
      // a continuous character (or with no active character) got neither a
      // result nor a reason. Say which precondition failed; "select one" and
      // "this one is not discrete" are different problems.
      notify.info(
        !c
          ? tr(
              '请先选择一个已赋值的离散性状，再执行 Mk 祖先状态重建',
              'Select an assigned discrete character before running Mk ancestral-state reconstruction',
            )
          : tr(
              `当前性状「${c.name}」不是离散型，无法执行 Mk 祖先状态重建`,
              `The active character "${c.name}" is not discrete, so Mk ancestral-state reconstruction cannot run`,
            ),
      );
      return;
    }
    if (s.asrRunning) return; // one fit at a time; the buttons are disabled anyway
    // Mark busy and yield one frame FIRST: the ML fit is a synchronous
    // ≈350-pruning pass on the main thread, and without this handoff the
    // "running" state could never paint (the buttons would stay enabled and
    // re-entrant clicks would queue more fits). The DTL solver already runs in
    // a worker; ASR gets the same visible liveness until it moves there too.
    set({ asrRunning: true });
    setTimeout(() => {
      try {
        const live = get();
        const opts: AsrOptions = force
          ? { ...live.asrOptions, maxMissingBranchFraction: 1 }
          : live.asrOptions;
        const result = reconstructMk(live.project, c, opts);
        if (!result) {
          // A null result means "this Mk model is not implemented here", and
          // must never be left to read as "the data supports no reconstruction".
          notify.error(
            tr(
              `Mk 模型「${live.asrOptions.model}」尚未实现：本软件只做等速率（ER）重建，因此不显示结果`,
              `The Mk model "${live.asrOptions.model}" is not implemented: this software reconstructs only equal rates (ER), so no result is shown`,
            ),
          );
          return;
        }
        if (result.probs.size === 0) {
          // A guard refused the run (missing branch lengths, too few usable
          // observations, a flat rate profile). Every refusal carries its own
          // reason and what to do next — surface it, never a silent no-op.
          for (const w of result.warnings) notify.error(w.message);
          return;
        }
        for (const w of result.warnings) notify.info(w.message);
        set({ asr: result });
        // G-P10: a successful fit used to be invisible too — the palette command
        // closed and nothing announced that the reconstruction exists. Summarise
        // what landed so the command has an observable result.
        notify.success(
          tr(
            `Mk 祖先状态重建完成：${result.probs.size} 个节点已有后验概率`,
            `Mk ancestral-state reconstruction complete: ${result.probs.size} node${result.probs.size === 1 ? '' : 's'} with posteriors`,
          ),
        );
      } finally {
        set({ asrRunning: false });
      }
    }, 0);
  },

  clearAsr: () => set({ asr: null }),

  setAsrOptions: (opts) =>
    set((s) => {
      const asrOptions = { ...s.asrOptions, ...opts };
      let asr = s.asr;
      // The threshold is presentation-only, so it must never demand a re-run:
      // re-derive the display set from the STORED posterior the moment the
      // slider moves (M9 — the old code only merged the option, so the canvas
      // stayed frozen until the next run, contradicting the dialog's own hint).
      if (asr && typeof opts.threshold === 'number' && opts.threshold !== asr.threshold && asr.probs.size > 0) {
        const asrCurrent = asr;
        const c = s.project.characters.find((x) => x.id === asrCurrent.characterId);
        if (c) {
          const stateIds = c.states.map((st) => st.id);
          const display = new Map<NodeId, AsrDisplayNode>();
          for (const [id, p] of asrCurrent.probs) display.set(id, applyDisplayThreshold(p, stateIds, opts.threshold));
          asr = { ...asrCurrent, threshold: opts.threshold, display };
        }
      }
      return { asrOptions, asr };
    }),

  setHistoryLimit: (n) => {
    const historyLimit = normalizeHistoryLimit(n);
    persistHistoryLimit(historyLimit);
    set({ historyLimit });
  },

  resetHistoryLimit: () => {
    try { localStorage.removeItem(LS_HISTORY_LIMIT); } catch { /* ignore */ }
    set({ historyLimit: HISTORY_LIMIT });
  },

  setReconMode: (v) => {
    // Leaving the workspace from 「基因树编辑」 must write the gene doc back
    // before the mode flag drops, and the next visit starts on the
    // coordination canvas (the mapping surface).
    if (!v && get().geneEditBackup) get().exitGeneDocEdit();
    set({ reconMode: v, ...(!v ? { reconEditTarget: 'recon' as ReconEditTarget } : {}) });
  },

  setActiveGeneTree: (id) => set({ activeGeneTreeId: id, geneSelection: [] }),

  selectGeneNode: (id, additive = false) =>
    set((s) => {
      if (id === null) return { geneSelection: [] };
      if (!additive) return { geneSelection: [id] };
      const has = s.geneSelection.includes(id);
      return {
        geneSelection: has ? s.geneSelection.filter((x) => x !== id) : [...s.geneSelection, id],
      };
    }),

  clearGeneSelection: () => set({ geneSelection: [] }),

  setReconSection: (section) => set({ reconSection: section }),

  setReconEditTarget: (t) => {
    const s = get();
    if (s.reconEditTarget === t) return;
    // The gene edit surface is a real document swap: leave it before anything
    // else renders, enter it when the mode demands.
    if (s.reconEditTarget === 'gene' && t !== 'gene') get().exitGeneDocEdit();
    if (t === 'gene' && s.reconEditTarget !== 'gene') get().enterGeneDocEdit();
    // 用户反馈: the canvas layout is no longer a free toggle — 「协调映射编辑」
    // IS the side-by-side canvas and 「协调嵌套预览」 IS the embedded canvas,
    // so the layout mode follows the edit target.
    set({
      reconEditTarget: t,
      reconViewOptions: {
        ...s.reconViewOptions,
        layoutMode: t === 'embedded' ? 'embedded' : 'side-by-side',
      },
    });
  },

  enterGeneDocEdit: () =>
    set((s) => {
      if (s.geneEditBackup) return {};
      const entry = s.project.geneTrees?.find((g) => g.id === s.activeGeneTreeId);
      if (!entry) return {};
      return {
        geneEditBackup: {
          project: s.project,
          geneId: entry.id,
          activeGeneTreeId: s.activeGeneTreeId,
          geneSelection: s.geneSelection,
          past: s.past,
          future: s.future,
          view: s.view,
          selection: s.selection,
          selectedEdgeId: s.selectedEdgeId,
          savedProject: s.savedProject,
          lastSavedRevision: s.lastSavedRevision,
          savedInMode: false,
        },
        // The gene doc becomes the editable document. The species undo history
        // is parked on the backup and the gene doc starts a FRESH stack, so a
        // gene-mode ⌘Z can never resurrect a species snapshot (or vice versa).
        project: entry.doc,
        past: [],
        future: [],
        selection: [],
        selectedEdgeId: null,
        savedProject: null,
      };
    }),

  exitGeneDocEdit: () =>
    set((s) => {
      const b = s.geneEditBackup;
      if (!b) return {};
      const originalDoc = b.project.geneTrees?.find((x) => x.id === b.geneId)?.doc;
      // Identity tells whether the mode actually edited anything: with zero
      // net edits the live project is still the very doc object we swapped in.
      const changed = originalDoc !== undefined && s.project !== originalDoc;
      const restored = changed
        ? produce(b.project, (d) => {
            const g = d.geneTrees?.find((x) => x.id === b.geneId);
            if (g) g.doc = s.project;
          })
        : b.project;
      const pointers = reconciledGenePointers(restored, b.activeGeneTreeId, b.geneSelection);
      return {
        project: restored,
        geneEditBackup: null,
        past: b.past,
        future: b.future,
        view: b.view,
        selection: pruneSelection(restored, b.selection),
        selectedEdgeId: b.selectedEdgeId && restored.nodes[b.selectedEdgeId] ? b.selectedEdgeId : null,
        activeGeneTreeId: pointers.activeGeneTreeId,
        geneSelection: pointers.geneSelection,
        savedProject: b.savedInMode ? restored : b.savedProject,
        lastSavedRevision: b.savedInMode
          ? s.revision + (changed ? 1 : 0)
          : b.lastSavedRevision,
        ...(changed
          ? { revision: s.revision + 1, modifiedAt: new Date().toISOString() }
          : {}),
        focusTarget: null,
        renameRequest: null,
      };
    }),

  setReconViewOptions: (patch) =>
    set((s) => ({ reconViewOptions: { ...s.reconViewOptions, ...patch } })),

  setReconHoverGene: (id) =>
    set((s) => (s.reconHoverGeneId === id ? {} : { reconHoverGeneId: id })),

  focusGeneNode: (id) =>
    set((s) => ({ reconFocusTarget: { id, seq: (s.reconFocusTarget?.seq ?? 0) + 1 } })),

  setReconDp: (v) => set({ reconDp: v }),

  enterReconWorkspace: () =>
    set((s) => {
      // Pick the first surviving tree when the pointer is stale — the toolbar
      // and palette both funnel here, so "enter" is always possible; with no
      // gene tree at all the workspace shows its empty state (never a dead end).
      // §9.2 default: the rail opens on 场景 (scenario) when there is content to
      // work with, and on 树库 (trees) for the empty state, whose primary
      // actions (build / copy / import / load sample) live there.
      const trees = s.project.geneTrees ?? [];
      const ok = s.activeGeneTreeId && trees.some((g) => g.id === s.activeGeneTreeId);
      const hasContent = ok || trees.length > 0;
      return {
        reconMode: true,
        activeGeneTreeId: ok ? s.activeGeneTreeId : (trees[0]?.id ?? null),
        geneSelection: ok ? s.geneSelection : [],
        reconSection: hasContent ? 'scenario' : 'trees',
      };
    }),

  exitReconWorkspace: () => set({ reconMode: false }),
});

const createTabsSlice: StateCreator<AppState, [], [], TabsSlice> = (set, get) => ({
  tabs: [INITIAL_TAB_ID],
  activeTabId: INITIAL_TAB_ID,
  tabStore: {},

  newTab: () => {
    // A tab switch parks `project` in the tab store — the swapped gene doc
    // must be merged back FIRST, or the species tree would be replaced by its
    // own gene tree in the snapshot.
    get().exitGeneDocEdit();
    set((s) => {
      const id = newTabId();
      // P-01: one predictable naming scheme for "+ New tab" / File ▸ New tab.
      // The base follows the UI language (the old hard-coded 'Untitled' showed
      // English in a Chinese UI) and each additional blank tab gets a suffix,
      // so two empty tabs are never indistinguishable.
      const base = S.tabs.untitled;
      const used = new Set([
        s.project.name,
        ...Object.values(s.tabStore).map((snap) => snap.project.name),
      ]);
      let name = base;
      for (let n = 2; used.has(name); n += 1) name = `${base} ${n}`;
      return {
        tabStore: { ...s.tabStore, [s.activeTabId]: captureTab(s) },
        tabs: [...s.tabs, id],
        activeTabId: id,
        ...docStateFor(createEmptyProject(name)),
        loadCounter: s.loadCounter + 1,
        fitRequests: s.fitRequests + 1,
      };
    });
  },

  openInNewTab: (project) => {
    get().exitGeneDocEdit();
    set((s) => {
      const id = newTabId();
      return {
        tabStore: { ...s.tabStore, [s.activeTabId]: captureTab(s) },
        tabs: [...s.tabs, id],
        activeTabId: id,
        ...docStateFor(project),
        loadCounter: s.loadCounter + 1,
        fitRequests: s.fitRequests + 1,
      };
    });
  },

  switchTab: (id) => {
    get().exitGeneDocEdit();
    set((s) => {
      if (id === s.activeTabId) return {};
      const snap = s.tabStore[id];
      if (!snap) return {};
      const tabStore = { ...s.tabStore, [s.activeTabId]: captureTab(s) };
      delete tabStore[id];
      // Preserve the tab's saved view (no auto-fit); the layout recomputes from
      // the swapped-in project reference. `loadCounter` deliberately does NOT
      // change here: TreeCanvas treats any bump as "new document, fit the whole
      // tree", which threw away the restored zoom/pan on every tab switch.
      return { tabStore, activeTabId: id, ...restoreState(snap, s.reconViewOptions) };
    });
    if (get().reconEditTarget === 'gene') get().enterGeneDocEdit();
  },

  closeTab: (id) => {
    get().exitGeneDocEdit();
    set((s) => {
      if (s.tabs.length <= 1) return {};
      const idx = s.tabs.indexOf(id);
      if (idx < 0) return {};
      const tabs = s.tabs.filter((t) => t !== id);
      if (id !== s.activeTabId) {
        const tabStore = { ...s.tabStore };
        delete tabStore[id];
        return { tabs, tabStore };
      }
      // Closing the active tab: activate a neighbour and discard this document.
      const neighbourId = tabs[Math.min(idx, tabs.length - 1)];
      const snap = s.tabStore[neighbourId];
      const tabStore = { ...s.tabStore };
      delete tabStore[neighbourId];
      return {
        tabs,
        tabStore,
        activeTabId: neighbourId,
        ...(snap ? restoreState(snap, s.reconViewOptions) : {}),
        loadCounter: s.loadCounter + 1,
      };
    });
    if (get().reconEditTarget === 'gene') get().enterGeneDocEdit();
  },

  loadWorkspace: (projects, activeIndex, tabStates) => {
    get().exitGeneDocEdit();
    set((s) => {
      if (!projects.length) return {};
      const clamped = Math.max(0, Math.min(projects.length - 1, activeIndex));
      const ids = projects.map(() => newTabId());
      const tabStore: Record<string, TabSnapshot> = {};
      projects.forEach((p, i) => {
        if (i !== clamped) tabStore[ids[i]] = snapshotFor(p, tabStates?.[i]);
      });
      return {
        tabs: ids,
        activeTabId: ids[clamped],
        tabStore,
        ...docStateFor(projects[clamped], tabStates?.[clamped]),
        loadCounter: s.loadCounter + 1,
        fitRequests: s.fitRequests + 1,
      };
    });
    if (get().reconEditTarget === 'gene') get().enterGeneDocEdit();
  },

  markTabSaved: (tabId, expected, adopt) => {
    let saved = false;
    set((s) => {
      if (!s.tabs.includes(tabId)) return {};
      const stamp = (project: Project): Project => produce(project, (d) => {
        const now = new Date().toISOString();
        d.savedAt = now;
        d.modifiedAt = now;
        if (adopt?.sourcePath) d.sourcePath = adopt.sourcePath;
      });
      if (tabId === s.activeTabId) {
        if (expected && (s.revision !== expected.revision || s.project !== expected.project)) return {};
        // Preserve the gene-edit contract: the merged document was written, so
        // leaving that mode restores a clean species tab without an undo step.
        if (s.geneEditBackup) {
          const project = stamp(s.project);
          saved = true;
          return {
            project,
            modifiedAt: project.modifiedAt,
            geneEditBackup: { ...s.geneEditBackup, savedInMode: true },
          };
        }
        const project = stamp(s.project);
        saved = true;
        return {
          project,
          modifiedAt: project.modifiedAt,
          lastSavedRevision: expected?.revision ?? s.revision,
          savedProject: project,
        };
      }
      const snap = s.tabStore[tabId];
      if (!snap) return {};
      if (expected && (snap.revision !== expected.revision || snap.project !== expected.project)) return {};
      const project = stamp(snap.project);
      saved = true;
      return {
        tabStore: {
          ...s.tabStore,
          [tabId]: {
            ...snap,
            project,
            lastSavedRevision: expected?.revision ?? snap.revision,
            savedProject: project,
          },
        },
      };
    });
    return saved;
  },

  relocalizeSamples: () =>
    set((s) => {
      const isPristine = (past: HistoryEntry[], future: HistoryEntry[]) =>
        past.length === 0 && future.length === 0;
      const rebuild = (project: Project, pristine: boolean): Project | null => {
        if (!project.sampleId || !pristine) return null;
        const entry = SAMPLE_PROJECTS.find((d) => d.id === project.sampleId);
        return entry ? entry.build() : null;
      };

      const activeFresh = rebuild(s.project, isPristine(s.past, s.future));
      let tabsTouched = false;
      const tabStore: Record<string, TabSnapshot> = {};
      for (const [id, snap] of Object.entries(s.tabStore)) {
        const fresh = rebuild(snap.project, isPristine(snap.past, snap.future));
        tabStore[id] = fresh
          ? {
              ...snap,
              project: freeze(fresh, true),
              activeCharacterId: fresh.characters[0]?.id ?? null,
              activeGeneTreeId: fresh.geneTrees?.[0]?.id ?? null,
              geneSelection: [],
            }
          : snap;
        if (fresh) tabsTouched = true;
      }
      if (!activeFresh && !tabsTouched) return {};

      // Keep the user's canvas view; only the document content swaps.
      return {
        tabStore,
        ...(activeFresh
          ? {
              project: freeze(activeFresh, true),
              past: [] as HistoryEntry[],
              future: [] as HistoryEntry[],
              // The rebuild IS the (unsaved but pristine) document: leaving
              // `savedProject` pointing at the replaced object made the first
              // drag CANCEL mark the tab dirty — `cancelInteraction` compares
              // the interaction base against `savedProject` to decide whether
              // the reverted document is still the clean one (same rule undo
              // applies). Same semantics as `docStateFor` (revision 0/0).
              savedProject: freeze(activeFresh, true),
              selection: [] as NodeId[],
              selectedEdgeId: null as EdgeId | null,
              activeCharacterId: activeFresh.characters[0]?.id ?? null,
              activeGeneTreeId: activeFresh.geneTrees?.[0]?.id ?? null,
              geneSelection: [] as NodeId[],
            }
          : {}),
      };
    }),
});

export const useStore = create<AppState>()((set, get, api) => {
  const doc = createDocumentSlice(set, get, api);
  const ui = createUISlice(set, get, api);
  const tabs = createTabsSlice(set, get, api);
  return {
    ...doc,
    ...ui,
    ...tabs,
    // Colour by the first character of the initial document, if any.
    activeCharacterId: doc.project.characters[0]?.id ?? null,
  };
});
