#!/usr/bin/env Rscript
# CladeForge reproducible-analysis script
# Project : 非时间树示例
# Format  : CladeForge project v0.2.0
# Software: CladeForge 0.4.0
# Generated: (timestamp omitted in fixture)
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
#   性状 1: r = 0.0000677833 (ml) — fitted at export time (ML)
#   性状 2: r = 0.0000685678 (ml) — fitted at export time (ML)
#
# What this script reproduces, and what it does not:
#   REPRODUCED (same algorithms as the application):
#     * Sankoff parsimony with the project's step matrix (advisory baseline),
#       including forbidden transitions and polymorphic tips;
#     * the single-gain Dollo DP for model:dollo binary characters;
#     * equal-rates Mk ancestral-state reconstruction (pruning + up-pass).
#   APPROXIMATED:
#     * a PDF figure drawn from the same data — character-coloured tips,
#       posterior pies, legend — in the project's cladogram layout
#       (equal branch spacing, like the CladeForge cladogram (branch lengths ignored)). It is NOT a pixel copy: manual node positions, collapsed
#       clades, custom reticulation edges, era bands and the interactive
#       ladderising order are GUI state that ape does not consume.
#   Branch lengths: present, used as given (recorded zeros kept as zeros).
# Run with: Rscript this_file.R   (install.packages("ape") if needed)

library(ape)

# The tree is assembled from vectors rather than parsed from Newick, so every
# label survives byte-exact even where ape's own reader would mangle it.
tree <- structure(
  list(
    edge = matrix(c(12, 13, 12, 14, 13, 15, 13, 16, 14, 17, 14, 18, 15, 1, 15, 2, 16, 3, 16, 4, 17, 19, 17, 5, 18, 6, 18, 7, 19, 20, 19, 21, 20, 8, 20, 9, 21, 10, 21, 11), ncol = 2, byrow = TRUE),
    edge.length = c(500, 600, 700, 800, 150, 350, 2800, 2800, 2700, 2700, 50, 150, 50, 150, 600, 700, 2600, 2600, 2500, 2500),
    Nnode = 10L,
    tip.label = c("Taxon_N", "Taxon_O", "Taxon_P", "Taxon_Q", "Taxon_F", "Taxon_H", "Taxon_I", "Taxon_R", "Taxon_S", "Taxon_T", "Taxon_U"),
    node.label = c("Taxon_A", "Taxon_B", "Taxon_C", "Taxon_J", "Taxon_K", "Taxon_D", "Taxon_G", "Taxon_E", "Taxon_L", "Taxon_M")
  ),
  class = "phylo"
)

# Branch lengths: only a project with NO recorded lengths falls back to unit
# lengths. A recorded zero is data (a synchronous divergence) and is kept.
bl <- tree$edge.length
if (is.null(bl)) {
  bl <- rep(1, nrow(tree$edge))
  cat("NOTE: the tree carries no branch lengths; Mk probabilities and the\n")
  cat("      figure use unit (equal) branch lengths, i.e. topology-only inference.\n\n")
} else if (all(bl == 0)) {
  cat("NOTE: every branch length is recorded as zero; the Mk transition matrix\n")
  cat("      is the identity, so the rate is not identifiable from the data and\n")
  cat("      the posteriors equal the tip likelihoods.\n\n")
}

characters <- list(
  list(
    name = "性状 1",
    type = "discrete",
    model = "unordered",
    states = c("状态 A", "状态 B", "状态 C"),
    colors = c("#7c3aed", "#0ea5e9", "#f59e0b"),
    cost = NULL,
    rate = 0.0000677833,
    rateMethod = "ml",
    rateSource = "fitted at export time (ML)",
    refused = FALSE,
    tips = list("Taxon_N" = c("状态 A"), "Taxon_O" = c("状态 A"), "Taxon_P" = c("状态 B"), "Taxon_Q" = c("状态 B"), "Taxon_R" = c("状态 C"), "Taxon_S" = c("状态 C"), "Taxon_T" = c("状态 C"), "Taxon_U" = c("状态 C"))
  ),
  list(
    name = "性状 2",
    type = "discrete",
    model = "unordered",
    states = c("状态 A", "状态 B", "状态 C"),
    colors = c("#dc2626", "#f97316", "#22c55e"),
    cost = NULL,
    rate = 0.0000685678,
    rateMethod = "ml",
    rateSource = "fitted at export time (ML)",
    refused = FALSE,
    tips = list("Taxon_N" = c("状态 C"), "Taxon_O" = c("状态 C"), "Taxon_P" = c("状态 C"), "Taxon_Q" = c("状态 C"), "Taxon_R" = c("状态 A"), "Taxon_S" = c("状态 A"), "Taxon_T" = c("状态 B"), "Taxon_U" = c("状态 B"))
  )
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

cat("CladeForge reproducible analysis\n")
cat("Tree:", ntip <- length(tree$tip.label), "tips,", tree$Nnode, "internal nodes\n\n")

internal_nodes <- (length(tree$tip.label) + 1):(length(tree$tip.label) + tree$Nnode)

for (ch in characters) {
  cat("== Character:", ch$name, "==\n")
  if (ch$type != "discrete" || length(ch$states) < 2) {
    cat("   continuous or single-state: exported as data only\n\n")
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
    cat(sprintf("   Dollo minimum cost (single gain): %g\n", dp$cost))
    cat("   Reconstructed states (tips 1..", length(tree$tip.label), ", then internals):\n", sep = "")
    cat(paste(dp$states, collapse = " "), "\n")
    if (!is.na(dp$gain)) cat("   Gain on the branch entering node", dp$gain, "\n")
  } else {
    sp <- sankoff(tree, scored, ch$states, cost)
    cat(sprintf("   Sankoff minimum cost: %g (step-matrix units)\n", sp$cost))
    cat("   Reconstructed states (tips 1..", length(tree$tip.label), ", then internals):\n", sep = "")
    cat(paste(sp$states, collapse = " "), "\n")
  }
  if (isTRUE(ch$refused)) {
    # Parsimony/Dollo does not need a rate; only the Mk leg is refused. Running
    # the Mk leg at a substituted rate would make the script disagree with the
    # app, so it is skipped with the app's own reason.
    cat("   Mk: NOT RE-RUN:", ch$refuseReason, "\n")
    cat("   (The parsimony/Dollo baseline above does not depend on the rate.)\n\n")
  } else {
    cat("   Mk posterior at each internal node (states:",
        paste(ch$states, collapse = " / "), ")\n")
    asr <- mk_asr(tree, scored, ch$states, ch$rate)
    print(round(asr[as.character(internal_nodes), , drop = FALSE], 3))
    cat("\n")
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
  cat("NOTE: this R build has no cairo support; using pdf() instead.\n")
  pdf("cladeforge_reconstruction.pdf", width = 9, height = 7)
}
par(mar = c(2, 1, 2, 2), xpd = NA)
cat("Figure layout: type = cladogram, use.edge.length = FALSE",
    "(equal branch spacing, like the CladeForge cladogram (branch lengths ignored))\n")
plot(tree, type = "cladogram", use.edge.length = FALSE,
     show.tip.label = TRUE,
     label.offset = 0.3,
     edge.color = "#374151", edge.width = 1.4)
title(main = "非时间树示例", cex.main = 1.0)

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

cat("Wrote cladeforge_reconstruction.pdf\n")
