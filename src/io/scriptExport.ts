// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
// Reproducible-script export: a GUI tool is only reviewable if it can export
// executable scripts that reproduce its graphical and analytical outputs.
//
// `buildRScript` emits a SELF-CONTAINED R script (sole dependency: the `ape`
// package) that re-runs the project's inference outside the GUI and draws a
// figure from the same data:
//   * Sankoff parsimony over the user-defined step matrix, INCLUDING forbidden
//     (Infinity) transitions and set-valued polymorphic tips;
//   * the single-gain Dollo global DP when the character declares model:dollo;
//   * equal-rates Mk ancestral-state reconstruction (pruning + up-pass) at the
//     rate the application actually used;
//   * a PDF figure with character-coloured tips and posterior-probability pies
//     at internal nodes, in the layout the project is displayed in.
// The project data (topology, characters, tip states) is embedded as native R
// literals, so the script needs no side-car files.
//
// Scope, stated in the script header too: the re-runs of the *numbers* are the
// same algorithms as the app's; the PDF is a same-data rendering, not a
// pixel-for-pixel copy of the on-screen figure (ape cannot express manual node
// positions, custom reticulation edges, collapsed clades or the interactive
// ladder order).

import { serializeNewick } from './newick';
import { tipNames } from './nexus';
import { DEFAULT_ASR_OPTIONS, reconstructMk, type AsrRateMethod } from '../model/asr';
import { APP_VERSION, type LayoutType, type NodeId, type Project } from '../model/types';

/** Escape a string for a double-quoted R literal. */
function rStr(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`;
}

/** ape arguments matching the project's own layout. */
function apePlotOptions(type: LayoutType): { type: string; useEdgeLength: boolean; note: string } {
  switch (type) {
    case 'rectangular-phylogram':
      return {
        type: 'phylogram',
        useEdgeLength: true,
        note: 'drawn to branch length, like the CladeForge phylogram',
      };
    case 'time-calibrated':
      return {
        type: 'phylogram',
        useEdgeLength: false,
        note:
          'CladeForge places this layout by node AGE; ape has no age axis, so equal ' +
          'inter-node spacing is used and the geological scale is not reproduced',
      };
    case 'circular':
      return { type: 'fan', useEdgeLength: false, note: 'fan layout, matching the CladeForge circular view' };
    case 'rectangular-cladogram':
    default:
      return {
        type: 'cladogram',
        useEdgeLength: false,
        note: 'equal branch spacing, like the CladeForge cladogram (branch lengths ignored)',
      };
  }
}

/**
 * The tree as an explicit edge list, NOT `read.tree(text = ...)`.
 *
 * ape 5.8.1's own Newick reader cannot round-trip the labels this app writes: a
 * quoted label containing spaces comes back with the spaces deleted
 * (`"Taxon name with spaces"` → `Taxonnamewithspaces`), and a quoted label of the
 * form `"Genus (species)"` comes back as just `species`. The second only costs an
 * internal label. The first is fatal in this script, because the character `tips`
 * vectors below are keyed on the ORIGINAL labels — a tip that reads back mangled
 * is silently treated as missing data. On a tree whose tip names contain spaces,
 * several tips can be lost this way, and the script's Sankoff cost for a character
 * then prints a lower number than the application reports.
 *
 * Building the same tree from vectors keeps every label byte-exact; this is what
 * `scripts/cross-check/ape_agreement.R` already does, for the same reason. The
 * numbering is the one the analysis below assumes: tips `1..Ntip` in
 * `tip.label` order, then internal nodes from `Ntip + 1` in breadth-first order,
 * so the root is `Ntip + 1` and every parent id is smaller than its children's —
 * which is what makes the script's descending loop visit children first.
 */
function apeTree(
  project: Project,
  names: Map<NodeId, string>,
): { literal: string; substituted: number; hasLengths: boolean } {
  const order: string[] = [];
  const seen = new Set<string>();
  const queue: string[] = [project.rootId];
  while (queue.length) {
    const id = queue.shift() as string;
    if (seen.has(id) || !project.nodes[id]) continue;
    seen.add(id);
    order.push(id);
    for (const c of project.nodes[id].childrenIds) queue.push(c);
  }
  if (!order.length) {
    // No reachable root: fall back to the Newick rather than emitting an empty
    // edge list, which would not be a phylo at all.
    return {
      literal: `tree <- read.tree(text = ${rStr(serializeNewick(project))})`,
      substituted: 0,
      hasLengths: false,
    };
  }
  const tips = order.filter((id) => project.nodes[id].childrenIds.length === 0);
  const internals = order.filter((id) => project.nodes[id].childrenIds.length > 0);
  const idOf = new Map<string, number>();
  tips.forEach((id, i) => idOf.set(id, i + 1));
  internals.forEach((id, i) => idOf.set(id, tips.length + i + 1));

  const edgeRows: string[] = [];
  const lengths: string[] = [];
  // `hasLengths` is about the PRESENCE of branch lengths, not about any of them
  // being positive. A tree whose lengths are all recorded zeros still carries
  // data (a synchronous divergence is a fact); dropping the vector there would
  // silently turn the project into a unit-length cladogram and change the Mk
  // analysis. The old `usable` flag was set only by a POSITIVE length.
  let hasLengths = false;
  let substituted = 0;
  for (const id of internals) {
    for (const c of project.nodes[id].childrenIds) {
      if (!project.nodes[c]) continue;
      edgeRows.push(`${idOf.get(id)}, ${idOf.get(c)}`);
      // Resolve the length exactly the way `reconstructMk` does: a recorded zero
      // is a real zero; unset / negative / non-finite becomes 1. Emitting NA
      // would do two different kinds of harm — the mean below would drop those
      // edges, and `p_er(NA)` makes the script's own up-pass die on R's `if (NA)`.
      const bl = project.nodes[c].branchLength;
      const finite = typeof bl === 'number' && Number.isFinite(bl) && bl >= 0;
      if (finite) hasLengths = true;
      if (!finite) substituted += 1;
      lengths.push(finite ? String(bl) : '1');
    }
  }
  const nodeLabels = internals.map((id) => rStr(project.nodes[id].label || ''));
  const literal = [
    'tree <- structure(',
    '  list(',
    `    edge = matrix(c(${edgeRows.join(', ')}), ncol = 2, byrow = TRUE),`,
    // A cladogram-only project (NO recorded lengths at all) must leave
    // edge.length NULL, not all-NA: the script's unit-length fallback tests
    // `is.null(bl)`. A project whose lengths are all zero keeps its zeros.
    ...(hasLengths ? [`    edge.length = c(${lengths.join(', ')}),`] : []),
    `    Nnode = ${internals.length}L,`,
    // `names` is the de-duplicated tip map NEXUS uses. Keying `tip.label` on the
    // raw label repeats whatever a user happened to call twice, and the `tips`
    // list below is keyed on the same strings — R's named list then keeps one
    // value per name and the other tip's states vanish without a word.
    `    tip.label = c(${tips.map((id) => rStr(names.get(id) ?? project.nodes[id].label ?? '')).join(', ')}),`,
    `    node.label = c(${nodeLabels.join(', ')})`,
    '  ),',
    '  class = "phylo"',
    ')',
  ].join('\n');
  return { literal, substituted, hasLengths };
}

/**
 * Render a per-character Mk rate as an R numeric literal. Rounded to 6
 * significant digits so the exported script (and the committed cross-check
 * fixtures) are byte-identical across CPU architectures.
 */
function rateLiteral(rate: number | null | undefined): string {
  return rate === undefined || rate === null || !Number.isFinite(rate) ? 'NULL' : rate.toPrecision(6);
}

interface CharacterRateProvenance {
  rate: number | null;
  method: AsrRateMethod | null;
  source: string;
  refused: boolean;
  reason?: string;
}

/**
 * The rate each character is exported with, and WHERE it came from.
 *
 * The application's retained analysis results are the authority: if the user
 * saved an Mk run for this character, the script replays exactly that number and
 * records the method it was fitted with (ML or moment). Only when no retained
 * result exists does the exporter fit the current default (ML) itself — and it
 * says so. A character the application refuses (flat profile, no usable tips,
 * unsupported model) is exported as REFUSED and skipped: substituting
 * 1/mean(branch length) and continuing would silently run a different analysis
 * under the same heading.
 */
function characterRates(project: Project): Map<string, CharacterRateProvenance> {
  const out = new Map<string, CharacterRateProvenance>();
  for (const c of project.characters) {
    if (c.type !== 'discrete' || c.states.length < 2) continue;
    const retained = (project.analysisResults ?? [])
      .filter(
        (r) =>
          r.kind === 'asr' &&
          (r.characterIds ?? []).includes(c.id) &&
          typeof r.params?.['rate'] === 'number',
      )
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    if (retained) {
      const rate = Number(retained.params!['rate']);
      const method: AsrRateMethod = retained.params!['rateMethod'] === 'moment' ? 'moment' : 'ml';
      if (Number.isFinite(rate) && rate >= 0) {
        out.set(c.id, {
          rate,
          method,
          source: `retained ${method.toUpperCase()} result recorded ${retained.createdAt}`,
          refused: false,
        });
        continue;
      }
      out.set(c.id, {
        rate: null,
        method,
        source: `retained result recorded ${retained.createdAt}`,
        refused: true,
        reason: 'the retained result has no finite rate',
      });
      continue;
    }
    const res = reconstructMk(project, c, { ...DEFAULT_ASR_OPTIONS, joint: false });
    if (res && Number.isFinite(res.rate.rate) && res.rate.rate >= 0) {
      out.set(c.id, {
        rate: res.rate.rate,
        method: res.rate.method,
        source: `fitted at export time (${res.rate.method.toUpperCase()})`,
        refused: false,
      });
      continue;
    }
    const flat = res?.warnings.some((w) => w.kind === 'flat-rate-profile') ?? false;
    out.set(c.id, {
      rate: null,
      method: res?.rate.method ?? null,
      source: 'refused by the application',
      refused: true,
      reason: flat
        ? 'the rate profile is flat, so no rate can be fitted'
        : 'the application could not fit a rate for this character',
    });
  }
  return out;
}

/**
 * Generate a standalone R script re-running the project's inference and drawing
 * a figure from the same data. Discrete characters with ≥2 states are analysed;
 * continuous characters are exported as data only.
 */
export function buildRScript(project: Project): string {
  const tree = apeTree(project, tipNames(project));
  const plot = apePlotOptions(project.layout.type);
  const rates = characterRates(project);

  // Character payload as R list(...) literals. A tip value may be a SET
  // (polymorphic / partially observed); it is written as c(...) and the R side
  // scores it with set semantics, exactly like parsimony.ts.
  const tipKeyNames = tipNames(project);
  const charBlocks: string[] = [];
  for (const c of project.characters) {
    const tips: string[] = [];
    for (const n of Object.values(project.nodes)) {
      if (n.childrenIds.length > 0) continue;
      const v = n.charStates?.[c.id];
      if (v === undefined) continue;
      const key = rStr(tipKeyNames.get(n.id) ?? n.label ?? '');
      const raw = Array.isArray(v) ? v : [v];
      const labels: string[] = [];
      for (const x of raw) {
        if (typeof x === 'number') {
          labels.push(String(x));
          continue;
        }
        const st = c.states.find((s) => s.id === x);
        if (st) labels.push(st.label);
      }
      if (labels.length === 0) continue;
      const uniq = [...new Set(labels)];
      tips.push(`${key} = c(${uniq.map((s) => rStr(s)).join(', ')})`);
    }
    const states = c.states.map((s) => rStr(s.label)).join(', ');
    const colors = c.states.map((s) => rStr(s.color)).join(', ');
    let cost = 'NULL';
    const substituted: string[] = [];
    if (c.costMatrix && c.type === 'discrete' && c.costMatrix.length === c.states.length) {
      const k = c.states.length;
      const cells: string[] = [];
      for (let i = 0; i < k; i += 1) {
        const row = c.costMatrix[i];
        for (let j = 0; j < k; j += 1) {
          if (i === j) {
            cells.push('0');
            continue;
          }
          const v = row?.[j];
          // Infinity is a LEGAL entry: it forbids the transition. Writing it as
          // 1 (the old behaviour) turned an irreversible model into an
          // unrestricted one and could change both the cost and the states.
          if (typeof v === 'number' && v >= 0 && (Number.isFinite(v) || v === Infinity)) {
            cells.push(v === Infinity ? 'Inf' : String(v));
            continue;
          }
          // An unfilled, negative or NaN cell cannot be written as an R
          // literal. Resolve it the way the application's own parsimony does
          // (a unit step) and say so.
          substituted.push(
            `${c.states[i]?.label ?? `state ${i + 1}`} -> ${c.states[j]?.label ?? `state ${j + 1}`}`,
          );
          cells.push('1');
        }
      }
      cost = `matrix(c(${cells.join(', ')}), nrow = ${k}, byrow = TRUE)`;
    }
    const prov = rates.get(c.id);
    charBlocks.push(
      [
        '  list(',
        `    name = ${rStr(c.name)},`,
        `    type = ${rStr(c.type)},`,
        `    model = ${rStr(c.model ?? 'unordered')},`,
        `    states = c(${states}),`,
        `    colors = c(${colors}),`,
        ...(substituted.length
          ? [
              `    # Cost cells were not usable as literals and are priced as one step,`,
              `    # matching the application: ${substituted.join('; ')}`,
            ]
          : []),
        `    cost = ${cost},`,
        `    rate = ${rateLiteral(prov?.rate)},`,
        `    rateMethod = ${prov?.method ? rStr(prov.method) : 'NA_character_'},`,
        `    rateSource = ${rStr(prov?.source ?? 'not fitted')},`,
        `    refused = ${prov?.refused ? 'TRUE' : 'FALSE'},`,
        ...(prov?.reason ? [`    refuseReason = ${rStr(prov.reason)},`] : []),
        `    tips = list(${tips.join(', ')})`,
        '  )',
      ].join('\n'),
    );
  }

  const rateLines = project.characters
    .filter((c) => c.type === 'discrete' && c.states.length >= 2)
    .map((c) => {
      const p = rates.get(c.id);
      if (!p) return `#   ${c.name}: not fitted`;
      if (p.refused) return `#   ${c.name}: REFUSED — ${p.reason ?? 'no rate'} (not re-run below)`;
      return `#   ${c.name}: r = ${rateLiteral(p.rate)} (${p.method}) — ${p.source}`;
    })
    .join('\n');

  return `#!/usr/bin/env Rscript
# CladeForge reproducible-analysis script
# Project : ${project.name.replace(/["\\\n]/g, ' ')}
# Format  : CladeForge project v${project.version}
# Software: CladeForge ${APP_VERSION}
# Generated: ${new Date().toISOString()}
#
# PARAMETER SUMMARY (what the app used):
#   * parsimony: generalised Sankoff. Tie-break = parent state first, then tip
#     frequency, then declaration order. A polymorphic tip is a STATE SET and
#     is scored by its cheapest member; Infinity in a step matrix is a FORBIDDEN
#     transition and is written as Inf, never replaced by a unit cost.
#   * Dollo: a binary character with model "dollo" runs a dedicated single-gain
#     dynamic program (the derived state is gained once on the tree and lost
#     thereafter). It is NOT a matrix Sankoff and is reproduced by
#     dollo_sankoff() below. Other characters run the matrix Sankoff.
#   * Mk: each character replays the rate the application used; the per-character
#     provenance is printed below. A character the application refused is NOT
#     re-run at another rate — it is skipped with its refusal reason.
#   * The R likelihood is computed in ORDINARY space while the app runs in
#     log-space: values agree to floating-point noise on modest trees but can
#     drift on very large or very unbalanced ones.
#   * Node ancestral states asserted by the user are IGNORED by the parsimony
#     baseline (independent reference by design); the script reproduces that
#     baseline, not the user's hypotheses.
#
# RATE PROVENANCE
${rateLines}
#
# What this script reproduces, and what it does not:
#   REPRODUCED (same algorithms as the application):
#     * Sankoff parsimony with the project's step matrix (advisory baseline),
#       including forbidden transitions and polymorphic tips;
#     * the single-gain Dollo DP for model:dollo binary characters;
#     * equal-rates Mk ancestral-state reconstruction (pruning + up-pass).
#   APPROXIMATED:
#     * a PDF figure drawn from the same data — character-coloured tips,
#       posterior pies, legend — in the project's ${plot.type} layout
#       (${plot.note}). It is NOT a pixel copy: manual node positions, collapsed
#       clades, custom reticulation edges, era bands and the interactive
#       ladderising order are GUI state that ape does not consume.
#   ${tree.hasLengths ? 'Branch lengths: present, used as given (recorded zeros kept as zeros).' : 'Branch lengths: ABSENT in this project, so the Mk analysis and the figure use unit (equal) lengths — the results are topology-only.'}
# Run with: Rscript this_file.R   (install.packages("ape") if needed)

library(ape)

# The tree is assembled from vectors rather than parsed from Newick, so every
# label survives byte-exact even where ape's own reader would mangle it.
${tree.literal}

# Branch lengths: only a project with NO recorded lengths falls back to unit
# lengths. A recorded zero is data (a synchronous divergence) and is kept.
bl <- tree$edge.length
if (is.null(bl)) {
  bl <- rep(1, nrow(tree$edge))
  cat("NOTE: the tree carries no branch lengths; Mk probabilities and the\\n")
  cat("      figure use unit (equal) branch lengths, i.e. topology-only inference.\\n\\n")
} else if (all(bl == 0)) {
  cat("NOTE: every branch length is recorded as zero; the Mk transition matrix\\n")
  cat("      is the identity, so the rate is not identifiable from the data and\\n")
  cat("      the posteriors equal the tip likelihoods.\\n\\n")
}
${tree.substituted > 0 && tree.hasLengths ? `cat("NOTE: ${tree.substituted} branch length${tree.substituted === 1 ? '' : 's'} were unset, negative or non-finite and are analysed as 1, matching the application.\\n\\n")` : ''}
characters <- list(
${charBlocks.join(',\n')}
)

# --- helpers ----------------------------------------------------------------

## Equal-rates (ER) Mk transition matrix P(t), the same closed form used by
## CladeForge's inference assistant.
p_er <- function(t, k, rate) {
  e <- exp(-k * rate * t)
  P <- matrix(1 / k, k, k) - (1 / k) * e
  diag(P) <- 1 / k + ((k - 1) / k) * e
  P
}

## Indices of a tip's observed state label(s); empty = missing data.
tip_index <- function(tip_states, label, states) {
  s <- tip_states[[label]]
  if (is.null(s) || length(s) == 0) return(integer(0))
  idx <- match(s, states)
  idx[!is.na(idx)]
}

## Sankoff down/up pass with set-valued tips and forbidden (Inf) transitions.
## 'cost' is k x k; a tip absent from tip_states is uninformative (missing).
## The tie-break mirrors the application: parent state first, then the state
## observed most often at the tips, then declaration order.
sankoff <- function(tree, tip_states, states, cost) {
  ntip <- length(tree$tip.label)
  k <- length(states)
  parent <- tree$edge[, 1]
  child <- tree$edge[, 2]
  kids <- split(child, parent)
  root <- setdiff(unique(parent), unique(child))
  N <- ntip + tree$Nnode
  g <- matrix(0, nrow = N, ncol = k)
  rownames(g) <- as.character(seq_len(N))
  tip_sets <- lapply(tree$tip.label, function(lab) tip_index(tip_states, lab, states))
  ## Tip rows of the down-pass matrix: 0 for the observed set, Inf elsewhere.
  for (v in seq_len(ntip)) {
    xi <- tip_sets[[v]]
    if (length(xi) > 0) {
      g[v, ] <- Inf
      g[v, xi] <- 0
    }
  }
  ## Down-pass: internal node indices decrease from root, so descending order
  ## visits children before parents.
  for (v in sort(as.integer(names(kids)), decreasing = TRUE)) {
    for (i in seq_len(k)) {
      total <- 0
      for (ch in kids[[as.character(v)]]) {
        if (ch <= ntip) {
          xi <- tip_sets[[ch]]
          if (length(xi) == 0) next
          total <- total + min(cost[i, xi])
        } else {
          total <- total + min(cost[i, ] + g[as.character(ch), ])
        }
      }
      g[as.character(v), i] <- total
    }
  }
  ## Tip frequency for the tie-break: a polymorphic tip counts for each member.
  tip_freq <- numeric(k)
  for (xi in tip_sets) if (length(xi) > 0) for (j in xi) tip_freq[j] <- tip_freq[j] + 1
  eps <- 1e-9
  node_state <- integer(N)
  tie_set <- vector("list", N)
  walk <- function(v, parent_state) {
    base <- if (parent_state == 0L) rep(0, k) else cost[parent_state, ]
    scores <- base + g[as.character(v), ]
    best <- min(scores)
    ## An all-Inf score row means NO assignment of states fits the matrix and
    ## the tips (e.g. both directions forbidden). The app reports the model as
    ## infeasible; the script must print the same Inf cost instead of dying in
    ## which.min(integer(0)).
    if (!is.finite(best)) {
      node_state[v] <<- NA_integer_
      tie_set[[v]] <<- integer(0)
      for (ch in kids[[as.character(v)]]) walk(ch, 0L)
      return(invisible(NULL))
    }
    ties <- which(is.finite(scores) & abs(scores - best) <= eps * pmax(1, abs(best), abs(scores)))
    chosen <- if (parent_state != 0L && parent_state %in% ties) {
      parent_state
    } else {
      ties[which.max(tip_freq[ties])]
    }
    node_state[v] <<- chosen
    tie_set[[v]] <<- ties
    for (ch in kids[[as.character(v)]]) walk(ch, chosen)
  }
  walk(root, 0L)
  list(cost = min(g[as.character(root), ]), states = node_state, ties = tie_set, k = k)
}

## Single-gain Dollo DP (Farris 1977): the derived state (2) is gained once on
## the whole tree and lost any number of times. Enumerates the gain position;
## only TIPS constrain the reconstruction, matching parsimony.ts.
dollo_sankoff <- function(tree, tip_states, states) {
  ntip <- length(tree$tip.label)
  N <- ntip + tree$Nnode
  parent <- tree$edge[, 1]
  child <- tree$edge[, 2]
  kids <- split(child, parent)
  root <- setdiff(unique(parent), unique(child))
  tip_sets <- lapply(tree$tip.label, function(lab) tip_index(tip_states, lab, states))
  INF <- Inf
  down <- matrix(0, nrow = N, ncol = 2)
  forced1 <- integer(N)
  forcedBelow <- integer(N)
  ## Tip rows first: tips are not in the kids map (they have no children), so the
  ## internal-node loop below would never visit them and every tip would stay
  ## unconstrained at cost 0 — a one-gain tree then costs 0.
  for (v in seq_len(ntip)) {
    obs <- tip_sets[[v]]
    forced1[v] <- if (length(obs) > 0 && !(1 %in% obs)) 1L else 0L
    forcedBelow[v] <- forced1[v]
    if (length(obs) > 0) {
      down[v, 1] <- if (1 %in% obs) 0 else INF
      down[v, 2] <- if (2 %in% obs) 0 else INF
    }
  }
  post <- sort(as.integer(names(kids)), decreasing = TRUE)
  for (v in post) {
    ch <- kids[[as.character(v)]]
    if (length(ch) == 0) {
      # Internal nodes with no children cannot occur in a well-formed tree.
    } else {
      for (t in 1:2) {
        s <- 0
        for (c0 in ch) {
          ## Post-gain model: 0 -> 1 forbidden, 1 -> 0 costs one loss.
          vals <- if (t == 1) c(down[c0, 1], INF) else c(1 + down[c0, 1], down[c0, 2])
          s <- s + min(vals)
        }
        down[v, t] <- s
      }
    }
  }
  for (v in post) {
    forcedBelow[v] <- forced1[v] + sum(forcedBelow[kids[[as.character(v)]]])
  }
  totalForced <- forcedBelow[root]
  noGain <- if (totalForced == 0) 0 else INF
  ## Depth of each node (edges from the root).
  depth <- rep(NA_integer_, N)
  depth[root] <- 0L
  queue <- root
  while (length(queue) > 0) {
    v <- queue[1]; queue <- queue[-1]
    for (c0 in kids[[as.character(v)]]) {
      if (is.na(depth[c0])) { depth[c0] <- depth[v] + 1L; queue <- c(queue, c0) }
    }
  }
  cand_node <- integer(0); cand_cost <- numeric(0); cand_depth <- numeric(0)
  if (is.finite(1 + down[root, 2])) {
    cand_node <- root; cand_cost <- 1 + down[root, 2]; cand_depth <- 0L
  }
  for (v in seq_len(N)) {
    if (v == root) next
    if (forcedBelow[v] != totalForced) next
    if (!is.finite(down[v, 2])) next
    cand_node <- c(cand_node, v); cand_cost <- c(cand_cost, 1 + down[v, 2]); cand_depth <- c(cand_depth, depth[v])
  }
  best <- min(c(noGain, cand_cost))
  if (!is.finite(best)) {
    return(list(cost = INF, states = rep(NA_integer_, N), gain = NA_integer_, ties = vector("list", N)))
  }
  ## Shallowest optimal gain position.
  gain <- NA_integer_
  if (best < noGain) {
    ok <- which(cand_cost == best)
    gain <- cand_node[ok[which.min(cand_depth[ok])]]
  }
  ## Trait classes are the R state indices: 1 = ancestral (0), 2 = derived (1).
  ## Mixing a 0/1 trait with these indices made a tip under the gain node read
  ## parent state "0" and return NA (no admissible transition).
  state <- integer(N)
  tie_set <- vector("list", N)
  if (is.na(gain)) {
    state[] <- 1L
    for (v in seq_len(N)) tie_set[[v]] <- 1L
    return(list(cost = best, states = state, gain = NA_integer_, ties = tie_set))
  }
  ## Subtree of the gain.
  inside <- logical(N)
  stack <- gain
  while (length(stack) > 0) {
    v <- stack[1]; stack <- stack[-1]
    if (inside[v]) next
    inside[v] <- TRUE
    stack <- c(stack, kids[[as.character(v)]])
  }
  ## M_POST[parent, child]: 0 -> 1 is forbidden, 1 -> 0 costs one loss.
  M_POST <- matrix(c(0, INF, 1, 0), nrow = 2, byrow = TRUE)
  pt <- rep(NA_integer_, N)
  pt[root] <- 1L
  ## Pre-order walk from the root.
  stack <- root
  while (length(stack) > 0) {
    v <- stack[1]; stack <- stack[-1]
    p <- pt[v]
    if (!inside[v]) {
      state[v] <- 1L
      tie_set[[v]] <- 1L
    } else if (v == gain) {
      state[v] <- 2L
      tie_set[[v]] <- 2L
    } else {
      cost_from <- function(t) M_POST[p, t] + down[v, t]
      vals <- c(cost_from(1), cost_from(2))
      bestv <- min(vals)
      ties <- which(is.finite(vals) & abs(vals - bestv) <= 1e-9 * pmax(1, abs(bestv), abs(vals)))
      state[v] <- if (p %in% ties) p else ties[1]
      tie_set[[v]] <- ties
    }
    for (c0 in kids[[as.character(v)]]) pt[c0] <- state[v]
    stack <- c(rev(kids[[as.character(v)]]), stack)
  }
  list(cost = best, states = state, gain = gain, ties = tie_set)
}

## Equal-rates Mk marginal ancestral reconstruction: Felsenstein pruning
## (down-pass) + parent/sibling up-pass, normal space. Set-valued tips multiply
## the likelihood of every member; a missing tip is uninformative.
mk_asr <- function(tree, tip_states, states, rate) {
  ntip <- length(tree$tip.label)
  k <- length(states)
  parent <- tree$edge[, 1]
  child <- tree$edge[, 2]
  kids <- split(seq_along(child), parent)  # edge-row indices per parent
  root <- setdiff(unique(parent), unique(child))
  N <- ntip + tree$Nnode
  tip_sets <- lapply(tree$tip.label, function(lab) tip_index(tip_states, lab, states))
  L <- matrix(1, nrow = N, ncol = k)
  rownames(L) <- as.character(seq_len(N))
  for (v in sort(as.integer(names(kids)), decreasing = TRUE)) {
    rows <- kids[[as.character(v)]]
    vec <- rep(1, k)
    for (r in rows) {
      ch <- child[r]
      m <- if (ch <= ntip) {
        xi <- tip_sets[[ch]]
        if (length(xi) == 0) rep(1, k) else as.numeric(seq_len(k) %in% xi)
      } else L[ch, ]
      vec <- vec * (p_er(bl[r], k, rate) %*% m)
    }
    s <- sum(vec)
    L[v, ] <- if (s > 0) vec / s else rep(1 / k, k)
  }
  G <- matrix(1 / k, nrow = N, ncol = k)
  rownames(G) <- as.character(seq_len(N))
  for (v in sort(as.integer(names(kids)))) {
    rows <- kids[[as.character(v)]]
    for (r in rows) {
      ch <- child[r]
      if (ch <= ntip) next
      sib_msg <- rep(1, k)
      for (r2 in rows) {
        ch2 <- child[r2]
        if (ch2 == ch) next
        m2 <- if (ch2 <= ntip) {
          xi <- tip_sets[[ch2]]
          if (length(xi) == 0) rep(1, k) else as.numeric(seq_len(k) %in% xi)
        } else L[ch2, ]
        sib_msg <- sib_msg * (p_er(bl[r2], k, rate) %*% m2)
      }
      G[ch, ] <- p_er(bl[r], k, rate) %*% (G[v, ] * sib_msg)
      G[ch, ] <- G[ch, ] / sum(G[ch, ])
    }
  }
  post <- L * G
  post / rowSums(post)
}

# --- analysis ---------------------------------------------------------------

cat("CladeForge reproducible analysis\\n")
cat("Tree:", ntip <- length(tree$tip.label), "tips,", tree$Nnode, "internal nodes\\n\\n")

internal_nodes <- (length(tree$tip.label) + 1):(length(tree$tip.label) + tree$Nnode)

for (ch in characters) {
  cat("== Character:", ch$name, "==\\n")
  if (ch$type != "discrete" || length(ch$states) < 2) {
    cat("   continuous or single-state: exported as data only\\n\\n")
    next
  }
  scored <- ch$tips[intersect(names(ch$tips), tree$tip.label)]
  cost <- ch$cost
  if (is.null(cost)) {
    k <- length(ch$states)
    cost <- matrix(1, k, k); diag(cost) <- 0
  }
  if (identical(ch$model, "dollo") && length(ch$states) == 2) {
    dp <- dollo_sankoff(tree, scored, ch$states)
    cat(sprintf("   Dollo minimum cost (single gain): %g\\n", dp$cost))
    cat("   Reconstructed states (tips 1..", length(tree$tip.label), ", then internals):\\n", sep = "")
    cat(paste(dp$states, collapse = " "), "\\n")
    if (!is.na(dp$gain)) cat("   Gain on the branch entering node", dp$gain, "\\n")
  } else {
    sp <- sankoff(tree, scored, ch$states, cost)
    cat(sprintf("   Sankoff minimum cost: %g (step-matrix units)\\n", sp$cost))
    cat("   Reconstructed states (tips 1..", length(tree$tip.label), ", then internals):\\n", sep = "")
    cat(paste(sp$states, collapse = " "), "\\n")
  }
  if (isTRUE(ch$refused)) {
    # Parsimony/Dollo does not need a rate; only the Mk leg is refused. Running
    # the Mk leg at a substituted rate would make the script disagree with the
    # app, so it is skipped with the app's own reason.
    cat("   Mk: NOT RE-RUN:", ch$refuseReason, "\\n")
    cat("   (The parsimony/Dollo baseline above does not depend on the rate.)\\n\\n")
  } else {
    cat("   Mk posterior at each internal node (states:",
        paste(ch$states, collapse = " / "), ")\\n")
    asr <- mk_asr(tree, scored, ch$states, ch$rate)
    print(round(asr[as.character(internal_nodes), , drop = FALSE], 3))
    cat("\\n")
  }
}

# --- figure -----------------------------------------------------------------
# A same-data rendering of the GUI figure: character-coloured tips (first
# discrete character) + posterior pies at internal nodes + auto legend, in the
# layout the project is displayed as. Manual positions / collapsed clades /
# custom edges / era bands are GUI-only and are not reproduced here.

discrete <- Filter(function(ch) ch$type == "discrete" && length(ch$states) >= 2 &&
                     !isTRUE(ch$refused), characters)

# cairo_pdf renders unicode labels reliably; pdf() is the documented fallback
# when the R build has no cairo support (capabilities("cairo") is FALSE).
if (isTRUE(capabilities("cairo"))) {
  cairo_pdf("cladeforge_reconstruction.pdf", width = 9, height = 7)
} else {
  cat("NOTE: this R build has no cairo support; using pdf() instead.\\n")
  pdf("cladeforge_reconstruction.pdf", width = 9, height = 7)
}
par(mar = c(2, 1, 2, 2), xpd = NA)
cat("Figure layout: type = ${plot.type}, use.edge.length = ${plot.useEdgeLength && tree.hasLengths ? 'TRUE' : 'FALSE'}",
    "(${plot.note})\\n")
plot(tree, type = ${rStr(plot.type)}, use.edge.length = ${plot.useEdgeLength && tree.hasLengths ? 'TRUE' : 'FALSE'},
     show.tip.label = TRUE,
     label.offset = 0.3,
     edge.color = "#374151", edge.width = 1.4)
title(main = ${rStr(project.name)}, cex.main = 1.0)

if (length(discrete) > 0) {
  main <- discrete[[1]]
  scored <- main$tips[intersect(names(main$tips), tree$tip.label)]
  k <- length(main$states)
  tip_col <- rep("#6b7280", length(tree$tip.label))
  names(tip_col) <- tree$tip.label
  for (lab in names(scored)) {
    st <- scored[[lab]]
    if (length(st) == 1) {
      idx <- match(st, main$states)
      if (!is.na(idx)) tip_col[[lab]] <- main$colors[[idx]]
    }
  }
  tiplabels(pch = 16, col = tip_col, cex = 1.4, offset = 0.15)
  asr <- mk_asr(tree, scored, main$states, main$rate)
  nodelabels(node = internal_nodes, pie = asr[as.character(internal_nodes), , drop = FALSE],
             piecol = main$colors, cex = 0.7)
  legend("topleft", legend = main$states, fill = main$colors,
         title = main$name, bty = "n", cex = 0.8)
}

dev.off()

cat("Wrote cladeforge_reconstruction.pdf\\n")
`;
}
