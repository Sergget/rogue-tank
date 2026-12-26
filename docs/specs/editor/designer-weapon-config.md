# 设计器武器配置端（部分落地）

> **摘要**：设计器从几何/装甲编辑扩展为武器完整配置端——主副武器选型赋值、阵营可用性字段、发射锚点；契约层、`availability` / 武器锚点的面板与导出、运行时读取点均已落地，武器选型 / 参数赋值面板已于 §4.232 落地。
> **适用版本**：混装 —— 契约层（§4.224）、设计器面板 + 导出（§4.225）、运行时读取点（§4.226，2026-12-25）为**现行**；武器选型 / 参数赋值 / 自动塔参数（§4.232，2026-12-26）已为**现行**；弹种环 / 试射预览仍为设计预留
> **源自**：2026-10-29 用户裁定（原临时设计稿已删，本页为唯一口径）；本页新建，兼容页新增 §9
> **相关**：[坦克设计器](./designer.md) · [对比页与字段架构表](./compare-schema.md) · [内容工具与 appearance](./appearance-aimspeed.md) · [主副武器固化](../combat/weapon-binding.md)

## 目录
- [落地状态](#落地状态)
- [武器选择与赋值面板](#武器选择与赋值面板)
- [阵营可用性字段 availability](#阵营可用性字段-availability)
- [武器外观与发射点位](#武器外观与发射点位)
- [锚点坐标帧与导出规则](#锚点坐标帧与导出规则)
- [实施入口](#实施入口)

## 落地状态

> **本页混装。** 已落地的是 `availability`、武器锚点、**武器选型 / 参数赋值 / 自动塔参数**的面板、导出与运行时读取（见下表，2026-12-26 §4.232）；弹种环 / 试射预览仍是设计预留。

| 子项 | 状态 | 说明 |
|---|---|---|
| 主武器类型下拉 + 机制参数表 | **已落地（2026-12-26，§4.232）** | 数据 Tab「武器」区块；下拉 = `RULES.weaponTypes.primary`（旧「主炮模式」下拉并入，曲射 = `howitzer`）；参数行按该型别缺省参数表的键集生成 |
| 副武器类型下拉 + 赋值表 | **已落地（2026-12-26，§4.232）** | 下拉 = 无 + 型别池 6 型；参数行按该型别缺省参数表的键集生成；导出 `weapons.secondary` 的 `type` + `stats` |
| 自动塔参数（扇区 / 转速 / 攻防射程系数） | **部分落地（2026-12-26，§4.232）** | 转速 / 基础射程 / 伤害比例随副武器参数表落地（按缺省参数表键集生成）；扇区大小与攻/防两档射程系数是全局 `RULES.weapons.secondaryModes`（默认关闭、占位值），不进车型 JSON |
| `availability` 三布尔字段 | **契约层 + 设计器面板与导出 + 运行时三池过滤已落地（2026-12-25 §4.224 / §4.225 / §4.226）** | 数据 Tab 三勾选框；全勾（缺省）不写键。车库 / 友军 / 敌军 / 图鉴各自按池过滤，规则见「阵营可用性字段」 |
| `appearance.primaryWeapon.muzzleAnchor` | **契约层 + 设计器面板与导出 + 运行时读取已落地（2026-12-25 §4.224 / §4.225 / §4.226）** | 外观 Tab 勾选 + 坐标框 +「取炮口尖端」+ 画布品红标记；运行时弹道 / 炮口特效 / 曳光起点、炮管绘制与 3D 炮管都跟随锚点，缺省回退 `gunTip` |
| 副武器安装点 / 发射点位 | **设计器面板与导出 + 运行时读取已落地（2026-12-25 §4.225 / §4.226）** | `mount` / `angle` / `muzzleAnchor` 三个字段各自独立勾选 + 画布青色标记；坐标帧与运行时原点见「锚点坐标帧与导出规则」 |
| 特效按实例绑定 | **已落地（2026-12-25 §4.226）** | 特效层 `js/tank_fx.js` 只收坐标，起点由开火方按锚点给：主炮读 `muzzleAnchor`，自动塔 / 火箭 / 手动副武器读各自锚点 |
| 试射预览 | **已裁定，未落地** | 现外观 Tab 只有「预览瞄准」 |

## 武器选择与赋值面板

（设计器「数据」Tab 扩展）

| 区块 | 内容 |
|---|---|
| **主武器** | 类型下拉 = `RULES.weaponTypes.primary`（`standard` / `autocannon` / `double_barrel` / `clip` / `howitzer` / `railgun`；`missile_wire` 主武器化未落地，暂不进下拉）；选中后展开该类型的**机制参数表**（伤害 / 穿深 / 装填 / 弹速 / 散布 / 弹夹容量 / 双联间隔等），参数行按该型别缺省参数表的键集自动生成（不硬编码），可覆盖；与缺省相同的值不写键，非法值忽略，切换类型时清空覆盖 |
| **副武器** | 类型下拉（`rws` / `agl` / `sam` / `missile` / `missile_wire` / `rocket` / 无）+ 按类型展开赋值表；导出写 `weapons.secondary.type` + `weapons.secondary.stats` 覆盖（`fixedSecondary` 是 2026-10-29 旧稿字段名、未登记进契约，按现行契约落） |
| **自动塔参数**（rws / agl / sam） | 攻击扇区大小（角度）、炮塔旋转速度、基础攻击距离、攻/防两档射程系数、伤害跟随主炮比例（`damageFromBaseRatio`）、（rws）榴弹间歇配置 |
| **手动型参数** | 迫击炮初始射程 / 弹速；导弹引导能力（`lockArcDeg` 锁定扇区 / `lockSeconds` 锁定时长 / 线导修正）；火箭巢 `count` / `burstInterval`。**参数表 = `WEAPON_DEFAULTS` 对应项键集**，设计器按表生成输入行，禁止散落硬编码 |
| **弹种环** | 并入弹种环的第二武器选择（Bradley TOW / BMP-3 100 炮）+ 各弹种参数 |

> **落地注记（2026-12-26，§4.232）**：武器选型 / 参数赋值面板已落地——纯逻辑在 `js/tank_weapons.js`（`weaponsForDesigner` / `weaponParamRows` / `weaponStatApply` / `weaponsForExport`），UI 在 `tank_designer.html` 数据 Tab「武器」区块，接线在 `designer.js`；`DESIGNER_PASSTHROUGH_KEYS` 自本批起不含 `weapons`（改由面板读写）。契约由 `scripts/test-schema.js` ⑨ 锁住（载入→保存逐字节 round-trip、缺省不写键、遗留键保留）。**未落地**：弹种环、试射预览、`missile_wire` 主武器入口。

## 阵营可用性字段 availability

`tanks/<id>.json` 顶层新增（**纯增量契约**）：

```json
"availability": { "player": true, "ally": true, "enemy": true }
```

- 三布尔**独立**，缺省全 `true`（向后兼容既有 6 台）。
- **消费方三处，各自过滤互不串扰**（2026-12-25 §4.226 已接）：
  1. 玩家车库 —— `js/tank_screens.js`（`buildLoadoutViewModel` / `deploymentReady` / 提示文案）+ `tank_battle.html` 内联兜底；`server.js` 的 `GET /api/tanks?pool=player`（可选过滤）
  2. 友军池 —— `js/tank_ally_command.js` 的 `allyTankIdFor`（battle 的编队 / 喘息补员 / 生存补给站购买三处 + 3D 页两处）
  3. 敌方池 —— `js/tank_map.js` 的 `enemyCompositionForDepth`（谓词透传；battle 的生存波次、增援、波次规格同口径）+ 图鉴 `tank_codex.html`（`?pool=enemy` 取数 + 二次过滤）
- 设计器 UI：三个勾选框；`js/tank_schema.js` 增字段登记 + `validateTank` 断言。

**运行时口径（§4.226，本节是唯一口径）**

- 判据：`js/tank_schema.js` 的 `tankAvailable(spec, pool)` / `tankIdsForPool(list, pool, exclude)`；页面谓词 `tankAvailableFor(pool, id)`。
- 列表未就绪、列表里没有该 id、契约层未加载 ⇒ **视为可用**（沿用既有行为，不因过滤误伤）。
- 敌军池过滤后为空 ⇒ 回退 `dummy`（与池缺省时的既有兜底同口径，保证节点不为空）。
- 友军：配置的 `allyTankId` 标了 `ally:false` ⇒ 取列表内首个 ally 可用车型（id 字典序、排除 `dummy`）；列表内无 ally 可用车型 ⇒ `allyTankIdFor` 返回 `null`，调用方不传配置。
- 敌军构成：谓词只改抽样池内容、**不改 rng 调用次数**（`rng.choice` 恒耗 1 次）⇒ 池内全可用时与不传谓词逐字段一致；`generateRun` 把谓词存进 `run.genOpts`，`extendRun` 复用，续接与一次性生成长链同口径。
- 服务端：`GET /api/tanks` 不带 `pool` 返回**全量**（battle / bench / compare / designer 仍拿全量）；`?pool=player|ally|enemy` 按池过滤，未知值 400。
- **测试**：schema 正/负向断言（非法值拒绝入库）+ 三池过滤互不串扰断言（`scripts/test-weapon-binding.js` ④）。

## 武器外观与发射点位

> **目标**：主副武器的**摆放位置与贴图**在设计器可视化配置；**发射特效与炮弹生成位置严格跟随这些锚点**——所见即所得，杜绝「贴图画在左、子弹从右冒」。

| 区块 | 内容 |
|---|---|
| **主武器摆放** | 现有炮管安装点 / 嵌入深度 / 双管间距（`sp-barrel-*`）与按主武器类型的贴图四路（标准 / 本车 / 机炮 / 磁轨）——扩展：① 贴图路按主武器类型全集补齐（`howitzer` / `clip` / `missile_wire` 各一路）；② **炮口锚点 `muzzleAnchor`**（炮口尖端，炮塔局部坐标）显式可调——炮弹生成、炮口火光、曳光起点、后坐动画**全部读它** |
| **副武器摆放** | 新增副武器外观块：部件（机枪塔 / 榴弹塔 / 导弹箱）的**贴图选择 + 安装点**（车体局部坐标 + 朝向）；自动塔的炮塔轴心即其索敌旋转中心 |
| **副武器发射点位** | 每个副武器部件自带 `muzzleAnchor`（塔顶 / 箱口）；自动塔开火、手动导弹 / 火箭发射、烟幕抛射的弹道与特效起点全部读各自锚点 |
| **发射特效绑定** | 从「主炮唯一位」改为**按武器实例绑定**——主炮挂 `weapons.primary.muzzleAnchor`，副武器挂各自锚点；特效尺寸随口径（沿用现 `fxScale` 通道） |
| **试射预览** | 外观 Tab「预览瞄准」扩展为试射预览：按住可见主/副武器**同时**按各自锚点生成弹道与特效——配置错位当场可见 |

**导出契约**（`tanks/<id>.json` 外观层新增，纯增量）：

```json
"appearance": {
  "primaryWeapon":   { "muzzleAnchor": [x, y] },
  "secondaryWeapon": { "mount": [x, y], "angle": 0, "muzzleAnchor": [x, y] }
}
```

## 锚点坐标帧与导出规则

> 2026-12-25 §4.225 落地。**本节是四个锚点字段坐标帧的唯一口径**——第三批运行时读取点按此实现，不得另立定义。

| 字段 | 坐标帧 | 说明 |
|---|---|---|
| `appearance.primaryWeapon.muzzleAnchor` | 炮塔**作者局部帧** | 与 `tanks/<id>.json` 的 `turret.verts` 同一坐标系：原点 = 炮塔基础几何原点，旋转轴在 `(turret.axis.dx, turret.axis.dy)`；+X 前 / +Y 右。双管时取两管中线上的炮口尖端 |
| `appearance.secondaryWeapon.mount` | 车体局部帧 | 与 `hull.verts` 同一坐标系（原点 = 车体中心，+X 前 / +Y 右） |
| `appearance.secondaryWeapon.angle` | 弧度 | 部件 +X 轴相对车体的夹角；缺省 0。设计器界面填角度、导出写弧度 |
| `appearance.secondaryWeapon.muzzleAnchor` | 部件局部帧 | 原点 = `mount`，+X 沿 `angle` 方向 |

- **运行时平移（第三批必读）**：`applyTankConfig` 会把 `turret.verts` 平移到「局部原点 = 旋转轴」；读 `muzzleAnchor` 时必须做同样的 `-axis` 平移，否则 `turret.axis` 非零的车锚点会偏。
- **导出规则**：字段缺省不写键（`availability` 三个全 `true` 也不写键）；设计器每个字段一个勾选框，勾选才写出；坐标框填非数字时恢复上一个有效值；保存前过 `validateTank`，不通过就停在面板提示、不发请求。
- **口径来源**：`secondaryWeapon.muzzleAnchor` 的坐标帧与 `angle` 的单位在 2026-10-29 裁定里没有定死，由本批补定（部件局部帧 / 弧度）——理由是自动塔绕安装点旋转，锚点必须跟着部件走。**待用户复核**。

**运行时读取（2026-12-25 §4.226）**

- **摄入**：`applyTankConfig`（`js/tank_model.js`）把主武器锚点按 `-axis` 换算后挂到 `tank.muzzleAnchor`，副武器三字段原样挂到 `tank.secondaryWeaponAnchor`（车体局部帧，不换算）；形状非法或字段缺省 ⇒ `null`。总开关 `RULES.weaponAnchors.enabled`：`false` ⇒ 实体不带锚点，全部回退现行口径。换车不残留（无锚点配置会把上一辆车的锚点清掉）。
- **炮口点**：`muzzlePoint(t)`（`js/tank_geometry.js`）= `turretPivot(t)` + `rotate(锚点, t.turretAngle)`；无锚点时**原样返回 `gunTip(t)`**。
- **副武器原点**：`secondaryAnchorOrigin(t, aimAngle?)` —— 安装点 = 车体中心 + `rotate(mount, hullAngle)`（`mount` 缺省 = 车体中心）；炮口 = 安装点 + `rotate(muzzleAnchor, aimAngle ?? hullAngle + angle)`（`muzzleAnchor` 缺省 = 安装点本身）；只有 `angle` 不产生原点（仍走现行主炮口）。
- **消费方**：`js/tank_fire.js`（主炮弹道 / 特效 / 曳光起点）、`js/tank_weapons.js`（自动塔 / 火箭 / 手动副武器）、`js/tank_battledraw.js`（炮管画到锚点、副炮塔装在安装点）、`js/tank_scene3d.js`（3D 炮管）；四页的玩家炮口调用点（瞄准线、装填环）。`js/tank_fx.js` 只收坐标、不读契约字段。

## 实施入口

> **这一节回答「以后要动手时怎么知道改哪」。** 顺序不可颠倒：先定契约与 schema，再改运行时，最后批量填数据。

### 前置条件

1. **排期**：已排（2026-11-02 D6：MS3 之后、M2 之前），五批拆分见 `PLAN.md` §2.10 序 8。
2. **schema 先行**：`availability` 与 `appearance.*muzzleAnchor` 是**外部 JSON 契约**，必须先有 `tank_schema.js` 字段登记 + `validateTank` 断言，才能让设计器导出、才能改运行时读取点。
3. **旧入口合并**：现「主炮模式」区块（直射 / 曲射下拉）并入新主武器面板——`howitzer` 由**模式开关**转为**类型**后，旧 `weapons.secondary = { type:'howitzer' }` 契约要在 [武器与装填](../combat/weapons-reload.md) 留迁移注记。

### 契约 → 消费方

| 要改的东西 | 消费方（改动点） | 迁移注记 |
|---|---|---|
| `availability` 三布尔 | `js/tank_schema.js`（`FIELD_ROWS` + `validateTank` + `tankAvailable` / `tankIdsForPool`）；`js/tank_screens.js`（车库）；`server.js` 的 `GET /api/tanks?pool=`；`js/tank_ally_command.js`（`allyTankIdFor`）；`js/tank_map.js`（`enemyCompositionForDepth` 谓词）；图鉴 `tank_codex.html` | 缺省全 `true` ⇒ 旧车零回归；**三池过滤必须各自独立断言**，否则「敌方池过滤顺手把玩家车库也过滤了」这类串扰查不出来 |
| `muzzleAnchor`（主） | `js/tank_model.js`（摄入）；`js/tank_geometry.js`（`muzzlePoint`）；`js/tank_fire.js` 的 `firePrimaryShell` 等五处（弹道 / 特效 / 曳光起点，原读 `gunTip`）；`js/tank_battledraw.js`（炮管绘制）；`js/tank_scene3d.js` 的 `buildTankMesh`（3D 炮管）；四页玩家炮口调用点 | **缺省回退现 `gunTip` 计算，且必须逐位一致**（负向断言）；旧车不配置即零回归 |
| `secondaryWeapon.mount` / `muzzleAnchor` | `js/tank_model.js`（摄入）；`js/tank_geometry.js`（`secondaryAnchorOrigin`）；`js/tank_weapons.js`（自动塔 / 火箭 / 手动副武器的发射起点）；`js/tank_battledraw.js`（副炮塔位姿） | 副武器现无独立部件实体，属**新增概念**；关停开关 `RULES.weaponAnchors.enabled`（主 / 副锚点共用一个总开关） |
| 设计器面板与导出 | `tank_designer.html`（数据 Tab + 外观 Tab）；`js/tank_listio.js`（`tanks/` 读写）；`js/tank_schema.js` | 参数覆盖写 `weapons.secondary.stats` 现有链路（`computeAmmoConfig` 已消费）——**设计器只加 UI 与导出，运行时零新代码路径**（锚点消费除外） |

> **进度（2026-12-26）**：schema 先行、设计器面板与导出、运行时读取点三行已落地（§4.224 / §4.225 / §4.226）；第四批（型别池 / 右键交互 / smoke 标配 / 反炮兵雷达）已落地（§4.227~§4.230）；第五批 22 台新车已全部落盘（§4.231 首发 8 台核心档 + §4.233 其余 15 台，人工写 JSON），武器选型 / 参数赋值面板已于 §4.232 落地。**设计器回写（§4.231）**：载入再保存原样保留 `class` / `passiveSlots`（`designerPassthroughForExport`），不再静默丢字段；`weapons` 自 §4.232 起由武器面板读写。

### 验收口径

- **负向断言（最关键）**：未配置 `muzzleAnchor` 时，弹道起点与现行 `gunTip` 计算**逐位一致**——这是「新契约不改旧车」的唯一机械证明（`scripts/test-weapon-binding.js` ①：6 台既有车 × 4 姿态 `Object.is` 相等）。
- **schema**：非法 `availability` 值（字符串 / 缺键 / 非布尔）必须被 `validateTank` 拒绝入库。
- **互不串扰**：`availability.player=false` 的车**不得**出现在玩家车库，但**必须**能出现在敌方池（同一份数据、三种过滤）。
- **设计器链**：`scripts/test-schema.js`（⑥ 规范化读写 / ⑦ 设计器接线）随 `npm test` 收口；面板另在无头浏览器里实测过导出与载入 round-trip（一次性脚本，未登记进测试链）。
- **运行时链**：`scripts/test-weapon-binding.js`（① 逐位一致 / ② 主武器锚点与关停开关 / ③ 副武器原点 / ④ 三池互不串扰 / ⑤ 敌军构成确定性 / ⑥ 页面与服务端接线）+ `scripts/test-schema.js`（②b 读取点登记 / ⑤ `?pool=` 真实 HTTP）随 `npm test` 收口。

## 相关页面
- [坦克设计器](./designer.md) — 现行几何/装甲/炮管炮盾编辑能力（本页在它之上扩展）
- [对比页与字段架构表](./compare-schema.md) — `FIELD_ROWS` 与枚举，新增字段必须在此登记
- [内容工具与 appearance](./appearance-aimspeed.md) — `spec.appearance` 深拷贝与叠加层基准（本页的 `muzzleAnchor` 挂在同一层）
- [主副武器固化](../combat/weapon-binding.md) — 本页服务的工作包与配表
