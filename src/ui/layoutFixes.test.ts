// @vitest-environment jsdom
// Guards for the 2026-11 layout requests:
//  1. four recon empty-state actions in a 2x2 grid, no "back to standard" there
//  2. "add children" sits to the right of the standard/recon switch
//  3. reconciliation is gone from the standard (and narrow) navigation rail
//  4. the tab bar reserves the traffic-light gutter only on macOS Tauri
//
// Everything a user can observe is asserted on the RENDERED tree (jsdom) or on
// the value a function returns. The three reshaped grid rules stay stylesheet
// contracts: jsdom has no layout engine, so a painted grid cannot be measured.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { EN_STRINGS, S, ZH_STRINGS, setLanguage } from './strings';
import { SHORTCUT_GROUPS } from './ShortcutsDialog';
import { ReconciliationView } from '../canvas/ReconciliationView';
import { ReconPanel } from './ReconPanel';
import { LayoutPanel } from './LayoutPanel';
import { Dropdown } from './Dropdown';
import { Toolbar, HeaderActions } from './Toolbar';
import { StandardWorkspace } from './StandardWorkspace';
import { App } from '../App';
import { SAMPLE_PROJECTS, createEmptyProject } from '../model/sampleTree';
import { parseNewick } from '../io/newick';
import { makeGeneTreeEntry } from '../model/geneTrees';
import { mapTipsByLabel, suggestLcaScenario } from '../model/reconciliation';
import { useStore } from '../model/store';
import type { Project } from '../model/types';

const css = readFileSync('src/styles/app.css', 'utf8');

// Tauri detection is the only thing the gutter contract needs from the shell;
// the desktop glue itself has no meaning in jsdom.
vi.mock('../io/native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../io/native')>();
  return { ...actual, isTauri: () => true, getAppInfo: async () => null };
});
vi.mock('../io/desktopShell', () => ({
  initDesktopShell: () => () => undefined,
  requestWindowClose: vi.fn(),
}));
vi.mock('./MenuBar', () => ({ MenuBar: () => null }));
vi.mock('./FirstRunTour', () => ({ FirstRunTour: () => null }));
vi.mock('./NarrowScreenHint', () => ({ NarrowScreenHint: () => null }));
vi.mock('./Toaster', () => ({ Toaster: () => null }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};

// jsdom has no layout engine: give every element the pane host's real
// dimensions so the ResizeObserver-driven measurement sees a usable box.
Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 });
Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 });

let host: HTMLDivElement | null = null;
let root: Root | null = null;

const s = () => useStore.getState();

function cleanup(): void {
  const mounted = root;
  const box = host;
  root = null;
  host = null;
  if (mounted) act(() => mounted.unmount());
  box?.remove();
}

function mount(element: unknown, props?: Record<string, unknown>): HTMLElement {
  cleanup();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(element as never, props as never)));
  return host;
}

const click = (el: Element | null): void => {
  expect(el).not.toBeNull();
  act(() => (el as HTMLElement).click());
};

const byText = (box: HTMLElement, selector: string, text: string): HTMLElement | undefined =>
  Array.from(box.querySelectorAll<HTMLElement>(selector)).find(
    (el) => (el.textContent ?? '').trim() === text,
  );

/** A species tree with an embedded gene tree built from the same tip labels. */
function reconciledProject(): { project: Project; geneId: string } {
  const species = parseNewick('((A:1,B:1)X:1,(C:1,D:1)Y:1)Root;', 'species');
  const geneDoc = parseNewick('((A:1,B:1)X:1,(C:1,D:1)Y:1)Root;', 'gene');
  const entry = makeGeneTreeEntry(geneDoc, 'g1');
  entry.assumptions = suggestLcaScenario(
    species,
    geneDoc,
    mapTipsByLabel(species, geneDoc).mappings,
    entry.assumptions,
  );
  species.geneTrees = [entry];
  return { project: species, geneId: entry.id };
}

beforeEach(() => {
  localStorage.clear();
  setLanguage('zh');
  setDefaultUserAgent();
});

afterEach(() => {
  cleanup();
  act(() => useStore.setState(useStore.getInitialState(), true));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  setDefaultUserAgent();
});

function setDefaultUserAgent(): void {
  Object.defineProperty(window.navigator, 'userAgent', {
    configurable: true,
    get: () => 'Mozilla/5.0 (X11; Linux x86_64) jsdom',
  });
}

describe('requested layout fixes', () => {
  it('keeps the recon empty state to a single status line, with creation actions in the panel', () => {
    // M9 (2026-11-15 review) put ALL FOUR creation paths on the empty stage;
    // 2026-11-16 用户反馈 replaced them with TWO entries — 新建协调视图 (seeds
    // the reconciliation from the species tree) and 导入协调视图 (opens a saved
    // project). The stage still must not offer an exit (leaving lives in the
    // header switch).
    const project = parseNewick('((A:1,B:1)X:1,(C:1,D:1)Y:1)Root;', 'species');
    act(() => s().loadProject(project));
    const onCopySpeciesTree = vi.fn();
    const box = mount(ReconciliationView, { onCopySpeciesTree });

    const stage = box.querySelector<HTMLElement>('.recon-empty-stage')!;
    expect(stage).not.toBeNull();
    expect(stage.querySelector('.recon-empty-note')!.textContent).toBe(S.recon.emptyReconTitle);

    const actions = Array.from(stage.querySelectorAll<HTMLButtonElement>('.recon-empty-actions button'));
    expect(actions.map((b) => b.textContent)).toEqual([S.recon.newReconView, S.recon.importReconView]);
    // Clicking the primary entry seeds the reconciliation (App owns that work).
    click(actions[0]);
    expect(onCopySpeciesTree).toHaveBeenCalledTimes(1);

    // The retired four entries and the out-of-stage exit are gone.
    for (const retired of ['构建基因树', '构建物种树', '导入物种树', '导入基因树']) {
      expect(stage.textContent ?? '', retired).not.toContain(retired);
    }
    expect(stage.textContent ?? '').not.toContain(S.recon.exitView);

    // Wordmark + exactly ONE reconciliation sample card.
    expect(stage.querySelector('.empty-wordmark')!.textContent).toBe(S.app.name);
    const cards = Array.from(stage.querySelectorAll<HTMLButtonElement>('.sample-card'));
    expect(cards).toHaveLength(1);
    const reconFamily = SAMPLE_PROJECTS.find((d) => d.id === 'recon-family')!;
    expect(cards[0].textContent).toBe(reconFamily.label);
    expect(stage.querySelector('.sample-card-grid')!.className).toContain('single');

    // The stage's own layout (status line above a 2-up action grid) is a paint
    // -time contract: jsdom measures nothing, so the rule stays in the sheet.
    expect(css).toMatch(/\.recon-empty-note\s*\{/);
    expect(css).toMatch(/\.recon-empty-actions\s*\{/);
    expect(css).toMatch(/grid-template-columns: 1fr 1fr/);
  });

  it('keeps the editing toolbar free of the view-mode switch (it lives in HeaderActions)', () => {
    // 2026-11-15: the 标准/协调 switch is a document-level mode change, so it
    // moved out of the editing row into HeaderActions, ahead of Save project.
    act(() => s().loadProject(parseNewick('((A:1,B:1)X:1,(C:1,D:1)Y:1)Root;', 'toolbar')));
    const box = mount('div', {});
    act(() =>
      root!.render(
        createElement(
          'div',
          null,
          createElement(Toolbar, { onAddChildrenDialog: () => undefined }),
          createElement(HeaderActions),
        ),
      ),
    );

    const toolbar = box.querySelector<HTMLElement>('.toolbar')!;
    const actions = box.querySelector<HTMLElement>('.header-actions')!;
    expect(toolbar.querySelector('[role="tablist"]')).toBeNull();

    // The switch renders in the document-level row, before the Save button.
    const segment = actions.querySelector('[role="tablist"]');
    expect(segment).not.toBeNull();
    expect(
      Array.from(segment!.querySelectorAll('button')).map((b) => b.textContent),
    ).toEqual([S.recon.viewStandard, S.recon.viewRecon]);
    const save = actions.querySelector('.header-save')!;
    expect(
      segment!.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // The editing row keeps undo/redo first and add-children after.
    const buttons = Array.from(toolbar.querySelectorAll('button'));
    const undoAt = buttons.findIndex((b) => b.getAttribute('aria-label') === S.menu.undo);
    const addAt = buttons.findIndex((b) => b.getAttribute('title') === S.toolbar.addMultiTitle);
    expect(undoAt).toBe(0);
    expect(addAt).toBeGreaterThan(undoAt);

    // …and it disappears on a blank document.
    act(() => s().loadProject(createEmptyProject('blank')));
    expect(toolbar.querySelector(`[title="${S.toolbar.addMultiTitle}"]`)).toBeNull();
  });

  it('hides "add children" in reconciliation mode and on a blank document', () => {
    act(() => s().loadProject(parseNewick('((A:1,B:1)X:1,C:1)Root;', 'modes')));
    const box = mount(Toolbar, { onAddChildrenDialog: () => undefined });
    const addButton = () => box.querySelector(`[title="${S.toolbar.addMultiTitle}"]`);
    expect(addButton()).not.toBeNull();

    act(() => s().enterReconWorkspace());
    expect(s().reconMode).toBe(true);
    expect(addButton()).toBeNull();

    act(() => {
      s().setReconMode(false);
      s().loadProject(createEmptyProject('empty'));
    });
    expect(addButton()).toBeNull();
  });

  it('removes reconciliation and the module rail from the standard workspace', () => {
    // 用户反馈: the rail collapsed into ONE plain merged left panel (时间 + 样式).
    // A standard-workspace render must therefore expose no rail / bottom tab bar
    // and no reconciliation navigation entry.
    vi.stubGlobal('innerWidth', 1600);
    const project = parseNewick('((A:1,B:1)X:1,(C:1,D:1)Y:1)Root;', 'standard');
    act(() => s().loadProject(project));
    const box = mount(StandardWorkspace, {
      panelsHidden: false,
      onShowPanels: () => undefined,
      onAddChildrenDialog: () => undefined,
    });

    const left = box.querySelector<HTMLElement>('.panel-left')!;
    expect(left).not.toBeNull();
    expect(left.textContent).toContain(S.nav.style);
    expect(left.textContent).toContain(S.layoutPanel.timeSection);
    expect(left.textContent).not.toContain(S.nav.recon);
    expect(
      Array.from(box.querySelectorAll('*')).filter((el) =>
        /navigation-rail|bottom-tab/.test(el.getAttribute('class') ?? ''),
      ),
    ).toHaveLength(0);
  });

  it('updates module counts and shortcuts after the rail collapsed to one module', () => {
    expect(ZH_STRINGS.tour.step3Desc).toContain('合并面板');
    expect(ZH_STRINGS.tour.step3Desc).not.toContain('五个模块');
    expect(EN_STRINGS.tour.step3Desc).toContain('merged panel');
    expect(EN_STRINGS.tour.step3Desc).not.toContain('Five modules');
    const rows = SHORTCUT_GROUPS().flatMap((group) => group.rows);
    expect(rows.some((row) => row.keys === '⌘1')).toBe(true);
    expect(rows.some((row) => row.keys === '⌘1 … ⌘5')).toBe(false);
  });

  it('navigates the ONE remaining module on the narrow layout', () => {
    // The tour used to name a module id per rail entry; with a single panel the
    // event must still reveal it. At a narrow width the left panel is an overlay
    // that starts closed, so a tour step has to open it.
    vi.stubGlobal('innerWidth', 480);
    act(() => s().loadProject(parseNewick('((A:1,B:1)X:1,C:1)Root;', 'tour')));
    const box = mount(StandardWorkspace, {
      panelsHidden: false,
      onShowPanels: () => undefined,
      onAddChildrenDialog: () => undefined,
    });
    const left = () => box.querySelector<HTMLElement>('.panel-left')!;
    expect(left().style.display).toBe('none');

    act(() => {
      window.dispatchEvent(new CustomEvent('cladeforge:tour-navigate', { detail: 'edit' }));
    });
    expect(left().style.display).not.toBe('none');
  });

  it('only reserves the tab-bar traffic-light gutter on macOS Tauri', () => {
    // Only the macOS desktop shell overlays the traffic lights on the webview;
    // any other platform must not reserve the 80 px gutter.
    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      get: () => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Tauri',
    });
    const mac = mount(App);
    expect(mac.querySelector('.app')!.className).toContain('macos-titlebar');

    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      get: () => 'Mozilla/5.0 (X11; Linux x86_64) Tauri',
    });
    const linux = mount(App);
    expect(linux.querySelector('.app')!.className).not.toContain('macos-titlebar');

    // The gutter itself is a stylesheet rule: the default tab bar reserves none,
    // and only the macOS-Tauri class adds the 80 px.
    const defaultTabbar = /\.tabbar\s*\{[^}]*\}/s.exec(css)?.[0] ?? '';
    expect(defaultTabbar).not.toContain('80px');
    expect(css).toMatch(/\.app\.macos-titlebar \.tabbar\s*\{[^}]*padding-left:\s*80px/s);
  });

  it('faces the reconciliation trees towards each other with straight mapping lines', () => {
    // 用户反馈 (2026-11-16): the panes keep the document's own layout type
    // (phylogram / time-calibrated) and only the orientation is forced, so the
    // coordination canvas draws the same tree the standard editor shows.
    const { project, geneId } = reconciledProject();
    act(() => {
      s().loadProject(project);
      s().setActiveGeneTree(geneId);
      s().setReconViewOptions({ layoutMode: 'side-by-side' });
    });
    const box = mount(ReconciliationView);

    /** label → x of every rendered node inside one pane. */
    const panePositions = (side: 'species' | 'gene'): Record<string, number> => {
      const out: Record<string, number> = {};
      for (const node of box.querySelectorAll<SVGGElement>(
        `.recon-pane--${side} [data-node-id]`,
      )) {
        const label = (node.getAttribute('aria-label') ?? '').split(' ').pop() ?? '';
        const circle = node.querySelector('circle');
        if (label && circle) out[label] = Number(circle.getAttribute('cx'));
      }
      return out;
    };

    // Species pane reads left→right (root at the left), the gene pane is
    // mirrored so the two trees face each other across the bridge.
    const species = panePositions('species');
    const gene = panePositions('gene');
    expect(species.Root).toBeLessThan(species.X);
    expect(species.X).toBeLessThan(species.A);
    expect(gene.Root).toBeGreaterThan(gene.X);
    expect(gene.X).toBeGreaterThan(gene.A);

    // Every mapping line is a straight segment (no curve command).
    const lines = Array.from(box.querySelectorAll('path.recon-map-line'));
    expect(lines.length).toBeGreaterThan(0);
    for (const path of lines) {
      expect(path.getAttribute('d')).toMatch(/^M [-\d.e]+ [-\d.e]+ L [-\d.e]+ [-\d.e]+$/);
    }
  });

  it('slims the reconciliation left panel to 视图 + 节点映射', () => {
    // 用户反馈 (2026-11-16): the single panel carries exactly two sections —
    // 视图 on top, 节点映射 below; the tree-management action stacks, the
    // costs block and the assumption search box are gone.
    const { project, geneId } = reconciledProject();
    act(() => {
      s().loadProject(project);
      s().setActiveGeneTree(geneId);
    });
    const box = mount(ReconPanel);

    const sections = Array.from(box.querySelectorAll<HTMLButtonElement>('button.section-toggle'));
    expect(sections.map((b) => b.textContent?.trim())).toEqual([
      S.recon.railView,
      S.recon.nodeMapping,
    ]);
    expect(box.querySelector('.recon-action-stack')).toBeNull();
    expect(box.querySelector('.recon-cost-numbers')).toBeNull();
    expect(box.querySelector('input[placeholder*="假设"]')).toBeNull();
  });

  it('keeps dropdown menus inside the viewport with internal scrolling', () => {
    const box = mount(Dropdown, {
      label: '文件',
      items: [{ label: 'one', onClick: () => undefined }],
    });
    click(box.querySelector('.dropdown > button'));
    const panel = document.querySelector<HTMLElement>('.dropdown-panel');
    expect(panel).not.toBeNull();
    expect(panel!.style.maxHeight).not.toBe('');
    expect(panel!.style.overflowY).toBe('auto');
    // The panel never starts above the viewport edge.
    expect(Number.parseFloat(panel!.style.top)).toBeGreaterThanOrEqual(0);
    expect(Number.parseFloat(panel!.style.maxHeight)).toBeGreaterThan(0);
    cleanup();
  });

  it('gates the font-size row on a node selection (D-P7)', () => {
    // The 字号 row edits the SELECTED node, so with nothing selected it must
    // not look fully active: subscribe to the store selection, disable the
    // whole SliderNumberField, and say what is missing. The other rows edit
    // document DEFAULTS and stay enabled.
    act(() => s().loadProject(parseNewick('((A:1,B:1)X:1,C:1)Root;', 'fonts')));
    const box = mount(LayoutPanel);
    click(byText(box, 'button.section-toggle', S.layoutPanel.fontSection) ?? null);

    const sizeInput = box.querySelector<HTMLInputElement>(
      `input[type="number"][aria-label="${S.layoutPanel.fontSize}"]`,
    )!;
    expect(sizeInput).not.toBeNull();
    expect(sizeInput.disabled).toBe(true);
    expect(box.textContent).toContain('请先选中一个节点');

    const tip = Object.values(s().project.nodes).find((n) => n.childrenIds.length === 0)!;
    act(() => s().select(tip.id));
    expect(
      box.querySelector<HTMLInputElement>(
        `input[type="number"][aria-label="${S.layoutPanel.fontSize}"]`,
      )!.disabled,
    ).toBe(false);
    expect(box.textContent).not.toContain('请先选中一个节点');
  });
});
