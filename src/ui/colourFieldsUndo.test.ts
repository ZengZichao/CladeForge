// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
// @vitest-environment jsdom
/**
 * One colour interaction, one undo step, in every panel.
 *
 * `ColorField` coalesces a picker drag into a single commit, and every panel that
 * colours something routes through it. A raw `<input type="color" onChange={apply…}>`
 * in the 性状 state swatches, the 性状 low/high gradient ends or the 时间
 * environmental event colour fires `onChange` for every pixel of the native drag,
 * so one adjustment there burns dozens of the 100 history slots — in exactly the
 * panels a user drags through when styling a figure.
 *
 * These tests drive the REAL panels: a 30-frame drag plus the pointer release must
 * leave exactly one undo step behind, carrying the final colour. The last test
 * renders both panels and inspects every colour input they mount, so a raw input
 * reintroduced in the markup has to show up as an unbuffered control in the DOM.
 *
 * (`createElement` rather than JSX: vitest's `include` pattern covers `src/` files
 * ending in `.test.ts` only, so a `.tsx` test file is never collected.)
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CharacterPanel } from './CharacterPanel';
import { TimePanel } from './TimePanel';
import { useStore } from '../model/store';
import { useToasts } from './toast';
import { newCharacter } from '../model/characters';
import { S } from './strings';
import { parseNewick } from '../io/newick';
import type { Project } from '../model/types';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The character editor scrolls itself into view on open; jsdom has no layout.
Element.prototype.scrollIntoView = function scrollIntoView(): void {
  /* no-op */
};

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

// --- the picker, as the OS drives it ------------------------------------------

const nativeValueSetter = Object.getOwnPropertyDescriptor(
  HTMLInputElement.prototype,
  'value',
)!.set!;

/** One pixel of a native colour drag: write through the prototype setter so React
 *  does not treat the following `input` event as "no change". */
function dragTo(el: HTMLInputElement, value: string): void {
  nativeValueSetter.call(el, value);
  act(() => {
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function fire(el: HTMLInputElement, type: string): void {
  act(() => {
    el.dispatchEvent(new Event(type, { bubbles: true }));
  });
}

/** A full interaction: 30 frames of the sweep, then the release. */
function pickFullDrag(el: HTMLInputElement, to: string): void {
  for (let i = 0; i < 30; i += 1) {
    const hex = i.toString(16).padStart(2, '0');
    dragTo(el, `#${hex}${hex}${hex}`);
  }
  dragTo(el, to);
  fire(el, 'pointerup');
}

function colorInputs(scope?: Element): HTMLInputElement[] {
  const root0 = scope ?? host;
  return Array.from(root0!.querySelectorAll('input[type="color"]'));
}

const s = () => useStore.getState();
const stepCount = () => s().past.length;

// --- documents ----------------------------------------------------------------

const SWATCH = '#00ff44';

function projectWithCharacters(id: string): { project: Project; discrete: string; continuous: string } {
  const p = parseNewick('((A,B),(C,D));', id);
  const discrete = newCharacter('离散性状');
  const continuous = newCharacter('连续性状');
  continuous.type = 'continuous';
  continuous.states = [];
  continuous.lowColor = '#dbeafe';
  continuous.highColor = '#1e3a8a';
  p.characters.push(discrete, continuous);
  for (const n of Object.values(p.nodes)) {
    if (n.childrenIds.length === 0) n.charStates = { [discrete.id]: discrete.states[0].id };
  }
  return { project: p, discrete: discrete.id, continuous: continuous.id };
}

function datedProjectWithEvent(id: string): { project: Project; eventId: string } {
  const p = parseNewick('((A,B),(C,D));', id);
  for (const n of Object.values(p.nodes)) n.age = 20;
  p.nodes[p.rootId].age = 100;
  const eventId = 'env-1';
  p.environmentalEvents.push({
    id: eventId,
    label: '示例界线',
    from: 66,
    to: 66,
    color: '#f59e0b',
  });
  p.layout.type = 'time-calibrated';
  return { project: p, eventId };
}

/** Click the Nth “编辑” button in the character list (open that character). */
function openCharacterEditor(index: number): void {
  const buttons = Array.from(host!.querySelectorAll('button'));
  const target = buttons.filter((b) => b.textContent?.trim() === S.character.edit)[index];
  if (!target) throw new Error(`no character-edit button at ${index}`);
  act(() => {
    (target as HTMLButtonElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('every colour picker commits one undo step', () => {
  beforeEach(() => {
    useToasts.setState({ toasts: [] });
    localStorage.clear();
  });

  afterEach(cleanup);

  it('a state swatch drag in the 性状 panel is one step, carrying the final colour', () => {
    const { project, discrete } = projectWithCharacters('c4-state');
    const original = project.characters[0].states[0].color;
    s().loadProject(project);
    const before = stepCount();
    mount(createElement(CharacterPanel, { onOpenMatrix: () => {} }));
    openCharacterEditor(0);
    expect(colorInputs().length).toBe(2); // one swatch per declared state

    pickFullDrag(colorInputs()[0], SWATCH);

    expect(stepCount()).toBe(before + 1);
    expect(s().project.characters.find((c) => c.id === discrete)!.states[0].color).toBe(SWATCH);
    act(() => s().undo());
    expect(s().project.characters.find((c) => c.id === discrete)!.states[0].color).toBe(original);
    expect(stepCount()).toBe(before);
  });

  it('the gradient ends of a continuous character are one step each, not one per pixel', () => {
    const { project, continuous } = projectWithCharacters('c4-ramp');
    s().loadProject(project);
    const before = stepCount();
    mount(createElement(CharacterPanel, { onOpenMatrix: () => {} }));
    openCharacterEditor(1);
    const [low, high] = colorInputs();
    expect([low, high].filter(Boolean).length).toBe(2);

    pickFullDrag(low, SWATCH);
    expect(stepCount()).toBe(before + 1);
    pickFullDrag(high, '#101010');
    expect(stepCount()).toBe(before + 2);
    const c = s().project.characters.find((x) => x.id === continuous)!;
    expect([c.lowColor, c.highColor]).toEqual([SWATCH, '#101010']);
  });

  it('the swatches carry an accessible name through ColorField', () => {
    const { project } = projectWithCharacters('c4-a11y');
    s().loadProject(project);
    mount(createElement(CharacterPanel, { onOpenMatrix: () => {} }));
    openCharacterEditor(0);
    for (const input of colorInputs()) {
      expect(input.getAttribute('aria-label')).toBeTruthy();
    }
    // The hex readout is an editable input now: the live value sits in its
    // `value`, not in the node's text content.
    const hexInputs = Array.from(host!.querySelectorAll('input.color-hex')) as HTMLInputElement[];
    expect(hexInputs.length).toBeGreaterThan(0);
    for (const h of hexInputs) expect(h.value).toMatch(/#[0-9a-f]{6}/i);
  });

  it('an environmental-event colour in the 时间 panel is one step', () => {
    const { project, eventId } = datedProjectWithEvent('c4-env');
    s().loadProject(project);
    const before = stepCount();
    mount(createElement(TimePanel));
    // 用户反馈: submodules start collapsed — expand 环境事件 to reach its rows.
    const toggle = Array.from(host!.querySelectorAll('button.section-toggle')).find((b) =>
      b.textContent?.includes(S.layoutPanel.envSection),
    ) as HTMLButtonElement | undefined;
    if (!toggle) throw new Error('no 环境事件 section toggle');
    act(() => {
      toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const swatch = colorInputs()[0];
    expect(swatch.disabled, 'time data present, so the control is enabled').toBe(false);

    pickFullDrag(swatch, SWATCH);

    expect(stepCount()).toBe(before + 1);
    expect(s().project.environmentalEvents.find((e) => e.id === eventId)!.color).toBe(SWATCH);
  });

  it('every colour input the two panels render is the buffered ColorField', () => {
    // The rendered DOM is the contract: a colour input that is NOT inside a
    // `div.color-field` (and therefore has no paired hex editor and no release
    // to flush on) is a raw input — the flood back in another panel.
    const buffered = (input: HTMLInputElement): boolean => {
      const wrapper = input.closest('.color-field');
      if (!wrapper) return false;
      const hex = wrapper.querySelector('input.color-hex') as HTMLInputElement | null;
      return !!hex && hex !== input && !!input.getAttribute('aria-label');
    };

    // 性状: the state swatches (one per declared state) and the gradient ends.
    const { project } = projectWithCharacters('c4-noraw');
    s().loadProject(project);
    mount(createElement(CharacterPanel, { onOpenMatrix: () => {} }));
    openCharacterEditor(0);
    const stateSwatches = colorInputs();
    expect(stateSwatches.length, 'one swatch per declared state').toBe(2);
    for (const input of stateSwatches) expect(buffered(input)).toBe(true);

    // And they ARE buffered: one picker frame reaches the store only on release
    // (a raw `onChange={apply}` would commit on the very first frame).
    const before = stepCount();
    dragTo(stateSwatches[0], SWATCH);
    expect(stepCount(), 'no commit while the drag is in flight').toBe(before);
    fire(stateSwatches[0], 'pointerup');
    expect(stepCount(), 'the release commits exactly once').toBe(before + 1);

    openCharacterEditor(1);
    const gradientEnds = colorInputs();
    expect(gradientEnds.length, 'low + high gradient ends').toBe(2);
    for (const input of gradientEnds) expect(buffered(input)).toBe(true);

    // 时间: the environmental-event colour, in its collapsed-by-default section.
    const dated = datedProjectWithEvent('c4-noraw-time');
    cleanup();
    act(() => s().loadProject(dated.project));
    mount(createElement(TimePanel));
    // Every section opens, so a colour field in any other section is inspected
    // too instead of being skipped for being out of sight.
    for (const toggle of Array.from(host!.querySelectorAll('button.section-toggle'))) {
      if (toggle.getAttribute('aria-expanded') === 'false') {
        act(() => {
          toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });
      }
    }
    const timeSwatches = colorInputs();
    expect(timeSwatches.length, 'the environmental event row').toBeGreaterThan(0);
    for (const input of timeSwatches) expect(buffered(input)).toBe(true);
  });
});
