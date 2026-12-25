// ============================================================================
// tank_bindings.js — 操作键位/输入控制器/设置 的共享层（battle 正式游戏 ⇄ bench 测试台）
// ----------------------------------------------------------------------------
// 背景（2026-09-13 解耦轮）：两页此前各自内联 keydown/keyup 与设置读写——
//   · battle：WASD + 空格/鼠标 + Q/E 切弹 + 1/2/3 技能池 + F + 4/5/6 + Tab/`/ESC
//     （#U42 2026-10-19：G/H 专属键退役；#H3：V 专属键退役——技能统一走技能池 1/2/3），
//     设置（倒车转向倒置/FPS）走 profile.settings 持久化；
//   · bench：WASD + 方向键 + 空格 + 数字 1~N 直选弹种，无任何设置存储，
//     driveTank 不传 invertTurnWhenReversing（倒车倒置在测试台无效）。
// 本模块提供三件事（纯逻辑、双端导出、Node 可测）：
//   1) KEY_BINDINGS / ACTION_INFO：动作→键位与说明的唯一数据源；
//   2) createInputController：统一 keydown/keyup 注册（规范化 e.key.toLowerCase、
//      preventDefault 门控、边沿动作路由、持续键 isDown、driveArgs 含倒车倒置）；
//      页面只注册自己支持的动作 handler——未注册动作的键在该页自然失效，
//      「两边能力差异 = 注册差异」而非两套硬编码键位。
//   3) loadSettings/saveSettings：无存档系统页（bench）的独立设置存储
//      （键 rogue-tank-settings）；battle 继续走 profile.settings（沿用存档系统），
//      两边设置字段保持一致（invertReverseTurn/showFps，+ bench 面板开合状态）。
// 浏览器加载顺序：tank_rules.js 之后任意位置（不依赖 RULES）；本文件无 DOM 顶层依赖
//（window 访问全部延迟到 createInputController 调用时）。
// ============================================================================

(function (global) {
  'use strict';

  // ---- 1) 键位唯一数据源 ----------------------------------------------------
  // 键值统一为 e.key.toLowerCase() 规范化形式（空格为 ' '，方向键为 'arrowup' 等）。
  // alt* 前缀 = 测试台额外键（createInputController({ allowAltMove:true }) 才生效）。
  var KEY_BINDINGS = {
    moveForward: 'w', moveBackward: 's', turnLeft: 'a', turnRight: 'd',
    altMoveForward: 'arrowup', altMoveBackward: 'arrowdown',
    altTurnLeft: 'arrowleft', altTurnRight: 'arrowright',
    fire: ' ',
    ammoNext: 'e', ammoPrev: 'q',
    skill1: '1', skill2: '2', skill3: '3',
    // 序 8 ④-2（2026-12-25 §4.228，用户 2026-10-29 裁定）：副武器主交互 = **鼠标右键 + F 双键值**，
    //   两者触发**同一动作**（不再是「F 按住连发」）。键值可以是数组（单键动作仍是字符串）；
    //   'mouse2' = 鼠标右键（mousedown 的 e.button === 2），由页面鼠标监听调用同一处理函数
    //   （输入控制器只收键盘事件）。旧 `fireSecondary` 键位随之退役——F 不再有独立语义。
    secondaryInteract: ['f', 'mouse2'],
    // #H3（2026-09-21 用户裁定）：超装填移除 V 专属键——只经技能池 1/2/3 触发（skillHotkey
    // DISPATCH overdrive）；abilityOverdrive 键位/ACTION_INFO/ACTION_ORDER 同步删除。
    // #U42（2026-10-19 用户裁定）：炮击 G / 护盾 H 专属键同样退役（同 #H3 先例）——
    //   abilityStrike/abilityShield 键位、说明行、ACTION_ORDER 同步删除；全部运行时技能
    //   统一走技能池 1/2/3。battle 的 btnG/btnH 按钮与 G/H 轮询已删；bench 的 G 键为
    //   测试入口（activateAbilityForTest 无卡自动补卡）保留、经 actions 显式注册。
    supportRepair: '4', supportMedkit: '5', supportExtinguish: '6',
    panelStatus: 'tab', panelDev: '`', panelDevAlt: 'f12',
    // #U23（2026-10-17 用户需求）：局内卡牌查看器——任意局内（战斗/暂停/结算/奖励）可开。
    //   2026-10-27 用户裁定：C 让位给友军「集火」命令，卡牌查看器改 B（Book）。
    panelCards: 'b',
    pauseToggle: 'escape',
    // A0（2026-10-27 用户裁定）：友军三命令直接快捷键（命令转盘暂时关闭，代码保留）。
    //   Z=跟随 / X=移动 / C=集火；目标/位置取当前光标世界点。
    commandFollow: 'z', commandMove: 'x', commandFocus: 'c',
    // 2026-10-27 用户需求：弹夹炮在未打空时主动整夹重装（R）。
    reloadClip: 'r',
    // 序 8 ④-3（2026-12-25 §4.229，用户裁定）：全车标配烟幕 = G 键（不占副武器槽）。
    smoke: 'g',
    // #U42（2026-10-19）：bench 测试专用战术炮击入口（无卡自动补卡；仅测试台注册，正式游戏不注册
    //   该动作——KEY_BINDINGS 保留键值以便 bench createInputController 路由）。原为 G；④-3 起 G 归
    //   标配烟幕，测试入口让到 H。
    benchTestStrike: 'h'
  };

  // 动作说明（键位说明面板 / ESC 暂停面板共用渲染源）。
  var ACTION_INFO = {
    move: { keys: 'W / A / S / D', desc: '驾驶（前进 / 转向 / 后退）' },
    altMove: { keys: '↑ / ← / ↓ / →', desc: '方向键驾驶（测试台专用）' },
    fire: { keys: '空格 / 鼠标左键', desc: '主炮开火（空格=双管齐射）' },
    ammoCycle: { keys: 'E / Q', desc: '环形切换弹种（下一个 / 上一个）' },
    skillPool: { keys: '1 / 2 / 3', desc: '主动技能池（对应已装备技能 1~3）' },
    secondaryInteract: { keys: '鼠标右键 / F', desc: '副武器：自动塔切攻/防模式；手动型点按发射 1 次' },
    smoke: { keys: 'G', desc: '烟幕（全车标配，朝炮塔前方投射；不占副武器槽）' },
    // #U42（2026-10-19）：abilityStrike（G）/ abilityShield（H）说明行删除——技能统一走技能池
    //   （同 #H3 删 abilityOverdrive 行先例）。#H3 后曾有「仅 G/H 仍为专属字母键」的过渡口径，已终结。
    supportRepair: { keys: '4', desc: '修理箱' },
    supportMedkit: { keys: '5', desc: '医疗包' },
    supportExtinguish: { keys: '6', desc: '灭火器' },
    panelStatus: { keys: 'Tab', desc: '状态面板' },
    panelCards: { keys: 'B', desc: '卡牌查看器（分类查看已持卡牌）' },
    panelDev: { keys: '`（反引号）/ F12', desc: '开发者 / 测试面板' },
    pauseToggle: { keys: 'ESC', desc: '暂停 / 设置' },
    // A0 友军指挥（2026-10-27 用户裁定：三命令直接快捷键）
    commandFollow: { keys: 'Z', desc: '友军：跟随玩家（随机攻击可攻击目标）' },
    commandMove: { keys: 'X', desc: '友军：移动到光标位置（攻击最近可攻击目标）' },
    commandFocus: { keys: 'C', desc: '友军：集火光标处敌人（跟随玩家或指定位置射击）' },
    // 2026-10-27 用户需求
    reloadClip: { keys: 'R', desc: '弹夹炮：打空之前主动整夹重装' }
  };

  // 说明行规范顺序（describeBindings 按此输出）。
  var ACTION_ORDER = ['move', 'altMove', 'fire', 'ammoCycle', 'skillPool',
    'secondaryInteract', 'smoke',
    'supportRepair', 'supportMedkit', 'supportExtinguish',
    'commandFollow', 'commandMove', 'commandFocus', 'reloadClip',
    'panelStatus', 'panelCards', 'panelDev', 'pauseToggle'];

  // 汇总动作 → 说明行。available: { 动作组名: true/false }，false 或缺失则不输出。
  function describeBindings(available) {
    var a = available || {};
    return ACTION_ORDER.filter(function (n) { return !!a[n]; }).map(function (n) {
      return { action: n, keys: ACTION_INFO[n].keys, desc: ACTION_INFO[n].desc };
    });
  }

  // 动作 → 规范化键值数组（单键动作包成单元素数组；未登记动作 ⇒ [undefined]，isDown 恒 false）。
  function keysOf(v) { return Array.isArray(v) ? v : [v]; }

  // ---- 2) 输入控制器 --------------------------------------------------------
  // opts:
  //   actions      {动作名: fn}  keydown 边沿触发（切弹/技能/面板/暂停等）；
  //   gate         fn(actionName) => boolean  动作是否生效（页面注入菜单门控等；
  //                默认恒 true。held 键 preventDefault 也经此门控）；
  //   preventKeys  [' ','tab']    需 preventDefault 的规范化键（门控通过时）；
  //   settings     对象或 () => 对象  driveArgs 读 invertReverseTurn（延迟取值，
  //                兼容 profile.settings 运行期创建）；
  //   allowAltMove boolean        启用 alt* 方向键（测试台）。
  // 返回 { keys, isDown(name), driveArgs(), detach() }：
  //   keys —— 规范化键→true 的对象，与旧页面内联 keys 同形，可直接传
  //           updateSigma(t, dt, keys) 等既有消费方（无需改动共享模块）。
  function createInputController(opts) {
    var o = opts || {};
    var B = KEY_BINDINGS;
    var keys = {};
    var edgeActions = o.actions || {};
    var gate = o.gate || function () { return true; };
    var preventSet = {};
    (o.preventKeys || []).forEach(function (k) { preventSet[k] = true; });
    var allowAltMove = !!o.allowAltMove;
    var getSettings = (typeof o.settings === 'function') ? o.settings : function () { return o.settings; };

    // 边沿动作路由表：规范化键 → 动作名（仅页面注册过的动作）。
    var edgeByKey = {};
    for (var name in B) {
      if (name.indexOf('alt') === 0 && !allowAltMove) continue;
      if (edgeActions[name]) keysOf(B[name]).forEach(function (k) { edgeByKey[k] = name; });
    }

    function onKeyDown(e) {
      var k = (e && e.key ? e.key : '').toLowerCase();
      var action = edgeByKey[k];
      var allowed = gate(action || null);
      if (!allowed) return;   // 门控拒绝（如局外菜单）：不登记按键、不触发动作（与旧 battle 语义一致，防按键卡死）
      if (k) keys[k] = true;
      // #C4e：长按系统自动重复（e.repeat）不重复触发边沿动作（此前 F 切换语义下
      // 按住 F 会因自动重复快速来回翻转；现为按住连发语义，边沿动作仅需 keydown 首发一次）
      if (action && !(e && e.repeat)) edgeActions[action]();
      if (preventSet[k]) e.preventDefault();
    }
    function onKeyUp(e) {
      var k = (e && e.key ? e.key : '').toLowerCase();
      if (k) keys[k] = false;
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
    }

    function isDown(actionName) {
      var ks = keysOf(B[actionName]);
      for (var i = 0; i < ks.length; i++) { if (keys[ks[i]]) return true; }
      return false;
    }
    function driveArgs() {
      var turn = 0, move = 0;
      if (keys[B.turnLeft]) turn = -1; else if (keys[B.turnRight]) turn = 1;
      if (keys[B.moveForward]) move = 1; else if (keys[B.moveBackward]) move = -1;
      var s = getSettings() || {};
      return { turn: turn, move: move, invertTurnWhenReversing: !!s.invertReverseTurn };
    }
    // 方向键驾驶（allowAltMove 时生效）：测试台用于驱动靶车（与玩家 WASD 并行的第二驾驶位）。
    function altDriveArgs() {
      var turn = 0, move = 0;
      if (allowAltMove) {
        if (keys[B.altTurnLeft]) turn = -1; else if (keys[B.altTurnRight]) turn = 1;
        if (keys[B.altMoveForward]) move = 1; else if (keys[B.altMoveBackward]) move = -1;
      }
      var s = getSettings() || {};
      return { turn: turn, move: move, invertTurnWhenReversing: !!s.invertReverseTurn };
    }
    function detach() {
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
      }
    }
    return { keys: keys, isDown: isDown, driveArgs: driveArgs, altDriveArgs: altDriveArgs, detach: detach };
  }

  // ---- 3) 独立设置存储（bench 等无存档系统页） -------------------------------
  var SETTINGS_KEY = 'rogue-tank-settings';
  function defaultSettings() {
    return { invertReverseTurn: false, showFps: false, benchPanelOpen: false };
  }
  function loadSettings(storage) {
    var out = defaultSettings();
    try {
      var raw = storage && storage.getItem(SETTINGS_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          for (var k in out) {
            if (parsed[k] !== undefined) out[k] = !!parsed[k];
          }
        }
      }
    } catch (e) { /* 损坏 JSON：回默认 */ }
    return out;
  }
  function saveSettings(storage, s) {
    try { storage && storage.setItem(SETTINGS_KEY, JSON.stringify(s || {})); } catch (e) { /* 无存储：静默 */ }
  }

  global.TANK_BINDINGS_KEY_BINDINGS = KEY_BINDINGS;
  global.TANK_BINDINGS_ACTION_INFO = ACTION_INFO;
  global.createInputController = createInputController;
  global.describeBindings = describeBindings;
  global.loadSettings = loadSettings;
  global.saveSettings = saveSettings;
  global.defaultSettings = defaultSettings;
  global.SETTINGS_STORAGE_KEY = SETTINGS_KEY;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      KEY_BINDINGS: KEY_BINDINGS,
      keysOf: keysOf,
      ACTION_INFO: ACTION_INFO,
      ACTION_ORDER: ACTION_ORDER,
      describeBindings: describeBindings,
      createInputController: createInputController,
      loadSettings: loadSettings,
      saveSettings: saveSettings,
      defaultSettings: defaultSettings,
      SETTINGS_STORAGE_KEY: SETTINGS_KEY
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);
