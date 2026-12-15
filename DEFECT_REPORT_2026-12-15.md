# CladeForge 缺陷排查报告（2026-12-15，复核版）

- 复核对象：`ZengZichao/CladeForge`，`origin/main` = `4789c20`（已 `git fetch origin main`）
- 本工作区 HEAD：`37d9491`。`git diff --stat origin/main HEAD` 只有 `DEFECT_REPORT_2026-12-15.md` 一个文件 → **被测源码与 main 完全一致**
- 复核环境：Linux；Node v22.23.4；`LANG=zh_CN.UTF-8`（`Intl.DateTimeFormat().resolvedOptions().locale` = `zh-CN`）；Vitest 4.1.12；**无 `cargo`、无 `Rscript`**
- 复核方式：**只读**。所有证据均为本轮当前 HEAD 上重新执行的命令输出或代码路径；未修改任何源码或测试文件（`git status` 仅本报告）
- 判定口径：
  - **成立**：按给出的最小步骤在当前 HEAD 可复现，描述、影响判断与修复方向基本准确
  - **部分成立（需修正描述）**：现象存在，但原报告的事实、归因或影响有误，本轮已修正
  - **不成立**：无法复现或归因错误（本轮 0 条）

---

## 0. 复核结论（结论先行）

| 判定 | 条数 | 编号 |
|---|---|---|
| **成立** | **17** | D01–D11、D13–D17、D20 |
| **不成立** | **0** | — |
| **部分成立（需修正描述）** | **3** | D12、D18、D19 |
| 其中**重复项** | **2** | D01、D18 |

- 20 条**无一条需要删除**；D12/D18/D19 保留但按下列修正后的描述与建议执行。
- **重复项合并**：
  - D01（`fileMenu.test.ts` 中文 locale 失败）与同事的“测试套件非全绿”是**同一根因**，合并为一项，**建议由测试侧统一修复**（只改 `src/ui/fileMenu.test.ts` 的语言绑定，不要两侧各改一份）。
  - D18（`docs/verification/vitest-report.json` 声称 0 失败）是 D01 的**下游表现**，合并进 D01 的重复项说明；记录本身在“英文 locale + 有 R”的环境下是自洽的，不单独计为缺陷。
- **修正要点**：
  - D12：不再声称违反手册“NHX 注释无损往返”的承诺——实测 NHX 注释完好；真实问题只是“注释体自身含 `[`/`]` 时内容被改写”。
  - D18：跳过数差异完全由 R 环境解释（macOS 有 R → 6 跳过；本机无 R → 11 跳过），不是缺陷。
  - D19：“19 个测试文件”应为“15 个文件对源码文本断言”，其余 4 个读 CSV 夹具/文档/发布元数据属合理用途。
- 每条新增“修复建议”；本轮**未改动任何源码或测试文件**。

---

## 1. 复核环境与套件现状

### 1.1 全量测试（当前 HEAD）

```text
$ npx vitest run
Test Files  1 failed | 131 passed | 1 skipped (133)
     Tests  2 failed | 1532 passed | 11 skipped (1545)
```

与上一轮一致：唯一的失败文件是 `src/ui/fileMenu.test.ts`（中文 locale，见 D01）。

### 1.2 跳过用例的分文件计数（`--reporter=json` 实测）

```text
{"hierarchy.test.ts":2,"scriptExportR.test.ts":5,"stats.test.ts":4} total skipped= 11
```

- `scriptExportR.test.ts` 5 条：`describe.skipIf(!hasR)`，本机无 R；
- `stats.test.ts` 4 条 + `hierarchy.test.ts` 2 条：`it.skipIf(!GATE_TIMINGS)` 墙钟门。
- 跳过均为显式条件，**不是**被掩盖的失败。

### 1.3 覆盖率（排除 D01 失败文件以取得报告）

```text
$ npx vitest run --coverage --coverage.reporter=json-summary --exclude 'src/ui/fileMenu.test.ts'
     Tests  1528 passed | 11 skipped (1539)
TOTAL lines 73.1  branches 60.41
```

| 模块 | 行 % | 分支 % | 风险 |
|---|---|---|---|
| `src/io/fileService.ts` | **13.48** | **2.08** | 桌面/浏览器全部文件读写入口，几乎未测 |
| `src/io/native.ts` | 28.57 | 47.36 | Tauri IPC 与路径白名单边界 |
| `src/io/fileActions.ts` | 42.90 | 37.99 | 1643 行动作编排层，错误分支大多未测 |
| `src/io/clipboardIO.ts` | 45.45 | 30.00 | 剪贴板导入 |
| `src/model/replace.ts` | 49.45 | 35.43 | 批量改写 |
| `src/model/dtlWorker.ts` | **0** | 0 | Web Worker 入口 |
| `src/io/exportImage.ts` | 66.37 | 54.64 | PNG/TIFF/PDF 分支、canvas 上限回退 |
| `src/io/tableIO.ts` | 77.49 | **49.77** | 与 D07/D15/D16 直接相关 |

### 1.4 构建与 lint

```text
$ npm run build   → exit 0，但 dist/assets/index-DJ6UBFMu.js 957.00 kB，触发 >500 kB 警告（D17）
$ npx eslint .    → exit 0，无告警
```

---

## 2. 逐条复核

### D01【高｜**重复项**】测试套件在中文 locale 下确定性失败

**判定：成立（重复项，建议由测试侧统一修复）**

- 位置：[fileMenu.test.ts#L132](file:///workspace/CladeForge-ekd3d184/src/ui/fileMenu.test.ts#L132)、[fileMenu.test.ts#L156](file:///workspace/CladeForge-ekd3d184/src/ui/fileMenu.test.ts#L156)、[i18n.ts#L19-L26](file:///workspace/CladeForge-ekd3d184/src/ui/i18n.ts#L19-L26)
- 复核证据（本轮重跑）：

```text
$ npx vitest run src/ui/fileMenu.test.ts
 FAIL  ... > keeps the full item list (labels, order, separators)
- "Import table (CSV/TSV)…"   + "导入表格（CSV/TSV）…"
- "Export…" / "Tools" / "Sample library…" / "Operation log…"
 ❯ src/ui/fileMenu.test.ts:132:20
 FAIL  ... > the CSV/TSV import row routes to the matrix import (E-P13)
 AssertionError: expected undefined to be defined
 ❯ src/ui/fileMenu.test.ts:156:18
 Test Files  1 failed (1)
      Tests  2 failed | 4 passed (6)

$ node -e "console.log(new Intl.DateTimeFormat().resolvedOptions().locale)"; echo $LANG
zh-CN
zh_CN.UTF-8
```

- 机制：`buildFileMenuItems()` 的标签来自 `S.menu.*`，默认语言由 `systemLanguage()` 读取 `navigator.language`；测试断言里混入硬编码英文（`'Import table (CSV/TSV)…'` 等），中文环境即失败。
- **重复项说明**：与同事的“`fileMenu.test.ts` 中文 locale 失败”“测试套件非全绿”为同一发现，不再重复计为独立缺陷。建议**由测试侧统一修复**：在 `beforeAll` 显式 `setLanguage('en')`（或换成 `S.menu.importTable` 等随语言切换的常量），修复后两侧共享同一结论。
- 修复建议：测试固定语言，生产行为不变；同时给 `docs/verification/vitest-report.json` 增加 `locale` 字段（见 D18）。

### D02【中】`npm run test:coverage` 在有失败用例时不产出任何覆盖率报告

**判定：成立**

- 位置：[package.json#L25](file:///workspace/CladeForge-ekd3d184/package.json#L25)、[vite.config.ts#L104-L111](file:///workspace/CladeForge-ekd3d184/vite.config.ts#L104-L111)
- 复核证据：

```text
$ rm -rf /tmp/covtest && npx vitest run src/ui/fileMenu.test.ts \
    --coverage --coverage.reporter=json-summary --coverage.reportsDirectory=/tmp/covtest
      Tests  2 failed | 4 passed (6)
$ ls /tmp/covtest
ls: cannot access '/tmp/covtest': 没有那个文件或目录

# 正向对照
$ rm -rf /tmp/covok && npx vitest run src/io/newick.test.ts \
    --coverage --coverage.reporter=json-summary --coverage.reportsDirectory=/tmp/covok
      Tests  30 passed (30)
$ ls /tmp/covok
coverage-summary.json
```

- 结论：存在失败用例时不写任何覆盖率文件；配置里也没有阈值门，属 Vitest 的 `coverage.reportOnFailure` 默认关闭（4.1.12 已提供该选项，见 `node_modules/vitest/dist/chunks/reporters.d.DtoKVV2s.d.ts:799`）。
- 修正后描述：原报告“CI 若先跑 coverage 再看失败会误判”属推测，现改为“失败时拿不到覆盖率，无法在红构建上定位覆盖缺口”。
- 修复建议：在 `vite.config.ts` 的 `test.coverage` 增加 `reportOnFailure: true`；或把 CI 拆成 `vitest run` 与 `vitest run --coverage` 两步（后者仅在绿构建执行）。

### D03【中】Newick 无名末端占位符不走转义，`_` 被读回为空格 → 标签漂移/重名

**判定：成立**

- 位置：[newick.ts#L288-L290](file:///workspace/CladeForge-ekd3d184/src/io/newick.ts#L288-L290)（占位符直接返回，绕过 `escapeName`）、[newick.ts#L197](file:///workspace/CladeForge-ekd3d184/src/io/newick.ts#L197)（解析时 `_` → 空格）
- 复核证据：

```text
$ npx vite-node /tmp/probes/p_unnamed.ts
in labels= ["A",null,"B"]
  out= (A,unnamed_1,B)Root;
  parsed tips= ["A","unnamed 1","B"]
in labels= [null,"unnamed 1"]
  out= (unnamed_1,"unnamed 1")Root;
  parsed tips= ["unnamed 1","unnamed 1"]
in labels= ["unnamed_1",null]
  out= ("unnamed_1",unnamed_1)Root;
  parsed tips= ["unnamed_1","unnamed 1"]
```

- 修正后影响：每次导出→导入都会把占位符 `unnamed_1` 变成 `unnamed 1`；若树中已有真实的 `unnamed 1`，往返后出现两个同名末端，性状/注记表连接只能命中其一。再次导入时会有重复末端名提示（[newick.ts#L637-L653](file:///workspace/CladeForge-ekd3d184/src/io/newick.ts#L637-L653)），因此**不是完全静默**，但标签已被改写。
- 修复建议：占位符走 `escapeName`（输出 `"unnamed_1"`），或改用不含下划线的稳定名字（如 `unnamed 1` 并加引号），并在导出时对与既有标签冲突的占位名去重。

### D04【中】NEXUS 导出→导入丢失性状名（`CHARLABELS` 不被读取）

**判定：成立**

- 位置：导出 [nexus.ts#L511](file:///workspace/CladeForge-ekd3d184/src/io/nexus.ts#L511)、[nexus.ts#L550](file:///workspace/CladeForge-ekd3d184/src/io/nexus.ts#L550)；读取侧只解析 `STATELABELS` / `CHARSTATELABELS`（[nexus.ts#L877-L915](file:///workspace/CladeForge-ekd3d184/src/io/nexus.ts#L877-L915)），无 `CHARLABELS` 分支。
- 复核证据：

```text
$ npx vite-node /tmp/probes/p_nexus.ts | tail -6
ROUNDTRIP trees=1
 chars: [{"name":"性状 1","states":["terrestrial","aquatic"]}]
 issues: ["根节点分出 3 个子枝…","已从 DATA/CHARACTERS 块导入 1 个性状，3 个末端匹配成功"]
 matrix: ["性状 1"]
```

导出文件里明明有 `CHARLABELS 'life style';`，读回却成了 `性状 1`；连续性状同理（导出写 `CHARLABELS 1 <name>`，导入侧固定为默认名）。
- 影响：本软件自己的 NEXUS 导出无法无损读回；第三方用 `CHARLABELS` 的合法 NEXUS 文件性状名全部丢失。
- 修复建议：`parseNexusMatrix` 增加 `CHARLABELS` 解析，按列序绑定到性状名；缺失时才回退到 `性状 N`，并补一条往返单测。

### D05【中】NEXUS 仅含 DNA 矩阵时真实失败原因被丢弃，报错误导

**判定：成立**

- 位置：[nexus.ts#L370-L395](file:///workspace/CladeForge-ekd3d184/src/io/nexus.ts#L370-L395)（`matrix.unsupported` 未并入 `issues`）、[fileActions.ts#L934-L937](file:///workspace/CladeForge-ekd3d184/src/io/fileActions.ts#L934-L937)（只取 `parsed.issues[0]` 作为错误文案）
- 复核证据：

```text
$ npx vite-node /tmp/probes/p_nexus2.ts
parseNexusMatrix: chars= 0 unsupported= ["数据类型 DNA（序列矩阵）不可导入：本软件不做序列演化推断，请使用比对/建树工具处理序列"]
parseNexusFile issues= ["未找到可解析的 TREES 块（NEXUS 文件中没有 TREES 块（需要 BEGIN TREES; ... END; 语句））；尝试按性状矩阵导入"]

mixed: chars= 2 unsupported= 1 issues= 1
issues text= ["未找到可解析的 TREES 块（…）；尝试按性状矩阵导入"]
```

- 影响：用户看到“没有 TREES 块”，而真正原因（DNA/序列矩阵不支持）永远不会显示；混合文件同样只报“无 TREES 块”。
- 修复建议：`parseNexusFile` 把 `matrix.unsupported` 前置并入 `issues`；`fileActions` 的错误文案优先展示 `unsupported[0]`，或把全部 issues 放进可展开的导入报告。

### D06【中】NEXUS「多棵树 + 性状矩阵」时性状只挂第一棵树且不说明

**判定：成立**

- 位置：[nexus.ts#L327](file:///workspace/CladeForge-ekd3d184/src/io/nexus.ts#L327)（`const target = projects[0]`）
- 复核证据：

```text
$ npx vite-node /tmp/probes/p_nexus3.ts
trees= 2
tree0: chars=1 scoredTips=2
tree1: chars=0 scoredTips=0
issues= ["已从 DATA/CHARACTERS 块导入 1 个性状，2 个末端匹配成功"]
```

- 影响：多树文件里用户若选中第 2 棵，得到的树完全没有性状，且提示语让人以为矩阵已随文件导入。
- 修复建议：把矩阵应用到所有 `projects`（每棵树各自的末端匹配结果），或在 `issues` 中明确“矩阵只附加到第 1 棵树”。

### D07【中】CSV 导入：重复行标签被静默合并，列类型同时被翻转

**判定：成立**

- 位置：[tableIO.ts#L251-L259](file:///workspace/CladeForge-ekd3d184/src/io/tableIO.ts#L251-L259)（`columns[c-1].values.set(label, v)` 覆盖同名行）、[tableIO.ts#L339-L347](file:///workspace/CladeForge-ekd3d184/src/io/tableIO.ts#L339-L347)
- 复核证据（本轮新探针）：

```text
$ npx vite-node /tmp/probes/r_verify.ts
=== D07 duplicate row labels ===
{"name":"a","type":"continuous","states":[],"values":[["A",2],["B",2]],"assignments":null}
issues= []
```

输入 `taxon,a\nA,1\nA,2\nB,2`：A 的第一行被覆盖成 `2`；该列只剩一个观测值，于是被判为连续性状；`issues` 为空。
- 影响：标本重号/拼写重复是形态矩阵最常见的脏数据，用户会拿到一条被悄悄改成“连续”的列。
- 修复建议：在写入 `values` 前检测重复标签（`joinLabels` 已有 `duplicates` 报告），至少 push 一条“行标签重复，已保留最后一次出现”的 issue 并给出行号；更稳妥的是拒绝导入并要求用户确认。

### D08【中】NeXML 导出：带标签的内部节点丢掉支持度（无提示）

**判定：成立**

- 位置：[nexml.ts#L146](file:///workspace/CladeForge-ekd3d184/src/io/nexml.ts#L146)（`typeof n.support === 'number' && !n.label`）
- 复核证据：

```text
$ npx vite-node /tmp/probes/p_nexml.ts
SUPPORT ATTR PRESENT: false
  node "Clade X" support= undefined len= 1 children= 1
issues= []
```

- 补充：导入侧 [nexml.ts#L426-L427](file:///workspace/CladeForge-ekd3d184/src/io/nexml.ts#L426-L427) 读取 `support` 属性时并不要求节点无标签，因此导出端排除 `n.label` 纯属自设限制。
- 修复建议：去掉 `&& !n.label`（保持导出一致），或在有标签时用 `<meta property="cladeforge:support">` 携带；并补一条“带名内部节点 + support”的往返测试。

### D09【低-中】NeXML 导出写自定义连线，导入完全忽略（静默丢失）

**判定：成立**

- 位置：导出 [nexml.ts#L168-L178](file:///workspace/CladeForge-ekd3d184/src/io/nexml.ts#L168-L178)；导入 [nexml.ts#L518](file:///workspace/CladeForge-ekd3d184/src/io/nexml.ts#L518) 固定 `customEdges: []`
- 复核证据：

```text
CUSTOM EDGE PRESENT: true
parsed: nodes= 3 customEdges= 0 layers= [ 'Hypo A' ]
issues= []
```

- 影响：README 声称 NeXML 携带 “tree + characters + cladeforge: annotations”，自定义连线是唯一写得出、读不回的一类，且无 issue 提示。
- 修复建议：导入时解析 `<rootedge>` 内 `cladeforge:custom-edge` 元数据重建 `project.customEdges`；若暂不支持，至少在 `issues` 中写明“自定义连线未导入”。

### D10【低-中】NEXUS `[&R]` 三歧根树：先警告“按无根树处理”，随后又标为有根

**判定：成立**

- 位置：[newick.ts#L719-L727](file:///workspace/CladeForge-ekd3d184/src/io/newick.ts#L719-L727)（按形状推断并 push 提示）、[nexus.ts#L286-L298](file:///workspace/CladeForge-ekd3d184/src/io/nexus.ts#L286-L298)（语句级 `[&R]` 覆盖为 true，但不撤销提示）
- 复核证据：

```text
输入：BEGIN TREES; TREE t1 = [&R] (A,B,C); END;
$ npx vite-node /tmp/probes/r_verify2.ts
=== D10: [&R] trifurcating root in NEXUS ===
rooted = true
issues = ["根节点分出 3 个子枝（三歧根 = 无根树的常见写法），已按无根树（[&U]）处理；如需有根分析请显式指定外群重新定根"]
```

- 影响：自相矛盾的诊断会让用户误以为树被当成无根树处理。
- 修复建议：解析语句级标记时清除同一条树的形状推断提示；或让形状推断只决定 `rooted` 默认值，显式标记存在时不再产生该提示。

### D11【低】NEXUS `TRANSLATE` 中的下划线不转空格，与内联名不一致

**判定：成立**

- 位置：[nexus.ts#L300-L304](file:///workspace/CladeForge-ekd3d184/src/io/nexus.ts#L300-L304)（`node.label = translate.get(...)`，未做 `_`→空格规范化）
- 复核证据：

```text
$ npx vite-node /tmp/probes/r_verify3.ts
inline tips = ["Homo sapiens","Pan"]
translate tips = ["Homo_sapiens","Pan"]
```

- 影响：同一文件两种写法得到不同标签；CSV 行名经过 `normalizeLabelKey`（下划线转空格）后与 TRANSLATE 路径的标签对不上，导致连接失败。
- 修复建议：在 `translate` 路径复用 Newick 的 `_`→空格规则（或保留 `raw` 并在比较键统一规范化），并补一条双路径一致性测试。

### D12【低】Newick 注释中的嵌套方括号在导出时被剥除

**判定：部分成立（需修正描述）**

- 位置：[newick.ts#L994-L999](file:///workspace/CladeForge-ekd3d184/src/io/newick.ts#L994-L999)（`c.replace(/[[\]]/g, '')`）
- 复核证据：

```text
$ npx vite-node /tmp/probes/r_verify.ts
in = (A[a[b]c]:1,B:2);
out= (A:1[abc],B:2);
tipA comments= ["a[b]c"]

$ ... /tmp/probes/r_verify2.ts
(D12b) in = (A[&&NHX:S=human]:1,B:2);
       out= (A:1[&&NHX:S=human],B:2);
```

- **修正**：注释内容 `a[b]c` → `abc` 的现象成立；但手册“NHX 注释无损往返”**并未被违反**——实测 NHX/FigTree 常见注释（不含方括号）原样往返。剥括号是为避免写出不平衡注释的刻意取舍。
- 修正后影响：仅影响注释体自身含 `[`/`]` 的罕见情况，内容被改写且无提示。
- 修复建议：在手册“Newick 注释”一节标注该限制；或在导出时检测注释含括号并写入 `issues`/提示。不建议简单保留括号（会破坏后续解析）。

### D13【低】显式 `[&R]` 在二叉根上不写回，与手册不符

**判定：成立（文档/实现不一致，描述微调）**

- 位置：[newick.ts#L1017-L1018](file:///workspace/CladeForge-ekd3d184/src/io/newick.ts#L1017-L1018)（`needsR` 仅当根有 ≥3 个子枝）；手册 [MANUAL_ZH.md#L691](file:///workspace/CladeForge-ekd3d184/docs/MANUAL_ZH.md#L691)
- 复核证据：

```text
$ npx vite-node /tmp/probes/r_verify.ts
=== D13 [&R] on bifurcating root ===
rooted= true
out(default)= (A,B);
out(marker)= (A,B);

$ ... /tmp/probes/r_verify2.ts
=== D13: NEXUS export of bifurcating [&R] tree ===
rooted = true
  TREE tree1 = [&R] (1,2);
```

- 修正后描述：并非数据丢失——项目内 `rooted=true` 保留，**NEXUS 导出仍写 `[&R]`**，只有 Newick 导出故意不写（`newick.ts` 头注释明确“deliberately never `[&R]`”，因为二叉根默认即有根）。缺陷落在“手册承诺过宽”。
- 影响：按 Newick 往返会丢掉显式 `[&R]`；语义不变，但依赖该标记的第三方流程会少一条声明。
- 修复建议：优先改手册（说明 Newick 只写 `[&U]`、有根性由拓扑表达）；若产品要求逐字往返，则在 `rootedMarker` 且根为二叉但 `rooted===true` 时也写 `[&R]`。

### D14【低】矩阵型 NEXUS 导入在“零匹配”时仍先把性状写入当前文档

**判定：成立（代码确认）**

- 位置：[fileActions.ts#L952-L958](file:///workspace/CladeForge-ekd3d184/src/io/fileActions.ts#L952-L958)

```text
952  st.apply((d) => {
953    added = matrix.characters.length;
954    d.characters = [...d.characters, ...matrix.characters];
955    const join = applyMatrixToProject(d, matrix);
956    matched = join.matched;
...
959  if (matched > 0) { ... } else { reportError(...) }
```

- 补充证据：[store.ts#L1086-L1088](file:///workspace/CladeForge-ekd3d184/src/model/store.ts#L1086-L1088) 的 `apply` 会 `pushSnapshot`，因此该变更**可用一次撤销回退**；但错误提示不会告知文档已被改动。
- 修正后影响：导入失败却留下无数据的空性状列，用户需自行发现并撤销。
- 修复建议：先做 `joinLabels`/匹配检查，`matched === 0` 时不提交 `st.apply`；或在失败分支内回滚（不写 `characters`）。

### D15【低】表格数值中的千分位逗号被当作小数点，量级静默改变

**判定：成立**

- 位置：[tableIO.ts#L270](file:///workspace/CladeForge-ekd3d184/src/io/tableIO.ts#L270)（`Number(v.replace(/,/g, '.'))`）
- 复核证据：

```text
$ npx vite-node /tmp/probes/r_verify.ts
=== D15 thousand separator ===
{"name":"length","type":"continuous","values":[["A",1.234],["B",2.5]]}
issues= []

输入（分号分隔）：taxon;length / A;1,234 / B;2,5
```

- 影响：英文区域习惯的 `1,234`（1234）被读成 `1.234`，数值缩小 1000 倍且无提示。
- 修复建议：当值匹配 `^\d{1,3}(,\d{3})+$` 时按千分位解析并给出“已按千分位理解”的 issue；同时保留欧陆小数逗号路径（如 `2,5` → 2.5），两者冲突时提示歧义而不是猜。

### D16【低】稀疏矩阵往返整列丢失，且“零观测”提示文案不实

**判定：成立**

- 位置：[tableIO.ts#L315-L323](file:///workspace/CladeForge-ekd3d184/src/io/tableIO.ts#L315-L323)、[exportMatrixCsv#L501-L524](file:///workspace/CladeForge-ekd3d184/src/io/tableIO.ts#L501-L524)
- 复核证据：

```text
$ npx vite-node /tmp/probes/p_csv.ts
matrix all missing column
  -> {"chars":[{"n":"b","t":"continuous","s":[]}],
      "issues":["列「a」只观测到一个状态，已跳过（单一状态无信息）"]}
csv roundtrip
  -> {"names":[],"states":[],
      "issues":["列「trait, with comma」只观测到一个状态，已跳过（单一状态无信息）"],
      "header":["taxon","trait, with comma"],"rows":[["Alpha","blue, dark"],["Beta",""],["Gamma",""]]}
```

- 影响：全空列实际是**零**观测却报“一个状态”；只有 1 个末端有状态的离散列经 `exportMatrixCsv` 再导入会被整列丢弃，用户无预期。
- 修复建议：文案区分“零观测（整列为空）”与“单观测”；导出时检测“重新导入必被丢弃”的列并提前提示（或拒绝导出）。

### D17【低】生产构建主 chunk 957 kB，与配置注释宣称的目标相反

**判定：成立**

- 位置：[vite.config.ts#L56-L88](file:///workspace/CladeForge-ekd3d184/vite.config.ts#L56-L88)（注释 `brings the bundle under the size warning honestly`）
- 复核证据：

```text
$ npm run build
dist/assets/index-DJ6UBFMu.js  957.00 kB │ gzip: 325.19 kB
(!) Some chunks are larger than 500 kB after minification.
[INEFFECTIVE_DYNAMIC_IMPORT] src/ui/strings.ts / src/ui/toast.ts / src/io/native.ts /
  src/io/clipboardIO.ts / src/ui/busy.ts / src/io/fileActions.ts
  ... dynamic import will not move module into another chunk.   （共 6 条）
✓ built in 1.24s
```

- 影响：拆包目标未达成，且 6 处动态 `import()` 实际无效；注释与实际相反，易误导后续优化。
- 修复建议：为应用自身的大模块（如 `src/model`、`src/io` 的重依赖）设置独立 `manualChunks`；清理或改回静态导入以消除 `INEFFECTIVE_DYNAMIC_IMPORT`；若决定接受 957 kB，则删除“低于警告线”的注释并显式设置 `chunkSizeWarningLimit`（附理由）。

### D18【低｜**重复项**】仓库内验证记录与本环境实测不一致

**判定：部分成立（需修正描述）；重复项，并入 D01**

- 文件：[docs/verification/vitest-report.json#L9-L12](file:///workspace/CladeForge-ekd3d184/docs/verification/vitest-report.json#L9-L12)
- 复核证据：

```json
"runtime": { "node": "v20.20.2", "platform": "darwin 27.2.0 arm64",
             "r": "4.6.2 (ape 5.8.1; R-dependent export tests ran)" },
"totals": { "tests": 1545, "passed": 1539, "failed": 0, "skipped": 6 }
```

```text
本机：Tests 2 failed | 1532 passed | 11 skipped (1545)
跳过分布：scriptExportR 5 + stats 4 + hierarchy 2 = 11
```

- **修正**：1545 = 1539 + 6 在“英文 locale + 有 R”环境下完全自洽；本机跳过 11 条全部由“无 R（+5）”解释，**不构成缺陷**。真正的问题是记录没有写 `locale`，因此 `failed: 0` 只在英文环境成立，属 D01 的下游表现。
- 合并建议：删除“与本环境实测不一致”这一独立缺陷表述；在 D01 的修复中一并给该记录增加 `locale` 字段。**由测试侧统一修复**，避免与同事重复。

### D19【低】测试质量：以“源码字符串”代替行为断言

**判定：部分成立（需修正描述）**

- 复核证据：

```text
$ grep -rln "readFileSync" src --include=*.test.ts | wc -l
19
$ grep -rn "toContain\|toMatch" src/ui --include=*.test.ts | wc -l
371
```

- **修正**：19 个文件中，**15 个**对源码文本断言（`store`、`layoutFixes`、`colourFieldsUndo`、`stringUsage`、`guiReportContracts`、`emptyDocLayout`、`narrowRegression`、`designTokenGuard`、`copyQuality`、`localeFreeze`、`a11ySource`、`sourceContracts`、`treeCanvasWheel`、`marqueeContract`、`reconPanePerf`）；另外 `statsFritz` 读 CSV 夹具、`markdown` 读 `docs/*.md`、`shortcutReference` 读 `MANUAL_EN.md`、`versionConsistency` 读发布元数据，属**合理用途**，不应计入。
- 影响（保留）：这类“实现快照”在等价重构时误报，在产品真坏（元素被隐藏、样式被覆盖、逻辑走错分支）时不报。
- 修复建议：只保留少量“禁止回退”守卫（设计令牌、locale 硬编码扫描），其余改为纯函数/渲染断言；`versionConsistency` 保留。

### D20【低】`APP_VERSION` 兜底值滞后于发布版本

**判定：成立**

- 位置：[types.ts#L847-L848](file:///workspace/CladeForge-ekd3d184/src/model/types.ts#L847-L848)
- 复核证据：

```text
$ node -p "require('./package.json').version"
0.4.0
$ sed -n '847,848p' src/model/types.ts
export const APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__ ? __APP_VERSION__ : '0.3.1';
```

- 影响：未注入 `__APP_VERSION__` 的环境（部分测试配置、非 Vite 构建）会把 `0.3.1` 写进项目文件 `/` 分析结果版本戳。
- 修复建议：兜底值改为从 `package.json` 读取（Vite 已用 `define` 注入），或未注入时抛错/不写版本字段，避免输出假版本。

---

## 3. 重复项与合并处理

| 编号 | 重复对象 | 建议归属 |
|---|---|---|
| D01 | 同事的“`fileMenu.test.ts` 中文 locale 失败”“测试套件非全绿” | **测试侧统一修复**：`src/ui/fileMenu.test.ts` 固定语言（`setLanguage('en')`）或改用 `S.menu.*`；一处修复即可 |
| D18 | D01 的下游（验证记录 `0 failed` 不可跨 locale 复现） | 随 D01 一并处理：记录增加 `locale` 字段，或仅记录“英文 locale”结论 |

合并后：**独立缺陷 18 条**（D02–D17、D19、D20），另 2 条（D01/D18）由测试侧统一跟踪。

---

## 4. 复核未覆盖项（环境限制）

| 项目 | 状态 |
|---|---|
| `cargo test` / Tauri 桌面壳 | **未执行**：环境无 Rust 工具链（`cargo: command not found`），未自行安装 |
| R 交叉校验（`scriptExportR` 5 条） | **未执行**：无 `Rscript`，5 条用例按 `skipIf(!hasR)` 跳过 |
| 文件选择器/下载、拖放、真实 PNG/TIFF/PDF 像素输出 | 未覆盖：无头环境无真实文件系统对话框 |
| 本轮 UI 冒烟 | 未重跑（上一轮结果：首页 0 console error、样本树 7 节点/4 末端、⌘K 命令面板可用；本轮构建产物与源码未变） |

---

## 5. 复现材料

探针均位于 `/tmp/probes/`（不在仓库内），运行方式：

```bash
cd /workspace/CladeForge-ekd3d184
npx vite-node /tmp/probes/<name>.ts
```

| 文件 | 覆盖 |
|---|---|
| `p_unnamed.ts` | D03 占位符漂移/重名 |
| `p_nexus.ts` / `p_nexus2.ts` / `p_nexus3.ts` | D04/D05/D06/D10/D11 与 NEXUS 往返 |
| `p_csv.ts` | D16 及 CSV 分隔符/引号/稀疏列 |
| `p_nexml.ts` | D08/D09 NeXML 往返（脚本内注入 jsdom 的 DOMParser） |
| `p_export.ts` / `p_project.ts` / `p_inf.ts` / `p_newick.ts` | 导出与项目文件迁移等既有覆盖 |
| **`r_verify.ts`** | 本轮新增：D07 重复行值、D12 嵌套括号、D13 Newick 标记、D15 千分位 |
| **`r_verify2.ts`** | 本轮新增：D10 NEXUS 三歧根、D12b NHX 对照、D13 NEXUS 写回 |
| **`r_verify3.ts`** | 本轮新增：D11 内联名 vs TRANSLATE 对照 |

本轮全部结论来自上述命令输出与代码路径；**未修改任何源码或测试文件**。
