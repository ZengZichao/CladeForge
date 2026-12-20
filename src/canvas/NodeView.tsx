// AI-PROVENANCE: AI-assisted changes to this file are itemised in docs/AI_PROVENANCE.md.
// Renders one tree node: marker shape, label, selection/collapse indicators,
// an inline rename editor, and a connection "port" handle for starting custom
// edges. Interaction (select / drag / connect) is handled centrally by
// TreeCanvas via event delegation; this component only manages its own hover
// and rename-editing local state.

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../model/store';
import { renameNode, depthOf } from '../model/treeOps';
import {
  DEFAULT_NODE_STYLE,
  type NodeStyle,
  type Orientation,
  type Point,
  type Project,
  type TreeNode,
} from '../model/types';
import {
  HYPOTHESIS_NOTE_PAD,
  hypothesisNoteFontSize,
  hypothesisNotePlacement,
  hypothesisNoteText,
  collapsedLabelSuffix,
  labelPlacement,
} from './labels';
import { estimateLabelWidth } from './labelBounds';
import { getCanvasCollisionPlan, getLastCanvasCollisionPlan } from './eventBadgeLayout';
import { isImeComposing } from '../ui/imeGuard';
import { markerPath } from './markerGeometry';
import { S, tr } from '../ui/strings';
import { notify } from '../ui/toast';
import { C_SELECT, C_CONNECT, C_UNKNOWN } from './colors';

interface NodeViewProps {
  node: TreeNode;
  pos: Point;
  style: NodeStyle;
  orientation: Orientation;
  isLeaf: boolean;
  isDropTarget: boolean;
  isConnectSource: boolean;
  /** When a character is active, the state colour (undefined = unassigned). */
  characterActive?: boolean;
  characterColor?: string;
  /**
   * Radial (parent → node) angle for the circular layout, in radians. Omitted
   * for rectangular layouts, where the orientation decides the side.
   */
  labelAngle?: number;
  /** Canvas background colour — the label halo strokes with it. */
  canvasBg?: string;
  /** GUI-B OBS-03: this node matches the live search query. */
  searchHit?: boolean;
  /**
   * Document whose GEOMETRY the canvas actually draws. In gene-tree edit and
   * the reconciliation species editor TreeCanvas renders a derived copy (forced
   * cladogram / prepared embedded document); the label stagger must be planned
   * on that copy, not on the raw store document.
   */
  planProject?: Project;
}

function Marker({
  style,
  role,
  id,
  fill,
  stroke,
  dashed,
}: {
  style: NodeStyle;
  role: string;
  id: string;
  fill: string;
  stroke: string;
  dashed?: boolean;
}) {
  if (style.shape === 'none') {
    // Invisible but clickable hit target so the node stays selectable.
    return <circle r={7} data-role={role} data-node-id={id} fill="transparent" />;
  }
  return (
    <path
      d={markerPath(style.shape, 0, 0, style.size)}
      data-role={role}
      data-node-id={id}
      fill={fill}
      stroke={stroke}
      strokeWidth={style.strokeWidth}
      strokeDasharray={dashed ? '2 2' : undefined}
    />
  );
}

export const NodeView = memo(function NodeView({
  node,
  pos,
  style,
  orientation,
  isLeaf,
  isDropTarget,
  isConnectSource,
  characterActive,
  characterColor,
  labelAngle,
  canvasBg,
  searchHit,
  planProject,
}: NodeViewProps) {
  const selected = useStore((s) => s.selection.includes(node.id));
  // Roving tab index must have exactly ONE stop: with a multi-selection every
  // selected node used to be tabIndex 0, so Tab walked the whole selection.
  const primaryId = useStore((s) => s.selection[0] ?? null);
  const apply = useStore((s) => s.apply);
  // Label stagger (see eventBadgeLayout): the collision planner needs the whole
  // document + layout, and NodeView only receives its own position, so read the
  // shared cached plan from the store. During a live drag the plan is reused
  // (the gesture keeps its pre-drag stagger; recomputing the layout on every
  // pointermove would undo TreeCanvas's drag-time caching).
  const project = useStore((s) => s.project);
  const showEras = useStore((s) => s.showEras);
  const eraLevel = useStore((s) => s.eraLevel);
  const interacting = useStore((s) => s.interactionBase !== null);

  const [hovered, setHovered] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(node.label);
  const inputRef = useRef<HTMLInputElement>(null);
  // Fixed WORLD-space hit circle, deliberately independent of the view scale:
  // subscribing to `s.view.scale` here made every node re-render on every zoom
  // tick. The old screen-space floor is now covered by the drag layer's
  // nearest-node search on pointerdown (same 22-screen-px radius it already
  // uses for drop targets), so a zoomed-out node remains clickable.
  const hitRadius = style.size + 8;
  const toggleCollapse = () => apply((d) => {
    const n = d.nodes[node.id];
    if (n && n.childrenIds.length > 0) n.collapsed = !n.collapsed;
  });

  useEffect(() => {
    if (editing) {
      setDraft(node.label);
      // Focus after the input mounts.
      requestAnimationFrame(() => inputRef.current?.select());
    }
  }, [editing, node.label]);
  // F2 (requestRename) opens this node's editor — the keyboard path to the
  // double-click-only rename.
  const renameRequest = useStore((s) => s.renameRequest);
  useEffect(() => {
    if (renameRequest?.id === node.id) setEditing(true);
  }, [renameRequest?.seq, node.id, renameRequest?.id]);

  const commitRename = () => {
    // A#7 / BUG-14: refuse an empty name here too — the inline editor is the
    // other rename entry point and must not be able to hide the label.
    if (!draft.trim()) {
      notify.info(
        tr(
          '名称不能为空：已保留原名称，避免画布上的节点标签消失。',
          'The name cannot be empty: the original name was kept so the canvas label does not disappear.',
        ),
      );
      setDraft(node.label);
      setEditing(false);
      return;
    }
    setEditing(false);
    if (draft !== node.label) apply((d) => renameNode(d, node.id, draft));
  };

  const place = labelPlacement(
    orientation,
    isLeaf,
    style.size,
    style.labelPosition,
    style.labelOffsetX,
    style.labelOffsetY,
    labelAngle,
  );
  // A2 (review §4.2): a collapsed subtree shows how many tips it hides. The
  // suffix is part of the LABEL (not a detached badge) so the collision
  // planner and the exporter account for it through the shared width model.
  const collapsedSuffix = collapsedLabelSuffix(project, node);
  const collapsedTips = collapsedSuffix
    ? Number(collapsedSuffix.replace(/[^\d]/g, ''))
    : 0;
  const showPort = hovered || selected;
  // An empty name can still arrive from an imported file; show a placeholder
  // rather than silently dropping the node's only on-canvas handle.
  const displayLabel = node.label.trim() || tr('（未命名）', '(unnamed)');
  const showLabel = style.showLabel;
  const note = node.hypothesisNote?.trim();
  const labelNudge = useMemo(() => {
    if (!showLabel) return 0;
    const opts = { showEras, eraLevel };
    const geometryProject = planProject ?? project;
    const plan =
      (interacting ? getLastCanvasCollisionPlan(opts) : null) ?? getCanvasCollisionPlan(geometryProject, opts);
    return plan?.nudges.get(node.id) ?? 0;
  }, [node.id, showLabel, project, planProject, showEras, eraLevel, interacting]);
  // Labels keep the renderer's natural offset unless the stagger moved them to
  // clear a neighbour (a short phylogram/time-calibrated branch can otherwise put
  // a parent's label straight through its child's label).
  const labelY = place.dy + labelNudge;

  // Accessible name: label + support + leaf/internal, for the tree role. The
  // separator is locale-aware (H-D10): a full-width comma is wrong in the
  // English label, and a half-width comma reads as a typo in the Chinese one.
  const ariaLabel = [
    (node.label || tr('未命名节点', 'Unnamed node')) +
      (collapsedSuffix
        ? tr(`（含 ${collapsedTips} 个末端）`, ` (${collapsedTips} tips inside)`)
        : ''),
    isLeaf ? tr('末端', 'Tip') : tr('内部节点', 'Internal node'),
    node.support !== undefined ? `${tr('支持度', 'Support')} ${node.support}` : '',
    node.age !== undefined ? `${tr('年龄', 'Age')} ${node.age}` : '',
  ]
    .filter(Boolean)
    .join(tr('，', ', '));

  // When colouring by a character, an unassigned node reads as "unknown":
  // a hollow marker with a dashed grey outline, prompting a hypothesis.
  const markerFill = characterActive ? (characterColor ?? 'var(--surface)') : style.fill;
  const markerStroke = characterActive && !characterColor ? C_UNKNOWN : style.stroke;
  const markerDashed = characterActive === true && !characterColor;

  // `role="treeitem"` has NO implicit level, so without these a screen reader
  // announced a 200-node tree as a flat list of level-1 items.
  const parent = node.parentId ? project.nodes[node.parentId] : undefined;
  const level = depthOf(project, node.id) + 1;
  const posInSet = parent ? Math.max(1, parent.childrenIds.indexOf(node.id) + 1) : 1;
  const setSize = parent ? Math.max(1, parent.childrenIds.length) : 1;
  const isTabStop = primaryId ? primaryId === node.id : node.parentId === null;

  return (
    <g
      className="node-group"
      transform={`translate(${pos.x} ${pos.y})`}
      role="treeitem"
      aria-label={ariaLabel}
      aria-level={level}
      aria-posinset={posInSet}
      aria-setsize={setSize}
      aria-selected={selected || undefined}
      aria-expanded={node.collapsed ? false : node.childrenIds.length > 0 ? true : undefined}
      // Roving tab index: exactly one stop. The first selected node carries it;
      // with nothing selected the root does, so Tab can always enter the tree.
      tabIndex={isTabStop ? 0 : -1}
      // D5: the canvas wrapper declares `role="application"` so the AT does
      // not consume plain arrows as tree navigation. Each item still publishes
      // its own navigation chord (Alt+arrows) and points at the hidden help,
      // so the treeitem contract survives the application wrapper.
      aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
      aria-describedby="canvas-keyboard-help"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        // Mirrors the gesture layer's double-press, which is the path a real
        // pointer takes (the SVG's pointer capture retargets the browser's
        // dblclick to the SVG, so this handler only sees dispatched events).
        // A collapsed node expands; every other node opens the rename editor.
        if (node.collapsed && node.childrenIds.length > 0) toggleCollapse();
        else setEditing(true);
      }}
      style={{ cursor: 'pointer' }}
    >
      {/* Transparent hit target (BUG-6): the visible marker is only ~11px wide,
          which is a poor click target. This circle extends the node's hit area
          7px past the marker on every side without changing the drawing; it sits
          at the bottom of the group so the marker, label and port keep their own
          (smaller) hit testing on top. */}
      <circle
        r={hitRadius}
        fill="transparent"
        pointerEvents="all"
        data-role="node"
        data-node-id={node.id}
        data-hit="node"
      />
      {/* Double-layer selection highlight (Sketch/Figma/XD style):
          Outer halo: wide, very translucent (glow).
          Inner ring: narrower, more opaque (focus ring).
          Together they create the "glow + ring" effect. */}
      {selected && !isDropTarget && (
        <>
          <circle r={hitRadius} className="node-halo" />
          <circle r={style.size + 4} className="node-ring" />
        </>
      )}
      {isDropTarget && (
        <>
          <circle r={hitRadius} className="node-halo-drop" />
          <circle r={style.size + 4} className="node-ring-drop" />
        </>
      )}
      {isConnectSource && (
        <circle r={style.size + 9} fill="none" stroke={C_CONNECT} strokeWidth={2} opacity={0.6} />
      )}

      {/* GUI-B OBS-03: the search box reported a match count while the canvas
          showed nothing; the matching nodes now carry a dashed accent ring. */}
      {searchHit && <circle r={style.size + 6} className="node-search-hit" />}

      <Marker style={style} role="node" id={node.id} fill={markerFill} stroke={markerStroke} dashed={markerDashed} />

          {node.collapsed && node.childrenIds.length > 0 && (
        // The collapse arrow used to carry data-role="node", so the FIRST thing
        // a user tried with it (click the triangle to expand) selected or began
        // dragging the node instead. It is now its own toggle target, and the
        // PRESS is handled in useDrag: the SVG's pointer capture retargets a
        // real click away from this path, so an onClick here was unreachable
        // (GUI-C DEF-4).
        <path
          d={`M ${style.size + 2} ${-4} L ${style.size + 10} 0 L ${style.size + 2} 4 Z`}
          fill={style.stroke}
          data-role="collapse-toggle"
          data-node-id={node.id}
          style={{ cursor: 'pointer' }}
        >
          <title>
            {collapsedTips > 0
              ? tr(`点击展开此枝（${collapsedTips} 个末端）`, `Click to expand this branch (${collapsedTips} tips)`)
              : tr('点击展开此枝', 'Click to expand this branch')}
          </title>
        </path>
      )}

      {showLabel && !editing && (
        <text
          x={place.dx}
          y={labelY}
          textAnchor={place.anchor}
          dominantBaseline={place.baseline}
          fontSize={style.fontSize}
          fontStyle={style.fontStyle}
          fontWeight={style.fontWeight}
          fill={
            // Default label colour (#202020) is unreadable on the dark canvas;
            // use the theme text colour when the user has not customised it.
            style.labelColor === DEFAULT_NODE_STYLE.labelColor
              ? 'var(--text)'
              : style.labelColor
          }
          transform={
            style.labelRotation ? `rotate(${style.labelRotation} ${place.dx} ${labelY})` : undefined
          }
          /* PhyloRecViewer label halo: a background-coloured outline keeps the
             label readable where it crosses branches. */
          {...(style.labelHalo
            ? {
                paintOrder: 'stroke',
                stroke: canvasBg ?? 'var(--canvas-bg)',
                strokeWidth: 3,
                strokeLinejoin: 'round',
              }
            : {})}
          data-role="node"
          data-node-id={node.id}
          style={{ userSelect: 'none' }}
        >
          {/* BUG-13: the canvas label can be clipped by the viewport; a native
              tooltip keeps the full name readable without changing layout. */}
          <title>{node.label || displayLabel}</title>
          {displayLabel}
          {collapsedSuffix}
        </text>
      )}

      {/* GUI-C DEF-4: an invisible, GENEROUS hit disc for the same toggle. The
          visible triangle sits under the label's hit box, so a real press at
          its centre landed on the node label; this disc is painted last and
          wins. The press is handled by useDrag (see above). */}
      {node.collapsed && node.childrenIds.length > 0 && (
        <circle
          cx={style.size + 7}
          cy={0}
          r={7}
          fill="transparent"
          pointerEvents="all"
          data-role="collapse-toggle"
          data-node-id={node.id}
          style={{ cursor: 'pointer' }}
        >
          <title>
            {collapsedTips > 0
              ? tr(`点击展开此枝（${collapsedTips} 个末端）`, `Click to expand this branch (${collapsedTips} tips)`)
              : tr('点击展开此枝', 'Click to expand this branch')}
          </title>
        </circle>
      )}

      {/* 用户反馈：support shown ON the figure — a small value above the node
          marker whenever a support value exists (5b: the inspector's edits
          must be visible in the drawing, not only in tooltips). */}
      {node.support !== undefined && (
        <text
          x={0}
          y={-style.size - 4}
          textAnchor="middle"
          fontSize={Math.max(9, style.fontSize - 3)}
          fill="var(--muted-foreground)"
          data-role="node"
          data-node-id={node.id}
          style={{ userSelect: 'none', pointerEvents: 'none' }}
        >
          {node.supportKind === 'posterior' || (node.support <= 1 && node.supportScale !== 'percent')
            ? node.support.toFixed(2).replace(/0$/, '')
            : String(node.support)}
        </text>
      )}

      {/* Per-layer hypothesis annotation: one muted line under the label. It is
          part of the layer snapshot, not node style, so switching hypotheses
          swaps the statement together with the ancestral states. */}
      {note &&
        (() => {
          const nPlace = hypothesisNotePlacement(place, style.fontSize);
          const nFont = hypothesisNoteFontSize(style.fontSize);
          const nText = hypothesisNoteText(note);
          const nW = estimateLabelWidth(nText, nFont);
          const left =
            nPlace.anchor === 'start'
              ? nPlace.dx
              : nPlace.anchor === 'middle'
                ? nPlace.dx - nW / 2
                : nPlace.dx - nW;
          return (
            <g data-role="node" data-node-id={node.id} style={{ userSelect: 'none' }}>
              <rect
                x={left - HYPOTHESIS_NOTE_PAD}
                y={nPlace.dy - HYPOTHESIS_NOTE_PAD}
                width={nW + HYPOTHESIS_NOTE_PAD * 2}
                height={nFont + HYPOTHESIS_NOTE_PAD * 2}
                rx={3}
                fill="var(--surface)"
                opacity={0.9}
              />
              <text
                x={nPlace.dx}
                y={nPlace.dy}
                textAnchor={nPlace.anchor}
                dominantBaseline={nPlace.baseline}
                fontSize={nFont}
                fontStyle="italic"
                fill="var(--muted-foreground)"
              >
                {nText}
                <title>{note}</title>
              </text>
            </g>
          );
        })()}

      {editing && (
        <foreignObject
          x={-70}
          y={-(style.size + 30)}
          width={140}
          height={26}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              // The inline rename field is where CJK input happens most, so an
              // open composition owns the keys: Enter accepts an IME candidate
              // (it must not commit the half-written label) and Escape cancels
              // the composition.
              if (isImeComposing(e)) {
                e.stopPropagation();
                return;
              }
              if (e.key === 'Enter') commitRename();
              else if (e.key === 'Escape') setEditing(false);
              e.stopPropagation();
            }}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              textAlign: 'center',
              fontSize: 'var(--text-sm)',
              border: `0.5px solid ${C_SELECT}`,
              borderRadius: 0,
              padding: '2px 4px',
              outline: 'none',
            }}
          />
        </foreignObject>
      )}

      {showPort && (
        <>
          {/* Enlarged transparent hit area for the connection port (BUG-6); it
              stays clear of the node's own hit circle so a click near the node
              still selects/drags. */}
          <circle
            cx={style.size + 11}
            cy={-(style.size + 11)}
            r={9}
            fill="transparent"
            pointerEvents="all"
            data-role="port"
            data-node-id={node.id}
            data-hit="port"
            /* M23: the enlarged hit area carried neither cursor nor tooltip —
               hovering beside the visible dot gave no signal. */
            style={{ cursor: 'crosshair' }}
          >
            <title>{S.node.portTitle}</title>
          </circle>
          <circle
            cx={style.size + 11}
            cy={-(style.size + 11)}
            r={5}
            fill={C_SELECT}
            stroke="var(--surface)"
            strokeWidth={1.5}
            data-role="port"
            data-node-id={node.id}
            style={{ cursor: 'crosshair' }}
          >
            <title>{S.node.portTitle}</title>
          </circle>
        </>
      )}
    </g>
  );
});
