# CladeForge 模型层缺陷审查报告（复核版）

- 审查对象：`ZengZichao/CladeForge`，分支 `main`，提交 `4789c20`
- 复核时仓库状态：`origin/main = 4789c20`（再次 `git fetch` 无新提交）；本地 `HEAD = f015c4a` 只比上游多本报告，`git diff origin/main HEAD -- src/ scripts/ package.json` 为空，故上一版的行号与探针结果仍然适用
- 审查范围：`src/model` 下的树拓扑操作、字符/事件/假设层、Sankoff 简约法、Mk ASR（对数空间）、DTL 调和（含 Worker 与主线程一致性）、Dollo、Fritz–Purvis 统计
- 审查方式：只读源码 + 独立参考实现数值对齐 + 随机/退化输入探针；**本轮未修改任何源码**，只更新本报告
- 复核基线：Node v22.23.4；完整测试 1532 通过 / 2 失败（`src/ui/fileMenu.test.ts` 英文标签断言，非模型层）；R / conda / iqtree 仍不可用（见 §1）

---

## 0. 复核结论（先读）

| 判定 | 条数 | 条目 |
|---|---|---|
| **成立** | **15** | #1 #3 #4 #6 #8 #10 #11 #12 #13 #14 #15 #16 #17 #18 #19 |
| **部分成立（需修正描述/归类）** | **4** | #2 #5 #7 #9 |
| **不成立（撤销）** | **0** | — |

另有 4 条仅做不改变结论的措辞/示例修订：**#1**（`registerLoss` 也用于一元重复，不只脏数据兜底）、**#12**（负代价示例数值按本次实例更新为 `-25`）、**#14**（注释写 `<=/>=`、实现用 `</>`）、**#16**（Worker 未定义路径同样静默；`postMessage` 失败路径实际会 warn+toast）。

**四条"需修正"的核心修正：**

1. **#2**：原写法"任一条 0 长枝两端出现冲突状态"过宽。实测"一条 0 长枝末端 + 一条正常长枝末端冲突"时似然有限（`lnL=-1.386`、`rate=56.23`），**不触发**；只有**两个观测由总长 0 的路径相连且状态不同**（如两个 0 长末端枝的兄弟）才使全树似然精确为 0。缺陷机制与后果（伪速率、伪 CI、`identifiable=true`、把"精确零"说成"下溢"）全部成立。
2. **#5**：`wagner` 的有序期望值应为 **3**，不是 4（星形树末端 `0,1,2,0`，根取 0 或 1 均得 3）。补充了"k=3 的 `dollo` 标签实际按 Fitch 得 1，而 Camin–Sokal 矩阵得 2"的证据。
3. **#7**：`tiePriority` 端到端无效成立，但触发条件不是"任何平局"——在默认代价 `δ=2,τ=3,λ=1` 下扫描 19 个物种树×基因树组合，事件类平局 **0 次**；只有 `δ=0`（校验允许，只要 τ>0）才能构造出 dup/speciation 平局。影响限于"报告哪一类事件"和 `ambiguous[].alternatives`，后者无人读取，故级别由 **中降为低**。
4. **#9**：行为真实（默认报"无可行协调方案"、`allowFreeRoot` 下 cost=0），但这是**锚定根约定**对退化输入的正常结果，`cost=0` 的解要改变约定才存在。归类由"实现缺陷/中"改为**模型假设差异 + 错误提示不清/低**。

---

## 1. 环境与复核基线

| 依赖 | 要求 | 本机实际 | 结果 |
|---|---|---|---|
| R 4.4.1（conda `R-4.4.1`）+ ape/phangorn/caper | 运行 `scripts/cross-check/*.R` | **无 conda、无 R、无 Rscript**（`which R Rscript conda mamba` 无输出；`/opt/conda/envs` 不存在） | **未能运行** |
| iqtree-2.3.6 | Python 侧对照 | 无该环境 | **未能运行** |
| Node | ≥ 20.19 | v22.23.4 | 可用（`/tmp/cf` 副本 + `npm ci`） |
| Vitest | — | 4.1.12 | `1532 passed / 2 failed`，失败均为 `src/ui/fileMenu.test.ts` 的英文标签断言（`Import table (CSV/…)` 等在中文语言包下变成本地化文案），非模型层 |

**替代校验**：Mk 似然/后验、Sankoff/Dollo 代价用独立实现重算；Fritz–Purvis 用仓库已提交的 `scripts/cross-check/fixtures/fritz-purvis.tsv` 反算。该夹具本身已包含 **`pValue=0`** 的行（`balanced_clustered` 的 `pValue=0`），因此"caper 也能输出 0"有夹具实证，不再只是推断；但 ape/phangorn/caper 的**源码级**对齐仍待有 R 环境时确认。

复现命令：`cd /tmp/cf && npx vite-node <脚本>`（`/tmp/cf` 是工作区副本，工作区零改动）。本轮新增：

| 脚本 | 覆盖 |
|---|---|
| `verify_round2.ts` | #7 平局扫描/δ=0 平局、#12 代价向量、#16 三种 Worker 降级、#2 profile 标志 |
| `verify_round2b.ts` | #2 单零长枝对照、#1 λ 全场景恒等、#10 矩阵/Dollo 路径、#12 transfer 实际被用 |
| `verify_round2c.ts` | #5 wagner 有序期望值、k=3 Dollo vs Camin–Sokal、零长枝触发条件 |
| `verify_orphan.ts` | #10 不同 model/矩阵组合下的孤儿节点 |
| `verify_worker.ts` | #16 `postMessage` 抛错路径（独立进程，避免模块级状态污染） |

---

## 2. 复核后的缺陷汇总

| # | 级别 | 模块 | 文件:行 | 判定 | 一句话 |
|---|---|---|---|---|---|
| 1 | 高 | DTL | `dtl.ts:403,489-490,552-575,667-674` | 成立 | λ（丢失代价）从未进入二叉基因树的 DP，`totalLosses` 恒 0，面板代价 ≠ 应用后文档代价（30/30） |
| 2 | 中高 | Mk ASR | `asr.ts:409,434-474,726-733,802-808` | 部分成立（触发条件需修正） | 零长路径上的冲突观测使似然精确为 0，`flat` 判定被 NaN 破坏，报出伪速率/CI，并把"精确零似然"说成"下溢" |
| 3 | 中高 | DTL / geneTrees | `geneTrees.ts:248-258` + `dtl.ts:920-936` | 成立 | 多歧解析的 joiner id 承载事件，面板统计/代价落不到原文档 |
| 4 | 低 | Dollo | `parsimony.ts:673-691` | 成立（影响面修正） | `mpStates` 少报共最优状态；代价正确，影响限于 `mpStates` 的消费方（一致性分析的模糊重建提示） |
| 5 | 中 | Sankoff / Dollo | `parsimony.ts:150,154,116-121,787` | 部分成立（期望值需修正） | `model:'dollo'`（k≥3）与 `'wagner'` 一律按 Fitch 计分；`wagner` 有序期望是 3 不是 4 |
| 6 | 中 | 统计 | `stats.ts:67-69,111-115` | 成立 | Dollo 性状仍输出 CI/RI，`RI=-1` 落在 [0,1] 之外 |
| 7 | 低 | DTL | `dtl.ts:212-218,236-239,490-527,771` | 部分成立（触发/影响需修正） | `tiePriority` 只改 `alternatives` 顺序，不改事件/代价；默认代价下几乎无平局；畸形值可通过长度校验 |
| 8 | 中 | DTL | `dtl.ts:920-936` | 成立 | "应用最优解"丢弃 `GeneNodeAssumption.meta` |
| 9 | 低 | DTL | `dtl.ts:644-674` | 部分成立（归类需修正） | 单末端基因树在锚定根约定下报"无可行协调方案"；`allowFreeRoot` 下 cost=0。属约定+提示问题，非数值缺陷 |
| 10 | 低 | Dollo | `parsimony.ts:532-538` | 成立 | 从根不可达节点使 Dollo DP 抛 `TypeError`；非 Dollo 路径不抛 |
| 11 | 低 | DTL | `dtl.ts:282-323`（缺基因树守卫） | 成立 | 基因树不可达节点被静默忽略（9 节点只有 7 行假设） |
| 12 | 低 | DTL | `dtl.ts:232-239,489-527` | 成立（示例数值更新） | 代价向量不校验：`dup:NaN`→误导性"无可行解"；`transfer:NaN`→静默禁用转移；负代价→`cost=-25` |
| 13 | 低 | Sankoff | `parsimony.ts:116-121`；`projectIO.ts:354-390` | 成立 | 代价矩阵维度/负值不校验：2×2 配 3 态 → 用户代价被 Fitch 静默替代 |
| 14 | 低 | Fritz–Purvis | `stats.ts:1569-1571` | 成立 | p 值是未加 +1 的置换比例，可打印 `0.0000`，无分辨率披露（与 caper 夹具的 `pValue=0` 一致） |
| 15 | 低 | 调和 | `reconciliation.ts:140-181` | 成立 | 多歧 MRCA 上的横向移动少算损失（四叉星形 A→B = 0，应为 2） |
| 16 | 低 | DTL Worker | `dtlAsync.ts:75-95,97-112,115-135` | 成立 | 构造失败/Worker 未定义静默降级；一次克隆失败永久关线程；请求体含整份物种 Project |
| 17 | 中 | 树拓扑 | `treeOps.ts:900-905`（调用点 679/848） | 成立 | 重根把自定义连线改写成自环或两条重复连线 |
| 18 | 低 | 树拓扑 | `treeOps.ts:907-909` | 成立 | 重根后同一节点可挂两个校准点；两个读取方分别取第一个/最后一个 |
| 19 | 低 | 树拓扑 | `treeOps.ts:799-811,840-850` | 成立 | 两节点树上 `rerootOnBranch` 丢掉一半树长并造出一元根 |

级别合计：高 1、中高 2、中 4、低 12。

---

## 3. 逐条复核详情

> 统一复现命令：`cd /tmp/cf && npx vite-node <脚本名>`。每条给出脚本名、最小输入（Newick/代价/选项）、实测输出摘录与对比值；§7 有脚本索引。

### #1 【高｜成立】DTL 的 λ 从未进入二叉基因树的动态规划

- **模块/文件**：`src/model/dtl.ts`
  - `:403` `childOpt = (g, region) => downOf(g, region)`（不再把 `costs.loss` 作为"丢掉整条支系"的替代价）
  - `:489-490` 全文件**唯一**读取 `costs.loss` 的位置：一元节点重复时的"多余拷贝丢失"
  - `:552-575` 转移价 = `costs.transfer + outOf(...)`，不含损失价
  - `:667-674` `optimal = (freeRoot ? freeRootTotal : rootCell.cost) + originCost` 直接作为面板代价
  - `:730-733` `registerLoss` 只在回溯中调用；一元重复在 `:781-784` 也会产生一次 loss（上一版只写了"脏数据兜底"，此处修正）
- **触发条件**：任意**二叉**基因树（正常使用路径）。λ 只在一元重复分支被读到，因此二叉基因树的 λ 滑杆对最优解零影响。
- **复现输入**：
  - species `(((A:1,B:1):1,C:1):1,(D:1,(E:1,F:1):1):1);`
  - gene `(((F:1,E:1):1,D:1):1,(A:1,(B:1,C:1):1):1);`
  - costs `{dup:2, transfer:3, loss:λ}`
- **实测输出**（`probe_dtl2.ts`）：

  | λ | DP `cost` | DP `totalLosses` | DP 事件 | 应用为文档后 `scenarioSummary` |
  |---|---|---|---|---|
  | 0.5 | 2 | 0 | 4 S + 1 D | **cost 3，losses 2** |
  | 1 | 2 | 0 | 4 S + 1 D | **cost 4，losses 2** |
  | 500 | 2 | 0 | 4 S + 1 D | **cost 1002，losses 2** |

  - `verify_round2b.ts`：λ=0.5 与 λ=500 的**完整 DP 场景**（cost/losses/events/placements/lossMarks/ambiguous）逐字节相同，输出 `identical DP scenario: true`。
  - `probe_dtl5.ts`：30 个随机实例 **30/30** `dp.cost ≠ applied.cost`；例：`dp(4/0L) ↔ app 6.5/5L`、`dp(2/0L) ↔ app 2002 @λ=500`、`dp(6/0L) ↔ app 4506 @λ=500`。
- **预期**：`dtl.ts:6-8` 文件头明写 "Absence of a lineage under a region costs one loss event — the standard convention"；`geneTrees.ts:145` 的 `setReconCosts` 还以 "losses then carry no price" 为由拒绝 λ=0。因此 λ 应参与 DP。
- **影响**：同一场景被两套口径定价：面板/最优解说 cost=2，应用后的文档/校验说 cost=3/4/1002。用户调 λ 看不到任何变化，却会在"应用"后得到另一个数。
- **归类**：**实现缺陷**（报告的最优解不是它自己代价函数的最优解）。
- **修复建议**：
  - 方案 A（与文件头一致）：在 `computeCell` 中为每条"进入某区域但无法承载该支系"的物种枝计价 `costs.loss`，使 DP 目标 = `Σ事件价 + λ·losses + fees`；
  - 方案 B（若坚持标准 DTL 只对 dup/transfer 计价）：删除 λ 滑杆，或在面板明确标注"DP 目标不含损失，当前代价由 `scenarioSummary` 另算"，并**不要**把两者都称为"最优代价"。
  - 无论哪种，都补一条不变量测试：`scenarioSummary(gene, dtlScenarioToAssumptions(...), costs).cost === scenario.cost - scenario.rootFees`。现有 `dtl.test.ts:488` 只断言 `applied.losses >= dp.totalLosses`，而 `dp.totalLosses` 恒 0，无法发现此问题。

---

### #2 【中高｜部分成立】零长路径冲突使似然精确为 0 时输出伪速率/CI

- **模块/文件**：`src/model/asr.ts`
  - `:409` `const flat = maxVal - minVal <= 1e-9 * (1 + Math.abs(maxVal));` —— 全 `-Infinity` 时 `maxVal-minVal = NaN`，比较为 false，`flat` 守卫失效
  - `:434-451` 黄金分割在"全 -Inf"上退化为区间漂移，产出 `10^-11.75`
  - `:457-473` 以伪速率中心二分"置信区间"
  - `:693` `identifiable: !ml.profile.upperPlateau` → `upperPlateau=false` 时误报"可识别"
  - `:726-733` 后验塌缩 → 全部填 `1/k`
  - `:802-808` 告警写"因数值下溢塌缩"（与真实原因不符）
- **触发条件（修正后）**：**两个末端观测由总长 0 的路径相连且状态不同**，典型是两个 0 长末端枝的兄弟末端状态冲突。**不是**"任意一条 0 长枝两端冲突"：实测"一条 0 长枝末端 + 一条正常长枝末端冲突"时似然有限（`lnL=-1.386`、`rate=56.23`）；内部节点的观测不进入似然剪枝（`root=a, 子节点 b 枝长 0` 的对照同样得到 `lnL=-1.386`），也不会触发。
- **实测输出**：
  - 触发（`probe1.ts`：2 末端树，两条枝长均为 0，状态 a / b）：
    ```
    rate    = 1.7782794098848473e-12   (method ml)
    lnL     = -Infinity
    CI      = [1.7782794098848255e-12, 1.7782794098848691e-12]
    probs   = 三个节点全部 0.5 / 0.5
    warnings= zero-branch-length:2, posterior-collapse:3
    identifiable = true
    profile = { atLowerBound:true, upperPlateau:false, plateauGain:null, grid: 全 -Infinity }
    ```
  - 对照（`verify_round2b.ts`：一条 0 长末端枝 + 一条长 1 的兄弟枝，状态 a / b）：
    ```
    bl=0  rate 56.23413251416259  lnL -1.3862943611198906  ci [0.0792, NaN]  identifiable false
    bl=1  rate 12.704385986783496  lnL -1.3862943611198904  ci [0.0396, NaN]  identifiable false
    ```
    说明单条 0 长枝本身不会触发，原描述过宽。再把根记为 `a`、0 长枝子节点记为 `b`（另一末端 `a`），结果仍是 `lnL=-1.386`——内部观测不进入似然，故也不是触发条件。
- **用户可见后果**：`AnalysisDialog.tsx:1094` 在 `identifiable` 为真时打印"数据可识别"，于是把 `r≈1.78e-12` 当作可识别速率呈现；告警还把"模型与数据精确不相容"误报成数值下溢。
- **归类**：**实现缺陷**（守卫/报告语义）。`P(0)=单位矩阵` 是合理的模型选择；由此产生的零概率观测必须作为"模型与数据不相容"拒绝，不能输出速率。
- **修复建议**：
  - `mlRateEr` 在 `flat` 判定前先处理非有限值：若 `maxVal` 或 `minVal` 不是有限数（全 `-Infinity`），直接返回 `flat/incompatible` 标记；
  - `reconstructMk` 对此返回**新的告警类型**（如 `model-data-incompatible`），`rate=NaN`、`ci=[NaN,NaN]`、`identifiable=false`，不进入 `posterior-collapse` 文案；
  - `profileSkeleton` 的 `plateauGain` 在全 -Inf 时不要产生 `NaN`；
  - 补测试：两条 0 长枝末端冲突 → 必须拒绝且 `identifiable=false`。

---

### #3 【中高｜成立】多歧基因树的事件记在随机 joiner id 上

- **模块/文件**：`geneTrees.ts:248-258`（`newId()` 造 joiner，写进 `doc.nodes`，但不在调用方的原文档里）+ `dtl.ts:920-936`（只为 `gene.nodes` 中存在的节点写假设行）
- **复现输入**：species `((A:1,B:1):1,(C:1,D:1):1);`；gene `(A:1,B:1,C:1,D:1);`；`solveDtlWithPolytomies(..., replicates=8, seed=20260919)`
- **实测输出**（`probe_dtl2.ts`）：
  ```
  面板：dp cost=2, events={duplication:1, speciation:2}, 3 个事件键中 2 个不属于原基因文档
  应用后文档：cost=6, losses=4, tipLosses=4
  ```
- **预期**：面板显示的事件计数/代价应与应用后的文档一致；joiner 要么映射回原多歧节点，要么面板明确标注。
- **影响**：多歧基因树（常见）在"解析多歧枝 → 应用最优解"路径上，用户看到的 S/D/T/L 与代价同真正写入文档的假设不一致；与 #1 叠加时 2 → 6。
- **归类**：**实现缺陷**（跨模块不变量：`scenario.events` 的键必须存在于被写入的文档）。
- **修复建议**：
  - 让 `solveDtlWithPolytomies` 返回获胜 replicate 的**已解析基因文档**（或 joiner → 原节点的映射表），`dtlScenarioToAssumptions` 用该文档生成假设；
  - 或在写回时把 joiner 事件折叠到最近的原始祖先节点，并合并损失；
  - 加不变量测试：`Object.keys(scenario.events) ⊆ Object.keys(doc.nodes)`，且 `scenarioSummary(原文档, 写回假设).cost === scenario.cost - rootFees`。

---

### #4 【低｜成立】Dollo 的 `mpStates` 少报共最优状态

- **模块/文件**：`parsimony.ts:673-691`（`!inside` 分支只 push `zero`，再按 `canOne` 补 `one`；`inside` 分支只在当前 `gainId` 的 post-gain 模型里判共最优）
- **触发条件**：最浅最优增益位置在根或其上方，而同一代价还允许增益放得更低（Dollo 数据常态）。
- **复现输入/输出**（`probe_dollo2.ts`）：

  | 用例 | 真实最优 | `mpStates`（根） | 期望 |
  |---|---|---|---|
  | 根 → 末端=1 | cost 1 | `['1']` | `['0','1']` |
  | 根 → X → (P={0,1}, Q=1) | cost 1 | 根/X/P 均为 `['1']` | 三者均应含 `'0'` |
  | 根 → (X → A=1, B=0)（对照） | cost 1 | 根 `['0']`、X `['1']` | 正确 |

  `probe_mp.ts` 的 150 例随机 Dollo 树中 **129 例**集合不等。
- **影响（修正）**：代价本身正确（`probe_dollo.ts` 400 例穷举 0 差异）；`mpStates` 的消费方是 `consistency.ts:295` 的 C4"模糊重建"提示，以及任何读取该字段的展示。**不会**产生错误代价或错误重建路径，只是漏报"这里还可以是另一个状态"。因此级别由 **中降为低**。
- **归类**：**实现缺陷**（与 `ParsimonyResult.mpStates` 的文档契约冲突："在整棵树的某个最大简约重建中出现过的状态"）。
- **修复建议**：把 `mpStates` 改为真正的全局共最优集 `{i : downpass[v][i] + outside[v][i] == cost}`，Dollo 需在 `(trait, gainUsed)` 二维状态上做 outside pass，或枚举所有最优增益位置后取各节点共最优状态并集；补测试覆盖"根=0 增益在下"的用例。

---

### #5 【中｜部分成立】`model` 标签（dollo / wagner）在多态性状上不影响计分

- **模块/文件**：`parsimony.ts:150`（仅 `model==='dollo' && k===2` 走 Dollo DP）、`:154`（`matrix = character.costMatrix`）、`:116-121`（无矩阵时 `costOf` 回落 Fitch）、`:787`（`presetCostMatrix('dollo', k)` 只允许 `0→1`）。`presetCostMatrix` 在非测试代码中从未被调用（grep 仅命中测试与定义）。
- **复现输入/输出**（`verify_round2c.ts`）：
  - 星形树末端 `0,1,2,0`：
    ```
    model=dollo       -> cost 2
    model=unordered   -> cost 2
    model=wagner      -> cost 2
    model=wagner + 有序矩阵 [[0,1,2],[1,0,1],[2,1,0]] -> cost 3
    model=unordered + 有序矩阵 -> cost 3
    model=dollo + Camin–Sokal 矩阵 -> cost 2
    ```
  - 平衡树 `((1,0),(1,1))`（k=3）：
    ```
    model=dollo (k=3) -> cost 1
    unordered(Fitch)  -> cost 1
    显式 Camin–Sokal 矩阵 -> cost 2
    ```
  - 挂 `presetCostMatrix('dollo',3)` + 一个第 3 态末端 → `cost=Infinity, feasible=false`（`probe_dollo3.ts`）。
- **修正**：上一版写"有序应为 4"是错的，**应为 3**。`wagner` 的实测 2 仍与之不符，结论不变：标签完全不影响计分。
- **预期**：`CharacterPanel.tsx:81` 明写"多态性状的 Dollo … 按 Camin–Sokal 式不可逆近似打分（各枝可独立获得，禁止丢失/逆转）"；`wagner` 应为有序（`|i−j|`）。
- **归类**：**实现缺陷**（标签/UI 承诺与计分脱节；`presetCostMatrix('dollo',k)` 本身也只适用于二态）。
- **修复建议**：三选一，并在 UI 同步：
  1. 无矩阵时按标签取默认矩阵：`wagner` → `presetCostMatrix('wagner',k)`；`dollo`（k≥3）→ 新的 Camin–Sokal 矩阵（允许 `0→j` 的独立获得，禁止丢失/逆转），并把 `presetCostMatrix('dollo',k)` 从"只允许 0→1"改成 k 态版本；
  2. 若产品决定只支持二态 Dollo，则把 UI 文案改为"多态性状回退为 Fitch/无序"，并在分析结果中标注；
  3. 保留现状但移除 `model` 标签的误导性说明。
  注意：一旦挂上矩阵，CI/RI 会因 `ciRiApplies` 拒绝输出（见 #6），需同步文案。

---

### #6 【中｜成立】Dollo 性状仍输出 CI/RI，`RI` 可为负

- **模块/文件**：`stats.ts:67-69`（`ciRiApplies` 只看 `!costMatrix`，没排除 `model==='dollo'`）、`:111-115`（`steps` 用 Dollo 代价，`minSteps/maxSteps` 仍是 Fitch 口径）
- **复现输入**：`((A=1,B=0),(C=1,D=0))`，二叉 Dollo（k=2，无矩阵）
- **实测输出**（`probe_dollo3.ts`）：
  ```
  dollo      {"model":"dollo","steps":3,"ci":0.3333333333333333,"ri":-1,"minSteps":1,"maxSteps":2}
  unordered  {"model":"unordered","steps":2,"ci":0.5,"ri":0,"minSteps":1,"maxSteps":2}
  ```
- **预期**：CI、RI 定义在等权步数上，应 ∈ [0,1]；或像"带矩阵"一样拒绝输出。
- **影响**：`RI=-1` 直接进入面板，读者会得到不可能的保留指数。
- **归类**：**实现缺陷**（可见的错误数值）。
- **修复建议**：`ciRiApplies` 在 `model==='dollo'` 且实际走 Dollo DP（或干脆所有 Dollo）时返回 `false`；若要保留，需为 Dollo 定义专用的 `minSteps/maxSteps`。补测试断言 `0 ≤ ri ≤ 1`。

---

### #7 【低｜部分成立】`tiePriority` 端到端无效

- **模块/文件**：`dtl.ts:212-218`（`withAlt` 只按优先级筛选顺序）、`:236-239`（只校验 `length===3`）、`:490-527`（`cell.kind` 由求值顺序决定：dup 先占位，sigma/transfer 仅在**严格更小**时替换）、`:771`（`alternatives` 唯一写入点）；UI `ReconSolverSection.tsx:234-238` 只读 `scenario.ambiguous.length`；导出 `reconExport.ts:157` 会打印 `tiePriority`。
- **触发条件（修正后）**：存在**事件类平局**。实测：
  - `verify_round2.ts` 用默认 `δ=2, τ=3, λ=1` 扫描 5 个物种树 × 7 个基因树的 19 个合法组合，`ambiguous` **0 次**；
  - 只有 `δ=0`（`setReconCosts` 允许，只要 τ>0）时，`(A,B)` 物种树 × `(A,B)` 基因树才出现 dup/speciation 平局。
- **实测输出**（`verify_round2.ts`，species/gene 均为 `(A:1,B:1);`，costs `{dup:0, transfer:3, loss:1}`）：
  ```
  tp duplication>speciation>transfer cost 0 events {"duplication":1}
     ambiguous [{alternatives:["duplication","speciation"]}]
  tp transfer>speciation>duplication cost 0 events {"duplication":1}
     ambiguous [{alternatives:["speciation","duplication"]}]
  tp speciation>duplication>transfer cost 0 events {"duplication":1}
     ambiguous [{alternatives:["speciation","duplication"]}]
  malformed ['duplication','speciation','speciation'] -> cost 0
     events {"duplication":1}, alternatives ["duplication","speciation","speciation"]
  ```
  `cost`、`events`、`placements` 在三种优先级下完全相同；只有 `alternatives` 顺序变化，而没有任何代码读取该数组的内容（仅 `.length` 被 UI 用于显示歧义节点数）。畸形值（重复成员、缺 `transfer`）能通过长度校验，`withAlt` 的 `filter` 会把真实存在的 `transfer` 从 alternatives 中滤掉。
- **影响（修正）**：用户选择"transfer 优先"后，报告的事件仍是 duplication；导出报告却打印"duplication > speciation > transfer"或用户选的顺序，造成"报告声称的优先级未被求解器遵守"。由于默认代价下几乎无事件类平局，实际影响面小，级别由 **中降为低**。
- **归类**：**实现缺陷**（选项无用户可见效果）+ 输入校验缺陷。
- **修复建议**：
  - 若要保留该选项：在平局时按 `tiePriority` 选择 `cell.kind`/`reported` 事件（dup/sigma/transfer 的回溯逻辑不同，需要按选择重算 `argI/argJ/flip`），或在面板/导出中显示 `alternatives` 内容而不是只计数；
  - 校验 `tiePriority` 必须是三个事件类型的一个排列（去重 + 覆盖），畸形值拒绝或回退默认；
  - 若产品不打算实现，删除 UI 下拉框与导出行，避免"设置了但无效"。

---

### #8 【中｜成立】"应用最优解"丢弃 `GeneNodeAssumption.meta`

- **模块/文件**：`dtl.ts:920-936`（只保留 `speciesNode`/`event`/`branchFraction`/`transferDonor`，未复制 `meta`）
- **复现输入**：11 行假设均带 `meta:{confidence:'high',support:'fossil'}` 与 `branchFraction:0.4`，然后调用 `dtlScenarioToAssumptions(species, gene, scenario, prev)`
- **实测输出**（`probe_dtl2.ts`）：
  ```
  after apply: rows 11  with meta 0  with branchFraction 11
  ```
- **预期**：与 `reconciliation.ts:279-281`（`suggestLcaScenario` 显式保留 `keepMetaFrom` 的 `meta`）一致；`branchFraction` 已按"目标不变才保留"的规则处理，`meta` 没有理由更严格。
- **影响**：置信度/证据字段不可逆丢失（apply 之外无备份）；这是用户数据丢失，不只是显示问题。
- **归类**：**实现缺陷**（字段级数据丢失）。
- **修复建议**：在 `prev.speciesNode === place` 的分支里同时复制 `prev.meta`（可深拷贝），或至少保留并合并；补往返测试（apply 前后 meta 集合不变）。

---

### #9 【低｜部分成立】单末端基因树默认报"无可行协调方案"

- **模块/文件**：`dtl.ts:644-674`（根 cell 只在 `tipMap[gene.root] === species.root` 时为 0；`allowFreeRoot` 关闭时 `freeRoot=false`，`optimal=INF`）
- **复现输入**：species `(((A:1,B:1):1,C:1):1,(D:1,(E:1,F:1):1):1);`；gene `A;`；`tipOverride` 将唯一位点映射到物种末端 A
- **实测输出**（`probe_dtl4.ts`）：
  ```
  default:   无可行协调方案
  freeRoot:  cost=0 losses=0
  ```
- **判定修正**：这是**锚定根约定**的正常结果——`dtl.ts:654-668` 明确把 `allowFreeRoot` 设为 opt-in，默认要求基因根落在物种根；单末端基因树的唯一节点映射在 A，当然不可行。`cost=0` 的解存在，但它属于**自由根**约定，不能说"默认约定下也有 cost=0 的解"。因此这不是数值实现缺陷，而是：
  1. 退化输入的错误提示没有解释原因（用户不知道要开"自由根"）；
  2. 单节点基因树是否应被接受，产品上没有明确说明。
- **归类**：**模型假设差异 + UX/提示缺陷**，非实现缺陷。
- **修复建议**：在 `solveDtl` 入口对"只有一个基因节点"的情况给出专门错误/提示（说明锚定根约定与 `allowFreeRoot` 选项），或产品决定对单节点基因树自动使用自由根并在面板标注约定；补测试。级别由 **中降为低**。

---

### #10 【低｜成立】Dollo DP 遇到从根不可达的节点抛 `TypeError`

- **模块/文件**：`parsimony.ts:532-538`（`for (const n of Object.values(project.nodes))` 遍历全部节点，却按 `down` 表取值；`down` 只对可达的 `order` 赋值）
- **复现输入**：二叉 Dollo（k=2），两个末端均为 0，另加孤儿节点 `{parentId:'ghost', childrenIds:[]}`
- **实测输出**（`probe_dollo3.ts` / `verify_orphan.ts`）：
  ```
  model=dollo,     no matrix  : THREW Cannot read properties of undefined (reading '1')
  model=dollo,     + matrix   : THREW Cannot read properties of undefined (reading '1')
  model=unordered, no matrix  : no throw cost=0 feasible=true
  model=unordered, + matrix   : no throw cost=0 feasible=true
  model=wagner,    + matrix   : no throw cost=0 feasible=true
  ```
  说明"矩阵路径不抛"成立（非 Dollo 模型走通用矩阵/DP 路径）；但**给二态 Dollo 挂矩阵并不会切换到矩阵路径**（`:150` 只看 `model` 与 `k`），所以挂矩阵仍会抛。
- **影响**：`parsimony()` 抛未捕获 `TypeError`，调用方（分析面板/一致性分析）中断。`validateProject` 导入时会删孤儿，故主要影响程序化构造、测试夹具或未校验的内存文档。
- **归类**：**实现缺陷**（可达性受限）。
- **修复建议**：把 `:532` 的循环改为遍历可达的 `order`，或在 `down.get(n.id)` 前判空；若存在不可达节点，返回 `feasible:false` + 明确错误，而不是崩溃。补测试覆盖"孤儿 + 无强制 1 态"。

---

### #11 【低｜成立】基因树不可达节点被静默忽略

- **模块/文件**：`dtl.ts:282-323` 只对物种树做可达性检查；基因树无对应守卫，`dtl.ts:920-936` 因该节点既无 placement 也无 lossMark 而跳过
- **复现输入**：正常 4 末端基因树 + 一对孤儿节点（`parentId:null` 的游离子树，共 2 个节点）
- **实测输出**（`probe_dtl5.ts`）：
  ```
  unreachable gene node: error = (none) | nodes 9 | assumption rows 7 | cost 0
  unreachable SPECIES node: 物种树有 2 个无法从根到达的节点，请先修复树结构
  ```
- **预期**：与物种树一致，报结构错误。
- **影响**：整个基因分支静默消失，代价还显示 0；用户可能把"丢失数据"误读为"模型认为该分支无事件"。
- **归类**：**实现缺陷**（校验不对称 → 静默丢失）。
- **修复建议**：在 `solveDtl` 里对基因树做与物种树相同的 BFS 可达性检查；若 `visited.size < Object.keys(gene.nodes).length`，返回列出不可达 id 的结构错误。补测试。

---

### #12 【低｜成立】代价向量不校验：NaN / 负值

- **模块/文件**：`dtl.ts:232-239`（只 clamp `originCost`/`rootTransferCost`）、`:489-527`（`costs.dup/transfer` 裸用）
- **触发条件**：程序化调用；或 `.cladeforge.json` 里残留非法 `reconCosts`（`setReconCosts` 的校验函数全仓**从未被调用**，grep 仅命中定义；UI 的 `setCost` 虽拒绝非有限/负值，但预设与文件导入不经过它）
- **实测输出**：
  - `verify_round2.ts`（6 末端实例）：
    ```
    dup:NaN      -> error: 无可行协调方案
    transfer:NaN -> cost 2 events {"speciation":4,"duplication":1} losses 0
    dup:-5       -> cost -25 events {"duplication":5} losses 0
    loss:NaN     -> cost 2（与 baseline 相同；λ 本就不参与，见 #1）
    baseline     -> cost 2
    ```
  - `verify_round2b.ts`（4 末端实例，baseline 确实使用 transfer）：
    ```
    dup=4,transfer=1,loss=1   -> cost 2 events {"speciation":1,"transfer":2}
    dup=4,transfer=NaN,loss=1 -> cost 4 events {"duplication":1,"speciation":2}
    ```
    证明 `transfer:NaN` 不是"报错"，而是把转移**静默禁用**后仍返回一个"最优"解。
- **修正**：上一版示例 `cost=-15` 来自另一实例；本轮同一脚本复现为 `cost=-25`，结论不变。
- **归类**：**实现缺陷**（健壮性/诊断）。
- **修复建议**：在 `solveDtl` 入口校验 `dup/transfer/loss` 均为有限非负数，非法时返回明确错误（或调用 `setReconCosts` 统一校验）；在 `projectIO` 载入时校验 `reconCosts`；补测试。

---

### #13 【低｜成立】代价矩阵维度不匹配 / 负代价不校验

- **模块/文件**：`parsimony.ts:116-121`（`matrix?.[i]?.[j]` 越界即回落 Fitch）、`projectIO.ts:354-390`（只把非数字/NaN 修成默认值，不检查行列数，也不检查负值）
- **复现输入/输出**（`probe_costmatrix.ts`，3 态性状、末端 0 与 2）：
  ```
  short-matrix (2x2 for k=3) [[0,5],[5,0]] -> cost 1  feasible true   （0↔2 按 Fitch=1，用户写的 5 被忽略）
  correct 3x3 with cost 5                  -> cost 5
  no matrix (Fitch)                        -> cost 1
  ragged row                               -> cost 5  feasible true   （接受）
  negative cost -3                         -> cost -3 feasible true  （接受）
  forbidden diagonal                       -> cost 2  feasible true
  ```
- **预期**：维度不符应拒绝或补齐并报告；负代价应拒绝（否则"最小代价"可被负值刷低）。
- **归类**：**实现缺陷**（静默部分生效 → 用户矩阵与 Fitch 的混合计分）。
- **修复建议**：在 `projectIO` 载入与 `parsimony` 入口检查 `costMatrix.length === k` 且每行长度 `=== k`、每个元素为有限非负数或合法的 `Infinity`；不符时拒绝并给出明确错误，或补齐后记录 warning。补测试。

---

### #14 【低｜成立】Fritz–Purvis 的 p 值是未加 +1 的置换比例

- **模块/文件**：`stats.ts:1569-1571`
  ```ts
  // caper::phylo.d: Pval1 = P(random <= observed), Pval0 = P(BM >= observed).
  const pValue    = shuffleStats.filter((v) => v <  observedChanges).length / replicates;
  const pBrownian = bmStats    .filter((v) => v >  observedChanges).length / replicates;
  ```
- **复现输入/输出**：`probe_stats2.ts` 默认 500 次与 5000 次置换，`pValue` 均为 **0**；UI `AnalysisDialog.tsx:946` 用 `toFixed(4)` 打印 `0.0000`。
- **与 caper 的关系（本轮实证）**：`scripts/cross-check/fixtures/fritz-purvis.tsv` 本身含 `pValue=0` 的行（`balanced_clustered`），说明 caper 也会输出 0；`unequal_lengths` 的 `observed=1.3333` 也与手算一致。因此"忠实复刻 caper 的 0 值"成立，**不要求**改成 +1 校正；缺陷在报告层没有披露分辨率。
- **附注**：注释写 `<=`/`>=`，实现用严格 `<`/`>`。夹具由 `caper::phylo.d(permut=5000)` 生成，但仅凭数值无法区分两者（需要 caper 源码或精确平局样本）；无论哪种比较，`p=0` 的结论不变。注释与实现不符属文档问题。
- **归类**：**模型假设差异（复刻 caper）+ 报告层缺陷**。
- **修复建议**：保留 caper 口径的 `pValue`，但额外返回 `resolution = 1/replicates` 与 `atResolutionFloor`；UI 在 `pValue===0` 时打印 `< 1/(n+1)`（或 `< resolution`），不要打印 `0.0000`。若产品希望与仓内另两处置换检验统一，可另加 `pValueCorrected = (1+#extreme)/(n+1)` 字段，但不要覆盖 caper 兼容值。修正注释的 `<=`/`>=`。

---

### #15 【低｜成立】多歧 MRCA 上的横向移动少算损失

- **模块/文件**：`reconciliation.ts:140-154`（`descentLosses` 在 `parent === from` 时 `break`，排除端点的交叉点）、`:173-181`（横向 = 两条下降之和）
- **复现输入/输出**（`probe_minloss.ts`）：
  ```
  物种树：根 R 有 4 个末端子节点 A,B,C,D
  minLossesBetween(A,B) = 0   （应 2：C、D 两条空枝）
  minLossesBetween(R,A) = 0   （向下移动；按函数"端点排除"约定不单独判缺陷，仅列作对照）
  scenarioSummary(横向放置到 4 叉节点) = {"losses":0,"cost":0}
  二叉对照：A→B（MRCA=x, 2 叉）= 0（正确）
            A→C（MRCA=root, 2 叉）= 2（正确：经过 x 时丢 1，两侧共 2）
  ```
- **预期**：按同函数自述"跟随每个交叉点的真实 arity（m 叉交叉点丢 m−1 份）"，横向穿过 m 叉 MRCA 应丢 `m−2` 份（两个分支被使用）。四叉 A→B 应 2。
- **影响**：`scenarioSummary`/`validateScenario` 低估手工/建议场景的代价；不影响 DTL DP。
- **归类**：**实现缺陷**。
- **修复建议**：在 `minLossesBetween` 的横向分支补 MRCA 这一交叉点：`return descentLosses(a,u) + descentLosses(a,v) + Math.max(0, childrenOf(a).length - 2)`；或给 `descentLosses` 加"计入起点交叉点"的选项。补 3 叉/4 叉星形树测试。

---

### #16 【低｜成立】DTL Worker：静默降级与整份 Project 克隆

- **模块/文件**：`dtlAsync.ts:75-95`（构造失败 `catch` 只置 `workerUnavailable`，无 toast、无 console）、`:97-112`（任一次 `postMessage` 克隆失败即 `drainToSync` 永久关闭 worker）、`:115-135`（请求体由 `ReconSolverSection.tsx:80-89` 传入**整份物种 Project** + 一个基因文档）
- **实测输出**：
  - `verify_round2.ts`：
    ```
    no-Worker:        resultError=null cost=0 console.warn calls=0
    throwing-Worker:  resultError=null cost=0 console.warn calls=0
    ```
  - `verify_worker.ts`（独立进程，避免模块级 `workerUnavailable` 污染）：
    ```
    postMessage-throws: cost1=0 cost2=0 workersConstructed=1 postMessageCalls=1
                        console.warnCalls=1 warnArgs=[["[dtl] worker unavailable, fell back to sync:",{}]]
    ```
    说明：`postMessage` 失败路径会 warn（并异步 `notify.info` toast），且第二次求解直接走主线程；构造失败与 `typeof Worker === 'undefined'` 两条路径完全静默。
- **预期**：所有降级都应提示；`drainToSync` 已经弹 toast，构造失败分支漏了。
- **归类**：**实现缺陷**（可观测性/性能）。
- **修复建议**：
  - 构造失败的 `catch` 改为调用 `drainToSync(err)`（统一 warn + toast），或至少 `console.warn` + 一次性 `notify.info`；
  - `getWorker()` 在 `typeof Worker === 'undefined'` 时也做一次性提示（测试/SSR 环境可静默，但需可配置）；
  - 请求体只传求解所需字段（物种树 `nodes` 的 `id/parentId/childrenIds/branchLength/年龄`、`rootId`，加基因文档），避免每次克隆整份 `geneTrees/characters/analysisResults`；
  - 若产品接受"永久回退"，在 UI 上暴露该状态；否则允许重置 `workerUnavailable`。
- **附注**：主线程与 Worker **数值一致**（同一 `solveDtl`/`solveDtlWithPolytomies`、同一 `replicates/seed`、同一 options 映射、纯数据可克隆），本轮未发现偏差。

---

### #17 【中｜成立】重根把自定义连线改写成自环 / 重复连线

- **模块/文件**：`treeOps.ts:900-905`（`reattachNodeReferences`），调用点 `:679`（`rerootAtNode`）、`:848`（`rerootOnBranch`）
  ```ts
  for (const edge of project.customEdges) {
    if (edge.sourceId === fromId) edge.sourceId = toId;
    if (edge.targetId === fromId) edge.targetId = toId;
  }
  ```
- **复现输入/输出**（`probe_treeops3.ts`）：
  - `((A,B)X,C)R;` + 连线 `R→C`，`rerootAtNode(A)` → `[{sourceId:"aKA…", targetId:"aKA…"}]`（自环）
  - `X→R`、`X→C` 经重根 → 两条完全相同的 `X→C`
- **预期**：重映射后消解为一条或删除——`treeOps.ts:2366` 的 `addCustomEdge` 明确拒绝 `sourceId===targetId`，也不允许重复。
- **影响**：画布画出自环/重复边，`edgeCount` 多算；直到下次加载才被 `validate.ts:73-79` 丢弃，并给出误导提示"端点已不存在"。
- **归类**：**实现缺陷**（`treeOpsReview.test.ts:422` 只验证端点能重映射，未覆盖两端碰撞）。
- **修复建议**：在 `reattachNodeReferences` 重映射后做一次清理：删除 `sourceId===targetId` 的边，按 `(source,target)` 去重（保留/合并 style 与 label），或把碰撞边改挂到最近的存活祖先并记录提示。补"旧根-新根/旧根-存活子"两类测试。

---

### #18 【低｜成立】重根后同一节点可挂两个校准点

- **模块/文件**：`treeOps.ts:907-909`（旧根校准点的 `nodeId` 改成 `targetId`，不检查目标是否已有校准点）；`addCalibrationPoint`（`:2908`）本身也不去重
- **复现输入/输出**（`probe_treeops4.ts`）：
  ```
  ((A,B)X:2,C)R，R=[90,110]、X=[40,60]，rerootAtNode(X)
  calibrationPoints = 2  ["ROOT[90,110]","ROOT[40,60]"]
  getCalibrationForNode(root) -> [90,110]（第一个）
  ```
- **代码证据**：`estimateAgesWithCalibrations` 用 `calibByNode.set(cp.nodeId, …)`（`treeOps.ts:2033-2037`）逐条覆盖，重复时保留**最后一个** `[40,60]`；`getCalibrationForNode`（`:2931`）用 `.find` 返回**第一个** `[90,110]`。属性面板用前者、时间轴/画布遍历全部、计算用后者 → 显示与计算不一致。
- **预期**：`setCalibrationForNode`（`:2942`）与 `getCalibrationForNode` 都按"每节点一个校准"设计。
- **归类**：**实现缺陷**（读取口径冲突；也可视为"允许叠加"但必须统一）。
- **修复建议**：在 `reattachNodeReferences`/`setCalibrationForNode`/`addCalibrationPoint` 统一做冲突处理：目标已有校准点时取窗口交集，交集为空则报告冲突并保留目标值；或直接去重并把旧根的点丢弃（记录提示）。让所有读取方共用一个访问器。补测试。

---

### #19 【低｜成立】两节点树上 `rerootOnBranch` 丢掉一半树长

- **模块/文件**：`treeOps.ts:799-811`（把边拆成 `split*(1-f)` 与 `split*f` 两段）、`:840-850`（旧根被 `deleteNode(..., false)` 抑制）
- **复现输入/输出**（`probe_treeops3.ts`）：
  ```
  (A:4)R; rerootOnBranch(A, 0.5)
  ok=true, tree length 4 -> 2, root children 1
  ```
- **预期**：`treeOps.test.ts:578` 一类用例承诺"枝长随边迁移、树长守恒"；`treeOps.ts:836-839` 的注释也明确要抑制一元旧根、避免末端计数失真。
- **影响**：两节点树重根后丢一半枝长并造出一元根（新根只有 1 个子节点）；`midpointRoot` 对 `<3` 节点会拒绝（`:989`），此入口没有规模检查。
- **归类**：**实现缺陷**（边界条件）。
- **修复建议**：在 `rerootOnBranch` 入口对 `<3` 节点返回 `false`（与 `midpointRoot` 的 `too-small` 一致），或对两节点树特判：不抑制旧根、保持 `root→A` 的原长（必要时按 `f` 只调整根的位置而不丢长度）。补两节点测试。

---

## 4. 已撤销 / 降级 / 待确认

### 4.1 无整条撤销

本轮复核没有发现"完全不成立"的条目。上一版的 19 条全部至少部分成立。

### 4.2 降级与改写

| 条目 | 上一版 | 本版 | 原因 |
|---|---|---|---|
| #4 | 中 | 低 | 代价正确；`mpStates` 只被一致性分析的 C4 模糊提示消费 |
| #7 | 中，"任何平局" | 低，"事件类平局；默认代价 19 例 0 次" | 默认 δ=2 下扫描无平局；只有 δ=0 可构造；影响仅报告类 |
| #9 | 中，实现缺陷 | 低，"模型假设差异 + 提示" | 默认锚定根约定下"无可行"是正确结果；cost=0 属自由根约定 |
| #2 | "任一条 0 长枝两端冲突" | "两个观测由总长 0 的路径相连且冲突" | 单条 0 长枝 + 正常枝的对照似然有限（lnL=-1.386） |
| #5 | wagner 有序应为 4 | 应为 3 | 星形树 `0,1,2,0` 的根取 0/1 均得 3 |
| #12 | 负代价示例 `-15` | 同一脚本复现 `-25` | 实例不同，结论不变 |
| #14 | caper 同口径"待确认" | 夹具已有 `pValue=0`，口径可确认；R 源码级仍待确认 | `fritz-purvis.tsv` 的 `balanced_clustered.pValue=0` |
| #16 | 构造失败无 toast/console | 补充：`Worker` 未定义也静默；`postMessage` 失败会 warn+toast | 实测三种路径 |

### 4.3 仍待确认（受环境限制）

1. **R/ape/phangorn/caper 源码级对齐**：本机无 R/conda/iqtree，`scripts/cross-check/*.R` 未运行。Fritz–Purvis 已用仓库夹具反算（`observed=1.3333`、`pValue=0`），但 `ape::ace`/`phangorn::MPR` 的直接逐值对比仍待有 R 环境时补做。
2. **#16 的 toast**：Node 环境无 DOM/React，无法观测 `notify.info`；"无 toast"仅为代码证据（构造失败分支没有调用 `notify`），`console.warn` 已实测为 0。
3. **#17 的 `edgeCount` 多算**：画布渲染未挂载，属代码推断；自环/重复边本身已实测。
4. **#10 的"整块面板崩溃"**：实测为 `parsimony()` 抛 `TypeError`；是否被 React 错误边界接住取决于调用方，未做 UI 级验证。
5. **ASR 速率在饱和平台**：独立参考在 24 个随机树中内点速率相对误差 ≤1.4e-8，但饱和平台（`rate-upper-bound-unreached`）的落点不可比（本例最大相对差 4.21）；这是模型不可识别性，不是缺陷。

---

## 5. 已核对并判定"无缺陷"的部分（负结果，本轮复跑）

| 项目 | 方法 | 本轮结果 |
|---|---|---|
| Mk/ER 似然与全部节点边缘后验 | 独立 Python 前向-后向（含缺失、多态、零长枝、k=2..3、24 个随机树） | `|ΔlnL| ≤ 1.78e-15`、`|Δp| ≤ 4.44e-16`；内点速率相对误差 ≤1.4e-8；饱和平台差异不构成缺陷 |
| Sankoff 最优代价与 `mpStates` | 统一/非对称代价矩阵穷举（各 150 例） | `problems=0`（0 差异） |
| Dollo 最优代价 | 穷举全部 2^n 赋值 + "单次获得"约束（400 例） | `mismatches=0`；`changeBranches + 根增益 == cost` 成立（缺陷仅在 `mpStates`，见 #4） |
| 树拓扑不变量 | 320 例重根/中点根/外群根 + 240 例 insertParent/ladderize/删除末端/删除根/reparent/extractSubtree | `cases 320 problems 0`；末端距离、父子一致性、可达性、无环、叶集全部保持（**附带数据**见 #17/#18/#19） |
| 假设层 | capture/apply 往返、切层、复制层、删节点后回切、移除活动层 | 往返快照逐字节一致；孤儿事件被过滤；无数据丢失 |
| 事件因果环检测 | 9 种图（无环/自环/2 环/3 环/菱形/双根等） | 全部正确：无环返回 null，环返回闭合路径 |
| DTL cost 与回溯自洽 | 60 例随机二叉 | `cost == Σ事件·价 + λ·losses + fees` 成立；但 `losses` 恒 0（见 #1） |
| DTL 转移语义 | 代码 + 实例 | 转移价只收一次；禁止同点/向上转移；根费不会重复收 |
| Fritz–Purvis D 公式 | 反算 `fritz-purvis.tsv`（1/枝长加权均值） | `unequal_lengths` 手算 1.3333 与夹具一致；零散度、零枝长、奇异分母均有守卫；`pValue=0` 与夹具一致 |
| 既有测试 | `npx vitest run` | 1532 通过 / 2 失败（`src/ui/fileMenu.test.ts`，英文标签断言，非模型层） |

---

## 6. 附录：范围外的相邻发现（供参考）

1. `treeOps.ts:2156-2195`（`estimateAgesWithCalibrations`）：抬高父节点后会产生**未被修复也未归因**的父子年龄倒挂。实测 `(((A,B)Y:1,C)X:1,D)R` + `Y=[50,50]`、`D=[3,3]` → `X=50` 而父 `R=3`，`validateTimeData` 报 `Node "X" (age 50) is older than its parent "R" (age 3)`，但 `conflicts` 里只有 D、Y（这两个窗口其实都被满足）。行 `:2164` 的 `if (!calibByNode.has(id)) continue;` 让"自身无校准点的父节点"跳过复查。
2. `treeOps.ts:2087-2098,2187-2193`：`CalibratedAgesResult.filled` 会重复记录同一节点（实测 5 节点得到 6 条记录、根出现两次），`CommandPalette.tsx:148` 直接用 `filled.length` 显示"N 个节点更新"；`applyWindow` 在夹紧**之前**就 push `conflicts`，导致窗口最终被满足仍报冲突（实测 `Y=[5,5]→5`、`C=[1,3]→3` 却被列为 2 处冲突）。
3. `stats.ts:896-900`：多歧树上 `yuleBalanceZScores().colless.z = NaN`（`collessApplies=false` 时仍返回 `NaN`，`JSON.stringify` 后为 `null`），UI `AnalysisDialog.tsx:929` 直接 `toFixed(3)` 打印 "NaN"。
4. `asr.ts:346-357`：上行传播用的是 `M[i][j]`（`i` 为子状态、`j` 为父状态），即转移矩阵转置。ER 下矩阵对称，**当前无影响**；一旦实现 SYM/ARD 会立即产生错误后验。
5. `asr.ts:1013-1061`：`sampleStochasticMap` 的 `perBranchChanges` 是**跨样本累加**而非每样本均值（字段名与 `meanChangesPerSample` 并列易误用）；当前唯一消费方只统计 `>0` 的分支数，故未产生可见错误。
6. `treeOps.ts:2283-2290`（`sortTipsByCharacter`）的 DFS 无访问集守卫：静态审查认为环状 `childrenIds` 会导致 `RangeError`，**本次未能复现**（构造环后调用未抛错），仅记录待查。

---

## 7. 复现方式

所有探针脚本都在 `/tmp/cf/`（仓库副本，未写入工作区）：

| 脚本 | 覆盖 |
|---|---|
| `probe1.ts` | ASR 零长枝/单节点/两节点/冲突（#2） |
| `asr_dump.ts` + `asr_ref.py` | ASR vs 独立 Python 参考实现（负结果） |
| `probe_mp.ts` / `probe_dollo.ts` / `probe_dollo2.ts` / `probe_dollo3.ts` | Sankoff/Dollo 穷举对照、`mpStates`（#4）、k≥3（#5）、CI/RI（#6）、孤儿节点（#10） |
| `probe_dtl2.ts` / `probe_dtl3.ts` / `probe_dtl4.ts` / `probe_dtl5.ts` | λ 失效（#1）、多歧 joiner（#3）、tiePriority（#7）、meta 丢失（#8）、单末端（#9）、不可达基因节点（#11）、自洽性（负结果） |
| `probe_costmatrix.ts` | 矩阵维度/负值（#13） |
| `probe_minloss.ts` | 多歧横向移动损失（#15） |
| `probe_treeops.ts` / `probe_treeops2.ts` / `probe_treeops3.ts` / `probe_treeops4.ts` | 拓扑不变量（负结果）、自定义连线自环（#17）、双校准点（#18）、两节点重根（#19）、年龄倒挂（附录） |
| `probe_layers.ts` / `probe_events.ts` | 假设层往返、事件环检测（负结果） |
| `probe_stats2.ts` | Fritz–Purvis p 值（#14）、Colless NaN（附录） |
| `verify_round2.ts` | #7 平局扫描/δ=0 平局、#12 代价向量、#16 三条降级路径、#2 profile 标志 |
| `verify_round2b.ts` | #2 单零长枝对照、#1 λ 全场景恒等、#10 矩阵/Dollo 路径、#12 transfer 被实际使用 |
| `verify_round2c.ts` | #5 wagner 有序期望值、k=3 Dollo vs Camin–Sokal、零长枝触发条件 |
| `verify_orphan.ts` / `verify_worker.ts` | #10 各 model/矩阵组合、#16 `postMessage` 抛错（独立进程） |

运行方式：`cd /tmp/cf && npx vite-node <脚本>`。`/tmp/cf` 为工作区副本 + `npm ci`，工作区本身零改动。
