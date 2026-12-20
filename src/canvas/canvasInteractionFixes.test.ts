// @vitest-environment jsdom
// Regression tests for the frontend/interaction review fixes (2026-12-15):
// space-bar ownership, the grab cursor, collapsed-node keyboard navigation,
// ancestor+descendant nudging, ARIA tree semantics, the minimap's keyboard /
// pointer surface, hidden-node search hits, the non-passive wheel listener, the
// language-aware collision cache and the degenerate-pane fit.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TreeCanvas } from './TreeCanvas';
import { Minimap } from './Minimap';
import { ReconPane, fitTransformFor } from './ReconPane';
import { useWheel } from './usePanZoom';
import { getCanvasCollisionPlan } from './eventBadgeLayout';
import { computeLayout } from '../layout/autoLayout';
import { useStore } from '../model/store';
import { parseNewick } from '../io/newick';
import { DEFAULT_RECON_VIEW_OPTIONS, type NodeId, type Project } from '../model/types';
import { CanvasControls } from '../ui/CanvasControls';
import { isHiddenByCollapse } from '../ui/nodeSearch';
import { changeLanguage } from '../ui/i18n';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  for (const prop of ['clientWidth', 'clientHeight'] as const) {
    Object.defineProperty(HTMLElement.prototype, prop, {
      configurable: true,
      get() {
        return prop === 'clientWidth' ? 900 : 600;
      },
    });
  }
});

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

function tree(id: string, nw = '((A:1,B:1)X:1,(C:1,D:1)Y:1)Root;'): Project {
  const p = parseNewick(nw, id);
  p.layout.type = 'rectangular-cladogram';
  p.layout.orientation = 'LR';
  return p;
}

function mountCanvas(project: Project): SVGSVGElement {
  cleanup();
  s().loadProject(project);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(TreeCanvas)));
  const svg = host.querySelector('svg[role="tree"]');
  if (!(svg instanceof SVGSVGElement)) throw new Error('canvas not mounted');
  return svg;
}

const wait = (ms: number) =>
  act(async () => {
    await new Promise<void>((r) => setTimeout(r, ms));
  });

function node(project: Project, label: string) {
  const found = Object.values(project.nodes).find((n) => n.label === label);
  if (!found) throw new Error(`no node ${label}`);
  return found;
}

function pressSpace(target: EventTarget, type: 'keydown' | 'keyup' = 'keydown') {
  const event = new KeyboardEvent(type, {
    code: 'Space',
    key: ' ',
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

afterEach(cleanup);

describe('D1: Space belongs to buttons and selects', () => {
  it('does not cancel the native Space activation of a focused button', () => {
    mountCanvas(tree('d1'));
    const button = document.createElement('button');
    document.body.appendChild(button);
    button.focus();
    const event = pressSpace(button);
    expect(event.defaultPrevented).toBe(false);
    button.remove();
  });

  it('still claims Space on the bare canvas (pan modifier)', () => {
    mountCanvas(tree('d1b'));
    const event = pressSpace(document.body);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe('D2: the grab cursor follows the held space bar', () => {
  it('paints grab on keydown and clears it on keyup', async () => {
    const svg = mountCanvas(tree('d2'));
    await wait(150);
    pressSpace(document.body);
    expect(svg.style.cursor).toBe('grab');
    pressSpace(document.body, 'keyup');
    expect(svg.style.cursor).toBe('');
  });
});

describe('D3: Alt+ArrowDown on a collapsed node', () => {
  it('reveals the child instead of selecting an invisible node', () => {
    mountCanvas(tree('d3'));
    const x = node(s().project, 'X');
    act(() => s().apply((d) => { d.nodes[x.id].collapsed = true; }));
    act(() => s().select(x.id));
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }));
    });
    const selected = s().selection[0];
    expect(selected).toBeTruthy();
    expect(s().project.nodes[selected].label).toBe('A');
    // The path was opened, so the selection is actually visible.
    expect(s().project.nodes[x.id].collapsed).toBe(false);
  });
});

describe('D4: nudging a selection that contains an ancestor and a descendant', () => {
  it('moves each selected node by exactly one step', () => {
    mountCanvas(tree('d4'));
    const x = node(s().project, 'X');
    const a = node(s().project, 'A');
    act(() => s().selectMany([a.id, x.id]));
    const nudge = () => {
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      });
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }));
      });
    };
    const pos = (id: NodeId) => s().project.nodes[id].position!.x;
    nudge();
    const first = { a: pos(a.id), x: pos(x.id) };
    nudge();
    expect({ a: pos(a.id) - first.a, x: pos(x.id) - first.x }).toEqual({ a: 1, x: 1 });
  });
});

describe('D5: ARIA tree semantics', () => {
  it('reports level, position and set size, with exactly one tab stop', () => {
    mountCanvas(tree('d5'));
    const items = Array.from(host!.querySelectorAll('[role="treeitem"]'));
    const byLabel = (label: string) =>
      items.find((el) => (el.getAttribute('aria-label') ?? '').startsWith(label))!;
    expect(byLabel('Root').getAttribute('aria-level')).toBe('1');
    expect(byLabel('X').getAttribute('aria-level')).toBe('2');
    expect(byLabel('A').getAttribute('aria-level')).toBe('3');
    expect(byLabel('A').getAttribute('aria-posinset')).toBe('1');
    expect(byLabel('A').getAttribute('aria-setsize')).toBe('2');
    expect(items.filter((el) => el.getAttribute('tabindex') === '0')).toHaveLength(1);

    const x = node(s().project, 'X');
    const a = node(s().project, 'A');
    act(() => s().selectMany([a.id, x.id]));
    expect(items.filter((el) => el.getAttribute('tabindex') === '0')).toHaveLength(1);
  });

  it('wraps the tree in an application region that publishes the real key contract', () => {
    const svg = mountCanvas(tree('d5-keys'));
    const app = host!.querySelector('[role="application"]');
    expect(app).not.toBeNull();
    const shortcuts = app!.getAttribute('aria-keyshortcuts') ?? '';
    // The product keeps plain arrows for nudging and Alt+arrows for navigation;
    // the ARIA declaration must describe that, not swap it.
    expect(shortcuts).toContain('ArrowUp');
    expect(shortcuts).toContain('Alt+ArrowUp');
    expect(svg.getAttribute('aria-describedby')).toBe('canvas-keyboard-help');
    const help = document.getElementById('canvas-keyboard-help');
    expect(help?.textContent).toMatch(/Alt\+方向键|Alt\+arrows/);
    expect(help?.textContent).toMatch(/微调|nudge/);
    // treeitem semantics survive the application wrapper.
    const item = host!.querySelector('[role="treeitem"]');
    expect(item!.getAttribute('aria-keyshortcuts')).toContain('Alt+ArrowUp');
    expect(item!.getAttribute('aria-describedby')).toBe('canvas-keyboard-help');
  });
});

describe('D6: the minimap is keyboard reachable', () => {
  it('exposes a labelled, focusable application with arrow-key panning', () => {
    cleanup();
    const project = tree('d6');
    s().loadProject(project);
    s().setView({ scale: 1, tx: 0, ty: 0 });
    const layout = computeLayout(project);
    const setView = vi.fn();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() =>
      root!.render(
        createElement(Minimap, {
          layout,
          nodes: project.nodes,
          size: { w: 900, h: 600 },
          setView,
        }),
      ),
    );
    const svg = host.querySelector('svg.minimap');
    expect(svg).not.toBeNull();
    expect(svg!.getAttribute('role')).toBe('application');
    expect(svg!.getAttribute('tabindex')).toBe('0');
    expect(svg!.getAttribute('aria-label')).toBeTruthy();
    act(() => {
      svg!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    });
    expect(setView).toHaveBeenCalledTimes(1);
    expect(setView.mock.calls[0][0]).toEqual({ scale: 1, tx: -90, ty: 0 });
  });
});

describe('D13: search only counts nodes the canvas can draw', () => {
  it('filters matches inside collapsed subtrees', () => {
    cleanup();
    const project = tree('d13');
    const x = node(project, 'X');
    x.collapsed = true;
    expect(isHiddenByCollapse(project, node(project, 'A'))).toBe(true);
    expect(isHiddenByCollapse(project, node(project, 'C'))).toBe(false);

    s().loadProject(project);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(createElement(CanvasControls)));
    act(() => { window.dispatchEvent(new CustomEvent('cladeforge:focus-search')); });
    const input = host.querySelector('#node-search-input') as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'A');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelector('.search-count')).toBeNull();
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(s().selection).toEqual([]);
  });
});

describe('D8: the wheel listeners are non-passive', () => {
  function WheelProbe() {
    const ref = useRef<HTMLDivElement | null>(null);
    useWheel(ref, (e) => e.preventDefault());
    return createElement('div', { ref, style: { width: 40, height: 40 } });
  }

  it('registers wheel with passive:false and the handler can preventDefault', () => {
    cleanup();
    const spy = vi.spyOn(Element.prototype, 'addEventListener');
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(createElement(WheelProbe)));
    const call = spy.mock.calls.find(
      (c) => c[0] === 'wheel' && (c[2] as AddEventListenerOptions | undefined)?.passive === false,
    );
    expect(call, 'wheel registered with { passive: false }').toBeTruthy();
    const target = host.querySelector('div')!;
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100 });
    act(() => target.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    spy.mockRestore();
  });

  it('mounts the reconciliation pane with the same non-passive wheel contract', () => {
    cleanup();
    const project = tree('d8-recon');
    s().loadProject(project);
    const layout = computeLayout(project);
    const spy = vi.spyOn(Element.prototype, 'addEventListener');
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() =>
      root!.render(
        createElement(ReconPane, {
          doc: project,
          layout,
          transform: { tx: 0, ty: 0, scale: 1 },
          onTransform: () => undefined,
          onSizeChange: () => undefined,
          onFit: () => undefined,
          onResetZoom: () => undefined,
          title: 'Species',
          subtitle: '',
          nodeCount: Object.keys(project.nodes).length,
          ariaLabel: 'species tree',
          options: DEFAULT_RECON_VIEW_OPTIONS,
          side: 'species',
        }),
      ),
    );
    const call = spy.mock.calls.find(
      (c) => c[0] === 'wheel' && (c[2] as AddEventListenerOptions | undefined)?.passive === false,
    );
    expect(call, 'recon pane registers wheel with { passive: false }').toBeTruthy();
    spy.mockRestore();
  });
});

describe('D19: the collision-plan cache is language aware', () => {
  it('rebuilds the plan after a language switch', () => {
    const project = tree('d19');
    project.layout.type = 'time-calibrated';
    for (const n of Object.values(project.nodes)) {
      n.age = n.parentId === null ? 540 : n.label.startsWith('X') || n.label.startsWith('Y') ? 300 : 120;
    }
    const opts = { showEras: true, eraLevel: 'both' as const };
    changeLanguage('zh');
    const zh = getCanvasCollisionPlan(project, opts);
    changeLanguage('en');
    const en = getCanvasCollisionPlan(project, opts);
    try {
      expect(en).not.toBe(zh);
    } finally {
      changeLanguage('zh');
    }
  });
});

describe('D20: a pane with no measurable area keeps the identity transform', () => {
  it('does not collapse the tree to the minimum scale', () => {
    const box = { minX: 0, minY: 0, maxX: 400, maxY: 300 };
    expect(fitTransformFor(box, 0, 600)).toEqual({ tx: 0, ty: 0, scale: 1 });
    expect(fitTransformFor(box, 600, 600).scale).toBeGreaterThan(0.5);
  });
});
