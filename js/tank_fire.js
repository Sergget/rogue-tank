'use strict';

// tank_fire.js — 战斗核心管线收敛（P-28）。
// battle/bench 双份内联副本收口到此：
//   shellVerticalDecision / fireTank / tryFire
//   computeSolution / updateSolution + shells 飞行积分物理/判定（stepShells）
// 浏览器：全局脚本按序加载，ctx 缺省回退全局；Node：经 ctx 显式注入（covers/entities/fx/audio/RULES）
// 保持半高越掩插值/护盾吸收守卫(!s.absorbed)/二次跳弹禁止语义。
// 2026-09-15 W2（用户裁定）：烟幕弹（fireSmokeShell/tryFireSmoke/stepShells smoke 分支）整链移除；
// smokeClouds 动态烟幕基础设施（tank_cover.js）保留备用，当前无生产者。

function _ctx(o){ return o || {}; }

// #W-I（2026-10-20）：榴弹炮曲射模式判据（副武器语义）——单一定义在 tank_weapons.js；
//   本模块惰性解析（浏览器全局 / Node require / 内联等价兜底），避免顶层 require 顺序依赖。
function _isHowitzerMode(t){
  if (typeof isHowitzerMode === 'function') return isHowitzerMode(t);
  if (typeof require !== 'undefined') {
    try {
      var w = require('./tank_weapons.js');
      if (w && typeof w.isHowitzerMode === 'function') return w.isHowitzerMode(t);
    } catch (e) { /* 纯逻辑测试环境 */ }
  }
  // 内联等价兜底（与 js/tank_weapons.js isHowitzerMode 同口径，含 #X5 运行时开关与序 8 ⑤ 主武器类型）
  if (!(t && t.weapons)) return false;
  if (t.weapons.primary && t.weapons.primary.type === 'howitzer') {
    // 自行火炮：只在主武器模式且不在切换中时曲射（与 tank_weapons.js spgModeOf 同口径）
    return t._spgMode !== 'secondary' && !(t._spgSwitchT > 0);
  }
  return !!(t.weapons.secondary && t.weapons.secondary.type === 'howitzer')
    && t._howitzerOn !== false;
}
// 序 8 ⑤（2026-12-26 §4.231）：自行火炮判据 + 主/副武器模式切换的惰性解析（同 _isHowitzerMode 三层）。
function _isSpgVehicle(t){
  if (typeof isSpgVehicle === 'function') return isSpgVehicle(t);
  if (typeof require !== 'undefined') {
    try {
      var w = require('./tank_weapons.js');
      if (w && typeof w.isSpgVehicle === 'function') return w.isSpgVehicle(t);
    } catch (e) { /* 纯逻辑测试环境 */ }
  }
  return !!(t && t.weapons && t.weapons.primary && t.weapons.primary.type === 'howitzer');
}
function _toggleSpgMode(t){
  const g = _G('toggleSpgMode', null);
  if (typeof g === 'function') return g(t);
  if (typeof require !== 'undefined') {
    try {
      var w2 = require('./tank_weapons.js');
      if (w2 && typeof w2.toggleSpgMode === 'function') return w2.toggleSpgMode(t);
    } catch (e) { /* 纯逻辑测试环境 */ }
  }
  // 内联等价兜底（与 js/tank_weapons.js toggleSpgMode 同口径）
  if (!(t && t.weapons && t.weapons.primary && t.weapons.primary.type === 'howitzer')) return null;
  if (t._spgSwitchT > 0) return 'switching';
  t._spgMode = (t._spgMode === 'secondary') ? 'primary' : 'secondary';
  const R = (typeof RULES !== 'undefined' && RULES.weapons && typeof RULES.weapons.spgModeSwitchSeconds === 'number')
    ? RULES.weapons.spgModeSwitchSeconds : 1.5;
  t._spgSwitchT = Math.max(0, R);
  t._howitzerBurst = null;
  return t._spgMode;
}
// 序 8 ④-4（2026-12-25）：反炮兵雷达记录击发——敌方 G 类（tankClass 'spg'）记为玩家侧方位来源；
//   玩家/友军曲射（isHowitzerMode）计入炮位暴露累计。纯逻辑在 js/tank_radar.js，本处只做惰性解析
//   （浏览器全局 / Node require），与 _isHowitzerMode 同款；未接线或总开关关闭时静默跳过（零回归）。
function _radarRecord(shooter){
  let fn = (typeof radarRecordShot === 'function') ? radarRecordShot : null;
  if (!fn && typeof require !== 'undefined') {
    try { fn = require('./tank_radar.js').radarRecordShot; } catch (e) { fn = null; }
  }
  if (typeof fn !== 'function') return;
  try { fn(shooter); } catch (e) { /* 雷达异常不阻断开火 */ }
}
function _G(k, fb){ return (typeof globalThis!=='undefined'&&globalThis[k]!==undefined)?globalThis[k]:fb; }

// §4.226 炮口锚点：取「炮口点」函数。页面不注入 gunTip 时用全局 muzzlePoint（无锚点原样返回
//   gunTip，缺省路径逐位一致）；ctx 显式注入 gunTip 的调用方（单测 / 回放 harness）保持旧口径，
//   除非同时注入 muzzlePoint。
function _tipFn(c, gunTip){
  const mp = c.muzzlePoint || (c.gunTip ? null : _G('muzzlePoint', null));
  return mp ? function(s){ return mp(s); } : gunTip;
}

// #X5（2026-10-20 用户裁定「F = 曲射/直射切换」）：toggleHowitzer 的**惰性解析**——
//   与 _isHowitzerMode 同款三层解析（浏览器全局 / Node require / 内联等价兜底）。
//   ⚠️ 这里刻意**不写裸标识符** `toggleHowitzer`：`js/tank_weapons.js` 是 CommonJS 模块，
//   它的 `toggleHowitzer` 是模块作用域符号；tsc（checkJs）只认 `types/globals.d.ts` 里的
//   `declare function`（该目录属 verify-docs 写域，本角色不改），裸引用会直接
//   `TS2304: Cannot find name 'toggleHowitzer'`。走 `_G` 读 globalThis 既无裸标识符、
//   又与浏览器端「tank_weapons.js 先于 tank_fire.js 加载」的顺序契约一致。
function _toggleHowitzer(t){
  const g = _G('toggleHowitzer', null);
  if (typeof g === 'function') return g(t);
  if (typeof require !== 'undefined') {
    try {
      var w = require('./tank_weapons.js');
      if (w && typeof w.toggleHowitzer === 'function') return w.toggleHowitzer(t);
    } catch (e) { /* 纯逻辑测试环境 */ }
  }
  // 内联等价兜底（与 js/tank_weapons.js toggleHowitzer 同口径，含切走时清追发队列）
  if (!(t && t.weapons && t.weapons.secondary && t.weapons.secondary.type === 'howitzer')) return false;
  t._howitzerOn = (t._howitzerOn === false);
  if (!t._howitzerOn) t._howitzerBurst = null;
  return t._howitzerOn;
}

// #U13（2026-10-16）：伤害飘字字号倍率——Boss 目标放大（用户要求「boss 掉血的数字需要加大」）。
// 倍率唯一口径 RULES.hud.bossDmgTextScale（缺省 1.6）；非 Boss 目标返回 1（逐字沿用原行为）。
function _bossTextScale(target){
  if(!target || !target.isBoss) return 1;
  const boss = (typeof RULES !== 'undefined' && RULES.boss) ? RULES.boss : null;
  return (boss && typeof boss.bossDmgTextScale === 'number') ? boss.bossDmgTextScale : 1.6;
}
function _rules(c){ return (c&&c.rules)||(c&&c.RULES)||_G('RULES',{}); }
function _tiers(c){ return (c&&c.coverTiers)||_G('COVER_TIERS',(_rules(c).coverTiers||{})); }

// 2026-10-26（用户裁定）：「电磁炮发射音效像射箭，不是发射了电磁炮」。
//   开火瞬态键的分工点只有这里——Boss 的电磁炮走 `BOSS_RAIL_FIRE_KEY`（SOUND_DEFS.bossRailFire：
//   弓弦 + 破空，增益 0.55），玩家自己装的电磁炮仍走 `firerail`（三段放电声学，gain 1.0）；
//   其余武器恒 `fire`。键名唯一口径 RULES.boss.railgun.fireSoundKey（缺省同常量）。
//   ⚠ 常量名不得与 SOUND_DEFS 键同名的裸函数冲突——这里只是字面量兜底。
function _fireSoundKeyFor(shooter, spec){
  const type = spec && spec.type;
  const isRailgun = type === 'railgun';
  if (!isRailgun) return 'fire';
  if (!(shooter && shooter.isBoss)) return 'firerail';
  const boss = (typeof RULES !== 'undefined' && RULES && RULES.boss) ? RULES.boss : null;
  const key = (boss && boss.railgun && boss.railgun.fireSoundKey) || 'bossRailFire';
  return key;
}

// #E4（2026-09-20）便携式掩体的弹道求交：返回弹道段 (sx,sy)→(nx,ny) 与部署掩体 OBB 的首个交点
// 参数（0~1 的段比例 × 段长 → 直接返回像素距离，便于与 step/掩体 distA 同口径比较）；无交返回 null。
// 几何口径与绘制同源：中心 (x,y)、尺寸 hullLen×hullWid、朝向 hullAngle。
function _deployablePathHit(dc, sx, sy, nx, ny){
  const dx = nx - sx, dy = ny - sy;
  const segLen = Math.hypot(dx, dy);
  if(!(segLen > 0)) return null;
  const ux = dx / segLen, uy = dy / segLen;
  const ca = Math.cos(-(dc.hullAngle || 0)), sa = Math.sin(-(dc.hullAngle || 0));
  const ox = sx - dc.x, oy = sy - dc.y;
  const lox = ox * ca - oy * sa, loy = ox * sa + oy * ca;
  const lux = ux * ca - uy * sa, luy = ux * sa + uy * ca;
  const hw = (dc.hullLen || 50) / 2, hh = (dc.hullWid || 20) / 2;
  let tmin = 0, tmax = segLen;
  const slab = (o, u, h) => {
    if(Math.abs(u) < 1e-9) return (o >= -h && o <= h);
    let t1 = (-h - o) / u, t2 = (h - o) / u;
    if(t1 > t2) { const tt = t1; t1 = t2; t2 = tt; }
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    return tmin <= tmax;
  };
  if(!slab(lox, lux, hw)) return null;
  if(!slab(loy, luy, hh)) return null;
  if(tmax < 0 || tmin > segLen) return null;
  return Math.max(0, tmin);
}

// 2026-10-22（第五批 §4.9.2(b)）：直线掩体（shellBlock:'wall'）**部位裁剪**的弹道侧入口。
// 沿本步弹道把路径上的 wall / wall_breakable 掩体取出来，用 js/tank_cover.js 的
// wallPartBlock 逐道判定「该目标的车体/炮塔是否被这道墙挡住」，返回**最近的一道**决定性掩体
// （{ cover, point, distA, blockHull, blockTurret }）或 null。
//
// 语义边界（与 `tier.mode` 的关系）：
//   · wall 的 shellBlock='wall' ⇒ normalizeCoverTiers 派生 mode='none'（vision:true），
//     **不进入** stepShells 的 solid/single「整发截停」分支——它按部位裁，不是整发挡；
//   · 因此本函数结果有两个用途：① 过滤掉被挡部位的 hits（车体被挡 = 打不到车体）；
//     ② 命中被全部过滤时，把这道墙当作**拦截点**（s.dead + impactFx 'block'）。
// 无射手（雷场等无 shooter 的弹体）/无 wall 掩体 → null（零行为变化）。
function _wallBlockAlong(s, target, sx, sy, nx, ny, find, T, covsIn){
  if(!s || !target) return null;
  // 跨模块纯函数经 _G（globalThis）读取——不写裸标识符，避免 tsc checkJs 的 TS2304
  // （types/globals.d.ts 属 verify-docs 写域，本角色不改）。
  const wfn = _G('wallPartBlock', null);
  if(typeof wfn !== 'function') return null;
  const shooter = s.shooter;
  if(!shooter || shooter.x === undefined) return null;
  // covsIn：调用方已算过 findCoversOnPath 时复用（避免「每个敌对实体各扫一遍 covers」）
  const covs = covsIn || (find ? (find(sx, sy, nx, ny) || []) : []);
  let best = null;
  for(const cov of covs){
    const tier = T[cov.cover.tier];
    if(!tier || tier.shellBlock !== 'wall') continue;
    const wb = wfn(cov.cover, shooter, target);
    if(!wb || (!wb.blockHull && !wb.blockTurret)) continue;
    if(!best || cov.distA < best.distA){
      best = { cover: cov.cover, point: cov.point, distA: cov.distA, blockHull: wb.blockHull, blockTurret: wb.blockTurret };
    }
  }
  return best;
}

// #10（2026-10-19 用户裁定）：「单向通过性**仅限掩体后一段有效距离**——如果掩体后有效区域
//   内有坦克，则无法命中车体，只能命中炮塔；如果坦克不在掩体后的有效区域内，则可以命中
//   炮塔或车体」。
//
//   坐标系（与 _deployablePathHit 同源）：掩体局部 `-y` 侧 = **穿透侧（己方可穿过的那面）**，
//   `+y` 侧 = **装甲侧**（对立阵营被挡）。"掩体后" = 装甲侧(+y) 之后的一片区域。
//
//   判据（都要满足）：
//     ① 坦克中心投影到装甲侧法线上，距离 ∈ (0, behindValidDist]；
//     ② 坦克中心在掩体**长轴**方向的横向偏移 ≤ hullLen/2 + 坦克半宽（确实躲在这座掩体后，
//        而不是从旁边绕过）；
//     ③ 掩体未摧毁。
//
//   @param {object} dc 部署物掩体（x/y/hullLen/hullWid/hullAngle/_dead/hp）
//   @param {object} tank 受击坦克（x/y）
//   @param {number} maxDist 有效距离（px）
//   @returns {boolean}
function behindCoverOnlyTurretHit(dc, tank, maxDist) {
  if (!dc || !tank || dc._dead || !(dc.hp > 0)) return false;
  const lim = (typeof maxDist === 'number' && maxDist > 0) ? maxDist : 220;
  const ca = Math.cos(-(dc.hullAngle || 0)), sa = Math.sin(-(dc.hullAngle || 0));
  const ox = tank.x - dc.x, oy = tank.y - dc.y;
  const lox = ox * ca - oy * sa;
  const loy = ox * sa + oy * ca;
  // ① 装甲侧（局部 +y）后方，距离落在有效区内
  if (!(loy > 0) || loy > lim) return false;
  // ② 横向仍在掩体覆盖范围内（长轴 = 局部 x）
  const halfLen = (dc.hullLen || 50) / 2;
  const tankHalf = 22;                    // 坦克车体半宽近似（宽松一点，避免边缘漏判）
  if (Math.abs(lox) > halfLen + tankHalf) return false;
  return true;
}
if (typeof module !== 'undefined' && module.exports) { /* 导出见文件末尾 */ }

// 2026-09-20 #E1（用户反馈「炮弹仍然被不可见物体拦截」）：
// 旧的 shellVerticalDecision（半高/渐变垂直剖面判决）与 s.dec 曝光缓存拦截链**整体删除**。
// 该链有三个不可见拦截来源：
//   ① rubble/stump 等残骸的逻辑 OBB 远大于可见贴图，却按 'grad' 100% 拦停直射实弹；
//   ② s.dec 曝光缓存只在跳弹时复位 —— 掩体被摧毁后缓存仍生效，炮弹停在目标车体命中点（隐形墙）；
//   ③ 视野圈外的敌军不绘制，但弹道 raycast 遍历全部实体 → 不可见车体拦弹。
// 现行口径：炮弹只被**确定性**掩体拦截——shellBlock===true（建筑/岩石/树，在掩体入口点截停）
// 与 'single'（沙袋，挡 1 发 / >70° 跳弹）；其余（水/泥/路/栅栏/残骸/灌木/倒树）一律越飞。

// 阶段七 7.3：主武器配置读取（weapons.primary 倍率：reloadMult/damageMult/penMult/shellSpeedMult/burst/stagger/count）
// #U39（2026-10-18 用户反馈「主武器升级卡没有覆盖标准主炮」）：标准主炮此前一律返回 null ⇒
//   `weapon_primary_standard_*` 这类升级卡（statOverrides 写进 weapons.primary.stats）永远不生效。
//   现行：标准主炮**无任何 statOverrides 时仍返回 null**（与既有行为逐字节一致，零回归），
//   一旦有 stats 覆写才产出规格（缺省表由 WEAPON_DEFAULTS.primary.standard 兜底，倍率全 1.0）。
function primaryWeaponSpec(shooter) {
  const p = shooter && shooter.weapons && shooter.weapons.primary;
  if (!p || !p.type || p.type === 'none') {
    if (p) p._spec = null;
    return null;
  }
  if (p.type === 'standard' && (!p.stats || Object.keys(p.stats).length === 0)) {
    p._spec = null;
    return null;
  }
  if (p._spec) return p._spec;
  let base = {};
  let WD = (typeof WEAPON_DEFAULTS !== 'undefined') ? WEAPON_DEFAULTS : null;
  if (!WD && typeof require !== 'undefined') {
    try { WD = require('./tank_weapons.js').WEAPON_DEFAULTS; } catch (e) { WD = null; }
  }
  if (WD && WD.primary && WD.primary[p.type]) base = WD.primary[p.type];
  p._spec = Object.assign({ type: p.type }, base, p.stats || {});
  return p._spec;
}

// 阶段七 7.3：按主武器规格发射单发炮弹（2026-09-15 W6：autocannon 改逐发短间隔 + 热量机制，
// burst 连发次发路径已删除）。共享 fireTank 的弹道计算（倍率 + 弹种 + 散布），返回值 = 生成的 shell 或 null。
// 2026-09-15 W4：lateralOffsetPx = 炮口横向偏移（双管并排：±offset 各打各的管口）。
function firePrimaryShell(shooter, target, hitPref, ctx, lateralOffsetPx, dmgScale) {
  const c = _ctx(ctx);
  const shells = c.shells || _G('shells', null);
  if (!shells) return null;
  // 2026-10-22（第五批 B2-9）：第 6 参 dmgScale（缺省 1）——砰砰炮追发弹按
  //   RULES.weapons.standardDoubleTapDmgMul(0.6) 减伤；直击弹链/雷场等其它路径不传，行为不变。
  const _dmgScale = (typeof dmgScale === 'number' && isFinite(dmgScale)) ? dmgScale : 1;
  const R = _rules(c);
  const gunRoot = c.gunRoot || _G('gunRoot', null);
  const gunTip = c.gunTip || _G('gunTip', null);
  const gauss = c.gaussian || _G('gaussian', function () { return 0; });
  const burst = c.burstExplosion || _G('burstExplosion', function () {});
  const muzzle = c.spawnMuzzleFlash || _G('spawnMuzzleFlash', function () {});
  const play = c.playSound || _G('playSound', function () {});
  const railDischarge = c.spawnRailDischarge || _G('spawnRailDischarge', function () {});
  const devAim = c.devAim !== undefined ? c.devAim : _G('devAim', null);
  if (!shooter || !gunRoot || !gunTip) return null;
  const spec = primaryWeaponSpec(shooter);
  const dmgMult = (spec && typeof spec.damageMult === 'number') ? spec.damageMult : 1;
  let penMult = (spec && typeof spec.penMult === 'number') ? spec.penMult : 1;
  const speedMult = (spec && typeof spec.shellSpeedMult === 'number') ? spec.shellSpeedMult : 1;
  const rootP = gunRoot(shooter), tipP = _tipFn(c, gunTip)(shooter);
  const getAmmoCfg = c.computeAmmoConfig || _G('computeAmmoConfig', function (s, k) { return (R.ammoTypes && (R.ammoTypes[k] || R.ammoTypes.ap)) || { speed: 1, pen: 1, dmg: 1, spread: 1 }; });
  const ammo = getAmmoCfg(shooter, shooter.ammoKey);
  // #7（2026-10-15）：电磁炮的穿透/加穿深只对动能弹生效——HE/HEAT（noBounce）只吃弹速和精度加成
  const isRailgun = spec && spec.type === 'railgun';
  const isChemical = !!(ammo && ammo.noBounce);   // HE/HEAT/HEAT-FS
  if (isRailgun && isChemical) penMult = 1;
  // 2026-10-26（§4.143）：**敌方/Boss 弹种中和**——消费端补上此前缺失的一半。
  //   `applyEnemyAmmoByLevel`（js/tank_model.js）给敌军按等级套 AP 链弹种时写
  //   `ammoStatNeutral = true`，但此处从未读取该标记 ⇒ 弹种的 pen/dmg 倍率原样乘在
  //   `stats.penetration`（已被 penCap 封顶 144）之后 ⇒ 后期敌军实际穿深
  //   lv13 = 144 × 2.0(apfsds_ad) = **288mm**，玩家装甲升级完全无效（用户 2026-10-26 反馈）。
  //   现按 2026-10-22 的原定口径把 pen/dmg 当 1.0 处理；弹速/散布/跳弹角/模块/溅射等
  //   弹种特性全部保留（只中和数值倍率），玩家路径完全不受影响（无该标记）。
  const _ammoNeutral = !!shooter.ammoStatNeutral;
  const ammoPen = _ammoNeutral ? 1 : ((ammo && typeof ammo.pen === 'number') ? ammo.pen : 1);
  const ammoDmg = _ammoNeutral ? 1 : ((ammo && typeof ammo.dmg === 'number') ? ammo.dmg : 1);
  const zero = devAim && devAim.zeroSpread && shooter.id === 'player';
  const spreadAcc = (ammo && typeof ammo.spreadAcc === 'number') ? ammo.spreadAcc : 1;
  const cardSpreadMul = (ammo && typeof ammo.spread === 'number') ? ammo.spread : 1;
  const sigma = zero ? 0 : ((shooter.sigma || 0) * spreadAcc * cardSpreadMul);
  const spreadAngle = shooter.turretAngle + gauss(sigma);
  const dx = Math.cos(spreadAngle), dy = Math.sin(spreadAngle);
  // 2026-09-15 W4：双管并排——炮口与弹道起点按 lateralOffsetPx 沿炮塔横向平移
  let ox = tipP.x, oy = tipP.y, fx = rootP.x, fy = rootP.y;
  if (lateralOffsetPx) {
    const perpX = -Math.sin(shooter.turretAngle || 0), perpY = Math.cos(shooter.turretAngle || 0);
    ox += perpX * lateralOffsetPx; oy += perpY * lateralOffsetPx;
    fx += perpX * lateralOffsetPx; fy += perpY * lateralOffsetPx;
  }
  // 2026-09-15 W6：autocannon 视觉炮管略短（barrelLenMult<1）——炮口/特效/弹道起点沿炮塔方向
  // 回缩 (1−barrelLenMult)×炮管可视长度，与 tank_battledraw.js 绘制同源，避免「炮口悬空」；
  // tank 级炮管贯穿掩体判定（gunRoot→gunTip 全长）保持不变。
  // §4.226：配置了炮口锚点时锚点即炮口，不再按 autocannon 视觉炮管回缩（锚点是权威口径）。
  if (spec && spec.type === 'autocannon' && !shooter.muzzleAnchor) {
    const lenMult = (typeof spec.barrelLenMult === 'number') ? spec.barrelLenMult : 0.8;
    if (lenMult < 1) {
      const pct = Math.max(0, Math.min(3, ((shooter.barrel && shooter.barrel.len) || 120) / 100));
      const back = (1 - lenMult) * (shooter.turLen || 0) * pct;
      ox -= Math.cos(shooter.turretAngle || 0) * back;
      oy -= Math.sin(shooter.turretAngle || 0) * back;
      fx -= Math.cos(shooter.turretAngle || 0) * back;
      fy -= Math.sin(shooter.turretAngle || 0) * back;
    }
  }
  const _wType = spec && spec.type;
  // 2026-10-06：炮口特效跟武器类型走——磁轨炮/机炮换装后特效自动切换，不依赖坦克 JSON 的静态 barrel.muzzle
  const bMuzzle = _wType === 'railgun' ? 'railgun' : _wType === 'autocannon' ? 'autocannon' : ((shooter.barrel && shooter.barrel.muzzle) || 'none');
  // 2026-09-15 W6：autocannon 特效/弹体随 fxScale 缩小（默认 0.55）——更细炮管的视觉跟随
  const isAC = spec && spec.type === 'autocannon';
  const fxScale = (isAC && typeof spec.fxScale === 'number') ? spec.fxScale : 1;
  // #E13（2026-09-20）：双联火炮需要**更大的炮口火光与更大的音效**（用户裁定）——
  // 火光尺寸 ×1.7、爆闪粒子与音效强度同步放大（playSound 的第二参在音频层作为增益倍率）。
  const isDB = spec && spec.type === 'double_barrel';
  const dbFx = isDB ? 1.7 : 1;
  burst(ox, oy, 0.6 * fxScale * dbFx, Math.round(4 * dbFx), Math.round(2 * dbFx), 0);
  muzzle(ox, oy, spreadAngle || shooter.turretAngle, fxScale * dbFx, bMuzzle);
  // #U38（2026-10-18）：电磁轨道炮击发——沿**炮管全长**（gunRoot→炮口）甩出一束放电弧。
  //   #U39（2026-10-19 用户裁定）：弧**挂炮身**（不是跟随炮弹），配色为**白**（弧芯白 + 冷白晕）；
  //   炮口补一圈白色电离冲击波。参数唯一口径 RULES.railgunFx。
  if (isRailgun) {
    const _blen = Math.max(8, Math.hypot(ox - rootP.x, oy - rootP.y));
    railDischarge(rootP.x, rootP.y, spreadAngle || shooter.turretAngle, _blen, 1);
    const wave = c.spawnShockwave || _G('spawnShockwave', function () {});
    wave(ox, oy, 46, 0.26, 'rgba(235,244,255,0.85)', 2.4);
  }
  play(_fireSoundKeyFor(shooter, spec), isDB ? { gain: 1.6 } : undefined);
  // #AA-c（2026-10-26）：电磁炮开火瞬间收掉充能循环声——否则发射轰响与充能电流叠在一起爆音。
  //   页面侧边沿判定（reloadT 重置）也会 stop，这里是同一帧内的第一道闸。
  if (isRailgun && typeof stopRailChargeLoop === 'function') { try { stopRailChargeLoop(); } catch (e) {} }
  if (isDB && typeof c.spawnSmoke === 'function') c.spawnSmoke(ox, oy, 1.3);
  shooter.recoilT = 0.08;
  // 2026-10-22（第五批）：maxRange 兜底钳到 RULES.autocannon.rangeMaxPx（1200）——
  //   卡牌 +100/次 ×3 理论上只能到 1200，但旧卡/异常数据可能给更大值，运行时再兜一层。
  //   只对显式设了 maxRange 的直射弹生效（0 = 不限）；曲射弹不设该字段，天然不受影响。
  let _maxRange = (spec && typeof spec.maxRange === 'number') ? spec.maxRange : 0;
  if (_maxRange > 0) {
    const _acMax = (typeof RULES !== 'undefined' && RULES.autocannon && typeof RULES.autocannon.rangeMaxPx === 'number')
      ? RULES.autocannon.rangeMaxPx : 1200;
    if (_maxRange > _acMax) _maxRange = _acMax;
  }
  const shell = {
    x: ox, y: oy, fx: fx, fy: fy, dx: dx, dy: dy,
    speed: Math.max(200, shooter.stats.shellSpeed * (ammo.speed || 1) * speedMult + (ammo.speedAdd || 0)),
    // §4.143：ammoStatNeutral 时 ammoPen/ammoDmg 已置 1（见上方注释）
    pen: shooter.stats.penetration * ammoPen * penMult + (ammo.penAdd || 0),
    // 2026-10-22（第五批 B2-9）：dmgScale 乘在这里（砰砰炮追发弹 0.6）
    dmg: Math.max(0, (shooter.stats.damage * ammoDmg * dmgMult + (ammo.dmgAdd || 0)) * _dmgScale),
    ammo: ammo, ammoKey: shooter.ammoKey, shooter: shooter, hitPref: hitPref,
    fxScale: fxScale,
    // #U38（2026-10-18）：弹体视效通道——drawShells 据此绘制电磁炮的针状电离弹 + 电弧尾迹。
    //   只存武器**类型**（不存整个 spec，避免炮弹长期持有武器对象）。
    wType: (spec && spec.type) || 'standard',
    maxRange: _maxRange,   // #7：机炮射程限制（已按 RULES.autocannon.rangeMaxPx 兜底钳制）
    canBounce: true, bounced: false, dist: 0, dead: false
  };
  // #G（2026-09-21）：轨道炮「超高速贯穿」——击穿并命中目标后弹体不消失，伤害按 pierceDmgMul
  // 衰减继续飞行，可命中同一直线上的后续目标（pierce = 剩余可贯穿目标数，stepShells 消费）。
  // pierceHitIds 防止同一发对同一目标重复结算。
  // #7（2026-10-15）：贯穿只对动能弹生效，HE/HEAT 不贯穿
  if (spec && typeof spec.pierce === 'number' && spec.pierce > 0 && !(isRailgun && isChemical)) {
    shell.pierceLeft = Math.floor(spec.pierce);
    shell.pierceDmgMul = (typeof spec.pierceDmgMul === 'number') ? spec.pierceDmgMul : 0.6;
    shell.pierceHitIds = [];
  }
  // 2026-09-15：主武器曲射机制已移除（howitzer 删除）——主炮一律平射直线弹道；
  // isArc 落点分支（stepShells）仅保留给曲射副武器弹（mortar，自带 totalDist/targetX）。
  //
  // #W-I（2026-10-19 用户裁定，榴弹炮曲射模式回归）：`isHowitzerMode(t)` 时主炮切
  //   曲射——弹种**锁定 he**（忽略玩家当前 ammoKey），瞄准点 = 鼠标世界位置（ctx.aimPoint，
  //   由 battle 注入），越掩体（isArc 天然绕路径遮挡），落点分支在 stepShells 的 s.isArc。
  if (_isHowitzerMode(shooter)) {
    // 2026-10-23（用户裁定，口径重写）：「曲射榴弹炮又把主武器的机制带过来了」——
    //   本分支此前虽在注释里声明「不继承主武器卡升级」，实际仍读了三处 `shooter.stats`：
    //     ① 直击伤害 `stats.damage`（吃主武器伤害卡/弹种卡聚合）
    //     ② 穿深 `stats.penetration`（同上）
    //     ③ 整组装填 `stats.reload`（吃主武器装填卡）
    //   现行口径（用户原话）：「只读取主武器已获得的 he 弹种的实时穿深、伤害、精度、三扩
    //   和基础装填数据」。即：
    //     · 伤害/穿深 = **tank.base**（基础值，非 stats 三层聚合）× HE 弹种的实时系数
    //                   （`getAmmoCfg(shooter, heKey)`，仍随弹种升级卡变化——这是「已获得的
    //                   he 弹种」的实时数据，属预期通道）。
    //     · 精度 = **标准主炮基础精度** `RULES.spread.base`（不吃 aimSpeed / spreadMult 等
    //              主武器改装）。
    //     · 三扩 = **基础三扩** `RULES.spread` 的基准值（不吃主武器运动扩圈改装）。
    //     · 装填 = **基础装填** `tank.base.reload` × `hs.reloadMult`（榴弹炮自身参数，
    //              副武器升级通道），不吃主武器 reloadMult。
    //   ⚠️ `tank.base` 与 `tank.stats` 的区别是本条的全部要害：stats 是 base + modifiers 的
    //   三层聚合结果，任何主武器卡/局内升级都会进 modifiers。曲射必须读 base。
    const hsDef = (typeof WEAPON_DEFAULTS !== 'undefined' && WEAPON_DEFAULTS.primary && WEAPON_DEFAULTS.primary.howitzer) || {};
    // 序 8 ⑤：主武器类型 howitzer（自行火炮）时参数覆盖读 `primary.stats`；槽位模式载体仍读 `secondary.stats`。
    const _hsStatsSrc = (shooter.weapons.primary && shooter.weapons.primary.type === 'howitzer')
      ? shooter.weapons.primary : shooter.weapons.secondary;
    const secStats = (_hsStatsSrc && _hsStatsSrc.stats) || {};
    const hs = Object.assign({}, hsDef, secStats);
    // 基础值通道：base 缺失时回退 stats（老实体/测试桩兼容），但绝不主动读 modifiers。
    const _baseDmg = (shooter.base && typeof shooter.base.damage === 'number') ? shooter.base.damage
      : shooter.stats.damage;
    const _basePen = (shooter.base && typeof shooter.base.penetration === 'number') ? shooter.base.penetration
      : shooter.stats.penetration;
    const _baseReload = (shooter.base && typeof shooter.base.reload === 'number') ? shooter.base.reload
      : shooter.stats.reload;
    // 2026-10-23（用户裁定，口径再收紧）：**只绑定基础 HE，不再绑定「已获得的 HE 弹种」**。
    //   用户原话：「不再绑定已获得的 he 弹种，只绑定基础 base 的 he 伤害、穿深」。
    //   旧实现按 HE 链取玩家**已持有**的第一个（blast_he / proximity_he / hesh / aphe / he），
    //   等于把 HE 升级卡的穿深/伤害带进曲射——这正是「把主武器机制带过来」的第二条通道。
    //   现行：恒定取 `RULES.ammoTypes.he` 的**基础值**，与 loadout 无关。
    const heKey = 'he';
    const heCfg = (typeof RULES !== 'undefined' && RULES.ammoTypes && RULES.ammoTypes.he)
      ? RULES.ammoTypes.he : (getAmmoCfg(shooter, heKey) || {});
    // 瞄准点：优先 ctx.aimPoint（鼠标世界位置），缺省沿炮塔方向 minArcRange
    const minArc = (typeof hs.minArcRange === 'number') ? hs.minArcRange : 120;
    let aimX, aimY;
    // #X7（2026-10-20 用户裁定「急速射整组锁定首发落点」）：ctx.aimPointFrozen 由
    //   updateHowitzerBurst 注入（= 首发瞬间的快照），优先级**高于**实时 aimPoint。
    //   这样三发追发弹全部落在首发落点附近（散布仍每发独立采样），不会跟着鼠标漂走。
    const frozen = c.aimPointFrozen;
    if (frozen && Number.isFinite(frozen.x) && Number.isFinite(frozen.y)) {
      aimX = frozen.x; aimY = frozen.y;
    } else if (c.aimPoint && Number.isFinite(c.aimPoint.x) && Number.isFinite(c.aimPoint.y)) {
      aimX = c.aimPoint.x; aimY = c.aimPoint.y;
    } else {
      aimX = shooter.x + Math.cos(shooter.turretAngle || 0) * minArc;
      aimY = shooter.y + Math.sin(shooter.turretAngle || 0) * minArc;
    }
    // 最小曲射距离：目标点太近时沿炮塔方向推到 minArcRange（迫击炮死角）
    const dxa = aimX - rootP.x, dya = aimY - rootP.y;
    const dAim = Math.hypot(dxa, dya);
    if (dAim < minArc) {
      aimX = rootP.x + (dAim > 1e-3 ? dxa / dAim : Math.cos(shooter.turretAngle || 0)) * minArc;
      aimY = rootP.y + (dAim > 1e-3 ? dya / dAim : Math.sin(shooter.turretAngle || 0)) * minArc;
    }
    const dirA0 = Math.atan2(aimY - fy, aimX - fx);
    const aimDistW = Math.hypot(aimX - fx, aimY - fy);
    // 2026-10-23（用户裁定，削弱榴弹炮模式）：
    //   精度口径 = **4 × 主炮 base 精度 × 瞄准距离**。落地为
    //     `spSigma = 4 × RULES.spread.base`（弧度），落点横向偏移 = gauss(spSigma) × aimDistW，
    //   因此等效「4×base 精度 × 距离」。原 `spreadFactor`（2.0）与弹种 spread/spreadAcc
    //   系数**全部退出本分支**——弹种已固定为基础 HE，其 spreadAcc(1.2) 不再叠加到曲射精度。
    //   这样曲射稳固劣于直射精度，符合「削弱」意图。
    const _spreadBase = (typeof RULES !== 'undefined' && RULES.spread && RULES.spread.base) ? RULES.spread.base : 0.018;
    const HOWITZER_SPREAD_MULT = 4;
    const spSigma = _spreadBase * HOWITZER_SPREAD_MULT;
    const spOffset = gauss(spSigma) * aimDistW;
    const dirA = dirA0 + (aimDistW > 1e-3 ? spOffset / aimDistW : 0);
    const arcSpeed = (typeof hs.arcSpeed === 'number') ? hs.arcSpeed : 260;
    const splash = (typeof hs.splashRadius === 'number') ? hs.splashRadius : 90;
    burst(ox, oy, 0.6, 4, 2, 0);
    muzzle(ox, oy, dirA, 1, 'howitzer');
    play('fire');
    shooter.recoilT = 0.1;
    const shell = {
      x: ox, y: oy, fx: fx, fy: fy,
      dx: Math.cos(dirA), dy: Math.sin(dirA),
      speed: arcSpeed,
      // 直击判定用：标记本弹是 howitzer 主炮曲射（stepShells 的落点分支区分直击/近失）
      howitzer: true,
      shooter: shooter,
      // 直击伤害口径（2026-10-23 重写）：**基础伤害** × he 弹种实时系数 × 榴弹炮自身倍率。
      //   不再读 `shooter.stats.damage`（旧实现会把主武器伤害卡的聚合值带进曲射）。
      dmg: Math.max(0, _baseDmg * (heCfg.dmg || 1) * (typeof hs.damageMult === 'number' ? hs.damageMult : 1) + (heCfg.dmgAdd || 0)),
      // 穿深同理：基础穿深 × he 弹种实时系数（不乘主武器 penMult）。
      pen: _basePen * (heCfg.pen || 1),
      ammo: heCfg, ammoKey: heKey,
      splashRadius: splash,
      // 落点三件套**预置**（与 mortar 弹同字段约定）——stepShells 的 isArc 分支只在
      // `!(s.totalDist > 0)` 时才用 range 兜底；不预置的话 aimPoint 距离会被
      // `s.range || 400` 的 falsy 兜底吞掉（实测打不到瞄准点）。
      // ⚠️ targetX/Y 沿**散布后的方向**（dirA）放置——若直接预置 aimPoint 原值，
      //   stepShells 沿 dirA 飞 totalDist 后强制吸附 targetX/Y ⇒ 上面 dirA 的散布被
      //   预置点覆盖（实测 60 发横向 σ≈0）。径向距离保持瞄准距离（散布是切向的）。
      totalDist: aimDistW,
      targetX: fx + Math.cos(dirA) * aimDistW,
      targetY: fy + Math.sin(dirA) * aimDistW,
      isArc: true, dist: 0, dead: false, canBounce: false
    };
    shells.push(shell);
    // #W-I 急速射（2026-10-20 用户口径「急速射：连续发射 3 发炮弹，间隔 0.5s」，升级卡解锁）：
    //   首发由本次开火打出（上面 push），剩余 barrage-1 发挂 `_howitzerBurst` 队列，
    //   updateHowitzerBurst 逐帧按 0.5s 发际间隔驱动。
    //   #X7（2026-10-20 用户裁定「整组锁定首发落点」）：队列**带上首发的 aim 快照**
    //   （b.aim），追发弹一律用它（见上方 ctx.aimPointFrozen 分支）——此前追发弹每发
    //   重读实时 aimPoint(mouseWorld)，整组落点跟着鼠标漂移。
    //   ⚠️ 追发弹也走本分支 ⇒ `shooter._howitzerBurstIn` 标记 burst 内调用，跳过重挂
    //   （否则每发追发又重挂 left=N 的队列，永不耗尽——E2E 实测踩坑）。
    if (!shooter._howitzerBurstIn) {
      const barrageN = (typeof hs.barrage === 'number' && hs.barrage > 1) ? Math.floor(hs.barrage) : 0;
      if (barrageN > 1) {
        shooter._howitzerBurst = { left: barrageN - 1, interval: 0.5, aim: { x: aimX, y: aimY } };
      }
    }
    return shell;
  }
  shells.push(shell);
  return shell;
}

/**
 * #W-I 急速射队列驱动（battle 主循环逐帧调用，模式仅玩家侧）。
 * `_howitzerBurst = { left, interval, aim }`：每 interval 秒向**首发快照落点**追发一发，
 * 队列清空后写整组装填（reload × howitzer.reloadMult）。
 * #X7（2026-10-20 用户裁定「整组锁定首发落点」）：aim 是首发瞬间的落点快照，透传为
 *   ctx.aimPointFrozen —— 追发弹不再读实时 aimPoint（否则整组跟着鼠标漂移）。
 * @param {any} shooter 玩家实体（带 stats/reloadT/_howitzerBurst 等运行时字段）
 * @param {number} dt 帧间隔
 * @param {object} ctx fireCtx（aimPoint/shells 等；此处由本函数注入 aimPointFrozen）
 * @returns {boolean} 本帧是否发射了弹
 */
function updateHowitzerBurst(shooter, dt, ctx) {
  const b = shooter && shooter._howitzerBurst;
  if (!b) return false;
  if (!_isHowitzerMode(shooter) || shooter.hp <= 0) { shooter._howitzerBurst = null; return false; }
  b.t = (b.t || 0) + dt;
  if (b.t < b.interval) return false;
  b.t = 0;
  shooter._howitzerBurstIn = true;             // 标记 burst 内调用（firePrimaryShell 据此跳过重挂队列）
  // #X7：把首发快照注入为冻结落点（不改调用方 ctx 对象本身——用浅拷贝派生，避免污染 fireCtx）
  const bctx = (b.aim && Number.isFinite(b.aim.x) && Number.isFinite(b.aim.y))
    ? Object.assign({}, ctx || {}, { aimPointFrozen: { x: b.aim.x, y: b.aim.y } })
    : ctx;
  const shell = firePrimaryShell(shooter, null, null, bctx);
  shooter._howitzerBurstIn = false;
  if (!shell) { shooter._howitzerBurst = null; return false; }   // 装填等门控拦住 → 队列失效
  b.left -= 1;
  if (b.left <= 0) {
    shooter._howitzerBurst = null;
    // 队列打完 → 整组装填（与 fireTank 同口径：榴弹炮 = 标准主炮装填，不吃主武器 reloadMult）；
    //   参数同 firePrimaryShell 的合并顺序。
    const _hsDef2 = (typeof WEAPON_DEFAULTS !== 'undefined' && WEAPON_DEFAULTS.primary && WEAPON_DEFAULTS.primary.howitzer) || {};
    // 序 8 ⑤：主武器类型 howitzer 时参数覆盖读 `primary.stats`（与 fireTank 曲射分支同源）。
    const _hsStatsSrc2 = (shooter.weapons.primary && shooter.weapons.primary.type === 'howitzer')
      ? shooter.weapons.primary : shooter.weapons.secondary;
    const _secStats2 = (_hsStatsSrc2 && _hsStatsSrc2.stats) || {};
    const hs = Object.assign({}, _hsDef2, _secStats2);
    const debuff = (typeof debuffReloadRate === 'function') ? debuffReloadRate : function(){ return 1; };
    // 2026-10-23（用户裁定）：装填改读**基础装填** `tank.base.reload`，不再读三层聚合的
    //   `shooter.stats.reload`（后者含主武器装填卡与局内升级）。追发队列与主路径同口径。
    const _baseReload2 = (shooter.base && typeof shooter.base.reload === 'number') ? shooter.base.reload
      : shooter.stats.reload;
    shooter.reloadT = _baseReload2 * (typeof hs.reloadMult === 'number' ? hs.reloadMult : 2.2) / debuff(shooter);
  } else {
    shooter.reloadT = b.interval;   // 发际间隔（下一发 0.5s 后）
  }
  return true;
}

// 2026-10-22（第五批 B2-9，用户需求 6「标准主炮砰砰炮」）：
//   `_doubleTap = { t, dmgScale }` 追发队列驱动（仿 updateHowitzerBurst 范式）。
//   fireTank 通用单发分支在 spec.doubleTapEnabled 时挂队列，本函数逐帧递减 t，
//   到点 → 直调 firePrimaryShell（不经 fireTank，故不会再挂一次队列）补发 1 发，
//   伤害按 dmgScale（RULES.weapons.standardDoubleTapDmgMul = 0.6）结算，随后清队列。
//   · battle 玩家主循环与全实体主循环都调（AI 若装到同款规格也能享受，行为一致）；
//   · 死亡 / 换武器（primaryWeaponSpec 不再有 doubleTapEnabled）→ 直接清队列，不发幽灵弹。
// @param {any} t 射手实体
// @param {number} dt 帧间隔
// @param {object} ctx fireCtx
// @returns {boolean} 本帧是否补发了弹
function updatePrimaryFollowup(t, dt, ctx) {
  const q = t && t._doubleTap;
  if (!q) return false;
  if (t.hp <= 0) { t._doubleTap = null; return false; }
  const spec = primaryWeaponSpec(t);
  if (!spec || !spec.doubleTapEnabled) { t._doubleTap = null; return false; }
  q.t = (q.t || 0) - dt;
  if (q.t > 0) return false;
  t._doubleTap = null;
  const dmgScale = (typeof q.dmgScale === 'number') ? q.dmgScale : 0.6;
  const shell = firePrimaryShell(t, null, null, ctx, 0, dmgScale);
  return !!shell;
}

// 2026-09-15 W6：速射机炮热量机制（用户裁定，burst 连发路径随之删除）。
// 每发 +heatPerShot%（fireTank 累积）；每秒冷却 coolPerSec%（本函数逐帧驱动，player/AI/sim 均调用）；
// ≥heatMax 触发过热：heatLockT = overheatLock 秒内禁止开火（fireTank 门控），冷却继续。
// 状态字段：t.heatPct（0..heatMax）、t.heatLockT（秒）。updatePrimaryBarrels 同款逐帧驱动模式。
//
// 2026-10-22（第五批 B2-2，用户需求 2「过热锁定期间不降温」）：
//   旧实现「锁定 2s 内热量仍按 coolPerSec 掉光」⇒ 实测锁定期结束热量已降到 70%，
//   「过热惩罚」几乎无感。现改为：heatLockT > 0 时**只递减锁定计时、热量维持 100%**，
//   解锁那一帧才真正开始散热（锁定 → 2s 满热 → 解锁后逐秒降温）。
function updatePrimaryHeat(t, dt) {
  if (!t || t.hp <= 0) return false;
  const spec = primaryWeaponSpec(t);
  if (!spec || spec.type !== 'autocannon') return false;
  const cool = (typeof spec.coolPerSec === 'number') ? spec.coolPerSec : 15;
  if (t.heatLockT !== undefined && t.heatLockT > 0) {
    t.heatLockT = Math.max(0, t.heatLockT - dt);
    return true;                 // 锁定期间不降温（热量维持）
  }
  if (t.heatPct !== undefined && t.heatPct > 0) t.heatPct = Math.max(0, t.heatPct - cool * dt);
  return true;
}

// #E13（2026-09-20）双管状态机重做（用户裁定）：
//   1) 装填时间是「单根炮管」的装填时间；两管按**顺序流水线**装填（同一时刻只有一根在装填）。
//      例：装填 5s，+0s 齐射两管 → +5s 第 1 管装好（此时可单发射击）→ +10s 第 2 管装好（可齐射）。
//   2) 默认（无卡）**进度互相干涉**：任意一管击发后，两管的装填进度都归 0，流水线从头开始。
//   3) 「交替装填系统」卡（spec.altReload=true）解除干涉：击发一管不影响另一管的进度
//      （例：+6s 发射时另一管仍是 +1s 进度），并附带更短的换管间隔。
//   4) 鼠标单击 = 发射一根已装填炮管；空格 = 齐射（两管都就绪才双发）。
// _dbState = { count, ready:[bool], loadT:[progress 秒], loader: idx|null, altReload: bool }
function ensureDbState(shooter, spec) {
  const count = (spec && typeof spec.count === 'number' && spec.count >= 1) ? spec.count : 2;
  const altReload = !!(spec && spec.altReload);
  if (!shooter._dbState || shooter._dbState.count !== count) {
    shooter._dbState = {
      count: count,
      ready: new Array(count).fill(true),
      loadT: new Array(count).fill(0),
      loader: null,
      altReload: altReload
    };
  }
  shooter._dbState.altReload = altReload;
  return shooter._dbState;
}

// 双管顺序流水线装填（主循环逐帧驱动，player 与 AI 实体都调用）。
// 返回 true 表示状态有效（调用方据此判断是否需要驱动）。
function updatePrimaryBarrels(t, dt) {
  if (!t || !t._dbState) return false;
  const st = t._dbState;
  const spec = primaryWeaponSpec(t);
  const reloadMult = (typeof spec.reloadMult === 'number') ? spec.reloadMult : 1.0;
  const debuffReload = (typeof debuffReloadRate === 'function') ? debuffReloadRate : function(){ return 1; };
  const perReload = Math.max(0.05, (t.stats && t.stats.reload ? t.stats.reload : 3) * reloadMult / debuffReload(t));
  // 顺序流水线：一次只装一根（升序取第一根未就绪且未完成的）
  let idx = st.loader;
  if (idx === null || idx === undefined || st.ready[idx]) {
    idx = null;
    for (let i = 0; i < st.count; i++) { if (!st.ready[i]) { idx = i; break; } }
    st.loader = idx;
  }
  if (idx === null) return true;
  st.loadT[idx] += dt;
  if (st.loadT[idx] >= perReload) {
    st.loadT[idx] = perReload;
    st.ready[idx] = true;
    st.loader = null;   // 下一帧自动切到下一根未就绪的管
  }
  return true;
}

// 双管击发：salvo=true 时齐射（**全部**炮管就绪才发射，2026-09-20 用户裁定 #F），
// 否则发射 1 根已装填管。返回 {fired, shells, reason?}。
// reason='salvo-not-ready'：空格齐射但仅部分（非全部）炮管就绪——不发射，调用方提请玩家等待。
// 命中炮管掩体的 solid 截停在 fireTank 主体已先行处理。
function fireDoubleBarrel(shooter, target, hitPref, ctx, spec, salvo) {
  const st = ensureDbState(shooter, spec);
  const readyIdx = [];
  for (let i = 0; i < st.count; i++) { if (st.ready[i]) readyIdx.push(i); }
  if (!readyIdx.length) return { fired: false, shells: 0, reason: 'none-ready' };
  // #F（2026-09-20 用户裁定）：空格齐射仅在两管都就绪时发射——只就绪 1 管时
  // 不发（避免「空格与单击无区别」），等另一管装填完毕。
  if (salvo && readyIdx.length < st.count) {
    return { fired: false, shells: 0, reason: 'salvo-not-ready' };
  }
  // 2026-10-22（第五批 B2-7，用户需求 4「双管切换时间固定 0.8s」）：
  //   换管时间**恒读 RULES.weapons.doubleBarrelSwitchSeconds**，不再读 spec.switchSeconds——
  //   后者只是 WEAPON_DEFAULTS 的展示值，任何卡牌/数据都不得影响换管节奏。
  const switchSeconds = (typeof RULES !== 'undefined' && RULES.weapons && typeof RULES.weapons.doubleBarrelSwitchSeconds === 'number')
    ? RULES.weapons.doubleBarrelSwitchSeconds : 0.8;
  const barrelOffset = (typeof spec.barrelOffset === 'number') ? spec.barrelOffset : 1.85;
  // #U25（2026-10-17 用户反馈「双管开火时炮弹出发点与炮管相差很大」）：
  //   这里原来用 `shooter.barrel.width`（设计器字段，单位是 **%**，典型值 18）× barrelOffset × 0.5
  //   当像素用 ⇒ off = 18×1.85×0.5 ≈ 16.6px。而绘制侧（tank_battledraw.js）用的是
  //   `turWid × (width/100) × 0.5 × barrelOffset × 0.5` ≈ 2~4px——两处口径不同源，弹道起点
  //   比画出来的炮管横向偏出 3~5 倍（双管尤其明显）。现改为与绘制完全同源：
  //   barrelWid(px) = max(3, turWid × width% × 0.5)，炮管中心偏移 = barrelWid × barrelOffset × 0.5。
  const _bSpec = shooter.barrel || {};
  const barrelWidPx = Math.max(3, (shooter.turWid || 34) * ((_bSpec.width || 18) / 100) * 0.5);
  const off = barrelWidPx * barrelOffset * 0.5;

  // 齐射 = 全部炮管就绪后一发射出；单击 = 只发第一根就绪管
  const toFire = salvo ? readyIdx.slice(0, st.count) : [readyIdx[0]];

  let count = 0;
  for (let k = 0; k < toFire.length; k++) {
    const i = toFire[k];
    // 并排偏移：管 0 → 左（-off），管 1 → 右（+off）
    const lateral = (i === 0) ? -off : off;
    const shell = firePrimaryShell(shooter, target, hitPref, ctx, lateral);
    if (shell) {
      count++;
      st.ready[i] = false;
      st.loadT[i] = 0;
    }
  }
  if (count > 0) {
    // #E13：默认「进度互相干涉」——任一管击发后两管进度都归 0，流水线从 0 重新开始；
    // 持「交替装填系统」卡（altReload）时进度互不干涉，仅被击发的那一管清零。
    if (!st.altReload) {
      for (let i = 0; i < st.count; i++) st.loadT[i] = 0;
      st.loader = null;
    }
    shooter.reloadT = switchSeconds;   // 换管时间门控（下一发）
  }
  return { fired: count > 0, shells: count };
}

// #G（2026-09-21 用户需求）：弹夹炮状态机。
//   _clipState = { size: 弹夹容量, rounds: 弹夹内剩余, pendingRefill: 弹夹间装填中（装完回满） }
//   - 弹夹内发际间隔 = clipCycleSeconds（固定 0.7s，不受任何影响：不乘 reloadMult / debuff / 卡牌）；
//   - 弹夹间整组装填 = 标准装填 × (reloadMult + clipSizeReloadStep × (size − clipSizeBase))，
//     受 debuffReloadRate 影响（弹夹间属"装填"，吃装填 debuff；弹夹内不吃）。
// ensureClipState 在容量变化（扩容卡）或缺失时重建；换装卡牌同样清空（tank_cards.js install/upgrade）。
function ensureClipState(shooter, spec) {
  const size = Math.max(1, Math.round((spec && spec.clipSize) || 4));
  if (!shooter._clipState || shooter._clipState.size !== size) {
    shooter._clipState = { size: size, rounds: size, pendingRefill: false };
  }
  return shooter._clipState;
}

// 弹夹间整组装填时长（秒）
function clipMagReloadSeconds(shooter, spec, st) {
  const debuffReload = (typeof debuffReloadRate === 'function') ? debuffReloadRate : function(){ return 1; };
  const base = (shooter.stats && shooter.stats.reload) ? shooter.stats.reload : 3;
  const mult = (spec && typeof spec.reloadMult === 'number') ? spec.reloadMult : 3.0;
  const step = (spec && typeof spec.clipSizeReloadStep === 'number') ? spec.clipSizeReloadStep : 0.8;
  const sizeBase = (spec && typeof spec.clipSizeBase === 'number') ? spec.clipSizeBase : 4;
  const extra = Math.max(0, (st ? st.size : sizeBase) - sizeBase) * step;
  return Math.max(0.05, base * (mult + extra) / debuffReload(shooter));
}

/**
 * 玩家手动整夹重装（R，2026-10-27 用户需求）：
 * 弹夹炮在**打空之前**主动放弃余弹，立即开始弹夹间整组装填，装完回满弹夹。
 * 语义边界：
 *   · 仅在主武器是 `type === 'clip'` 时生效；
 *   · 弹夹已满且不在装填 → 无事发生（返回 false）；
 *   · 爆发队列进行中（`_clipBurst`）→ 拒绝（不打断空格齐射）；
 *   · 已在弹夹间整装（`pendingRefill`）→ 无事发生。
 * @param {any} shooter
 * @returns {boolean} 是否已开始整夹重装
 */
function reloadClipWeapon(shooter) {
  if (!shooter || shooter.hp <= 0) return false;
  const spec = primaryWeaponSpec(shooter);
  if (!spec || spec.type !== 'clip') return false;
  const st = ensureClipState(shooter, spec);
  if (shooter._clipBurst) return false;
  if (st.pendingRefill) return false;
  if (st.rounds >= st.size && !(shooter.reloadT > 0)) return false;
  st.pendingRefill = true;
  shooter.reloadT = clipMagReloadSeconds(shooter, spec, st);
  return true;
}

// 弹夹炮逐帧驱动（主循环调用，player 与 AI 实体都调）：
// 弹夹间装填由 reloadT 倒计时（fireTank 顶部 reloadT>0 门控复用），倒计时归零即回满弹夹。
//
// 2026-10-22（第五批 B2-8，用户需求 5「爆发射击」）：`_clipBurst = { left, t }` 队列驱动——
//   空格齐射（salvo=true）且 spec.burstOnSalvo 时挂队列，本函数每帧累加 t，
//   t >= RULES.weapons.clipBurstCycleSeconds 即**直调 firePrimaryShell** 发 1 发
//   （绕过 reloadT 门控，否则每发都要等 0.5s 短装填、队列等于失效），left--/st.rounds--；
//   打空 → 清队列 + pendingRefill=true + reloadT = 弹夹间整组装填。
//   队列存在期间普通单击被 fireClipWeapon 拒绝（reason='burst-running'），避免与队列叠加。
function updatePrimaryClip(t, dt, ctx) {
  if (!t || t.hp <= 0) return false;
  const spec = primaryWeaponSpec(t);
  if (!spec || spec.type !== 'clip') return false;
  const st = ensureClipState(t, spec);
  // ① 爆发队列优先（队列期间不处理弹夹间回满——队列打完才置 pendingRefill）
  const q = t._clipBurst;
  if (q && q.left > 0) {
    q.t = (q.t || 0) + dt;
    const cycle = (typeof RULES !== 'undefined' && RULES.weapons && typeof RULES.weapons.clipBurstCycleSeconds === 'number')
      ? RULES.weapons.clipBurstCycleSeconds : 0.5;
    while (q.left > 0 && q.t >= cycle) {
      q.t -= cycle;
      // ctx 用**本次调用**传入的（battle 每帧重建 fireCtx）；队列只记 target/hitPref，
      // 不持有 ctx 引用（否则会攥住上一帧的 fireCtx 造成循环引用与状态过期）。
      const shell = firePrimaryShell(t, q.target || null, q.hitPref || null, ctx || null);
      if (!shell) { t._clipBurst = null; return true; }   // 环境异常（无 shells 容器）→ 队列失效
      q.left -= 1;
      if (st.rounds > 0) st.rounds -= 1;
    }
    if (q.left <= 0) {
      t._clipBurst = null;
      st.pendingRefill = true;
      t.reloadT = clipMagReloadSeconds(t, spec, st);
    }
    return true;
  }
  if (st.pendingRefill && !(t.reloadT > 0)) {
    st.pendingRefill = false;
    st.rounds = st.size;
  }
  return true;
}

// 弹夹炮击发：弹夹内逐发（clipCycleSeconds 门控）→ 打空后整组装填（弹夹间）。
// 返回 { fired, shells, reason? }；reason='clip-empty'：状态异常兜底（正常时 reloadT 门控先行拦截）；
// reason='burst-running'：爆发队列进行中，普通单击被拒。
//
// 2026-10-22（第五批 B2-8）：
//   · 第 6 参 `salvo`：只有玩家空格会传 true（AI 不驱动爆发，与 _howitzerBurst 现状一致）。
//     `salvo === true && spec.burstOnSalvo` 时**不立即发首弹**，改为挂
//     `_clipBurst = { left: st.rounds, t: 0 }`（队列由 updatePrimaryClip 按 0.5s 逐发驱动）。
//   · 短装填 `clipCycleSeconds` 钳到 [RULES.parameterLimits.clipCycleSeconds.min, 1.0]——
//     卡牌 −0.1/次（最多 −0.2）只允许落在 0.5~1.0 内，运行时再兜一层，防旧卡数据绕过上限。
function fireClipWeapon(shooter, target, hitPref, ctx, spec, salvo) {
  const st = ensureClipState(shooter, spec);
  if (shooter._clipBurst) return { fired: false, shells: 0, reason: 'burst-running' };
  if (st.rounds <= 0) return { fired: false, shells: 0, reason: 'clip-empty' };
  // 爆发射击：空格 → 整夹逐发（首帧不立即发，下一帧起按 cycle 间隔）
  //   队列只记 target/hitPref（**不持有 ctx**：ctx 每帧由 battle 重建，攥旧引用既造成循环
  //   引用又可能指向过期的 shells/covers 列表；updatePrimaryClip 的第三参负责传当前 ctx）。
  if (salvo === true && spec && spec.burstOnSalvo) {
    shooter._clipBurst = { left: st.rounds, t: 0, target: target || null, hitPref: hitPref || null };
    shooter.reloadT = 0;      // 队列自己控制节奏，不让短装填门控卡住队列
    return { fired: true, shells: 0, burst: true };
  }
  const shell = firePrimaryShell(shooter, target, hitPref, ctx);
  if (!shell) return false;
  st.rounds--;
  if (st.rounds > 0) {
    // 弹夹内发际间隔：固定短装填（0.7s），不受任何影响；上下限钳制见上
    const pl = (typeof RULES !== 'undefined' && RULES.parameterLimits && RULES.parameterLimits.clipCycleSeconds) || {};
    const lo = (typeof pl.min === 'number') ? pl.min : 0.5;
    const hi = (typeof pl.max === 'number') ? Math.min(pl.max, 1.0) : 1.0;
    const raw = (typeof spec.clipCycleSeconds === 'number') ? spec.clipCycleSeconds : 0.7;
    shooter.reloadT = Math.max(lo, Math.min(hi, raw));
  } else {
    st.pendingRefill = true;
    shooter.reloadT = clipMagReloadSeconds(shooter, spec, st);
  }
  return { fired: true, shells: 1 };
}

// B4（2026-10-29，#AB12 定位）：击发被拒的**原因码**（纯 dev 观测字段）。
//   写入 `shooter._lastFireReject`，缺省 undefined；成功击发时清成 null。
//   用途：`scripts/probe-fire-reject.cjs` 输出「拒绝原因 × 距离分档」直方图，回答
//   #AB12「41 秒只打出 11 发」到底是射程/装填/掩体还是探针伪影。
//   **不参与任何判定**——生产路径读它只会得到 undefined/null。
function _rej(shooter, code){
  if(shooter) shooter._lastFireReject = code;
  return false;
}

function fireTank(shooter, target, hitPref, ctx, salvo){
  const c=_ctx(ctx);
  const shells=c.shells||_G('shells',null);
  if(!shells) return _rej(shooter, 'no-shells');
  const R=_rules(c), T=_tiers(c);
  const find=c.findCoversOnPath||_G('findCoversOnPath',null);
  const gunRoot=c.gunRoot||_G('gunRoot',null);
  const gunTip=c.gunTip||_G('gunTip',null);
  const debuffReload=c.debuffReloadRate||_G('debuffReloadRate',function(){return 1;});
  const burst=c.burstExplosion||_G('burstExplosion',function(){});
  const muzzle=c.spawnMuzzleFlash||_G('spawnMuzzleFlash',function(){});
  const impact=c.spawnImpactFx||_G('spawnImpactFx',function(){});
  const play=c.playSound||_G('playSound',function(){});
  const push=c.pushLog||_G('pushLog',function(){});
  const dmgCover=c.damageCover||_G('damageCover',function(){return false;});
  const devAim=c.devAim!==undefined?c.devAim:_G('devAim',null);
  // #W-I：曲射模式 target=null 合法（落点来自 ctx.aimPoint，不读 target）
  if(!shooter) return false;
  // 2026-10-30：直射 target=null 放行（「场上没有敌人时无法开炮」，用户反馈）——
  //   tryFire 已保证 hitPref='auto'、aimHits=[]，炮弹沿炮管方向飞，命中归 stepShells
  //   （掩体/实体碰撞照常）。target 只进 shell 记录无解引用。
  //   语义与曲射（#W-I target=null 合法）对齐：**开火不需要目标实体**。
  // #95：履带断（immobT>0）不再阻止开火——车体机动瘫痪 ≠ 火炮缴械，仅装填门控保留
  if(shooter.reloadT>0) return _rej(shooter, 'reload');
  // P-49 炮闩受损：短时完全无法开火（机械缴械，与装填 debuff 不同）
  if(shooter.debuffs && shooter.debuffs.breech > 0) return _rej(shooter, 'breech');
  // 2026-09-15 W6：autocannon 过热锁定——heatLockT>0 期间禁止开火（其他武器无此字段，天然无影响）
  if(shooter.heatLockT !== undefined && shooter.heatLockT > 0) return _rej(shooter, 'overheat');
  // 序 8 ⑤：自行火炮在副武器模式 / 切换中——主炮不可击发（否则会按直射打出主炮）
  if(_isSpgVehicle(shooter) && !_isHowitzerMode(shooter)) return _rej(shooter, 'spg-mode');
  if(!gunRoot||!gunTip||!find) return _rej(shooter, 'no-wiring');
  // #W-I（2026-10-19）：榴弹炮曲射**豁免炮口贯穿预检**——弹道是抛物落点，出膛段贴掩体
  //   不代表落点被挡（可行性结论第 2 问：预检与弹道类型无关，曲射需单独豁免）。
  const rootP=gunRoot(shooter), tipP=_tipFn(c, gunTip)(shooter);
  const barrelCovers=(_isHowitzerMode(shooter)) ? [] : find(rootP.x,rootP.y,tipP.x,tipP.y);
  const solid=barrelCovers.find(function(v){ const m=T[v.cover.tier]&&T[v.cover.tier].mode; return m==='solid'||m==='single'; });
  if(solid){
    shooter.reloadT=shooter.stats.reload/debuffReload(shooter);   // 掩体截停 = 标准装填（不吃 reloadMult）
    const pt=solid.point, tier=T[solid.cover.tier]||{label:solid.cover.tier};
    burst(pt.x,pt.y,0.6,4,2,0);
    const _bwType = shooter.weapons && shooter.weapons.primary && shooter.weapons.primary.type;
    const _bMuzzle = _bwType === 'railgun' ? 'railgun' : _bwType === 'autocannon' ? 'autocannon' : ((shooter.barrel&&shooter.barrel.muzzle)||'none');
    muzzle(tipP.x,tipP.y,shooter.turretAngle,1,_bMuzzle);
    impact(pt.x,pt.y,shooter.turretAngle,'block',0.8);
    play('block');
    if(shooter.team==='player'){
      if(tier.mode==='single'){ dmgCover(solid.cover,1,'shell'); push('开火被掩体阻挡 — 炮管贯穿'+tier.label+'，炮弹在掩体处被截停','COVER'); }
      else push('开火被掩体阻挡 — 炮管贯穿'+tier.label,'COVER');
    }
    return _rej(shooter, 'barrel-blocked');
  }
  // B4（2026-10-29）：过了全部前置门 ⇒ 清掉上一次的拒绝原因（本次是「已受理」）
  if(shooter) shooter._lastFireReject = null;
  // 阶段七 7.3：装填倍率与连发登记（weapons.primary）
  const spec=primaryWeaponSpec(shooter);
  // 2026-09-15 W4/W6：double_barrel 走独立状态机（每管独立装填/单击 1 管/空格齐射/换管 0.5s）；
  // autocannon 已改逐发短间隔 + 热量机制（2026-09-15 W6），burst 连发路径整体删除。
  if(spec && spec.type === 'double_barrel'){
    const db = fireDoubleBarrel(shooter, target, hitPref, ctx, spec, salvo);
    // #F：空格齐射未就绪 → 首次出现时向玩家提示（按住空格期间不刷屏）
    if(db.reason === 'salvo-not-ready'){
      if(shooter._dbLastBlocked !== 'salvo-not-ready'){
        shooter._dbLastBlocked = 'salvo-not-ready';
        if(shooter.team === 'player') push('空格齐射需要两管装填完成 — 单击可先发 1 根就绪管','COVER');
      }
    } else {
      shooter._dbLastBlocked = null;
    }
    if (db.fired) _radarRecord(shooter);
    return db.fired;
  }
  // #G（2026-09-21）：弹夹炮——弹夹内逐发 0.7s / 打空整组装填（reloadMult + 0.8×扩容步进）
  if(spec && spec.type === 'clip'){
    // 2026-10-22（第五批 B2-8）：salvo 透传——空格齐射在「爆发射击」卡下挂 _clipBurst 队列
    const clipRes = fireClipWeapon(shooter, target, hitPref, ctx, spec, salvo);
    const clipFired = !!(clipRes && clipRes.fired);
    if (clipFired) _radarRecord(shooter);
    return clipFired;
  }
  const reloadMult=(spec&&typeof spec.reloadMult==='number')?spec.reloadMult:1;
  // 2026-10-23（用户裁定重写）：榴弹炮曲射模式 = **标准主炮（循环式火炮）的射击模式**——
  //   装填时间取**基础装填**（`tank.base.reload` × 1.0），不吃主武器 spec.reloadMult，
  //   也**不吃**三层聚合里由主武器装填卡产生的加成。直射模式照旧吃 reloadMult。
  const _hsMode = _isHowitzerMode(shooter);
  const _effReloadMult = _hsMode ? 1 : reloadMult;
  const _reloadBase = (_hsMode && shooter.base && typeof shooter.base.reload === 'number')
    ? shooter.base.reload : shooter.stats.reload;
  shooter.reloadT=_reloadBase*_effReloadMult/debuffReload(shooter);
  // 2026-10-23（本批）：隐蔽机制——记录开火时刻，供 camouflageFiringMul 计算开火惩罚窗口。
  //   只写时间戳，不做任何判定（判定与折算全在 js/tank_cover.js 的纯函数里）。
  // #P1 / I0（2026-10-24）：写模拟时钟，与 camouflageFiringMul 的读取同源（否则窗口判定不可复现）。
  shooter.lastFireAt = (typeof simNow === 'function') ? simNow()
    : ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());
  const shell=firePrimaryShell(shooter, target, hitPref, ctx);
  if(!shell) return false;
  _radarRecord(shooter);
  // 2026-10-22（第五批 B2-9，用户需求 6「标准主炮砰砰炮」）：
  //   通用单发分支发出首弹后，若武器规格带 `doubleTapEnabled`（卡牌授予）→ 挂追发队列，
  //   `updatePrimaryFollowup` 在 standardDoubleTapDelay(0.8s) 后补 1 发
  //   伤害 ×standardDoubleTapDmgMul(0.6)（倍率写进队列，驱动端透传给 firePrimaryShell）。
  //   ⚠️ 队列只挂一次：追发弹本身走 firePrimaryShell（不经 fireTank），不会重入本段。
  if(spec && spec.doubleTapEnabled){
    const _w = (typeof RULES !== 'undefined' && RULES.weapons) ? RULES.weapons : {};
    shooter._doubleTap = {
      t: (typeof _w.standardDoubleTapDelay === 'number') ? _w.standardDoubleTapDelay : 0.8,
      dmgScale: (typeof _w.standardDoubleTapDmgMul === 'number') ? _w.standardDoubleTapDmgMul : 0.6
    };
  }
  // 2026-09-15 W6：autocannon 热量累积（用户裁定）——每发 +heatPerShot%，≥heatMax 过热
  // 并锁定 overheatLock 秒（fireTank 顶部门控）；冷却由 updatePrimaryHeat 逐帧驱动。
  // burst 连发路径已删除：射击间隔=装填时间×reloadMult(0.25)，逐发持续射击。
  if(spec && spec.type === 'autocannon'){
    const heatPer = (typeof spec.heatPerShot === 'number') ? spec.heatPerShot : 10;
    const heatMax = (typeof spec.heatMax === 'number') ? spec.heatMax : 100;
    // 2026-10-22（第五批 B2-5）：过热锁定钳到 [RULES.autocannon.overheatLockMin, overheatLockBase]——
    //   卡牌 −0.5/次（最多 −1.0）只允许落在 1.0~2.0 内，运行时兜底防旧数据给到 1.2/3.0 之类越界值。
    const _ac = (typeof RULES !== 'undefined' && RULES.autocannon) ? RULES.autocannon : {};
    const _lockMin = (typeof _ac.overheatLockMin === 'number') ? _ac.overheatLockMin : 1.0;
    const _lockBase = (typeof _ac.overheatLockBase === 'number') ? _ac.overheatLockBase : 2.0;
    const _lockRaw = (typeof spec.overheatLock === 'number') ? spec.overheatLock : _lockBase;
    const lock = Math.max(_lockMin, Math.min(_lockBase, _lockRaw));
    shooter.heatPct = Math.min(heatMax, (shooter.heatPct || 0) + heatPer);
    if(shooter.heatPct >= heatMax) shooter.heatLockT = lock;
  }
  // #S2：开火 noise —— 射手为玩家/友军时，敌对 AI 听到枪声（suspicious）。
  // 音量半径按武器类型：railgun/autocannon 更响。
  // #U4（2026-10-17）：半径改由 RULES.ai.shotNoiseRadius 单一口径派生（原硬编码 900/1200，
  //   与 RULES 脱钩；上调后此处自动跟随）。重武器倍率保持 1.27×（1200/900 的原始比例）。
  const _emitNoise = c.emitShotNoise || _G('emitShotNoise', null);
  if(_emitNoise && shooter && (shooter.team === 'player' || shooter.team === 'ally')){
    const _wtype = shooter.weapons && shooter.weapons.primary && shooter.weapons.primary.type;
    const _base = (typeof RULES !== 'undefined' && RULES.ai && RULES.ai.shotNoiseRadius) || 1100;
    const _loud = (_wtype === 'railgun' || _wtype === 'autocannon') ? Math.round(_base * 1.27) : _base;
    try { _emitNoise(tipP.x, tipP.y, _loud, 'shot'); } catch(e){}
  }
  return true;
}

// 2026-09-15 W2：fireSmokeShell/tryFireSmoke 已随烟幕弹移除（用户裁定）——F 键改为主/副武器切换。

function tryFire(ctx, salvo){
  const c=_ctx(ctx);
  const player=c.player||_G('player',null);
  const mouseWorld=c.mouseWorld||_G('mouseWorld',{x:0,y:0});
  const nearest=c.nearestEnemyTo||_G('nearestEnemyTo',function(){return null;});
  const gunTip=c.gunTip||_G('gunTip',null);
  const raycast=c.raycastTank||_G('raycastTank',null);
  const aimPref=c.aimPartPreference||_G('aimPartPreference',null);
  const R=_rules(c);
  const ft=c.fireTank||fireTank;
  if(!player||!gunTip||!raycast||!aimPref) return _rej(player, 'no-wiring');
  // #W-I（2026-10-19）：榴弹炮曲射模式**不需要目标实体**——落点 = 鼠标世界位置
  // （打地面/掩体后都合法）。无敌人时走 aimPoint 直通 fireTank（target=null 合法：
  // fireTank 的曲射分支不读 target）。
  if(_isHowitzerMode(player)){
    if(!c.shells && !_G('shells',null)) return _rej(player, 'no-shells');
    return ft(player, null, null, c, salvo);
  }
  // 序 8 ⑤：自行火炮在副武器模式 / 切换中——主炮不可击发
  if(_isSpgVehicle(player)) return _rej(player, 'spg-mode');
  const target=nearest(player);
  // 2026-10-30 用户反馈「场上没有敌人时，无法开炮」：防线式节拍的 lineHold 窗口
  //   （等玩家推进）可能长达数十秒无敌人 ⇒ 主炮被 'no-target' 拒绝，玩家连打可破坏墙、
  //   试射都不行。修正：**直射不依赖目标实体**——无目标时 hitPref='auto'（aimPartPreference
  //   对 null hits 本就返回 'auto'）、aimHits 置 []（raycast 无目标可射），炮弹沿炮管方向
  //   飞，命中判定交由 stepShells 的弹道扫掠（掩体/实体碰撞照常）。
  //   ⚠ target=null 传给 fireTank/firePrimaryShell 安全：函数体内 target 只进 shell 记录，
  //   无解引用。这使直射与曲射（#W-I target=null 合法）语义对齐：**开火不需要目标**。
  const hasTarget = !!target;
  const tipP=_tipFn(c, gunTip)(player);
  const aimA=player.turretAngle, aimU=Math.cos(aimA), aimV=Math.sin(aimA);
  const aimHits=hasTarget ? raycast(tipP.x,tipP.y,aimU,aimV,target) : [];
  const hitPref=aimPref(tipP.x,tipP.y,aimU,aimV,mouseWorld.x,mouseWorld.y,aimHits,(R.aim&&R.aim.partProbe)||12);
  // 通过显式 ctx 调用，避免闭包隐式 shells 依赖（salvo=空格齐射请求，2026-09-15 W4）
  if(c.shells||_G('shells',null)) return ft(player,target,hitPref,c,salvo);
  return ft(player,target,hitPref,ctx,salvo);
}

// 2026-09-17 #C4e（用户裁定）：F 键语义反转——F = 直接击发副武器（按住连发），不再承担
// 主/副切换（activeWeaponSlot 概念随之移除）。分发拆为两路（共享层，Node 可测）：
//   tryFirePrimary(ctx, salvo)   → 主炮（左键/空格），委托 tryFire（保留 W4 单发/齐射语义）；
//   tryFireSecondary(ctx)        → 副武器（F 按住连发），经 fireActiveSecondary 向光标世界点击发；
//           目标=ctx.mouseWorld，缺省回退玩家炮塔前方 +100px。
// turret 型为设计例外（PLAN 6.2 多炮塔 Boss 行为基座，带独立炮塔角的**自瞄自主**副炮塔）：
// 装上即由 battle 主循环逐帧 updateSecondaryWeapon 自主驱动，tryFireSecondary 对其恒返回 false
// （无「点击被主炮路径劫持」问题——主/副已按键位分流）。副武器缺省（none/未装）时
// tryFireSecondary 返回 false，由页面层提示（不再回落主炮——主炮有专属键位）。
function tryFirePrimary(ctx, salvo){
  const c=_ctx(ctx);
  const ft=c.tryFire||tryFire;
  return ft(c,salvo);
}

function tryFireSecondary(ctx){
  const c=_ctx(ctx);
  const player=c.player||_G('player',null);
  if(!player||!player.weapons) return false;
  const w=player.weapons.secondary;
  if(!w || !w.type || w.type==='none') return false;
  // 序 8 ⑤：自行火炮的交互键 = 主/副武器模式切换（副武器槽本身不击发）
  if(_isSpgVehicle(player)) return _toggleSpgMode(player);
  // 序 8 ④-1：自动塔（rws / agl / sam 与旧键 turret）不响应击发——自主运作，设计例外
  // 惰性取值：浏览器用全局（tank_weapons.js 先于本模块加载，时序安全），Node 用 require 兜底
  let _isAuto=_G('isSecondaryAutoType',null);
  if(!_isAuto && typeof require!=='undefined'){ try{ _isAuto=require('./tank_weapons.js').isSecondaryAutoType; }catch(e){ _isAuto=null; } }
  if(w.type==='turret' || (_isAuto && _isAuto(w.type))) return false;
  // #W-I（2026-10-20）：榴弹炮是**模式载体**——它的射击走主炮（左键/空格），副武器槽本身不发射。
  // #X5（2026-10-20 用户裁定「F = 曲射/直射切换」）：该槽的 F 因此是**模式开关**而非击发
  //   ⇒ 本函数转发 toggleHowitzer（返回切换后的模式布尔值），不发射任何弹。
  //   这是「F=副武器击发」的唯一例外，与 mine_layer（预形态/确认）、missile（激活/取消）
  //   同属开关类 —— 页面层必须走原生 keydown 边沿（docs/specs/combat.md §8.2）。
  if(w.type==='howitzer'){
    // 惰性解析见本文件顶部 _toggleHowitzer（三层：globalThis / require / 内联兜底）
    return _toggleHowitzer(player);
  }
  // 惰性取值：Node 用 require('./tank_weapons.js')，浏览器用全局（tank_weapons.js 先于本模块加载，时序安全）
  let fas=c.fireActiveSecondary||_G('fireActiveSecondary',null);
  if(!fas && typeof require!=='undefined'){ try{ fas=require('./tank_weapons.js').fireActiveSecondary; }catch(e){ fas=null; } }
  if(!fas) return false;
  const mouse=c.mouseWorld||_G('mouseWorld',null);
  const aim=mouse||{x:player.x+Math.cos(player.turretAngle||0)*100,y:player.y+Math.sin(player.turretAngle||0)*100};
  return fas(player,c,aim);
}

// 预测面板纯计算（供 Node 单测与 HTML DOM 胶水共用）
function computeSolution(ctx){
  const c=_ctx(ctx);
  const player=c.player||_G('player',null);
  const nearest=c.nearestEnemyTo||_G('nearestEnemyTo',function(){return null;});
  const gunRoot=c.gunRoot||_G('gunRoot',null);
  const gunTip=c.gunTip||_G('gunTip',null);
  const raycast=c.raycastTank||_G('raycastTank',null);
  const aimPref=c.aimPartPreference||_G('aimPartPreference',null);
  const best=c.bestHitForPref||_G('bestHitForPref',null);
  const getZ=c.getPartZRange||_G('getPartZRange',null);
  const getExp=c.getExposure||_G('getExposure',null);
  const find=c.findCoversOnPath||_G('findCoversOnPath',null);
  const R=_rules(c), T=_tiers(c);
  if(!player||!gunRoot||!gunTip||!raycast) return {blocked:'no-player'};
  const target=nearest(player);
  const rp=gunRoot(player), gp=_tipFn(c, gunTip)(player);
  const ox=gp.x, oy=gp.y, dx=Math.cos(player.turretAngle), dy=Math.sin(player.turretAngle);
  if(find){
    const bc=find(rp.x,rp.y,gp.x,gp.y);
    const solid=bc.find(function(v){ const m=T[v.cover.tier]&&T[v.cover.tier].mode; return m==='solid'||m==='single'; });
    if(solid) return {blocked:'barrel',tier:T[solid.cover.tier]||{label:solid.cover.tier},cover:solid.cover};
  }
  const hits=target?raycast(ox,oy,dx,dy,target):null;
  if(!hits) return {blocked:'no-target',target:target};
  const mouseWorld=c.mouseWorld||_G('mouseWorld',{x:ox+100,y:oy});
  const hitPref=aimPref?aimPref(ox,oy,dx,dy,mouseWorld.x,mouseWorld.y,hits,(R.aim&&R.aim.partProbe)||12):'auto';
  let hit=best?best(hits,0.001,Infinity,hitPref):null;
  if(!hit&&best) hit=best(hits,0.001,Infinity,'auto');
  if(!hit) return {blocked:'no-hit',hits:hits};
  const exposure=(getExp&&getZ)?getExp(rp.x,rp.y,hit.x,hit.y,player,target,getZ(target,hit.part).zMin,getZ(target,hit.part).zMax,hit.t):1;
  const coverInfo={prob:1-exposure,hits:find?find(rp.x,rp.y,hit.x,hit.y):[]};
  const bounce=(typeof BOUNCE_ANGLE!=='undefined'?BOUNCE_ANGLE:(R.ballistics?R.ballistics.bounceAngle:Math.PI*70/180));
  const ARMOR=_G('ARMOR',null);
  const moduleFromHit=c.moduleFromHit||_G('moduleFromHit',function(){return {label:''};});
  const faceLabel=c.faceLabel||_G('faceLabel',function(k){return k;});
  const superLabel=c.superstructureLabel||_G('superstructureLabel',function(){return '';});
  const armorTable=(target.stats&&target.stats.armor)||target.customArmor||ARMOR||{hull:{front:110,side:38,rear:26},turret:{front:140,side:50,rear:24}};
  const thickness=(armorTable[hit.part]&&armorTable[hit.part][hit.faceKey]!==undefined)?armorTable[hit.part][hit.faceKey]:100;
  const mod=moduleFromHit(target,hit);   // P-49：概率余量可为 null → 标签留空
  const modLabel=(mod&&mod.label)||'';
  const cosT=Math.abs(dx*hit.nx+dy*hit.ny), theta=Math.acos(Math.min(1,Math.max(-1,cosT)));
  const getAmmoCfg=c.computeAmmoConfig||_G('computeAmmoConfig',function(s,k){ return (R.ammoTypes&&(R.ammoTypes[k]||R.ammoTypes.ap))||{pen:1,noBounce:false}; });
  const ammoPred=getAmmoCfg(player,player.ammoKey);
  const predPen=player.stats.penetration*(ammoPred.pen||1)+(ammoPred.penAdd||0);   // #A13: add 为乘算后 mm 追加
  // 弹种链 2026-09-13：per-ammo 强制跳弹角（度→rad）回退全局基准
  const bounceAmmoDeg=(ammoPred&&typeof ammoPred.bounceAngle==='number')?ammoPred.bounceAngle:null;
  const bounceUse=(bounceAmmoDeg!==null)?bounceAmmoDeg*Math.PI/180:bounce;
  let willBounce=false;
  if(theta>bounceUse&&!ammoPred.noBounce) willBounce=true;
  const eff=thickness/Math.cos(theta);
  const canPen=!willBounce&&eff<=predPen;
  return {blocked:null,hitPref:hitPref,hit:hit,target:target,partLabel:(hit.part==='turret'?superLabel(target):'车体')+'·'+faceLabel(hit.faceKey)+'('+modLabel+')',theta:theta,thickness:thickness,eff:eff,willBounce:willBounce,canPen:canPen,predPen:predPen,coverInfo:coverInfo,ammoKey:player.ammoKey};
}

function updateSolution(ctx){
  const c=_ctx(ctx);
  const devOpen=c.devOpen!==undefined?c.devOpen:(_G('devOpen',undefined)!==undefined?_G('devOpen',true):true);
  if(devOpen===false) return null;
  const sol=computeSolution(c);
  const hasDoc=typeof document!=='undefined'&&document.getElementById;
  if(!hasDoc) return sol;
  const elPart=document.getElementById('solPart');
  if(!elPart) return sol;
  const elAngle=document.getElementById('solAngle'), elThick=document.getElementById('solThick'), elEff=document.getElementById('solEff'), elResult=document.getElementById('solResult'), elCover=document.getElementById('solCover');
  if(sol.blocked==='barrel'){
    const mark=(Number.isFinite(sol.cover.hp)&&sol.cover.hp>0)?' ⚡可击毁':'';
    elPart.textContent='--'; elAngle.textContent='--'; elThick.textContent='--'; elEff.textContent='--';
    elResult.textContent='炮身被掩体阻挡'; elResult.className='v bad';
    elCover.textContent='100% — '+sol.tier.label+'(炮身贯穿掩体·全挡'+mark+')';
    if(elCover.className!==undefined) elCover.className='v cover';
    return sol;
  }
  if(sol.blocked==='no-target'||sol.blocked==='no-hit'||sol.blocked==='no-player'){
    elPart.textContent='--'; elAngle.textContent='--'; elThick.textContent='--'; elEff.textContent='--';
    elResult.textContent='未瞄准目标'; elResult.className='v';
    elCover.textContent='--'; if(elCover.className!==undefined) elCover.className='v';
    return sol;
  }
  if(sol.blocked) return sol;
  elPart.textContent=sol.partLabel;
  elAngle.textContent=(sol.theta*180/Math.PI).toFixed(1)+'°';
  elThick.textContent=sol.thickness+' mm';
  const T=_tiers(c);
  if(sol.coverInfo.prob>0){
    const detail=sol.coverInfo.hits.map(function(h){
      const t=T[h.cover.tier]||{label:h.cover.tier,mode:'solid'};
      const kind=(t.mode==='pass'||t.mode==='none')?'穿透':(t.mode==='solid'||t.mode==='single')?'全挡':'部分遮挡';
      const mark=(Number.isFinite(h.cover.hp)&&h.cover.hp>0)?' ⚡可击毁':'';
      return t.label+'(己方'+h.distA.toFixed(0)+'px/靶'+h.distB.toFixed(0)+'px·'+kind+mark+')';
    }).join(' × ');
    elCover.textContent=(sol.coverInfo.prob*100).toFixed(0)+'% — '+detail;
    if(elCover.className!==undefined) elCover.className='v cover';
  } else { elCover.textContent='无遮挡'; if(elCover.className!==undefined) elCover.className='v'; }
  if(sol.willBounce){ elEff.textContent='—'; elResult.textContent='必定跳弹(弹离后可能二次命中)'; elResult.className='v bounce'; }
  else { elEff.textContent=sol.eff.toFixed(0)+' mm'; if(!sol.canPen){ elResult.textContent='无法击穿'; elResult.className='v bad'; } else { elResult.textContent='可以击穿'; elResult.className='v ok'; } }
  return sol;
}

// shells 飞行积分的物理/判定部分（半高越掩/护盾吸收守卫/HE破障/烟幕/二次跳弹禁止）
function stepShells(dt, ctx){
  const c=_ctx(ctx);
  const shells=c.shells||_G('shells',null);
  if(!shells||!Array.isArray(shells)) return;
  const impacts=c.impacts||_G('impacts',null), bounceFx=c.bounceFx||_G('bounceFx',null);
  const ents=c.entities||_G('entities',[]);
  const find=c.findCoversOnPath||_G('findCoversOnPath',null);
  const T=_tiers(c), R=_rules(c);
  const raycast=c.raycastTank||_G('raycastTank',null);
  const shellPartHit=c.shellPartHit||_G('shellPartHit',null);
  const getZ=c.getPartZRange||_G('getPartZRange',null);
  // #W17（2026-10-20）：原此处另有 `const getExp=c.getExposure||_G('getExposure',null)`——
  //   本函数体内一次都没调用过（全文件唯一真消费者在 computeSolution），属死绑定，已删除。
  const isHostile=c.isHostile||_G('isHostile',function(){return true;});
  // #J3（2026-09-30）：原 #E1 的 hiddenByVision 命中剔除钩子已随视野距离系统整体退役删除
  // —— 视野系统退役后不存在「看得见却打不中」的剔除源，保留该死钩子只会误导（不留死开关）。
  const coverNormalAt=c.coverNormalAt||_G('coverNormalAt',null);
  const reflect=c.reflectDir||_G('reflectDir',null);
  const resolveHit=c.resolveHit||_G('resolveHit',null);
  const hasShield=c.hasShield||_G('hasShield',function(){return false;});
  const shieldAbsorbs=c.shieldAbsorbs||_G('shieldAbsorbs',function(){return false;});
  const absorbDamage=c.absorbDamage||_G('absorbDamage',function(t,d){return d;});
  const player=c.player||_G('player',null);
  const burst=c.burstExplosion||_G('burstExplosion',function(){});
  const impactFx=c.spawnImpactFx||_G('spawnImpactFx',function(){});
  const dmgText=c.spawnDmgText||_G('spawnDmgText',function(){});
  const play=c.playSound||_G('playSound',function(){});
  const push=c.pushLog||_G('pushLog',function(){});
  const dmgCover=c.damageCover||_G('damageCover',function(){return false;});
  const splashCovers=c.splashCoversAt||_G('splashCoversAt',function(){});
  const spawnSmoke=c.spawnSmoke||_G('spawnSmoke',function(){});
  const spawnSmokeCloud=c.spawnSmokeCloud||_G('spawnSmokeCloud',function(){});
  const spawnTracer=c.spawnTracer||_G('spawnTracer',function(){});
  const applySplash=c.applySplashAt||_G('applySplashAt',null);
  const bounceAngle=c.bounceAngle!==undefined?c.bounceAngle:(_G('BOUNCE_ANGLE',R.ballistics?R.ballistics.bounceAngle:Math.PI*70/180));
  const worldW=c.worldW!==undefined?c.worldW:(c.worldWidth!==undefined?c.worldWidth:(_G('canvas',null)?_G('canvas',null).width:2000));
  const worldH=c.worldH!==undefined?c.worldH:(c.worldHeight!==undefined?c.worldHeight:(_G('canvas',null)?_G('canvas',null).height:2000));
  const rnd=c.random||Math.random;
  shells.forEach(function(s){
    if(s.dead) return;
    if(s.guided){
      // #E5（2026-09-20）制导：
      //   锁定式（mode:'lock'）：追尾 + 比例引导（PN）——横向修正量 ∝ 视线角速度，
      //     目标机动时提前量更足，比纯追尾更贴实战（纯追尾在横向移动目标前会绕圈）。
      //   线导式（mode:'wire'）：飞行方向由**鼠标**持续引导（_secondaryTargetPos 每帧更新）
      //     → 等效「视线角速度 = 0 的比例引导」：导弹始终朝操作者指定的方位收敛。
      let targetA = 0;
      let losRate = 0;
      if(s.mode === 'wire' && s.shooter && s.shooter._secondaryTargetPos){
        targetA = Math.atan2(s.shooter._secondaryTargetPos.y - s.y, s.shooter._secondaryTargetPos.x - s.x);
      } else if(s.target && s.target.hp > 0){
        targetA = Math.atan2(s.target.y - s.y, s.target.x - s.x);
        // 视线角速度（LOS rate）：本帧视线角与上一帧之差 / dt（PN 的输入项）
        if(Number.isFinite(s._lastLosA)){
          let d = targetA - s._lastLosA;
          while(d > Math.PI) d -= 2 * Math.PI;
          while(d < -Math.PI) d += 2 * Math.PI;
          losRate = d / Math.max(1e-3, dt);
        }
        s._lastLosA = targetA;
      } else {
        targetA = Math.atan2(s.dy, s.dx);
      }
      const curA = Math.atan2(s.dy, s.dx);
      let diff = targetA - curA;
      while(diff > Math.PI) diff -= 2 * Math.PI;
      while(diff < -Math.PI) diff += 2 * Math.PI;
      const R = _rules(c);
      const mcfg = (R.missiles && R.missiles[s.mode === 'wire' ? 'wire' : 'lock']) || {};
      const turnRate = (typeof mcfg.turnRate === 'number') ? mcfg.turnRate
                     : (typeof s.turnRate === 'number' ? s.turnRate : 3.5);
      // 比例引导系数 N（1~5，典型 3~4）；横向修正项按 N × 视线角速度 × 弹速 归一
      const N = (typeof mcfg.navConstant === 'number') ? mcfg.navConstant : 3.0;
      const pnTerm = (s.mode === 'wire') ? 0 : N * losRate * Math.max(1e-3, dt);
      const turnStep = turnRate * dt;
      const cmd = diff + pnTerm;
      const nextA = curA + Math.max(-turnStep, Math.min(turnStep, cmd));
      s.dx = Math.cos(nextA);
      s.dy = Math.sin(nextA);
    }
    const step=s.speed*dt, sx=s.x, sy=s.y, nx=sx+s.dx*step, ny=sy+s.dy*step;
    if(spawnTracer) spawnTracer(sx, sy, nx, ny, (s.ammo&&s.ammo.tracer)||'#ffd24a');

    // #7（2026-10-15）：射程限制——超 maxRange 后炮弹消失
    // ⚠️ 这条只服务**直射**弹：曲射弹（isArc）的弹道终点由 `totalDist` 决定，
    //   所有 isArc 弹体（howitzer 主炮曲射 / mortar 副武器）创建时都**不设 maxRange**
    //   （缺省 0 ⇒ 本判据 `s.maxRange > 0` 恒假），故曲射弹天然不受它影响。
    //   下方 isArc 分支另有「未到落点也 return」的兜底，两者互不干扰。
    if(s.maxRange > 0 && (s.dist + step) >= s.maxRange){
      s.dead = true;
      if(impacts) impacts.push({x:nx, y:ny, life:0.3, color:'#8a8f7d'});
      return;
    }

    if(s.isArc){
      if(!(s.totalDist > 0)){
        let tDist = s.range || (s.ammo && s.ammo.range) || 400;
        if(s.targetX !== undefined && s.targetY !== undefined){
          tDist = Math.hypot(s.targetX - s.fx, s.targetY - s.fy);
        }
        s.totalDist = tDist;
        s.targetX = s.fx + s.dx * s.totalDist;
        s.targetY = s.fy + s.dy * s.totalDist;
      }
      s.dist += step;
      s.x = s.fx + s.dx * s.dist;
      s.y = s.fy + s.dy * s.dist;
      if(s.dist >= s.totalDist){
        s.x = s.targetX; s.y = s.targetY;
        const sc = s.splashRadius || 90;
        if(impacts) impacts.push({x:s.x, y:s.y, life:0.4, color:'#ffb454'});
        burst(s.x, s.y, sc/40, Math.round(22*sc/40), Math.round(14*sc/40), Math.round(11*sc/40));
        impactFx(s.x, s.y, Math.atan2(s.dy, s.dx), 'he', 1);
        play('pen');
        // 2026-10-22（用户要求）：移除落点特效里的「轰击」文字——只保留爆炸视觉，不叠字。
        // #W-I（2026-10-19 用户裁定）：榴弹炮落点分支区分**直击/近失**——
        //   「直接命中时，按坦克最薄的装甲值作为命中部位来计算伤害；未直接命中时按距离计算伤害」。
        //   直击判据：落点爆炸半径内有敌对坦克（最近的一辆），且落点在其车体/炮塔 OBB 内。
        //   · 直击：penetration = he 弹穿深，装甲 = 目标**六面最薄**（min over hull/turret ×
        //     front/side/rear，**绕过入射角/跳弹链**——曲射大角度落弹物理上就不适用斜面等效）；
        //     eff ≤ pen → 全伤 + 模块判定照走 resolveHit（保持部位结算一致性）；
        //     eff > pen → 未击穿，按 nonPen 比例给残伤（与直射 BLOCK 一致的口径）。
        //   · 近失：伤害 = s.dmg × max(0, 1 − dist/(splashRadius×1.6))（线性衰减，1.6×半径外零伤），
        //     直接 applyDamage（he 溅射语义，不走装甲）。
        const entList = ents || _G('entities', null);
        if(s.howitzer && Array.isArray(entList) && typeof resolveHit === 'function'){
          const R = _rules(c);
          let bestT=null, bestD=Infinity;
          for(const e of entList){
            if(!e || e.hp === undefined || e.hp <= 0) continue;
            if(s.shooter && e.team === s.shooter.team) continue;
            const d = Math.hypot(e.x - s.x, e.y - s.y);
            if(d < bestD){ bestD = d; bestT = e; }
          }
          if(bestT && bestD <= sc * 0.9){
            // —— 直击分支：六面最薄装甲 ——
            // 2026-10-22（第五批）：内联循环已抽成纯函数 `thinnestArmorThickness(tank, scope)`
            //   （js/tank_geometry.js，雷场爆炸共用）；榴弹炮直击口径 = 'all'（hull+turret 六面）。
            //   经 _G 读取（globalThis），避免裸标识符触发 tsc checkJs 的 TS2304；Node 单测/浏览器
            //   在 tank_geometry.js 加载时均已挂 globalThis。取不到时退回等价内联实现（零行为差，
            //   与 thinnestArmorThickness 同口径：hull+turret 六面最小，无数据 → 0）。
            const thinFn = _G('thinnestArmorThickness', null);
            const minEff = (typeof thinFn === 'function')
              ? thinFn(bestT, 'all')
              : (function(tk){
                  const th = (tk && tk.stats && tk.stats.armor) || (R.defaultArmor || {});
                  let m = Infinity;
                  for(const part of ['hull','turret']){
                    for(const face of ['front','side','rear']){
                      const a = th[part] && th[part][face];
                      if(typeof a === 'number' && isFinite(a) && a < m) m = a;
                    }
                  }
                  return isFinite(m) ? m : 0;
                })(bestT);
            const hitFake = { part:'hull', faceKey:'side', x:s.x, y:s.y, nx:0, ny:0, edgeName:'side' };
            const res = resolveHit(s, bestT, hitFake, false, { forceEffThickness: minEff });
            // resolveHit 内部按 opts.forceEffThickness 结算（见 tank_physics.js 同批改动）；
            // 返回的 text/dmg 走它自己的口径，这里只补落点溅射：
            if(applySplash) applySplash(s.x, s.y, sc, s.dmg * 0.35, bestT, s, entList);
            if(splashCovers) splashCovers(s.x, s.y, sc);
            s.dead = true;
          } else {
            // —— 近失分支：按距离线性衰减 ——
            if(applySplash) applySplash(s.x, s.y, sc, s.dmg, null, s, entList);
            if(splashCovers) splashCovers(s.x, s.y, sc);
            s.dead = true;
          }
        } else {
          if(applySplash) applySplash(s.x, s.y, sc, s.dmg, null, s, ents);
          if(splashCovers) splashCovers(s.x, s.y, sc);
          s.dead = true;
        }
        return;
      }
      // ⚠️ #X6/P1（2026-10-20 用户裁定，本条为**结构性修复**）：曲射弹**未到落点**时也必须
      //   在本块内离场，绝不能落到下方的直射扫掠命中段。
      //   历史（不静默删除，按项目纪律保留）：#W-I 用替换实现本分支时**吞掉了 isArc 块的
      //   闭合行**，导致 `let bestDist=Infinity…` 这一整段直射扫掠代码被错误地包含在
      //   `if(s.isArc)` 之内——表面上花括号"配平"，实际语义反了：曲射弹（本应越顶飞过）
      //   每帧都对沿途坦克做 raycast 并结算命中 ⇒ 途中任意坦克都会把曲射弹"截胡"，
      //   永远到不了落点。当年那句「替换时吞掉了原闭合行」的注释正是这个错误的化石，
      //   后来又被改写成「曲射弹在落点结算后直接 return（不进入直射的扫掠命中段）」——
      //   承诺了正确行为，代码却没做到（注释说假话）。
      //   现行行为（本行就是真话）：`s.dist/s.x/s.y` 已在上面推进完成，此处**无条件**离开
      //   本发弹的这一步 ⇒ 曲射弹只受 totalDist 落点判定驱动，途中不参与任何直射命中结算。
      return;
    }   // end if(s.isArc) —— 曲射弹每帧都在本块内离场：到落点则结算落点爆炸后 return，
        //   未到落点则由上面的兜底 return 跳过直射扫掠段（绝不"截胡"中途坦克）。
    let bestDist=Infinity, bestTank=null, bestHit=null, bestCover=null;
    // 2026-10-22（第五批 §4.9.2(b)）：直线掩体的部位裁剪判定**按整条弹道**算一次并缓存到炮弹上
    //   （以发射点 s.fx/s.fy → 目标为查询段）：若按当前步段查询，炮弹飞过墙之后墙就不在
    //   `findCoversOnPath(sx..nx)` 里了 ⇒ 车体又变得可命中（实测「更近的目标被正常击穿」）。
    //   语义：整段弹道上只要有一道 wall 会裁掉目标车体，该目标的车体本次就不可命中。
    if(!s._wallBlockCache) s._wallBlockCache = {};
    // 本步「车体被直线掩体挡住」的最近候选（决定是否在墙的入口点截停）
    let wallBlockedCover = null;
    // 曲射弹药（武器层 ignoreCover: true，如 mortar 载荷；2026-09-14 HEC 弹种移除）越障直飞——
    // 掩体不参与拦截/曝光判定，弹体沿直线直奔目标，仅在命中坦克时结算（炮管贯穿的 barrel solid
    // 判定在 fireTank 发射阶段已处理，不在此处；开火时无遮挡即正常发射）。
    const ignoreCover = !!(s.ammo && s.ammo.ignoreCover);
    // 2026-10-23（用户裁定）：导弹越障——`s.overflyLow` 为真时，**低矮掩体**（RULES.coverTiers
    //   [tier].missileOverfly === true，如直线掩体/沙袋/树木）不参与拦截与部位裁剪；全高障碍
    //   （建筑/岩石/永久掩体，未标 missileOverfly）仍然挡弹。线导式默认开启，锁定式为 50%
    //   概率（掷骰在发射时完成，见 tank_weapons fireActiveSecondary），攻顶升级则强制开启。
    const overflyLow = !!s.overflyLow;
    // #10（2026-10-19）：受击坦克是否躲在敌方便携掩体背面有效区（决定部位改判炮塔）。
    //   声明必须在命中扫描之前——扫描后的判定与最终结算都要读它。
    let behindCoverOnlyTurret = false;
    for(const e of ents){
      if(!e||e.hp<=0) continue;
      if(!isHostile(s.shooter.team,e.team)) continue;
      // #14（2026-10-19 用户反馈「命中炮塔的跳弹极大概率再次命中车体」）：
      //   炮弹刚从这辆车的炮塔跳开时，不得立刻再命中它的车体。`tank_physics.js` 的
      //   跳弹分支已把它沿反射方向推出安全距离（修法①），此处是修法②——
      //   对该**同一辆车**跳过命中判定（只限这一辆，允许跳弹后打到别的目标）。
      //   注意语义：这**不是**「禁止二次命中」（打穿一辆车再命中旁边队友是合法机制），
      //   而是「不从自己刚跳开的那辆车上连续结算」。
      if(s._bouncedFrom != null && e.id === s._bouncedFrom) continue;
      // #G：轨道炮贯穿——已命中的目标不再重复结算（防同发多杀同一目标）
      if(s.pierceHitIds && s.pierceHitIds.indexOf(e.id) >= 0) continue;
      const hits=raycast?raycast(sx,sy,s.dx,s.dy,e):null;
      // 2026-10-22（第五批 §4.9.2(b)）：直线掩体（shellBlock:'wall'）的部位裁剪——
      //   目标比射手更近（且射手未贴墙）⇒ 车体被挡、只有炮塔可打。
      //   过滤后本步无命中属于常态（弹还没飞到目标），**不得**据此判拦截；
      //   拦截判定统一在下方按「墙的入口距离 vs 已飞距离」处理。
      let effHits = hits;
      if(hits && !ignoreCover && !overflyLow && find){
        let wb = s._wallBlockCache[e.id];
        if(wb === undefined){
          wb = _wallBlockAlong(s, e, s.fx, s.fy, e.x, e.y, find, T);
          s._wallBlockCache[e.id] = wb;
        }
        if(wb && (wb.blockHull || wb.blockTurret)){
          effHits = hits.filter(function(h){
            if(wb.blockHull && h.part === 'hull') return false;
            if(wb.blockTurret && h.part === 'turret') return false;
            return true;
          });
          // 车体被挡且本步没有其他可打部位 → 该发应在**墙的入口点**被截停
          if(!effHits.length && wb.blockHull && e.hp > 0){
            if(!wallBlockedCover || wb.distA < wallBlockedCover.distA) wallBlockedCover = wb;
          }
        }
      }
      const bh=shellPartHit&&effHits?shellPartHit(effHits,step,s.hitPref):null;
      if(bh&&bh.t<bestDist){ bestDist=bh.t; bestTank=e; bestHit=bh; bestCover=null; }
    }
    // 命中被墙挡住 → 炮弹在墙的入口点截停（`distA` 以发射点为基准，与 s.dist 同口径）。
    //   条件：墙在**本步到达之前/本步之内**（s.dist + step >= distA），且比其它命中更近。
    if(wallBlockedCover && s.dist + step >= wallBlockedCover.distA &&
       wallBlockedCover.distA < bestDist){
      bestDist = wallBlockedCover.distA;
      bestCover = { cover: wallBlockedCover.cover, point: wallBlockedCover.point, distA: wallBlockedCover.distA };
      bestTank = null;
      bestHit = null;
    }
    if (bestTank) {
      const depList = (c.deployables || _G('deployables', null));
      if (Array.isArray(depList) && depList.length) {
        const validDist = (R.abilities && R.abilities.deploy_cover && R.abilities.deploy_cover.behindValidDist) || 220;
        for (const dc of depList) {
          if (!dc || !dc.isDeployableCover || dc._dead || !(dc.hp > 0)) continue;
          if (dc.team === (s.shooter && s.shooter.team)) continue;   // 己方掩体不保护敌人
          if (behindCoverOnlyTurretHit(dc, bestTank, validDist)) { behindCoverOnlyTurret = true; break; }
        }
      }
    }
    const covs=find&&!ignoreCover?find(sx,sy,nx,ny):[];
    for(const cov of covs){
      const tier=T[cov.cover.tier]||{mode:'solid'};
      if(s.dead) break;
      // 2026-10-23（用户裁定）：可越障导弹（overflyLow）忽略**低矮掩体**——
      //   RULES.coverTiers[tier].missileOverfly === true（直线掩体/沙袋/树木）。全高障碍
      //  （建筑 building/intact/ruined、岩石 rock、永久掩体 perm_block）仍照常拦截。
      if(overflyLow && (tier.missileOverfly || (cov.cover.tier && (T[cov.cover.tier]||{}).missileOverfly))) continue;
      if(tier.mode==='pass'&&cov.distA<=step&&cov.distA<bestDist){
        if(dmgCover(cov.cover,1,'shell')){ if(impacts) impacts.push({x:cov.point.x,y:cov.point.y,life:0.4,color:'#96764a'}); impactFx(cov.point.x,cov.point.y,Math.atan2(s.dy,s.dx),'block',0.7); play('block'); }
        continue;
      }
      // #E1：确定性拦截唯一入口——solid/single 掩体在入口点截停（'graduated' 分支已删除）。
      if((tier.mode==='solid'||tier.mode==='single')&&cov.distA<=step&&cov.distA<bestDist){
        // #W10-②（2026-10-20）：原此处有一段 `if (cov.cover.tier === 'bridge') { …45° 长轴特判… }`
        //   已删除 —— bridge 的 shellBlock 是 false（RULES.coverTiers.bridge）⇒ 派生 mode='pass'
        //   ⇒ 上方 `tier.mode==='pass'` 分支必然先 continue，本分支对 bridge **单重不可达**，
        //   特判从未生效（保险起见桥面挡弹已由 mode 派生统一决定：桥不挡弹）。
        bestDist=cov.distA; bestCover=cov; bestTank=null; bestHit=null; s._blockedByDeployable=null;
      }
    }
    // #E4（2026-09-20）便携式掩体「单向透明」：部署方阵营的炮弹可穿过（不拦截），
    // 对立方炮弹按确定性实体拦截（在掩体入口点截停）。视觉朝向指示见 battle 绘制层。
    // 判定用部署物实例几何（hullLen×hullWid OBB）与弹道线段求交。
    //
    // #10（2026-10-19 用户裁定）：「单向通过性**仅限掩体后一段有效距离**——即如果掩体后
    //   有效区域内有坦克，则无法命中车体，只能命中炮塔；如果坦克不在掩体后的有效区域内，
    //   则可以命中炮塔或车体」。
    //   ⇒ 两层语义分离：
    //     ① 物理拦截（原逻辑）：对立方炮弹被掩体截停 —— **保持不变**；
    //     ② 部位改判（新增）：若受击坦克位于该掩体**背面有效距离内**，则本次命中不得结算
    //        车体，改判炮塔（"躲在掩体后只露炮塔"）。
    //   `behindCoverTankHit` 由本文件提供（可 Node 测试），阈值唯一口径
    //   `RULES.abilities.deploy_cover.behindValidDist`。
    const depCovers = (c.deployables || _G('deployables', null));
    if(!ignoreCover && !overflyLow && Array.isArray(depCovers) && depCovers.length){
      for(const dc of depCovers){
        if(!dc || !dc.isDeployableCover || dc._dead || dc.hp <= 0) continue;
        if(dc.team === s.shooter.team) continue;         // 己方阵营：单向透明，炮弹穿过
        const seg = _deployablePathHit(dc, sx, sy, nx, ny);
        if(seg !== null && seg <= step && seg < bestDist){ bestDist = seg; bestCover = null; bestTank = null; bestHit = null; s._blockedByDeployable = dc; }
      }
    }
    if(s.dead){ /* 已在掩体入口被截停 */ }
    else if(bestCover){
      s.x=bestCover.point.x; s.y=bestCover.point.y;
      const tier=T[bestCover.cover.tier]||{label:bestCover.cover.tier,mode:bestCover.cover.tier};
      if(tier.mode==='single'){
        // #12（2026-10-15）：沙包（single 模式一次性路障）为软质掩体，不跳弹——直接摧毁
        if(impacts) impacts.push({x:s.x,y:s.y,life:0.4,color:'#ffb454'}); impactFx(s.x,s.y,Math.atan2(s.dx,s.dy),'block',0.8); play('block'); dmgCover(bestCover.cover,1,'shell'); s.dead=true;
      } else {
        if(impacts) impacts.push({x:s.x,y:s.y,life:0.4,color:'#ffb454'});
        impactFx(s.x,s.y,Math.atan2(s.dx,s.dy),'block',0.8); play('block');
        if(Number.isFinite(bestCover.cover.hp)){
          // 2026-11-19（M3-J 校准，§4.217）：**守点是任务目标，不是可磨损的掩体**。
          //   实测（KIND=defend SEED=20261119）：敌方对守点开火仅 15~22 发，守点耐久却掉了 60
          //   ——差额全部来自玩家自己。原因就是这个分支：玩家守在守点旁（探针 stopNear=90px）
          //   朝敌人开火，炮弹被守点（tier building ⇒ solid）截停后仍扣 1 点耐久 ⇒
          //   **玩家在打自己要保护的目标**，且「守点被毁 = 任务失败」的把关变成随机惩罚。
          //   口径：守点判定仍是实体（照常挡弹，玩家不能穿它打人），但**只有敌方火力能磨损它**；
          //   同阵营炮弹被挡下但记 0 伤害。`guardTarget` 是运行期打的标记（tank_battle.html
          //   spawnGuardTarget），不带该标记的普通楼房/掩体行为逐字节不变。
          const friendlyOnObjective = !!(bestCover.cover.guardTarget && s.shooter && s.shooter.team !== 'enemy');
          if(friendlyOnObjective){
            push('被'+tier.label+'挡住 — 守点目标不可由我方火力磨损','COVER');
          } else if(!dmgCover(bestCover.cover,1,'shell')){
            push('被'+tier.label+'挡住 — 掩体受损（剩余耐久 '+bestCover.cover.hp+'）','COVER');
          }
        } else push('被'+tier.label+'挡住 — 炮弹被掩体截停','COVER');
        s.dead=true;
      }
    } else if(s._blockedByDeployable){
      // #E4：敌方炮弹被部署掩体挡下（单向透明：部署方可穿过，对立方被挡）
      const dc = s._blockedByDeployable;
      s.dead = true;
      if(impacts) impacts.push({ x: s.x, y: s.y, life: 0.4, color: '#7ed957' });
      impactFx(s.x, s.y, Math.atan2(s.dy, s.dx), 'block', 0.8);
      play('block');
      push('被战术掩体挡下（单向透明：我方炮弹可穿过）', 'COVER');
      if(Number.isFinite(dc.hp)){ dc.hp = Math.max(0, dc.hp - 1); if(dc.hp <= 0) dc._dead = true; }
    } else if(bestTank){
      const hitT=bestHit, hitTank=bestTank, hx=hitT.x, hy=hitT.y;
      // #10（2026-10-19 用户裁定）：若受击坦克处在**某座敌方便携掩体的背面有效距离内**，
      //   则「无法命中车体，只能命中炮塔」——把车体命中改判为炮塔。
      //   注意：这**不是**拦截（拦截在上方 _blockedByDeployable 分支，已把它打成 dead），
      //   而是命中**部位**的改判。有效区判定见 behindCoverOnlyTurretHit。
      let effHit = hitT;
      if(behindCoverOnlyTurret){
        effHit = Object.assign({}, hitT, { part: 'turret' });
      }
      // #E1：曝光/概率拦截链整体删除——命中坦克即结算（掩体拦截只发生在 bestCover 分支）。
      s.x=hx; s.y=hy;
      {
        let shieldBlocked=false;
        if(hitTank===player&&hasShield(player)&&shieldAbsorbs(player,s)){
          const bleed=absorbDamage(player,s.dmg);
          if(bleed<=0){ impactFx(hx,hy,Math.atan2(s.dy,s.dx),'block',0.9); play('block'); s.dead=true; s.absorbed=true; shieldBlocked=true; }
          else s.dmg=bleed;
          if(!hasShield(player)){ burst(player.x,player.y,0.5,6,4,6); impactFx(player.x,player.y,player.turretAngle,'block',1); play('block'); push('护盾破裂 — 吸收池耗尽','CRIT'); }
        }
        if(!shieldBlocked){
          const hpBefore=hitTank.hp;   // #A6：飘字溢出截断基准（击杀前剩余血量）
          // 2026-10-23（用户裁定）：攻顶引信（卡牌升级授予）——导弹飞到目标顶部引爆：
          //   「伤害基准按 60% 计算、穿甲判定按坦克最薄的装甲值计算」。
          //   实现：伤害 ×topAttack.dmgScale；命中外形改用目标六面最薄装甲（forceEffThickness），
          //   并关闭跳弹（allowBounce=false，顶部落弹无斜跳语义）。参数口径 RULES.missiles.topAttack。
          let res;
          if(s.topAttack && resolveHit){
            const taCfg=(R.missiles&&R.missiles.topAttack)||{};
            const scale=(typeof taCfg.dmgScale==='number')?taCfg.dmgScale:0.6;
            const thinFn=_G('thinnestArmorThickness',null);
            const minEff=(typeof thinFn==='function')?thinFn(hitTank,'all'):0;
            const topShell=Object.assign({},s,{ dmg:Math.max(0,(s.dmg||0)*scale) });
            const topHit={ part:'turret', faceKey:'rear', x:hx, y:hy, nx:0, ny:0, edgeName:'rear' };
            res=resolveHit(topShell,hitTank,topHit,false,(taCfg.useThinnestArmor!==false)?{ forceEffThickness:minEff }:{});
          } else {
            res=resolveHit?resolveHit(s,hitTank,effHit,s.canBounce):{outcome:'PEN',dmg:0,splash:null,text:'',cls:'PEN',bouncePoint:{x:hx,y:hy},bounceAngle:0};
          }
          s._didHit = true;  // #S2：标记已命中（近失弹检测排除）
          if(res.outcome==='BOUNCE'){ s.fx=res.bouncePoint.x; s.fy=res.bouncePoint.y; if(bounceFx) bounceFx.push({x:res.bouncePoint.x,y:res.bouncePoint.y,life:0.5,angle:res.bounceAngle}); impactFx(res.bouncePoint.x,res.bouncePoint.y,res.bounceAngle,'bounce',1); dmgText(res.bouncePoint.x,res.bouncePoint.y-10,'跳弹','bounce'); push(res.text,res.cls); play('bounce'); }
          else { const isHe=s.ammoKey==='he', o=res.outcome==='PEN'?(isHe?'he':'pen'):'block'; if(impacts) impacts.push({x:hx,y:hy,life:0.4,color:isHe?'#ffb454':(res.outcome==='PEN'?'#ff6c5c':'#7a8065')}); impactFx(hx,hy,Math.atan2(s.dy,s.dx),o,1); if(res.splash){ const sc=res.splash.radius/40; burst(hx,hy,sc,Math.round(22*sc),Math.round(14*sc),Math.round(11*sc)); }
            if(res.outcome==='PEN'){
              // #A6 飘字：溢出截断（≤击杀前剩余血量）+ 部位颜色分类（弹药架红/成员与其他模块黄/普通白）
              const shown=Math.min(res.dmg||0, Math.ceil(hpBefore));
              const kind = res.modKey==='ammo' ? 'ammoRack' : (res.modKey ? 'module' : (isHe?'he':'plain'));
              // #U13（2026-10-16）：Boss 掉血数字加大（用户要求），倍率取 RULES.hud.bossDmgTextScale
              dmgText(hx,hy-14,shown,kind,_bossTextScale(hitTank));
            }
            else if(res.dmg>0) dmgText(hx,hy-14,Math.min(res.dmg,Math.ceil(hpBefore)),'he',_bossTextScale(hitTank));
            else dmgText(hx,hy-14,'未击穿','block',_bossTextScale(hitTank));
            push(res.text,res.cls); play(isHe?'pen':o);
            // #G（2026-09-21）：轨道炮「超高速贯穿」——击穿（PEN）后弹体不消失：伤害按
            // pierceDmgMul 衰减、记录已命中目标、从命中点继续直线飞行（pierceLeft 归零或
            // 未击穿/跳弹时仍按旧口径销毁）。物理语义：超高速动能弹穿透轻掩体/薄甲后仍具杀伤。
            if(s.pierceLeft > 0 && res.outcome === 'PEN'){
              s.pierceLeft--;
              s.dmg = s.dmg * s.pierceDmgMul;
              s.pierceHitIds.push(hitTank.id);
              s.fx = hx; s.fy = hy;
              s.dist += step;
            } else {
              s.dead = true;
            }
          }
        }
      }
    } else if(!bestTank && !bestCover && s.ammo && s.ammo.proximity && R.proximityFuze && R.proximityFuze.enabled){
      // 弹种链 2026-09-13：近炸空爆引信（proximity_he）
      // 基准（用户裁定）：炮弹飞行路线不命中目标时，计算与最近敌目标的「接近率」
      // （径向相对速度 = (目标速度 − 弹速)·单位径向向量；简化：弹直线飞行，目标径向
      // 距离变化率 dot = −(弹速) + 目标速度径向分量。dot>0 = 距离开始拉大 = 接近率变负）。
      // dot>0 且已进入引信激活距离内 → 立即空爆：在弹当前位置按 splashRadius 溅射。
      // #A27（2026-09-15 修复）：近炸分支未爆帧也必须按步进推进弹体位置/距离——
      // 之前只在空爆时写 s.x=nx（炮弹悬停原地不飞行、dist 不增长、射程/出界判定失效）。
      s.x=nx; s.y=ny; s.dist+=step;
      const maxD=(R.ballistics&&R.ballistics.shellMaxDist)||1800;
      if(s.dist>=maxD) s.dead=true;
      else if(nx<-60||nx>worldW+60||ny<-60||ny>worldH+60) s.dead=true;
      const fuze=R.proximityFuze;
      const maxT=fuze&&fuze.maxTravel!==undefined?fuze.maxTravel:1400;
      if(!s.dead && s.dist<maxT){
        let nearE=null, nearD=Infinity;
        for(const e of ents){
          if(!e||e.hp<=0) continue;
          if(!isHostile(s.shooter.team,e.team)) continue;
          const d=Math.hypot(e.x-s.x,e.y-s.y);
          if(d<nearD){ nearD=d; nearE=e; }
        }
        if(nearE){
          const minD=fuze&&fuze.minDist!==undefined?fuze.minDist:40;
          // 接近率：目标相对弹的径向距离变化率（>0 → 正在接近；≤0 → 开始远离 → 接近率变负 → 爆）
          const relVx=(nearE.vx||0)-s.dx*s.speed, relVy=(nearE.vy||0)-s.dy*s.speed;
          const rx=(nearE.x-s.x)/Math.max(1,nearD), ry=(nearE.y-s.y)/Math.max(1,nearD);
          const closingRate=-(relVx*rx+relVy*ry);   // >0 = 接近中；≤0 = 开始远离
          if(nearD>minD && closingRate<=0 && s._fuzeArmed){
            // 空爆：applySplashAt 对溅射半径内实体施加衰减伤害（无敌/已毁免疫；exclude=null 全体结算）
            const sc=(s.ammo&&s.ammo.splashRadius)||90;
            if(impacts) impacts.push({x:s.x,y:s.y,life:0.4,color:'#ffd0b0'});
            burst(s.x,s.y,sc/40,Math.round(22*sc/40),Math.round(14*sc/40),Math.round(11*sc/40));
            impactFx(s.x,s.y,Math.atan2(s.dy,s.dx),'he',1);
            play('pen');
            let dealt=0;
            if(typeof applySplash==='function'){
              const hits=applySplash(s.x,s.y,sc,s.dmg,null,s,ents);   // 2026-09-15：弹出坦克实际受到伤害，替代“空爆”字样
              if(Array.isArray(hits)){
                const near=hits.find(function(h){return h.entity===nearE;});
                const chosen = (near && near.dmg>0) ? near : hits.reduce(function(a,b){return b.dmg>a.dmg?b:a;});
                if(chosen) dealt=chosen.dmg;
              }
            }
            if(dealt>0) dmgText(s.x,s.y-14,Math.round(dealt),'he');
            if(s.shooter.team==='player') push('近炸引信触发 — 空爆溅射','HE');
            s.dead=true;
          } else if(closingRate>0 && nearD<=(fuze&&fuze.armRadius!==undefined?fuze.armRadius:120)){ s._fuzeArmed=true; }   // 进入引信武装半径（RULES.proximityFuze.armRadius，缺省 120）内且正在接近 → 武装
        }
      }
    } else { s.x=nx; s.y=ny; s.dist+=step; const maxD=(R.ballistics&&R.ballistics.shellMaxDist)||1800; if(s.dist>=maxD) s.dead=true; else if(nx<-60||nx>worldW+60||ny<-60||ny>worldH+60) s.dead=true; }
  });
  const breachR=(R.breach&&R.breach.heSplashRadius)||24;
  // 弹种链：HE 家族（he/hesh/proximity_he/blast_he）销毁瞬间均破障溅射
  const heFamily=function(k){ const a=k&&R.ammoTypes&&R.ammoTypes[k]; return !!(a&&(a.splashRadius>0||a.nonPenRatio>0)); };
  shells.forEach(function(s){ if(s.dead&&!s.absorbed&&heFamily(s.ammoKey)) splashCovers(s.x,s.y,breachR); });
}

if(typeof module!=='undefined'&&module.exports){
  module.exports={fireTank:fireTank,tryFire:tryFire,tryFirePrimary:tryFirePrimary,tryFireSecondary:tryFireSecondary,computeSolution:computeSolution,updateSolution:updateSolution,stepShells:stepShells,primaryWeaponSpec:primaryWeaponSpec,firePrimaryShell:firePrimaryShell,updatePrimaryHeat:updatePrimaryHeat,fireDoubleBarrel:fireDoubleBarrel,updatePrimaryBarrels:updatePrimaryBarrels,ensureClipState:ensureClipState,updatePrimaryClip:updatePrimaryClip,fireClipWeapon:fireClipWeapon,clipMagReloadSeconds:clipMagReloadSeconds,reloadClipWeapon:reloadClipWeapon,
  // #10（2026-10-19）：便携掩体"后方有效区"判定（纯函数，供测试与页面共用）
  behindCoverOnlyTurretHit:behindCoverOnlyTurretHit,
  // #W-I（2026-10-20）：榴弹炮急速射队列驱动（battle 主循环调用）
  updateHowitzerBurst:updateHowitzerBurst,
  // 2026-10-22（第五批 B2-9）：标准主炮砰砰炮追发队列驱动（battle 主循环调用）
  updatePrimaryFollowup:updatePrimaryFollowup,
  // 2026-10-22（第五批 §4.9.2(b)）：直线掩体部位裁剪的弹道侧入口（供测试直接驱动）
  _wallBlockAlong:_wallBlockAlong,
  // 2026-10-26（用户反馈）：开火音效键选择（Boss 电磁炮 → bossRailFire，玩家 → firerail，其余 → fire）
  _fireSoundKeyFor:_fireSoundKeyFor};
}
