'use strict';
// test-schema.js — 外部 JSON 契约（车库武器固化 · 契约层，§4.224）校验测试。
// 覆盖：契约登记、既有 tanks/*.json 零回归、validateTank 正/负向、服务端入库拒绝（真实 HTTP）。
// 运行：node scripts/test-schema.js（npm test 已纳入）
require('../js/tank_utils.js');
const RULES_MOD = require('../js/tank_rules.js');
global.RULES = RULES_MOD.RULES;
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { validateTank, AVAILABILITY_KEYS, CONTRACT_FIELDS } = require('../js/tank_schema.js');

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
  let bad = 0, withAvail = 0;
  for (const f of files) {
    const spec = JSON.parse(fs.readFileSync(path.join(TANKS_DIR, f), 'utf8'));
    if (!validateTank(spec).ok) bad++;
    if (spec.availability !== undefined) withAvail++;
  }
  ok(bad === 0, `② 既有配置全部通过校验（失败 ${bad} 个）`);
  ok(withAvail === 0, '② 既有配置都不带 availability（证明「整块缺省合法」这条路径真被走到）');
  // 负向：缺省 availability 时必须合法（否则旧车存不进去）
  ok(validateTank({ id: 'x', hp: 100 }).ok, '② 负向对照：完全不带契约字段的 spec 必须通过');
}

// ================= ②b 契约层不改运行时读取点 =================
section('②b 契约层不改运行时读取点');
{
  // 契约层的职责只有「登记 + 校验」；三池过滤与弹道起点跟随锚点是后续批次。
  // 运行时模块的**代码**（剥掉注释后）里不得出现契约字段名——防「半落地」：
  // 有人先在某个模块读了新字段、而设计器还导不出它。
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const files = ['js/tank_fire.js', 'js/tank_fx.js', 'js/tank_battledraw.js', 'js/tank_weapons.js',
    'js/tank_scene3d.js', 'js/tank_model.js'];
  const hits = [];
  for (const f of files) {
    const code = strip(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    if (/muzzleAnchor|availability/.test(code)) hits.push(f);
  }
  ok(hits.length === 0, `②b 运行时模块尚未读取契约字段（命中：${hits.join(', ') || '无'}）`);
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
