// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
// Corner minimap: a scaled overview of the whole tree with a rectangle marking
// the current viewport. Click or drag anywhere on it to recentre the main view.
// Rendered as an overlay inside the canvas wrapper (it needs the live layout,
// view transform and viewport size).

import { memo, useEffect, useMemo, useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useStore } from '../model/store';
import { getLiveView } from './liveView';
import type { LayoutResult } from '../layout/autoLayout';
import type { Point, TreeNode, ViewTransform } from '../model/types';
import { S } from '../ui/strings';

const M = 10;
const PAD = 4; // CSS padding inside the card

/** Default footprint; shrinks with the canvas so a phone-width view is not
 *  dominated by its own overview (2026-11-15 ID-40). */
const MINIMAP_W = 178;
const MINIMAP_H = 128;

/** Ceiling on rendered branch segments; above it the minimap is sub-pixel anyway. */
const MAX_MINIMAP_SEGMENTS = 480;

export const Minimap = memo(function Minimap({
  layout,
  nodes,
  size,
  setView,
}: {
  layout: LayoutResult;
  nodes: Record<string, TreeNode>;
  size: { w: number; h: number };
  setView: (v: ViewTransform) => void;
}) {
  // The minimap viewport rectangle follows the COMMITTED view, which the
  // canvas updates at low frequency during a wheel burst (and once when it
  // ends). It therefore re-renders a handful of times per gesture instead of
  // on every wheel tick — subscribing in this leaf keeps the cost out of the
  // tree canvas.
  const view = useStore((s) => s.view);
  // Footprint follows the CANVAS width: a small window gets a smaller overview
  // (the old fixed 178×128 was ~40% of a 375 px phone canvas).
  const W = size.w > 0 && size.w < 480 ? 124 : size.w < 760 ? 152 : MINIMAP_W;
  const H = Math.round((W * MINIMAP_H) / MINIMAP_W);
  const b = layout.bounds;
  const treeW = Math.max(1, b.maxX - b.minX);
  const treeH = Math.max(1, b.maxY - b.minY);
  const k = Math.min((W - 2 * M) / treeW, (H - 2 * M) / treeH);
  const offX = (W - treeW * k) / 2;
  const offY = (H - treeH * k) / 2;
  const toMap = (x: number, y: number): Point => ({
    x: offX + (x - b.minX) * k,
    y: offY + (y - b.minY) * k,
  });

  // Branch segments in minimap coords; recomputed only when the layout changes.
  const segs = useMemo(() => {
    const out: { x1: number; y1: number; x2: number; y2: number }[] = [];
    for (const id of layout.visible) {
      const n = nodes[id];
      if (!n?.parentId || !layout.visible.has(n.parentId)) continue;
      const from = layout.positions.get(n.parentId);
      const to = layout.positions.get(id);
      if (!from || !to) continue;
      const a = toMap(from.x, from.y);
      const c = toMap(to.x, to.y);
      out.push({ x1: a.x, y1: a.y, x2: c.x, y2: c.y });
    }
    return out;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- toMap is a pure projection re-derived from layout/W/H, which are already listed.
  }, [layout, nodes, W, H]);

  // Teardown for an in-progress drag; invoked on unmount so the window
  // mousemove/mouseup listeners can't outlive the component (memory leak).
  const dragCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => dragCleanup.current?.(), []);

  // The minimap is only ~178x128 px, so beyond a few hundred branches the extra
  // detail is sub-pixel — yet every segment became a React element rebuilt on each
  // drag frame, because `layout` changes identity whenever the dragged subtree
  // moves. Sampling evenly keeps the same silhouette for a fraction of the work.
  const drawnSegs = useMemo(() => {
    if (segs.length <= MAX_MINIMAP_SEGMENTS) return segs;
    const stride = segs.length / MAX_MINIMAP_SEGMENTS;
    const out: typeof segs = [];
    for (let i = 0; i < MAX_MINIMAP_SEGMENTS; i += 1) out.push(segs[Math.floor(i * stride)]);
    return out;
  }, [segs]);

  if (segs.length === 0) return null;

  // Current viewport as a world-space rectangle mapped into the minimap; only
  // available once the canvas has been measured (and the scale is usable).
  const hasView = size.w > 0 && size.h > 0 && view.scale > 0;
  const r0 = hasView ? toMap((0 - view.tx) / view.scale, (0 - view.ty) / view.scale) : null;
  const r1 = hasView
    ? toMap((size.w - view.tx) / view.scale, (size.h - view.ty) / view.scale)
    : null;

  const navTo = (clientX: number, clientY: number, rect: DOMRect) => {
    if (!hasView) return;
    // Use the live scale: a click that lands within the wheel burst's idle
    // window must keep the zoom the user can already see, not snap back to the
    // last committed value.
    const scale = getLiveView(useStore.getState().view).scale;
    const worldX = b.minX + (clientX - rect.left - offX) / k;
    const worldY = b.minY + (clientY - rect.top - offY) / k;
    setView({
      scale,
      tx: size.w / 2 - worldX * scale,
      ty: size.h / 2 - worldY * scale,
    });
  };

  const endDrag = () => {
    const cleanup = dragCleanup.current;
    dragCleanup.current = null;
    cleanup?.();
  };

  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    e.stopPropagation();
    // Pointer capture keeps a drag alive when the cursor leaves the tiny card;
    // pointercancel/lostpointercapture end it on a system gesture instead of
    // leaving the window listeners behind (they used to outlive the gesture).
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer is already gone */
    }
    const rect = e.currentTarget.getBoundingClientRect();
    navTo(e.clientX, e.clientY, rect);
    const move = (ev: PointerEvent) => navTo(ev.clientX, ev.clientY, rect);
    const finish = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('blur', finish);
      dragCleanup.current = null;
    };
    dragCleanup.current = finish;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('blur', finish);
  };

  // Keyboard panning: the minimap is the mouse-only navigation surface, so a
  // keyboard user had no way to move the view at all. Arrows shift by 10% of a
  // viewport (40% with Shift); stopPropagation keeps the canvas arrow-nudge
  // (which moves the selected NODE) out of it.
  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    if (!hasView || !e.key.startsWith('Arrow')) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? 0.4 : 0.1;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    setView({
      scale: view.scale,
      tx: view.tx - dx * size.w,
      ty: view.ty - dy * size.h,
    });
  };

  return (
    <svg
      className="minimap"
      width={W}
      height={H}
      role="application"
      tabIndex={0}
      aria-label={S.canvasControls.minimapAria}
      onPointerDown={onDown}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onKeyDown={onKeyDown}
    >
      <title>{S.canvasControls.minimapHint}</title>
      <rect className="minimap-bg" x={PAD} y={PAD} width={W - 2 * PAD} height={H - 2 * PAD} rx={0} />
      {drawnSegs.map((s, i) => (
        <line key={i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} className="minimap-branch" />
      ))}
      {r0 && r1 && (
        <rect
          className="minimap-view"
          x={Math.min(r0.x, r1.x)}
          y={Math.min(r0.y, r1.y)}
          width={Math.abs(r1.x - r0.x)}
          height={Math.abs(r1.y - r0.y)}
        />
      )}
    </svg>
  );
});
