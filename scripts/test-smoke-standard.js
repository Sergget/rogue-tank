'use strict';
// @ts-nocheck
// ============================================================================
// scripts/test-smoke-standard.js — 序 8 第四批 ④-3「smoke 全车标配（G 键，不占副武器槽）」（§4.229）
//
// 覆盖：
//   ① 键位：G = smoke；bench 炮击测试入口让到 H；说明行
//   ② 共享入口 fireSmokeStandard：朝炮塔前方抛射烟墙 / 独立装填 / 开关关闭 / 死亡
//   ③ 不占副武器槽：secondary 保持原样；与槽位旧键 smoke 互不干扰（两套独立装填）
//   ④ 装填计时 updateSmokeStandard 逐帧递减
//   ⑤ 卡牌下架：三张烟幕卡不存在；卡牌白名单不含 smoke；RULES.weaponTypes 仍接受旧数据
//   ⑥ 页面接线形状（剥注释后匹配）
//
// 运行：node scripts/test-smoke-standard.js（npm test 已纳入）
// ============================================================================

const U = require('../js/tank_utils.js');
const R = require('../js/tank_rules.js');
global.RULES = R.RULES;
const W = require('../js/tank_weapons.js');
const B = require('../js/tank_bindings.js');
const C = require('../js/tank_cards.js');
const fs = require('fs');
const path = require('path');
const { stripComments } = require('./lib/strip-comments.cjs');
const ROOT = path.join(__dirname, '..');
const readCode = (f) => stripComments(fs.readFileSync(path.join(ROOT, f), 'utf8'));

let fails = 0;
function ok(c, l){ if (c) console.log('✓ ' + l); else { console.error('✗ ' + l); fails++; } }
function section(name){ console.log('\n—— ' + name + ' ——'); }
const near = (a, b, eps) => Math.abs(a - b) <= (eps === undefined ? 1e-6 : eps);

const CFG = W.getWeaponDefaults('secondary', 'smoke');
function mk(pose){
  return Object.assign({
    id: 'ss', team: 'player', x: 0, y: 0, hp: 100, hullAngle: 0, turretAngle: 0,
    weapons: { primary: { type: 'standard', stats: {} }, secondary: { type: 'none', stats: {} } }
  }, pose || {});
}
function ctxWith(calls, rules){
  return { RULES: rules || global.RULES, spawnSmokeCloud: (x, y, r, d) => calls.push({ x: x, y: y, r: r, d: d }) };
}

// ============================================================================
// ① 键位
// ============================================================================
section('① 键位：G = 标配烟幕');
{
  ok(B.KEY_BINDINGS.smoke === 'g', 'KEY_BINDINGS.smoke = g（用户 2026-12-25 裁定）');
  ok(B.KEY_BINDINGS.benchTestStrike === 'h', 'bench 炮击测试入口让到 h（G 不再双绑）');
  ok(B.ACTION_INFO.smoke && B.ACTION_INFO.smoke.keys === 'G' && B.ACTION_INFO.smoke.desc.indexOf('烟幕') >= 0,
    'ACTION_INFO.smoke 说明行 = G / 烟幕');
  ok(B.ACTION_ORDER.indexOf('smoke') >= 0, 'ACTION_ORDER 含 smoke（键位说明面板可见）');
  const seen = new Set(); let dup = null;
  for (const [name, key] of Object.entries(B.KEY_BINDINGS)) {
    for (const k of B.keysOf(key)) { if (seen.has(k)) dup = name + '=' + k; seen.add(k); }
  }
  ok(dup === null, '键位表无重复键（' + (dup || 'ok') + '）');
}

// ============================================================================
// ② 共享入口 fireSmokeStandard
// ============================================================================
section('② fireSmokeStandard：朝炮塔前方抛射烟墙');
{
  const calls = [];
  const t = mk({ x: 100, y: 50, turretAngle: Math.PI / 2 });   // 炮塔朝 +Y
  const r = W.fireSmokeStandard(t, ctxWith(calls));
  ok(r === 'fired' && calls.length === CFG.cloudCount, `一次按键抛射 ${CFG.cloudCount} 团（实际 ${calls.length}）`);
  const xs = calls.map(c => c.x).sort((a, b) => a - b);
  ok(calls.every(c => near(c.y, 50 + CFG.range)) && near(xs[0], 100 - CFG.spreadPx / 2) && near(xs[1], 100) && near(xs[2], 100 + CFG.spreadPx / 2),
    `落点 = 炮塔前方 ${CFG.range}px、横向按 ${CFG.spreadPx}px 均分（x=${xs.map(v => v.toFixed(0)).join('/')}，y=${calls[0] && calls[0].y.toFixed(0)}）`);
  ok(calls.every(c => c.r === global.RULES.smoke.radius && c.d === CFG.duration),
    `单团半径 / 存续读 RULES.smoke.radius（${global.RULES.smoke.radius}）与 cfg.duration（${CFG.duration}）`);
  ok(near(t.smokeReloadT, CFG.reload), `独立装填 smokeReloadT = ${CFG.reload}s`);
  const again = W.fireSmokeStandard(t, ctxWith(calls));
  ok(again === 'cooldown' && calls.length === CFG.cloudCount, '装填中再按 ⇒ cooldown、不重复抛射（负向）');

  // 关停开关
  const prev = global.RULES.smokeStandard.enabled;
  global.RULES.smokeStandard.enabled = false;
  const off = mk(); const offCalls = [];
  const rOff = W.fireSmokeStandard(off, ctxWith(offCalls));
  global.RULES.smokeStandard.enabled = prev;
  ok(rOff === 'off' && offCalls.length === 0 && off.smokeReloadT === undefined, 'RULES.smokeStandard.enabled=false ⇒ off、不写状态（负向）');

  const dead = mk({ hp: 0 }); const deadCalls = [];
  ok(W.fireSmokeStandard(dead, ctxWith(deadCalls)) === 'dead' && deadCalls.length === 0, '死亡实体 ⇒ dead（负向）');
  ok(global.RULES.smokeStandard.enabled === true, '测试后开关已恢复默认 true');
}

// ============================================================================
// ③ 不占副武器槽 / 与槽位旧键互不干扰
// ============================================================================
section('③ 不占副武器槽');
{
  const calls = [];
  const t = mk();
  W.fireSmokeStandard(t, ctxWith(calls));
  ok(t.weapons.secondary.type === 'none' && t.secondaryReloadT === undefined,
    '副武器槽保持 none、不写 secondaryReloadT（标配烟幕只用 smokeReloadT）');

  // 槽位旧键 smoke：两套独立装填
  const t2 = mk({ weapons: { primary: { type: 'standard', stats: {} }, secondary: { type: 'smoke', stats: Object.assign({}, CFG) } } });
  const c2 = [];
  const ctx2 = ctxWith(c2);
  ok(W.fireSmokeStandard(t2, ctx2) === 'fired' && t2.weapons.secondary.type === 'smoke', '槽里装着旧键 smoke 时 G 照常可用、槽位不变');
  ok(W.fireActiveSecondary(t2, ctx2, { x: 0, y: 0 }) === true && t2.secondaryReloadT > 0, '槽位旧键 smoke 仍可击发（机制保留）');
  ok(c2.length === CFG.cloudCount * 2, `两条链路各抛 ${CFG.cloudCount} 团（实际 ${c2.length}）`);
  ok(near(t2.smokeReloadT, CFG.reload) && t2.secondaryReloadT > 0, '两套装填计时互不干扰');
}

// ============================================================================
// ④ 装填计时
// ============================================================================
section('④ updateSmokeStandard');
{
  const t = mk(); const calls = [];
  W.fireSmokeStandard(t, ctxWith(calls));
  W.updateSmokeStandard(t, 5);
  ok(near(t.smokeReloadT, CFG.reload - 5), `逐帧递减（${CFG.reload} → ${t.smokeReloadT}）`);
  W.updateSmokeStandard(t, CFG.reload);
  ok(t.smokeReloadT <= 0, '递减到 0 后不再为负');
  ok(W.fireSmokeStandard(t, ctxWith(calls)) === 'fired' && calls.length === CFG.cloudCount * 2, '装填完成后可再次投射');
  const none = mk();
  W.updateSmokeStandard(none, 1);
  ok(none.smokeReloadT === undefined, '未投射过的实体不写计时字段');
}

// ============================================================================
// ⑤ 卡牌下架与白名单
// ============================================================================
section('⑤ 三张烟幕卡下架');
{
  for (const id of ['weapon_secondary_smoke', 'weapon_secondary_smoke_rapid', 'weapon_secondary_smoke_upgrade']) {
    ok(!fs.existsSync(path.join(ROOT, 'cards', id + '.json')), `cards/${id}.json 已下架（负向）`);
  }
  ok(C.WEAPON_SECONDARY_TYPES.indexOf('smoke') < 0, '卡牌白名单 WEAPON_SECONDARY_TYPES 不含 smoke（负向）');
  ok(global.RULES.weaponTypes.secondary.indexOf('smoke') >= 0, 'RULES.weaponTypes.secondary 仍含 smoke（旧数据入库校验不受影响）');
  ok(W.SECONDARY_LEGACY_TYPES.indexOf('smoke') >= 0 && W.SECONDARY_TYPE_POOL.indexOf('smoke') < 0, 'smoke 仍是池外旧键（机制保留、不进型别池）');
  ok(['reload', 'range', 'cloudCount', 'spreadPx', 'duration'].every(k => typeof CFG[k] === 'number'),
    '发射几何唯一口径 WEAPON_DEFAULTS.secondary.smoke 五项都是数值');
}

// ============================================================================
// ⑥ 页面接线形状
// ============================================================================
section('⑥ 页面接线形状');
{
  const battle = readCode('tank_battle.html');
  ok(/smoke: \(\) => fireSmokeF\(\)/.test(battle) && /function fireSmokeF\(\)/.test(battle)
    && /typeof fireSmokeStandard === 'function'/.test(battle) && /fire\(player, fireCtx\)/.test(battle),
    'battle：G 注册 smoke 动作 → fireSmokeF → 共享 fireSmokeStandard');
  ok(/updateSmokeStandard\(player, dt\)/.test(battle), 'battle：主循环递减标配烟幕装填');
  ok(/secondaryInteract:1, smoke:1,/.test(battle), 'battle：键位说明面板含 smoke 行');

  const bench = readCode('tank_bench.html');
  ok(/smoke: \(\) => benchFireSmoke\(\)/.test(bench) && /function benchFireSmoke\(\)/.test(bench)
    && /typeof fireSmokeStandard === 'function'/.test(bench) && /fire\(player, fireCtx\)/.test(bench),
    'bench：G 注册 smoke 动作 → benchFireSmoke → 共享 fireSmokeStandard');
  ok(/updateSmokeStandard\(player, dt\)/.test(bench) && /updateSmoke\(dt\)/.test(bench) && /for\(const sc of smokeClouds\)/.test(bench),
    'bench：装填递减 + 烟团消散 + 烟团绘制（与 battle 同口径）');
  ok(/benchTestStrike: \(\) => benchAbilityStrike\(\)/.test(bench), 'bench：炮击测试入口仍注册（键位由共享表改到 H）');
  ok(!/addEventListener\('keydown'[\s\S]{0,200}=== 'g'/.test(bench), 'bench：没有写死 G 键的 keydown 监听（负向）');
}

console.log(`\n${fails === 0 ? 'ALL PASS' : 'FAILED: ' + fails}`);
process.exit(fails === 0 ? 0 : 1);
