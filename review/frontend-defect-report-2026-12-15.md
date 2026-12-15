# CladeForge 前端 / 交互层缺陷复核报告

- 复核日期：2026-12-15
- 复核对象：`origin/main` @ `4789c20`（Merge pull request #88）；本地 HEAD 与 `origin/main` 同提交，工作区干净，因此上一轮报告中的行号仍然对齐。
- 复核方式：仓库只读副本 + `npm ci`；typecheck / eslint / vitest 基线；jsdom 挂载真实组件写临时用例；React 源码层面验证 passive 注册；一次 headless Chrome 157 真实浏览器测量。
- 源码改动：无。本文件为唯一新增内容。

## 0. 结论摘要

| 结论 | 数量 | 条目 |
| --- | --- | --- |
| 成立 | 16 | D1 D2 D3 D4 D5 D6 D7 D8 D11 D12 D13 D14 D15 D16 D18 D19 |
| 不成立 | 1 | D21 |
| 部分成立（需修正描述） | 4 | D9 D10 D17 D20 |
| 重复项（测试侧统一修复） | 1 | D22 |

基线（HEAD 实测）：`tsc --noEmit` 通过；`eslint .` 通过；`vitest run` 133 文件 / 1545 用例，**1 文件 2 用例失败**（`src/ui/fileMenu.test.ts`，即 D22）。

复核后有 5 处需要修正：
1. **D21 撤回**：两个对账画布都接了 `onPointerCancel`，上一轮“缺少 pointercancel”的判断是误读。
2. **D10 降级**：代码不一致真实存在，但实测标签盒偏差仅 2.8～8.4 px，碰撞位移在多个样本中完全相同，“可能裁切标签”的影响被高估。
3. **D9 / D17 / D20 收窄触发条件**：D9 的“缩放上限不一致”不成立（`fitView` 同样是 8/0.1）；D17 的行数阈值证据不成立（合成页类名与真实组件不一致）；D20 需要容器宽度小于 64/96 px 才会触发。
4. **D11 证据修正**：历史错位与“编辑不入栈”成立，但“redo 被清空”属于 `apply` 的标准语义，已从论据中撤回。
5. **D8 影响收窄**：“整页缩放”取决于 WebView 策略，确定成立的是“无法抑制默认滚动”。

---

## 1. 画布键盘与无障碍

### D1［成立｜中］空格键被画布全局拦截，按钮无法用空格激活

- 位置：`src/canvas/usePanZoom.ts:18-35`（`isEditable` 仅识别 INPUT / TEXTAREA / contentEditable；随后 `e.preventDefault()`）。
- 复现：打开任意带树文档 → Tab 聚焦画布缩放「+」或工具栏按钮 → 按空格。
- 预期：按钮被激活（原生 activation）；实际：click 不触发，同时进入 Space 平移待命状态；`<select>` 也无法用空格展开。
- 证据：
  - headless Chrome 157 实测（页面复刻 `useSpaceHeld` 的 keydown 逻辑 + 真实 `<button>`）：`clicks=0`，`defaultPrevented=true`。
  - 仓库自身只给 Section 的收藏/固定按钮做了补偿（`src/ui/section.test.ts:154-158`、`src/ui/Section.tsx:99-102`），其余按钮无补偿。
  - 上一轮用 jsdom 断言 `defaultPrevented`；本轮补充了真实浏览器点击计数。
- 说明：仓库 listener 为冒泡阶段，实测页用的是捕获阶段；取消标志与默认动作在派发结束后统一判定，两种阶段对“是否激活按钮”等价。
- 修复建议：`isEditable` 扩展到 `button / a[href] / select / [role="button"] / [role="menuitem"]`，或改为 `e.target.closest('button,a[href],select,[role="button"],[contenteditable="true"],input,textarea')`；若必须保留空格平移，只在画布根节点拥有焦点时拦截。

### D2［成立｜低］按住空格时 `grab` 光标从不出现

- 位置：`src/canvas/TreeCanvas.tsx:92-101`。effect 依赖 `[spaceHeld.current]`，而 `held` 是 ref，keydown 不触发重渲染 → effect 只在挂载时以 `false` 跑一次。注释声称“grab 由 useCanvasGestures 命令式绘制”，但 `grep grab src/canvas` 仅命中该死 effect；`src/canvas/useDrag.ts:330` 只画 `grabbing`。
- 复现：按住空格。
- 预期：光标变 `grab`；实际：始终默认光标，直到真正开始拖拽才变 `grabbing`。
- 证据：jsdom 挂载真实 `TreeCanvas`，派发 `keydown(code=Space)` 后 `svg.style.cursor === ''`（断言 `expected '' to be 'grab'`）。
- 修复建议：把“空格是否按下”提升为 store/`useState` 布尔（或 `useSyncExternalStore`），用 state 驱动 `data-space-pan` 属性 + CSS 光标；或删除该 effect 与误导注释。

### D3［成立｜中］折叠节点上 Alt+↓ 会选中被隐藏的子节点

- 位置：`src/model/treeOps.ts:135-148`（`ArrowDown` 直接返回 `childrenIds[0]`，不看 `collapsed`）；消费处 `src/canvas/TreeCanvas.tsx:621-634`。
- 复现：折叠内部节点 X → 选中 X → Alt+↓。
- 预期：跳到可见子节点（必要时先展开），或不动；实际：选中 X 的隐藏子节点 A，画布无高亮，状态栏/属性面板显示已选中，继续按 Delete 会删除不可见子树（`src/canvas/TreeCanvas.tsx:593`）。
- 证据：jsdom 用例断言 `{selected:'A', parentIsCollapsed:true}`（`expected 'A' to be 'X'`）。
- 修复建议：`topologicalNeighbour` 在 `cur.collapsed` 时返回 `undefined`（让上层展开或忽略），或在 TreeCanvas 里对 `collapsed` 显式展开后再导航。

### D4［成立｜中］多选含“祖先 + 后代”时，方向键微调把后代移动两次

- 位置：`src/canvas/TreeCanvas.tsx:664-675`（对 `sel` 逐个 `constrainedMoveNode`）；`src/model/treeOps.ts:1740-1858`（祖先移动已把后代 pin 到新位置，`effectivePos` 优先读 pin，后处理的后代再叠加一次 delta）。
- 复现：先点选末端 A，再 Shift 点选其父 X，按住 →。
- 预期：两者位移一致；实际：X +1，A +2（其整个后代子树累计漂移）。
- 证据：临时用例按同样循环执行，得到 `{dxA:2, dxX:1}`（期望 `{1,1}`）。拖拽路径只移动 `draggingId`，不受影响。
- 修复建议：微调循环前先把选中集合收敛为“去掉所有祖先已被选中的后代”，或先计算一次 delta 再对每个选中根统一应用（跳过已在传播中处理过的节点）。

### D5［成立｜低］`role="tree"` 语义不完整，方向键语义与 ARIA tree 冲突

- 位置：`src/canvas/TreeCanvas.tsx:1097`（`role="tree"`）、`src/canvas/NodeView.tsx:216-223`（`role="treeitem"`、`tabIndex={selected || node.parentId === null ? 0 : -1}`）。仓库中不存在 `aria-level` / `aria-posinset` / `aria-setsize`（全仓 grep 为空）。
- 复现：读屏 + Tab 进入树。
- 预期：按 ARIA tree 模式报告层级/位置，↑↓ 在条目间移动焦点；实际：所有条目无层级信息，↑↓ 被绑定为“移动节点坐标”（Alt+方向键才是导航）；多选时多个条目同时 `tabIndex=0`，roving tabindex 不唯一。
- 证据：代码层（属性缺失可静态确认）。读屏实测未做，故保持“代码层成立”。
- 修复建议：补 `aria-level`（由 `depthOf` 计算）/`aria-posinset`/`aria-setsize`；把“移动节点”改为 Ctrl/⌘+方向键等非 ARIA 保留键，或声明画布不是标准 tree 而改用 `role="application"` + 说明。

### D6［成立｜低］缩略图仅支持鼠标，无键盘与 ARIA，且监听可能滞留

- 位置：`src/canvas/Minimap.tsx:115-131`：`onMouseDown` + window `mousemove/mouseup`；元素上没有任何 `role` / `aria-label` / `tabIndex`（grep 为空）。仅在节点数 ≥60 时出现。
- 复现：键盘用户尝试平移画布；或触摸设备在缩略图上拖动。
- 预期：可聚焦、可键盘平移；实际：不可聚焦、无键盘操作；触摸拖动不生效（浏览器仅在 tap 后补发合成 mousedown）。
- 证据：代码层；无 `pointer*` 事件、无 `role`。
- 修复建议：改为 pointer 事件 + `tabIndex=0` + `role="application"`/`aria-label`，支持方向键平移；`pointerup/pointercancel/blur` 统一清理。

---

## 2. 视口与缩放

### D7［成立｜中］切换标签页后自动 fit 覆盖该标签页保存的缩放/平移

- 位置：`src/model/store.ts:1882-1895`（`switchTab` 恢复 `snap.view` 同时 `loadCounter+1`，注释还写着“Preserve the tab's saved view (no auto-fit)”）；`src/canvas/TreeCanvas.tsx:419-437`（`loadCounter` 变化 → 120 ms 后 `fitNow`）。
- 复现：文档 A 缩放到 300% 并平移 → 切到 B → 切回 A。
- 预期：回到 300% 的视口；实际：变成全树适配。
- 证据：jsdom 挂载真实画布，期望 `{scale:3,tx:-120,ty:-80}`，实际 `{scale:2.5038,tx:48,ty:127.2}`。
- 修复建议：把“需要自动 fit 的 loadCounter 变化”与“标签页切换”分开（例如 `switchTab` 不递增 `loadCounter`，改用独立的 `docGeneration` / `restoreViewToken`），或在 `switchTab` 中标记 `skipNextAutoFit`。

### D8［成立｜中］两处对账画布的 `onWheel` 里 `preventDefault()` 无效（React passive）

- 位置：`src/canvas/ReconPane.tsx:732-734`、`src/canvas/EmbeddedReconCanvas.tsx:219-221`（React `onWheel` 内 `preventDefault`）；主画布为此专门使用非 passive 监听（`src/canvas/usePanZoom.ts:58-72` 的注释即说明）。
- 复现：在对账/嵌套视图上用 Ctrl/⌘+滚轮或触摸板滚动。
- 预期：只缩放画布，页面不滚动；实际：`preventDefault` 被忽略，默认滚动/页面缩放照常发生。
- 证据（本轮补测）：在仓库实际 React 18.3.1 环境下劫持 `addEventListener` 并渲染 `onWheel`，注册记录为 `[{"target":"DIV","type":"wheel","passive":true}, …]` → React 把 wheel 注册为 passive，`preventDefault` 不可能生效。
- 影响修正：上一轮“整页缩放”的表述过强；桌面 WebView 的默认行为取决于 Tauri/Chromium 的缩放策略，确定的部分是“无法抑制默认滚动”。
- 修复建议：与主画布一致，把 wheel 处理移到 `useEffect` + `addEventListener('wheel', handler, { passive: false })`；或统一抽一个 `useNonPassiveWheel` 供三处画布复用。

### D9［部分成立｜低］`zoomBy` 在视口未测量时以 800×600 兜底为中心

- 位置：`src/model/store.ts:1495-1504`。
- 修正：上一轮说“忽略缩放上限、硬编码 0.1/8 与 fit 不一致”**不成立** —— `fitView` 同样使用 0.1/8（`fitMaxScale` 目前恒为 8，UI 未暴露缩放上限）。
- 复现（可触发路径）：视口尚未测量时（首帧、空文档、非标准画布表面）调用 `zoomBy`。
- 预期：围绕真实窗口中心缩放；实际：围绕 (400,300) 缩放。
- 证据：`setViewport(0,0)` + `setView({scale:1,tx:0,ty:0})` + `zoomBy(2)` → `{scale:2,tx:-400,ty:-300}`；1200×800 窗口应为 `{tx:-600,ty:-400}`。
- 修复建议：`zoomBy` 读取 `wrapRef` 的实测尺寸（或让 `viewport` 必填并在未测量时 no-op）；保留 0.1/8 与 `fitView` 共享常量即可。

### D10［部分成立｜低］派生布局下 fit / 标签计划仍用原始文档布局

- 位置：`src/canvas/TreeCanvas.tsx:116-124`（渲染用 `prepareEmbeddedSpeciesDoc` 或强制 cladogram）、`:340-342`（`alignTips: geneTreeEdit`）、`:397-402`（`boundsWithLabels(useStore.getState().project, …)` 仍是原始文档）；`src/canvas/NodeView.tsx:177-183` 的 `labelNudge` 与 `src/canvas/eventBadgeLayout.ts:650-657` 的 `computeLayout(project)` 同样基于原始 project。
- 复现：物种文档布局为 `circular` 时进入对账物种编辑；或基因树编辑中把基因文档布局改为 `circular`（画布强制 cladogram）。
- 证据（本轮补测）：
  - 15 末端 circular→cladogram：原始盒 `minY -16.85 / maxY 280.85`，派生盒 `-14 / 278`，偏差 ≈2.8 px。
  - 60 末端 circular→cladogram：上下各偏差 8.39 px（`maxY 5214.39 → 5206`）。
  - `planLabelNudges` 在两种几何下输出完全相同（含长标签样本，diff 数量 0）。
- 修正：代码不一致成立，但“可能裁切标签/错位”的影响不成立；实际后果是 fit 留白略不均。建议仍统一传入派生 project（与导出共用同一份几何），但严重级别降为低。

---

## 3. 状态管理与撤销

### D11［成立｜中］交互事务中撤销不关闭事务，历史序列被打乱

- 位置：`src/model/store.ts:1189-1219`（`undo` 不清 `interactionBase` / `draggingId`）；`src/model/store.ts:1089-1091`（`apply` 在 `interactionBase` 非空时不压历史）；`src/model/store.ts:1126-1155`（`commitInteraction` 把旧 base 压栈、`changed` 仅比较对象引用）。
- 复现 A：编辑一次 → 按住方向键微调（或拖动节点）→ 按 ⌘Z → 松开鼠标（不再编辑）。
  - 预期：⌘Z 结束事务并回到上一步；实际：commit 发现 `project !== base.project`，把**含被撤销编辑的旧快照**压入 `past`，于是文档内容已回退、历史栈顶却是一个“更未来”的状态，再按 ⌘Z 会复活刚被撤销的编辑。
- 复现 B：编辑一次 → 微调 → ⌘Z → 再编辑一次 → 松开。
  - 预期：新编辑单独成一步；实际：`apply` 因 `interactionBase` 非空而不入栈（实测 `past` 长度不变），commit 把新旧改动合并压在旧 base 之下，历史不再是用户操作顺序。
- 证据（本轮补测）：
  - 复现 A：`undo` 后 `label='A'`、`past=2`；直接 `commitInteraction()` 后 `past=2` 但栈顶为 `label='A2'`（被撤销的编辑），`interactionBase=null`。
  - 复现 B：`undo` 后 `interactionBase !== null`；随后 `apply` 不改变 `past` 长度。
  - 修正：上一轮“redo 被清空”不是缺陷——`apply` 清空 `future` 是标准撤销语义，此处撤回该论据。
- 修复建议：`undo/redo/undoSteps/redoSteps` 入口先 `cancelInteraction()`（并清 `draggingId`）；或拖拽/微调期间禁用历史操作。`commitInteraction` 应对“base 已不在当前历史链上”的情况做保护（例如 `past.at(-1) === base` 才压栈）。

### D12［成立｜低］样式预设选中态不随撤销/重做恢复

- 位置：`src/model/store.ts:405-426`（`entryOf` 只快照 project/selection/edge/view/character）、`src/ui/LayoutPanel.tsx:129-141`（`aria-pressed` / `.active` 由 `stylePresetId` 驱动，而它是独立 UI 态）。
- 复现：应用某个样式预设 → ⌘Z。
- 预期：按钮回到未选中；实际：文档已回退，但按钮仍标 `aria-pressed=true`。
- 证据：代码层（`HistoryEntry` 无 `stylePresetId`；`setStylePresetId` 不经过 `apply`）。
- 修复建议：把 `stylePresetId` 并入 `HistoryEntry`（或按当前 `project.defaults` 反查匹配预设来渲染选中态）。

---

## 4. 面板 / 窄窗口 / 图例

### D13［成立｜中］搜索匹配包含折叠隐藏节点，Enter 选中不可见节点

- 位置：`src/ui/CanvasControls.tsx:31-42`（`Object.values(nodes)` 全量匹配）；`src/canvas/TreeCanvas.tsx:721-729`（高亮只遍历 `visibleNodes`）。`src/ui/nodeSearch.ts:1-6` 的注释声称“字段与高亮不会漂移”，实际会。
- 复现：折叠内部节点 X → ⌘F → 输入 `A` → Enter。
- 预期：只匹配可见节点，或自动展开祖先再定位；实际：计数 1、画布 0 高亮、选中隐藏节点 A，Enter 看起来无效。
- 证据：jsdom 挂载 `CanvasControls`，Enter 后 `selection[0]` 为隐藏子节点（`expected 'A' to be ''`）。
- 修复建议：匹配集合与高亮共用 `visibleNodes`（隐藏命中可先展开祖先），或在结果中标注“已在折叠内”并展开后定位。

### D14［成立｜中］UI 缩放（CSS `zoom`）后工作区断点仍按 `window.innerWidth`

- 位置：`src/ui/StandardWorkspace.tsx:381` / `:396`、`src/canvas/ReconWorkspace.tsx:102` / `:128-130`、`src/ui/ResizeHandle.tsx:21-29`；对比 App 已按 `innerWidth / zoom` 修正头部（`src/App.tsx:527-545` 的注释明确写出该陷阱）。
- 复现：偏好里把 UI 缩放设为 130%，窗口 1440 px。
- 预期：按有效宽度 ~1108 px 判定为中等宽度、面板收折；实际：仍判定宽屏，双面板内联展开，画布被压窄。
- 证据：代码层 + App 自身的注释与 `data-header-compact` 修正（同一问题只修了头部）。
- 修复建议：抽一个 `useEffectiveViewportWidth()`（`innerWidth / zoom`，监听 `cladeforge:ui-scale-change`），三处断点与 `clampPanelWidth` 统一使用。

### D15［成立｜中］分隔条 Home/End 绕过 `window/3` 上限

- 位置：`src/ui/ResizeHandle.tsx:126-129`（`onCommit(e.key === 'Home' ? minWidth : maxWidth)` 未走 `clampPanelWidth`；鼠标与 ←/→ 都走了）。
- 复现：1024 px 窗口聚焦分隔条按 End。
- 预期：宽度被压到 `floor(1024/3)=341`；实际：直接 620。
- 证据：jsdom 渲染真实 `ResizeHandle`，End 提交 `[620]`，而 `clampPanelWidth(620,180,620) = 341`。
- 修复建议：`onCommit(clampPanelWidth(e.key === 'Home' ? minWidth : maxWidth, minWidth, maxWidth))`，并让 `aria-valuemax` 反映有效上限。

### D16［成立｜低］分隔条拖拽丢失 pointerup 后不清理全局状态

- 位置：`src/ui/ResizeHandle.tsx:60-101`：只在 window 上监听 `pointermove/pointerup`，没有 `pointercancel` / `blur` / `lostpointercapture`。
- 复现：拖动分隔条时 Alt-Tab 并在窗口外松开鼠标。
- 预期：状态复位；实际：`body.panel-resizing`、`cursor: col-resize`、`user-select: none` 残留，面板过渡持续禁用，直到下一次成功 pointerup。
- 证据：代码层；与主画布 `useDrag` 的 `pointercancel/lostpointercapture/blur` 处理形成对比（`src/canvas/TreeCanvas.tsx:307`、`:693`）。
- 修复建议：pointerdown 时 `setPointerCapture`，并统一在 `pointerup/pointercancel/blur` 里调用同一个 `up()`。

### D17［部分成立｜低］图例无最大高度/滚动，超出画布后被裁切

- 位置：`src/styles/app.css:4074-4088`（`.legend-card` 只有 `max-width`，无 `max-height` / `overflow`）、`:4106-4110`（`.legend-body` 纵向排列）、`:4114`（`.legend-pos-bottom-left` 同时锚定 `bottom/left`）；宿主 `.canvas-host` 为 `overflow: hidden`（`src/styles/app.css:1108-1116`）。
- 复现：事件类型较多（每种事件类型一行图例，`src/ui/CanvasLegend.tsx:319-321`）+ 窗口较矮。
- 预期：图例内部滚动或折叠，标题/收起按钮始终可见；实际：内容把卡片撑高后被画布裁掉。
- 证据（本轮补测，真实 Chrome 157）：600 px 高画布内，918 px 高的 `.legend-card` 锚定左下时 `cardBottom=588` → 顶部越界约 330 px；`overflow-y: visible`、`max-height: none`。
  - 修正：该测量用的是合成页面，行元素类名（`.legend-row`）与真实组件（`.legend-item`）不同，**918 px 与“34 行”不是真实阈值**；成立的只是“无高度约束 + 宿主裁剪 + 底部锚定时顶部越界”这一机制。
- 次要问题（代码层）：`.legend-card` 与 `.canvas-controls` 同为 `left:12px;bottom:12px` 且共用 `--z-canvas-ctl`，图例选“左下”时会被后渲染的缩放控件压住。
- 修复建议：`.legend-card { max-height: calc(100% - 24px); overflow-y: auto; }`；为左下/右下锚点预留 `canvas-controls` 的高度（`bottom: calc(12px + 44px)`）；真实阈值用完整应用 + 多事件文档测一次再写进结论。

### D18［成立｜低］切换语言重挂载工作区子树，面板显示状态丢失

- 位置：`src/App.tsx:648`（`key={lang}` 挂在 `.app` 根节点）、`src/ui/StandardWorkspace.tsx:382-387`（`leftHidden/rightHidden/leftOverlayOpen/rightOverlayOpen` 为组件 state，未持久化）。
- 复现：隐藏左侧面板 → 切换到英文。
- 预期：面板保持隐藏；实际：面板重新出现，内联重命名、上下文菜单等瞬时状态一并重置（视图本身不受影响，模块级 `lastAutoFitLoadCounter` 已处理）。
- 证据：代码层（key 变化导致子树整体卸载重建）。
- 修复建议：把这些 UI 状态提升到 store（与 `panelsHidden` 一致）或写入 sessionStorage；语言切换只改文案，不必重挂载。

### D19［成立｜低］标签碰撞计划缓存键不含语言，切语言后沿用旧文字宽度

- 位置：`src/canvas/eventBadgeLayout.ts:617-619`（`optionKey` 只有 `showEras:eraLevel`）、`:635-657`（按 project 引用缓存）；轴文字由 `planEraOverlay` 生成并按语言本地化（`src/layout/timescale.ts:376-384`）。
- 复现：开启年代带（如 both）→ 切换语言，观察时间轴附近标签避让。
- 预期：按新语言的文字宽度重算避让；实际：同一 project 引用直接命中旧计划。
- 证据（本轮补测）：`changeLanguage('zh')` 取计划 → `changeLanguage('en')` 再取，**同一对象引用**（`sameRef=true`）；用同文档的深拷贝重算，最大轴文字盒宽度 `55 → 95.48 px`。
- 修复建议：`optionKey` 加入语言（`i18n.currentLanguage()`）或把语言纳入 project 之外的缓存版本号。

---

## 5. 对账 / 嵌入式视图

### D20［部分成立｜低］极窄容器下 `paneW` 归零，fit 退化为最小比例

- 位置：`src/canvas/ReconciliationView.tsx:154-156`（`paneW = Math.max(0, (hostSize.w - bridge)/2)`）、`:188-190`（`fitTransformFor(..., Math.max(1, w), ...)`）、`src/canvas/ReconPane.tsx:199-213`（`scale = min((w-48)/bw, (h-48)/bh)` 再夹到 `RECON_MIN_SCALE=0.15`）。
- 触发条件修正：必须让画布容器宽度 < `bridge`（≥1200 px 时 96，否则 64）。正常窗口不会触发；但 D15 的 End 键绕过上限、左右面板各 620 px 时，1280 px 窗口可把画布压到 0 宽，于是可复现。
- 证据（本轮补测）：`fitTransformFor({0,0,400,300}, 1, 600)` → `{scale:0.15, tx:-29.5, ty:277.5}`，正常宽度同框为 `scale 1.38`。
- 修复建议：`paneW <= 0` 时跳过 fit 并显示占位/提示；或在宽度不足时退化为上下堆叠布局。

### D21［不成立］“对账/嵌套画布没有 pointercancel”的判断错误

- 位置：`src/canvas/EmbeddedReconCanvas.tsx:506`、`src/canvas/ReconPane.tsx:928` 均有 `onPointerCancel={bgUp}`；`bgUp` 会清 `dragRef` 并 `finishGesture()`（`src/canvas/EmbeddedReconCanvas.tsx:276-280`），另有 `blur` / `visibilitychange` 处理。
- 结论：上一轮判断为误读，**撤回**。`lostpointercapture` 确实没有单独处理，但对账画布未使用 pointer capture，不存在该丢失路径。

---

## 6. 重复项（测试侧统一修复）

### D22［重复｜低］`src/ui/fileMenu.test.ts` 依赖宿主 locale

- 位置：`src/ui/fileMenu.test.ts:143`、`:155`（硬编码英文标签）；`src/ui/i18n.ts:19-28`（默认 `system` → `navigator.language`）。
- 证据：HEAD 全量 `vitest run` 该文件 2 例失败；`LANG=en_US.UTF-8` 下 6/6 通过。
- 结论：**与测试同事的发现重复**，应由测试侧统一修复（测试内显式 `setLanguage('en')` / mock `navigator.language`，或在 setup 里固定 locale），前端实现无需改动。此条不进入前端修复清单。

---

## 7. 复核后优先级建议

1. 先修 D1、D3、D13（键盘/搜索可达性，改动小、用户可感）。
2. 再修 D7、D11（视图与历史事务边界，涉及 store 语义，需补回归测试）。
3. 其次 D8、D14、D15（画布事件注册方式与有效宽度，统一到共享 hook/工具函数）。
4. D4、D2、D12、D16、D18、D19 可随相关模块改动顺手修。
5. D5、D6 属无障碍补强，建议排入独立任务；D9/D10/D17/D20 降为观察项（D17 先用完整应用补一次真实阈值测量）。
6. D21 撤回，无需处理；D22 转测试侧。

## 8. 复核局限

- 只有一次完整的真实浏览器测量（Chrome 157 headless）：D1 的按钮点击计数。之后本机 Chrome 的 CDP 调试端口不可用（`/usr/local/bin/google-chrome` 为托管入口，仅接受 URL 参数），D8 改用 React 运行时注册表验证，D17 的阈值测量因此不完整。
- 读屏行为（D5）、触摸拖动（D6）、WebView 内的实际滚动/缩放手感（D8）未做实机验证，相应结论均标注为“代码层成立”。
- 未审查 `src-tauri`、导出管线与 DTL/ASR 数值正确性，均不在本轮范围。

### 8.1 上一轮“未实测”条目的处理结果

| 条目 | 原状态 | 本轮处理 | 现结论 |
| --- | --- | --- | --- |
| D10 | 未实测 | 已补测（15 / 60 末端两样本 + 碰撞位移对比） | 部分成立，降级为低 |
| D19 | 未实测 | 已补测（同引用命中 + 重算宽度 55→95.48 px） | 成立 |
| D20 | 未实测 | 已补测（`fitTransformFor` 退化到 scale 0.15） | 部分成立（触发条件收窄） |
| D17 | 代码层 | 真实 Chrome 测得“无高度约束 + 顶部越界 + 不可滚动” | 部分成立（真实阈值待补） |
| D5 | 代码层 | 未补测（无读屏环境），属性缺失可静态确认 | 代码层成立，读屏行为待确认 |
| D6 | 代码层 | 未补测（无触摸设备），事件绑定可静态确认 | 代码层成立，触摸拖动待确认 |
| D8 | 代码层 | 已补测（React 把 wheel 注册为 `passive: true`） | 成立，WebView 表现待确认 |
| D14 | 代码层 | 未补测（需调整 UI 缩放并截图） | 代码层成立，挤压效果待确认 |
