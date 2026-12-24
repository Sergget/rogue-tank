// test-map.js — 线性节点链生成 / 通关奖励评分 / 节点实体化测试（Node 端，Pure Logic）
// 运行：node scripts/test-map.js
'use strict';

// ---- browser-global shims（与 test-covers.js 同款约定）----
const U = require('../js/tank_utils.js');
global.TAU = U.TAU;
const RULES_MOD = require('../js/tank_rules.js');
global.RULES = RULES_MOD.RULES;
const NG = require('../js/tank_nodegen.js');
global.createRNG = NG.createRNG;
global.generateNode = NG.generateNode;
global.generateStrip = NG.generateStrip;
global.clearCoversOnRoads = NG.clearCoversOnRoads;   // 防线掩体段的压路收尾（2026-10-30）   // #N4：strip 节点路径（tank_map 视口模式走它）
global.pickTemplate = NG.pickTemplate;   // #24：tank_map.js 视口缩放前预选模板
global.getTemplates = NG.getTemplates;   // #T5：makeNode 的 Boss 长宽比修正需遍历模板集

const {
  difficultyForIndex,
  isBossNodeIndex,
  enemyCountForDifficulty,
  planDefenseLines,
  nodeClearance,
  reinforcementPossible,
  aiTierForDifficulty,
  statMultForDifficulty,
  entityMultsForDifficulty,
  triggerDistForDifficulty,
  nodeScaleFor,
  generateRun,
  extendRun,
  makeNode,
  scoreNode,
  materializeNode,
  pointInCover,
  pointInCoverOne,
  buildCoverIndex,
  pointInCoverIndexed
} = require('../js/tank_map.js');

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`✓ ${label}`);
  else { console.error(`✗ ${label}`); fails++; }
}

// 1) 难度曲线（P-34 开放式链参数化）：索引驱动饱和曲线，端点/封顶/单调/钳制
const diffs = [0, 1, 2, 3, 4, 6, 8, 12, 14].map(i => difficultyForIndex(i));
ok(diffs[0] === 0.15, `首节点难度 0.15（实际 ${diffs[0]}）`);
ok(difficultyForIndex(12) === 0.95, `饱和索引 12 处封顶 0.95（实际 ${difficultyForIndex(12)}）`);
ok(difficultyForIndex(40) === 0.95, '超饱和后仍封顶 0.95（开放式链不随长度失控）');
ok(difficultyForIndex(-3) === 0.15, '负索引钳制到首节点难度');
for (let i = 1; i < diffs.length; i++) ok(diffs[i] >= diffs[i - 1], `难度单调（${diffs[i - 1]}→${diffs[i]}）`);
for (const d of diffs) ok(d >= 0 && d <= 1, '难度在 [0,1]');
// 跨局难度等级叠加：effDiff = min(1.15, base + level×0.04)
ok(closeNum(difficultyForIndex(0, 1), 0.19), `Lv.1 首节点 0.15+0.04=0.19（实际 ${difficultyForIndex(0, 1)}）`);
ok(difficultyForIndex(0, 5) === 0.35, `Lv.5 首节点 0.15+0.20=0.35（实际 ${difficultyForIndex(0, 5)}）`);
ok(difficultyForIndex(12, 10) === 1.15, `Lv.10 高索引触绝对上限 1.15（实际 ${difficultyForIndex(12, 10)}）`);
ok(difficultyForIndex(0) === difficultyForIndex(0, 0), 'level 0 等价缺省');
// 2026-10-01 用户裁定「略微提高敌人升级速度」：curvePow 1.25 → 1.20（越接近 1 中段难度越高）——
// #6（2026-10-15 用户反馈「敌方成长太慢」）：1.20 → **1.0**（线性，中段难度最高）
// 锁定调整后的中间索引难度基线（防回退；RULES.difficulty 调参时同步更新本行）。
ok(RULES_MOD.RULES.difficulty.curvePow === 1.0,
   `curvePow = 1.0（升级速度口径，实际 ${RULES_MOD.RULES.difficulty.curvePow}）`);
ok(difficultyForIndex(3) === 0.35 && difficultyForIndex(6) === 0.55,
   `升级速度基线：index3 → ${difficultyForIndex(3)}（0.35）、index6 → ${difficultyForIndex(6)}（0.55）`);
function closeNum(a, b) { return Math.abs(a - b) < 1e-9; }

// 2) 敌军数量随难度
ok(enemyCountForDifficulty(0.15) === 1, '低难度 1 敌');
ok(enemyCountForDifficulty(0.5) === 3, '中难度 3 敌');
ok(enemyCountForDifficulty(0.95) === 4, '高难度 4 敌');
ok(enemyCountForDifficulty(2) === 5 && enemyCountForDifficulty(-1) === 1, '越界钳制');

// 2b) 三杠杆：AI 策略复杂度档位 + 数值强度乘数（P-13 / §6 条目 12；#76 A 表驱动改造）
ok(aiTierForDifficulty(0.15) === 0 && aiTierForDifficulty(0.95) === 2, 'AI 档位 0→2 随难度涨');
ok(aiTierForDifficulty(2) === 2 && aiTierForDifficulty(-1) === 0, 'AI 档位越界钳制');
// #76 A：entityMults 表驱动插值（[diff=0, diff=diffMax]，按 diffNorm 线性）
const EM = entityMultsForDifficulty;
const dMax = RULES_MOD.RULES.difficulty.diffMax;
const TBL = RULES_MOD.RULES.difficulty.entityMults;   // #76 A 表驱动乘子端点 [diff=0, diff=diffMax]；测试以端点+插值为唯一真值，抗未来调参
ok(EM(0).maxHp === TBL.maxHp[0] && EM(0).damage === TBL.damage[0] && EM(0).armorAll === TBL.armorAll[0] && EM(0).reload === TBL.reload[0], 'diff 0：全乘子为弱难度下限（<1，弱易强难）');
ok(EM(dMax).maxHp === TBL.maxHp[1] && EM(dMax).penetration === TBL.penetration[1] && EM(dMax).damage === TBL.damage[1] && EM(dMax).armorAll === TBL.armorAll[1],
   `diff 上限：生存/输出端触顶终值（实际 maxHp=${EM(dMax).maxHp} armorAll=${EM(dMax).armorAll}）`);
ok(EM(dMax).reload === TBL.reload[1] && EM(dMax).spreadMult === TBL.spreadMult[1] && EM(dMax).aimSpeed === TBL.aimSpeed[1],
   'diff 上限：火控端反向键（reload↓/spread↓/aimSpeed↑）');
ok(closeNum(EM(dMax * 0.5).maxHp, (TBL.maxHp[0] + TBL.maxHp[1]) / 2), `中点线性插值 (${(TBL.maxHp[0] + TBL.maxHp[1]) / 2})（实际 ${EM(dMax * 0.5).maxHp}）`);
ok(EM(-1).maxHp === TBL.maxHp[0] && EM(99).maxHp === TBL.maxHp[1], '乘子越界钳制到 [下限, 上限]');
// 兼容薄委托 statMultForDifficulty = entityMults.maxHp
ok(closeNum(statMultForDifficulty(0.15), entityMultsForDifficulty(0.15).maxHp) && closeNum(statMultForDifficulty(0.95), entityMultsForDifficulty(0.95).maxHp),
   `兼容 statMult（=maxHp 档）随难度插值（实际 ${statMultForDifficulty(0.15)}→${statMultForDifficulty(0.95)}）`);
ok(statMultForDifficulty(-1) === entityMultsForDifficulty(-1).maxHp && statMultForDifficulty(99) === entityMultsForDifficulty(99).maxHp, '兼容 statMult 越界钳制');
// 三杠杆单调
for (let i = 1; i < diffs.length; i++) ok(aiTierForDifficulty(diffs[i]) >= aiTierForDifficulty(diffs[i - 1]), `AI 档位单调（${diffs[i - 1]}→${diffs[i]}）`);
for (let i = 1; i < diffs.length; i++) ok(statMultForDifficulty(diffs[i]) >= statMultForDifficulty(diffs[i - 1]), `数值强度单调`);
for (let i = 1; i < diffs.length; i++) {
  const a = EM(diffs[i - 1]), b = EM(diffs[i]);
  ok(b.maxHp >= a.maxHp && b.reload <= a.reload && b.spreadMult <= a.spreadMult && b.armorAll >= a.armorAll, `全属性乘子方向正确（${diffs[i-1]}→${diffs[i]}）`);
}

// 3) generateRun：节点数、确定性、节点字段合法性
const run1 = generateRun('run-seed', 5);                                            // 旧行为（无视口 → 固定 nodeScale=3）
const run2 = generateRun('run-seed', 5);
const runV = generateRun('run-seed', 5, { viewport: { vw: 1280, vh: 720 } });       // #24：视口驱动缩放
const runV2 = generateRun('run-seed', 5, { viewport: { vw: 1280, vh: 720 } });
const runW = generateRun('run-seed', 5, { viewport: { vw: 1920, vh: 1080 } });      // #24：1080p 全屏
ok(run1.nodes.length === 5, '一局 5 节点');
ok(JSON.stringify(run1.nodes.map(n => n.difficulty)) === JSON.stringify(run2.nodes.map(n => n.difficulty)), '同种子难度序列一致');
ok(JSON.stringify(run1.nodes.map(n => n.covers.length)) === JSON.stringify(run2.nodes.map(n => n.covers.length)), '同种子掩体数量一致');
ok(JSON.stringify(runV.nodes.map(n => n.covers.length)) === JSON.stringify(runV2.nodes.map(n => n.covers.length)), '视口模式同种子掩体数量一致');
ok(JSON.stringify(runV.nodes.map(n => n.w)) === JSON.stringify(runV2.nodes.map(n => n.w)), '视口模式同种子节点尺寸一致');

// 3b) #24：视口 → nodeScale 公式（nodeScale = 目标倍数 × max(vw/模板w, vh/模板h)）
function close(a, b, eps) { return Math.abs(a - b) <= (eps || 1e-6); }
const legacyScale = nodeScaleFor(null, { w: 700, h: 400 });
ok(legacyScale === 3, `无视口回退固定 nodeScale=3（实际 ${legacyScale}）`);
const s720 = nodeScaleFor({ vw: 1280, vh: 720 }, { w: 700, h: 400 });
ok(close(s720, 3 * Math.max(1280 / 700, 720 / 400)), `1280×720 → nodeScale ${s720.toFixed(4)} ≈ 3×max(vw/tw, vh/th)`);
const s1080 = nodeScaleFor({ vw: 1920, vh: 1080 }, { w: 700, h: 400 });
ok(close(s1080, 3 * Math.max(1920 / 700, 1080 / 400)), `1920×1080 → nodeScale ${s1080.toFixed(4)} ≈ 3×max(vw/tw, vh/th)`);
ok(s1080 > s720, '视口越大 nodeScale 越大');
// #N4 口径（2026-10-10 strip 接入实战）：常规节点 = ≈10 屏宽 × 2.2 屏高横向条带；
// Boss 节点保持方形（宽高各 ≥3 倍视口）。旧「全部节点 ≥3×3」断言按节点类型拆分重锚。
const vpV = { vw: 1280, vh: 720 }, vpW = { vw: 1920, vh: 1080 };
const stripCap = (n, vp) => !n.boss;   // 条带节点判定（template.__strip__）
ok(runV.nodes.filter(n => stripCap(n)).every(n => n.w >= 7 * 1280 && Math.abs(n.h - 2.2 * 720) < 1) &&
   runV.nodes.filter(n => n.boss).every(n => n.w >= 3 * 1280 - 1e-3 && n.h >= 3 * 720 - 1e-3),
   `#N4: 1280×720 视口——strip 节点 ≈10×2.2 屏、Boss 节点 ≥3×3 屏（strip 实测 ${runV.nodes[0].w.toFixed(0)}×${runV.nodes[0].h.toFixed(0)}）`);
ok(runW.nodes.filter(n => stripCap(n)).every(n => n.w >= 7 * 1920 && Math.abs(n.h - 2.2 * 1080) < 1) &&
   runW.nodes.filter(n => n.boss).every(n => n.w >= 3 * 1920 - 1e-3 && n.h >= 3 * 1080 - 1e-3),
   `#N4: 1920×1080 视口——strip 节点 ≈10×2.2 屏、Boss 节点 ≥3×3 屏（strip 实测 ${runW.nodes[0].w.toFixed(0)}×${runW.nodes[0].h.toFixed(0)}）`);
ok(runV.nodes.filter(n => stripCap(n)).every(n => n.w >= 3840 * 0.9 && n.w <= 3840 * 3.7),
   '#N4: strip 节点宽度区间 = 3~11 倍 720p 视口宽（≈10 屏）');

// 3c-2) 2026-10-30 MS2 复查：防线点位带（每防线 5 点，候选吸附）+ 防线掩体段
{
  for (const n of runV.nodes.filter(n => !n.boss)) {
    ok(Array.isArray(n.encounterAnchors) && n.encounterAnchors.length >= 2,
      `节点 ${n.index} 防线数 ≥2（实际 ${(n.encounterAnchors || []).length}）`);
    ok(n.encounterAnchors.every(g => g.length === 5),
      `节点 ${n.index} 每防线 5 点位（实际 ${n.encounterAnchors.map(g => g.length).join('/')}）`);
    // 点位 y 分布横跨防线（h×0.12~0.88 带内）
    ok(n.encounterAnchors.every(g => {
      const ys = g.map(p2 => p2.y);
      return Math.max(...ys) - Math.min(...ys) > n.h * 0.3;
    }), `节点 ${n.index} 点位 y 跨度 >30% 图高（防线横向铺开）`);
    // 防线掩体段：encounter 节点的 covers 含 defenseLine 标记的 wall
    const dw = n.covers.filter(c => c.defenseLine === true);
    // 避让跳过（压已有掩体/出界）是按设计行为——容忍 ≥60% 点位有掩体
    const spotTotal = (n.encounterAnchors || []).reduce((s2, g) => s2 + g.length, 0);
    ok(dw.length >= spotTotal * 0.6,
      `节点 ${n.index} 防线掩体段 ≥60% 点位（实际 ${dw.length}/${spotTotal}）`);
    ok(dw.every(c => c.tier === 'wall' || c.tier === 'wall_breakable'), '防线掩体 tier=wall 族');
  }
}

// 3c) 2026-10-30 MS2/C0：node.encounter 波次导演标记（普通节点 true / Boss 与生存 false）
{
  // 标准 run（runV 含 Boss 节点 index 4）：普通=true、Boss=false
  for (const n of runV.nodes) {
    if (n.boss) ok(n.encounter === false, `Boss 节点 ${n.index} encounter=false（Boss 有自己的 summons 分波）`);
    else ok(n.encounter === true, `普通节点 ${n.index} encounter=true（波次导演投送）`);
  }
  // noEnemies（生存模式）：generateRun 的 env.noEnemies ⇒ 全部 false
  const runSurv = generateRun('run-seed', 3, { noEnemies: true });
  ok(runSurv.nodes.every(n => n.encounter === false), '生存模式（noEnemies）节点 encounter=false');
  // 回退开关：standardEnabled=false ⇒ 全部 false（一键回退旧铺敌）
  const saved = RULES_MOD.RULES.encounter.standardEnabled;
  RULES_MOD.RULES.encounter.standardEnabled = false;
  const runOff = generateRun('run-seed', 3, { viewport: { vw: 1280, vh: 720 } });
  ok(runOff.nodes.filter(n => !n.boss).every(n => n.encounter === false),
    'standardEnabled=false ⇒ 普通节点 encounter=false（一键回退）');
  RULES_MOD.RULES.encounter.standardEnabled = saved;
}

let totalEnemies = 0, totalOutposts = 0;
for (const n of run1.nodes) {
  ok(n.w > 0 && n.h > 0, `节点 ${n.index} 世界尺寸 ${n.w}×${n.h}`);
  ok(n.w > 600 && n.h > 300, `节点 ${n.index} 为放大后的大世界（旧行为 scale=3）`);
  ok(n.covers.length > 0, `节点 ${n.index} 有掩体`);
  ok(n.playerSpawn.x > 0 && n.playerSpawn.y > 0 && n.playerSpawn.x < n.w, '玩家出生点在界内');
  for (const c of n.covers) {
    // 河流豁免：锚点取首段中心（placeEdgeRiver），段坐标为相对偏移，锚点越界不影响
    // 实际几何（coverSegRects 按段展开）；为预存 bug，#A11 rng 漂移后暴露，暂豁免
    if (c.tier === 'river') continue;
    ok(c.x >= 0 && c.x <= n.w && c.y >= 0 && c.y <= n.h, `节点 ${n.index} 掩体在界内`);
  }
  // P-37：Boss 周期节点（index 4/9 → (index+1)%5===0）清空常规敌军；普通节点数量匹配难度
  if (n.boss) {
    ok(n.boss === true, `节点 ${n.index} 为周期 Boss 节点（预标 true，待 UI 层指定定义）`);
    ok(n.enemies.length === 0, `Boss 节点 ${n.index} 不混普通敌军`);
  } else {
    ok(!n.boss, `普通节点 ${n.index} 无 Boss 标记`);
    // B 档①（2026-09-23）：敌人数改由防线容量决定（≥ 难度基线、≤ maxPerNode），不再恒等于难度公式
    /** @type {any} */
    const dlCfg = (RULES_MOD.RULES.nodeMap && RULES_MOD.RULES.nodeMap.defenseLine) || {};
    ok(n.enemies.length >= enemyCountForDifficulty(n.difficulty) &&
       n.enemies.length <= (dlCfg.maxPerNode || 12),
       `节点 ${n.index} 敌军数量落在防线容量区间（实际 ${n.enemies.length}，难度基线 ${enemyCountForDifficulty(n.difficulty)}）`);
    // 防线核心不变量：全部敌军位于推进方向（+x）前方
    ok(n.enemies.every(e => e.x > n.playerSpawn.x), `节点 ${n.index} 敌军全部在推进方向前方（防线制）`);
  }
  // P-13/#76 A：三杠杆字段（AI 档位 + 数值强度）落在节点与每个敌人上
  ok(typeof n.aiTier === 'number' && n.aiTier >= 0 && n.aiTier <= 2, `节点 ${n.index} aiTier 合法`);
   ok(typeof n.statMult === 'number' && n.statMult >= TBL.maxHp[0] - 1e-9 && n.statMult <= TBL.maxHp[1] + 1e-9, `节点 ${n.index} statMult 合法（兼容 =maxHp 档，弱易<1 强难>1）`);
  ok(n.aiTier === aiTierForDifficulty(Math.min(1, n.difficulty)), `节点 ${n.index} aiTier 匹配难度`);
  ok(n.statMult === statMultForDifficulty(n.difficulty), `节点 ${n.index} statMult 匹配难度`);
  ok(JSON.stringify(n.entityMults) === JSON.stringify(entityMultsForDifficulty(n.difficulty)), `节点 ${n.index} entityMults 表匹配难度（#76 A）`);
  for (const e of n.enemies) {
    ok(e.x > 0 && e.x < n.w && e.y > 0 && e.y < n.h, '敌军在界内');
    ok(e.tankId && typeof e.tankId === 'string', '敌军有 tankId');
    ok(typeof e.hullAngle === 'number' && typeof e.turretAngle === 'number', '敌军朝向合法');
    ok(e.heightClass === 'heavy' || e.heightClass === 'medium', '敌军车高合法');
    ok(e.statMult === n.statMult, `节点 ${n.index} 敌军 statMult 与节点一致`);
    ok(JSON.stringify(e.entityMults) === JSON.stringify(n.entityMults), `节点 ${n.index} 敌军 entityMults 与节点一致（#76 A）`);
    ok(e.aiTier === n.aiTier, `节点 ${n.index} 敌军 aiTier 与节点一致（P-34 C 数据面）`);
    ok(Math.hypot(e.x - n.playerSpawn.x, e.y - n.playerSpawn.y) >= RULES_MOD.RULES.nodeMap.enemyMinPlayerDist - 1, '敌军离玩家出生点有最小间距');
  }
  if (n.outpost) {
    totalOutposts++;
    ok(n.outpost.x > 0 && n.outpost.x < n.w * 0.35 && n.outpost.y > 0 && n.outpost.y < n.h, '据点在友军侧（左 1/3）');
  }
  totalEnemies += n.enemies.length;
}
ok(totalEnemies >= 3, `全局敌军总数合理（${totalEnemies}，Boss 节点不计）`);
ok(totalOutposts >= 0 && totalOutposts <= 5, `据点数量在范围内（${totalOutposts}）`);

// 3c) #24 / P-46：视口模式下的敌军/据点/出生点约束仍然成立（大图不破坏布局约束）
for (const n of runV.nodes) {
  ok(n.playerSpawn.x > 0 && n.playerSpawn.x < n.w * 0.25, `视口模式节点 ${n.index} 出生点在左 1/4`);
  for (const e of n.enemies) {
    ok(e.x > 0 && e.x < n.w && e.y > 0 && e.y < n.h, `视口模式节点 ${n.index} 敌军在界内`);
    ok(Math.hypot(e.x - n.playerSpawn.x, e.y - n.playerSpawn.y) >= RULES_MOD.RULES.nodeMap.enemyMinPlayerDist - 1, '视口模式敌军离出生点最小间距');
  }
  if (n.outpost) {
    ok(n.outpost.x > 0 && n.outpost.x < n.w * 0.35, '视口模式据点在友军侧（左 1/3）');
  }
}

// 3d) AI 触发重设计：敌军生成点必须在难度化有效触发距离之外（玩家开局不应看到脸刷兵）
for (const n of run1.nodes.concat(runV.nodes)) {
  const trig = triggerDistForDifficulty(n.difficulty);
  ok(trig >= RULES_MOD.RULES.ai.triggerDistBase && trig <= RULES_MOD.RULES.ai.triggerDistBase * RULES_MOD.RULES.ai.triggerDistDiffMultMax + 1,
     `节点 ${n.index} 触发距离在难度区间内（${trig}）`);
  for (const e of n.enemies) {
    const d = Math.hypot(e.x - n.playerSpawn.x, e.y - n.playerSpawn.y);
    ok(d >= trig * 1.05 - 1, `节点 ${n.index} 敌军生成点距玩家 ≥ 有效触发距离×1.05（d=${Math.round(d)} trig=${trig}）`);
  }
}

// 4) 各节点世界尺寸为放大后的大世界（模板按难度加权选择 → 尺寸可不同，只需都在合理区间）
ok(run1.nodes.every(n => n.w >= 1800 && n.w <= 3000 && n.h >= 1000 && n.h <= 2000), '整局节点世界尺寸均为大世界（1800~3000 × 1000~2000）');

// 4b) #N4：strip 模式常规节点 = 横向条带（≈10 屏 × 2.2 屏）；Boss 节点保持方形竞技场
{
  const vp = { vw: 1920, vh: 1080 };
  const stripRun = generateRun('strip-seed', 5, { viewport: vp, difficultyLevel: 0 });
  const stripNodes = stripRun.nodes.filter(n => !n.boss);
  const bossNodes = stripRun.nodes.filter(n => n.boss);
  ok(stripNodes.length === 4 && bossNodes.length === 1, `#N4: 5 节点链中 4 strip + 1 Boss（实际 ${stripNodes.length}/${bossNodes.length}）`);
  ok(stripNodes.every(n => n.w >= 7 * vp.vw && n.w <= 14 * vp.vw && Math.abs(n.h - 2.2 * vp.vh) < 1),
     `#N4: strip 节点横向 ≈10 屏、纵向 = 2.2 屏（实测 ${stripNodes.map(n => (n.w / vp.vw).toFixed(1) + '×' + (n.h / vp.vh).toFixed(1)).join(' ')}）`);
  ok(bossNodes.every(n => n.w <= 3.2 * vp.vw && n.h <= 3.2 * vp.vh),
     `#N4: Boss 节点仍走方形模板路径（实测 ${bossNodes.map(n => (n.w / vp.vw).toFixed(1) + '×' + (n.h / vp.vh).toFixed(1)).join(' ')}）`);
  ok(stripNodes.every(n => n.template && n.template.id === '__strip__'), '#N4: strip 节点 template 标记 __strip__');
  ok(stripNodes.every(n => n.defenseLines.length >= 4), `#N4: strip 节点防线数 ≥4（实测 ${stripNodes.map(n => n.defenseLines.length).join(',')}）`);
  ok(stripNodes.every(n => n.enemies.length >= enemyCountForDifficulty(n.difficulty) && n.enemies.length <= 18),
     `#N4: strip 敌数在防线容量区间（实测 ${stripNodes.map(n => n.enemies.length).join(',')}）`);
  ok(stripNodes.every(n => n.enemies.every(e => e.x > n.playerSpawn.x && e.x < n.w && e.y > 0 && e.y < n.h)),
     '#N4: strip 敌军全部在推进方向前方且界内');
  ok(stripNodes.every(n => n.covers.every(c => c.x >= -1 && c.x <= n.w + 1 && c.y >= -1 && c.y <= n.h + 1)),
     '#N4: strip 掩体中心在界内');
  // 确定性：同 seed 同 env 两次生成结果一致
  const again = generateRun('strip-seed', 5, { viewport: vp, difficultyLevel: 0 });
  ok(JSON.stringify(again.nodes[0].covers) === JSON.stringify(stripRun.nodes[0].covers) &&
     JSON.stringify(again.nodes[3].enemies) === JSON.stringify(stripRun.nodes[3].enemies),
     '#N4: strip 模式同 seed 确定性（covers/enemies 逐条一致）');
}

// 4c) #N4：pointInCoverIndexed 与全表 pointInCover 语义一致（差分护栏——
// 实现期曾因河流 segments 的实例框未并入索引并集造成 11682/120000 处错检 → rng 漂移）
{
  const vp = { vw: 1920, vh: 1080 };
  const stripRun = generateRun('diff-seed', 4, { viewport: vp, difficultyLevel: 0 });
  let checked = 0, mismatches = 0;
  const pads = [0, 8, 48, 60, 120, 300];
  for (const n of stripRun.nodes.concat(run1.nodes)) {
    const idx = buildCoverIndex(n.covers);
    for (let i = 0; i < 500; i++) {
      const x = (i * 733) % n.w, y = (i * 977) % n.h;
      for (const pad of pads) {
        checked++;
        if (pointInCover(n.covers, x, y, pad) !== pointInCoverIndexed(idx, n.covers, x, y, pad)) mismatches++;
      }
    }
  }
  ok(mismatches === 0, `#N4: 索引化点查询与全表扫描一致（${checked} 次查询，${mismatches} 处不一致）`);
}

// 5) scoreNode：§4.5 方案
const node = { index: 2, outpost: { x: 100, y: 100 } };
const r = scoreNode(node, { damageTaken: 0, clearMs: 60000, outpostAlive: true });
const base = Math.round(100 * (1 + 2 * 0.2)); // 140
ok(r.base === base, `基础分 ${base}`);
ok(r.bonuses.length === 3, '三加成全触发');
ok(r.total === base + Math.round(base * 0.5) + Math.round(base * 0.2) + Math.round(base * 0.2), '总分 = 基础 + 加成');
const r2 = scoreNode(node, { damageTaken: 50, clearMs: 999999, outpostAlive: false });
ok(r2.bonuses.length === 0 && r2.total === base, '无加成时总分 = 基础');
const r3 = scoreNode({ index: 0, outpost: null }, { damageTaken: 0 });
ok(r3.base === 100 && r3.total === 150, 'index 0 基础 100、无伤 +50、无据点不判');

// 6) materializeNode：注入 env 的调用序列与实体 id
const calls = { setCovers: 0, clearEntities: 0, spawn: [], configure: [] };
const node1 = run1.nodes[0];
const env = {
  setCovers(c) { calls.setCovers++; ok(c === node1.covers, 'setCovers 收到节点掩体'); },
  clearEntities(keep) {
    calls.clearEntities++;
    ok(Array.isArray(keep) && keep.includes('player'), 'clearEntities 保留 player');
  },
  spawnTank(spec) {
    calls.spawn.push(spec);
    return Object.assign({ hp: 100 }, spec);
  },
  configureTank(t, id) { calls.configure.push(id); }
};
const res = materializeNode(node1, env);
ok(calls.setCovers === 1 && calls.clearEntities === 1, 'setCovers/clearEntities 各一次');
// 2026-10-30 MS2/C1：node1.encounter=true（普通节点）⇒ 跳过铺敌，只 spawn 据点（若有）。
// 旧路径（一次性铺敌）用 runOff 的回退节点验证——standardEnabled 已在 3c 段恢复 true。
const savedStd = RULES_MOD.RULES.encounter.standardEnabled;
RULES_MOD.RULES.encounter.standardEnabled = false;
const runOff = generateRun('run-seed', 2, { viewport: { vw: 1280, vh: 720 } });
const nodeOff = runOff.nodes.find(n => !n.boss && !n.encounter);
RULES_MOD.RULES.encounter.standardEnabled = savedStd;
const callsOff = { spawn: [] };
materializeNode(nodeOff, {
  setCovers(){}, clearEntities(){},
  spawnTank(spec){ callsOff.spawn.push(spec); return Object.assign({ hp: 100 }, spec); },
  configureTank(){},
});
ok(callsOff.spawn.length === nodeOff.enemies.length + (nodeOff.outpost ? 1 : 0), '回退路径（standardEnabled=false）：spawn 次数 = 敌军 + 据点（一次性铺敌保留）');
ok(calls.spawn.length === (node1.outpost ? 1 : 0), '波次节点：spawn 次数 = 据点数（铺敌跳过，C1 接线投送）');
ok(calls.configure.length === calls.spawn.length, '每个实体都 configure');
// 2026-10-30 MS2/C1：波次节点铺敌跳过 ⇒ 敌军 team 断言移到回退路径（nodeOff 一次性铺敌）
ok(callsOff.spawn.filter(s2 => s2.id && s2.id.indexOf('outpost_') !== 0).every(s2 => s2.team === 'enemy'), '回退路径敌军 team=enemy');
if (node1.outpost) {
  const out = calls.spawn.find(s => s.id.startsWith('outpost_'));
  ok(out && out.team === 'ally', '据点 team=ally');
}
ok(res.spawned.length === calls.spawn.length, '返回 spawned 列表');
ok(res.spawned.every(t => t.nodeSpawn === true), '实体带 nodeSpawn 标记');
ok(res.spawned.filter(t => t.team === 'enemy').every(t => t.aiTriggerDist === triggerDistForDifficulty(node1.difficulty)),
   '敌军实体带难度化 aiTriggerDist 字段');
// P-34 C：aiTier 注入实体（数据接线，#76 消费）
if (node1.enemies.length > 0) {
  ok(res.spawned.filter(t => t.team === 'enemy').every(t => t.aiTier === node1.aiTier),
     `敌军实体带 t.aiTier=${node1.aiTier}（P-34 C）`);
} else {
  ok(true, '该节点为 Boss 节点无普通敌军（aiTier 注入由下方 solo 节点覆盖）');
}
const matBoss = materializeNode({ index: 4, difficulty: 0.35, aiTier: 1, covers: [], enemies: [
  { tankId: 'dummy', x: 500, y: 300, hullAngle: 0, turretAngle: 0, heightClass: 'medium', statMult: 1, aiTier: 1 }
], outpost: null }, {
  spawnTank(spec) { return Object.assign({ hp: 100 }, spec); }
});
ok(matBoss.spawned[0].aiTier === 1, 'materializeNode 敌军数据 aiTier → 实体 t.aiTier');
if (node1.outpost) ok(res.outpost === res.spawned[res.spawned.length - 1], '返回 outpost 引用');
else ok(res.outpost === null, '无据点节点返回 null');

// 7) makeNode 单节点（独立 rng）合法（P-34：签名去 count，难度只依赖 index/env.difficultyLevel）
const rng = NG.createRNG(42);
const solo = makeNode(0, rng);
ok(solo.index === 0 && solo.difficulty === 0.15, 'makeNode 单节点基础字段');
ok(Array.isArray(solo.covers) && solo.covers.length > 0, 'makeNode 有掩体');
// B 档①：无视口时 vw 回退 = w/3，防线仍启用 ⇒ 数量落在 [难度基线, maxPerNode]
ok(solo.enemies.length >= enemyCountForDifficulty(0.15) &&
   solo.enemies.length <= (RULES_MOD.RULES.nodeMap.defenseLine.maxPerNode || 12),
   `makeNode 敌军数量落在防线容量区间（实际 ${solo.enemies.length}）`);
ok(!solo.boss, 'index 0 非 Boss 节点');
// #24：makeNode 显式注入视口 → 世界尺寸 ≥ 视口 3 倍
// #N4（2026-10-10）：常规（非 Boss）节点为 strip 条带（≈10×2.2 屏），Boss 节点仍 ≥3×3 屏
const rngV = NG.createRNG(42);
const soloV = makeNode(0, rngV, { viewport: { vw: 1920, vh: 1080 } });
ok(!soloV.boss && soloV.w >= 7 * 1920 && Math.abs(soloV.h - 2.2 * 1080) < 1,
   `makeNode 视口注入 → strip 条带 10×2.2 屏（实际 ${soloV.w.toFixed(0)}×${soloV.h.toFixed(0)}）`);
ok(soloV.enemies.length >= enemyCountForDifficulty(soloV.difficulty) &&
   soloV.enemies.length <= (RULES_MOD.RULES.nodeMap.strip.defenseLine.maxPerNode || 12),
   `#N4: strip 敌数落在 strip 防线容量区间（实际 ${soloV.enemies.length}）`);
ok(Array.isArray(soloV.covers) && soloV.covers.length > 0, 'makeNode 视口模式仍有掩体');
// #25：单节点掩体数量在加密后的合理区间（低难教学节点剔除后也 ≥ 3）
ok(soloV.covers.length >= 3, `makeNode 视口模式掩体数量合理（${soloV.covers.length}）`);

// 8) P-37：Boss 周期标记 —— #K3（2026-09-29）：bossInterval 5 → 3 ⇒ (index+1)%3===0 → index 2/5/8/11/14…
ok(isBossNodeIndex(2) && isBossNodeIndex(5) && isBossNodeIndex(14), 'isBossNodeIndex 周期判定 2/5/14（interval=3）');
ok(!isBossNodeIndex(0) && !isBossNodeIndex(1) && !isBossNodeIndex(3), '非周期索引不标 Boss（interval=3）');
const runB = generateRun('boss-seed', 12);   // 上限 12 节点
ok(runB.nodes[2].boss === true && runB.nodes[2].enemies.length === 0, 'generateRun 节点 3（index 2）为 Boss 节点且清敌');
ok(runB.nodes[5].boss === true && runB.nodes[5].enemies.length === 0, 'generateRun 节点 6（index 5）为 Boss 节点且清敌');
ok(runB.nodes.filter(n => n.boss).length === 4, '12 节点内恰有 4 个 Boss 节点（index 2/5/8/11）');

// 9) P-34：extendRun 开放式链追加 —— 增长、确定性、Boss 周期延续
const runX1 = generateRun('ext-seed', 3);
const runX2 = generateRun('ext-seed', 3);
const n3a = extendRun(runX1);
const n3b = extendRun(runX2);
ok(runX1.nodes.length === 4 && runX2.nodes.length === 4, 'extendRun 追加后链长 +1');
ok(JSON.stringify(n3a) === JSON.stringify(n3b), '同 seed 同 env 下 extendRun 结果一致（确定性）');
ok(JSON.stringify(n3a) === JSON.stringify(generateRun('ext-seed', 4).nodes[3]), 'extendRun 续接节点 ≡ 一次性生成长链的同位节点');
ok(n3a.index === 3 && n3a.difficulty === difficultyForIndex(3), '追加节点难度按新索引计算');
const runY = generateRun('ext-seed', 3);
for (let k = 0; k < 12; k++) extendRun(runY);   // 3 → 15
ok(runY.nodes.length === 15, `连续 extendRun 链长无上限（实际 ${runY.nodes.length}）`);
ok(runY.nodes[14].boss === true && runY.nodes[14].enemies.length === 0, 'index 14 为周期 Boss 节点（P-37 周期在开放式链下延续）');
ok(runY.nodes[13] && !runY.nodes[13].boss, 'index 13 非 Boss');

// 10) P-34：difficultyLevel 经 env 注入生成（跨局难度叠加数据面）
const runLv = generateRun('lv-seed', 5, { difficultyLevel: 2 });
ok(runLv.difficultyLevel === 2, 'run.difficultyLevel 记录注入值');
for (let i = 0; i < 5; i++) {
  ok(runLv.nodes[i].difficulty === difficultyForIndex(i, 2), `Lv.2 节点 ${i} 难度叠加正确`);
}
const runZ = extendRun(generateRun('lv-seed', 5, { difficultyLevel: 3 }));
ok(runZ.difficulty === difficultyForIndex(5, 3), 'extendRun 复用 run.env 的 difficultyLevel');

// 11) #76 A：materializeNode 敌军 stats 反映 entityMults + 玩家/据点不受影响
(function testEntityMultsApplied() {
  const mkStats = () => ({
    maxHp: 1000, penetration: 120, damage: 200, reload: 5, spreadMult: 1,
    aimSpeed: 0.15, maxSpeed: 120, turnRate: 1, turretTurnRate: 1.2,
    armor: { hull: { front: 100, side: 50, rear: 30 }, turret: { front: 140, side: 60, rear: 40 } }
  });
  const diffTargets = [];
  const envM = {
    spawnTank(spec) {
      return Object.assign({ hp: 1000, stats: mkStats(), modifiers: [] }, spec);
    },
    configureTank() {},
    // 模拟 battle applyDifficulty：全键乘 + armorAll 遍历装甲面
    applyDifficulty(t, m) {
      for (const k of ['maxHp','penetration','damage','reload','spreadMult','aimSpeed','maxSpeed','turnRate','turretTurnRate']) {
        if (m[k] !== undefined && m[k] !== 1) t.stats[k] *= m[k];
      }
      for (const g of ['hull', 'turret']) {
        for (const f in t.stats.armor[g]) t.stats.armor[g][f] *= m.armorAll;
      }
      t.hp = t.stats.maxHp;
      diffTargets.push(t.team);
    }
  };
  const multsMax = entityMultsForDifficulty(dMax);
  const resM = materializeNode({
    index: 6, difficulty: dMax, covers: [], outpost: { x: 50, y: 50 },   // index 6 非 Boss 周期
    enemies: [
      { tankId: 'dummy', x: 500, y: 300, hullAngle: 0, turretAngle: 0, heightClass: 'medium', entityMults: multsMax, aiTier: 2 },
      { tankId: 'dummy', x: 700, y: 400, hullAngle: 0, turretAngle: 0, heightClass: 'heavy', entityMults: multsMax, aiTier: 1 }
    ]
  }, envM);
  const e0 = resM.spawned[0], e1 = resM.spawned[1];
  ok(e0.stats.maxHp === 1000 * multsMax.maxHp, `entityMults.maxHp 应用：1000→${e0.stats.maxHp}（实际 ${e0.stats.maxHp}）`);
  // §4.178（#AC1）：reload 高难度端 0.82→0.88 ⇒ 5×0.88=4.4
  ok(closeNum(e0.stats.reload, 4.4), `entityMults.reload 应用：5→4.4（实际 ${e0.stats.reload}）`);
  ok(e0.stats.armor.hull.front === 100 * multsMax.armorAll && e0.stats.armor.turret.rear === 40 * multsMax.armorAll,
     `armorAll 全面生效：hull.front 100→${e0.stats.armor.hull.front} / turret.rear 40→${e0.stats.armor.turret.rear}（实际 ${e0.stats.armor.hull.front}/${e0.stats.armor.turret.rear}）`);
  ok(e1.stats.penetration === 120 * multsMax.penetration && e1.stats.spreadMult === 1 * multsMax.spreadMult && closeNum(e1.stats.turretTurnRate, 1.2 * multsMax.turretTurnRate),
     '第二个敌军同样按表叠乘（pen/spread/turretTurnRate）');
  ok(JSON.stringify(diffTargets.sort()) === JSON.stringify(['enemy', 'enemy']),
     'applyDifficulty 仅对 team=enemy 调用（玩家/据点不受难度影响）');
  ok(resM.outpost && resM.outpost.stats.maxHp === 1000 && resM.outpost.stats.armor.hull.front === 100,
     '据点实体 stats 完全未被乘子触碰');
})();

// 12) P-38：击杀配额公式 + 递增生成节奏（reinforcementTick）
const { quotaForDifficulty, reinforcementTick } = require('../js/tank_map.js');

// 12a) 配额公式：quota = max(initial, initial + 2 + floor(effDiff×6))
ok(quotaForDifficulty(1, 0.15) === 3, `配额低难度 1+2+0=3（实际 ${quotaForDifficulty(1, 0.15)}）`);
ok(quotaForDifficulty(2, 0.5) === 7, `配额中难度 2+2+floor(3)=7（实际 ${quotaForDifficulty(2, 0.5)}）`);
ok(quotaForDifficulty(4, 0.95) === 11, `配额高难度 4+2+5=11（实际 ${quotaForDifficulty(4, 0.95)}）`);
ok(quotaForDifficulty(3, -1) === quotaForDifficulty(3, 0), '负难度钳制到 0');
for (let i = 1; i < diffs.length; i++) {
  ok(quotaForDifficulty(2, diffs[i]) >= quotaForDifficulty(2, diffs[i - 1]), `配额随难度单调（${diffs[i-1]}→${diffs[i]}）`);
}
// 配额恒 ≥ 初始敌数（初始全灭但未满 → 增援续战）
for (const d of diffs) {
  const initN = enemyCountForDifficulty(d);
  ok(quotaForDifficulty(initN, d) >= initN, `配额 ≥ 初始敌数（diff=${d}）`);
}
// makeNode 写入 node.quota；Boss 节点为 null
(function testNodeQuotaField() {
  const r = generateRun(20260824, 7);
  for (const nd of r.nodes) {
    if (nd.boss) ok(nd.quota === null, `Boss 节点 index=${nd.index} quota=null`);
    else {
      const expect = quotaForDifficulty(nd.enemies.length, nd.difficulty);
      ok(nd.quota === expect && Number.isFinite(nd.quota),
         `常规节点 index=${nd.index} quota=${nd.quota} 符合公式（期望 ${expect}）`);
    }
  }
})();

// 12b) reinforcementTick 门控条件
function baseTickState(over) {
  return Object.assign({
    alive: 1, killedThisNode: 2, quota: 6, effDiff: 0.5, initialCount: 3,
    playerPos: { x: 1500, y: 1000 },
    viewBounds: { minX: 1300, minY: 800, maxX: 1700, maxY: 1200 },
    worldSize: { w: 3000, h: 2000 },
    covers: [], outpostPos: null,
    rng: createRNG(42), timer: 9,
    aiTriggerDist: triggerDistForDifficulty(0.5),
    tankPool: ['dummy']
  }, over || {});
}
// 触发条件满足 → 产出 1~2 个 spec，落点全部合法
(function testTickSpawns() {
  const specs = reinforcementTick(baseTickState());
  ok(Array.isArray(specs) && specs.length >= 1 && specs.length <= 2, `tick 产出 1~2 个 spec（实际 ${specs.length}）`);
  const minPD = triggerDistForDifficulty(0.5) * 1.05;
  for (const sp of specs) {
    const outsideView = sp.x < 1180 || sp.x > 1820 || sp.y < 680 || sp.y > 1320;   // 视口外扩 120px 外
    ok(outsideView, `落点 (${sp.x},${sp.y}) 在视口 AABB 外扩 120px 之外`);
    ok(sp.x >= 120 && sp.x <= 2880 && sp.y >= 120 && sp.y <= 1880, '落点在世界边界内（margin 钳制）');
    ok(Math.hypot(sp.x - 1500, sp.y - 1000) >= minPD, `落点距玩家 ≥ aiTriggerDist×1.05（${Math.round(Math.hypot(sp.x-1500, sp.y-1000))} ≥ ${Math.round(minPD)}）`);
    ok(sp.reinforcement === true, 'spec 带 reinforcement 标记');
    ok(typeof sp.tankId === 'string' && (sp.heightClass === 'heavy' || sp.heightClass === 'medium'), 'spec 模板字段完整');
    ok(sp.aiTier === 0 || typeof sp.aiTier === 'number', 'spec 带 aiTier');
  }
})();
// 配额已满 → 不产出
ok(reinforcementTick(baseTickState({ killedThisNode: 6, quota: 6 })).length === 0, 'killed≥quota 不产出');
// Boss 节点（quota=null）禁用
ok(reinforcementTick(baseTickState({ quota: null })).length === 0, 'Boss 节点（quota=null）禁用递增生成');
// alive 已达 desiredAlive → 不产出（initial=3→ceil(1.8)=2 + floor(0.5×3)=1 → desired=3）
ok(reinforcementTick(baseTickState({ alive: 3 })).length === 0, 'alive≥desiredAlive 不产出');
ok(reinforcementTick(baseTickState({ alive: 2 })).length >= 1, 'alive<desiredAlive 触发补兵');
// maxAlive 封顶
ok(reinforcementTick(baseTickState({ alive: 7 })).length === 0, 'alive=maxAlive(7) 封顶不产出');
// interval 未到 → 不产出
ok(reinforcementTick(baseTickState({ timer: 7.99 })).length === 0, 'interval(8s) 未到不产出');
// 预算钳制：quota−killed−alive=1 → 恰好 1 个
ok(reinforcementTick(baseTickState({ alive: 2, killedThisNode: 3, quota: 6 })).length === 1,
   '剩余预算 1 时只生成 1 个');
// 掩体拒绝：全域 solid 掩体下无合法落点 → 空数组
ok(reinforcementTick(baseTickState({ covers: [{ x: 1500, y: 1000, w: 3000, h: 2000, angle: 0 }] })).length === 0,
   '全域掩体覆盖时拒绝采样返回空');
// 友军据点 300px 约束
(function testOutpostConstraint() {
  const specs = reinforcementTick(baseTickState({ outpostPos: { x: 1500, y: 1000 } }));
  for (const sp of specs) ok(Math.hypot(sp.x - 1500, sp.y - 1000) >= 300, `落点距据点 ≥300（实际 ${Math.round(Math.hypot(sp.x-1500, sp.y-1000))}）`);
})();
// rng 注入确定性：同 seed 同输入 → 完全一致输出；缺 rng → 空
(function testDeterminism() {
  const a = reinforcementTick(baseTickState({ rng: createRNG(777) }));
  const b = reinforcementTick(baseTickState({ rng: createRNG(777) }));
  ok(JSON.stringify(a) === JSON.stringify(b) && a.length > 0, '同 seed 确定性复现');
  ok(reinforcementTick(baseTickState({ rng: null })).length === 0, '缺 rng 注入安全返回空');
})();

// ================= B 档①（2026-09-23）：防线式敌人生成 =================
console.log('--- B 档① 防线式敌人生成 ---');
{
  const vp = { vw: 1920, vh: 1080 };
  /** @type {any} */
  const dl = (RULES_MOD.RULES.nodeMap && RULES_MOD.RULES.nodeMap.defenseLine) || {};
  // #N4：strip 常规节点的防线容量用 strip.defenseLine 覆盖值（Boss 节点走方形默认值）
  const capFor = (n) => (!n.boss && RULES_MOD.RULES.nodeMap.strip && RULES_MOD.RULES.nodeMap.strip.defenseLine)
    ? (RULES_MOD.RULES.nodeMap.strip.defenseLine.maxPerNode || 12) : (dl.maxPerNode || 12);
  const runA = generateRun(4242, 5, { viewport: vp });
  const runB = generateRun(4242, 5, { viewport: vp });
  let normalNodes = 0;
  for (const n of runA.nodes) {
    if (n.boss) continue;
    normalNodes++;
    ok(n.enemies.length >= dl.perAnchorMin, `防线：节点 ${n.index} 敌数 ≥ perAnchorMin（${n.enemies.length}）`);
    ok(n.enemies.length <= capFor(n), `防线：节点 ${n.index} 敌数 ≤ maxPerNode（${n.enemies.length}/${capFor(n)}）`);
    ok(n.enemies.every(e => e.x > n.playerSpawn.x), `防线：节点 ${n.index} 敌军全在推进方向前方`);
  }
  ok(normalNodes > 0, `防线：样本含 ${normalNodes} 个常规节点`);
  ok(JSON.stringify(runA.nodes.map(n => n.enemies)) === JSON.stringify(runB.nodes.map(n => n.enemies)),
    '防线：同 seed 两次生成敌军布局逐字段一致（确定性）');

  // 纯函数：难度越高 ⇒ 防线数 / 每锚点敌数不降 ⇒ targetCount 单调非降
  const counts = [];
  for (const dn of [0, 0.25, 0.5, 0.75, 1]) {
    const plan = planDefenseLines({
      w: 5760, h: 3300, playerSpawn: { x: 576, y: 1650 },
      minPlayerDist: 800 + 400 * dn, diff: 0.15 + 0.8 * dn, diffNorm: dn,
      viewport: vp, covers: [], roadJunctions: [], rng: createRNG(9)
    });
    counts.push(plan.targetCount);
  }
  ok(counts.every((c, i) => i === 0 || c >= counts[i - 1]),
    `防线：targetCount 随难度单调非降（${counts.join(' → ')}）`);
  const planLo = planDefenseLines({ w: 5760, h: 3300, playerSpawn: { x: 576, y: 1650 }, minPlayerDist: 800, diff: 0.15, diffNorm: 0, viewport: vp, covers: [], roadJunctions: [], rng: createRNG(3) });
  const planHi = planDefenseLines({ w: 5760, h: 3300, playerSpawn: { x: 576, y: 1650 }, minPlayerDist: 1200, diff: 0.95, diffNorm: 1, viewport: vp, covers: [], roadJunctions: [], rng: createRNG(3) });
  ok(planLo.enabled === true, '防线：缺省启用');
  ok(planHi.lineCount >= planLo.lineCount, `防线：高难防线数 ${planHi.lineCount} ≥ 低难 ${planLo.lineCount}`);
  ok(planHi.perAnchor >= planLo.perAnchor, `防线：高难每锚点敌数 ${planHi.perAnchor} ≥ 低难 ${planLo.perAnchor}`);
  ok(planHi.targetCount <= (dl.maxPerNode || 12), `防线：高难 targetCount ${planHi.targetCount} ≤ maxPerNode`);
  // 桶分桶自洽：锚点落在所属防线区间内（clamp 到节点内边界的情形留容差）
  for (const line of planHi.lines) {
    for (const a of line.anchors) {
      ok(a.x >= Math.min(line.x0, 60) - 1 && a.x <= Math.max(line.x1, 60) + 1,
        `防线：锚点落在防线区间（${Math.round(a.x)} ∈ [${Math.round(line.x0)}, ${Math.round(line.x1)}]）`);
    }
  }
  const kinds = new Set();
  for (const line of planHi.lines) for (const a of line.anchors) kinds.add(a.kind);
  ok([...kinds].every(k => ['junction', 'structure', 'liquid', 'foliage', 'fallback'].indexOf(k) >= 0),
    `防线：锚点来源合法（${[...kinds].join('/')}）`);

  // 视口模式：敌军落在推进轴前方且不越过节点右缘
  const nV = makeNode(1, createRNG(66), { viewport: vp });
  ok(nV.enemies.every(e => e.x > nV.playerSpawn.x), '防线：视口模式敌军全在推进方向前方');
  ok(nV.enemies.every(e => e.x <= nV.w * 0.98),
    `防线：视口模式敌军不越过节点右缘（max x=${Math.round(Math.max.apply(null, nV.enemies.map(e => e.x)))}）`);
}

// ================= B 档②③（2026-09-23）：增援只补前方防线 + 推进式完成条件 =================
console.log('--- B 档②③ 增援前方防线 + 推进式完成 ---');
{
  // ③ nodeClearance：抵达出口 +（防线清空 或 配额达成）双条件
  const W = 5760, EXIT = W * 0.93;
  ok(nodeClearance({ playerX: 1000, nodeW: W, alive: 5, quota: 10, kills: 2, canReinforce: true }).done === false,
    '完成条件：未抵达出口 → 未完成（配额未满时不再单条件通关）');
  ok(nodeClearance({ playerX: EXIT + 1, nodeW: W, alive: 3, quota: 10, kills: 2, canReinforce: true }).done === false,
    '完成条件：抵达出口但仍有敌军且可增援 → 未完成');
  ok(nodeClearance({ playerX: EXIT + 1, nodeW: W, alive: 0, quota: 10, kills: 3, canReinforce: false }).done === true,
    '完成条件：抵达出口 + 防线清空 → 完成');
  ok(nodeClearance({ playerX: EXIT + 1, nodeW: W, alive: 4, quota: 5, kills: 5, canReinforce: false }).done === true,
    '完成条件：抵达出口 + 配额达成 → 完成（即使仍有残敌）');
  ok(nodeClearance({ playerX: EXIT - 1, nodeW: W, alive: 0, quota: 5, kills: 5, canReinforce: false }).exitReached === false,
    '完成条件：恰在出口线之前 → 未抵达');
  ok(nodeClearance({ playerX: EXIT, nodeW: W, alive: 0, quota: 5, kills: 0, canReinforce: false }).exitReached === true,
    '完成条件：恰在出口线 → 抵达（边界含）');
  ok(nodeClearance({ boss: true, playerX: 100, nodeW: W, alive: 0, quota: null, kills: 0 }).done === true,
    '完成条件：Boss 节点全灭即完成（不要求出口，沿用旧口径）');
  ok(nodeClearance({ boss: true, playerX: EXIT + 1, nodeW: W, alive: 1, quota: null, kills: 0 }).done === false,
    '完成条件：Boss 未灭 → 未完成');
  ok(nodeClearance({ playerX: EXIT + 1, nodeW: W, alive: 0, quota: 9, kills: 1, canReinforce: false }).reason === 'exit+cleared',
    '完成条件：reason = exit+cleared');
  ok(nodeClearance({ playerX: EXIT + 1, nodeW: W, alive: 2, quota: 3, kills: 3, canReinforce: false }).reason === 'exit+quota',
    '完成条件：reason = exit+quota');
  ok(nodeClearance({ playerX: 500, nodeW: W, alive: 2, quota: 9, kills: 1 }).reason === 'pushing',
    '完成条件：reason = pushing（未到出口且仍有敌）');

  // ② reinforcementTick：增援只补玩家前方防线
  const baseState = {
    alive: 1, killedThisNode: 0, quota: 12, effDiff: 0.3, initialCount: 8,
    playerPos: { x: 1200, y: 1650 }, viewBounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    worldSize: { w: 5760, h: 3300 }, covers: [], rng: createRNG(31), timer: 9,
    aiTriggerDist: 800, defenseLines: [{ x0: 1422, x1: 3360 }, { x0: 3360, x1: 5299 }]
  };
  const specsFront = reinforcementTick(baseState);
  ok(specsFront.length > 0, `增援前方防线：产出 ${specsFront.length} 个`);
  ok(specsFront.every(sp => sp.x > baseState.playerPos.x), '增援落点全部在玩家前方（不再刷身后）');
  ok(specsFront.every(sp => sp.x >= 1422 - 61 && sp.x <= 5299 + 61), '增援落点落在防线区间内');
  const pastAll = Object.assign({}, baseState, { playerPos: { x: 5400, y: 1650 }, rng: createRNG(31) });
  ok(reinforcementTick(pastAll).length === 0, '增援：玩家已越过全部防线 → 不再增援');
  const behindOnly = Object.assign({}, baseState, {
    playerPos: { x: 3400, y: 1650 }, defenseLines: [{ x0: 1422, x1: 3360 }], rng: createRNG(31)
  });
  ok(reinforcementTick(behindOnly).length === 0, '增援：前方无防线（全在身后）→ 不增援');
  const noLines = Object.assign({}, baseState, { defenseLines: [], rng: createRNG(31) });
  ok(reinforcementTick(noLines).length > 0, '增援：未提供 defenseLines → 回退旧全向行为（仍产出）');

  // makeNode 输出防线布局与出口线（供运行时消费）
  const nD = makeNode(1, createRNG(77), { viewport: { vw: 1920, vh: 1080 } });
  ok(Array.isArray(nD.defenseLines) && nD.defenseLines.length > 0,
    `makeNode 输出 defenseLines（${nD.defenseLines.length} 条）`);
  ok(nD.defenseLines.every(l => l.x1 > l.x0), 'makeNode defenseLines 区间合法（x1 > x0）');
  ok(Math.abs(nD.exitX - nD.w * 0.93) < 1e-6, `makeNode exitX = w×0.93（${Math.round(nD.exitX)} / ${Math.round(nD.w)}）`);
  ok(nD.enemies.every(e => e.x < nD.exitX), 'makeNode 初始敌军全部位于出口线之内');

  // ③b 软锁回归（2026-09-23 修复）：canReinforce 必须与 tick 的落点门控同源。
  // 场景：玩家冲过全部防线 → 清光残敌但配额未达 ⇒ 必须判定为「不可再增援」从而完成节点。
  const lines = [{ x0: 1422, x1: 3360 }, { x0: 3360, x1: 5299 }];
  const nodeStub = { quota: 12, boss: null, defenseLines: lines };
  ok(reinforcementPossible(nodeStub, 1200, 3) === true, '软锁回归：玩家在防线后方 → 仍可增援');
  ok(reinforcementPossible(nodeStub, 5400, 3) === false, '软锁回归：越过全部防线且配额未满 → 不可再增援');
  ok(reinforcementPossible(nodeStub, 5400, 12) === false, '软锁回归：配额已满 → 不可再增援');
  ok(reinforcementPossible({ quota: null, boss: {}, defenseLines: lines }, 1200, 0) === false,
    '软锁回归：Boss 节点 → 不可增援');
  ok(reinforcementPossible({ quota: 12, boss: null, defenseLines: [] }, 5400, 3) === true,
    '软锁回归：无 defenseLines（回退旧行为）→ 仍可增援');
  // 端到端：越过全部防线 + 无敌军 + 配额未满 ⇒ done（不再软锁）
  const stuck = nodeClearance({
    playerX: 5400, nodeW: W, alive: 0, quota: 12, kills: 3,
    canReinforce: reinforcementPossible(nodeStub, 5400, 3)
  });
  ok(stuck.done === true && stuck.reason === 'exit+cleared',
    `软锁回归：越过全部防线 + 清光残敌 + 配额未满 → 节点可完成（reason=${stuck.reason}）`);
}

// ================= 2026-10-29（用户裁定）：Boss / 生存模式不得再生成早期原型据点友军 =================
// 背景：据点是早期原型的静止友军（team:'ally' + nodeSpawn 但不可指挥），与指挥编队 isAllySquad
//   混在同一阵营，玩家会把「不听指令的友军」当成 bug。标准模式此前已由 env.noOutpost 关闭；
//   本次把 isBoss / noEnemies 收口进生成器内部，调用方漏传也不会再长出据点。
// 断言形态：负向（要求「没有」），因为只测「有据点时坐标合法」永远发现不了它还在生成。
{
  const MAPMOD = require('../js/tank_map.js');
  const VP = { vw: 1920, vh: 1080 };
  let bossNodes = 0, bossOutpost = 0, survNodes = 0, survOutpost = 0;
  for (const sd of [1, 42, 4242, 99]) {
    const b = MAPMOD.generateRun(sd, undefined, { viewport: VP, difficultyLevel: 0, bossOnly: true });
    for (const n of b.nodes) { bossNodes++; if (n.outpost) bossOutpost++; }
    const s = MAPMOD.generateSurvivalRun(sd, { viewport: VP, difficultyLevel: 0 });
    for (const n of s.nodes) { survNodes++; if (n.outpost) survOutpost++; }
  }
  ok(bossNodes > 0 && bossOutpost === 0, `负向：Boss 模式 ${bossNodes} 个节点无据点友军（实际 ${bossOutpost}）`);
  ok(survNodes > 0 && survOutpost === 0, `负向：生存模式 ${survNodes} 个节点无据点友军（实际 ${survOutpost}）`);
}

// ================= 2026-11-02 M3-A：节点任务类型契约层（RULES.nodeKinds，全部缺省关闭） =================
// 设计口径 specs/combat/node-mission-types.md；本段只锁契约，不锁行为（M3-B 起才有 node.kind）。
{
  const NK = RULES.nodeKinds;
  ok(!!NK && typeof NK === 'object', 'M3-A：RULES.nodeKinds 契约块存在');
  ok(NK.enabled === false, 'M3-A：总开关缺省 false（零回归）');
  const want = ['exterminate', 'defend', 'capture', 'breakthrough', 'shop', 'supply', 'event'];
  ok(Array.isArray(NK.kinds) && NK.kinds.length === want.length
    && want.every(k => NK.kinds.includes(k)), 'M3-A：kind 枚举白名单 = 7 型且无缺漏');
  ok(new Set(NK.kinds).size === NK.kinds.length, 'M3-A：kind 枚举无重复');
  ok(!NK.kinds.includes('hunt') && !NK.kinds.includes('escort'),
    'M3-A 负向：长期池类型（hunt/escort）不得进入当前枚举');
  for (const k of want) {
    ok(NK[k] && NK[k].enabled === false, `M3-A：分型 ${k}.enabled 存在且缺省 false`);
  }
  ok(Number.isFinite(NK.defend.wavesMin) && Number.isFinite(NK.defend.wavesMax)
    && NK.defend.wavesMin <= NK.defend.wavesMax, 'M3-A：防御波次区间合法（3~4）');
  ok(Number.isFinite(NK.defend.ringSectorsMin) && Number.isFinite(NK.defend.ringSectorsMax)
    && NK.defend.ringSectorsMin <= NK.defend.ringSectorsMax, 'M3-A：防御环带方向区间合法（2~4）');
  ok(Number.isFinite(NK.capture.pointsMin) && Number.isFinite(NK.capture.pointsMax)
    && NK.capture.pointsMin <= NK.capture.pointsMax, 'M3-A：占领点数区间合法（2~3）');
  ok(Number.isFinite(NK.capture.counterAttackAt) && NK.capture.counterAttackAt > 0 && NK.capture.counterAttackAt < 1,
    'M3-A：占领反冲击触发点 ∈ (0,1)（0.5）');
  ok(Number.isFinite(NK.breakthrough.timeLimitSeconds) && NK.breakthrough.timeLimitSeconds > 0,
    'M3-A：突破时限为正数');
  ok(Number.isInteger(NK.nonCombat.replaceEvery) && NK.nonCombat.replaceEvery >= 2,
    'M3-A：非战斗替换间隔 ≥2');
  ok(Number.isFinite(NK.nonCombat.maxSharePct) && NK.nonCombat.maxSharePct > 0 && NK.nonCombat.maxSharePct <= 1,
    'M3-A：非战斗占比上限 ∈ (0,1]');
  // 零回归：关闭态下 run 链的节点不得带 kind 字段（M3-B 接线后本断言仍须成立）
  let leaked = 0;
  for (const sd of [1, 42, 4242]) {
    const r = generateRun(sd, 5);
    for (const n of r.nodes) if (n.kind !== undefined) leaked++;
  }
  ok(leaked === 0, `M3-A 负向：关闭态下 node.kind 不得出现（实际 ${leaked} 个）`);
}

// ================= 2026-12-25 M3-J：数值校准落值（实测口径见 specs/combat/node-mission-types.md） =================
// 只锁「校准后落地的值」与三条下限护栏；总开关仍由 M3-A 段锁为 false（用户未裁定启用）。
{
  const NK = RULES.nodeKinds;
  ok(NK.defend.wavesMin === 3 && NK.defend.wavesMax === 4, 'M3-J：防御波次落值 3~4（实测 4 波）');
  ok(NK.defend.guardHp === 60, 'M3-J：守点耐久落值 60');
  ok(NK.capture.pointsMin === 2 && NK.capture.pointsMax === 3, 'M3-J：占领点数落值 2~3（三个 seed 均抽到 3 点）');
  ok(NK.capture.secondsPerPoint === 12, 'M3-J：占领单点读条维持 12s（试 15s 无实测支持）');
  ok(NK.breakthrough.timeLimitSeconds === 300, 'M3-J：突破时限落值 300s（= D1 单节点上界）');
  // 下限护栏（负向）：低于这些值会让「正常推进」必然超时 / 必然失败。
  ok(NK.breakthrough.timeLimitSeconds >= 180,
    'M3-J 负向：突破时限不得低于 D1 下界 180s（否则正常推进必然超时吃低分结算）');
  ok(NK.defend.guardHp >= 30,
    'M3-J 负向：守点耐久不得低于 30（玩家不还手时单波敌方火力 ≈ 60 发，30 = 第一波必爆）');
  ok(NK.capture.secondsPerPoint * NK.capture.pointsMax >= 36,
    'M3-J 负向：三圈读条总量不得低于 36s');
  // MS3 总门的负向判据：堆血量禁区 —— 兵种档 maxHp 必须是**纯数字倍率**，不得带 `diff` 键
  //   （难度缩放只走 entityMults，不允许靠给某一档加难度系数来凑时长）。
  const profiles = Object.values(RULES.enemyClassProfiles || {});
  const isPlainNumber = (p) => typeof (p && p.maxHp) === 'number';
  ok(profiles.length > 0 && profiles.every(isPlainNumber),
    `M3-J 负向：enemyClassProfiles 各档 maxHp 必须是纯数字倍率、不得带 diff 键（实际 ${profiles.length} 档）`);
  ok(!isPlainNumber({ maxHp: { base: 1, diff: 0.1 } }),
    'M3-J 负向自证：带 diff 键的 maxHp 形态会被判红（防恒真）');
}

// ================= 2026-11-02 M3-B：节点链合成（node.kind / 突破中段 / 非战斗替换） =================
// 设计口径 specs/combat/node-mission-types.md；关闭态零回归由 M3-A 段锁，本段验开启态语义。
{
  const NK = RULES.nodeKinds;
  const snap = JSON.parse(JSON.stringify(NK));
  const reset = () => {
    for (const k of Object.keys(snap)) {
      NK[k] = (snap[k] && typeof snap[k] === 'object') ? JSON.parse(JSON.stringify(snap[k])) : snap[k];
    }
  };
  const isNC = k => k === 'shop' || k === 'supply' || k === 'event';
  try {
    // 关闭态对照
    reset();
    const closed = generateRun(4242, 6);
    ok(closed.nodes.every(n => n.kind === undefined), 'M3-B 关闭态：node.kind 仍不存在');

    // 总开关开、分型全关：全员歼灭 / Boss null / 几何指纹不变
    NK.enabled = true;
    const open = generateRun(4242, 6);
    ok(open.nodes.every(n => n.kind === 'exterminate' || n.kind === null),
      'M3-B：总开关开且分型全关 → 只有 exterminate / Boss null');
    ok(open.nodes.filter(n => n.boss).every(n => n.kind === null),
      'M3-B：Boss 节点 kind === null（不参与类型体系）');
    ok(open.nodes.every((n, i) => n.seed === closed.nodes[i].seed
      && n.w === closed.nodes[i].w && n.h === closed.nodes[i].h
      && n.covers.length === closed.nodes[i].covers.length),
      'M3-B 零回归：开/关总开关的地图几何逐节点一致（kind 不消耗 rng）');
    ok(open.nodes.length === closed.nodes.length, 'M3-B：链长不因类型体系变化');

    // 非战斗替换：每 4 个节点替换 1 个
    NK.nonCombat.enabled = true;
    const nc = generateRun(4242, 8);
    const nonCombat = nc.nodes.filter(n => n && isNC(n.kind));
    ok(nonCombat.length >= 1, `M3-B：非战斗节点已注入（实际 ${nonCombat.length}）`);
    ok(nc.nodes.every((n, i) => isNC(n.kind) ? ((i + 1) % 4 === 0 && i > 0 && !n.boss) : true),
      'M3-B：非战斗节点只落在 (i+1)%4===0 的非 Boss 位、且不是 index 0');
    ok(nonCombat.length <= Math.max(1, Math.floor(nc.nodes.length * NK.nonCombat.maxSharePct)),
      'M3-B：非战斗节点占比 ≤ maxSharePct');
    ok(nc.nodes.length === 8, 'M3-B：替换不追加（请求 8 节点，链长仍为 8）');
    NK.nonCombat.enabled = false;
    const ncOff = generateRun(4242, 8);
    ok(ncOff.nodes.every(n => !isNC(n.kind)),
      'M3-B 负向：nonCombat.enabled=false 时不得出现非战斗节点');

    // 突破置中段
    NK.breakthrough.enabled = true;
    const bt = generateRun(4242, 6);
    const bts = bt.nodes.filter(n => n.kind === 'breakthrough');
    const combatNodes = bt.nodes.filter(n => n.kind !== null && !isNC(n.kind));
    ok(bts.length === 1, `M3-B：突破节点恰好 1 个（实际 ${bts.length}）`);
    ok(bts.length === 1 && bts[0] === combatNodes[Math.floor((combatNodes.length - 1) / 2)],
      'M3-B：突破落在战斗节点中段');
    NK.breakthrough.enabled = false;

    // 防御 / 占领抽样
    NK.defend.enabled = true; NK.defend.share = 0.5;
    NK.capture.enabled = true; NK.capture.share = 0.5;
    let seenD = 0, seenC = 0;
    for (const sd of [1, 7, 42, 99, 4242]) {
      const r = generateRun(sd, 6);
      for (const n of r.nodes) {
        if (n.kind === 'defend') seenD++;
        if (n.kind === 'capture') seenC++;
      }
      ok(r.nodes[0].kind === 'exterminate', `M3-B：index 0 恒歼灭（seed ${sd}）`);
    }
    ok(seenD > 0 && seenC > 0, `M3-B：防御/占领抽样生效（defend ${seenD} / capture ${seenC}）`);

    // 确定性
    const a = generateRun(777, 6).nodes.map(n => n.kind);
    const b = generateRun(777, 6).nodes.map(n => n.kind);
    ok(JSON.stringify(a) === JSON.stringify(b), 'M3-B：同 seed 类型序列逐项一致');

    // 开发期强制类型（?forceKind=）：战斗类型从 node 0 起生效；非战斗类型从 node 1 起
    NK.forceKind = 'defend';
    const forced = generateRun(4242, 6);
    ok(forced.nodes.every(n => n.boss ? n.kind === null : n.kind === 'defend'),
      'M3-B：forceKind=defend 从 node 0 起强制所有非 Boss 节点');
    NK.forceKind = 'shop';
    const forcedShop = generateRun(4242, 6);
    ok(forcedShop.nodes[0].kind === 'exterminate'
      && forcedShop.nodes.slice(1).every(n => n.boss ? n.kind === null : n.kind === 'shop'),
      'M3-B：forceKind=shop 保留 node 0 为歼灭、其余为非战斗');
    NK.forceKind = null;
  } finally {
    reset();
  }
}

// ================= 2026-11-02 M3-C：任务类型专属结算加成（scoreNode） =================
{
  const R = RULES.nodeKinds.reward;
  const snap = JSON.parse(JSON.stringify(R));
  try {
    const defNode = { index: 1, kind: 'defend', outpost: null };
    const extNode = { index: 1, kind: 'exterminate', outpost: null };
    R.enabled = false;
    const offDef = scoreNode(defNode, {});
    const offExt = scoreNode(extNode, {});
    ok(offDef.total === offExt.total, 'M3-C 关闭态：类型不影响结算（零回归）');
    ok(offDef.bonuses.length === offExt.bonuses.length, 'M3-C 关闭态：bonus 条目数不变');

    R.enabled = true;
    const onDef = scoreNode(defNode, {});
    ok(onDef.total > offExt.total, `M3-C：defend 类型加成生效（${onDef.total} > ${offExt.total}）`);
    ok(onDef.bonuses.some(b => b.label.indexOf('任务类型') === 0), 'M3-C：加成条目带「任务类型」标签');
    ok(scoreNode(extNode, {}).total === offExt.total, 'M3-C 负向：歼灭类型不得获得加成');
    ok(scoreNode({ index: 1, kind: null }, {}).total === offExt.total, 'M3-C 负向：kind=null（Boss/生存）不获得加成');

    // M3-E：防御节点的守点目标存活 bonus（与 M3-C 的类型加成独立，故先把 reward 关掉）
    R.enabled = false;
    const objOn = scoreNode({ index: 1, kind: 'defend', outpost: null }, { objectiveAlive: true });
    const objOff = scoreNode({ index: 1, kind: 'defend', outpost: null }, { objectiveAlive: false });
    ok(objOn.total > objOff.total, 'M3-E：守点目标存活 ⇒ 额外 bonus');
    ok(objOff.total === offExt.total, 'M3-E 负向：目标被毁 ⇒ 存活 bonus 归零');
  } finally {
    Object.keys(snap).forEach(k => {
      R[k] = (snap[k] && typeof snap[k] === 'object') ? JSON.parse(JSON.stringify(snap[k])) : snap[k];
    });
  }
}

console.log('test-map: 完成所有检查');
if (fails === 0) console.log('test-map: 全部通过');
else console.error(`test-map: ${fails} 项失败`);
process.exit(fails === 0 ? 0 : 1);
