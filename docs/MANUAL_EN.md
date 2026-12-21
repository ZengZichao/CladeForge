<!-- AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md -->

# CladeForge — User Manual (English)

**Applies to CladeForge v0.4.0**

中文版本：[MANUAL_ZH.md](./MANUAL_ZH.md)

CladeForge is a local-first, cross-platform desktop application for building, annotating, and exporting phylogenetic trees with an integrated evolutionary semantic layer. It reframes the phylogenetic tree as a *hypothesis scaffold* — a canvas for constructing, comparing, and refining evolutionary scenarios.

This manual covers every feature of the application, organised by workflow stage.

---

## Table of Contents

1. [Getting Started](#1-getting-started)
2. [The Interface](#2-the-interface)
3. [Tree Editing](#3-tree-editing)
4. [Layout and Visualisation](#4-layout-and-visualisation)
5. [Characters and States](#5-characters-and-states)
6. [Evolutionary Events](#6-evolutionary-events)
7. [Hypothesis Layers](#7-hypothesis-layers)
8. [Character Evolution Inference](#8-character-evolution-inference)
9. [DTL Reconciliation](#9-dtl-reconciliation)
10. [Time Calibration](#10-time-calibration)
11. [Styling and Themes](#11-styling-and-themes)
12. [Import and Export](#12-import-and-export)
13. [Keyboard Shortcuts](#13-keyboard-shortcuts)
14. [Project File Format](#14-project-file-format)
15. [Troubleshooting](#15-troubleshooting)

---

## 1. Getting Started

### System Requirements

| Platform | Minimum OS | Architecture | Disk | RAM |
|----------|-----------|-------------|------|-----|
| macOS | 11.0 (Big Sur)¹ | arm64 (aarch64)² | 12.8 MiB measured (v0.2.0 arm64 bundle; installer 4.8 MiB); v0.3.0/v0.3.1 not re-measured | 512 MB |
| Windows | 10 (64-bit) | x86_64 | v0.2.0 release includes `.msi`; size not measured | 512 MB |
| Linux | glibc ≥ 2.28 | x86_64 | v0.2.0 release includes `.deb`/AppImage; size not measured | 512 MB |

¹ 11.0 (Big Sur) is the minimum supported macOS version. Packaged builds from v0.2.0 onward
declare it and will not start on an older system. The v0.1.0 package still carries the older
figure it was built with, and no macOS version below 11.0 has been tested.

² v0.1.0 produced only `CladeForge_0.1.0_aarch64.dmg`, which runs on Apple Silicon only. The v0.2.0
release offers separate Apple Silicon and Intel downloads; v0.3.1 is built by the project's release
process. A single installer covering both architectures is technically possible but has not been
tested.

The application ships no browser engine of its own, but it renders into the operating system's own web view (WKWebView on macOS, WebView2 on Windows, WebKitGTK on Linux), which must therefore be present on the host; no other runtime (Java, Python, or Node.js) is needed to run the app.

### Installation

**Pre-built binaries** — Download from the [Releases page](https://github.com/ZengZichao/CladeForge/releases):
- v0.4.0: current release; installers are built by the project's release process.
- v0.3.1: previous patch release; installers are built by the project's release process.
- v0.3.0: installers are published with the release; build from source below if no installer has been published for your platform.
- v0.2.0: macOS `.dmg` (arm64 and x86_64), Windows `.msi` (x64), Linux `.deb` or AppImage (x86_64).

**Build from source** — for readers who are comfortable with a terminal; everyday use needs none of
this. Clone the repository:

```bash
git clone https://github.com/ZengZichao/CladeForge.git
cd CladeForge
npm install
npm run dev            # open the interface in a browser (no Rust needed)
npm run tauri dev      # run the desktop version while developing
npm test               # run the automated test suite
npm run tauri build    # produces the packaged .app / installer
```

Prerequisites: Node.js ≥ 20.19, Rust ≥ 1.90, npm.

### First Launch

On first launch, CladeForge opens a blank **Untitled** document and shows the empty-state canvas. From there you can create a new tree, import a tree file, or load one of the built-in samples. The sample library is also available from **File › Sample library…** at any time.

The guided tour is an **explicit opt-in** and never opens automatically. Replay it whenever you like:

- from the **?** Help menu in the header (**Getting Started**, 5 steps; **Workflow Tour**, 6 steps);
- by searching "tour" / "workflow" in the ⌘K command palette;
- or from the shortcut-reference dialog (⌘?).

To start immediately, you can:
- **Import a tree** — Drag a `.nwk`, `.newick`, `.tree`, `.tre`, `.nex`, `.nexus` or `.xml` (NeXML) file onto the window (**web build only**; on the desktop build use the File menu — see *Drag-and-drop & file associations* below), or choose **Import tree** in the File menu. ⌘O / Ctrl + O is **Open project**, which reads a `.cladeforge.json` file.
- **Build from scratch** — Select the root and click the header's **+ Add children** button, which opens one dialog for binary, ternary and polytomy splits.
- **Load a sample project** — The empty-state canvas offers **Open tree file** and **New tree file** buttons, plus two sample cards (**Time-tree example** and **Non-time tree example**); the reconciliation workspace empty state offers the **Species–gene tree reconciliation** sample. With content already open, use **File › Sample library…** (or search "sample" in ⌘K) to browse all four samples; each can be opened in a new tab or used to replace the current document. Four built-in **feature-oriented** samples are built entirely from **fictional taxa** (neutral code names like Taxon_A, Taxon_B, … that refer to no real organism), carry no real biological background, and every sample tree is strictly binary: a **time-tree example** (a small time-calibrated tree demonstrating characters and cost matrices, hypothesis layers, event triggers and time calibration), a **non-time tree example** (a larger purely topological tree with 11 tips demonstrating layouts and the legend), a **calibration & events example** (time calibration, calibration points and environmental markers), plus a **species–gene tree reconciliation** sample (a species tree plus two gene trees demonstrating DTL reconciliation, with a pre-wired gene tree and assumptions that opens straight into the reconciliation view). Each sample comes pre-loaded with characters, events, and hypothesis layers, and demonstrates software features rather than real scientific cases.

### Language and Theme

- **Language** — Follows your operating system's language on the first run, then remembers your choice. Switch between English and Chinese at any time from the **Preferences** menu; the UI remounts immediately, including node labels that ship with the built-in samples.
- **Theme** — Defaults to System. Choose Light, Dark, or System in the same **Preferences** menu.
- **Header layout** — From left to right: app name, **File** and **Recent** menus, the toolbar (Standard view / Reconciliation view switch, **+ Add children**, undo / redo, Save), **Preferences** and the **?** Help menu. The project name lives on its **tab** in the tab bar (hover shows the path and disk state), not in the header. Language, theme, UI scale, colour-vision mode, undo depth and similar settings are all in **Preferences**; shortcuts, tours, feedback and About live in the **?** menu. Structural editing lives in the node context menu and the command palette, not in the header.

---

## 2. The Interface

CladeForge uses a three-panel layout designed for efficient phylogenetic workflow:

```
┌───────────────────────────────────────────────────┐
│                    Tab bar (top)                   │
├──────────┬───────────────────────────┬──────────┤
│          │                           │          │
│  Module  │       Canvas (centre)     │ Inspector│
│  Panels  │    Tree visualisation     │ (per-    │
│  (left)  │                           │  object) │
│          │                           │          │
└──────────┴───────────────────────────┴──────────┘
```

### Left Panel — Module Panels

Organised into three groups:

| Group | Modules | Purpose |
|-------|---------|---------|
| **Content** | Characters · Hypotheses · Time · Style | Define characters, manage hypothesis layers, configure time calibration and global styling |
| **Inference** | Analysis | Inference assistants and their results |
| **Output** | Export | File export |

Each module is a collapsible section. Pin a section to keep it expanded, or unpin to let it collapse.

### Centre — Canvas

The main workspace where the phylogenetic tree is displayed and edited. Supports pan, zoom, node dragging, reparenting, link creation, and selection. Structural operations, rerooting, layout switches and view controls live in the node **context menu** (right-click) and the **command palette**; a floating control cluster on the canvas carries the search field, zoom in/out, and fit-to-window.

A **minimap** in the corner provides overview navigation for large trees.

A **scale bar** appears whenever branch lengths are meaningful for the current layout, and a collapsible **canvas legend** lists the character colours, state transitions, event symbols and time annotations currently on screen. Branches whose length was never recorded are drawn grey-dashed and named in the legend, so "no data" is never mistaken for "zero".

### Status Bar

The strip along the bottom reports what is actually on screen: node count, branch count, current zoom percentage (with a note when fit-to-window had to clamp the scale), and the number of selected objects. Selecting exactly two nodes adds an "MRCA highlighted" note.

Save state is split into **two independent areas**, shown separately:

- **Local recovery** — autosave (about 800 ms after you stop typing) writes the whole workspace to local storage on your machine so it survives a restart; this is **not** the project file.
- **Disk** — shows either "Not on disk yet" or the last project-file save time. Only an explicit **File › Save project** (⌘S) / **Save as** updates it.

### Small Windows

Below **900 px** of window width the shell switches to a compact arrangement: the module rail becomes a bottom tab bar, and the left and right panels become overlays that each carry their own close button. ⌘. shows or hides them. At ≤640 px (phones) a one-time notice explains that CladeForge is desktop-first and mobile is for viewing/demonstration; you can continue afterwards. The splitters between panels drag between 180 and 620 px, and the widths are remembered between sessions.

Hiding the panels with ⌘. has an explicit trade-off: the inspector is closed while hidden so it does not keep drawing off-screen, which means its expanded sections and search text reset when the panel comes back. Canvas and document data are unaffected.

### Right Panel — Inspector

When you select a node or custom link on the canvas, the inspector panel shows all editable properties for that object: name, branch length, support value, age, style overrides, character states, evolutionary events, and confidence/evidence metadata. Properties that inherit from global defaults are marked "Inherits global default"; those you have overridden are marked "Overrides global default."

The inspector is searchable — type in its "Search properties…" field to cut straight to a property, and star a property you use often to pin it in a **Favourites** section at the top. Each section header counts how many of its properties this object overrides, and the introductory hints beside sections can be dismissed. Which sections are open, what you starred, and which hints you dismissed are stored per language, so the panel returns the way you left it.

A node's label gets its own placement controls: nine anchor positions plus an automatic one that chooses the side facing away from the parent, and separate X/Y offsets for fine adjustment.

### Command Palette (⌘K)

Press ⌘K (macOS) or Ctrl + K (Windows/Linux) at any time to open the command palette; press it again to close it. The current build lists **56 commands** in seven categories — **File (19), Edit (5), View (4), Tree operations (13), Analysis (5), Reconciliation (5), Help (5)** — displayed in that order. The count covers every entry the palette lists, including the tree-editing commands that appear greyed out and unavailable in the reconciliation workspace. Each entry carries an icon, and entries with a keyboard shortcut also show its keys.

Type to filter. Every command matches its displayed name, its English alias, and the pinyin spelling of its Chinese name, so `dakai` finds Open project and `baocun` finds Save project. Use ↑/↓ to navigate and Enter to execute.

The following live in the **File › Tools** menu (and are searchable in ⌘K):

- **Find & replace** — batch-replace text across node names, hypothesis notes, event labels/notes, character and state names, hypothesis-layer text and gene-tree names; scope it to the current document or all tabs, with a full preview before anything is applied. On the active document this is one undoable step.
- **History** — lists the undo stack and redoable steps (with action names and times); click to jump straight to a step.
- **Sample library** — browse and open built-in samples at any time (new tab, or replace the current document).
- **Operation log** — every import / export / save / validation notification in one reviewable list (successes, warnings, failures), copyable and clearable.

The palette also keeps a few entries found nowhere else: extract the selected subtree into a new tab, import a gene tree, enter or exit the reconciliation view, export the reconciliation report, the tree-distance table, and re-open the Getting Started Tour.

### Tabs

CladeForge supports multiple tabs, each holding an independent project. Click a tab to switch to it, use its × button to close it, and use the **+** button at the end of the tab bar to open a new tab. Tabs are auto-restored on the next launch; corrupt tabs are skipped with a notification.

A tab's tooltip shows three lines: project name, disk path (or "not saved to disk yet"), and disk state (unsaved changes / last save time). **File › Save all tabs** writes the active tab and every parked tab that already has a disk path, then reports how many were written and how many were never saved anywhere. Use **File › Project information…** to rename the project and to fill in author, description and the topology / branch-length / dating / trait sources; the same dialog shows created, modified and on-disk times.

---

## 3. Tree Editing

### Creating Topology

| Operation | How | Where |
|-----------|-----|-------|
| Add binary / ternary / polytomy split | Select a node → **+ Add children**, then choose the split | The header button opens one dialog; the context menu offers the same, including the branch count and hard/soft polytomy type |
| Add sibling | Right-click a node → **+ Sibling** | Context menu or command palette |
| Insert parent | Right-click a node → **Insert parent** | Inserts a node between the selection and its parent |
| Delete node | Select → Delete / Backspace | Risky deletions ask for confirmation, and the Undo in the toast reverts that deletion |
| Rename node | Double-click a node | Inline edit |

### Reparenting and Rerooting

- **Reparent** — Hold Alt and drag a node onto another node. The dragged node moves to the target's children.
- **Reroot at selected** — Right-click → "Reroot at this node", or run it from the command palette. Confirms because rerooting rearranges the whole topology and layout.
- **Midpoint reroot** — Reroots at the midpoint of the longest path (requires branch-length data).
- **Outgroup reroot** — Right-click → "Set as outgroup & reroot."

### Collapse and Ladderize

- **Collapse/Expand** — Right-click a node → "Collapse subtree" or "Expand subtree". Collapsed subtrees show a triangle marker.
- **Ladderize ascending/descending** — Sorts children at every node by subtree size, producing a more compact and readable tree. Available from the context menu or the command palette.

### Custom Links (Reticulation)

Beyond the tree topology, CladeForge supports custom links for reticulation events (hybridisation, horizontal gene transfer, etc.):

1. Hover a node — a small circular **port** appears at its top-right.
2. Drag from the port to another node to create a custom link.
3. Configure the link's label, colour, width, dash style, arrow, and curvature in the inspector panel.
4. Select the link and press Delete, or right-click it to delete it.

### Multiple Selection

- **Shift + click** or **Ctrl/⌘ + click** to select multiple nodes.
- With two nodes selected, their **most recent common ancestor (MRCA)** is highlighted with an orange ring.
- The inspector panel shows batch-edit options (fill, stroke, size, label colour, font size, branch colour, show/hide labels, delete selected).

### Search

Open the search field with the magnifier button in the canvas controls, or press ⌘F / Ctrl + F, to find nodes by label. Matches are highlighted on the canvas and counted. Prefix the query with `type:leaf` or `type:internal` to restrict hits to terminal or internal nodes, and press Enter to cycle through the matches.

---

## 4. Layout and Visualisation

### Layout Types

| Layout | Description |
|--------|-------------|
| **Rectangular cladogram** | Equal-depth steps; branch lengths ignored. Classic publication style. |
| **Rectangular phylogram** | Branch lengths determine horizontal position; tips are not aligned. |
| **Time-calibrated tree (chronogram)** | Nodes positioned on a real time axis by their recorded ages; geological time bands and environmental events overlay it. |
| **Circular tree** | Radial layout; equal-angle or branch-length-based. |

### Orientations

Four orientations are available for every layout type:
- **LR** — Left to right (default)
- **RL** — Right to left
- **TB** — Top to bottom
- **BT** — Bottom to top

### Layout Modes

- **Auto** — Nodes are positioned automatically based on the layout type and spacing parameters.
- **Manual** — You can drag individual nodes to override their position. Pinned nodes are ignored by auto-layout. Use **Re-layout** in the Style module (or the command palette) to clear all manual positions and re-run auto-layout.

### Spacing

Adjust the **level gap** (horizontal spacing between depth levels) and **sibling gap** (vertical spacing between adjacent leaves) in the Style module panel.

### Support Threshold

A project stores a **support threshold** (0–100, default 70), and the **Style module panel does provide a control** for it (“Support threshold” → “Threshold (0–100)”). The threshold applies both on screen and in the exported figure, but it acts differently in each:

- **On the canvas** — a branch whose support falls below the threshold is drawn dashed and lighter.
- **In the exported figure** — the printed support label is drawn in the muted axis grey rather than full black, so weakly supported nodes read as weak in the publication image; the branch geometry itself is left untouched.

Support held on a 0–1 scale (posterior probabilities) is converted to a percentage before the comparison, while bootstrap, SH-aLRT and consensus-frequency values are read on 0–100; trees carrying no support values are unaffected and the panel says so.

The threshold is project data: it is read from the project file.

### Colour Gradient

Enable a depth-based branch colour gradient in the Style module: branches without per-node colour overrides are interpolated from a root colour to a tip colour.

---

## 5. Characters and States

The character system is the core of CladeForge's evolutionary semantic layer. It lets you map characters onto the tree and visualise their distribution, transitions, and ancestral states.

### Creating Characters

1. Open the **Characters** module (left panel, Content group).
2. Click **+ New character**.
3. Enter a name and choose the type:
   - **Discrete** — Define a set of named states, each with a colour (e.g., "Aquatic" = blue, "Terrestrial" = green).
   - **Continuous** — Define a numeric range with a low-value colour and high-value colour ramp.
4. Optionally add a description.

### Assigning States

- **Tips (leaves)** — Observed/known states. Assign via the **Character Matrix** dialog (click "Character matrix…" in the Characters module) or per-node in the inspector panel.
- **Internal nodes** — These are your *ancestral-state hypotheses*. Select an internal node on the canvas, then assign its character state in the inspector's "Character states" section. Each assignment can carry a confidence level (High/Medium/Low) and supporting/contradicting evidence text.

### Character Matrix

The Character Matrix dialog provides a spreadsheet-style view of all tips × all discrete characters. It is the fastest way to enter observation data. Only leaves are listed; ancestral-state hypotheses for internal nodes are set in the canvas inspector.

### Sankoff Step Matrix

For discrete characters, you can define an optional **cost matrix** (Sankoff step matrix) specifying asymmetric transition costs. The matrix editor supports symmetric mode (edit the upper triangle; the lower mirrors automatically). The cost matrix affects parsimony suggestions and consistency checks. Use "Reset to equal weights" to revert to Fitch parsimony (0 on diagonal, 1 elsewhere).

### Colour Mapping

In the Characters module, choose a character under "Colour by", then use the **Paint on** toggle to switch between **Nodes** and **Branches**: node mode paints the node markers, branch mode paints the incoming branch of each child (unassigned branches keep their normal style). Change markers can be drawn at branch midpoints; discrete and continuous characters follow the same rule — both endpoints must carry a value and differ — and the markers can be switched off with "Change markers".

### Missing and Not-Applicable Data

- **Missing (?)** — The state is unknown/unobserved.
- **Not applicable (-)** — The character does not apply to this taxon.

---

## 6. Evolutionary Events

CladeForge provides 27 built-in evolutionary event types across nine groups (26 predefined + 1 user-definable custom): Speciation, Extinction, Evolutionary innovations, Gene flow, Biogeography, Microbial, Gene family evolution, Deep time, and General. Events are *asserted by the user* — they represent your hypotheses about what happened at specific points in the tree.

### Event Catalogue

| Group | Events (badge code) |
|-------|--------|
| **Speciation** | `AL` Allopatric, `SY` Sympatric, `PA` Parapatric, `PO` Polyploid |
| **Extinction** | `LX` Local extinction, `MX` Mass extinction |
| **Evolutionary innovations** | `KI` Key innovation, `AR` Adaptive radiation, `BN` Bottleneck |
| **Gene flow** | `HG` Horizontal gene transfer, `HY` Hybridisation |
| **Biogeography** | `DI` Dispersal, `VI` Vicariance, `RE` Regional extirpation |
| **Microbial** | `SB` Endosymbiotic origin, `GR` Genome reduction, `PG` Plasmid gain, `PH` Viral reassortment, `MG` Metabolic pathway gain, `ML` Metabolic pathway loss, `CR` CRISPR spacer acquisition, `TI` Transposon/ICE integration, `HU` HGT from unsampled donor |
| **Gene family evolution** | `FE` Gene family expansion, `FC` Gene family contraction |
| **Deep time** | `OC` Ocean chemistry shift |
| **General** | `CU` Custom event |

Each event type has a code — two uppercase letters taken from its English name — a default colour, and a default anchor: node, branch, or either. **By default a badge draws its two-letter type code inside the marker.** Text can be turned off per event under “Evolutionary events → Marker style”; the badge then shows only shape and colour. You can override the anchor when placing the event.

### Marker style

Select a node that carries events, expand the event in the inspector, and adjust each event under “Marker style”:

- **Shape** — circle, square, diamond, triangle, star, hexagon;
- **Size** — 5–24 px;
- **Colour** — the badge outline, following the event type or chosen by hand;
- **Show text** — on by default; turn off to draw only shape and colour;
- **Marker text** — leave empty for the type code, or type up to 4 custom characters.

Badges are pure vector graphics: canvas, legend and SVG/PNG/PDF export share the same shape, colour and text rules, and stay readable in greyscale print.

### Placing Events

1. Select a node on the canvas.
2. In the inspector panel, scroll to the **Evolutionary events** section.
3. Click **+ Add event**.
4. Choose the event type, anchor (Node or Branch), and optionally a title and description.
5. Set a confidence level and supporting/contradicting evidence.

### Causal Chains

Events can be linked in causal chains — for example, a key innovation on a branch *triggers* an adaptive radiation at the daughter node. In the event editor, use the **Triggers** dropdown to link events. Causal-chain links are drawn as connecting arcs on the canvas when the events overlay is visible.

### Showing/Hiding Events

Show or hide the events overlay with the toggle in the **Hypotheses** module. When visible, event badges appear on nodes and branches and the canvas legend lists the badges in use with their actual shapes and colours.

---

## 7. Hypothesis Layers

CladeForge supports managing multiple competing evolutionary hypotheses on a shared tree topology.

### How It Works

- **Tip (observed) states are shared** across all layers — they represent empirical data.
- **Internal-node ancestral-state hypotheses, events and per-node “Hypothesis notes” diverge** per layer — each layer is an independent scenario.
- Only the **active layer** lives on the tree nodes; non-active layers are stored separately and restored when you switch.
- **To write a hypothesis on the tree**: select a node and fill “Hypothesis note” under Node in the inspector. The note belongs to the active layer and is drawn in a light pill below the node label; switching layers swaps in that layer’s notes. A blank layer is a scenario you can fill in, not just a meaningless name.

### Managing Layers

Open the **Hypotheses** module (left panel, Content group):
- **New** — Create a blank hypothesis layer (shares tip states; no internal-node hypotheses, events or notes).
- **Duplicate** — Clone the current layer (including ancestral states, events and hypothesis notes) as a starting point for an alternative.
- **Delete** — Remove a layer. Deleting the active layer switches to another.
- **Switch** — Pick a layer from the module's dropdown to activate it. The canvas updates immediately.
- The module's “This layer” summary reports how many notes, ancestral states and events the active layer actually asserts.

### Workflow Example

1. Build your tree topology and assign tip states.
2. Create Layer A ("Morphology-based") and set ancestral-state hypotheses.
3. Duplicate to Layer B ("Molecular-based") and revise the conflicting nodes.
4. Switch between layers to compare scenarios side by side.
5. Export each layer's hypothesis JSON separately for comparison.

---

## 8. Character Evolution Inference

Character evolution inference provides *advisory* suggestions — it does not overwrite your hypotheses. You choose which suggestions to accept.

Open the **Analysis** module (left panel, Inference group) and click **Character evolution inference…**, or use the ⌘K command palette. The Analysis module now owns results and inference only: it summarises the active character's parsimony cost, CI/RI, consistency and correlations, then offers “Character evolution inference” and Mk reconstruction. The tree-summary statistics are collapsed by default so they no longer push the tools out of view. The **character matrix** belongs to character management and stays in the Characters module.

The full dialog covers parsimony ancestral-state suggestions, consistency checks, character correlations and permutation tests; the Analysis module itself only summarises and links to it. Suggestions only enter a hypothesis when you accept them node by node in the inspector.

### Parsimony (Sankoff)

- Computes the minimum-cost ancestral-state reconstruction using the Sankoff algorithm with your step matrix (or Fitch equal weights if none).
- Suggestions are computed for the character currently selected under **Colour by** in the **Characters** module — the Analysis module has no character selector of its own, and there is no batch “generate” button to press first.
- Select an internal node on the canvas and the inspector shows the suggested state beside the one you have asserted. Click **Accept** to adopt it, or leave it alone: nothing enters your hypothesis without that click.
- Where several states are equally optimal at a node, the ambiguity is reported instead of one being picked silently.

### Mk-Model Probabilistic ASR

Ancestral-state reconstruction under the Mk (Markov-k) model, configured in the dialog's **ASR model settings**:

- **Rate model** — Only the **ER (equal-rates)** Mk model is implemented: the closed-form transition probability holds for ER alone, so SYM and ARD are deliberately not offered.
- Uses Felsenstein pruning (down-pass) + sibling/parent up-pass for marginal posterior probabilities.
- All likelihood computations are carried out on log-transformed values (log-sum-exp), so very large trees do not lose precision to extremely small numbers.
- The rate is normalised by the mean branch length, so the result does not change when the branch lengths are rescaled.
- Results are displayed as **pie charts** on internal nodes, showing the probability distribution over states.
- **Display threshold** (“Show only states with posterior probability ≥ the threshold”) is a rendering control only: wedges below the threshold are not drawn, and when one state reaches 1 − threshold the pie is filled solid with that state. The threshold never enters the likelihood calculation.

Branch-length problems are **reported per class, not silently patched**, because the four cases mean different things — an unset length is not a recorded zero:

| Branch-length problem reported in the result summary | How ASR handles it |
|-------------------------------------------|--------------------|
| No branch length recorded | imputed as 1 |
| Branch length recorded as 0 | kept as 0 — a genuine zero-length branch |
| Negative branch length | invalid, imputed as 1 |
| Branch length that is not a finite number (NaN / ∞) | invalid, imputed as 1 |
| Posterior collapse (all log-likelihoods −∞) | falls back to a uniform distribution |

The summary lists how many nodes fall in each class, or states that no branch-length problem was found.

Run ASR from the Analysis module or the command palette (“Mk ancestral-state reconstruction”). Clear the pie charts with “Clear ancestral-state reconstruction”.

### Consistency & Retention Indices (CI/RI)

For each discrete character, CladeForge computes:
- **Consistency Index (CI)** = m/s, where m = minimum possible steps, s = observed steps.
- **Retention Index (RI)** = (g−s)/(g−m), where g = maximum possible steps.
- Values closer to 1 indicate the character fits the topology; low values suggest homoplasy (convergence/parallelism) worth investigating.

Requires ≥3 scored tips and ≥2 states.

### Consistency Checks

The consistency checker flags potential issues:
- **Ambiguous reconstruction** — multiple equally optimal states at a node.
- **Homoplasy** — more state changes than the minimum.
- **Missing-data impact** — missing data affecting the reconstruction.
- **Local inconsistency** — the character conflicts with the local topology.
- **Excess changes** — more changes than expected.

### Character Correlation

Character correlation is reported in two clearly separated layers, because an overlap ratio is not a significance test.

**Descriptive overlap.** For each pair of discrete characters, CladeForge reconstructs their changes by parsimony and computes the **Jaccard overlap** of the two change-branch sets (shared branches ÷ union of branches). A pair qualifies once both characters have at least 2 change branches. The panel lists each qualifying pair with:

- the Jaccard overlap ratio, and a highlight when it reaches ≥ 0.5;
- shared change branches, alongside each character's own change-branch count;
- the overlap expected under independence, `|A|·|B|/|N|` over all branches of the tree;
- `n` = tips scored for both characters.

A high overlap says the pair is worth investigating — not that it is significant, and not that it is causal.

**Tree-constrained permutation test.** Click **Run tree-constrained permutation test** to get an actual p-value. The tip states of BOTH characters are re-drawn — each character's states are re-shuffled independently across the tips scored for it, preserving both marginal state frequencies and both missing-data patterns — and both most-parsimonious change-branch sets are recomputed on the same topology with the same step matrices. The statistic is the same Jaccard overlap. (A replicate is a draw from the JOINT null, not a shuffle around one frozen character; freezing character A would make the p-value depend on which character the caller passed first.) Re-drawing both characters is what makes the test symmetric in its inputs; it does **not** make it two-sided — the method line the dialog prints reads "Tree-constrained one-sided upper-tail tip-state permutation (MP change-branch overlap of both characters, Jaccard statistic)", and the p-value is one-sided (upper tail):

```
p = (1 + number of replicates ≥ observed) / (permutations + 1)
```

By default 999 permutations run, so the smallest reportable value is printed as `p < 0.0010` rather than `p = 0`. The generator is seeded, so re-running on an unchanged project returns the same numbers, and the mean of the permuted null distribution is reported so you can see how far the observation sits from the null centre.

**Multiple testing.** The corrected family is every pair a statistic exists for (membership never depends on the observed score or a p-value); when a compute cap bites it cuts on a DETERMINISTIC pair key, and the dialog prints "Tested X/Y character pairs (pre-specified test subset)". All p-values in the family are corrected together with **Holm–Bonferroni** (m = the pairs actually tested). Only the corrected p supports a "significant (≤ 0.05)" verdict; the raw p is still shown, clearly labelled.

**Limits.** A pair cannot be tested when fewer than 3 tips are scored for it, or when the tree is large enough that the permutation work budget leaves too few replicates; such pairs stay descriptive. This test permutes observations, not evolutionary pathways, and it is **not** Pagel's (1994) likelihood-ratio test of correlated transition rates, which CladeForge does not implement.

### Tree Summary Statistics

- Tip count, internal-node count, resolution (binary ratio)
- Mean and total branch length, and tree height (root-to-tip) — reported in branch-length units when lengths are recorded, otherwise in branch counts (topological depth). Branches without a recorded length count as 0 in the total; the panel states how many branches carry lengths and how many do not, since 0 (a true contemporaneous split) is different from unrecorded.
- Sackin index and Colless index (tree balance). On a tree with polytomies the Colless value is the max−min multifurcation variant, is not normalised by node count, and is therefore **not** directly comparable with a binary tree's Colless value — the panel reports how many internal nodes are non-binary.

### Continuous Characters

- **Blomberg’s K** — a *point estimate* relative to Brownian motion, where the BM expectation is K = 1: K > 1 means the character is more clustered than BM predicts, K < 1 more dispersed. A seeded Brownian-motion simulation on the same tree (button "Simulate BM null") gives a two-sided p-value; without it, the distance between K and 1 may sit entirely inside what a random draw would produce, and the panel states that explicitly. A real zero-length branch is used as zero and reported separately from branches filled in as 1. Separately: a tree that is not fully binary inflates CI/RI, and the panel says so.
- **Branch-length coverage** travels with every K. A fully measured tree reports that all branches use the supplied lengths; a partially measured one warns that the remaining branches were imputed as 1, which makes the value a *topological* (cladogram-scale) K rather than a time-scaled one — a difference that matters when comparing K across trees.
- A K is only produced when at least one continuous character is scored. When it cannot be computed, the panel names the reason instead of showing a number.

---

## 9. DTL Reconciliation

CladeForge implements gene-tree/species-tree reconciliation using a Duplication–Transfer–Loss (DTL) dynamic-programming solver.

### Setting Up

1. The **current project's tree is the species tree**.
2. Use the **Reconciliation view** toggle in the header to enter the reconciliation workspace.
3. No file is required up front — choose a construction path:
   - **Build gene tree…** — open the builder and start from a blank root, adding children/siblings, renaming nodes or deleting subtrees;
   - **Create from species tree** — copy the current species topology as the gene-tree starting point;
   - **Import gene tree from file** (Newick/NEXUS) and **Import from open tab** remain optional alternatives.
4. The gene tree's tips are matched to the species tree's tips by label. Matching tips are mapped automatically and an MRCA-based initial scenario is suggested; unmatched or normalisation-colliding labels are reported rather than dropped quietly.

### Building a Gene Tree Directly

The **Build gene tree…** dialog provides an editable topology outline:

- Start **blank (root only)** or **copy the species topology**;
- Select any node to **add a child**, **add a sibling**, rename it under “Node label”, or **delete its subtree** (the root cannot be deleted);
- When tip names match species tips, the dialog reports “N/M tips match … will be auto-mapped” live;
- **Create and open Reconciliation view** writes the tree once, auto-maps the tips, suggests a scenario and opens the reconciliation view.

An existing gene tree can be reopened through **Edit gene-tree topology…** in the active-gene section. Saving rebuilds name-based mappings and the suggested scenario; existing manual mappings are replaced (the dialog says so).

The module holds **several gene trees at once**. Each entry shows its name, how many of its tips mapped onto the species tree, and a badge when its scenario carries errors or warnings. Click an entry to make it active, or press Enter while it is focused; rename, edit topology and remove act on an entry, and removal asks for confirmation. Everything below applies to the active gene tree.

### Manual Refinement

After creating or importing, you can manually refine the reconciliation:
- Select a gene node in the reconciliation view.
- In the inspector, set its **species-tree mapping**, **event type** (speciation σ, duplication δ, transfer τ), and **losses** on the incoming branch; in the embedded view you can also set the **branch position** (where the lineage sits along its host branch) and the **transfer donor** (τ only; auto-derived from "a species node outside the recipient subtree" by default).
- Use **Suggest via MRCA** to automatically map unmapped internal gene nodes to their most recent common ancestor in the species tree.
- The consistency checker reports mapping conflicts and event inconsistencies.

### Optimal-solution solver

The solver uses dynamic programming: it works through the tree one node at a time and keeps the
cheapest combination of events for every possible placement, instead of trying every scenario.

1. In the inspector's **Optimal solution** section (nothing selected), set the **costs** for duplication (δ), transfer (τ), and loss (λ); the preset menu fills the unit vector (1, 1, 1, the default) or the conservative eukaryote vector (1, 2, 1).
2. Choose the model options: free root (off by default), the root-transfer and origin fees, the time-feasibility check (on by default) and the event tie priority.
3. Click **Compute optimum** to run the dynamic-programming solver; a polytomic gene tree is resolved repeatedly at run time and the best scenario is kept.
4. The solver returns the minimum-cost scenario, its event and loss counts, the ambiguous nodes and the time-feasibility source.
5. Click **Apply optimum** to load the result as the starting point for manual refinement; the action is one undo step.

The reported result states the solver's own scope rather than leaving you to infer it:

- **Comparability.** This is a minimum-cost *parsimony* reconciliation, not a likelihood. Three deliberate modelling choices make its absolute event and loss totals **lower** than RAINIEFF, RaGTeP or Treerecon would report: the gene root is fixed at the species root by default (a free root is an explicit option, and when it wins its candidate cost includes the root-transfer fee), lineages that pass a species junction without entering a sibling branch are not charged per junction, and unconstrained species branches pay no speculative losses. Quote the output as "events under this model", never as counts interchangeable with another program. The family-origin fee is added in either root mode. The panel reports the root mode, both fees, the time-feasibility source and the tie order, so a reported total can be reproduced.
- **Ambiguity.** Nodes that admit another event class at exactly the same cost are counted and reported — the classic duplication/speciation non-identifiability plus mirrored transfer directions. The event shown is the one the documented priority *duplication › speciation › transfer* selects, which is not the same claim as "this is the only optimum".
- **Loss accounting.** Losses are reported as a split between internal branches and gene-tip branches, since tip-branch losses are counted here.
- **Time feasibility.** When both sides of a candidate transfer carry species-node ages, their lineage intervals must overlap. A tree with ages on only some nodes is reported as partially age-aware (the remaining pairs fall back to the topological rule), and a tree without ages as topology-only.
- **Scenario vs optimum.** The current scenario cost and the DP optimal cost are the same scenario re-priced under the same costs, so equality is meaningful: it says your hypothesis is already optimal *for this cost vector*.

**Clear mappings and events** empties every mapping and event of the active gene tree in one action, and its confirmation states that the step is undoable. Costs are validated as you type: an illegal vector is refused and bounced back to legal defaults, with a toast naming what was wrong — so the solver can never run on costs you did not actually choose.

The module keeps running tallies for the active gene tree as you edit: speciations σ, duplications δ, transfers τ, losses λ, and how many internal nodes are mapped.

**Requirements:** The solver requires binary gene trees. A polytomy leaves the gene lineages ambiguous — resolve it first. Species trees may have any arity.

### Reconciliation View (a workspace of its own)

Click **Reconciliation view** in the header  to enter the reconciliation **workspace** — a second, complete workspace with its own rail, left panel, inspector, toolbar and status bar rather than a swapped-in canvas:

- **Left:** the reconciliation panel set (View / Mappings / Optimum / Validation). The *Scenario* section carries a searchable, filterable **Mappings & events list** (all / unmapped / with errors / internal only): clicking a row selects and centres the gene node, hovering temporarily highlights its mapping line. The *View* section exposes mapping scope (tips / internal / all), the event filter, label / event-glyph / loss / mapping-line toggles and synced zoom; in the **embedded layout** these become the embedded-specific options (species branch thickness, gene lane spacing, transfer-arc and loss-stub toggles), and the sync-zoom toggle hides.
- **Centre:** a toolbar row (active gene tree, the **Side-by-side / Embedded** layout switch, Fit ("Fit view" in the embedded mode), sync zoom (hidden when embedded), mapping scope, plus "Export figure" when embedded), and in the side-by-side mode two titled panes (species tree · analysis cladogram; gene tree · read-only, each with node count, zoom readout and per-pane Fit / 1:1), the **mapping bridge** (the trees face each other — species rightwards, gene leftwards — with event-coloured straight mapping lines precisely aligned to the branches on both sides instead of painting over nodes and labels), and a legend row.
- **Right:** the inspector shows one of four states — nothing selected → scenario overview (mapping and event tallies, the DTL optimal-solution section, the "Mapping validation" problem summary, "Quick actions", legend); one gene node → the DTL assumption editor (with previous/next unresolved navigation and "centre the target node in the species pane"); one species node → the species-node details plus the gene lineages mapped here; several gene nodes → a batch summary with batch clearing.
- **Bottom status bar:** tip mappings n/N, internal mappings n/N, unmapped, errors/notes, σ/δ/τ/λ and both zoom readouts; the segments jump to the matching panel.

Mapping lines default to **tip mappings only** (the label-matched anchors); internal mappings appear when the scope changes or when the relevant gene node is selected / hovered. The selected line is emphasised with end-point rings while the rest fade. Fit re-applies automatically on window or panel resize while fit mode is active; labels hide below a readability threshold (hover a node for its name). Responsive layouts: ≥1440 both panels inline; 1200–1439 the right panel is a drawer (open via the toolbar's "Scenario overview", auto-opened on your first selection); 1024–1199 both are drawers. The canvas never overflows horizontally.

Ways in: the **Reconcile** sample card (gene-family reconciliation) lands here in one click; the reconciliation empty state offers build / create-from-species / import / **load the reconciliation sample**; the command palette (⌘K) has "Load reconciliation sample". Deleting the last gene tree keeps you in the (empty) reconciliation workspace — no more standard canvas under a reconciliation toolbar; undo restores the tree. **Esc** or the header mode switch leaves the workspace. The reconciliation workspace offers no "add children" action and no species-tree topology context menu — the gene tree is read-only, and structural edits belong to the standard workspace.

### Nested view (embedded layout)

The **Side-by-side / Embedded** segmented control in the toolbar switches the canvas layout. The **nested view** draws both trees in one coordinate system: the species tree is the only skeleton — every species branch is a THICK tube (default 18 px, adjustable 10–32 in the View section) with equally thick vertical hub bars at the internal nodes — and the gene tree's THIN event-coloured lineages are nested INSIDE those tubes, clipped so they cannot be drawn outside them even when zooming.

- **Reading the figure**: σ speciation = children enter different sub-tubes; δ duplication = parallel lanes within one tube; τ transfer = a cross-tube transfer arc from the donor tube to the recipient tube (dashed = time-infeasible; without node ages the legend says "topological transfer"); λ loss = a loss stub at the fork where lineages die (hollow/dashed = inferred structural loss; `λ!` = the asserted count is below the structural minimum). Tube width adapts to how many gene lanes coexist on that branch (capped; an overflow badge appears) — it reflects gene copy number, not support or time.
- **Honest display**: an internal gene node with no usable assumption whose children are *all* placed is DISPLAY-INFERRED to its children's MRCA (dashed) and never written into the project file; truly unmapped nodes land in a labelled orphan gutter (unmapped gene nodes) connected by a dashed line to their nearest placed ancestor. Trees without node ages/lengths are labelled "topological sketch" in the header.
- **Building an evolutionary path**: select a gene node, then **Alt + click** a species tube — the node is mapped onto that branch and the clicked position within the branch is recorded as a fraction of its length (0 = parent end, 1 = the mapped node's end). The first time you enter the nested view, a one-time hint bar under the header states this gesture (dismissible; it disappears automatically after the first Alt + click and remembers the dismissal). The inspector offers a branch-position slider (with a one-click "Auto" reset) and a transfer-donor select (shown for τ only; auto-derived from "a species node outside the recipient subtree" by default, explicitly overridable). Both fields persist in the project file, and the reconciliation report / NHX output carry them as a branch-position column and `BF=` / `TD=` tags.
- **Export the figure**: in the embedded mode the toolbar gains "Export figure", writing the nested reconciliation drawing as a standalone vector SVG (with legend and version metadata) for hypothesis documents.
- Switching layout modes never touches selections, mappings or undo history; "Reset view settings" no longer kicks you out of the embedded mode. The status bar shows a single zoom readout there, and the sync-zoom toggle hides.

### Validation

The consistency check re-runs after every edit and lists what it finds, each row tagged by kind:

| Tag | What it flags |
|-----|---------------|
| **Unmatched** | A gene tip that found no species tip of the same name |
| **Unmapped** | An internal gene node with no mapping or event decision yet |
| **Dangling** | A mapping pointing at a species node that no longer exists |
| **Conflict** | An event contradicting its mapping — speciation on a non-binary species node, or a transfer with no destination lineage |
| **Mislabelled** | A tip whose label collides with another once normalised (case, underscores); it is left unmapped and takes no part in the reconciliation |
| **Fewer losses than the path requires** | Fewer losses recorded on the path than the mapping implies |
| **Timing** | Node ages or ordering that contradict each other |
| **Tip event** | An event asserted on a gene tip, where only a mapping is meaningful |

Rows are graded **Error** or **Note**, and clicking one locates the node — opening the reconciliation view when one is available. A fully consistent tree reports "No inconsistencies" rather than leaving an empty box.

---

## 10. Time Calibration

### Reading the Time State

The Time module reports the tree's temporal condition before you change anything:

| Panel statement | What it means |
|-----------------|---------------|
| This is a purely topological tree with no time data. Time axis and environmental events are unavailable | No node carries an age, so the time axis and environmental events are unavailable. Set node ages, add calibration points, or estimate ages from topology first |
| Time data detected; time-axis features are available | Ages are present and the axis can be drawn |
| Time data is ready, but the current layout is “…”. Switch to “Time-calibrated tree (chronogram)” to show the time axis and environmental events | The data exists and the layout does not. Press the panel's **Switch to the time-calibrated tree** button |

### Time-Calibrated Tree (Chronogram) Layout

Switch the layout type to **Time-calibrated tree (chronogram)** in the Style module — or use the button above — to position nodes on a real time axis:

1. Set the **time unit** in the Time module. The control offers the presets `Ma`, `Myr`, `ka`, `kyr`, `Ga`, `Gyr` and `yr`, plus **Custom…** for other unit labels. Recognised units are converted to Ma when placing geological time bands; an unrecognised label still names the axis, but the bands are suppressed because the application cannot place them on a scale it does not understand.
2. Enter each node's **age** (time before present) in the inspector panel.
3. Nodes are positioned along the axis by age, and the axis is drawn with tick marks and labels.
4. A node with no age recorded is read as extant (age 0). The panel counts how many nodes are in that state and names them, so a silently flattened row of tips is visible rather than hidden.

### Geological Time Bands

In the Time module, enable **Show geological time bands** to draw coloured bands for geological time behind the tree, and choose the **display level**: eons only, eras only, periods only, or eons and periods.

### Fossil Calibration Points

Calibration points record the evidence that a node is neither younger nor older than a given bound:
1. In the Time module, open the **Calibration points** section.
2. Click **+ Add calibration point**.
3. Select a node and enter the minimum and maximum age.

What they do is bounded, and the panel says so: calibration points are carried into the **NEXUS export** for a downstream dating analysis to consume. They do **not** recompute node ages inside CladeForge; on the time-calibrated layout, each calibration interval is drawn as a node-anchored error bar spanning its minimum and maximum age. The node ages shown on screen remain the values you — or the estimator — entered.

### Per-Node Time Constraint

The same calibration data is mirrored onto the node itself. Select a node and the inspector's **Time constraint** section shows its minimum and maximum age; the binding is two-way, so editing it in either place updates the other.

### Environmental Events

Overlay dated environmental context on the time axis:
1. In the Time module, open the **Environmental events** section.
2. Click **+ Add environmental event**.
3. Enter a label, time range (from/to in Ma), colour, and optional note.
4. Environmental events are drawn as coloured bands or lines on the time axis (e.g., climate shifts, continental break-up, mass extinctions).

### Age Estimation

**Estimate ages from topology** assigns each node an age from its topological depth — the number of branches from the root, scaled to the oldest age already present in the tree. It does not read branch lengths, so what it produces is a relative ordering, not a dated phylogeny.

Nodes filled in this way keep a provenance flag: the panel warns that part of the tree's ages are topological estimates rather than fossil or calibration evidence, records that they are expressed in branch counts, and asks you to check them item by item before using the figure in an analysis or a submission. Each estimated age remains editable in the inspector, which is where you replace an estimate with real calibration evidence.

---

## 11. Styling and Themes

### Style Presets

Quickly switch the overall look with style presets (Style module → Style presets):

| Preset | Background | Node | Branch |
|--------|-----------|------|--------|
| **Default** | White | White fill, dark stroke | Dark grey |
| **Journal B/W** | White | White fill, black stroke | Black |
| **Presentation** | Light grey-blue | Blue fill | Blue |
| **Dark** | Dark warm | Dark fill, light stroke | Muted grey |

Per-object overrides are preserved when you apply a preset.

### Per-Object Styling

Select any node or custom link on the canvas to style it individually in the inspector:

**Nodes:**
- Shape: Circle, Square, Diamond, None
- Size, fill colour, stroke colour, stroke width (number or slider)
- Label: show/hide, colour, font size, font weight (300–900), italic, bold, rotation, label X/Y offset; font size, rotation and the offsets all take a number or a slider

**Branches (the branch entering a node):**
- Shape: Thin line, **Curved** (a smooth curve), Thick bar (rectangular), Rounded bar
- Colour, width (number or slider), dash style (solid/dashed/dotted)
- **Apply to subtree**: applies the current colour to the selected node’s incoming branch and every descendant branch in one step; siblings and ancestors are untouched, and individual branches can still be changed afterwards.
- With a character’s **Paint on: Branches**, the branch colour comes from the child node’s character value and overrides the ordinary branch colour; switch back to **Nodes** to restore it.

**Custom links:**
- Label, colour, width (number or slider), dash, arrow, curvature (number or slider)

Every property with both a number box and a slider edits the same value: type an exact number or drag the slider for a live preview; one drag records one undo step. The Style module's branch width, spacing, font size, rotation and the global taxon-label X/Y offsets offer the same sliders; a node's own offset in the inspector overrides the global value. Node size/stroke width and label font size, rotation and X/Y offset in the inspector do too.

### Branch Gradient

Enable a depth-based colour gradient in the Style module: branches without per-node colour overrides interpolate from a root colour to a tip colour.

### Canvas Settings

The Style module exposes the **canvas background** colour and the **default link colour** used by custom links; both feed straight into the exported figure. Canvas dimensions are stored in the project file but are not editable from the panels yet — the exported image sizes itself to the tree.

---

## 12. Import and Export

### Import

| Format | Extensions | Notes |
|--------|-----------|-------|
| **Newick** | `.nwk`, `.newick`, `.tree`, `.tre` | Branch lengths and support values are parsed, and NHX comments survive being read and saved again. Rootedness markers `[&R]` / `[&U]` and an explicit `[&support=…]` are read and written back, so a tree keeps what it arrived with. Files containing several trees are detected. |
| **NEXUS** | `.nex`, `.nexus` | Every `TREE` statement in every `TREES` block is read, honouring an optional `TRANSLATE` table — not just the first tree. A file carrying several trees is passed to the multi-tree dialog. |
| **NeXML** | `.xml`, `.nexml` | Reads OTUs, one or more trees (with branch lengths), StandardCells / ContinuousCells character matrices and the cladeforge: event / hypothesis-layer annotations. Polymorphic cells that cannot be represented are skipped and reported; a matrix-only file lands its characters on the active document. |
| **Multi-tree files** | — | If a file contains multiple trees, a dialog lets you pick one, import all as separate tabs, or build a consensus tree (strict or 50% majority rule). |

**Drag-and-drop & file associations** — The **web build** supports dropping a file anywhere on the window to import it. The **desktop build** blocks dropping files onto the window for security reasons: use **File › Open…** (⌘O, for `.cladeforge.json`) or **File › Import tree…**, or double-click an associated `.cladeforge.json` project file. Because `.cladeforge.json` is a compound extension, some systems match it as `.json`; if association misbehaves, set CladeForge as the default app for that file type explicitly.

Both directions also work in the plain web build, where the desktop's native file dialogs are replaced by a browser download and the browser's own file picker. Only how the file reaches disk changes; the formats and options do not.

PNG, PDF and SVG export show a busy overlay while the figure is rendered, which for a large tree can take a second or more — the overlay is there so a slow export is never mistaken for a freeze.

### Export

Open the **Export** module (left panel, Output group) or use the ⌘K command palette. The panel's buttons are grouped by format family — Vector, Raster, Data files, Reports:

| Format | Group | Description |
|--------|------|-------------|
| **SVG** | Vector | Publication-quality vector graphic. WYSIWYG — matches the canvas exactly. Includes semantic layer (character colours, transitions, events, time axis, auto legend). |
| **PDF** | Vector | Vector PDF for print/publication. Derived from the SVG. |
| **PNG** | Raster | Bitmap rasterised from the SVG. Resolution (DPI) is set in **Export options…** (default 300 dpi); if the figure would exceed the largest image the browser can render, the effective scale is reduced so the export still completes. |
| **TIFF** | Raster | Uncompressed TIFF with an alpha channel, produced from the same rasterised figure; the DPI is written into the file's resolution fields. Several journals require TIFF — set the target density under "Export options…". |
| **Newick** | Data files | Tree topology with branch lengths and support values. |
| **NEXUS** | Data files | Full NEXUS file with optional CHARACTERS block, ASSUMPTIONS block (hypothesis layers), MrBayes block, and BEAST block. |
| **NeXML** | Data files | Tree + characters + cladeforge: semantic annotations (events, hypothesis layers, provenance), readable by RNeXML / pynexml / DendroPy; can also be read back with **Import tree…** (see above). |
| **Hypothesis JSON** | Data files | A versioned archive (`kind: "hypothesis-export"`, with its own version number `0.1.0`) of the **active** layer: character states for every tip, scored or not, plus events, confidence and evidence, and layer metadata. Export each layer separately to compare them. |
| **R script** | Data files | Self-contained executable R script (sole dependency: the `ape` package) that regenerates the figure and re-runs Sankoff parsimony—including forbidden transitions and polymorphic tips—the single-gain Dollo reconstruction, and Mk-model ASR at the rate the application used; a character the application refused is skipped with its reason. |
| **Reconciliation report** | Data files | Markdown summary of the DTL reconciliation scenario. |
| **Narrative report** | Reports | Markdown summary of the tree, characters, events, and hypotheses. |

### NEXUS Export Options

Reached from the **Export** module's NEXUS button. The File menu's NEXUS entry exports with the default options and opens no dialog, so use the module when you need the blocks below.

The dialog lets you include:
- **Character matrix** (CHARACTERS block)
- **Hypothesis layers** (ASSUMPTIONS block)
- **MrBayes block** (for Bayesian inference)
- **BEAST block** (for divergence-time dating)

### Export Options & Named Presets

**File › Export options…** (or the **Export options…** button in the Export module) opens the export-settings dialog. The mode (follow view / fixed preset), DPI, transparent background, support-value printing, legend, scale bar, grayscale and white background all **persist across restarts**. **Named presets** save the current combination under a name for one-click switching (e.g. "Journal halftone 600 DPI"). Presets are global preferences; they are not written into project files.

### NeXML Import

**Import tree…** also accepts `.xml` / `.nexml`: it reads OTUs, one or more trees (with branch lengths), StandardCells / ContinuousCells matrices, and cladeforge: event and hypothesis-layer annotations. Polymorphic cells are skipped with a reason recorded per cell; trees whose tip sets differ are reported separately.

### WYSIWYG Export

The SVG export is generated from scratch (not by copying the screen image) to ensure tight cropping, no editing chrome, and exact path/label consistency with the canvas. When the semantic layer is active, the export includes character colouring, state transitions, event badges, causal-chain links, the time axis, geological time bands, environmental events, and an auto-generated legend.

---

## 13. Keyboard Shortcuts

### Global

| Shortcut | Action |
|----------|--------|
| ⌘Z / Ctrl + Z | Undo |
| ⌘⇧Z / Ctrl + Y | Redo |
| ⌘S / Ctrl + S | Save project (in place when a path is known) |
| ⌘⇧S | Save as… |
| ⌘O / Ctrl + O | Open project (`.cladeforge.json`) — import a tree from the File menu, or by dropping a file |
| ⌘T / ⌘N | New tab |
| ⌘W | Close tab |
| ⌘A | Select all tips |
| ⌘F / Ctrl + F | Search nodes · in the reconciliation view this only points at Scene › Mappings & events |
| ⌘⇧F / ⌘0 | Fit to window |
| ⌘K | Command palette |
| ⌘? / ⌘/ | Shortcut reference |
| ⌘= / ⌘- | Zoom in / out |
| ⌘. | Collapse / expand side panels |
| ⌘1 … ⌘5 | Jump to module 1–5 |

### Canvas

| Shortcut | Action |
|----------|--------|
| Delete / Backspace | Delete the selected nodes, or the selected custom link. Risky deletions ask for confirmation, and the toast offers an Undo that reverts that deletion |
| F2 | Rename selected node |
| Esc | Clear selection / abort gesture |
| Esc | Leave the reconciliation view (reconciliation view only) |
| Arrow keys | Nudge the selected nodes by 1px (Shift = 10px). In rectangular layouts movement is constrained to the tree's depth axis, so the arrows across that axis do nothing |
| Alt + ← / ↑ · Alt + → / ↓ | Move focus between nodes through the topology — ↑ parent, ↓ first child, ← / → previous / next sibling. Where there is nowhere to go the selection stays put: it does **not** wrap around |
| Wheel | Zoom (Ctrl/⌘ + wheel = pinch zoom; two-finger scroll = pan) |
| Space / middle-drag | Pan canvas |
| Shift/Alt + background drag | Marquee-select nodes (Alt replaces the selection) |
| Drag node | Move node |
| Alt + drag onto node | Reparent |
| Drag port dot | Create custom link |
| Double-click node | Rename |
| Alt + Enter | Rename the selected node (equivalent to F2) |
| ⇧F10 | Open the node context menu |
| Click the collapse arrow | Expand a collapsed branch |
| Shift / Ctrl/⌘ + click | Multi-select (2 selected shows MRCA) |

### Command Palette

| Shortcut | Action |
|----------|--------|
| ↑ / ↓ | Move between commands |
| Enter | Run selected command |
| Esc | Close |

### Notes

- Wherever this table writes ⌘, **Ctrl is accepted too**, so the same chords work on Windows and Linux.
- Shortcuts are ignored while a text field has focus **and while an input method is composing** — an otherwise-live ⌘ chord arriving mid-composition cannot fire an edit, which matters most for Chinese input.
- **The web build does not own ⌘W** (the browser closes its own tab and a page cannot intercept it): with multiple tabs ⌘W still closes the active document tab; with a single tab it does nothing. On the desktop a single-tab ⌘W means "close the window", and asks you to confirm first if there are unsaved changes.

---

## 14. Project File Format

CladeForge projects are stored as JSON files with the `.cladeforge.json` extension. The current file-format version is **0.2.0** (independent of the application version; see `docs/FORMAT.md` for the field-by-field reference and a minimal example).

The file wraps the project instead of holding it at the top level: `app` (`"CladeForge"`), `version`, and `project` (the document described below). When a file is opened, an older `0.1.0` file is upgraded to `0.2.0` in one ordered step: fields added since then — support kind and scale, node-age ranges, tip annotations, hypothesis-layer statements, analysis results, provenance, the remembered save path — are filled in with their default values. A file written by a newer version than the one you are running is opened as far as possible, and the load report tells you so. The wrapper keeps the version the document was actually checked against instead of replacing it with the running application's version, so a file that was only partly understood is never reported back as if it had been fully upgraded.

### Structure

A project file contains:
- `nodes` — All tree nodes, keyed by id (label, parent id, child ids, branch length, support value, age, style overrides, character states, etc.)
- `rootId` — The root node's id.
- `customEdges` — The custom links you drew (reticulation or other non-tree connections).
- `layout` — Layout type, orientation, mode, spacing, time unit, support threshold.
- `canvas` — Canvas dimensions and background.
- `defaults` — Default node, branch, and custom-link styles; branch gradient.
- `characters` — User-defined characters (discrete/continuous, states, cost matrices).
- `events` — Annotated evolutionary events with causal-chain links.
- `layers` — Named hypothesis layers.
- `activeLayerId` — The currently active layer.
- `layerStore` — Saved hypothesis data for non-active layers.
- `environmentalEvents` — Dated environmental/geological context events.
- `calibrationPoints` — Fossil calibration points.
- `geneTrees` — Embedded gene trees for DTL reconciliation.
- `reconCosts` — DTL cost parameters (duplication, transfer, loss).

### Undo/Redo

CladeForge keeps 100 undo steps by default (300 or 1000 can be selected in Preferences). The history stores only what changed, so a long history stays compact. All topology edits, style changes, character assignments, and event placements are undoable.

Note that **the undo stack is per session**. Reloading the page or restarting the app restores document content from local recovery, but not the pre-reload undo history (the history-limit setting applies to the current session).

### Autosave and Recovery

CladeForge autosaves the workspace to local storage while you work and restores it on the next launch. The status indicator reflects the **actual write result**, not an assumption that the write will succeed, so it cannot report success for a write that failed:

| Indicator (hover it for the detail) | Meaning |
|-------------------------------------|---------|
| Saving… | Writing to local storage |
| Saved | The autosave landed in local storage and will be restored on restart |
| Autosave failed | Nothing was written — the latest edits exist **only in memory**. Use **File → Save project** immediately |

Autosave fails when local storage is unavailable or full (a very large project is the usual cause), when the document cannot be serialised, or when the write itself is rejected; a warning toast names which. Autosave is a crash net, not a substitute for saving — only **Save project** writes your `.cladeforge.json` to disk.

### Recent Files

**File → Recent** lists the last 8 projects and trees you opened. In the desktop app an entry remembers its full path and re-opens directly; in the web build no path exists, so choosing an entry falls back to the open dialog. **Clear Recent** empties the list.

---

## 15. Troubleshooting

### The tree looks like a cladogram even though I selected "phylogram"

This happens when the tree has no branch-length data. Import a tree with branch lengths (Newick with `:length` values), or manually enter branch lengths per node in the inspector.

### Midpoint reroot is disabled

Midpoint rerooting requires branch-length data to compute the longest path. Add branch lengths first.

### The DTL solver reports "needs a binary gene tree"

The DTL dynamic-programming solver requires binary gene trees. A polytomy leaves the gene lineages ambiguous. Resolve polytomies in the gene tree before running the solver. (Species trees may have any arity.)

### ASR pie charts show uniform distributions

This can happen when:
- All tips have the same state (no variation to reconstruct).
- Branch lengths are unrecorded or invalid (imputed as 1, which can flatten the signal). A length deliberately recorded as 0 is kept as 0.
- Posterior collapse: on very large trees the likelihood values become too small to tell apart numerically (reported as a warning).

Check the warnings in the ASR result summary.

### Exported image does not match the canvas

The SVG export is generated from scratch using the same rendering logic as the canvas. If the semantic layer (characters, events, time axis) is active on screen, it will be included in the export. Make sure the layout mode, orientation, and visible layers are set as desired before exporting.

### The app opens slowly with many tabs

CladeForge restores all tabs on launch. If you have many large projects open, restoration may take a moment. Corrupt tabs are skipped with a notification.

### Project file is large

Project files are JSON and can grow large with many character states, events, and hypothesis layers. This is normal. The format is explicitly versioned, so a file written by this release keeps opening in later releases.

### A file is rejected as too large

Before any file content is displayed, CladeForge checks its size: tree text is capped at 64 MB, project JSON at 192 MB, and a single parse at 2 000 000 nodes. Real documents stay far below these ceilings (a 10 000-tip Newick is roughly 250 kB), so a rejection usually means the content does not match the extension — a binary file saved under a `.nwk` name, or a project file damaged by hand-editing. The message reports the actual size alongside the limit.

---

*If you encounter a bug or have a feature request, please open an issue in the project tracker. For citation information, see the [README](../README.md). A Chinese edition of this manual is available at [MANUAL_ZH.md](./MANUAL_ZH.md).*
