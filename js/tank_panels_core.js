'use strict';

// ============================================================================
// tank_panels_core.js — P-15/P-46/#A24 panel layer 1/4：PURE CORE
//
// 纯逻辑层：零 DOM、零页面状态。所有函数只做「读坦克 / 算视图模型 / 对注入状态施加
// 副作用」，DOM 与键位绑定由 tank_panels_dom.js（层 2）与各页面控制器（层 3）承担。
//
// #A24 分层（验收方向）：
//   层 1 纯核心  = 本文件（enemyLevelMults / buildTankDataVM / heldCardsVM / spawnEnemyAt /
//                  applyCardToTank / clearCardsFromTank / 卡牌事务 receipt+rollback / parameterClamp）
//   层 2 DOM 适配 = tank_panels_dom.js（makeLogSink / createLogPanel / createDevPanelController）
//   层 3 面板控制器 = 各页面（注入元素与状态，调用本层）
//   门面       = tank_panels.js（re-export，保持既有消费方与 test-panels.js 契约不变）
//
// 依赖注入：global-first + require-fallback 的 `_dep()`（tank_abilities.js 同款惯例）。
// 加载顺序：tank_rules..tank_cards 之后、本文件、tank_panels_dom.js、tank_panels.js、页面内联脚本。
// 双端：浏览器 = 全局脚本（顶层声明即全局）；Node = require()（测试自行设置所需全局）。
// ============================================================================

// --- lazy dependency resolver: global-first, require-fallback (tank_abilities style) ---
function _dep(name){
  if (typeof globalThis !== 'undefined' && typeof globalThis[name] !== 'undefined') return globalThis[name];
  if (typeof window !== 'undefined' && typeof window[name] !== 'undefined') return window[name];
  if (typeof module !== 'undefined' && module.exports){
    var map = {
      spawnTank:'./tank_entity.js', resetEntity:'./tank_entity.js',
      livingEnemiesOf:'./tank_entity.js', nearestEnemyTo:'./tank_entity.js',
      applyCardEffects:'./tank_cards.js', cardStackCount:'./tank_cards.js',
      computeAmmoConfig:'./tank_cards.js',
      refreshStats:'./tank_model.js', addModifier:'./tank_model.js',
      removeModifierBySource:'./tank_model.js', removeModifiersByScope:'./tank_model.js',
      applyEnemyAppearanceAndStats:'./tank_model.js', moduleLabel:'./tank_model.js',
      tankKmh:'./tank_model.js', deriveTankClass:'./tank_model.js',
      tryActivateAbility:'./tank_abilities.js', hasAbility:'./tank_abilities.js',
      updateAbilityCd:'./tank_abilities.js', updateAbilityCds:'./tank_abilities.js',
      triggerDistForDifficulty:'./tank_map.js', alertEntity:'./tank_ai.js',
      spawnDrone:'./tank_drone.js', updateDrones:'./tank_drone.js',
      clearDrones:'./tank_drone.js',
      applyTankConfig:'./tank_model.js'
    };
    var m = map[name];
    if (m) { try { var mod = require(m); if (mod && typeof mod[name] === 'function') return mod[name]; } catch(e){} }
  }
  return undefined;
}

// ============================================================================
// Card apply / clear / transaction (shared by battle dev panel card picker and bench card panel)
// ============================================================================

// Apply a card to a tank via the canonical applyCardEffects pipeline, then
// refreshStats so modifier cards take effect immediately.
function applyCardToTank(tank, card){
  var apply = _dep('applyCardEffects');
  var refresh = _dep('refreshStats');
  if (!apply || !card) return [];
  var applied = apply(tank, card);
  if (typeof refresh === 'function') refresh(tank);
  return applied;
}

// #A24：卡牌事务快照——记录一次 Apply 前的全部可副作用面（modifiers/cardEffects/
// weapons/ammo/drones/apply-count），供 Cancel/Rollback 精确回退。
function snapshotCardTx(tank, card){
  if (!tank) return null;
  var drones = (_dep('drones') || (typeof drones !== 'undefined' ? drones : null));
  return {
    cardId: card ? card.id : null,
    modCount: Array.isArray(tank.modifiers) ? tank.modifiers.length : 0,
    effectCount: Array.isArray(tank.cardEffects) ? tank.cardEffects.length : 0,
    weapons: tank.weapons ? JSON.parse(JSON.stringify(tank.weapons)) : null,
    ammoLoadout: Array.isArray(tank.ammoLoadout) ? tank.ammoLoadout.slice() : null,
    unlockedAmmo: Array.isArray(tank.unlockedAmmo) ? tank.unlockedAmmo.slice() : null,
    applyCount: (tank._cardApplyCount && card) ? (tank._cardApplyCount[card.id] || 0) : 0,
    droneCount: Array.isArray(drones) ? drones.length : 0
  };
}

// #A24：Apply（返回 receipt 快照，供 rollback 使用）
function applyCardTx(tank, card, ctx){
  if (!tank || !card) return { ok: false, applied: [], receipt: null };
  var receipt = snapshotCardTx(tank, card);
  var applied = applyCardToTank(tank, card);
  return { ok: true, applied: applied, receipt: receipt };
}

// #A24：Rollback——按 receipt 精确撤销一次 Apply 的全部副作用面：
//   modifiers（本次新增的 card:<id> 修饰器，按数量从尾部移除）、cardEffects（截断到快照长度）、
//   weapons（还原）、ammoLoadout / unlockedAmmo（还原）、_cardApplyCount（还原）。drones 由调用方
//   按 clearDrones/来源清理（本层不强耦合无人机模块内部结构）。
function rollbackCardTx(tank, receipt){
  var removed = { mods: 0, effects: 0, weapons: false, ammo: false, drones: 0 };
  if (!tank || !receipt) return removed;
  var refresh = _dep('refreshStats');

  if (Array.isArray(tank.modifiers)){
    while (tank.modifiers.length > receipt.modCount){
      tank.modifiers.pop(); removed.mods++;
    }
  }
  if (Array.isArray(tank.cardEffects)){
    if (tank.cardEffects.length > receipt.effectCount){
      removed.effects = tank.cardEffects.length - receipt.effectCount;
      tank.cardEffects.length = receipt.effectCount;
    }
  }
  if (receipt.weapons !== null && receipt.weapons !== undefined){
    tank.weapons = JSON.parse(JSON.stringify(receipt.weapons));
    removed.weapons = true;
  }
  if (receipt.ammoLoadout !== null && receipt.ammoLoadout !== undefined){
    tank.ammoLoadout = receipt.ammoLoadout.slice(); removed.ammo = true;
  }
  if (receipt.unlockedAmmo !== null && receipt.unlockedAmmo !== undefined){
    tank.unlockedAmmo = receipt.unlockedAmmo.slice();
  }
  if (receipt.cardId && tank._cardApplyCount){
    if (receipt.applyCount > 0) tank._cardApplyCount[receipt.cardId] = receipt.applyCount;
    else delete tank._cardApplyCount[receipt.cardId];
  }
  if (typeof refresh === 'function') refresh(tank);
  return removed;
}

/**
 * 清空坦克身上全部卡牌效果：card:* 修饰器、cardEffects、施加日志 / 计数、卡牌部署的无人机，
 * 并回退卡牌造成的 weapons / ammo 副作用（#A24；Bench「清除全部」与开发者面板「清除全部 / −1 回滚」共用）。
 * 武器还原目标 = 车型基线快照 `tank._baseWeapons`（§4.232；无快照时退回 standard / none），派生缓存一并失效。
 * @param {any} tank 目标坦克实体；无坦克时安全返回全 0
 * @returns {{removedMods:number, removedEffects:number}} 移除的 card:* 修饰器条数与 cardEffects 条数（既有契约）
 */
function clearCardsFromTank(tank){
  var removed = 0;
  var removedEffects = 0;
  if (tank){
    if (Array.isArray(tank.modifiers)){
      for (var i = tank.modifiers.length - 1; i >= 0; i--){
        var m = tank.modifiers[i];
        if (m && typeof m.source === 'string' && m.source.indexOf('card:') === 0){
          tank.modifiers.splice(i, 1); removed++;
        }
      }
    }
    removedEffects = Array.isArray(tank.cardEffects) ? tank.cardEffects.length : 0;
    // #A24：卡牌武器安装/升级 → 还原为初始 weapons，弹种链 → 清空解锁标记。
    // 序 8 ⑤（2026-12-26 §4.232）：车型 JSON 带 weapons 后「初始 weapons」= 摄入时的基线快照
    //   `tank._baseWeapons`（applyTankConfig 写入），不再是写死的 standard/none —— 否则开发者面板
    //   「清除全部 / −1 回滚」会把 2S19 / BMP-2 这类车型的固化主/副武器抹掉。无快照的旧实体 / 测试桩
    //   退回 standard/none。
    if (tank.weapons && removedEffects > 0){
      const baseW = tank._baseWeapons;
      if (baseW && baseW.primary && baseW.secondary){
        tank.weapons = JSON.parse(JSON.stringify(baseW));
      } else {
        var w = tank.weapons;
        var pType = (w.primary && w.primary.type) || 'standard';
        var sType = (w.secondary && w.secondary.type) || 'none';
        if (pType !== 'standard' || sType !== 'none'){
          w.primary = { type: 'standard', stats: {} };
          w.secondary = { type: 'none', stats: {} };
        }
      }
      // 派生缓存随武器还原一并失效（与 applyCardEffects 换装分支同口径）
      tank._dbState = null;
      tank._clipState = null;
      if (typeof tank.secondaryReloadT === 'number') tank.secondaryReloadT = 0;
      tank._missileLock = null;
      tank._missileActivated = false;
      tank._missileHintT = 0;
      tank._missileHintShown = false;
    }
    // #G（2026-09-21）：弹种升级卡是**原地替换** loadout 槽位（ap→apcr，tank_cards.js ammo 分支），
    // 旧实现只还原 unlockedAmmo 且仅当 length>2 ⇒ 单分支升级（['apcr','he']，长度不变）会残留
    // ⇒ 开发者面板「−1」回滚 ammo 卡后升级弹仍出战、链式重放全部失效。改按「是否含非初始键」判定。
    if (Array.isArray(tank.ammoLoadout)){
      const tainted = tank.ammoLoadout.some(k => k !== 'ap' && k !== 'he');
      if (tainted || tank.ammoLoadout.length > 2) tank.ammoLoadout = ['ap', 'he'];
    }
    if (Array.isArray(tank.unlockedAmmo)){
      const tainted2 = tank.unlockedAmmo.some(k => k !== 'ap' && k !== 'he');
      if (tainted2 || tank.unlockedAmmo.length > 2) tank.unlockedAmmo = ['ap', 'he'];
    }
    tank.cardEffects = [];
    if (tank._cardApplyCount) tank._cardApplyCount = {};
    // #G：按序施加日志（tank_cards.applyCardEffects 写入）与计数同生命周期
    if (tank._cardApplyLog) tank._cardApplyLog = [];
    // 无人机：卡牌部署的伴随机（tank_drone 模块数组）在完整取消时清空
    var clearDrones = _dep('clearDrones');
    if (typeof clearDrones === 'function'){ try { clearDrones(); } catch(e){} }
    var refresh = _dep('refreshStats');
    if (typeof refresh === 'function') refresh(tank);
  }
  return { removedMods: removed, removedEffects: removedEffects };
}

// ============================================================================
// Parameter transaction (P-49 parameterLimits 唯一收口) —— #A24
// ============================================================================

// 按 RULES.parameterLimits 把 { stat: value } 钳到合法区间（armor.* 路径支持 3 段）。
// 返回 { value, clamped }；无 limits 时原值返回。纯函数。
function parameterClamp(stat, value){
  var R = (typeof RULES !== 'undefined') ? RULES : null;
  var lim = R && R.parameterLimits;
  var num = (typeof value === 'number' && Number.isFinite(value)) ? value : null;
  if (num === null || !lim) return { value: value, clamped: false };
  var node = lim;
  var parts = String(stat).split('.');
  for (var i = 0; i < parts.length; i++){
    if (!node || typeof node !== 'object'){ node = null; break; }
    node = node[parts[i]];
  }
  if (!node || typeof node.min !== 'number' || typeof node.max !== 'number') return { value: num, clamped: false };
  var out = Math.max(node.min, Math.min(node.max, num));
  return { value: out, clamped: out !== num };
}

// 批量钳制 { stat: value } 映射，返回 { values, clamped: { stat: bool } }。纯函数。
function clampParameterMap(map){
  var values = {}, clamped = {}, any = false;
  if (map && typeof map === 'object'){
    for (var k in map){
      var r = parameterClamp(k, map[k]);
      values[k] = r.value;
      if (r.clamped){ clamped[k] = true; any = true; }
    }
  }
  return { values: values, clamped: clamped, any: any };
}

// ============================================================================
// Card view-model (held cards strip)
// ============================================================================

// Build a compact view-model of the cards currently held by a tank, grouped by
// cardId and counted. `cardPool` may be an Array or an id→spec Object.
function heldCardsVM(tank, cardPool){
  var stackCount = _dep('cardStackCount');
  var arr = Array.isArray(cardPool) ? cardPool : (cardPool ? Object.values(cardPool) : []);
  var rows = [];
  var effs = (tank && tank.cardEffects) || [];
  var seen = {};
  for (var i = 0; i < effs.length; i++){
    var ef = effs[i];
    if (!ef || !ef.cardId) continue;
    var id = ef.cardId;
    seen[id] = (seen[id] || 0) + 1;
  }
  // fallback to modifier source if cardEffects missed it (e.g. modifier-only cards)
  var mods = (tank && tank.modifiers) || [];
  for (var j = 0; j < mods.length; j++){
    var src = mods[j] && mods[j].source;
    if (typeof src === 'string' && src.indexOf('card:') === 0){
      var cid = src.slice(5);
      if (seen[cid] === undefined) seen[cid] = (typeof stackCount === 'function') ? stackCount(tank, cid) : 1;
    }
  }
  var ids = Object.keys(seen);
  for (var k = 0; k < ids.length; k++){
    var cid2 = ids[k];
    var card = arr.find(function(c){ return c && c.id === cid2; }) || null;
    rows.push({
      id: cid2,
      name: card ? card.name : cid2,
      rarity: (card && card.rarity) || 'common',
      count: seen[cid2]
    });
  }
  return rows;
}

// ============================================================================
// Ability activation (test-bench privileged path)
// ============================================================================
function activateAbilityForTest(tank, key, ctx){
  var has = _dep('hasAbility');
  var activate = _dep('tryActivateAbility');
  if (!tank) return { ok: false, reason: 'no-tank' };
  if (typeof has === 'function' && !has(tank, key)){
    if (!Array.isArray(tank.cardEffects)) tank.cardEffects = [];
    tank.cardEffects.push({ type: 'ability', key: key, cardId: 'bench_debug' });
  }
  return (typeof activate === 'function') ? activate(tank, key, ctx || {}) : { ok: false, reason: 'unavailable' };
}

// ============================================================================
// Enemy level curve (test bench: "修改敌人等级")
// ============================================================================
function enemyLevelMults(level){
  var lv = Math.max(1, Math.min(9999, Math.floor(Number(level) || 1)));
  if (lv <= 1) return {};
  var p = lv - 1;
  var mul = function(b, e){ return Math.pow(1 + b, e); };
  var armorAll = 1 + 0.10 * p;
  var out = {
    maxHp: mul(0.14, p),
    penetration: mul(0.10, p),
    damage: mul(0.10, p),
    reload: mul(-0.08, p),
    maxSpeed: mul(0.02, p),
    turnRate: mul(0.03, p),
    turretTurnRate: mul(0.03, p)
  };
  out.armorAll = armorAll;
  var res = {};
  for (var k in out){ if (out[k] !== 1) res[k] = out[k]; }
  return res;
}

// ============================================================================
// NF-2（2026-10-20 用户口径「坦克图鉴：选择坦克等级，查看不同等级敌人（含 Boss）参数」）
// ============================================================================
// **纯查询**：创建临时 tank → 套用敌军外观与数值基准 → 注入等级乘子 → 读出 stats，
// 全程**不触碰实体注册表**（不 push 进 entities、不影响任何在跑实体）。
//
// 与实战敌军的口径差异（有意为之）：
//   · 实战经 `applyDifficultyMults` 还会叠加「难度封顶」（difficultyCapMuls，含 Math.random
//     抖动）——那是平衡用的运行时钳制；图鉴展示**确定性基准**（无抖动），便于横向对比等级曲线。
//   · 若传入 opts.boss（bossSpec），额外走 makeBossEntity 的缩放口径。
//
// @param {string} tankId  坦克 id（tanks/*.json 的 key）
// @param {number} level   敌人等级（1 起，对应 enemyLevelMults）
// @param {object} [opts]  { tanks: 配置表（缺省取全局 tankListData）, boss: bossSpec,
//   factory: 图鉴口径 = true 时按**该坦克自己的出厂数值**做基准（2026-10-22 修「各车数据相同」），
//   缺省/ false 仍走实战敌军基准 `RULES.enemyAnchorBase`（零回归） }
// @returns {object|null}
function enemyPreviewStats(tankId, level, opts){
  var o = opts || {};
  var tanks = o.tanks || (typeof tankListData !== 'undefined' ? tankListData : null);
  if (!tanks || !tanks[tankId]) return null;
  var spec = tanks[tankId];
  var lv = Math.max(1, Math.min(9999, Math.floor(Number(level) || 1)));

  var tank = null;
  var mk = (typeof makeTank === 'function') ? makeTank : null;
  var applyApp = (typeof applyEnemyAppearanceAndStats === 'function') ? applyEnemyAppearanceAndStats : null;
  var addMod = (typeof addModifier === 'function') ? addModifier : null;
  if (typeof require !== 'undefined') {
    try {
      var M = require('./tank_model.js');
      mk = mk || M.makeTank;
      applyApp = applyApp || M.applyEnemyAppearanceAndStats;
      addMod = addMod || M.addModifier;
    } catch (e) { /* 纯浏览器环境走全局 */ }
  }
  if (!mk) return null;
  tank = mk({ team: 'enemy', x: 0, y: 0, hullAngle: 0, turretAngle: 0 });
  if (applyApp) applyApp(tank, spec, null);

  // ==== 2026-10-22（用户反馈「图鉴各坦克装甲值等数据都是相同的」）====
  // 根因：applyEnemyAppearanceAndStats 按设计**只取外观与类型**，数值一律用固定基准
  //   RULES.enemyAnchorBase × enemyClassProfiles[class]；而 tanks/*.json 的 class 字段
  //   全是 undefined ⇒ deriveTankClass 全落 medium ⇒ 六面装甲/HP/穿深/伤害/极速完全相同。
  // 图鉴口径（o.factory）改为**按该坦克自己的出厂数值**做基准，再叠等级乘子（曲线不变）。
  // 实战路径不传 factory ⇒ 零回归。
  if (o.factory && spec) {
    // 用 globalThis 索引访问（`resolvePartArmor` 在 tank_model.js 的模块作用域，
    //   本文件不持有它的裸标识符声明 ⇒ tsc 会报 TS2304）。
    var _g2 = (typeof globalThis !== "undefined") ? globalThis : {};
    var resolveArmor = (typeof _g2.resolvePartArmor === "function") ? _g2.resolvePartArmor : null;
    if (!resolveArmor && typeof require !== "undefined") {
      try { resolveArmor = require("./tank_model.js").resolvePartArmor || null; } catch (e) { /* 纯浏览器走全局 */ }
    }
    var pickNum = function (v, dflt) { return (typeof v === "number" && isFinite(v)) ? v : dflt; };
    var b = tank.base || {};
    if (resolveArmor) {
      b.armor = { hull: resolveArmor(spec, "hull"), turret: resolveArmor(spec, "turret") };
    }
    b.maxHp = pickNum(spec.hp, b.maxHp);
    b.penetration = pickNum(spec.penetration, b.penetration);
    b.damage = pickNum(spec.damage, b.damage);
    b.reload = pickNum(spec.reload, b.reload);
    b.maxSpeed = pickNum(spec.maxSpeed, b.maxSpeed);
    b.turnRate = pickNum(spec.turnRate, b.turnRate);
    b.turretTurnRate = pickNum(spec.turretTurnRate, b.turretTurnRate);
    b.shellSpeed = pickNum(spec.shellSpeed, b.shellSpeed);
    b.enginePower = pickNum(spec.enginePower, b.enginePower);
    if (typeof spec.weight === "number") b.weight = spec.weight;
    tank.base = b;
    tank.modifiers = [];   // factory 基准 = 该车出厂值（等级乘子随后叠加）
    if (typeof refreshStats === "function") refreshStats(tank);
    tank.hp = tank.stats.maxHp;
    tank.maxHp = tank.stats.maxHp;
  }

  var mults = enemyLevelMults(lv);
  if (addMod) {
    var keys = ['maxHp', 'penetration', 'damage', 'reload', 'maxSpeed', 'turnRate', 'turretTurnRate'];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (mults[k] !== undefined && mults[k] !== 1) {
        addMod(tank, { stat: k, mode: 'mult', value: mults[k], source: 'level-preview', scope: 'run' });
      }
    }
    if (mults.armorAll !== undefined && mults.armorAll !== 1) {
      addMod(tank, { stat: 'armor.hull', mode: 'mult', value: mults.armorAll, source: 'level-preview', scope: 'run' });
      addMod(tank, { stat: 'armor.turret', mode: 'mult', value: mults.armorAll, source: 'level-preview', scope: 'run' });
    }
  }

  var st = tank.stats || {};
  var armor = st.armor || (typeof RULES !== 'undefined' && RULES.defaultArmor) || {};
  var pick = function (part, face) {
    return (armor[part] && typeof armor[part][face] === 'number') ? Math.round(armor[part][face]) : null;
  };
  return {
    id: tankId,
    name: spec.name || tankId,
    level: lv,
    maxHp: Math.round(st.maxHp || 0),
    penetration: Math.round(st.penetration || 0),
    damage: Math.round(st.damage || 0),
    reload: Math.round((st.reload || 0) * 100) / 100,
    maxSpeed: Math.round(st.maxSpeed || 0),
    turnRate: typeof st.turnRate === 'number' ? st.turnRate : null,
    turretTurnRate: typeof st.turretTurnRate === 'number' ? st.turretTurnRate : null,
    armor: {
      hull:   { front: pick('hull','front'),   side: pick('hull','side'),   rear: pick('hull','rear') },
      turret: { front: pick('turret','front'), side: pick('turret','side'), rear: pick('turret','rear') }
    },
    heightClass: tank.heightClass || spec.heightClass || 'medium',
    tankClass: tank.tankClass || null
  };
}

// ============================================================================
// Enemy spawning (test bench: "生成敌人 / 生成一批")
// ============================================================================
function spawnEnemyAt(x, y, opts, ctx){
  opts = opts || {};
  ctx = ctx || {};
  var spawn = _dep('spawnTank');
  var applyAppearance = _dep('applyEnemyAppearanceAndStats');
  var applyConfig = _dep('applyTankConfig');
  var reset = _dep('resetEntity');
  var triggerDist = _dep('triggerDistForDifficulty');
  var alertEntity = _dep('alertEntity');
  if (!spawn) throw new Error('spawnEnemyAt: spawnTank unavailable');

  var tankListData = ctx.tankListData || _dep('tankListData') || null;
  if (!tankListData) throw new Error('spawnEnemyAt: tankListData unavailable (pass ctx.tankListData)');
  var spec = tankListData[opts.tankId];
  if (!spec) throw new Error('spawnEnemyAt: unknown tankId: ' + opts.tankId);

  var id = opts.id || ('enemy_' + Date.now() + '_' + Math.random().toString(36).slice(2,6));
  // #H1（2026-09-30）：敌人数值基准改为固定基准 RULES.enemyAnchorBase（applyAppearance 内部读
  // RULES，不再消费 anchorStats）——故此处**不再取玩家 stats**。opts.anchorStats 形参保留但已无意义。
  var anchor = null;

  var t = spawn({
    id: id,
    team: 'enemy',
    x: x, y: y,
    hullAngle: opts.hullAngle != null ? opts.hullAngle : Math.PI,
    turretAngle: opts.turretAngle != null ? opts.turretAngle : Math.PI,
    heightClass: opts.heightClass || spec.heightClass || 'medium',
    color: opts.color || '#ff5c4d'
  });

  if (typeof applyAppearance === 'function'){
    applyAppearance(t, spec, anchor);
  } else {
    if (spec && typeof applyConfig === 'function') applyConfig(t, spec);
    if (typeof reset === 'function') reset(t);
  }

  var lv = Math.max(1, Math.floor(opts.level || 1));
  var baseMults = enemyLevelMults(lv);
  var merged = {};
  for (var bk in baseMults){ merged[bk] = baseMults[bk]; }
  var extra = opts.entityMults || {};
  for (var ek in extra){
    if (extra[ek] == null || extra[ek] === 1) continue;
    if (ek === 'armorAll'){ merged.armorAll = (merged.armorAll || 1) * extra[ek]; continue; }
    merged[ek] = (merged[ek] || 1) * extra[ek];
  }
  _applyStatMults(t, merged, 'bench-level' + (lv > 1 ? ':LV' + lv : ''));

  if (opts.aiTier !== undefined) t.aiTier = opts.aiTier;
  if (t.aiTriggerDist === undefined && typeof triggerDist === 'function'){
    t.aiTriggerDist = triggerDist(opts.difficulty != null ? opts.difficulty : 0.5);
  }
  t.nodeSpawn = opts.nodeSpawn !== false;
  t.benchSpawn = true;
  t._benchLevel = lv;

  // #H1（2026-09-30）：玩家实体仅用于「立即警觉」的目标点，与敌军数值基准无关
  //   （数值改锚固定基准 RULES.enemyAnchorBase，见 applyEnemyAppearanceAndStats）。
  if (opts.alert !== false && typeof alertEntity === 'function'){
    var playerTank = _dep('player') || null;
    if (playerTank) alertEntity(t, playerTank.x, playerTank.y);
  }
  return t;
}

function _applyStatMults(t, mults, source){
  var addMod = _dep('addModifier');
  var refresh = _dep('refreshStats');
  if (!t || !mults || typeof addMod !== 'function') return 0;
  var count = 0, v;
  for (var k in mults){
    v = mults[k];
    if (v == null || v === 1) continue;
    if (k === 'armorAll'){
      addMod(t, { stat:'armor.hull',   mode:'mult', value:v, source:source || 'difficulty', scope:'run' });
      addMod(t, { stat:'armor.turret',  mode:'mult', value:v, source:source || 'difficulty', scope:'run' });
      count += 2;
    } else {
      addMod(t, { stat:k, mode:'mult', value:v, source:source || 'difficulty', scope:'run' });
      count += 1;
    }
  }
  if (typeof refresh === 'function') refresh(t);
  return count;
}

// ============================================================================
// Tank view-models (status / enemy data inspector)
// ============================================================================
function buildTankDataVM(t, opts){
  opts = opts || {};
  if (!t) return null;
  var s = (t.stats) || {};
  var label = _dep('moduleLabel');
  var kmh = _dep('tankKmh');
  var mods = (Array.isArray(t.modifiers) ? t.modifiers : []);
  var now = Date.now ? Date.now() : 0;
  var modVM = mods.map(function(m){
    var ttl = null;
    if (m && m.scope === 'timed' && m.expiresAt !== Infinity){
      ttl = Math.max(0, (m.expiresAt - now) / 1000);
    }
    return { source: m.source, stat: m.stat, mode: m.mode, value: m.value, scope: m.scope, ttl: ttl };
  });

  var debuffs = (t.debuffs) || {};
  var debLines = Object.keys(debuffs).filter(function(k){ return debuffs[k] > 0; })
    .map(function(k){
      var lab = (typeof label === 'function') ? label(k) : k;
      return { key: k, label: lab, ttl: debuffs[k] };
    });

  var armor = s.armor || (t.base && t.base.armor) || {};
  var hullFront = (armor && armor.hull) ? armor.hull.front : undefined;
  var hullSide  = (armor && armor.hull) ? armor.hull.side : undefined;
  var hullRear  = (armor && armor.hull) ? armor.hull.rear : undefined;
  var turFront  = (armor && armor.turret) ? armor.turret.front : undefined;
  var turSide   = (armor && armor.turret) ? armor.turret.side : undefined;
  var turRear   = (armor && armor.turret) ? armor.turret.rear : undefined;

  var computeAmmo = _dep('computeAmmoConfig');
  var ammoVM = [];
  if (typeof computeAmmo === 'function' && s && typeof s.penetration === 'number'){
    var rules = (typeof RULES !== 'undefined' && RULES.ammoTypes) || {};
    for (var ak in rules){
      var ac = computeAmmo(t, ak);
      if (!ac) continue;
      ammoVM.push({
        key: ak, label: rules[ak].label, color: rules[ak].color,
        pen: Math.round((ac.pen || 0) * s.penetration + (ac.penAdd || 0)),
        dmg: Math.round((ac.dmg || 0) * s.damage + (ac.dmgAdd || 0))
      });
    }
  }

  var speed = typeof kmh === 'function' ? kmh(t) : (s && s.maxSpeed);

  return {
    id: t.id,
    team: t.team || 'enemy',
    tankClass: t.tankClass || '—',
    heightClass: t.heightClass || '—',
    hp: typeof t.hp === 'number' ? t.hp : 0,
    maxHp: (s && typeof s.maxHp === 'number') ? s.maxHp : (typeof t.maxHp === 'number' ? t.maxHp : 0),
    armor: armor,
    armorFront: hullFront, armorSide: hullSide, armorRear: hullRear,
    turretArmorFront: turFront, turretArmorSide: turSide, turretArmorRear: turRear,
    penetration: s.penetration, damage: s.damage, reload: s.reload,
    maxSpeed: s.maxSpeed, speedKmh: speed,
    weight: (typeof s.weight === 'number') ? s.weight : (t.base && t.base.weight),
    enginePower: s.enginePower,
    aiTier: t.aiTier,
    position: { x: t.x || 0, y: t.y || 0 },
    reloadT: typeof t.reloadT === 'number' ? t.reloadT : 0,
    abilityCds: (t.abilityCds && typeof t.abilityCds === 'object') ? Object.assign({}, t.abilityCds) : {},   // #C4c：按技能独立冷却池（取代旧共享 abilityCdT）
    invulnT: typeof t.invulnT === 'number' ? t.invulnT : 0,
    mods: modVM,
    debuffs: debLines,
    ammo: ammoVM,
    ammoKey: t.ammoKey || null,
    ammoLoadout: Array.isArray(t.ammoLoadout) ? t.ammoLoadout.slice() : [],
    currentAmmoIndex: typeof t.currentAmmoIndex === 'number' ? t.currentAmmoIndex : -1,
    status: describeEntityStatus(t, debLines)
  };
}

function describeEntityStatus(t, debLines){
  if (!t) return '—';
  if (t.hp <= 0){
    if (t.ammoBlew) return '弹药库殉爆';
    if (t._dead) return '已摧毁';
  }
  if (t.immobT > 0) return '履带损坏 (' + t.immobT.toFixed(1) + 's)';
  if (t.dotT > 0 || t.fireT > 0) return '起火中';
  if (debLines && debLines.length) return debLines[0].label + ' 受损 (' + debLines[0].ttl.toFixed(1) + 's)';
  return '正常';
}

function liveEnemies(team){
  var f = _dep('livingEnemiesOf');
  if (typeof f === 'function'){
    return f(team === 'enemy' ? 'player' : team) || [];
  }
  var ents = (typeof entities !== 'undefined' && entities) || (typeof window !== 'undefined' && window.entities) || [];
  return ents.filter(function(e){ return e && e.team === 'enemy' && e.hp > 0; });
}

// #AA6（2026-10-26 用户需求「提供清空所有敌人按钮」）：清场筛选——**就地**移除全部敌军实体，
//   玩家/友军与 `keepIds` 列入的实体保留（bench 传 ['dummy']，因为靶车也是 team:'enemy'）。
//   返回被移除的 id 数组（按下标升序），供页面日志与断言使用。
//   ⚠️ 旧实现按 `nodeSpawn` 过滤（tank_bench 内联），语义上会漏掉任何未打该标记的敌军；
//   本函数只认 `team === 'enemy'`，不依赖生成来源。
function clearEnemyEntities(list, opts){
  opts = opts || {};
  var keep = opts.keepIds || [];
  var removed = [];
  for (var i = list.length - 1; i >= 0; i--){
    var e = list[i];
    if (!e || e.team !== 'enemy') continue;
    if (keep.indexOf(e.id) >= 0) continue;
    removed.push(e.id);
    list.splice(i, 1);
  }
  return removed.reverse();
}

// --- dual-end export ---
if (typeof module !== 'undefined' && module.exports){
  module.exports = {
    _dep: _dep,
    applyCardToTank: applyCardToTank,
    clearCardsFromTank: clearCardsFromTank,
    snapshotCardTx: snapshotCardTx,
    applyCardTx: applyCardTx,
    rollbackCardTx: rollbackCardTx,
    parameterClamp: parameterClamp,
    clampParameterMap: clampParameterMap,
    heldCardsVM: heldCardsVM,
    activateAbilityForTest: activateAbilityForTest,
    enemyLevelMults: enemyLevelMults,
    enemyPreviewStats: enemyPreviewStats,   // NF-2：图鉴纯查询
    spawnEnemyAt: spawnEnemyAt,
    buildTankDataVM: buildTankDataVM,
    describeEntityStatus: describeEntityStatus,
    liveEnemies: liveEnemies,
    clearEnemyEntities: clearEnemyEntities   // #AA6：清场筛选（纯函数，可 Node 测）
  };
}
