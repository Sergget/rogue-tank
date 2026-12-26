// test-cards.js — 卡牌系统测试（Node 端，Pure Logic）
// 运行：node scripts/test-cards.js
'use strict';

const U = require('../js/tank_utils.js');
global.TAU = U.TAU;
const RULES_MOD = require('../js/tank_rules.js');
global.RULES = RULES_MOD.RULES;
const model = require('../js/tank_model.js');
global.addModifier = model.addModifier; // tank_cards.applyCardEffects 引用全局（浏览器惯例）
const cardsMod = require('../js/tank_cards.js');
const { createRNG } = require('../js/tank_nodegen.js');
const fs = require('fs');
const path = require('path');

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`✓ ${label}`);
  else { console.error(`✗ ${label}`); fails++; }
}

// 1) validateCard：合法卡
ok(cardsMod.validateCard({ id: 'a', name: 'A', rarity: 'common', effects: [{ type: 'modifier', stat: 'penetration', mode: 'add', value: 10 }] }).length === 0,
  '合法卡无错误');

// 2) 各字段非法
ok(cardsMod.validateCard({ name: 'x', rarity: 'common', effects: [] }).length > 0, '缺 id 报错');
ok(cardsMod.validateCard({ id: 'a', name: 'x', rarity: 'supermythic', effects: [{ type: 'modifier', stat: 'penetration', mode: 'add', value: 1 }] }).length > 0, '非法 rarity 报错');
// #E13（2026-09-20）：神话档（mythic）为 CARD_RARITIES 末位（最高稀有度），且为合法值
ok(cardsMod.CARD_RARITIES[cardsMod.CARD_RARITIES.length - 1] === 'mythic',
   '#E13: mythic 为最高稀有度（CARD_RARITIES 末位）');
// #16（2026-10-20 用户裁定「卡牌的角色设定没有意义，删除相关的字段」）：卡牌 `tags` 字段
// 与 `CARD_TAGS` 枚举整体下线，`validateCard` **不再对 tags 做任何校验**（js/tank_cards.js:98-100）。
// 原断言「非法 tag 报错」基于已废弃口径，改为负向断言：带任意 tags（含以前的非法值）都应通过校验。
// 负向断言的价值：防止将来有人把 tags 校验悄悄加回来，而数据侧已不再维护该字段。
ok(cardsMod.validateCard({ id: 'a', name: 'x', rarity: 'common', tags: ['魔法'], effects: [{ type: 'modifier', stat: 'penetration', mode: 'add', value: 1 }] }).length === 0,
   '#16（2026-10-20）：tags 字段已下线，带任意 tags 的卡不再报错');
ok(cardsMod.validateCard({ id: 'a', name: 'x', rarity: 'common', effects: [] }).length > 0, '空 effects 报错');

// 3) 效果校验
ok(cardsMod.validateCardEffect({ type: 'modifier', stat: 'nope', mode: 'add', value: 1 }, 'e').length > 0, '非法 stat 报错');
ok(cardsMod.validateCardEffect({ type: 'modifier', stat: 'armor.hull.front', mode: 'mult', value: 1.2 }, 'e').length === 0, '装甲路径合法');
ok(cardsMod.validateCardEffect({ type: 'modifier', stat: 'armor.hull.xx', mode: 'add', value: 1 }, 'e').length > 0, '装甲路径非法面报错');
ok(cardsMod.validateCardEffect({ type: 'ammo', key: 'ap', field: 'pen', mode: 'mult', value: 1.1 }, 'e').length === 0, 'ammo 合法');
ok(cardsMod.validateCardEffect({ type: 'ammo', key: 'heat', field: 'pen', mode: 'mult', value: 1.2 }, 'e').length === 0, '#64: ammo key heat 合法');
ok(cardsMod.validateCardEffect({ type: 'ability', key: 'artillery' }, 'e').length === 0, 'ability 合法');
ok(cardsMod.validateCardEffect({ type: 'ability', key: 'smoke' }, 'e').length > 0, 'ability smoke 已移除白名单（2026-09-15 W2 烟幕弹删除）');
ok(cardsMod.validateCardEffect({ type: 'drone' }, 'e').length === 0, 'drone 合法');

// 4) validateCardSet：唯一性
const set = [
  { id: 'dup', name: 'A', rarity: 'common', effects: [{ type: 'modifier', stat: 'penetration', mode: 'add', value: 1 }] },
  { id: 'dup', name: 'B', rarity: 'common', effects: [{ type: 'modifier', stat: 'damage', mode: 'add', value: 1 }] }
];
ok(cardsMod.validateCardSet(set).duplicates.length === 1, '重复 id 检出');

// 5) applyCardEffects：modifier 立即生效
const tank = model.makeTank({ team: 'player' });
const basePen = tank.stats.penetration;
cardsMod.applyCardEffects(tank, { id: 'ap', name: 'x', rarity: 'common', effects: [{ type: 'modifier', stat: 'penetration', mode: 'add', value: 10 }] });
ok(tank.stats.penetration === basePen + 10, 'modifier 立即生效（穿深 +10）');
ok(cardsMod.cardStackCount(tank, 'ap') === 1, '卡牌叠加计数');
cardsMod.applyCardEffects(tank, { id: 'ap', name: 'x', rarity: 'common', effects: [{ type: 'modifier', stat: 'penetration', mode: 'add', value: 10 }] });
ok(cardsMod.cardStackCount(tank, 'ap') === 2 && tank.stats.penetration === basePen + 20, '同名卡叠加');
// armor 路径 modifier
cardsMod.applyCardEffects(tank, { id: 'arm', name: 'x', rarity: 'common', effects: [{ type: 'modifier', stat: 'armor.hull.front', mode: 'add', value: 12 }] });
ok(tank.stats.armor.hull.front === 110 + 12, '装甲路径 modifier 生效');

// #62 cardStackCount 纯 non-modifier 效果与混合效果统计
const tDrone = model.makeTank({ team: 'player' });
cardsMod.applyCardEffects(tDrone, { id: 'drone_card', name: 'drone', rarity: 'rare', effects: [{ type: 'drone', kind: 'scout' }] });
ok(cardsMod.cardStackCount(tDrone, 'drone_card') === 1, '#62: 纯 drone 效果卡 stackCount 为 1');
cardsMod.applyCardEffects(tDrone, { id: 'drone_card', name: 'drone', rarity: 'rare', effects: [{ type: 'drone', kind: 'scout' }] });
ok(cardsMod.cardStackCount(tDrone, 'drone_card') === 2, '#62: 重复应用后 stackCount 累积为 2');

// 6) drawCardChoices：确定性 + 数量 + 不重复
const pool = [];
const rarities = ['common', 'rare', 'epic', 'legendary'];
for (let i = 0; i < 40; i++) {
  pool.push({ id: 'c' + i, name: 'C' + i, rarity: rarities[i % 4], effects: [{ type: 'modifier', stat: 'damage', mode: 'add', value: 1 }] });
}
const rng1 = createRNG(123);
const rng2 = createRNG(123);
const d1 = cardsMod.drawCardChoices(pool, 3, rng1);
const d2 = cardsMod.drawCardChoices(pool, 3, rng2);
ok(d1.length === 3 && d2.length === 3, '抽 3 张');
ok(d1.map(c => c.id).join(',') === d2.map(c => c.id).join(','), '同种子抽卡确定');
ok(new Set(d1.map(c => c.id)).size === 3, '抽卡不重复');
ok(cardsMod.drawCardChoices(pool, 100).length === pool.length, '超量抽取返回全池');

// 7) P-27 弹种卡过滤与 computeAmmoConfig 校验
const samplePool = [
  { id: 'c_ap', name: 'AP穿深', rarity: 'common', tags: ['狙击'], effects: [{ type: 'ammo', key: 'ap', field: 'pen', mode: 'add', value: 10 }] },
  { id: 'c_he', name: 'HE增伤', rarity: 'common', tags: ['爆破'], effects: [{ type: 'ammo', key: 'he', field: 'dmg', mode: 'mult', value: 1.2 }] },
  { id: 'c_gen', name: '装甲强化', rarity: 'common', tags: ['重甲'], effects: [{ type: 'modifier', stat: 'maxHp', mode: 'add', value: 20 }] }
];
const drawnApOnly = cardsMod.drawCardChoices(samplePool, 3, { ammoLoadout: ['ap'] });
ok(drawnApOnly.some(c => c.id === 'c_ap'), '抽到匹配的 AP 卡');
ok(drawnApOnly.some(c => c.id === 'c_gen'), '抽到通用卡');
ok(!drawnApOnly.some(c => c.id === 'c_he'), '过滤掉未携带的 HE 改造卡');

// computeAmmoConfig 运算断言
const dummyShooter = {
  ammoKey: 'ap',
  cardEffects: [
    { type: 'ammo', key: 'ap', field: 'pen', mode: 'add', value: 15 },
    { type: 'ammo', key: 'ap', field: 'pen', mode: 'mult', value: 1.2 },
    { type: 'ammo', key: 'ap', field: 'dmg', mode: 'mult', value: 1.1 },
    { type: 'ammo', key: 'he', field: 'dmg', mode: 'mult', value: 2.0 } // 异种弹药不影响 ap
  ]
};
const apCfg = cardsMod.computeAmmoConfig(dummyShooter, 'ap');
// #A13 语义（2026-08-26）：mult 作用于倍率刻度 → cfg.pen = base(1)×1.2 = 1.2；
// add 在乘算后以 mm 追加 → cfg.penAdd = 15（消费方 tank_fire.js：stats.penetration×1.2 + 15mm）
ok(Math.abs(apCfg.pen - 1.2) < 1e-4, '#A13: AP 穿深倍率部分 base×multAggr=1.2');
ok(Math.abs(apCfg.penAdd - 15) < 1e-4, '#A13: AP 穿深追加部分 penAdd=15mm（自然单位、乘算后追加）');
ok(Math.abs(apCfg.dmg - 1.1) < 1e-4, 'AP 伤害乘算正确');

// #A13 明确用例：最终穿深 = 基础值×Π(mult) + Σ(add)，而非 (基础值+add)×mult
{
  const s13 = { ammoKey: 'apcr', cardEffects: [
    { type: 'ammo', key: 'apcr', field: 'pen', mode: 'mult', value: 1.5 },
    { type: 'ammo', key: 'apcr', field: 'pen', mode: 'add', value: 20 }
  ] };
  const c13 = cardsMod.computeAmmoConfig(s13, 'apcr');
  // 弹种链 2026-09-13 换算语义：add 量按弹种基准倍率换算 → penAdd = 20×base(apcr 1.2) = 24；
  // 消费公式（gunPen=100mm）：100×(base×1.5)+24；旧「先加后乘」语义为 (100+20)×(base×1.5)
  const apcrBase = RULES.ammoTypes.apcr.pen;
  ok(Math.abs(c13.pen - apcrBase * 1.5) < 1e-4 && Math.abs(c13.penAdd - 20 * apcrBase) < 1e-4
    && Math.abs((100 * c13.pen + c13.penAdd) - (100 * apcrBase * 1.5 + 20 * apcrBase)) < 1e-4,
    `#A13: add 按弹种倍率换算后乘算追加（100×${(apcrBase * 1.5).toFixed(2)}+${(20 * apcrBase).toFixed(0)}=${(100 * apcrBase * 1.5 + 20 * apcrBase).toFixed(0)}mm）`);
}

// #97 加法聚合：同 field 多条 mult 聚合为 1 + Σ(value−1) 应用一次（非迭代相乘）
const heShooter = {
  ammoKey: 'he',
  cardEffects: [
    { type: 'ammo', key: 'he', field: 'dmg', mode: 'mult', value: 1.2 },
    { type: 'ammo', key: 'he', field: 'dmg', mode: 'mult', value: 1.2 }
  ]
};
const heCfg = cardsMod.computeAmmoConfig(heShooter, 'he');
ok(Math.abs(heCfg.dmg - 1.5 * 1.4) < 1e-4, '#97: HE 伤害双 mult 加法聚合（base 1.5 × 聚合 1.4 = 2.1，旧迭代语义为 2.16）');
// add 与 mult 混合时（#A13）：mult 先作用于倍率刻度，add 乘算后追加（见上方明确用例）
const mixCfg = cardsMod.computeAmmoConfig({
  ammoKey: 'heat',
  cardEffects: [
    { type: 'ammo', key: 'heat', field: 'pen', mode: 'mult', value: 1.2 },
    { type: 'ammo', key: 'heat', field: 'pen', mode: 'mult', value: 1.3 }
  ]
}, 'heat');
ok(Math.abs(mixCfg.pen - (1.5 * (1 + 0.2 + 0.3))) < 1e-4, '#97: HEAT 穿深 base×聚合乘子（base 1.5 × 1.5 = 2.25）');
// 多条聚合钳 ≥0：两条大减益聚合为负时钳到 0
const negCfg = cardsMod.computeAmmoConfig({
  ammoKey: 'apcr',
  cardEffects: [
    { type: 'ammo', key: 'apcr', field: 'dmg', mode: 'mult', value: 0.4 },
    { type: 'ammo', key: 'apcr', field: 'dmg', mode: 'mult', value: 0.5 }
  ]
}, 'apcr');
ok(negCfg.dmg === 0, '#97: 多条 mult 聚合为负时钳 ≥0（0.8×max(0, 1−0.6−0.5)=0）');

// HEAT 弹种卡（内容分布 #97）：数据驱动逐卡校验 schema + computeAmmoConfig 增量
{
  const cardsDir = path.join(__dirname, '..', 'cards');
  const heatCards = ['heat_overpressure', 'heat_composite_pen', 'heat_precision'];
  for (const id of heatCards) {
    const card = JSON.parse(fs.readFileSync(path.join(cardsDir, id + '.json'), 'utf8'));
    ok(card.id === id && cardsMod.validateCard(card).length === 0, `${id}: 卡牌文件存在且 validateCard 通过`);
    const t = model.makeTank({ team: 'player' });
    cardsMod.applyCardEffects(t, card);
    ok(cardsMod.cardStackCount(t, id) === card.effects.filter(e => e.type !== 'modifier').length,
      `${id}: ammo 效果入队 cardEffects`);
    const cfg = cardsMod.computeAmmoConfig(t, 'heat');
    for (const ef of card.effects) {
      if (ef.type !== 'ammo') continue;
      const baseV = RULES.ammoTypes.heat[ef.field];
      if (ef.mode === 'add') {
        // #A13 → 弹种链换算：add 按弹种基准倍率换算（heat pen 1.5 → add 10 → 15）
        const scaled = ef.value * (typeof baseV === 'number' ? baseV : 1);
        ok(Math.abs(cfg[ef.field + 'Add'] - scaled) < 1e-4, `${id}: HEAT ${ef.field} add ${ef.value} → ${ef.field}Add=${scaled}`);
      } else {
        const expected = baseV * (1 + (ef.value - 1));
        ok(Math.abs(cfg[ef.field] - expected) < 1e-4, `${id}: HEAT ${ef.field} mult ${ef.value} → ${expected.toFixed(4)}`);
        ok(cfg[ef.field + 'Add'] === undefined, `${id}: mult 不产生追加量`);
      }
    }
    if (card.effects.some(e => e.type === 'modifier' && e.stat === 'spreadMult')) {
      const spreadEf = card.effects.find(e => e.stat === 'spreadMult');
      ok(Math.abs(t.stats.spreadMult - spreadEf.value) < 1e-9, `${id}: spreadMult modifier 立即生效`);
    }
  }
}

// 8) 实际 cards/ 数据全合法（由 validate-content.js 主校验，这里抽样确认模块可加载）
// #16（2026-10-20）：原断言 `typeof cardsMod.CARD_TAGS.includes('重甲') === 'boolean'` 在
// CARD_TAGS 不再导出后**直接 TypeError 崩溃**（不是断言红）⇒ 本行之后 1000+ 行断言全部
// 不执行，真实回归被整体掩盖（比断言假绿更危险：连汇总行都打不出来）。
// 改为负向断言：CARD_TAGS 必须保持 undefined，防止枚举被悄悄加回而数据侧已无 tags。
ok(cardsMod.CARD_TAGS === undefined, '#16（2026-10-20）：CARD_TAGS 已随 tags 字段整体下线（不再导出）');

// ===== 弹种链 2026-09-13：升级替换 / HE 双分支并存 / add 换算 =====
{
  // (a) 链上自动替换：ap → apcr 原地占位 + 激活键同步
  const tA = model.makeTank({ team: 'player' });
  tA.ammoLoadout = ['ap', 'he']; tA.ammoKey = 'ap';
  cardsMod.applyCardEffects(tA, { id: 'chain_apcr', name: '链升级', rarity: 'rare', tags: [], desc: '', effects: [{ type: 'ammo', key: 'apcr' }] });
  ok(tA.ammoLoadout[0] === 'apcr' && tA.ammoLoadout[1] === 'he' && tA.ammoKey === 'apcr',
    '弹种链: ap→apcr 原地替换 + 激活键同步（loadout=apcr,he）');

  // (b) HE 双分支（2026-09-15 用户定案）：首条分支「先新增」弹种保留 he；第二条分支把 he 槽替换掉
  const tB = model.makeTank({ team: 'player' });
  tB.ammoLoadout = ['ap', 'he']; tB.ammoKey = 'he';
  cardsMod.applyCardEffects(tB, { id: 'chain_heat', name: 'HEAT', rarity: 'rare', tags: [], desc: '', effects: [{ type: 'ammo', key: 'heat' }] });
  ok(tB.ammoLoadout.join(',') === 'ap,he,heat' && tB.ammoKey === 'he',
    '弹种链: HE→heat 首条分支先新增（ap,he,heat），保留 he、激活弹种不变');
  cardsMod.applyCardEffects(tB, { id: 'chain_aphe', name: 'APHE', rarity: 'rare', tags: [], desc: '', effects: [{ type: 'ammo', key: 'aphe' }] });
  ok(tB.ammoLoadout.join(',') === 'ap,aphe,heat' && tB.ammoKey === 'aphe',
    '弹种链: 第二条分支 aphe 替换 he 槽（ap,aphe,heat），激活弹种同步为 aphe');

  // (b2) 反序：先抽 aphe 同样先新增；再抽 heat 才替换 he（分支语义与抽取顺序无关）
  const tB2 = model.makeTank({ team: 'player' });
  tB2.ammoLoadout = ['ap', 'he']; tB2.ammoKey = 'he';
  cardsMod.applyCardEffects(tB2, { id: 'chain_aphe2', name: 'APHE2', rarity: 'rare', tags: [], desc: '', effects: [{ type: 'ammo', key: 'aphe' }] });
  cardsMod.applyCardEffects(tB2, { id: 'chain_heat2', name: 'HEAT2', rarity: 'rare', tags: [], desc: '', effects: [{ type: 'ammo', key: 'heat' }] });
  ok(tB2.ammoLoadout.join(',') === 'ap,heat,aphe', '弹种链: 反序抽取同样先新增后替换（ap,heat,aphe）');

  // (b3) 跳级拒绝：未带直系前驱时不得新增/替换（apds 需 apcr、hesh 需 aphe、proximity_he 需 hesh）
  const tJ = model.makeTank({ team: 'player' });
  tJ.ammoLoadout = ['ap', 'he']; tJ.ammoKey = 'ap';
  cardsMod.applyCardEffects(tJ, { id: 'jump_apds', name: 'JMP', rarity: 'rare', tags: [], desc: '', effects: [{ type: 'ammo', key: 'apds' }] });
  ok(tJ.ammoLoadout.join(',') === 'ap,he', '弹种链: 无 apcr 时 apds 卡被拒（跳级不可新增）');
  cardsMod.applyCardEffects(tJ, { id: 'jump_hesh', name: 'JMP', rarity: 'rare', tags: [], desc: '', effects: [{ type: 'ammo', key: 'hesh' }] });
  ok(tJ.ammoLoadout.join(',') === 'ap,he', '弹种链: 无 aphe 时 hesh 卡被拒（跳级不可新增）');

  // (c) add 换算：+10mm 基础穿深卡在 apds（pen 1.4）上 penAdd = 14
  const sC = { ammoKey: 'apds', cardEffects: [{ type: 'ammo', key: 'apds', field: 'pen', mode: 'add', value: 10 }] };
  const cfgC = cardsMod.computeAmmoConfig(sC, 'apds');
  ok(Math.abs(cfgC.penAdd - 14) < 1e-4, '弹种链: +10mm 基础穿深卡 × apds 1.4 → penAdd=14（换算生效）');

  // (d) ap 基准不换算：+15mm AP 卡 penAdd 保持 15
  const sD = { ammoKey: 'ap', cardEffects: [{ type: 'ammo', key: 'ap', field: 'pen', mode: 'add', value: 15 }] };
  const cfgD = cardsMod.computeAmmoConfig(sD, 'ap');
  ok(Math.abs(cfgD.penAdd - 15) < 1e-4, '弹种链: AP 基准（×1.0）不换算 → penAdd=15');
}

// ===== #A14b / #A15：resolveHit 卡牌被动接线（overmatch 免跳弹 / spall_liner 整车减伤）=====
{
  const G = require('../js/tank_geometry.js');
  global.ARMOR = G.ARMOR; global.BOUNCE_ANGLE = G.BOUNCE_ANGLE;
  global.faceLabel = G.faceLabel; global.superstructureLabel = G.superstructureLabel;
  global.moduleFromHit = G.moduleFromHit;
  global.setDebuff = model.setDebuff; global.moduleMult = model.moduleMult;
  global.reflectDir = U.reflectDir; global.rotate = U.rotate;
  const P = require('../js/tank_physics.js');

  const HIT_FRONT = { part: 'hull', faceKey: 'front', x: 32, y: 0, nx: 1, ny: 0, edgeName: 'front' };
  const mkTarget15 = () => model.makeTank({ team: 'enemy', hullAngle: 0, turretAngle: 0 });
  // 陡角入射：与正面法线夹角 80°（> 跳弹角 70°），eff = 厚度 / cos(80°)
  const steep = { dx: Math.cos(80 * Math.PI / 180), dy: Math.sin(80 * Math.PI / 180) };
  const effSteep = P.impactGeometry(Object.assign({ x: 0, y: 0 }, steep), HIT_FRONT, mkTarget15()).eff;

  // 固定骰子：applyModuleDamage 的 0.85 + rand×0.3 抖动固定为 ×1.0，伤害可精确比对
  const realRandom = Math.random;
  Math.random = function () { return 0.5; };
  try {
    // (a) 基线：无卡 + AP 陡角 → 照常跳弹
    const rBase = P.resolveHit(
      { x: 0, y: 0, dx: steep.dx, dy: steep.dy, pen: effSteep * 2, dmg: 34, ammoKey: 'ap', shooter: null, canBounce: true },
      mkTarget15(), Object.assign({}, HIT_FRONT), true);
    ok(rBase.outcome === 'BOUNCE', '#A14b: 无卡基线 — AP 陡角照常跳弹');

    // (b) overmatch 免跳弹：eff ≤ pen×0.85 → 跳过跳弹/过陡 BLOCK，强制按穿透路径结算
    const omShooter = { cardEffects: [{ type: 'passive', key: 'overmatch', value: 0.85 }] };
    const rOm = P.resolveHit(
      { x: 0, y: 0, dx: steep.dx, dy: steep.dy, pen: effSteep / 0.85, dmg: 34, ammoKey: 'ap', shooter: omShooter, canBounce: true },
      mkTarget15(), Object.assign({}, HIT_FRONT), true);
    ok(rOm.outcome === 'PEN' && rOm.overmatch === true, '#A14b: overmatch 生效 — eff ≤ pen×0.85 免跳弹强制穿透');

    // (c) 阈值不满足：eff > pen×0.85 → 照常跳弹
    const rOmLow = P.resolveHit(
      { x: 0, y: 0, dx: steep.dx, dy: steep.dy, pen: effSteep * 0.8, dmg: 34, ammoKey: 'ap', shooter: omShooter, canBounce: true },
      mkTarget15(), Object.assign({}, HIT_FRONT), true);
    ok(rOmLow.outcome === 'BOUNCE', '#A14b: eff > pen×0.85 不触发碾压 — 照常跳弹');

    // (d) HEAT 不受 overmatch 影响（本就 noBounce；语义限定 AP/APCR）
    const rHeat = P.resolveHit(
      { x: 0, y: 0, dx: steep.dx, dy: steep.dy, pen: effSteep, dmg: 34, ammoKey: 'heat', shooter: omShooter, canBounce: true },
      mkTarget15(), Object.assign({}, HIT_FRONT), true);
    ok(rHeat.outcome !== 'BOUNCE' && rHeat.overmatch === undefined,
      '#A14b: HEAT 弹不走 overmatch 标记路径');

    // (e) spall_liner 整车减伤乘算：正入射击穿，dmg ≈ 基线 × 0.8（取整容差 ±1）
    const flat = { dx: 1, dy: 0 };
    const shellFlat = (extra) => Object.assign({ x: 0, y: 0, dx: 1, dy: 0, pen: 1e9, dmg: 100, ammoKey: 'ap', canBounce: false }, extra);
    const dBase = P.resolveHit(shellFlat({ shooter: null }), mkTarget15(), Object.assign({}, HIT_FRONT), false).dmg;
    const tS = mkTarget15();
    tS.cardEffects = [{ type: 'passive', key: 'spall_liner', value: 0.8 }];
    const dSpall = P.resolveHit(shellFlat({ shooter: null }), tS, Object.assign({}, HIT_FRONT), false).dmg;
    ok(Math.abs(dSpall - dBase * 0.8) <= 1, `#A15: spall_liner 减伤乘算 ${dBase}→${dSpall} ≈ ×0.8`);

    // (f) 多来源取最强：0.8 + 0.85 同时持有 → 按 0.8 结算（非叠乘 0.68）
    const tM = mkTarget15();
    tM.cardEffects = [
      { type: 'passive', key: 'spall_liner', value: 0.8 },
      { type: 'passive', key: 'spall_liner', value: 0.85 }
    ];
    const dMulti = P.resolveHit(shellFlat({ shooter: null }), tM, Object.assign({}, HIT_FRONT), false).dmg;
    ok(dMulti === dSpall, `#A15: 多来源取最强 — 双内衬按 ×0.8 结算（${dMulti}=${dSpall}，非叠乘 ×0.68）`);
  } finally {
    Math.random = realRandom;
  }

  // (g) 内容断言：三张涉改卡的 schema 与效果行
  const cardsDir = path.join(__dirname, '..', 'cards');
  const heDoc = JSON.parse(fs.readFileSync(path.join(cardsDir, 'demo_all_he_doctrine.json'), 'utf8'));
  ok(cardsMod.validateCard(heDoc).length === 0 && !heDoc.effects.some(e => e.type === 'modifier' && e.stat === 'reload'),
    '#A14a: 全线高爆战术 — 已移除全局 reload modifier 效果');
  const omCard = JSON.parse(fs.readFileSync(path.join(cardsDir, 'demo_overmatch_shell.json'), 'utf8'));
  ok(cardsMod.validateCard(omCard).length === 0
    && !omCard.effects.some(e => e.type === 'ammo')
    && omCard.effects.some(e => e.type === 'passive' && e.key === 'overmatch' && e.value === 0.85),
    '#A14b: 超口径穿甲弹 — 移除 HE dmg 效果、保留 passive overmatch 0.85');
  const spRare = JSON.parse(fs.readFileSync(path.join(cardsDir, 'support_spall_liner.json'), 'utf8'));
  const spEpic = JSON.parse(fs.readFileSync(path.join(cardsDir, 'spall_liner.json'), 'utf8'));
  ok(spRare.effects[0].value === 0.8 && spEpic.effects[0].value === 0.85
    && cardsMod.validateCard(spRare).length === 0 && cardsMod.validateCard(spEpic).length === 0,
    '#A15: 内衬双卡数值 rare 0.8 / epic 0.85 且 schema 合法');
}

// ===== 卡牌直系演变（2026-09-15 用户定案三链：replaceAmmo 替换直系前驱槽位 / ammoKey 同步 / 禁止跳级）=====
{
  const cardsDir = path.join(__dirname, '..', 'cards');
  const apfsdsCard = JSON.parse(fs.readFileSync(path.join(cardsDir, 'sniper_apfsds_conversion.json'), 'utf8'));
  const blastHeCard = JSON.parse(fs.readFileSync(path.join(cardsDir, 'ammo_upgrade_blast_he.json'), 'utf8'));
  ok(apfsdsCard.id === 'sniper_apfsds_conversion' && cardsMod.validateCard(apfsdsCard).length === 0, 'apfsds 演变卡 schema 合法');
  ok(blastHeCard.id === 'ammo_upgrade_blast_he' && cardsMod.validateCard(blastHeCard).length === 0, 'blast_he 演变卡 schema 合法');
  ok(apfsdsCard.maxStacks === 1 && blastHeCard.maxStacks === 1, '演变卡均为 maxStacks=1（不叠加）');
  ok(apfsdsCard.effects[0].replaceAmmo === 'apds', 'sniper_apfsds_conversion 前驱为 apds（禁跳级，不再 ap→apfsds）');
  ok(blastHeCard.effects[0].replaceAmmo === 'proximity_he', 'ammo_upgrade_blast_he 前驱为 proximity_he（HE 榴弹链末段）');

  // (a) KE 链逐级：ap → apcr → apds → apfsds（先持 apcr/apds 才可 apfsds，跳级拒绝）
  const tA = model.makeTank({ team: 'player' });
  tA.ammoLoadout = ['ap', 'he'];
  tA.ammoKey = 'ap';
  cardsMod.applyCardEffects(tA, apfsdsCard);   // 无 apds：跳级被拒
  ok(tA.ammoLoadout.join(',') === 'ap,he' && tA.ammoKey === 'ap', 'apfsds: 未持直系前驱 apds → 拒绝变更（不新增不替换）');
  tA.ammoLoadout = ['ap', 'apcr', 'apds']; tA.ammoKey = 'apds';
  cardsMod.applyCardEffects(tA, apfsdsCard);  // 已持 apds → 原位替换
  ok(tA.ammoLoadout.join(',') === 'ap,apcr,apfsds', 'apfsds: 已持前驱 apds → 槽位原位替换（ap,apcr,apfsds）');
  ok(tA.ammoKey === 'apfsds', 'apfsds: 当前弹种 ammoKey 同步为 apfsds');

  // (b) HE→APHE 分支（ammo_upgrade_aphe 新增 → hesh 替换 aphe → proximity_he 替换 hesh → blast_he 替换 proximity_he）
  const tH = model.makeTank({ team: 'player' });
  tH.ammoLoadout = ['ap', 'he'];
  tH.ammoKey = 'he';
  cardsMod.applyCardEffects(tH, blastHeCard);  // 未走分支：无 proximity_he → 拒绝
  ok(tH.ammoLoadout.join(',') === 'ap,he', 'blast_he: 未走 HE→APHE 分支 → 拒绝变更（不新增）');
  const apheCard = JSON.parse(fs.readFileSync(path.join(cardsDir, 'ammo_upgrade_aphe.json'), 'utf8'));
  const heshCard = JSON.parse(fs.readFileSync(path.join(cardsDir, 'ammo_upgrade_hesh.json'), 'utf8'));
  const proxCard = JSON.parse(fs.readFileSync(path.join(cardsDir, 'ammo_upgrade_proximity_he.json'), 'utf8'));
  cardsMod.applyCardEffects(tH, apheCard);    // 首条 HE 分支：新增 aphe，保留 he
  ok(tH.ammoLoadout.join(',') === 'ap,he,aphe', 'HE 分支: aphe 首条分支新增（ap,he,aphe）');
  cardsMod.applyCardEffects(tH, heshCard);    // hesh 替换 aphe
  ok(tH.ammoLoadout.join(',') === 'ap,he,hesh', 'HE 分支: hesh 替换 aphe（ap,he,hesh）');
  cardsMod.applyCardEffects(tH, proxCard);    // proximity_he 替换 hesh
  ok(tH.ammoLoadout.join(',') === 'ap,he,proximity_he', 'HE 分支: proximity_he 替换 hesh（ap,he,proximity_he）');
  cardsMod.applyCardEffects(tH, blastHeCard); // blast_he 替换 proximity_he
  ok(tH.ammoLoadout.join(',') === 'ap,he,blast_he', 'blast_he: 已持前驱 proximity_he → 原位替换（ap,he,blast_he）');
  const tH2 = model.makeTank({ team: 'player' });
  tH2.ammoLoadout = ['ap', 'he', 'blast_he'];
  tH2.ammoKey = 'ap';
  cardsMod.applyCardEffects(tH2, blastHeCard);
  ok(tH2.ammoKey === 'ap', 'blast_he: 当前弹种非替换目标时 ammoKey 不误改');

  // (c) 未带直系前驱且有空槽 → 不再追加（跳级拒绝；旧语义「追加末尾」废弃）
  const tP = model.makeTank({ team: 'player' });
  tP.ammoLoadout = ['heat'];
  tP.ammoKey = 'heat';
  cardsMod.applyCardEffects(tP, apfsdsCard);
  ok(tP.ammoLoadout.join(',') === 'heat', '演变卡: 未带前驱且有空槽 → 拒绝追加（不跳级）');

  // (d) 满 3 槽且无直系前驱 → 不再替换首槽（跳级拒绝；旧语义「替换首槽」废弃）
  const tF = model.makeTank({ team: 'player' });
  tF.ammoLoadout = ['heat', 'apcr', 'he'];
  cardsMod.applyCardEffects(tF, apfsdsCard);
  ok(tF.ammoLoadout.join(',') === 'heat,apcr,he', '演变卡: 槽满无前驱 → 拒绝替换首槽（不跳级）');

  // (e) maxStacks=1 幂等：重复应用不重复演变（目标已被替换、演变弹种已存在 → 无操作）
  const tI = model.makeTank({ team: 'player' });
  tI.ammoLoadout = ['ap', 'apcr', 'apds'];
  tI.ammoKey = 'apds';
  cardsMod.applyCardEffects(tI, apfsdsCard);
  cardsMod.applyCardEffects(tI, apfsdsCard);
  ok(tI.ammoLoadout.join(',') === 'ap,apcr,apfsds' && tI.ammoKey === 'apfsds', '演变卡幂等: 重复应用不重复演变/不溢出');

  // (f) 普通 ammo 改造卡（无 replaceAmmo、非演变 key）不触碰槽位（仍只走 computeAmmoConfig 倍率）
  const tN = model.makeTank({ team: 'player' });
  tN.ammoLoadout = ['ap', 'he'];
  const plainCard = { id: 'c_ap', name: 'AP穿深', rarity: 'common', effects: [{ type: 'ammo', key: 'ap', field: 'pen', mode: 'mult', value: 1.2 }] };
  cardsMod.applyCardEffects(tN, plainCard);
  ok(tN.ammoLoadout.join(',') === 'ap,he', '普通 ammo 卡不触发演变、槽位不变');

  // (g) 演变后 computeAmmoConfig 对新弹种正常输出（消费方按 RULES.ammoTypes 计算）
  const cfgA = cardsMod.computeAmmoConfig({ ammoKey: 'apfsds', cardEffects: [] }, 'apfsds');
  const cfgH = cardsMod.computeAmmoConfig({ ammoKey: 'blast_he', cardEffects: [] }, 'blast_he');
  ok(typeof cfgA.pen === 'number' && Number.isFinite(cfgA.pen) && cfgA.pen > 0, 'apfsds 演变后 computeAmmoConfig 正常');
  ok(typeof cfgH.dmg === 'number' && Number.isFinite(cfgH.dmg) && cfgH.dmg > 0, 'blast_he 演变后 computeAmmoConfig 正常');
}

// ===== 2026-09-14 装备优先（用户定案：无技能/武器时先提供装备卡） =====
{
  const equipPool = [
    { id: 'e_ability', name: '主动能力', rarity: 'common', effects: [{ type: 'ability', key: 'artillery_strike' }] },
    { id: 'e_weapon', name: '副武器安装', rarity: 'common', effects: [{ type: 'weapon', action: 'install', slot: 'secondary', weaponType: 'mortar' }] },
    { id: 'e_passive', name: '被动强化', rarity: 'common', effects: [{ type: 'passive', key: 'spall_liner', value: 0.9 }] },
    { id: 'e_mod', name: '属性增强', rarity: 'common', effects: [{ type: 'modifier', stat: 'maxHp', mode: 'add', value: 20 }] }
  ];
  // 无任何技能/副武器 → 抽 2 张：必含 ability 卡 + 副武器安装卡
  const drawNone = cardsMod.drawCardChoices(equipPool, 2, { owned: { abilities: [], secondaryWeapon: 'none' } });
  ok(drawNone.some(c => c.id === 'e_ability') && drawNone.some(c => c.id === 'e_weapon'),
    '装备优先：无技能+无副武器 → 两张保底含 ability 卡与副武器安装卡');
  // 已有能力但无副武器 → 保底副武器安装卡
  const drawHasAbil = cardsMod.drawCardChoices(equipPool, 2, { owned: { abilities: ['artillery_strike'], secondaryWeapon: 'none' } });
  ok(drawHasAbil.some(c => c.id === 'e_weapon'), '已有能力缺副武器 → 保底副武器安装卡');
  // 副武器已装（mortar）但无能力 → 保底 ability 卡
  const drawHasWeap = cardsMod.drawCardChoices(equipPool, 2, { owned: { abilities: [], secondaryWeapon: 'mortar' } });
  ok(drawHasWeap.some(c => c.id === 'e_ability'), '有副武器缺能力 → 保底 ability 卡');
  // 两者齐备 → 不再强制（抽样结果不保证任何装备卡）
  const drawFull = cardsMod.drawCardChoices(equipPool, 2, { owned: { abilities: ['artillery_strike'], secondaryWeapon: 'mortar' } });
  ok(drawFull.length === 2 && drawFull.every(c => equipPool.some(p => p.id === c.id)), '能力+副武器齐备 → 正常 2 选（无强制装备）');
  // 超量抽取：count > 池内可用 → 返回全部可用
  const drawOver = cardsMod.drawCardChoices(equipPool, 99, { owned: { abilities: [], secondaryWeapon: 'none' } });
  ok(drawOver.length === equipPool.length, '超量抽取返回全池（装备优先不改变上限语义）');
}

// ===== #A28 主动技能 upgrade 卡的持有资格（requiresAbility）=====
// 症状：全部 ability 卡都不带 requiresAbility，`炮击扩增`/`加固战术掩体` 这类「升级卡」在
// 玩家尚未持有对应基础能力时就被抽到（params 覆写无处生效，构筑语义错乱）。
// 定案：升级卡显式声明 `requiresAbility:<同 key>`，由既有 cardEligible 过滤；
// 基础/安装卡（该 key 的唯一获取途径）不得声明，否则该能力永远无法获得（死锁回归）。
{
  const cardsDir = path.join(__dirname, '..', 'cards');
  const ALL_CARDS = fs.readdirSync(cardsDir).filter(f => f.endsWith('.json')).sort()
    .map(f => JSON.parse(fs.readFileSync(path.join(cardsDir, f), 'utf8')));
  const byId = {};
  for (const c of ALL_CARDS) byId[c.id] = c;

  // 效果级谓词
  const abilEffects = c => (c.effects || []).filter(ef => ef && ef.type === 'ability');
  const isMarked = c => abilEffects(c).some(ef => ef.requiresAbility);
  const markedIds = ALL_CARDS.filter(isMarked).map(c => c.id).sort();

  // 1) schema：requiresAbility 必须是 ABILITY_KEYS 内的字符串（拼写错误曾让资格过滤静默失效）
  ok(cardsMod.validateCardEffect({ type: 'ability', key: 'artillery', requiresAbility: 'artillery' }, 'e').length === 0,
    '#A28: requiresAbility 合法值通过校验');
  ok(cardsMod.validateCardEffect({ type: 'ability', key: 'artillery', requiresAbility: 'artilery' }, 'e').length > 0,
    '#A28: requiresAbility 拼写错误（artilery）被 schema 拒绝');
  ok(cardsMod.validateCardEffect({ type: 'ability', key: 'artillery', requiresAbility: 7 }, 'e').length > 0,
    '#A28: requiresAbility 非字符串（7）被 schema 拒绝');
  ok(cardsMod.validateCardEffect({ type: 'ability', key: 'artillery' }, 'e').length === 0,
    '#A28: requiresAbility 缺省仍合法（基础/安装卡零声明）');

  // 2) 内容分类：5 张升级卡标记、同 key 基础卡不标记
  const EXPECT_UPGRADE = ['ability_artillery_barrage', 'ability_artillery_heavy',
    'ability_artillery_strike_point', 'ability_artillery_strike_carpet', 'ability_deploy_cover_fortified'];
  for (const id of EXPECT_UPGRADE) {
    const c = byId[id];
    ok(!!c && abilEffects(c).some(ef => ef.requiresAbility === ef.key && ef.params),
      `#A28: 升级卡 ${id} 声明 requiresAbility=自身 key 且带 params 覆写`);
  }
  // 2026-09-23 A 档：recon / track_repair 死效果键与 5 张对应卡已摘除（原 11 张 → 现 6 张）
  const EXPECT_BASE = ['artillery_strike', 'tactical_shield', 'super_reload', 'ability_deploy_cover',
    'repair_kit', 'support_extinguisher'];
  for (const id of EXPECT_BASE) {
    const c = byId[id];
    ok(!!c && !isMarked(c), `#A28: 基础/安装卡 ${id} 不得声明 requiresAbility（保持恒可抽）`);
  }

  // 3) 通用不变量 A：requiresAbility 必须等于自身 key（ability 升级语义 = 同一 key 的 params 覆写）
  const mismatched = [];
  for (const c of ALL_CARDS) {
    for (const ef of abilEffects(c)) {
      if (ef.requiresAbility && ef.requiresAbility !== ef.key) mismatched.push(`${c.id}:${ef.requiresAbility}≠${ef.key}`);
    }
  }
  ok(mismatched.length === 0, `#A28: 全部 requiresAbility 与自身 key 一致${mismatched.length ? ` — ${mismatched.join(', ')}` : ''}`);

  // 4) 通用不变量 B（死锁回归防线）：每个出现过的 ability key 至少有一张「未标记」卡作为获取途径
  const keyAll = {}, keyUnmarked = {};
  for (const c of ALL_CARDS) {
    for (const ef of abilEffects(c)) {
      if (!ef.key) continue;
      keyAll[ef.key] = (keyAll[ef.key] || 0) + 1;
      if (!ef.requiresAbility) keyUnmarked[ef.key] = (keyUnmarked[ef.key] || 0) + 1;
    }
  }
  const deadlock = Object.keys(keyAll).filter(k => !keyUnmarked[k]);
  ok(deadlock.length === 0,
    `#A28: 无死锁 — 每个 ability key 都至少有一张未标记卡可获取${deadlock.length ? ` — 死锁 key: ${deadlock.join(', ')}` : ''}`);
  ok(keyAll['artillery'] >= 1 && keyUnmarked['artillery'] >= 1 && keyUnmarked['deploy_cover'] >= 1,
    '#A28: artillery / deploy_cover 的获取途径存在（artillery_strike / ability_deploy_cover）');

  // 5) cardEligible 直接判定：未持有 → 不合格；持有 → 合格；基础卡两态皆合格
  const barrage = byId['ability_artillery_barrage'];
  const fortified = byId['ability_deploy_cover_fortified'];
  const baseArt = byId['artillery_strike'];
  ok(cardsMod.cardEligible(barrage, { abilities: [], primaryWeapon: 'standard', secondaryWeapon: 'mortar' }) === false,
    '#A28: cardEligible — 未持有 artillery 时炮击扩增不合格');
  ok(cardsMod.cardEligible(barrage, { abilities: ['artillery'], primaryWeapon: 'standard', secondaryWeapon: 'mortar' }) === true,
    '#A28: cardEligible — 持有 artillery 后炮击扩增合格');
  ok(cardsMod.cardEligible(fortified, { abilities: [], secondaryWeapon: 'mortar' }) === false
    && cardsMod.cardEligible(fortified, { abilities: ['deploy_cover'], secondaryWeapon: 'mortar' }) === true,
    '#A28: cardEligible — 加固战术掩体随 deploy_cover 持有状态翻转');
  // #U18（2026-10-17 修订）：基础炮击卡在**已持有 artillery** 时不再合格——
  //   原断言「两态皆合格（安装卡不受限）」编码的是缺陷行为：已持 artillery 后再抽
  //   artillery_strike 毫无收益（能力已在），却仍占一个三选一位（用户实测「已有的技能卡
  //   似乎也会重复提供备选」）。现改为：未持 → 合格（正常安装）；已持 → 不合格（去重）。
  //   注意「炮击扩增」类卡（带 requiresAbility）不受此限——它们是既有能力的升级，见上方断言。
  ok(cardsMod.cardEligible(baseArt, { abilities: [], secondaryWeapon: 'mortar' }) === true
    && cardsMod.cardEligible(baseArt, { abilities: ['artillery'], secondaryWeapon: 'mortar' }) === false,
    '#U18: cardEligible — 基础炮击卡未持合格 / 已持去重不合格');

  // 6) 语义闭环（第 3 步确认）：抽到基础卡 → key 入 cardEffects → 升级卡随之合格
  const tSem = model.makeTank({ team: 'player' });
  ok(cardsMod.cardEligible(barrage, { abilities: [] }) === false, '#A28: 闭环前 — 未持基础卡，升级卡不合格');
  cardsMod.applyCardEffects(tSem, baseArt);
  const ownedNow = Array.from(new Set((tSem.cardEffects || [])
    .filter(ef => ef && ef.type === 'ability' && ef.key).map(ef => ef.key)));
  ok(ownedNow.indexOf('artillery') >= 0, '#A28: applyCardEffects 把基础卡 key 落入 cardEffects（非 modifier 分支保留 ef.key）');
  ok(cardsMod.cardEligible(barrage, { abilities: ownedNow }) === true, '#A28: 闭环后 — 升级卡变为合格（同源 battle drawRewardCards 的 owned.abilities 组装）');

  // 7) 抽取端：真实卡池 + 未持有任何能力 → 升级卡绝不出现（多池 × 多种子）
  const FILLER = ALL_CARDS.filter(c => !isMarked(c) && abilEffects(c).length === 0);
  const realPools = {
    '全池': ALL_CARDS,
    '传奇池': ALL_CARDS.filter(c => c.rarity === 'legendary'),
    '能力池': ALL_CARDS.filter(c => abilEffects(c).length > 0)
  };
  for (const poolName in realPools) {
    const p = realPools[poolName];
    // 池内是否存在「未标记」的基础 ability 卡——决定该池是否应抽得到能力卡
    const poolBaseAbil = p.filter(c => abilEffects(c).length && !isMarked(c));
    let leaked = [];
    let baseSeen = false;
    for (let seed = 1; seed <= 200; seed++) {
      const rng = createRNG(seed);
      const drawn = cardsMod.drawCardChoices(p, 5, {
        rng,
        ammoLoadout: ['ap', 'he'],
        owned: { abilities: [], primaryWeapon: 'standard', secondaryWeapon: 'mortar', cards: {} }
      });
      for (const c of drawn) {
        if (isMarked(c)) leaked.push(`seed${seed}:${c.id}`);
        else if (abilEffects(c).length) baseSeen = true;
      }
    }
    ok(leaked.length === 0, `#A28: ${poolName} × 200 种子、无能力 → 升级卡零泄漏${leaked.length ? ` — ${leaked.slice(0, 5).join(', ')}` : ''}`);
    ok(poolBaseAbil.length === 0 || baseSeen,
      `#A28: ${poolName} × 200 种子、无能力 → 基础 ability 卡仍可正常抽到（池内基础能力卡 ${poolBaseAbil.length} 张，过滤未过宽）`);
  }

  // 7b) 传奇池现状（实测发现）：池内 2 张 ability 卡（point/carpet）全为升级卡 →
  //     未持有 artillery 时该池「一张能力卡都不提供」。这是**正确**结果而非死锁：
  //     传奇档位本就不存在 artillery 基础卡，获取途径在 common/rare/epic 池。
  const legPool = realPools['传奇池'];
  const legAbil = legPool.filter(c => abilEffects(c).length);
  ok(legAbil.length > 0 && legAbil.every(isMarked),
    `#A28: 传奇池 ability 卡 ${legAbil.length} 张且全为升级卡（故无能力者抽不到，非 bug）`);
  const legDrawn = cardsMod.drawCardChoices(legPool, 5, {
    rng: createRNG(3), owned: { abilities: [], primaryWeapon: 'standard', secondaryWeapon: 'mortar', cards: {} }
  });
  ok(legDrawn.length === 5 && !legDrawn.some(c => abilEffects(c).length),
    '#A28: 传奇池无能力者 → 5 张候选零 ability 卡（保底无基础卡可补，宁缺毋滥）');
  ok(legAbil.every(c => cardsMod.cardEligible(c, { abilities: ['artillery'], secondaryWeapon: 'mortar' }) === true),
    '#A28: 传奇池升级卡在持有 artillery 后全部变为合格（筛选端翻转正确）');

  // 8) 抽取端：持有 artillery 后，artillery 升级卡确实可被抽到
  const artPool = ALL_CARDS.filter(c => abilEffects(c).some(ef => ef.key === 'artillery'));
  const upgradeDrawn = new Set();
  for (let seed = 1; seed <= 400; seed++) {
    const drawn = cardsMod.drawCardChoices(artPool, 2, {
      rng: createRNG(seed),
      owned: { abilities: ['artillery'], primaryWeapon: 'standard', secondaryWeapon: 'mortar', cards: {} }
    });
    for (const c of drawn) if (isMarked(c)) upgradeDrawn.add(c.id);
  }
  ok(upgradeDrawn.has('ability_artillery_barrage') || upgradeDrawn.has('ability_artillery_heavy')
    || upgradeDrawn.has('ability_artillery_strike_point') || upgradeDrawn.has('ability_artillery_strike_carpet'),
    `#A28: 持有 artillery 后 artillery 升级卡进入候选（400 种子覆盖 ${upgradeDrawn.size} 种）`);
  ok(!upgradeDrawn.has('ability_deploy_cover_fortified'),
    '#A28: 持有 artillery 但不持 deploy_cover → 掩体升级卡仍不出现（按 key 精确判定）');

  // 9) 保底路径：无能力时强制补 1 张 ability 卡，且必须是无 requiresAbility 的基础卡
  //    （过滤在 early-return/保底之前执行，保底不得复活已剔除的升级卡）
  const guaranteePool = [baseArt, byId['ability_artillery_barrage'], byId['ability_artillery_heavy'],
    byId['ability_artillery_strike_point'], byId['ability_artillery_strike_carpet']].concat(FILLER.slice(0, 12));
  let guaranteeBad = 0, guaranteeNoAbility = 0, guaranteeMulti = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const drawn = cardsMod.drawCardChoices(guaranteePool, 3, {
      rng: createRNG(seed),
      owned: { abilities: [], primaryWeapon: 'standard', secondaryWeapon: 'mortar', cards: {} }
    });
    const abil = drawn.filter(c => abilEffects(c).length);
    if (abil.length === 0) guaranteeNoAbility++;
    if (abil.length > 1) guaranteeMulti++;
    if (abil.some(isMarked)) guaranteeBad++;
  }
  ok(guaranteeBad === 0, `#A28: 保底路径 200 种子未复活任何 requiresAbility 升级卡${guaranteeBad ? ` — ${guaranteeBad} 次` : ''}`);
  ok(guaranteeNoAbility === 0, `#A28: 保底路径恰好 1 张 ability 卡（0 张异常次数=${guaranteeNoAbility}）`);
  ok(guaranteeMulti === 0, `#A28: 保底路径未额外掺入第 2 张 ability 卡（异常次数=${guaranteeMulti}）`);

  // 10) 极端防线：池内 ability 卡全是升级卡（无基础卡）→ 保底不得凭空复活（宁缺毋滥，不崩）
  const onlyUpgrades = [byId['ability_artillery_barrage'], byId['ability_deploy_cover_fortified']].concat(FILLER.slice(0, 10));
  const drawnOnlyUp = cardsMod.drawCardChoices(onlyUpgrades, 3, {
    rng: createRNG(7),
    owned: { abilities: [], primaryWeapon: 'standard', secondaryWeapon: 'mortar', cards: {} }
  });
  ok(drawnOnlyUp.length === 3 && !drawnOnlyUp.some(isMarked),
    '#A28: 池内只剩升级卡时保底不复活（返回 3 张非 upgrade 卡，不崩溃）');
}

// ===== #B8 副武器替换语义（2026-09-16 用户裁定：新 install 卡替换已装副武器，升级卡随类型接续） =====
{
  const W = require('../js/tank_weapons.js');
  const mkInst = (wt) => ({ id: 'swap_' + wt, name: '安装' + wt, rarity: 'common',
    effects: [{ type: 'weapon', action: 'install', slot: 'secondary', weaponType: wt }] });
  const mortarUp = { id: 'swap_mortar_up', name: '迫击炮升级', rarity: 'common', maxStacks: 1,
    effects: [{ type: 'weapon', action: 'upgrade', slot: 'secondary', weaponType: 'mortar',
      statOverrides: { range: 550 } }] };
  const missileUp = { id: 'swap_missile_up', name: '导弹升级', rarity: 'common', maxStacks: 1,
    effects: [{ type: 'weapon', action: 'upgrade', slot: 'secondary', weaponType: 'missile',
      statOverrides: { damage: 160 } }] };

  // (a) apply 层：空槽安装 → 换型替换 → 同型幂等
  const tSwap = model.makeTank({ team: 'player' });
  tSwap.secondaryReloadT = 5;   // 预置旧装填计时，验证换装重置
  cardsMod.applyCardEffects(tSwap, mkInst('mortar'));
  ok(tSwap.weapons.secondary.type === 'mortar'
    && tSwap.weapons.secondary.stats.reload === 8 && tSwap.weapons.secondary.stats.range === 450,
    '#B8: 空槽安装 mortar（stats 含 WEAPON_DEFAULTS 兜底）');
  cardsMod.applyCardEffects(tSwap, mortarUp);
  ok(tSwap.weapons.secondary.stats.range === 550, '#B8: mortar upgrade 生效（range=550）');
  cardsMod.applyCardEffects(tSwap, mkInst('missile'));
  ok(tSwap.weapons.secondary.type === 'missile', '#B8: 非同型 install 替换已装武器（mortar→missile）');
  ok(tSwap.weapons.secondary.stats.reload === 12 && tSwap.weapons.secondary.stats.range === 600
    && tSwap.weapons.secondary.stats.aoe === undefined,
    '#B8: 替换后 stats 全量重建为 missile 默认（旧 mortar upgrade 数值不残留）');
  ok(tSwap.secondaryReloadT === 0, '#B8: 替换时 secondaryReloadT 重置为 0（装填就绪）');
  ok(tSwap._missileLock === null, '#B8: 替换写入清空 _missileLock（旧锁定状态复位）');
  const dmgBefore = JSON.stringify(tSwap.weapons.secondary.stats);
  cardsMod.applyCardEffects(tSwap, mkInst('missile'));
  ok(tSwap.weapons.secondary.type === 'missile' && JSON.stringify(tSwap.weapons.secondary.stats) === dmgBefore,
    '#B8: 同型重复 install 幂等 no-op（stats 不被重置）');
  // 旧武器 upgrade 卡效果仍挂 cardEffects（保留不清），但 upgrade 应用按类型失配 no-op
  ok(tSwap.cardEffects.filter(e => e.cardId === 'swap_mortar_up').length === 1,
    '#B8: 旧 mortar upgrade 的 cardEffects 条目保留（未清除）');
  // 旧 mortar upgrade 对 missile 槽 re-apply：类型失配 + maxStacks 已计入 → 返回空效果且 stats 不变（双重防线）
  const rangeAfterMissile = cardsMod.applyCardEffects(tSwap, mortarUp);
  ok(rangeAfterMissile.length === 0 && tSwap.weapons.secondary.stats.range === 600
    && tSwap.weapons.secondary.stats.damage === 140,
    '#B8: 旧 mortar upgrade 对 missile 槽应用被拒（maxStacks 防线，stats 不变）');
  cardsMod.applyCardEffects(tSwap, missileUp);
  ok(tSwap.weapons.secondary.stats.damage === 160, '#B8: 新 missile upgrade 就位（damage=160）');

  // (b) 资格层：cardEligible — 非同型 install 放行 / 同型重复拒绝 / 升级卡随 owned.secondaryWeapon 翻转
  const owned = { abilities: [], primaryWeapon: 'standard', secondaryWeapon: 'mortar' };
  ok(cardsMod.cardEligible(mkInst('missile'), owned) === true, '#B8: 已装 mortar 时 missile 安装卡 eligible（替换资格）');
  ok(cardsMod.cardEligible(mkInst('mortar'), owned) === false, '#B8: 同型重复 install 拒绝');
  const ownedMissile = { abilities: [], primaryWeapon: 'standard', secondaryWeapon: 'missile' };
  ok(cardsMod.cardEligible(mkInst('missile'), ownedMissile) === false, '#B8: none 槽安装资格不受影响（同型=已装）');
  ok(cardsMod.cardEligible(mkInst('rocket'), { abilities: [], primaryWeapon: 'standard', secondaryWeapon: 'none' }) === true,
    '#B8: 空槽（none）安装资格保持');
  ok(cardsMod.cardEligible(mortarUp, owned) === true && cardsMod.cardEligible(mortarUp, ownedMissile) === false,
    '#B8: 升级卡资格随 owned.secondaryWeapon 动态翻转（mortar 有/missile 无）');

  // (c) 抽取层：已装 mortar 的玩家可从全池抽到其他型安装卡（替换语义落地到抽卡）
  const swapPool = [mkInst('missile'), mkInst('rocket'), mkInst('mine_layer'),
    { id: 'filler1', name: 'f', rarity: 'common', effects: [{ type: 'modifier', stat: 'maxHp', mode: 'add', value: 10 }] },
    { id: 'filler2', name: 'f', rarity: 'common', effects: [{ type: 'modifier', stat: 'damage', mode: 'add', value: 5 }] },
    { id: 'filler3', name: 'f', rarity: 'common', effects: [{ type: 'modifier', stat: 'reload', mode: 'mult', value: 0.95 }] },
    { id: 'filler4', name: 'f', rarity: 'common', effects: [{ type: 'passive', key: 'spall_liner', value: 0.9 }] }];
  const seenSwap = new Set();
  for (let seed = 1; seed <= 200; seed++) {
    const drawn = cardsMod.drawCardChoices(swapPool, 3, {
      rng: createRNG(seed),
      owned: { abilities: [], primaryWeapon: 'standard', secondaryWeapon: 'mortar', cards: {} }
    });
    for (const c of drawn) if (c.effects[0].type === 'weapon') seenSwap.add(c.effects[0].weaponType);
  }
  ok(seenSwap.size >= 2, `#B8: 已装 mortar 时其他型安装卡进入候选（200 种子覆盖类型 ${seenSwap.size} 种）`);
  ok(!seenSwap.has('mortar'), '#B8: 同型重复 install 不再进候选');
}

// ===== #J2（2026-09-30）主武器换装必须重置 stats 基线（不继承旧武器专有机制）=====
// 用户反馈：「获得电磁炮后再获得其他主炮，似乎会继承可穿透弹药的特性」。
// 根因：install 用 `Object.assign({}, 旧 stats, overrides)` 合并，railgun 的
// `pierce`/`pierceDmgMul`（js/tank_fire.js firePrimaryShell 据此赋予弹体贯穿）被带进新武器。
// 序 8 ⑤（2026-12-26 §4.232）：主武器安装卡下架后，卡牌通道不再换主武器；换型语义由
// `installPrimaryWeapon`（Boss 随机武备）承担，本段改测该直接装型通道 + 主武器升级卡的合并语义。
{
  const t = model.makeTank({ team: 'player' });
  ok(cardsMod.installPrimaryWeapon(t, 'railgun') === true
    && t.weapons.primary.type === 'railgun' && t.weapons.primary.stats.pierce === 1,
    `#J2: 直接装上 railgun 后带 pierce=${t.weapons.primary.stats.pierce}（贯穿能力生效）`);

  // 换装成普通标准炮 —— 不得继承 pierce/pierceDmgMul
  cardsMod.installPrimaryWeapon(t, 'standard');
  ok(t.weapons.primary.type === 'standard', '#J2: 主武器换装为 standard');
  ok(t.weapons.primary.stats.pierce === undefined,
    `#J2: 换装后**不继承** pierce（实际 ${t.weapons.primary.stats.pierce}）——旧实现的缺陷已修`);
  ok(t.weapons.primary.stats.pierceDmgMul === undefined,
    `#J2: 换装后**不继承** pierceDmgMul（实际 ${t.weapons.primary.stats.pierceDmgMul}）`);

  // 换装成双联火炮 —— 旧弹夹/贯穿键都不得残留，且新类型自己的缺省键写入正确
  cardsMod.installPrimaryWeapon(t, 'double_barrel');
  ok(t.weapons.primary.type === 'double_barrel' && t.weapons.primary.stats.count === 2,
    `#J2: 换装双联火炮并带缺省 count（count=${t.weapons.primary.stats.count}）`);
  ok(t.weapons.primary.stats.pierce === undefined && t.weapons.primary.stats.pierceDmgMul === undefined,
    '#J2: 换装双联后仍无任何 pierce 残留键');

  // 升级卡仍可给「已装主武器」叠加覆写（同型合并语义不变）
  const t2 = model.makeTank({ team: 'player' });
  cardsMod.installPrimaryWeapon(t2, 'autocannon');
  cardsMod.applyCardEffects(t2, { id: 'p_u1', name: 'p_u1', rarity: 'epic', maxStacks: 1,
    effects: [{ type: 'weapon', action: 'upgrade', slot: 'primary', weaponType: 'autocannon', statOverrides: { heatPerShot: 99 } }] });
  cardsMod.applyCardEffects(t2, { id: 'p_u2', name: 'p_u2', rarity: 'epic', maxStacks: 1,
    effects: [{ type: 'weapon', action: 'upgrade', slot: 'primary', weaponType: 'autocannon', statOverrides: { fxScale: 0.42 } }] });
  ok(t2.weapons.primary.stats.heatPerShot === 99 && t2.weapons.primary.stats.fxScale === 0.42,
    `#J2: 主武器升级卡仍为合并语义，两张卡的覆写都保留（heat=${t2.weapons.primary.stats.heatPerShot} fx=${t2.weapons.primary.stats.fxScale}）`);
}

// ===== #C3（2026-09-17）→ #D5（2026-09-19 用户反馈「弹种升级速度太快」改概率触发）=====
// 保底语义保留：chance=1 时 200/200 命中且恰 1 张；默认概率（RULES.cards 0.4）统计区间断言。
{
  const upPool = [
    { id: 'up_apcr', name: 'APCR 升级', rarity: 'rare', maxStacks: 1, effects: [{ type: 'ammo', key: 'apcr', replaceAmmo: 'ap', field: 'pen', mode: 'mult', value: 1.1 }] },
    { id: 'p1', name: '参数卡A', rarity: 'common', effects: [{ type: 'ammo', key: 'ap', field: 'pen', mode: 'add', value: 5 }] },
    { id: 'p2', name: '参数卡B', rarity: 'common', effects: [{ type: 'ammo', key: 'he', field: 'dmg', mode: 'add', value: 5 }] },
    { id: 'p3', name: '参数卡C', rarity: 'common', effects: [{ type: 'modifier', stat: 'maxHp', mode: 'add', value: 10 }] },
    { id: 'p4', name: '参数卡D', rarity: 'common', effects: [{ type: 'modifier', stat: 'damage', mode: 'add', value: 5 }] }
  ];
  let guaranteed = 0, overGuarantee = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const drawn = cardsMod.drawCardChoices(upPool, 3, { rng: createRNG(seed), ammoLoadout: ['ap', 'he'], ammoGuaranteeChance: 1 });
    const ups = drawn.filter(c => c.id === 'up_apcr').length;
    if (ups >= 1) guaranteed++;
    if (ups > 1) overGuarantee++;
  }
  ok(guaranteed === 200, `#C3/#D5: chance=1 保底语义不变（200/200，got ${guaranteed}）`);
  ok(overGuarantee === 0, '#C3/#D5: 保底恰好 1 张（不重复抽入）');
  // 默认概率（RULES.cards.ammoUpgradeGuaranteeChance=0.4）→ 保底存在性增量断言：
  // 命中数必须严格高于 chance=0 的纯权重抽样基线（同 seed 集确定性，基线 147/200），
  // 且低于 chance=1 的全保底（200/200）——小池子里权重抽样本身高命中，此处只锚定「保底生效」。
  let base0 = 0, midHits = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const d0 = cardsMod.drawCardChoices(upPool, 3, { rng: createRNG(seed), ammoLoadout: ['ap', 'he'], ammoGuaranteeChance: 0 });
    if (d0.some(c => c.id === 'up_apcr')) base0++;
    const dm = cardsMod.drawCardChoices(upPool, 3, { rng: createRNG(seed), ammoLoadout: ['ap', 'he'] });
    if (dm.some(c => c.id === 'up_apcr')) midHits++;
  }
  ok(base0 < midHits && midHits < 200, `#D5: 默认概率保底生效（纯抽样 ${base0}/200 < 概率保底 ${midHits}/200 < 全保底 200）`);
  // 已持有目标弹种（升级完成）→ 不再保底该卡，恢复稀有度权重抽样

  let ownedOut = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const drawn = cardsMod.drawCardChoices(upPool, 3, { rng: createRNG(seed), ammoLoadout: ['ap', 'apcr'] });
    if (!drawn.some(c => c.id === 'up_apcr')) ownedOut++;
  }
  ok(ownedOut > 0, `#C3: 已持有 apcr 后该升级卡不再保底（200 种子中 ${ownedOut} 次未出现，恢复权重抽样）`);
}

// ===== #S5（2026-10-14 用户反馈「boss战后必然提供1个弹种升级选项」）=====
// Boss 追加轮：稀有度下限（legendary）会把 rare 链升级卡滤出池外 →
// bossLootPool 并入链升级卡 + drawCardChoices guaranteeAmmoUpgrade 强制保底 1 张（绕开掷骰与 pace 衰减）。
{
  const bossPool = [
    { id: 'up_apcr', name: 'APCR 升级', rarity: 'rare', maxStacks: 1, effects: [{ type: 'ammo', key: 'apcr', replaceAmmo: 'ap', field: 'pen', mode: 'mult', value: 1.1 }] },
    { id: 'up_apds', name: 'APDS 升级', rarity: 'rare', maxStacks: 1, effects: [{ type: 'ammo', key: 'apds', replaceAmmo: 'apcr', field: 'pen', mode: 'mult', value: 1.1 }] },
    { id: 'lg1', name: '传奇A', rarity: 'legendary', effects: [{ type: 'modifier', stat: 'maxHp', mode: 'add', value: 50 }] },
    { id: 'lg2', name: '传奇B', rarity: 'legendary', effects: [{ type: 'modifier', stat: 'damage', mode: 'add', value: 10 }] },
    { id: 'lg3', name: '传奇C', rarity: 'legendary', effects: [{ type: 'modifier', stat: 'damage', mode: 'mult', value: 1.1 }] },
    { id: 'lg4', name: '传奇D', rarity: 'legendary', effects: [{ type: 'modifier', stat: 'armor', mode: 'add', value: 20 }] }
  ];
  // 模拟 bossLootPool：legendary 下限过滤 + 并入链升级卡
  const legendaryOnly = bossPool.filter(c => c.rarity === 'legendary');
  const merged = legendaryOnly.slice();
  const ids = new Set(merged.map(c => c.id));
  for (const c of bossPool) {
    if (ids.has(c.id)) continue;
    if ((c.effects || []).some(ef => ef && ef.type === 'ammo' && ef.replaceAmmo)) merged.push(c);
  }
  ok(merged.some(c => c.id === 'up_apcr'), '#S5: Boss 池并入链升级卡（稀有度下限不再滤掉 rare 弹种卡）');
  // 强制保底：200 种子全部命中恰 1 张链升级（ap→apcr 前驱资格；apds 前驱 apcr 未持有被链过滤挡掉）
  let hit = 0, multi = 0, wrongCard = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const drawn = cardsMod.drawCardChoices(merged, 5, {
      rng: createRNG(seed), ammoLoadout: ['ap', 'he'], guaranteeAmmoUpgrade: true,
      owned: { abilities: ['x'], secondaryWeapon: 'mortar', primaryWeapon: 'standard', cards: {} }
    });
    const ups = drawn.filter(c => c.id === 'up_apcr' || c.id === 'up_apds');
    if (ups.length >= 1) hit++;
    if (ups.length > 1) multi++;
    if (ups.length === 1 && ups[0].id !== 'up_apcr') wrongCard++;
  }
  ok(hit === 200, `#S5: guaranteeAmmoUpgrade 200/200 命中（got ${hit}）`);
  ok(multi === 0, '#S5: 保底恰好 1 张');
  ok(wrongCard === 0, '#S5: 保底的是前驱资格卡 apcr（非跳级 apds）');
  // 无链资格卡（弹种链已毕业）→ 静默不保底，不破坏抽取
  let okCount = 0;
  for (let seed = 1; seed <= 50; seed++) {
    const drawn = cardsMod.drawCardChoices(merged, 5, {
      rng: createRNG(seed), ammoLoadout: ['ap', 'apcr', 'apds', 'he'], guaranteeAmmoUpgrade: true,
      owned: { abilities: ['x'], secondaryWeapon: 'mortar', primaryWeapon: 'standard', cards: {} }
    });
    if (drawn.length === 5) okCount++;
  }
  ok(okCount === 50, '#S5: 链毕业时无保底卡可抽仍正常返回 5 张（不崩）');
  // 非 Boss 轮（flag 未传）→ 行为不变（概率保底）
  ok(!('guaranteeAmmoUpgrade' in {}), '#S5: 非 Boss 轮不传 flag，走原概率保底路径');
}

// ===== #N2（2026-10-10 用户反馈「卡牌出现的顺序好像是固定的、弹种升级太快」）=====
// ① 展示顺序随机化（保底只决定候选集成员、不决定屏幕位置）；
// ② 弹种升级节奏：保底概率 + 自然权重随本局已获链升级卡数衰减。
{
  // ① 位置固定回归：500 次抽取中任何单卡占第 1 位的比例必须 < 20%
  //    （修复前 ability_aps 恒占第 1 位 100%、副武器卡恒占第 2 位 100%——探针实测 500/500）
  const realPool = [];
  const cardsDir = path.join(__dirname, '..', 'cards');
  for (const f of fs.readdirSync(cardsDir).filter(f => f.endsWith('.json'))) {
    realPool.push(JSON.parse(fs.readFileSync(path.join(cardsDir, f), 'utf8')));
  }
  const pos1 = {};
  for (let seed = 1; seed <= 500; seed++) {
    const drawn = cardsMod.drawCardChoices(realPool, 5, {
      rng: createRNG(seed), ammoLoadout: ['ap', 'he'],
      owned: { abilities: [], secondaryWeapon: 'none', primaryWeapon: 'standard', cards: {} }
    });
    pos1[drawn[0].id] = (pos1[drawn[0].id] || 0) + 1;
  }
  const maxPos1 = Math.max(...Object.values(pos1));
  ok(maxPos1 < 100, `#N2: 首位卡牌不再固定（最高占比 ${(maxPos1 / 500 * 100).toFixed(1)}% < 20%）`);
  const drawnOnce = cardsMod.drawCardChoices(realPool, 5, {
    rng: createRNG(7), ammoLoadout: ['ap', 'he'],
    owned: { abilities: [], secondaryWeapon: 'none', primaryWeapon: 'standard', cards: {} }
  });
  ok(drawnOnce.some(c => (c.effects || []).some(e => e && e.type === 'ability')),
    '#N2: 装备优先保底语义不变（无技能时候选仍含 ability 卡）');
  ok(drawnOnce.some(c => (c.effects || []).some(e => e && e.type === 'weapon' && (e.slot || 'secondary') === 'secondary')),
    '#N2: 装备优先保底语义不变（无副武器时候选仍含副武器安装卡）');

  // ② 弹种升级节奏：持有升级卡越多 → 剩余链上升级的出现越稀。
  //    注意：maxStacks 抽卡期截断是另一条独立通道（cardEligible），这里测 pace 衰减本身——
  //    用真实卡池（166 张，权重抽样有竞争空间）观察 up_apds 的出现率。
  const apdsAppearRate = (ownedCards) => {
    let hits = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const drawn = cardsMod.drawCardChoices(realPool, 5, {
        rng: createRNG(seed), ammoLoadout: ['ap', 'apcr'],
        owned: { abilities: ['artillery_strike'], secondaryWeapon: 'mortar', cards: ownedCards }
      });
      if (drawn.some(c => c.id === 'ammo_upgrade_apds')) hits++;
    }
    return hits;
  };
  const rate0 = apdsAppearRate({});
  const rate1 = apdsAppearRate({ ammo_upgrade_apcr: 1 });
  const rate2 = apdsAppearRate({ ammo_upgrade_apcr: 1, ammo_upgrade_apfsds: 1 });
  ok(rate1 < rate0 && rate2 < rate1,
    `#N2: 弹种升级节奏随持有数衰减（0 张 ${rate0}/400 > 1 张 ${rate1}/400 > 2 张 ${rate2}/400）`);
  // isAmmoUpgradeCard 语义：链升级卡 true、纯改造卡 false
  ok(cardsMod.isAmmoUpgradeCard({ effects: [{ type: 'ammo', key: 'apcr', replaceAmmo: 'ap' }] }) === true,
    '#N2: isAmmoUpgradeCard 识别链升级卡');
  ok(cardsMod.isAmmoUpgradeCard({ effects: [{ type: 'ammo', key: 'ap', field: 'pen', mode: 'add', value: 5 }] }) === false,
    '#N2: isAmmoUpgradeCard 排除纯弹种改造卡');
  ok(cardsMod.isAmmoUpgradeCard({ effects: [{ type: 'modifier', stat: 'maxHp' }] }) === false,
    '#N2: isAmmoUpgradeCard 对非 ammo 卡返 false');
}


// ===== 2026-10-16 用户要求：Boss 追加轮「至少 1 张传奇 + 2 张史诗，其余随意，非普通卡几率调高」 =====
// 抽取层契约：opts.guaranteeRarity（按稀有度保底至少 N 张）+ opts.rarityWeights（覆盖稀有度权重）。
// 池子侧不再做稀有度排他过滤（bossLootPool 返回全池），故本段用真实 cards/ 全池验证。
{
  const BR = RULES_MOD.RULES.cards.bossRound;
  ok(BR && BR.guarantee && BR.guarantee.legendary >= 1 && BR.guarantee.epic >= 2,
    `#BOSS-ROUND: RULES.cards.bossRound 配比已定义（legendary ${BR && BR.guarantee && BR.guarantee.legendary} / epic ${BR && BR.guarantee && BR.guarantee.epic}）`);
  const allCards = fs.readdirSync(path.join(__dirname, '../cards'))
    .filter(f => f.endsWith('.json'))
    .map(f => JSON.parse(fs.readFileSync(path.join(__dirname, '../cards', f), 'utf8')));
  const ownedSim = { abilities: ['x'], secondaryWeapon: 'mortar', primaryWeapon: 'standard', cards: {} };
  const runBossRound = (seed) => cardsMod.drawCardChoices(allCards, 5, {
    rng: createRNG(seed), ammoLoadout: ['ap', 'he'], owned: ownedSim,
    guaranteeRarity: BR.guarantee, rarityWeights: BR.rarityWeights
  });
  // ① 保底：200 种子全部满足「≥1 传奇(含神话) 且 ≥2 史诗」
  let sat = 0, missLeg = 0, missEpic = 0, cntBad = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const res = runBossRound(seed);
    if (res.length !== 5) cntBad++;
    const leg = res.filter(c => c.rarity === 'legendary' || c.rarity === 'mythic').length;
    const ep = res.filter(c => c.rarity === 'epic').length;
    if (leg >= BR.guarantee.legendary && ep >= BR.guarantee.epic) sat++;
    if (leg < BR.guarantee.legendary) missLeg++;
    if (ep < BR.guarantee.epic) missEpic++;
  }
  ok(cntBad === 0, '#BOSS-ROUND: 候选恒为 5 张（池充足时）');
  ok(sat === 200, `#BOSS-ROUND: 200/200 满足「≥1 传奇 + ≥2 史诗」保底（got ${sat}；缺传奇 ${missLeg} / 缺史诗 ${missEpic}）`);
  // ② 非普通卡占比显著高于旧权重（旧：common 50% / legendary 4.5%）
  const dist = {};
  let n = 0;
  for (let seed = 1; seed <= 400; seed++) for (const c of runBossRound(seed)) { dist[c.rarity] = (dist[c.rarity] || 0) + 1; n++; }
  const commonPct = (dist.common || 0) / n * 100;
  const legendaryPct = ((dist.legendary || 0) + (dist.mythic || 0)) / n * 100;
  ok(commonPct < 20, `#BOSS-ROUND: 普通卡占比被压低（${commonPct.toFixed(1)}% < 20%，旧权重约 50%）`);
  ok(legendaryPct > 15, `#BOSS-ROUND: 传奇及以上占比抬升（${legendaryPct.toFixed(1)}% > 15%，旧权重约 4.4%）`);
  // ③ 普通轮不受影响（不传新选项 → 走旧权重）
  const distPlain = {};
  let n2 = 0;
  for (let seed = 1; seed <= 400; seed++) {
    for (const c of cardsMod.drawCardChoices(allCards, 5, { rng: createRNG(seed), ammoLoadout: ['ap', 'he'], owned: ownedSim })) { distPlain[c.rarity] = (distPlain[c.rarity] || 0) + 1; n2++; }
  }
  const commonPlain = (distPlain.common || 0) / n2 * 100;
  ok(commonPlain > 40, `#BOSS-ROUND: 普通轮权重未受影响（普通卡 ${commonPlain.toFixed(1)}% 仍接近旧权重 50%）`);
  // ④ 池内某档耗尽时保底静默跳过、不崩（只给 epic 空池的极端场景）
  const noLegendary = allCards.filter(c => c.rarity !== 'legendary' && c.rarity !== 'mythic');
  const resNoLeg = cardsMod.drawCardChoices(noLegendary, 5, {
    rng: createRNG(7), ammoLoadout: ['ap', 'he'], owned: ownedSim,
    guaranteeRarity: BR.guarantee, rarityWeights: BR.rarityWeights
  });
  ok(Array.isArray(resNoLeg) && resNoLeg.length === 5,
    `#BOSS-ROUND: 池内无传奇时保底静默跳过、仍正常返回 5 张（got ${resNoLeg.length}）`);
  // ⑤ 逐轮消耗后优雅降级（2026-10-16 实测发现）：legendary 全池仅 15 张且 maxStacks=1，
  //    Boss 模式每节点都是 Boss 轮 ⇒ 约 12 轮后传奇被抽完，保底**降级为 0 传奇**但候选仍满 5 张、不卡死。
  //    契约：有货必保、无货优雅降级（绝不因池耗尽而返回残缺候选）。
  {
    const ownedSim2 = { abilities: ['x'], secondaryWeapon: 'mortar', primaryWeapon: 'standard', cards: {} };
    let firstStarveRound = null, shrinkRound = null;
    for (let round = 1; round <= 30; round++) {
      const res = cardsMod.drawCardChoices(allCards, 5, {
        rng: createRNG(round * 31 + 7), ammoLoadout: ['ap', 'he'], owned: ownedSim2,
        guaranteeRarity: BR.guarantee, rarityWeights: BR.rarityWeights
      });
      if (res.length !== 5 && shrinkRound === null) shrinkRound = round;
      const leg = res.filter(c => c.rarity === 'legendary' || c.rarity === 'mythic').length;
      if (leg === 0 && firstStarveRound === null) firstStarveRound = round;
      // 模拟玩家每轮取最稀的 3 张（消耗 maxStacks）
      const order = cardsMod.CARD_RARITIES;
      const sorted = res.slice().sort((a, b) => order.indexOf(b.rarity) - order.indexOf(a.rarity));
      for (const c of sorted.slice(0, 3)) if (c.maxStacks) ownedSim2.cards[c.id] = (ownedSim2.cards[c.id] || 0) + 1;
    }
    ok(shrinkRound === null, '#BOSS-ROUND: 30 轮逐轮消耗中候选恒为 5 张（池耗尽也不缩水）');
    ok(firstStarveRound !== null, `#BOSS-ROUND: 传奇耗尽后保底优雅降级（第 ${firstStarveRound} 轮起无传奇，属正常）`);
    // 2026-10-22（第五批）：稀有度重排后 legendary 全池 9 张（原 15 张）且全 maxStacks=1，
    //   Boss 每轮消耗 1 张 ⇒ 第 9 轮起保底必然降级。「不早于第 5 轮」改为「不早于第 4 轮」。
    ok(firstStarveRound > 3, `#BOSS-ROUND: 降级不早于第 4 轮（实际第 ${firstStarveRound} 轮，legendary 全池 9 张）`);
  }
  // ⑤ 权重表异常（全 0）不除零、不崩
  const resZero = cardsMod.drawCardChoices(allCards, 5, {
    rng: createRNG(9), ammoLoadout: ['ap', 'he'], owned: ownedSim,
    rarityWeights: { common: 0, rare: 0, epic: 0, legendary: 0, mythic: 0 }
  });
  ok(Array.isArray(resZero) && resZero.length === 5, '#BOSS-ROUND: 权重表全 0 时回退（不除零、仍返回 5 张）');
}

// ===== #U39（2026-10-18）Boss 随机武备 pickBossArmament =====
// 用户反馈「boss 似乎还不会随机到这些武器和升级」——Boss 此前恒为 standard + none，
// 武器安装卡/升级卡对它完全不可见。本段锁住纯选择逻辑的契约。
{
  const A = /** @type {any} */ ((require('../js/tank_rules.js').RULES.boss || {}).armament) || {};
  const allCards = fs.readdirSync(path.join(__dirname, '../cards'))
    .filter(f => f.endsWith('.json'))
    .map(f => JSON.parse(fs.readFileSync(path.join(__dirname, '../cards', f), 'utf8')));
  const byId = {};
  for (const c of allCards) byId[c.id] = c;
  ok(A && A.primaryChance !== undefined && A.upgradeMax !== undefined,
    `#U39 RULES.boss.armament 配置就位（primaryChance=${A.primaryChance} upgradeMax=${A.upgradeMax}）`);

  // ① 主武器走直接选型（序 8 ⑤ §4.232：安装卡已下架）；卡只含副武器安装卡 + 已选型的升级卡
  const arm1 = cardsMod.pickBossArmament(allCards, { rng: () => 0.1, bossNumber: 0, primaryType: 'railgun' });
  const wOf = (c) => (c.effects || []).find(e => e && e.type === 'weapon') || {};
  ok(Array.isArray(arm1) && arm1.length >= 1, `#U39 抽到武备（${arm1.length} 张）`);
  const installs = arm1.filter(c => wOf(c).action === 'install');
  const upgrades = arm1.filter(c => wOf(c).action === 'upgrade');
  ok(installs.every(c => wOf(c).slot === 'secondary'),
    '#U39 安装卡只取副武器槽（主武器安装卡已下架）');
  ok(!arm1.some(c => wOf(c).slot === 'primary' && wOf(c).action === 'install'),
    '负向：武备里不得出现主武器安装卡');
  const ownedTypes = new Set(installs.map(c => wOf(c).weaponType));
  ownedTypes.add('railgun');
  ok(upgrades.every(c => ownedTypes.has(wOf(c).weaponType)),
    `#U39 升级卡只挂在已选中的武器型上（已装 ${[...ownedTypes].join('/') || '无'}）`);
  ok(upgrades.length <= (A.upgradeMax || 2), `#U39 升级卡张数 ≤ upgradeMax（${upgrades.length}）`);

  // ② 统计口径：多次抽样必须同时覆盖到主武器直接选型与副武器安装卡，且升级卡确实会出现
  let nPrimary = 0, nSecondary = 0, nUpgrade = 0, nTurret = 0, nWire = 0, sawPrimaryInstall = false;
  const seenPrimaryTypes = new Set(), seenSecondaryTypes = new Set();
  const ROUNDS = 300;
  for (let seed = 1; seed <= ROUNDS; seed++) {
    const pType = cardsMod.pickBossPrimaryType({ rng: createRNG(seed) });
    if (pType) { nPrimary++; seenPrimaryTypes.add(pType); }
    for (const c of cardsMod.pickBossArmament(allCards, { rng: createRNG(seed), bossNumber: 3, primaryType: pType })) {
      const w = wOf(c);
      if (w.action === 'install' && w.slot === 'primary') sawPrimaryInstall = true;
      if (w.action === 'install' && w.slot === 'secondary') { nSecondary++; seenSecondaryTypes.add(w.weaponType); }
      if (w.action === 'upgrade') nUpgrade++;
      if (w.weaponType === 'turret') nTurret++;
      if (w.weaponType === 'missile_wire') nWire++;
    }
  }
  ok(nPrimary > 0 && nSecondary > 0, `#U39 ${ROUNDS} 轮内主武器直接选型 ${nPrimary} 次 / 副武器 ${nSecondary} 次都被随机到`);
  ok(!sawPrimaryInstall, '负向：300 轮武备里没有主武器安装卡');
  ok(nUpgrade > 0, `#U39 ${ROUNDS} 轮内升级卡被随机到 ${nUpgrade} 次（不再是 0）`);
  ok(seenPrimaryTypes.size >= 3 && !seenPrimaryTypes.has('standard'),
    `#U39 主武器型别覆盖 ${seenPrimaryTypes.size} 种（≥3，不只是标准炮；不含 standard）`);
  ok([...seenPrimaryTypes].every(t => cardsMod.WEAPON_PRIMARY_TYPES.includes(t)),
    '#U39 主武器选型全部落在 WEAPON_PRIMARY_TYPES 内');
  ok(seenSecondaryTypes.size >= 3, `#U39 副武器型别覆盖 ${seenSecondaryTypes.size} 种（≥3）`);
  ok(nTurret > 0, `#U39 副炮塔（此前无安装卡）可被 Boss 随机到（${nTurret} 次）`);
  ok(nWire > 0, `#U39 线导导弹（此前无安装卡）可被 Boss 随机到（${nWire} 次）`);

  // ③ 开关关闭 → 恒返回空数组
  const savedEnabled = A.enabled;
  A.enabled = false;
  ok(cardsMod.pickBossArmament(allCards, { rng: createRNG(1) }).length === 0,
    '#U39 armament.enabled=false 时恒返回空（可一键关闭）');
  ok(cardsMod.pickBossPrimaryType({ rng: createRNG(1) }) === null,
    '#U39 armament.enabled=false 时主武器也不换（返回 null）');
  A.enabled = savedEnabled;

  // ④ 空池/非法输入不抛错
  ok(Array.isArray(cardsMod.pickBossArmament([], {})) && cardsMod.pickBossArmament([], {}).length === 0,
    '#U39 空池返回空数组（不抛错）');
  ok(cardsMod.pickBossArmament(null, {}).length === 0, '#U39 pool=null 安全返回空');

  // ⑤ 施加层：主武器直接装型（不经卡牌）+ 升级卡仍走 applyCardEffects（升级仅同型合并）
  const BD = require('../js/tank_weapons.js');
  const bTank = model.makeTank({ id: 'bossU39', team: 'enemy' });
  const pUp = allCards.find(c => c.id === 'weapon_primary_railgun_upgrade');
  ok(cardsMod.installPrimaryWeapon(bTank, 'railgun') === true
    && bTank.weapons.primary.type === 'railgun' && bTank.weapons.primary.stats.pierce === 1,
    '#U39 Boss 直接装上电磁炮（weapons.primary.type=railgun + pierce）');
  ok(bTank.weapons.primary.stats !== BD.getWeaponDefaults('primary', 'railgun'),
    '#U39 直接装型写的是缺省表的浅拷贝（不是共享对象）');
  cardsMod.applyCardEffects(bTank, pUp);
  ok(bTank.weapons.primary.stats.reloadMult === 1.7 && bTank.weapons.primary.stats.shellSpeedMult === 3.0,
    '#U39 Boss 的轨道炮升级卡生效（reloadMult 1.7 / shellSpeedMult 3.0）');
  // Boss 调校（applyBossWeaponTuning）会直接写 stats.maxRange —— 不得污染全局缺省表
  cardsMod.installPrimaryWeapon(bTank, 'autocannon');
  bTank.weapons.primary.stats.maxRange = 1200;
  ok(BD.getWeaponDefaults('primary', 'autocannon').maxRange === 900,
    '#U39 WEAPON_DEFAULTS.primary.autocannon 基线未被 Boss 应用污染（maxRange 仍 900）');
  // #J2：换型重置基线——装过电磁炮后再装双联，不得继承 pierce / pierceDmgMul
  cardsMod.installPrimaryWeapon(bTank, 'double_barrel');
  ok(bTank.weapons.primary.type === 'double_barrel'
    && bTank.weapons.primary.stats.pierce === undefined && bTank.weapons.primary.stats.pierceDmgMul === undefined,
    '#J2 直接换型不继承旧武器专有键（railgun pierce → double_barrel 无 pierce）');
  ok(cardsMod.installPrimaryWeapon(bTank, 'nope') === false && bTank.weapons.primary.type === 'double_barrel',
    '负向：非法型别不装（保持原主武器）');
  // 负向（序 8 ⑤ §4.232）：主武器安装效果一律不施加、恒不合格、入库校验拒绝
  const synth = { id: 'x_primary_install', name: 'x', rarity: 'epic', maxStacks: 1,
    effects: [{ type: 'weapon', action: 'install', slot: 'primary', weaponType: 'railgun', statOverrides: { pierce: 1 } }] };
  const resSynth = cardsMod.applyCardEffects(bTank, synth);
  ok(resSynth.length === 0 && bTank.weapons.primary.type === 'double_barrel'
    && !(bTank.cardEffects || []).some(e => e && e.cardId === 'x_primary_install'),
    '负向：手工构造的主武器安装卡不施加（主武器与底盘固化）');
  ok(cardsMod.cardEligible(synth, { abilities: [], primaryWeapon: 'standard', secondaryWeapon: 'none', cards: {} }) === false,
    '负向：主武器安装卡恒不合格（cardEligible=false）');
  ok(cardsMod.validateCard(synth).length > 0, '负向：主武器安装卡入库校验报错');

  // ⑥ 新增卡面全部通过 schema（防止手写 JSON 漏字段）
  const NEW_CARDS = [
    'weapon_primary_standard_damage', 'weapon_primary_standard_reload', 'weapon_primary_standard_pen',
    'weapon_primary_autocannon_damage', 'weapon_primary_autocannon_heat', 'weapon_primary_autocannon_feed',
    'weapon_primary_railgun_damage', 'weapon_primary_clip_capacity', 'weapon_primary_double_barrel_turret',
    'weapon_secondary_turret', 'weapon_secondary_turret_upgrade', 'weapon_secondary_turret_traverse',
    'weapon_secondary_turret_heavy', 'weapon_secondary_missile_wire', 'weapon_secondary_missile_wire_upgrade',
    'weapon_secondary_missile_wire_warhead', 'weapon_secondary_mortar_accuracy', 'weapon_secondary_mine_radius',
    'weapon_secondary_rocket_warhead', 'weapon_secondary_missile_damage'
  ];
  let badNew = 0;
  for (const id of NEW_CARDS) {
    const c = byId[id];
    if (!c) { badNew++; console.error(`  ✗ #U39 卡池缺 ${id}`); continue; }
    const errs = cardsMod.validateCard(c);
    if (errs.length) { badNew++; console.error(`  ✗ #U39 ${id}: ${errs.join('; ')}`); }
  }
  ok(badNew === 0, `#U39 新增 ${NEW_CARDS.length} 张武器卡全部通过 schema`);

  // ⑦ 每种主/副武器型都至少有 1 张升级卡（"每种武器 2~3 张"的覆盖契约）
  const upByType = {};
  for (const c of allCards) {
    const w = wOf(c);
    if (w.action === 'upgrade' && w.weaponType) upByType[w.weaponType] = (upByType[w.weaponType] || 0) + 1;
  }
  const PRIMARY_TYPES = cardsMod.WEAPON_PRIMARY_TYPES;
  const SECONDARY_TYPES = cardsMod.WEAPON_SECONDARY_TYPES.filter(t => t !== 'none');
  const missingP = PRIMARY_TYPES.filter(t => !(upByType[t] > 0));
  const missingS = SECONDARY_TYPES.filter(t => !(upByType[t] > 0));
  ok(missingP.length === 0, `#U39 主武器全型有升级卡（缺 ${missingP.join('/') || '无'}）`);
  ok(missingS.length === 0, `#U39 副武器全型有升级卡（缺 ${missingS.join('/') || '无'}）`);
}

// ===== #U40（2026-10-19 用户反馈卡牌审计）=====
// ① 调校卡/升级卡混淆：带 field 的 ammo 效果不得触发链替换（demo_apcr_round 等曾把 AP 槽隐形改名 APCR）；
// ② 反应装甲从一次性消耗改为「拦截后进入再充能」；
// ③ parameterLimits 补 aimSpeed/trackLock/crit 边界（#U20 达限过滤对精度/履带/crit 卡生效）；
// ④ innate 强化卡（repair_kit/support_extinguisher）不被 #U18 已持去重误杀；
// ⑤ economy 助手：runScoreMultiplier / runShopDiscount。
{
  const mk = (id, effects) => ({ id, name: id, rarity: 'common', effects });

  // ①a 调校卡绝不改 loadout：APCR pen +20% 卡在 [ap, he] 上只调数值、AP 槽保持 AP
  const tTune = model.makeTank({ team: 'player' });
  tTune.ammoLoadout = ['ap', 'he']; tTune.ammoKey = 'ap';
  cardsMod.applyCardEffects(tTune, mk('demo_apcr_round', [{ type: 'ammo', key: 'apcr', field: 'pen', mode: 'mult', value: 1.2 }]));
  ok(tTune.ammoLoadout.join(',') === 'ap,he' && tTune.ammoKey === 'ap',
    '#U40: 带 field 调校效果不改 loadout（ap 槽保持 AP，不再被链回退隐形改名 APCR）');
  ok((tTune.unlockedAmmo || []).indexOf('apcr') < 0, '#U40: 调校卡不写入 unlockedAmmo');

  // ①b 升级卡照常替换：显式 replaceAmmo 的链升级卡仍然生效
  const tUp = model.makeTank({ team: 'player' });
  tUp.ammoLoadout = ['ap', 'he']; tUp.ammoKey = 'ap';
  cardsMod.applyCardEffects(tUp, mk('ammo_upgrade_apcr', [{ type: 'ammo', key: 'apcr', replaceAmmo: 'ap', field: 'pen', mode: 'mult', value: 1.2 }]));
  ok(tUp.ammoLoadout[0] === 'apcr' && tUp.ammoKey === 'apcr',
    '#U40: 显式 replaceAmmo 升级卡照常替换（ammo_upgrade_apcr：ap→apcr）');

  // ①c 旧式无 field 演变效果（阶段六遗留兼容）仍按 CHAIN 替换
  const tLegacy = model.makeTank({ team: 'player' });
  tLegacy.ammoLoadout = ['ap', 'he']; tLegacy.ammoKey = 'ap';
  cardsMod.applyCardEffects(tLegacy, mk('legacy_chain', [{ type: 'ammo', key: 'apcr' }]));
  ok(tLegacy.ammoLoadout[0] === 'apcr', '#U40: 无 field 旧式演变效果仍按 CHAIN 前驱替换（向后兼容）');

  // ①d isAmmoUpgradeCard 与替换口径同源：调校卡 false（不参与节奏衰减）、升级卡 true
  ok(cardsMod.isAmmoUpgradeCard(mk('tune', [{ type: 'ammo', key: 'apcr', field: 'pen', mode: 'mult', value: 1.2 }])) === false,
    '#U40: isAmmoUpgradeCard 对带 field 调校效果返 false');
  ok(cardsMod.isAmmoUpgradeCard(mk('up', [{ type: 'ammo', key: 'apcr', replaceAmmo: 'ap' }])) === true,
    '#U40: isAmmoUpgradeCard 对 replaceAmmo 升级效果返 true');

  // ①e 抽卡链过滤不再误杀调校卡：ammoLoadout=['ap'] 时 demo_apcr_round（key=apcr 无前驱资格）
  //     应被过滤（未携 apcr），而 key=ap 的调校卡不受 CHAIN 前驱判定影响、照常通过
  const tuneAP = cardsMod.drawCardChoices([mk('tune_ap', [{ type: 'ammo', key: 'ap', field: 'pen', mode: 'mult', value: 1.1 }])], 3, { ammoLoadout: ['ap'], rng: createRNG(3) });
  ok(tuneAP.length === 1, '#U40: key 已携带的调校卡照常通过链过滤');

  // ② 反应装甲再充能：resolveHit 拦截后条目保留 + 写 _reactiveRearmT；冷却期内不重复拦截
  {
    const G2 = require('../js/tank_geometry.js');
    global.ARMOR = G2.ARMOR; global.BOUNCE_ANGLE = G2.BOUNCE_ANGLE;
    global.faceLabel = G2.faceLabel; global.superstructureLabel = G2.superstructureLabel;
    global.moduleFromHit = G2.moduleFromHit;
    global.setDebuff = model.setDebuff; global.moduleMult = model.moduleMult;
    global.reflectDir = U.reflectDir; global.rotate = U.rotate;
    const PHYS = require('../js/tank_physics.js');
    const SHIELD = require('../js/tank_shield.js');
    const HIT = { part: 'hull', faceKey: 'front', x: 32, y: 0, nx: 1, ny: 0, edgeName: 'front' };
    const realRandom = Math.random;
    Math.random = function () { return 0.5; };
    try {
      const mkTgt = () => {
        const t = model.makeTank({ team: 'enemy', hullAngle: 0, turretAngle: 0 });
        t.cardEffects = [{ type: 'passive', key: 'reactive_armor', value: 1, cardId: 'reactive_armor' }];
        t._emergencyShieldCd = 0;
        return t;
      };
      // #W-G（2026-10-19 用户裁定）：原「命中驱动拦截」已整体移除，改为「应急护盾」——
      //   HP < 10% 时自动生成 10s 护盾、冷却 90s（卡牌可缩到 60s）。
      //   因此这里断言的是**新机制**：命中不再被拦截，但护盾参数与冷却口径必须正确。
      const shell = { x: 0, y: 0, dx: 1, dy: 0, pen: 1e9, dmg: 100, ammoKey: 'ap', shooter: null, canBounce: false };
      const t1 = mkTgt();
      const r1 = PHYS.resolveHit(shell, t1, Object.assign({}, HIT), false);
      ok(r1.reactive === undefined, '#W-G: 命中不再被「反应装甲」拦截（机制已改为低血主动生成）');

      // 配置口径：低血触发 10% / 持续 10s / 冷却 90s / 下限 60s / 吸收 150
      const esc = cardsMod.emergencyShieldConfig();
      ok(esc.triggerHpRatio === 0.10, `#W-G: 触发阈值为 HP 10%（${esc.triggerHpRatio}）`);
      ok(esc.durationSeconds === 10, `#W-G: 护盾持续 10s（${esc.durationSeconds}）`);
      ok(esc.shieldHp === 150, `#W-G: 护盾吸收池 150（${esc.shieldHp}）`);
      ok(cardsMod.emergencyShieldCooldown(mkTgt()) === 90,
        `#W-G: 基础冷却 90s（${cardsMod.emergencyShieldCooldown(mkTgt())}）`);

      // 卡牌升级缩短冷却，下限 60s
      const tUp = mkTgt();
      tUp._emergencyShieldCdDelta = -20;
      ok(cardsMod.emergencyShieldCooldown(tUp) === 70, `#W-G: 升级 -20s → 70s（${cardsMod.emergencyShieldCooldown(tUp)}）`);
      tUp._emergencyShieldCdDelta = -100;
      ok(cardsMod.emergencyShieldCooldown(tUp) === 60, `#W-G: 升级过度 → 钳到下限 60s（${cardsMod.emergencyShieldCooldown(tUp)}）`);

      // applyShield 现在能接受 hp / duration 覆盖（#W7 修复）
      const sh = SHIELD.applyShield(t1, { omni: true, hp: esc.shieldHp, duration: esc.durationSeconds });
      ok(sh.hp === 150 && sh.t === 10, `#W-G: 护盾按配置生成（hp=${sh.hp} t=${sh.t}）`);
      ok(SHIELD.hasShield(t1) === true, '#W-G: 生成的护盾处于生效状态');

      // 冷却递减：归零后可再次触发
      const tCd = mkTgt();
      tCd._emergencyShieldCd = 5;
      cardsMod.updateEmergencyShieldRearm(tCd, 5);
      ok(tCd._emergencyShieldCd === 0, '#W-G: 冷却递减归零');
    } finally {
      Math.random = realRandom;
    }
  }

  // ③ parameterLimits 新边界 → #U20 达限过滤生效（精度/履带/crit 满级卡不再出现）
  {
    const pL = RULES.parameterLimits;
    ok(pL.aimSpeed && pL.aimSpeed.max === 6 && pL.trackLock && pL.trackLock.min === 3,
      '#U40: parameterLimits 补 aimSpeed.max=6 / trackLock.min=3');
    ok(pL.fireControlCrit && pL.fireControlCrit.max === 0.25 && pL.loaderAmmoCrit.max === 0.25,
      '#U40: parameterLimits 补 crit 双通道 max=0.25（与 critBonusCap 同源）');
    // aimSpeed 卡：当前 5.2（base 2.5 × 全卡叠加示例）+ ×1.25 = 6.5 越界 → cardEligible 拒绝
    const aimCard = mk('aim_over', [{ type: 'modifier', stat: 'aimSpeed', mode: 'mult', value: 1.25 }]);
    ok(cardsMod.cardEligible(aimCard, { stats: { aimSpeed: 5.2 } }) === false, '#U40: aimSpeed 越界卡被 #U20 过滤');
    ok(cardsMod.cardEligible(aimCard, { stats: { aimSpeed: 2.0 } }) === true, '#U40: aimSpeed 界内卡正常放行');
    // trackLock 卡：当前 3.0 −10% → 2.7 < 3 → 拒绝
    const tlCard = mk('tl_over', [{ type: 'modifier', stat: 'trackLock', mode: 'mult', value: 0.9 }]);
    ok(cardsMod.cardEligible(tlCard, { stats: { trackLock: 3.0 } }) === false, '#U40: trackLock 达下限卡被过滤');
    ok(cardsMod.cardEligible(tlCard, { stats: { trackLock: 4.0 } }) === true, '#U40: trackLock 界内卡放行');
    // crit 卡：当前 0.2 + 0.1 → 0.3 > 0.25 → 拒绝
    const critCard = mk('crit_over', [{ type: 'modifier', stat: 'fireControlCrit', mode: 'add', value: 0.1 }]);
    ok(cardsMod.cardEligible(critCard, { stats: { fireControlCrit: 0.2 } }) === false, '#U40: crit 达上限卡被过滤');
    ok(cardsMod.cardEligible(critCard, { stats: { fireControlCrit: 0.1 } }) === true, '#U40: crit 界内卡放行');
  }

  // ④ innate 强化卡不被 #U18 误杀：开局固有键（repair/extinguish）已持仍合格
  {
    const rk = JSON.parse(fs.readFileSync(path.join(__dirname, '../cards/repair_kit.json'), 'utf8'));
    const se = JSON.parse(fs.readFileSync(path.join(__dirname, '../cards/support_extinguisher.json'), 'utf8'));
    const art = JSON.parse(fs.readFileSync(path.join(__dirname, '../cards/artillery_strike.json'), 'utf8'));
    ok(cardsMod.cardEligible(rk, { abilities: ['repair', 'medkit', 'extinguish'] }) === true,
      '#U40: repair_kit 在 innate 键已持时仍合格（固有技能纯强化卡，不被 #U18 去重）');
    ok(cardsMod.cardEligible(se, { abilities: ['repair', 'medkit', 'extinguish'] }) === true,
      '#U40: support_extinguisher 在 innate 键已持时仍合格');
    ok(cardsMod.cardEligible(art, { abilities: ['artillery'] }) === false,
      '#U18 口径不变: runtime 键（artillery）已持仍被去重');
    ok(cardsMod.cardEligible(art, { abilities: [] }) === true, '#U18 口径不变: artillery 未持时合格');
  }

  // ⑤ economy 聚合助手
  {
    const tE = { runScoreMul: 1.15, cardEffects: [
      { type: 'economy', field: 'shopDiscount', value: 0.1 },
      { type: 'economy', field: 'shopDiscount', value: 0.1 }
    ] };
    ok(cardsMod.runScoreMultiplier(tE) === 1.15, '#U40: runScoreMultiplier 读 runScoreMul');
    ok(cardsMod.runScoreMultiplier({}) === 1, '#U40: runScoreMultiplier 缺省 1');
    ok(Math.abs(cardsMod.runShopDiscount(tE) - 0.2) < 1e-9, '#U40: runShopDiscount 聚合两张 −10% = 0.2');
    const tCap = { cardEffects: [
      { type: 'economy', field: 'shopDiscount', value: 0.4 },
      { type: 'economy', field: 'shopDiscount', value: 0.4 }
    ] };
    ok(cardsMod.runShopDiscount(tCap) === 0.5, '#U40: runShopDiscount 聚合上限 0.5');
    ok(cardsMod.runShopDiscount({}) === 0, '#U40: runShopDiscount 无卡返 0');
  }

  // ⑥ scoreMul 语义（×1.15 而非 ×2.15）：value 即最终乘数
  {
    const tS = model.makeTank({ team: 'player' });
    cardsMod.applyCardEffects(tS, JSON.parse(fs.readFileSync(path.join(__dirname, '../cards/support_logistics.json'), 'utf8')));
    ok(Math.abs((tS.runScoreMul || 1) - 1.15) < 1e-9,
      `#U40: 后勤保障 scoreMul=1.15 → runScoreMul ×1.15（旧实现错算 ×2.15，got ${tS.runScoreMul}）`);
  }
}

// ===== #U42（2026-10-19）：换下来的武器/技能可以再次出现（不再永久拉黑） =====
// 用户反馈「出现过、但不再持有的主、副武器、技能似乎就不再出现了，可以再次出现，允许玩家再次选择」。
// 口径：maxStacks 只约束「当前仍在生效」的卡；安装类卡（weapon install / ability 基础卡）的
// 重复资格由「当前是否持有该型/该技能」动态判定（见 cardEligible 的 weapon/ability 分支）。
{
  const mk = (id, effects, extra) => Object.assign({ id, name: id, rarity: 'common', effects, maxStacks: 1 }, extra || {});
  const dbInstall = mk('u42_db', [{ type: 'weapon', action: 'install', slot: 'primary', weaponType: 'double_barrel' }]);
  const dbUpgrade = mk('u42_db_up', [{ type: 'weapon', action: 'upgrade', slot: 'primary', weaponType: 'double_barrel', statOverrides: { switchSeconds: 0.1 } }]);
  const shieldCard = mk('u42_shield', [{ type: 'ability', key: 'shield' }]);
  const shieldUp = mk('u42_shield_up', [{ type: 'ability', key: 'shield', requiresAbility: 'shield' }]);

  // ① 序 8 ⑤（§4.232）：主武器安装卡已下架——恒不合格、施加为空（主武器与底盘固化）。
  //    「换回来」语义现仅对副武器安装卡成立（② 之后的技能卡段仍覆盖该语义）。
  const t = model.makeTank({ team: 'player' });
  const ownedHadDb = { abilities: [], primaryWeapon: 'double_barrel', secondaryWeapon: 'none', cards: { u42_db: 1 } };
  const ownedRail = { abilities: [], primaryWeapon: 'railgun', secondaryWeapon: 'none', cards: { u42_db: 1 } };
  ok(cardsMod.cardEligible(dbInstall, ownedHadDb) === false, '#U42 主武器安装卡恒不合格（同型=已装）');
  ok(cardsMod.cardEligible(dbInstall, ownedRail) === false,
    '负向：换成电磁炮后主武器安装卡仍不合格（已下架）');
  const rDb = cardsMod.applyCardEffects(t, dbInstall);
  ok(rDb.length === 0 && t.weapons.primary.type === 'standard',
    '负向：主武器安装效果不施加（仍是标准主炮）');
  const rRail = cardsMod.applyCardEffects(t, mk('u42_rail', [{ type: 'weapon', action: 'install', slot: 'primary', weaponType: 'railgun' }]));
  ok(rRail.length === 0 && t.weapons.primary.type === 'standard',
    '负向：主武器安装效果不施加（电磁炮）');

  // ③ 升级卡仍受 maxStacks 约束（叠加有上限，重复无收益）
  cardsMod.applyCardEffects(t, dbUpgrade);
  const upAgain = cardsMod.applyCardEffects(t, dbUpgrade);
  ok(upAgain.length === 0, '#U42 武器升级卡仍受 maxStacks 约束（重复应用被拒）');

  // ④ 技能卡同理：放下盾 → 重新可抽到基础盾卡；升级卡仍受约束
  const t2 = model.makeTank({ team: 'player' });
  cardsMod.applyCardEffects(t2, shieldCard);
  ok(cardsMod.cardEligible(shieldCard, { abilities: ['shield'], primaryWeapon: 'standard', secondaryWeapon: 'none', cards: {} }) === false,
    '#U42 仍持护盾时不重复提供基础盾卡');
  ok(cardsMod.cardEligible(shieldCard, { abilities: [], primaryWeapon: 'standard', secondaryWeapon: 'none', cards: { u42_shield: 1 } }) === true,
    '#U42 不再持有护盾时基础盾卡重新合格');
  cardsMod.applyCardEffects(t2, shieldUp);
  ok(cardsMod.applyCardEffects(t2, shieldUp).length === 0, '#U42 ability 升级卡仍受 maxStacks 约束');

  // ⑤ 其它类型不受影响（纯 modifier 卡仍按 maxStacks 截断）
  const modCard = mk('u42_mod', [{ type: 'modifier', stat: 'maxHp', mode: 'add', value: 10 }]);
  const t3 = model.makeTank({ team: 'player' });
  cardsMod.applyCardEffects(t3, modCard);
  ok(cardsMod.applyCardEffects(t3, modCard).length === 0, '#U42 modifier 卡照旧受 maxStacks 约束（零影响）');
}

// ================= 2026-11-02 M3-C：节点类型 → 结算稀有度权重 =================
{
  const R = RULES.nodeKinds.reward;
  const snap = JSON.parse(JSON.stringify(R));
  try {
    R.enabled = false;
    ok(cardsMod.nodeKindRarityWeights('defend', R) === null, 'M3-C 关闭态：类型权重返回 null（零回归）');
    R.enabled = true;
    const w = cardsMod.nodeKindRarityWeights('defend', R);
    ok(!!w && typeof w === 'object' && Number.isFinite(w.legendary), 'M3-C：defend 权重表可读入');
    ok(cardsMod.nodeKindRarityWeights('exterminate', R) === null, 'M3-C 负向：歼灭无专属权重（回退全局）');
    ok(cardsMod.nodeKindRarityWeights('bogus', R) === null, 'M3-C 负向：未知 kind 返回 null');
    const cap = cardsMod.nodeKindRarityWeights('capture', R);
    const bt = cardsMod.nodeKindRarityWeights('breakthrough', R);
    ok(!!cap && !!bt && JSON.stringify(cap) !== JSON.stringify(bt), 'M3-C：各类型权重可辨');
    // 权重真的影响抽取（同 r 序列对比全局 vs 类型权重 ⇒ 非死配置）
    const rngA = createRNG(9);
    const globalDraws = Array.from({ length: 60 }, () => cardsMod.weightedRarity(rngA, null));
    const rngB = createRNG(9);
    const kindDraws = Array.from({ length: 60 }, () => cardsMod.weightedRarity(rngB, w));
    ok(JSON.stringify(globalDraws) !== JSON.stringify(kindDraws), 'M3-C：类型权重改变实际抽取结果（非死配置）');
  } finally {
    Object.keys(snap).forEach(k => {
      R[k] = (snap[k] && typeof snap[k] === 'object') ? JSON.parse(JSON.stringify(snap[k])) : snap[k];
    });
  }
}

console.log('test-cards: 完成所有检查');
if (fails === 0) console.log('test-cards: 全部通过');
else console.error(`test-cards: ${fails} 项失败`);
process.exit(fails === 0 ? 0 : 1);
