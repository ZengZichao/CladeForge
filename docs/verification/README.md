# Verification record

This directory holds the machine-readable summary cited by the manuscript and
the code checklist. It records what was run, on which snapshot, and with which
runtime; it is not a substitute for the scientific checks described in
Supplementary §S5.4.

## Test suite

- File: `vitest-report.json` — a summary, not the per-test reporter log.
- Command: `npx vitest run --reporter=json --outputFile=/tmp/vitest-report.json`
  followed by the summariser that writes this file. The raw log is not committed
  because Vitest records absolute paths for every test file.
- Snapshot: v0.4.0 (the commit that contains this report).
- Runtime: Node.js v20.20.2, macOS (Darwin 27.2.0, arm64), 2026-12-09; R 4.6.2
  with ape 5.8.1 was on PATH, so the five R-dependent cases in
  `src/io/scriptExportR.test.ts` ran rather than skipped. The separate CI
  cross-check job pins R 4.5.3 with ape 5.8-1, phangorn 2.12.1 and caper 1.0.1.
- Result: 1,545 cases in 133 files; 1,539 passed, 0 failed, 6 opt-in wall-clock
  checks skipped (`CLADEFORGE_TIMING_GATE` unset).

The six skipped cases are deliberately relaxed wall-clock ceilings, not
correctness assertions. They are host-dependent and are never enabled in CI.

The path-relative full reporter log is kept with the review evidence outside
this repository, so the committed summary contains no absolute path and no
per-test entry.

## Third-party comparison

`scripts/cross-check/ape_agreement.R` and `scripts/cross-check/fritz_purvis.R`
regenerate the fixtures under `scripts/cross-check/fixtures/`. The pinned
environment is R 4.5.3 with ape 5.8-1, phangorn 2.12.1 and caper 1.0.1, installed
from a dated CRAN snapshot (see `.github/workflows/ci.yml`).

## Figure build

`CladeForge-手稿正图/build_figures.py` renders every plate from its authored SVG
and writes `figure-manifest.json` with the pixel size, measured density and a
SHA-256 prefix. The manuscript files are outside this repository; the script is
kept with them and is reproduced in the review archive.
