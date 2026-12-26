'use strict';
// test-schema.js — 外部 JSON 契约（车库武器固化 · 契约层 §4.224 / 设计器面板与导出 §4.225）测试。
// 覆盖：契约登记、既有 tanks/*.json 零回归、validateTank 正/负向、规范化读写、设计器接线、
//       运行时读取点登记（§4.226）、服务端入库拒绝与 ?pool= 过滤（真实 HTTP）。
// 运行：node scripts/test-schema.js（npm test 已纳入）
require('../js/tank_utils.js');
const RULES_MOD = require('../js/tank_rules.js');
global.RULES = RULES_MOD.RULES;
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { validateTank, AVAILABILITY_KEYS, CONTRACT_FIELDS, designerPassthroughForExport, DESIGNER_PASSTHROUGH_KEYS } = require('../js/tank_schema.js');
const { stripComments } = require('./lib/strip-comments.cjs');

const ROOT = path.join(__dirname, '..');
const TANKS_DIR = path.join(ROOT, 'tanks');
let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`✓ ${label}`);
  else { fails++; console.error(`✗ ${label}`); }
}
function section(name) { console.log(`\n--- ${name} ---`); }

const fullValid = () => ({
  id: 'contract_sample',
  availability: { player: true, ally: false, enemy: true },
  appearance: {
    cupola: { x: 1 },                       // 既有子键：不受影响
    primaryWeapon: { muzzleAnchor: [42, -3] },
    secondaryWeapon: { mount: [0, 12], angle: 0, muzzleAnchor: [4, 12] },
  },
});

// ================= ① 契约登记 =================
section('① 契约登记');
ok(JSON.stringify(AVAILABILITY_KEYS) === JSON.stringify(['player', 'ally', 'enemy']),
  '① availability 三键 = player / ally / enemy');
ok(CONTRACT_FIELDS.some(f => f.path === 'availability' && f.type === 'boolTriple'),
  '① availability 登记为 boolTriple');
ok(['appearance.primaryWeapon.muzzleAnchor', 'appearance.secondaryWeapon.mount',
  'appearance.secondaryWeapon.angle', 'appearance.secondaryWeapon.muzzleAnchor']
  .every(p => CONTRACT_FIELDS.some(f => f.path === p)),
  '① 四个锚点字段全部登记');

// ================= ② 既有数据零回归 =================
section('② 既有 tanks/*.json 零回归');
{
  const files = fs.readdirSync(TANKS_DIR).filter(f => f.endsWith('.json')).sort();
  ok(files.length > 0, `② 读到坦克配置（${files.length} 个）`);
  // 2026-12-26（序 8 ⑤ §4.231 / §4.233）：22 台新车带 availability（先只进玩家车库）；
  // 既有配置仍不带——「整块缺省合法」这条路径由它们继续真被走到。
  const NEW_CORE = ['2S19', 'BMP-2', 'BMP-3', 'BMPT', 'M1A2_SEP', 'T-62', 'T-72B'];
  const NEW_REST = ['M60A1', 'Leopard_2A6', 'Challenger_2', 'K2', 'T-14', 'Puma', 'ZBD-04A', 'Warrior',
    'CV9035', 'Centauro_B1', 'BTR-82A', 'PzH_2000', '2S7_Pion', 'Object_490', 'PL-01'];
  const NEW_IDS = NEW_CORE.concat(NEW_REST);
  let bad = 0, withAvail = 0, legacy = 0, newPoolBad = 0;
  for (const f of files) {
    const spec = JSON.parse(fs.readFileSync(path.join(TANKS_DIR, f), 'utf8'));
    if (!validateTank(spec).ok) bad++;
    if (spec.availability === undefined) { legacy++; continue; }
    withAvail++;
    const a = spec.availability;
    if (!(NEW_IDS.includes(spec.id) && a.player === true && a.ally === false && a.enemy === false)) newPoolBad++;
  }
  ok(bad === 0, `② 既有配置全部通过校验（失败 ${bad} 个）`);
  ok(legacy > 0, `② 仍有不带 availability 的既有配置（${legacy} 个，证明「整块缺省合法」这条路径真被走到）`);
  ok(withAvail === NEW_IDS.length && newPoolBad === 0,
    `② 带 availability 的恰为新车 ${NEW_IDS.length} 台，且仅玩家池可用（异常 ${newPoolBad} 个）`);
  // 负向：缺省 availability 时必须合法（否则旧车存不进去）
  ok(validateTank({ id: 'x', hp: 100 }).ok, '② 负向对照：完全不带契约字段的 spec 必须通过');
}

// ================= ②b 运行时读取点登记（§4.226） =================
section('②b 运行时读取点登记');
{
  // 契约层的职责只有「登记 + 校验 + 规范化读写（给设计器）」；运行时读锚点是第三批（§4.226）。
  // 这里锁住「谁读、谁不读」：读锚点的模块必须在代码里（剥掉注释后）真的引用了锚点标识符；
  // 特效层 tank_fx.js 只收坐标、不得直接读契约字段（起点由调用方给）。
  const reads = (f) => /muzzleAnchor|secondaryWeaponAnchor|muzzlePoint/.test(stripComments(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  const mustRead = ['js/tank_model.js', 'js/tank_fire.js', 'js/tank_weapons.js', 'js/tank_battledraw.js', 'js/tank_scene3d.js'];
  const missing = mustRead.filter(f => !reads(f));
  ok(missing.length === 0, `②b 五个运行时模块都已读锚点（未读：${missing.join(', ') || '无'}）`);
  ok(!reads('js/tank_fx.js'), '②b tank_fx.js 不直接读锚点（特效只收坐标）');
  ok(RULES_MOD.RULES.weaponAnchors && RULES_MOD.RULES.weaponAnchors.enabled === true,
    '②b 关停开关 RULES.weaponAnchors.enabled 存在且默认开启');
}

// ================= ③ 正向 =================
section('③ 正向：合法契约必须通过');
ok(validateTank(fullValid()).ok, '③ 完整契约（availability + 主/副武器锚点）通过');
ok(validateTank({ availability: { player: false, ally: false, enemy: false } }).ok,
  '③ 只有 availability（全 false 也是合法值）通过');
ok(validateTank({ appearance: { primaryWeapon: { muzzleAnchor: [0, 0] } } }).ok,
  '③ 只有主武器锚点通过');
ok(validateTank({ appearance: { engineDeck: {}, secondaryWeapon: { angle: -1.5 } } }).ok,
  '③ 既有 appearance 子键 + 副武器 angle 通过');

// ================= ④ 负向：非法值必须被拒 =================
section('④ 负向：非法值必须被 validateTank 拒绝');
{
  const reject = (label, spec, expectPath) => {
    const r = validateTank(spec);
    const hit = !r.ok && (!expectPath || r.errors.some(e => e.includes(expectPath)));
    ok(hit, `④ ${label}${r.ok ? '（实际通过了）' : ''}`);
  };
  reject('availability 是字符串', { availability: 'all' }, 'availability');
  reject('availability 是数组', { availability: [true, true, true] }, 'availability');
  reject('availability 是 null', { availability: null }, 'availability');
  reject('availability 缺键（只有 player / ally）', { availability: { player: true, ally: true } }, 'availability.enemy');
  reject('availability 值非布尔（字符串）', { availability: { player: 'yes', ally: true, enemy: true } }, 'availability.player');
  reject('availability 值非布尔（数字 0）', { availability: { player: 0, ally: true, enemy: true } }, 'availability.player');
  reject('availability 未知键（拼错键名不得静默放行）',
    { availability: { player: true, ally: true, enemy: true, playr: false } }, 'availability.playr');
  reject('muzzleAnchor 只有 1 个数', { appearance: { primaryWeapon: { muzzleAnchor: [1] } } }, 'appearance.primaryWeapon.muzzleAnchor');
  reject('muzzleAnchor 有 3 个数', { appearance: { primaryWeapon: { muzzleAnchor: [1, 2, 3] } } }, 'appearance.primaryWeapon.muzzleAnchor');
  reject('muzzleAnchor 含字符串', { appearance: { primaryWeapon: { muzzleAnchor: ['1', 2] } } }, 'appearance.primaryWeapon.muzzleAnchor');
  reject('muzzleAnchor 含 NaN', { appearance: { primaryWeapon: { muzzleAnchor: [NaN, 0] } } }, 'appearance.primaryWeapon.muzzleAnchor');
  reject('muzzleAnchor 是 null', { appearance: { primaryWeapon: { muzzleAnchor: null } } }, 'appearance.primaryWeapon.muzzleAnchor');
  reject('muzzleAnchor 是对象', { appearance: { primaryWeapon: { muzzleAnchor: { x: 1, y: 2 } } } }, 'appearance.primaryWeapon.muzzleAnchor');
  reject('secondaryWeapon.mount 非点', { appearance: { secondaryWeapon: { mount: [0] } } }, 'appearance.secondaryWeapon.mount');
  reject('secondaryWeapon.angle 是字符串', { appearance: { secondaryWeapon: { angle: '0' } } }, 'appearance.secondaryWeapon.angle');
  reject('appearance 是数组', { appearance: [] }, 'appearance');
  reject('primaryWeapon 是字符串', { appearance: { primaryWeapon: 'gun' } }, 'appearance.primaryWeapon');
  reject('spec 是 null', null);
  reject('spec 是数组', []);
  // 防恒真：合法样例在同一套判据下必须通过（否则「什么都拒」也能全绿）
  ok(validateTank(fullValid()).ok, '④ 防恒真：合法样例不被误拒');
}

// ================= ⑥ 契约字段的规范化读写（设计器面板与导出共用，§4.225） =================
section('⑥ 规范化读写：normalize* / *ForExport');
{
  const S = require('../js/tank_schema.js');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const ALL_TRUE = { player: true, ally: true, enemy: true };
  const EMPTY = S.emptyWeaponAnchors();

  // ---- availability 读 ----
  ok(same(S.normalizeAvailability(undefined), ALL_TRUE), '⑥ 读：整块缺省 → 全 true');
  ok(same(S.normalizeAvailability({ enemy: false }), { player: true, ally: true, enemy: false }),
    '⑥ 读：部分给出 → 其余缺省 true');
  ok(same(S.normalizeAvailability({ player: 'no', ally: 0, enemy: null }), ALL_TRUE),
    '⑥ 读：非布尔值按缺省 true（非法值由入库侧拒绝）');
  ok(same(S.normalizeAvailability('all'), ALL_TRUE) && same(S.normalizeAvailability([false, false, false]), ALL_TRUE),
    '⑥ 读：非对象入参 → 全 true');

  // ---- availability 写 ----
  ok(S.availabilityForExport(ALL_TRUE) === null, '⑥ 写：全 true → null（不写键，旧车零污染）');
  ok(same(S.availabilityForExport({ player: true, ally: true, enemy: false }), { player: true, ally: true, enemy: false }),
    '⑥ 写：任一 false → 恰好三个布尔');
  ok(S.availabilityForExport({ player: 'x', ally: 1, enemy: {} }) === null,
    '⑥ 写：非布尔值归一为 true 后不写键');
  ok(validateTank({ availability: S.availabilityForExport({ player: false, ally: true, enemy: true }) }).ok,
    '⑥ 写出的 availability 必过 validateTank');
  {
    const combos = [];
    for (const p of [false, true]) for (const a of [false, true]) for (const e of [false, true]) {
      combos.push({ player: p, ally: a, enemy: e });
    }
    ok(combos.length === 8 && combos.every(av => {
      const x = S.availabilityForExport(av);
      if (x === null) return av.player && av.ally && av.enemy;
      return same(x, av) && validateTank({ availability: x }).ok;
    }), '⑥ 八种布尔组合：全 true 不写键，其余原样写出且合法');
  }

  // ---- 锚点读 ----
  ok(same(S.normalizeWeaponAnchors(undefined), EMPTY) && same(S.normalizeWeaponAnchors({}), EMPTY),
    '⑥ 读：appearance 缺省 → 四个字段全 null');
  ok(same(S.normalizeWeaponAnchors({
    primaryWeapon: { muzzleAnchor: [42, -3] },
    secondaryWeapon: { mount: [0, 12], angle: 0.5, muzzleAnchor: [4, 12] },
  }), { primaryMuzzle: [42, -3], secondaryMount: [0, 12], secondaryAngle: 0.5, secondaryMuzzle: [4, 12] }),
    '⑥ 读：合法锚点原样取出');
  ok(same(S.normalizeWeaponAnchors({ primaryWeapon: 'gun', secondaryWeapon: [1, 2] }), EMPTY),
    '⑥ 读：父级块不是对象 → 全 null');
  ok(same(S.normalizeWeaponAnchors({
    primaryWeapon: { muzzleAnchor: [1] },
    secondaryWeapon: { mount: [0, 1, 2], angle: '0', muzzleAnchor: [NaN, 0] },
  }), EMPTY), '⑥ 读：字段形状非法 → 该字段 null');
  {
    const src = { primaryWeapon: { muzzleAnchor: [42, -3] } };
    const r = S.normalizeWeaponAnchors(src);
    r.primaryMuzzle[0] = 999;
    ok(src.primaryWeapon.muzzleAnchor[0] === 42, '⑥ 读：返回新数组，不与入参共享引用');
  }

  // ---- 锚点写 ----
  ok(S.weaponAnchorsForExport(EMPTY) === null && S.weaponAnchorsForExport(undefined) === null,
    '⑥ 写：一个字段都没设 → null（不写键）');
  ok(same(S.weaponAnchorsForExport({ primaryMuzzle: [10, 0] }), { primaryWeapon: { muzzleAnchor: [10, 0] } }),
    '⑥ 写：只设主炮锚点 → 只写 primaryWeapon');
  ok(same(S.weaponAnchorsForExport({ secondaryAngle: 0.5 }), { secondaryWeapon: { angle: 0.5 } }),
    '⑥ 写：副武器三个字段各自独立（只设 angle 就只写 angle）');
  {
    const state = { primaryMuzzle: [1, 2], secondaryMount: [3, 4], secondaryAngle: -1.5, secondaryMuzzle: [5, 6] };
    const out = S.weaponAnchorsForExport(state);
    ok(validateTank({ appearance: out }).ok, '⑥ 写出的锚点块必过 validateTank');
    ok(same(S.normalizeWeaponAnchors(out), state), '⑥ 读(写(状态)) == 状态（面板 round-trip 稳定）');
  }
  ok(S.weaponAnchorsForExport({ primaryMuzzle: [1], secondaryMount: 'x', secondaryAngle: NaN, secondaryMuzzle: [1, 2, 3] }) === null,
    '⑥ 写：形状非法的状态值一律不写出');
  {
    const app = { primaryWeapon: { foo: 1, muzzleAnchor: [0, 0] }, secondaryWeapon: { bar: 2 }, cupola: { x: 1 } };
    const out = S.weaponAnchorsForExport({ primaryMuzzle: [7, 8], secondaryMount: [1, 1] }, app);
    // JSDoc 把块标成 object，直接点取属性过不了 tsc —— 这里只做形状断言，过 any 别名
    const pw = /** @type {any} */ (out.primaryWeapon);
    const sw = /** @type {any} */ (out.secondaryWeapon);
    ok(pw.foo === 1 && pw.muzzleAnchor[0] === 7 && sw.bar === 2,
      '⑥ 写：块内未知兄弟键原样保留（#L3 同类教训）');
    ok(app.primaryWeapon.muzzleAnchor[0] === 0 && app.secondaryWeapon.mount === undefined,
      '⑥ 写：不改入参（导出是纯函数）');
  }
  // 防恒真：合法状态写出非空、非法形状仍被 validateTank 拒绝（否则「什么都不写」也能全绿）
  ok(S.weaponAnchorsForExport({ primaryMuzzle: [1, 2] }) !== null
    && validateTank({ appearance: { primaryWeapon: { muzzleAnchor: [1] } } }).ok === false,
    '⑥ 防恒真：合法状态写出非空、非法形状仍被拒绝');
}

// ================= ⑦ 设计器面板与导出接线（§4.225） =================
section('⑦ 设计器面板与导出接线');
{
  const html = fs.readFileSync(path.join(ROOT, 'tank_designer.html'), 'utf8');
  const code = stripComments(fs.readFileSync(path.join(ROOT, 'designer.js'), 'utf8'));
  const ids = ['avail-player', 'avail-ally', 'avail-enemy', 'waPrimaryOn', 'waPrimaryX', 'waPrimaryY', 'waPrimaryTipBtn',
    'waSecMountOn', 'waSecMountX', 'waSecMountY', 'waSecAngleOn', 'waSecAngle', 'waSecMuzzleOn', 'waSecMuzzleX', 'waSecMuzzleY'];
  const missing = ids.filter(id => !html.includes(`id="${id}"`));
  ok(missing.length === 0, `⑦ 页面含全部 ${ids.length} 个契约控件（缺：${missing.join(', ') || '无'}）`);
  const dup = ids.filter(id => (html.split(`id="${id}"`).length - 1) > 1);
  ok(dup.length === 0, `⑦ 控件 id 无重复（重复：${dup.join(', ') || '无'}）`);
  // §4.232：tank_weapons.js（武器面板纯逻辑）夹在两者之间——顺序仍是 schema → weapons → designer
  ok(/<script src="js\/tank_schema\.js"><\/script>\s*<script src="js\/tank_weapons\.js"><\/script>\s*<script src="designer\.js"><\/script>/.test(html),
    '⑦ tank_schema.js → tank_weapons.js → designer.js 依次引入');
  const panelOf = (id) => {
    const i = html.indexOf(`id="${id}"`);
    const j = html.lastIndexOf('<div class="section panel-', i);
    const m = j < 0 ? null : /<div class="section (panel-[a-z]+)"/.exec(html.slice(j));
    return m ? m[1] : '';
  };
  ok(panelOf('avail-player') === 'panel-data' && panelOf('waPrimaryOn') === 'panel-appearance',
    '⑦ availability 在数据 Tab、锚点在外观 Tab');
  const calls = ['normalizeAvailability(', 'availabilityForExport(', 'normalizeWeaponAnchors(',
    'weaponAnchorsForExport(weaponAnchors, app)', 'validateTank(out)', 'drawWeaponAnchorMarkers(turretAngle, hc)'];
  const noCall = calls.filter(c => !code.includes(c));
  ok(noCall.length === 0, `⑦ designer.js 读/写/自检/标记都接上（缺：${noCall.join(', ') || '无'}）`);
  ok(!/muzzleAnchor|primaryWeapon|secondaryWeapon/.test(code),
    '⑦ designer.js 不出现锚点键名（形状只在 tank_schema.js）');
  // 防恒真：剥注释判据自身有效（否则上面两条形状断言是空的）
  ok(stripComments('x = 1; // availability: {player:false}') === 'x = 1; '
    && /muzzleAnchor/.test('/* muzzleAnchor */ a') && !/muzzleAnchor/.test(stripComments('/* muzzleAnchor */ a'))
    && stripComments('a; // tanks/*.json\nb = 2;').includes('b = 2;'),
    '⑦ 防恒真：剥注释判据确实剥掉注释里的键名，且行注释里的 /* 不会吞掉后面的代码');
}

// ================= ⑧ 设计器未管理字段原样回写（§4.231；§4.232 起 weapons 改由武器面板管理） =================
section('⑧ 设计器未管理字段原样回写');
{
  ok(DESIGNER_PASSTHROUGH_KEYS.join() === 'class,passiveSlots',
    '⑧ 回写键名单 = class / passiveSlots（weapons 自 §4.232 起由武器面板管理）');
  for (const id of ['2S19', 'BMPT', 'Leapard_1']) {
    const spec = JSON.parse(fs.readFileSync(path.join(TANKS_DIR, id + '.json'), 'utf8'));
    const pt = designerPassthroughForExport(spec);
    ok(JSON.stringify(pt) === JSON.stringify({ class: spec.class, passiveSlots: spec.passiveSlots }) && pt.weapons === undefined,
      `⑧ ${id} 的 class / passiveSlots 原样取出，weapons 不再透传`);
  }
  const spec = JSON.parse(fs.readFileSync(path.join(TANKS_DIR, '2S19.json'), 'utf8'));
  const pt = designerPassthroughForExport(spec);
  pt.class = 'heavy';
  ok(spec.class === 'spg', '⑧ 负向：取出的是深拷贝，改它不动原 spec');
  ok(JSON.stringify(designerPassthroughForExport({ id: 'x', hp: 1, weapons: { primary: { type: 'railgun' } } })) === '{}'
    && JSON.stringify(designerPassthroughForExport(null)) === '{}',
    '⑧ 负向：未管理字段缺省（或 spec 为空）时返回空对象；weapons 不进透传');
  const code = stripComments(fs.readFileSync(path.join(ROOT, 'designer.js'), 'utf8'));
  ok(code.includes('passthroughFields = designerPassthroughForExport(data)') && code.includes('..._pt,')
    && code.includes('const _weapons = weaponsForExport(weaponConfig);')
    && !code.includes("...(primaryMode === 'howitzer' ? { weapons: { secondary: { type: 'howitzer' } } } : {}),"),
    '⑧ designer.js 载入时存、导出时回写；weapons 走武器面板导出，旧「只写 howitzer」分支已删');
}

// ================= ⑨ 设计器武器选型 / 参数赋值面板纯逻辑（§4.232） =================
section('⑨ 设计器武器面板纯逻辑');
{
  const W = require('../js/tank_weapons.js');
  // 型别下拉
  ok(JSON.stringify(W.designerPrimaryTypes()) === JSON.stringify(RULES_MOD.RULES.weaponTypes.primary)
    && W.designerPrimaryTypes().includes('howitzer') && !W.designerPrimaryTypes().includes('missile_wire'),
    '⑨ 主武器下拉 = RULES.weaponTypes.primary（含 howitzer；导弹主武器化未落地故无 missile_wire）');
  ok(W.designerSecondaryTypes().join() === 'none,rws,agl,sam,missile,missile_wire,rocket',
    '⑨ 副武器下拉 = 无 + 型别池 6 型');
  // 载入 → 导出 round-trip（已落盘核心档逐字节一致）
  for (const id of ['2S19', 'BMPT', 'BMP-3', 'Leapard_1', 'T-62']) {
    const spec = JSON.parse(fs.readFileSync(path.join(TANKS_DIR, id + '.json'), 'utf8'));
    const out = W.weaponsForExport(W.weaponsForDesigner(spec));
    ok(JSON.stringify(out) === JSON.stringify(spec.weapons), `⑨ ${id}：载入再导出 weapons 逐字节一致`);
  }
  // 缺省：不写 weapons 键
  ok(W.weaponsForExport(W.weaponsForDesigner({ id: 'x' })) === null
    && W.weaponsForExport(W.weaponsForDesigner({ weapons: { primary: { type: 'standard', stats: {} }, secondary: { type: 'none', stats: {} } } })) === null,
    '⑨ 两槽都是缺省（standard + none）⇒ 不写 weapons 键');
  // 池外旧键 / 表外覆盖键 / 槽位额外键原样保留
  const legacy = W.weaponsForDesigner({ weapons: { primary: { type: 'standard' }, secondary: { type: 'howitzer', stats: { foo: 1 }, note: 'x' } } });
  ok(legacy.secondary.type === 'howitzer' && legacy.secondary.extra.note === 'x' && legacy.secondary.stats.foo === 1,
    '⑨ 载入：池外旧键 / 表外覆盖键 / 槽位额外键都进面板状态');
  const outL = W.weaponsForExport(legacy);
  ok(outL.secondary.type === 'howitzer' && outL.secondary.note === 'x' && outL.secondary.stats.foo === 1 && outL.primary.type === 'standard',
    '⑨ 导出：池外旧键 / 表外覆盖键 / 槽位额外键原样回写');
  // 参数行 = WEAPON_DEFAULTS 键集（数值 / 布尔），覆盖值优先
  const rows = W.weaponParamRows('primary', 'double_barrel', { damageMult: 0.22 });
  const def = W.getWeaponDefaults('primary', 'double_barrel');
  ok(rows.map(r => r.key).join() === Object.keys(def).filter(k => typeof def[k] === 'number' || typeof def[k] === 'boolean').join()
    && rows.find(r => r.key === 'damageMult').value === 0.22 && rows.find(r => r.key === 'damageMult').isDefault === false
    && rows.find(r => r.key === 'reloadMult').isDefault === true,
    '⑨ 参数行 = 缺省表键集；覆盖值优先并标非缺省');
  const wire = W.weaponParamRows('secondary', 'missile_wire', { mode: 1, notAKey: 5 });
  ok(!wire.some(r => r.key === 'mode') && !wire.some(r => r.key === 'notAKey'),
    '⑨ 负向：只读键（mode）与表外键不生成输入行');
  // 编辑写回
  const s0 = { damageMult: 0.22 };
  ok(W.weaponStatApply('primary', 'double_barrel', s0, 'damageMult', '0.3').damageMult === 0.3,
    '⑨ 写入覆盖值');
  ok(!('damageMult' in W.weaponStatApply('primary', 'double_barrel', s0, 'damageMult', '1')),
    '⑨ 改回缺省值 ⇒ 删键（不写覆盖）');
  ok(!('reloadMult' in W.weaponStatApply('primary', 'double_barrel', s0, 'reloadMult', '')),
    '⑨ 空串 ⇒ 删键');
  ok(JSON.stringify(W.weaponStatApply('primary', 'double_barrel', s0, 'damageMult', 'abc')) === JSON.stringify(s0),
    '⑨ 非数值 ⇒ 不改');
  ok(JSON.stringify(W.weaponStatApply('primary', 'double_barrel', s0, 'notAKey', 5)) === JSON.stringify(s0),
    '⑨ 负向：表外键不接受编辑');
  const b = W.weaponStatApply('primary', 'double_barrel', {}, 'altReload', true);
  ok(b.altReload === true && !('altReload' in W.weaponStatApply('primary', 'double_barrel', b, 'altReload', false)),
    '⑨ 布尔：勾选写覆盖、勾回缺省删键');
  ok(s0.damageMult === 0.22, '⑨ 负向：weaponStatApply 是纯函数，不改入参');
  // 页面接线形状
  const html = fs.readFileSync(path.join(ROOT, 'tank_designer.html'), 'utf8');
  const code = stripComments(fs.readFileSync(path.join(ROOT, 'designer.js'), 'utf8'));
  ok(html.includes('id="weaponPrimaryType"') && html.includes('id="weaponSecondaryType"')
    && html.includes('id="weaponPrimaryStats"') && html.includes('id="weaponSecondaryStats"')
    && html.includes('js/tank_weapons.js') && !html.includes('weaponPrimaryMode'),
    '⑨ 设计器页：四个面板挂点 + 加载 tank_weapons.js；旧「主炮模式」下拉已删');
  ok(code.includes('weaponParamRows(') && code.includes('weaponStatApply(') && code.includes('weaponsForExport(weaponConfig)')
    && code.includes('weaponConfig = weaponsForDesigner(data)') && code.includes('_syncWeaponPanelUI();')
    && !code.includes('primaryMode'),
    '⑨ designer.js：按表生成参数行、写回走纯函数、载入/导出接面板状态；旧 primaryMode 已删');
}

// ================= ⑤ 服务端入库拒绝（真实 HTTP） =================
section('⑤ 服务端入库：非法契约 400、合法 200');
(async () => {
  const probeId = '__schema_probe__';
  const probeFile = path.join(TANKS_DIR, probeId + '.json');
  if (fs.existsSync(probeFile)) {
    ok(false, '⑤ 探针文件已存在（上次运行残留？），本次不写入真实 tanks/ 目录');
  } else {
    const port = 8200 + (process.pid % 500);
    const child = spawn(process.execPath, ['server.js'], {
      cwd: ROOT, env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore',
    });
    const request = (method, urlPath, body) => new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: urlPath, method,
        headers: body ? { 'Content-Type': 'application/json' } : {} }, res => {
        let data = '';
        res.on('data', c => { data += c; });
        res.on('end', () => resolve({ status: res.statusCode, body: data }));
      });
      req.on('error', reject);
      if (body) req.write(JSON.stringify(body));
      req.end();
    });
    try {
      let up = false;
      for (let i = 0; i < 50 && !up; i++) {
        try { up = (await request('GET', '/api/tanks')).status === 200; } catch (e) { up = false; }
        if (!up) await new Promise(r => setTimeout(r, 100));
      }
      ok(up, '⑤ 测试服务端已启动');
      if (up) {
        const bad = await request('POST', `/api/tanks/${probeId}`,
          { id: probeId, availability: { player: 'yes', ally: true, enemy: true } });
        ok(bad.status === 400, `⑤ 非法 availability 被拒（HTTP ${bad.status}）`);
        ok(!fs.existsSync(probeFile), '⑤ 被拒的请求没有落盘');
        // 合法样例的 id 要改成路径 id（服务端另有一条「body.id 与路径 id 不一致 ⇒ 400」的既有校验）。
        const good = await request('POST', `/api/tanks/${probeId}`, Object.assign(fullValid(), { id: probeId }));
        ok(good.status === 200, `⑤ 合法契约入库（HTTP ${good.status}）`);
        ok(fs.existsSync(probeFile) && JSON.parse(fs.readFileSync(probeFile, 'utf8')).availability.ally === false,
          '⑤ 落盘内容与提交一致');
        // §4.226：?pool= 按阵营可用性过滤（探针 availability = { player: true, ally: false, enemy: true }）
        const has = (r) => r.status === 200 && Object.prototype.hasOwnProperty.call(JSON.parse(r.body), probeId);
        const all = await request('GET', '/api/tanks');
        const byPool = {};
        for (const p of ['player', 'ally', 'enemy']) byPool[p] = await request('GET', `/api/tanks?pool=${p}`);
        ok(has(all), '⑤ 不带 pool ⇒ 返回全量（含探针）');
        ok(has(byPool.player) && has(byPool.enemy), '⑤ ?pool=player / enemy ⇒ 含探针（未串扰）');
        ok(byPool.ally.status === 200 && !has(byPool.ally) && Object.keys(JSON.parse(byPool.ally.body)).length > 0,
          '⑤ ?pool=ally ⇒ 不含 ally:false 的探针、其余车型仍在');
        const bogus = await request('GET', '/api/tanks?pool=bogus');
        ok(bogus.status === 400, `⑤ 未知 pool 被拒（HTTP ${bogus.status}）`);
        const del = await request('DELETE', `/api/tanks/${probeId}`);
        ok(del.status === 200 && !fs.existsSync(probeFile), '⑤ 探针文件已清理');
      }
    } catch (e) {
      ok(false, `⑤ 服务端联调异常：${e && e.message}`);
    } finally {
      child.kill();
      if (fs.existsSync(probeFile)) { try { fs.unlinkSync(probeFile); } catch (e) { /* 清理失败留给人工 */ } }
    }
  }
  console.log(fails === 0 ? '\n全部通过：test-schema.js' : `\n${fails} 项失败：test-schema.js`);
  process.exit(fails === 0 ? 0 : 1);
})();
