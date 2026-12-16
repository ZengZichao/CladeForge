// Width of the window in the CSS pixels the app actually has room for.
//
// 偏好 › 界面缩放 applies UI scale with CSS `zoom`, which enlarges every child
// WITHOUT shrinking the layout viewport: media queries and `window.innerWidth`
// keep reporting the unzoomed width, so a 1440 px window at 130 % has ~1108 px
// of content space while every breakpoint still reads 1440. The header already
// compensates for this (App's `data-header-compact`); the workspace breakpoints
// and the panel-width cap used the raw width and therefore kept both side panels
// inline in a space that cannot hold them.

import { useEffect, useState } from 'react';

/** Same event Preferences dispatches after writing the zoom. */
export const UI_SCALE_EVENT = 'cladeforge:ui-scale-change';

/** Effective layout width in CSS px (unzoomed window width / UI zoom). */
export function effectiveViewportWidth(): number {
  if (typeof window === 'undefined') return 1280;
  const zoom =
    typeof document === 'undefined'
      ? 1
      : Number.parseFloat(window.getComputedStyle(document.documentElement).zoom) || 1;
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return window.innerWidth / safeZoom;
}

/** Re-renders when the window is resized or the UI scale changes. */
export function useEffectiveViewportWidth(): number {
  const [width, setWidth] = useState(effectiveViewportWidth);
  useEffect(() => {
    const sync = () => setWidth(effectiveViewportWidth());
    sync();
    window.addEventListener('resize', sync);
    window.addEventListener('cladeforge:ui-scale-change', sync);
    return () => {
      window.removeEventListener('resize', sync);
      window.removeEventListener('cladeforge:ui-scale-change', sync);
    };
  }, []);
  return width;
}
