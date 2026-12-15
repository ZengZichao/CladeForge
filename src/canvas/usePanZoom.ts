// Small hooks/helpers for canvas navigation.

import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { isImeComposing } from '../ui/imeGuard';
import type { Point } from '../model/types';

/** Screen-space point (relative to the SVG top-left) for a pointer/wheel event. */
export function eventScreenPoint(
  svg: SVGSVGElement,
  e: { clientX: number; clientY: number },
): Point {
  const rect = svg.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

/**
 * True when Space belongs to the focused control rather than to canvas panning.
 * Buttons, links, selects and ARIA widgets activate on Space; claiming it there
 * cancelled the browser's native activation for every one of them (the canvas
 * pan modifier runs on `window` and used to skip only text inputs).
 */
export function spaceBelongsToTarget(el: EventTarget | null): boolean {
  const node = el as HTMLElement | null;
  if (!node) return false;
  if (node.isContentEditable) return true;
  const tag = node.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'SUMMARY') {
    return true;
  }
  if (tag === 'A' && (node as HTMLAnchorElement).hasAttribute('href')) return true;
  return node.closest?.('[role="button"],[role="menuitem"],[role="option"],[role="tab"],[role="switch"]') !== null;
}

/**
 * Tracks whether the space bar is currently held (temporary pan modifier).
 *
 * Returns `[ref, held]`: the ref is what the pointer gesture reads (it must not
 * re-render mid-gesture), while `held` is a rendering-state mirror so the canvas
 * can paint the `grab` affordance. The old effect keyed on `ref.current`, which
 * never changes, so the cursor was never shown.
 */
export function useSpaceHeld(): [MutableRefObject<boolean>, boolean] {
  const held = useRef(false);
  const [down, setDown] = useState(false);
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      // Space accepts the highlighted IME candidate. While a composition is
      // open the keystroke belongs to the input method, so panning must not
      // claim it (and must not preventDefault it away from the composition).
      if (isImeComposing(e)) return;
      if (e.code === 'Space' && !spaceBelongsToTarget(e.target)) {
        held.current = true;
        setDown(true);
        e.preventDefault();
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        held.current = false;
        setDown(false);
      }
    };
    // If focus leaves the window while Space is down (e.g. Alt-Tab), the keyup
    // never arrives here and the flag would stay stuck true. Reset defensively.
    const reset = () => {
      held.current = false;
      setDown(false);
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', reset);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', reset);
      document.removeEventListener('visibilitychange', reset);
    };
  }, []);
  return [held, down];
}

/**
 * Attaches a non-passive wheel listener so we can call preventDefault (React's
 * onWheel is passive in some browsers). `handler` receives the native event.
 */
export function useWheel(
  ref: MutableRefObject<Element | null>,
  handler: (e: WheelEvent) => void,
): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const listener = (e: Event) => handler(e as WheelEvent);
    el.addEventListener('wheel', listener, { passive: false });
    return () => el.removeEventListener('wheel', listener);
  }, [ref, handler]);
}
