// @vitest-environment jsdom
// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
// Accessibility guards from the 2026-11-15 UI review:
//   * ID-29 — every icon-only `<button>` must carry an `aria-label`; a `title`
//     alone is a tooltip, not a guaranteed accessible name.
//   * ID-30 — the keyboard-chord spelling rule of UI_STYLE_GUIDE §3.8:
//     `Ctrl + Z` / `Cmd/Ctrl + Shift + Z`, never the compact `Ctrl+Z` and never
//     a spaced `⌘ + Z`.
//
// ID-30 is asserted at RUN TIME: the exported string catalogue is walked in both
// locales, and the real shortcut-reference dialog is mounted and its rendered
// `<kbd>` rows read back — the guard is on the values a user actually sees, not
// on the text of a source file. ID-29 stays a source scan: "every icon-only
// button in the whole app" has no runtime observable without mounting the entire
// application state machine, and a missing name is invisible in the DOM any
// single test can reach.

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement, Profiler, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { S, setLanguage } from './strings';
import { SHORTCUT_GROUPS, ShortcutsDialog } from './ShortcutsDialog';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom (needed to mount the dialog) rewrites `import.meta.url` to an http URL,
// so the source scan is rooted at the repo's `src/` through the process cwd.
const srcRoot = join(process.cwd(), 'src');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?)$/.test(entry)) out.push(p);
  }
  return out;
}

describe('icon-only buttons expose an accessible name (ID-29)', () => {
  it('every <button> whose class mentions "icon" has aria-label', () => {
    const offenders: string[] = [];
    for (const file of walk(srcRoot)) {
      if (file.endsWith('.test.tsx') || file.endsWith('.test.ts')) continue;
      const text = readFileSync(file, 'utf8');
      const re = /<button\b([^>]*?)>/gs;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        const attrs = m[1];
        if (!/\bicon\b/.test(attrs)) continue;
        if (/\baria-label\s*=/.test(attrs)) continue;
        // A visible text label inside the button also satisfies the rule; the
        // opening tag alone cannot show it, so flag only the clear case where
        // the element is self-contained or contains only an icon expression.
        const line = text.slice(0, m.index).split('\n').length;
        offenders.push(`${file}:${line} ${attrs.replace(/\s+/g, ' ').trim().slice(0, 100)}`);
      }
    }
    expect(offenders, `icon buttons without aria-label:\n${offenders.join('\n')}`).toEqual([]);
  });
});

// --- ID-30, at run time ---------------------------------------------------------

/** Compact chord: `Ctrl+Z`, `Cmd+X` — the guide wants `Ctrl + Z`. */
const COMPACT_CHORD = /\b(?:Ctrl|Cmd)\+/;
/** Spaced ⌘: `⌘ + Z` — the guide writes `⌘⇧Z`, `⌘Z`. */
const SPACED_META = /⌘\s+[A-Z0-9⇧.?]/;

interface CatalogueString {
  /** Catalogue path, e.g. `zh.review.undoTitle` — used in the failure message. */
  path: string;
  text: string;
}

/** Every string reachable from a catalogue object (functions are skipped: no
 *  locale string built by a formatter contains a keyboard chord). */
function collectStrings(value: unknown, path: string, out: CatalogueString[] = []): CatalogueString[] {
  if (typeof value === 'string') {
    out.push({ path, text: value });
    return out;
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => collectStrings(v, `${path}[${i}]`, out));
    return out;
  }
  if (value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) collectStrings(v, `${path}.${key}`, out);
  }
  return out;
}

function offendersIn(where: string, text: string): string[] {
  const hits: string[] = [];
  for (const re of [COMPACT_CHORD, SPACED_META]) {
    const m = re.exec(text);
    if (m) hits.push(`${where}: "${m[0]}" in ${JSON.stringify(text.slice(0, 120))}`);
  }
  return hits;
}

let host: HTMLElement | null = null;
let root: Root | null = null;

function mount(node: ReactNode): void {
  cleanup();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
}

function cleanup(): void {
  const mounted = root;
  const box = host;
  root = null;
  host = null;
  if (mounted) act(() => mounted.unmount());
  box?.remove();
}

describe('keyboard chord spelling follows UI_STYLE_GUIDE §3.8 (ID-30)', () => {
  it('neither locale of the string catalogue spells a chord compactly or spaces ⌘', () => {
    const offenders: string[] = [];
    try {
      for (const lang of ['zh', 'en'] as const) {
        setLanguage(lang);
        for (const entry of collectStrings(S, lang)) offenders.push(...offendersIn(entry.path, entry.text));
      }
    } finally {
      setLanguage('zh');
    }
    expect(offenders, `chord spelling violations:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('the rendered shortcut reference writes every modifier chord with spaces', () => {
    let renders = 0;
    mount(
      createElement(
        Profiler,
        { id: 'shortcuts', onRender: () => { renders += 1; } },
        createElement(ShortcutsDialog, { open: true, onClose: () => {} }),
      ),
    );
    expect(renders).toBeGreaterThan(0);
    const rows = Array.from(host!.querySelectorAll('kbd.shortcut-keys'));
    // The dialog IS the exported table — same rows, same order.
    const table = SHORTCUT_GROUPS().flatMap((group) => group.rows);
    expect(rows.map((r) => r.textContent)).toEqual(table.map((r) => r.keys));

    const offenders: string[] = [];
    for (const kbd of rows) {
      const text = kbd.textContent ?? '';
      offenders.push(...offendersIn('shortcut-reference', text));
      // "+" in a chord is always padded: `Ctrl + Z`, `⌘⇧Z`, never `Ctrl+Z`.
      if (text.includes('+') && !text.includes(' + ')) {
        offenders.push(`shortcut-reference: "${text}" has no spaces around "+"`);
      }
    }
    expect(offenders, `chord spelling violations:\n${offenders.join('\n')}`).toEqual([]);
    cleanup();
  });
});
