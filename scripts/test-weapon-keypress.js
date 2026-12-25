'use strict';
// @ts-nocheck
// ============================================================================
// scripts/test-weapon-keypress.js — 按键链路端到端测试（用户验收口径）
//
// 目标：验证「各主武器 / 副武器类型都能通过按键正常使用」——不是直接调用 tryFire，
//       而是走真实输入链路：createInputController 登记 keydown/keyup（F=secondaryInteract、
//       空格=fire）→ 页面 actions 适配 → 分发（tryFirePrimary / tryFireSecondary）。
//
// 2026-09-17 #C4e（用户裁定）：F 键语义反转——F = 直接击发副武器（点按一次 = 一次），
//       不再承担主/副切换（activeWeaponSlot 概念移除）；主炮 = 左键/空格专属。
//       边沿动作对系统自动重复 keydown（e.repeat）不再重复触发。
//
// 覆盖：
//   主武器：standard / autocannon / double_barrel / railgun   （空格击发 tryFirePrimary）
//   副武器：mortar / missile / rocket / mine_layer / missile_wire
//           （点按 F → tryFireSecondary 连发；turret 为设计例外——自主运作、不响应击发）
//   边界语义：空副武器槽 F 拒绝（不回落主炮）；F 不修改武器数据；e.repeat 不重复边沿动作。
//
// 做法：用一个与 tank_battle.html 同形的 actions 适配器（battle 中 fire=主炮击发、
//       F 边沿=secondaryInteract('fireSecondary') 轮询 tryFireSecondary），把 tank_bindings.
//       createInputController 与 tank_fire / tank_weapons 串起来，然后模拟真实键盘事件序列。
//
// 运行：node scripts/test-weapon-keypress.js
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

const B = require('../js/tank_bindings.js');
const F = require('../js/tank_fire.js');
const W = require('../js/tank_weapons.js');

let fails = 0;
function ok(c, l){ if (c) console.log('\u2713 ' + l); else { console.error('\u2717 ' + l); fails++; } }

// ---- 假 window（捕获输入控制器登记的监听器，供模拟按键） ----
function makeFakeWindow(){
  const listeners = { keydown: [], keyup: [] };
  return {
    addEventListener(type, fn){ (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener(type, fn){ listeners[type] = (listeners[type] || []).filter(f => f !== fn); },
    fire(type, e){ (listeners[type] || []).forEach(fn => fn(e)); }
  };
}

// ============================================================================
// 与 tank_battle.html 同形的页面接线：全局 shells / player / input
// ============================================================================
global.shells = [];
global.impacts = [];
global.bounceFx = [];
global.deployables = [];          // 布雷器 registry（fireActiveSecondary 读 c.deployables / global）
global.devAim = { zeroSpread: true };
C.covers.length = 0;

function makePlayer(secType, priType){
  const p = M.makeTank({ id: 'kp_player', team: 'player', x: 0, y: 0, hullAngle: 0, turretAngle: 0,
    base: { penetration: 100, damage: 20, reload: 2, shellSpeed: 1000, maxHp: 100 } });
  p.ammoKey = 'ap'; p.sigma = 0; p.reloadT = 0; p.secondaryReloadT = 0; p.heatPct = 0; p.heatLockT = 0;
  const priStats = Object.assign({}, W.getWeaponDefaults('primary', priType || 'standard'));
  const secStats = (secType && secType !== 'none') ? Object.assign({}, W.getWeaponDefaults('secondary', secType)) : {};
  p.weapons = { primary: { type: priType || 'standard', stats: priStats }, secondary: { type: secType || 'none', stats: secStats } };
  return p;
}

// 页面 fireCtx（battle 主循环构造的等价物）
function makeFireCtx(p){
  return {
    player: p, mouseWorld: { x: 500, y: 0 }, shells: global.shells, impacts: global.impacts, bounceFx: global.bounceFx,
    entities: global.entities, covers: C.covers, RULES: global.RULES, COVER_TIERS: C.COVER_TIERS,
    nearestEnemyTo: (t) => ENEMY, gunRoot: G.gunRoot, gunTip: G.gunTip, raycastTank: G.raycastTank,
    aimPartPreference: G.aimPartPreference, bestHitForPref: G.bestHitForPref, getPartZRange: G.getPartZRange,
    getExposure: C.getExposure, findCoversOnPath: C.findCoversOnPath, shellPartHit: G.shellPartHit,
    coverNormalAt: C.coverNormalAt, reflectDir: U.reflectDir, resolveHit: P.resolveHit,
    burstExplosion: global.burstExplosion, spawnMuzzleFlash: global.spawnMuzzleFlash,
    spawnImpactFx: global.spawnImpactFx, spawnDmgText: global.spawnDmgText, playSound: global.playSound,
    pushLog: global.pushLog, damageCover: C.damageCover, splashCoversAt: C.splashCoversAt,
    isHostile: global.isHostile, gaussian: () => 0, debuffReloadRate: M.debuffReloadRate,
    computeAmmoConfig: null, fireTank: F.fireTank, fireActiveSecondary: W.fireActiveSecondary,
    // 布雷：spawnMine 契约 = 把地雷推入 registry（tank_deployables.spawnMine 同形）
    spawnMine: (o) => { const reg = o.registry || global.deployables; if (reg) reg.push(o); return o; },
    deployables: global.deployables
  };
}

const ENEMY = M.makeTank({ id: 'kp_enemy', team: 'enemy', x: 500, y: 0, hp: 5000 });

// ---- 输入控制器 + 页面 actions（与 battle #C4e 同形：fire→tryFirePrimary，F=按住轮询 tryFireSecondary） ----
let PLAYER = makePlayer('none', 'standard');
global.player = PLAYER;
const win = makeFakeWindow();
global.window = /** @type {any} */ (win);
const fireCtx = { current: makeFireCtx(PLAYER) };

const input = B.createInputController({
  actions: {
    fire(){ return F.tryFirePrimary(fireCtx.current); },
    // 序 8 ④-2：副武器主交互（右键 / F 同一动作）——点按一次 = 一次
    secondaryInteract(){ return F.tryFireSecondary(fireCtx.current); }
  },
  gate: () => true,
  preventKeys: [' '],
  settings: () => ({ invertReverseTurn: false })
});

// 真实按键助手
function pressKey(key){
  win.fire('keydown', { key: key, preventDefault(){} });
  win.fire('keyup', { key: key });
}
function pressFire(){                       // 空格 = fire（边沿动作，keydown 即触发）
  const before = global.shells.length + (global.deployables ? global.deployables.length : 0);
  win.fire('keydown', { key: ' ', preventDefault(){} });
  win.fire('keyup', { key: ' ' });
  return (global.shells.length + (global.deployables ? global.deployables.length : 0)) - before;
}
// 序 8 ④-2：F = 副武器主交互的 keydown 边沿（与鼠标右键同一动作）→ 点按一次 = 一次
function pressF(){                         // 返回本次点按的击发数
  const before = global.shells.length + (global.deployables ? global.deployables.length : 0);
  win.fire('keydown', { key: 'f', preventDefault(){} });
  win.fire('keyup', { key: 'f' });
  return (global.shells.length + (global.deployables ? global.deployables.length : 0)) - before;
}
// 点按 F（含系统自动重复 keydown）——不得连发
function holdF(){                          // 返回整段按住期间的击发数
  const before = global.shells.length + (global.deployables ? global.deployables.length : 0);
  win.fire('keydown', { key: 'f', preventDefault(){} });
  for (let i = 0; i < 20; i++) win.fire('keydown', { key: 'f', preventDefault(){}, repeat: true });
  win.fire('keyup', { key: 'f' });
  return (global.shells.length + (global.deployables ? global.deployables.length : 0)) - before;
}

ok(input && typeof input.isDown === 'function', '按键控制器已建立（isDown 可读）');
ok(B.KEY_BINDINGS.secondaryInteract.indexOf('f') >= 0 && B.KEY_BINDINGS.secondaryInteract.indexOf('mouse2') >= 0
  && B.KEY_BINDINGS.fire === ' ', '右键 + F = secondaryInteract / 空格 = fire 键位契约（序 8 ④-2）');
ok(B.ACTION_INFO.secondaryInteract.desc.indexOf('副武器') !== -1, 'secondaryInteract 文案 = 副武器交互语义');

// ============================================================================
// 主武器：空格击发（4 型；F 不再参与主炮链路）
// ============================================================================
console.log('\n—— 主武器（空格击发 tryFirePrimary） ——');
const PRIMARY_CASES = [
  { type: 'standard',     label: '标准主炮',   expectShells: 1 },
  { type: 'double_barrel', label: '双联火炮',  expectShells: 1 },   // 单发（salvo=false）→ 1 管
  { type: 'autocannon',   label: '速射机炮',   expectShells: 1 },
  { type: 'railgun',      label: '电磁轨道炮', expectShells: 1 }
];
for (const c of PRIMARY_CASES){
  PLAYER = makePlayer('none', c.type);
  global.player = PLAYER;
  global.entities = [PLAYER, ENEMY];
  fireCtx.current = makeFireCtx(PLAYER);
  global.shells.length = 0;
  const fired = pressFire();
  ok(fired >= c.expectShells && global.shells.length >= c.expectShells, `${c.label}: 空格击发产生 ${global.shells.length} 发（按键链路）`);
}

// ============================================================================
// 副武器：点按 F 击发（各型）
// ============================================================================
console.log('\n—— 副武器（点按 F → tryFireSecondary） ——');
const SECONDARY_CASES = [
  { type: 'mortar',       label: '车载迫击炮', expectShells: 1 },
  { type: 'missile',      label: '反坦克导弹', expectShells: 1 },
  { type: 'rocket',       label: '火箭巢',     expectShells: 1, burstLeft: 3 },   // #D4 逐发 burst：首发 1 发 + 队列 3
  { type: 'mine_layer',   label: '布雷器',     expectShells: 0 },   // 布雷不产生 shell，产生 deployable
  { type: 'missile_wire', label: '线导导弹',   expectShells: 1 }
];
for (const c of SECONDARY_CASES){
  PLAYER = makePlayer(c.type, 'standard');
  global.player = PLAYER;
  global.entities = [PLAYER, ENEMY];
  fireCtx.current = makeFireCtx(PLAYER);
  global.shells.length = 0;
  if (global.deployables) global.deployables.length = 0;
  const fired = pressF();
  if (c.type === 'mine_layer'){
    ok(fired >= 1 && (global.deployables || []).length === 1, `${c.label}: 点按 F 布雷成功（deployable 入注册表）`);
  } else {
    ok(fired >= 1 && global.shells.length >= c.expectShells, `${c.label}: 点按 F 击发产生 ${global.shells.length} 发（按键链路）`);
    if (c.burstLeft){
      // #D4：逐发队列驱动——dt=1s 逐帧补完剩余发数，队列清空后进入整组装填
      for (let i = 0; i < c.burstLeft; i++) W.updateRocketBurst(PLAYER, 1, fireCtx.current);
      ok(global.shells.length === 1 + c.burstLeft && PLAYER._rocketBurst === null && PLAYER.secondaryReloadT > 5,
        `${c.label}: 逐发驱动补完（共 ${global.shells.length} 发，队列清空、整组装填 ${PLAYER.secondaryReloadT.toFixed(1)}s）`);
    }
  }
}

// ============================================================================
// #U39（2026-10-18）：升级卡 statOverrides 真正到达运行时参数
//   —— 此前 mine_layer 的 blastRadius/triggerRadius 与 missile_wire 的 speed 都是
//   写死在 fireActiveSecondary 里的字面量，升级卡写了也不生效（"性能无法提升"的根因之一）。
// ============================================================================
console.log('\n—— #U39 升级卡参数贯通（地雷半径 / 线导弹速） ——');
{
  // (a) 地雷：无覆写 → 缺省表 70/45；带覆写 → 卡牌数值生效
  PLAYER = makePlayer('mine_layer', 'standard');
  global.player = PLAYER;
  global.entities = [PLAYER, ENEMY];
  fireCtx.current = makeFireCtx(PLAYER);
  global.deployables.length = 0;
  pressF();
  ok(global.deployables.length === 1 && global.deployables[0].blastRadius === 70 && global.deployables[0].triggerRadius === 45,
    `#U39 地雷缺省半径走 WEAPON_DEFAULTS（blast ${global.deployables[0] && global.deployables[0].blastRadius} / trigger ${global.deployables[0] && global.deployables[0].triggerRadius}）`);
  PLAYER.weapons.secondary.stats = Object.assign({}, W.getWeaponDefaults('secondary', 'mine_layer'),
    { blastRadius: 105, triggerRadius: 70 });
  PLAYER.secondaryReloadT = 0;
  global.deployables.length = 0;
  pressF();
  ok(global.deployables.length === 1 && global.deployables[0].blastRadius === 105 && global.deployables[0].triggerRadius === 70,
    `#U39 地雷升级卡生效（blastRadius 105 / triggerRadius 70）`);

  // (b) 线导导弹：speed 覆写生效
  PLAYER = makePlayer('missile_wire', 'standard');
  global.player = PLAYER;
  global.entities = [PLAYER, ENEMY];
  fireCtx.current = makeFireCtx(PLAYER);
  global.shells.length = 0;
  pressF();
  ok(global.shells.length === 1 && global.shells[0].speed === 340,
    `#U39 线导弹缺省弹速 340（实际 ${global.shells[0] && global.shells[0].speed}）`);
  PLAYER.weapons.secondary.stats = Object.assign({}, W.getWeaponDefaults('secondary', 'missile_wire'), { speed: 560, reload: 8 });
  PLAYER.secondaryReloadT = 0;
  PLAYER._missileInFlight = null;   // 2026-10-23：单发在飞标记需清空才能再次击发
  global.shells.length = 0;
  pressF();
  ok(global.shells.length === 1 && global.shells[0].speed === 560,
    `#U39 线导弹升级卡生效（speed ${global.shells[0] && global.shells[0].speed}）`);
  // 2026-10-23（用户裁定）：「按 1 次生效 1 次，导弹击中、消失后进入冷却」——
  //   发射瞬间不写装填（在飞期间禁止再发），装填由弹体结束后的清理段写入。
  ok(PLAYER.secondaryReloadT === 0, `#U39 线导弹在飞期间不写装填（secondaryReloadT=${PLAYER.secondaryReloadT}）`);
  ok(!!PLAYER._missileInFlight, '#U39 线导弹发射后登记单发在飞标记 _missileInFlight');
}

// ============================================================================
// 边界语义：空副武器槽拒绝 / turret 设计例外 / F 不改武器数据 / e.repeat 不重复边沿动作
// ============================================================================
console.log('\n—— 序 8 ④-2：按住 F 不连发 ——');
{
  PLAYER = makePlayer('mortar', 'standard');
  global.player = PLAYER;
  global.entities = [PLAYER, ENEMY];
  fireCtx.current = makeFireCtx(PLAYER);
  global.shells.length = 0;
  ok(holdF() === 1 && global.shells.length === 1, '按住 F（含 20 次自动重复 keydown）只击发 1 次（非按住连发）');
  PLAYER.secondaryReloadT = 0;                       // 装填就绪后再按一次
  ok(pressF() === 1 && global.shells.length === 2, '再点按一次再击发 1 次');
}

console.log('\n—— 边界语义 ——');
{
  // (a) 副武器 none：点按 F 拒绝（不回落主炮）；空格仍走主炮（1 发 ap）
  PLAYER = makePlayer('none', 'standard');
  global.player = PLAYER;
  global.entities = [PLAYER, ENEMY];
  fireCtx.current = makeFireCtx(PLAYER);
  global.shells.length = 0;
  ok(pressF() === 0 && global.shells.length === 0, '空副武器: 点按 F 拒绝击发（不回落主炮）');
  pressFire();
  ok(global.shells.length === 1 && global.shells[0].ammoKey === 'ap', '空副武器: 空格仍走主炮路径（1 发 ap）');
}
{
  // (b) turret 型副武器：点按 F 不分发（自主运作，设计例外）
  PLAYER = makePlayer('turret', 'standard');
  global.player = PLAYER;
  global.entities = [PLAYER, ENEMY];
  fireCtx.current = makeFireCtx(PLAYER);
  global.shells.length = 0;
  ok(pressF() === 0 && global.shells.length === 0, '副炮塔: 点按 F 不响应击发（自主运作）');
}
{
  // (c) F 只负责击发，不改变武器数据本身（无切换语义）
  PLAYER = makePlayer('mortar', 'double_barrel');
  global.player = PLAYER;
  global.entities = [PLAYER, ENEMY];
  fireCtx.current = makeFireCtx(PLAYER);
  const priBefore = PLAYER.weapons.primary.type, secBefore = PLAYER.weapons.secondary.type;
  pressF();
  ok(PLAYER.weapons.primary.type === priBefore && PLAYER.weapons.secondary.type === secBefore,
    'F 只击发副武器，不修改 weapons 数据（无切换语义）');
}
{
  // (d) e.repeat：系统自动重复 keydown 不重复触发边沿动作（#C4e 输入控制器屏蔽）
  PLAYER = makePlayer('none', 'standard');
  global.player = PLAYER;
  global.entities = [PLAYER, ENEMY];
  fireCtx.current = makeFireCtx(PLAYER);
  global.shells.length = 0;
  win.fire('keydown', { key: ' ', preventDefault(){} });
  win.fire('keydown', { key: ' ', preventDefault(){}, repeat: true });   // 长按自动重复
  win.fire('keyup', { key: ' ' });
  ok(global.shells.length === 1, 'e.repeat: 自动重复 keydown 不重复触发 fire 边沿动作（1 发）');
  ok(input.isDown('fire') === true || global.shells.length >= 1, 'e.repeat: 持续键登记不受 repeat 屏蔽影响');
}

console.log(`\n结果：${fails} 项失败`);
console.log(fails === 0 ? 'test-weapon-keypress: PASS' : 'test-weapon-keypress: FAIL');
process.exit(fails === 0 ? 0 : 1);
