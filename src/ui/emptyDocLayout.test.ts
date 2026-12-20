// @vitest-environment jsdom
// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
// Guards for the "a blank tab owns the canvas" layout request:
//  1. `documentHasTree` is the ONE definition of "this document has content":
//     a fresh tab (root only) is empty, a sample / a file / a first added child
//     is not, and a missing root reads as empty rather than crashing.
//  2. the standard workspace hides BOTH side panels (and their splitters and
//     edge toggles) while the document is blank — asserted on the rendered
//     workspace, not on its source text.
//  3. the sidebars carry a real heading level (a filled section band) and a
//     two-column field grid, so mixed-length labels stop reading as a flat,
//     ragged list. (CSS-only: jsdom has no layout engine, so these stay
//     stylesheet contracts.)

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createEmptyProject, createSampleProject } from '../model/sampleTree';
import { addChildren } from '../model/treeOps';
import { useStore } from '../model/store';
import { documentHasTree } from './documentContent';
import { StandardWorkspace } from './StandardWorkspace';
import type { Project } from '../model/types';

const css = readFileSync('src/styles/app.css', 'utf8');

// The workspace's heavy children are irrelevant here (and TreeCanvas needs a
// real layout engine); the panel gating itself stays real.
vi.mock('../canvas/TreeCanvas', () => ({ TreeCanvas: () => null }));
vi.mock('./TimePanel', () => ({ TimePanel: () => null }));
vi.mock('./LayoutPanel', () => ({ LayoutPanel: () => null }));
vi.mock('./PropertiesPanel', () => ({ PropertiesPanel: () => null }));
vi.mock('./CanvasControls', () => ({ CanvasControls: () => null }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
let root: Root | null = null;

function mountWorkspace(project: Project, width = 1600): HTMLElement {
  vi.stubGlobal('innerWidth', width);
  act(() => useStore.getState().loadProject(project));
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      createElement(StandardWorkspace, {
        panelsHidden: false,
        onShowPanels: () => undefined,
        onAddChildrenDialog: () => undefined,
      }),
    ),
  );
  return host;
}

const displayOf = (box: HTMLElement, side: 'left' | 'right'): string =>
  box.querySelector<HTMLElement>(`.panel-${side}`)!.style.display;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  const mounted = root;
  const box = host;
  root = null;
  host = null;
  if (mounted) act(() => mounted.unmount());
  box?.remove();
  vi.unstubAllGlobals();
});

describe('documentHasTree — what counts as an opened document', () => {
  it('is false for a blank document (a root node with no children)', () => {
    expect(documentHasTree(createEmptyProject())).toBe(false);
  });

  it('is true for a built-in sample', () => {
    expect(documentHasTree(createSampleProject())).toBe(true);
  });

  it('turns true as soon as the first child exists', () => {
    const project = createEmptyProject();
    addChildren(project, project.rootId, 1);
    expect(documentHasTree(project)).toBe(true);
  });

  it('is false when the root is missing from the node map', () => {
    const broken = { ...createEmptyProject(), rootId: 'does-not-exist' };
    expect(documentHasTree(broken)).toBe(false);
  });
});

describe('blank document hides the sidebars', () => {
  it('renders neither side panel while the document has no tree', () => {
    const box = mountWorkspace(createEmptyProject());
    expect(displayOf(box, 'left')).toBe('none');
    expect(displayOf(box, 'right')).toBe('none');
  });

  it('gates both resizers and both edge toggles on the same condition', () => {
    const blank = mountWorkspace(createEmptyProject());
    expect(blank.querySelectorAll('.resizer')).toHaveLength(0);
    expect(blank.querySelectorAll('.panel-toggle-btn')).toHaveLength(0);

    // Same window width, same mount: only the document changed.
    act(() => useStore.getState().loadProject(createSampleProject()));
    expect(displayOf(blank, 'left')).toBe('');
    expect(displayOf(blank, 'right')).toBe('');
    expect(blank.querySelectorAll('.resizer')).toHaveLength(2);
  });

  it('keeps the narrow-screen chrome hidden too, and never renders a bottom tab bar', () => {
    const blank = mountWorkspace(createEmptyProject(), 480);
    // Narrow screens show the panel toggles — but only while there is content.
    expect(blank.querySelectorAll('.panel-toggle-btn')).toHaveLength(0);
    expect(
      Array.from(blank.querySelectorAll('*')).filter((el) =>
        /bottom-tab/.test(el.getAttribute('class') ?? ''),
      ),
    ).toHaveLength(0);

    act(() => useStore.getState().loadProject(createSampleProject()));
    const toggles = Array.from(blank.querySelectorAll<HTMLButtonElement>('.panel-toggle-btn'));
    expect(toggles).toHaveLength(2);
    expect(toggles.map((b) => b.className).join(' ')).toContain('left');
    expect(toggles.map((b) => b.className).join(' ')).toContain('right');
  });
});

describe('sidebar heading hierarchy and row alignment', () => {
  it('marks section headings by weight and muted colour, not a filled band', () => {
    // shadcn redesign (2026-11): the old filled band was abandoned with the
    // square/ink design system; the heading level is carried by the muted
    // colour + medium weight instead. jsdom cannot measure the painted result,
    // so the stylesheet rule is the only available evidence.
    const toggle = /\.section-toggle\s*\{[^}]*\}/s.exec(css)?.[0] ?? '';
    expect(toggle).not.toContain('text-transform: uppercase');
    expect(toggle).toContain('color: var(--muted-foreground)');
    expect(toggle).toContain('font-weight: 500');
  });

  it('aligns side-panel field rows into a fixed label column + control column', () => {
    const rule = /\.panel \.field\s*\{[^}]*\}/s.exec(css)?.[0] ?? '';
    expect(rule).toContain('display: grid');
    expect(rule).toContain('grid-template-columns');
    // Row variants that are not label + control must keep their flex layout.
    expect(css).toMatch(/\.panel \.field\.check,\s*\n\s*\.panel \.field\.row-actions/);
  });
});
