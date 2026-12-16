// Regression tests for the store fixes (2026-12-15): tab switches keep the
// saved view, `zoomBy` refuses to guess a centre, a shortcut pressed mid-gesture
// closes the transaction, and the style-preset highlight follows undo/redo.
import { beforeEach, describe, expect, it } from 'vitest';
import { useStore } from './store';
import { parseNewick } from '../io/newick';
import { STYLE_PRESETS, applyStylePreset } from './presets';
import type { Project } from './types';

const s = () => useStore.getState();

function tree(id: string): Project {
  const p = parseNewick('((A:1,B:1)X:1,(C:1,D:1)Y:1)Root;', id);
  p.layout.type = 'rectangular-cladogram';
  p.layout.orientation = 'LR';
  return p;
}

function tipId(project: Project, label = 'A'): string {
  const found = Object.values(project.nodes).find((n) => n.label === label);
  if (!found) throw new Error(`no node ${label}`);
  return found.id;
}

beforeEach(() => {
  useStore.setState(useStore.getInitialState(), true);
});

describe('D7: switching tabs keeps the saved zoom/pan', () => {
  it('restores the tab view without touching loadCounter', () => {
    s().loadWorkspace([tree('tab-a'), tree('tab-b')], 0);
    const custom = { scale: 3, tx: -120, ty: -80 };
    s().setView(custom);
    const first = s().activeTabId;
    const other = s().tabs.find((t) => t !== first)!;
    const counter = s().loadCounter;

    s().switchTab(other);
    expect(s().loadCounter).toBe(counter);
    s().switchTab(first);

    expect(s().view).toEqual(custom);
    expect(s().loadCounter).toBe(counter);
  });
});

describe('D9: zoomBy needs a measured viewport', () => {
  it('is a no-op before the canvas has reported its size', () => {
    s().loadProject(tree('zoom'));
    s().setViewport(0, 0);
    s().setView({ scale: 1, tx: 0, ty: 0 });

    s().zoomBy(2);

    expect(s().view).toEqual({ scale: 1, tx: 0, ty: 0 });
  });

  it('still zooms around the measured centre', () => {
    s().loadProject(tree('zoom2'));
    s().setViewport(1200, 800);
    s().setView({ scale: 1, tx: 0, ty: 0 });

    s().zoomBy(2);

    expect(s().view).toEqual({ scale: 2, tx: -600, ty: -400 });
  });
});

describe('D11: undo closes an open interaction', () => {
  it('drops the transaction so the next edit is recorded normally', () => {
    s().loadProject(tree('undo-mid'));
    const a = tipId(s().project);
    s().apply((d) => { d.nodes[a].label = 'A2'; });
    s().beginInteraction();
    s().live((d) => { d.nodes[a].position = { x: 5, y: 5 }; d.nodes[a].pinned = true; });

    s().undo();

    expect(s().interactionBase).toBeNull();
    expect(s().project.nodes[a].label).toBe('A');

    const before = s().past.length;
    s().apply((d) => { d.nodes[a].label = 'A3'; });
    expect(s().past.length).toBe(before + 1);

    s().commitInteraction();
    expect(s().interactionBase).toBeNull();
    // Undo returns to the document the shortcut left behind, not to a stale
    // pre-gesture snapshot that still contains the undone edit.
    s().undo();
    expect(s().project.nodes[a].label).toBe('A');
  });

  it('aborts the gesture when there is no older state to restore', () => {
    s().loadProject(tree('undo-mid-empty'));
    const a = tipId(s().project);
    // A freshly loaded document still has one history row; this case is about an
    // empty stack, so clear it explicitly.
    useStore.setState({ past: [], future: [] });
    s().beginInteraction();
    s().live((d) => { d.nodes[a].label = 'LIVE'; });

    s().undo();

    expect(s().interactionBase).toBeNull();
    expect(s().project.nodes[a].label).toBe('A');
  });
});

describe('D12: the style-preset highlight follows undo', () => {
  it('clears the applied preset when the document reverts', () => {
    const project = tree('preset');
    s().loadProject(project);
    const dark = STYLE_PRESETS.find((p) => p.id === 'dark')!;
    s().apply((d) => applyStylePreset(d, dark));
    s().setStylePresetId('dark');
    expect(s().stylePresetId).toBe('dark');

    s().undo();

    // The default document style is not one of the presets (its stroke/branch
    // colours differ), so "no preset" is the honest answer after the revert.
    expect(s().stylePresetId).toBeNull();
  });
});
