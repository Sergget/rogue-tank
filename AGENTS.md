# Rogue Tank — Agent 工作指引

本文档是 Agent 在本项目工作的高信号指引。包含：项目概览、文档分工与条目生命周期、开发工作流、架构要点、当前状态指引。开始任何工作前请先通读；文档相关约定以本文件为唯一流程权威，系统内容以 `docs/DEVELOPMENT.md` 为唯一内容权威。

## 1. 项目概览

- **类型**：节点式地图推进 + 局内得分驱动构筑 的战术坦克 Roguelike（俯视角 2D），方向为技能系统 + 主副武器解耦 + 召唤部署物（详见 `docs/DEVELOPMENT.md` §1）。
- **核心页面**（均为单文件 HTML，内联大段脚本；**共七页**，`server.js` '/' 指向首页）：
  - `index.html`：首页封面路由（标准 / BOSS / 生存三张模式卡 + 装甲测试台卡 + 设计器 / 对比 / 图鉴 / 3D 导航）。**军事终端风**（2026-10-27 由冷蓝灰并入暖橄榄体系，§4.150）。
  - `tank_battle.html`：正式游戏页（run 链路：Home 多存档 → Loadout → 商店 → 节点图 → 战斗/结算/卡牌/Boss/AI/复活/经济/小地图；开发者面板 `#devPanel`、日志面板、流程覆盖层 `#flowOverlay`）。**游戏模式由 URL 参数 `?mode=` 决定**（`standard` 缺省 / `boss` 全 Boss 链 / `survival` 波次守点，`GAME_MODE`，2026-10-15 #MODE）——现行口径见 `docs/specs/combat.md` §14。
  - `tank_bench.html`：装甲测试台独立页（player + dummy 靶车、发射解算面板、靶场控制台、Enemy Lab、卡牌测试）。
  - `tank_designer.html`：多边形顶点编辑器（车体/炮塔几何、逐边装甲、炮管/炮盾、甲弹对抗测试）。
  - `tank_compare.html`：表格化坦克数据对比/编辑页。
  - `tank_codex.html`：坦克图鉴独立页（按等级查询任一坦克/Boss 的六面装甲、HP、穿深、伤害、装填、极速与尺寸；**纯查询**，不生成实体。数据源 `enemyPreviewStats`；bench 内已无图鉴入口，2026-10-26 用户裁定）。
  - `tank_3d.html`：**R1 真 3D 可玩切片 + G1 品质切片**（原生 WebGL1；同一套二维模拟 + 小战场 + 轻倾斜相机 + 主炮连续开火 + Z/X/C 友军命令 + 基础破坏 + F1 验收清单；`__TEST3D__` 测试钩子。**G1 起含**波次导演完整遭遇（`js/tank_encounter.js`，telegraph→wave→breather→victory/defeat）、载具视觉俯仰/侧倾/后坐与震屏扬尘、性能三档自动降级（`RULES.perf` + `?tier=`/`?w=&h=`/`?perf=manual`）。2026-10-27 §4.149/§4.151；2026-10-28 §4.154~§4.156）。
- **共享模块**（`js/`，浏览器端以全局脚本按序加载、非 ES Module；每个模块底部带 `module.exports` 以支持 Node 测试）：
  - `tank_ui.js`：**界面设计令牌唯一来源**（60 个 token：色彩/字体/字号/间距/圆角/描边/控件/进度条/安全区/弹窗/栅格/层级），七页在 head 内同步引入、注入 `#ui-tokens` 样式块。**页面不得再自写 `:root`**——视觉口径见 `docs/specs/combat/ui-layout.md`（§18），契约由 `scripts/test-ui-tokens.js` 锁住（字号棘轮只减不增）。2026-10-27 §4.150。
  - `tank_rules.js`：**机制参数唯一配置源**（RULES），必须最先加载，其他模块依赖它。
  - `tank_utils.js`：数学工具（norm/angDiff/gaussian/rotate/distToSegment/segRayIntersect/partCorners/partEdges/reflectDir + **`lightningPath`** 确定性电弧/闪电折线，2026-10-18 #U38），最先可加载的纯工具层。
  - `tank_geometry.js`：多边形/射线/命中部位（hullPoly/turretPoly/raycastTank/bestTankHit/moduleFromHit/gunRoot）。
  - `tank_model.js`：坦克配置与属性系统（makeTank/applyTankConfig/computeStats 三层属性/SPREAD 散布/debuff 函数/parameterLimits 钳制）。
  - `tank_physics.js`：命中时刻结算（resolveHit：入射角/等效厚度/跳弹/穿透/模块几何概率分区伤害）。
  - `tank_cover.js`：掩体/地图元素（covers 实例、概率遮挡、OBB/compound 凸包碰撞、破坏/残骸/水体溺毙判定）。
  - `tank_entity.js`：实体注册表（`entities` 数组全局唯一实例、spawnTank/isHostile/nearestEnemyTo/resolveTankCollisions/resetEntity）。
  - `tank_weapons.js`：主/副武器定义与运行时（`WEAPON_DEFAULTS` 双槽缺省表、`updateSecondaryWeapon` 分发 mortar/missile/rocket/mine_layer/turret 五类副武器、`updateMissileLock`）。
  - `tank_fire.js`：开火通用层（fireTank 通用开火 + `tryFirePrimary`（左键/空格=主炮专属，salvo 齐射）/`tryFireSecondary`（F=副武器击发）双入口 + `primaryWeaponSpec`/`firePrimaryShell` + stepShells：曳光/近炸引信/溅射/掩体交互；经 computeAmmoConfig 接入卡牌弹种改造）。
  - `tank_abilities.js`：主动能力统一入口（`tryActivateAbility`：runtime 键 **artillery / overdrive / shield / deploy_cover / aps / flash_dash**（`ABILITY_KEYS_RUNTIME`，**6 个**；原含 `super_fire_control` / `super_speed`，2026-10-20 #W9 用户裁定删除——两键无任何卡牌可授予、正式游戏不可达；`flash_dash` 战术闪跃于 2026-10-23 §4.123 新增）与 innate 键 repair/medkit/extinguish **统一按 key 独立冷却池 `abilityCds[key]`**，逐帧 `updateAbilityCds`；旧共享字段 `abilityCdT`/`updateAbilityCd` 为废弃兼容助手。**`ABILITY_KEYS`（卡牌可授予）现为 9 键 = innate 3 + runtime 6、无死键**——原死效果键 `recon` / `track_repair` 及 5 张对应卡于 2026-09-23 A 档摘除（见 `docs/DEVELOPMENT.md` §4.35），`super_fire_control` / `super_speed` 于 2026-10-20 #W9 摘除（见 §4.112(4)，并配负向断言防回潮）。
  - `tank_shield.js`：累计吸收护盾（applyShield/入射角吸收判定）；`tank_radar.js`：反炮兵雷达纯逻辑（`radarRecordShot` 击发记录 / `radarExposureRemain` 炮位暴露 / `radarThreats` 来袭方位——只给方向不给坐标；`RULES.radar` 默认关闭）；`tank_strike.js`：延迟 AOE 炮击（callStrike：circle/point/carpet 三形状/updateStrikes）。
  - `tank_deployables.js`：战场部署物注册表（`deployables`：固定炮塔/地雷/战术掩体，spawn/update/duration 生命周期 + mineExplode 事件）。
  - `tank_drone.js`：伴随无人机体系（模块级 `drones` 数组单一数据源，scout 侦察/striker 打击两型，countMax 上限）。
  - `tank_cards.js`：卡牌系统（CARD_RARITIES/效果类型 + `validateCard`/`applyCardEffects`/`drawCardChoices` 含装备优先保底与 `cardEligible` 资格过滤/`cardStackCount`；#U40 2026-10-19 起含**调校/升级分界**——带 field 的 ammo 效果绝不触发链替换、`isAmmoUpgradeCard` 同口径；应急护盾再充能助手 `emergencyShieldCooldown`/`updateEmergencyShieldRearm`；经济聚合 `runScoreMultiplier`/`runShopDiscount`。**卡牌 `tags` 字段与 `CARD_TAGS` 枚举已于 2026-10-20 #16 整体下线**——196 张卡不再带 tags，校验与导出同批删除，见 §4.112「#16」）。
  - `tank_boss.js`：Boss 系统（validateBoss/bossStageFor + makeBossEntity/applyBossStage/updateBossStage，缩放整体替换不污染共享 spec）。
  - `tank_ai_squad.js`：敌军攻守分工协调器（`updateSquad` 按「距离/LoS/血量」评分分配 press/flank/hold 角色 + `holdGate` 射界门控 + `threatIndicators` 视口外来袭方位提示；纯逻辑、可 Node 测试，**须先于 `tank_ai.js` 加载**——后者运行时调用 `holdGate`；2026-10-02 #N 新增）。
  - `tank_ally_command.js`：**A0 友军指挥纯逻辑层**（三命令 follow/move/focus 的快照/校验/目标权威/状态机/编队规格；`allyFireTargetFor` 是友军击发的唯一目标来源——focus 只认任务目标、move 打最近、follow 打随机可攻击目标；**须先于 `tank_ai.js` 加载**；2026-10-27 §4.148）。
  - `tank_render3d.js` / `tank_scene3d.js`：**R1 真 3D 渲染**（原生 WebGL1 单 shader + 相机/屏幕射线拾取；场景几何把 covers/tanks 转成三角形批，纯函数；2026-10-27 §4.149）。
  - `tank_ai.js`：敌人/友军 AI 决策（`aiDecide` 双态 + 受击警觉/避水/找掩体 coverSeek + 消极防御，输出 `{turn, move, turretDesired, fire}`；#M 接战机动随机化、#N 交战距离带 / flank 侧翼站位 / 群体分离力 / 装填脱离）。
  - `tank_encounter.js`：**波次导演纯逻辑**（阶段机 `telegraph→wave→breather→victory/defeat` + 出生点采样/提案 + 七类事件；零 `entities`/DOM 依赖，页面只做实体生成与演出；参数唯一口径 `RULES.encounter`；2026-10-28 §4.155）。
  - `tank_revive.js`：死亡/复活状态机（满状态复活 + 无敌 + 友军据点旁随机点，依赖 `RULES.revive`）。
  - `tank_economy.js`：经济/存档/多存档槽位（元索引 + 槽位键 CRUD + migrateLegacySave；UPGRADE_DEFS 永久升级树 + scoreToPoints/buyUpgrade/applyUpgrades/buyExtraRevive）。
  - `tank_nodegen.js`：节点地图元素生成器（7 内置模板 + `generateNode(difficulty,{seed,templateId,scale})` 确定性生成 + `placeRoadNetwork` 路网 **v4 七拓扑**（A 贯通 / B 十字 / C 单侧 T / E 双侧 T / D 双平行 / G 网格街区 / I 双干贯穿）+ 建筑与路口沙包 + 重叠消解 + `generateStrip` 横向条带（`opts.chunkRows` 多行片网格 + 每行横向路面保证 + 行间接缝推出 + `fillEmptyBands` 补植）+ `clearCoversOnRoads` 道路上不得有房屋/树木的 verts 精判收尾（2026-10-18 #U35））。
  - `tank_map.js`：线性节点链生成 + 难度曲线 + 节点实体化（generateRun/makeNode/scoreNode/materializeNode）。**M3-J 起含类型几何生成期接线**：`computeNodeKind`（类型标签唯一实现体，makeNode 前后各调一次同一函数避免两套口径）/ `planNodeKindGeometry`（按 `RULES.nodeKinds.geometry` 建护墙环 / 占领点 / 突破通道）/ `applyNodeKindGeometry`（`applyRunKinds` 在生成**之后**改 kind 时摘旧结构 → 重建 → 把压进新结构的敌人推出）；类型几何消费方是 `tank_objectives.js`。2026-11-03 §4.212。
  - `tank_objectives.js`：**节点任务类型的目标几何与目标欲望纯逻辑层**（M3-J，2026-11-03 §4.212）。`planDefendObjective` / `planGuardRing`（守点护墙环：几何涌现「只能从数个固定扇区命中、距离越远容差越小」，**无任何远近特判**）/ `planCapturePoints` / `planBreakthroughChannel` / `coverBlocksChannel` / `pickEngageTarget`（按 `objectiveBias` 打分选敌方目标，`bias<=0` 短路返回玩家 ⇒ 零回归）/ `guardTargetAsEntity` / `objectiveBiasFor`。零 DOM、零 `entities` 依赖。**必须早于 `tank_map.js` 加载**（生成期要调它的 `plan*`），`tank_battle.html` 与 `tank_3d.html` 已按序引入。
  - `tank_flow.js`：全局流程状态机（map/battle/settlement/reward/gameover + home/loadout/shop，白名单转移 + watchFlow）。
  - `tank_camera.js` / `tank_minimap.js`：摄像机跟随与视口剔除 / 小地图绘制（均纯逻辑可 Node 测试；小地图含**公路整链多边形**（`roadCoverPolygonPoints`，road 的 `verts` 是局部坐标，逐点经 `worldToMinimap` 换算以适配 strip 的 `sx≠sy`）与**补给点标记**（`minimapSupplyMarks`，`opts.supplyStations`）——2026-10-18 #U35。**`renderCamPos` 为渲染专用相机位置（屏幕像素对齐 `round(x·zoom)/zoom`），物理/AI/命中仍读浮点 `cam.x/cam.y`**——#GT 2026-10-18。**`pointerToWorld` 是指针→世界坐标的唯一入口（I4，2026-10-27 §4.147）**，真 3D 时只替换这一处）。
  - `tank_perf.js`：**R0 性能采样**（环形缓冲 + 分位统计，纯逻辑；battle 主循环逐帧记录 update/draw，`__TEST__.perf()/mem()` 读取，2026-10-27 §4.147）。
  - `tank_battledraw.js`：battle 战斗场景绘制层（drawTank/drawShells/drawCover/drawFoliage/部署物绘制 + **`railChargeProgress`** 电磁炮充能进度 0..1，2026-10-18 #U38），ctx 显式传参。
  - `tank_hud.js`：battle/bench/codex **共享 HUD 渲染工具**（2026-10-15 HUD 渲染合并：抽重复逻辑为纯函数；渲染形态——环 vs 条、位置——仍留各自页面）。
  - `tank_exposure.js`：**玩家侧暴露度读数层**（`exposureFor(player, enemies)` → 三档 隐蔽/暴露/被察觉；**纯读**：不写实体字段、不新增判定；口径与 `tank_ai.js` 的 `enterDCamo` 逐项对齐；2026-10-27 §4.169）。
  - `tank_fx.js` / `tank_paint.js` / `tank_dmgtext.js`：战斗特效 / 程序化坦克渲染 / 伤害飘字（纯 ctx，无 DOM 依赖；`tank_fx` 含电磁炮放电弧 `spawnRailDischarge`/`drawRailArcs`/`railArcCount`——注意 `updateFx` 会**重新赋值** FX 数组，读当前长度必须走访问器，不能读导出的数组引用）。
  - `tank_assets.js` / `tank_audio.js`：贴图资产层（ASSET_DEFS + 离屏烘焙缓存，**程序化烘焙为唯一实机路径**；`assets/<key>.png` 是后期贴图接线，当前无图） / 声音系统（SOUND_DEFS + 惰性 AudioContext，全合成零资产）。**本仓库不出图**（2026-10-23 用户裁定，见 `docs/DEVELOPMENT.md` §4.124）：后期美术落盘与锚点验收见 `docs/ASSETS-PIPELINE.md`。
  - `tank_bindings.js`：**键位唯一数据源**（KEY_BINDINGS/ACTION_INFO + createInputController 统一 keydown/keyup + describeBindings + loadSettings/saveSettings）。
  - `tank_panels_core.js` / `tank_panels_dom.js` / `tank_panels.js`：面板分层（纯核心 + 卡牌事务 snapshotCardTx/rollbackCardTx + parameterClamp / DOM 适配 / 门面）。
  - `tank_devpanel.js`：开发者面板共享模块（`mountDevPanel(host)` 动态构建四 Tab devPanel——实时/卡牌/参数/开关，battle 与 bench **两页同源**；页面能力经 host 注入：getPlayer/getCardPool/getCtx/cardClick/cheatsInit/onCheatChange/liveData/extraSwitchHTML/hideSolutionSection 等；#F 2026-09-20 抽离，原 battle 内联面板与 bench 旧 `#benchPanel` 已移除）。
  - `tank_sim.js`：回放代理玩家 harness（仅测试链使用，不影响正式游戏）。
  - `tank_halfgeom.js` / `tank_move.js` / `tank_listio.js` / `tank_presets.js` / `tank_schema.js` / `tank_screens.js`：半侧对称几何+normalizeBarrel / 统一运动 driveTank / tanks/ 读写 / 炮管炮盾预设 / 字段架构表 + 外部 JSON 契约（`validateTank` 校验 + 规范化读写 + `tankAvailable` / `tankIdsForPool` 三池判据，§4.224 / §4.225 / §4.226） / 覆盖层 UI 纯逻辑视图模型。

## 2. 文档分工与条目生命周期（开始工作前必读）

（**分卷结构**：`docs/` 目录收纳四份主文档（DEVELOPMENT / PLAN / ISSUES / ARCHIVE）+ `specs/` 五卷系统规范；`AGENTS.md` 位于仓库根目录供 Agent 自动发现。归档正文按月分卷至 `docs/archive/`，任何 agent **严禁全文读取归档分卷**——按 `ARCHIVE.md` 索引定位后 Grep 切片。拆分前原文快照：`docs/archive/2026-08-development-full-snapshot.md`。）

> **🆕 specs 已 wiki 化（2026-10-21）**：`docs/specs/<卷>/` 五卷目录下共 **78 个 `.md`**（**2026-11-01 实测**：68 个纯主题页 + 5 个 `index.md` + 5 个 `changelog.md`；其中 6 页为整页「设计预留」、另有 6 页部分内容设计预留），单卷文件 `docs/specs/<卷>.md` 保留为 **§N 兼容索引页**。**改 specs 前必须先读 `docs/WIKI-STYLE.md`**——它是 specs 形态的唯一规范权威。详见 §2.3。

| 文档 | 角色 | 职责 | 更新时机 | 生命周期 |
|---|---|---|---|---|
| `docs/DEVELOPMENT.md` | 长期权威 | §0 文档体系索引与目录 / §1 核心方向 / §2 架构演进 / §3 当前状态与下一步 / **§4 批次落地结论（按编号递增）**——§4.0 为已归档条目的编号索引表，§4.27 起为正文。 | 每个批次实现并验证后新增一个 §4.x 编号条目（**续写在 §4 正文末尾、编号递增**）；路线顺序变化时更新 §3。 | 长期维护，唯一内容权威；§4 只增不回改（被推翻的旧结论以注记指向新节，不删原文）。**§4.1~§4.26 逐条正文已于 2026-09-23 归档**（原文快照见 `docs/archive/2026-09.md`），编号与归口保留在 §4.0 索引表；**禁止再让 §4 出现编号缺号或降序排列**。 |
| `docs/specs/<卷>/` | 系统子文档（**wiki 正文**） | 各系统规范的**现行口径唯一权威**：combat（战斗/弹种/能力/AI/特效/音频）/ map（地图/掩体/路网/水域）/ cards（卡牌）/ boss / editor（编辑器工具链）。每卷含 `index.md`（卷首页导航）+ 主题页 + `changelog.md`（沿革/已作废）。 | 对应系统设计定型或实现落地时。 | 长期维护；旧值被取代时加「已被 X 取代」注记后改写为现行值。**改法见 §2.3 与 `docs/WIKI-STYLE.md`**。 |
| `docs/specs/<卷>.md` | **§N 兼容索引页** | 保留全部原章节编号（`## N.` / `### N.M`），每节 1~3 行摘要 + 「详见」链接指向主题页。**不承载正文**。 | 仅当新增/删除章节、或摘要与正文失配时 | 长期维护；**编号是外部契约，禁止重排**（597+ 处引用依赖）。 |
| `docs/PLAN.md` | **临时** | 近期待办与计划：待办总览表 + 执行方案（是计划，非承诺）。 | 规划近期工作或更新条目状态时。 | 条目实现并验证后**删除并归档**；只保留未完成项。 |
| `docs/ISSUES.md` | **临时** | **仅已核实的问题**：每条必须有 `file:line` 证据、根因/影响、复现条件、状态（`待处理`/`处理中`）。 | 确认新问题（新增编号条目）或修复既有条目时。 | 修复验证有效后**删除并归档**。 |
| `docs/ARCHIVE.md` | 只读归档索引 | 完结条目**索引表**（按日期升序）+ 分卷链接；正文在 `docs/archive/<yyyy-mm>.md`。 | 条目走完生命周期被删除时。 | 只增不删；新行加表尾；主文件保持极小。 |
| `AGENTS.md`（本文件） | Agent 工作流 | 概览、命令、架构、文档分工与生命周期。 | 工作流、目录结构或约定变化时（至少每次大整理后同步）。 | 长期维护。 |

**条目编号规则**：ISSUES 问题按批次字母编号（`#A`/`#B`/`#C`…）+ 会话内递增（#A1、#B6、#C1…），编号不复用、跨批次延续；归档与 DEVELOPMENT 引用时保留原编号以便追溯。

### 2.1 文档一致性纪律（防冲突/重复/过期）

- **权威单向归口**：系统**现行细则**只写在 `docs/specs/<卷>/<主题页>.md`（wiki 正文）；`DEVELOPMENT.md` §4 只留简结论 + 「细则归口 specs/<卷>/<页>.md」指针；`docs/specs/<卷>.md` 兼容索引页只放摘要与「详见」链接、**不放正文**；**禁止把临时文档（PLAN/ISSUES）当作权威引用目标**——引用它们的章节会被重写/删除，引用已归档问题应改指 `docs/archive/<yyyy-mm>.md`。
- **被推翻的设计不静默删除**：主文档 §4 历史条目保持原文 + 加「已被 §4.x/§y 取代」注记；specs 内旧数值改写为现行值并在原处留沿革注记。读者应能只读 specs 就得到现行口径，只读 DEVELOPMENT §4 就能追溯演进。
- **同文档内禁止重复罗列数值**：同一数值/参数表只允许一个「唯一口径」小节（如 combat.md §3.2 弹种总表），其余位置一律指向它。
- **specs 章节编号是外部契约，不得重排**：实测 191+ 处文档/代码引用 `specs/<卷>.md §N`，历史批次日志又按「只增不改」维护 ⇒ **新增内容一律用新编号追加**，需要重组时用「卷首 §0 主题索引 + 批次节主题标签 + 数值唯一口径」三件套，**禁止重编号**。现行实践见 `DEVELOPMENT-batches-2026-10.md` §4.113。
- **specs 正文已 wiki 化（2026-10-21）**：`docs/specs/<卷>/` 五卷目录下共 **78 个 `.md`**（2026-11-01 实测：68 纯主题页（6 页整页设计预留）+ 5 `index.md` + 5 个 `changelog.md`）；`docs/specs/<卷>.md` 是 §N 兼容索引页（标题编号不变、每节 1~3 行摘要 + 「详见」链接）。**查现行口径先读 `<卷>/index.md` 或其 `changelog.md`**，不要直接读兼容页当正文。风格规范见 `docs/WIKI-STYLE.md`。
- **统计数字必须实测**：文档中的统计数字（卡牌数量/分布等）标注实测日期；引用过期数字前先重跑对应脚本（如 `node scripts/audit-content.js`）。
- **模糊词禁用**：章节标题与结论禁止「本轮/本批」无日期锚点的写法；一律带 yyyy-mm-dd（或月份）锚点。

### 2.2 条目的 4 步生命周期（删除必走，缺一不可）

当修复确认有效 / 功能实现并验证通过后：

1. **同步**：先写结论——① **`docs/specs/<卷>/<主题页>.md`**（战斗→`combat/` / 地图→`map/` / 卡牌→`cards/` / Boss→`boss/` / 编辑器→`editor/`）写**现行细则**，并按 §2.3 的「改 wiki 页三步」执行；② `docs/DEVELOPMENT.md` 新增一个 §4.x 编号条目（简结论 + specs 归口指针**指向主题页**、如 `specs/combat/ammo-system.md` + 三链验证记录），确保不依赖 PLAN/ISSUES 也能独立说明项目状态。
2. **删除**：从 `docs/PLAN.md` / `docs/ISSUES.md` 中**完全删除**对应条目。
3. **归档**：将被删条目**原文**追加到当月分卷 `docs/archive/<yyyy-mm>.md` 底部（标注来源文档、条目编号、删除日期），并在 `docs/ARCHIVE.md` 索引表**表尾**加一行（日期升序）。
4. **联动**：若结论影响后续规划顺序，同步更新 `DEVELOPMENT.md` §3（待办与下一步）与 `PLAN.md` §1（待办总览表）。

**约定：**
- **绝不凭空发明"疑似但未证实"的问题**——先拿代码证据（`file:line`，必要时定向复现）核实，再写入 `docs/ISSUES.md`。
- 未验证完成的条目**不得提前删除**（保持 `待处理`/`处理中` 状态即可）。
- 当对话确认了一个设计决策 / 完成了一个计划条目 / 修复了一个问题，**在收尾前走完 4 步生命周期**，避免决策只留在对话记录里。
- 若各文档描述冲突，判定顺序：**现行口径以 `docs/specs/<system>.md` 为准；演进顺序与状态以 `DEVELOPMENT.md`（§3 > §4 后条目）为准**；`docs/ARCHIVE.md` 与归档分卷仅供追溯，不参与现行判定。
- 每次大整理/批量审计后，**同步检查本文件（AGENTS.md）是否与 docs/ 现状脱节**（表结构、章节号、卷名）。

### 2.3 改 specs 的三步（wiki 规则，**任何写入 specs 的改动都必须走**）

> 形态权威：`docs/WIKI-STYLE.md`。本节是**执行摘要**；冲突时以 WIKI-STYLE 为准。

**先想清楚改的是哪一类**：

| 改动性质 | 动哪里 | 不动什么 |
|---|---|---|
| **改现有机制的数值/行为**（最常见） | ① 改对应**主题页**的「唯一口径」处 ② 更新 `<卷>.md` 兼容页该节**摘要**（若摘要提到了这个数值） | **不动编号**、不动其它页 |
| **新增一个机制/主题** | ① 新建 `<卷>/<kebab-topic>.md`（套 §3.1 四行头部模板）② 在 `<卷>/index.md` 的主题列表加一行 ③ 在 `<卷>.md` 兼容页**用一个新编号**（如 §29）追加「摘要 + 详见」 | 不动已有编号 |
| **彻底废弃一个机制** | ① 正文迁到 `<卷>/changelog.md` ② 兼容页该节摘要改为「已作废（日期），见 changelog」 ③ 主题页若整页作废，`index.md` 标注「已作废」 | **不删编号**（外部引用仍要能解析） |

**三步执行（缺一不可）**：

1. **改正文**：编辑 `docs/specs/<卷>/<主题页>.md`。数值只写在**全卷唯一**的「唯一口径」处，其余页写链接。旧值保留为沿革注记（`~~旧值~~ → 新值（YYYY-MM-DD #编号）`），**不得静默删除**。
2. **对齐兼容页**：若该节的**摘要**受影响，同步 `docs/specs/<卷>.md` 对应节（1~3 行 + 详见链接）。若只是正文细节变化、摘要仍准确，可不改。
3. **跑链接自查**：
   ```powershell
   node scripts/wiki-check.js          # 全 docs 树：断链 + 失效锚点（见 §3.1）
   ```
   新增/改名页面后**必须**跑——改文件名而不改引用是最常见的 wiki 破坏方式。

**新增页面的四条硬性要求**（WIKI-STYLE §3.1）：
- 四行头部：`**摘要**`（≤60 字）/ `**适用版本**`（现行 YYYY-MM-DD / 已作废 / 设计预留，可混装）/ `**源自**`（原节号）/ `**相关**`（2~4 个链接）
- 末尾必须有 `## 相关页面`（2~4 条，每条一句为什么相关）
- `## 目录` 仅在 ≥3 个 h2 时加（2 节页面加目录是噪音）
- 文件名英文 kebab-case；标题中文

**禁止事项**（WIKI-STYLE §10 反例）：
- ❌ 把正文写回兼容页（那就不是索引页了，拆分失去意义）
- ❌ 重编号、删编号、改编号顺序
- ❌ 同一数值在两页各写一遍
- ❌ 主题页里贴历史批次日志（应进 `changelog.md`）
- ❌ 用 `§3.2` 作页内跳转（`§N` 只作溯源标注）

**修改后自检清单**（对应 WIKI-STYLE §8 的 8 项，日常改动用简化版）：
1. 编号集合未变（`grep '^## [0-9]' docs/specs/<卷>.md` 与改动前一致）
2. `node scripts/wiki-check.js` → broken=0、anchorBad=0
3. 全卷搜该参数名，确认「= 值」只出现一次

### 2.4 三层文档层级（创意级 / 策划级 / 实施级，2026-11-01 用户裁定）

用户裁定的三层分工是**判断「一句内容该写哪个文件」的判据**，不新建目录、不改 wiki 三步。**权威判据表只此一处**，其它文件（WIKI-STYLE §5、specs README、角色卡）只放指针，不得重复罗列：

| 层 | 管什么 | 落点 | 谁产出 |
|---|---|---|---|
| **创意级** | 游戏主要方向、玩法、设定、剧情（定性） | `docs/specs/<卷>/<kebab-topic>.md` 中标注「**设计预留**」的页的定性部分（类型体系总纲、胜利条件语义、Boss 挑战方向） | `creative-director`（经用户审核后落笔） |
| **策划级** | 具体车辆/武器/机制/数值的计划（具体表） | 同上设计预留页的**具体表**（配表、bonus 档位、读条阈值等）；落地后按 §2.3 迁入现行主题页的**唯一口径**处 | `creative-director`（设计）→ `role-*`（落地时改口径） |
| **实施级** | 代码如何实施、依赖关系、完成门 | **只进** `docs/PLAN.md`（拆分批 + 完成门，如 §2.8.6 N1~N8）与 `docs/DEVELOPMENT.md` §4（落地结论）；**不进 specs** | `lead-programmer`（拆分）/ `role-*`（执行）/ 结论记 §4 |

**三条不重叠纪律：**
1. **实施级不进 specs**：specs 主题页的「实现与约束」一节只写**已落地机制**的代码入口/字段名/易错点指针；**未落地**机制的实施步骤一律进 PLAN 拆分条目，否则与「现行口径只有一个家」冲突。
2. **策划级数值只有一个家**：设计预留页里的数值是「计划值」；落地后必须按 §2.3 迁入现行页唯一口径处，并在设计预留页改标「已落地」或留沿革注记——同一数值不得在两页都是「当前值」。
3. **两层职责不跨写**：`creative-director` 只写创意级+策划级设计（specs 设计预留页），`lead-programmer` 只写实施级拆分（PLAN），`role-*` 只写代码与现行口径页；同一任务的同一层内容只由一层产出（与 §3.6.1 硬规则 1 同源）。

> **与 §3.6.1 三层职责表的关系**：本表是「**文档层级**」判据，§3.6.1 是「**职责层级**」；映射为 §3.6.1 层 1（战略）≈ 创意级+策划级、层 2（拆分/测划/门禁）= 实施级计划与验收、层 3（执行）= 实施级落地。

## 3. 关键开发工作流

### 3.1 启动原型（dev server — 必需，不可省略）

原型必须通过 HTTP 服务打开——它们会 `fetch('api/tanks')` 并加载共享的 `js/` 模块，两者在 `file://` 下都无法工作。

- 启动：`npm start`（或 `npm run dev`，或双击 `start.bat`）。
- 访问（默认端口 8000，可用 `PORT=9000` 覆盖）：
  - `http://127.0.0.1:8000/` → index.html（首页路由）
  - `http://127.0.0.1:8000/tank_battle.html`（正式游戏）/ `tank_bench.html`（装甲测试台）
  - `http://127.0.0.1:8000/tank_designer.html`
  - `http://127.0.0.1:8000/tank_compare.html`
- 校验：`npm run check` —— 对共享模块、`server.js` 及**七个页面**的每个内联 `<script>` 做语法冒烟 + typecheck（无需浏览器）；`npm run wiki:check` —— 全 `docs/` 树的 Markdown 链接与锚点校验；`npm test` —— 全套 Node 测试链；`npm run test:browser` —— 浏览器链（smoke / r3 / run / r4 + ally + 3d + encounter，r4 覆盖主副武器与技能/商店实战，encounter 覆盖 G1 波次遭遇全链路；需系统 Edge，playwright-core 无头）；`npm run baseline` —— **R0 渲染基线**（三场景固定截图 + 性能采样，默认 `--check`，首次用 `--write` 记录；基线在 `tmp/`，不入库）；`npm run baseline:3d` —— **G1 3D 场景基线**（固定相机/冻结首帧截图 + 帧时间）。六者都应全绿。**⚠️ CI 只守一件事（2026-11-19 重建，§4.214）**：`.github/workflows/ci.yml` 的 `node-floor` job 用 Node **22 / 24** 实跑 `npm ci` + `npm test`，验证 `package.json` 的 `engines.node: ">=22"` 声明成立。**其余五条命令 CI 不跑**（本地可完整执行、检测能力零增量），所以「已通过」仍须由本地执行记录背书；只有「Node 版本地板」这一维由 CI 兜底。
- **改过 docs 再加一条**：`node scripts/wiki-check.js` —— 全 `docs/` 树的 Markdown 链接与锚点校验（断链 / 失效锚点）。**改 specs 页面、改文件名、改标题后必须跑**（见 §2.3）。仅改代码/测试时不需要。

### 3.1.1 本机能拦 vs 只有 CI 能拦（2026-11-19 实测分流）

§3.1 的六条命令是**推送前的主要验证入口**。2026-11-03 曾整体移除 CI（§4.213），2026-11-19 按**实测分流**重建为只守 Node 地板（§4.214）——即除「Node 大版本实跑」以外的维度仍无自动兜底。但「本地全绿」不等于「跨环境成立」——下表把二者分开，**避免 agent 因为本地绿了就默认交付安全**：

| 失败维度 | 本机能否发现 | 依据与处置 |
|---|---|---|
| 语法 / 类型 / 单测 / wiki 链接 | ✅ 能，`npm run check` + `npm test` + `npm run wiki:check` | 与 CI 跑的是同一套命令，无检测能力差异 |
| lockfile 与 `package.json` 脱同步 | ✅ 能，`npm ci --dry-run` exit=0 即可（无需装包） | 11s 内完成，应纳入大改依赖后的自检 |
| **引用路径大小写** | ✅ 能，`npm run check` 内含断言 | Windows NTFS 大小写不敏感会让 `fs.existsSync('js/TANK_RULES.JS')` 返回 true，Linux ext4 敏感 ⇒ 改前必红。**2026-11-19 已把精确大小写比对写入 `scripts/check-html.js`**（页面 script/link + `require` 相对路径，逐段 `readdirSync` 精确比对），见 §4.214 |
| **Markdown 链接的路径形状** | ✅ 能，`npm run wiki:check` 内含断言 | 盘符绝对路径（`E:\...`）与反斜杠分隔符在 Windows 上被 `path.resolve` 解析成本机真文件、`existsSync`=true ⇒ 本地全绿；Linux 上解析成怪路径 ⇒ CI 必红。**2026-11-19 已把 `ABSPATH` / `BACKSLASH` 断言写入 `scripts/wiki-check.js`**（在存在性判定之前拦截），见 §4.215 |
| **Node 大版本 API 地板** | ❌ **默认不能**，但可用 `npx node@<ver>` 手动验 | 本机无版本管理器，却能 `npx -y node@22 -v` 直接拉二进制。**必须实跑而非 `--check`**：`import.meta.dirname` 在 Node 18 语法合法，`node --check` 通过，只在运行时抛 `ERR_INVALID_ARG_TYPE` |
| 浏览器链（Edge headless） | ⚠️ 能，但需系统 Edge | `npm run test:browser` 在 Ubuntu runner 上跑不了，从未进过 CI |
| 行尾 / 路径分隔符 / 编码 | ✅ 本仓库已规避 | `git ls-files --eol` 全 `i/lf`；硬编码反斜杠 0 处；`.gitattributes` 为 `* text=auto`。**`git archive` 产出的 CRLF 是本机 `core.autocrlf=true` 的检查过滤器产物，不是仓库内容**，别据此误判 |

**两条硬纪律（写在这里是因为它们最容易只在事后才被发现）：**

1. **动了 `engines.node` 或用 Node 新 API 时，必须用最低声明版本实跑一次**，不能只跑当前版本。当前声明 `>=22`，验证方式：`npx -y node@22 node_modules/.bin/...` 或 `npx -y node@22 scripts/run-tests.js`。在 npx 派生进程下若遇 `os.tmpdir()` 写入 `EPERM`，重定向 `$env:TEMP`/`$env:TMP` 到工作区 `tmp/` 即可（不是代码问题）。
2. **看到「本地绿、CI 红」时先怀疑大小写与 Node 版本**，不要先去怀疑工具链。这两个维度是 Windows 单机唯一骗人的地方。

> **已知缺口的兜底判定**：`test-asset-pipeline.js` 在受限沙箱下用 `spawnSync` 捕获子进程输出会报 EPERM（`AGENTS.md` §3.7 已记），在无沙箱环境下正常。它**不是** API 地板问题的检测手段。
>
> **同理还有一类「本机永远看不到」的盲区：外部可执行名**。`test-asset-pipeline.js` 曾写死 `spawnSync('python', …)`，而 Ubuntu 24.04 起按 PEP 394 不再提供 `python` 别名（只有 `python3`）⇒ CI 首次运行会红在一个与代码无关的点上。2026-11-19 已改为 `['python','python3']` 顺序探测、都不可用时明确跳过（§4.214）。**新增任何调用外部程序的测试时，必须同时考虑 Linux 上的可执行名差异，并在本地以「第一个不存在」的环境验证回落路径。**
>
> **第三类同类盲区：时间戳哨兵的 `|| 0`**。`js/tank_entity.js` 的撞击冷却曾写 `(a._ramHitAt[pairKey]) || 0`，把「从未记录」压成「在 t=0 记录过」⇒ 进程启动后前 0.5 s 的撞击伤害全部静默丢失。本机看不见（跑测试时进程早已越过 0.5 s），**CI 与回放模式都从 t≈0 起算 ⇒ 必崩**。2026-11-19 已改为 `null` 哨兵并加「时钟原点」回归断言（§4.215）。**凡时间戳/冷却做哨兵，一律用 `null` 显式区分「未记录」，禁止 `|| 0`。新增时钟相关断言时，必须确认被测模块真能读到注入的 `simNow`**（各模块用 `typeof simNow === 'function'` 探测，测试文件需 `global.simNow = U.simNow`，否则断言是假见证）。


### 3.2 测试坦克战斗

- 通过 dev server 打开 `tank_battle.html`。
- 用 HUD 中的「坦克选择」下拉从 `tanks/` 一型一文件列表（`api/tanks`）加载不同坦克配置到玩家/靶车，横向对比。

### 3.3 设计与测试坦克几何

- 通过 dev server 打开 `tank_designer.html`。
- 该工具可编辑车体/炮塔多边形、逐边装甲，并内置「甲弹对抗」测试（入射角/等效厚度/跳弹判定）。
- 设计器保存会写回 `tanks/<id>.json`（`POST /api/tanks/<id>`）；`tank_battle.html` / `tank_compare.html` 重新加载列表即可生效（`applyTankConfig()` 在 `js/tank_model.js`）。

### 3.4 脚本加载顺序（新增模块/脚本时注意）

浏览器端无模块系统，顶层函数与常量即全局。`tank_rules.js` 必须最先加载（其他模块在顶层引用 `RULES`）；`tank_utils.js` 在 `tank_geometry.js`/`tank_cover.js`/`tank_halfgeom.js` 之前（后两者复用 utils 的 `rotate`/`distToSegment`）；`tank_entity.js` 中声明的 `entities` 数组是全局唯一实例，不得重复声明。`tank_halfgeom.js` 提供 `normalizeBarrel`，在原型/设计器中都先于 `tank_model.js` 加载。`tank_ai_squad.js` 与 `tank_ally_command.js` 都必须在 `tank_ai.js` 之前（后者运行时调用 `holdGate` / `allyCommandDecide`）。新增共享模块时遵守「纯逻辑可 Node 测试、DOM 接线留页面」的分层约定，并**把顶层全局函数登记进 `types/globals.d.ts`**（共享模块全局符号的声明表）——漏登记会让其他模块里的 `typeof x === 'function'` 惰性解析守卫在 `tsc --noEmit` 下报 TS2552，而 `node --check` 与 `npm test` 都看不见（2026-12-25 §4.230 教训）。

### 3.5 大文档与大输出读取纪律（防 agent 死循环）

`docs/archive/` 归档分卷（单卷可达 ~230KB）与 `npm test` 输出远超单次工具调用的舒适吞吐。**约定：**

- **Grep 优先**：先用关键词/章节标题定位行号，再带 offset/limit 切片读取所需片段；**禁止对归档分卷全文读取**。
- **同一文件重复读取 ≤ 3 次**；需要跨节交叉核对时优先 Grep 而非多次全文。
- **测试输出**：验证只看退出码 + 尾部摘要/失败行，抽查具体断言用定向检索，不把完整输出灌进上下文。
- **子代理派发**：预消化证据进提示词、给停止条件与调用上限、只读调查类任务明确「不得修改任何文件」、不委派已完成的工作。

### 3.6 多 Agent 写域纪律（2026-10-19 起）

**必要时使用子代理。**

本项目的角色与写域**唯一权威是 `.claude/skills/rogue-tank-roles/SKILL.md`**（索引）+ `.claude/agents/role-*.md`（6 个 subagent：combat / mapgen / systems / content / render-fx / verify-docs）。

> **历史沿革**：2026-09-13 起曾用 `.dsh/agents/*.md` 定义 14 个 specialist；2026-10-19 收敛为 `.dsh/skills/` 下 6 张角色卡 + 1 份索引；**2026-10-27 迁移到 Claude Code 原生结构**——角色卡转为 `.claude/agents/role-*.md`（subagent，可用 `Agent` 工具的 `subagent_type` 直接派发），流程类 skill 保留在 `.claude/skills/`（`rogue-tank-roles` / `doc-workflow` / `sandbox-verify` / `shared-module-dev` / `test-runner`），`.dsh/` 已删除。不要再按 `@tank-combat`、`/task {agent:...}` 这类旧用法操作。

**并行派发前必须确认：**

1. **写集合两两不相交**。同一批次内，`tank_battle.html` / `tank_bench.html` / `tank_3d.html` / `index.html` / **同一个 specs 卷（`docs/specs/<卷>/` 全部主题页 + 该卷的 `<卷>.md` 兼容页，视为一个不可分割的写单元）** 各只允许**一个**角色写；其余角色只交付 `js/` 模块。**跨卷并行**是允许的（如本批 combat / map / cards+boss+editor 三路并行）。**完整单写者表以 `.claude/skills/rogue-tank-roles/SKILL.md` §1 为准**（2026-10-29 补入 `tank_3d.html` / `index.html` / `tank_compare.html` / `tank_codex.html` 与 `tank_encounter` / `tank_exposure` / `tank_ui` / `tank_perf` 四个模块）。
2. **`RULES` 只有一个写者**（`role-systems`）。需要新调参的角色提需求，不直接改 `js/tank_rules.js`。
3. **验证统一收口**：任何角色完成改动后不自称验证通过，由 `role-verify-docs` 跑三链（见 §3.1）。
4. **测试文件必须登记**：新增 `scripts/test-*.js` 时必须同时加入 `scripts/run-tests.js` 的 `TESTS` 数组——`check-html.js` 会以「孤儿测试」直接判红。

### 3.6.1 三层职责与机械门禁（2026-10-28 studio-integration 引入）

从 Claude-Code-Game-Studios 引入四个方法论 agent（`creative-director` / `lead-programmer` / `qa-lead` / `qa-tester`）与四个技能（`qa-plan` / `test-evidence-review` / `bug-triage` / `perf-profile`），**只引方法不引流程**——上游的 `settings.json` 钩子、`CLAUDE.md`、`production/` 目录约定与 story/sprint 体系均未引入（见 `.claude/skills/THIRD-PARTY.md`）。

**层级与产物落点（产物一律进现有文档，不新建目录）：**

| 层 | 谁 | 产出 | 落点 |
|---|---|---|---|
| 1 战略 | `creative-director` | 机制/地图等重大设计决策 | `docs/specs/<卷>/<主题页>.md`（经用户审核后才落笔） |
| 2 拆分 | `lead-programmer` | 大节点拆成可验收小条目 | `docs/PLAN.md` 条目 + 「完成门」 |
| 2 测划 | `qa-lead` | 本批次测试范围与判据 | 该 PLAN 条目下的「测试范围」小节 |
| 3 执行 | **`role-*` 六张卡** | 代码与测试 | `js/`、页面、`scripts/`（写域唯一） |
| 3 执行 | `qa-tester` | 实测结果与缺陷 | `docs/ISSUES.md`（编号 + `file:line` 证据） |
| 2 门禁 | `qa-lead` | 通过 / 不通过 | `DEVELOPMENT §4.x` 的三链验证记录 |

**两条硬规则：**

1. **写域权威仍是 `role-*`。** 工作室 agent 只出报告与建议，**不得直接改 `js/` 与页面**；同一任务只派一层执行者，两层同时执行视为违规。
2. **门禁由机器判定，不由模型自述。** 四条全满足才算通过：① `npm run check` 退出码 0 ② `npm test` 汇总 `0 失败` ③ 本批次新增断言数 ≥ 计划值 ④ 至少一条负向断言。任一条不满足即判 INCOMPLETE；`INCONCLUSIVE` / 退出码 86 属环境限制，**既不算通过也不算失败**。

> 无人值守模式（夜间长跑）：工作室 agent 的「每次写入前询问」协议在本仓库**不适用**——改为「写完留证据」，证据即上表产物。用户审核只发生在战略层（第 1 层）与批次收尾。**2026-10-29 已把该适配写进四个 agent 的提示词**（原先只写在本节，agent 单独加载时仍会读到上游的「先问再写」并停住）。

### 3.7 沙箱内验证的已知边界（2026-10-19 实测）

| 链 | 沙箱 workspace-write | 权限放宽后 |
|---|---|---|
| `npm run check`（语法 + tsc） | ✅ 全绿 | ✅ |
| `npm test`（94 个 `test-*.js` + `validate-content.js` = 95 项登记，2026-12-26 实测；含 `scripts/test-perf.js` 68 条断言） | ⚠️ **86 通过 / 1 失败**（87 项时实测）：唯一失败项 `scripts/test-asset-pipeline.js` 用 `spawnSync` **捕获**子进程输出（`tools/dump-cover-refs.mjs --check`、`covers-anchor-check.py`），管道 stdio 在 workspace-write 下报 EPERM、退出码为 `null`（已用 `node -e` 最小复现直接证明）。`run-tests.js` 自身已改文件句柄重定向故不依赖管道 | ✅ **95 通过 / 0 失败**（2026-12-26） |
| `npm run test:browser`（九链） | ⚠️ 报 `spawn EPERM`（命名管道被禁）并输出 `INCONCLUSIVE` + 退出码 86 | ✅ 九链全绿（2026-12-24 实测；r4 A1 与友军链 target-lost 两条长帧抖动断言已于 §4.218 改条件等待） |

**不要把 `INCONCLUSIVE`/86 当成代码失败**；它明确表示环境未放开。历史上该噪音被误读为「浏览器链坏了」，导致多轮无效排查。

## 4. 架构要点

- **节点式地图**：游戏是节点式地图推进，不是无限波次。每个节点是独立、有边界的战场（详见 `docs/specs/map.md` §1）。
- **主副武器与主动技能**：坦克配置为 `weapons.primary` + `weapons.secondary` 单副武器槽；**左键/空格 = 主炮专属（`tryFirePrimary`，空格齐射）、`F`（按住连发）= 副武器击发（`tryFireSecondary`）**——2026-09-17 #C4e 起取消主/副切换（`activeWeaponSlot` 已移除）；**开关类副武器（`missile` 激活/取消、`mine_layer` 预形态/确认）的 F 一律走原生 `keydown` 边沿**，不得由主循环逐帧轮询（会每帧翻转，见 `docs/specs/combat.md` §8.2「开关类副武器 F 边沿口径」）；主动技能/装备**按 key 独立冷却**（`abilityCds[key]`，含 innate 修理箱/医疗包/灭火器）（详见 `docs/specs/combat.md` §4）。
- **召唤与部署**：固定炮塔/地雷/战术掩体/无人机注册进 `deployables`/`drones`，Boss summons 走同一敌对 AI（详见 `docs/specs/combat.md` §4）。
- **跳弹**：各弹种独立跳弹角（per-ammo `ammoBounceAngle`，65°~90°，AP 基准 >70°；noBounce 弹种如 HEAT/HE 系完全不跳弹；数值唯一口径 `docs/specs/combat.md` §3.2）。炮弹跳弹后沿命中面法线方向真实反射，可能造成二次命中；**二次跳弹不允许**。
- **掩体与地形系统**（现行值以 `docs/specs/map.md` §5.2 为准）：
  - `full`（全高）掩体与 `rock`（岩石）：确定性 100% 格挡直射实弹；岩石不可通行且挡弹。
  - `water`/`river`：炮弹越飞（`shellBlock: false`），坦克**减速通行（`passability: 0.4`，2026-09-14 重做）**；完全浸入触发溺毙倒计时（`RULES.drowning`，8s 沉没摧毁；**Boss 免疫**——2026-10-15 用户裁定，见 `docs/specs/map.md` §11），AI 具备避水绕行。
  - `mud`：炮弹越飞，坦克减速通行（0.4）。
  - `half`（半高）掩体**已整体删除**（2026-09-20 #E3 用户裁定）：`RULES.coverTiers.half` 定义、`RULES.heights.cover.half`、`getExposure` 的越掩插值、`shellBlock:'grad'` 拦截链与 `s.dec` 曝光缓存**全部移除**；`ruined`（残破建筑）归入全高确定性挡弹，`stump`/`rubble` 残骸不再挡弹。**现行 tier 全集与取值以 `RULES.coverTiers`（`js/tank_rules.js`）为唯一口径**，详见 `docs/specs/map.md` §12。
  - 路网：`placeRoadNetwork` **v4 七拓扑**（A 贯通 / B 十字 / C 单侧 T / E 双侧 T / D 双平行 / G 网格街区 / I 双干贯穿）+ `bakeNodeGroundLayer` 预烘焙 + 路口标线挖空；**可破坏楼房 tier `building`**（3 发 → `ruined` → `rubble`）（详见 `docs/specs/map.md` §10.1/§10.2、§13）。
  - 地图元素体系（树/灌木/栅栏/沙袋/残骸）：行为由 `RULES.coverTiers` 的 tier 描述，运行时 hp/残骸状态挂在 `covers` 实例上。
- **属性三层结构**：`base` / `modifiers` / `stats`（`computeStats` 先加后乘，战斗逻辑只读 `tank.stats`，不摸 `base`）。卡牌/Boss 阶段/局前永久升级/局内商店均经 modifiers 注入，scope 分 permanent/run/timed，run 结束统一清除；卡牌通道受 `RULES.parameterLimits` 硬限钳制（装填 ≥1.0s / 极速 ≤150km/h 参数通道硬限；#U40 2026-10-19 起 aimSpeed/trackLock/crit 聚合边界无条件钳制，抽卡侧 #U20 据同表达限过滤满级卡）。
- **实体注册表**：中央 `entities` 数组（`id`、`team`、`spawn` 快照）管理所有单位，通过 `isHostile` / `nearestEnemyTo` / `resetEntity` 统一操作，不写死玩家/敌人变量引用。

## 5. 当前状态与下一步（不在此维护清单，只给指针）

- **当前状态、批次史、长期债务**：见 `docs/DEVELOPMENT.md` §3（唯一维护点）。
- **待办与排期**：见 `docs/PLAN.md`。**`PLAN.md` 只存未完成项**——已完成批次一律删除并归档，不在其中保留完成情况记录。当前内容：**现行路线是 §2.7 的「路线 C（MS1~MS5）」**——R0 地基 / A0 命令闭环 / R1 3D 切片 / G1 机制面（§4.147~§4.156）均已完成；**MS1 已收口（§4.177）、MS2 已收口（§4.180/§4.181）**，**下一阶段 = MS3「内容量落地与校准」**；**M3-A~M3-H 已落地（§4.203~§4.210，契约层/节点链/奖励/正名/防御/占领/突破/非战斗路由，全部开关默认 `false`）**，**M3-J 结构批已落地（§4.212：类型专属地图几何 + 敌方目标欲望，「各类型只是改名」已解）**。**2026-12-24：D5 干净重测（§4.219）与 D2/D3 同批启用（§4.220）已完成**——守军 + 20s 兜底 + 防御点为默认路径；该基线已被 §4.222 的内容量校准取代（节点 0 中位 214.0s）。**D4 同屏上限分档标定已于 2026-12-24 完成（§4.221：难度 ≤0.25 取 4、其余取 8；用户 2026-12-25 裁定默认保持关闭）**，**MS3 内容量校准已于 2026-12-25 完成（§4.222：7 波；节点敌数按难度分档，难度 ≤0.25 取 27 辆、其余 22 辆；节点 0 六局中位 214.0s 落进 D1 的 180~300s，高难度样本不足）**，**M3-J 数值校准已于 2026-12-25 完成（§4.223：四类型挂钟中位落进 D1；突破时限 180→300；`nodeKinds` 总开关仍关闭；四项遗留待裁定）**，**序 8 第一批（外部 JSON 契约层，§4.224）、第二批（设计器面板与导出，§4.225）、第三批（运行时读取点，§4.226）、第四批 ④-1（型别池 6 型 + 自动塔攻/防模式，§4.227）已于 2026-12-25 落地**，**第四批 ④-2（右键 = 副武器主交互，§4.228）已于 2026-12-25 落地**，**第四批 ④-3（smoke 全车标配，G 键，§4.229）已于 2026-12-25 落地**，**第四批 ④-4（反炮兵雷达，§4.230，默认关闭）已于 2026-12-25 落地**，**第五批 ⑤ 首发 8 台核心档配表（§4.231）已于 2026-12-26 落地**，**主武器安装卡下架与设计器武器面板已于 2026-12-26 落地（§4.232）**，**⑤ 22 台新车配表已全部落盘（§4.231 + §4.233）**，**下一步 = 4 台既有车的固化字段（导弹主武器化与车体瞄准待裁定）**。批次链与完成门见 §2.7 / §2.8.6.1，**2026-11-02 用户裁定 D1~D7 的执行顺序与门禁见 §2.10**（D1 单节点时长锚定 180~300s；D2/D3 守军+反冲击与防御点同批启用；D4 同屏上限按难度分档；D5 先契约层再校准；D6 车库固化排在 MS3 之后、M2 之前；D7 MS4 立即开跑）。其余：**友军指挥**（§3，单机三命令，排除多人；A1/A2 按 §2.7 明确不做）+ **车库武器固化**（PLAN §1 第 6 行，**已裁定、未排期**，设计已落 `specs/combat/weapon-binding.md` 与 `specs/editor/designer-weapon-config.md`，标「设计预留」）+ **既有远期模块**（§4）+ **分阶段 Steam 清单**（§5）。2026-10-24 用户反馈批次（AA-a §4.132 / AA-b §4.136 / AA-c §4.137 / AA-d §4.130）已全部关账，整节原文于 2026-10-27 归档至 `docs/archive/2026-10.md`；渲染现行规划归 `docs/specs/map/rendering-roadmap.md`，不再以伪 3D 路线 A 为最终方向。
- **查系统现行口径**：先读 `docs/specs/<卷>/index.md`（卷首页导航），再进具体主题页。五卷（combat / map / cards / boss / editor）目录共 **78 个 `.md`（68 主题页 + 5 index + 5 changelog，2026-11-01 实测；其中 6 页整页标「设计预留」——**不得当现行口径引用**）**，每卷有 `index.md` + 主题页 + `changelog.md`。**不要直接读 `docs/specs/<卷>.md` 当正文**——那是 §N 兼容索引页（只放摘要 + 详见链接）。历史沿革看 `<卷>/changelog.md`。**specs 章节编号是外部契约，禁止重排**（见 §2.1）；改 specs 必读 `docs/WIKI-STYLE.md` 与 §2.3。
- **待处理问题**：见 `docs/ISSUES.md`。**存量 2 条：#AB10**（遭遇时长内容量，规格已定 §4.159；波次导演已于 §4.180 进正式局，数值校准归 MS3）**与 #AB19**（守军默认启用后出口解锁判据的缺口，2026-12-24 §4.220 复查入册，待裁定）。#AB1~#AB9/#AB13/#AB14/#AB17/#AC2/#AC3/#AC4 已于 2026-11-02 走完 4 步生命周期归档（`docs/archive/2026-11.md`）；#AB11/#AB11b/#AB12/#AB18/#AC1 已于 2026-10-29 关账（§4.171~§4.178）。2026-10-24 用户反馈批次（AA-a~AA-d）已全部关账（§4.130/§4.132/§4.136/§4.137）；历史已核实问题见 `docs/ARCHIVE.md` 索引。
- **历史已完成条目**：`docs/ARCHIVE.md` 索引表（按日期升序）→ `docs/archive/<yyyy-mm>.md` 分卷正文（严禁全文读取）。
