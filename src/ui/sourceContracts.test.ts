// @vitest-environment jsdom
/**
 * Behavioural contracts for the defects that used to be guarded by reading the
 * source text: every assertion below drives the real component / action /
 * parser and inspects what a user can observe (DOM, store, toasts, the returned
 * value).
 *
 * a non-finite pinned position: cleared on load, ignored at draw time
 * `depthOf` is cycle-guarded like every other upward walk
 * every `Field`-wrapped control has an accessible name
 * a stale `draggingId` cannot keep serving a cached drag baseline
 * panel widths are re-clamped on render, not only on drag commit
 *
 * (`createElement` rather than JSX: vitest's `include` pattern covers
 * `src/` files ending in `.test.ts` only, so a `.tsx` test file is never collected.)
 */

import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { validateProject } from '../model/validate';
import { createEmptyProject, createSampleProject } from '../model/sampleTree';
import { addChildren, depthOf } from '../model/treeOps';
import { computeLayout } from '../layout/autoLayout';
import { useStore } from '../model/store';
import { parseNewick, parseNewickTrees } from '../io/newick';
import { makeGeneTreeEntry } from '../model/geneTrees';
import type { Project } from '../model/types';
import { ColorField, DashSelect, Field, NumberField, RangeField, TextField } from './fields';
import { Section } from './Section';
import { TimePanel } from './TimePanel';
import { FindReplaceDialog } from './FindReplaceDialog';
import { StandardWorkspace } from './StandardWorkspace';
import { TreeCanvas } from '../canvas/TreeCanvas';
import { buildExportMenuItems } from './fileMenu';
import { actionExportReconciliationReport, actionImportTree } from '../io/fileActions';
import { useToasts } from './toast';
import { S, setLanguage } from './strings';

/** The file picker is the only thing stubbed; the parsing and reporting paths
 *  under test are the real ones. */
const mocks = vi.hoisted(() => ({
  openText: vi.fn(async (): Promise<{ name: string; text: string } | null> => null),
}));
vi.mock('../io/fileService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../io/fileService')>();
  return { ...actual, openText: mocks.openText };
});

// React 18 refuses `act()` unless the environment declares itself.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};

Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 900 });
Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 });

let host: HTMLElement | null = null;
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

function mount(node: ReactNode): HTMLElement {
  cleanup();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node as never));
  return host;
}

function mountComponent(component: unknown, props: Record<string, unknown>): HTMLElement {
  return mount(createElement(component as never, props as never) as never);
}

const toasts = () => useToasts.getState().toasts.map((t) => t.message);

function type(input: HTMLInputElement, value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function pointer(target: EventTarget, type: string, init: MouseEventInit = {}): void {
  act(() => {
    target.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: 0,
        clientY: 0,
        button: 0,
        ...init,
      }),
    );
  });
}

/** `Field` wraps one control; children go through props so TS sees them. */
function field(label: string, control: ReactNode): ReactNode {
  return createElement(Field, { label, children: control });
}

const byLabel = (box: HTMLElement, selector: string, label: string) =>
  box.querySelector(`${selector}[aria-label="${label}"]`);

beforeEach(() => {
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
  useToasts.setState({ toasts: [] });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('a non-finite pinned position cannot reach the SVG', () => {
  function pin(project: Project, id: string, x: number, y: number): void {
    project.nodes[id].position = { x, y };
    project.nodes[id].pinned = true;
  }

  it('validateProject clears it and says so', () => {
    const p = createEmptyProject();
    const [child] = addChildren(p, p.rootId, 1);
    // `1e999` is how a non-finite value actually arrives: JSON has no NaN
    // literal, but a hand-edited document can carry a numeral that overflows.
    pin(p, child, 1e308 * 10, 42);
    const { project, issues } = validateProject(p);
    expect(project.nodes[child].position).toBeUndefined();
    expect(issues.join(' ')).toMatch(/不是有限数值|not a finite number/);
  });

  it('autoLayout ignores such a pin and reports it, so no NaN transform is emitted', () => {
    const p = createEmptyProject();
    const [child] = addChildren(p, p.rootId, 1);
    // Bypass `validateProject` to exercise the draw-time guard on its own — the
    // live-edit path, where the value never went through a loader.
    pin(p, child, Number.NaN, Number.NaN);
    const { positions, issues, bounds } = computeLayout(p);
    const pos = positions.get(child)!;
    expect(Number.isFinite(pos.x) && Number.isFinite(pos.y)).toBe(true);
    expect(issues?.some((i) => i.kind === 'invalid-pinned-position')).toBe(true);
    expect(Number.isFinite(bounds.maxX)).toBe(true);
  });
});

describe('depthOf cannot hang on a parentId cycle', () => {
  it('terminates when two nodes claim each other as parent', () => {
    const p = createEmptyProject();
    const [a, b] = addChildren(p, p.rootId, 2);
    p.nodes[a].parentId = b;
    p.nodes[b].parentId = a;
    // Without the visited set this never returns, so the assertion is that the
    // function comes back at all — with a finite number.
    expect(Number.isFinite(depthOf(p, a))).toBe(true);
    expect(Number.isFinite(depthOf(p, b))).toBe(true);
    expect(Number.isFinite(depthOf(p, p.rootId))).toBe(true);
  });

  it('still reports the true depth on a normal tree', () => {
    const p = createEmptyProject();
    const [a] = addChildren(p, p.rootId, 1);
    const [grand] = addChildren(p, a, 1);
    expect(depthOf(p, p.rootId)).toBe(0);
    expect(depthOf(p, a)).toBe(1);
    expect(depthOf(p, grand)).toBe(2);
  });
});

describe('Field gives its control an accessible name', () => {
  /** Controls with no accessible name of any kind. */
  function nameless(box: HTMLElement): string[] {
    return Array.from(box.querySelectorAll('input, select, textarea'))
      .filter((el) => !el.getAttribute('aria-label') && !el.getAttribute('id'))
      .map((el) => el.outerHTML);
  }

  it('names the colour picker rather than leaving a bare <input type="color">', () => {
    const box = mount(
      field('填充色', createElement(ColorField, { value: '#ff0000', onChange: () => undefined })),
    );
    const input = box.querySelector('input[type="color"]') as HTMLInputElement;
    expect(input.getAttribute('aria-label')).toBe('填充色');
    expect(nameless(box)).toEqual([]);
  });

  it('names the number, range and select controls too', () => {
    const box = mount(
      createElement(
        'div',
        null,
        field('枝长', createElement(NumberField, { value: 1, onCommit: () => undefined })),
        field(
          '透明度',
          createElement(RangeField, {
            value: 0.5,
            min: 0,
            max: 1,
            step: 0.1,
            onCommit: () => undefined,
          }),
        ),
        field('线型', createElement(DashSelect, { value: 'solid', onChange: () => undefined })),
      ),
    );
    expect(box.querySelector('input[type="number"]')!.getAttribute('aria-label')).toBe('枝长');
    expect(box.querySelector('input[type="range"]')!.getAttribute('aria-label')).toBe('透明度');
    expect(box.querySelector('select')!.getAttribute('aria-label')).toBe('线型');
    expect(nameless(box)).toEqual([]);
  });

  it('does not overwrite a name the control already declares', () => {
    const box = mount(
      field(
        '分类名',
        createElement(TextField, {
          value: 'A',
          onCommit: () => undefined,
          ariaLabel: '自己的名字',
        }),
      ),
    );
    expect(box.querySelector('input')!.getAttribute('aria-label')).toBe('自己的名字');
  });

  it('still labels a plain host child through htmlFor rather than aria-label', () => {
    const box = mount(field('备注', createElement('textarea')));
    const label = box.querySelector('label')!;
    const area = box.querySelector('textarea')!;
    expect(label.getAttribute('for')).toBeTruthy();
    expect(area.getAttribute('id')).toBe(label.getAttribute('for'));
  });
});

describe('the remaining contracts, observed at runtime', () => {
  it('a cached drag baseline requires an interaction still in progress', () => {
    // The canvas caches the pre-drag layout while a node is being dragged. A
    // gesture that ends abnormally can leave `draggingId` behind, and the cache
    // must not keep serving that stale baseline: the next document change has to
    // produce a fresh layout.
    const project = parseNewick('((A:1,B:1)X:1,(C:1,D:1)Y:1)Root;', 'drag');
    project.layout.type = 'rectangular-cladogram';
    project.layout.orientation = 'LR';
    act(() => s().loadProject(project));
    const box = mount(createElement(TreeCanvas));

    const nodeOf = (label: string) => Object.values(s().project.nodes).find((n) => n.label === label)!;
    const groupOf = (label: string) =>
      Array.from(box.querySelectorAll<SVGGElement>('g.node-group')).find((g) =>
        (g.getAttribute('aria-label') ?? '').startsWith(label),
      )!;
    const rendered = (label: string) => {
      const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(groupOf(label).getAttribute('transform')!)!;
      return { x: Number(m[1]), y: Number(m[2]) };
    };

    // A real drag (pointerdown → move → up) captures the baseline.
    pointer(groupOf('X'), 'pointerdown');
    pointer(groupOf('X'), 'pointermove', { clientX: 40, clientY: 0 });
    pointer(groupOf('X'), 'pointerup', { clientX: 40, clientY: 0 });
    expect(s().draggingId).toBeNull();

    // Abnormal end: the id survives without an open interaction.
    act(() => useStore.setState({ draggingId: nodeOf('X').id }));
    expect(s().interactionBase).toBeNull();

    // The document's geometry then changes (LR → top-down).
    act(() => s().apply((d) => void (d.layout.orientation = 'TB')));

    // Node C is outside the dragged subtree, so a fresh layout is the only way
    // it can appear at its top-down coordinates.
    const fresh = computeLayout(s().project).positions.get(nodeOf('C').id)!;
    expect(rendered('C').x).toBeCloseTo(fresh.x, 3);
    expect(rendered('C').y).toBeCloseTo(fresh.y, 3);
  });

  it('the shared confirm dialog mounts LAST so it stacks above every app modal (P-12)', () => {
    // Kept as a source-order guard: the stacking of two fixed backdrops that
    // share `z-index: var(--z-modal)` is decided by DOM order at PAINT time, and
    // jsdom has neither a layout engine nor a cascade for the custom property.
    // All backdrops share z-index var(--z-modal); source order breaks the tie.
    // Mounted before SampleLibraryDialog, the confirm rendered underneath it
    // while its focus trap still stole focus — “Replace current document”
    // looked dead and every click stacked another invisible scrim.
    const app = readFileSync('src/App.tsx', 'utf8');
    const confirm = app.indexOf('<ConfirmDialog />');
    expect(confirm).toBeGreaterThan(-1);
    for (const modal of ['<SampleLibraryDialog', '<ImportReportDialog', '<ManualDialog']) {
      expect(confirm, modal).toBeGreaterThan(app.indexOf(modal));
    }
  });

  it('find & replace updates its preview on every keystroke (P-05)', () => {
    act(() => s().loadProject(parseNewick('(Alpha,Beta)Root;', 'replace')));
    const box = mount(createElement(FindReplaceDialog, { open: true, onClose: () => undefined }));

    const find = byLabel(box, 'input', S.review.findReplaceFind) as HTMLInputElement;
    const apply = () =>
      Array.from(box.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === S.review.findReplaceApply,
      )!;
    expect(box.textContent).toContain(S.review.findReplaceNone);
    expect(apply().disabled).toBe(true);

    // ONE input event, no blur and no Enter: the preview must already follow.
    type(find, 'Alp');
    expect(box.querySelector('.find-replace-list')).not.toBeNull();
    expect(box.querySelector('.find-replace-list')!.textContent).toContain('Alpha');
    expect(box.textContent).toContain(S.review.findReplacePreview(1));
    expect(apply().disabled).toBe(false);

    // …and it follows the next keystroke the same way (back to "no matches").
    type(find, 'Alpx');
    expect(box.querySelector('.find-replace-list')).toBeNull();
    expect(box.textContent).toContain(S.review.findReplaceNone);
    expect(apply().disabled).toBe(true);
  });

  it('the reconciliation report is never greyed without a reason (P-18)', async () => {
    // No gene tree is the ONE honest reason to disable the row: the click could
    // only ever produce the empty-state explanation.
    act(() => s().loadProject(parseNewick('(A,B)Root;', 'no-gene')));
    const rowOf = () => buildExportMenuItems().find((it) => it.label === S.exportItems.reconReport)!;
    expect(rowOf().disabled).toBe(true);

    await act(async () => {
      await actionExportReconciliationReport();
    });
    expect(toasts()).toContain(S.recon.emptyReconTitle);

    // With a gene tree present the row is clickable even before any mapping
    // exists — the old shape greyed it out with no explanation at all.
    act(() => {
      s().apply((d) => {
        d.geneTrees = [makeGeneTreeEntry(parseNewick('(A,B)g;', 'g1'), 'g1')];
      });
    });
    expect(rowOf().disabled).toBe(false);
  });

  it('the import-note overflow toast agrees in number with its subject (BUG-08)', async () => {
    setLanguage('en');
    // Four unquoted names: two underscore conversions + two merged binomials.
    await act(async () => {
      mocks.openText.mockResolvedValueOnce({
        name: 'odd.nwk',
        text: '((A_b:1,C_d:1)X:1,(E f:1,G h:1)Y:1)Root;',
      });
      await actionImportTree();
    });
    expect(toasts()).toContain('1 further import note was not shown');

    await act(async () => {
      mocks.openText.mockResolvedValueOnce({
        name: 'odd2.nwk',
        text: '((A_b:1,C_d:1)X:1,(E f:1,G h:1,I j:1)Y:1)Root;',
      });
      await actionImportTree();
    });
    expect(toasts()).toContain('2 further import notes were not shown');
  });

  it('underscore-only Newick names get the convention note, not a whitespace warning (BUG-08)', () => {
    const underscores = parseNewickTrees('((A_b:1,C_d:1)X:1,(E:1)Y:1)Root;', 'convention').issues.join(' ');
    expect(underscores).toMatch(/下划线|Underscores/);
    expect(underscores).not.toMatch(/未加引号且含空格|unquoted and contained whitespace/);

    // Real whitespace in an unquoted label IS the judgement call worth a warning.
    const whitespace = parseNewickTrees('((A b:1,C:1)X:1,(E:1)Y:1)Root;', 'spaced').issues.join(' ');
    expect(whitespace).toMatch(/未加引号且含空格|unquoted and contained whitespace/);
    expect(whitespace).not.toMatch(/下划线|Underscores/);
  });

  it('left-panel sections persist per document, not globally (P-08)', () => {
    const scoped = (scope: string): ReactNode =>
      createElement(Section, {
        id: 'doc-scoped',
        title: '测试节',
        scope,
        defaultOpen: true,
        children: '内容',
      });
    const expanded = (box: HTMLElement) =>
      box.querySelector('button.section-toggle')!.getAttribute('aria-expanded');

    const first = mount(scoped('doc-a'));
    expect(expanded(first)).toBe('true');
    // Collapse it in document A.
    act(() => (first.querySelector('button.section-toggle') as HTMLElement).click());
    expect(expanded(first)).toBe('false');
    expect(localStorage.getItem('cladeforge:section:doc-a::doc-scoped')).toBe('false');

    // …document B stays open, and returning to A restores its own state.
    expect(expanded(mount(scoped('doc-b')))).toBe('true');
    expect(expanded(mount(scoped('doc-a')))).toBe('false');

    // The real panels pass the DOCUMENT id as the scope, so the same section
    // remembers a different state in every open document.
    act(() => s().loadProject(createSampleProject()));
    const panel = mountComponent(TimePanel, {});
    const timeSection = Array.from(panel.querySelectorAll<HTMLButtonElement>('button.section-toggle')).find(
      (b) => b.textContent?.includes(S.layoutPanel.timeSection),
    )!;
    act(() => timeSection.click());
    const scopedKeys = Object.keys(localStorage).filter(
      (k) => k.startsWith('cladeforge:section:') && k.includes(s().project.id),
    );
    expect(scopedKeys).toHaveLength(1);
  });

  it('Custom time unit starts EMPTY and shows as Custom… in the dropdown (P-07)', () => {
    act(() => s().loadProject(createSampleProject()));
    const box = mount(createElement(TimePanel));
    const toggle = Array.from(box.querySelectorAll<HTMLButtonElement>('button.section-toggle')).find(
      (b) => b.textContent?.includes(S.layoutPanel.timeSection),
    )!;
    act(() => toggle.click());

    // The unit row is a <Field>-labelled select: the label carries `for`.
    const unitLabel = Array.from(box.querySelectorAll('label')).find(
      (l) => l.textContent === S.layoutPanel.timeUnit,
    )!;
    const unitSelect = document.getElementById(unitLabel.getAttribute('for')!) as HTMLSelectElement;
    expect(unitSelect).not.toBeNull();
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(unitSelect, 'custom');
      unitSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // The dropdown now reads 自定义… / Custom…, and the free-text box that
    // appears is EMPTY — it used to be pre-filled with the last unit, so the
    // first keystroke produced "Makya".
    expect(unitSelect.value).toBe('custom');
    expect(unitSelect.selectedOptions[0].textContent).toMatch(/自定义…|Custom…/);
    const custom = box.querySelector<HTMLInputElement>('input[type="text"]')!;
    expect(custom.value).toBe('');
  });

  it('panel widths are re-clamped at render, not only on commit', () => {
    // The standard panel widths live in StandardWorkspace since the workspace
    // split; the recon workspace clamps its own widths through the same rule.
    // A roomy window commits the (clamped) 600 px ceiling.
    vi.stubGlobal('innerWidth', 1800);
    localStorage.setItem('cladeforge:leftWidth', '2000');
    localStorage.setItem('cladeforge:rightWidth', '2000');
    act(() => s().loadProject(parseNewick('((A,B),(C,D))Root;', 'clamp')));
    const box = mountComponent(StandardWorkspace, {
      panelsHidden: false,
      onShowPanels: () => undefined,
      onAddChildrenDialog: () => undefined,
    });
    const widthOf = (side: 'left' | 'right') =>
      box.querySelector<HTMLElement>(`.panel-${side}`)!.style.width;
    // The 2000 px stored width never renders; a third of the viewport does.
    expect(widthOf('left')).toBe('600px');
    expect(widthOf('right')).toBe('600px');

    // The window shrinks → the ALREADY COMMITTED width is re-clamped on render,
    // which only happens if the clamp runs there and not just at commit time.
    act(() => {
      vi.stubGlobal('innerWidth', 900);
      window.dispatchEvent(new Event('resize'));
    });
    expect(widthOf('left')).toBe('300px');
    expect(widthOf('right')).toBe('300px');
  });
});
