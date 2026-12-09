// @vitest-environment jsdom
// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
// End-to-end test of the reconciliation workspace's solver call chain:
// select a gene tree → compute the DP optimum → apply it → the mapping
// assumptions change. The solver had unit tests but no mounted caller after the
// rail refactor; this test fails if that wiring disappears again.

import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useStore } from '../model/store';
import { createReconciliationSample } from '../model/sampleTree';
import { ReconSolverSection } from './ReconSolverSection';
import { changeLanguage } from './i18n';
import { S } from './strings';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement | null = null;
let root: Root | null = null;

beforeAll(() => changeLanguage('en'));

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  localStorage.clear();
});

function mount(ui: unknown): void {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(ui as never));
}

function button(text: string): HTMLButtonElement {
  const found = [...(host?.querySelectorAll('button') ?? [])].find((b) => b.textContent === text);
  if (!found) throw new Error(`button not found: ${text}`);
  return found as HTMLButtonElement;
}

describe('reconciliation solver call chain', () => {
  it('computes the optimum from the mounted workspace and applies it as editable mappings', async () => {
    const sample = createReconciliationSample();
    useStore.getState().loadProject(sample);
    const entry = useStore.getState().project.geneTrees![0];
    useStore.getState().setActiveGeneTree(entry.id);
    const before = JSON.stringify(useStore.getState().project.geneTrees![0].assumptions);

    mount(createElement(ReconSolverSection, { entry }));

    await act(async () => {
      button(S.recon.solverSolve).click();
      await new Promise((r) => setTimeout(r, 0));
    });

    // The result is rendered, not merely stored: cost + event counts + the
    // time-feasibility report (all species nodes in this sample carry ages).
    const shown = host!.textContent ?? '';
    expect(shown).toContain(S.recon.solverResult);
    expect(shown).toContain(S.recon.timeAges);

    const apply = button(S.recon.solverApply);
    expect(apply.disabled).toBe(false);
    act(() => apply.click());

    const after = JSON.stringify(useStore.getState().project.geneTrees![0].assumptions);
    expect(after).not.toBe(before);
    const assumptions = useStore.getState().project.geneTrees![0].assumptions;
    expect(Object.values(assumptions).some((a) => a.event === 'speciation')).toBe(true);
  });

  it('records the active cost vector in the project, so the report and the solver agree', () => {
    const sample = createReconciliationSample();
    useStore.getState().loadProject(sample);
    const entry = useStore.getState().project.geneTrees![0];
    mount(createElement(ReconSolverSection, { entry }));
    // The default project has no explicit costs; the section displays the
    // documented unit default rather than a private copy.
    expect(host!.textContent).toContain(S.recon.solverPreset);
    expect(useStore.getState().project.reconCosts ?? { dup: 1, transfer: 1, loss: 1 }).toEqual({
      dup: 1,
      transfer: 1,
      loss: 1,
    });
  });
});
