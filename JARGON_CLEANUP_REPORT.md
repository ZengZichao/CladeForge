# CladeForge 用户文档「开发黑话」清理报告

日期：2026-12-15 · 分支：`trae/agent-214ba5702e891f60`（改动未提交）· 范围：README*、docs/*.md

## 1. 结论

- 用户可见的 5 份文档已完成逐处改写：`README.md`、`README_ZH.md`、`docs/MANUAL_EN.md`、`docs/MANUAL_ZH.md`、`docs/FORMAT.md`，共 213 行新增 / 211 行删除（`git diff --stat -- '*.md'`）。
- 改写原则是「换成生信用户能读懂的说法」，不是删词：CI/构建路径改成「官方发布流程」，schema 改成「文件格式版本」，debounce 改成「停止操作约 800 毫秒后写入」，invariant 改成「结果不随……改变」，DOM/SVG 掩膜改成「屏幕画面 / 绘制范围被限制在管道内」。保留的统计与算法名词（CI/RI、Mk、DTL、Jaccard、Holm–Bonferroni）按专业读者保留。
- 中英文同步：README 与手册的同一段落两侧同步改写；顺带修掉 3 处中英不一致（v0.3.1 说明、NeXML 表格重复行、`edge`/`custom link` 用词）。
- 未改动 `src/`：`git status` 只有上述 5 个 `.md`。UI 文案的同类问题单独列在第 6 节，交前端执行。
- 另有 5 份 docs 属维护者文档（见第 7 节），未改写，理由与其中的黑话一并列出，等确认。
- 第二轮补充了两项事实性修正：手册适用版本改为 v0.4.0；命令面板条数按代码实测统一为 56 条并写明统计口径（见第 9 节）。

## 2. 黑话清单（行号均为改动前的原文件行号）

### README.md

| 行 | 原词 | 建议改法（已执行） |
|---|---|---|
| 8 | `[![CI](…/ci.yml/badge.svg)]` | 删除 CI 徽章：对使用者无信息量 |
| 20 | Built on Tauri v2 + React 18 + TypeScript + Vite with a Rust backend | 改成「一切都在你自己的电脑上完成：不联网、不上传、无服务器、无需账号」 |
| 29 | log-space numerically stable | numerically stable even on large trees |
| 32 | schema documented in `docs/FORMAT.md` | format described in `docs/FORMAT.md` |
| 41 | structural sharing via Immer | (100 steps by default) |
| 67 | Artifacts are produced by `.github/workflows/release.yml` | Installers are built by the project's release process |
| 69 | rerooting invariants, NeXML namespace handling | the topology produced by rerooting, NeXML file compatibility |
| 72 | published with artifacts from `.github/workflows/release.yml` | published with installers built by the project's release process |
| 80 | built by hand rather than by `.github/workflows/release.yml` | packaged by hand rather than by the project's release process |
| 105–110 | web dev server / desktop dev build / type-check / TypeScript strict check / Vitest suite | 保留命令，注释改成「在浏览器中打开界面」「运行自动化测试」等；补一句「供熟悉终端的读者」 |
| 113–115 | Node floor … the same version CI builds with — see the note in `ci.yml` | the same version the official builds use |
| 127 | schema version `0.2.0` | file-format version `0.2.0` |

### README_ZH.md

| 行 | 原词 | 建议改法（已执行） |
|---|---|---|
| 8 | CI 徽章 | 删除 |
| 20 | 基于 Tauri v2 + React 18 + TypeScript + Vite 构建，后端使用 Rust | 改成「一切都在你自己的电脑上完成……无需账号」 |
| 29 | 对数空间数值稳定 | 大树上也保持数值稳定 |
| 38 | 基于 Immer 结构共享 | （默认 100 步） |
| 60 | 修复 A/B/C 三组实测确认缺陷、定根科学不变量 | 修复若干已确认的交互问题、重新定根后的拓扑正确性 |
| 61 | NeXML 命名空间、`.github/workflows/release.yml` | NeXML 文件兼容性、官方发布流程 |
| 63、69 | `.github/workflows/release.yml` | 官方发布流程 |
| 97 | 运行 Vitest 测试套件 | 运行自动化测试 |
| 102 | 与 CI 实际构建所用的版本一致……见 `ci.yml` | 与官方构建所用版本一致 |
| 114 | 架构版本 `0.2.0` | 文件格式版本 `0.2.0` |

### docs/MANUAL_EN.md

| 行 | 原词 | 建议改法（已执行） |
|---|---|---|
| 45–49 | `src-tauri/tauri.conf.json`、`bundle.macOS.minimumSystemVersion`、`LSMinimumSystemVersion` | 「11.0 是最低支持版本；v0.2.0 起安装包按此打包，旧系统不启动」 |
| 51–55 | `.github/workflows/release.yml`、`rustup target add …`、`lipo` | 「v0.3.1 由官方发布流程构建；双架构合一安装包可行但未验证」 |
| 63–64 | pre-built artifacts are produced from `.github/workflows/release.yml` | installers are built by the project's release process |
| 74 | run the Vitest suite | run the automated test suite |
| 78 | Rust toolchain ≥ 1.90 | Rust ≥ 1.90 |
| 145 | ~800 ms debounce、browser/Tauri local storage | about 800 ms after you stop typing、local storage on your machine |
| 152 | the inspector is unmounted … does not render invisibly | the inspector is closed … does not keep drawing off-screen |
| 171 | successes, degradations, failures | successes, warnings, failures |
| 209–216 | Custom Edges / edge | Custom Links / custom link（与 UI 术语表一致） |
| 238 | The layout is internal id `time-calibrated` | 删除（内部标识对用户无意义） |
| 260 | live on both sides of the WYSIWYG promise | applies both on screen and in the exported figure |
| 396 | push the tools below the fold | push the tools out of view |
| 413 | in **log-space** … prevent underflow | on log-transformed values … do not lose precision to extremely small numbers |
| 414 | invariant to the absolute scale of relative branch lengths | does not change when the branch lengths are rescaled |
| 418、426 | Degradation reported / no degradation warnings | Branch-length problem reported / no branch-length problem was found |
| 476、639 | edge counts | branch counts |
| 483 | imputed ones | branches filled in as 1 |
| 522 | ### DP Solver | ### Optimal-solution solver（并补一句动态规划的白话解释） |
| 544 | Polytomies break the lineage bookkeeping | A polytomy leaves the gene lineages ambiguous |
| 561 | 18 world px、SVG mask、「tubes ∪ hubs」 | 18 px、clipped so they cannot be drawn outside them |
| 565 | `branchFraction` | recorded as a fraction of its length（保留「写入项目文件」「`BF=`/`TD=` 标注」的事实） |
| 637 | number of edges from the root | number of branches from the root |
| 660、667、673 | node or edge / incoming edge / Custom edges | node or custom link / the branch entering a node / Custom links |
| 683 | part of the project schema | stored in the project file |
| 693 | NHX comments round-trip | NHX comments survive being read and saved again |
| 697 | 重复的 NeXML 表格行 | 删除重复行（与中文版对齐） |
| 699 | disables HTML5 drag-and-drop | blocks dropping files onto the window |
| 701 | `<input type="file">` | the browser's own file picker |
| 704 | busy veil | busy overlay |
| 713 | (jsPDF + svg2pdf.js) | 删除库名 |
| 714 | browser's canvas ceiling | the largest image the browser can render |
| 715 | baseline TIFF (RGBA)、X/Y resolution tags、raster pipeline | TIFF with an alpha channel、the file's resolution fields |
| 718 | its own schema `0.1.0` | its own version number `0.1.0` |
| 719 | single-gain Dollo DP | single-gain Dollo reconstruction |
| 743 | cloning the live DOM | copying the screen image |
| 803 | behind the unsaved-changes guard | asks you to confirm first if there are unsaved changes |
| 809 | The current schema version | The current file-format version |
| 811 | envelope、version-migration step、backfill with defaults、best-effort、re-stamping、validated | wrapper、upgraded … in one ordered step、filled in with default values、opened as far as possible、checked against（整段重写） |
| 817 | Adjacency map of all tree nodes | All tree nodes, keyed by id |
| 819 | Array of reticulation/special edges | The custom links you drew |
| 835 | structural sharing (Immer) | The history stores only what changed |
| 840 | never by a debounce timer | not an assumption that the write will succeed |
| 875 | numerical underflow | the likelihood values become too small to tell apart numerically |
| 893 | The parsers guard themselves before any data reaches the UI、project blob | Before any file content is displayed, CladeForge checks its size、project file |

### docs/MANUAL_ZH.md

| 行 | 原词 | 建议改法（已执行） |
|---|---|---|
| 45–53 | `tauri.conf.json`、`bundle.macOS.minimumSystemVersion`、`LSMinimumSystemVersion` | 「11.0 是最低支持的 macOS 版本……旧系统不会启动」 |
| 51–53 | 发布工作流、`rustup target add …`、`lipo`、非胖 arm64 | 官方发布流程、双架构安装包「可行但未验证」 |
| 61–62 | `.github/workflows/release.yml` | 官方发布流程 |
| 72 | Vitest 测试套件 | 自动化测试 |
| 76 | Rust 工具链 ≥ 1.90 | Rust ≥ 1.90 |
| 143 | 约 800ms 防抖、浏览器/Tauri 的本地存储 | 停止操作约 800 毫秒后写入、本机的本地存储 |
| 150 | 检视面板会被卸载以节省渲染开销 | 检视面板会被关闭，以免在屏幕外继续绘制 |
| 171 | 含成功、降级与失败 | 含成功、警告与失败 |
| 236 | 内部标识为 `time-calibrated` | 删除 |
| 258 | 阈值在所见即所得的两端都生效 | 该阈值在屏幕与导出图中都生效 |
| 411 | 在**对数空间**……防止大树下溢 | 在取对数后的数值上进行……不会因数值过小而丢失精度 |
| 412 | 与相对枝长的绝对尺度无关 | 枝长整体缩放时结果不变 |
| 418、426 | 降级类型 / 无降级告警 | 问题类型 / 未发现枝长问题 |
| 469 | 被校正的族、确定性配对键、族内 | 这组检验、固定的配对顺序、组内 |
| 476 | 以边数（拓扑层数）为单位 | 以枝数（拓扑层数）为单位 |
| 481 | 插补的缺失枝长 | 按 1 代入的缺失枝长 |
| 519–523 | ### DP 求解器 | ### 最优解求解器（补一句动态规划的白话解释） |
| 542 | 破坏谱系记账 | 让基因谱系的对应关系变得无法确定 |
| 559 | 18 世界像素、SVG 掩膜、「管道 ∪ 枢纽」 | 18 像素、绘制范围被严格限制在管道与枢纽之内 |
| 563 | `branchFraction` | 记录点击处在枝内的相对位置（保留持久化与 `BF=`/`TD=` 的事实） |
| 634、636 | 距根的边数、以边数为单位 | 距根经过的枝数、以枝数为单位 |
| 663–665 | 进入节点的边、PhyloRecViewer 风格的平滑三次曲线 | 进入节点的枝、平滑曲线 |
| 681 | 属于项目架构字段 | 保存在项目文件中 |
| 696 | HTML5 拖放 | 不允许把文件拖进窗口 |
| 698 | `<input type="file">` | 浏览器自带的文件选择框 |
| 710 | 由 SVG 栅格化、浏览器 canvas 上限 | 由 SVG 转换成的位图、浏览器能渲染的最大尺寸 |
| 711 | 无压缩基线 TIFF（RGBA）、栅格管线、X/Y 分辨率标签 | 未压缩、带透明通道的 TIFF、解析度字段 |
| 715 | 自有架构版本 | 自带版本号 |
| 740 | 非克隆实时 DOM | 不是直接复制屏幕画面 |
| 800 | 并带未保存更改守卫 | 若有未保存的更改会先请你确认 |
| 806 | 当前架构版本 | 当前文件格式版本 |
| 808 | 信封、版本迁移、按默认值回填、尽力打开、通过校验 | 外层包了一层、一步升级、按默认值补齐、尽量打开、通过检查（整段重写） |
| 813 | 邻接映射（parentId、childrenIds…） | 以 id 为键（父节点 id、子节点 id…） |
| 831 | 结构共享（Immer） | 撤销历史只保存改动过的部分 |
| 837 | 由防抖计时器猜测 | 而不是「假定写入会成功」 |
| 845 | 文档无法序列化 | 文档无法转成文本 |
| 865、872 | 破坏谱系记账、数值下溢 | 对应关系无法确定、似然值小到无法区分 |
| 890 | 解析器在数据进入界面之前先行设防 | 在把任何文件内容显示到界面之前，先检查它的大小 |

### docs/FORMAT.md

| 行 | 原词 | 建议改法（已执行） |
|---|---|---|
| 5–7 | Prose field reference … without reading the source | 「面向其他工具的作者，无需阅读源码即可读写」 |
| 19–21 | `version` — the schema version … best-effort basis | the file-format version … opened as far as possible |
| 25–29 | Schema version ↔ application version matrix、migration | File-format version ↔ application version、on load：upgraded |
| 32–34 | `PROJECT_VERSION` lives in `src/model/types.ts`、`__APP_VERSION__` | 删除内部常量名，改为「应用版本写入 `project.appVersion`」 |
| 44 | never a CSS variable | never a reference to a theme colour |
| 84–95 | ROUND-TRIP-CRITICAL、must survive … verbatim | must survive a load/save cycle unchanged |
| 130–153 | Non-finite numbers on the wire、revives as | Non-finite numbers in the file、reads back as |
| 155–159 | JSON Schema、single source of truth | machine-readable definition file (a JSON Schema)、the model code is the final authority |

## 3. 代表性前后对照

**A. 项目文件格式（MANUAL_EN §14，原 811 行）**

> 改前：The file is an envelope rather than a bare project … Reading runs an explicit, ordered version-migration step … all backfill with defaults … a file stamped newer than this build is opened on a best-effort basis … so a partially understood file cannot come back claiming to be migrated.

> 改后：The file wraps the project instead of holding it at the top level … When a file is opened, an older `0.1.0` file is upgraded to `0.2.0` in one ordered step: fields added since then … are filled in with their default values. A file written by a newer version than the one you are running is opened as far as possible, and the load report tells you so … so a file that was only partly understood is never reported back as if it had been fully upgraded.

**B. 自动保存（MANUAL_ZH 原 143 行）**

> 改前：自动保存（约 800ms 防抖）把整个工作区写入浏览器/Tauri 的本地存储……
> 改后：自动保存（停止操作约 800 毫秒后写入）把整个工作区写入本机的本地存储……

**C. 求解器章节（MANUAL_EN 原 522 行）**

> 改前：`### DP Solver`（DP 未解释）
> 改后：`### Optimal-solution solver` + 「The solver uses dynamic programming: it works through the tree one node at a time and keeps the cheapest combination of events for every possible placement, instead of trying every scenario.」

**D. README 首段（原 20 行）**

> 改前：Built on **Tauri v2 + React 18 + TypeScript + Vite** with a Rust backend.
> 改后：Everything runs on your own machine: the application sends nothing over the network and keeps your project files where you put them. There is no server component and no account to create.

**E. 发布说明（README_ZH 原 60–61 行）**

> 改前：修复 A/B/C 三组实测确认缺陷，并强化保存/标签状态、定根科学不变量、NeXML 命名空间、响应式/触控布局与 Markdown 渲染。预构建产物由 `.github/workflows/release.yml` 构建。
> 改后：修复若干已确认的交互问题，并加强了保存与标签页状态、重新定根后的拓扑正确性、NeXML 文件兼容性、自适应布局与 Markdown 渲染。归档于 10.5281/zenodo.24509529（见 Releases 页面）。

**F. 嵌套视图（MANUAL_EN 原 561、565 行）**

> 改前：clipped by an SVG mask to "tubes ∪ hubs" … the clicked within-branch position is recorded (`branchFraction`, 0 = parent end …)
> 改后：clipped so they cannot be drawn outside them even when zooming … the clicked position within the branch is recorded as a fraction of its length (0 = parent end …)

## 4. 附带修掉的中英不同步

1. README 与 README_ZH 的 v0.3.1 条目内容不一致（中文多出「A/B/C 三组」「Markdown 渲染」，英文多出 Zenodo 链接）→ 两侧统一，并补上归档链接。
2. MANUAL_EN 的导入表格有两行 NeXML（原 696、698 行），中文只有一行 → 删除重复行。
3. 英文手册用 `custom edge`，中文与 `docs/UI_GLOSSARY.md` 用「自定义连线 / custom link」→ 英文统一为 `custom link`；同时把树上的 `edge count` 改为 `branch count`（术语表禁用 edge 指枝）。

## 5. 未改动的内容

- 所有 `.ts` / `.tsx` / `.rs` / 配置与工作流文件。
- 统计与算法名词（CI/RI、Mk、DTL、Jaccard、Holm–Bonferroni、Pagel、RAINIEFF、Sackin/Colless）按生信读者保留；只把包裹它们的实现细节改写成白话。

## 6. UI 文案待改清单（交前端，本次未改 `src/`）

| 文件 | 位置（`src/ui/strings.ts`） | 键 | 原文 | 建议文案 |
|---|---|---|---|---|
| src/ui/strings.ts | 798 / 1846 | `asrNoWarnings` | 无降级告警 / No degradation warnings | 未发现枝长问题 / No branch-length problems found |
| src/ui/strings.ts | 799 / 1847 | `asrWarningCount` | `${n} 类降级告警` / `${n} degradation warning class…` | `${n} 类枝长问题` / `${n} branch-length problem class…` |
| src/ui/strings.ts | 806 / 1854 | `asrWarnInvalid` | 非有限枝长 NaN/∞（无效，以 1 代替） / non-finite branch length NaN/∞ (invalid, imputed as 1) | 枝长不是有限数值（NaN 或 ∞），已按 1 计算 / Branch length is not a finite number (NaN or ∞); treated as 1 |
| src/ui/strings.ts | 986 / 2028 | `analysisPermutationNote` | 检验族按固定键预先截取 / pre-specified on a fixed key | 检验哪几对由固定的配对顺序预先决定 / fixed in advance by a fixed pair order |
| src/ui/strings.ts | 1035 | `findReplaceFields` | 替换字段 | 替换范围 |
| src/ui/strings.ts | 744 / 1792 | `correlationNullMean` | 置换零分布均值 / null mean | 保留中文；英文改 mean of the shuffled null（零分布是统计术语，手册已解释） |
| src/ui/strings.ts | 114 | `saveFailedTitle` | 最新改动只在内存中 | （可选）最新改动尚未写入任何文件 |

注意：改动 UI 文案后须同步 `docs/UI_GLOSSARY*.md` 的禁用词表并运行 `npm test`（`src/ui/copyQuality.test.ts`）。

## 7. 按受众保留、待确认的文档

以下文档在 `docs/` 下，但读者是维护者/审稿人，其中的 gate、CI、fixture 等属于工作语言；机械改写会破坏它们与测试代码的对应关系，故本次未动：

| 文件 | 含有的开发词 | 说明 |
|---|---|---|
| `docs/UI_GLOSSARY.md`、`docs/UI_GLOSSARY_EN.md` | 闸门（gate）、`src/ui/copyQuality.test.ts`、`FORBIDDEN_ZH`、`S.nav.recon` 等键名、`fixture` | 规范文件，规定「术语表 ↔ 禁用词闸门」双向同步流程，删词会使流程失效 |
| `docs/GLOSSARY.md` | 闸门、`copyQuality.test.ts`、`UI_GLOSSARY:21` 行号引用 | 历史对照表，规则节面向维护者 |
| `docs/UI_STYLE_GUIDE.md` | `src/ui/strings.ts`、`tr()`、`aria-label`、WCAG token | 文案实现规范 |
| `docs/AI_PROVENANCE.md` | DeepSeek Harness、session logs | AI 使用声明，属治理文件 |
| `docs/verification/README.md` | Vitest、CI cross-check、fixture、SHA-256、`CLADEFORGE_TIMING_GATE` | 数值校验证据记录，精度本身就是内容 |

另：`SECURITY.md` 与 `CHANGELOG.md` 不在本次给定范围（前者含 `src-tauri` 路径、RUSTSEC/GHSA、Dependabot，后者是开发变更日志），未改动。

## 8. 仍存疑、需确认

1. ~~**手册适用版本与代码不符。**~~ 已修正：两份手册页首改为 v0.4.0（依据见第 9 节）。
2. ~~**命令面板条数。**~~ 已修正：按代码实测统一为 56 条，并补写统计口径（依据见第 9 节）。
3. **`sample / fixture` 这一行**（两份 UI 术语表）把测试用语 `fixture` 放进了面向用户的术语表；若确认要清理，建议删去该词、只保留「示例 / sample」。
4. **`edge` 与字段名。** 文档叙述已统一为 branch / custom link，但 `customEdges`、`CustomEdgeKind`、`defaults.edge` 是实际文件字段名，必须保留；若前端也要改字段名，需要 schema 迁移，不建议。
5. **统计术语的展开程度。** 「null distribution / test family / MP」等未逐句加注，担心手册变得冗长；若目标读者更偏实验生物学，可再加一段术语小注。
6. **CI 徽章删除**：README 顶部的构建状态徽章已移除；若发布流程要求保留，请告知，可换成不暴露内部工具链的「最新版本」徽章。

## 9. 第二轮：事实性修正与核对依据

### 9.1 手册适用版本 v0.3.1 → v0.4.0

改动：`docs/MANUAL_EN.md:5`、`docs/MANUAL_ZH.md:5`。

依据：`package.json:4` 为 `"version": "0.4.0"`，`src-tauri/tauri.conf.json:4` 同为 `0.4.0`；README 的「current revision」条目与 `docs/verification/README.md` 的快照也写作 v0.4.0。手册正文中其余 v0.3.1 均属历史发布说明（外观尺寸、构建方式），未改。

连带修正：改版后安装清单里仍写「v0.3.1：当前补丁版本」会与新页首冲突，故在「安装」清单补上 v0.4.0 为当前版本、v0.3.1 改为「上一补丁版本」，并把清单按版本从新到旧排列（两份手册的 Installation / 安装 节）。

### 9.2 命令面板条数：60 / 59 → 56

改动：`docs/MANUAL_EN.md` 命令面板段、`docs/MANUAL_ZH.md` 命令面板段。两侧同时写出总数、七个类别的分项数，以及统计口径。

核对方法与结果（`src/ui/CommandPalette.tsx`）：

- 命令表是 `useMemo` 内 `return [ … ]` 的一个字面量数组（第 170–465 行），共 **56** 个条目、56 个互不重复的 `id`；没有任何 `...spread`、条件展开或在数组之后 `push` 的追加，文件外也没有第二个命令来源（`CommandPalette` 仅在 `src/App.tsx:702` 挂载）。
- 按 `category` 统计：文件 19、编辑 5、视图 4、树操作 13、分析 5、协调 5、帮助 5，合计 56，与条目数一致。
- 唯一的下游过滤是搜索词（`filtered`，第 472–480 行）：查询为空时直接返回全部命令，因此 56 条在面板中都会列出。
- 其中 5 条树编辑命令带 `disabled: reconMode`（第 224、236、247、271、299 行），在协调工作区里显示为灰色但仍占条目；文档的统计口径已明确包含它们。
- 同时修正了原文「每条都带图标与键盘提示」的表述：并非所有条目都有快捷键，改为「每条带图标，有快捷键的条目同时显示按键提示」。

据此，英文原写 60、中文原写 59，均与代码不符，现统一为 56。若日后增删命令，只需同步这一句中的总数与分项数。
