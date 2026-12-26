// Ambient global declarations for browser global script architecture
declare var SPREAD: any;
declare function motionSigma(t: any, dt: any, keys?: any): number;

declare var RULES: any;
declare var TAU: number;
declare var ARMOR: any;
declare var COVER_TIERS: any;
declare var BOUNCE_ANGLE: number;
declare var HEIGHTS: any;

declare function norm(rad: any): number;
declare function angDiff(a: any, b: any): number;
declare function gaussian(sigma?: any): number;
declare function rotate(dx: any, dy: any, theta: any): { x: number; y: number };
declare function distToSegment(px: any, py: any, ax: any, ay: any, bx: any, by: any): number;
declare function segRayIntersect(ox: any, oy: any, dx: any, dy: any, ax: any, ay: any, bx: any, by: any): any;
declare function partCorners(t: any, partKey?: any, x?: any, y?: any, angle?: any): any;
declare function partEdges(corners: any): any;
declare function reflectDir(dirX: any, dirY: any, normalX: any, normalY: any): any;
// #U38（2026-10-18）：确定性电弧/闪电折线（纯函数，抖动由 seed 哈希派生，绘制期无 Math.random）
declare function lightningPath(x0: number, y0: number, ang: number, len: number, amp: number, segs: number, seed: number): { x: number; y: number }[];

// #P1 / I0（2026-10-24）：模拟时钟——判定/计时路径的唯一时间源。
//   主循环每帧 setSimNow(now)；其余模块读 simNow()。未注入时回退真实时钟。
declare function simNow(): number;
declare function setSimNow(ms: number | null | undefined): void;
declare function advanceSimNow(deltaMs: number): number;

declare function hullPoly(t: any): any;
declare function turretPoly(t: any): any;
declare function raycastTank(t: any, ox: any, oy: any, dx: any, dy: any, maxDist?: any): any;
declare function bestTankHit(hits: any): any;
declare function moduleFromHit(hit: any, target?: any, shooter?: any): any;
declare function gunRoot(t: any): { x: number; y: number };
declare function gunTip(t: any): { x: number; y: number };
// §4.226 武器锚点（tank_geometry.js）：muzzlePoint 无锚点时原样返回 gunTip；
//   secondaryAnchorOrigin 未配置副武器锚点时返回 null。
declare function muzzlePoint(t: any): { x: number; y: number };
declare function secondaryAnchorOrigin(t: any, aimAngle?: number): { x: number; y: number; rootX: number; rootY: number } | null;
declare function aimPartPreference(px: any, py: any, tx: any, ty: any, prefDist: any, deadzone: any): 'turret' | 'hull' | 'auto';
declare function bestHitForPref(hits: any, minT: any, maxT: any, pref: any): any;
declare function shellPartHit(hits: any, step: any, pref: any): any;

// 线段挂载模块系统（设计器「模块 Modules」编辑；tank_geometry.js）
// 扁平数据模型：{ key: [ { part, x, y, len, off, mirror }, ... ] }（6 键见 RULES.modules.keys；
// 履带 track 非挂载模块，履带碰撞盒 = 车体极前/极后端自动判定）
declare function normalizeTankModules(m: any): any;
declare function pointInQuad(px: number, py: number, quad: any): boolean;
declare function moduleBandForEdge(verts: any, edgeIdx: number, gx: number, gy: number, len: number, depth: number, off?: any): any;
declare function findModuleBands(verts: any, m: any, axis: any, depth: number): any;
declare function moduleHitFromBands(verts: any, mods: any, part: string, axis: any, depth: number, rx: number, ry: number): any;
declare function hasModulePlacementsOn(mods: any, part: string): boolean;
declare function moduleLabelOf(key: string): string;
declare function moduleAllowedParts(key: string): string[];

declare function makeTank(config?: any): any;
declare function clearPaintCache(): void;
declare function paintShade(hex: string, pct?: number): string;
declare function tankBodyColor(color: string, texture?: string): string;
declare function paintBounds(verts: any): { minX: number; maxX: number; minY: number; maxY: number };
declare function paintBeginLocal(ctx: any, verts: any): void;
declare function paintClipLocal(ctx: any, verts: any): void;
declare function paintTracks(ctx: any, verts: any, cx: any, cy: any, angle: any, scale: any, color: any, phase: any, opts?: any): void;
declare function paintTurretShadow(ctx: any, verts: any, cx: any, cy: any, angle: any, scale: any, ox: number, oy: number, worldAng?: any): void;
declare function getCachedTankSprite(color: any, kind: any, verts: any, hasTurret: any, heightClass: any, texture?: any): any;
declare function paintPartTextureDirect(ctx: any, verts: any, cx: any, cy: any, angle: any, scale: any, color: any, kind: any, opts?: any): void;
declare function paintPartTexture(ctx: any, verts: any, cx: any, cy: any, angle: any, scale: any, color: any, kind: any, opts?: any): void;
declare function paintPatternBox(hullVerts: any, kind: any, pivotOffset?: any, seed?: number): { minX: number; minY: number; maxX: number; maxY: number; originX: number; originY: number };
declare function paintEdgeWear(ctx: any, verts: any, isHull: any, minX: any, maxX: any, W: any, L: any, level: number, seed?: number): void;
declare var SPRITE_CACHE: Map<string, any>;
declare function spriteImage(path: string): any;
declare function clearSpriteCache(): void;
declare function paintPartSprite(ctx: any, img: any, cx: any, cy: any, angle: any, viewScale: any, scale: any, dx: any, dy: any, rotDeg: any, pivot?: any): boolean;
declare function paintRivets(ctx: any, cxm: number, cym: number, minX: number, maxX: number, W: number, L: number, bodyCol: string): void;
declare function paintWeathering(ctx: any, cxm: number, cym: number, minX: number, maxX: number, W: number, L: number, level: number, seed?: number): void;
declare var DECORATION_DEFS: Record<string, (ctx: any, s: number) => void>;
declare var APPEARANCE_PRESETS: { cupola: Record<string, { name: string; desc: string }>; engineDeck: Record<string, { name: string; desc: string }> };
declare function paintAppearancePart(ctx: any, part: string, style: string, x: number, y: number, s: number, bodyCol: string, opts?: any): void;
declare var TEXTURE_DEFS: Record<string, { name: string; base?: string; draw: ((ctx: any, bbox: any) => void) | null }>;
declare function applyTankConfig(t: any, cfg: any): void;
declare function computeStats(base: any, modifiers?: any): any;
declare function addModifier(t: any, mod: any): any;
declare function addTimedModifier(t: any, mod: any, durationMs: any): any;
declare function removeModifierBySource(t: any, source: any): any;
declare function removeModifiersByScope(t: any, scope: string): any;
declare function removeRunModifiers(t: any): any;
declare function refreshStats(t: any): any;
declare function tankKmh(t: any): number;
declare function roadBonusKmh(roadBonus: any): number;
declare function updateSigma(t: any, dt: any, keys?: any): void;
declare function tickDebuffs(t: any, dt: any): void;
declare function debuffSpread(t: any): number;
declare function debuffReloadRate(t: any): number;
declare function normalizeBarrel(b: any): any;

declare function resolveHit(shooter: any, target: any, hit: any, angle: any, dist: any): any;
declare function applyDamage(target: any, amount: number): void;
declare function resolveCoverCollisions(t: any, dt?: any, moveX?: any, moveY?: any): void;
declare function getCoverUnderTank(t: any): any;
declare function getRoadUnderTank(t: any): any;
declare function coverCorners(cov: any): any[];
declare function coverCollisionParts(cov: any): any[][];
declare function getPartZRange(t: any, part: any): any;

declare var entities: any[];
declare var deployables: any[];
declare function livingEnemiesOf(tank: any): any[];
declare function isHostile(a: string, b: string): boolean;
declare function normalizeTankWeapons(w: any): any;

// 武器与槽位解耦（js/tank_weapons.js R-1 / 阶段七 7.2-7.3）
declare var WEAPON_DEFAULTS: any;
declare function getWeaponDefaults(category: string, type: string): any;
declare function designerPrimaryTypes(): string[];
declare function designerSecondaryTypes(): string[];
declare function weaponsForDesigner(spec: any): any;
declare function weaponParamRows(category: string, type: string, stats?: any): any[];
declare function weaponStatApply(category: string, type: string, stats: any, key: string, rawValue: any): any;
declare function weaponsForExport(cfg: any): any;
declare function updateSecondaryTurret(t: any, dt: number, ctx?: any): boolean;
declare function updateSecondaryMount(t: any, dt: number, ctx?: any): boolean;
declare function updateSecondaryWeapon(t: any, dt: number, ctx?: any): boolean;
declare function fireActiveSecondary(t: any, ctx?: any, targetPos?: any): boolean;
declare function tryFirePrimary(ctx?: any, salvo?: boolean): boolean;     // #C4e：左键/空格=主炮专属
declare function tryFireSecondary(ctx?: any): boolean;                    // #C4e：F=副武器击发（按住连发）
declare function primaryWeaponSpec(shooter: any): any;
declare function firePrimaryShell(shooter: any, target: any, hitPref: any, ctx?: any, lateralOffsetPx?: number): any;
declare function updatePrimaryHeat(t: any, dt: number): boolean;   // 2026-09-15 W6：autocannon 热量冷却（替代 updatePrimaryBurst）
declare function fireDoubleBarrel(shooter: any, target: any, hitPref: any, ctx?: any, spec?: any, salvo?: boolean): any;
declare function updatePrimaryBarrels(t: any, dt: number): boolean;
declare function updateMissileLock(t: any, dt: number, ctx?: any): boolean;
// #C4e：toggleWeaponSlot 已随 activeWeaponSlot 概念移除（F 直接击发副武器）

// #A24 面板分层（tank_panels_core.js / tank_panels_dom.js / tank_panels.js 门面 → 全局脚本）
declare function makeLogSink(el: any): { clear(): void, push(text: string, cls?: string): void };
declare function createLogPanel(root: any, opts?: any): any;                    // #A25：独立日志面板（open/close/toggle）
declare function createDevPanelController(els: any, hooks: any): any;           // #A24：参数面板 DOM 适配
declare function applyCardToTank(tank: any, card: any): any[];
declare function clearCardsFromTank(tank: any): { removedMods: number, removedEffects: number };
declare function applyCardTx(tank: any, card: any, ctx?: any): { ok: boolean, applied: any[], receipt: any };
// #F（2026-09-20）：devPanel 共享模块（js/tank_devpanel.js）——battle/bench 两页同源四 Tab 开发者面板
declare function mountDevPanel(host?: any): {
  el: HTMLElement;
  cheats: { zeroSpread: boolean, invuln: boolean, instantReload: boolean };   // #J3：noVision 随视野系统退役移除
  showDevTab(tab: string): void;
  syncDevInputs(): void;
  renderDevMods(): void;
  applyDevOverrides(): void;
  updateDevParams(): void;
  updateSolution(): any;
  refreshAll(): void;
  isOpen(): boolean;
};
declare function rollbackCardTx(tank: any, receipt: any): any;
declare function parameterClamp(stat: string, value: number): { value: any, clamped: boolean };
declare function clampParameterMap(map: any): { values: any, clamped: any, any: boolean };
declare function heldCardsVM(tank: any, cardPool: any): any[];
declare function buildTankDataVM(t: any, opts?: any): any;
declare function liveEnemies(team?: string): any[];
declare function clearEnemyEntities(list: any[], opts?: any): string[];
declare function enemyLevelMults(level: number): any;
declare function spawnEnemyAt(x: number, y: number, opts: any, ctx?: any): any;
declare function activateAbilityForTest(tank: any, key: string, ctx?: any): any;
declare function secondaryTurretPose(t: any): any;                              // PLAN §8.1.2：副炮塔位姿
declare function drawSecondaryTurret(ctx: any, t: any): boolean;

// 测试钩子（仅在 test 环境挂载）
interface Window {
  __TEST__: {
    getVisualVersion: (t: any) => number;
    getWeaponState: (t: any) => any;
    triggerSkill: (t: any, key: string) => boolean;
  };
}
declare function spawnTank(cfg: any, team: any, x: any, y: any): any;
declare function isHostile(teamA: any, teamB: any): boolean;
declare function nearestEnemyTo(t: any): any;
declare function obbMTVs(polyA: any, polyB: any): any;

declare function spawnMuzzleFlash(x: any, y: any, angle: any, style?: any, muzzleType?: any): void;
declare function spawnImpactFx(x: any, y: any, type: any, angle?: any): void;
declare function burstExplosion(x?: any, y?: any, r?: any, count?: any, speed?: any, color?: any): void;
// #U38（2026-10-18）：电磁轨道炮放电弧（炮身/炮口）+ 绘制入口
declare function spawnRailDischarge(x0: number, y0: number, ang: number, len: number, scale?: number): void;
declare function drawRailArcs(ctx: any): void;
// #U38：tank_fx.js 的烘焙径向 sprite 贴图（绘制期零渐变分配的共用通道）
declare function _radialSprite(kind: string, radius: number): any;
declare function _blitRadial(ctx: any, img: any, x: number, y: number, radius: number, alpha: number, composite?: string): boolean;
declare function spawnShockwave(x: any, y: any, maxR: any, dur: any, color: any, width: any): void;
declare var pushLog: any;

declare function turretPivot(t: any): { x: number; y: number };
declare function turretFrontDist(t: any): number;
// #L2：炮塔前缘距离的纯函数口径（verts 为 axis 归零后的运行时局部帧顶点），设计器自动对齐共用
declare function frontDistFromVerts(verts: any, fallback?: number): number;
declare function polyCorners(cx: number, cy: number, angle: number, poly: any): any[];
declare function superstructureAngle(t: any): number;
declare function engineLocalX(t: any): number;

declare function drawTank(ctx: any, t: any): void;
declare function drawRadarBearings(ctx: any, list: any[], geom: any): void;   // 序 8 ④-4：屏幕边缘来袭方位扇面
declare function drawBatteryExposedBadge(ctx: any, remainSeconds: number, x: number, y: number): void;   // 序 8 ④-4：炮位暴露徽标
declare function drawBrokenTracks(ctx: any, t: any): void;
declare function drawCharredHull(ctx: any, t: any): void;
declare function drawFireGlow(ctx: any, t: any): void;
declare function drawShells(ctx: any, shells: any[]): void;
declare function railChargeProgress(t: any): number;   // #U38：电磁炮充能进度 0..1（0=刚开火，1=满电待机）
declare function drawCover(ctx: any, cov: any): void;
declare function drawFoliage(ctx: any, covers: any[]): void;
declare function drawGround(ctx: any, opts: { viewBounds?: { minX: number; minY: number; maxX: number; maxY: number }; biome?: string; seed?: number | string }): void;   // P-36/#81：biome 地面（底色 + 种子确定性低频色斑）
declare function drawClassBadge(ctx: any, t: any, x: number, y: number): void;
// #L1：程序化与精灵两条绘制通道共用的收尾视觉（炮塔座圈 / 射界射线 / 附件 / 世界内 HUD）
declare function drawTurretRing(ctx: any, t: any, turCx: number, turCy: number): void;
declare function drawTraverseRays(ctx: any, t: any, turCx: number, turCy: number): void;
declare function drawAttachments(ctx: any, t: any, turCx: number, turCy: number): void;
declare function drawTankHud(ctx: any, t: any): void;
declare function setDebuff(t: any, name: any, sec: any): void;
declare function debuffTurnRate(t: any): number;
declare function debuffSpeedRate(t: any): number;
declare function clamp(val: any, min: any, max: any): number;
declare function advanceTracks(t: any, dx: any, dy: any, dAngle: any): void;

declare function superstructureLabel(hit: any): string;
declare function faceLabel(faceKey: any): string;
declare function moduleMult(m: any, target?: any): number;
declare function deriveCoupledStats(spec: any): { reloadMultiplier: number; spreadMultiplier: number; maxAllowedEnginePower: number; hullArea: number; moduleSizeFactor: number };
declare function deriveTankClass(spec: any): string;

interface NodeGenOptions {
  seed?: number | string;
  templateId?: string;
  centerX?: number;
  centerY?: number;
  x?: number;
  y?: number;
  scale?: number;       // #24：模板放大倍率（tank_nodegen.js generateNode 消费）
  cullRate?: number;
  applyToCovers?: boolean;
  // #I3（2026-09-21）：建筑密度乘子（makeNode 对 boss 节点传 RULES.nodeMap.building.bossDensity）
  buildingDensity?: number;
  losHints?: { spawn: { x: number; y: number }; clusters: Array<{ x: number; y: number }>; bounds?: { w: number; h: number } };
  // C 档 batch 2（2026-10-05）：路网选项透传（§14.2 横向贯通干道约束）
  roadOpts?: { requireWETrunk?: boolean; trunkAmp?: number; weTrunk?: { entryT?: number; entryTan?: { x: number; y: number } }; externalRoads?: any[]; externalJunctions?: { x: number; y: number; r: number }[]; externalRoadW?: number; externalRivers?: any[] };
}

// C 档 batch 2（2026-10-05）：strip 生成器选项（specs/map.md §14.2）
interface StripGenOptions {
  seed?: number;
  advanceAxis?: string;   // 本批次仅实现 'x'（§14.7 第二阶段预留）
  viewport?: { vw: number; vh: number };
  stripScreensX?: number;
  stripScreensY?: number;
  chunkCount?: number;
  chunkRows?: number;     // #U35 多行片：1=单行（缺省），2=生存模式两行
  templateIds?: string[];
  scaleFor: (viewport: { vw: number; vh: number }, tpl: any) => number;  // 片内 scale 沿用 nodeScaleFor 口径
  buildingDensity?: number;
  cullRate?: number;
}

interface GeneratedNodeResult {
  template: {
    id: string;
    name: string;
    tags: string[];
    biome?: string;   // P-36/#81：biome 地面主题标签
    w: number;
    h: number;
    items: any[];
  };
  biome?: string | null;   // P-36/#81：随生成结果透传（makeNode 写入 node.biome）
  covers: Array<{
    x: number;
    y: number;
    w: number;
    h: number;
    angle: number;
    tier: string;
    hp: number;
    verts?: number[][];
    collisionVerts?: number[][][];
    // P-40：河流多段连通（相对实例中心的偏移段）+ 同源连通标识
    segments?: Array<{ dx: number; dy: number; w: number; h: number; angle?: number }>;
    groupId?: string;
  }>;
  // v2（2026-09-16）：路口中心列表（局部系）——渲染层据此在路口断开中心虚线，
  // 使交叉处读作「路口」而非「两条路叠加」。见 docs/specs/map.md §10.2。
  roadJunctions?: Array<{ x: number; y: number; r: number }>;
  // #E2（2026-09-20）：本节点实际使用的道路条带宽（世界px，RULES.nodeMap.road 区间内随机）
  roadW?: number;
  // C 档 batch 2（2026-10-05）：贯通路端点 t（strip 片间公路连续；非 strip 为 null）
  weTrunk?: { entryT: number; exitT: number; exitTan?: { x: number; y: number } } | null;
  seed: number | string;
  difficulty: number;
  w: number;            // #24：#26 补全——缩放后的节点世界尺寸（tank_map.js 读取）
  h: number;
}

declare var covers: any[];
declare function snapshotCovers(): void;
declare function resetCovers(): void;
declare function hasLineOfSight(ox: number, oy: number, tx: number, ty: number, coversList?: any[]): boolean;
// 2026-10-23 本批：隐蔽机制（RULES.camouflage）纯函数——见 js/tank_cover.js
declare function camouflageClassOf(t: any): string;
declare function camouflageMotionOf(t: any): string;
declare function camouflageValue(t: any): number;
declare function camouflageDistanceMultiplier(t: any): number;
// 2026-10-23 本批：战术烟幕发射器（副武器 smoke）生成单团烟雾云。
declare function spawnSmokeCloud(x: number, y: number, radius: number, durationSec: number): any;
// A17：视线遮挡原语——返回 (ax,ay)→(bx,by) 首个挡视线（tier.vision）掩体及其侧向单位向量
declare function losBlocker(ax: number, ay: number, bx: number, by: number, coversList?: any[]): { cover: any; nx: number; ny: number; point?: any } | null;
// A17 方案1：生成期 LoS 走廊保证（开走廊：侧移 / full→soft 降级 / 移除），返回是否改动
declare function ensureLoSCorridor(coversList: any[], hints: any, rng: any): boolean;
// P-40 地形抽象：tier schema 消费辅助（shellBlock 判定 / 河流多段展开）
declare function tierShellBlock(tier: any): boolean | string;
declare function coverSegRects(cov: any): any[];

declare var NODE_TEMPLATES: any[];
declare function createRNG(seed?: any): any;
declare function registerTemplate(template: any): void;
declare function getTemplates(): any[];
declare function pickTemplate(diff: number, rng: any): any;   // #24：难度加权模板选择（tank_map 预选用）
declare function generateNode(difficulty?: number, options?: NodeGenOptions): GeneratedNodeResult;
declare function generateStrip(difficulty?: number, options?: StripGenOptions): any;   // C 档 batch 2（§14.2）
// 2026-10-30：防线掩体段的压路收尾（tank_map 在 generateNode 之后追加 wall 段，需再过一遍净空）
declare function clearCoversOnRoads(coversList: any[], roadCovers?: any[] | null,
  opts?: { margin?: number; bounds?: { minX: number; minY: number; maxX: number; maxY: number } }):
  { moved: number; removed: number; checked: number };

// M0 贴图资产层（js/tank_assets.js，P-06 / §2.10）
declare var ASSET_DEFS: any;
declare var ASSET_IMAGES: any;
declare var ASSET_CACHE: any;
declare function assetImage(key: string): any;
declare function loadAssetImage(key: string): void;
declare function preloadAssets(): void;
declare function getBakedSprite(key: string, w: number, h: number, layer?: string): any;
declare function bakeAssetCanvas(key: string, w: number, h: number, layer?: string): any;
declare function drawAsset(ctx: any, key: string, x: number, y: number, w: number, h: number, angle?: number): void;
declare function drawAssetCanopy(ctx: any, key: string, x: number, y: number, w: number, h: number): void;
// 有机轮廓路径（树冠/灌木等，js/tank_assets.js 顶层函数；tank_battledraw 以
// `typeof blobPath === 'function'` 守卫调用，checkJs 下仍需声明）
declare function blobPath(ctx: any, x: number, y: number, rx: number, ry: number, rot: number,
  radiusFn: any, segs: number): void;

// M1 声音占位系统（js/tank_audio.js，P-07 / §2.11）
declare var SOUND_DEFS: any;
declare var AUDIO_SETTINGS: any;
declare function initAudio(): any;
declare function ensureAudio(): any;
declare var playSound: any;
declare function validateSoundDefs(defs?: any): string[];
// #AA-c（2026-10-26）：电磁炮充能循环（代码驱动的持续实例；无 AudioContext 时 no-op）
declare function railChargeFreqFor(progress?: number): number;
declare function startRailChargeLoop(): boolean;
declare function updateRailChargePitch(progress?: number): number;
declare function stopRailChargeLoop(): boolean;
// webkitAudioContext：旧 WebKit 前缀 AudioContext（Safari <14.1 等），不在 TS DOM lib 标准类型中
declare var webkitAudioContext: any;

// 摄像机 + 视口剔除（js/tank_camera.js，P-08 / §6 条目 6）
interface CameraState {
  x: number;
  y: number;
  vw: number;
  vh: number;
  zoom: number;
  targetZoom: number;
  minZoom: number;
  maxZoom: number;
  bounds: { w: number; h: number } | null;
}
declare function createCamera(opts?: any): CameraState;
declare function setZoom(cam: CameraState, target: number): number;
declare function updateCamera(cam: CameraState, target: any, dt: number, opts?: any): void;
declare function clampCamera(cam: CameraState): void;
declare function worldToScreen(cam: CameraState, wx: number, wy: number): { x: number; y: number };
declare function screenToWorld(cam: CameraState, sx: number, sy: number): { x: number; y: number };
declare function viewBounds(cam: CameraState): { minX: number; minY: number; maxX: number; maxY: number };
declare function aabbInView(cam: CameraState, x: number, y: number, w: number, h: number, margin?: number): boolean;
declare function clampSpawnIntoView(cam: CameraState, x: number, y: number, margin?: number): { x: number; y: number; clamped: boolean };

// 全局游戏流程状态机（js/tank_flow.js，P-08 / §6 条目 6 捆绑前置）
interface FlowState {
  state: string;
  prev: string | null;
  payload: any;
  runId: number;
  _watchers: Function[];
}
declare var FLOW_STATES: string[];
declare var FLOW_TRANSITIONS: any;
declare function createFlow(): FlowState;
declare function watchFlow(flow: FlowState, fn: Function): Function;
declare function transition(flow: FlowState, next: string, payload?: any): void;
// #W15（2026-10-20 用户裁定「删除」）：`restartRun` 声明已随 js/tank_flow.js 的实现一并摘除。
//   沿革：该函数正式页面零调用，此前仅本文件与 scripts/test-flow.js 引用（测试↔类型自循环）。
//   「重开一局」的现行表达是 `battle → map`（放弃节点）与 `gameover → battle`（阵亡后直达，#N5）。
//   ⚠️ 不要恢复此声明——它会让一个不存在于运行时的函数通过类型检查（TS 检查不到运行期）。

// 线性节点链生成 / 通关奖励评分 / 节点实体化（js/tank_map.js，P-08 / §6 条目 6；P-34 开放式链）
declare function difficultyForIndex(index: number, difficultyLevel?: number): number;   // P-34：索引驱动饱和曲线 + 跨局难度叠加
declare function isBossNodeIndex(index: number): boolean;   // P-37：周期 Boss 节点判定
declare function enemyCountForDifficulty(diff: number): number;
declare function aiTierForDifficulty(diff: number): number;
declare function statMultForDifficulty(diff: number): number;   // #76 A：兼容薄委托 = entityMults.maxHp
declare function entityMultsForDifficulty(diff: number): Record<string, number>;   // #76 A：全属性难度乘子表（按 diffNorm 线性插值）
declare function triggerDistForDifficulty(diff: number): number;   // AI 有效触发距离（难度化）
declare function nodeScaleFor(viewport: { vw: number; vh: number }, templateDims: any): number;   // #24：视口 → 节点世界缩放倍率
declare function quotaForDifficulty(initialCount: number, effDiff: number): number;   // P-38：击杀配额公式（max(初始, 初始+base+floor(diff×scale))）
declare function reinforcementTick(state: any): any[];   // P-38：递增生成节奏 tick → spawn spec 数组（纯逻辑，rng 注入）
declare function makeNode(index: number, rng: any, env?: any): any;
declare function generateRun(seed?: number | string, count?: number, env?: any): { nodes: any[]; seed: number | string; env: any; difficultyLevel: number };
declare function extendRun(run: any, envOverride?: any): any;   // P-34：开放式链追加下一节点（确定性续接）
declare function scoreNode(node: any, result: any): { base: number; bonuses: Array<{ label: string; amount: number }>; total: number };
declare function materializeNode(node: any, env: any): { spawned: any[]; outpost: any };

// 小地图（js/tank_minimap.js，P-08 / §6 条目 6）
declare function minimapLayout(worldW: number, worldH: number, mmW: number, mmH: number): { scale: number; ox: number; oy: number };
declare function worldToMinimap(layout: any, wx: number, wy: number): { x: number; y: number };
declare function worldRectToMinimap(layout: any, minX: number, minY: number, maxX: number, maxY: number): { x: number; y: number; w: number; h: number };
declare function drawMinimap(ctx: any, opts: any): void;
declare function drawRadarSectors(ctx: any, layout: any, opts: any): void;   // 序 8 ④-4：反炮兵雷达小地图方位扇区

// 卡牌系统（js/tank_cards.js，P-09 / §2.13）
declare var CARD_RARITIES: string[];
declare var RARITY_WEIGHTS: any;
declare var CARD_TAGS: string[];
declare var MODIFIER_STATS: string[];
declare var AMMO_KEYS: string[];
declare var AMMO_FIELDS: string[];
declare var ABILITY_KEYS: string[];
declare var PASSIVE_KEYS: string[];
declare var RADAR_PASSIVE_KEYS: string[];   // 序 8 ④-4：反炮兵雷达四键
declare var ECONOMY_FIELDS: string[];
declare var ARMOR_PARTS: string[];
declare var ARMOR_FACES: string[];
declare var CARD_EFFECT_TYPES: string[];
declare function validateCard(card: any): string[];
declare function validateCardEffect(ef: any, path: string): string[];
declare function validateCardSet(cards: any[]): { errors: Array<{ id: string; errs: string[] }>; duplicates: string[] };
declare function isArmorPath(stat: string): boolean;
declare function applyCardEffects(tank: any, card: any, ctx?: any): any[];
declare function cardStackCount(tank: any, cardId: string): number;
declare function computeAmmoConfig(shooter: any, ammoKey?: string): any;
declare function drawCardChoices(pool: any[], n?: number, optsOrRng?: any): any[];
declare function weightedRarity(r: any): string;
declare function pickBossArmament(pool: any[], opts?: any): any[];
declare function pickBossPrimaryType(opts?: any): string | null;
declare function installPrimaryWeapon(tank: any, type: string): boolean;
declare function cardEligible(card: any, owned: any): boolean;

// 2026-10-23：被动技能卡（passive skill）分类与被动技能槽（坦克属性，默认 2 格、不可升级增减）
declare function isPassiveSkillCard(card: any): boolean;
declare function passiveSlotMax(): number;
declare function ownedPassiveCardIds(tank: any): string[];
declare function passiveSlotState(tank: any): { max: number, used: number, free: number, cardIds: string[] };
declare function passiveSlotsFull(tank: any): boolean;
declare function removePassiveCard(tank: any, cardId: string): boolean;
declare function passiveReplaceCandidates(tank: any): string[];

// Boss 系统（js/tank_boss.js，P-09 / §2.14）
declare var BOSS_WEAKSPOT_KEYS: string[];
declare var LOOT_RARITIES: string[];
declare function validateBoss(boss: any): string[];
declare function validateBossStage(stage: any, idx: number): string[];
declare function bossStageFor(boss: any, hpRatio: number): any;
declare function bossStageIndex(boss: any, hpRatio: number): number;
declare function bossInStage(boss: any, hpRatio: number, stageId: string): boolean;
declare function makeBossEntity(boss: any, env: any): any;
declare function applyBossStage(entity: any, stage: any): void;
declare function updateBossStage(entity: any): { changed: boolean; from?: string; to?: string; stage: any };
declare function updateBossTrackRepair(t: any, dt: number, opts?: any): { repaired: boolean };
// #U43（2026-10-19）：Boss 进场简报（纯函数，js/tank_boss.js）
declare function bossBriefing(entity: any): any;
declare function bossBriefingLines(entity: any): string[];

// 敌人/友军 AI 决策（js/tank_ai.js，P-10 / §6 条目 7）
declare function aiConfig(): any;
declare function aiDecideEnemy(t: any, ctx: any): { turn: number; move: number; turretDesired: number; fire: boolean };
declare function aiTierProfile(tier: number): any;   // #76 B：按 t.aiTier 取 RULES.ai.tierProfiles 档位（越高级越警觉/准/抗晕）
// aiCtx（#76）：{ player, hasLoS(ox,oy,tx,ty), covers?: any[]（C6 寻掩查询）, dt?: number / time?: number（C5 摆动相位源） }
declare function aiDecideAlly(t: any, ctx: any): { turn: number; move: number; turretDesired: number; fire: boolean };
declare function aiDecide(t: any, ctx: any): { turn: number; move: number; turretDesired: number; fire: boolean };
// A0（2026-10-27）：友军指挥（js/tank_ally_command.js）
declare function allyCommandDecide(t: any, ctx: any): { turn: number; move: number; turretDesired: number; fire: boolean };
declare function allyFireTargetFor(t: any, ctx: any): any;
declare function updateAllyOrder(t: any, dt: number, ctx: any): any;
declare function issueAllyCommand(allies: any[], spec: any, ctx: any): any;
declare function clearAllAllyOrders(allies: any[], reason?: string): void;
declare function allyFormationOffset(index: number, count: number, order: string, spacing: number, facing?: number): { x: number; y: number };
declare function buildCommandSpec(input: any): any;
declare function defaultOrderForContext(hitEntity: any, player: any): string;
declare function allySquadSpecs(node: any, mode: string, cfg?: any): any[];
// 2026-10-27：弹夹炮手动整夹重装（R）
declare function reloadClipWeapon(shooter: any): boolean;
// R1（2026-10-27）：3D 渲染/场景（js/tank_render3d.js / tank_scene3d.js）
declare function createMeshBuilder(): any;
declare function createOrbitCamera(opts?: any): any;
declare function updateOrbitCamera(cam: any, target: any, aspect: number): any;
declare function rayGroundHit(cam: any, sx: number, sy: number, vw: number, vh: number): { x: number; y: number } | null;
declare function projectPoint(cam: any, x: number, y: number, vw: number, vh: number): { x: number; y: number } | null;
declare function aiUpdateStateTimer(t: any, dt: number): void;
// 警觉系统（被击中/友邻告警）：敌对 AI 立即接战并记录来弹方向
declare function alertEntity(t: any, srcX: number, srcY: number): boolean;
declare function propagateAlert(entitiesArr: any[], x: number, y: number, radius?: number): number;
// #M 接战机动随机化（2026-10-01）：直线/斜线/曲线/弧线/后撤 + 随机短停，实体上挂 t._mv
declare var _MV_MODES: string[];
declare function _maneuverSetRng(fn?: (() => number) | null): void;
declare function _maneuverPickMode(rng: () => number, cfg?: any): string;
declare function _maneuverShouldHold(rng: () => number, cfg?: any): boolean;
declare function _maneuverRoll(rng: () => number, cfg?: any): any;
declare function _applyManeuver(t: any, mv: any, dt: number | undefined, desired: number, cfg?: any, keepMove?: number, reloadGap?: boolean): { turn: number; move: number; aimTolMul: number };
// #N 交战带 / 分离力 / flank 站位 / 装填脱离（2026-10-01）
declare function _engageBandKey(t: any, clsProf?: any): string;
declare function _engageBand(t: any, cfg: any, engage: number, bandKey: string | null): { min: number; max: number };
declare function _separationTurn(t: any, ctx: any, desired: number): number;
declare function _flankStation(p: any, bearing: number, flankRadius: number, side: number, cfg?: any, seedKey?: any): { x: number; y: number };
declare function _flankRadius(band: { min: number; max: number }, cfg?: any): number;
declare function _retreatReloadSpot(t: any, p: any, dist: number, ctx: any, cfg: any): { x: number; y: number } | null;
declare function _maneuverReloadGap(t: any, cfg: any): boolean;

// 敌军攻守分工协调器（js/tank_ai_squad.js，#N2 / 2026-10-01）
declare function squadConfig(): any;
declare function flankConfig(): any;
declare function resetSquad(): void;
declare function pressSlotsFor(cfg: any, diff: number, aliveCount: number): number;
declare function candidateScore(e: any, player: any, cfg: any, hasLoS: boolean): number;
declare function updateSquad(ctx: any): { press: number; flank: number; hold: number; pressSlots: number };
declare function holdGate(e: any, dist: number, baseTol: number, player: any): { fire: boolean; aimTolMul: number };

// 死亡/复活状态机（js/tank_revive.js，P-11 / §2.3 / §6 条目 8）
declare function reviveConfig(): any;
declare function findReviveSpot(outpost: any, covers: any[], playerSpawn: any, rng?: any, radius?: number): { x: number; y: number };
declare function pointInAnyCover(covers: any[], x: number, y: number, padding: number): boolean;
declare function reviveTank(t: any, spot: any, invulnSeconds?: number): any;
declare function canRevive(t: any): boolean;
declare function reviveAt(t: any, outpost: any, covers: any[], playerSpawn: any, rng?: any): boolean;

// 无人机体系（js/tank_drone.js，P-17 子目标 4 阶段 2）
declare var DRONE_KINDS: string[];
declare var drones: any[];
declare function droneConfig(): any;
declare function spawnDrone(owner: any, kind?: string, opts?: any): any;
declare function countDrones(owner?: any): number;
declare function clearDrones(owner?: any): number;
declare function updateDrones(dt: number, ctx?: any): Array<{ type: string; drone: any; target: any; damage: number }>;
declare function droneIndicators(cam: any, entities: any[]): Array<{ x: number; y: number; angle: number; dist: number; team: string; kind: string }>;
declare function droneDamage(drone: any): number;

// 战术炮击（js/tank_strike.js，P-17 子目标 1 阶段 2）
declare var strikes: any[];
declare function strikeConfig(): any;
declare function callStrike(x: number, y: number, opts?: any): any[];
declare function updateStrikes(dt: number, entities?: any[], ctx?: any): Array<{ type: string; x: number; y: number; radius: number; dmg: number; owner: any; hits: any[] }>;
declare function activeStrikes(): any[];
declare function clearStrikes(owner?: any): number;
declare function strikeDamage(owner: any, dmgMult?: number): number;

// 反炮兵雷达（js/tank_radar.js，序 8 ④-4 / 2026-12-25 §4.230）
declare function radarConfig(): any;
declare function radarEnabled(): boolean;
declare function isRadarSpg(t: any): boolean;
declare function isRadarBattery(t: any): boolean;
declare function radarRecordShot(shooter: any, now?: number): string;
declare function radarExposureRemain(t: any, now?: number): number;
declare function radarBatteryExposed(t: any, now?: number): boolean;
declare function radarPlayerStats(player: any): { active: boolean; windowSeconds: number; sectorDeg: number; maxSources: number };
declare function radarThreats(player: any, enemies: any[], now?: number): Array<{ angle: number; sectorDeg: number; remain: number }>;

// 战术护盾（js/tank_shield.js，P-17 子目标 3 阶段 2）
declare function shieldConfig(): any;
declare function applyShield(t: any, opts?: any): any;
declare function updateShield(t: any, dt: number): void;
declare function shieldAbsorbs(t: any, shell: any): boolean;
declare function absorbDamage(t: any, dmg: number): number;
declare function hasShield(t: any): boolean;

// 召唤物与战术部署（js/tank_deployables.js，R-2）
declare var deployables: any[];
declare function spawnFixedTurret(opts?: any): any;
declare function spawnMine(opts?: any): any;
declare function spawnDeployableCover(opts?: any): any;
declare function updateDeployables(dt: number, ctx?: any): any[];
// #E4（2026-09-20）：可部署物数量上限 + 超限淘汰最早部署
declare function deployableCap(kind: string, owner?: any): number;
declare function deployableCount(kind: string): number;
declare function enforceDeployLimits(kind: string, owner?: any): number;

// 主动能力统一入口（js/tank_abilities.js，P-17 子目标 3 阶段 2）
declare var ABILITY_KEYS_RUNTIME: string[];
declare function abilitiesConfig(): any;
declare function hasAbility(t: any, key: string): boolean;
declare function updateAbilityCd(t: any, dt: number): void;
declare function updateAbilityCds(t: any, dt: number): void;
declare var ABILITY_KEYS_INNATE: string[];
declare function tryActivateAbility(t: any, key: string, ctx?: any): any;
// 能力键 → 中文名（tank_abilities.js 顶层常量；Boss 技能标签消费）
declare var ABILITY_LABELS: Record<string, string>;

// 覆盖层视图模型（js/tank_screens.js，P-29）
declare var SCREENS: string[];
declare var TankScreens: any;
// 2026-11-01：两个新的共享 UI 模块（底部 HUD 渲染层 / 通用卡牌选择器），
//   与 TankHud 同口径——浏览器端挂 globalThis，页面与 devpanel 通过它们引用。
declare var TankHudPanel: any;
declare var TankCardPicker: any;
declare function formatStamp(ms: number): string;
declare function tankSummary(spec: any): string;
declare function deploymentReady(profile: any, tankListData: any): boolean;
declare function buildHomeViewModel(opts: any): any;
declare function buildLoadoutViewModel(opts: any): any;
declare function buildShopViewModel(opts: any): any;
declare function buildMapListViewModel(opts: any): any;
declare function buildDeathShopViewModel(opts: any): any;
declare function buildSettlementViewModel(opts: any): any;
declare function buildPausePanel(opts: any): any;   // P-35：暂停/设置面板视图模型
interface Window {
  TankScreens: any;
  SCREENS: string[];
  formatStamp: any;
  tankSummary: any;
  deploymentReady: any;
  buildHomeViewModel: any;
  buildLoadoutViewModel: any;
  buildShopViewModel: any;
  buildMapListViewModel: any;
  buildDeathShopViewModel: any;
  buildSettlementViewModel: any;
  buildPausePanel: any;
}

// 经济与存档（js/tank_economy.js，P-14 / §2.4 / §6 条目 10）
declare var UPGRADE_DEFS: any[];
declare function economyConfig(): any;
declare function getUpgradeDef(id: string): any;
declare function defaultProfile(): any;
declare function normalizeProfile(p: any): any;
declare function loadProfile(storage: any): any;
declare function saveProfile(storage: any, profile: any): boolean;
declare function killScore(): number;
declare function scoreToPoints(score: number, ratio?: number): number;
declare function settleRun(profile: any, finalScore: number): { pointsGained: number; difficultyLevel: number } | null;   // P-34：终局结算（幂等由调用方 payload.settled 保证）
declare var RUN_SHOP_DEFS: any[];                                            // P-41：局内商店商品表
declare function getRunShopDef(id: string): any | null;
declare function runShopPriceFor(def: any, ownedLevel: number): number;       // P-41：定价 round(baseCost × costGrowth^ownedLevel)
declare function canAfford(balance: number, price: number): boolean;
declare function applyRunShopPurchase(state: { total?: number, spent?: number, levels?: Record<string, number> }, defId: string): boolean;
declare function toggleRunShop(force?: boolean): void;                       // P-41：battle 局内商店浮层开关
declare function upgradeLevel(profile: any, id: string): number;
declare function canBuyUpgrade(profile: any, id: string): boolean;
declare function buyUpgrade(profile: any, id: string): boolean;
declare function applyUpgrades(tank: any, profile: any): number;

// #4（2026-10-19）：车长塔锚点（js/tank_paint.js 导出；副炮塔定位用）
declare function cupolaAnchor(opts: { verts?: number[][], heightClass?: string, hasTurret?: boolean, cupolaStyle?: string }): { x: number, y: number } | null;

// #W-G（2026-10-19）：应急护盾（原反应装甲）——js/tank_cards.js 导出
declare function emergencyShieldCooldown(tank?: any): number;
declare function emergencyShieldConfig(): { triggerHpRatio: number, durationSeconds: number, shieldHp: number };
declare function updateEmergencyShieldRearm(tank: any, dt: number): void;

// 2026-10-19：敌军弹种分级（js/tank_model.js 导出）
declare function enemyAmmoKeyForLevel(level: number): string;
declare function applyEnemyAmmoByLevel(tank: any, level: number): void;
// NF-1（2026-10-20）：卡面占位符求值（js/tank_cards.js 导出，全局脚本）
declare function formatCardDesc(card: any): string;
// NF-2（2026-10-20）：坦克配置表 + 敌军外观/数值基准（tank_battle/bench 全局；tank_panels_core 图鉴消费）
declare var tankListData: any;
declare function applyEnemyAppearanceAndStats(tank: any, spec: any, anchorStats?: any, entityMults?: any): void;
declare function enemyPreviewStats(tankId: string, level: number, opts?: any): any;
// #W-I（2026-10-20）：榴弹炮曲射模式判据（js/tank_weapons.js 导出；副武器语义）
declare function isHowitzerMode(tank: any): boolean;
// 序 8 ⑤（§4.231）：自行火炮主/副武器模式（js/tank_weapons.js）
declare function isSpgVehicle(t: any): boolean;
declare function spgModeOf(t: any): string | null;
declare function spgSpeedLimited(t: any): boolean;
declare function toggleSpgMode(t: any): string | null;
declare function updateSpgMode(t: any, dt: number): boolean;

// B1/B2（2026-10-29）：前向探测原语与绕障（js/tank_cover.js 导出；aiCtx 注入）
declare function tierBlocksMove(tier: any): boolean;
declare function probeMoveBlocked(t: any, heading: number, dist: number): { blocked: boolean, tier: string | null, nx: number, ny: number, hitDist: number };
declare function probeCellPassable(cx: number, cy: number, r: number, opts?: { margin?: number }): { passable: boolean, tier: string | null, cost: number };
declare function tankQueryRadius(tank: any): number;
declare function tankSideSeed(id: any): number;
// #AB18（2026-10-29）：车体视线高度（js/tank_cover.js 导出；hull-down 条件降档消费）
declare const LOS_HULL_Z: number;
declare function camouflageMotionOf(t: any): string;
declare function camouflageFiringMul(t: any): number;
