// @ts-nocheck
// test-core-roster.js — 序 8 ⑤ 首发 8 台核心档配表（§4.231，2026-12-26，用户定稿草案）。
// 锁六件事：
//   ① 定稿数值逐台落盘（与 2026-12-26 批准的草案一致）
//   ② 数值/几何/装甲全部落在 RULES.parameterLimits 内
//   ③ 运行时实例化（makeTank + applyTankConfig）后 stats 与 spec 一致、class 推导取显式值
//   ④ 主武器规格倍率：standard 无规格、autocannon 取缺省、BMPT 取覆盖、howitzer 不带倍率
//   ⑤ 2S19 主武器 howitzer 恒曲射（不受 F 模式开关影响）+ 反炮兵雷达认它为炮位
//   ⑥ 型别池：7 台新车仅玩家池；既有 6 台三池不变
// 运行：node scripts/test-core-roster.js
'use strict';

const fs = require('fs');
const path = require('path');
const U = require('../js/tank_utils.js');
const R = require('../js/tank_rules.js');
global.TAU = U.TAU; global.norm = U.norm; global.rotate = U.rotate; global.angDiff = U.angDiff;
global.segRayIntersect = U.segRayIntersect; global.partCorners = U.partCorners; global.partEdges = U.partEdges;
global.reflectDir = U.reflectDir; global.distToSegment = U.distToSegment; global.gaussian = U.gaussian;
global.RULES = R.RULES;
global.simNow = U.simNow; global.setSimNow = U.setSimNow;

const HG = require('../js/tank_halfgeom.js');
global.normalizeBarrel = HG.normalizeBarrel;
const G = require('../js/tank_geometry.js');
global.getPartZRange = G.getPartZRange;
const MD = require('../js/tank_model.js');
const S = require('../js/tank_schema.js');
const W = require('../js/tank_weapons.js');
const D = require('../js/tank_radar.js');
const F = require('../js/tank_fire.js');

const RULES = R.RULES;
const ROOT = path.join(__dirname, '..');
const TANKS_DIR = path.join(ROOT, 'tanks');

// 定稿表（2026-12-26 用户批准）：cls=class；pri/sec=主/副武器类型；dims=[车体长,车体宽,炮塔长,炮塔宽]
const CORE = {
  'T-62':     { cls: 'medium', pri: 'standard',      sec: 'rws',          hp: 85,  pen: 150, dmg: 48, reload: 1.6, vmax: 125, slots: 2, hull: [70, 40, 30],   turret: [100, 55, 30], dims: [64, 28, 30, 27] },
  'BMP-2':    { cls: 'light',  pri: 'autocannon',    sec: 'agl',          hp: 60,  pen: 110, dmg: 45, reload: 1.6, vmax: 150, slots: 2, hull: [40, 25, 15],   turret: [55, 35, 15],  dims: [56, 24, 22, 20] },
  'BMP-3':    { cls: 'light',  pri: 'autocannon',    sec: 'missile_wire', hp: 70,  pen: 120, dmg: 50, reload: 1.5, vmax: 155, slots: 2, hull: [45, 28, 18],   turret: [60, 38, 18],  dims: [60, 26, 26, 22] },
  'BMPT':     { cls: 'medium', pri: 'double_barrel', sec: 'missile_wire', hp: 110, pen: 125, dmg: 50, reload: 1.5, vmax: 125, slots: 3, hull: [95, 55, 40],   turret: [80, 50, 35],  dims: [68, 32, 34, 28] },
  '2S19':     { cls: 'spg',    pri: 'howitzer',      sec: 'rws',          hp: 75,  pen: 140, dmg: 70, reload: 3.0, vmax: 110, slots: 2, hull: [45, 30, 20],   turret: [55, 35, 20],  dims: [70, 32, 42, 30] },
  'T-72B':    { cls: 'medium', pri: 'standard',      sec: 'rws',          hp: 105, pen: 170, dmg: 62, reload: 1.9, vmax: 120, slots: 3, hull: [110, 70, 45],  turret: [150, 80, 50], dims: [66, 30, 32, 28] },
  'M1A2_SEP': { cls: 'heavy',  pri: 'standard',      sec: 'rws',          hp: 115, pen: 175, dmg: 55, reload: 1.5, vmax: 135, slots: 3, hull: [125, 80, 45],  turret: [165, 95, 55], dims: [70, 32, 40, 32] }
};
const CORE_IDS = Object.keys(CORE);
const LEGACY_IDS = ['Leapard_1', 'Obj 780', 'dummy', 'hummel', 'panzer-IV', 'tiger-I'];

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`✓ ${label}`);
  else { console.error(`✗ ${label}`); fails++; }
}
function section(t) { console.log('\n--- ' + t + ' ---'); }
const near = (a, b) => Math.abs(a - b) <= 1e-9;

function readSpec(id) {
  const f = path.join(TANKS_DIR, id + '.json');
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
}
function bbox(verts) {
  const xs = verts.map(v => v[0]), ys = verts.map(v => v[1]);
  return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
}
function inRange(v, lim) { return typeof v === 'number' && v >= lim.min && v <= lim.max; }

const specs = {};
for (const id of CORE_IDS) specs[id] = readSpec(id);

// ==================== ① 定稿数值落盘 ====================
section('① 定稿数值落盘');
for (const id of CORE_IDS) {
  const e = CORE[id], s = specs[id];
  if (!s) { ok(false, `① ${id}.json 存在`); continue; }
  const a = s.availability || {};
  ok(s.class === e.cls && s.weapons && s.weapons.primary && s.weapons.primary.type === e.pri
    && s.weapons.secondary && s.weapons.secondary.type === e.sec,
    `① ${id} class=${e.cls} 主=${e.pri} 副=${e.sec}`);
  ok(s.hp === e.hp && s.penetration === e.pen && s.damage === e.dmg && s.reload === e.reload
    && s.maxSpeed === e.vmax && s.passiveSlots === e.slots,
    `① ${id} hp=${e.hp} 穿深=${e.pen} 伤害=${e.dmg} 装填=${e.reload} 极速=${e.vmax} 被动槽=${e.slots}`);
  ok(s.hull && s.hull.armor && s.turret && s.turret.armor
    && [s.hull.armor.front, s.hull.armor.side, s.hull.armor.rear].join() === e.hull.join()
    && [s.turret.armor.front, s.turret.armor.side, s.turret.armor.rear].join() === e.turret.join(),
    `① ${id} 装甲 车体 ${e.hull.join('/')} 炮塔 ${e.turret.join('/')}`);
  ok(a.player === true && a.ally === false && a.enemy === false, `① ${id} availability 仅玩家池`);
}
{
  const l1 = readSpec('Leapard_1');
  ok(!!l1 && l1.class === 'medium' && l1.weapons && l1.weapons.primary.type === 'standard'
    && l1.weapons.secondary.type === 'rws' && l1.availability === undefined,
    '① Leapard_1 补 class=medium + 固化 standard/rws（availability 仍缺省 = 三池可用）');
  ok(!!l1 && l1.hp === 80 && l1.penetration === 160 && l1.damage === 50 && l1.reload === 1.5 && l1.maxSpeed === 140,
    '① Leapard_1 既有数值未被改动');
}

// ==================== ② 限位 ====================
section('② RULES.parameterLimits 限位');
{
  const PL = RULES.parameterLimits;
  const scalarKeys = ['reload', 'maxSpeed', 'turnRate', 'turretTurnRate', 'enginePower', 'weight',
    'penetration', 'damage', 'spreadMult', 'aimSpeed'];
  const geo = PL.geometry;
  let scalarBad = [], geoBad = [], armorBad = [], dimBad = [];
  for (const id of CORE_IDS) {
    const s = specs[id];
    if (!s) continue;
    for (const k of scalarKeys) if (!inRange(s[k], PL[k])) scalarBad.push(`${id}.${k}=${s[k]}`);
    if (!inRange(s.hp, PL.maxHp)) scalarBad.push(`${id}.hp=${s.hp}`);
    const dims = [...bbox(s.hull.verts), ...bbox(s.turret.verts)];
    if (dims.join() !== CORE[id].dims.join()) dimBad.push(`${id}=${dims.join('×')}`);
    const gk = ['hullLen', 'hullWid', 'turLen', 'turWid'];
    gk.forEach((k, i) => { if (!inRange(dims[i], geo[k])) geoBad.push(`${id}.${k}=${dims[i]}`); });
    ['front', 'side', 'rear'].forEach((f, i) => {
      if (!inRange(s.hull.armor[f], PL.armor.hull[f])) armorBad.push(`${id}.hull.${f}`);
      if (!inRange(s.turret.armor[f], PL.armor.turret[f])) armorBad.push(`${id}.turret.${f}`);
    });
  }
  ok(scalarBad.length === 0, `② 标量参数全部在限位内（越界：${scalarBad.join(' ') || '无'}）`);
  ok(dimBad.length === 0 && geoBad.length === 0,
    `② 几何尺寸与定稿一致且在限位内（不符：${dimBad.concat(geoBad).join(' ') || '无'}）`);
  ok(armorBad.length === 0, `② 装甲全部不低于下限（越界：${armorBad.join(' ') || '无'}）`);
  // 负向：2S19 不得被启发式判成别的类别（显式 class 优先）
  ok(MD.deriveTankClass(specs['2S19']) === 'spg' && MD.deriveTankClass(specs['M1A2_SEP']) === 'heavy'
    && MD.deriveTankClass(specs['BMP-2']) === 'light', '② 显式 class 被 deriveTankClass 原样采用');
}

// ==================== ③ 运行时实例化 ====================
section('③ 运行时实例化');
const tanks = {};
for (const id of CORE_IDS) {
  const e = CORE[id], s = specs[id];
  if (!s) continue;
  const t = MD.makeTank({ id, team: 'player', x: 0, y: 0, hullAngle: 0, turretAngle: 0 });
  MD.applyTankConfig(t, s);
  tanks[id] = t;
  ok(t.stats.maxHp === e.hp && t.stats.penetration === e.pen && t.stats.damage === e.dmg
    && near(t.stats.reload, e.reload) && near(t.stats.maxSpeed, e.vmax) && t.passiveSlots === e.slots,
    `③ ${id} stats 与 spec 一致（maxHp/穿深/伤害/装填/极速/被动槽）`);
  ok(t.weapons && t.weapons.primary.type === e.pri && t.weapons.secondary.type === e.sec,
    `③ ${id} 实例携带 weapons（${e.pri}/${e.sec}）`);
}
{
  // 共享引用回归：卡牌安装主/副武器是就地改写——两台同车型实例必须各有自己的 weapons 对象
  const a = MD.makeTank({ id: 'a', team: 'player' }), b = MD.makeTank({ id: 'b', team: 'enemy' });
  MD.applyTankConfig(a, specs['T-62']);
  MD.applyTankConfig(b, specs['T-62']);
  a.weapons.primary.type = 'autocannon';
  a.weapons.primary._spec = { type: 'x' };
  ok(a.weapons !== b.weapons && b.weapons.primary.type === 'standard' && !b.weapons.primary._spec
    && specs['T-62'].weapons.primary.type === 'standard' && tanks['T-62'].weapons.primary.type === 'standard',
    '③ 两台同车型实例的 weapons 互不共享（改一台不动另一台、spec 与已有实例）');
}

// ==================== ④ 主武器规格倍率 ====================
section('④ 主武器规格倍率');
{
  const WD = W.WEAPON_DEFAULTS.primary;
  for (const id of ['T-62', 'T-72B', 'M1A2_SEP']) {
    ok(F.primaryWeaponSpec(tanks[id]) === null, `④ ${id} standard 无规格（走标准主炮路径）`);
  }
  for (const id of ['BMP-2', 'BMP-3']) {
    const sp = F.primaryWeaponSpec(tanks[id]);
    ok(!!sp && sp.damageMult === WD.autocannon.damageMult && sp.penMult === WD.autocannon.penMult
      && sp.reloadMult === WD.autocannon.reloadMult,
      `④ ${id} autocannon 取缺省倍率（伤害×${WD.autocannon.damageMult} 穿深×${WD.autocannon.penMult} 装填×${WD.autocannon.reloadMult}）`);
  }
  {
    const sp = F.primaryWeaponSpec(tanks['BMPT']);
    ok(!!sp && sp.type === 'double_barrel' && sp.damageMult === 0.22 && sp.penMult === 0.8 && sp.reloadMult === 0.6,
      '④ BMPT double_barrel 覆盖倍率 伤害×0.22 穿深×0.8 装填×0.6');
    const dmg = tanks['BMPT'].stats.damage * sp.damageMult;
    ok(near(dmg, 11), '④ BMPT 单发伤害 = 50 × 0.22 = 11（机炮量级）');
  }
  {
    const sp = F.primaryWeaponSpec(tanks['2S19']);
    const d = W.WEAPON_DEFAULTS.primary.howitzer;
    ok(!!sp && sp.type === 'howitzer' && sp.isArc === true && sp.splashRadius === d.splashRadius && sp.arcSpeed === d.arcSpeed,
      '④ 2S19 howitzer 规格 = 缺省曲射参数（splashRadius 90 / arcSpeed 260）');
    ok(!!sp && sp.damageMult === 1 && sp.penMult === 1,
      '④ 2S19 howitzer 伤害/穿深倍率 = 1（曲射分支只读 base × 基础 HE）');
    ok(!!sp && sp.reloadMult === d.reloadMult && d.reloadMult > 1
      && JSON.stringify(specs['2S19'].weapons.primary.stats) === '{}',
      `④ 2S19 主武器 stats 为空（规格 = 缺省；reloadMult ${d.reloadMult} 只在急速射追发的整组装填里读）`);
  }
}

// ==================== ⑤ 曲射、模式切换与雷达 ====================
section('⑤ 2S19 主武器 howitzer 与主/副武器模式');
{
  const spg = tanks['2S19'];
  const SW = RULES.weapons.spgModeSwitchSeconds;
  ok(typeof SW === 'number' && SW > 0, `⑤ RULES.weapons.spgModeSwitchSeconds = ${SW}（切换需要时间）`);
  ok(W.spgModeOf(spg) === 'primary' && W.isHowitzerMode(spg) === true && W.spgSpeedLimited(spg) === true,
    '⑤ 2S19 缺省 = 主武器模式：曲射可用、行进限速');
  ok(W.spgModeOf(tanks['T-62']) === null && W.toggleSpgMode(tanks['T-62']) === null
    && W.spgSpeedLimited(tanks['T-62']) === false && W.updateSpgMode(tanks['T-62'], 1) === false,
    '⑤ 负向：非自行火炮没有主/副模式（spgModeOf = null，切换与计时都无操作）');
  ok(W.toggleHowitzer(spg) === false && spg._howitzerOn === undefined,
    '⑤ 负向：toggleHowitzer 对主武器 howitzer 不生效');
  ok(D.isRadarBattery(spg) === true, '⑤ 反炮兵雷达认 2S19 为炮位（主武器模式）');
  ok(W.isHowitzerMode(tanks['T-62']) === false && D.isRadarBattery(tanks['T-62']) === false,
    '⑤ 负向：T-62（standard/rws）既非曲射也非炮位');
  // —— 切到副武器：需要时间 ——
  ok(W.toggleSpgMode(spg) === 'secondary' && W.spgModeOf(spg) === 'switching' && spg._spgSwitchT === SW,
    `⑤ 右键 / F 切到副武器：进入切换中（${SW}s）`);
  ok(W.isHowitzerMode(spg) === false && W.spgSpeedLimited(spg) === true && W.toggleSpgMode(spg) === 'switching',
    '⑤ 切换中：主炮不可击发、仍限速、再按无效');
  ok(W.updateSpgMode(spg, SW / 2) === true && W.spgModeOf(spg) === 'switching', '⑤ 耗时未走完仍在切换中');
  ok(W.updateSpgMode(spg, SW / 2 + 0.01) === false && W.spgModeOf(spg) === 'secondary', '⑤ 切换完成 = 副武器模式');
  ok(W.isHowitzerMode(spg) === false && W.spgSpeedLimited(spg) === false && D.isRadarBattery(spg) === false,
    '⑤ 副武器模式：主炮不可击发、满速行驶、不算炮位');
  // —— 切回主武器：同样需要时间 ——
  ok(W.toggleSpgMode(spg) === 'primary' && W.spgModeOf(spg) === 'switching', '⑤ 再按切回主武器：同样需要时间');
  ok(W.updateSpgMode(spg, SW + 0.01) === false && W.spgModeOf(spg) === 'primary'
    && W.isHowitzerMode(spg) === true && W.spgSpeedLimited(spg) === true,
    '⑤ 切回完成 = 主武器模式：曲射可用、限速');
  ok(W.updateSpgMode(spg, 1) === false, '⑤ 负向：不在切换中时 updateSpgMode 无操作');
  {
    const src = fs.readFileSync(path.join(ROOT, 'js/tank_weapons.js'), 'utf8').replace(/\r\n/g, '\n');
    ok(/if \(isSpgVehicle\(t\) && spgModeOf\(t\) !== 'secondary'\) return false;/.test(src),
      '⑤ 副武器逐帧分发有模式门控（只在副武器模式运作）');
  }
  const legacy = MD.makeTank({ id: 'legacy', team: 'player' });
  legacy.weapons = { primary: { type: 'standard', stats: {} }, secondary: { type: 'howitzer', stats: {} } };
  ok(W.isHowitzerMode(legacy) === true && W.toggleHowitzer(legacy) === false && W.isHowitzerMode(legacy) === false,
    '⑤ 旧口径不回归：副武器 howitzer 载体仍可经 toggleHowitzer 切回直射');
}

// ==================== ⑥ 型别池 ====================
section('⑥ 型别池');
{
  const list = {};
  for (const f of fs.readdirSync(TANKS_DIR).filter(f => f.endsWith('.json')).sort()) {
    const s = JSON.parse(fs.readFileSync(path.join(TANKS_DIR, f), 'utf8'));
    list[s.id] = s;
  }
  const player = S.tankIdsForPool(list, 'player');
  const ally = S.tankIdsForPool(list, 'ally');
  const enemy = S.tankIdsForPool(list, 'enemy');
  ok(CORE_IDS.every(id => player.includes(id)), `⑥ 玩家池含 7 台新车（${player.length} 台）`);
  ok(CORE_IDS.every(id => !ally.includes(id) && !enemy.includes(id)) && LEGACY_IDS.every(id => ally.includes(id) && enemy.includes(id)),
    '⑥ 友军池/敌军池不含 7 台新车，既有 6 台三池不变');
  ok(S.tankAvailable(list['2S19'], 'enemy') === false && S.tankAvailable(list['2S19'], 'playr') === false
    && S.tankAvailable(list['Leapard_1'], 'enemy') === true,
    '⑥ 负向：未知池名恒 false；缺省 availability = 全 true');
}

// ==================== ⑦ fireTank 集成 ====================
section('⑦ fireTank 集成：2S19 打出曲射弹');
{
  global.ARMOR = G.ARMOR; global.BOUNCE_ANGLE = G.BOUNCE_ANGLE; global.HEIGHTS = G.HEIGHTS;
  global.getGunHeight = G.getGunHeight;
  global.hullPoly = G.hullPoly; global.turretPoly = G.turretPoly;
  global.raycastTank = G.raycastTank; global.bestHitForPref = G.bestHitForPref;
  global.shellPartHit = G.shellPartHit; global.aimPartPreference = G.aimPartPreference;
  global.moduleFromHit = G.moduleFromHit; global.faceLabel = G.faceLabel;
  global.superstructureLabel = G.superstructureLabel; global.gunRoot = G.gunRoot; global.gunTip = G.gunTip;
  global.polyCorners = G.polyCorners; global.polyEdges = G.polyEdges;
  global.makeTank = MD.makeTank; global.computeStats = MD.computeStats; global.moduleMult = MD.moduleMult;
  global.debuffReloadRate = MD.debuffReloadRate; global.setDebuff = MD.setDebuff;
  const C = require('../js/tank_cover.js');
  global.COVER_TIERS = C.COVER_TIERS; global.findCoversOnPath = C.findCoversOnPath;
  global.getExposure = C.getExposure; global.coverNormalAt = C.coverNormalAt;
  global.damageCover = C.damageCover; global.splashCoversAt = C.splashCoversAt;
  global.covers = C.covers; global.spawnSmokeCloud = C.spawnSmokeCloud;
  const P = require('../js/tank_physics.js');
  global.resolveHit = P.resolveHit; global.impactGeometry = P.impactGeometry;
  const SH = require('../js/tank_shield.js');
  global.hasShield = SH.hasShield; global.shieldAbsorbs = SH.shieldAbsorbs;
  global.absorbDamage = SH.absorbDamage; global.applyShield = SH.applyShield;
  global.burstExplosion = function () {};
  global.spawnMuzzleFlash = function () {};
  global.spawnImpactFx = function () {};
  global.spawnDmgText = function () {};
  global.playSound = function () { return true; };
  global.pushLog = function () {};

  global.shells = [];
  global.devAim = { zeroSpread: true };
  global.impacts = []; global.bounceFx = [];
  C.covers.length = 0;
  const spg = tanks['2S19'], mbt = tanks['T-62'];
  spg.x = 0; spg.y = 0; mbt.x = 600; mbt.y = 0;
  const target = MD.makeTank({ id: 'e', team: 'enemy', x: 400, y: 0 });
  global.entities = [spg, mbt, target];
  U.setSimNow(800000);

  spg.reloadT = 0;
  const r1 = F.fireTank(spg, null, null, { aimPoint: { x: 300, y: 0 } });
  const s1 = global.shells[global.shells.length - 1];
  const he = RULES.ammoTypes.he;
  ok(!!r1 && !!s1 && s1.isArc === true && s1.howitzer === true && s1.splashRadius === 90 && s1.speed === 260,
    '⑦ 2S19 主武器曲射：isArc / splashRadius 90 / 弹速 260');
  ok(!!s1 && near(s1.dmg, 70 * he.dmg) && near(s1.pen, 140 * he.pen),
    `⑦ 曲射弹伤害 = base 70 × 基础 HE ${he.dmg}，穿深 = base 140 × ${he.pen}（不吃 stats 聚合）`);
  ok(!!s1 && near(s1.totalDist, Math.hypot(300 - s1.fx, 0 - s1.fy))
    && near(Math.hypot(s1.targetX - s1.fx, s1.targetY - s1.fy), s1.totalDist),
    '⑦ 曲射落点径向距离 = 瞄准点距离（落点沿散布后方向放置，切向散布不改距离）');
  ok(near(spg.reloadT, 3.0), '⑦ 2S19 击发后装填计时 = 表列 3.0s（曲射主路径 = base.reload × 1.0）');
  spg.weapons.primary.stats = { reloadMult: 0.5 };
  spg.reloadT = 0;
  F.fireTank(spg, null, null, { aimPoint: { x: 300, y: 0 } });
  ok(near(spg.reloadT, 3.0), '⑦ 负向：曲射主路径不读 spec.reloadMult（写 0.5 也不生效）');
  spg.weapons.primary.stats = {};
  const prevEnabled = RULES.radar.enabled;
  RULES.radar.enabled = true;
  spg.reloadT = 0;
  F.fireTank(spg, null, null, { aimPoint: { x: 320, y: 0 } });
  mbt.reloadT = 0;
  const r2 = F.fireTank(mbt, target, 'auto');
  const s2 = global.shells[global.shells.length - 1];
  ok(!!r2 && !!s2 && s2.isArc !== true && s2.shooter === mbt, '⑦ 负向：T-62 直射弹不是曲射弹');
  ok(Array.isArray(spg._radarShots) && spg._radarShots.length >= 1 && mbt._radarShots === undefined,
    '⑦ 反炮兵雷达：2S19 曲射计入炮位累计，T-62 直射不计入');
  RULES.radar.enabled = prevEnabled;

  // —— 主/副武器模式：切换中与副武器模式下主炮击发被拒（不会按直射打出主炮） ——
  const SW = RULES.weapons.spgModeSwitchSeconds;
  ok(F.tryFireSecondary({ player: spg }) === 'secondary' && W.spgModeOf(spg) === 'switching',
    '⑦ 共享入口 tryFireSecondary = 模式切换（右键 / F），进入切换中');
  ok(F.tryFireSecondary({ player: spg }) === 'switching', '⑦ 负向：切换中再按无效');
  const n0 = global.shells.length;
  spg.reloadT = 0;
  ok(F.fireTank(spg, target, 'auto') === false && spg._lastFireReject === 'spg-mode' && global.shells.length === n0,
    '⑦ 负向：切换中主炮击发被拒（spg-mode），不产生炮弹');
  W.updateSpgMode(spg, SW + 0.01);
  spg.reloadT = 0;
  ok(F.fireTank(spg, target, 'auto') === false && spg._lastFireReject === 'spg-mode' && global.shells.length === n0,
    '⑦ 负向：副武器模式主炮击发被拒');
  ok(F.tryFire({ player: spg, shells: global.shells, fireTank: F.fireTank }) === false
    && spg._lastFireReject === 'spg-mode',
    '⑦ 负向：副武器模式左键 / 空格（tryFire）也被拒');
  ok(F.tryFireSecondary({ player: spg }) === 'primary', '⑦ 再按切回主武器');
  W.updateSpgMode(spg, SW + 0.01);
  spg.reloadT = 0;
  const r3 = F.fireTank(spg, null, null, { aimPoint: { x: 300, y: 0 } });
  const s3 = global.shells[global.shells.length - 1];
  ok(!!r3 && !!s3 && s3.isArc === true && global.shells.length === n0 + 1,
    `⑦ 切回主武器后曲射恢复（reject=${spg._lastFireReject} shells=${global.shells.length}/${n0 + 1} mode=${W.spgModeOf(spg)}）`);
}

console.log(`\ncore-roster: ${fails === 0 ? '全部通过' : fails + ' 项失败'}`);
process.exitCode = fails === 0 ? 0 : 1;
