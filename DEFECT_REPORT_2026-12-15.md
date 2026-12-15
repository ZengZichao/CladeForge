# CladeForge 缺陷排查报告

- 仓库：`ZengZichao/CladeForge`，分支 `main`，HEAD `4789c20`（Merge PR #88），`package.json` 版本 0.4.0
- 排查日期：2026-12-15
- 排查范围：测试套件、`src/io`（Newick/NEXUS/NeXML/CSV、项目文件与迁移、导出）、`src/model` 核心算法、桌面/浏览器文件层、Web 开发版冒烟、文档一致性
- 工作方式：**只读排查，未修改任何源码**。所有探针脚本与截图位于 `/tmp/probes/`（不在仓库内），仓库工作区 `git status` 干净。

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| Vitest 全量 | **1545 个用例：1532 通过、2 失败、11 跳过**（133 个测试文件，1 个文件失败） |
| 失败位置 | [fileMenu.test.ts](file:///workspace/CladeForge-ekd3d184/src/ui/fileMenu.test.ts#L124-L160) 两条用例，根因是**断言硬编码英文标签 + 默认语言跟随系统 locale**，中文环境必失败 |
| 跳过用例 | 11 条（5 条依赖 Rscript、6 条 `CLADEFORGE_TIMING_GATE` 墙钟门），均已文档化，属环境限制 |
| 覆盖率 | 全量 73.1% 行 / 60.41% 分支；`fileService.ts` 13.5% / 2.08% 分支、`native.ts` 28.6%、`fileActions.ts` 42.9%、`dtlWorker.ts` 0% |
| `npm run build` | 通过（tsc + vite），但主 chunk 957 kB 触发 >500 kB 警告，与 `vite.config.ts` 注释宣称的目标相反 |
| `npx eslint .` | 通过，无告警 |
| 生产构建 + dev server 冒烟 | 首页 0 console error，样本树可渲染（7 节点 / 4 末端），⌘K 命令面板可用 |
| 已确认缺陷 | **20 条**（高 1、中 8、低 11），其中 14 条有可复现运行证据，6 条为代码路径确认 |

---

## 1. 测试套件现状

### 1.1 运行方式与结果

```text
$ npx vitest run --reporter=json --outputFile=/tmp/vitest-full.json
Test Files  1 failed | 131 passed | 1 skipped (133)
     Tests  2 failed | 1532 passed | 11 skipped (1545)
```

失败用例（完整差异见 §2 D01）：

```text
FAIL src/ui/fileMenu.test.ts > buildFileMenuItems > keeps the full item list (labels, order, separators)
AssertionError: expected [ '新建标签页', '打开…', … ] to deeply equal [ … ]
- "Import table (CSV/TSV)…"     + "导入表格（CSV/TSV）…"
- "Export…"                     + "导出…"
- "Tools"/"Sample library…"/…   + "工具"/"示例库…"/"操作日志…"

FAIL src/ui/fileMenu.test.ts > buildFileMenuItems > the CSV/TSV import row routes to the matrix import (E-P13)
AssertionError: expected undefined to be defined
```

`src/versionConsistency.test.ts` 等其余 131 个文件全绿；`npm run lint` 全绿。

### 1.2 被跳过的 11 条用例

| 文件 | 条数 | 跳过原因 |
|---|---|---|
| `src/io/scriptExportR.test.ts` | 5 | `describe.skipIf(!hasR)`，无 `Rscript` |
| `src/model/stats.test.ts` | 4 | `it.skipIf(!GATE_TIMINGS)`，需 `CLADEFORGE_TIMING_GATE=1` |
| `src/layout/hierarchy.test.ts` | 2 | 同上（墙钟门） |

结论：跳过都是显式、可解释的，**不是**被掩盖的失败。但注意 §1.5：跳过数量与仓库内验证记录不一致（记录声称 6 条跳过、0 失败）。

### 1.3 被弱化的断言（按类型）

| 类型 | 证据 | 说明 |
|---|---|---|
| 对源码文本断言，不验证行为 | 19 个测试文件用 `readFileSync` 读 `.tsx/.css/.ts` 后做字符串匹配，`src/ui` 下 `toContain/toMatch` 共 371 处。例：[layoutFixes.test.ts](file:///workspace/CladeForge-ekd3d184/src/ui/layoutFixes.test.ts#L21-L47) 断言 `view` 里出现 `'className="recon-empty-note"'`、`S.recon.newReconView` 等；[sourceContracts.test.ts](file:///workspace/CladeForge-ekd3d184/src/ui/sourceContracts.test.ts#L1-L40) | 组件行为坏掉、CSS 规则被覆盖、甚至元素被 `display:none` 都不会失败；反之任何重命名都会误报。这类测试是“实现快照”，不是行为契约 |
| `toBeTruthy()` / `toBeDefined()` 只证明“非空” | 59 处 `toBeTruthy`、56 处 `toBeDefined`，如 [dtl.test.ts:280](file:///workspace/CladeForge-ekd3d184/src/model/dtl.test.ts#L280) `expect(r.error).toBeTruthy()`、[sampleRecon.test.ts:30](file:///workspace/CladeForge-ekd3d184/src/model/sampleRecon.test.ts#L30) `expect(reconDescriptor()).toBeTruthy()` | 能失败，但不锁定具体值；多数属于结构自检，可接受，但数量偏多 |
| 条件式断言 | `src/**/*.test.ts` 内共 89 处 `if (...) {` 包裹的断言块 | 部分用例在“数据没造出来”时静默不检查（未逐条判定为缺陷，仅提示风险） |
| 依赖环境语言 | `fileMenu.test.ts:143,155` 写死英文标签 | 见 D01 |

**更正一处常见误判**：本仓库大量 `*Review.test.ts` 并**不是**“自实现逻辑后自证”。抽查 `asrReview`、`parsimonyReview`、`statsReview`、`treeOpsReview`、`nexusReview`、`tableReview`、`exportReview`、`pdfExportReview` 均直接 `import` 生产模块并断言具体数值/不变量，属强校验。

### 1.4 覆盖明显薄弱的模块

覆盖率采集命令（见 D02：有失败用例时 Vitest 不产出报告，故先排除失败文件）：

```text
$ npx vitest run --coverage --coverage.reporter=json-summary --exclude 'src/ui/fileMenu.test.ts'
总行覆盖 73.1% / 分支 60.41%
```

| 模块 | 行 | 分支 | 风险 |
|---|---|---|---|
| [fileService.ts](file:///workspace/CladeForge-ekd3d184/src/io/fileService.ts) | **13.48%** | **2.08%** | 桌面/浏览器全部文件读写入口（保存、打开、编码回退、大小限制），几乎未测 |
| [native.ts](file:///workspace/CladeForge-ekd3d184/src/io/native.ts) | 28.57% | 47.36% | Tauri IPC 与路径白名单边界 |
| [fileActions.ts](file:///workspace/CladeForge-ekd3d184/src/io/fileActions.ts) | 42.90% | 37.99% | 1643 行的动作编排层：保存/回退/导出/多标签，错误分支大多未测 |
| [clipboardIO.ts](file:///workspace/CladeForge-ekd3d184/src/io/clipboardIO.ts) | 45.45% | 30.00% | 剪贴板导入 |
| [replace.ts](file:///workspace/CladeForge-ekd3d184/src/model/replace.ts) | 49.45% | 35.43% | 查找替换的批量改写 |
| [dtlWorker.ts](file:///workspace/CladeForge-ekd3d184/src/model/dtlWorker.ts) | **0%** | 0% | Web Worker 入口（`dtlAsync.test.ts` 只测了主线程封装） |
| [exportImage.ts](file:///workspace/CladeForge-ekd3d184/src/io/exportImage.ts) | 66.37% | 54.64% | PNG/TIFF/PDF 分支、canvas 上限回退 |
| [tableIO.ts](file:///workspace/CladeForge-ekd3d184/src/io/tableIO.ts) | 77.49% | **49.77%** | CSV 解析的引号/换行/脏数据分支（与本报告 D07/D15/D16 直接相关） |
| [stats.ts](file:///workspace/CladeForge-ekd3d184/src/model/stats.ts) | 81.95% | 62.36% | 统计量未定义分支（单状态、全缺失） |

---

## 2. 缺陷清单

> 级别定义：高＝阻断团队/发布流程或不可逆数据错误；中＝静默数据丢失或误导性诊断，用户可感知；低＝边界不一致、文档与实现不符、体验瑕疵。
> “确认”列：**运行确认**＝有实际输出证据；**代码确认**＝读通代码路径但未构造运行用例。

### D01【高】测试套件在中文 locale 环境下确定性失败

- 模块/文件：[fileMenu.test.ts:124-160](file:///workspace/CladeForge-ekd3d184/src/ui/fileMenu.test.ts#L124-L160)、[i18n.ts:19-28](file:///workspace/CladeForge-ekd3d184/src/ui/i18n.ts#L19-L28)
- 复现：
  1. `LANG=zh_CN.UTF-8 npx vitest run src/ui/fileMenu.test.ts`
  2. 或直接 `npx vitest run`（本机 `navigator.language === 'zh-CN'`）
- 预期：测试与运行环境语言无关；默认语言为中文时也应通过。
- 实际：2 条用例失败。测试期望列表里混用 `S.menu.*`（随语言切换）与硬编码英文 `'Import table (CSV/TSV)…'`、`'Export…'`、`'Tools'`、`'Sample library…'`、`'Operation log…'`；默认语言由 `navigator.language` 决定（`i18n.ts` 的 `systemLanguage()`，无存储偏好时走 `'system'`），中文环境解析为 zh，标签变成中文。
- 证据：见 §1.1 的 diff；`node -e "print(navigator.language)"` → `zh-CN`。
- 影响：中文开发机、中文 CI runner 上测试永远红；`docs/verification/vitest-report.json` 的“0 failed”只在英文 locale 成立。
- 确认：**运行确认**

### D02【中】`npm run test:coverage` 在有失败用例时不产出任何报告

- 模块/文件：[package.json:24](file:///workspace/CladeForge-ekd3d184/package.json#L24)（`test:coverage`）、[vite.config.ts:104-111](file:///workspace/CladeForge-ekd3d184/vite.config.ts#L104-L111)
- 复现：
  1. `rm -rf coverage && npx vitest run --coverage --coverage.reporter=json-summary`（D01 未排除）
  2. `ls coverage` → 目录不存在；stdout 只有 “Coverage enabled with v8”，没有覆盖率表格
  3. 追加 `--exclude 'src/ui/fileMenu.test.ts'` 后 `coverage/coverage-summary.json` 正常生成
- 预期：测试失败时仍应输出覆盖率（或至少产出报告供定位）。
- 实际：只要存在失败用例，进程 exit 1 且不写任何覆盖率文件。
- 证据：三次运行的 stdout 与 `ls coverage` 结果（`/tmp/cov.log`、`/tmp/cov2.log`）；配置本身未设 `coverage.enabled:false`，也无阈值门。
- 影响：恰恰在需要覆盖率的场景（红）拿不到数据；CI 若是“先跑 coverage 再看失败”会误判成“没有覆盖率数据”。
- 确认：**运行确认**（机制属 Vitest 4.1 + v8 provider 行为，未在本仓库改正）

### D03【中】Newick 导出：无名末端的占位符不走转义，且下划线被读回为空格 → 标签漂移/重名

- 模块/文件：[newick.ts:284-291](file:///workspace/CladeForge-ekd3d184/src/io/newick.ts#L284-L291)（占位符直接返回，绕过 `escapeName`）、[newick.ts:195-200](file:///workspace/CladeForge-ekd3d184/src/io/newick.ts#L195-L200)（解析时 `_` → 空格）
- 复现（`/tmp/probes/p_unnamed.ts`）：
  ```text
  输入标签 ["A", null, "B"]      → 导出 (A,unnamed_1,B)Root;  → 再解析 ["A","unnamed 1","B"]
  输入标签 [null, "unnamed 1"]    → 导出 (unnamed_1,"unnamed 1")Root; → 再解析 ["unnamed 1","unnamed 1"]
  输入标签 ["unnamed_1", null]    → 导出 ("unnamed_1",unnamed_1)Root; → 再解析 ["unnamed_1","unnamed 1"]
  ```
- 预期：占位名要么被引号包裹（`"unnamed_1"`）从而原样往返，要么使用不含下划线的稳定名字。
- 实际：占位符裸写；`_` 被 Newick 约定解释为空格，导致 (a) 每次“导出→导入”都把 `unnamed_1` 变成 `unnamed 1`；(b) 若树上已有真实末端叫 `unnamed 1`，往返后出现两个同名末端，性状表/注记表连接只能命中其中一个（Newick 层自己的重复名检查要到再次导入时才报警，且已无法区分谁是原始数据）。
- 证据：上述三次运行的输出。
- 确认：**运行确认**

### D04【中】NEXUS 导出→导入丢失性状名（CHARLABELS 不被读取）

- 模块/文件：导出侧 [nexus.ts:511](file:///workspace/CladeForge-ekd3d184/src/io/nexus.ts#L511)、[nexus.ts:550](file:///workspace/CladeForge-ekd3d184/src/io/nexus.ts#L550)；读取侧只解析 `STATELABELS` / `CHARSTATELABELS`（[nexus.ts:876-915](file:///workspace/CladeForge-ekd3d184/src/io/nexus.ts#L876-L915)），没有 `CHARLABELS` 分支。
- 复现：把带性状的项目用「导出 NEXUS（含性状矩阵）」导出，再导入同一文件；或直接 `parseNexusMatrix()` 读 `CHARLABELS 'body size';`。
- 预期：读回性状名 `body size`。
- 实际：名称变成默认的 `性状 1`（英文环境 `Character 1`）。连续性状同理（导入侧固定 `连续性状 N`）。
- 证据：
  ```text
  CHARLABELS: name= "性状 1" states= ["small","large"]
  ```
  完整往返：导出 `CHARLABELS 'life style';` → 导入 `name: "性状 1"`，状态标签与单元格保持正确。
- 影响：本软件自己的 NEXUS 导出无法无损读回；第三方用 `CHARLABELS`（合法 NEXUS）的文件性状名全部丢失，用户只能看到“性状 1/2/3”。
- 确认：**运行确认**

### D05【中】NEXUS 仅含 DNA 矩阵时，真正的失败原因被丢弃，报错误导

- 模块/文件：[nexus.ts:370-395](file:///workspace/CladeForge-ekd3d184/src/io/nexus.ts#L370-L395)（`parseNexusFile` 收集了 `matrix` 却没有把 `matrix.issues` / `matrix.unsupported` 并入返回值）、[fileActions.ts:925-937](file:///workspace/CladeForge-ekd3d184/src/io/fileActions.ts#L925-L937)（只取 `parsed.issues[0]` 作为错误文案）。
- 复现：导入仅含 `DATATYPE=DNA` 的 `.nex`。
- 预期：提示“DNA/序列矩阵不支持导入”（`unsupported` 里已有该文案）。
- 实际：报 `未找到可解析的 TREES 块…；尝试按性状矩阵导入`，而 `unsupported` 中的真正原因永远不会显示。混合文件（一个 STANDARD 块 + 一个 DNA 块）同样只显示“无 TREES 块”。
- 证据：
  ```text
  parseNexusMatrix: unsupported= ["数据类型 DNA（序列矩阵）不可导入…"]
  parseNexusFile:  issues= ["未找到可解析的 TREES 块（…）；尝试按性状矩阵导入"]
  mixed: chars=2 unsupported=1 → issues 仅 1 条且仍是“无 TREES 块”
  ```
- 确认：**运行确认**

### D06【中】NEXUS「多棵树 + 性状矩阵」时，性状只挂到第一棵树且不说明

- 模块/文件：[nexus.ts:323-338](file:///workspace/CladeForge-ekd3d184/src/io/nexus.ts#L323-L338)（`const target = projects[0]`）
- 复现：`/tmp/probes/p_nexus3.ts`：文件含 `TREE t1`、`TREE t2` 和 1 个性状列。
- 预期：多树导入时每棵树都带同一性状矩阵，或在提示中明确“矩阵只附加到第 1 棵树”。
- 实际：
  ```text
  trees= 2
  tree0: chars=1 scoredTips=2
  tree1: chars=0 scoredTips=0
  issues= ["已从 DATA/CHARACTERS 块导入 1 个性状，2 个末端匹配成功"]
  ```
  若用户在多树对话框里选了第 2 棵，得到的是完全没有性状的树。
- 确认：**运行确认**

### D07【中】CSV 导入：重复的行标签被静默合并，列类型同时被翻转

- 模块/文件：[tableIO.ts:251-259](file:///workspace/CladeForge-ekd3d184/src/io/tableIO.ts#L251-L259)（`columns[c-1].values.set(label, v)` 覆盖同名行）、[tableIO.ts:339-347](file:///workspace/CladeForge-ekd3d184/src/io/tableIO.ts#L339-L347)
- 复现：`taxon,a\nA,1\nA,2\nB,2` → `importMatrixTable()`。
- 预期：报“行标签重复”并拒绝/要求确认（与 NEXUS 重名末端同样处理）。
- 实际：A 的第一行被覆盖成 `2`；该列只剩一个观测值 → 被判为**连续性状**，`__values = {A:2, B:2}`，`issues` 为空。既没有任何重复标签提示，也没有“整列从离散变成连续”的提示。
- 证据：`matrix duplicate row labels -> {"states":[],"issues":[]}`（states 为空即已变连续；性状值被静默改写）。
- 影响：形态学数据里同名行（标本重号、拼写重复）是最常见的脏数据，用户会拿到一条被悄悄改成“连续”的列。
- 确认：**运行确认**

### D08【中】NeXML 导出：带标签的内部节点丢掉支持度（无任何提示）

- 模块/文件：[nexml.ts:146](file:///workspace/CladeForge-ekd3d184/src/io/nexml.ts#L146) `supportAttr = typeof n.support === 'number' && !n.label ? … : ''`
- 复现（`/tmp/probes/p_nexml.ts`，用 jsdom 提供 `DOMParser`）：内部节点 `label:"Clade X", support:0.95` → `serializeNexml()` → `parseNexml()`。
- 预期：支持度以 `support=` 或无标签节点形式保留（Newick 路径用 `[&support=…]` 做到了）。
- 实际：导出的 XML 中 `SUPPORT ATTR PRESENT: false`；读回 `node "Clade X" support= undefined`，`issues=[]`。带名称的分支支持度在 NeXML 这一路被静默删除。
- 确认：**运行确认**

### D09【低-中】NeXML 导出写了自定义连线，导入却完全忽略（静默丢失）

- 模块/文件：导出 [nexml.ts:168-178](file:///workspace/CladeForge-ekd3d184/src/io/nexml.ts#L168-L178)（`rootedge` + `cladeforge:custom-edge`）；导入 [nexml.ts:491-528](file:///workspace/CladeForge-ekd3d184/src/io/nexml.ts#L491-L528) 固定 `customEdges: []`，无读取、无 issue。
- 复现：同上探针：项目含 1 条 customEdge → 导出含 `cladeforge:custom-edge` → 导入 `customEdges= 0`，`issues= []`。
- 预期：要么读回，要么在导入提示中写“NeXML 的自定义连线未导入”。
- 实际：静默丢失。README 声称 NeXML 导入/导出携带 “tree + characters + cladeforge: annotations”，语义注记里的自定义连线是唯一不被读回的一类。
- 确认：**运行确认**

### D10【低-中】NEXUS `[&R]` 三歧根树：先警告“按无根树处理”，随后又标为有根

- 模块/文件：[newick.ts:719-727](file:///workspace/CladeForge-ekd3d184/src/io/newick.ts#L719-L727) 先按形状推断 `rooted=false` 并 push 提示；[nexus.ts:286-298](file:///workspace/CladeForge-ekd3d184/src/io/nexus.ts#L286-L298) 再用语句级 `[&R]` 覆盖为 `true`，但**不撤销**已发出的提示。
- 复现：`BEGIN TREES; TREE t1 = [&R] (A,B,C); END;`
- 预期：既然文件显式声明有根，就不应出现“已按无根树处理”的提示。
- 实际：`tree0: (A,B,C){r=true}` 同时 `issues` 含“根节点分出 3 个子枝…已按无根树（[&U]）处理”。MrBayes 前缀形式 `1234.5 [&R] (…)` 同样中招。
- 证据：`/tmp/probes/p_nexus.ts` 的 `rooted marker` / `mrbayes prefix` 两段输出。
- 影响：用户被自相矛盾的诊断误导去“重新定根”。
- 确认：**运行确认**

### D11【低】NEXUS `TRANSLATE` 中的下划线不转空格，与内联名不一致

- 模块/文件：[nexus.ts:300-307](file:///workspace/CladeForge-ekd3d184/src/io/nexus.ts#L300-L307)（translate 直接赋值，未做任何规范化）
- 复现：`TRANSLATE 1 Homo_sapiens, 2 Pan; TREE t = (1,2);`
- 预期：与 Newick 内联名一致，`Homo_sapiens` → `Homo sapiens`（或至少两路一致）。
- 实际：translate 路径得到 `"Homo_sapiens"`；同一文件若把名字内联写成 `(Homo_sapiens,Pan)` 则得到 `"Homo sapiens"`。带 `_` 的 CSV 表头/行名会因这条差异而连接失败（`normalizeLabelKey` 会把 CSV 侧转成空格）。
- 证据：`translate underscore → ("Homo_sapiens","Pan")`。
- 确认：**运行确认**

### D12【低】Newick 注释中的嵌套方括号在导出时被剥除

- 模块/文件：[newick.ts:994-999](file:///workspace/CladeForge-ekd3d184/src/io/newick.ts#L994-L999) `c.replace(/[[\]]/g, '')`
- 复现：`(A[a[b]c]:1,B:2);` → 导出 `(A:1[abc],B:2);`
- 预期：手册承诺“NHX 注释无损往返”。
- 实际：注释内容从 `a[b]c` 变成 `abc`。剥括号是为了防止写出不平衡括号（合理动机），但结果是**内容被改写且无提示**。
- 确认：**运行确认**

### D13【低】显式 `[&R]` 在二叉根上不写回，与手册不符

- 模块/文件：[newick.ts:1014-1018](file:///workspace/CladeForge-ekd3d184/src/io/newick.ts#L1014-L1018)（`needsR` 仅当根有 ≥3 个子枝）
- 复现：`[&R](A,B);` → `serializeNewick(p,{rootedMarker:true})` → `(A,B);`
- 预期：[MANUAL_ZH.md:691](file:///workspace/CladeForge-ekd3d184/docs/MANUAL_ZH.md#L691) “有根标记 `[&R]` / `[&U]` …会被读入并写回，树进来时带着什么，出去仍带着什么”。
- 实际：`[&U]` 会写回，`[&R]` 只在三歧根时写回；二叉根的 `[&R]` 丢失（语义上默认即有根，故影响有限，但与文档承诺不一致）。
- 确认：**运行确认**

### D14【低】矩阵型 NEXUS 导入在“零匹配”时仍先把性状写入当前文档

- 模块/文件：[fileActions.ts:952-957](file:///workspace/CladeForge-ekd3d184/src/io/fileActions.ts#L952-L957)
- 复现：文档末端为 `A/B`，导入矩阵行标签为 `X/Y`（无任何匹配）。
- 预期：失败导入不改变文档（或整体可撤销）。
- 实际：`d.characters = [...d.characters, ...matrix.characters]` 先执行，随后 `matched === 0` 只弹错误提示；文档里留下一批没有任何数据的新性状。
- 确认：**代码确认**（未构造 UI 用例）

### D15【低】表格数值中的千分位逗号被当作小数点，量级静默改变

- 模块/文件：[tableIO.ts:270](file:///workspace/CladeForge-ekd3d184/src/io/tableIO.ts#L270)、[tableIO.ts:434-435](file:///workspace/CladeForge-ekd3d184/src/io/tableIO.ts#L434-L435)
- 复现：分号分隔的 `taxon;length` + `A;1,234`（英文区域习惯的 1234）。
- 预期：识别为 1234，或拒绝并提示歧义。
- 实际：`toNumber` 把 `,` 一律换成 `.`，得到 `1.234`。
- 说明：把 `,` 当小数点是面向欧陆 Excel 的合理默认，但无法区分千分位，属静默数值篡改。
- 确认：**代码确认**（`matrix decimal comma` 探针已证实 `1,5 → 1.5` 的路径）

### D16【低】稀疏矩阵往返会整列丢失，且“零观测”的提示文案不实

- 模块/文件：[tableIO.ts:308-323](file:///workspace/CladeForge-ekd3d184/src/io/tableIO.ts#L308-L323)、[exportMatrixCsv:501-524](file:///workspace/CladeForge-ekd3d184/src/io/tableIO.ts#L501-L524)
- 复现 A：列所有单元格为空 → 提示“列「a」只观测到一个状态，已跳过”（实际是**零**个观测）。
- 复现 B：只有 1 个末端有状态的离散列 → `exportMatrixCsv` 输出后重新导入，该列因“只观测到一个状态”被丢弃。
- 预期：区分“零观测/单观测”，并说明导出后不可逆。
- 证据：`matrix all missing column -> issues:["列「a」只观测到一个状态…"]`；`csv roundtrip -> {"names":[],"states":[],"issues":["列「trait, with comma」只观测到一个状态…"]}`。
- 确认：**运行确认**

### D17【低】生产构建主 chunk 957 kB，触发配置注释明确要避免的体积警告

- 模块/文件：[vite.config.ts:56-88](file:///workspace/CladeForge-ekd3d184/vite.config.ts#L56-L88)
- 复现：`npm run build`
- 预期：按注释，“vendor 拆分让主 chunk 回到体积警告线以下（~601 kB）”。
- 实际：
  ```text
  dist/assets/index-DJ6UBFMu.js  957.00 kB │ gzip: 325.19 kB
  (!) Some chunks are larger than 500 kB after minification.
  ```
  另有多条 `INEFFECTIVE_DYNAMIC_IMPORT`（`strings.ts`、`toast.ts`、`native.ts`、`fileActions.ts` 等既静态又动态导入），说明为拆包写的动态 `import()` 实际无效。
- 确认：**运行确认**

### D18【低】仓库内验证记录与本环境实测不一致

- 文件：[docs/verification/vitest-report.json:9-12](file:///workspace/CladeForge-ekd3d184/docs/verification/vitest-report.json#L9-L12)
- 记录：`tests 1545 / passed 1539 / failed 0 / skipped 6`（Node 20.20.2、macOS、有 R）。
- 实测：`1532 passed / 2 failed / 11 skipped`（Node 22.23.4、Linux、无 R）。
- 结论：跳过数差异属环境（R 缺失，5 条）且有文档说明；**“0 failed”不可复现**，因为失败取决于 locale（D01）。该文件被描述为“机器可读的验证记录”，易被当作发布证据。
- 确认：**运行确认**

### D19【低】测试质量：19 个文件以“源码字符串”代替行为断言

- 文件清单：`src/model/store.test.ts`、`src/model/statsFritz.test.ts`、`src/versionConsistency.test.ts`、`src/ui/{layoutFixes,guiReportContracts,emptyDocLayout,narrowRegression,designTokenGuard,copyQuality,localeFreeze,shortcutReference,a11ySource,sourceContracts,stringUsage,colourFieldsUndo,markdown}.test.ts`、`src/canvas/{treeCanvasWheel,marqueeContract,reconPanePerf}.test.ts`
- 证据：`src/ui` 下 `toContain/toMatch` 共 371 处；例如 `layoutFixes.test.ts` 用 `expect(view).toContain('className="recon-empty-note"')` 断言 JSX 文本。
- 影响：这些检查在重构（等价改名/抽取组件）时误报，在产品真坏（元素被隐藏、样式被覆盖、逻辑走错分支）时不报。建议只保留少量“禁止回退”的守卫，其余改为渲染或纯函数断言。
- 确认：**运行确认**（文件与计数为实测）

### D20【低】`APP_VERSION` 兜底值滞后于发布版本

- 模块/文件：[types.ts:846-848](file:///workspace/CladeForge-ekd3d184/src/model/types.ts#L846-L848)（兜底 `'0.3.1'`，而 `package.json` 为 `0.4.0`）
- 复现：在未注入 `__APP_VERSION__` 的环境（非 vite 构建/部分测试配置下）读取 `APP_VERSION`。
- 预期：兜底值与当前发布版本一致，或直接抛错以免写出错误版本戳。
- 实际：写出 0.3.1；`serializeProject` 会把 `appVersion` 盖到项目文件上，分析结果也会带版本。
- 确认：**代码确认**（本项目 vite 配置注入了该全局变量，故常规路径不受影响）

---

## 3. 文档/产品一致性核对

1. 手册“Newick…NHX 注释无损往返” vs D12（嵌套括号被剥除）、D03（无名末端改名）。
2. 手册“有根标记 `[&R]`/`[&U]`…读入并写回” vs D13（二叉根 `[&R]` 不写回）。
3. README「NEXUS reads TREES and DATA/CHARACTERS/ASSUMPTIONS blocks」：读取能力成立，但性状名走 `CHARLABELS` 会丢（D04），DNA 不支持的原因不展示（D05）。
4. README「NeXML import/export (tree + characters + cladeforge: annotations)」：树/性状/事件/假说层可往返，但自定义连线不读回（D09）、带名内部节点的支持度不导出（D08）。
5. `docs/verification/vitest-report.json` 的 0 失败结论不可在非英文 locale 复现（D01/D18）。
6. `vite.config.ts` 的拆包注释与实际产物不符（D17）。

## 4. 冒烟与环境覆盖说明

| 项目 | 结果 |
|---|---|
| `npm run build`（`tsc --noEmit && vite build`） | 通过，exit 0（有 chunk 体积警告，见 D17） |
| `npm run lint` | 通过，exit 0 |
| dev server + 无头 Chrome（puppeteer，`/tmp/probes/smoke2.mjs`） | 首页 `0 console error / 0 pageerror`；点击“时间树示例”后画布渲染 7 节点 / 4 末端 / 67 条 path；状态栏“节点 7 (末端 4)”；⌘K 命令面板可开、可检索（“打开性状矩阵 / 性状演化推断”） |
| 交互覆盖范围 | 仅页面加载、样本载入、命令面板。**未覆盖**：文件选择器/下载（无头环境无真实文件系统对话框）、拖放（手册说明桌面版关闭 HTML5 拖放）、桌面壳 IPC、PNG/TIFF/PDF 的真实像素输出 |
| Rust / Tauri | **未执行 `cargo test`**：环境无 Rust 工具链（`cargo: command not found`），未自行安装 |
| R 交叉校验 | **未执行**：无 `Rscript`，对应 5 条用例被 skip；未安装 R |
| PDF 导出 | 在 Node 中 `toPdfBlob` 抛 `DOMParser is not defined`（环境缺少 DOM），不计为缺陷；浏览器/jsdom 环境下已有 `pdfExportReview.test.ts` 覆盖 |

## 5. 复现材料

所有探针均在 `/tmp/probes/`，直接 `npx vite-node <文件>` 运行（依赖已 `npm ci` 安装）：

| 文件 | 覆盖内容 |
|---|---|
| `p_newick.ts` | Newick 往返 40+ 例（引号、注释、NHX、负数枝长、多树、BOM/CRLF、网络语法） |
| `p_unnamed.ts` | D03 占位符漂移/重名 |
| `p_nexus.ts` / `p_nexus2.ts` / `p_nexus3.ts` | D04/D05/D06/D10/D11 及 NEXUS 往返全流程 |
| `p_csv.ts` | 分隔符嗅探、引号换行、ragged、重复标签、稀疏列、导出往返 |
| `p_project.ts` / `p_inf.ts` | 项目文件迁移（0.1.0→0.2.0）、0.3.0 前向兼容、Infinity 代价矩阵、损坏引用修复 |
| `p_nexml.ts` | D08/D09 NeXML 往返（jsdom 提供 DOMParser） |
| `p_export.ts` | SVG 空树/单节点/超长标签/XML 转义、PDF、TIFF |
| `smoke.mjs` / `smoke2.mjs` / `smoke3.mjs` | 无头浏览器冒烟与 DOM 检查 |

> 说明：本报告未做任何修复；D14、D15、D20 为代码路径确认，其余均有运行输出。
