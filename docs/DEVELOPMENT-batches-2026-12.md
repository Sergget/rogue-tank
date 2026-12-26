# 批次日志 — 2026年12月 (§4.218–)

## §4.218 校准探针瞄准死代码修复 + 测量工具自证 + 两条浏览器链长帧抖动修复 + 文档过期指针（2026-12-24）

**背景**：2026-11-19（§4.217）后停工 5 周，2026-12-24 复工复核。用户指认「先修适合 m4 修改的任务」——本条只收**机械可完成、验收明确**的四项；D5 干净重测、D2/D3 翻开关、内容量落地、MS4 资产探针需判断或裁定，不在本条。

**复核基线（改动前实测）**：`npm run check` 全绿；`npm test` 88 通过 / 0 失败；`npm run test:browser` **非稳定全绿**（r4 A1 与友军链 target-lost 抖动，见下）。

### 1) 缺陷一：校准探针的「瞄准」是死代码（§4.216 的修复从未生效）

- **病灶**：`scripts/measure-encounter-real.cjs` 的瞄准段用裸 `cam`，而 `tank_battle.html` 的内联脚本整体包在 IIFE 里（`tank_battle.html:779` 的 `(() => {`；`const cam` 在 `:826`）⇒ 页面内 `typeof cam === 'undefined'`（实测）⇒ 每 100ms 抛一次 `ReferenceError`，被 `catch` 吞成 `__AIM_ERR`，而汇总从不读它。**探针从来没有瞄准过**：炮塔始终指向固定的世界点，炮弹多数被掩体截停。
- **影响面**：§4.216 记的「探针从不瞄准…已修」实际未生效。**§4.216 / §4.217 与 `specs/combat/encounter-pacing.md` 中凡依赖玩家火力的读数一律作废**（§4.216「玩家火力落点验证：敌血 216→0、玩家开火 33 次」、§4.217「友军误伤修掉后复测：W1 打完守点剩 32/60」，以及 91s / ~280~300s / 50.5s 三组时长）。`guardHp=60` 的推导只数敌方发数（`FIRE=0` → 63 发 ≈ 60 点；`guardHp=3000` → 3000→2982/2983），**不依赖瞄准，结论保留**（仍单 seed，待多 seed 复核）。
- **修法**：① 用全局 `viewBounds`（`js/tank_camera.js:175`，页面每帧以 `viewBounds(cam)` 调用）钩子把相机引用捕获到 `window.__CAM`，装不上钩子直接抛错；② 瞄准段改读 `window.__CAM`，派发成功后计 `__AIM_OK`；③ 日志新增 `aimErr`（炮塔与最近敌人方向的夹角，弧度；无敌人记 -1）；④ 汇总新增**测量工具自证**三条——瞄准钩子零异常 / `FIRE=1` 时玩家开火 > 0 / 有敌人采样里炮塔对准率 ≥ 10%（阈值 0.2rad，样本 < 20 条只打印不判）——任一不成立即打印「探针自证失败 · 本次读数作废」并以**退出码 2** 结束；⑤ 文件头「无断言」表述改为「含自证」。
- **实测（seed 20261119，默认开关）**：修前 CAP=300s → W1 未清、玩家开火 185 次、炮口被掩体挡 507 次、击杀 2；修后 CAP=45s → 玩家开火 21 次、击杀 5、**炮塔对准率 96%（55/57）**、瞄准异常 0。**负向对照**（`tmp/` 副本故意不装钩子）：瞄准异常 165 次、对准率 0% ⇒ `✗ 探针自证失败`、退出码 2。

### 2) 缺陷二：r4 A1 与友军链 target-lost 是长帧抖动，不是回归

- **诊断**：r4 A1 失败时空格 keydown 已到达页面（capture 监听实证），但 `tryFirePrimary` 未被调用、炮塔角 650ms 内未更新 ⇒ 主循环在首波落地后的长帧里一帧都没跑（无头软件渲染），固定「按住 200ms + 等 150ms」被整段吞掉。友军链同理：任务状态机由主循环每帧推进（`tank_battle.html:7712`），固定等 400ms 不够。
- **非回归证据**：在 `84f9fba`（11-19 批次之前）上复跑，r4 A1 1 过 1 败、友军链 1 败；友军链在 `a99b3e7` / `3a23b30` 上通过（同一断言时过时败）⇒ 抖动与 11-19 两批无关。
- **修法（语义不变）**：r4 A1 改「短按 → 查计数 → 最多 8 次」（仍断言恰好 1 发；失败时附带 `_lastFireReject`）；友军链改条件等待（≤5s，仍断言 `blocked` + `target-lost`）。修后单跑 r4 / 友军链各 1 次全通过。

### 3) 文档过期指针

- `docs/PLAN.md` §1 行 7「节点任务类型体系…未排期」→ 已落地（M3-A~M3-H + M3-J 结构批，仅剩数值校准）；表头补「2026-12-24 复核指针」。
- `AGENTS.md` §3.7 与 `docs/DEVELOPMENT.md` §3.1 的「86 个 test + validate = 87 项登记」→ **87 + 1 = 88 项**（2026-12-24 实测 88 通过 / 0 失败）。
- `docs/DEVELOPMENT.md` §3.1 标题「截至 2026-11-02」→「2026-11-02 起，2026-12-24 复核」，并新增一条 2026-12-24 复核状态。
- `docs/specs/combat/encounter-pacing.md`：探针说明补「2026-12-24 起含自证；此前瞄准是死代码」，并在 11-02 口径告警后追加「本节全部历史读数出自从不瞄准的探针，一律不得作为验收依据」。

### 4) 验证

- `npm run check` → `All checks passed`（exit 0）。
- `npm test` → **88 通过 / 0 失败 / 88 项 / 184.4s**（exit 0）。
- `npm run test:browser` → **九链全绿**（smoke / r3 / run / r4 / ally / 3d / encounter / perf / replay3d，exit 0；r4 与 ally 是本条修后首次全链通过）。
- `node scripts/wiki-check.js` → `files=107 pages=78 links=1989 broken=0 anchors=994 anchorBad=0 path=0 struct=0 template=0`（exit 0）。
- 探针正 / 负向实测见 §1)（`CAP=45` 修复版 exit 1 = 45s 内未清场，属窗口不足；不装钩子的对照版 exit 2 = 自证失败）。
- **未做**：D5 干净重测（3 seed）、D2/D3 翻开关、D4 分档、内容量落地、MS4——均需判断或用户裁定，见 `docs/PLAN.md` §2.10 与 §2.8.6.1。

### 5) 过程教训

1. **「已修」必须有可失败的见证**：§4.216 的瞄准修复写完即宣告完成，但既没有自证、异常也被 `catch` 吞掉，死代码活了 5 周并污染了两批读数。修复类改动的验收判据是「把修复撤掉，验证必须变红」，不是「代码看起来对」。
2. **测量脚本里的 `catch` 会把「工具坏了」伪装成「读数」**：异常计数必须进汇总并能判失败，否则探针越坏越安静。
3. **断言里的固定等待在长帧环境是随机数**：状态机 / 异步状态类断言一律条件等待；固定等待只适合「本帧内同步发生」的事。
4. **页面 IIFE 私有变量不是全局**：`tank_battle.html` 内联脚本里的 `cam` / `mouseWorld` / `currentNode` 等在 `page.evaluate` 里不可见，测试与探针必须走 `__TEST__` 钩子或全局函数钩子（如 `viewBounds`）。

## §4.219 D5 干净重测建立唯一正式局基线：三 seed 全清场，中位 137.5s，仍低于 180s（2026-12-24）

**背景**：§4.218 修好探针瞄准与自证后，执行 `PLAN.md` §2.10 序 3。守军、防御点与节点类型开关保持关闭，不夹带 D2/D3 或内容量改动。

- **口径**：`CAP=360 SEED=<seed> PLAN=auto HEAL=1 FIRE=1 node scripts/measure-encounter-real.cjs`；节点 0、裸 URL、正式 `exterminate` 遭遇；`garrisonMode=false` / `garrisonFallbackSeconds=0` / `defensePoints.enabled=false` / `nodeKinds.enabled=false`，同屏上限 8、单节点总敌数钳 24。CAP=360 是为避免在 300s 验收边界截断。
- **实测**：seed 20261119 = 153.5s / 15 杀 / 4/4 波 / 68 发 / 对准率 97%；20261224 = 119.5s / 15 杀 / 4/4 / 50 发 / 94%；20261225 = 137.5s / 15 杀 / 4/4 / 56 发 / 93%。**三场全部 victory、瞄准异常 0、pageerror 0**；中位 **137.5s**，范围 **119.5~153.5s**。
- **时长分解**：`wave` 分别 124.1 / 85.7 / 104.6s，`lineHold` 14.8 / 16.6 / 14.6s，`telegraph` 7.7 / 10.4 / 10.5s。相位分项来自 0.5s 采样，不与单调时钟结局强行对齐。
- **结论**：D5 完成，唯一基线已写入 `specs/combat/encounter-pacing.md`，PLAN 序 3 删除并归档；MS3 的 180~300s 门**未达标**，#AB10 保持开放。按既定顺序下一批同批翻 D2/D3、再测三 seed；不直接照搬 7 波/31 敌旧 [PLACEHOLDER]，不堆敌人血量。
- **边界**：`HEAL=1` 分别回血 32 / 22 / 25 次，只证明内容时长代理能清场，**不证明自然生存**。正式标准局是 `lines` 模式，`lineHold` 等推进而非 3D `timed` 的固定 `breather`；`breather=0` 不得解释成没有非交战开销。
- **验证**：三个探针进程均 exit 0；原始日志在 `tmp/measure-clean-<seed>.log`（不入库）。本条无生产代码与测试改动，三链沿用 §4.218 的 2026-12-24 全绿记录；`node scripts/wiki-check.js` → `files=108 pages=78 links=1990 broken=0 anchors=994 anchorBad=0 path=0 struct=0 template=0`（exit 0）。

## §4.220 D2/D3 同批启用：守军 + 20s 兜底 + 防御点成为默认路径，三 seed 无软锁但时长门仍未达标（2026-12-24）

**前置**：§4.219 的 D5 三 seed 干净基线已完成。按用户 2026-11-02 裁定与 `PLAN.md` §2.10 序 4，只翻既定开关，不同时改内容量、D4 或节点任务类型。

### 1) 默认值与回归保护

- `RULES.encounter.garrisonMode`：~~`false`~~ → **`true`**；守军不再预写接战信息，反冲击前锋仍恒主动压上。
- `RULES.encounter.garrisonFallbackSeconds`：~~`0`~~ → **`20`**；守军未激活 20s 后注入玩家方位，配合前锋与出口解耦防软锁。
- `RULES.nodeMap.defensePoints.enabled`：~~`false`~~ → **`true`**；防御点在 covers 前选址并驱动工事、波次派生。
- `nodeKinds.enabled` 与各分型仍全 `false`；本批不把节点任务类型夹带启用。
- 旧路径保护不靠「默认恰好关闭」：`test-garrison-fallback` / `test-p2g-wiring` 显式测 `seconds=0` 保护消失与 `garrisonMode=false`；`test-defense-points` / `test-e2-defense-point-waves` 显式切 `defensePoints=false` 对拍冻结旧基线，结束恢复进程默认值。D2/D3 组合落位断言分别计算前锋 `aheadOffsetPx` 前出与守军原位，未放宽容差掩盖差异。

### 2) 同口径三 seed 复测

`CAP=360 PLAN=auto HEAL=1 FIRE=1`，与 D5 同探针、同 seed，仅默认开关态不同：

| seed | D5 关闭态 | D2/D3 默认态 | 差值 | 结局 / 清波 | 对准率 |
|---|---:|---:|---:|---|---:|
| 20261119 | 153.5s | **100.1s** | -53.4s | victory / 4/4 | 90% |
| 20261224 | 119.5s | **128.4s** | +8.9s | victory / 4/4 | 91% |
| 20261225 | 137.5s | **144.4s** | +6.9s | victory / 4/4 | 93% |

三场均 15 杀、瞄准异常 0、pageerror 0，无超时或软锁；分别回血 16 / 14 / 18 次。**现行默认中位 128.4s（范围 100.1~144.4s），较 D5 中位 137.5s 少 9.1s**；逐 seed 有增有减 ⇒ D2/D3 是守军/防御点语义落地，不是可靠的加时长杠杆。**MS3 的 180~300s 门仍未达标，#AB10 保持开放**；下一顺序为 D4 分档与内容量校准，不照搬 7 波/31 敌旧 [PLACEHOLDER]，不堆敌人血量。`HEAL=1` 仍不证明自然生存。

### 3) 探针汇总三处显示修正

D5 日志暴露三个不影响采样、但会误导判读的汇总问题：victory 时仍写「清场能力不足」、默认 `node.kind=null` 与导演 `exterminate` 被误报成局中换类型、119.5s 被格式化成「1分60秒」。分别改为按结局报喜/未清场、入口类型以 `kind || 'exterminate'` 比较、先四舍五入总秒再拆分分钟。D2/D3 日志已验证显示正常。

### 4) 验证与生命周期

- 四组定向测试（garrison fallback / p2g wiring / defense points / e2 defense point waves）均 exit 0。
- `npm run check` → `All checks passed`（exit 0）。
- `npm test` → **88 通过 / 0 失败 / 88 项 / 200.6s**（exit 0）。
- `npm run test:browser` → **九链全绿**：smoke / r3 / run / r4 / ally / 3d / encounter / perf / replay3d（exit 0）。
- `node scripts/wiki-check.js` → `files=108 pages=78 links=1989 broken=0 anchors=994 anchorBad=0 path=0 struct=0 template=0`（exit 0；含新增的 `archive/2026-12.md`）。
- 现行口径已同步 `specs/combat/encounter-director.md`、`specs/combat/enemy-ai.md`、`specs/combat/encounter-pacing.md`、`specs/map/defense-walls.md` 及 `specs/combat.md` §19 摘要；PLAN 序 4 已删除并归档，`#AB10` 未提前关闭。
- 同批工作流：用户指示「必要时使用子代理」，已写入 `AGENTS.md` §3.6；写域、单写者与统一验证纪律不变。

### 5) 独立只读复查（子代理，2026-12-24）

首次派发因推理网关 503 中断、无结论，重派后完成（只读，未改文件）。五个测试的默认值改写与「显式构造关闭态」未发现假绿或状态泄漏；三层防软锁保护中，反冲击前锋与 20s 兜底在默认配置下可达。结论与处置：

- **已修（判别余量）**：`test-e2-defense-point-waves.js` 的前锋落位断言容差 ±240 盖住了 260px 前出的大半，前出失效且被推离 ≥20px 时仍会通过。新增「前锋整体领先守军」对照（须 ≥ `aheadOffsetPx − 200`）。**负向对照实测**：人为让前锋不前出 ⇒ 领先量 260px → 0px、断言判红（103 通过 / 24 失败）；正常路径 127 通过 / 0 失败。
- **已入册 #AB19**：出口解锁判据要求存活守军全部被超时兜底注入过，而已经点亮的守军永远不会被注入 ⇒ 「已点亮但未形成交战」时第三层保险不生效。该判据出自 2026-11-01 P2-G 裁定 4，改动需用户确认，本条未动生产代码。
- **记录在 #AB19 内的覆盖缺口**：旧防线路径的出口可达性分支在默认翻转后不再执行；页面原版 `garrisonSoftlockEscaped` 没有执行级断言（现有测试测的是手写复刻）。


## §4.221 D4 同屏活体上限按难度分档：机制落地并完成标定，默认仍关闭，启用待用户裁定（2026-12-24）

**前置**：§4.220 之后按 `PLAN.md` §2.10 序 5 执行用户 2026-11-02 的 D4 裁定「低难度回收、高难度维持 8；先落机制、缺省等价 8」。细则归口 `specs/combat/encounter-director.md`「正式局扩展契约」。

### 1) 结论

- **机制已落地，默认关闭**：`RULES.encounter.aliveByDifficulty = { enabled: false, tiers: [{ upTo: 0.25, cap: 4 }, { cap: 8 }] }`，判定入口是纯函数 `aliveCapForDifficulty`（`js/tank_encounter.js`）。关闭态各难度一律等于 `standardScale.maxAlivePerWave`，行为与分档前逐字段一致。
- **标定值**：低档 = 难度 ≤ 0.25（新局的节点 0 与节点 1）取 4，更高难度取天花板 8。
- **实测效果有限**：低档 4 只把低难度节点的波次同屏峰值从 5 压到 4；清场用时中位 129.1s（分档）对 140.8s（默认），受伤回血中位 22.5 次对 20.5 次，差异落在同配置各局之间的波动范围内。D4 不是 D1 单节点时长的杠杆，180~300s 门仍归内容量校准。
- **是否启用为默认路径留待用户裁定**。按裁定原文只要求「先落机制、缺省等价 8」，而实测收益只有同屏少 1 辆，所以没有擅自翻转默认值；启用只需把 `enabled` 改为 `true`。（裁定结果见本节末尾的 2026-12-25 注记。）
- **天花板 8 在现行正式局里不起作用**：单波敌数由 `maxPerNode` 按防线均分后封顶在 4~6 辆，与难度无关。因此高档「维持 8」等价于不设限，低档只有取 4 或更低才有实际效果。

### 2) 实现要点

- **判定纯函数**：`aliveCapForDifficulty(difficulty, encRules)` 取第一个 `difficulty ≤ upTo` 的档的 `cap`，都不满足取末档；结果钳在 `[1, maxAlivePerWave]`。难度为 NaN、档位缺 `cap`、`tiers` 为空、没有该键等情况一律返回天花板，补投不会因上限异常而停摆。
- **页面统一入口**：`tank_battle.html` 新增 `waveAliveCapFor(difficulty)`，首批投送（波次落位块）与击杀后补投（`updateWaveReserve`）都走它。天花板的直接读取只保留在该入口的降级分支里（分档判定不可用时的回退）。
- **测试**：`test-encounter` ⑰ 共 17 条（关闭态等于天花板、标定值、边界含等号、非法输入退回天花板、越界钳制、不污染 RULES）；`test-e2-defense-point-waves` 新增 4 条页面接线断言（两处消费点经统一入口、天花板直读只在入口的降级分支且位于函数体内）。

### 3) 标定测量

**条件**：校准探针 `scripts/measure-encounter-real.cjs`，无头 Edge，串行单跑，`CAP=1300 PLAN=auto HEAL=1 FIRE=1 SKIP=1`，seed 20261119 / 20261224 / 20261225。分档组用 `TIERS=0.25:4` 在页面内临时打开分档，并在写入后整份读回比对。

| 组 | 局数 | 节点（难度） | 清场用时 | 波次同屏峰值 | 受伤回血 |
|---|---:|---|---|---|---|
| 分档（低档 4） | 3（全部完成） | 节点 0（15%）、节点 1（22%），共 6 个样本 | 116.5 / 192.3、137.0 / 131.4、125.5 / 126.8s，中位 129.1s | 6 个样本均为 4 | 19~26 次，中位 22.5 |
| 默认（关闭，等于 8） | 多局 | 节点 0、1，共 18 个完整样本 | 108.3~342.7s，中位 140.8s | 均为 5 | 16 个样本 9~87 次，中位 20.5 |
| 默认（关闭，等于 8） | 多局 | 节点 3（35%）8 个样本、节点 4（42%）2 个样本 | 节点 3 完整清场 3 次（217.7 / 235.4 / 401.3s）；节点 4 完整 1 次（153.4s，随后阵亡） | 均为 5 | — |

- **完成门「同屏峰值 ≤ 分档值」成立**：低难度 6 个样本全部为 4；高难度 10 个样本全部为 5，低于 8。
- **完成门「低/高难度各 ≥3 次」只部分成立**：低难度每组 ≥3 局；高难度到访 ≥3 局，但完整清场只有节点 3 的 3 次与节点 4 的 1 次，高难度的单节点时长没有建立起来。
- 默认组剔除帧耗时明显偏高（>200ms）且未完成的节点；401.3s 那一局帧耗时约 250ms，仅供参考。

### 4) 测量工具改动与测量局限

- **探针新增**：`NODES`（一局内连续推进的节点数）、`SKIP=1`（跳过非导演战斗节点）、`TIERS=<低档上限难度>:<低档上限>[:<高档上限>]`、`ALIVE`；未打满目标时回读页面里的节点账本；未完成节点打印卡住现场（导演阶段、玩家位置、出口位置、各防线 x、页面日志末尾）。
- **页面新增测试钩子** `__TEST__.jumpToNode(n)`：从战斗、结算或选卡态经白名单转移到 map 再进入指定节点，不结算、不发奖励。正式局每第 3 个节点是 Boss 节点，探针打不过去，没有它就到不了后段的高难度节点。
- **探针在连续节点模式下不可靠**：各轮共 24 局（含已作废的并行批次与试跑），其中 6 局中途停住。三种形态都已用现场数据确认，都是探针的局限，没有证据表明真人玩家会遇到同样的问题：
  - 清完一波后导演在 `lineHold` 等玩家推进，探针没有寻路，车头顶进建筑后出不来（页面日志连续「炮管贯穿建筑」）。已加卡住自愈：判定卡住时倒车 1.5s 并逐次加大纵向绕行偏移。
  - 最后一个敌人躲在建筑后、距离又在探针 600px 停车线以内时，探针原地朝建筑开火直到超时。已加交战卡住自愈：敌血 15s 不下降就贴近目标。
  - 低帧耗时下清场后开往出口仍可能停住，自愈未能覆盖。最后一局（帧耗时均值 244.6ms）即为此例。
- **帧耗时波动大**：同一探针串行单跑，节点帧耗时均值在 32~375ms 之间。并行跑两局时升到约 290ms，开火次数掉到单跑的十分之一，那批数据已作废。默认组在节点 3、4 多次阵亡，其中一局节点 3 的帧耗时为 375ms，不排除低帧率放大了阵亡。
- `HEAL=1` 仍是内容时长的代理口径，不证明自然生存。
- **对正式局的影响判断**：探针停住的现场里，导演状态与出口判据都符合现行设计（等玩家推进到防线前沿、清场后须自己开到出口）。没有据此新增 ISSUES 条目。

### 5) 验证与生命周期

- `npm run check` → `All checks passed`（exit 0）。
- `npm test` → **88 通过 / 0 失败 / 88 项 / 178.9s**（exit 0）。
- `npm run test:browser` → **九链全绿**（exit 0）。
- `node scripts/wiki-check.js` → `files=108 pages=78 links=1989 broken=0 anchors=994 anchorBad=0 path=0 struct=0 template=0`（exit 0）。
- 现行口径已同步 `specs/combat/encounter-director.md`；`PLAN.md` §2.10 序 5 已删除并归档，D4 决策行的「分档值待校准」改为标定结果；`DEVELOPMENT.md` §3 与 `AGENTS.md` §5 指针同步。下一步 = 序 6「MS3 内容量校准（D1 口径）」，#AB10 保持开放。

> **注记（2026-12-25 用户裁定）**：D4 分档**保持默认关闭**。现行正式局各难度的同屏活体上限因此都是 8，分档值（难度 ≤0.25 取 4）只作为已标定、未启用的配置保留在 `RULES.encounter.aliveByDifficulty`。

## §4.222 MS3 内容量校准：低难度节点落进 180~300s，高难度维持校准前总量（2026-12-25）

**前置**：§4.221（D4）之后按 `PLAN.md` §2.10 序 6 执行 D1 裁定「单节点 180~300s」。D5/D2/D3/D4 已完成；本批只改内容量（波数与单节点敌数），不动敌人血量、不动同屏活体上限。细则归口 `specs/combat/encounter-pacing.md`。

### 1) 结论

- **节点 0（难度 15%）已达标**：落地配置下 6 局 162.0~299.5s、**中位 214.0s**；`lineHold` 占比 6%~15%（门限 ≤25%）；`enemyClassProfiles[].maxHp` 无 `diff` 项。校准前默认是 108.0 / 113.0 / 125.5s（中位 113.0s）。
- **高难度维持校准前的单节点总量**：22 辆，从 5 波摊成 7 波。落地后节点 3、4 各一局清场，190.0s 与 287.8s，都在区间内；**各只有一局，样本不足以验收**。
- **做法与旧草案不同**：2026-10-28 的「7 波 / 31 敌」[PLACEHOLDER] 没有照搬——实测显示高难度每辆更耐打，敌数再多就超 300s 上界，所以低难度加量、高难度不加量。
- **完成门四项**（单节点 180~300s、理想天花板 ≥180s、喘息 ≤25%、`maxHp.diff` 为空）在节点 0 上全部满足；6 局里有 1 局（162.0s）低于 180s。

### 2) 落地参数

| 键 | 校准前 | 校准后 |
|---|---|---|
| `RULES.nodeMap.defensePoints.linesMin / linesMax` | 4 / 6 | **7 / 7**（各难度都是 7 波） |
| `RULES.encounter.standardScale.maxPerNode` | 24 | **35**（天花板） |
| `RULES.encounter.standardScale.maxPerNodeByDifficulty` | 无 | **`{ enabled: true, tiers: [{ upTo: 0.25, cap: 35 }, { cap: 22 }] }`** |
| `maxPerWave` / `maxAlivePerWave` / `diffCountScale` | 8 / 8 / 3 | 不动 |

- **判定**：`nodeBudgetFor(difficulty, standardScale)`（`js/tank_encounter.js`），与 D4 的同屏上限分档共用 `tierCapFor`；难度非有限数、分档关闭、缺键、越界档位一律退回天花板或被钳制。页面波次派生块经它取节点预算。
- **节点 0 / 1**（难度 0.15 / 0.22 ≤ 0.25）实得 27 辆 / 7 波，每波 3~5 辆；**节点 3 起**实得 20 辆 / 7 波。

### 3) 节点 0 标定数据

单节点模式、`CAP=600 PLAN=auto HEAL=1 FIRE=1`、seed 20261119 / 20261224 / 20261225；候选参数用探针 `OVR` 临时覆盖：

| 配置 | 波数 / 敌数 | 三 seed 用时 | 中位 |
|---|---|---|---|
| 校准前默认 | 4 / 15 | 108.0 / 113.0 / 125.5s | 113.0s |
| 6 点 / 上限 24 | 6 / 20 | 147.0 / 138.5s / 第三局探针卡住 | — |
| 6 点 / 上限 30 | 6 / 24 | 206.0 / 157.5 / 227.0s | 206.0s |
| 7 点 / 上限 35（临时覆盖） | 7 / 27 | 220.5 / 186.5 / 227.0s | 220.5s |
| 落地配置 | 7 / 27 | 162.0 / 207.5 / 299.5s | 207.5s |

- 落地配置与「7 点 / 上限 35」在节点 0 等价，合计 6 局全部 victory、27 杀、7/7 波。
- **同 seed 同配置的两组读数相差可达 58s**（220.5 对 162.0）：单局读数波动大，判读以中位为准。

### 4) 高难度节点（无卡牌口径）

探针 `NODE=3/4` 经 `__TEST__.jumpToNode` 直接进入后段节点，不带卡牌：

| 配置 | 节点 3（35%） | 节点 4（42%） |
|---|---|---|
| 不分档（32 辆） | — | 打到 28 辆时 303.8s 阵亡 |
| 高档 28 辆（7 波） | 109.8s 阵亡、13.1s 阵亡 | 打到 25 辆时 343.5s 阵亡、177.3s 阵亡 |
| 6 点 / 上限 30（28 辆） | 235.4s 阵亡、225.5s 阵亡 | 258.0s 清场、115.0s 阵亡 |
| **高档 22 辆（落地）** | **190.0s 清场**（20 杀） | **287.8s 清场**（20 杀） |

- 28 辆分到 7 波后每波 4 辆、重型占比高于校准前，实测比 6 波 28 辆慢得多（343s 对 258s）⇒ 高档取 22。
- 28 辆的各组共 9 局里 8 局阵亡；校准前的默认内容量下探针在节点 3、4 同样频繁阵亡（§4.221），阵亡不是内容量增加造成的。
- 高难度侧目前只有落地配置的两局清场记录，**不能据此宣称高难度达标**。

### 5) 测量工具与局限

- **探针新增**：`OVR`（按点分路径临时覆盖 RULES 并逐项读回自证）；`NODE>0` 改为真导航（`__TEST__.jumpToNode`，进入后重读类型自证，Boss 节点不适用）；卡住自愈（倒车 + 绕行）与交战卡住自愈（敌血 15s 不下降就贴近）在单节点模式下也生效。
- **卡住**：第一批候选实测因探针在 `lineHold` 卡住 400s 而作废，修正后 9 局里有 1 局仍卡住（6 点 / 上限 24 的第三局）。
- **波动**：同一配置的单局用时相差可达 58s；帧耗时在 32~375ms 之间波动，会放大阵亡与卡住。
- **口径**：`HEAL=1` 是内容时长代理，不证明自然生存；高难度节点为无卡牌口径，低估真实玩家的火力与耐久。

### 6) 验证与生命周期

- `npm run check` → `All checks passed`（exit 0）。
- `npm test` → **88 通过 / 0 失败 / 88 项 / 151.0s**（exit 0）。新增与改写：`test-encounter` ⑱ 12 条（节点预算分档，含 6 条负向）、⑯c 区间上界 24→35；`test-defense-points` ② 改为「校准后各难度 7 点」并加负向对照（旧口径 4~6 仍随难度变化）、⑨b 同步；`test-e2-defense-point-waves` 波数断言改为 7、新增 3 条页面接线断言（134 通过 / 0 失败）。
- `npm run test:browser` → **九链全绿**（exit 0）。
- `node scripts/wiki-check.js` → 全部通过。
- 现行口径已同步 `specs/combat/encounter-pacing.md`（新增「MS3 内容量校准」节）、`specs/combat/encounter-director.md`（数值沿革）、`specs/map/defense-walls.md`（点数与波数）；`PLAN.md` §2.10 序 6 已删除并归档；`DEVELOPMENT.md` §3 与 `AGENTS.md` §5 指针同步。`#AB10` **保持开放**：内容量已在节点 0 达标，剩余是自然生存未验证与高难度样本不足。下一步 = 序 7（M3-J 类型参数校准）。

## §4.223 M3-J 数值校准：四类型时长落值，突破时限 180→300，四项遗留待裁定（2026-12-25）

**前置**：§4.222（序 6）之后按 `PLAN.md` §2.10 序 7 执行 M3-J（`PLAN.md` §2.8.6.1 硬串行链链尾）。机制与类型专属几何早已落地（§4.203~§4.212），本批只做数值校准与收口，**`RULES.nodeKinds.enabled` 保持 `false`**（是否启用由用户裁定）。细则归口 `specs/combat/node-mission-types.md`「M3-J 数值校准」。

### 1) 结论

- **四类型挂钟中位都落进 D1 的 180~300s**：歼灭 214.0 / 264.5s（§4.222 六局 + 本批三局）、防御 **245.5s**、占领 **216.8s**、突破（逐点打穿）**184.5s**；防御 `breather` 13~17%（≤25%）。验收按挂钟（与 §4.222 同口径），游戏内时钟一并记录（见下）。
- **唯一改动的参数**：`breakthrough.timeLimitSeconds` 180 → **300**。逐点打穿实测 165~214s，180 会让「打得稳但慢」的玩家必然超时吃低分结算；取 D1 单节点上界 =「一个节点的时长预算到顶」。
- **维持原值**：防御波次 3~4、守点耐久 60、占领点数 2~3、读条 12s。读条曾试 15s，实测不支持（15s 三局游戏内时钟 122.1 / 142.2 / 316.0s，12s 一局 164.0s，波动远大于 9s 的差值），已回退。
- **负向门**：`enemyClassProfiles` 各档 `maxHp` 为纯数字倍率、无 `diff` 键（`scripts/test-map.js` M3-J 段，含防恒真自证）。
- **总开关仍关闭**：校准全程走 `?nodeKinds=all&forceKind=<kind>` 试玩入口，默认路径零行为变更。

### 2) 校准中修掉的问题（全部是测量工具，生产代码未动）

1. **探针贴守点站位导致「玩家几乎不开火」**。首轮基线里玩家 93s 只打出 5 发：守点是 130×96 的 solid 掩体，车体离它 25~42px，炮管稍一指向守点一侧就被 `fireTank` 的炮口贯穿预检判 `barrel-blocked`，**且每次被挡都白扣一整轮装填**。站位改为「守点朝最近敌人方向 170px」后同一 seed 打出 130 发。
2. **探针的绕行只会改目标 y 偏移**。目标在正前方很远时航向几乎朝 +x，被防线竖墙挡住后纵向分量只有百分之几，5s 窗口里 x 不动 ⇒ 偏移继续加大、方向继续翻转，在墙前来回摆（两局占领贴墙 900s）。改为**横向挪步**（倒车 1.5s → 直接开向横向路点 9s → 期间不再判卡住），开出口一段另改为**沿路面带**行驶（追敌时离开路面会钻进贴地图边缘的建筑群）。
3. **突破的「直冲出口」口径**。波次顺序推进，一路不回头只触发 1~3 波。缺省改为**逐点打穿**（有敌人追最近敌人、无敌人开向出口），`RUSH=1` 保留直冲作为下界读数。
4. **玩家阵亡的死因**。两局防御在 60~100s 阵亡而敌方主炮分桶里「打玩家」是 0。给探针加**玩家受伤账本**（包 `applyDamage`，记每笔伤害 + 调用栈）后确认：**溺毙**（探针追残敌开进水域、停在里面 8s），不是敌方火力，也不是生产缺陷；这两局作废不计。
5. **两个时钟**。主循环把 dt 钳在 0.2s/帧，无头环境帧耗时 32~660ms ⇒ 挂钟比游戏内时钟长约 19%（卡死局里挂钟 600s 只推进 180s 游戏时间）。突破时限比的是游戏内时钟，两个时钟现在都记录。

### 3) 读数（节点 0，seed 20261119 / 20261224 / 20261225，串行单局）

| 类型 | 有效局数 | 挂钟 | 挂钟中位 | 游戏内时钟 | 结局 |
|---|---|---|---|---|---|
| 歼灭（缺省路径） | 3（另 §4.222 六局） | 190.0 / 264.5 / 266.5s | 264.5s | 159.4 / 222.9 / 224.7s | 全胜 |
| 防御（4 波） | 6 | 200.8 / 230.5 / 242.5 / 248.5 / 310.5 / 327.5s | **245.5s** | 175.9 / 210.1 / 290.2s | 全胜；另 2 局探针溺毙作废 |
| 占领（3 点 × 12s） | 4 | 155.5 / 202.0 / 231.5 / 280.3s | **216.8s** | 164.0s（1 局） | 全胜 |
| 突破（逐点打穿） | 6 | 165.0 / 172.0 / 172.5 / 196.5 / 208.0 / 214.0s | **184.5s** | 144.0 / 171.8 / 185.8s | 全胜 |
| 突破（直冲，`RUSH=1`） | 3 | 51.0 / 59.0 / 95.5s | 59.0s | — | 全胜，只触发 1~3 / 7 波 |

守点压力（防御）：探针正常还手时守点只挨 1~6 发（60 → 56~59），离开守点追残敌时 13~17 发，完全不还手时单波 63~64 发 ⇒ 60 的语义是「放着不管第一波内被打穿，回防就守得住」。2026-11-19 的「单波 ≈ 17~18 发」是单 seed、探针被守点挡住炮管时的读数，已被 D2/D3 启用后的内容量取代。

### 4) 遗留项（需裁定，本批不解决）

1. **突破直冲出口只有 51~95.5s**：这是「可打可绕」设计的直接后果；逐点打穿才是典型时长。要让拦截真正拦住玩家属设计改动，文档无判据。
2. **防御 `ringSectorsMin/Max` 在 D3 防御点启用后不生效**：波次落位走防御点锚点，`bearing` 只在无锚点的回退路径里被读，来袭方向实际全部来自推进轴前方。「环带 2~4 向」与 D3 的落位口径冲突。
3. **占领快局天然短于歼灭**：胜利条件是「拔满点」而非「清完波次」，最快一局在第 4 波就结束（游戏内时钟 122~142s）。读条加长只增加纯等待。
4. **得分倍率 / 抽样占比 / 奖励权重 / 流派主场判据**仍是 `[PLACEHOLDER]`：需要「同 seed 下不同构筑的对照」或「整链节奏」测量，本探针（单构筑、单节点）测不了。

### 5) 验证

- `node scripts/check-html.js` → `All checks passed`（exit 0）；`tsc --noEmit` 零输出（exit 0）。
- `npm test` → **88 通过 / 0 失败 / 88 项 / 153.2s**（exit 0）。新增 `scripts/test-map.js` M3-J 段 10 条：落值 5 条（防御波次 3~4 / 守点耐久 60 / 占领点数 2~3 / 读条 12s / 突破时限 300）+ 下限护栏 3 条 + 堆血量禁区负向 1 条 + 防恒真自证 1 条。
- `npm run test:browser` → **九链全绿**（exit 0，0 条 FAIL）。
- `node scripts/wiki-check.js` → `files=108 pages=78 links=1992 broken=0 anchors=997 anchorBad=0 path=0 struct=0 template=0`（全部通过）。
- 现行口径已同步 `specs/combat/node-mission-types.md`（新增「M3-J 数值校准」节；适用版本改为混装——机制与时长类参数为现行、得分/抽样类仍设计预留）；`PLAN.md` §2.10 序 7 已删除并归档（`docs/archive/2026-12.md` + `docs/ARCHIVE.md` 索引）；`DEVELOPMENT.md` §3 与 `AGENTS.md` §5 指针同步。`#AB10` **保持开放**（两个未关闭原因不变：自然生存 `HEAL=0` 未验证、高难度样本不足）。下一步 = 序 8 车库武器固化（D6，已裁定、未排期）。

## §4.224 车库武器固化 · 第一批：外部 JSON 契约层（availability / 武器锚点）登记与入库校验（2026-12-25）

**前置**：§4.223 收口后按 `PLAN.md` §2.10 序 8 开工（D6：车库武器固化排在 MS3 之后、M2 之前）。`specs/editor/designer-weapon-config.md`「实施入口」把顺序定死——先契约与 schema，再改运行时，最后批量填数据；本批只做第一步。细则归口 `specs/editor/designer-weapon-config.md`。

### 1) 结论

- `js/tank_schema.js` 新增契约登记（`AVAILABILITY_KEYS` / `CONTRACT_FIELDS`）与纯函数 `validateTank(spec)`（返回 `{ ok, errors }`）。
- `server.js` 在 `POST|PUT /api/tanks/<id>` 入库前调 `validateTank`：不通过返回 400 且**不落盘**；cards / bosses 仍走原有「JSON 合法即可」口径。
- **运行时零改动**：三池过滤（玩家车库 / 友军池 / 敌方池）与「弹道起点跟随锚点」都没接；六个运行时模块的代码里不出现契约字段名（`test-schema` ②b 锁住，防半落地）。
- 既有 6 台不带契约字段 ⇒ 全部通过校验，行为与改动前逐位一致。

### 2) 契约规则

- `availability`：整块缺省合法（= 全 `true`）；一旦出现必须**恰好三个布尔**——缺键、未知键（防拼错键名静默放行）、非布尔值一律拒绝。
- `appearance.primaryWeapon.muzzleAnchor` / `appearance.secondaryWeapon.mount` / `.muzzleAnchor`：出现时必须是 `[x, y]` 两个有限数字；`appearance.secondaryWeapon.angle`：有限数字；父级块（`appearance` / `primaryWeapon` / `secondaryWeapon`）出现时必须是对象；`appearance` 下其它子键（既有 6 台的 `cupola` / `engineDeck`）不受影响。

### 3) 验证

- `node scripts/check-html.js` → `All checks passed`（exit 0）；`tsc --noEmit` 零输出（exit 0）。首轮 `tsc` 报 2 条 `TS2339: Property 'availability' does not exist on type 'object'`（JSDoc 标 `object` 的参数不能直接点取属性），改为过 `isPlainObject` 后取别名，修复后复跑零输出；其余三链在修复后重跑。
- `npm test` → **89 通过 / 0 失败 / 89 项 / 165.5s**（exit 0）。新增 `scripts/test-schema.js` 38 条：契约登记 3、既有 6 台零回归 4、运行时未读契约字段 1、正向 4、负向 19 + 防恒真 1、服务端真实 HTTP（非法 400 不落盘 / 合法 200 落盘 / 清理）6。
- `npm run test:browser` → **九链全绿**（exit 0，0 条 FAIL）。
- `node scripts/wiki-check.js` → `files=108 pages=78 links=1992 broken=0 anchors=997 anchorBad=0 path=0 struct=0 template=0`（全部通过）。
- 现行口径已同步 `specs/editor/designer-weapon-config.md`（适用版本改混装，两项契约字段标「契约层已落地」）与 `specs/combat/weapon-binding.md`（落地状态例外注记）；`PLAN.md` §2.10 序 8 完成门已按实施入口拆成五批；`DEVELOPMENT.md` §3 与 `AGENTS.md` §5 指针同步。

### 4) 后续批次（`PLAN.md` §2.10 序 8 已按实施入口拆成五批）

② 设计器面板与导出（三个勾选框 / 锚点控件）→ ③ 运行时读取点（`availability` 三池过滤互不串扰、锚点弹道与特效起点、缺省回退 `gunTip` 逐位一致）→ ④ 型别池 6 型 / 右键交互 / smoke 标配 / 反炮兵雷达 → ⑤ 22+4 配表。

## §4.225 车库武器固化 · 第二批：设计器面板与导出（availability 三勾选框 / 武器锚点控件）（2026-12-25）

**前置**：§4.224 契约层落地后按 `PLAN.md` §2.10 序 8 续做第二批。细则归口 `specs/editor/designer-weapon-config.md`——「锚点坐标帧与导出规则」是四个锚点字段坐标帧的唯一口径。

### 1) 结论

- `js/tank_schema.js` 新增契约字段的规范化读写纯函数：`normalizeAvailability` / `availabilityForExport` / `emptyWeaponAnchors` / `normalizeWeaponAnchors` / `weaponAnchorsForExport`；设计器读、写都走它们，页面不自己拼锚点键名。
- `tank_designer.html` 新增两块面板并引入 `js/tank_schema.js`：数据 Tab「阵营可用性」三勾选框；外观 Tab「武器锚点」（主炮炮口锚点 + 副武器安装点 / 朝向 / 发射点，每个字段一个勾选框，勾选才导出）。
- `designer.js`：载入归一、导出写键（全缺省不写）、画布标记（品红 = 主炮炮口锚点；青色 = 副武器安装点 / 朝向 / 发射点）、「取炮口尖端」、坐标框填非数字时恢复上一个有效值、保存前 `validateTank` 自检（不通过停在面板提示，不发请求、不降级下载）。
- **运行时零改动**：三池过滤与锚点弹道起点仍未接，`test-schema` ②b 继续锁住六个运行时模块不出现契约字段名；既有 6 台不带契约字段，导出逐键不变。

### 2) 本批补定的口径（2026-10-29 裁定未覆盖，待用户复核）

- `secondaryWeapon.muzzleAnchor` = **部件局部帧**（原点 = `mount`，+X 沿 `angle`）；`secondaryWeapon.angle` = **弧度**（界面填角度）。理由：自动塔绕安装点旋转，锚点必须跟着部件走。
- `primaryWeapon.muzzleAnchor` = 炮塔**作者局部帧**（与 `turret.verts` 同坐标系）；运行时 `applyTankConfig` 会把 verts 平移到「原点 = 旋转轴」，第三批读锚点须做同样的 `-axis` 平移。

### 3) 验证

- `node scripts/check-html.js` → `All checks passed`；`tsc --noEmit` 零输出（首轮 `tsc` 报 1 条 `TS2739`——`{}` 不能当三键对象返回，改为逐键字面量返回；测试里点取 `object` 块属性报 3 条 `TS2339`，过 any 别名；修复后复跑零输出）。
- 首轮全量链 `test-ui-tokens` 判 `tank_designer.html` 字号回潮（裸 `10px` 42 次 > 上限 39）：新增三段提示改用最小字号令牌 `var(--fs-xs)`（11px），复跑通过；页面其余提示未动。
- `scripts/test-schema.js` → 68 条全过（新增 ⑥ 规范化读写 23 条、⑦ 设计器接线 7 条）。
- `npm test` → **89 通过 / 0 失败 / 89 项 / 162.0s**（exit 0）。
- `npm run test:browser` → **九链全绿**（exit 0，236 条 PASS / 0 条 FAIL）。
- 浏览器实测（一次性脚本 `tmp/designer-verify.cjs`，未登记进测试链）：无头 Edge 打开设计器 19 项全过——初始态、Tab 归属、旧车零污染（tiger-I 改名保存后无 `availability` / 锚点块、外观层逐键不变）、「取炮口尖端」、导出三布尔与三锚点、朝向 30° → `0.5235987755982988`、清空坐标框恢复、载入回填、载入→保存逐键不变、全部关掉后不写任何契约键；控制台无错误（仅 7 条 `assets/tanks/*.png` 404，属「本仓库不出图」的既有噪音）。探针文件已清理。
- `node scripts/wiki-check.js` → `files=108 pages=78 links=1991 broken=0 anchors=999 anchorBad=0 path=0 struct=0 template=0`（全部通过）。
- 现行口径已同步 `specs/editor/designer-weapon-config.md`（新增「锚点坐标帧与导出规则」、落地状态表更新）、`specs/editor.md` §9 摘要（改「部分落地」）、`specs/editor/designer.md`（新增「契约字段面板」小节）；`PLAN.md` §2.10 序 8 完成门第 ② 项标 ✅、`DEVELOPMENT.md` §3 与 `AGENTS.md` 指针同步。

### 4) 后续批次

③ 运行时读取点（`availability` 三池过滤互不串扰、锚点弹道与特效起点、缺省回退 `gunTip` 逐位一致）→ ④ 型别池 6 型 / 右键交互 / smoke 标配 / 反炮兵雷达 → ⑤ 22+4 配表。

---

## §4.226 车库武器固化 · 第三批：运行时读取点（availability 三池过滤 / 武器锚点弹道与特效起点）（2026-12-25）

**前置**：§4.224 契约层、§4.225 设计器面板与导出落地后按 `PLAN.md` §2.10 序 8 续做第三批。细则归口 `specs/editor/designer-weapon-config.md`——「阵营可用性字段」的运行时口径与「锚点坐标帧与导出规则」的运行时读取小节。

### 1) 结论

- **三池过滤落地，互不串扰**：
  - 契约层 `js/tank_schema.js` 新增 `tankAvailable(spec, pool)` / `tankIdsForPool(list, pool, exclude)`。
  - 玩家车库：`js/tank_screens.js` 的 `buildLoadoutViewModel` / `deploymentReady` / 提示文案按 `player` 过滤；`tank_battle.html` 内联兜底同口径。
  - 友军：`js/tank_ally_command.js` 新增 `allyTankIdFor(tankList, cfg)`（配置 id 标 `ally:false` ⇒ 首个可用车型，字典序、排除 `dummy`；全不可用 ⇒ `null`）；battle 三处生成点与 3D 页两处改走它。
  - 敌军：`js/tank_map.js` 的 `enemyCompositionForDepth` / `makeNode` / `generateRun` / `extendRun` 接受 `enemyAvailable` 谓词（存 `run.genOpts` 供续接复用），只改抽样池内容、不改 rng 调用次数；battle 的生存波次、增援、波次规格三级降级链同口径；图鉴 `tank_codex.html` 按 `enemy` 池取数（`/api/tanks?pool=enemy`）并二次过滤。
  - 服务端：`GET /api/tanks?pool=player|ally|enemy` 可选过滤（未知值 400）；不带 `pool` 仍返回全量。
  - 兜底口径：列表未就绪 / 列表里没有该 id / 契约层未加载 ⇒ 视为可用；敌军池过滤后为空 ⇒ 回退 `dummy`。
- **武器锚点进入运行时**：
  - `applyTankConfig` 摄入：主武器锚点按 `-axis` 换算后挂 `tank.muzzleAnchor`，副武器三字段挂 `tank.secondaryWeaponAnchor`；形状非法 / 缺省 ⇒ `null`；换车不残留；总开关 `RULES.weaponAnchors.enabled`（`false` ⇒ 不挂）。
  - `js/tank_geometry.js` 新增 `muzzlePoint(t)`（无锚点原样返回 `gunTip(t)`）与 `secondaryAnchorOrigin(t, aimAngle?)`。
  - 消费方：`tank_fire.js`（五处）、`tank_weapons.js`（自动塔 / 火箭 / 手动副武器）、`tank_battledraw.js`（炮管画到锚点、副炮塔装在安装点）、`tank_scene3d.js`（3D 炮管）；四页的玩家炮口调用点改走 `muzzlePoint`。`tank_fx.js` 不读契约字段（只收坐标）。
- **既有 6 台零回归**：都不带契约字段 ⇒ 全部回退现行口径。

### 2) 本批补定的口径（与设计页原写法的差异，待用户复核）

- 主 / 副武器锚点**共用一个**总开关 `RULES.weaponAnchors.enabled`（设计页原写「副武器须加 `RULES.*.enabled` 关停开关」；实现为主副共用，关闭时实体不带任何锚点）。
- 服务端**默认不过滤**，过滤只在带 `?pool=` 时发生——设计页原写「`server.js` 的 `api/tanks` 过滤」，但 battle 页要同时消费三个池，改为可选参数。
- 图鉴按**敌方池**过滤（沿用设计页「敌方池 … + 图鉴过滤」的归口）。
- 友军车型：配置 id 标 `ally:false` ⇒ 改取首个 ally 可用车型（字典序）；列表里没有配置 id ⇒ 沿用配置 id。

### 3) 验证

- `node scripts/check-html.js` → `All checks passed`（exit 0）；`tsc --noEmit` 零输出（exit 0）。
- 新增 `scripts/test-weapon-binding.js`（已登记进 `scripts/run-tests.js`）→ 47 条全过：① 6 台既有车 × 4 姿态 `muzzlePoint` 与 `gunTip` 逐位一致（24/24）、② 主武器锚点坐标帧与关停开关、③ 副武器原点、④ 三池互不串扰、⑤ 敌军构成确定性、⑥ 页面与服务端接线形状。
- `scripts/test-schema.js` → 全过：②b 由「运行时模块不得读契约字段」改为「读取点登记」（五个模块已读、`tank_fx.js` 不读、开关存在）；⑤ 新增 `?pool=` 真实 HTTP 断言 4 条。
- 剥注释判据修正：原一行正则会把行注释里的 `/*`（如 `tanks/*.json`）当成块注释起点、吞掉整段代码——改写后的 ②b 因此误报 `tank_model.js`「未读锚点」。抽出 `scripts/lib/strip-comments.cjs`（按行扫描 + 块注释状态），两个测试改用它并加防恒真断言。
- `npm test` → **90 通过 / 0 失败 / 90 项 / 188.6s**（exit 0）。
- `npm run test:browser` → **九链全绿**（exit 0，236 条 PASS / 0 条 FAIL）。
- `node scripts/wiki-check.js` → `files=108 pages=78 links=1991 broken=0 anchors=999 anchorBad=0 path=0 struct=0 template=0`（全部通过）。
- 现行口径已同步：`specs/editor/designer-weapon-config.md`（落地状态表、运行时口径、运行时读取、契约→消费方、验收口径）、`specs/combat/weapon-binding.md`（设计预留例外注记）、`specs/editor.md` §9 摘要；`PLAN.md` §1 第 6 行与 §2.10 序 8 第 ③ 项标 ✅、`DEVELOPMENT.md` §3 与 `AGENTS.md` 指针同步。


## §4.227 车库武器固化 · 第四批 ④-1：副武器型别池 6 型与自动塔攻/防模式（2026-12-25）

**前置**：§4.226 运行时读取点落地后按 `PLAN.md` §2.10 序 8 续做第四批；第四批拆四块（④-1 型别池 / ④-2 右键交互 / ④-3 smoke 标配 / ④-4 反炮兵雷达），本条是 ④-1。设计口径 `specs/combat/weapon-binding.md`「副武器型别池（7 → 6 型）」；**现行细则归口 `specs/combat/abilities-secondary.md`「副武器型别池与自动塔攻/防模式」**。

### 1) 结论

- **型别池收敛为 6 型**：`SECONDARY_TYPE_POOL = rws / agl / sam / missile / missile_wire / rocket`（`js/tank_weapons.js`）。三型自动塔共用一套跟踪骨架（独立装填计时 → 待机摆动 / 索敌 → 转向 → 瞄角闸），只在开火一步分叉：
  - `rws` 自动机枪塔 = 旧键 `turret` 同参同分支（直射 AP、伤害 = 主炮 `base.damage` × 0.5、炮管掩体贯穿判定）。
  - `agl` 自动榴弹枪塔 = mortar 的轻量自动变体：曲射（`isArc` + `ignoreCover`）、HESH 机制与溅射，不做炮管贯穿掩体判定。
  - `sam` 自动导弹塔 = missile 的自动化：对准后连续锁定 `lockSeconds` 才发射制导弹，目标切换 / 丢失重新锁定，装填从发射起算。
- **池外旧键保留机制、不进池**：`turret`（= `rws` 别名）/ `mortar` / `mine_layer` / `smoke` / `howitzer` 仍在 `WEAPON_DEFAULTS.secondary` 与分发里，既有数据与卡牌照常工作。
- **自动塔不响应手动击发**：`tryFireSecondary` / `updateSecondaryMount` 对自动塔四键一律拒收；`fireActiveSecondary` 的 `turret` / `rws` 分支仍委托自动塔循环（与改动前一致），`agl` / `sam` 只走帧循环。
- **攻/防模式（仅自动塔）**：`RULES.weapons.secondaryModes`（`enabled` 默认 `false`）。攻击 = 车体前向 120° 扇区、射程 ×1.0；防御 = 车尾方向 180°、射程 ×0.85。开关关闭时与改动前逐位一致（全向索敌、`nearestEnemyTo` + 射程判断）。切换唯一入口 `toggleSecondaryMode(t)`，非自动塔或开关关闭返回 `null` 且不写状态；页面层只走 F 的原生 keydown 边沿。
- **页面接线**：battle / bench 的主循环按自动塔四键驱动 `updateSecondaryWeapon`；F 边沿切模式并给出日志反馈；HUD 文案、图标、`btnF.title`、状态栏随模式开关如实显示；`secondaryTurretPose` 对四键出位姿（弹道起点与绘制同源）。3D 页无副武器，未涉及。

### 2) 本批补定的口径（与设计页原写法的差异，待用户复核）

- **`agl` / `sam` 与模式档位的数值全是占位值 `[PLACEHOLDER]`**（`WEAPON_DEFAULTS.secondary.agl/sam`、`RULES.weapons.secondaryModes`），未经标定；`secondaryModes.enabled` 默认 `false`（按「默认值 ≠ 标定值」纪律）。
- **卡牌白名单 `WEAPON_SECONDARY_TYPES` 暂不登记三型自动塔**：该表是「卡牌可引用的型别」，且 `test-cards` 契约要求表内每型至少 1 张升级卡；登记而无卡即死配置（首次登记时 `test-cards` 判红，已回退）。升级卡随 ⑤ 配表一并登记；入库校验走 `RULES.weaponTypes.secondary`（已含三型）。
- **「`mortar` / `mine_layer` 不出现在型别下拉」这条验收尚无落点**：设计器的副武器型别下拉不存在（设计器只导出 `howitzer` 曲射模式），要到 ⑤ 配表才建；当前由 `SECONDARY_TYPE_POOL` 单点约束。
- **`smoke` 仍占副武器槽**（④-3 未做）；`howitzer` 不在 6 型池内（它是主炮曲射模式的载体）。

### 3) 验证

- `node scripts/check-html.js` → `All checks passed`（exit 0）；`tsc --noEmit` 零输出（exit 0）。
- 新增 `scripts/test-secondary-pool.js`（已登记进 `scripts/run-tests.js`）→ 83 条全过：① 型别池与池外旧键（负向）、② 6 型可实例化 + 自动塔三路手动入口拒收（负向）、③ rws ≡ 旧键 turret 与默认零回归、④ 攻/防扇区 / 射程 / 切换语义、⑤ agl 曲射越掩体、⑥ sam 锁定 / 重新锁定 / 装填、⑦ 池外旧键照常、⑧ 页面与模块接线形状。
- `npm test` → **91 通过 / 0 失败 / 91 项 / 166.5s**（exit 0）。
- `npm run test:browser` → **九链全绿**（exit 0，236 条 PASS / 0 条 FAIL）。
- `node scripts/wiki-check.js` → `files=108 pages=78 links=1996 broken=0 anchors=1001 anchorBad=0 path=0 struct=0 template=0`（全部通过）。
- 首轮 `npm test` 查出 1 项失败（`test-bench-tools`：玩家可见日志文案含内部常量 `RULES.weapons.secondaryModes.enabled`）——已改为「副炮塔当前全向自主开火，攻/防模式未启用」，上列数字是修后重跑的结果。
- 现行口径已同步：`specs/combat/abilities-secondary.md`（新增「副武器型别池与自动塔攻/防模式」节）、`specs/combat/weapon-binding.md`（落地状态表两行改「已落地」+ 落地注记 + 验收口径）、`specs/combat.md` §4 / §8.2 / §20 摘要、`specs/combat/index.md`；`PLAN.md` §1 第 6 行与 §2.10 序 8 第 ④ 项、`DEVELOPMENT.md` §3 与 `AGENTS.md` 指针同步。


## §4.228 车库武器固化 · 第四批 ④-2：右键 = 副武器主交互（2026-12-25）

**前置**：§4.227（④-1 型别池与自动塔攻/防模式）。设计口径 `specs/combat/weapon-binding.md`「键位：右键成为副武器主交互」；**现行细则归口 `specs/combat/abilities-secondary.md`「副武器主交互分派（右键 / F）」与「副武器交互的边沿口径（右键 / F）」**。

### 1) 结论

- **键位**：`js/tank_bindings.js` 登记 `secondaryInteract: ['f', 'mouse2']`（右键 + F 双键值；键值可为数组，输入控制器按数组逐键路由边沿动作、`isDown` 任一键即真），旧 `fireSecondary` 的键位 / 说明行 / 顺序项退役；`ACTION_INFO` 文案改为「鼠标右键 / F」。
- **入口统一**：battle `secondaryInteract()` / bench `benchSecondaryInteract()`——画布右键 `mousedown`（`e.button === 2`）、F 的原生 `keydown` 边沿（`e.repeat` 过滤）、HUD 的 F 按钮 `click` 三路共用。分派：自动塔切攻/防模式；`missile` 激活/取消、`mine_layer` 预形态/确认、`howitzer` 曲射/直射各推进一次；手动型（`mortar` / `missile_wire` / `rocket`）**点按发射 1 次**。
- **帧轮询删除**：两页主循环不再有 `isDown('fireSecondary')` 轮询；「按住连发」语义按用户 2026-10-29 裁定退役（右键 = 点按发射 1 次，非按住连发；F 与右键同功能）。
- **2D 开镜退役**：`aimMode` / `cam._aimZoomed` 及其 zoom 1.6× 消费段整体删除（用户裁定「开镜无迁移问题」）。
- **3D**：`tank_3d.html` 拦截 `contextmenu`，右键与 F 走同一入口 `secondaryInteract3d()`（3D 切片不发放副武器卡，无副武器时为空操作）。
- **可见文案**：两页与 `js/tank_hud_panel.js` 的 F 相关文案统一为「右键 / F」「点按发射 1 次」。

### 2) 本批补定的口径（与设计页 / 既有页的差异，待用户复核）

- **F 不再按住连发**——这是行为变更：手动击发类（`mortar` / `rocket` / `missile_wire`）从「按住逐帧轮询」改为「点按一次发射 1 次」。既有页 `abilities-secondary.md` 的「"按住连发"类保持逐帧轮询」与 bench 同口径段的「轮询本身保留」已按 ④-2 改写并留沿革注记。
- **浏览器端 `KEY_BINDINGS` 不是全局**（`tank_bindings.js` 包在 IIFE 里，只导出 `TANK_BINDINGS_KEY_BINDINGS`）——此前 bench 的 `typeof KEY_BINDINGS !== 'undefined'` 判据恒假、一直回落硬编码 `'f'`，「改键自动跟随」实际未生效；本批两页改读 `TANK_BINDINGS_KEY_BINDINGS.secondaryInteract`。
- **`test-bench-parity.js` 段②-b 判据改写**：原「三类 `force !== true` 守卫 + 帧轮询通道保留」随轮询删除失效，改为「入口存在 + 三类各自返回 + 边沿监听 + 右键同入口 + 右键菜单拦截 + 无帧轮询负向」。

### 3) 验证

- `node scripts/check-html.js` → `All checks passed`（exit 0）；`tsc --noEmit` 零输出（exit 0）。
- `scripts/test-bindings.js` → 全过：键值数组查重、`secondaryInteract = ['f','mouse2']`、`fireSecondary` 退役（负向）、多键值动作 keydown 边沿（`e.repeat` 不重复）/ `isDown`、说明行文案。
- `scripts/test-weapon-keypress.js` → PASS：F 改走 `secondaryInteract` 边沿；新增「按住 F（含 20 次自动重复 keydown）只击发 1 次」。
- `scripts/test-bench-parity.js` / `scripts/test-secondary-pool.js` / `scripts/test-bench-tools.js` / `scripts/test-hud-panel.js` → 全过。
- `npm test` → **91 通过 / 0 失败 / 91 项**（exit 0）。
- `npm run test:browser` → **九链全绿**（exit 0，236 条 PASS / 0 条 FAIL）。
- `node scripts/wiki-check.js` → `files=108 pages=78 links=1998 broken=0 anchors=1002 anchorBad=0 path=0 struct=0 template=0`（全部通过）。
- 首轮 `npm test` 查出 1 项失败（`test-card-picker-extra`：导弹未激活 title 的断言写死旧文案「按 F 激活索敌」）——已改为新文案并重跑；浏览器链在首轮即全绿，上列数字是最终代码上的结果。
- 现行口径已同步：`specs/combat/abilities-secondary.md`（副武器系统首段、主交互分派、边沿口径、型别池操作列）、`specs/combat/weapon-binding.md`（落地状态表 + 键位节落地注记 + 实施入口 + 验收口径）、`specs/combat.md` §4 / §8.2 / §20 摘要、`specs/combat/index.md`、`specs/combat/arc-fire.md` 与 `specs/combat/deployables.md` 的交叉链接；`PLAN.md` §1 第 6 行与 §2.10 序 8 第 ④ 项、`DEVELOPMENT.md` §3 与 `AGENTS.md` 指针同步。


## §4.229 车库武器固化 · 第四批 ④-3：smoke 全车标配（G 键，不占副武器槽）（2026-12-25）

**前置**：§4.228（④-2 右键交互）。设计口径 `specs/combat/weapon-binding.md` 型别池下的 `smoke` 条；**现行细则归口 `specs/combat/abilities-secondary.md`「烟幕标配（G 键，2026-12-25）」**。

### 1) 结论

- **键位**：`KEY_BINDINGS.smoke = 'g'`（用户 2026-12-25 裁定）；`ACTION_INFO` / `ACTION_ORDER` 同步登记。
- **共享入口**：`js/tank_weapons.js` 新增 `fireSmokeStandard(t, ctx)` / `updateSmokeStandard(t, dt)`——朝炮塔朝向抛射烟墙，独立装填 `smokeReloadT`，不占副武器槽；发射几何抽成 `_launchSmokeWall`，与槽位旧键 `smoke` 分支共用。关停开关 `RULES.smokeStandard.enabled`（默认 `true`）。
- **页面**：battle `fireSmokeF` / bench `benchFireSmoke` 只做 UI 反馈；两页主循环递减装填；bench 补 `updateSmoke(dt)` 与烟团绘制（此前 bench 的烟团既不消散也不绘制）。
- **卡牌下架**：删除 `weapon_secondary_smoke` / `weapon_secondary_smoke_rapid` / `weapon_secondary_smoke_upgrade` 三张卡（卡池 211 → 208），`WEAPON_SECONDARY_TYPES` 去掉 `smoke`；`RULES.weaponTypes.secondary` 与槽位 `smoke` 分支保留（旧数据入库校验不受影响）。旧存档经 `replayRestoredRunCardsIfPending` 的「卡表里已无此卡：静默跳过」自动腾出槽位。
- **bench 炮击测试入口从 G 让到 H**（`benchTestStrike: 'h'`，仅测试台注册）。

### 2) 本批补定的口径（与设计页的差异，待用户复核）

- **触发键 G 是用户 2026-12-25 裁定的**——设计页只写了「全车标配、不占副武器槽」，没写键位。
- **ESS 卡不存在**：设计页写「卡牌『发动机排气拉烟（ESS）』升级为移动拉烟」——卡池里没有这张卡，无可改造对象，未做。
- **Strv 103B「smoke ×2 双管」与「全车标配」冲突**：留在 ⑤ 配表裁定。
- **3D 切片不接烟幕**（3D 页不发放副武器卡）。
- **默认开启**：`smokeStandard.enabled` 默认 `true`（用户裁定的标配特性、沿用既有数值、非占位值）；要回退一键关停。

### 3) 验证

- `node scripts/check-html.js` → `All checks passed`（exit 0）；`tsc --noEmit` 零输出（exit 0）。
- 新增 `scripts/test-smoke-standard.js`（已登记进 `scripts/run-tests.js`）→ 36 条全过：① 键位与无重复键、② 抛射几何 / 独立装填 / 开关关闭 / 死亡（负向）、③ 不占槽且与槽位旧键互不干扰、④ 装填递减、⑤ 三张卡下架与白名单（负向）、⑥ 页面接线形状。
- `scripts/test-recent-mods.js` ④ 段改为「标配 + 槽位旧键保留」；`scripts/test-browser-r3.cjs` 炮击用例改按 H；`validate-content.js` exit 0；`audit-content.js` exit 0（2 条稀有度单调性警告为既有的，与本批无关）。
- `npm test` → **92 通过 / 0 失败 / 92 项**（exit 0）。
- `npm run test:browser` → **九链全绿**（exit 0，236 条 PASS / 0 条 FAIL）。
- `node scripts/wiki-check.js` → `files=108 pages=78 links=2003 broken=0 anchors=1005 anchorBad=0 path=0 struct=0 template=0`（全部通过）。
- 首轮 `npm test` 查出 1 项失败（`test-card-picker`：副武器分组计数基线 33 未随卡牌下架更新）——已改为 30 并重跑；浏览器链在首轮即全绿，上列数字是最终代码上的结果。
- 现行口径已同步：`specs/combat/abilities-secondary.md`（新增「烟幕标配（G 键）」节、型别池池外旧键条、烟幕弹移除条）、`specs/combat/weapon-binding.md`（落地状态表 + `smoke` 条落地注记 + 实施入口 + 验收口径）、`specs/combat.md` §4 / §20 摘要、`specs/combat/index.md`、`specs/cards/card-viewer.md` 卡牌数（211 → 208，2026-12-25 实测）；`PLAN.md` §1 第 6 行与 §2.10 序 8 第 ④ 项、`DEVELOPMENT.md` §3 与 `AGENTS.md` 指针同步。

### 4) 后续批次

④-4 反炮兵雷达 → ⑤ 22+4 配表。

## §4.230 车库武器固化 · 第四批 ④-4：反炮兵雷达（玩家被动卡 + 敌方 G 类固有）（2026-12-25）

**前置**：§4.229（④-3 smoke 全车标配）。设计口径 `specs/combat/weapon-binding.md`「反炮兵雷达」——**用户 2026-12-25 定稿**（先定设计再写：设计页原本未定的身份判据 / 玩家被动卡 / 暴露语义三处由用户裁定）；**现行细则归口同页「反炮兵雷达」**。

### 1) 结论

- **身份判据**：敌方 G 类 ≡ 运行时 `tankClass === 'spg'`（⑤ 字母分级落地时映射到它，判据不动）；玩家 / 友军自行火炮 ≡ `isHowitzerMode(t)`。直射主炮、`callStrike` 空中支援、副武器都不算。
- **玩家侧**：四张被动卡（`cards/cb_radar*.json`）——反炮兵雷达（rare）/ 测向窗口延长（rare，叠 2）/ 扇区收窄（rare）/ 多源测向（epic）。敌方 G 类开火后在窗口内显示来袭方位：屏幕边缘扇面 + 小地图扇区，**只给方向不给坐标**（`radarThreats()` 返回项只有 `angle` / `sectorDeg` / `remain`）。占一个被动技能槽。
- **敌方侧**：玩家 / 友军曲射在滚窗内累计达阈值 ⇒ 炮位暴露；暴露期间敌方 AI 对该单位的接战判定忽略隐蔽与视线遮断，并把炮位写入警觉记忆。
- **纯逻辑**：`js/tank_radar.js`（新模块，无 DOM、Node 可测）；`RULES.radar` 新块（`enabled` 默认 `false`，数值全为占位值）。
- **接线**：`fireTank` 击发成功后记录；`aiDecideEnemy` 消费暴露；绘制在 `tank_battledraw.js`（屏幕边缘扇面 / 暴露徽标）与 `tank_minimap.js`（小地图扇区），battle / bench 同源。

### 2) 本批补定的口径（与设计页原写法的差异，待用户复核）

- **暴露语义**（设计页只写「暴露不吃隐蔽 / 烟幕减免」）：落为「`_camoMul` 归 1 + `los` 视为真 + 写 `lastKnownPlayerPos`」，并让暴露期内不清记忆——否则同帧就被「重获视线即清除」抹掉、条款无净效果。
- **累计口径**（设计页只写「射击累计 2s（窗口累计制）」）：落为「每次曲射击发计 `shotWeightSeconds`、滚窗 `windowSeconds` 内累计 ≥ `detectSeconds`」，全部读模拟时钟 `simNow()`、时间戳哨兵用 `null` / `typeof`。
- **卡牌资格**：三张升级卡带 `requiresPassive: 'cb_radar'`（新校验字段，口径同 ability 的 `requiresAbility`）；总开关关闭时四张卡都不进抽卡池（不开死卡）。
- **数值**：`detectSeconds: 2` / `windowSeconds: 6` / `shotWeightSeconds: 1` / `cbxExposureSeconds: 8` / 玩家侧 `6s / 30° / 1 个`——均为占位值 `[PLACEHOLDER]`；现有车型装填 1.4~2.6s，滚窗 6s 内可容纳 2 发。
- **默认关闭**：`RULES.radar.enabled` 默认 `false`（占位数值未标定）——开启后机制才生效。
- **敌方 spg 目前是直射而非曲射**：玩家侧提示按「spg 开火」触发，不要求曲射。
- **bench**：敌军不跑 `aiDecide`、无自动开火 ⇒ 敌人实验室新增按钮「敌方火炮开火一次」作方位来源的单点验证入口；bench 无小地图。
- **3D 切片不接雷达**（与 ④-3 同口径）。

### 3) 验证

- `node scripts/check-html.js` → `All checks passed`（exit 0）；`tsc --noEmit` 零输出（exit 0）。
- 新增 `scripts/test-radar.js`（已登记进 `scripts/run-tests.js`）→ 74 条全过：① `RULES.radar` 形状与默认关闭、② 击发记录 / 滚窗累计 / 暴露计时、③ 玩家侧读数与方位列表（负向：无坐标 / 距离 / 射手引用）、④ 真实 `aiDecideEnemy` 的暴露期门控与到期恢复、⑤ 真实 `fireTank` 集成（击发成功才记录、空中支援不算）、⑥ 卡牌校验与资格、⑦ 两页接线形状、⑧ 绘制纯函数。
- `scripts/test-card-picker.js` 基线随四张新卡更新（208 → 212、技能 23 → 27、被动 8 → 12）；`scripts/test-recent-mods.js` ⑤ 段补 `RULES.radar` 消费方；`validate-content.js` exit 0；`audit-content.js` exit 0（2 条稀有度单调性警告为既有的，与本批无关）。
- `npm test` → **93 通过 / 0 失败 / 93 项**（exit 0）。
- `npm run test:browser` → **九链全绿**（exit 0，236 条 PASS / 0 条 FAIL）。
- `node scripts/wiki-check.js` → `files=108 pages=78 links=2003 broken=0 anchors=1005 anchorBad=0 path=0 struct=0 template=0`（全部通过）。
- 首轮 `npm test` 查出 1 项失败（`test-card-picker`：技能 / 被动分组计数基线未随四张新卡更新）——已改为 27 / 12 并重跑；雷达新测试首轮 7 条失败（AI 记忆同帧被「重获视线即清除」抹掉、四键未进 `PASSIVE_KEYS` 白名单、bench 形状断言被全文块注释剥离误吞）——均为实现或测试自身问题，已修；上列数字是最终代码上的结果。
- 现行口径已同步：`specs/combat/weapon-binding.md`（雷达节改为现行细则 + 落地状态表 + 实施入口 + 验收口径）、`specs/combat.md` §4 / §20 摘要、`specs/combat/index.md`、`specs/cards/card-viewer.md` 卡牌数（208 → 212，2026-12-25 实测）；`PLAN.md` §1 第 6 行与 §2.10 序 8 第 ④ 项、`DEVELOPMENT.md` §3 与 `AGENTS.md` 指针同步。

### 4) 过程教训

- **新共享模块的顶层全局函数必须登记进 `types/globals.d.ts`**（共享模块全局符号的声明表）：漏登记时，其他模块里的 `typeof x === 'function'` 惰性解析守卫在 `tsc --noEmit` 下报 TS2552（`node --check` 与 `npm test` 都看不见）。已补 9 条雷达函数 + 3 条绘制 / 常量声明，并把这条约定写进 `AGENTS.md` §3.4。

### 5) 后续批次

⑤ 22+4 配表。

## §4.231 车库武器固化 · 第五批 ⑤：首发 8 台核心档配表（2026-12-26）

**前置**：§4.230（④-4 反炮兵雷达）。设计口径 `specs/combat/weapon-binding.md`「车辆与主副武器配表」——**用户 2026-12-26 定稿**（先拟 8 台数值草案，用户批准后落盘）。

### 1) 结论

- **落盘**：7 台新车 `tanks/{T-62,BMP-2,BMP-3,BMPT,2S19,T-72B,M1A2_SEP}.json`，`Leapard_1.json` 补 `class: "medium"` 与 `weapons`（standard / rws），既有数值未改。7 台新车 `availability = { player: true, ally: false, enemy: false }`（先只进玩家车库）。
- **主武器类型 `howitzer`（增量机制）**：`weapons.primary.type === 'howitzer'` 时进入**主/副武器模式**（用户 2026-12-26 裁定）——主武器模式（缺省）= 主炮曲射 + 行进限速 1/3；副武器模式 = 副武器运作 + 满速行驶；右键 / F 切换（`toggleSpgMode`），**切换需要时间**（`RULES.weapons.spgModeSwitchSeconds`，占位 1.5s），切换中主/副都不可用、仍限速、再按无效。判据 `spgModeOf(t)`（`primary` / `secondary` / `switching`），计时 `updateSpgMode(t, dt)`；`fireTank` / `tryFire` 在副武器模式与切换中以 `spg-mode` 拒绝主炮，`updateSecondaryWeapon` 加模式门控（副武器只在副武器模式运作），`tank_move.js` 按 `spgSpeedLimited` 限速。`fireTank` 曲射分支与 `updateHowitzerBurst` 的参数覆盖改读 `primary.stats`；`RULES.weaponTypes.primary` 登记 `howitzer`；battle 的 AI 曲射击发注入 `aimPoint = 目标位置`。2S19 是首个消费者。
- **数值**：逐台定稿值见 `specs/combat/weapon-binding.md`「首发 8 台核心档（已落地）」。
- **测试**：`scripts/test-core-roster.js`（新，已登记进 `scripts/run-tests.js`）。

### 2) 本批补定的口径（与设计页原写法的差异，待用户复核）

- **导弹主武器化与车体瞄准未随本批落地**：设计页 2026-10-29 裁定「进首发」，但 2026-12-26 定稿的首发范围是 8 台核心档，二者不在其中。
- **BMPT 双联 30mm**：用 `double_barrel` + `stats` 覆盖（伤害×0.22 / 穿深×0.8 / 装填×0.6）压到机炮量级。
- **BMP-3 副武器**：用户 2026-12-26 裁定**限定导弹类**、具体后续再策划 ⇒ 落盘占位 `missile_wire`（原草案的 `agl` 作废）。
- **BMP-3 弹种环 / 双联导弹箱**：未进首发；`missile_wire` 无 `count` 字段。
- **2S19 装填**：曲射主路径 = `base.reload × 1.0`（3.0s），不吃 `WEAPON_DEFAULTS.primary.howitzer.reloadMult`（2.2）。
- **卡牌边界**：副武器安装卡**暂存档**（用户 2026-12-26 裁定：不下架；副武器是固定还是限定为类别——机枪类 / 榴弹类 / 导弹类等——还需要测试）；曲射升级卡资格仍要求副武器槽 howitzer ⇒ 2S19 吃不到；主武器安装卡下架是独立子项。
- **模式切换的占位值**：`spgModeSwitchSeconds = 1.5` 为 `[PLACEHOLDER]`，待用户标定；切换键沿用副武器交互键（右键 / F）。
- **设计器回写**：`buildExport` 是白名单式拼装，载入再保存会丢 `class` / `passiveSlots` / `weapons`（`passiveSlots` 对既有 Obj 780 / tiger-I 同样会丢）。新增 `designerPassthroughForExport`（`js/tank_schema.js`）：载入时存、导出时原样回写；设计器的曲射模式开关仍作用于 `weapons.secondary`。
- **`test-schema.js` ② 基线改写**：原断言「既有配置都不带 availability」按 8 台落地改为「仍有不带 availability 的既有配置 + 带 availability 的恰为 7 台新车且仅玩家池」。
- **`test-rework-r3.js` 旧负向断言改写**：2026-09-15 曾断言 `RULES.weaponTypes.primary` 不含 howitzer；已被本批取代，改为「含 howitzer，但卡牌白名单 `WEAPON_PRIMARY_TYPES` 仍不含」。
- **`test-browser-r4.cjs` 选车改写**：原取 `/api/tanks` 首台；8 台落盘后首台变成 2S19（装填 3.0s），A 段按 1.5s 装填标定的连发时序断言会失败 ⇒ 固定选 `Leapard_1`（缺省退到第一台非自行火炮）。A2 / A3 的固定时长窗口改为条件等待（A2 抗长帧、A3 抗首发延迟：机炮间隔 0.375s，原 400ms 窗口只留 25ms 余量）。
- **`test-browser-run.cjs` 选车改写**：同上——2S19 的右键 / F 是模式切换，布雷器等副武器交互不再走 F。
- **`tank_3d.html` 出战车**：原取玩家池首台；改为优先标准主炮车型（3D 切片的验收清单按直射标定，不能因配表落盘悄悄变成曲射 + 1/3 限速）。
- **`applyTankConfig` 深拷贝 `spec.weapons`**：各页 `tank_model.js` 先于 `tank_weapons.js` 加载 ⇒ 顶层 `_normalizeTankWeapons` 恒为 null ⇒ 原引用挂法让卡牌就地改写的对象同时属于 `tankListData` 条目与同车型其它实体。车型 JSON 带 `weapons` 后这条路径才被走到。

### 3) 验证

- `node scripts/check-html.js` → `All checks passed`（exit 0）；`tsc --noEmit` 零输出（exit 0）；`validate-content.js` 全部通过；`audit-content.js` exit 0（2 条既有稀有度警告）。
- 新增 `scripts/test-core-roster.js`（已登记进 `scripts/run-tests.js`）→ 全部通过：① 定稿数值落盘、② 限位与显式 class、③ 实例化与 `weapons` 不共享、④ 主武器规格倍率、⑤ 2S19 主/副武器模式与雷达、⑥ 型别池、⑦ `fireTank` 集成（含副武器模式 / 切换中主炮被拒的负向）。
- `scripts/test-schema.js` ② 基线改写 + ⑧ 设计器回写；`scripts/test-bench-parity.js` 的 `DRIVER_HOME` 登记 `toggleSpgMode` / `updateSpgMode`。
- `npm test` → **94 通过 / 0 失败 / 94 项**（exit 0）。
- `npm run test:browser` → **九链全绿**（exit 0，236 条 PASS / 0 条 FAIL）。
- `node scripts/wiki-check.js` → `broken=0 anchorBad=0`（全部通过）。
- 过程：浏览器链前几轮暴露三处「取列表首台」的隐含假设（r4 A3 机炮连发时序、run #F6 布雷器 F、3D 切片装填 1.8s）——前两处改测试选车，3D 页改产品选车；见上。`test-schema.js` 有一次单跑失败、重跑通过（含真实 HTTP 段），全量链中通过。

### 4) 过程教训

- **`WEAPON_DEFAULTS.primary.howitzer` 早已存在**（`reloadMult 2.2` / `arcSpeed 260` / `splashRadius 90` / `moveSpeedRatio 1/3` / `spreadFactor 4`）：曲射分支读的是它而非内联缺省。草案阶段按「hsDef 缺失 → reloadMult 1.0」理解，落地时实测发现主路径是 `base.reload × 1.0`（不吃 `reloadMult`）——结论不变（3.0s 生效），但一度给 2S19 写了无效的 `stats.reloadMult = 1` 覆盖，已撤回。

### 5) 后续批次

⑤ 剩余 15 台新车配表 + 4 台既有车的固化字段；导弹主武器化与车体瞄准待排期。

## §4.232 车库武器固化 · 第五批 ⑤（续）：主武器安装卡下架 + 设计器武器面板 + 清卡基线还原（2026-12-26）

**前置**：§4.231（首发 8 台核心档配表）。设计口径 `specs/combat/weapon-binding.md`「主武器与底盘固化」（用户 2026-10-29 裁定）＋ `specs/editor/designer-weapon-config.md`「武器选择与赋值面板」。本批只收口「按现有文档与代码可直接执行」的部分，不含需要用户裁定的项。

### 1) 结论

- **主武器安装卡下架**：四张主武器安装卡（`weapon_primary_autocannon` / `_clip` / `_double_barrel` / `_railgun`）JSON 删除，卡池 212 → 208。三道防回潮闸门：`validateCardEffect` 对 `slot=primary && action=install` 报错、`cardEligible` 恒 false、`applyCardEffects` 入口跳过该效果（不写 `cardEffects`、不计入已施加）；`drawCardChoices` 的「主武器安装卡保底」一并移除。主武器**升级卡保留**；`clip` / `railgun` 的 6 张升级卡在对应车型落盘前无玩家可用车搭载，暂留 dormant。旧存档持有已删卡：读档重放静默跳过（`replayRestoredRunCardsIfPending`），车辆保持自身固化主武器。细则归口 `specs/cards/weapon-cards.md`。
- **Boss 随机武备不受影响**：主武器改走**直接选型**——新增纯函数 `pickBossPrimaryType({rng, bossNumber})`（`primaryChance` 掷骰，候选 = `WEAPON_PRIMARY_TYPES` 去 `standard`）与 `installPrimaryWeapon(tank, type)`（换型重置 `stats` 基线与 `_dbState` / `_clipState`）；`pickBossArmament` 只选副武器安装卡与升级卡，`assignBossArmament` 先装主武器再施加卡牌。候选与概率不变，#U39 的既有表现保留。**Boss 侧是否随底盘固化仍待裁定**。细则归口 `specs/boss/behavior.md`。
- **设计器武器面板落地**：`js/tank_weapons.js` 新增纯函数 `designerPrimaryTypes` / `designerSecondaryTypes` / `weaponsForDesigner` / `weaponParamRows` / `weaponStatApply` / `weaponsForExport`；`tank_designer.html` 数据 Tab 新增「武器」区块（旧「主炮模式」下拉并入，曲射 = `howitzer`）；`designer.js` 接线（载入回填、类型切换清空覆盖、导出写 `weapons.primary` / `weapons.secondary` 的 `type` + `stats`，两槽皆缺省时不写键）。`DESIGNER_PASSTHROUGH_KEYS` 自本批起不含 `weapons`。未落地：弹种环、试射预览、`missile_wire` 主武器入口。细则归口 `specs/editor/designer-weapon-config.md`。
- **清卡 / 单卡回滚按车型基线还原**（本批验证链抓出的回归）：`clearCardsFromTank` 原先把武器写死还原成 `standard` / `none`；§4.231 车型带 `weapons` 后，开发者面板「清除全部 / −1 回滚」会把 2S19 / BMP-2 等车型的固化主/副武器抹掉。改为按 `applyTankConfig` 摄入时写入的基线快照 `tank._baseWeapons` 还原（无快照的旧实体 / 测试桩退回 `standard` / `none`），并一并失效派生缓存（`_dbState` / `_clipState` / 副武器装填 / 导弹锁定与开关态）。
- **线导导弹**：核实为**无缺陷**——发射时存的是 `fireCtx.mouseWorld` 的对象引用，两页 mousemove 只原地改 x/y，`stepShells` 逐帧读 `shooter._secondaryTargetPos`；补回归断言锁住，防「改成分配新对象」类回潮。
- **顺带修正的过期文档**：`specs/cards/weapon-cards.md` 原写副武器安装「仅空槽写入、槽已占则 no-op」，与代码（#B8 替换语义）不符，随本批改为现行口径。

### 2) 测试

- 改写 / 新增：`scripts/test-cards.js`（#U39 ①②③⑤、#J2、#U42 改为「主武器安装卡不可施加 / 不可抽 / 校验报错」与 `pickBossPrimaryType` / `installPrimaryWeapon` 契约）、`scripts/test-card-picker.js`（分类基线 23 → 19）、`scripts/test-weapon-upgrade-balance.js`（升级卡可获取性契约改为「副武器 = 安装卡；主武器 = 玩家可用车搭载」）、`scripts/test-schema.js`（⑧ 改写 + 新增 ⑨ 武器面板契约）、`scripts/test-fire.js`（线导制导实测：移动鼠标后弹道航向 0.54 → 2.02 rad）、`scripts/test-bench-parity.js`（段③ `mouseWorld` 原地改写）、`scripts/test-p2g-wiring.js`（第 11 段：页面原版 `garrisonSoftlockEscaped` 行为断言 + #AB19 特征化）、`scripts/test-exit-reachability.js`（同进程跑默认 / 回退两分支，各 72 节点）、`scripts/test-panels.js`（清卡基线还原 + 负向）、`scripts/test-browser-r4.cjs`（A2~A4 改用 `installPrimaryWeapon`；F2 改为主武器安装卡负向）、`scripts/test-browser-run.cjs`（卡牌选择器用例改用副武器安装卡 + 基线还原）。
- 负向断言：主武器安装卡不可施加 / 不可抽 / 校验报错；Boss 武备里不得出现主武器安装卡；无基线快照时清卡退回 `standard` / `none`；#AB19 特征化（「已点亮但未兜底 ⇒ 现行判据不解锁」）。
- 验证链首轮抓出两处并已修复：① 设计器提示文案泄露内部常量名（`test-bench-tools.js` 判红）；② 浏览器 run 链卡牌选择器用例依赖已下架的「双联火炮」安装卡，并由此暴露上面的清卡基线回归。

### 3) 三链验证记录（2026-12-26）

- `npm run check`（check-html + `tsc --noEmit`）→ exit 0，末行 `All checks passed.`。
- `npm test` → **94 通过 / 0 失败**，共 94 项，总耗时 185.5s，exit 0。
- `npm run test:browser` → **九链全绿**（236 条 PASS / 0 条 FAIL，末行「全部通过」），exit 0。
- `node scripts/wiki-check.js` → `broken=0 anchorBad=0 path=0 struct=0 template=0`。
- 上述三链跑完之后只追加了注释（两个超过 50 行的函数补 `/** ... */` 接口注释），追加后复跑 `check-html` + `tsc --noEmit`（exit 0）与 `test-panels` / `test-schema` / `test-qa`（全绿）。

## §4.233 车库武器固化 · 第五批 ⑤（收尾）：其余 15 台新车配表落盘（2026-12-26）

**前置**：§4.231（首发 8 台核心档）、§4.232（主武器安装卡下架 + 设计器武器面板）。设计口径 `specs/combat/weapon-binding.md`「车辆与主副武器配表（22 + 4 台）」——**用户 2026-12-26 批准草案后落盘**（草案自检 15 台 0 问题）。

### 1) 结论

- **落盘**：15 台新车 `tanks/{M60A1, Leopard_2A6, Challenger_2, K2, T-14, Puma, ZBD-04A, Warrior, CV9035, Centauro_B1, BTR-82A, PzH_2000, 2S7_Pion, Object_490, PL-01}.json`，全部 `availability = { player: true, ally: false, enemy: false }`。至此 **22 台新车全部落盘**（§4.231 7 台 + 本批 15 台），既有 6 台三池不变。
- **主武器类型覆盖到 6 型**：`standard` / `autocannon` / `double_barrel`（BMPT）/ `clip`（Object_490）/ `railgun`（PL-01）/ `howitzer`（2S19 / PzH_2000 / 2S7_Pion）。武器 `stats` 全部为空（规格 = 缺省），不写覆盖。
- **升级卡可获取性闭合**：Object_490 与 PL-01 落盘后，`clip` / `railgun` 的 6 张主武器升级卡不再是 dormant（`scripts/test-weapon-upgrade-balance.js` 报「主武器 dormant 0 张」）——§4.232 留下的「6 张休眠卡」待定项就此消除。
- **3D 切片基线固定**：落盘后玩家池「第一台标准主炮」从 Leopard 1 变成 Centauro B1（装填 2.2s、极速 165），会改动 R1 / G1 验收清单的标定手感；`tank_3d.html` 改为优先 Leopard 1（池内没有时退回首台标准主炮，再没有才回落首台）。
- **设计表里未实现的专属机制**：T-14「无人炮塔被击穿减伤」、Puma「空爆弹」——车型 JSON 无对应字段，本批只落数值；是否补机制待裁定。
- **仍未落地**：IT-1 / 9P157-2 菊花-S（导弹主武器化）、Strv 103B（车体瞄准）依赖未落地机制；Obj 780 / Tiger I / Panzer IV / Hummel 4 台既有车未按固化字段改造（低配 rws 数值待定）。细则归口 `specs/combat/weapon-binding.md`「其余 15 台（已落地）」。

### 2) 测试

- 新增 `scripts/test-roster-rest.js`（已登记进 `scripts/run-tests.js`）：① 定稿数值逐台落盘（class / 武器 / 六维 / 装甲 / 阵营 / 武器 stats 为空）；② 限位与几何尺寸、`deriveTankClass` 显式 class、`validateTank`；③ 实例化 stats 一致、马力未被耦合上限钳制、基线武器快照 = spec；④ 主武器规格倍率（standard 无规格 / autocannon / clip / railgun 取缺省 / howitzer 恒曲射且倍率 1）与负向（非自行火炮无主/副模式）；⑤ 型别池（22 台新车仅玩家池、既有 6 台三池不变、负向：新车不进敌军池）。
- 改写 `scripts/test-schema.js` ②（带 `availability` 的从 7 台改为 22 台新车）；`scripts/test-browser-3d.cjs` 的「装填完成后可再次开火」从固定 1800ms 墙钟改为按游戏内 `reloadT` 判完成。
- 负向断言：新车一台都不进敌军池；非自行火炮 `spgModeOf = null`。
- 验证链首轮抓出两处并已修复：① `test-schema.js` ② 仍按「恰为 7 台」断言；② 3D 链玩家车换成 Centauro B1 后固定等待不够（见上「3D 切片基线固定」）。

### 3) 三链验证记录（2026-12-26）

- `npm run check`（check-html + `tsc --noEmit`）→ exit 0，末行 `All checks passed.`。
- `npm test` → **95 通过 / 0 失败**，共 95 项，总耗时 190.3s，exit 0。
- `npm run test:browser` → **九链全绿**（236 条 PASS / 0 条 FAIL，末行「全部通过」），exit 0。
- `node scripts/wiki-check.js` → `broken=0 anchorBad=0 path=0 struct=0 template=0`。
