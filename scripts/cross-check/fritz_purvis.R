#!/usr/bin/env Rscript
# AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
# Third-party reference for the Fritz–Purvis D statistic.
#
# caper::phylo.d computes D from (i) the observed total change in a binary trait
# along the tree, (ii) a Brownian-motion null simulated from the phylogenetic
# covariance matrix and thresholded to the observed state frequency, and (iii) a
# random permutation null. This script regenerates the committed fixture
# `fixtures/fritz-purvis.tsv` on five trees, which
# `src/model/statsFritz.test.ts` replays against the TypeScript implementation.
#
# Requirements: R with caper and ape (CI installs caper 1.0.1 from a dated CRAN
# snapshot). Run from the repository root:
#   Rscript scripts/cross-check/fritz_purvis.R
# The RNG seed (42) and the permutation count (5,000) are part of the fixture;
# changing either invalidates the comparison tolerances in the test.

suppressPackageStartupMessages({library(caper); library(ape)})
trees <- list(
  balanced_clustered = list(nwk='((A:1,B:1)X:1,(C:1,D:1)Y:1)R;', states=c(A=1,B=1,C=0,D=0)),
  balanced_overdispersed = list(nwk='((A:1,B:1)X:1,(C:1,D:1)Y:1)R;', states=c(A=1,B=0,C=1,D=0)),
  pectinate_clustered = list(nwk='((((A:1,B:1)U:1,C:1)V:1,D:1)W:1,E:1)R;', states=c(A=1,B=1,C=0,D=0,E=0)),
  unequal_lengths = list(nwk='((A:1,B:3)X:2,(C:2,D:1)Y:4)R;', states=c(A=1,B=1,C=0,D=1)),
  eight_tips = list(nwk='(((A:1,B:1)U:2,(C:1,D:1)V:2)W:3,((E:1,F:1)X:2,(G:1,H:1)Y:2)Z:3)R;',
                    states=c(A=1,B=1,C=1,D=1,E=0,F=0,G=0,H=1))
)
out <- c('tree\tD\tobserved\tmeanBM\tmeanRandom\tpValue\tpBrownian\tpermut\tseed')
set.seed(42)
for (nm in names(trees)) {
  tr <- read.tree(text=trees[[nm]]$nwk)
  st <- trees[[nm]]$states
  dat <- data.frame(taxon=names(st), trait=as.numeric(st))
  cd <- comparative.data(tr, dat, taxon, vcv=TRUE)
  r <- phylo.d(cd, binvar=trait, permut=5000)
  out <- c(out, paste(nm, r$DEstimate, r$Parameters$Observed, r$Parameters$MeanBrownian,
                      r$Parameters$MeanRandom, r$Pval1, r$Pval0, 5000, 42, sep='\t'))
}
dest <- file.path('scripts','cross-check','fixtures','fritz-purvis.tsv')
writeLines(out, dest)
cat('wrote', dest, '\n')
