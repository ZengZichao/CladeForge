<!-- AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md -->

# CladeForge Project File Format (.cladeforge.json)

A field-by-field guide to the project file, companion to §14 of the user manual. The file is meant
to be readable and writable by other tools without anyone having to read the application's source
code.

## Outer wrapper

```json
{
  "app": "CladeForge",
  "version": "0.2.0",
  "project": { … }
}
```

- `version` — the file-format version this document was last checked against.
  A `0.1.0` file is upgraded on load (see below); a file with a newer version is
  opened as far as possible, and the load report says so.
- Unknown top-level keys are kept unchanged and written back on save.
- A bare project object (no wrapper) is accepted too.

## File-format version ↔ application version

| format version | written by | on load |
|---|---|---|
| 0.1.0 | ≤ 0.1.x | upgraded to 0.2.0 (fields added later get their default values) |
| 0.2.0 | ≥ 0.2.0 | current |

The format version is defined in the application's own model code; the application version is
recorded in every saved file as `project.appVersion`.

## Project fields (0.2.0)

| field | type | meaning |
|---|---|---|
| `nodes` | `Record<id, TreeNode>` | all tree nodes, keyed by id; see TreeNode below |
| `rootId` | id | root of the tree |
| `customEdges` | array | user-drawn **custom links** (自定义连线, the object name used in the interface; on the data side these are the reticulate edges, 网状关系, of `CustomEdgeKind`). They are annotations only — they never enter parsimony, Mk or DTL calculations; each may carry `kind: 'hgt' \| 'hybridization' \| 'symbiosis' \| 'recombination' \| 'association'` and `note` |
| `layout` | object | mode/type/orientation/hGap/vGap + `timeUnit`, `timeAxisLength` (px; independent of topology), `timeScale: 'linear'\|'sqrt'\|'log'`, `timeLogOrigin`, `secondTimeUnit`, `supportThreshold`, `collapseBelowThreshold`, `labelLod` |
| `canvas` | object | width/height/background (an explicit colour value, never a reference to a theme colour) |
| `defaults` | object | the `node` / `branch` / `edge` style defaults + `branchGradient`; `edge` here is the **custom-link** style, not a tree branch (枝) |
| `characters` | array | characters (性状) — the user-defined feature mapped onto the tree (the older word "trait" is avoided in visible text); discrete characters carry ordered `states` (id/label/color) + optional `costMatrix` (Infinity forbids a transition), `model: 'unordered'\|'wagner'\|'dollo'\|'custom'`, `weight` |
| `events` | array | evolutionary events; `typeId` keys the catalogue (built-ins + `customEventTypes`), per-event marker overrides optional |
| `layers` / `activeLayerId` / `layerStore` | — | hypothesis layers; each layer may carry `statement`, `prediction`, `status`, `evidence[]`, `author`, `createdAt/updatedAt`; the non-active snapshots live in `layerStore` |
| `environmentalEvents` | array | dated context bands on the time axis |
| `calibrationPoints` | array | fossil constraint notes `{nodeId, minAge, maxAge, source?}` — annotation and validation only, NOT a dating computation |
| `geneTrees` | array | embedded gene trees for DTL; `assumptions` keyed by gene node id. Each assumption may additionally carry the OPTIONAL embedded-view path fields `branchFraction` (0–1 position within the host species branch; clamped on load) and `transferDonor` (species node id of an explicit HGT donor outside the recipient subtree; dropped on load when the node no longer exists) — see the embedded reconciliation view |
| `reconCosts` | object | DTL cost vector `{dup, transfer, loss}` |
| `reconOptions` | object | `{freeRoot? (default false), rootTransferCost?, tiePriority?, }` |
| `customEventTypes` | array | user-defined event ontology (`CustomEventType`) |
| `analysisResults` | array | retained analysis runs `{id, kind, fingerprint, method, params, version, createdAt, payload, pinned?}` |
| `provenance` | object | `{topologySource?, lengthSource?, dateSource?, traitSource?, methodsNote?, createdUtc?, modifiedUtc?}` — `traitSource` is the character (性状) provenance key; the field name predates the terminology change and is kept for compatibility |
| `sourcePath` | string | absolute path of the last open/save (desktop build only) |
| `savedAt` / `savedRevision` / `modifiedAt` / `appVersion` | — | save bookkeeping |

## TreeNode (0.2.0)

```json
{
  "id": "…", "label": "…", "parentId": "…" | null, "childrenIds": ["…"],
  "branchLength": 0.5,
  "support": 95, "supportKind": "bootstrap", "supportScale": "percent",
  "age": 12.0, "ageMin": 10.1, "ageMax": 14.9, "ageSource": "fossil", "ageCitation": "…",
  "position": {"x":0,"y":0}, "pinned": false, "collapsed": false,
  "style": {…}, "branchStyle": {…},
  "charStates": { "<characterId>": "s0" | 3.2 | ["s0","s1"] },
  "charMeta": { "<characterId>": {"confidence":"high","support":"…","accession":"…","doi":"…"} },
  "hypothesisNote": "…",
  "annotations": { "host": "human", "country": "CN", "date": "2024-01-31" },
  "meta": { "rooted": true, "comments": ["&note=…"], "nhx": {"S": "human"} }
}
```

- `charStates` value is a single state id (string), a number (continuous), or
  an ARRAY of state ids — a polymorphic / partially-observed set, scored by
  parsimony as the cheapest member and by Mk as the union of member likelihoods.
- `supportScale` is declared at import (0–1 fraction vs 0–100 percent); a value
  of `1` means **1%** under the percent convention and **100%** under the
  fraction convention — consumers MUST read the scale.
- `meta` must survive a load/save cycle unchanged:
  - `meta.rooted` records an explicit `[&R]` / `[&U]` declaration from the
    source file (a trifurcate root is re-read as *unrooted*, so an explicitly
    rooted wide root exports with `[&R]` to keep the result stable);
  - `meta.comments` keeps every Newick bracket comment on the node, oldest
    first, so annotations survive a write → read cycle;
  - `meta.nhx` is the parsed `&&NHX:` key/value map of the node's NHX
    annotation.
- The POSITION of a Newick comment is not part of the contract: a comment
  written before a branch length (`A[comment]:1`) is written back after it
  (`A:1[comment]`). The text is kept unchanged, but strict third-party parsers
  that key on comment position may read the two differently.

## Minimal file

```json
{
  "app": "CladeForge",
  "version": "0.2.0",
  "project": {
    "id": "demo",
    "name": "Minimal",
    "version": "0.2.0",
    "rootId": "r",
    "nodes": {
      "r": {"id": "r", "label": "root", "parentId": null, "childrenIds": ["a", "b"]},
      "a": {"id": "a", "label": "Alpha", "parentId": "r", "childrenIds": []},
      "b": {"id": "b", "label": "Beta", "parentId": "r", "childrenIds": []}
    },
    "customEdges": [],
    "layout": {"mode": "auto", "type": "rectangular-cladogram", "orientation": "LR", "hGap": 150, "vGap": 46},
    "canvas": {"width": 1600, "height": 1000, "background": "#ffffff"},
    "characters": [],
    "events": [],
    "layers": [{"id": "L1", "name": "Hypothesis 1"}],
    "activeLayerId": "L1",
    "layerStore": {},
    "environmentalEvents": [],
    "calibrationPoints": []
  }
}
```

Copy the JSON above into `minimal.cladeforge.json` and open it — that is the
whole format for a two-tip tree.

## Non-finite numbers in the file (`cf-nonfinite`)

JSON has no literal for `Infinity` / `-Infinity` / `NaN`, and ordinary JSON writers turn all three
into `null`. CladeForge cost matrices USE non-finite values as DATA — a Sankoff step-matrix cell of
`Infinity` means "this transition is forbidden". A `null` there would silently turn a forbidden
transition into a default cost, so every CladeForge writer (the project serialiser, the workspace
autosave) writes a tagged object in place of the number:

```json
"costMatrix": [[0, {"cf-nonfinite": "Infinity"}], [1, 0]]
```

| tag value | reads back as |
|---|---|
| `"Infinity"` | `+Infinity` (forbidden transition) |
| `"-Infinity"` | `-Infinity` |
| `"NaN"` | `NaN` |

A reader MUST recognise the `{"cf-nonfinite": …}` marker key inside numeric
arrays and turn it back into the number, or forbidden transitions collapse to ordinary costs. The
marker only ever appears where a number was expected; a plain number is
written as-is.

## Machine-readable format definition

A separate machine-readable definition file (a JSON Schema) is not published yet. This document is
the written field reference, and the application's own model code is the final authority; do not
assume a `schemas/project-0.2.0.schema.json` file exists.
