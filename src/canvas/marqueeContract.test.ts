// @vitest-environment jsdom
// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
/**
 * B1 (UI_UX_REVIEW 2026-11-15) regression guard: the rubber-band (marquee)
 * selection rect is drawn in SCREEN space — it is a DIRECT CHILD of the canvas
 * <svg>, never inside the world transform group. The review found the rect
 * merged into the world <g>, so at 126% zoom the visible rectangle drifted
 * 63/257 px from the pointer box and scaled 1.26×.
 *
 * The test drives a real Shift+background drag on the mounted canvas at a
 * non-1 zoom and measures the rendered rect against the pointer coordinates,
 * then checks where it sits in the tree — the failure mode is geometric, so the
 * assertion is too.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TreeCanvas } from './TreeCanvas';
import { useStore } from '../model/store';
import { parseNewick } from '../io/newick';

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

afterEach(cleanup);

function mountCanvas(): SVGSVGElement {
  cleanup();
  const project = parseNewick('((A:1,B:1)X:1,(C:1,D:1)Y:1)Root;', 'marquee-b1');
  project.layout.type = 'rectangular-cladogram';
  project.layout.orientation = 'LR';
  s().loadProject(project);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(TreeCanvas)));
  const svg = host.querySelector('svg[role="tree"]');
  if (!(svg instanceof SVGSVGElement)) throw new Error('canvas svg not mounted');
  return svg;
}

/** The marquee rect: a direct child of the svg that is not the background. */
function marqueeRect(svg: SVGSVGElement): SVGRectElement | null {
  for (const child of Array.from(svg.children)) {
    if (child.tagName.toLowerCase() !== 'rect') continue;
    if (child.getAttribute('data-role') === 'background') continue;
    return child as SVGRectElement;
  }
  return null;
}

const ZOOM = 1.26;

describe('B1: the marquee rect renders outside the world transform', () => {
  it('a Shift+background drag draws the rect as a direct svg child, in screen px', () => {
    const svg = mountCanvas();
    const world = svg.querySelector('g[data-role="world"]');
    expect(world, 'TreeCanvas renders one world transform group').not.toBeNull();
    expect(marqueeRect(svg), 'no marquee before the gesture').toBeNull();

    // A zoomed, panned view: a world-space rect would now be offset by (tx, ty)
    // and stretched by the scale, which is exactly the B1 drift.
    act(() => s().setView({ tx: 40, ty: 25, scale: ZOOM }));
    expect(world!.getAttribute('transform')).toBe(`translate(40 25) scale(${ZOOM})`);

    const background = svg.querySelector('rect[data-role="background"]') as SVGRectElement;
    const pointer = (type: string, clientX: number, clientY: number) =>
      act(() => {
        background.dispatchEvent(
          new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX,
            clientY,
            button: 0,
            shiftKey: true,
          }),
        );
      });

    // Far from every node: a press near one would start a node press instead.
    pointer('pointerdown', 700, 500);
    pointer('pointermove', 860, 600);

    const rect = marqueeRect(svg);
    expect(rect, 'TreeCanvas renders a marquee rect while the gesture is live').not.toBeNull();
    // Screen space: a direct child of <svg>, NOT a descendant of the world group.
    expect(rect!.parentNode).toBe(svg);
    expect(world!.contains(rect!)).toBe(false);
    expect(svg.querySelector('g[data-role="world"] rect[stroke-dasharray="4 3"]')).toBeNull();
    // And the geometry IS the pointer box, untouched by the pan and the zoom.
    expect(Number(rect!.getAttribute('x'))).toBe(700);
    expect(Number(rect!.getAttribute('y'))).toBe(500);
    expect(Number(rect!.getAttribute('width'))).toBe(160);
    expect(Number(rect!.getAttribute('height'))).toBe(100);
    // Primary ink, not the surface token (which resolved to near-white).
    expect(rect!.getAttribute('stroke')).toBe('var(--primary)');
    expect(rect!.getAttribute('fill')).toBe('var(--primary)');
    // Painted above the tree: the world group comes first in document order.
    const children = Array.from(svg.children);
    expect(children.indexOf(world as Element)).toBeLessThan(children.indexOf(rect!));

    pointer('pointerup', 860, 600);
    expect(marqueeRect(svg), 'the rect is gone once the gesture ends').toBeNull();
  });
});
