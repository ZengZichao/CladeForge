<!-- AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md -->

# Changelog

All notable changes to CladeForge are documented here. Format: Keep a
Changelog 1.1.0; versions follow [SemVer](https://semver.org) while pre-1.0.

## [0.4.0] — 2026-12-09

### Added

- DTL solver controls in the reconciliation workspace: cost vector and presets,
  free-root, time feasibility and tie priority, with **Compute optimum** and
  **Apply optimum**. Optimal cost, event counts, root placement, ambiguity count
  and the time-feasibility report are shown before anything is applied.
- Mk rate-fitting diagnostics: profile grid, whether the optimum sits on a
  boundary, whether the high-rate side is a saturation plateau, and whether the
  rate is identified by the data, with an explicit warning for a plateau.
- A regenerated Fritz–Purvis D reference fixture and a comparison test against
  `caper::phylo.d`.

### Fixed

- The DTL solver is reachable from the interface again.
- R export keeps analysis semantics aligned with the application: forbidden
  transitions (`Infinity`), polymorphic tips, tie-breaking order, a saved moment
  rate versus an ML fit, Dollo characters, all-zero branch lengths and rejected
  characters, with a real `capabilities("cairo")` fallback.
- The Fritz–Purvis D Brownian null is simulated on the tree (shared ancestry)
  and thresholded to the observed state frequency.
- The joint ASR max-product pass visits children before their parent.
- Dollo reconstruction keeps the single-gain constraint and no longer reads an
  infinite no-gain score as a derived state outside the gain subtree.
- Wagner is described correctly as an ordered, reversible model in homoplasy
  notices.
- DTL time feasibility reports `ages`, `partial` or `topology` together with the
  number of aged species nodes; reconciliation reports use documented unit costs
  by default and print every model option.
- Benchmark labels describe the summed column accurately; version, citation and
  R cross-check environment metadata are aligned, with CI pinning R 4.5.3 and a
  dated CRAN snapshot.

## [0.3.1] — 2026-11-25

### Added

- Batch character-state assignment in the multi-selection inspector, TIFF export,
  calibration intervals drawn as error bars on the time axis, and a refreshed
  catalogue of feature-oriented demo samples.
- Embedded (nested) reconciliation layout: species tubes with gene lineages
  nested inside, Alt + click path building, and embedded-figure SVG export.
- Command-palette import/export categories, richer reconciliation empty-state
  actions, and content in the inspector empty state.

### Changed

- A fresh blank tab is the front page; module order, sidebar hierarchy and
  field alignment were unified across layouts.
- Reconciliation view state is stored per tab; export options show a summary and
  support named presets; menus and toolbars were consolidated.
- Built-in samples were rebuilt around self-contained feature demos with
  fictional `Taxon_*` taxa and strictly binary trees.
- Design-token semantics, contrast, focus behaviour and keyboard/menu contracts
  were tightened across the interface and both documentation languages.

### Fixed

- Direct-node rerooting is separate from branch-midpoint rooting and preserves
  branch lengths; asynchronous saves bind to the originating tab and revision;
  browser downloads are reported honestly.
- Both reconciliation side panels can be hidden and restored independently;
  the explicit transfer-donor assumption is honoured in the nested view.
- Markdown comment/link rendering, line-ending handling and project JSON parsing
  were hardened; touch targets and narrow-window layouts were fixed.
- Panel recovery after errors, preference persistence, sample new-tab semantics,
  calibration validation, NeXML round-trip compatibility and CSV/Newick import
  guards were repaired.
- Dependencies carrying public security advisories were updated.

## [0.3.0] — 2026-11-10

### Added

- Character-matrix and annotation-table CSV/TSV import/export, NEXUS
  `DATA`/`CHARACTERS`/`ASSUMPTIONS` read-back, clipboard Newick pasting, and
  NeXML export with semantic annotations.
- Comparative methods: Blomberg's K with a Brownian-motion p-value, Yule-
  standardised Sackin/Colless z-scores, root-to-tip regression, Faith's PD,
  MPD/MNTD/NRI/NTI and Fritz–Purvis D.
- Parsimony options (ACCTRAN/DELTRAN, MPR sampling, polymorphic tips, fractional
  step costs, `Infinity` as a forbidding cost, model presets); Mk rate estimation
  by maximum likelihood with profile-likelihood intervals and sensitivity;
  joint MAP ancestral-state reconstruction, stochastic maps and polymorphic-tip
  support.
- DTL features: random polytomy resolution with replicate spread, gene-tree
  rerooting, age-aware transfer feasibility, cost presets, tie priority, opt-in
  free-root, placement-cost lists and many-to-one tip-mapping import.
- Hypothesis layers with statement, prediction, lifecycle status, evidence,
  author and timestamps, plus an A/B diff view.
- Recorded analysis runs with method, parameters, fingerprint, version and CSV
  export; Robinson–Foulds and weighted-RF tree distances and tree-set spread.
- Figure export settings dialog with DPI control, opt-in support values, scale
  bar, legend toggle and metadata; save-in-place, Save As, Revert to disk, dirty
  flags and same-file tab deduplication.
- Keyboard-operable context menu, marquee selection, bulk collapse/expand and
  tip sorting, independent time-axis depth mappings, circular time-wheel layout,
  calibrated-age fitting and derived branch lengths.
- Additional microbial and deep-time event presets, user-defined event types,
  CVD-safe shape-plus-code badges, UI scale, colour-vision mode, diagnostics and
  local-data reset, and an ICS chart version stamp.

### Fixed

- Re-rooting preserves non-active hypothesis layers' events and notes.
- Bootstrap support on a 1–100 scale can no longer be read as 100% when a 0–1
  value is expected; support kinds and scales are surfaced explicitly.
- Import/export, statistics, DTL feasibility, stochastic mapping, history,
  reconciliation losses, consensus lengths and PDF export edge cases were fixed,
  with regression tests covering each path.

## [0.2.0] — 2026-10-29

### Added

- Initial tagged release line: a local interactive phylogenetic tree editor with
  character, event and hypothesis layers, time calibration, DTL reconciliation,
  Sankoff/Mk inference assists, SVG/PNG/PDF export and a bilingual English/Chinese
  interface.

## [0.1.0] — earlier

### Added

- Internal development line (single-arm64 build).