// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Single source of truth for the application version: package.json is read once
// here and injected as the `__APP_VERSION__` global (src/model/types.ts consumes
// it), so the UI, exports and stored analysis results all stamp the same version
// the release pipeline publishes.
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

// GitHub Pages project sites are served from /<repo>/, not the domain root;
// every asset URL in the built index.html must carry this prefix or the
// deployed page 404s on its own JS/CSS.
//
// The Tauri desktop app, however, loads the SAME dist/ through its custom
// protocol at the ROOT (tauri://localhost/index.html), so absolute
// `/CladeForge/assets/...` URLs 404 there and the window renders BLANK. The
// Tauri CLI exports TAURI_ENV_* to every hook it runs (beforeDevCommand /
// beforeBuildCommand), so detecting that variable keeps the desktop bundle at
// the root while the Pages build — run without it — keeps the project prefix.
const isTauriBuild = Boolean(process.env.TAURI_ENV_PLATFORM);

/**
 * Application-source chunk split (review D17).
 *
 * The vendor split below keeps React, the icon set, state and d3 out of the
 * main chunk, but the application's own modules still reached ~973 kB — the
 * main chunk was almost entirely first-party code. These groups follow the
 * import direction of the source tree: shared string/toast primitives at the
 * bottom, then model/layout, pure graphics helpers, IO, the canvas + workspace
 * panels, and finally the App-level dialogs. A module is assigned by the LAST
 * `/src/` segment so pnpm-style node_modules paths cannot match by accident.
 *
 * The sets are deliberately explicit rather than a catch-all `return 'app'`:
 * a catch-all recreates the single oversized chunk under another name. The
 * split is verified by the build output (every chunk below the 500 kB warning
 * limit); it is not silenced by raising `chunkSizeWarningLimit`.
 */
const SHARED_UI = new Set([
  'ui/strings.ts',
  'ui/i18n.ts',
  'ui/toast.ts',
  'ui/operationLog.ts',
  'ui/confirmDialog.tsx',
  'ui/useDialogFocus.ts',
  'ui/motion.ts',
  'ui/busy.ts',
  'ui/imeGuard.ts',
  'ui/units.ts',
  'ui/viewportWidth.ts',
  'ui/importReport.ts',
]);

/** UI modules that import the model, so they must live with it (no cycle). */
const MODEL_EXTRA = new Set([
  'ui/documentContent.ts',
  'ui/nodeSearch.ts',
  'ui/deleteGuard.ts',
  'ui/layoutTypeName.ts',
  'canvas/reconMapping.ts',
  'canvas/labelBounds.ts',
  'canvas/coords.ts',
  'canvas/labels.ts',
]);

/** Pure canvas geometry/colour helpers used by both IO and the canvas. */
const GRAPHICS = new Set([
  'canvas/branchFlags.ts',
  'canvas/colors.ts',
  'canvas/eventBadgeLayout.ts',
  'canvas/hitTarget.ts',
  'canvas/markerGeometry.ts',
  'canvas/paths.ts',
  'canvas/liveView.ts',
]);

/** App-level dialogs, palette and chrome; they may import the workspace. */
const DIALOGS = new Set([
  'ui/AboutDialog.tsx',
  'ui/AddChildrenDialog.tsx',
  'ui/AnalysisDialog.tsx',
  'ui/CharacterMatrixDialog.tsx',
  'ui/CommandPalette.tsx',
  'ui/ExportSettingsDialog.tsx',
  'ui/FindReplaceDialog.tsx',
  'ui/FirstRunTour.tsx',
  'ui/HistoryPanel.tsx',
  'ui/ImportReportDialog.tsx',
  'ui/ImportTreesDialog.tsx',
  'ui/LayerPanel.tsx',
  'ui/ManualDialog.tsx',
  'ui/NexusExportDialog.tsx',
  'ui/OperationLogDialog.tsx',
  'ui/ProjectInfoDialog.tsx',
  'ui/SampleLibraryDialog.tsx',
  'ui/ShortcutsDialog.tsx',
  'ui/Toolbar.tsx',
  'ui/MenuBar.tsx',
  'ui/PreferencesMenu.tsx',
  'ui/NarrowScreenHint.tsx',
  'ui/markdown.ts',
  'ui/markdown.tsx',
]);

/** UI panels that belong to the canvas/workspace component graph. */
const CANVAS_UI = new Set([
  'ui/StandardWorkspace.tsx',
  'ui/ReconPanel.tsx',
  'ui/ReconInspector.tsx',
  'ui/ReconToolbar.tsx',
  'ui/ReconStatusBar.tsx',
  'ui/ResizeHandle.tsx',
  'ui/reconStats.ts',
  'ui/RenameNodeDialog.tsx',
  'ui/sampleOpener.ts',
  'ui/CanvasLegend.tsx',
]);

function appChunk(id: string): string | undefined {
  const marker = '/src/';
  const at = id.lastIndexOf(marker);
  if (at < 0) return undefined;
  const rel = id.slice(at + marker.length).replace(/\\/g, '/');
  if (SHARED_UI.has(rel)) return 'app-shared';  if (rel.startsWith('model/') || rel.startsWith('layout/') || MODEL_EXTRA.has(rel)) {
    return 'app-model';
  }
  if (rel.startsWith('io/')) return 'app-io';
  if (GRAPHICS.has(rel)) return 'app-graphics';
  if (DIALOGS.has(rel)) return 'app-dialogs';
  if (rel.startsWith('canvas/') || CANVAS_UI.has(rel)) return 'app-canvas';
  if (rel.startsWith('ui/')) return 'app-panels';
  // App.tsx / main.tsx stay in the entry chunk.
  return undefined;
}

function vendorChunk(id: string): string | undefined {
  if (!id.includes('node_modules')) return undefined;
  // The export libraries (jspdf / svg2pdf.js / html2canvas) are reached from a
  // dynamic import in exportImage.ts and are intentionally left unnamed: they
  // already form their own async chunks. A catch-all `vendor` bucket would fold
  // every eager dependency into one ~828 kB chunk.
  //
  // Match the PACKAGE NAME against the `node_modules/<pkg>/` segment (works for
  // flat installs and pnpm's `.pnpm/<pkg>/node_modules/<pkg>` nesting — take
  // the LAST split), so a future `react-dom-client` cannot be swallowed by a
  // plain substring test.
  const pkg = id.split('node_modules/').pop() ?? '';
  const inPkg = (name: string): boolean => pkg.startsWith(`${name}/`);
  if (inPkg('react-dom') || inPkg('react')) return 'vendor-react';
  if (pkg.startsWith('@radix-ui/')) return 'vendor-icons';
  if (inPkg('zustand') || inPkg('immer')) return 'vendor-state';
  if (pkg.startsWith('d3-')) return 'vendor-d3';
  return undefined;
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      // `new URL(...).pathname` percent-encodes spaces and drive letters on
      // Windows; `fileURLToPath` returns the native filesystem path.
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  base: isTauriBuild ? '/' : '/CladeForge/',
  // Prevent Vite from clearing the screen so Tauri/Rust logs stay visible.
  clearScreen: false,
  envPrefix: ['VITE_', 'TAURI_'],
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  build: {
    target: 'esnext',
    // 'oxc', not 'esbuild': Vite 8 builds on Rolldown and no longer ships
    // esbuild as a dependency, so asking for the esbuild minifier fails the
    // build outright with "Failed to load `transformWithEsbuild`" — the option
    // is still in the types, which is what makes it a trap. oxc is the
    // minifier Rolldown is built around, so it needs no extra install.
    minify: 'oxc',
    sourcemap: true,
    // Rolldown's `codeSplitting` replaces the old `manualChunks` callback.
    // `includeDependenciesRecursively` used to pull each chunk's whole
    // dependency graph into the first group that matched, which is how the
    // previous manualChunks attempt still produced one 738 kB "canvas" chunk.
    // A group `test` captures only the modules it names; the `name` function
    // splits the two independent dimensions (first-party layer / vendor package)
    // into separate chunks.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: (id) => appChunk(id) ?? vendorChunk(id) ?? null,
              test: (id) => appChunk(id) !== undefined || vendorChunk(id) !== undefined,
              // Without this each captured module drags its whole dependency
              // graph into the same chunk, collapsing every group back into
              // one bucket (the default is `true`).
              includeDependenciesRecursively: false,
            },
          ],
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // `__APP_VERSION__` reaches the tests through the TOP-LEVEL `define` above
    // (Vitest processes the same config through Vite). Vitest 4's own
    // `test.define` slot no longer exists in its config types.
    //
    // Coverage is OPT-IN (`npm run test:coverage`) and deliberately carries no
    // thresholds: the scientific-correctness review is explicit that coverage
    // is a gap VISUALISER, never a gate — the scientific oracles (independent
    // enumerations, hand-computed anchors, exact repro values) are what
    // actually verify correctness, and a percentage cannot.
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      reportsDirectory: 'coverage',
      include: ['src/**'],
      // Test files and the ambient declarations measure nothing.
      exclude: ['src/**/*.test.ts', 'src/**/*.d.ts'],
    },
  },
});
