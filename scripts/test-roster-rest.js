// @ts-nocheck
// test-roster-rest.js — 序 8 ⑤ 其余 15 台新车配表（§4.233，2026-12-26，用户批准草案落盘）。
// 锁五件事：
//   ① 定稿数值逐台落盘（与 2026-12-26 批准的草案一致）
//   ② 数值 / 几何 / 装甲全部落在 RULES.parameterLimits 内
//   ③ 运行时实例化后 stats 与 spec 一致、马力未被耦合上限钳制、基线武器快照 = spec
//   ④ 主武器规格倍率：standard 无规格；autocannon / clip / railgun 取缺省；howitzer 恒曲射且不带倍率
//   ⑤ 型别池：22 台新车全部仅玩家池；既有 6 台三池不变
// 运行：node scripts/test-roster-rest.js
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
const F = require('../js/tank_fire.js');

const RULES = R.RULES;
const ROOT = path.join(__dirname, '..');
const TANKS_DIR = path.join(ROOT, 'tanks');

// 定稿表（2026-12-26 用户批准）：cls=class；pri/sec=主/副武器类型；dims=[车体长,车体宽,炮塔长,炮塔宽]
const REST = {
  'M60A1':        { cls: 'medium', pri: 'standard',   sec: 'rws',     hp: 85,  pen: 155, dmg: 50, reload: 1.6, vmax: 120, slots: 2, hull: [75, 45, 30],   turret: [95, 60, 30],   dims: [66, 30, 30, 28] },
  'Leopard_2A6':  { cls: 'heavy',  pri: 'standard',   sec: 'rws',     hp: 115, pen: 185, dmg: 56, reload: 1.6, vmax: 140, slots: 3, hull: [120, 75, 45],  turret: [170, 95, 50],  dims: [70, 32, 40, 32] },
  'Challenger_2': { cls: 'heavy',  pri: 'standard',   sec: 'rws',     hp: 125, pen: 170, dmg: 60, reload: 2.0, vmax: 115, slots: 3, hull: [135, 85, 50],  turret: [175, 100, 55], dims: [70, 32, 40, 32] },
  'K2':           { cls: 'heavy',  pri: 'standard',   sec: 'rws',     hp: 112, pen: 180, dmg: 55, reload: 1.5, vmax: 145, slots: 3, hull: [115, 75, 45],  turret: [160, 90, 50],  dims: [68, 31, 38, 31] },
  'T-14':         { cls: 'heavy',  pri: 'standard',   sec: 'rws',     hp: 118, pen: 185, dmg: 64, reload: 1.7, vmax: 140, slots: 3, hull: [120, 80, 50],  turret: [150, 85, 45],  dims: [70, 31, 34, 26] },
  'Puma':         { cls: 'light',  pri: 'autocannon', sec: 'rws',     hp: 72,  pen: 120, dmg: 46, reload: 1.5, vmax: 150, slots: 2, hull: [50, 30, 20],   turret: [60, 40, 20],   dims: [60, 27, 26, 22] },
  'ZBD-04A':      { cls: 'light',  pri: 'autocannon', sec: 'agl',     hp: 68,  pen: 118, dmg: 48, reload: 1.5, vmax: 150, slots: 2, hull: [45, 28, 18],   turret: [58, 36, 18],   dims: [60, 26, 26, 22] },
  'Warrior':      { cls: 'light',  pri: 'autocannon', sec: 'rws',     hp: 70,  pen: 115, dmg: 58, reload: 1.9, vmax: 135, slots: 2, hull: [48, 30, 20],   turret: [58, 38, 20],   dims: [60, 27, 26, 22] },
  'CV9035':       { cls: 'light',  pri: 'autocannon', sec: 'rws',     hp: 72,  pen: 130, dmg: 50, reload: 1.6, vmax: 140, slots: 2, hull: [50, 30, 20],   turret: [62, 40, 20],   dims: [62, 27, 28, 23] },
  'Centauro_B1':  { cls: 'light',  pri: 'standard',   sec: 'missile', hp: 75,  pen: 165, dmg: 52, reload: 2.2, vmax: 165, slots: 2, hull: [55, 32, 20],   turret: [70, 45, 25],   dims: [62, 28, 30, 26] },
  'BTR-82A':      { cls: 'light',  pri: 'autocannon', sec: 'agl',     hp: 55,  pen: 100, dmg: 38, reload: 1.5, vmax: 160, slots: 2, hull: [40, 25, 15],   turret: [55, 35, 15],   dims: [60, 26, 20, 18] },
  'PzH_2000':     { cls: 'spg',    pri: 'howitzer',   sec: 'rws',     hp: 80,  pen: 145, dmg: 75, reload: 3.0, vmax: 115, slots: 2, hull: [50, 32, 22],   turret: [60, 38, 22],   dims: [72, 33, 44, 31] },
  '2S7_Pion':     { cls: 'spg',    pri: 'howitzer',   sec: 'rws',     hp: 85,  pen: 150, dmg: 95, reload: 3.0, vmax: 100, slots: 2, hull: [50, 30, 20],   turret: [55, 35, 20],   dims: [74, 33, 40, 30] },
  'Object_490':   { cls: 'medium', pri: 'clip',       sec: 'rws',     hp: 100, pen: 165, dmg: 55, reload: 2.0, vmax: 125, slots: 3, hull: [100, 65, 40],  turret: [140, 75, 45],  dims: [66, 30, 32, 28] },
  'PL-01':        { cls: 'medium', pri: 'railgun',    sec: 'rws',     hp: 90,  pen: 130, dmg: 40, reload: 2.0, vmax: 130, slots: 2, hull: [80, 45, 30],   turret: [100, 60, 35],  dims: [68, 31, 34, 28] }
};
const REST_IDS = Object.keys(REST);
const CORE_NEW_IDS = ['T-62', 'BMP-2', 'BMP-3', 'BMPT', '2S19', 'T-72B', 'M1A2_SEP'];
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
for (const id of REST_IDS) specs[id] = readSpec(id);

// ==================== ① 定稿数值落盘 ====================
section('① 定稿数值落盘');
for (const id of REST_IDS) {
  const e = REST[id], s = specs[id];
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
  ok(JSON.stringify(s.weapons.primary.stats || {}) === '{}' && JSON.stringify(s.weapons.secondary.stats || {}) === '{}',
    `① ${id} 武器 stats 为空（规格 = 缺省，不写覆盖）`);
}

// ==================== ② 限位 ====================
section('② RULES.parameterLimits 限位');
{
  const PL = RULES.parameterLimits;
  const scalarKeys = ['reload', 'maxSpeed', 'turnRate', 'turretTurnRate', 'enginePower', 'weight',
    'penetration', 'damage', 'spreadMult', 'aimSpeed'];
  const geo = PL.geometry;
  const scalarBad = [], geoBad = [], armorBad = [], dimBad = [], clsBad = [], contractBad = [];
  for (const id of REST_IDS) {
    const s = specs[id];
    if (!s) continue;
    for (const k of scalarKeys) if (!inRange(s[k], PL[k])) scalarBad.push(`${id}.${k}=${s[k]}`);
    if (!inRange(s.hp, PL.maxHp)) scalarBad.push(`${id}.hp=${s.hp}`);
    const dims = [...bbox(s.hull.verts), ...bbox(s.turret.verts)];
    if (dims.join() !== REST[id].dims.join()) dimBad.push(`${id}=${dims.join('×')}`);
    const gk = ['hullLen', 'hullWid', 'turLen', 'turWid'];
    gk.forEach((k, i) => { if (!inRange(dims[i], geo[k])) geoBad.push(`${id}.${k}=${dims[i]}`); });
    ['front', 'side', 'rear'].forEach((f) => {
      if (!inRange(s.hull.armor[f], PL.armor.hull[f])) armorBad.push(`${id}.hull.${f}`);
      if (!inRange(s.turret.armor[f], PL.armor.turret[f])) armorBad.push(`${id}.turret.${f}`);
    });
    if (MD.deriveTankClass(s) !== REST[id].cls) clsBad.push(id);
    const v = S.validateTank(s);
    if (!v.ok) contractBad.push(`${id}: ${v.errors.join('；')}`);
  }
  ok(scalarBad.length === 0, `② 标量参数全部在限位内（越界：${scalarBad.join(' ') || '无'}）`);
  ok(dimBad.length === 0 && geoBad.length === 0,
    `② 几何尺寸与定稿一致且在限位内（不符：${dimBad.concat(geoBad).join(' ') || '无'}）`);
  ok(armorBad.length === 0, `② 装甲全部不低于下限（越界：${armorBad.join(' ') || '无'}）`);
  ok(clsBad.length === 0, `② 显式 class 被 deriveTankClass 原样采用（不符：${clsBad.join(' ') || '无'}）`);
  ok(contractBad.length === 0, `② validateTank 全部通过（不通过：${contractBad.join(' ') || '无'}）`);
}

// ==================== ③ 运行时实例化 ====================
section('③ 运行时实例化');
const tanks = {};
for (const id of REST_IDS) {
  const e = REST[id], s = specs[id];
  if (!s) continue;
  const t = MD.makeTank({ id, team: 'player', x: 0, y: 0, hullAngle: 0, turretAngle: 0 });
  MD.applyTankConfig(t, s);
  tanks[id] = t;
  ok(t.stats.maxHp === e.hp && t.stats.penetration === e.pen && t.stats.damage === e.dmg
    && near(t.stats.reload, e.reload) && near(t.stats.maxSpeed, e.vmax) && t.passiveSlots === e.slots,
    `③ ${id} stats 与 spec 一致（maxHp/穿深/伤害/装填/极速/被动槽）`);
  ok(t.weapons && t.weapons.primary.type === e.pri && t.weapons.secondary.type === e.sec
    && t._baseWeapons && t._baseWeapons.primary.type === e.pri && t._baseWeapons.secondary.type === e.sec,
    `③ ${id} 实例携带 weapons 与基线快照（${e.pri}/${e.sec}）`);
  ok(t.stats.enginePower === s.enginePower,
    `③ ${id} 马力未被耦合上限钳制（${s.enginePower}）`);
}

// ==================== ④ 主武器规格倍率 ====================
section('④ 主武器规格倍率');
{
  const WD = W.WEAPON_DEFAULTS.primary;
  for (const id of ['M60A1', 'Leopard_2A6', 'Challenger_2', 'K2', 'T-14', 'Centauro_B1']) {
    ok(F.primaryWeaponSpec(tanks[id]) === null, `④ ${id} standard 无规格（走标准主炮路径）`);
  }
  for (const id of ['Puma', 'ZBD-04A', 'Warrior', 'CV9035', 'BTR-82A']) {
    const sp = F.primaryWeaponSpec(tanks[id]);
    ok(!!sp && sp.damageMult === WD.autocannon.damageMult && sp.penMult === WD.autocannon.penMult
      && sp.reloadMult === WD.autocannon.reloadMult,
      `④ ${id} autocannon 取缺省倍率（伤害×${WD.autocannon.damageMult} 穿深×${WD.autocannon.penMult} 装填×${WD.autocannon.reloadMult}）`);
  }
  {
    const sp = F.primaryWeaponSpec(tanks['Object_490']);
    ok(!!sp && sp.type === 'clip' && sp.clipSize === WD.clip.clipSize
      && sp.clipCycleSeconds === WD.clip.clipCycleSeconds && sp.reloadMult === WD.clip.reloadMult,
      `④ Object_490 clip 取缺省（弹夹 ${WD.clip.clipSize} 发 / 发际 ${WD.clip.clipCycleSeconds}s / 整组装填×${WD.clip.reloadMult}）`);
  }
  {
    const sp = F.primaryWeaponSpec(tanks['PL-01']);
    ok(!!sp && sp.type === 'railgun' && sp.pierce === WD.railgun.pierce && sp.pierceDmgMul === WD.railgun.pierceDmgMul
      && sp.penMult === WD.railgun.penMult && sp.shellSpeedMult === WD.railgun.shellSpeedMult,
      `④ PL-01 railgun 取缺省（贯穿 ${WD.railgun.pierce} / 穿深×${WD.railgun.penMult} / 弹速×${WD.railgun.shellSpeedMult}）`);
  }
  for (const id of ['PzH_2000', '2S7_Pion']) {
    const t = tanks[id];
    const sp = F.primaryWeaponSpec(t);
    ok(!!sp && sp.type === 'howitzer' && sp.isArc === true && sp.damageMult === 1 && sp.penMult === 1,
      `④ ${id} howitzer 恒曲射且伤害/穿深倍率 = 1`);
    ok(W.isHowitzerMode(t) === true && W.spgModeOf(t) === 'primary' && W.spgSpeedLimited(t) === true,
      `④ ${id} 缺省 = 主武器模式（曲射可用、行进限速）`);
  }
  ok(W.spgModeOf(tanks['M60A1']) === null && W.spgSpeedLimited(tanks['M60A1']) === false
    && W.toggleSpgMode(tanks['M60A1']) === null,
    '④ 负向：非自行火炮没有主/副模式（spgModeOf = null）');
}

// ==================== ⑤ 型别池 ====================
section('⑤ 型别池');
{
  const all = {};
  for (const f of fs.readdirSync(TANKS_DIR)) {
    if (!f.endsWith('.json')) continue;
    all[f.slice(0, -5)] = JSON.parse(fs.readFileSync(path.join(TANKS_DIR, f), 'utf8'));
  }
  const newIds = CORE_NEW_IDS.concat(REST_IDS);
  const poolBad = newIds.filter((id) => !all[id] || S.tankAvailable(all[id], 'player') !== true
    || S.tankAvailable(all[id], 'ally') !== false || S.tankAvailable(all[id], 'enemy') !== false);
  ok(poolBad.length === 0, `⑤ 22 台新车全部仅玩家池（不符：${poolBad.join(' ') || '无'}）`);
  const legacyBad = LEGACY_IDS.filter((id) => !all[id] || all[id].availability !== undefined
    || S.tankAvailable(all[id], 'player') !== true || S.tankAvailable(all[id], 'enemy') !== true
    || S.tankAvailable(all[id], 'ally') !== true);
  ok(legacyBad.length === 0, `⑤ 既有 6 台三池不变（不符：${legacyBad.join(' ') || '无'}）`);
  const playerIds = S.tankIdsForPool(all, 'player');
  ok(newIds.every((id) => playerIds.includes(id)) && LEGACY_IDS.every((id) => playerIds.includes(id)),
    `⑤ 玩家池 = 22 台新车 + 6 台既有（共 ${playerIds.length} 台）`);
  const enemyIds = S.tankIdsForPool(all, 'enemy');
  ok(newIds.every((id) => !enemyIds.includes(id)),
    `⑤ 负向：新车一台都不进敌军池（敌军池 ${enemyIds.length} 台）`);
}

console.log(`\nroster-rest: ${fails === 0 ? '全部通过' : fails + ' 项失败'}`);
process.exitCode = fails === 0 ? 0 : 1;
