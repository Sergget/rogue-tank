'use strict';

// tank_radar.js — 反炮兵雷达纯逻辑（序 8 ④-4，2026-12-25，§4.230）。
// 无 DOM / Canvas 依赖，Node 可测。浏览器端以全局脚本加载，Node 端经 module.exports 引用。
// 绘制不在本模块：屏幕边缘扇面 / 暴露徽标在 js/tank_battledraw.js，小地图扇区在 js/tank_minimap.js。
//
// 两侧机制（设计定稿：docs/specs/combat/weapon-binding.md「反炮兵雷达」）：
//   · 玩家侧（被动卡「反炮兵雷达」）：敌方 G 类自行火炮（运行时 tankClass === 'spg'）开火后，
//     在窗口内给出**来袭方位**——只给方向，不给坐标与距离（radarThreats 的返回值里没有位置字段）。
//   · 敌方侧（G 类固有）：玩家/友军曲射（isHowitzerMode）在滚窗内累计射击达 detectSeconds
//     ⇒ 炮位对敌暴露 cbxExposureSeconds；持续射击顺延刷新，停火走完窗口后累计清零、
//     暴露计时独立走完。暴露期间敌方 AI 对该单位的接战判定忽略隐蔽与视线遮断（消费方 js/tank_ai.js）。
//
// 时钟口径：全部读模拟时钟 simNow()（毫秒），与 tank_fire.js 的 lastFireAt、tank_ai.js 的
//   lastNoiseT 同源；时间戳哨兵一律用 null / typeof 判「未记录」，禁止 `|| 0`（AGENTS.md §3.1.1）。
// 状态字段（挂在实体上，随实体生死）：
//   _radarLastShotAt    敌方 G 类最近一次击发时刻（毫秒）——玩家侧方位来源
//   _radarShots         玩家/友军曲射击发时刻数组（毫秒，滚窗内）
//   _radarExposedUntil  炮位暴露到期时刻（毫秒）

// 被动键名（与 js/tank_cards.js 的 RADAR_PASSIVE_KEYS 同源；本模块按效果消费，不另立清单）：
//   cb_radar（基础卡）/ cb_radar_window（窗口延长，秒）/ cb_radar_sector（扇区收窄，度）/
//   cb_radar_sources（多源测向，追加炮位数）

function radarConfig() {
  return (typeof RULES !== 'undefined' && RULES.radar) ? RULES.radar : {};
}

// 总开关：只有显式 true 才生效（缺省 / false = 与改动前逐位一致）
function radarEnabled() {
  return radarConfig().enabled === true;
}

function _radarNum(v, fallback) {
  return (typeof v === 'number' && Number.isFinite(v)) ? v : fallback;
}

function _radarNow(now) {
  if (typeof now === 'number' && Number.isFinite(now)) return now;
  if (typeof simNow === 'function') return simNow();
  return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
}

// 敌方 G 类判据：运行时类别 spg（⑤ 的字母分级落地时映射到它，本判据不动）
function isRadarSpg(t) {
  return !!(t && t.tankClass === 'spg');
}

// 玩家/友军自行火炮判据：正在曲射模式（单一定义在 js/tank_weapons.js isHowitzerMode；
// 本处惰性解析：浏览器全局 / Node require / 内联等价兜底，与 tank_fire.js 同款）
function isRadarBattery(t) {
  if (!t || t.team === 'enemy') return false;
  if (typeof isHowitzerMode === 'function') return !!isHowitzerMode(t);
  if (typeof require !== 'undefined') {
    try {
      const w = require('./tank_weapons.js');
      if (w && typeof w.isHowitzerMode === 'function') return !!w.isHowitzerMode(t);
    } catch (e) { /* 纯逻辑测试环境 */ }
  }
  // 序 8 ⑤：主武器类型 howitzer（自行火炮）恒为曲射
  if (t.weapons && t.weapons.primary && t.weapons.primary.type === 'howitzer') return true;
  return !!(t.weapons && t.weapons.secondary && t.weapons.secondary.type === 'howitzer')
    && t._howitzerOn !== false;
}

/**
 * 记录一次主炮击发（由 js/tank_fire.js fireTank 在**击发成功后**调用一次）。
 * 敌方 G 类 → 记为玩家侧方位来源；玩家/友军曲射 → 计入滚窗累计，达阈值即暴露并顺延刷新。
 * 边界：直射主炮、空中支援（callStrike）、副武器都不经本函数，天然不算射击。
 * @param {any} shooter 射手实体
 * @param {number} [now] 模拟时钟毫秒（缺省读 simNow()）
 * @returns {string} 'source' | 'exposed' | 'accumulating' | 'ignored'
 */
function radarRecordShot(shooter, now) {
  if (!radarEnabled() || !shooter || !(shooter.hp > 0)) return 'ignored';
  const t = _radarNow(now);
  if (shooter.team === 'enemy') {
    if (!isRadarSpg(shooter)) return 'ignored';
    shooter._radarLastShotAt = t;
    return 'source';
  }
  if (!isRadarBattery(shooter)) return 'ignored';
  const cfg = radarConfig();
  const windowMs = _radarNum(cfg.windowSeconds, 6) * 1000;
  const prev = Array.isArray(shooter._radarShots) ? shooter._radarShots : [];
  // 滚窗累计制：剔除窗口外的旧击发（停火走完窗口即清零）；时钟倒退时旧记录一并剔除
  const kept = prev.filter(at => typeof at === 'number' && at <= t && (t - at) <= windowMs);
  kept.push(t);
  shooter._radarShots = kept;
  const acc = kept.length * _radarNum(cfg.shotWeightSeconds, 1);
  if (acc + 1e-9 < _radarNum(cfg.detectSeconds, 2)) return 'accumulating';
  shooter._radarExposedUntil = t + _radarNum(cfg.cbxExposureSeconds, 8) * 1000;
  return 'exposed';
}

/**
 * 某单位炮位暴露的剩余秒数（0 = 未暴露 / 已解除 / 总开关关闭）。
 * @param {any} t 单位实体
 * @param {number} [now] 模拟时钟毫秒（缺省读 simNow()）
 * @returns {number}
 */
function radarExposureRemain(t, now) {
  if (!radarEnabled() || !t || typeof t._radarExposedUntil !== 'number') return 0;
  const remain = (t._radarExposedUntil - _radarNow(now)) / 1000;
  return remain > 0 ? remain : 0;
}

function radarBatteryExposed(t, now) {
  return radarExposureRemain(t, now) > 0;
}

/**
 * 玩家侧雷达读数（由玩家 cardEffects 聚合；未持基础卡 ⇒ active=false）。
 * @param {any} player 玩家实体
 * @returns {{active:boolean, windowSeconds:number, sectorDeg:number, maxSources:number}}
 */
function radarPlayerStats(player) {
  const P = radarConfig().player || {};
  const out = {
    active: false,
    windowSeconds: _radarNum(P.windowSeconds, 6),
    sectorDeg: _radarNum(P.sectorDeg, 30),
    maxSources: _radarNum(P.maxSources, 1)
  };
  const effs = (player && Array.isArray(player.cardEffects)) ? player.cardEffects : [];
  let hasBase = false;
  let windowAdd = 0;
  let sectorNarrow = 0;
  let sourceAdd = 0;
  for (const ef of effs) {
    if (!ef || ef.type !== 'passive') continue;
    const v = _radarNum(ef.value, 0);
    if (ef.key === 'cb_radar') hasBase = true;
    else if (ef.key === 'cb_radar_window') windowAdd += v;
    else if (ef.key === 'cb_radar_sector') sectorNarrow += v;
    else if (ef.key === 'cb_radar_sources') sourceAdd += v;
  }
  out.active = radarEnabled() && hasBase;
  if (!out.active) return out;
  out.windowSeconds += windowAdd;
  out.sectorDeg = Math.max(_radarNum(P.sectorMinDeg, 10), out.sectorDeg - sectorNarrow);
  out.maxSources = Math.max(1, Math.floor(out.maxSources + sourceAdd));
  return out;
}

/**
 * 玩家侧来袭方位列表（屏幕边缘扇面 / 小地图扇区的唯一数据源）。
 * **只给方向不给坐标**：每项只有 angle / sectorDeg / remain，不含位置、距离或射手引用。
 * @param {any} player 玩家实体
 * @param {any[]} enemies 敌方实体列表
 * @param {number} [now] 模拟时钟毫秒（缺省读 simNow()）
 * @returns {Array<{angle:number, sectorDeg:number, remain:number}>} 按剩余窗口降序，最多 maxSources 项
 */
function radarThreats(player, enemies, now) {
  const st = radarPlayerStats(player);
  if (!st.active || !player) return [];
  const t = _radarNow(now);
  const out = [];
  for (const e of (Array.isArray(enemies) ? enemies : [])) {
    if (!e || e.team !== 'enemy' || !(e.hp > 0) || !isRadarSpg(e)) continue;
    const at = e._radarLastShotAt;
    if (typeof at !== 'number') continue;                 // 从未记录（null / 缺省）
    const age = (t - at) / 1000;
    if (age < 0 || age > st.windowSeconds) continue;
    out.push({
      angle: Math.atan2(e.y - player.y, e.x - player.x),
      sectorDeg: st.sectorDeg,
      remain: st.windowSeconds - age
    });
  }
  out.sort((a, b) => b.remain - a.remain);
  return out.slice(0, st.maxSources);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    radarConfig,
    radarEnabled,
    isRadarSpg,
    isRadarBattery,
    radarRecordShot,
    radarExposureRemain,
    radarBatteryExposed,
    radarPlayerStats,
    radarThreats
  };
}
