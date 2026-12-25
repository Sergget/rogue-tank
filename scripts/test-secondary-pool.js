'use strict';
// @ts-nocheck
// ============================================================================
// scripts/test-secondary-pool.js — 序 8 第四批 ④-1「副武器型别池 6 型 + 自动塔攻/防模式」（§4.227）
//
// 覆盖：
//   ① 型别池：6 型 = rws / agl / sam / missile / missile_wire / rocket；池外旧键不进池（负向）
//   ② 6 型全部可实例化；自动塔不响应手动击发（负向）
//   ③ rws 与旧键 turret 同参同分支；攻/防开关默认关闭时全向索敌（零回归）
//   ④ 攻/防模式：扇区 / 射程两档、切换语义、关闭时 toggle 返回 null（负向）
//   ⑤ agl：曲射越掩体（炮管被全高掩体挡住时 rws 停火、agl 照打）
//   ⑥ sam：连续锁定 lockSeconds 才发射、目标切换 / 丢失重新锁定、装填从发射起算
//   ⑦ 池外旧键（mortar / mine_layer / smoke / howitzer）机制照常工作
//   ⑧ 页面与模块接线形状（剥注释后匹配）
//
// 运行：node scripts/test-secondary-pool.js（npm test 已纳入）
// ============================================================================

const U = require('../js/tank_utils.js');
const R = require('../js/tank_rules.js');
global.TAU = U.TAU; global.norm = U.norm; global.rotate = U.rotate; global.angDiff = U.angDiff;
global.segRayIntersect = U.segRayIntersect; global.partCorners = U.partCorners; global.partEdges = U.partEdges;
global.reflectDir = U.reflectDir; global.distToSegment = U.distToSegment; global.gaussian = U.gaussian;
global.RULES = R.RULES;
const G = require('../js/tank_geometry.js');
global.ARMOR = G.ARMOR; global.BOUNCE_ANGLE = G.BOUNCE_ANGLE; global.HEIGHTS = G.HEIGHTS;
global.hullPoly = G.hullPoly; global.turretPoly = G.turretPoly;
global.raycastTank = G.raycastTank; global.bestHitForPref = G.bestHitForPref; global.shellPartHit = G.shellPartHit;
global.aimPartPreference = G.aimPartPreference; global.moduleFromHit = G.moduleFromHit;
global.faceLabel = G.faceLabel; global.superstructureLabel = G.superstructureLabel;
global.gunRoot = G.gunRoot; global.gunTip = G.gunTip;
const M = require('../js/tank_model.js');
global.makeTank = M.makeTank; global.computeStats = M.computeStats; global.moduleMult = M.moduleMult;
global.debuffReloadRate = M.debuffReloadRate; global.setDebuff = M.setDebuff;
const C = require('../js/tank_cover.js');
global.COVER_TIERS = C.COVER_TIERS; global.findCoversOnPath = C.findCoversOnPath; global.getExposure = C.getExposure;
global.coverNormalAt = C.coverNormalAt; global.damageCover = C.damageCover; global.splashCoversAt = C.splashCoversAt;
global.covers = C.covers;
if (!global.entities) global.entities = [];
global.polyCorners = G.polyCorners; global.polyEdges = G.polyEdges;
const P = require('../js/tank_physics.js');
global.resolveHit = P.resolveHit; global.impactGeometry = P.impactGeometry;
global.burstExplosion = function(){}; global.spawnMuzzleFlash = function(){};
global.spawnImpactFx = function(){}; global.spawnDmgText = function(){};
global.spawnSmoke = function(){}; global.playSound = function(){ return true; }; global.pushLog = function(){};
global.isHostile = function(a, b){ return a !== b; };
const smokeCalls = [];
global.spawnSmokeCloud = function(x, y, radius, duration){ smokeCalls.push({ x, y, radius, duration }); };

const W = require('../js/tank_weapons.js');
const F = require('../js/tank_fire.js');
const BIND = require('../js/tank_bindings.js');
const fs = require('fs');
const path = require('path');
const { stripComments } = require('./lib/strip-comments.cjs');
const ROOT = path.join(__dirname, '..');
const readCode = (f) => stripComments(fs.readFileSync(path.join(ROOT, f), 'utf8'));

let fails = 0;
function ok(c, l){ if (c) console.log('✓ ' + l); else { console.error('✗ ' + l); fails++; } }
function section(name){ console.log('\n—— ' + name + ' ——'); }
const near = (a, b, eps) => Math.abs(a - b) <= (eps === undefined ? 1e-6 : eps);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

global.shells = [];
global.impacts = [];
global.bounceFx = [];
global.deployables = [];
C.covers.length = 0;

let seq = 0;
function makePlayer(type, pose){
  const p = M.makeTank(Object.assign({
    id: 'sp_player_' + (++seq), team: 'player', x: 0, y: 0, hullAngle: 0, turretAngle: 0,
    base: { penetration: 100, damage: 20, reload: 2, shellSpeed: 1000, maxHp: 100 }
  }, pose || {}));
  p.ammoKey = 'ap'; p.sigma = 0; p.reloadT = 0; p.secondaryReloadT = 0; p.heatPct = 0; p.heatLockT = 0;
  p.weapons = {
    primary: { type: 'standard', stats: Object.assign({}, W.getWeaponDefaults('primary', 'standard')) },
    secondary: { type: type || 'none', stats: (type && type !== 'none') ? Object.assign({}, W.getWeaponDefaults('secondary', type)) : {} }
  };
  return p;
}
function enemyAt(x, y){
  return M.makeTank({ id: 'sp_enemy_' + (++seq), team: 'enemy', x: x, y: y, hp: 5000 });
}
// 与 tank_entity.nearestEnemyTo 同口径的最近敌对目标（按距离、跳过死亡单位）
function nearest(t){
  let best = null, bd = Infinity;
  for (const e of global.entities) {
    if (!e || e === t || e.hp <= 0 || !global.isHostile(t.team, e.team)) continue;
    const d = Math.hypot(e.x - t.x, e.y - t.y);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}
// 页面 fireCtx（battle / bench 主循环构造的等价物）
function makeCtx(p){
  return {
    player: p, mouseWorld: { x: 400, y: 0 }, shells: global.shells, impacts: global.impacts, bounceFx: global.bounceFx,
    entities: global.entities, covers: C.covers, RULES: global.RULES, COVER_TIERS: C.COVER_TIERS,
    nearestEnemyTo: nearest, isHostile: global.isHostile, gunRoot: G.gunRoot, gunTip: G.gunTip,
    raycastTank: G.raycastTank, aimPartPreference: G.aimPartPreference, bestHitForPref: G.bestHitForPref,
    getPartZRange: G.getPartZRange, getExposure: C.getExposure, findCoversOnPath: C.findCoversOnPath,
    shellPartHit: G.shellPartHit, coverNormalAt: C.coverNormalAt, reflectDir: U.reflectDir, resolveHit: P.resolveHit,
    burstExplosion: global.burstExplosion, spawnMuzzleFlash: global.spawnMuzzleFlash,
    spawnImpactFx: global.spawnImpactFx, spawnDmgText: global.spawnDmgText, playSound: global.playSound,
    pushLog: global.pushLog, damageCover: C.damageCover, splashCoversAt: C.splashCoversAt,
    gaussian: () => 0, debuffReloadRate: M.debuffReloadRate, computeAmmoConfig: null,
    fireTank: F.fireTank, fireActiveSecondary: W.fireActiveSecondary,
    spawnMine: (o) => { const reg = o.registry || global.deployables; if (reg) reg.push(o); return o; },
    deployables: global.deployables
  };
}
// 自动塔场景：玩家在原点、敌人在 angleDeg / dist；副塔角预置对准 ⇒ 首帧即过瞄角闸。
function scenario(type, angleDeg, dist, opts){
  const o = opts || {};
  const a = angleDeg * Math.PI / 180;
  const p = makePlayer(type, o.pose);
  const e = enemyAt(p.x + Math.cos(a) * dist, p.y + Math.sin(a) * dist);
  global.entities = [p, e];
  p.secondaryTurretAngle = a;
  if (o.mode) p.secondaryMode = o.mode;
  global.shells.length = 0;
  const ctx = makeCtx(p);
  if (o.findCoversOnPath) ctx.findCoversOnPath = o.findCoversOnPath;
  let fired = 0, firstAt = -1;
  const frames = o.frames || 1, dt = o.dt || 0.016;
  for (let i = 0; i < frames; i++) {
    if (W.updateSecondaryWeapon(p, dt, ctx)) { fired++; if (firstAt < 0) firstAt = i + 1; if (o.untilFire) break; }
  }
  return { p, e, ctx, fired, firstAt, shells: global.shells.slice() };
}
// 临时打开攻/防开关跑一段，结束后恢复原值（测试不得改写默认值）
function withModes(fn){
  const modes = global.RULES.weapons.secondaryModes;
  const prev = modes.enabled;
  modes.enabled = true;
  try { fn(); } finally { modes.enabled = prev; }
}

// ============================================================================
// ① 型别池
// ============================================================================
section('① 型别池 6 型');
{
  ok(same(W.SECONDARY_TYPE_POOL, ['rws', 'agl', 'sam', 'missile', 'missile_wire', 'rocket']),
    '型别池 = rws / agl / sam / missile / missile_wire / rocket（6 型）');
  const OUT_OF_POOL = ['mortar', 'mine_layer', 'smoke', 'howitzer', 'turret', 'none'];
  ok(OUT_OF_POOL.every(k => W.SECONDARY_TYPE_POOL.indexOf(k) < 0),
    '池外旧键 mortar / mine_layer / smoke / howitzer / turret 均不在池内（负向）');
  ok(same(W.SECONDARY_AUTO_TYPES, ['rws', 'agl', 'sam']), '自动塔三型 = rws / agl / sam');
  ok(W.SECONDARY_LEGACY_TYPES.every(k => W.SECONDARY_TYPE_POOL.indexOf(k) < 0)
    && ['turret', 'mortar', 'mine_layer', 'smoke', 'howitzer'].every(k => W.SECONDARY_LEGACY_TYPES.indexOf(k) >= 0),
    '池外旧键清单与型别池无交集（机制保留、不固化）');
  ok(['rws', 'agl', 'sam', 'turret'].every(W.isSecondaryAutoType)
    && ['missile', 'missile_wire', 'rocket', 'mortar', 'mine_layer', 'smoke', 'howitzer', 'none'].every(k => !W.isSecondaryAutoType(k)),
    'isSecondaryAutoType：自动塔四键为真、手动型与旧键为假（负向）');
  const sec = W.WEAPON_DEFAULTS.secondary;
  ok(W.SECONDARY_TYPE_POOL.every(k => !!sec[k]) && ['turret', 'mortar', 'mine_layer', 'smoke', 'howitzer'].every(k => !!sec[k]),
    '缺省表：池内 6 型与池外旧键的参数都还在（池外机制不删）');
  ok(['rws', 'agl', 'sam'].every(k => global.RULES.weaponTypes.secondary.indexOf(k) >= 0)
    && ['mortar', 'mine_layer', 'smoke', 'howitzer', 'turret'].every(k => global.RULES.weaponTypes.secondary.indexOf(k) >= 0),
    'RULES.weaponTypes.secondary：三型自动塔已登记，旧键仍在（旧数据与卡牌照常通过校验）');
  const cards = readCode('js/tank_cards.js');
  const m = cards.match(/const WEAPON_SECONDARY_TYPES = \[([\s\S]*?)\];/);
  ok(!!m && ['rws', 'agl', 'sam'].every(k => m[1].indexOf(`'${k}'`) < 0),
    'tank_cards.js 的 WEAPON_SECONDARY_TYPES 暂不含 rws / agl / sam（无卡牌可授予，登记即死配置；负向）');
  ok(W.SECONDARY_TYPE_POOL.every(k => global.RULES.weaponTypes.secondary.indexOf(k) >= 0),
    '池内 6 型全部在 RULES.weaponTypes.secondary 内（入库校验不会拒收）');
}

// ============================================================================
// ② 6 型全部可实例化 + 自动塔不响应手动击发
// ============================================================================
section('② 6 型可实例化');
{
  for (const type of W.SECONDARY_AUTO_TYPES) {
    const s = scenario(type, 0, 400, { frames: 30, dt: 0.1 });
    ok(s.fired === 1 && s.shells.length === 1, `${type}：自动开火产生 1 发（第 ${s.firstAt} 帧）`);
  }
  for (const type of ['missile', 'missile_wire', 'rocket']) {
    const p = makePlayer(type);
    const e = enemyAt(400, 0);
    global.entities = [p, e];
    global.shells.length = 0;
    const ctx = makeCtx(p);
    const fired = F.tryFireSecondary(ctx);
    ok(fired === true && global.shells.length === 1, `${type}：手动击发（tryFireSecondary）产生 1 发`);
  }
  // rws / turret：F 与挂载循环都不响应；fireActiveSecondary 按设计委托自动塔循环（见下一条）
  for (const type of ['rws', 'turret']) {
    const p = makePlayer(type);
    global.entities = [p, enemyAt(400, 0)];
    global.shells.length = 0;
    const ctx = makeCtx(p);
    const viaF = F.tryFireSecondary(ctx);
    const viaMount = W.updateSecondaryMount(p, 0.016, ctx);
    ok(viaF === false && viaMount === false && global.shells.length === 0,
      `${type}：F 手动击发与挂载循环都不响应（负向）`);
  }
  // agl / sam：只在帧循环里自主开火，三路手动入口全不响应
  for (const type of ['agl', 'sam']) {
    const p = makePlayer(type);
    global.entities = [p, enemyAt(400, 0)];
    p.secondaryTurretAngle = 0;
    global.shells.length = 0;
    const ctx = makeCtx(p);
    const viaF = F.tryFireSecondary(ctx);
    const viaMount = W.updateSecondaryMount(p, 0.016, ctx);
    const viaActive = W.fireActiveSecondary(p, ctx, { x: 400, y: 0 });
    ok(viaF === false && viaMount === false && viaActive === false && global.shells.length === 0,
      `${type}：手动击发 / 挂载循环 / fireActiveSecondary 三路都不响应（负向）`);
  }
  // fireActiveSecondary 的旧键 turret / rws 分支仍委托给自动塔循环
  const p = makePlayer('rws');
  global.entities = [p, enemyAt(400, 0)];
  p.secondaryTurretAngle = 0;
  global.shells.length = 0;
  ok(W.fireActiveSecondary(p, makeCtx(p), { x: 400, y: 0 }) === true && global.shells.length === 1,
    'fireActiveSecondary(rws) 委托自动塔循环（与旧键 turret 同一分支）');
}

// ============================================================================
// ③ rws ≡ 旧键 turret；开关默认关闭 = 零回归
// ============================================================================
section('③ rws 与旧键 turret 同参同分支 / 默认零回归');
{
  ok(same(W.WEAPON_DEFAULTS.secondary.rws, W.WEAPON_DEFAULTS.secondary.turret),
    'WEAPON_DEFAULTS：rws 与 turret 参数逐字段相同');
  const KEYS = ['x', 'y', 'fx', 'fy', 'dx', 'dy', 'speed', 'pen', 'dmg', 'ammoKey', 'hitPref', 'canBounce', 'bounced', 'fromSecondaryTurret'];
  const a = scenario('rws', 37, 420).shells[0];
  const b = scenario('turret', 37, 420).shells[0];
  ok(!!a && !!b && KEYS.every(k => Object.is(a[k], b[k])), '同场景下 rws 与 turret 产生的弹体逐字段相同');
  ok(a && a.ammoKey === 'ap' && a.dmg === 10, 'rws 固定 AP、伤害 = 主炮 base 20 × 0.5（不受卡牌影响）');
  ok(global.RULES.weapons.secondaryModes.enabled === false, 'RULES.weapons.secondaryModes.enabled 默认 false（零回归）');
  const behind = scenario('rws', 180, 700);
  const far = scenario('rws', 180, 900);
  ok(behind.fired === 1 && far.fired === 0,
    '开关关闭：车尾方向 700 照打（无扇区）、900 不打（射程 800）——与改动前一致');
}

// ============================================================================
// ④ 攻/防模式
// ============================================================================
section('④ 攻/防模式（扇区 + 射程两档）');
{
  ok(W.secondaryModeOf({}) === 'attack' && W.secondaryModeOf({ secondaryMode: 'defense' }) === 'defense'
    && W.secondaryModeOf({ secondaryMode: 'attack' }) === 'attack', 'secondaryModeOf：缺省 = 攻击');

  // 开关关闭：toggle 不写状态
  const off = makePlayer('rws');
  ok(W.toggleSecondaryMode(off) === null && !('secondaryMode' in off), '开关关闭：toggleSecondaryMode 返回 null 且不写状态（负向）');
  const manual = makePlayer('missile');
  ok(W.toggleSecondaryMode(manual) === null && !('secondaryMode' in manual), '手动型：toggleSecondaryMode 返回 null（负向）');

  withModes(() => {
    // 攻击模式：车体前向 120° 扇区、射程 ×1.0
    const A = [
      [0, 400, 1], [59, 400, 1], [61, 400, 0], [180, 400, 0], [-59, 400, 1], [-61, 400, 0],
      [0, 790, 1], [0, 810, 0]
    ];
    for (const [ang, dist, expect] of A) {
      const s = scenario('rws', ang, dist);
      ok(s.fired === expect, `攻击模式：${ang}° / ${dist}px ⇒ ${expect ? '开火' : '不开火'}（实际 ${s.fired}）`);
    }
    // 防御模式：车尾方向 180° 扇区、射程 ×0.85
    const D = [
      [180, 400, 1], [91, 400, 1], [89, 400, 0], [269, 400, 1], [271, 400, 0], [0, 400, 0],
      [180, 670, 1], [180, 690, 0]
    ];
    for (const [ang, dist, expect] of D) {
      const s = scenario('rws', ang, dist, { mode: 'defense' });
      ok(s.fired === expect, `防御模式：${ang}° / ${dist}px ⇒ ${expect ? '开火' : '不开火'}（实际 ${s.fired}）`);
    }
    // 扇区以车体朝向为基准（车体转 90° 后前向 = 世界 +Y）
    const side = scenario('rws', 90, 400, { pose: { hullAngle: Math.PI / 2 } });
    const rear = scenario('rws', 270, 400, { pose: { hullAngle: Math.PI / 2 } });
    ok(side.fired === 1 && rear.fired === 0, '攻击模式：扇区随车体朝向（hullAngle=90° 时 90° 开火、270° 不开火）');
    const sideDef = scenario('rws', 270, 400, { pose: { hullAngle: Math.PI / 2 }, mode: 'defense' });
    ok(sideDef.fired === 1, '防御模式：扇区中心 = 车尾（hullAngle=90° 时 270° 开火）');

    // 三型自动塔共用模式
    ok(scenario('agl', 180, 400).fired === 0 && scenario('agl', 0, 400).fired === 1, 'agl 同样受攻击扇区约束');
    ok(scenario('sam', 180, 400, { frames: 30, dt: 0.1 }).fired === 0
      && scenario('sam', 0, 400, { frames: 30, dt: 0.1 }).fired === 1, 'sam 同样受攻击扇区约束');

    // 切换语义
    const p = makePlayer('rws');
    p._secondaryIdleBase = 1.23;
    ok(W.toggleSecondaryMode(p) === 'defense' && p.secondaryMode === 'defense' && !('_secondaryIdleBase' in p),
      'toggle：攻击 → 防御，并清掉待机基准角（按新扇区中心重取）');
    ok(W.toggleSecondaryMode(p) === 'attack' && p.secondaryMode === 'attack', 'toggle：防御 → 攻击');

    // 待机基准角 = 扇区中心
    const idleA = makePlayer('rws', { hullAngle: 0.5 });
    global.entities = [idleA];
    global.shells.length = 0;
    W.updateSecondaryWeapon(idleA, 0.016, makeCtx(idleA));
    const idleD = makePlayer('rws', { hullAngle: 0.5 });
    idleD.secondaryMode = 'defense';
    global.entities = [idleD];
    W.updateSecondaryWeapon(idleD, 0.016, makeCtx(idleD));
    ok(near(idleA._secondaryIdleBase, 0.5) && near(idleD._secondaryIdleBase, 0.5 + Math.PI),
      '待机摆动中心：攻击 = 车体朝向、防御 = 车尾方向');
  });
  ok(global.RULES.weapons.secondaryModes.enabled === false, '测试后开关已恢复默认 false');
}

// ============================================================================
// ⑤ agl：曲射越掩体
// ============================================================================
section('⑤ agl 自动榴弹枪塔');
{
  const s = scenario('agl', 0, 400);
  const sh = s.shells[0];
  const cfg = W.getWeaponDefaults('secondary', 'agl');
  ok(s.fired === 1 && !!sh && sh.isArc === true && sh.ignoreCover === true && sh.canBounce === false,
    'agl 弹体：曲射（isArc）+ 越掩体（ignoreCover）+ 不跳弹');
  ok(!!sh && sh.ammoKey === 'hesh' && sh.ammo.ignoreCover === true && sh.splashRadius === cfg.aoe,
    `agl 弹种：HESH 机制、溅射半径 = aoe ${cfg.aoe}`);
  const muzzleDist = sh ? Math.hypot(s.e.x - sh.x, s.e.y - sh.y) : -1;
  ok(!!sh && near(sh.targetX, s.e.x, 1e-6) && near(sh.targetY, s.e.y, 1e-6) && near(sh.totalDist, muzzleDist, 1e-6),
    `agl 落点 = 目标位置（散布 0 时；炮口到目标 ${muzzleDist.toFixed(1)}px）`);
  ok(near(s.p.secondaryReloadT, cfg.reload, 1e-9), `agl 装填从发射起算 = ${cfg.reload}s`);
  ok(scenario('agl', 0, cfg.range + 60).fired === 0, `agl 射程外（${cfg.range + 60}px）不开火（负向）`);

  // 炮管被全高掩体挡住：rws 停火并计装填，agl 曲射照打
  const blocked = () => [{ cover: { tier: 'full' } }];
  const r = scenario('rws', 0, 400, { findCoversOnPath: blocked });
  const g = scenario('agl', 0, 400, { findCoversOnPath: blocked });
  ok(r.fired === 0 && r.p.secondaryReloadT > 0, '炮管被全高掩体挡住：rws 停火并计装填');
  ok(g.fired === 1, '同一掩体下 agl 曲射照打（越掩体是这一型的卖点）');
}

// ============================================================================
// ⑥ sam：锁定式
// ============================================================================
section('⑥ sam 自动导弹塔');
{
  const cfg = W.getWeaponDefaults('secondary', 'sam');
  const s = scenario('sam', 0, 400, { frames: 30, dt: 0.1, untilFire: true });
  const sh = s.shells[0];
  ok(s.fired === 1 && s.firstAt >= 12 && s.firstAt <= 13,
    `sam 连续锁定 ${cfg.lockSeconds}s 后才发射（第 ${s.firstAt} 帧，帧长 0.1s）`);
  ok(!!sh && sh.guided === true && sh.mode === 'lock' && sh.target === s.e, 'sam 弹体：制导 + 锁定模式 + 目标 = 敌实体');
  ok(!!sh && sh.missileKind === undefined && s.p._missileInFlight === undefined,
    'sam 不写 missileKind / _missileInFlight（不依赖页面层「导弹弹体死亡」清理段）');
  ok(near(s.p.secondaryReloadT, cfg.reload, 1e-9), `sam 装填从发射起算 = ${cfg.reload}s`);
  ok(scenario('sam', 0, cfg.range + 60, { frames: 30, dt: 0.1 }).fired === 0, `sam 射程外（${cfg.range + 60}px）不开火（负向）`);

  // 目标切换 ⇒ 重新锁定
  const p = makePlayer('sam');
  const a = enemyAt(400, 0), b = enemyAt(300, 0);
  global.entities = [p, a];
  p.secondaryTurretAngle = 0;
  global.shells.length = 0;
  const ctx = makeCtx(p);
  for (let i = 0; i < 5; i++) W.updateSecondaryWeapon(p, 0.1, ctx);
  ok(p._samLock && p._samLock.target === a && near(p._samLock.t, 0.5, 1e-9), '锁定累计中（0.5s / 1.2s）');
  global.entities.push(b);                    // 更近的目标出现 ⇒ 索敌切换
  let firedAt = -1;
  for (let i = 0; i < 30; i++) {
    if (W.updateSecondaryWeapon(p, 0.1, ctx)) { firedAt = i + 1; break; }
  }
  ok(firedAt >= 12 && firedAt <= 13 && global.shells.length === 1 && global.shells[0].target === b,
    `目标切换后重新锁定满 ${cfg.lockSeconds}s 才发射（第 ${firedAt} 帧，目标 = 新目标）`);

  // 目标丢失 ⇒ 锁定清空
  const q = makePlayer('sam');
  global.entities = [q, enemyAt(400, 0)];
  q.secondaryTurretAngle = 0;
  const qctx = makeCtx(q);
  for (let i = 0; i < 5; i++) W.updateSecondaryWeapon(q, 0.1, qctx);
  global.entities.length = 1;                 // 只剩玩家
  W.updateSecondaryWeapon(q, 0.1, qctx);
  ok(q._samLock === null && global.shells.length === 1, '目标丢失：锁定清空、不发射');
}

// ============================================================================
// ⑦ 池外旧键机制照常
// ============================================================================
section('⑦ 池外旧键照常工作');
{
  const run = (type) => {
    const p = makePlayer(type);
    global.entities = [p, enemyAt(400, 0)];
    global.shells.length = 0; global.deployables.length = 0; smokeCalls.length = 0;
    const ctx = makeCtx(p);
    const r = F.tryFireSecondary(ctx);
    return { p, r, shells: global.shells.length, mines: global.deployables.length, clouds: smokeCalls.length };
  };
  const mortar = run('mortar');
  ok(mortar.r === true && mortar.shells === 1, 'mortar：手动击发 1 发曲射弹');
  const mine = run('mine_layer');
  ok(mine.r === true && mine.mines === 1 && mine.shells === 0, 'mine_layer：布雷 1 颗（deployables 入注册表）');
  const smoke = run('smoke');
  ok(smoke.r === true && smoke.clouds === W.getWeaponDefaults('secondary', 'smoke').cloudCount && smoke.shells === 0,
    `smoke：抛射 ${smoke.clouds} 团烟幕（槽位旧键机制保留；④-3 起烟幕改全车标配，槽位型不再有卡牌可授予）`);
  const how = run('howitzer');
  ok(typeof how.r === 'boolean' && how.shells === 0 && W.isHowitzerMode(how.p) === how.r,
    'howitzer：F 只切曲射/直射模式、不发射');
}

// ============================================================================
// ⑧ 页面与模块接线形状（剥注释后匹配）
// ============================================================================
section('⑧ 页面与模块接线形状');
{
  const battle = readCode('tank_battle.html');
  ok(/function isAutoSecondaryType\(/.test(battle) && /function toggleSecondaryModeF\(/.test(battle)
    && /typeof toggleSecondaryMode === 'function'/.test(battle) && /tgl\(player\)/.test(battle),
    'battle：isAutoSecondaryType / toggleSecondaryModeF 存在并调用共享 toggleSecondaryMode');
  ok(/function secondaryInteract\(\)/.test(battle)
    && /if\(isAutoSecondaryType\(sec\.type\)\)\{ toggleSecondaryModeF\(\); return; \}/.test(battle),
    'battle：副武器主交互（右键 / F 同一入口）里自动塔只切模式');
  ok(/if\(!isSecondaryInteractKey\(e\)\) return;[\s\S]{0,120}secondaryInteract\(\);/.test(battle),
    'battle：F 的原生 keydown 边沿调 secondaryInteract（不逐帧轮询）');
  ok(/canvas\.addEventListener\('mousedown', e => \{[\s\S]{0,260}if\(e\.button !== 2\) return;[\s\S]{0,200}secondaryInteract\(\);/.test(battle),
    'battle：鼠标右键调同一入口 secondaryInteract');
  ok(!/aimMode/.test(battle) && !/_aimZoomed/.test(battle), 'battle：右键开镜已退役（负向）');
  ok(!/isDown\('fireSecondary'\)/.test(battle), 'battle：主循环不再帧轮询 F（负向）');
  ok(/if\(isAutoSecondaryType\(secW\.type\)\)\{\s*if\(typeof updateSecondaryWeapon === 'function'\) updateSecondaryWeapon\(player, dt, fireCtx\);/.test(battle),
    'battle：主循环按自动塔四键驱动 updateSecondaryWeapon');
  ok(!/if\(secW\.type === 'turret'\)/.test(battle), 'battle：主循环不再只认旧键 turret（负向）');
  ok(['rws', 'agl', 'sam'].every(k => new RegExp(`${k}:\\s*'`).test(battle)), 'battle：HUD 文案表含 rws / agl / sam');

  const bench = readCode('tank_bench.html');
  ok(/function isBenchAutoSecondary\(/.test(bench) && /function benchToggleSecondaryModeF\(/.test(bench)
    && /typeof toggleSecondaryMode === 'function'/.test(bench) && /tgl\(player\)/.test(bench),
    'bench：isBenchAutoSecondary / benchToggleSecondaryModeF 存在并调用共享 toggleSecondaryMode');
  ok(/if\(isBenchAutoSecondary\(sec\.type\)\)\{\s*benchToggleSecondaryModeF\(\);/.test(bench),
    'bench：副武器主交互里自动塔只切模式');
  ok(/function benchSecondaryInteract\(\)/.test(bench)
    && /canvas\.addEventListener\('mousedown', e=>\{ if\(e\.button===2\)\{ e\.preventDefault\(\); benchSecondaryInteract\(\); \} \}\);/.test(bench),
    'bench：鼠标右键调同一入口 benchSecondaryInteract');
  ok(!/isDown\('fireSecondary'\)/.test(bench), 'bench：主循环不再帧轮询 F（负向）');
  ok(/if\(isBenchAutoSecondary\(secW\.type\)\)\{\s*if\(typeof updateSecondaryWeapon === 'function'\) updateSecondaryWeapon\(player, dt, fireCtx\);/.test(bench),
    'bench：主循环按自动塔四键驱动 updateSecondaryWeapon');
  ok(!/if\(secW\.type === 'turret'\)/.test(bench), 'bench：主循环不再只认旧键 turret（负向）');

  const draw = readCode('js/tank_battledraw.js');
  const pose = draw.match(/function secondaryTurretPose\([\s\S]*?\n\}/);
  ok(!!pose && ['rws', 'agl', 'sam'].every(k => pose[0].indexOf(`'${k}'`) >= 0),
    'tank_battledraw.secondaryTurretPose：自动塔四键都出位姿（弹道起点与绘制同源）');

  const hud = readCode('js/tank_hud_panel.js');
  ok(['rws', 'agl', 'sam'].every(k => new RegExp(`${k}:\\s*'`).test(hud)), 'tank_hud_panel：标签 / 图标表含 rws / agl / sam');

  const t3d = readCode('tank_3d.html');
  ok(/canvas\.addEventListener\('contextmenu', e => \{ e\.preventDefault\(\); return false; \}\);/.test(t3d)
    && /if\(e\.button === 2\)\{ e\.preventDefault\(\); secondaryInteract3d\(\); \}/.test(t3d)
    && /TANK_BINDINGS_KEY_BINDINGS\.secondaryInteract/.test(t3d),
    '3D：右键菜单被拦截，右键与 F 走同一入口 secondaryInteract3d');
  ok(BIND.KEY_BINDINGS.secondaryInteract.join() === 'f,mouse2' && BIND.KEY_BINDINGS.fireSecondary === undefined,
    '键位表：secondaryInteract = 右键 + F 双键值，旧 fireSecondary 已退役（负向）');

  const fire = readCode('js/tank_fire.js');
  ok(/isSecondaryAutoType/.test(fire), 'tank_fire.tryFireSecondary：按 isSecondaryAutoType 拒收自动塔');
}

console.log(`\n${fails === 0 ? 'ALL PASS' : 'FAILED: ' + fails}`);
process.exit(fails === 0 ? 0 : 1);
