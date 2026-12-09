// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
import { describe, it, expect } from 'vitest';
import { buildRScript } from './scriptExport';
import { createSampleProject, createEmptyProject } from '../model/sampleTree';
import { addChildren } from '../model/treeOps';

describe('buildRScript', () => {
  it('embeds the topology, characters and tip states as R literals', () => {
    const p = createSampleProject();
    const script = buildRScript(p);
    // Topology — assembled from vectors, not parsed back out of Newick; the
    // label-fidelity test below pins why that choice is load-bearing.
    expect(script).toContain('class = "phylo"');
    expect(script).toContain('tip.label = c(');
    expect(script).toContain('Nnode = ');
    expect(script).not.toContain('read.tree');
    expect(script).toContain('Taxon_G');
    // Character + state labels present (app language defaults to Chinese)
    expect(script).toContain('性状 1');
    expect(script).toContain('状态 A');
    // The step matrix travels into the script as one row-major literal
    // read with `byrow = TRUE`. Pin the whole emitted line against the project's
    // OWN matrix — hard-coded numbers would be a snapshot of one sample and break
    // the moment that sample matrix changes. Row-major
    // plus `byrow = TRUE` is what keeps an asymmetric matrix from being silently
    // transposed (which would invert every step cost in the re-run).
    const matrixChar = p.characters.find((c) => c.name === '性状 1')!;
    expect(matrixChar.costMatrix).toBeTruthy();
    const flat = matrixChar.costMatrix!.map((row) => row.join(', ')).join(', ');
    expect(script).toContain(
      `matrix(c(${flat}), nrow = ${matrixChar.states.length}, byrow = TRUE)`,
    );
    expect(script).not.toContain('cost = NULL'); // the character does declare one
    // Named tip assignment (R syntax). Every value is a state SET so that a
    // polymorphic tip exports with the same semantics the app scores.
    expect(script).toMatch(/"Taxon_G" = c\("状态 A"\)/);
  });

  it('only depends on ape and defines the parsimony + Mk ASR functions', () => {
    const script = buildRScript(createSampleProject());
    expect(script).toContain('library(ape)');
    expect(script).toContain('sankoff <- function');
    expect(script).toContain('mk_asr <- function');
    expect(script).toContain('cairo_pdf("cladeforge_reconstruction.pdf"');
    // No absolute paths or side-car files: everything is embedded.
    expect(script).not.toMatch(/read\.(csv|table)\(/);
  });

  it('handles a project without characters or states', () => {
    const p = createEmptyProject();
    const script = buildRScript(p);
    expect(script.startsWith('#!/usr/bin/env Rscript')).toBe(true);
    expect(script).toMatch(/characters <- list\(\s*\)/);
  });

  /**
   * The script must not read a name it never binds. Rates are per character now
   * (the application's own retained fit, or a fresh ML fit at export time), so
   * `mk_asr` takes the rate as an argument; `bl` and `p_er` remain script-level.
   */
  it('binds every script-level name mk_asr reads', () => {
    const script = buildRScript(createSampleProject());
    const body = /mk_asr <- function\(([^)]*)\)\s*\{([\s\S]*?)\n\}\n/.exec(script);
    expect(body, 'mk_asr must be emitted as a single top-level function').toBeTruthy();
    const [, params, code] = body!;

    const assigned = new Set<string>();
    for (const m of script.matchAll(/^([A-Za-z._][\w.]*)\s*<?-?\s*<-\s/gm)) assigned.add(m[1]);

    for (const name of ['bl', 'p_er']) {
      expect(code, `mk_asr should still call/use ${name}`).toMatch(new RegExp(`\\b${name}\\b`));
      expect(assigned.has(name), `${name} is read by mk_asr but never bound`).toBe(true);
    }
    expect(params.replace(/\s/g, '')).toBe('tree,tip_states,states,rate');
    // A rate is carried per character and the analysis loop passes it in.
    expect(script).toMatch(/^ {4}rate = /m);
    expect(script).toMatch(/mk_asr\(tree, scored, ch\$states, ch\$rate\)/);
    // The branch-length vector comes from the tree, with a unit fallback only
    // when the project has NO lengths at all.
    expect(script).toMatch(/^bl <- tree\$edge\.length$/m);
    expect(script).toMatch(/^\s*bl <- rep\(1, nrow\(tree\$edge\)\)$/m);
  });

  it('announces the unit-length fallback and the figure caveat', () => {
    const noLengths = buildRScript(createEmptyProject());
    expect(noLengths).toMatch(/is\.null\(bl\)/);
    expect(noLengths).toMatch(/bl <- rep\(1, nrow\(tree\$edge\)\)/);
    expect(noLengths).toMatch(/Branch lengths: ABSENT/);
    // A recorded zero is data: an all-zero tree keeps its edge.length and says
    // the rate is not identifiable, instead of falling into the unit fallback.
    const withLengths = buildRScript(createSampleProject());
    expect(withLengths).toMatch(/Branch lengths: present/);
    const zeroed = createSampleProject();
    for (const n of Object.values(zeroed.nodes)) if (n.parentId) n.branchLength = 0;
    const zeroScript = buildRScript(zeroed);
    expect(zeroScript).toMatch(/edge\.length = c\(0, 0/);
    expect(zeroScript).toMatch(/every branch length is recorded as zero/);
    // The header states its own scope: the PDF reproduces the graphic, not more.
    expect(withLengths).toMatch(/It is NOT a pixel copy/);
    expect(withLengths).toMatch(/REPRODUCED/);
    expect(withLengths).toMatch(/APPROXIMATED/);
  });

  it('keeps a spaced tip label byte-exact in the emitted tree', () => {
    // ape 5.8.1's own Newick reader returns "Taxonnamewithspaces" for a quoted
    // label containing spaces. The script keys its character `tips` on the
    // ORIGINAL labels, so an affected tip would vanish into "missing data"
    // without a word, and a character's Sankoff cost would then print lower than
    // the application reports. Building the tree from vectors removes the reader
    // from the path entirely, so the label the script carries must be the label
    // the project has.
    const p = createEmptyProject('Label fidelity');
    const [a, b] = addChildren(p, p.rootId, 2);
    p.nodes[a].label = 'Taxon name with spaces';
    p.nodes[b].label = 'Genus (species) quoted';
    const script = buildRScript(p);
    expect(script).toContain('"Taxon name with spaces"');
    expect(script).toContain('"Genus (species) quoted"');
    expect(script).not.toContain('Taxonnamewithspaces');
    expect(script).not.toContain('read.tree');
  });

  it('numbers nodes so the script\'s own loops stay valid', () => {
    // sankoff()/mk_asr() walk internal nodes in DESCENDING id order and rely on
    // that visiting children before parents; ape's convention additionally
    // expects the root to be Ntip + 1. Both follow from breadth-first numbering.
    const script = buildRScript(createSampleProject());
    const edge = /edge = matrix\(c\(([\d,\s-]+)\), ncol = 2/.exec(script);
    expect(edge).not.toBeNull();
    const nums = (edge as RegExpExecArray)[1].split(',').map((v) => Number(v.trim()));
    const nNode = Number(/Nnode = (\d+)L/.exec(script)![1]);
    const nTip = (/tip.label = c\(([^)]*)\)/.exec(script)![1].match(/"(?:[^"]*)"/g) ?? []).length;
    // Tips hold the LOW ids (1..Ntip), so a parent outweighs a tip child. The
    // invariant the descending loop actually needs is that an internal node's
    // internal children carry larger ids, i.e. they were processed already.
    for (let i = 0; i + 1 < nums.length; i += 2) {
      if (nums[i + 1] > nTip) expect(nums[i]).toBeLessThan(nums[i + 1]);
    }
    expect(Math.max(...nums)).toBe(nTip + nNode);
    expect(nums[0]).toBe(nTip + 1); // the first edge leaves the root
    // Every node except the root appears exactly once as a child.
    const children = nums.filter((_, i) => i % 2 === 1);
    expect(new Set(children).size).toBe(nTip + nNode - 1);
    expect(children.length).toBe(nTip + nNode - 1);
  });


  it('resolves branch lengths the way the application does before emitting them', () => {
    // Zero is data, not absence: reconstructMk averages a recorded 0 into the
    // mean and uses it as a real zero-length branch. An unset / negative /
    // non-finite length becomes 1 there. Both rules have to be visible in the
    // emitted edge.length, because the script's rate is now mean(whole vector).
    const p = createEmptyProject('Mixed lengths');
    const [a, b, c] = addChildren(p, p.rootId, 3);
    p.nodes[a].branchLength = 0;
    p.nodes[b].branchLength = -5;
    p.nodes[c].branchLength = 7;
    const script = buildRScript(p);
    const emitted = (/edge\.length = c\(([^)]*)\)/.exec(script)![1]).split(',').map((v) => Number(v.trim()));
    expect(emitted).toEqual([0, 1, 7]); // zero kept, negative replaced by 1
    expect(script).not.toMatch(/NA_real_/);
    // The rate the script will compute, and the rate the application computes.
    const appLens = Object.values(p.nodes)
      .filter((n) => n.parentId)
      .map((n) => (typeof n.branchLength === 'number' && Number.isFinite(n.branchLength) && n.branchLength >= 0 ? n.branchLength : 1));
    const scriptRate = 1 / (emitted.reduce((x, y) => x + y, 0) / emitted.length);
    const appRate = 1 / (appLens.reduce((x, y) => x + y, 0) / appLens.length);
    expect(scriptRate).toBeCloseTo(appRate, 12);
    expect(script).toContain('were unset, negative or non-finite and are analysed as 1');
  });

  // A hole in the step matrix must not be flattened straight into the literal:
  // `Array.flat()` keeps the gap, `join(', ')` renders it as nothing, and the
  // emitted `matrix(c(0, , 3), …)` is a parse error in R — which would kill the one
  // artefact this app produces to prove its own results are reproducible.
  it('writes a parseable matrix when the step matrix has holes', () => {
    const p = createSampleProject();
    const c = p.characters.find((x) => x.costMatrix && x.states.length >= 3)!;
    const rows = c.costMatrix!.map((r) => [...r]);
    rows[0][1] = undefined as unknown as number; // unfilled cell
    rows[1][0] = Number.NaN; // non-numeric
    rows[2][0] = -4; // negative
    c.costMatrix = rows;
    const script = buildRScript(p);
    expect(script).not.toMatch(/c\([^)]*,\s*,/); // no empty argument anywhere
    expect(script).not.toMatch(/,\s*NaN\s*,|NaN\s*\)/);
    const block = script.match(/cost = matrix\(c\(([^)]*)\), nrow = (\d+)/)!;
    const cells = block[1].split(',').map((s) => s.trim());
    expect(cells.length).toBe(Number(block[2]) ** 2);
    for (const cell of cells) expect(cell).toMatch(/^\d+(\.\d+)?$/);
    // And the substitution is declared in the file, not hidden.
    expect(script).toContain('priced as one step');
  });

  // The R script keys its `tips` vectors on the tip LABEL, so two tips sharing a
  // name would collapse into one entry and the second one's states would drop
  // silently — the same class of loss NEXUS already guards against.
  it('de-duplicates repeated and blank tip labels the way NEXUS does', () => {
    const p = createSampleProject();
    const tips = Object.values(p.nodes).filter((n) => n.childrenIds.length === 0);
    const char = p.characters.find((x) => x.type === 'discrete' && x.states.length > 0)!;
    tips[0].label = 'Taxon_A';
    tips[1].label = 'Taxon_A'; // deliberate collision
    tips[2].label = ''; // deliberate blank
    for (const t of tips) t.charStates = { ...t.charStates, [char.id]: char.states[0].id };
    const script = buildRScript(p);
    const labels = script.match(/tip\.label = c\(([^)]*)\)/)!;
    const names = labels[1].split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
    expect(new Set(names).size).toBe(names.length); // every tip still addressable
    const stateKeys = [...script.matchAll(/tips = list\(([\s\S]*?)\)\n {2}\)/g)].flatMap((m) =>
      [...m[1].matchAll(/(?:"([^"]*)"|([A-Za-z0-9_.-]+))\s*=\s*c\(/g)].map((kv) =>
        (kv[1] ?? kv[2]).trim(),
      ),
    );
    for (const n of names) expect(stateKeys).toContain(n);
    expect(names).toContain('Taxon_A_2');
  });

  // Forbidden transitions and polymorphic tips are the two legal inputs the R
  // exporter used to change silently. Both now survive into the script.
  it('keeps Infinity as Inf and set-valued tips as state sets', () => {
    const p = createSampleProject();
    const c = p.characters.find((x) => x.costMatrix && x.states.length >= 3)!;
    const rows = c.costMatrix!.map((r) => [...r]);
    rows[0][2] = Infinity; // A -> C forbidden (e.g. a Dollo-like polarity)
    c.costMatrix = rows;
    const tip = Object.values(p.nodes).find((n) => n.childrenIds.length === 0)!;
    tip.charStates = { ...tip.charStates, [c.id]: [c.states[0].id, c.states[1].id] };
    const script = buildRScript(p);
    const block = script.match(/cost = matrix\(c\(([^)]*)\), nrow = (\d+)/)!;
    const cells = block[1].split(',').map((s) => s.trim());
    // Row-major: cell 0*3+2 must be the forbidden one.
    expect(cells[2]).toBe('Inf');
    expect(script).toContain(`"${tip.label}" = c("${c.states[0].label}", "${c.states[1].label}")`);
  });

  it('exports Dollo characters with the global single-gain DP, not matrix Sankoff', () => {
    const p = createSampleProject();
    const c = p.characters.find((x) => x.type === 'discrete' && x.states.length >= 2)!;
    c.model = 'dollo';
    c.states = c.states.slice(0, 2);
    for (const n of Object.values(p.nodes)) {
      if (n.charStates?.[c.id] !== undefined) {
        n.charStates = { ...n.charStates, [c.id]: String(n.charStates[c.id]) };
      }
    }
    const script = buildRScript(p);
    expect(script).toContain('dollo_sankoff <- function');
    expect(script).toMatch(/model = "dollo"/);
    expect(script).toContain('Dollo minimum cost (single gain)');
  });

  it('replays the rate of a retained analysis instead of silently re-fitting', () => {
    const p = createSampleProject();
    const c = p.characters.find((x) => x.type === 'discrete' && x.states.length >= 2)!;
    p.analysisResults = [
      {
        id: 'r1',
        kind: 'asr',
        fingerprint: 'fp',
        method: 'Mk',
        params: { rate: 0.375, rateMethod: 'moment' },
        characterIds: [c.id],
        version: '0.3.1',
        createdAt: '2026-01-02T03:04:05.000Z',
        payload: {},
      },
    ];
    const script = buildRScript(p);
    expect(script).toMatch(/rate = 0\.375000,\s*rateMethod = "moment"/);
    expect(script).toMatch(/retained MOMENT result recorded 2026-01-02T03:04:05\.000Z/);
  });

  it('marks an unfittable character as refused instead of substituting another rate', () => {
    const p = createSampleProject();
    const c = p.characters.find((x) => x.type === 'discrete' && x.states.length >= 2)!;
    // Every tip observed as the FULL state set carries no information: the
    // likelihood is the same at every rate, the app reports flat-rate-profile
    // and refuses an estimate.
    for (const n of Object.values(p.nodes)) {
      if (n.childrenIds.length === 0) {
        n.charStates = { ...n.charStates, [c.id]: c.states.map((st) => st.id) };
      }
    }
    const script = buildRScript(p);
    expect(script).toMatch(/REFUSED/);
    expect(script).toMatch(/NOT RE-RUN/);
    expect(script).not.toMatch(/rate <- 1 \/ mean\(bl\)/);
  });
});
