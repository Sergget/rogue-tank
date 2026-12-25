// @ts-nocheck
// test-radar.js — 序 8 ④-4 反炮兵雷达（§4.230，2026-12-25）。
// 锁五件事：
//   ① RULES.radar 形状 + 默认关闭（零回归）
//   ② 纯逻辑：击发记录 / 滚窗累计 / 暴露计时 / 玩家侧读数与方位列表（只给方向不给坐标）
//   ③ AI 接战门控：暴露期间忽略隐蔽与视线遮断（真实 aiDecideEnemy）
//   ④ fireTank 集成：击发成功才记录；空中支援（callStrike）不算射击
//   ⑤ 卡牌：四张卡可校验、资格过滤（总开关 / requiresPassive）、两页接线形状、绘制纯函数
// Run: node scripts/test-radar.js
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

const RULES = R.RULES;
const D = require('../js/tank_radar.js');

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`✓ ${label}`);
  else { console.error(`✗ ${label}`); fails++; }
}
function section(t) { console.log('\n--- ' + t + ' ---'); }

let now = 100000;
function setNow(ms) { now = ms; U.setSimNow(ms); }

function mkPlayer(extra) {
  return Object.assign({
    id: 'p', team: 'player', hp: 100, x: 0, y: 0, hullAngle: 0, turretAngle: 0,
    weapons: { primary: { type: 'standard', stats: {} }, secondary: { type: 'none', stats: {} } }
  }, extra || {});
}
function mkHowitzer(team) {
  const t = mkPlayer({ team: team || 'player' });
  t.weapons.secondary = { type: 'howitzer', stats: {} };
  return t;
}
function mkEnemy(cls, x, y) {
  return { id: 'e', team: 'enemy', hp: 100, x: x || 0, y: y || 0, tankClass: cls };
}
const BASE_EFF = { type: 'passive', key: 'cb_radar', value: 1 };

// ==================== ① RULES.radar 形状与默认关闭 ====================
section('① RULES.radar 形状与默认关闭');
{
  const RADAR = RULES.radar;
  ok(!!RADAR, 'RULES.radar 存在');
  ok(RADAR.enabled === false, '总开关默认 false（机制已落地、默认不生效）');
  for (const k of ['detectSeconds', 'windowSeconds', 'shotWeightSeconds', 'cbxExposureSeconds']) {
    ok(typeof RADAR[k] === 'number' && RADAR[k] > 0, `radar.${k} 为正数`);
  }
  ok(!!RADAR.player && ['windowSeconds', 'sectorDeg', 'sectorMinDeg', 'maxSources']
    .every(k => typeof RADAR.player[k] === 'number'), 'radar.player 四键为数值');
  ok(RADAR.player.sectorMinDeg <= RADAR.player.sectorDeg, '扇区下限 ≤ 基准半角');
  ok(RADAR.detectSeconds <= RADAR.windowSeconds, '累计阈值 ≤ 滚窗（否则永远达不到）');
}

// ==================== ② 击发记录 ====================
section('② 击发记录（敌方 G 类 → 方位来源）');
const spg = mkEnemy('spg', 300, 0);
const med = mkEnemy('medium', 0, 300);
{
  setNow(100000);
  ok(D.radarRecordShot(spg) === 'ignored' && spg._radarLastShotAt === undefined,
    '负向：总开关关闭 → 敌方 G 类击发不记录');
  const hwOff = mkHowitzer();
  ok(D.radarRecordShot(hwOff) === 'ignored' && hwOff._radarShots === undefined
    && D.radarBatteryExposed(hwOff) === false, '负向：总开关关闭 → 曲射击发不累计、不暴露');

  RULES.radar.enabled = true;
  ok(D.radarRecordShot(spg) === 'source' && spg._radarLastShotAt === 100000,
    '敌方 G 类（tankClass spg）击发 → 记为方位来源');
  ok(D.radarRecordShot(med) === 'ignored' && med._radarLastShotAt === undefined,
    '负向：非 G 类敌军击发不记来源');
  const deadSpg = mkEnemy('spg');
  deadSpg.hp = 0;
  ok(D.radarRecordShot(deadSpg) === 'ignored', '负向：已摧毁的 G 类不记来源');
  ok(D.isRadarSpg(spg) === true && D.isRadarSpg(med) === false && D.isRadarSpg(null) === false,
    'isRadarSpg 判据 = tankClass === spg');
}

// ==================== ③ 滚窗累计与暴露计时 ====================
section('③ 滚窗累计与暴露计时（玩家/友军曲射）');
{
  const direct = mkPlayer();
  ok(D.radarRecordShot(direct) === 'ignored' && direct._radarShots === undefined,
    '负向：玩家直射主炮不算自行火炮射击');
  const off = mkHowitzer();
  off._howitzerOn = false;
  ok(D.radarRecordShot(off) === 'ignored', '负向：曲射开关关闭（直射模式）不算');
  const enemyHw = mkHowitzer('enemy');
  ok(D.radarRecordShot(enemyHw) === 'ignored' && enemyHw._radarShots === undefined,
    '负向：敌方曲射车不走「玩家/友军」累计（敌方只认 G 类）');

  const h = mkHowitzer();
  setNow(200000);
  ok(D.radarRecordShot(h) === 'accumulating' && !D.radarBatteryExposed(h),
    '第 1 发：累计 1s < 阈值 2s → 未暴露');
  setNow(201500);
  ok(D.radarRecordShot(h) === 'exposed' && D.radarBatteryExposed(h),
    '窗口内第 2 发：累计达 2s → 炮位暴露');
  ok(Math.abs(D.radarExposureRemain(h) - 8) < 1e-9, '暴露时长 = cbxExposureSeconds（8s）');
  setNow(204000);
  ok(D.radarRecordShot(h) === 'exposed' && Math.abs(D.radarExposureRemain(h) - 8) < 1e-9,
    '持续曲射：每次击发顺延刷新到 8s');
  setNow(211900);
  ok(D.radarBatteryExposed(h) && D.radarExposureRemain(h) < 0.2,
    '停火后暴露计时独立走完（7.9s 时仍暴露）');
  setNow(212100);
  ok(!D.radarBatteryExposed(h) && D.radarExposureRemain(h) === 0, '停火 8s 后暴露解除');

  const slow = mkHowitzer();
  setNow(300000);
  D.radarRecordShot(slow);
  setNow(307000);
  ok(D.radarRecordShot(slow) === 'accumulating' && !D.radarBatteryExposed(slow),
    '两发相隔 7s > 滚窗 6s：前发已出窗 → 重新累计（停火走完窗口清零）');

  const ally = mkHowitzer('ally');
  setNow(400000);
  D.radarRecordShot(ally);
  setNow(401000);
  ok(D.radarRecordShot(ally) === 'exposed', '友军曲射同样计入暴露');
  const allyDirect = mkPlayer({ team: 'ally' });
  setNow(402000);
  ok(D.radarRecordShot(allyDirect) === 'ignored', '负向：友军直射不算');
}

// ==================== ④ 玩家侧读数 ====================
section('④ 玩家侧读数（卡牌聚合）');
const p1 = mkPlayer({ cardEffects: [BASE_EFF] });
const p2 = mkPlayer({ cardEffects: [
  BASE_EFF,
  { type: 'passive', key: 'cb_radar_window', value: 3 },
  { type: 'passive', key: 'cb_radar_window', value: 3 },
  { type: 'passive', key: 'cb_radar_sector', value: 10 },
  { type: 'passive', key: 'cb_radar_sources', value: 2 }
] });
{
  const p0 = mkPlayer();
  ok(D.radarPlayerStats(p0).active === false && D.radarThreats(p0, [spg]).length === 0,
    '未持基础卡 → 不提示');
  let st = D.radarPlayerStats(p1);
  ok(st.active && st.windowSeconds === 6 && st.sectorDeg === 30 && st.maxSources === 1,
    '基础卡：窗口 6s / 半角 30° / 1 个炮位');
  st = D.radarPlayerStats(p2);
  ok(st.windowSeconds === 12 && st.sectorDeg === 20 && st.maxSources === 3,
    '升级卡叠加：窗口 6+3+3=12s / 半角 20° / 3 个炮位');
  const p3 = mkPlayer({ cardEffects: [BASE_EFF, { type: 'passive', key: 'cb_radar_sector', value: 40 }] });
  ok(D.radarPlayerStats(p3).sectorDeg === 10, '扇区收窄下限钳制（sectorMinDeg）');
  RULES.radar.enabled = false;
  ok(D.radarPlayerStats(p1).active === false, '负向：总开关关闭 → 持卡也不提示');
  RULES.radar.enabled = true;
}

// ==================== ⑤ 来袭方位列表 ====================
section('⑤ 来袭方位列表（只给方向不给坐标）');
{
  setNow(500000);
  const e1 = mkEnemy('spg', 300, 0);      // 正东
  const e2 = mkEnemy('spg', 0, 400);      // 正南（y 向下）
  const e3 = mkEnemy('spg', -300, 0);     // 正西
  D.radarRecordShot(e1);
  setNow(500500);
  D.radarRecordShot(e2);
  setNow(501000);
  D.radarRecordShot(e3);
  const list = D.radarThreats(p1, [e1, e2, e3]);
  ok(list.length === 1, '基础卡同时只显示 1 个炮位（maxSources）');
  ok(Math.abs(list[0].angle - Math.PI) < 1e-9, '按剩余窗口降序取最近击发者（正西 → π）');
  ok(Object.keys(list[0]).sort().join(',') === 'angle,remain,sectorDeg',
    '负向：返回项只有 angle / sectorDeg / remain（无坐标、距离、射手引用）');
  const list3 = D.radarThreats(p2, [e1, e2, e3]);
  ok(list3.length === 3 && Math.abs(list3[0].angle - Math.PI) < 1e-9
    && Math.abs(list3[1].angle - Math.PI / 2) < 1e-9 && Math.abs(list3[2].angle) < 1e-9,
    '多源测向：3 个炮位按剩余窗口降序，角度 = atan2(dy, dx)');
  setNow(507100);
  ok(D.radarThreats(p1, [e1, e2, e3]).length === 0, '窗口过期（>6s）→ 不再提示');
  const e4 = mkEnemy('spg', 0, -200);
  setNow(508000);
  D.radarRecordShot(e4);
  e4.hp = 0;
  ok(D.radarThreats(p1, [e4]).length === 0, '负向：已摧毁的炮位不再提示');
  ok(D.radarThreats(p1, [mkEnemy('spg', 10, 10)]).length === 0,
    '负向：从未击发的 G 类不提示（null 哨兵，不靠 || 0）');
  ok(D.radarThreats(p1, [med]).length === 0, '负向：非 G 类敌军不进方位列表');
}

// ==================== ⑥ AI 接战门控 ====================
section('⑥ AI 接战门控：暴露期间忽略隐蔽与视线遮断（真实 aiDecideEnemy）');
{
  const { aiDecideEnemy } = require('../js/tank_ai.js');
  global.camouflageDistanceMultiplier = () => 0.3;   // 目标高度隐蔽：触发距离折到 30%
  const tgt = { team: 'player', x: 1000, y: 500, hp: 100 };
  const ctxHidden = { player: tgt, hasLoS: () => false, dt: 1 / 60 };
  function mkAiEnemy() {
    return { team: 'enemy', x: 600, y: 500, hullAngle: Math.PI, turretAngle: Math.PI, reloadT: 0,
      stats: { turretTurnRate: 2.2 }, hp: 100, traverseLimit: Math.PI };
  }
  setNow(600000);
  const tA = mkAiEnemy();
  aiDecideEnemy(tA, ctxHidden);
  ok(tA.aiEngaged === false,
    '基线：距离 400 > 隐蔽折算后的触发距离 210 且无视线 → 不接战');
  tgt._radarExposedUntil = 600000 + 8000;
  const tB = mkAiEnemy();
  aiDecideEnemy(tB, ctxHidden);
  ok(tB.aiEngaged === true, '炮位暴露：隐蔽折扣归 1、视线遮断解除 → 400 ≤ 700 ⇒ 接战');
  ok(!!tB.lastKnownPlayerPos && tB.lastKnownPlayerPos.x === 1000 && tB.lastKnownPlayerPos.y === 500,
    '暴露期间把炮位写入警觉记忆（同帧不被「重获视线即清除」抹掉）');
  setNow(608100);
  const tC = mkAiEnemy();
  aiDecideEnemy(tC, ctxHidden);
  ok(tC.aiEngaged === false, '负向：暴露到期后恢复隐蔽与视线门控');
  // 记忆的净效果：暴露期内接战过的敌人，暴露解除后超出滞回带且无视线仍记得炮位（不脱战）
  const tE = mkAiEnemy();
  setNow(600000);
  aiDecideEnemy(tE, ctxHidden);
  tE.x = 100;                                  // 拉开到 900 > exitD(875)
  setNow(608100);
  aiDecideEnemy(tE, ctxHidden);
  ok(tE.aiEngaged === true && !!tE.lastKnownPlayerPos && tE.lastKnownPlayerPos.x === 1000,
    '暴露解除后：超出滞回带且无视线仍朝记忆点搜索（不脱战）');
  const tF = mkAiEnemy();
  tF.x = 100;                                  // 对照：从未暴露
  aiDecideEnemy(tF, ctxHidden);
  ok(tF.aiEngaged === false, '负向（对照）：从未暴露的敌人同样条件下不接战');
  RULES.radar.enabled = false;
  const tD = mkAiEnemy();
  aiDecideEnemy(tD, ctxHidden);
  ok(tD.aiEngaged === false, '负向：总开关关闭 → 暴露字段不被消费');
  RULES.radar.enabled = true;
  delete global.camouflageDistanceMultiplier;
}

// ==================== ⑦ fireTank 集成 ====================
section('⑦ fireTank 集成：击发成功才记录；空中支援不算射击');
{
  const G = require('../js/tank_geometry.js');
  global.ARMOR = G.ARMOR; global.BOUNCE_ANGLE = G.BOUNCE_ANGLE; global.HEIGHTS = G.HEIGHTS;
  global.getPartZRange = G.getPartZRange; global.getGunHeight = G.getGunHeight;
  global.hullPoly = G.hullPoly; global.turretPoly = G.turretPoly;
  global.raycastTank = G.raycastTank; global.bestHitForPref = G.bestHitForPref;
  global.shellPartHit = G.shellPartHit; global.aimPartPreference = G.aimPartPreference;
  global.moduleFromHit = G.moduleFromHit; global.faceLabel = G.faceLabel;
  global.superstructureLabel = G.superstructureLabel; global.gunRoot = G.gunRoot; global.gunTip = G.gunTip;
  global.polyCorners = G.polyCorners; global.polyEdges = G.polyEdges;
  const M = require('../js/tank_model.js');
  global.makeTank = M.makeTank; global.computeStats = M.computeStats; global.moduleMult = M.moduleMult;
  global.debuffReloadRate = M.debuffReloadRate; global.setDebuff = M.setDebuff;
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
  const F = require('../js/tank_fire.js');
  const S = require('../js/tank_strike.js');

  global.shells = [];
  global.devAim = { zeroSpread: true };
  global.impacts = []; global.bounceFx = [];
  C.covers.length = 0;
  const base = { penetration: 100, damage: 20, reload: 1, shellSpeed: 1000, maxHp: 100 };
  const shooter = M.makeTank({ id: 'player', team: 'player', x: 0, y: 0, hullAngle: 0, turretAngle: 0, base });
  const target = M.makeTank({ id: 'e', team: 'enemy', x: 500, y: 0 });
  const spgTank = M.makeTank({ id: 'spg', team: 'enemy', x: 800, y: 0 });
  spgTank.tankClass = 'spg';
  global.entities = [shooter, target, spgTank];

  setNow(700000);
  ok(F.fireTank(spgTank, shooter, 'auto') === true && spgTank._radarLastShotAt === 700000,
    '敌方 G 类 fireTank 击发成功 → 记为方位来源');
  ok(F.fireTank(spgTank, shooter, 'auto') === false && spgTank._radarLastShotAt === 700000,
    '负向：装填中被拒的击发不记录');

  shooter.weapons.secondary = { type: 'howitzer', stats: {} };
  shooter.reloadT = 0;
  setNow(701000);
  ok(F.fireTank(shooter, null, null, {}) === true && Array.isArray(shooter._radarShots)
    && shooter._radarShots.length === 1, '玩家曲射 fireTank → 计入累计');
  shooter.reloadT = 0;
  setNow(702000);
  ok(F.fireTank(shooter, null, null, {}) === true && D.radarBatteryExposed(shooter),
    '窗口内第 2 发曲射 → 炮位暴露');

  const directP = M.makeTank({ id: 'p2', team: 'player', x: 0, y: 200, base });
  global.entities.push(directP);
  ok(F.fireTank(directP, target, 'auto') === true && directP._radarShots === undefined,
    '负向：玩家直射 fireTank 不计入');

  const strikeOwner = M.makeTank({ id: 'p3', team: 'player', x: 0, y: -200, base });
  S.callStrike(300, 0, { owner: strikeOwner });
  ok(strikeOwner._radarShots === undefined && strikeOwner._radarExposedUntil === undefined,
    '负向：callStrike（空中支援）不算射击');
}

// ==================== ⑧ 卡牌 ====================
section('⑧ 卡牌：校验与资格');
{
  const cards = require('../js/tank_cards.js');
  const cardIds = ['cb_radar', 'cb_radar_window', 'cb_radar_sector', 'cb_radar_sources'];
  const cardById = {};
  for (const id of cardIds) {
    const c = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'cards', id + '.json'), 'utf8'));
    cardById[id] = c;
    const errs = cards.validateCard(c);
    ok(Array.isArray(errs) && errs.length === 0,
      `cards/${id}.json 校验通过（${JSON.stringify(errs)}）`);
  }
  ok(cards.RADAR_PASSIVE_KEYS.length === 4
    && cards.RADAR_PASSIVE_KEYS.every(k => cards.PASSIVE_KEYS.includes(k)),
    '四键都在 PASSIVE_KEYS 白名单内');
  const radarSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'tank_radar.js'), 'utf8');
  ok(cards.RADAR_PASSIVE_KEYS.every(k => radarSrc.includes(`'${k}'`)),
    '每个雷达键都被 tank_radar.js 消费（防键表漂移）');
  const upIds = ['cb_radar_window', 'cb_radar_sector', 'cb_radar_sources'];
  const held = { abilities: [], cardEffects: [BASE_EFF] };

  RULES.radar.enabled = false;
  ok(cardIds.every(id => cards.cardEligible(cardById[id], { abilities: [], cardEffects: [] }) === false),
    '负向：总开关关闭 → 四张卡都不进抽卡池');
  RULES.radar.enabled = true;
  ok(cards.cardEligible(cardById.cb_radar, { abilities: [], cardEffects: [] }) === true,
    '总开关开启：基础卡合格');
  ok(upIds.every(id => cards.cardEligible(cardById[id], { abilities: [], cardEffects: [] }) === false),
    '负向：未持基础卡 → 三张升级卡不合格（requiresPassive）');
  ok(upIds.every(id => cards.cardEligible(cardById[id], held) === true),
    '已持基础卡 → 三张升级卡合格');
  ok(cards.cardEligible(cardById.cb_radar_window,
    { abilities: [], cardEffects: [BASE_EFF], cards: { cb_radar_window: 2 } }) === false,
    '负向：窗口延长叠满 2 层后不再提供');
  const bad = { id: 'x', name: 'x', rarity: 'rare', desc: 'x',
    effects: [{ type: 'passive', key: 'cb_radar', value: 1, requiresPassive: 'nope' }] };
  ok(cards.validateCard(bad).length > 0, '负向：requiresPassive 拼写错误被校验拦下');

  const tank = { cardEffects: [], modifiers: [] };
  cards.applyCardEffects(tank, cardById.cb_radar, {});
  ok(tank.cardEffects.some(e => e.type === 'passive' && e.key === 'cb_radar' && e.cardId === 'cb_radar'),
    '应用基础卡 → cardEffects 落条目（被动槽可识别）');
  ok(cards.ownedPassiveCardIds(tank).indexOf('cb_radar') >= 0, '基础卡占一个被动技能槽');
}

// ==================== ⑨ 页面接线形状 ====================
section('⑨ 页面接线形状（剥注释后匹配）');
{
  // 只剥「整行注释」与「行首块注释」——不做全文 \/\*…\*\/ 配对（页面里的字符串/正则会误吞代码段）
  function stripComments(src) {
    return src.replace(/<!--[\s\S]*?-->/g, '')
      .split('\n')
      .filter(l => !/^\s*\/\//.test(l))
      .join('\n')
      .replace(/^[ \t]*\/\*[\s\S]*?\*\/[ \t]*$/gm, '');
  }
  const read = f => stripComments(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'));
  const battle = read('tank_battle.html');
  const bench = read('tank_bench.html');
  ok(/<script src="js\/tank_radar\.js"><\/script>/.test(battle)
    && /<script src="js\/tank_radar\.js"><\/script>/.test(bench), 'battle / bench 都加载 js/tank_radar.js');
  ok(/function drawRadarOverlay\(\)/.test(battle) && /drawRadarOverlay\(\);/.test(battle),
    'battle：绘制入口已挂进叠加层');
  ok(/radarThreats\(player, aiEnemiesCache\)/.test(battle)
    && /drawRadarSectors\(ctx, minimapLayout\(/.test(battle),
    'battle：屏幕边缘 + 小地图扇区同源 radarThreats');
  ok(/radarExposureRemain\(player\)/.test(battle) && /drawBatteryExposedBadge\(ctx, remain/.test(battle),
    'battle：炮位暴露徽标');
  ok(/radarThreats\(player, entities\)/.test(bench) && /drawRadarBearings\(ctx, list/.test(bench)
    && /drawBatteryExposedBadge\(ctx, radarExposureRemain\(player\)/.test(bench),
    'bench：同源 radarThreats + 同绘制函数');
  ok(/function benchSpgFireOnce\(\)/.test(bench) && /tankClass === 'spg'/.test(bench),
    'bench：敌方火炮开火一次的单点验证入口');
  ok(!/tank_radar\.js/.test(read('tank_3d.html')), '负向（已知边界）：3D 切片不接雷达');
}

// ==================== ⑩ 绘制纯函数 ====================
section('⑩ 绘制纯函数（stub ctx）');
{
  const BD = require('../js/tank_battledraw.js');
  const MM = require('../js/tank_minimap.js');
  function stubCtx() {
    const c = { arcs: 0, texts: [] };
    c.save = () => {}; c.restore = () => {}; c.translate = () => {};
    c.beginPath = () => {}; c.moveTo = () => {}; c.closePath = () => {};
    c.fill = () => {}; c.stroke = () => {}; c.rect = () => {}; c.clip = () => {};
    c.fillRect = () => {}; c.strokeRect = () => {};
    c.arc = function () { this.arcs++; };
    c.fillText = function (t) { this.texts.push(t); };
    c.measureText = function (t) { return { width: t.length * 8 }; };
    return c;
  }
  const geom = { cx: 640, cy: 360, halfW: 616, halfH: 336 };
  const c1 = stubCtx();
  BD.drawRadarBearings(c1, [{ angle: 0, sectorDeg: 30, remain: 6 }, { angle: Math.PI / 2, sectorDeg: 20, remain: 1 }], geom);
  ok(c1.arcs === 2 && c1.texts.length === 2, '屏幕边缘扇面：每个方位一段扇形 + 「炮位」标注');
  const c2 = stubCtx();
  BD.drawRadarBearings(c2, [], geom);
  ok(c2.arcs === 0 && c2.texts.length === 0, '负向：空列表不画');
  const c3 = stubCtx();
  BD.drawBatteryExposedBadge(c3, 0, 100, 100);
  ok(c3.texts.length === 0, '负向：未暴露不画徽标');
  BD.drawBatteryExposedBadge(c3, 5.2, 100, 100);
  ok(c3.texts.length === 1 && c3.texts[0] === '炮位暴露 5.2s', '暴露徽标显示剩余秒数');
  const layout = MM.minimapLayout(2000, 1000, 160, 100);
  const c4 = stubCtx();
  MM.drawRadarSectors(c4, layout, { x: 10, y: 10, w: 160, h: 100, origin: { x: 1000, y: 500 },
    list: [{ angle: Math.PI, sectorDeg: 30, remain: 6 }] });
  ok(c4.arcs === 1, '小地图扇区：每个方位一段扇形');
  const c5 = stubCtx();
  MM.drawRadarSectors(c5, layout, { x: 10, y: 10, w: 160, h: 100, origin: { x: 0, y: 0 }, list: [] });
  ok(c5.arcs === 0, '负向：小地图空列表不画');
}

console.log('\n' + '='.repeat(60));
console.log(`通过 ${fails === 0 ? '全部' : '部分'}，失败 ${fails}`);
process.exitCode = fails === 0 ? 0 : 1;
