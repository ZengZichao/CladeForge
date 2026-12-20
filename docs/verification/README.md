# Verification record

This directory holds the machine-readable summary cited by the manuscript and
the code checklist. It records what was run, on which snapshot, and with which
runtime; it is not a substitute for the scientific checks described in
Supplementary §S5.4.

## Test suite

- File: `vitest-report.json` — a summary, not the per-test reporter log.
- Command: `npx vitest run --reporter=json --outputFile=/tmp/vitest-report.raw.json`
  followed by the summariser that writes this file. The raw log is not committed
  because Vitest records absolute paths for every test file.
- Snapshot: `fix/residual-defects-2026-12-20`, based on `main` at `9d1cdee`.
- Runtime: Node.js v22.23.4, Linux x86_64, 2026-12-20. R was not installed, so
  the five R-dependent cases in `src/io/scriptExportR.test.ts` were skipped; the
  separate CI cross-check job pins R 4.5.3 with ape 5.8-1, phangorn 2.12.1 and
  caper 1.0.1 and remains the environment of record for those comparisons.
- Result: 1,612 cases in 138 files; 1,601 passed, 0 failed, 11 skipped — the six
  opt-in wall-clock checks (`CLADEFORGE_TIMING_GATE` unset) plus the five
  R-dependent cases above.

The six wall-clock checks are deliberately relaxed performance ceilings, not
correctness assertions. They are host-dependent and are never enabled in CI.

This report was regenerated for the residual-defect PR because the previous
summary (1,545 cases / 133 files / 6 skipped, macOS + R) no longer matched the
suite. It now records the environment that actually produced it instead of
copying the older machine's runtime line.

The branch was then rebased onto `main` at `9d1cdee` (after #100, which touched
only `.github/workflows/ci.yml`, `package-lock.json` and `src-tauri/Cargo.lock`),
and the suite was re-run on that tree: same 1,612 cases in 138 files, 1,601
passed, 0 failed, 11 skipped. The summary above records that re-run.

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
