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

