// @vitest-environment jsdom
// Regression contracts for the three GUI test reports
// (软件实际测试-CladeForge-A/B/C). Each finding is rechecked through the
// behaviour that produced it — a rendered dialog, the store, a toast or a
// parser result — instead of through the shape of the source text. The few
// remaining stylesheet assertions are layout/stacking rules jsdom cannot
// compute (no layout engine, no cascade of custom properties).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ZH_STRINGS, EN_STRINGS, S, setLanguage } from './strings';
import { AddChildrenDialog } from './AddChildrenDialog';
import { PropertiesPanel } from './PropertiesPanel';
import { ExportSettingsDialog } from './ExportSettingsDialog';
import { CanvasControls } from './CanvasControls';
import { TreeCanvas } from '../canvas/TreeCanvas';
import { App } from '../App';
import { useStore } from '../model/store';
import { useToasts, notify } from './toast';
import { openSample } from './sampleOpener';
import { SAMPLE_PROJECTS, createEmptyProject, createSampleProject } from '../model/sampleTree';
import { parseNewick } from '../io/newick';
import { actionImportTable } from '../io/fileActions';
import { documentHasTree } from './documentContent';
import type { Project } from '../model/types';

const css = readFileSync('src/styles/app.css', 'utf8');

/** The file picker is the only thing stubbed: every assertion below is about
 *  what the app does with the picked file. */
const mocks = vi.hoisted(() => ({
  openText: vi.fn(async (): Promise<{ name: string; text: string } | null> => null),
}));
vi.mock('../io/fileService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../io/fileService')>();
  return { ...actual, openText: mocks.openText };
});
vi.mock('../io/desktopShell', () => ({
  initDesktopShell: () => () => undefined,
  requestWindowClose: vi.fn(),
}));
vi.mock('./MenuBar', () => ({ MenuBar: () => null }));
vi.mock('./FirstRunTour', () => ({ FirstRunTour: () => null }));
vi.mock('./NarrowScreenHint', () => ({ NarrowScreenHint: () => null }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};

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

// TreeCanvas measures itself; jsdom reports 0×0.
Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 900 });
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

function mount(node: unknown): HTMLElement {
  cleanup();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node as never));
  return host;
}

function mountApp(): HTMLElement {
  const box = mount(createElement(App));
  act(() => vi.advanceTimersByTime(0));
  return box;
}

const click = (el: Element | null): void => {
  expect(el).not.toBeNull();
  act(() => (el as HTMLElement).click());
};

/** Set an input's value the way the browser does (one `input` event). */
function type(input: HTMLInputElement, value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const toasts = () => useToasts.getState().toasts.map((t) => t.message);

function pointer(target: EventTarget, type: string): void {
  act(() => {
    target.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 0, clientY: 0, button: 0 }),
    );
  });
}

const tree = (id: string): Project => parseNewick('((A:1,B:1)X:1,(C:1,D:1)Y:1)Root;', id);

beforeEach(() => {
  vi.useFakeTimers();
  setLanguage('zh');
  localStorage.clear();
  useStore.setState(useStore.getInitialState(), true);
  useToasts.setState({ toasts: [] });
  mocks.openText.mockReset();
  mocks.openText.mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  act(() => useStore.setState(useStore.getInitialState(), true));
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.removeAttribute('data-header-compact');
  document.documentElement.style.removeProperty('zoom');
});

describe('GUI report A contracts', () => {
  it('CF-B-006: Add-children accepts only integer counts in the declared 1–50 range', () => {
    const project = tree('add-children');
    act(() => s().loadProject(project));
    const target = Object.values(project.nodes).find((n) => n.label === 'A')!.id;
    const onCancel = vi.fn();
    const box = mount(
      createElement(AddChildrenDialog, { open: true, targetId: target, onCancel }),
    );

    const input = box.querySelector<HTMLInputElement>('#add-children-count')!;
    const addButton = () =>
      Array.from(box.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === S.addDialog.confirm,
      )!;
    const childCount = () => s().project.nodes[target].childrenIds.length;

    // A decimal is refused (the old behaviour rounded 2.5 up to 3 children).
    type(input, '2.5');
    expect(addButton().disabled).toBe(true);
    expect(box.querySelector('[role="alert"]')).not.toBeNull();
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(childCount()).toBe(0);
    expect(onCancel).not.toHaveBeenCalled();

    // Out-of-range values are refused too — no silent clamping to 50 / 1.
    for (const bad of ['0', '51', '100']) {
      type(input, bad);
      expect(addButton().disabled, bad).toBe(true);
      expect(box.querySelector('[role="alert"]'), bad).not.toBeNull();
    }

    // Both bounds are accepted, and the count is exactly what was typed.
    type(input, '50');
    expect(addButton().disabled).toBe(false);
    type(input, '3');
    expect(box.querySelector('[role="alert"]')).toBeNull();
    click(addButton());
    expect(childCount()).toBe(3);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('P6: the CSV import toast calls the imported unit a data column', async () => {
    act(() => s().loadProject(parseNewick('(A,B)Root;', 'csv')));
    setLanguage('en');

    await act(async () => {
      mocks.openText.mockResolvedValueOnce({ name: 'traits.csv', text: 'tip,trait\nA,(AB)\nB,B/C\n' });
      await actionImportTable('matrix');
    });
    const one = toasts().find((m) => /data column/.test(m))!;
    expect(one).toBeDefined();
    expect(one).toMatch(/Imported 1 data column\b/);
    expect(one).not.toContain('character');

    await act(async () => {
      mocks.openText.mockResolvedValueOnce({
        name: 'two.csv',
        text: 'tip,first,second\nA,A,B\nB,B,A\n',
      });
      await actionImportTable('matrix');
    });
    expect(toasts().some((m) => /Imported 2 data columns\b/.test(m))).toBe(true);

    // The Chinese wording names the same unit ("数据列", not "性状").
    setLanguage('zh');
    await act(async () => {
      mocks.openText.mockResolvedValueOnce({ name: 'zh.csv', text: 'tip,trait\nA,(AB)\nB,B/C\n' });
      await actionImportTable('matrix');
    });
    const zh = toasts().find((m) => /数据列/.test(m))!;
    expect(zh).toBeDefined();
    expect(zh).not.toContain('性状');
  });
});

describe('GUI report B contracts', () => {
  it('BUG-03 residual: Age never drops below zero, even without a calibration', () => {
    const project = tree('age');
    const tip = Object.values(project.nodes).find((n) => n.label === 'A')!;
    act(() => {
      s().loadProject(project);
      s().select(tip.id);
    });
    const box = mount(createElement(PropertiesPanel));
    const age = box.querySelector<HTMLInputElement>(
      `input[type="number"][aria-label="${S.node.age}"]`,
    )!;
    expect(age).not.toBeNull();
    expect(age.getAttribute('min')).toBe('0');

    // A negative age is refused by the field and never reaches the document.
    type(age, '-10');
    act(() => age.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    expect(s().project.nodes[tip.id].age).toBeUndefined();
    const error = box.querySelector('.field-error');
    expect(error).not.toBeNull();
    expect(error!.textContent).toContain('0');
  });

  it('BUG-06: the header folds to its two-row layout when zoom shrinks the content space', () => {
    vi.stubGlobal('innerWidth', 1440);
    const box = mountApp();
    const rootEl = document.documentElement;
    const dispatchScale = () =>
      act(() => {
        window.dispatchEvent(new CustomEvent('cladeforge:ui-scale-change', { detail: 1.3 }));
      });

    // 1440 px of window at 100 % is roomy → no folding.
    const style = vi
      .spyOn(window, 'getComputedStyle')
      .mockReturnValue({ zoom: '1' } as unknown as CSSStyleDeclaration);
    dispatchScale();
    style.mockRestore();
    expect(rootEl.getAttribute('data-header-compact')).toBeNull();

    // The same window at 130 % has ~1108 px of content space → two rows.
    const zoomed = vi
      .spyOn(window, 'getComputedStyle')
      .mockReturnValue({ zoom: '1.3' } as unknown as CSSStyleDeclaration);
    dispatchScale();
    zoomed.mockRestore();
    expect(rootEl.getAttribute('data-header-compact')).toBe('true');

    // …and widening the window again clears it.
    vi.stubGlobal('innerWidth', 1900);
    const wide = vi
      .spyOn(window, 'getComputedStyle')
      .mockReturnValue({ zoom: '1.3' } as unknown as CSSStyleDeclaration);
    dispatchScale();
    wide.mockRestore();
    expect(rootEl.getAttribute('data-header-compact')).toBeNull();
    box.remove();

    // The fold itself (which rows wrap) is a stylesheet rule: jsdom has no
    // layout engine, so the attribute above is the observable half.
    expect(css).toContain(":root[data-header-compact='true'] .header-bar { flex-wrap: wrap; }");
  });

  it('BUG-06 (announcement): Preferences announces every scale change', () => {
    setLanguage('en');
    const seen = vi.fn();
    window.addEventListener('cladeforge:ui-scale-change', seen);
    const box = mountApp();
    click(box.querySelector('.prefs-trigger'));
    // Opening the page re-applies the stored scale; only the click matters here.
    seen.mockClear();
    const readout = () => document.querySelector('.prefs-step-value')!.textContent;
    const before = Number.parseInt(readout()!, 10);
    click(document.querySelector('[aria-label="Increase interface scale"]'));
    expect(seen).toHaveBeenCalledTimes(1);
    expect((seen.mock.calls[0][0] as CustomEvent).detail).toBeGreaterThan(1);
    expect(Number.parseInt(readout()!, 10)).toBeGreaterThan(before);
    window.removeEventListener('cladeforge:ui-scale-change', seen);
  });

  it('BUG-04: the confirm layer stacks above portalled dialogs', () => {
    // Stacking order of two fixed backdrops is a paint-time property: jsdom has
    // no layout engine and does not resolve `var(--z-*)`, so the stylesheet
    // stays the only evidence for the z-index itself.
    expect(css).toContain('--z-confirm: 250');
    expect(css).toContain('.dialog-backdrop.confirm-backdrop { z-index: var(--z-confirm); }');
  });

  it('BUG-04 (behaviour): the reset path keeps Preferences open while it asks', () => {
    setLanguage('en');
    const box = mountApp();
    click(box.querySelector('.prefs-trigger'));
    expect(document.querySelector('.prefs-dialog')).not.toBeNull();

    click(document.querySelector('.prefs-reset-btn'));
    // Preferences is still mounted behind the confirm — cancelling returns to it.
    expect(document.querySelector('.prefs-dialog')).not.toBeNull();
    const confirm = document.querySelector('.confirm-backdrop');
    expect(confirm).not.toBeNull();
    expect(confirm!.querySelector('[role="alertdialog"]')).not.toBeNull();

    click(document.querySelector('[role="alertdialog"] .actions button:first-child'));
    expect(document.querySelector('.prefs-dialog')).not.toBeNull();
    expect(document.querySelector('.confirm-backdrop')).toBeNull();
  });

  it('BUG-07: the preset name mirrors its draft live', () => {
    act(() => s().loadProject(createSampleProject()));
    const box = mount(
      createElement(ExportSettingsDialog, { open: true, onClose: () => undefined, onExport: () => undefined }),
    );
    const name = box.querySelector<HTMLInputElement>(
      `input[placeholder="${S.review.exportPresetPlaceholder}"]`,
    )!;
    const save = () =>
      Array.from(box.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === S.review.exportPresetSave,
      )!;
    expect(save().disabled).toBe(true);

    // ONE input event and no blur: a paste or a password-manager fill must be
    // enough to enable the button.
    type(name, 'journal figure');
    expect(save().disabled).toBe(false);
    type(name, '   ');
    expect(save().disabled).toBe(true);

    type(name, 'journal figure');
    click(save());
    expect(s().exportPresets.map((p) => p.name)).toContain('journal figure');
  });

  it('BUG-08: an untouched blank tab is reused instead of accumulating tabs', () => {
    act(() => s().loadProject(createEmptyProject('blank tab')));
    const blankTabs = s().tabs.length;
    const sample = SAMPLE_PROJECTS[0];
    act(() => openSample(sample));
    expect(s().tabs).toHaveLength(blankTabs);
    expect(documentHasTree(s().project)).toBe(true);

    // An edited document is NOT reused: the sample opens beside it.
    act(() => s().apply((d) => void (d.name = 'edited')));
    const editedTabs = s().tabs.length;
    act(() => openSample(sample));
    expect(s().tabs).toHaveLength(editedTabs + 1);
  });

  it('DEF-4 (report C): the collapse arrow toggles in the gesture layer', () => {
    const project = parseNewick('((A:1,B:1)X:1,C:1)Root;', 'collapse');
    const internal = Object.values(project.nodes).find(
      (n) => n.childrenIds.length > 0 && n.parentId !== null,
    )!;
    act(() => s().loadProject(project));
    const box = mount(createElement(TreeCanvas));
    act(() => s().apply((d) => void (d.nodes[internal.id].collapsed = true)));

    const arrow = box.querySelector(`[data-role="collapse-toggle"][data-node-id="${internal.id}"]`);
    expect(arrow).not.toBeNull();

    // A plain click does nothing: under SVG pointer capture the browser retargets
    // real clicks to the <svg>, so the path's own onClick was unreachable (and
    // must not come back as the documentation says it works).
    pointer(arrow!, 'click');
    expect(s().project.nodes[internal.id].collapsed).toBe(true);

    // The press is what toggles it.
    pointer(arrow!, 'pointerdown');
    expect(s().project.nodes[internal.id].collapsed).toBe(false);
  });

  it('OBS-03: the search query lives in the store and drives a canvas highlight', () => {
    act(() => s().loadProject(parseNewick('((A:1,B:1)X:1,C:1)Root;', 'search')));
    const box = mount(createElement(Fragment, null, createElement(TreeCanvas), createElement(CanvasControls)));

    act(() => {
      window.dispatchEvent(new CustomEvent('cladeforge:focus-search'));
    });
    const input = box.querySelector<HTMLInputElement>('#node-search-input')!;
    expect(input).not.toBeNull();
    type(input, 'A');

    // The query is shared state, not local input state.
    expect(s().searchQuery).toBe('A');
    expect(box.querySelector('.search-count')!.textContent).toBe('1');
    // …and the canvas paints the hit (the count alone was the reported bug).
    const hits = box.querySelectorAll('.node-search-hit');
    expect(hits).toHaveLength(1);
    expect(hits[0].closest('g')!.textContent).toContain('A');
    // The ring's accent styling is a paint-time rule (no layout in jsdom).
    expect(css).toMatch(/\.node-search-hit\s*\{/);
  });
});

describe('GUI report C contracts', () => {
  it('DEF-1/DEF-2: the event row reserves width for the name and equalises From/To', () => {
    // Container/column geometry: jsdom has no layout engine, so the stylesheet
    // rule is the only place these three declarations can be checked.
    expect(css).toContain('grid-template-columns: auto minmax(48px, 1fr) minmax(0, auto) var(--env-action-track) var(--env-action-track);');
    expect(css).toContain(
      'grid-template-columns: auto minmax(64px, 1fr) auto minmax(64px, 1fr) auto;',
    );
    expect(css).toMatch(/\.env-summary\s*\{[^}]*width:\s*auto/s);
  });

  it('DEF-5: toast clocks stay inside the 3–6s window', () => {
    vi.useFakeTimers();
    try {
      act(() => notify.info('info clock'));
      act(() => notify.error('error clock'));
      expect(toasts().sort()).toEqual(['error clock', 'info clock']);

      // Both are still up just before their clock runs out…
      act(() => vi.advanceTimersByTime(4900));
      expect(toasts().sort()).toEqual(['error clock', 'info clock']);

      // …the info toast is gone at 5 s, the error keeps its longer 6 s clock.
      act(() => vi.advanceTimersByTime(200));
      expect(toasts()).toEqual(['error clock']);
      act(() => vi.advanceTimersByTime(1000));
      expect(toasts()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('OBS-1: the status bar states both the total and the tip count', () => {
    expect(ZH_STRINGS.status.tips).toBe('末端');
    expect(EN_STRINGS.status.tips).toBe('Tips');

    setLanguage('en');
    const box = mountApp();
    act(() => s().loadProject(parseNewick('((A,B),(C,D))Root;', 'counts')));
    const status = box.ownerDocument.querySelector('.status')!;
    expect(status).not.toBeNull();
    // 7 nodes, 4 of them tips — the total alone read as "7 tips".
    expect(status.textContent).toContain(`${S.status.nodes} 7 (${S.status.tips} 4)`);
  });
});
