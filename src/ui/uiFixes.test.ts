// @vitest-environment jsdom
// Regression tests for the panel / narrow-window / legend fixes (2026-12-15):
// effective viewport width under UI scale, the splitter's clamped Home/End, the
// lost-pointer cleanup, the legend's height containment and the panel visibility
// that survives a language-switch remount (but not a surface switch).
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ResizeHandle, clampPanelWidth } from './ResizeHandle';
import { effectiveViewportWidth } from './viewportWidth';
import { StandardWorkspace } from './StandardWorkspace';
import { useStore } from '../model/store';
import { createEmptyProject } from '../model/sampleTree';
import { addChildren } from '../model/treeOps';
import { changeLanguage, currentLanguage } from './i18n';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
});

let host: HTMLElement | null = null;
let root: Root | null = null;

function cleanup(): void {
  const mounted = root;
  const box = host;
  root = null;
  host = null;
  if (mounted) act(() => mounted.unmount());
  box?.remove();
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.className = '';
});

describe('D14: breakpoints use the effective (zoomed) width', () => {
  it('divides the window width by the CSS zoom', () => {
    vi.stubGlobal('innerWidth', 1300);
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ zoom: '1.3' } as unknown as CSSStyleDeclaration);
    expect(effectiveViewportWidth()).toBeCloseTo(1000, 5);
    // The panel cap follows the same number: 1000/3, not 1300/3.
    expect(clampPanelWidth(620, 180, 620)).toBe(333);
  });
});

describe('D15: Home/End respect the window-based cap', () => {
  it('clamps End to a third of the viewport', () => {
    vi.stubGlobal('innerWidth', 1024);
    const commits: number[] = [];
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const panel = createRef<HTMLDivElement>();
    act(() =>
      root!.render(
        createElement(ResizeHandle, {
          side: 'left',
          width: 280,
          panelRef: panel,
          onCommit: (w: number) => commits.push(w),
        }),
      ),
    );
    const separator = host.querySelector('[role="separator"]')!;
    act(() => {
      separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    });
    expect(commits).toEqual([341]);
  });
});

describe('D16: a lost pointerup does not leave the page in drag mode', () => {
  it('clears the body state on blur and commits once', () => {
    vi.stubGlobal('innerWidth', 1600);
    const commits: number[] = [];
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const panel = document.createElement('div');
    document.body.appendChild(panel);
    act(() =>
      root!.render(
        createElement(ResizeHandle, {
          side: 'left',
          width: 280,
          panelRef: { current: panel },
          onCommit: (w: number) => commits.push(w),
        }),
      ),
    );
    const separator = host.querySelector('[role="separator"]')!;
    act(() => {
      separator.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 300 }));
    });
    expect(document.body.classList.contains('panel-resizing')).toBe(true);

    act(() => {
      window.dispatchEvent(new Event('blur'));
    });

    expect(document.body.classList.contains('panel-resizing')).toBe(false);
    expect(document.body.style.cursor).toBe('');
    expect(commits).toHaveLength(1);
    panel.remove();
  });
});

describe('D17: the legend cannot grow past the canvas', () => {
  it('caps its height and scrolls, and clears the bottom controls', () => {
    const css = readFileSync(join(process.cwd(), 'src', 'styles', 'app.css'), 'utf8');
    const cards = [...css.matchAll(/\.legend-card\s*\{([\s\S]*?)\}/g)].map((m) => m[1]);
    const card = cards.find((block) => block.includes('max-width: 280px'));
    expect(card, 'the floating legend rule').toBeTruthy();
    expect(card!).toMatch(/max-height:\s*calc\(100%\s*-\s*24px\)/);
    expect(card!).toMatch(/overflow-y:\s*auto/);
    expect(css).toMatch(/\.legend-pos-bottom-left\s*\{\s*bottom:\s*54px/);
    expect(css).toMatch(/\.legend-pos-bottom-right\s*\{\s*bottom:\s*54px/);
  });
});

describe('D18: panel hiding survives a language switch only', () => {
  function mountWorkspace(): void {
    act(() =>
      root!.render(
        createElement(StandardWorkspace, {
          panelsHidden: false,
          onShowPanels: () => undefined,
          onBothPanelsHiddenChange: () => undefined,
          onAddChildrenDialog: () => undefined,
        }),
      ),
    );
  }

  beforeEach(() => {
    vi.stubGlobal('innerWidth', 1400);
    const project = createEmptyProject('panel-carry');
    addChildren(project, project.rootId, 2);
    useStore.getState().loadProject(project);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    mountWorkspace();
  });

  it('keeps the hidden side across a language-switch remount, forgets it on a plain remount', () => {
    const leftPanel = () => host!.querySelector<HTMLElement>('.panel-left')!;
    act(() => {
      host!.querySelector<HTMLButtonElement>('.panel-left .overlay-close')!.click();
    });
    expect(leftPanel().style.display).toBe('none');

    // A language switch happens while the workspace is mounted; App then re-keys
    // and remounts the subtree.
    act(() => changeLanguage(currentLanguage() === 'zh' ? 'en' : 'zh'));
    act(() => root!.unmount());
    root = createRoot(host!);
    mountWorkspace();
    expect(leftPanel().style.display).toBe('none');

    // A surface switch (no language change) must still forget the hiding.
    act(() => root!.unmount());
    root = createRoot(host!);
    mountWorkspace();
    expect(leftPanel().style.display).not.toBe('none');
  });
});
