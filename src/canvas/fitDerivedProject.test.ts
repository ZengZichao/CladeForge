// @vitest-environment jsdom
// D10 regression: fit-to-view must measure the document the canvas actually
// draws. In the reconciliation species editor the canvas renders
// `prepareEmbeddedSpeciesDoc(project)` (which turns a circular species tree into
// a cladogram), while the fit used to measure the RAW store document — a tree
// that is not on screen, so the zoom was computed from the wrong label geometry.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TreeCanvas } from './TreeCanvas';
import { boundsWithLabels } from './labelBounds';
import { fitView } from './coords';
import { computeEmbeddedSpeciesLayout, prepareEmbeddedSpeciesDoc } from '../layout/embeddedRecon';
import { useStore } from '../model/store';
import { parseNewick } from '../io/newick';
import type { Project } from '../model/types';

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

afterEach(() => {
  const mounted = root;
  const box = host;
  root = null;
  host = null;
  if (mounted) act(() => mounted.unmount());
  box?.remove();
});

/** A wide circular tree: the circular label geometry differs from the cladogram
 *  the species editor actually renders. */
function bigCircularTree(id: string): Project {
  const tips = Array.from({ length: 20 }, (_, i) => `Taxon_with_a_rather_long_name_${i}:1`);
  const groups: string[] = [];
  for (let g = 0; g < 4; g += 1) {
    groups.push(`(${tips.slice(g * 5, g * 5 + 5).join(',')})Clade${g}:1`);
  }
  const tree = parseNewick(`(${groups.slice(0, 2).join(',')},${groups.slice(2).join(',')})Root;`, id);
  tree.layout.type = 'circular';
  tree.layout.orientation = 'LR';
  return tree;
}

const wait = (ms: number) =>
  act(async () => {
    await new Promise<void>((r) => setTimeout(r, ms));
  });

describe('D10: fit uses the derived document geometry', () => {
  it('fits the prepared species document, not the raw circular one', async () => {
    const s = () => useStore.getState();
    s().loadProject(bigCircularTree('d10'));
    // Enter the reconciliation species editor: TreeCanvas prepares the document.
    useStore.setState({ reconMode: true, reconEditTarget: 'species' });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(createElement(TreeCanvas)));
    await wait(400);

    const raw = s().project;
    const derived = prepareEmbeddedSpeciesDoc(raw);
    const layout = computeEmbeddedSpeciesLayout(derived);
    const maxScale = s().fitMaxScale ?? 8;
    const derivedFit = fitView(
      boundsWithLabels(derived, layout.positions, layout.visible, layout.bounds),
      900,
      600,
      undefined,
      maxScale,
    );
    const rawFit = fitView(
      boundsWithLabels(raw, layout.positions, layout.visible, layout.bounds),
      900,
      600,
      undefined,
      maxScale,
    );

    expect(rawFit).not.toEqual(derivedFit);
    expect(s().view.scale).toBeCloseTo(derivedFit.scale, 6);
    expect(s().view.tx).toBeCloseTo(derivedFit.tx, 6);
    expect(s().view.ty).toBeCloseTo(derivedFit.ty, 6);
  });
});
