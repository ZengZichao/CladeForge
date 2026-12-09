// @vitest-environment node
// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
// End-to-end check of the exported R script AGAINST the application's own
// parsimony implementation, on the inputs the exporter used to change silently:
// forbidden (Infinity) transitions, polymorphic tips, Dollo characters and
// all-zero branch lengths. R is optional for the suite: without `Rscript` these
// tests skip rather than fail, and the string-level tests in scriptExport.test.ts
// still run.

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildRScript } from './scriptExport';
import { parsimony } from '../model/parsimony';
import { createEmptyProject, createSampleProject } from '../model/sampleTree';
import { addCharacter, addChildren, setNodeState } from '../model/treeOps';
import { newCharacter, newCharacterState } from '../model/characters';
import type { Character, NodeId, Project } from '../model/types';

const hasR = spawnSync('Rscript', ['--version'], { encoding: 'utf8' }).status === 0;
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** BFS order — the numbering apeTree() emits (tips first, then internals). */
function bfs(project: Project): NodeId[] {
  const out: NodeId[] = [];
  const q: NodeId[] = [project.rootId];
  while (q.length) {
    const id = q.shift() as NodeId;
    out.push(id);
    for (const c of project.nodes[id].childrenIds) q.push(c);
  }
  return out;
}

/** The exact node order the R vector uses: tips in BFS order, then internals. */
function rOrder(project: Project): NodeId[] {
  const order = bfs(project);
  return [...order.filter((id) => project.nodes[id].childrenIds.length === 0),
          ...order.filter((id) => project.nodes[id].childrenIds.length > 0)];
}

interface RBlock {
  name: string;
  cost: number;
  states: number[];
}

function runR(project: Project): { out: string; value: number[]; text: string } {
  const dir = mkdtempSync(join(tmpdir(), 'cf-r-'));
  dirs.push(dir);
  const file = join(dir, 'script.R');
  writeFileSync(file, buildRScript(project), 'utf8');
  const text = execFileSync('Rscript', [file], { cwd: dir, encoding: 'utf8', timeout: 120_000 });
  const blocks: RBlock[] = [];
  for (const part of text.split(/^== Character: /m).slice(1)) {
    const name = part.slice(0, part.indexOf(' =='));
    const cm = /(?:Sankoff minimum cost|Dollo minimum cost \(single gain\)): (Inf|[-+0-9.eE]+)/.exec(part);
    const sm = /Reconstructed states \(tips 1\.\.[^\n]*\n([0-9NA ]+)/.exec(part);
    if (!cm || !sm) continue;
    blocks.push({ name, cost: cm[1] === 'Inf' ? Infinity : Number(cm[1]), states: sm[1].trim().split(/\s+/).map((v) => (v === 'NA' ? 0 : Number(v))) });
  }
  const value = blocks.flatMap((b) => [b.cost, ...b.states]);
  return { out: text, value, text };
}

function appStates(project: Project, char: Character): { cost: number; states: number[] } {
  const r = parsimony(project, char);
  const idx = new Map(char.states.map((s, i) => [s.id, i + 1]));
  return {
    cost: r.cost,
    states: rOrder(project).map((id) => idx.get(r.chosen.get(id) ?? '') ?? 0),
  };
}

describe.skipIf(!hasR)('exported R script vs the app (Rscript required)', () => {
  it('reproduces cost and every node state for the built-in sample', () => {
    const p = createSampleProject();
    const { value } = runR(p);
    const chars = p.characters.filter((c) => c.type === 'discrete' && c.states.length >= 2);
    const expected = chars.flatMap((c) => {
      const a = appStates(p, c);
      return [a.cost, ...a.states];
    });
    expect(value).toEqual(expected);
  });

  it('keeps a forbidden transition forbidden instead of repricing it as one step', () => {
    // Two tips, states 0 and 2, with 0 <-> 2 forbidden but both reachable
    // through state 1 at cost 2. If the exporter rewrote Inf as 1, the cheapest
    // root would be 0 (or 2) at cost 1 — a different model, not a rounding
    // difference.
    const p = createEmptyProject('Infinity');
    const [a, b] = addChildren(p, p.rootId, 2);
    const char = newCharacter('pol');
    char.states.push(newCharacterState('State 3', 2));
    addCharacter(p, char);
    char.costMatrix = [
      [0, 1, Infinity],
      [1, 0, 1],
      [Infinity, 1, 0],
    ];
    const [s0, , s2] = char.states.map((s) => s.id);
    setNodeState(p, a, char.id, s0);
    setNodeState(p, b, char.id, s2);
    const app = appStates(p, char);
    expect(app.cost).toBe(2);
    const { value } = runR(p);
    expect(value[0]).toBe(app.cost);
    expect(value.slice(1)).toEqual(app.states);
  });

  it('scores a polymorphic tip as a state SET, not as missing data', () => {
    const p = createEmptyProject('Polymorphic');
    const [a, b] = addChildren(p, p.rootId, 2);
    const char = newCharacter('poly');
    addCharacter(p, char);
    const [s0, s1] = char.states.map((s) => s.id);
    p.nodes[a].charStates = { [char.id]: [s0, s1] };
    setNodeState(p, b, char.id, s0);
    const app = appStates(p, char);
    expect(app.cost).toBe(0); // the set includes the parent/tip state
    const { value } = runR(p);
    expect(value[0]).toBe(app.cost);
    expect(value.slice(1)).toEqual(app.states);
  });

  it('runs the single-gain Dollo DP, not a matrix Sankoff', () => {
    const p = createEmptyProject('Dollo');
    const [x, y] = addChildren(p, p.rootId, 2);
    const [a, b] = addChildren(p, x, 2);
    const [c, d] = addChildren(p, y, 2);
    const char = newCharacter('dollo');
    addCharacter(p, char);
    char.model = 'dollo';
    const [s0, s1] = char.states.map((s) => s.id);
    setNodeState(p, a, char.id, s1);
    setNodeState(p, b, char.id, s1);
    setNodeState(p, c, char.id, s0);
    setNodeState(p, d, char.id, s0);
    const app = appStates(p, char);
    expect(app.cost).toBe(1);
    const { value } = runR(p);
    expect(value[0]).toBe(app.cost);
    expect(value.slice(1)).toEqual(app.states);
  });

  it('keeps all-zero branch lengths as data and says the rate is not identifiable', () => {
    const p = createSampleProject();
    for (const n of Object.values(p.nodes)) if (n.parentId) n.branchLength = 0;
    const { out } = runR(p);
    expect(out).toContain('every branch length is recorded as zero');
    expect(out).toContain('Wrote cladeforge_reconstruction.pdf');
  });
});
