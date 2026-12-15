# CladeForge 模型层缺陷审查报告

- 审查对象：`ZengZichao/CladeForge`，分支 `main`，提交 `4789c20`
- 审查范围：`src/model` 下的树拓扑操作、字符/事件/假设层、Sankoff 简约法、Mk ASR（对数空间）、DTL 调和（含 Worker 与主线程一致性）、Dollo、Fritz–Purvis 统计
- 审查方式：只读源码 + 独立参考实现数值对齐 + 随机/退化输入探测；**未修改仓库任何既有文件**（本报告是唯一新增文件，可随时删除）
- 结论：共 19 条缺陷（高危 1、中高 2、中 7、低 9）。核心模型（ASR 似然、Sankoff、Dollo 代价、树拓扑的距离/结构不变量）数值正确；缺陷集中在 **DTL 的代价口径**、**退化输入的报告语义**、**模型标签/选项未真正生效**，以及**重根对附带数据（自定义连线、校准点）的迁移**。

---

## 0. 环境说明（必须先读）

| 依赖 | 要求 | 本机实际 | 结果 |
|---|---|---|---|
| R 4.4.1（conda 环境 `R-4.4.1`）+ ape/phangorn/caper | 运行 `scripts/cross-check/*.R` | **无 conda、无 R、无 Rscript** | **未能运行** ape_agreement.R / fritz_purvis.R |
| iqtree-2.3.6 | Python 侧对照 | 无该环境 | **未能运行** |
| Node | ≥ 20.19 | v22.23.4 | 可用（在 `/tmp` 副本中 `npm ci`，未污染工作区） |

按任务要求**没有自行创建 R/Python 环境**。替代做法：

1. Mk/ER 的似然与边缘后验、Sankoff/Dollo 的最优代价与共最优集合，全部用**独立参考实现**（Python 逐点穷举/前向后向、TS 穷举枚举）重算后逐值比对。
2. Fritz–Purvis 无法用 caper 复算，改为**反算仓库已提交夹具** `scripts/cross-check/fixtures/fritz-purvis.tsv`：对 `unequal_lengths` 手算 1/枝长加权均值（Y=2/3、R=8/9，合计 1+1/9+2/9 = **1.3333**）与夹具 `observed=1.3333` 完全吻合，确认实现与 caper 同口径；p 值方向也用夹具反推为严格 `<` / `>`。
3. 全部既有测试：**1532 通过 / 2 失败**。失败项是 `src/ui/fileMenu.test.ts`（中文环境下的菜单文案断言，非模型层）。

---

## 1. 缺陷汇总

| # | 级别 | 模块 | 文件:行 | 一句话 |
|---|---|---|---|---|
| 1 | 高 | DTL | `dtl.ts:403,489-490,552-575,667-674` | λ（丢失代价）从未进入 DP，`totalLosses` 恒 0，面板代价 ≠ 应用后文档代价（30/30 实例） |
| 2 | 中高 | Mk ASR | `asr.ts:409,434-474,726-733,802-808` | 零长枝 + 冲突观测使似然精确为 0，`flat` 判定被 NaN 破坏，报出伪造速率/CI 并把"精确零似然"误报成"下溢" |
| 3 | 中高 | DTL / geneTrees | `geneTrees.ts:248-258` + `dtl.ts:920-936` | 多歧基因树的事件记在随机 joiner id 上，面板统计/代价无法落到文档 |
| 4 | 中 | Dollo | `parsimony.ts:673-691` | `mpStates` 系统性少报共最优状态（根只给 1，实际 0/1 同价） |
| 5 | 中 | Sankoff / Dollo | `parsimony.ts:150,154,116-121,787` | `model:'dollo'`（k≥3）与 `'wagner'` 一律按无序 Fitch 计分（标签/UI 承诺失效）；挂上预设矩阵则第 3 态末端直接不可行 |
| 6 | 中 | 统计 | `stats.ts:67-69,111-115` | Dollo 性状仍输出 CI/RI，`RI=-1`（等权定义域 [0,1] 之外） |
| 7 | 中 | DTL | `dtl.ts:212-218,236-239,490-527,771` | `tiePriority` 选项端到端无效；且只校验长度不校验成员，畸形值可隐藏平局 |
| 8 | 中 | DTL | `dtl.ts:920-936` | "应用最优解"丢弃 `GeneNodeAssumption.meta`（置信度/证据不可逆丢失） |
| 9 | 中 | DTL | `dtl.ts:644-674` | 单末端基因树（根即末端、映射到非根物种节点）默认报"无可行协调方案"，实际 cost=0 的方案存在 |
| 10 | 低 | Dollo | `parsimony.ts:532-538` | 存在从根不可达节点时 Dollo DP 抛 `TypeError`（矩阵路径不抛） |
| 11 | 低 | DTL | `dtl.ts` 缺基因树守卫（对照 282-323） | 基因树不可达节点被静默忽略：9 节点只有 7 行假设、不发 error |
| 12 | 低 | DTL | `dtl.ts:232-239,489-527` | 代价向量不校验：`dup:NaN` → 误导性"无可行解"；`transfer:NaN` → 转移被静默禁用；负代价 → `cost=-15` |
| 13 | 低 | Sankoff | `parsimony.ts:116-121`；`projectIO.ts:354-390` | 代价矩阵维度不匹配/负代价不校验：2×2 矩阵配 3 态性状 → 用户代价被 Fitch 静默替代（混合计分） |
| 14 | 低 | Fritz–Purvis | `stats.ts:1569-1571` | p 值为未做 +1 校正的置换比例，可打印成 `0.0000`，且无分辨率披露（与 caper 同口径） |
| 15 | 低 | 调和 | `reconciliation.ts:140-181` | 多歧 MRCA 上的横向移动少算损失（四叉星形树 A→B = 0，应为 2） |
| 16 | 低 | DTL Worker | `dtlAsync.ts:75-95,97-112` | Worker 构造失败静默降级（无 toast）；一次克隆失败永久关线程；每次求解克隆整份 project |
| 17 | 中 | 树拓扑 | `treeOps.ts:900-905`（调用点 679/848） | 重根把自定义连线改写成**自环**或两条重复连线 |
| 18 | 低 | 树拓扑 | `treeOps.ts:907-909` | 重根后同一节点可挂**两个**校准点（面板显示两行、只用第一个） |
| 19 | 低 | 树拓扑 | `treeOps.ts:799-811,840-850` | 两节点树上 `rerootOnBranch` 丢掉一半树长并造出一元根 |

---

## 2. 逐条详情

### #1 【高】DTL 的 λ 从未进入动态规划，面板代价与实际交付的文档代价不一致

- **模块/文件**：`src/model/dtl.ts`
  - `dtl.ts:403` `const childOpt = (g, region) => downOf(g, region);`
  - `dtl.ts:489-490` 全文件**唯一**使用 `costs.loss` 的地方（一元节点的重复）
  - `dtl.ts:552-575` 转移：`costs.transfer + outOf(...)`，不含任何损失价
  - `dtl.ts:667-674` `optimal = rootCell.cost + originCost` 直接作为面板代价
  - `dtl.ts:730-733` `registerLoss` 只在回溯的"脏数据兜底"路径被调用
- **触发条件**：任意二叉基因树（正常使用路径）。λ 只在一元重复分支里被读到，因此**任何二叉基因树的 λ 滑杆对最优解零影响**。
- **预期**：文件头 `dtl.ts:6-8` 明确写 "Absence of a lineage under a region costs one loss event — the standard convention"；`geneTrees.ts` 的 `setReconCosts` 还专门以 "losses then carry no price" 为由拒绝 λ=0。因此 λ 应当参与 DP。
- **实际**（实测，species `(((A,B),C),(D,(E,F)))` × gene `(((F,E),D),(A,(B,C)))`）：

  | λ | DP 报告 cost | DP `totalLosses` | 事件 | 应用为文档后 `scenarioSummary` |
  |---|---|---|---|---|
  | 0.5 | 2 | 0 | 4 S + 1 D | **cost 3，losses 2** |
  | 1 | 2 | 0 | 4 S + 1 D | **cost 4，losses 2** |
  | 500 | 2 | 0 | 4 S + 1 D | **cost 1002，losses 2** |

  30 个随机实例：**30/30** 出现 `dp.cost ≠ applied.cost`（例：dp 4/0L ↔ app 6.5/5L；dp 2/0L ↔ app 2002 @λ=500）；λ=0.5 与 λ=500 的 DP 解**完全相同**。
- **证据**：`/tmp/cf/probe_dtl2.ts`、`/tmp/cf/probe_dtl5.ts` 输出。
- **归类**：**实现缺陷**（同一场景被两套口径定价，报告的最优解不是它自己代价函数的最优解）。测试无法发现：`dtl.test.ts:488` 只断言 `applied.losses >= dp.totalLosses`，而 `dp.totalLosses` 恒为 0。

### #2 【中高】零长枝 + 冲突观测：似然精确为 0 时输出伪造的速率/CI，并把"精确零似然"误报为"数值下溢"

- **模块/文件**：`src/model/asr.ts`
  - `asr.ts:409` `const flat = maxVal - minVal <= 1e-9 * (1 + Math.abs(maxVal));` —— 当整个剖面都是 `-Infinity` 时 `maxVal-minVal = NaN`，比较为 false，`flat` 判定失效
  - `asr.ts:434-451` 黄金分割在"全 -Inf"上退化为区间右端漂移，产出 `10^-11.75`
  - `asr.ts:457-473` 以该伪速率为中心二分"置信区间"
  - `asr.ts:726-733` 后验塌缩 → 全部填 `1/k`
  - `asr.ts:802-808` 告警写"因数值下溢塌缩"（与真实原因不符）
- **触发条件**：任一条 **记录为 0 的枝长**两端出现冲突状态（时间树里的同步分化、被 0 长枝展开的多歧、或 0 长末端枝）。一处冲突即让**全树**似然精确为 0。
- **预期**：与 `asr.ts:615-646` 已实现的"观测不足/剖面平坦"守卫同级处理——识别 `logLik = -Inf`（精确零，不是下溢），拒绝并说明"模型与数据不相容（0 长枝上的状态冲突）"。
- **实际**（实测，根 + 两个 0 长枝末端，状态 a / b）：

  ```
  rate    = 1.7782794098848473e-12   (method ml)
  lnL     = -Infinity
  CI      = [1.7782794098848255e-12, 1.7782794098848691e-12]   ← 退化为一个点
  probs   = 三个节点全部 0.5 / 0.5
  warnings= zero-branch-length:2, posterior-collapse:3（文案："因数值下溢塌缩"）
  ```
  `profile.atLowerBound = true`、`identifiable = true`（因为 `upperPlateau=false`，见 `asr.ts:693`），而 `src/ui/AnalysisDialog.tsx:1094` 会在 `identifiable` 为真时打印"数据可识别"——面板于是把 `r≈1.78e-12` 当作**可识别速率**呈现。
- **证据**：`/tmp/cf/probe1.ts`。对照：同样的数据、枝长改为 1 时输出 `r=12.7、lnL=-1.386、CI 下界 0.0396`（正常，带 `rate-upper-bound-unreached` 提示）。
- **归类**：**实现缺陷**（NaN 比较导致守卫失效 + 报告语义错误）。"P(0)=单位矩阵"本身是合理的模型选择，但由此产生的**零概率观测**必须作为模型/数据不相容报告，不能输出速率。

### #3 【中高】多歧基因树：事件记在随机 joiner id 上，面板的 S/D/T/L 与代价和实际应用到的文档不对应

- **模块/文件**：`src/model/geneTrees.ts:248-258`（`resolvePolytomiesRandom` 用 `newId()` 造 joiner）、`src/model/dtl.ts:920-936`（只为 `gene.nodes` 中存在的节点写假设行）
- **触发条件**：基因树含任一 >2 子节点的多歧，走"解析多歧枝 → 计算最优解 → 应用最优解"。
- **预期**：面板显示的事件计数/代价应与应用后的文档一致（joiner 要么被映射回原节点，要么在面板中标注）。
- **实际**（实测，species `((A,B),(C,D))` × gene `(A,B,C,D)`，8 次随机解析）：

  ```
  面板：cost = 2，events = { duplication:1, speciation:2 }，其中 2 个事件键不属于原基因文档（3 个键里 2 个是 joiner）
  应用后文档：cost = 6，losses = 4
  ```
- **证据**：`/tmp/cf/probe_dtl2.ts`。
- **归类**：**实现缺陷**（跨模块不变量：scenario 的键必须存在于被写入的文档）。与 #1 叠加时偏差被放大（2 → 6）。

### #4 【中】Dollo 的 `mpStates` 系统性少报共最优状态

- **模块/文件**：`src/model/parsimony.ts:673-691`（`inside`/`canOne` 只覆盖"固定增益位置"的共最优集）
- **触发条件**：选中的"最浅最优增益位置"在根或其上方，而同一代价还允许把增益放得更低（Dollo 数据的常态）。
- **预期**：按 `ParsimonyResult.mpStates` 的文档契约——"在整棵树的某个最大简约重建中出现过的状态"。
- **实际**（实测）：

  | 用例 | 真实最优 | `mpStates`（根） | 期望 |
  |---|---|---|---|
  | 根 → 末端=1 | cost 1（根=0 或 1 同价） | `['1']` | `['0','1']` |
  | 根 → X → (P={0,1}, Q=1) | cost 1 | 根/X/P 全为 `['1']` | 三者均应含 `'0'` |
  | 根 → (X → A=1, B=0) | cost 1 | 根 `['0']`、X `['1']` | 正确（对照组） |
- **证据**：`/tmp/cf/probe_dollo2.ts`；随机对照 150 例中 129 例集合不等（其余形态为集合恰好相同）。
- **归类**：**实现缺陷**（与同文件 `mpStates` 的文档定义冲突；代价本身正确，见 §5 负结果）。

### #5 【中】`model` 标签（dollo / wagner）在多态性状上完全不影响计分，实际一律按无序 Fitch

- **模块/文件**：`parsimony.ts:150`（只有 `k === 2` 才走 Dollo DP）、`:154`（`matrix = character.costMatrix`）、`:116-121`（`costOf` 在无矩阵时回落 Fitch）、`:787`（`presetCostMatrix('dollo', k)` 只允许 0→1）；`presetCostMatrix` **在非测试代码中从未被调用**（全仓 grep 仅命中定义处）
- **触发条件**：项目文件/导入里 `model:"dollo"` 或 `"wagner"` 且 `states.length ≥ 3` 且未附 `costMatrix`（常态）。
- **预期**：`src/ui/CharacterPanel.tsx:81` 明写"多态性状的 Dollo … 按 Camin–Sokal 式不可逆近似打分（各枝可独立获得，禁止丢失/逆转）"；`wagner` 应为有序（`|i−j|`）。
- **实际**（实测，3 态、末端 0/1/2/0）：`dollo` 与 `unordered` 的 `cost` 都是 **2**；`wagner` 也是 **2**（有序应为 4）。即 `costOf(undefined,…)` 一律回落 Fitch——既没有"禁止丢失/逆转"，也没有有序代价。若真把预设矩阵挂上去，则任何赋第 3 态的末端直接 `cost=Infinity, feasible=false`（除 0→1 外全是 INF）。
- **证据**：`/tmp/cf/probe_dollo3.ts`（dollo/unordered/wagner 三行 + 预设矩阵行）。
- **归类**：**实现缺陷**（标签与 UI 承诺和计分完全脱节）。

### #6 【中】Dollo 性状仍输出 CI/RI，`RI` 可以落在 [0,1] 之外

- **模块/文件**：`stats.ts:67-69`（`ciRiApplies` 只排除 `costMatrix`，未排除 `model==='dollo'`）、`:111-115`（`steps` 取 Dollo 的"单次获得"代价，`minSteps/maxSteps` 仍是 Fitch 口径）
- **触发条件**：二叉 Dollo 性状、无 `costMatrix`，性状 1 出现在 ≥2 个支系（如 `((A=1,B=0),(C=1,D=0))`）。
- **预期**：CI、RI ∈ [0,1]（等权定义），或按"矩阵/非等权"同样拒绝输出。
- **实际**（实测）：`{steps:3, minSteps:1, maxSteps:2, ci:0.333, ri:-1}`；同数据按 unordered 为 `{steps:2, ci:0.5, ri:0}`。`RI=-1` 直接进入面板。
- **证据**：`/tmp/cf/probe_dollo3.ts`。
- **归类**：**实现缺陷**（可见的错误数值）。

### #7 【中】`tiePriority` 选项端到端无效

- **模块/文件**：`dtl.ts:212-218`（`withAlt` 只改变 `alts` 顺序）、`:236-239`（只校验 `length === 3`）、`:490-527`（`cell.kind` 由求值顺序决定：dup 先占位，sigma/transfer 仅在**严格更小**时替换）、`:771`（`alternatives` 唯一写入点）
- **触发条件**：任何平局 + 用户在下拉框选择优先级。
- **预期**：按 `dtl.ts:127-133`、`types.ts:524-529` 与导出报告文案，优先级应决定"报告哪一类事件"。
- **实际**：`events`/`placements`/`cost` 全部不变；`cell.ties` → `scenario.ambiguous[].alternatives` 是唯一受影响的数据，而全仓**没有任何读取 `alternatives` 的代码**（`grep` 仅命中 `dtl.ts:60,94,771` 三处，全为定义/写入）。
- **附带**：畸形值（如 `['duplication','speciation','speciation']`）能通过长度校验；`withAlt` 的 `filter` 会把真实存在的 `transfer` 从 `alternatives` 中滤掉（平局被隐藏），重复项则可能凭空造出歧义。
- **证据**：`/tmp/cf/probe_dtl3.ts`、`/tmp/cf/probe_dtl4.ts` + 上述 grep。
- **归类**：**实现缺陷**。

### #8 【中】"应用最优解"丢弃 `GeneNodeAssumption.meta`

- **模块/文件**：`dtl.ts:920-936`（只保留 `speciesNode`/`event`/`branchFraction`/`transferDonor`，`meta` 未复制）
- **触发条件**：节点上已有置信度/支持/反对证据，然后"应用最优解"。
- **预期**：与 `reconciliation.ts:279-281`（`suggestLcaScenario` 显式保留 `keepMetaFrom` 的 `meta`）一致。
- **实际**（实测）：输入 11 行都带 `meta`，应用后 **0 行**保留 `meta`，`branchFraction` 11/11 保留。数据不可逆丢失（apply 之外无备份）。
- **证据**：`/tmp/cf/probe_dtl2.ts`。
- **归类**：**实现缺陷**（字段级数据丢失）。

### #9 【中】单末端基因树在默认选项下报"无可行协调方案"，而 cost=0 的解存在

- **模块/文件**：`dtl.ts:644-674`
- **触发条件**：基因树只有一个节点（Newick `A;`，根即末端），且映射到非根的物种节点；默认 `allowFreeRoot=false`。
- **预期**：根放在其物种节点、代价 0（必要时加起源费）。
- **实际**（实测）：`{"error":"无可行协调方案"}`；同一输入 `allowFreeRoot: true` → `cost=0, losses=0`。
- **证据**：`/tmp/cf/probe_dtl4.ts`。
- **归类**：**实现缺陷**（锚定根不可行时未回退到 `downOf` 的最优放置）。

### #10 【低】Dollo DP 遇到从根不可达的节点抛 `TypeError`

- **模块/文件**：`parsimony.ts:532-538`（`for (const n of Object.values(project.nodes))` 遍历**全部**节点，却按 `down` 表取值，而 `down` 只对可达 `order` 赋值）
- **触发条件**：`project.nodes` 中存在不可达节点，且没有末端强制 1 态（`totalForced1 === 0`，此时行 534 的过滤对孤儿恒真）。
- **预期**：像矩阵路径一样只遍历可达节点（或返回 `null`）。
- **实际**（实测）：`TypeError: Cannot read properties of undefined (reading '1')`，整块分析面板崩溃。矩阵路径不崩。
- **证据**：`/tmp/cf/probe_dollo3.ts`。
- **归类**：**实现缺陷**（可达性受限：`validateProject` 导入时会删孤儿，故主要影响程序化构造/未校验的内存文档）。

### #11 【低】基因树中"从根不可达"的节点被静默忽略（与物种树守卫不对称）

- **模块/文件**：`dtl.ts:282-323` 只对物种树做可达性检查；基因树没有对应守卫，`dtl.ts:920-936` 因"无 placement 也无 lossMark"直接跳过。
- **触发条件**：基因文档中存在 `parentId=null` 的游离子树（手工 JSON、编辑缺陷遗留）。
- **预期**：与物种树一致，报结构错误。
- **实际**（实测）：`error = (none)`，9 个节点中只有 **7** 行假设，`cost = 0`；同样污染加到物种树立刻得到"物种树有 2 个无法从根到达的节点"。
- **证据**：`/tmp/cf/probe_dtl5.ts`。
- **归类**：**实现缺陷**（校验不对称 → 静默丢失整个基因分支）。

### #12 【低】代价向量不校验：NaN / 负值

- **模块/文件**：`dtl.ts:232-239`（只有 `originCost`/`rootTransferCost` 被 clamp）、`:489-527`（`costs.dup/transfer` 裸用）
- **触发条件**：程序化调用，或 store 里残留非法值（`geneTrees.setReconCosts` 的校验函数全仓从未被调用）。
- **预期**：入口拒绝非有限/负代价并给出明确错误。
- **实际**（实测）：`dup:NaN` → 所有 cell 变 NaN → 报"无可行协调方案"（解其实存在）；`transfer:NaN` → 比较全 false → **转移被静默禁用**仍返回"最优"解；`dup:-5` → 返回 `cost=-15` 的重复场景（"最小代价"语义崩溃）。
- **归类**：**实现缺陷**（健壮性/诊断；正常 UI 流程不易触发）。

### #13 【低】代价矩阵维度不匹配 / 负代价不校验 → 静默混合计分

- **模块/文件**：`parsimony.ts:116-121`（`matrix?.[i]?.[j]` 越界即回落 Fitch）、`projectIO.ts:354-390`（只把 NaN/非数字修成默认值，不检查行列数）
- **触发条件**：手写/旧版 `.cladeforge.json` 里矩阵行列数与 `states.length` 不符，或含负代价。
- **预期**：维度不符应拒绝或补齐并报告；负代价应拒绝（否则"最小代价"可被奖励式变化刷到负值）。
- **实际**（实测，3 态性状 + 2×2 矩阵 `[[0,5],[5,0]]`）：0↔2 的代价按 **Fitch=1** 计（用户写的 5 被静默忽略）→ 用户矩阵与 Fitch 的混合模型；负代价 `-3` 直接得到 `cost = -3`。
- **证据**：`/tmp/cf/probe_costmatrix.ts`。
- **归类**：**实现缺陷**（静默部分生效）。

### #14 【低】Fritz–Purvis 的 p 值是未加 +1 的置换比例，可打印为 `0.0000`

- **模块/文件**：`stats.ts:1569-1571`
  ```ts
  // caper::phylo.d: Pval1 = P(random <= observed), Pval0 = P(BM >= observed).
  const pValue    = shuffleStats.filter((v) => v <  observedChanges).length / replicates;
  const pBrownian = bmStats    .filter((v) => v >  observedChanges).length / replicates;
  ```
- **触发条件**：UI 默认 500 次置换 + 强聚集性状。
- **预期**：同仓另两处置换检验都用 `(1+#extreme)/(n+1)`（`stats.ts:798`、`consistency.ts:514` 并明写"最小可报告 p 为 1/(permutations+1)"）；或至少返回分辨率字段供 UI 打印 `< 1/501`。
- **实际**（实测）：`pValue = 0`（500 次与 5000 次都是 0），UI 显示 `P(random) = 0.0000`，读者会理解为 p=0。
- **补充**：注释写 `<=`/`>=`，实现是严格 `<`/`>`——**实现与夹具中 caper 的一致**（overdispersed 行 `Pval1=0.3212≈1/3` 只有严格 `<` 才可能），是注释错、不是数值错。
- **归类**：**模型假设差异（忠实复刻 caper）+ 报告层缺陷**（无 +1 校正/无分辨率披露）。

### #15 【低】多歧 MRCA 上的横向移动少算损失

- **模块/文件**：`reconciliation.ts:140-154`（`descentLosses` 排除 `from` 节点这一交叉点）、`:173-181`（横向 = 两条下降之和）
- **触发条件**：多歧物种树 + 手工/建议场景里父子映射分处 MRCA 下不同分支；或 `from` 直接是父节点。
- **预期**：按同函数自述"跟随每个交叉点的真实 arity（m 叉交叉点丢 m−1 份）"，横向穿过 m 叉 MRCA 应丢 m−2 份。
- **实际**（实测）：四叉星形树 `(A,B,C,D)` 上 A→B 的 `minLossesBetween = **0**`（应 2：C、D 两条空枝）；二叉对照 `((A,B),(C,D))` 的 A→C = **2**（正确，因为 MRCA 不是父节点）。
- **证据**：`/tmp/cf/probe_minloss.ts`。
- **归类**：**实现缺陷**（`scenarioSummary`/`validateScenario` 的当前代价被低估）。

### #16 【低】DTL Worker：静默降级与整份 project 克隆

- **模块/文件**：`dtlAsync.ts:75-95`（构造失败 `catch` 里只置 `workerUnavailable`，**无 toast、无 console**）、`:97-112`（任一次 `postMessage` 克隆失败即 `drainToSync` 永久关闭 worker）、`:114-135`（请求体是整份 `Project`，含全部 `geneTrees`/`characters`/`analysisResults`，无裁剪）
- **触发条件**：受限 WebView/CSP 下 `new Worker` 抛错；或 options/project 混入不可克隆值。
- **预期**：所有降级都应提示（`drainToSync` 已经弹 toast，构造失败分支漏了）。
- **实际**：用户只看到界面卡住，无任何解释；一次失败后本会话永久回退主线程。
- **关于"主线程与 Worker 结果是否一致"**：**一致**。两条路径调用同一 `solveDtl`/`solveDtlWithPolytomies`、同一 `replicates=8` 与 `seed`，options 由 `reconSolve.ts:24-35` 统一映射，`Project` 全为可克隆纯数据，`resolvePolytomiesRandom` 先深拷贝不会污染调用方。**未发现数值/顺序偏差**；问题只在可观测性。
- **归类**：**实现缺陷**（降级策略/性能）。

### #17 【中】重根把自定义连线改写成自环 / 重复连线

- **模块/文件**：`treeOps.ts:900-905`（`reattachNodeReferences`），调用点 `:679`（`rerootAtNode`）、`:848`（`rerootOnBranch`）
  ```ts
  for (const edge of project.customEdges) {
    if (edge.sourceId === fromId) edge.sourceId = toId;
    if (edge.targetId === fromId) edge.targetId = toId;
  }
  ```
- **触发条件**：旧根与"存活节点"（或新根）之间存在自定义连线的任意一次重根。
- **预期**：重映射后消解为一条或删除——`treeOps.ts:2366` 的 `addCustomEdge` 明确拒绝 `sourceId === targetId`，且不允许重复。
- **实际**（实测）：`((A,B)X,C)R;` + 连线 `R→C`，`rerootAtNode(A)` 后连线变成自环（`{"sourceId":"o2Qp…","targetId":"o2Qp…"}`）；另一例 `X→R`、`X→C` 变成两条完全相同的 `X→C`。自环在画布上画成节点上的零长曲线，`edgeCount` 多算，直到下次加载才被 `validate.ts:73-79` 丢弃并给出误导提示"端点已不存在"。
- **证据**：`/tmp/cf/probe_treeops3.ts`（claim1/claim1b 两行输出）。
- **归类**：**实现缺陷**（`treeOpsReview.test.ts:422` 只验证端点能重映射，未覆盖两端碰撞）。

### #18 【低】重根后同一节点可挂两个校准点

- **模块/文件**：`treeOps.ts:907-909`（旧根校准点的 `nodeId` 被改成 `targetId`，与目标节点原有校准点冲突）
- **触发条件**：旧根与新根各自都有校准点。
- **预期**：`setCalibrationForNode`（`:2942`）与 `getCalibrationForNode`（`:2931`）都按"每节点一个校准"设计。
- **实际**（实测）：`((A,B)X:2,C)R`，`R=[90,110]`、`X=[40,60]`，`rerootAtNode(X)` 后该节点同时挂 `[90,110]` 与 `[40,60]` 两个点；`getCalibrationForNode` 只返回第一个，而 `estimateAgesWithCalibrations` 内部只取最后一个 → 面板显示与计算用的是不同约束。
- **证据**：`/tmp/cf/probe_treeops4.ts`（claim3 输出：`["ROOT[90,110]","ROOT[40,60]"]`）。
- **归类**：**实现缺陷**（`addCalibrationPoint` 本身不去重，故也可辩称为"允许叠加"，但与两个读取函数的口径冲突）。

### #19 【低】两节点树上 `rerootOnBranch` 丢掉一半树长

- **模块/文件**：`treeOps.ts:799-811`（拆分支长）+ `:840-850`（抑制旧根，走 `deleteNode(..., false)`）
- **触发条件**：树只有 1 个末端（2 个节点），如 `(A:4)R;`，`rerootOnBranch(A, 0.5)`。
- **预期**：`treeOps.test.ts:578` 的"preserves the tree length"承诺枝长随边迁移、树长守恒。
- **实际**（实测）：结果 `root → A:2`，总枝长 **4 → 2**，且根只有 1 个子节点（人为造出一元根，正是 `rerootAtNode` 注释 `:677` 想避免的形态）。`midpointRoot` 对 <3 节点会拒绝（`:989`），此入口没有规模检查。
- **证据**：`/tmp/cf/probe_treeops3.ts`（claim4 行）。
- **归类**：**实现缺陷**（边界条件；既有 reroot 用例全部 ≥3 节点）。

---

## 3. 已核对并判定"无缺陷"的部分（负结果，避免重复投入）

| 项目 | 方法 | 结果 |
|---|---|---|
| Mk/ER 似然与全部节点边缘后验 | 独立 Python 前向-后向（含缺失、多态、零长枝、k=2..3、24 个随机树） | `\|ΔlnL\| ≤ 1.8e-15`，`\|Δp\| ≤ 4.4e-16` |
| Mk/ER 的 ML 速率 | 独立网格 0.05 decade + 黄金分割 | 内点最优全部吻合（相对误差 ≤ 1.4e-8）；差异只出现在"饱和平台"（实现已用 `rate-upper-bound-unreached` 明确标注，属模型不可识别性，非缺陷） |
| Sankoff 最优代价与 `mpStates` | 统一/非对称代价矩阵穷举（各 150 例） | 0 差异 |
| Dollo 最优代价 | 穷举全部 2^n 赋值 + "单次获得"约束（400 例） | 0 差异；`changeBranches + 根增益 == cost` 全部成立（缺陷仅在 `mpStates`，见 #4） |
| 树拓扑不变量 | 320 例重根/中点根/外群根 + 240 例 insertParent/ladderize/删除末端/删除根/reparent/extractSubtree | 末端两两距离、父子一致性、可达性、无环、叶集全部保持；0 违规（**附带数据**的迁移则有问题，见 #17/#18/#19） |
| 中点根语义 | 40 例 | `max(根→末端) == dmax/2` 全部成立 |
| 假设层 | capture/apply 往返、切层、复制层、删节点后回切、移除活动层 | 往返快照逐字节一致；孤儿事件被过滤；无数据丢失 |
| DTL cost 与回溯自洽 | 60 例随机二叉 | `cost == Σ事件·价 + λ·losses + fees` 全部成立（**但** `losses` 恒 0——见 #1） |
| DTL 转移语义 | 代码 + 实例 | 转移价只收一次；禁止同点/向上转移；根费不会重复收 |
| Fritz–Purvis D 公式 | 反算 `fritz-purvis.tsv`（1/枝长加权均值） | `unequal_lengths` 手算 1.3333 与 caper 完全一致；零散度、零枝长、奇异分母均有守卫 |
| 既有测试 | `vitest run` | 1532 通过 / 2 失败（`src/ui/fileMenu.test.ts`，中文环境文案，非模型层） |

---

## 4. 附录：范围外的相邻发现（供参考）

以下 1–2 已实测复核，3–4 未复现或不属本范围：

1. `treeOps.ts:2156-2195`（`estimateAgesWithCalibrations`）：抬高父节点后会产生**未被修复也未归因**的父子年龄倒挂。实测 `(((A,B)Y:1,C)X:1,D)R` + `Y=[50,50]`、`D=[3,3]` → `X=50` 而父 `R=3`，`validateTimeData` 报 `Node "X" (age 50) is older than its parent "R" (age 3)`，但 `conflicts` 里只有 D、Y（这两个窗口其实都被满足）。行 `:2164` 的 `if (!calibByNode.has(id)) continue;` 让"自身无校准点的父节点"跳过复查。
2. `treeOps.ts:2087-2098,2187-2193`：`CalibratedAgesResult.filled` 会重复记录同一节点（实测 5 节点得到 6 条记录、根出现两次），`CommandPalette.tsx:148` 直接用 `filled.length` 显示"N 个节点更新"；`applyWindow` 在夹紧**之前**就 push `conflicts`，导致窗口最终被满足仍报冲突（实测 `Y=[5,5]→5`、`C=[1,3]→3` 却被列为 2 处冲突）。
3. `stats.ts:896-900`：多歧树上 `yuleBalanceZScores().colless.z = NaN`（`collessApplies=false` 时仍返回 `NaN`，`JSON.stringify` 后为 `null`），UI `AnalysisDialog.tsx:929` 直接 `toFixed(3)` 打印 "NaN"。
4. `asr.ts:346-357`：上行传播用的是 `M[i][j]`（`i` 为子状态、`j` 为父状态），即转移矩阵转置。ER 下矩阵对称，**当前无影响**；一旦实现 SYM/ARD 会立即产生错误后验。
5. `asr.ts:1013-1061`：`sampleStochasticMap` 的 `perBranchChanges` 是**跨样本累加**而非每样本均值（字段名与 `meanChangesPerSample` 并列易误用）；当前唯一消费方只统计 `>0` 的分支数，故未产生可见错误。
6. `treeOps.ts:2283-2290`（`sortTipsByCharacter`）的 DFS 无访问集守卫：静态审查认为环状 `childrenIds` 会导致 `RangeError`，**本次未能复现**（构造环后调用未抛错），仅记录待查。

---

## 5. 复现方式

所有探针脚本都在 `/tmp/cf/`（仓库副本，未写入工作区）：

| 脚本 | 覆盖 |
|---|---|
| `probe1.ts` | ASR 零长枝/单节点/两节点/冲突（缺陷 #2） |
| `asr_dump.ts` + `asr_ref.py` | ASR vs 独立 Python 参考实现（负结果） |
| `probe_mp.ts` / `probe_dollo.ts` / `probe_dollo2.ts` / `probe_dollo3.ts` | Sankoff/Dollo 穷举对照、`mpStates`（#4）、k≥3（#5）、CI/RI（#6）、孤儿节点（#10） |
| `probe_dtl*.ts` | λ 失效（#1）、多歧 joiner（#3）、tiePriority（#7）、meta 丢失（#8）、单末端（#9）、不可达基因节点（#11）、自洽性（负结果） |
| `probe_costmatrix.ts` | 矩阵维度/负值（#13） |
| `probe_minloss.ts` | 多歧横向移动损失（#15） |
| `probe_treeops*.ts` | 拓扑不变量（负结果）、自定义连线自环（#17）、双校准点（#18）、两节点重根（#19） |
| `probe_layers.ts` | 假设层往返（负结果） |
| `probe_events.ts` | 事件因果环检测（9 种图，全部正确） |
| `probe_stats2.ts` | Fritz–Purvis p 值（#14）、Colless NaN（附录） |

运行方式：`cd /tmp/cf && npx vite-node <脚本>`（`/tmp/cf` 为工作区副本 + `npm ci`，工作区本身零改动）。
