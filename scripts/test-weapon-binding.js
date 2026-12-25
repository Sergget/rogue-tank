'use strict';
// test-weapon-binding.js — 车库武器固化 · 运行时读取点（序 8 第三批 §4.226）测试。
// 覆盖：炮口点无锚点逐位一致（负向）、主/副武器锚点坐标帧、关停开关、三池过滤互不串扰、
//       敌军构成确定性、页面与服务端接线形状。
// 运行：node scripts/test-weapon-binding.js（npm test 已纳入）
const U = require('../js/tank_utils.js');
const R = require('../js/tank_rules.js');
global.TAU = U.TAU; global.rotate = U.rotate; global.norm = U.norm;
global.distToSegment = U.distToSegment; global.angDiff = U.angDiff;
global.RULES = R.RULES;
const HG = require('../js/tank_halfgeom.js');
global.normalizeBarrel = HG.normalizeBarrel;
const G = require('../js/tank_geometry.js');
global.getPartZRange = G.getPartZRange;
const MD = require('../js/tank_model.js');
const S = require('../js/tank_schema.js');
const A = require('../js/tank_ally_command.js');
const SC = require('../js/tank_screens.js');
const NG = require('../js/tank_nodegen.js');
global.createRNG = NG.createRNG; global.generateNode = NG.generateNode;
global.generateStrip = NG.generateStrip; global.clearCoversOnRoads = NG.clearCoversOnRoads;
global.pickTemplate = NG.pickTemplate; global.getTemplates = NG.getTemplates;
const MAP = require('../js/tank_map.js');

const fs = require('fs');
const path = require('path');
const { stripComments } = require('./lib/strip-comments.cjs');
const ROOT = path.join(__dirname, '..');
const TANKS_DIR = path.join(ROOT, 'tanks');

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`✓ ${label}`);
  else { fails++; console.error(`✗ ${label}`); }
}
function section(name) { console.log(`\n--- ${name} ---`); }
const near = (a, b, eps) => Math.abs(a - b) <= (eps || 1e-9);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// 逐位一致：x / y 都 Object.is 相等（muzzlePoint 内部另行调用 gunTip，故不比较对象引用）
const bitSame = (a, b) => !!a && !!b && Object.is(a.x, b.x) && Object.is(a.y, b.y);
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

const tankFiles = fs.readdirSync(TANKS_DIR).filter(f => f.endsWith('.json')).sort();
const tankSpecs = tankFiles.map(f => JSON.parse(fs.readFileSync(path.join(TANKS_DIR, f), 'utf8')));
const baseSpec = tankSpecs.find(s => s.id === 'tiger-I') || tankSpecs[0];
const POSES = [
  { x: 0, y: 0, hullAngle: 0, turretAngle: 0 },
  { x: 123.5, y: -77.25, hullAngle: 0.7, turretAngle: 2.1 },
  { x: -400, y: 960, hullAngle: -2.9, turretAngle: 5.5 },
  { x: 33.3, y: 44.4, hullAngle: 3.14159, turretAngle: -1.2345 },
];
function mkTank(spec, pose) {
  const t = MD.makeTank(Object.assign({ id: 'wb', team: 'enemy' }, pose));
  if (spec) MD.applyTankConfig(t, spec);
  return t;
}
const withAppearance = (spec, app) => {
  const c = JSON.parse(JSON.stringify(spec));
  c.appearance = Object.assign({}, c.appearance || {}, app);
  return c;
};

// ================= ① 负向：无锚点 ⇒ 炮口点与 gunTip 逐位一致 =================
section('① 无锚点：muzzlePoint 与 gunTip 逐位一致');
{
  let identical = 0, total = 0, anchored = 0;
  for (const spec of tankSpecs) {
    for (const pose of POSES) {
      const t = mkTank(spec, pose);
      const mp = G.muzzlePoint(t), gt = G.gunTip(t);
      total++;
      if (bitSame(mp, gt)) identical++;
      if (t.muzzleAnchor || (t.secondaryWeaponAnchor && (t.secondaryWeaponAnchor.mount || t.secondaryWeaponAnchor.muzzleAnchor))) anchored++;
    }
  }
  ok(identical === total, `① ${tankSpecs.length} 台既有车 × ${POSES.length} 姿态：muzzlePoint === gunTip（${identical}/${total}，x / y 逐位相等）`);
  ok(anchored === 0, '① 既有车摄入后不带任何锚点（缺省回退真被走到）');
  const bare = mkTank(null, POSES[1]);
  ok(bitSame(G.muzzlePoint(bare), G.gunTip(bare)) && G.secondaryAnchorOrigin(bare) === null,
    '① 未 applyTankConfig 的裸实体同样回退');
}

// ================= ② 主武器锚点：摄入、坐标帧、关停开关 =================
section('② 主武器锚点');
{
  const axis = (baseSpec.turret && baseSpec.turret.axis) || { dx: 0, dy: 0 };
  const LOCAL = [41.5, -6.25];
  const spec = withAppearance(baseSpec, { primaryWeapon: { muzzleAnchor: [LOCAL[0] + axis.dx, LOCAL[1] + axis.dy] } });
  const t = mkTank(spec, POSES[1]);
  ok(same(t.muzzleAnchor, LOCAL), `② 摄入时按 −axis 换算到运行时炮塔局部帧（axis=(${axis.dx}, ${axis.dy})）`);
  {
    const p = G.turretPivot(t), r = U.rotate(LOCAL[0], LOCAL[1], t.turretAngle);
    const mp = G.muzzlePoint(t);
    ok(Object.is(mp.x, p.x + r.x) && Object.is(mp.y, p.y + r.y) && mp !== G.gunTip(t),
      '② 炮口点 = 炮塔支点 + rotate(锚点, 炮塔朝向)（世界坐标）');
  }
  // 坐标帧自洽：把锚点写在「现行 gunTip 对应的作者帧位置」，算出来的炮口点必须回到 gunTip
  {
    let worst = 0;
    for (const pose of POSES) {
      const t0 = mkTank(baseSpec, pose);
      const p = G.turretPivot(t0), gt = G.gunTip(t0);
      const loc = U.rotate(gt.x - p.x, gt.y - p.y, -t0.turretAngle);
      const t1 = mkTank(withAppearance(baseSpec, { primaryWeapon: { muzzleAnchor: [loc.x + axis.dx, loc.y + axis.dy] } }), pose);
      const mp = G.muzzlePoint(t1);
      worst = Math.max(worst, Math.abs(mp.x - gt.x), Math.abs(mp.y - gt.y));
    }
    ok(worst < 1e-9, `② 锚点写在现行炮口处 ⇒ 炮口点回到 gunTip（最大偏差 ${worst.toExponential(2)}px）`);
  }
  // 非法形状 ⇒ 不挂锚点（运行时防御；入库侧另有 validateTank 拒绝）
  {
    const bad = [[1], ['1', 2], [NaN, 0], null, { x: 1, y: 2 }];
    const allNull = bad.every(v => mkTank(withAppearance(baseSpec, { primaryWeapon: { muzzleAnchor: v } }), POSES[0]).muzzleAnchor === null);
    ok(allNull, '② 形状非法的 muzzleAnchor 一律不挂（回退 gunTip）');
  }
  // 切车不残留：先挂锚点的实体再吃一份无锚点配置
  {
    const t2 = mkTank(spec, POSES[0]);
    MD.applyTankConfig(t2, baseSpec);
    ok(t2.muzzleAnchor === null && bitSame(G.muzzlePoint(t2), G.gunTip(t2)), '② 换回无锚点配置后不残留上一辆车的锚点');
  }
  // 关停开关
  {
    const prev = R.RULES.weaponAnchors.enabled;
    R.RULES.weaponAnchors.enabled = false;
    try {
      const off = mkTank(withAppearance(baseSpec, {
        primaryWeapon: { muzzleAnchor: [10, 0] },
        secondaryWeapon: { mount: [1, 2], angle: 0, muzzleAnchor: [3, 0] },
      }), POSES[1]);
      ok(off.muzzleAnchor === null && off.secondaryWeaponAnchor === null
        && bitSame(G.muzzlePoint(off), G.gunTip(off)) && G.secondaryAnchorOrigin(off) === null,
        '② RULES.weaponAnchors.enabled=false ⇒ 实体不带锚点，全部回退现行口径');
    } finally { R.RULES.weaponAnchors.enabled = prev; }
    const on = mkTank(spec, POSES[1]);
    ok(prev === true && on.muzzleAnchor !== null, '② 开关恢复后锚点照常摄入（默认开启）');
  }
}

// ================= ③ 副武器锚点原点 =================
section('③ 副武器锚点原点');
{
  const t = mkTank(withAppearance(baseSpec, { secondaryWeapon: { mount: [10, -4], angle: Math.PI / 2, muzzleAnchor: [6, 0] } }), POSES[1]);
  const ha = t.hullAngle;
  ok(same(t.secondaryWeaponAnchor, { mount: [10, -4], angle: Math.PI / 2, muzzleAnchor: [6, 0] }), '③ 副武器三字段原样挂到实体（车体局部帧，不做换算）');
  {
    const o = G.secondaryAnchorOrigin(t);
    const root = U.rotate(10, -4, ha), tip = U.rotate(6, 0, ha + Math.PI / 2);
    ok(near(o.rootX, t.x + root.x) && near(o.rootY, t.y + root.y) && near(o.x, o.rootX + tip.x) && near(o.y, o.rootY + tip.y),
      '③ 安装点 = 车体中心 + rotate(mount, 车体朝向)；炮口 = 安装点 + rotate(muzzleAnchor, 车体朝向 + angle)');
  }
  {
    const o = G.secondaryAnchorOrigin(t, 1.0);
    const tip = U.rotate(6, 0, 1.0);
    ok(near(o.x, o.rootX + tip.x) && near(o.y, o.rootY + tip.y), '③ 传入 aimAngle 时炮口按 aimAngle 旋转（自动塔绕安装点转）');
  }
  {
    const mountOnly = mkTank(withAppearance(baseSpec, { secondaryWeapon: { mount: [3, 7] } }), POSES[1]);
    const o = G.secondaryAnchorOrigin(mountOnly);
    ok(o && o.x === o.rootX && o.y === o.rootY, '③ 只有 mount ⇒ 炮口即安装点');
    const muzzleOnly = mkTank(withAppearance(baseSpec, { secondaryWeapon: { muzzleAnchor: [5, 0], angle: 0 } }), POSES[1]);
    const o2 = G.secondaryAnchorOrigin(muzzleOnly);
    ok(o2 && near(o2.rootX, muzzleOnly.x) && near(o2.rootY, muzzleOnly.y), '③ 没有 mount ⇒ 安装点取车体中心');
    const angleOnly = mkTank(withAppearance(baseSpec, { secondaryWeapon: { angle: 0.5 } }), POSES[1]);
    ok(angleOnly.secondaryWeaponAnchor.angle === 0.5 && G.secondaryAnchorOrigin(angleOnly) === null, '③ 只有 angle ⇒ 不产生发射原点（仍走现行主炮口）');
  }
}

// ================= ④ 三池过滤互不串扰 =================
section('④ 三池过滤互不串扰');
{
  const list = {
    a: { id: 'a', availability: { player: false, ally: true, enemy: true } },
    b: { id: 'b', availability: { player: true, ally: false, enemy: true } },
    c: { id: 'c', availability: { player: true, ally: true, enemy: false } },
    d: { id: 'd' },
    dummy: { id: 'dummy' },
  };
  ok(S.tankAvailable(list.a, 'player') === false && S.tankAvailable(list.a, 'ally') === true && S.tankAvailable(list.a, 'enemy') === true,
    '④ player:false 的车：玩家池不可用、友军池与敌方池仍可用');
  ok(S.tankAvailable(list.d, 'player') && S.tankAvailable(list.d, 'ally') && S.tankAvailable(list.d, 'enemy'),
    '④ 不带 availability 的车：三池全可用（缺省全 true）');
  ok(S.tankAvailable(list.d, 'boss') === false && S.tankAvailable(null, 'player') === true, '④ 未知池 ⇒ false；空 spec ⇒ 全 true');
  ok(same(S.tankIdsForPool(list, 'player'), ['b', 'c', 'd', 'dummy'])
    && same(S.tankIdsForPool(list, 'ally', 'dummy'), ['a', 'c', 'd'])
    && same(S.tankIdsForPool(list, 'enemy', 'dummy'), ['a', 'b', 'd'])
    && same(S.tankIdsForPool(null, 'enemy'), []),
    '④ tankIdsForPool：三个池各自过滤、保持键序、exclude 生效');

  // 玩家车库
  const vmA = SC.buildLoadoutViewModel({ profile: { selectedTankId: 'a', ammoLoadout: ['ap'] }, tankListData: list, ammoTypes: {} });
  const vmD = SC.buildLoadoutViewModel({ profile: { selectedTankId: 'd', ammoLoadout: ['ap'] }, tankListData: list, ammoTypes: {} });
  ok(same(vmA.tankCards.map(c => c.id), ['b', 'c', 'd', 'dummy']), '④ 车库卡片不含 player:false 的车，但含 enemy:false 的车（不串扰）');
  ok(vmA.ready === false && vmA.hint.includes('不在可出战列表') && vmD.ready === true, '④ player:false 的车不能出击并给出提示；可用车可出击');
  ok(SC.deploymentReady({ selectedTankId: 'c', ammoLoadout: ['ap'] }, list) === true, '④ enemy:false 不影响玩家车库就绪判定');

  // 友军池
  ok(A.allyTankIdFor(list, { allyTankId: 'a' }) === 'a', '④ 配置的友军车型 ally 可用 ⇒ 沿用');
  ok(A.allyTankIdFor(list, { allyTankId: 'b' }) === 'a', '④ 配置的友军车型 ally:false ⇒ 换成首个可用车型（字典序、排除 dummy）');
  ok(A.allyTankIdFor(list, { allyTankId: 'zzz' }) === 'zzz' && A.allyTankIdFor(null, { allyTankId: 'b' }) === 'b',
    '④ 列表里没有配置 id / 列表未就绪 ⇒ 沿用配置 id（不因过滤误伤）');
  const noneAlly = { x: { id: 'x', availability: { player: true, ally: false, enemy: true } } };
  ok(A.allyTankIdFor(noneAlly, { allyTankId: 'x' }) === null, '④ 列表内无 ally 可用车型 ⇒ null（调用方不传配置）');
  ok(A.allyTankIdFor({ 'panzer-IV': { id: 'panzer-IV' } }) === 'panzer-IV', '④ 缺省配置（RULES.allyCommand.allyTankId）可用 ⇒ 沿用');

  // 敌方池
  const cfg = { enemyTankPool: ['a', 'b', 'c', 'd'] };
  const enemyIds = MAP.enemyCompositionForDepth(0, 0.8, NG.createRNG(7), cfg, 60, id => S.tankAvailable(list[id], 'enemy')).map(s => s.tankId);
  ok(enemyIds.length === 60 && !enemyIds.includes('c') && enemyIds.includes('a') && enemyIds.includes('b'),
    '④ 敌方构成：enemy:false 的车不出现，player:false 的车照常出现');
  const emptyPool = MAP.enemyCompositionForDepth(0, 0.5, NG.createRNG(7), { enemyTankPool: ['c'] }, 5, () => false);
  ok(emptyPool.length === 5 && emptyPool.every(s => s.tankId === 'dummy'), '④ 过滤后池为空 ⇒ 回退 dummy（节点不为空）');
}

// ================= ⑤ 敌军构成确定性 =================
section('⑤ 敌军构成确定性');
{
  const cfg = { enemyTankPool: R.RULES.nodeMap.enemyTankPool };
  const plain = MAP.enemyCompositionForDepth(2, 0.6, NG.createRNG(42), cfg, 30);
  const allOk = MAP.enemyCompositionForDepth(2, 0.6, NG.createRNG(42), cfg, 30, () => true);
  ok(same(plain, allOk), '⑤ 全可用谓词 ⇒ 与不传谓词逐字段一致（零回归）');
  {
    const r1 = NG.createRNG(42), r2 = NG.createRNG(42);
    MAP.enemyCompositionForDepth(2, 0.6, r1, cfg, 30);
    MAP.enemyCompositionForDepth(2, 0.6, r2, cfg, 30, id => id !== 'tiger-I');
    const tail1 = [r1(), r1(), r1()], tail2 = [r2(), r2(), r2()];
    ok(same(tail1, tail2), '⑤ 过滤只改池内容、不改 rng 调用次数（后续抽样序列一致）');
  }
  {
    const runA = MAP.generateRun('wb-seed', 2);
    const runB = MAP.generateRun('wb-seed', 2, undefined, { enemyAvailable: () => true });
    ok(same(runA.nodes, runB.nodes), '⑤ generateRun 带全可用谓词 ⇒ 节点与不带谓词完全一致');
    const runC = MAP.generateRun('wb-seed', 2, undefined, { enemyAvailable: id => id !== 'tiger-I' });
    const idsOf = (run) => run.nodes.reduce((acc, n) => acc.concat((n.enemies || []).map(e => e.tankId)), []);
    ok(idsOf(runC).length > 0 && !idsOf(runC).includes('tiger-I'), '⑤ generateRun 谓词透传到每个节点的敌军构成');
    MAP.extendRun(runC);
    ok(runC.nodes.length === 3 && !idsOf(runC).includes('tiger-I'), '⑤ extendRun 复用 run.genOpts（续接节点同样过滤）');
    MAP.extendRun(runB);
    ok(same(runB.nodes[2], MAP.generateRun('wb-seed', 3).nodes[2]), '⑤ 全可用时续接节点与一次性生成长链一致');
  }
}

// ================= ⑥ 页面与服务端接线形状 =================
section('⑥ 页面与服务端接线');
{
  for (const page of ['tank_battle.html', 'tank_3d.html', 'tank_bench.html', 'tank_codex.html']) {
    const html = read(page);
    ok(/<script src="js\/tank_schema\.js"><\/script>\s*<script src="js\/tank_geometry\.js"><\/script>/.test(html),
      `⑥ ${page} 在 tank_geometry.js 之前引入 tank_schema.js`);
  }
  const battle = stripComments(read('tank_battle.html'));
  const need = ['filterEnemyPool(', 'playerAvailable(', 'allyTankIdFor(tankListData, cfg)', '{ enemyAvailable }', 'muzzlePoint(player)'];
  const miss = need.filter(s => !battle.includes(s));
  ok(miss.length === 0, `⑥ battle：三池/锚点/谓词全部接线（缺：${miss.join(', ') || '无'}）`);
  ok(!/\bgunTip\(player\)/.test(battle), '⑥ battle：玩家炮口调用点已全部改走 muzzlePoint');
  const t3d = stripComments(read('tank_3d.html'));
  ok(t3d.includes('poolTankIds(') && t3d.includes('allyTankIdFor('), '⑥ 3d：按池过滤与友军车型解析已接线');
  const codex = stripComments(read('tank_codex.html'));
  ok(codex.includes('/api/tanks?pool=enemy') && codex.includes("tankAvailable(tanksData[id], 'enemy')"), '⑥ 图鉴：按敌方池取数并二次过滤');
  const server = stripComments(read('server.js'));
  ok(server.includes("searchParams.get('pool')") && server.includes('tankAvailable(spec, pool)'), '⑥ 服务端：?pool= 过滤已接线');
  const map = stripComments(read('js/tank_map.js'));
  ok(map.includes('opts.enemyAvailable') && map.includes('run.genOpts'), '⑥ tank_map：谓词透传与 genOpts 复用已接线');
  ok(stripComments('x = 1; // muzzlePoint(player)') === 'x = 1; '
    && /muzzlePoint/.test('/* muzzlePoint */ a') && !/muzzlePoint/.test(stripComments('/* muzzlePoint */ a'))
    && stripComments('a; // tanks/*.json\nb = 2;').includes('b = 2;'),
    '⑥ 防恒真：剥注释判据确实剥掉注释里的标识符，且行注释里的 /* 不会吞掉后面的代码');
}

console.log(fails === 0 ? '\n全部通过：test-weapon-binding.js' : `\n${fails} 项失败：test-weapon-binding.js`);
process.exit(fails === 0 ? 0 : 1);
