'use strict';

// tank_map.js — 线性节点链生成 + 通关奖励评分 + 节点实体化（P-08 / DEVELOPMENT.md §6 条目 6）。
// 纯逻辑模块：无 DOM / Canvas 依赖，Node 可测（module.exports 底部导出）。
// 依赖：js/tank_nodegen.js（P-05 地图元素生成器，此处只消费其 generateNode/createRNG）与
//       js/tank_rules.js 的 RULES.nodeMap 配置。
// 职责：
//   1. 一局 = 一条线性节点链（纯线性、无分支，§2.1）：generateRun 生成 count 个节点，
//      每节点难度按推进索引单调上升（难度曲线初版，§6 条目 12 的细化见该条目）；
//   2. 每节点：掩体布局（复用 generateNode，含 scale 放大到约 1:9 大世界）、敌军构成
//      （数量/重坦占比随难度）、友军据点（概率出现，远离敌军与玩家出生点）；
//   3. 通关奖励评分（§4.5 方案）：基础分 + 无伤/速通/据点存活加成；
//   4. materializeNode：把节点数据实体化进浏览器全局（covers/entities）——
//      通过显式 env 注入，Node 测试无需浏览器全局。

// ---------- 难度曲线与构成 ----------

function difficultyConfig() {
  return (typeof RULES !== 'undefined' && RULES.difficulty) ? RULES.difficulty : null;
}

/**
 * 节点难度曲线（P-13 定表；P-34 开放式节点链参数化改造）：
 * 旧公式 t=i/(count-1) 在无限延长链下失效（count 不再已知），改为索引驱动饱和曲线：
 *   base = min(curveCap, curveStart + curveSpan·min(1, index/diffSatIndex)^curvePow)
 *   eff  = min(diffMax, base + difficultyLevel × crossRunLevelBonus)   ← 跨局等级叠加
 * 参数收口 RULES.difficulty（curveStart 0.15 / curveSpan 0.8 / curvePow 1.20 /
 * diffSatIndex 12 / curveCap 0.95 / crossRunLevelBonus 0.04 / diffMax 1.15）。
 * curvePow 2026-10-01 由 1.25 下调至 1.20（用户裁定「略微提高敌人升级速度」：curvePow 越接近 1
 * 中段难度越高 ⇒ 敌人随节点升级更快；端点不变——index=0 仍 0.15、index≥diffSatIndex 仍封顶 0.95）。
 * 数值定表说明：index=12 处基础难度封顶 0.95（约等于旧 5 节点链末段强度），
 * 每次终局 difficultyLevel+1 使下一局同索引难度 +0.04，封顶 1.15（敌数/杠杆公式对 >1
 * 的 diff 已有钳制，仅 statMult 触顶 1.5）。
 * @param {number} index 节点索引（0 起）
 * @param {number} [difficultyLevel] 跨局难度等级（profile.difficultyLevel，缺省 0）
 * @returns {number} 有效难度（0~1.15）
 */
function difficultyForIndex(index, difficultyLevel) {
  const cfg = difficultyConfig() || {
    curveStart: 0.15, curveSpan: 0.8, curvePow: 1.20,
    diffSatIndex: 12, curveCap: 0.95, crossRunLevelBonus: 0.04, diffMax: 1.15
  };
  const i = Math.max(0, index);
  const sat = cfg.diffSatIndex !== undefined ? cfg.diffSatIndex : 12;
  const cap = cfg.curveCap !== undefined ? cfg.curveCap : 0.95;
  const base = Math.min(cap, cfg.curveStart + cfg.curveSpan * Math.pow(Math.min(1, i / sat), cfg.curvePow));
  const lv = (Number.isFinite(difficultyLevel) && difficultyLevel > 0) ? difficultyLevel : 0;
  const bonus = (cfg.crossRunLevelBonus !== undefined ? cfg.crossRunLevelBonus : 0.04) * lv;
  const max = cfg.diffMax !== undefined ? cfg.diffMax : 1.15;
  return Math.round(Math.min(max, base + bonus) * 100) / 100;
}

// Boss 节点判定（P-37）：每第 bossInterval 个节点为 Boss 节点
// （#K3 2026-09-29 起 interval=3 ⇒ (index+1) % 3 === 0 → index 2/5/8/11/14…）。
// makeNode 预标 node.boss=true 并清空常规敌人；Boss 具体定义由 UI 层在进入战斗时从 Boss 池懒指定。
function isBossNodeIndex(index) {
  const interval = (typeof RULES !== 'undefined' && RULES.nodeMap && RULES.nodeMap.bossInterval) || 5;
  return ((index + 1) % interval) === 0;
}

/**
 * 敌军数量：1 + floor(diff·enemyCountMax)（RULES.difficulty.enemyCountMax=4）。
 */
function enemyCountForDifficulty(diff) {
  const cfg = difficultyConfig() || {};
  const max = cfg.enemyCountMax !== undefined ? cfg.enemyCountMax : 4;
  return Math.max(1, 1 + Math.floor(Math.min(1, Math.max(0, diff)) * max));
}

// P-38 击杀配额公式（仅常规节点；Boss 节点由 makeNode 置 null）：
//   quota = max(initialCount, initialCount + quotaAddBase + floor(effDiff × quotaDiffScale))
// 参数收口 RULES.nodeMap（quotaAddBase 2 / quotaDiffScale 6）。配额恒 ≥ 初始敌数：
// 初始全灭但配额未满时，由 reinforcementTick 递增生成补兵继续战斗。
function quotaForDifficulty(initialCount, effDiff) {
  const cfg = nodeConfig();
  const init = Math.max(1, initialCount | 0);
  const addBase = cfg.quotaAddBase !== undefined ? cfg.quotaAddBase : 2;
  const diffScale = cfg.quotaDiffScale !== undefined ? cfg.quotaDiffScale : 6;
  const d = Math.max(0, Number.isFinite(effDiff) ? effDiff : 0);
  return Math.max(init, init + addBase + Math.floor(d * diffScale));
}

// AI 策略复杂度档位：floor(diff·(aiTierMax+1)) 钳到 [0, aiTierMax]
function aiTierForDifficulty(diff) {
  const cfg = difficultyConfig() || {};
  const max = cfg.aiTierMax !== undefined ? cfg.aiTierMax : 2;
  return Math.max(0, Math.min(max, Math.floor(Math.min(1, Math.max(0, diff)) * (max + 1))));
}

// 数值强度乘子（#76 A 表驱动）：原 P-13「1+(statMultMax−1)·diff 三项特判」已迁移进
// RULES.difficulty.entityMults（键值 = [diff=0 乘子, diff=diffMax 乘子]，按 diffNorm 线性插值）。
// 返回整张乘子表，materializeNode 经 env.applyDifficulty(t, mults) 叠乘到敌军 stats。
function entityMultsForDifficulty(diff) {
  const cfg = difficultyConfig() || {};
  const table = cfg.entityMults || {
    maxHp: [0.6, 2.2], penetration: [0.8, 1.5], damage: [0.8, 1.5], armorAll: [0.6, 1.3],
    reload: [1.25, 0.82], spreadMult: [1.3, 0.78], aimSpeed: [0.8, 1.35],
    maxSpeed: [0.7, 1.0], turnRate: [0.7, 1.2], turretTurnRate: [0.7, 1.25]
  };
  const diffMax = cfg.diffMax !== undefined ? cfg.diffMax : 1.15;
  const n = Math.min(1, Math.max(0, (Number.isFinite(diff) ? diff : 0) / diffMax));
  const out = {};
  for (const k in table) {
    const pair = table[k];
    if (!Array.isArray(pair) || pair.length < 2) continue;
    out[k] = Math.round((pair[0] + (pair[1] - pair[0]) * n) * 1000) / 1000;
  }
  return out;
}

// 兼容薄委托（P-13 遗留函数名）：旧语义"数值强度乘数"取表中 maxHp 档（生存端代表值）。
function statMultForDifficulty(diff) {
  return entityMultsForDifficulty(diff).maxHp;
}

// AI 有效触发距离（重设计）：triggerDistBase × lerp(1.0, triggerDistDiffMultMax, diff归一化)。
// 在实体生成时算好挂 t.aiTriggerDist，aiDecideEnemy 读实体字段（与摄像机视野彻底解耦）。
function triggerDistForDifficulty(diff) {
  const ai = (typeof RULES !== 'undefined' && RULES.ai) ? RULES.ai : {};
  const base = ai.triggerDistBase !== undefined ? ai.triggerDistBase : 700;
  const maxMult = ai.triggerDistDiffMultMax !== undefined ? ai.triggerDistDiffMultMax : 1.6;
  const d = Math.min(1, Math.max(0, diff));
  return Math.round(base * (1 + (maxMult - 1) * d));
}

/**
 * 敌军构成随节点深度（index）演进（P-43）：
 *   返回长度为 enemyCount 的 spec 数组，每元素 = { tankId, heightClass, role, elite, aiTier, entityMults }。
 *   深度信号 p 取难度归一化（难度曲线随 index 单调上升至饱和，天然体现 depth，无需 runLength）。
 *   · 早期（p 小）：重型占比低（~10%）、轻量同质；
 *   · 中期（p>0.30）：重型占比上升（~40%+）、给部分敌人标 role:'support'（仅 tag，不改战斗逻辑）；
 *   · 后期（p>0.50）：重型占比高（~75%）、并在首个敌人标 elite:true（aiTier+1 钳≤2、entityMults×1.15）。
 *   确定性：只用传入 rng，按既有 per-enemy 调用顺序（rng.choice 选 tankId）；重型/支援/精英均为确定性推导，
 *   不新增独立 rng 流、不挪到 generateNode 之前（保证种子/地形回放稳定，同 seed 两次结果逐字段一致）。
 *   两处生成路径（聚簇 + 兜底）共用同一数组，按 enemies.length 顺序消费，互不干扰。
 * @param {number} index 节点索引（0 起；保留参数，深度以 diff 体现）
 * @param {number} diff 有效难度
 * @param {any} rng createRNG 实例
 * @param {any} cfg nodeConfig()
 * @param {number} [countOverride] 实际目标敌数（防线制传入）；缺省回退难度公式
 * @param {(id: string) => boolean} [isEnemyAvailable] 阵营可用性谓词（序 8 ③，2026-12-25）：返回假 ⇒ 该 id
 *   移出抽样池。过滤只改池内容、不改 rng 调用次数（rng.choice 恒耗 1 次）⇒ 池内全可用时结果与不传谓词逐字段一致；
 *   过滤后为空 ⇒ 回退 ['dummy']（与池缺省时的既有兜底同口径），保证节点不为空
 * @returns {Array} 长度 = enemyCountForDifficulty(diff) 的 spec 数组
 */
function enemyCompositionForDepth(index, diff, rng, cfg, countOverride, isEnemyAvailable) {
  // B 档①（2026-09-23）：countOverride 供防线制传入实际目标敌数；缺省回退旧难度公式（向后兼容）。
  const count = (Number.isFinite(countOverride) && countOverride > 0)
    ? Math.round(countOverride) : enemyCountForDifficulty(diff);
  const diffCfg = difficultyConfig() || {};
  const diffMax = diffCfg.diffMax !== undefined ? diffCfg.diffMax : 1.15;
  const aiTierMax = diffCfg.aiTierMax !== undefined ? diffCfg.aiTierMax : 2;
  // 深度信号：难度归一化（0~1），随 index 单调非降（饱和于 diffSatIndex）。
  const p = Math.min(1, Math.max(0, diff / diffMax));
  // 重型目标占比：早期 ~10% → 后期 ~75%（平滑、随 index 非降）。
  const heavyRatio = Math.min(0.85, 0.10 + 0.80 * p);
  const supportDepth = p > 0.30;   // 中段起引入支援型 tag
  const eliteDepth = p > 0.50;     // 后段起首个敌人标 elite（领队）
  const rawPool = (cfg.enemyTankPool && cfg.enemyTankPool.length) ? cfg.enemyTankPool : ['dummy'];
  // 序 8 ③：阵营可用性过滤（保持原池顺序 ⇒ 全可用时 rng.choice 结果不变）
  const availPool = (typeof isEnemyAvailable === 'function') ? rawPool.filter(id => !!isEnemyAvailable(id)) : rawPool;
  const pool = availPool.length ? availPool : ['dummy'];
  const baseAiTier = aiTierForDifficulty(diff);
  const baseMults = entityMultsForDifficulty(diff);
  const heavyTarget = Math.round(heavyRatio * count);   // 重型数量（确定性，保证随 index 非降）
  const out = [];
  for (let i = 0; i < count; i++) {
    const tankId = rng.choice(pool);
    // 前 heavyTarget 个为重型（确定性分配到具体敌人，避免小样本随机抖动破坏曲线单调性）。
    const heightClass = (i < heavyTarget) ? 'heavy' : 'medium';
    // 精英仅后期首个敌人；支援型中段起、奇数序号（i%3===1）的非精英敌人，确定性不耗额外 rng。
    const elite = (i === 0 && eliteDepth);
    const role = (supportDepth && !elite && (i % 3 === 1)) ? 'support' : 'assault';
    let aiTier = baseAiTier;
    let entityMults = baseMults;
    if (elite) {
      // 精英：AI 档位 +1（钳到 aiTierMax），数值乘子各 ×1.15 并深拷贝，避免污染其他敌人。
      aiTier = Math.max(0, Math.min(aiTierMax, baseAiTier + 1));
      entityMults = {};
      for (const k in baseMults) entityMults[k] = Math.round(baseMults[k] * 1.15 * 1000) / 1000;
    }
    // P-46：纯逻辑层类别推导——tankId 无法读 json，仅按 heightClass 区分 heavy/medium；
    // light/spg 等真实 json class 由 materializeNode 后经 configureTank 覆盖（浏览器侧 deriveTankClass）。
    const tankClass = (heightClass === 'heavy') ? 'heavy' : 'medium';
    out.push({ tankId, heightClass, tankClass, role, elite, aiTier, entityMults });
  }
  return out;
}

// ---------- B 档①（2026-09-23）：防线式敌人生成 ----------
// 动机：旧实现以玩家出生点为原点做「全向环带撒簇」——敌人在四周随机分布，玩家没有推进方向感。
// 现行：沿推进轴（+x，与玩家左缘出生 w×0.10 / Boss 生成点 w×0.7 同向）把节点切成若干「防线」桶，
// 每桶取 1 个地形锚点（路口 > 结构 > 水体 / 林地簇），敌人在锚点周边成批生成。
// 因 AI 激活受 aiTriggerDist 限制，玩家通常一次只遭遇前方一条防线 ⇒ 自然形成「推进—遭遇—清剿」节奏。
// 全部为纯逻辑：只消费传入 rng，同 seed 结果确定（回放 hash 稳定）。

function defenseLineConfig() {
  const cfg = nodeConfig();
  return (cfg && cfg.defenseLine) ? cfg.defenseLine : {};
}

// 单桶内的锚点候选池（按 kind 分类，供 pickDefenseLineAnchor 抽取）
function collectDefenseAnchors(o) {
  const s = o || {};
  const covers = Array.isArray(s.covers) ? s.covers : [];
  const junctions = Array.isArray(s.roadJunctions) ? s.roadJunctions : [];
  const x0 = s.x0, x1 = s.x1;
  const inBucket = (x) => x >= x0 && x <= x1;
  const out = { junction: [], structure: [], liquid: [], foliage: [] };
  for (const j of junctions) {
    if (j && inBucket(j.x)) out.junction.push({ x: j.x, y: j.y, kind: 'junction' });
  }
  const STRUCT = ['full', 'intact', 'building', 'rock', 'ruined'];
  const LIQUID = ['water', 'river'];
  const FOLIAGE = ['tree', 'bush'];
  const foliageCells = new Map();   // 林地簇：240px 网格聚合，≥3 个成员视为一簇
  for (const c of covers) {
    if (!c || !Number.isFinite(c.x) || !inBucket(c.x)) continue;
    if (STRUCT.indexOf(c.tier) >= 0) out.structure.push({ x: c.x, y: c.y, kind: 'structure' });
    else if (LIQUID.indexOf(c.tier) >= 0) out.liquid.push({ x: c.x, y: c.y, kind: 'liquid' });
    else if (FOLIAGE.indexOf(c.tier) >= 0) {
      const key = Math.floor(c.x / 240) + ':' + Math.floor(c.y / 240);
      let cell = foliageCells.get(key);
      if (!cell) { cell = { sx: 0, sy: 0, n: 0 }; foliageCells.set(key, cell); }
      cell.sx += c.x; cell.sy += c.y; cell.n++;
    }
  }
  for (const cell of foliageCells.values()) {
    if (cell.n >= 3) out.foliage.push({ x: cell.sx / cell.n, y: cell.sy / cell.n, kind: 'foliage' });
  }
  return out;
}

// 单条防线的锚点：优先路口（anchorJunctionChance），否则结构/水体/林地簇随机取；
// 桶内无候选 ⇒ 退化到桶中心 + 纵向随机（仍钳在节点内）。
function pickDefenseLineAnchor(cands, o) {
  const s = o || {};
  const rng = s.rng, w = s.w, h = s.h;
  const clampX = (v) => Math.max(60, Math.min(w - 60, v));
  const clampY = (v) => Math.max(60, Math.min(h - 60, v));
  const other = cands.structure.concat(cands.liquid, cands.foliage);
  if (cands.junction.length && rng() < s.anchorJunctionChance) {
    const j = cands.junction[Math.floor(rng() * cands.junction.length)];
    return { x: clampX(j.x), y: clampY(j.y), kind: 'junction' };
  }
  if (other.length) {
    const c = other[Math.floor(rng() * other.length)];
    return { x: clampX(c.x), y: clampY(c.y), kind: c.kind };
  }
  return { x: clampX(s.center), y: clampY(rng.range(h * 0.22, h * 0.78)), kind: 'fallback' };
}

/**
 * 防线规划（纯逻辑、确定性）。
 * 推进轴区间 = [playerSpawn.x + max(lineMargin, minPlayerDist), w × axisTopFraction]，按「间距」等分：
 *   间距 = spacingScreens × 视口宽 × lerp(spacingDiff[0], spacingDiff[1], diffNorm)
 *   ⇒ 难度越高间距越窄 ⇒ 防线越多（受 linesMin/linesMax 约束）。
 * 总数 targetCount = 防线数 × anchorsPerLine × perAnchor，钳制到 [enemyCountForDifficulty, maxPerNode]。
 * @param {any} o { w, h, playerSpawn, minPlayerDist, diff, diffNorm, viewport:{vw,vh},
 *                  covers, roadJunctions, rng }
 * @returns {{ lines: Array<{x0,x1,center,anchors:Array<{x,y,kind}>,
 *                            lineSpots:Array<{x:number,y:number,kind:string}>}>,
 *             lineCount:number, perAnchor:number, targetCount:number, enabled:boolean }}
 */
function planDefenseLines(o) {
  const s = o || {};
  const cfg = s.cfg || defenseLineConfig();
  const w = s.w, h = s.h;
  const ps = s.playerSpawn || { x: w * 0.10, y: h / 2 };
  const rng = s.rng;
  const enabled = cfg.enabled !== false;
  const vw = (s.viewport && s.viewport.vw > 0) ? s.viewport.vw : Math.max(1, w / 3);
  const diffNorm = Math.min(1, Math.max(0, Number.isFinite(s.diffNorm) ? s.diffNorm : 0));
  const sd = Array.isArray(cfg.spacingDiff) ? cfg.spacingDiff : [1.15, 0.85];
  const spacingBase = (cfg.spacingScreens !== undefined ? cfg.spacingScreens : 0.9) * vw;
  const spacing = Math.max(160, spacingBase * (sd[0] + (sd[1] - sd[0]) * diffNorm));
  const linesMin = cfg.linesMin !== undefined ? cfg.linesMin : 2;
  const linesMax = cfg.linesMax !== undefined ? cfg.linesMax : 3;
  const perAnchorMin = cfg.perAnchorMin !== undefined ? cfg.perAnchorMin : 2;
  const perAnchorMax = cfg.perAnchorMax !== undefined ? cfg.perAnchorMax : 3;
  const anchorsPerLine = Math.max(1, cfg.anchorsPerLine || 1);
  const margin = Math.max(cfg.lineMargin !== undefined ? cfg.lineMargin : 300,
    Number.isFinite(s.minPlayerDist) ? s.minPlayerDist : 0);
  const x0 = Math.min(w * 0.92, ps.x + margin);
  const x1 = w * (cfg.axisTopFraction !== undefined ? cfg.axisTopFraction : 0.92);
  const span = Math.max(0, x1 - x0);
  const linesWanted = Math.round(linesMin + (linesMax - linesMin) * diffNorm);
  // B 档①（2026-09-23）：以「难度期望的防线数」为主（难度越高越密），仅受几何上限约束——
  // 每道防线至少 minBucketWidth 宽（≈锚点散布半径 + 余量），避免桶重叠到无意义。
  // （若用 round(span/spacing) 当上限，高难度永远拿不到 linesMax 条防线：探针实测 diff=0.95 仍为 2。）
  const minBucketWidth = 240;
  const maxLinesBySpan = span > 0
    ? Math.max(1, Math.floor(span / Math.max(minBucketWidth, spacing * 0.5))) : 1;
  const lineCount = Math.max(1, Math.min(Math.max(linesMin, linesWanted), maxLinesBySpan));
  const perAnchor = Math.max(1, Math.round(perAnchorMin + (perAnchorMax - perAnchorMin) * diffNorm));
  const lines = [];
  // 2026-10-30 MS2 复查（用户指认「要在生成地图时预先设计好 3-4 条防线，比如路口、
  //   城镇边缘、中心、树林内部等处」）：每道防线沿 **y 横向**布 spotsPerLine=5 个点位
  //   （x=防线 bucket 中心，y 从 h×0.12 到 h×0.88 均匀分布 + 抖动）。点位**就近吸附**
  //   到掩体/路口候选（collectDefenseAnchors 候选池——路口/城镇边缘/树林内部优先），
  //   无候选时保持均匀 y（后续 wall 段生成会给点位配掩体）。
  //   旧 anchorsPerLine=1 的「单锚点」产出仍保留（铺敌 targetCount 语义依赖），
  //   新增 lineSpots 供 encounter 投送与防线掩体生成消费。
  const spotsPerLine = 5;
  for (let i = 0; i < lineCount; i++) {
    const bx0 = x0 + (span * i) / lineCount;
    const bx1 = x0 + (span * (i + 1)) / lineCount;
    const anchors = [];
    if (enabled) {
      const cands = collectDefenseAnchors({
        covers: s.covers, roadJunctions: s.roadJunctions, x0: bx0, x1: bx1, w: w, h: h
      });
      for (let k = 0; k < anchorsPerLine; k++) {
        anchors.push(pickDefenseLineAnchor(cands, {
          rng: rng, w: w, h: h, center: (bx0 + bx1) / 2,
          anchorJunctionChance: cfg.anchorJunctionChance !== undefined ? cfg.anchorJunctionChance : 0.45
        }));
      }
    }
    // 防线横向点位带（encounter 投送落点；候选吸附，rng 确定性）
    const cx = (bx0 + bx1) / 2;
    const allCands = collectDefenseAnchors({
      covers: s.covers, roadJunctions: s.roadJunctions, x0: bx0, x1: bx1, w: w, h: h
    });
    const nearCands = allCands.structure.concat(allCands.junction, allCands.foliage);
    const lineSpots = [];
    for (let k = 0; k < spotsPerLine; k++) {
      let ty = h * 0.12 + (h * 0.76) * (k / (spotsPerLine - 1)) + rng.range(-40, 40);
      let tx = cx;
      // 吸附：找 150px 内最近候选（路口/结构/林地簇——「路口、城镇边缘、中心、树林内部」）
      let best = null, bd = 150;
      for (const c of nearCands) {
        const d = Math.hypot(c.x - tx, c.y - ty);
        if (d < bd) { bd = d; best = c; }
      }
      if (best) { tx = best.x; ty = best.y; }
      lineSpots.push({ x: Math.round(Math.max(60, Math.min(w - 60, tx))),
                       y: Math.round(Math.max(60, Math.min(h - 60, ty))), kind: best ? best.kind : 'open' });
    }
    lines.push({ x0: bx0, x1: bx1, center: cx, anchors: anchors, lineSpots: lineSpots });
  }
  const floorCount = enemyCountForDifficulty(Number.isFinite(s.diff) ? s.diff : 0);
  const cap = cfg.maxPerNode !== undefined ? cfg.maxPerNode : 12;
  const targetCount = enabled
    ? Math.max(1, Math.min(cap, Math.max(floorCount, lineCount * anchorsPerLine * perAnchor)))
    : floorCount;
  return { lines: lines, lineCount: lineCount, perAnchor: perAnchor, targetCount: targetCount, enabled: enabled };
}

// ---------- E1/E3 防御点（2026-11-01 PLAN §2.8.5 用户三项裁定 A/C + [C2] 选项 2） ----------

function defensePointsConfig() {
  const cfg = nodeConfig();
  return (cfg && cfg.defensePoints) ? cfg.defensePoints : {};
}

/**
 * 防御点选址（E1 本体：纯几何、确定性、**不依赖 covers**）。
 * 取代 planDefenseLines 的「bucket 均分 + covers 事后吸附」：点位在 covers 之前确定
 * （用户裁定 C = 生成顺序反转的依赖面），x 取推进轴 bucket 中心（纯几何，不耗 rng），
 * y 沿 h×0.12~0.88 均匀分布 + 共享抖动 + 逐点微抖（全部走传入 rng，同 seed 逐字节可复现）。
 * kind 一律 'open' 起步，由 backfillDefensePointKinds 在 covers 定稿后回填（[C2] 选项 2）。
 *
 * 与 planDefenseLines 的关系：false 路径（RULES.nodeMap.defensePoints.enabled=false，默认）
 * 完全不走本函数；true 时 makeNode 用本函数产出并组装 lines 兼容形状（组=防御点），
 * encounterAnchors 兼容产出「组=防御点」新语义（E2 页面消费后续批次切换）。
 *
 * @param {any} o { w, h, playerSpawn, minPlayerDist, diff, diffNorm, viewport:{vw,vh}, rng, cfg }
 *   —— 注意**没有** covers / roadJunctions 输入（E1 核心契约：选址不依赖掩体/路网）。
 * @returns {{ points:Array<{x:number,y:number,kind:string}>,
 *             buckets:Array<{x0:number,x1:number}>, pointCount:number, perPoint:number,
 *             spotsPerPoint:number, targetCount:number, spacing:number, enabled:boolean }}
 */
function planDefensePoints(o) {
  const s = o || {};
  const cfg = s.cfg || defensePointsConfig();
  const w = s.w, h = s.h;
  const ps = s.playerSpawn || { x: w * 0.10, y: h / 2 };
  const rng = s.rng;
  const vw = (s.viewport && s.viewport.vw > 0) ? s.viewport.vw : Math.max(1, w / 3);
  const diffNorm = Math.min(1, Math.max(0, Number.isFinite(s.diffNorm) ? s.diffNorm : 0));
  const sd = Array.isArray(cfg.spacingDiff) ? cfg.spacingDiff : [1.15, 0.85];
  const spacingBase = (cfg.spacingScreens !== undefined ? cfg.spacingScreens : 0.9) * vw;
  const spacing = Math.max(160, spacingBase * (sd[0] + (sd[1] - sd[0]) * diffNorm));
  const linesMin = cfg.linesMin !== undefined ? cfg.linesMin : 4;
  const linesMax = cfg.linesMax !== undefined ? cfg.linesMax : 6;
  const perPointMin = cfg.perPointMin !== undefined ? cfg.perPointMin : 3;
  const perPointMax = cfg.perPointMax !== undefined ? cfg.perPointMax : 4;
  // E2.1（2026-11-01 方案 B，用户裁定）：首个防御点 x0 下限升级——「镜头最大范围」入参。
  //   现状（改前）：margin = max(pointMargin, minPlayerDist)，高难度 bucket 中心点可下探至
  //   ps.x + 1534px（vw1600 实测，planDefensePoints 直调 diffNorm=1）< 镜头拉远极限世界半宽
  //   vw/2/minZoom = 0.625vw（tank_camera.js viewBounds 口径，minZoom=RULES.camera.minZoom=0.8）
  //   ⇒ 首个防御点锚点在视口内 = 「敌人刷在脸上」。
  //   修法：下限再取 spawnClearanceScreens × vw（RULES.nodeMap.defensePoints.spawnClearanceScreens，
  //   起判 1.25 屏——0.5 半宽 × 1/0.8 拉远 × 2 鼠标外延+走位余量；数值源只有 viewport.vw，
  //   不发明新数值）。注意点 x = bucket 中心 = x0 + span/(2·pointCount)，**只需保证 x0 本身
  //   ≥ ps.x + clearance**，中心点自然 ≥ x0 > 判据线（bucket 中心恒在 x0 右侧）。
  //   只动 points 模式；planDefenseLines（false 路径）一字不改。
  const clearancePx = (cfg.spawnClearanceScreens !== undefined ? cfg.spawnClearanceScreens : 1.25) * vw;
  const margin = Math.max(cfg.pointMargin !== undefined ? cfg.pointMargin : 300,
    Number.isFinite(s.minPlayerDist) ? s.minPlayerDist : 0, clearancePx);
  const x0 = Math.min(w * 0.92, ps.x + margin);
  const x1 = w * (cfg.axisTopFraction !== undefined ? cfg.axisTopFraction : 0.92);
  const span = Math.max(0, x1 - x0);
  const pointsWanted = Math.round(linesMin + (linesMax - linesMin) * diffNorm);
  // 与 planDefenseLines 同款防重叠约束：每点至少 minBucketWidth 宽（点位散布半径 + 余量）。
  const minBucketWidth = 240;
  const maxBySpan = span > 0
    ? Math.max(1, Math.floor(span / Math.max(minBucketWidth, spacing * 0.5))) : 1;
  const pointCount = Math.max(1, Math.min(Math.max(linesMin, pointsWanted), maxBySpan));
  const perPoint = Math.max(1, Math.round(perPointMin + (perPointMax - perPointMin) * diffNorm));
  const spotsPerPoint = 5;   // 每防御点 5 个纵向点位（与现行 lineSpots 同量级，兼容 E2 前消费端）
  const points = [];
  const buckets = [];
  for (let i = 0; i < pointCount; i++) {
    const bx0 = x0 + (span * i) / pointCount;
    const bx1 = x0 + (span * (i + 1)) / pointCount;
    const cx = Math.round(Math.max(60, Math.min(w - 60, (bx0 + bx1) / 2)));
    buckets.push({ x0: bx0, x1: bx1 });
    // rng 消耗序列固定：每点 1 次共享抖动 + 每点位 1 次微抖（同 seed 逐字节可复现）。
    const sharedJy = rng ? rng.range(-40, 40) : 0;
    for (let k = 0; k < spotsPerPoint; k++) {
      const ty = h * 0.12 + (h * 0.76) * (k / (spotsPerPoint - 1)) + sharedJy
        + (rng ? rng.range(-24, 24) : 0);
      points.push({
        x: cx,
        y: Math.round(Math.max(60, Math.min(h - 60, ty))),
        kind: 'open'
      });
    }
  }
  const floorCount = enemyCountForDifficulty(Number.isFinite(s.diff) ? s.diff : 0);
  const cap = cfg.maxPerNode !== undefined ? cfg.maxPerNode : 18;
  const targetCount = Math.max(1, Math.min(cap, Math.max(floorCount, pointCount * perPoint)));
  return { points: points, buckets: buckets, pointCount: pointCount, perPoint: perPoint,
    spotsPerPoint: spotsPerPoint,
    targetCount: targetCount, spacing: Math.round(spacing), enabled: true };
}

/**
 * kind 回填（[C2] 选项 2，E3）：点定位后、covers 定稿后，就候选池就近吸附 kind 标签。
 * 候选语义沿用 collectDefenseAnchors（structure / junction / foliage——与现行 lineSpots
 * 吸附池同源，tank_map.js:318 口径；liquid 不参与，与现行吸附一致）。**只补标签，点不动**；
 * 半径内无候选保 'open'（防空标签 = D3 主题化输入空转，由 open 占比断言锁）。
 * 纯函数：不改 covers、不耗 rng、确定性（同输入同输出；并列距离取池序在前者）。
 * @param {Array} covers 定稿掩体（只读）
 * @param {Array} roadJunctions 路口中心（只读）
 * @param {Array} points planDefensePoints 产出（**就地**写 kind）
 * @param {any} [opts] { radius=150, w }
 * @returns {{ filled:number, open:number, total:number }} 回填统计（filled/total = 回填率）
 */
function backfillDefensePointKinds(covers, roadJunctions, points, opts) {
  const o = opts || {};
  const radius = o.radius !== undefined ? o.radius : 150;
  const pts = Array.isArray(points) ? points : [];
  const cands = collectDefenseAnchors({
    covers: covers, roadJunctions: roadJunctions,
    x0: 0, x1: Number.isFinite(o.w) ? o.w : Infinity
  });
  // 池序 = structure → junction → foliage（与现行 lineSpots nearCands 顺序一致 ⇒ 并列距离同裁决）
  const pool = cands.structure.concat(cands.junction, cands.foliage);
  const r2 = radius * radius;
  let filled = 0, open = 0;
  for (const p of pts) {
    if (!p) continue;
    let best = null, bd = r2;
    for (const c of pool) {
      const dx = c.x - p.x, dy = c.y - p.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= bd) { bd = d2; best = c; }
    }
    if (best) { p.kind = best.kind; filled++; }
    else { p.kind = 'open'; open++; }
  }
  return { filled: filled, open: open, total: pts.length };
}

// ---------- 节点生成 ----------

function nodeConfig() {
  return (typeof RULES !== 'undefined' && RULES.nodeMap) ? RULES.nodeMap : {};
}

// ---------- 节点任务类型（M3-B，2026-11-02；契约 RULES.nodeKinds） ----------
// 设计口径：specs/combat/node-mission-types.md。
// 关键约束：**类型只改语义标签，不改地图几何**——kind 由 (node.seed, index) 的确定性哈希
//   派生，不消耗 makeNode 的 rng 流 ⇒ 开关打开前后同 seed 的地图逐字节一致。
// 零回归：RULES.nodeKinds.enabled !== true 时 makeNode 不写 kind 字段、applyRunKinds 空转。

function nodeKindsConfig() {
  return (typeof RULES !== 'undefined' && RULES.nodeKinds && RULES.nodeKinds.enabled === true)
    ? RULES.nodeKinds : null;
}

// FNV-1a：把 (seed, salt) 映射到 [0,1)。确定性、无状态、不依赖 rng 流。
function kindHash(seed, salt) {
  let h = 2166136261 >>> 0;
  const s = String(seed) + ':' + String(salt);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h >>> 0) / 4294967296;
}

/**
 * 单节点类型标签的**唯一实现体**（M3-J 抽出）。
 *
 * 抽出的原因：M3-J 需要「生成期几何」知道本节点是什么类型，而类型原本在 makeNode 末尾
 *   才写。若在几何处另算一遍就会形成两套口径（改一处忘一处的经典事故）。故把原末尾的
 *   内联三元表达式原样搬到这里，makeNode 前后**各调用一次同一个函数**——前瞻只为几何，
 *   末尾那次仍是唯一的写入点，两者结果必然相等（纯哈希，不耗 rng）。
 *
 * @param {object} o
 * @param {number} o.seed 节点模板种子（templateResult.seed）
 * @param {number} o.index 节点索引
 * @param {any} o.cfg RULES.nodeKinds（未开启时传 null）
 * @param {boolean} [o.boss] 是否 Boss 节点
 * @param {boolean} [o.noEnemies] 是否生存模式节点
 * @returns {string|null} 类型标签；cfg 为 null 或 Boss/生存时返回 null
 */
function computeNodeKind(o) {
  const s = /** @type {any} */ (o || {});
  if (!s.cfg) return null;
  if (s.boss || s.noEnemies) return null;
  // index 0 恒歼灭（教学节点）——但仅对**非战斗类型**的 forceKind 生效：
  //   强制商店/补给/事件时从 node 1 开始（否则第一屏直接进结算，试玩不到战斗）；
  //   强制 defend/capture/breakthrough 时 node 0 就是该类型，便于立即试玩。
  const fk = s.cfg.forceKind;
  const fkNonCombat = fk === 'shop' || fk === 'supply' || fk === 'event';
  if (fk && !(s.index === 0 && fkNonCombat)) return fk;
  return baseKindFor(s.seed, s.index, s.cfg);
}

/**
 * 类型专属几何规划（M3-J，生成期一次算完）。
 *
 * 职责边界：**只产数据 + 按通道清障，不写 node**（node 尚未组装完）。返回的 covers 由
 *   makeNode 追加进 templateResult.covers；typeObjective 由 makeNode 写进 node。
 *
 * 三类产出：
 *   · defend       → 守点位置（靠近出生侧）+ 护墙环（数个缺口 ⇒ 只能从固定方向命中）
 *   · capture      → 独立的占领点分布（脱离防线锚点，改前空间完全重合）
 *   · breakthrough → 通道（清掉占道的阻挡物 + 两侧巷道墙）
 *
 * 零回归：任何前置条件不满足（总开关关闭 / cfg.geometry.enabled false / kind 非三型之一 /
 *   Boss / 生存 / 地图过小）一律返回 null，调用方整段跳过。
 *
 * @param {object} o
 * @param {string|null} o.kind 节点类型
 * @param {number} o.w 节点宽
 * @param {number} o.h 节点高
 * @param {Array} o.covers 掩体数组（**会被 splice 就地清障**——仅 breakthrough 通道内）
 * @param {{x:number,y:number}} o.playerSpawn
 * @param {number} o.exitX 出口 x
 * @param {number} o.firstDefenseX 首道防线 x
 * @param {number} o.seed 节点种子
 * @param {any} o.cfg RULES.nodeKinds.geometry（可缺省）
 * @returns {any|null} { kind, covers:Array, typeObjective:any, channelRemoved:number }
 */
function planNodeKindGeometry(o) {
  const s = /** @type {any} */ (o || {});
  const kind = s.kind;
  const cfg = s.cfg;
  const w = s.w, h = s.h;
  if (!kind || kind === 'exterminate' || !cfg || cfg.enabled !== true) return null;
  if (!(w > 0) || !(h > 0)) return null;
  // 目标几何函数的取用：浏览器端 `tank_objectives.js` 以全局脚本先于本模块加载 ⇒ 函数在全局；
  //   Node 端走 require('./tank_objectives.js')（惰性 + try，与 tank_ai.js / tank_fire.js 同款约定）。
  //   两条路径任一可用即可；都不可用就返回 null（宁可退回旧行为，也不半途而废）。
  let objMod = null;
  if (typeof require !== 'undefined') {
    try { objMod = require('./tank_objectives.js'); } catch (e) { objMod = null; }
  }
  const pick = (name) => ((typeof globalThis !== 'undefined' && typeof globalThis[name] === 'function')
    ? globalThis[name]
    : ((objMod && typeof objMod[name] === 'function') ? objMod[name] : null));
  const planDefendObjective = pick('planDefendObjective');
  const planGuardRing = pick('planGuardRing');
  const planCapturePoints = pick('planCapturePoints');
  const planBreakthroughChannel = pick('planBreakthroughChannel');
  const coverBlocksChannel = pick('coverBlocksChannel');
  if (!planDefendObjective || !planGuardRing || !planCapturePoints
      || !planBreakthroughChannel || !coverBlocksChannel) return null;

  const covers = Array.isArray(s.covers) ? s.covers : [];
  const seed = Number.isFinite(s.seed) ? s.seed : 0;

  if (kind === 'defend') {
    const gcfg = cfg.guardRing || {};
    const pos = planDefendObjective({
      w: w, h: h, spawn: s.playerSpawn, firstDefenseX: s.firstDefenseX, seed: seed,
    });
    const ring = planGuardRing({
      x: pos.x, y: pos.y,
      radius: gcfg.radius, thickness: gcfg.thickness, gaps: gcfg.gaps,
      gapWidth: gcfg.gapWidth, blockLen: gcfg.blockLen, tier: gcfg.tier,
      margin: gcfg.margin, w: w, h: h,
      // 缺口相位：按 seed 确定性错开，避免每张图的缺口都在正东/正南（读图重复）
      angleOffset: (kindHash(seed, 'ring:phase') * Math.PI * 2),
    });
    return { kind: kind, covers: ring.blocks,
      typeObjective: { kind: 'guardTarget', x: pos.x, y: pos.y, radius: ring.radius,
        gaps: ring.gaps, tier: ring.tier, clearRadius: pos.clearRadius },
      channelRemoved: 0 };
  }

  if (kind === 'capture') {
    const ccfg = cfg.capturePoints || {};
    // 点数取 nodeKinds.capture 的 pointsMin~Max（按 seed 确定性取一档），
    //   缺省 3。改前页面侧用的是「前 N 个防御点」，N 来自 capture 段 ⇒ 这里同源。
    const kc = (RULES.nodeKinds && RULES.nodeKinds.capture) ? RULES.nodeKinds.capture : null;
    const pMin = (kc && Number.isFinite(kc.pointsMin)) ? Math.max(1, Math.round(kc.pointsMin)) : 3;
    const pMax = (kc && Number.isFinite(kc.pointsMax)) ? Math.max(pMin, Math.round(kc.pointsMax)) : pMin;
    const count = pMin + Math.floor(kindHash(seed, 'cap:count') * (pMax - pMin + 1));
    const pts = planCapturePoints({
      w: w, h: h, count: Math.min(pMax, count), seed: seed,
      x0: w * (ccfg.x0Fraction !== undefined ? ccfg.x0Fraction : 0.30),
      x1: w * (ccfg.x1Fraction !== undefined ? ccfg.x1Fraction : 0.86),
      ySpread: ccfg.ySpread,
    });
    return { kind: kind, covers: [], typeObjective: { kind: 'capturePoints', points: pts },
      channelRemoved: 0 };
  }

  if (kind === 'breakthrough') {
    const chcfg = cfg.channel || {};
    const ch = planBreakthroughChannel({
      w: w, h: h, spawn: s.playerSpawn, exitX: s.exitX,
      width: chcfg.width, wallThickness: chcfg.wallThickness, wallTier: chcfg.wallTier,
    });
    // 清障：通道内的**阻挡物**从 covers 就地移除（水面/道路/减速地形不动——地形不是障碍）。
    const tiers = (typeof RULES !== 'undefined' && RULES.coverTiers) ? RULES.coverTiers : null;
    let removed = 0;
    for (let i = covers.length - 1; i >= 0; i--) {
      if (coverBlocksChannel(covers[i], ch, tiers)) { covers.splice(i, 1); removed++; }
    }
    return { kind: kind, covers: ch.walls, typeObjective: { kind: 'channel', channel: ch },
      channelRemoved: removed };
  }

  return null;
}

/**
 * **后置**重规划类型几何（M3-J 补丁 2026-11-03）：链级规则 `applyRunKinds` 在 makeNode
 *   **之后**才把中段的战斗节点改写为 `breakthrough`（非战斗替换同理），而那一步不动地图 ⇒
 *   该节点实测 `kind==='breakthrough'` 但 `typeObjective===null`、`channelWall` 数量 0，
 *   地图与歼灭节点逐字节相同。这正是「节点类型只是改名」的**第二处病灶**（第一处是生成期
 *   不按 kind 建几何，已由 planNodeKindGeometry 修掉）。
 *
 * 与 `planNodeKindGeometry` 的分工：那个用于生成期（covers 尚未定稿、敌人尚未生成，可借拒绝
 *   采样天然避让）；本函数用于生成后重规划，必须**自己补两件事**：
 *     ① 摘掉上一次类型留下的结构（`guardRing` / `channelWall` 标记的 cover）——否则会出现
 *        「capture 的占领点 + defend 的护墙环 + breakthrough 的巷道」三层叠加；
 *     ② 把被新结构压住的敌人推到结构外——生成后的敌人不再走拒绝采样，卡在墙里会永久堵住通道。
 *
 * 零回归：kind 非三型之一 / 几何开关关闭 / 缺几何依赖 ⇒ 返回 null 且一行不改。
 *
 * @param {any} node 已生成的节点（就地修改：covers / typeObjective / enemies）
 * @param {string|null} kind 目标类型
 * @returns {any|null} planNodeKindGeometry 的产出，或 null
 */
function applyNodeKindGeometry(node, kind) {
  if (!node || typeof node !== 'object') return null;
  const nkCfg = nodeKindsConfig();
  if (!nkCfg || !nkCfg.geometry || nkCfg.geometry.enabled !== true) return null;
  if (!Array.isArray(node.covers)) node.covers = [];
  // 三型之外（歼灭 / 非战斗 shop-supply-event）：仍要**摘掉旧结构**——一个 defend 节点被
  //   链级规则改写成 shop 后若还留着护墙环与 guardTarget，玩家会看见「商店里长了个要塞」。
  //   故先判「是否有旧结构要摘」，没有就直接返回（未变的普通节点逐字节不动）。
  const GEO_KINDS = { defend: 1, capture: 1, breakthrough: 1 };
  let hasStructure = false;
  for (const c of node.covers) {
    if (c && (c.guardRing === true || c.channelWall === true)) { hasStructure = true; break; }
  }
  if (!GEO_KINDS[kind] && !hasStructure && !node.typeObjective) return null;
  // ① 摘掉上一次类型留下的结构（按标记字段，不按 tier —— intact 同时被楼房/防御墙复用）
  if (hasStructure) {
    for (let i = node.covers.length - 1; i >= 0; i--) {
      const c = node.covers[i];
      if (c && (c.guardRing === true || c.channelWall === true)) node.covers.splice(i, 1);
    }
  }
  if (!GEO_KINDS[kind]) {
    // 改成非几何类型（或歼灭）：旧结构已摘，目标数据一并作废（不留悬空 typeObjective）
    node.typeObjective = null;
    return null;
  }
  // 首道防线 x：node.defenseLines 只存 { x0, x1 }（makeNode 收窄时丢了 center），取桶中心
  let firstDefenseX = 0;
  if (Array.isArray(node.defenseLines) && node.defenseLines.length) {
    const l0 = node.defenseLines[0];
    if (l0 && Number.isFinite(l0.x0) && Number.isFinite(l0.x1)) firstDefenseX = (l0.x0 + l0.x1) / 2;
    else if (l0 && Number.isFinite(l0.center)) firstDefenseX = l0.center;
  }
  if (!(firstDefenseX > 0)) firstDefenseX = node.w * 0.55;
  const geo = planNodeKindGeometry({
    kind: kind,
    w: node.w, h: node.h,
    covers: node.covers,          // breakthrough 分支会就地清障（splice）
    playerSpawn: node.playerSpawn,
    exitX: node.exitX,
    firstDefenseX: firstDefenseX,
    seed: Number.isFinite(node.seed) ? node.seed : 0,
    cfg: nkCfg.geometry,
  });
  if (!geo) return null;
  for (const gb of geo.covers) node.covers.push(gb);
  node.typeObjective = geo.typeObjective;
  // ② 把压在新结构里的敌人推出去（生成期已过的拒绝采样不再生效）。
  //    只处理**新增结构**（护墙环块 / 巷道墙），推力方向取「离结构中心最近的一侧」，
  //    推到结构外包络 + 60px 之外 —— 与页面落位钳制 margin 60 同口径。
  const pushOut = (cov, pad) => {
    if (!cov || !Array.isArray(node.enemies)) return 0;
    const w = Math.abs(cov.w || 0), h = Math.abs(cov.h || 0);
    const a = cov.angle || 0;
    const ex = (Math.abs(Math.cos(a)) * w + Math.abs(Math.sin(a)) * h) / 2;
    const ey = (Math.abs(Math.sin(a)) * w + Math.abs(Math.cos(a)) * h) / 2;
    let moved = 0;
    for (const e of node.enemies) {
      if (!e || !Number.isFinite(e.x) || !Number.isFinite(e.y)) continue;
      // 与 pointInCover 同口径的「圆心 + 半径」判定：坦克按 40px 半径保守推离
      const rr = pad;
      if (Math.abs(e.x - cov.x) > ex + rr || Math.abs(e.y - cov.y) > ey + rr) continue;
      const dyUp = (cov.y - ey - rr) - e.y;      // 推到上侧需移动的量（负 = 向上）
      const dyDn = (cov.y + ey + rr) - e.y;      // 推到下侧需移动的量（正 = 向下）
      e.y = (Math.abs(dyUp) <= Math.abs(dyDn)) ? (cov.y - ey - rr) : (cov.y + ey + rr);
      e.y = Math.max(60, Math.min((node.h || 1440) - 60, e.y));
      moved++;
    }
    return moved;
  };
  for (const gb of geo.covers) pushOut(gb, 40);
  return geo;
}

/**
 * 单节点基础类型（链级规则之前）：index 0 恒歼灭（教学节点）；其余按分型开关与 share 抽样。
 * @param {any} seed 节点模板种子（templateResult.seed）
 * @param {number} index 节点索引
 * @param {any} cfg RULES.nodeKinds（enabled 已为 true）
 * @returns {'exterminate'|'defend'|'capture'}
 */
function baseKindFor(seed, index, cfg) {
  if (!(index > 0)) return 'exterminate';
  const r = kindHash(seed, 'kind:' + index);
  const d = (cfg.defend && cfg.defend.enabled) ? Math.max(0, cfg.defend.share || 0) : 0;
  const c = (cfg.capture && cfg.capture.enabled) ? Math.max(0, cfg.capture.share || 0) : 0;
  if (r < d) return 'defend';
  if (r < d + c) return 'capture';
  return 'exterminate';
}

/**
 * 链级类型规则（M3-B）：突破置中段 + 非战斗节点「替换不追加」。
 * 只改 `kind` 标签、不增删节点 ⇒ 链长恒不变；Boss / 生存（kind === null）不参与。
 * @param {any[]} nodes 节点数组（就地修改）
 * @param {number} [fromIndex] 仅处理该下标起的节点（extendRun 只处理新节点；缺省 0）
 * @returns {any[]} 同一数组
 */
function applyRunKinds(nodes, fromIndex) {
  const cfg = nodeKindsConfig();
  if (!cfg || !Array.isArray(nodes)) return nodes;
  // 开发期强制类型（?forceKind=）：makeNode 已写死，链级规则不参与。
  if (cfg.forceKind) return nodes;
  const start = Math.max(0, fromIndex | 0);
  const isNonCombat = k => k === 'shop' || k === 'supply' || k === 'event';
  const isTyped = n => n && n.kind !== null && n.kind !== undefined;
  // 2026-11-03 M3-J：本函数会**改 kind**，而类型专属几何在 makeNode 里按「生成期前瞻 kind」建。
  //   改完必须重规划，否则 breakthrough / 非战斗替换这两类节点永远没有专属几何 ⇒ 地图与
  //   歼灭节点逐字节相同（「只是改名」的第二处病灶）。这里只对**真正变了**的节点重规划。
  const changed = [];

  // ① 突破变速器：全链中段的战斗节点（已有 breakthrough 则不再移动——已打过的节点不能改语义）
  if (cfg.breakthrough && cfg.breakthrough.enabled) {
    const has = nodes.some(n => n && n.kind === 'breakthrough');
    if (!has) {
      const combat = nodes.filter(n => isTyped(n) && !isNonCombat(n.kind));
      const mid = combat[Math.floor((combat.length - 1) / 2)];
      if (mid) { mid.kind = 'breakthrough'; changed.push(mid); }
    }
  }

  // ② 非战斗节点：每 replaceEvery 个节点替换 1 个（index 0 / Boss / 突破 不替换）
  if (cfg.nonCombat && cfg.nonCombat.enabled) {
    const every = Math.max(2, cfg.nonCombat.replaceEvery | 0);
    for (let i = start; i < nodes.length; i++) {
      const n = nodes[i];
      if (!isTyped(n) || i === 0) continue;
      if ((i + 1) % every !== 0) continue;
      if (n.kind === 'breakthrough' || isNonCombat(n.kind)) continue;
      const r = kindHash(n.seed, 'noncombat:' + i);
      n.kind = r < 0.5 ? 'shop' : (r < 0.8 ? 'supply' : 'event');
      changed.push(n);
    }
    // 占比上限（maxSharePct）：超限时从链尾回退为歼灭，保证「替换不追加」不演变成占比失控
    const maxShare = Number.isFinite(cfg.nonCombat.maxSharePct) ? cfg.nonCombat.maxSharePct : 0.25;
    const limit = Math.max(1, Math.floor(nodes.length * maxShare));
    let cnt = nodes.filter(n => n && isNonCombat(n.kind)).length;
    for (let i = nodes.length - 1; i >= 0 && cnt > limit; i--) {
      const n = nodes[i];
      if (n && isNonCombat(n.kind)) { n.kind = 'exterminate'; cnt--; changed.push(n); }
    }
  }

  // ③ 几何重规划：只对「kind 真变过」的节点重跑类型几何（摘旧结构 → 建新结构 → 推离敌人）。
  //    未变的节点逐字节不动 ⇒ 同 seed 的既有节点封面/敌人坐标零差异。
  if (changed.length) {
    const seen = new Set();
    for (const n of changed) {
      if (!n || seen.has(n)) continue;
      seen.add(n);
      applyNodeKindGeometry(n, n.kind);
    }
  }
  return nodes;
}

/**
 * 节点世界缩放倍率（#24）：nodeScale = 目标倍数 × max(vw/模板w, vh/模板h)。
 * 目标倍数 = RULES.nodeMap.nodeScale（旧语义，缺省 3），保证节点世界宽高
 * 各 ≥ 视口 3 倍（面积 ≥ 9 倍）。viewport 由调用方显式注入（battle 传画布尺寸，
 * Node 测试传假值）；viewport 缺省时回退旧行为（固定 nodeScale 倍率，如 3）。
 * @param {any} [viewport] 视口尺寸 { vw, vh }（屏幕 px）；null/undefined = 旧行为
 * @param {any} [templateDims] 选中模板的原始尺寸 { w, h }
 * @returns {number} nodeScale（>0）
 */
function nodeScaleFor(viewport, templateDims) {
  const cfg = nodeConfig();
  const base = cfg.nodeScale || 1;
  if (!viewport || !(viewport.vw > 0) || !(viewport.vh > 0) || !templateDims || !(templateDims.w > 0) || !(templateDims.h > 0)) {
    return base;
  }
  return base * Math.max(viewport.vw / templateDims.w, viewport.vh / templateDims.h);
}

/**
 * 生成单个节点。
 * @param {number} index 节点索引（0 起；开放式链下无上限，难度按索引饱和）
 * @param {any} rng createRNG 实例（调用方传入，保证整局确定性）
 * @param {any} [env] 环境注入：{ viewport: { vw, vh }, difficultyLevel: number }
 *   —— viewport 决定节点世界缩放（宽高各 ≥ 视口 3 倍）；difficultyLevel 为跨局
 *   难度等级（P-34，settleRun 每终局 +1，叠加进有效难度）；缺省回退旧行为
 * @param {any} [opts] 生成选项：{ enemyAvailable?: (id: string) => boolean }——阵营可用性谓词，
 *   透传给 enemyCompositionForDepth（序 8 ③）；缺省不过滤
 * @returns {any} node
 */
function makeNode(index, rng, env, opts) {
  const cfg = nodeConfig();
  const difficultyLevel = (env && Number.isFinite(env.difficultyLevel)) ? env.difficultyLevel : 0;
  const diff = difficultyForIndex(index, difficultyLevel);

  // 视口驱动缩放（#24）：有视口时先按难度预选模板（其 w/h 决定精确倍率），
  // 再传给 generateNode；无视口时走旧路径（generateNode 内部选择 + 固定 nodeScale）。
  const viewport = (env && env.viewport) || null;
  let templateId = undefined;
  let scale = cfg.nodeScale || 1;
  if (viewport && viewport.vw > 0 && viewport.vh > 0) {
    const tpl = pickTemplate(diff, rng);
    templateId = tpl.id;
    scale = nodeScaleFor(viewport, tpl);
    // Boss 节点方形竞技场约束：3.0–3.2 屏（specs/map.md §17）。
    // #T5（2026-10-16 修复）：原实现把候选长宽比区间硬编码为 [1.667, 1.896]——那是
    //   A=16/9、base=3、上限 3.2 时的特例，其他视口比例下判据失效（3:2 由 7 个超标
    //   恶化到 10 个，1:1 最差由 5.00 屏恶化到 5.25 屏）。现改为由视口长宽比推导：
    //   nodeScaleFor = base·max(vw/tw, vh/th) ⇒
    //     w/vw = base·max(1, r/A)、h/vh = base·max(1, A/r)，其中 A=vw/vh、r=tw/th。
    //   要求两者均 ≤ MAX_SCREENS ⇒ r ∈ [A·base/MAX, A·MAX/base]。
    //   越界时确定性地改选长宽比最接近 A 的模板（不耗 RNG，保证同 seed 复现）。
    //   注：模板集全为横向（r∈1.6~1.75），故仅在 A≈[1.5,1.87] 时存在可行解；
    //   极端视口比例（如 1:1）下取最接近者——受单一 scale 缩放所限，无法两轴同时达标。
    const _isB = (typeof isBossNodeIndex === 'function' ? isBossNodeIndex(index) : false) || !!(env && env.bossOnly);
    // 2026-10-22（第五批 B4-1）：Boss 节点恒走方形路径（stripForBoss 已删除），长宽比修正恒生效。
    if (_isB) {
      const MAX_SCREENS = 3.2;
      const base = cfg.nodeScale || 1;
      const A = viewport.vw / viewport.vh;
      const rLo = A * base / MAX_SCREENS;
      const rHi = A * MAX_SCREENS / base;
      const rNow = tpl.w / tpl.h;
      if (rNow < rLo || rNow > rHi) {
        const tpls = (typeof getTemplates === 'function') ? getTemplates() : [];
        let best = null, bestErr = Infinity;
        for (const t of tpls) {
          if (!(t.w > 0) || !(t.h > 0)) continue;
          const r = t.w / t.h;
          // 界内优先；同为界内/界外时取长宽比最接近视口者
          const inBand = (r >= rLo && r <= rHi) ? 0 : 1;
          const err = inBand * 1e3 + Math.abs(r - A);
          if (err < bestErr) { bestErr = err; best = t; }
        }
        if (best) {
          templateId = best.id;
          scale = nodeScaleFor(viewport, best);
        }
      }
    }
  }

  // #N4（2026-10-05 C 档 batch 2 → 2026-10-10 #N4 接入实战）：strip 横向条带节点。
  // 用户 2026-09-21 设计征询 + 2026-10-10「使用新的地图生成器」——常规（非 Boss）节点
  // 改用 generateStrip（多片拼接 + 一体化路网/水系 + 接缝净空 + 纵向裁剪），
  // 世界 = ≈10 屏宽 × 2.2 屏高的横向战场；Boss 节点保持方形竞技场（零回归）。
  // 口径归口 specs/map.md §14；strip 生成器本体见 js/tank_nodegen.js generateStrip。
  // #MODE（2026-10-15）：Boss 战模式——env.bossOnly 为真时全节点强制 Boss 标记
  // （方形竞技场路径、无常规敌人、难度随 index 递增；generateRun 的 env 透传，
  // extendRun 复用 run.env 自动延续）。
  const forceBoss = !!(env && env.bossOnly);
  const isBoss = isBossNodeIndex(index) || forceBoss;
  // #U35（2026-10-18）生存模式口径：env.noEnemies 为真时不生成常规敌军
  // （敌人由 UI 层按波次手动生成）。与 bossOnly 的区别：**不标记 boss**——地图仍走
  // 标准 strip 路径，covers/roadJunctions/敌簇质心外的字段全部照常；quota 置 null、
  // defenseLines 置空，避免 standard 的 nodeClearance/reinforcement 逻辑被污染。
  const noEnemies = !!(env && env.noEnemies);

  const stripCfg = cfg.strip || {};
  const stripEnabled = stripCfg.enabled !== false;
  // 2026-10-27 用户裁定：Boss 节点**改用标准 strip 生成器**，尺寸取 `strip.boss`（3×3 屏，
  //   与原方形竞技场同尺寸）。旧口径「Boss 恒走方形模板路径」作废；方形路径仅作为
  //   无 viewport（Node 测试/旧调用）时的回退，保证渲染与生成器解耦。
  const stripMode = !!(stripEnabled &&
    viewport && viewport.vw > 0 && viewport.vh > 0 &&
    typeof generateStrip === 'function');

  // #U35（2026-10-18）生存模式口径（2026-10-22 B4-2 起）：尺寸唯一配置源 = RULES.nodeMap.strip.survival。
  //   env.noEnemies 为真 ⇒ 生存模式：本节点尺寸取 `strip.survival` 段（screensX/screensY/chunkRows/
  //   chunkCount），env.stripScreensX/Y 仅作为该段缺失时的 fallback（历史调用兼容）。
  //   2026-10-27：Boss 节点取 `strip.boss` 段；标准模式仍取 strip 顶层。
  const survCfgRaw = stripCfg.survival || {};
  const bossCfgRaw = stripCfg.boss || {};
  const effStrip = noEnemies
    ? Object.assign({}, stripCfg, survCfgRaw, {
        // 优先级：env.stripScreensX/Y（generateSurvivalRun 从 RULES.nodeMap.strip.survival 透传，
        //   显式调用方覆盖也走这条）> RULES.nodeMap.strip.survival > strip.screensX/Y。
        screensX: (env && env.stripScreensX) || (survCfgRaw.screensX !== undefined ? survCfgRaw.screensX : stripCfg.screensX),
        screensY: (env && env.stripScreensY) || (survCfgRaw.screensY !== undefined ? survCfgRaw.screensY : stripCfg.screensY),
        chunkCount: survCfgRaw.chunkCount !== undefined ? survCfgRaw.chunkCount : stripCfg.chunkCount,
        chunkRows: survCfgRaw.chunkRows !== undefined ? survCfgRaw.chunkRows : stripCfg.chunkRows
      })
    : (isBoss
        ? Object.assign({}, stripCfg, bossCfgRaw, {
            screensX: bossCfgRaw.screensX !== undefined ? bossCfgRaw.screensX : stripCfg.screensX,
            screensY: bossCfgRaw.screensY !== undefined ? bossCfgRaw.screensY : stripCfg.screensY,
            chunkCount: bossCfgRaw.chunkCount !== undefined ? bossCfgRaw.chunkCount : stripCfg.chunkCount,
            chunkRows: bossCfgRaw.chunkRows !== undefined ? bossCfgRaw.chunkRows : stripCfg.chunkRows
          })
        : stripCfg);

  // #I3（2026-09-21 用户裁定「特别是 boss 战地图的建筑密度」）：Boss 节点建筑密度乘子。
  // 2026-10-28 #AB15：Boss 节点自 2026-10-27 起恒走 strip 生成器，乘子必须**同时**透传给
  //   generateStrip（此前只喂 generateNode，而那条分支要 viewport 为空才可达 ⇒ 浏览器里
  //   乘子恒为 1，实测同 seed 8 个竞技场 4.13 栋 → 1.6 乘子应得 7.13 栋）。
  const bossDensity = (RULES.nodeMap.building && RULES.nodeMap.building.bossDensity) || 1.6;
  const buildingDensity = isBoss ? bossDensity : 1;

  let templateResult;
  let centerX = 0, centerY = 0;
  let w, h;
  if (stripMode) {
    // strip 坐标即世界坐标（[0,totalW]×[0,stripH]），无中心平移
    // 2026-10-22（第五批 B4-1/B4-2）：env 不再覆盖 strip 尺寸的 screensX/Y——唯一配置源是
    //   RULES.nodeMap.strip（strip.screensX/screensY/survival.*）。`env.stripChunkRows` 保留
    //   （生存模式经 generateSurvivalRun 显式传 chunkRows），chunkCount 仍由 stripCfg 透传。
    // 注：stripOpts 先落变量再传（避免对 StripGenOptions 的对象字面量超额属性检查——
    //   `fillBands` 是 2026-10-22 新增的生成器开关，types/globals.d.ts 属其他角色写域）。
    const stripOpts = {
      seed: rng.int(0, 1000000),
      viewport: viewport,
      scaleFor: (vp, tpl) => nodeScaleFor(vp, tpl),   // 片内 scale 沿用现行口径
      stripScreensX: effStrip.screensX,
      stripScreensY: effStrip.screensY,
      // #U35（2026-10-18）：多行片——缺省 1（单行条带，零回归）；生存模式经
      //   generateSurvivalRun 传 RULES.nodeMap.strip.survival.chunkRows（3×3 屏时 = 1）。
      chunkRows: (env && env.stripChunkRows) || effStrip.chunkRows || undefined,
      // 2026-10-22（B4-2）：片数透传（生存 3×3 屏 = chunkCount:1；0/缺省 = 生成器按 screensX 估算）
      chunkCount: effStrip.chunkCount || undefined,
      // 2026-10-22（B4-2）：生存模式单行片也要求「纵向填满」（模板内容只占片高中段，
      //   纵向裁剪后会留下上下空带）——显式开启 fillEmptyBands 补植，标准模式保持缺省关闭。
      //   2026-10-27：Boss 节点（3×3 屏）同样单行片，沿用补植，避免方形竞技场出现空带。
      fillBands: noEnemies === true || isBoss,
      // #AB15（2026-10-28）：Boss 建筑密度乘子透传（strip 路径此前漏传 ⇒ Boss 决战图恒按 1.0）。
      buildingDensity: buildingDensity
    };
    const stripRes = generateStrip(diff, stripOpts);
    w = stripRes.w; h = stripRes.h;
    templateResult = {
      covers: stripRes.covers,
      w: w, h: h,
      roadJunctions: stripRes.roadJunctions || [],
      roadW: stripRes.roadW,
      seed: stripRes.seed,
      // strip 无单一模板：合成一个与生成器内部路网规划同 id 的占位（UI/调试可读）
      template: { id: '__strip__', name: `横向条带 ${stripRes.chunkCount} 片` },
      biome: (stripRes.chunks && stripRes.chunks[0] && stripRes.chunks[0].biome) || null,
      biomeZones: stripRes.biomeZones || null,  // #1（2026-10-16）：多 biome 区段
      // #U35（2026-10-18）：多行片元数据透传（tests/调试读 node.chunks 判断行数）
      chunks: stripRes.chunks || null,
      chunkRows: stripRes.chunkRows || 1,
      rowHeights: stripRes.rowHeights || null
    };
  } else {
    // 掩体布局：模板按 scale 放大，世界坐标 (0,0)~(w,h)，中心 (w/2,h/2)
    templateResult = generateNode(diff, {
      seed: rng.int(0, 1000000),
      scale: scale,
      centerX: 0,
      centerY: 0,
      templateId: templateId,
      buildingDensity: buildingDensity
    });
    w = templateResult.w; h = templateResult.h;
    centerX = w / 2; centerY = h / 2;
    // generateNode 的元素以 (centerX,centerY) 为基准定位 → 平移到以世界原点为基准
    for (const c of templateResult.covers) {
      c.x += centerX;
      c.y += centerY;
    }
  }

  // 玩家出生点：默认左缘 (0.10w, h/2)。
  // 合法出生点 = 不落在**阻挡通行**的元素上。判据与坦克侧碰撞一致（tank_cover.js:370
  // resolveCoverCollisions 的 blocked 口径）：passability===0 或 shellBlock。地面层
  // （road）与减速地形（mud/river/water/bush/stump/rubble/bridge）可正常出生。
  // #T4（2026-10-16 修复）：原实现有两点偏差——
  //   ① 清场用 c.w/c.h 的 AABB 包络且不按 tier 过滤，把 mud/river/bush 等可通行地形
  //      一并删除（10 seed 删 14 个全属此类），并在连续河道上凿出空洞；
  //   ② 选址用 pointInCover（避让**一切**掩体，含可通行地形），与①互相掩盖：清场删掉
  //      可通行地形后选址才"看起来"正确。
  //   现两者统一走「只避阻挡物」：既保留减速地形（河流连续），又保证出生点在左 1/4。
  const spawnMargin = cfg.spawnMargin || 60;
  let playerSpawn = { x: w * 0.10, y: h / 2 };
  const tierBlocksSpawn = (c) => {
    const tier = RULES.coverTiers && RULES.coverTiers[c.tier];
    if (!tier) return false;
    return tier.passability === 0 || tier.shellBlock === true || tier.shellBlock === 'single';
  };
  // #X3（2026-10-20）：**出生点不得落在水面上**。水域（water/river，passability 0.4 +
  // shellBlock false）在 `tierBlocksSpawn` 里被显式放行 ⇒ 玩家可能开局即落水触发 8s 溺毙
  // （实测 60 节点 1 例）。故选址口径单列第二条谓词 `tierForbidsSpawn` = 阻挡物 ∪ 液态地形。
  //
  // **为什么不直接改 `tierBlocksSpawn`**：同一个谓词还被上方「清场」用于 **splice 删除**
  // 压在默认出生点的元素。若把水域并进去，会连带删掉河段 ⇒ 河流被打断（这是 #T4
  // 2026-10-16 明确修过的回归，注释见上「保留减速地形（河流连续）」）。故：
  //   · 清场（破坏性）仍只认 `tierBlocksSpawn`（阻挡结构）；
  //   · 选址（非破坏性）用 `tierForbidsSpawn`（阻挡结构 + 水域）。
  const tierForbidsSpawn = (c) => {
    if (tierBlocksSpawn(c)) return true;
    const tier = RULES.coverTiers && RULES.coverTiers[c.tier];
    if (!tier) return false;
    // tierGroup 是 RULES 的语义分组口径（liquid = 水/河），名字兜底覆盖 tierGroup 缺失的自定义 tier
    if (tier.tierGroup === 'liquid') return true;
    return c.tier === 'water' || c.tier === 'river';
  };
  // 只把「阻挡物」交给清场；可通行地形不参与，避免无谓驱逐与误删
  {
    // 清场仅针对压在默认出生点的阻挡物（确定性，不耗 rng）
    const sx = w * 0.10, sy = h / 2;
    const doomed = [];
    for (let i = 0; i < templateResult.covers.length; i++) {
      const c = templateResult.covers[i];
      if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.y)) continue;
      if (!tierBlocksSpawn(c)) continue;
      if (pointInCoverOne(c, sx, sy, spawnMargin)) doomed.push(i);
    }
    for (let k = doomed.length - 1; k >= 0; k--) templateResult.covers.splice(doomed[k], 1);
  }
  // #N4：出生点选址也走索引（strip covers 规模下 findPlayerSpawn 内部全表扫描同样昂贵）
  // 注：索引/清场后重新取**不可出生**集合（清场已改变 covers；水域未被清场删除，故仍在侧）
  const _spawnForbidden = templateResult.covers.filter(c => c && tierForbidsSpawn(c));
  const spawnIdx = buildCoverIndex(_spawnForbidden);
  const spawnHitsCover = (px, py, pad) => pointInCoverIndexed(spawnIdx, _spawnForbidden, px, py, pad);
  if (spawnHitsCover(playerSpawn.x, playerSpawn.y, spawnMargin)) {
    playerSpawn = findPlayerSpawn(_spawnForbidden, w, h, rng, spawnMargin, spawnIdx);
  }

  // 三杠杆（P-13 / §6 条目 12）：敌人数量 / AI 策略复杂度 / 数值强度随 diff 涨
  // #76 A：数值强度改为 entityMults 全属性乘子表（旧 statMult 三项特判已并入表）
  const aiTier = aiTierForDifficulty(diff);
  const statMult = statMultForDifficulty(diff);   // 兼容保留：= entityMults.maxHp
  const entityMults = entityMultsForDifficulty(diff);

  // AI 触发重设计：敌军生成点必须在有效触发距离之外（玩家开局不应看到脸刷兵）。
  // 最小间距取「难度化触发距离 × 1.05 余量」与旧配置 enemyMinPlayerDist 的较大者。
  const trigDist = triggerDistForDifficulty(diff);
  const minPlayerDist = Math.max(cfg.enemyMinPlayerDist || 250, Math.round(trigDist * 1.05));

  // P-46 敌军生成优化 + #B4 敌军聚簇生成（消费 RULES.nodeMap.enemyCluster*）：
  // 以 playerSpawn 为原点，根据难度与配置确定聚簇中心数（1~4 个），
  // 在环带半径 [minPlayerDist, maxPlayerDist] 内划分扇区采样簇中心，
  // 随后在各簇中心周围 enemyClusterRadius 范围内拒绝采样生成敌人（避开掩体、世界边界及彼此重叠）。
  // 若因极端密集掩体未填满，由下方全图网格兜底补满。
  // #N4：strip 节点 covers 300~1100 —— 点位选址统一走 buildCoverIndex 空间索引
  // （pointInCoverIndexed 与 pointInCover 语义一致，只是候选集收窄；CPU profile 实测热点）。
  // M3-J（2026-11-03）：改 `let` —— 类型专属几何（护墙环 / 通道墙）在防线规划之后才 push
  //   进 covers，索引必须重建一次，否则拒绝采样看不到新墙 ⇒ 敌人会生在护墙环里。
  let coverIdx = buildCoverIndex(templateResult.covers);
  const hitsCover = (px, py, pad) => pointInCoverIndexed(coverIdx, templateResult.covers, px, py, pad);
  const enemyCount = enemyCountForDifficulty(diff);
  const diffCfg = difficultyConfig() || {};
  const diffMax = diffCfg.diffMax !== undefined ? diffCfg.diffMax : 1.15;
  const diffNorm = Math.min(1, Math.max(0, diff / diffMax));

  const maxWorldDim = Math.max(w, h);
  const maxPlayerDist = Math.min(maxWorldDim * (cfg.ringMaxDistMult || 0.85), Math.max(minPlayerDist + 300, maxWorldDim * 0.7));

  // 聚簇参数消费 (#B4)
  const clusterRadius = cfg.enemyClusterRadius || 150;
  const clusterCountBase = cfg.enemyClusterCountBase !== undefined ? cfg.enemyClusterCountBase : 2;
  const targetClusterCount = Math.min(enemyCount, Math.max(1, Math.round(clusterCountBase + diffNorm * 2)));

  const sectorsCount = Math.min(cfg.ringSectorsMax || 4, Math.max(targetClusterCount, cfg.ringSectorsBase || 2));

  // B 档①（2026-09-23）：防线规划（纯逻辑、确定性）——沿推进轴分桶取地形锚点，
  // 敌人在锚点周边成批生成；targetCount = 防线容量（现行 4~9 辆/节点，取代原 1~4）。
  // Boss 节点例外：其常规敌人随后即被清空（Boss 战不混普通敌军），但敌簇质心仍驱动 A17 LoS 走廊
  // ⇒ 若改用防线锚点会连带改变 Boss 战地图布局（实测「掩体在界内」断言被打破）。故 Boss 节点
  // 保持旧全向路径，零回归。
  const defenseEnabled = (cfg.defenseLine ? cfg.defenseLine.enabled !== false : true) &&
    !isBoss && !noEnemies;   // #U35：noEnemies 时防线恒空；2026-10-27：Boss 节点同样不布防线（无常规敌军）
  // #N4：strip 节点（≈10 屏宽）沿用方形节点的防线参数会把 4~9 个敌人撒在 7 倍面积上
  // ⇒ 单节点敌数与防线数按 stripCfg.defenseLine 放大（推进—遭遇—清剿节奏不变）。
  const defenseCfg = (stripMode && stripCfg.defenseLine)
    ? Object.assign({}, defenseLineConfig(), stripCfg.defenseLine)
    : undefined;
  // ======================= E1/E3 防御点路径（2026-11-01 PLAN §2.8.5） =======================
  // 零回归开关 RULES.nodeMap.defensePoints.enabled（默认 false）：
  //   · false ⇒ 走现行 planDefenseLines 路径，**一字不差**（covers/roads/enemies 对拍指纹锁零差异）；
  //   · true  ⇒ planDefensePoints 纯几何选址（**不依赖 covers**，裁定 C：点位在掩体/路网之前确定）
  //             + [C2] 选项 2 的 kind 回填（点定位后、covers 定稿后就近吸附 junction/structure/foliage），
  //             并组装 lines 兼容形状（组=防御点；lineSpots=点组）——
  //             targetCount / centroids / 兜底锚点 / defenseLines / encounterAnchors 全部既有消费端不动。
  const dpCfgRaw = (stripMode && stripCfg.defensePoints)
    ? Object.assign({}, (cfg.defensePoints || {}), stripCfg.defensePoints)
    : (cfg.defensePoints || {});
  const pointsMode = defenseEnabled && dpCfgRaw.enabled === true;
  const disabledDefense = { lines: [], lineCount: 0, perAnchor: 0, targetCount: enemyCountForDifficulty(diff), enabled: false };
  let defense = disabledDefense;
  if (defenseEnabled) {
    if (pointsMode) {
      const dpCfg = dpCfgRaw;
      const dp = planDefensePoints({
        w: w, h: h, playerSpawn: playerSpawn, minPlayerDist: minPlayerDist,
        diff: diff, diffNorm: diffNorm, viewport: viewport, rng: rng, cfg: dpCfg
      });
      // [C2] kind 回填：点定位后、covers 定稿后补标签（只补标签，点不动）；open 占比
      //   由 scripts/test-defense-points.js 断言锁（dpCfg.openRatioMax 起判阈值）。
      const dpBackfill = backfillDefensePointKinds(
        templateResult.covers, templateResult.roadJunctions, dp.points,
        { radius: dpCfg.kindBackfillRadius !== undefined ? dpCfg.kindBackfillRadius : 150, w: w });
      // 组装 lines 兼容形状：组=防御点（E2 前页面波次派生/清波仍按组数工作）。
      //   x0/x1 取该点 bucket（与 planDefenseLines 的防线桶同语义，增援 frontRanges 继续成立）；
      //   center = bucket 中心 = 点 x（planDefensePoints 取 bucket 中心为点 x）。
      const groups = [];
      for (let gi = 0; gi < dp.pointCount; gi++) {
        groups.push(dp.points.slice(gi * dp.spotsPerPoint, (gi + 1) * dp.spotsPerPoint));
      }
      defense = {
        lines: groups.map(function (g, gi) {
          const mid = g[Math.floor(g.length / 2)];
          return {
            x0: dp.buckets[gi].x0, x1: dp.buckets[gi].x1,
            center: g[0].x,
            anchors: [{ x: g[0].x, y: mid.y, kind: mid.kind }],
            lineSpots: g
          };
        }),
        lineCount: dp.pointCount, perAnchor: dp.perPoint, targetCount: dp.targetCount,
        enabled: true,
        points: dp.points,
        kindBackfill: dpBackfill
      };
    } else {
      defense = planDefenseLines({
        w: w, h: h, playerSpawn: playerSpawn, minPlayerDist: minPlayerDist,
        diff: diff, diffNorm: diffNorm, viewport: viewport,
        covers: templateResult.covers, roadJunctions: templateResult.roadJunctions, rng: rng,
        cfg: defenseCfg
      });
    }
  }
  const targetCount = noEnemies ? 0 : defense.targetCount;

  // ---- 类型标签的**前瞻计算**（M3-J）：几何规划要用 kind，而 kind 原本在 makeNode 末尾才写。
  //   kind 是 (seed, index) 的纯哈希 + forceKind 覆写，**不耗 rng** ⇒ 提前算一次与末尾算
  //   结果必然相同（末尾仍走同一函数，单一实现体，不存在两套口径）。
  const nkCfgPreview = nodeKindsConfig();
  const kindPreview = computeNodeKind({
    seed: templateResult.seed, index: index, cfg: nkCfgPreview,
    boss: isBoss, noEnemies: noEnemies,
  });

  // ======================= M3-J（2026-11-03）：类型专属几何 =======================
  //   本段是「节点类型不再只是改名」的核心接线：在掩体/防线/防御点**已定稿**、
  //   敌人生成**之前**，按 node 类型往 covers 里落类型专属结构（护墙环 / 通道），
  //   并算出类型专属目标点（守点位置 / 占领点）。敌人生成在其后 ⇒ 护墙环内的
  //   拒绝采样（hitsCover）天然生效，敌人不会生在环内。
  //
  //   零回归：kindGeometry 为 null（总开关关闭 / 非类型节点 / Boss / 生存）时整段跳过，
  //   一行都不执行 ⇒ covers 与改前逐字节一致（test-map / test-nodegen-snapshot 锁）。
  const kindGeometry = planNodeKindGeometry({
    kind: kindPreview, w: w, h: h, covers: templateResult.covers,
    playerSpawn: playerSpawn, exitX: w * ((cfg.exitZone && cfg.exitZone.xFraction !== undefined)
      ? cfg.exitZone.xFraction : 0.93),
    firstDefenseX: (defense.lines && defense.lines.length && Number.isFinite(defense.lines[0].center))
      ? defense.lines[0].center : w * 0.55,
    seed: templateResult.seed,
    // 几何参数取 RULES.nodeKinds.geometry（**不是** RULES.nodeMap —— 后者是本函数顶部的 cfg）
    cfg: (nkCfgPreview && nkCfgPreview.geometry) || null,
  });
  if (kindGeometry) {
    for (const gb of kindGeometry.covers) templateResult.covers.push(gb);
    // 索引重建：hitsCover 闭包读的是 coverIdx 变量 ⇒ 重赋值后闭包立即生效。
    //   护墙环/通道墙参与后续全部拒绝采样（敌人生成 / 据点选址 / 补给站选址）。
    if (kindGeometry.covers.length) coverIdx = buildCoverIndex(templateResult.covers);
  }

  // ==== 2026-10-22 防线墙体（用户反馈「掩体摆放过于随机，要呈现 1 个防线的样子，
  //   防御玩家可能进攻的 2-3 个方向」）====
  //   在敌军防线规划完成后调用：防线墙的 x 对齐敌军防线锚点 ⇒「墙」与「守墙的敌人」重合；
  //   墙法线朝玩家出生方向（竖墙），沿世界高度分段铺 + 通行口 ⇒ 读作一道防御工事。
  //   · 仅方形节点（strip 的横向条带没有「左缘出生→向右推进」的单一轴，不适用）；
  //   · Boss 节点跳过（Boss 战地图有独立的掩体验收断言，不混入防线墙）；
  //   · noEnemies（生存模式）也布防——生存模式玩家同样从固定方向被进攻。
  //   放置后墙参与后续 pruneOverlappingCovers（generateNode 内已跑过 ⇒ 这里新放的墙
  //   只与「敌人生成时的 hitsCover 拒绝采样」互动，不会压建筑——避让在函数内完成）。
  // 2026-10-22（用户反馈后修正）：strip（标准模式主路径，≈10×2.2 屏）**同样**布防线墙——//   strip 正是「玩家沿推进轴清防线」的主场景；Boss 节点仍跳过。
  if (defense.enabled &&
      h >= ((cfg.defenseWalls && cfg.defenseWalls.segLenMin) || 110) * 2 +
           ((cfg.defenseWalls && cfg.defenseWalls.gapMin) || 90) &&
      typeof globalThis.placeDefenseWalls === 'function') {
    const _dwCfg = (cfg.defenseWalls || {});
    // 防线道数 = 敌军防线数（同一节奏：玩家清一道防线 = 撞一道墙）
    const _linesWanted = Math.max(1, defense.lineCount || 1);
    // E3（2026-11-01 [C2] 选项 2）：anchorXs 消费**点坐标**（点驱动工事）——false 路径仍传
    //   「线中心」（l.center），points 模式传 defense.points 的去重 x（= bucket 中心），
    //   墙修在防御点正 x 上而非抽象线中心，点与工事重合。
    const _anchorXs = pointsMode
      ? (function () {
          const xs = [];
          for (const p of (defense.points || [])) {
            if (xs.length === 0 || xs[xs.length - 1] !== p.x) xs.push(p.x);
          }
          return xs;
        })()
      : defense.lines.map(function (l) { return l.center; });
    globalThis.placeDefenseWalls(rng, templateResult.covers, {
      worldW: w, worldH: h,
      playerSpawn: playerSpawn,
      anchorXs: _anchorXs,
      roadSegs: (typeof globalThis.roadCoversToSegments === 'function') ? globalThis.roadCoversToSegments(templateResult.covers, Array.isArray(templateResult.roadW) ? (templateResult.roadW[0] || 100) : (templateResult.roadW || 100)) : [],
      linesWanted: _linesWanted
    });
    void _dwCfg;
  }

  // P-43：构成随深度演进——compose 一次，防线聚簇与兜底两处共用同一 spec 数组（按 enemies.length 顺序消费）。
  // #U35：noEnemies 时跳过构成抽样（不消耗 rng，敌数恒 0）。
  const enemyAvailable = (opts && typeof opts.enemyAvailable === 'function') ? opts.enemyAvailable : null;
  const composition = noEnemies ? [] : enemyCompositionForDepth(index, diff, rng, cfg, targetCount, enemyAvailable);
  // 构成数组耗尽时的兜底 id（两处兜底共用）：取池内首个可用 id，全不可用时回退各自既有缺省
  const rawPool = (cfg.enemyTankPool && cfg.enemyTankPool.length) ? cfg.enemyTankPool : [];
  const fallbackTankId = (enemyAvailable ? rawPool.filter(id => !!enemyAvailable(id))[0] : rawPool[0]) || null;
  const enemies = [];
  const clusterCentroids = [];

  // 计算多方向主角度（随整局确定性 rng 整体微调偏移）
  const baseAngleOffset = rng.range(0, Math.PI * 2);
  const sectorAngles = [];
  for (let s = 0; s < sectorsCount; s++) {
    sectorAngles.push(baseAngleOffset + (s * (Math.PI * 2) / sectorsCount));
  }

  // ================= #E6（2026-09-20）敌军生成点位改造 =================
  // 用户反馈：敌人生成太靠近边缘；要在部分建筑、路口生成；随难度加大，集中生成的敌人数量增加。
  // 实现：聚簇中心优先取「建筑/岩石中心 + 路口中心」候选点（junctionChance 进一步偏向路口），
  // 落在结构点的簇比例随难度从 structureChance → structureChanceMax 上升——
  // 「集中在建筑/路口的敌人数」随难度单调增加。
  // **B 档①（2026-09-23）变更**：本段（enemySpawn.structureChance/ structureChanceMax /
  // junctionChance / structRadius）现仅服务**回退路径**（defenseLine.enabled = false 的旧全向环带）；
  // 防线模式下锚点抽取由 RULES.nodeMap.defenseLine 承担（anchorJunctionChance + 结构/水体/林地簇候选池），
  // 敌人数改由防线容量 targetCount 决定，**不再恒等于 enemyCountForDifficulty**。
  const spawnCfg = cfg.enemySpawn || {};
  const structChanceBase = spawnCfg.structureChance !== undefined ? spawnCfg.structureChance : 0.55;
  const structChanceMax = spawnCfg.structureChanceMax !== undefined ? spawnCfg.structureChanceMax : 0.85;
  const structChance = structChanceBase + (structChanceMax - structChanceBase) * diffNorm;
  const structRadius = spawnCfg.structureRadius !== undefined ? spawnCfg.structureRadius : 130;
  const junctionPickChance = spawnCfg.junctionChance !== undefined ? spawnCfg.junctionChance : 0.35;
  // #G（2026-09-21）：建筑聚集掩体集合加入可破坏楼房 building（与 full/intact/ruined 同类结构体）
  const structCovers = templateResult.covers.filter(c =>
    (c.tier === 'full' || c.tier === 'intact' || c.tier === 'building' || c.tier === 'rock' || c.tier === 'ruined'));
  const junctions = templateResult.roadJunctions || [];
  const clampX = (v) => Math.max(60, Math.min(w - 60, v));
  const clampY = (v) => Math.max(60, Math.min(h - 60, v));
  const pickStructureCenter = () => {
    const farJunctions = junctions.filter(j => Math.hypot(j.x - playerSpawn.x, j.y - playerSpawn.y) >= minPlayerDist);
    if (farJunctions.length && rng() < junctionPickChance) {
      const j = farJunctions[Math.floor(rng() * farJunctions.length)];
      return { x: clampX(j.x), y: clampY(j.y) };
    }
    if (!structCovers.length) return null;
    for (let i = 0; i < 24; i++) {
      const c = structCovers[Math.floor(rng() * structCovers.length)];
      if (Math.hypot(c.x - playerSpawn.x, c.y - playerSpawn.y) < minPlayerDist) continue;
      // 建筑周边环形散布（不压在建筑体内，保留掩体可读性）
      const a = rng() * Math.PI * 2;
      const r = Math.max(c.w || 40, c.h || 40) * 0.5 + rng.range(10, structRadius);
      return { x: clampX(c.x + Math.cos(a) * r), y: clampY(c.y + Math.sin(a) * r) };
    }
    return null;
  };

  // B 档①（2026-09-23）：簇中心 = 各防线的地形锚点（沿推进轴由左至右排列），玩家逐条防线推进；
  // 配合 aiTriggerDist，一次通常只激活前方一条防线 ⇒ 「推进—遭遇—清剿」节奏。
  const centroids = [];
  if (defense.enabled) {
    for (const line of defense.lines) {
      for (const a of line.anchors) centroids.push({ x: a.x, y: a.y });
    }
  }
  // 回退路径（RULES.nodeMap.defenseLine.enabled = false）：旧全向环带扇区撒簇（原逻辑不变）
  // #U35：noEnemies（生存模式）不撒簇——敌人为 0，簇心无意义且会白耗 rng。
  if (!centroids.length && !noEnemies) {
    for (let c = 0; c < targetClusterCount; c++) {
      // #E6：按难度比例把簇中心放到建筑/路口（junctionChance 优先路口）
      const st = (rng() < structChance) ? pickStructureCenter() : null;
      if (st) { centroids.push(st); continue; }
      const sAng = sectorAngles[c % sectorsCount];
      const cAng = sAng + rng.range(-Math.PI / 6, Math.PI / 6);
      const cDist = rng.range(minPlayerDist, maxPlayerDist);
      centroids.push({
        x: Math.max(60, Math.min(w - 60, playerSpawn.x + Math.cos(cAng) * cDist)),
        y: Math.max(60, Math.min(h - 60, playerSpawn.y + Math.sin(cAng) * cDist))
      });
    }
  }

  // 围绕聚簇中心分发放置敌人，直到放满或尝试用尽
  let attempts = 0;
  const maxAttempts = targetCount * 80;
  while (enemies.length < targetCount && attempts < maxAttempts) {
    attempts++;
    const cluster = centroids[enemies.length % centroids.length];
    // 在簇中心周围 clusterRadius 范围内散布，若单车首发则贴近中心
    const inClusterDist = rng.range(0, clusterRadius);
    const inClusterAng = rng.range(0, Math.PI * 2);
    const ex = cluster.x + Math.cos(inClusterAng) * inClusterDist;
    const ey = cluster.y + Math.sin(inClusterAng) * inClusterDist;

    // 边界检测：必须在地图有效边界 [margin, w-margin] 内
    const margin = 50;
    if (ex < margin || ex > w - margin || ey < margin || ey > h - margin) continue;
    if (Math.hypot(ex - playerSpawn.x, ey - playerSpawn.y) < minPlayerDist) continue;

    // 彼此间距检测
    let tooClose = false;
    for (const e of enemies) {
      if (Math.hypot(ex - e.x, ey - e.y) < (cfg.enemyMinDist || 150)) { tooClose = true; break; }
    }
    if (tooClose) continue;

    // 避开掩体
    if (hitsCover(ex, ey, 60)) continue;

    const spec = composition[enemies.length] || {
      tankId: fallbackTankId || 'tiger-I',
      heightClass: 'medium', tankClass: 'medium', role: 'assault', elite: false, aiTier: aiTier, entityMults: entityMults
    };

    enemies.push({
      tankId: spec.tankId,
      x: Math.round(ex), y: Math.round(ey),
      hullAngle: Math.atan2(playerSpawn.y - ey, playerSpawn.x - ex),
      turretAngle: Math.atan2(playerSpawn.y - ey, playerSpawn.x - ex),
      heightClass: spec.heightClass,
      tankClass: spec.tankClass,       // P-46：类别（纯逻辑推导，浏览器侧经 configureTank 覆盖为 json class）
      role: spec.role,                 // P-43：构成深度演进附加 tag
      elite: spec.elite,               // P-43：精英标记
      statMult: statMult,              // 兼容保留
      entityMults: spec.entityMults,   // 全属性乘子表
      aiTier: spec.aiTier,             // AI 档位
      // #E7（2026-09-20）：正式对局生成的敌军启用「反应延迟」（首次接战后察觉/起转期），
      // 详见 RULES.ai.reactionSecondsBase；bench/单测裸实体不打此标 → 保持即时响应。
      aiReactEnabled: true
    });
    clusterCentroids.push({ x: Math.round(ex), y: Math.round(ey) });
  }

  // 兜底补满：若防线锚点周边因掩体密集/贴边未能凑齐 targetCount，用确定性网格扫描补足。
  // B 档①（2026-09-23）：防线模式下候选**限定在推进轴防线区间内**，并按「离最近防线锚点的距离」
  // 升序取点（贴防线补位）——旧口径按「离玩家最远」排序，会把未放满的敌人全推到地图最右缘成一列，
  // 破坏防线结构（探针实测 idx=3 四个敌人同列 x=5625 ⇒ 全部来自旧兜底）。
  if (enemies.length < targetCount) {
    const minDist = cfg.enemyMinDist || 150;
    const step = Math.max(20, minDist * 0.7);
    const anchors = [];
    if (defense.enabled) {
      for (const line of defense.lines) for (const a of line.anchors) anchors.push(a);
    }
    const gx0 = anchors.length ? Math.max(60, defense.lines[0].x0 - 60) : 60;
    const gx1 = anchors.length ? Math.min(w - 60, defense.lines[defense.lines.length - 1].x1 + 60) : w - 60;
    const cands = [];
    for (let gx = gx0; gx <= gx1; gx += step) {
      for (let gy = 60; gy <= h - 60; gy += step) {
        if (Math.hypot(gx - playerSpawn.x, gy - playerSpawn.y) < minPlayerDist) continue;
        let ok = true;
        for (const e of enemies) {
          if (Math.hypot(gx - e.x, gy - e.y) < minDist) { ok = false; break; }
        }
        if (!ok) continue;
        if (hitsCover(gx, gy, 60)) continue;
        let score;
        if (anchors.length) {
          // 防线模式：越贴近防线锚点越优先（score 越大越靠前）
          let near = Infinity;
          for (const a of anchors) near = Math.min(near, Math.hypot(gx - a.x, gy - a.y));
          score = -near;
        } else {
          // 回退模式（旧口径）：净空最大者优先
          let clear = Math.hypot(gx - playerSpawn.x, gy - playerSpawn.y) - minPlayerDist;
          for (const e of enemies) clear = Math.min(clear, Math.hypot(gx - e.x, gy - e.y) - minDist);
          score = clear;
        }
        cands.push({ x: gx, y: gy, clear: score });
      }
    }
    cands.sort((a, b) => b.clear - a.clear);
    for (const c of cands) {
      if (enemies.length >= targetCount) break;
      let ok = true;
      for (const e of enemies) {
        if (Math.hypot(c.x - e.x, c.y - e.y) < minDist) { ok = false; break; }
      }
      if (!ok) continue;
      const spec = composition[enemies.length] || {
        tankId: fallbackTankId || 'dummy',
        heightClass: 'medium', tankClass: 'medium', role: 'assault', elite: false, aiTier: aiTier, entityMults: entityMults
      };
      enemies.push({
        tankId: spec.tankId,
        x: Math.round(c.x), y: Math.round(c.y),
        hullAngle: Math.atan2(playerSpawn.y - c.y, playerSpawn.x - c.x),
        turretAngle: Math.atan2(playerSpawn.y - c.y, playerSpawn.x - c.x),
        heightClass: spec.heightClass,
        tankClass: spec.tankClass,       // P-46：类别
        role: spec.role,                     // P-43：构成深度演进附加 tag
        elite: spec.elite,                   // P-43：精英标记
        statMult: statMult,
        entityMults: spec.entityMults,    // #76 A / P-43：兜底补满路径同样带 per-enemy 全属性乘子表
        aiTier: spec.aiTier               // P-34 C / P-43：兜底补满路径同样带 per-enemy 档位
      });
    }
  }

  // A17 方案1：生成期 LoS 走廊保证（世界帧，生成后处理）。
  // 用"节点 seed 派生的独立子流"驱动侧移随机方向，绝不消耗整局 rng（保证：
  // 无遮挡节点布局零变化、仅曾零开火节点 covers 改变 → 回放 hash 只对这些节点变化）。
  // 真实 spawn / 敌簇质心此时才确定（依赖 covers 的拒绝采样），故在生成后世界帧处理，
  // 而非把 losHints 回传给 generateNode（避免扰动 generateNode 的 rng 流序）。
  let losClusters = clusterCentroids.slice();
  if (!losClusters.length && enemies.length) losClusters = enemies.map(e => ({ x: e.x, y: e.y }));
  if (losClusters.length && typeof ensureLoSCorridor === 'function') {
    const losRng = createRNG((((Number(templateResult.seed) >>> 0) ^ 0x4C05A3) + 0x9E3779B9) >>> 0);
    ensureLoSCorridor(templateResult.covers,
      {
        spawn: playerSpawn, clusters: losClusters, bounds: { w: w, h: h },
        // #Q5（2026-10-12）：挪移候选位避开实体出生点（敌军+玩家）——走廊后置运行，
        // 掩体侧移不得落到出生点上（实测 8 处违反 60px 净空契约）。
        avoid: [playerSpawn].concat(enemies.map(e => ({ x: e.x, y: e.y })))
      }, losRng);
  }
  // 记录 A17 走廊所针对的敌簇质心（供校验/调试；不改变既有字段语义）
  const enemyClusters = losClusters;

  // 友军据点：左 1/4 区域、概率出现、远离敌军与玩家出生点（§2.2：消极防御、可被摧毁）
  // 2026-10-27 用户裁定：**标准模式不再预生成友军据点**（`env.noOutpost`）。
  //   仍消耗一次 outpostRoll，避免改变后续 rng 流导致整条 run 布局漂移。
  const outpostRoll = rng();
  let outpost = null;
  // 2026-10-29（用户裁定）：**Boss 与生存模式不再生成友军据点**。
  //   据点是早期原型的静止友军（team:'ally' + nodeSpawn 但不可指挥），与现在的指挥编队
  //   （isAllySquad）混在同一阵营里，玩家会把「不听指令的友军」当成 bug。标准模式此前已由
  //   env.noOutpost 关闭，本次把 Boss（isBoss）与生存（noEnemies）一并收口到生成器内，
  //   避免再依赖调用方记得传参。
  //   rng 消耗保留（outpostRoll 照旧抽一次）——否则整条 run 的后续布局会漂移。
  const outpostAllowed = !(env && env.noOutpost) && !isBoss && !noEnemies;
  if (outpostAllowed && outpostRoll < (cfg.outpostChance !== undefined ? cfg.outpostChance : 0.7)) {
    let guard = 0;
    while (guard++ < 200) {
      const ox = rng.range(w * 0.12, w * 0.30);
      const oy = rng.range(h * 0.2, h * 0.8);
      if (Math.hypot(ox - playerSpawn.x, oy - playerSpawn.y) < 180) continue;
      let tooClose = false;
      for (const e of enemies) {
        if (Math.hypot(ox - e.x, oy - e.y) < (cfg.enemyMinPlayerDist || 250) * 0.8) { tooClose = true; break; }
      }
      if (tooClose) continue;
      if (hitsCover(ox, oy, 48)) continue;
      outpost = { x: Math.round(ox), y: Math.round(oy) };
      break;
    }
  }

  // P-37：Boss 节点周期标记 —— 每第 bossInterval 个节点为 Boss 战（index 4/9/14…）。
  // 预标 node.boss=true 并清空常规敌人（沿用原链尾 Boss 处理：Boss 战不混普通敌军）；
  // Boss 具体定义（name/loot/summons）由 UI 层进入战斗时从 Boss 池懒指定（保持本模块零 IO）。
  // #MODE（2026-10-15）：bossOnly 模式下全节点强制 Boss 标记。
  const bossMark = isBoss;
  if (bossMark) enemies.length = 0;

  // P-38：击杀配额（仅常规节点）——节点结束条件由「初始全灭」改为「节点内击杀数 ≥ quota」。
  // Boss 节点不定义配额（summons 即其机制，禁用递增生成）。
  // #U35（2026-10-18）：noEnemies（生存模式）同样 quota=null —— 否则 standard 的
  // nodeClearance / reinforcementTick / reinforcementPossible 会把「无敌人可打」误读成
  // 「配额未达成 ⇒ 节点未完成」（生存模式由波次 UI 自行判定清场，不走节点完成链路）。
  const quota = (bossMark || noEnemies) ? null : quotaForDifficulty(enemies.length, diff);
  // 2026-10-30 MS2 复查：波次导演节点标记（与 return 字面量的 encounter 字段同源）
  const nodeEncounter = (!bossMark && !noEnemies) && !!(typeof RULES !== 'undefined'
    && RULES.encounter && RULES.encounter.enabled && RULES.encounter.standardEnabled);

  // ==== 2026-10-30 MS2 复查（用户指认「点位周边要有掩体以防御玩家的进攻」）====
  //   防线掩体**按点位带生成竖墙段**，位置取「相邻点位的中间」而不是点位正前方：
  //   · 玩家从 -x 进攻 ⇒ 竖墙（angle=π/2、长 110~200、厚 22）横在**进攻通道**上，挡住斜射与推进；
  //   · 点位正前方**留空**——坦克守在墙侧的射击口，不会被自己的工事堵住炮线
  //     （2026-10-30 前一版把墙放在点位正前 44px，敌人全在墙前，既没掩护又和玩家隔墙对射）；
  //   · 墙沿 y 落在 spot.y + 间距/2，天然错开点位，成锯齿状一条防线；
  //   · 墙平面在 spot.x-230——**最前一档纵深（heavy -160）之前**，整条防线都位于工事之后。
  //   只在 encounter 节点生成；压路的段由下方 clearCoversOnRoads 收尾推到路侧。
  if (nodeEncounter) {
    const wallDefs = (typeof RULES !== 'undefined' && RULES.coverTiers) ? RULES.coverTiers : {};
    const wallTier = wallDefs['wall'] || {};
    const wallHp = (wallTier.hp !== undefined) ? wallTier.hp : 4;
    for (const line of defense.lines) {
      const spots = line.lineSpots || [];
      for (let k = 0; k < spots.length; k++) {
        const spot = spots[k];
        const next = spots[k + 1] || null;
        // 半间距：有下一点取中点，末点沿用前一段的半间距（保持同一节距）
        const halfGap = next ? (next.y - spot.y) / 2
          : (k > 0 ? (spot.y - spots[k - 1].y) / 2 : 120);
        const wy = spot.y + halfGap;
        const wLen = Math.max(110, Math.min(200, Math.abs(halfGap) * 1.1));
        // 墙平面取**最前一档纵深之前**（heavy 在 spot.x-160，见 tank_battle CLS_DEPTH），
        //   这样整条防线都落在工事之后；错开的 y 保证各自射击口不被自家墙堵住。
        const wx = spot.x - 230;
        const wThick = 22;
        if (wx < 40 || wy < 40 || wy > h - 40) continue;
        // 去重：placeDefenseWalls 已在**防线中心 x** 铺过一整列竖墙（RULES.nodeMap.defenseWalls），
        //   点位旁 130px 内已有墙体时不再加段——否则同一处叠两层墙，画面糊成一团。
        //   只对**其它墙**做间距检查：点位本就吸附在路口/结构/林地候选上，与建筑/植被相邻是本意。
        let hit = false;
        for (const c of templateResult.covers) {
          if (c.tier !== 'wall' && c.tier !== 'wall_breakable') continue;
          if (Math.abs(c.x - wx) < 130 && Math.abs(c.y - wy) < 130) { hit = true; break; }
        }
        if (hit) continue;
        templateResult.covers.push({
          x: Math.round(wx), y: Math.round(wy),
          w: wLen, h: wThick, angle: Math.PI / 2,
          tier: 'wall', hp: wallHp,
          wallStyle: 'concrete', defenseLine: true
        });
      }
    }
    // 收尾：这些段是在 generateNode 的 clearCoversOnRoads **之后**追加的 ⇒ 必须再过一遍，
    //   否则竖墙会压在路面上（test-modes「structure/foliage 不得压路」不变量）。压路的段由
    //   该函数确定性推到路侧，仍留在点位附近。函数未注入的极简 Node 夹具下跳过。
    //   E3（2026-11-01，探针条件 C1）：points 模式下本块的点位墙 + 上方 placeDefenseWalls 的
    //   点驱动列墙都发生在 road append 之后，此处一次收尾同时覆盖两个来源（位置在收尾链末端，
    //   C3 的 clearCoversOnWater 在 strip 内部仍保持最后一环不动）。
    if (typeof clearCoversOnRoads === 'function') {
      clearCoversOnRoads(templateResult.covers, null, { bounds: { minX: 0, minY: 0, maxX: w, maxY: h } });
    }
  }

  const node = {
    index: index,
    difficulty: diff,
    quota: quota,            // P-38：击杀配额（null = Boss 节点禁用递增/配额制）
    aiTier: aiTier,          // P-13：AI 策略复杂度档位（0~2，供未来 AI 分级消费）
    statMult: statMult,      // P-13：数值强度乘数（兼容保留 = entityMults.maxHp）
    entityMults: entityMults, // #76 A：全属性难度乘子表（节点级快照，敌军逐个引用同值）
    difficultyLevel: difficultyLevel,  // P-34：本节点生成时的跨局难度等级（溯源用）
    boss: bossMark ? true : null,      // P-37：周期 Boss 标记（true=待 UI 层指定定义；null=普通节点）
    // 2026-10-30 MS2/C0：波次导演标记——普通节点 true（页面接线按波次投送敌人、
    //   跳过 materializeNode 的一次性铺敌）；Boss（有自己的 summons 分波）与生存
    //   （noEnemies，页面波次管线自管）为 false。消费方 tank_battle.html 进节点分流。
    encounter: (!bossMark && !noEnemies) && !!(typeof RULES !== 'undefined'
      && RULES.encounter && RULES.encounter.enabled && RULES.encounter.standardEnabled),
    seed: templateResult.seed,
    w: w,
    h: h,
    template: { id: templateResult.template.id, name: templateResult.template.name },
    biome: templateResult.biome || null,   // P-36/#81：地面主题标签（battle drawGround 消费）
    biomeZones: templateResult.biomeZones || null,  // #1（2026-10-16）：多 biome 区段
    // #U35（2026-10-18）：strip 片的行/列元数据（多行片测试与调试用；方形路径为 null）
    chunks: templateResult.chunks || null,
    chunkRows: templateResult.chunkRows || 1,
    rowHeights: templateResult.rowHeights || null,
    covers: templateResult.covers,
    // v2（2026-09-16）：路口中心（已随 covers 一起从 generateNode 局部系平移到世界系）。
    // 渲染层 bakeNodeGroundLayer 据此在路口断开中心虚线，使交叉处读作「路口」。
    roadJunctions: (templateResult.roadJunctions || []).map(j => ({ x: j.x + centerX, y: j.y + centerY, r: j.r })),
    playerSpawn: playerSpawn,
    enemyClusters: enemyClusters,
    enemies: enemies,
    // B 档②/③（2026-09-23）：防线布局（推进轴 x 区间）与出口线——运行时用于「增援只补前方防线」
    // 与推进式完成判定（nodeClearance）。防线制关闭时为空数组。
    defenseLines: defense.enabled ? defense.lines.map(l => ({ x0: l.x0, x1: l.x1 })) : [],
    // E1/E3（2026-11-01 PLAN §2.8.5）：防御点（每点 {x,y,kind}）。points 模式（enabled=true）
    //   持久化 [C2] 回填后的点位；false 路径恒 []（零回归——E2 页面消费后续批次切换）。
    defensePoints: pointsMode ? defense.points : [],
    // 2026-10-30 MS2 复查（用户指认）：encounter 节点的波次投送落点 = 防线锚点
    //   （敌人守在防线工事上，不是刷在玩家脸上）。anchors 坐标此前只用于生成期
    //   （铺敌拒绝采样 / placeDefenseWalls 对齐），未持久化到 node —— 本键补齐。
    //   消费方：tank_battle.html battleSpawnWaveUnits（波次投送落位）。
    // 按防线分组（每道防线 = 一波敌人的落位线；波次 i → 防线 i % lineCount，
    //   防线按 x 升序生成 ⇒ W1 在最近防线、逐波向出口推进，与玩家推进轴一致）
    encounterAnchors: (!bossMark && !noEnemies && defense.enabled &&
      typeof RULES !== 'undefined' && RULES.encounter && RULES.encounter.enabled &&
      RULES.encounter.standardEnabled)
      ? defense.lines.map(l => l.lineSpots || [])
      : [],
    exitX: w * ((cfg.exitZone && cfg.exitZone.xFraction !== undefined) ? cfg.exitZone.xFraction : 0.93),
    outpost: outpost,
    // M3-J（2026-11-03）：类型专属目标数据（守点坐标 / 占领点 / 通道）。
    //   null 时**不写语义差异**（老行为）；只有在 nodeKinds 总开关打开且本节点是三型之一时才非空。
    //   页面消费：battle 用 guardTarget 位置建护墙环内的守点、用 capturePoints 建占领区。
    typeObjective: kindGeometry ? kindGeometry.typeObjective : null,
    // #N4：本节点生成收尾的 rng 状态（extendRun 免重放续接用；与节点内容同级确定性）
    rngState: (typeof rng.getState === 'function') ? rng.getState() : undefined,
    cleared: false
  };
  // M3-B（2026-11-02）：类型标签——关闭态**不写字段**（零回归，test-map 有负向断言）；
  //   Boss / 生存节点 kind = null（不参与类型体系，见 specs/combat/node-mission-types.md）。
  // M3-J（2026-11-03）：改为调用 computeNodeKind —— 与生成期几何前瞻**同一个实现体**，
  //   杜绝「几何按 A 算、标签写 B」的两套口径。
  const nkCfg = nodeKindsConfig();
  if (nkCfg) {
    node.kind = computeNodeKind({
      seed: templateResult.seed, index: index, cfg: nkCfg,
      boss: bossMark, noEnemies: noEnemies,
    });
  }
  return node;
}

// 点是否落在任一掩体内（考虑旋转与多边形 verts；padding 外扩）。
// box 掩体：将点旋转到掩体局部坐标系后做半轴比较；
// 带 verts/collisionVerts 的多边形掩体：点旋转到局部后做"点在多边形内"判定，
// 并以到各边距离做 padding 缓冲。纯函数、确定性、无外部依赖。
function pointInCover(covers, x, y, padding) {
  for (const c of covers) {
    if (pointInCoverOne(c, x, y, padding)) return true;
  }
  return false;
}

// 单个掩体的点命中（pointInCover 的拆出，供索引化查询复用）
function pointInCoverOne(c, x, y, padding) {
  if (!c) return false;
  if (c.verts || c.collisionVerts) {
    return pointInCoverPoly(c, x, y, padding);
  }
  const dx = x - c.x, dy = y - c.y;
  const ang = -(c.angle || 0);
  const ca = Math.cos(ang), sa = Math.sin(ang);
  const lx = dx * ca - dy * sa;
  const ly = dx * sa + dy * ca;
  return Math.abs(lx) <= (c.w || 0) / 2 + padding && Math.abs(ly) <= (c.h || 0) / 2 + padding;
}

// ---------- #N4 掩体占位空间索引（strip 节点性能） ----------
// strip 节点 covers 300~1100：敌人生成（targetCount×80 次尝试）、兜底网格、出生点/据点
// 选址对 pointInCover 的调用达百万级（CPU profile 实测 pointInCover + makeNode 内联循环
// 合计 ~50%）。按 256px 网格预索引每个掩体的包络 AABB，点查询只取所在格 ±ring 环
// （ring = ceil(padding/cell)，保证覆盖半径 padding 内的一切掩体）。
// 索引只做候选粗筛，精判仍走 pointInCoverOne ⇒ 与全表扫描语义完全一致。
const COVER_IDX_CELL = 256;
function buildCoverIndex(covers) {
  const map = new Map();
  const cell = COVER_IDX_CELL;
  const put = (key, i) => { let a = map.get(key); if (!a) { a = []; map.set(key, a); } a.push(i); };
  for (let i = 0; i < covers.length; i++) {
    const c = covers[i];
    if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.y)) continue;
    // 包络半幅（旋转矩形解析包络 / 多边形逐顶点 / 多段取并集外包络）
    let ex, ey;
    const a = c.angle || 0;
    if (c.segments && c.segments.length) {
      // 多段连通（河流）：索引并集 = 实例矩形框（pointInCoverOne 对带 segments 的实例
      // 仍按 c.x/c.y/c.w/c.h 判矩形命中）∪ 各段 AABB。只取任一会漏检/错检。
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      const say = Math.sin(a), cay = Math.cos(a);
      const hw0 = (c.w || 0) / 2, hh0 = (c.h || 0) / 2;
      const ex0 = Math.abs(cay) * hw0 + Math.abs(say) * hh0;
      const ey0 = Math.abs(say) * hw0 + Math.abs(cay) * hh0;
      minX = Math.min(minX, c.x - ex0); maxX = Math.max(maxX, c.x + ex0);
      minY = Math.min(minY, c.y - ey0); maxY = Math.max(maxY, c.y + ey0);
      for (const s of c.segments) {
        const hx = (s.w || c.w || 0) / 2, hy = (s.h || c.h || 0) / 2;
        const sx = c.x + (s.dx || 0), sy = c.y + (s.dy || 0);
        const sa2 = (s.angle || 0) + a;
        const sex = Math.abs(Math.cos(sa2)) * hx + Math.abs(Math.sin(sa2)) * hy;
        const sey = Math.abs(Math.sin(sa2)) * hx + Math.abs(Math.cos(sa2)) * hy;
        minX = Math.min(minX, sx - sex); maxX = Math.max(maxX, sx + sex);
        minY = Math.min(minY, sy - sey); maxY = Math.max(maxY, sy + sey);
      }
      if (!Number.isFinite(minX)) continue;
      const x0 = Math.floor(minX / cell), x1 = Math.floor(maxX / cell);
      const y0 = Math.floor(minY / cell), y1 = Math.floor(maxY / cell);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 64) { put('*', i); continue; }
      for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) put(gx + ',' + gy, i);
      continue;
    }
    if (c.verts && c.verts.length >= 3) {
      const ca = Math.cos(a), sa = Math.sin(a);
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const v of c.verts) {
        const wx = c.x + v[0] * ca - v[1] * sa, wy = c.y + v[0] * sa + v[1] * ca;
        if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
        if (wy < minY) minY = wy; if (wy > maxY) maxY = wy;
      }
      // #1 多边形道路/河流：verts 未必以 c.x/c.y 为中心，直接用世界系 bbox，勿用 c.x±ex
      const x0 = Math.floor(minX / cell), x1 = Math.floor(maxX / cell);
      const y0 = Math.floor(minY / cell), y1 = Math.floor(maxY / cell);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 64) { put('*', i); continue; }
      for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) put(gx + ',' + gy, i);
      continue;
    } else {
      const hw = (c.w || 0) / 2, hh = (c.h || 0) / 2;
      ex = Math.abs(Math.cos(a)) * hw + Math.abs(Math.sin(a)) * hh;
      ey = Math.abs(Math.sin(a)) * hw + Math.abs(Math.cos(a)) * hh;
    }
    const x0 = Math.floor((c.x - ex) / cell), x1 = Math.floor((c.x + ex) / cell);
    const y0 = Math.floor((c.y - ey) / cell), y1 = Math.floor((c.y + ey) / cell);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 64) { put('*', i); continue; }
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) put(gx + ',' + gy, i);
  }
  return { map: map, cell: cell };
}

// 索引化点查询（与 pointInCover 语义一致；保守 ring 保证不漏检）
function pointInCoverIndexed(idx, covers, x, y, padding) {
  if (!idx || !Number.isFinite(x) || !Number.isFinite(y)) return pointInCover(covers, x, y, padding);
  const cell = idx.cell;
  const ring = Math.max(1, Math.ceil((padding || 0) / cell));
  const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
  for (let gx = cx - ring; gx <= cx + ring; gx++) {
    for (let gy = cy - ring; gy <= cy + ring; gy++) {
      const arr = idx.map.get(gx + ',' + gy);
      if (!arr) continue;
      for (const i of arr) if (pointInCoverOne(covers[i], x, y, padding)) return true;
    }
  }
  const wild = idx.map.get('*');
  if (wild) for (const i of wild) if (pointInCoverOne(covers[i], x, y, padding)) return true;
  return false;
}

// 多边形掩体命中测试（局部坐标 verts / collisionVerts；含 padding 边距缓冲）
function pointInCoverPoly(c, x, y, padding) {
  const vs = c.verts || c.collisionVerts;
  if (!vs || vs.length < 3) {
    const dx = x - c.x, dy = y - c.y;
    const ang = -(c.angle || 0);
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const lx = dx * ca - dy * sa, ly = dx * sa + dy * ca;
    return Math.abs(lx) <= (c.w || 0) / 2 + padding && Math.abs(ly) <= (c.h || 0) / 2 + padding;
  }
  const dx = x - c.x, dy = y - c.y;
  const ang = -(c.angle || 0);
  const ca = Math.cos(ang), sa = Math.sin(ang);
  const lx = dx * ca - dy * sa, ly = dx * sa + dy * ca;
  let inside = false;
  for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
    const xi = vs[i][0], yi = vs[i][1], xj = vs[j][0], yj = vs[j][1];
    if (((yi > ly) !== (yj > ly)) && (lx < (xj - xi) * (ly - yi) / (yj - yi) + xi)) inside = !inside;
  }
  if (inside) return true;
  if (padding > 0) {
    for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
      if (segDist(lx, ly, vs[i][0], vs[i][1], vs[j][0], vs[j][1]) <= padding) return true;
    }
  }
  return false;
}

// 点到线段最短距离（多边形边距缓冲用）
function segDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const wx = px - ax, wy = py - ay;
  const len2 = vx * vx + vy * vy;
  let t = len2 > 0 ? (wx * vx + wy * vy) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + t * vx, cy = ay + t * vy;
  return Math.hypot(px - cx, py - cy);
}

/**
 * 为玩家出生点确定性选址：返回 covers 包围盒（含 padding）外、节点边界内、
 * 且尽量贴近默认左缘点 (0.10w, h/2) 的合法点。
 * 仅使用传入的 rng（禁止 Math.random），以保证整局确定性。
 * #X3（2026-10-20）：`covers` 应传**不可出生集合**（阻挡结构 ∪ 液态地形），由 makeNode 的
 * `tierForbidsSpawn` 过滤产出——水域也必须排除，否则玩家开局落水触发溺毙倒计时。
 * 兜底链四级：系统 nudges → rng 采样 → 径向推离 → **环形就近搜索**（新增，保证水域/阻挡
 * 全覆盖，仅当 384 个候选全失败才退回钳制点）。
 * @param {Array} covers 世界坐标掩体列表（含水域 tier）
 * @param {number} w 节点世界宽
 * @param {number} h 节点世界高
 * @param {any} rng createRNG 实例
 * @param {number} margin 与掩体/边界的最小间距
 * @param {any} [coverIdx] 可选空间索引（buildCoverIndex 产出；strip 规模 covers 下避免全表扫描）
 * @returns {{x:number, y:number}}
 */
function findPlayerSpawn(covers, w, h, rng, margin, coverIdx) {
  const origX = w * 0.10, origY = h / 2;
  const loX = margin, hiX = w - margin;
  const loY = margin, hiY = h - margin;

  // 代价：优先保留左缘意图——横向外移（增大 x）加权更重，纵向贴近中线。
  const cost = (x, y) => {
    const dx = (x - origX) * 1.5;
    const dy = y - origY;
    return dx * dx + dy * dy;
  };
  const clamp = (x, y) => ({
    x: Math.max(loX, Math.min(hiX, x)),
    y: Math.max(loY, Math.min(hiY, y))
  });

  let best = null, bestCost = Infinity;
  const hits = coverIdx
    ? (x, y, pad) => pointInCoverIndexed(coverIdx, covers, x, y, pad)
    : (x, y, pad) => pointInCover(covers, x, y, pad);
  const consider = (x, y) => {
    const p = clamp(x, y);
    if (hits(p.x, p.y, margin)) return;
    const c = cost(p.x, p.y);
    if (c < bestCost) { bestCost = c; best = p; }
  };

  // 系统 nudges（确定性，不耗 rng）：
  // 保持中线、x 向右内推 0.10w → 0.20w；
  for (let i = 1; i <= 16; i++) consider(origX + i * 0.00625 * w, origY);
  // 保持左缘、y 在 [0.12h, 0.88h] 上下移动；
  for (let i = 1; i <= 32; i++) consider(origX, loY + (hiY - loY) * (i / 33));

  // rng 驱动候选：左缘偏向区域 [0.10w, 0.30w]×[margin, h-margin] 确定性采样，
  // 与系统 nudges 一并取代价最小的合法点（保持就近 + 确定性）。
  for (let i = 0; i < 60; i++) {
    consider(rng.range(w * 0.10, w * 0.30), rng.range(loY, hiY));
  }
  if (best) return best;

  // 绝对兜底：把出生点沿"掩体中心→默认点"向量径向推出违规掩体外缘，
  // 若仍被阻挡则继续沿该方向外推，直到清空（受步数限制）；最后钳制到边界内。
  let offending = null;
  for (const c of covers) {
    if (!c || !Number.isFinite(c.x)) continue;
    const halfW = (c.w || 0) / 2 + margin, halfH = (c.h || 0) / 2 + margin;
    if (Math.abs(origX - c.x) <= halfW && Math.abs(origY - c.y) <= halfH) { offending = c; break; }
  }
  if (offending) {
    let vx = origX - offending.x, vy = origY - offending.y;
    const len0 = Math.hypot(vx, vy);
    if (len0 < 1e-6) { vx = -1; vy = 0; } else { vx /= len0; vy /= len0; }
    const reachX = (offending.w || 0) / 2 + margin + 5;
    const reachY = (offending.h || 0) / 2 + margin + 5;
    const tX = vx !== 0 ? reachX / Math.abs(vx) : Infinity;
    const tY = vy !== 0 ? reachY / Math.abs(vy) : Infinity;
    let t = Math.max(tX, tY);
    const stepInc = (offending.w || 0) * 0.25 + (offending.h || 0) * 0.25 + margin;
    for (let step = 0; step < 64; step++) {
      const p = clamp(offending.x + vx * t, offending.y + vy * t);
      if (!hits(p.x, p.y, margin)) return p;
      t += stepInc;
    }
  }
  // #X3（2026-10-20）：极端兜底前的**水域复核**。上面的推离循环与下面的钳制兜底都可能
  // 把点留在河道/湖面上（`covers` 现含水域，但推离方向可能与水域方向同向、或点到界外被钳回）。
  // 兜底改为：以默认点为中心做确定性环形搜索（不动 rng），取最近的一个「既不在不可出生
  // 集合、也在界内」的落点；环形搜索全部失败才退回原钳制点（保证至少不抛错、不出界）。
  {
    const cx = clamp(origX, origY).x, cy = clamp(origX, origY).y;
    if (!hits(cx, cy, margin)) return { x: cx, y: cy };
    const stepPx = Math.max(24, Math.min(margin, 96));
    // 24 环 × 每环 16 方向 = 384 个候选点，半径上限 stepPx*24（≥576px），确定性全覆盖
    for (let ring = 1; ring <= 24; ring++) {
      const rad = ring * stepPx;
      for (let k = 0; k < 16; k++) {
        const ang = (k / 16) * Math.PI * 2;
        const p = clamp(cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad);
        if (!hits(p.x, p.y, margin)) return p;
      }
    }
  }
  // 极端兜底：左缘中点（即便仍可能被极少极端布局阻挡，至少保证在界内）。
  return clamp(origX, origY);
}

/**
 * 生成一局：线性节点链（开放式链的初始段）。
 * @param {number|string} [seed] 整局确定性种子；缺省随机
 * @param {number} [count] 初始节点数（缺省 RULES.nodeMap.runNodeCount 或 5，上限 12；
 *   开放式链下后续经 extendRun 无限追加）
 * @param {any} [env] 环境注入：{ viewport: { vw, vh }, difficultyLevel: number }；
 *   env 会存入返回值 run.env 供 extendRun 复用（保持确定性续接）
 * @param {any} [opts] 生成选项：{ enemyAvailable?: (id: string) => boolean }——阵营可用性谓词（序 8 ③），
 *   逐节点透传给 makeNode，并存入 run.genOpts 供 extendRun 复用（续接与一次性生成长链同口径）
 * @returns {{ nodes: any[], seed: number|string, env: any, difficultyLevel: number, genOpts: any }}
 */
function generateRun(seed, count, env, opts) {
  const cfg = nodeConfig();
  const nodeCount = Math.max(1, Math.min(12, count || cfg.runNodeCount || 5));
  const s = seed !== undefined ? seed : Math.floor(Math.random() * 1000000);
  const rng = createRNG(s);
  const nodes = [];
  for (let i = 0; i < nodeCount; i++) {
    nodes.push(makeNode(i, rng, env, opts));
  }
  // M3-B：链级类型规则（突破置中段 / 非战斗节点替换不追加）。关闭态空转。
  applyRunKinds(nodes, 0);
  const difficultyLevel = (env && Number.isFinite(env.difficultyLevel)) ? env.difficultyLevel : 0;
  return { nodes: nodes, seed: s, env: env || null, difficultyLevel: difficultyLevel, genOpts: opts || null };
}

/**
 * 生存模式补给站配置（唯一配置源 RULES.nodeMap.strip.survivalSupply；缺省值与 RULES 同口径）。
 * @param {any} [override] 可选覆盖（generateSurvivalRun 透传 RULES 表；测试可注入）
 * @returns {any} 归一化后的配置对象
 */
function survivalSupplyConfig(override) {
  const cfg = nodeConfig();
  const base = (cfg.strip && cfg.strip.survivalSupply) || {};
  const src = Object.assign({}, base, override || {});
  return {
    count: src.count !== undefined ? src.count : 4,
    cornerMargin: src.cornerMargin !== undefined ? src.cornerMargin : 0.14,
    searchRadius: src.searchRadius !== undefined ? src.searchRadius : 180,
    searchRadiusMax: src.searchRadiusMax !== undefined ? src.searchRadiusMax : 320,
    minStationDist: src.minStationDist !== undefined ? src.minStationDist : 700,
    minPlayerDist: src.minPlayerDist !== undefined ? src.minPlayerDist : 520,
    coverPad: src.coverPad !== undefined ? src.coverPad : 60,
    reachGrid: src.reachGrid !== undefined ? src.reachGrid : 40
  };
}

// 阻挡掩体判定（补给点时用）：passability 0 或 shellBlock true/'solid'/'wall'。
// 与 tank_cover.resolveCoverCollisions 的 blocked 口径同源，另加新掩体语义 'wall'（部位裁剪仍不可穿行）。
function supplyBlockingCovers(covers) {
  const out = [];
  for (const c of (covers || [])) {
    if (!c) continue;
    const def = (typeof RULES !== 'undefined' && RULES.coverTiers) ? RULES.coverTiers[c.tier] : null;
    if (!def) continue;
    if (def.passability === 0 || def.shellBlock === true || def.shellBlock === 'solid' || def.shellBlock === 'wall') {
      out.push(c);
    }
  }
  return out;
}

// 液态地形（不能停留：water/river，passability 0.4 + 溺毙风险）
function supplyLiquidCovers(covers) {
  const out = [];
  for (const c of (covers || [])) {
    if (!c) continue;
    const def = (typeof RULES !== 'undefined' && RULES.coverTiers) ? RULES.coverTiers[c.tier] : null;
    if (def && def.tierGroup === 'liquid') { out.push(c); continue; }
    if (c.tier === 'water' || c.tier === 'river') out.push(c);
  }
  return out;
}

/**
 * 可达性：从 node.playerSpawn 出发，以「passability === 0 的 cover」为阻挡（按 OBB 含 20px 半径），
 * 在 [0,w]×[0,h] 上以 cfg.reachGrid（缺省 40px）建网格做 8 邻域 BFS；目标格可达即 true。
 * 网格**缓存**在同一 node 上（node._reachGrid），同一节点只建一次（BFS 结果缓存）。
 *
 * 说明：阻挡只认 passability===0（墙/岩石/永久掩体等实体）；水体 passability 0.4 = 减速通行的
 * 液面，语义上「可驶过但会溺毙」，故由 placeSupplyStations 的独立水体判据排除，不进 BFS 阻挡。
 *
 * @param {any} node 节点（含 w/h/covers/playerSpawn）
 * @param {{x:number,y:number}} pt 待判定点（世界坐标）
 * @param {any} [cfg] 配置（可只给 reachGrid；缺省读 RULES.nodeMap.strip.survivalSupply）
 * @returns {boolean} 是否可达
 */
function isReachableFromSpawn(node, pt, cfg) {
  if (!node || !pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return false;
  const c = cfg || survivalSupplyConfig();
  const g = Math.max(10, Math.round(c.reachGrid || 40));
  const w = node.w, h = node.h;
  if (!(w > 0) || !(h > 0)) return false;
  if (pt.x < 0 || pt.x > w || pt.y < 0 || pt.y > h) return false;
  let cache = node._reachGrid;
  if (!cache || cache.g !== g || cache.w !== w || cache.h !== h) {
    const cols = Math.floor(w / g) + 1;
    const rows = Math.floor(h / g) + 1;
    const blockers = supplyBlockingCovers(node.covers).filter(b => {
      const def = RULES.coverTiers[b.tier];
      return !!(def && def.passability === 0);
    });
    const TANK_R = 20;   // 按车体半宽膨胀（与 test-strip 的 38px 通道口径同源：半宽 19~20px）
    const blocked = new Uint8Array(cols * rows);
    for (let gy = 0; gy < rows; gy++) {
      const y = gy * g;
      for (let gx = 0; gx < cols; gx++) {
        const x = gx * g;
        let bl = 0;
        for (const b of blockers) {
          if (pointInCoverOne(b, x, y, TANK_R)) { bl = 1; break; }
        }
        blocked[gy * cols + gx] = bl;
      }
    }
    // BFS 种子 = 距 playerSpawn 最近的自由格（spawn 自身落在墙边时网格量化可能压线）
    const ps = node.playerSpawn || { x: w * 0.10, y: h / 2 };
    let sgx = -1, sgy = -1, bestD = Infinity;
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        if (blocked[gy * cols + gx]) continue;
        const d = (gx * g - ps.x) * (gx * g - ps.x) + (gy * g - ps.y) * (gy * g - ps.y);
        if (d < bestD) { bestD = d; sgx = gx; sgy = gy; }
      }
    }
    const reached = new Uint8Array(cols * rows);
    if (sgx >= 0) {
      const queue = [sgy * cols + sgx];
      reached[sgy * cols + sgx] = 1;
      let head = 0;
      while (head < queue.length) {
        const cur = queue[head++];
        const cy = (cur / cols) | 0, cx = cur % cols;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const ny = cy + dy, nx = cx + dx;
            if (ny < 0 || ny >= rows || nx < 0 || nx >= cols) continue;
            const ni = ny * cols + nx;
            if (blocked[ni] || reached[ni]) continue;
            reached[ni] = 1;
            queue.push(ni);
          }
        }
      }
    }
    cache = { g: g, w: w, h: h, cols: cols, rows: rows, blocked: blocked, reached: reached };
    node._reachGrid = cache;
  }
  const gx = Math.max(0, Math.min(cache.cols - 1, Math.round(pt.x / cache.g)));
  const gy = Math.max(0, Math.min(cache.rows - 1, Math.round(pt.y / cache.g)));
  return cache.reached[gy * cache.cols + gx] === 1;
}

/**
 * 生存模式补给站放置（2026-10-22 第五批 B4-2 重写）：**四角各 1 个**（固定 count=4）。
 * 用户口径：补给点增加为 4 个、4 个角落各 1 个，且需要避开坦克「不能到达 / 不能停留」的位置。
 *
 * 算法（每角独立、确定性）：
 *   ① 候选中心 = (w·cm, h·cm) / (w·(1−cm), h·cm) / (w·cm, h·(1−cm)) / (w·(1−cm), h·(1−cm))；
 *   ② 24 点螺旋搜索（半径 0 → searchRadius）取首个满足全部约束的点；
 *   ③ 失败则用 searchRadiusMax 再搜一轮；
 *   ④ 仍失败 → 在该象限内（x≶w/2 × y≶h/2）取「最接近候选中心」的合法点（允许违反 minStationDist，
 *      保证恒 4 个）；若连象限内也无点，逐级放宽 minPlayerDist/可达性（仍保持不在实体掩体与水体上）。
 *
 * 约束：
 *   · 不在 passability===0 / shellBlock true/'solid'/'wall' 的 cover 内（padding coverPad）；
 *   · 不在 water/river 上（passability 0.4 的 liquid = 可驶入但会溺毙 ⇒ 不能停留）；
 *   · 不在 road 上（补给点压在路面上会被读作路障；测试口径同样要求「不压路面」）；
 *   · 从玩家出生点可达（isReachableFromSpawn，40px 网格 8 邻域 BFS，网格按 node 缓存）；
 *   · 距 node.playerSpawn ≥ minPlayerDist；站点彼此 ≥ minStationDist。
 *
 * @param {any} node makeNode 产物（含 w/h/covers/playerSpawn）
 * @param {number|string} seed 整局种子（派生确定性 rng；本实现不使用随机数，保留签名兼容）
 * @param {number} [count] 站点数（缺省读 RULES.nodeMap.strip.survivalSupply.count = 4）
 * @param {any} [cfgOverride] 配置覆盖（缺省读 RULES）
 * @returns {{x:number,y:number}[]} 站点世界坐标（恒为 count 个，除非地图退化到无处可放）
 */
function placeSupplyStations(node, seed, count, cfgOverride) {
  const cfg = survivalSupplyConfig(cfgOverride);
  const n = Math.max(1, count !== undefined && count !== null ? count : cfg.count);
  const w = node.w, h = node.h;
  const covers = node.covers || [];
  const ps = node.playerSpawn || { x: w * 0.10, y: h / 2 };
  const blockCovers = supplyBlockingCovers(covers);
  const liquidCovers = supplyLiquidCovers(covers);
  const roadCovers = covers.filter(c => c && c.tier === 'road');
  const cm = cfg.cornerMargin;
  // 四角顺序固定：左上 → 右上 → 左下 → 右下（确定性；同 seed 同结果）
  const corners = [
    { x: w * cm, y: h * cm, qx: -1, qy: -1 },
    { x: w * (1 - cm), y: h * cm, qx: 1, qy: -1 },
    { x: w * cm, y: h * (1 - cm), qx: -1, qy: 1 },
    { x: w * (1 - cm), y: h * (1 - cm), qx: 1, qy: 1 }
  ];
  const stations = [];
  const legal = (x, y, opts) => {
    const o = opts || {};
    if (x < 20 || x > w - 20 || y < 20 || y > h - 20) return false;
    if (pointInCover(blockCovers, x, y, cfg.coverPad)) return false;
    if (pointInCover(liquidCovers, x, y, 24)) return false;   // 水体/河流：不能停留（溺毙）
    if (pointInCover(roadCovers, x, y, 8)) return false;      // 不压路面
    if (o.checkPlayer !== false && Math.hypot(x - ps.x, y - ps.y) < cfg.minPlayerDist) return false;
    if (o.checkReach !== false && !isReachableFromSpawn(node, { x: x, y: y }, cfg)) return false;
    if (o.checkStation !== false) {
      for (const s of stations) {
        if (Math.hypot(x - s.x, y - s.y) < cfg.minStationDist) return false;
      }
    }
    return true;
  };
  // 24 点阿基米德螺旋：t = i/(N-1)，r = rMax·t，θ 用黄金角展开避免同心采样偏差
  const spiral = (cx, cy, rMax, rMin) => {
    const N = 24;
    const r0 = rMin || 0;
    const pts = [];
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1);
      const r = r0 + (rMax - r0) * t;
      const a = i * 2.399963229728653;   // 黄金角（rad）
      pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
    }
    return pts;
  };
  for (const corner of corners) {
    let found = null;
    // ② 首轮：半径 0 → searchRadius
    for (const p of spiral(corner.x, corner.y, cfg.searchRadius, 0)) {
      if (legal(p.x, p.y)) { found = p; break; }
    }
    // ③ 二轮：0 → searchRadiusMax（覆盖首轮之外的空隙）
    if (!found) {
      for (const p of spiral(corner.x, corner.y, cfg.searchRadiusMax, cfg.searchRadius)) {
        if (legal(p.x, p.y)) { found = p; break; }
      }
    }
    // ④ 象限内最接近候选中心的合法点（允许违反 minStationDist）
    if (!found) {
      let best = null, bestD = Infinity;
      const step = Math.max(24, Math.round(cfg.reachGrid || 40));
      for (let y = step; y <= h - step; y += step) {
        for (let x = step; x <= w - step; x += step) {
          if (corner.qx < 0 ? x >= w / 2 : x <= w / 2) continue;
          if (corner.qy < 0 ? y >= h / 2 : y <= h / 2) continue;
          if (!legal(x, y, { checkStation: false })) continue;
          const d = Math.hypot(x - corner.x, y - corner.y);
          if (d < bestD) { bestD = d; best = { x: x, y: y }; }
        }
      }
      if (best) found = best;
    }
    // 最后兜底（极端地图）：放宽「距玩家距离 / 可达性」，仍不放在实体掩体/水体/路面上
    if (!found) {
      let best = null, bestD = Infinity;
      const step = Math.max(24, Math.round(cfg.reachGrid || 40));
      for (let y = step; y <= h - step; y += step) {
        for (let x = step; x <= w - step; x += step) {
          if (corner.qx < 0 ? x >= w / 2 : x <= w / 2) continue;
          if (corner.qy < 0 ? y >= h / 2 : y <= h / 2) continue;
          if (!legal(x, y, { checkStation: false, checkPlayer: false, checkReach: false })) continue;
          const d = Math.hypot(x - corner.x, y - corner.y);
          if (d < bestD) { bestD = d; best = { x: x, y: y }; }
        }
      }
      if (best) found = best;
    }
    if (found) stations.push({ x: Math.round(found.x), y: Math.round(found.y) });
  }
  return stations;
}

/**
 * 生成生存模式对局（#MODE 2026-10-15；#U35 2026-10-18 重写；2026-10-22 第五批 B4-2 缩图 + 四角补给）。
 * 现行口径：**与标准模式共用同一套 strip 生成器**，尺寸唯一配置源 = RULES.nodeMap.strip.survival
 * （2026-10-22 用户裁定「缩小地图」：3×3 屏 = screensX 3 / screensY 3 / chunkRows 1 / chunkCount 1）：
 *   · 走标准路径 generateRun(seed, 1, { noEnemies: true, stripChunkRows })——
 *     env.noEnemies 让常规敌军不生成（enemies=[]、quota=null、defenseLines=[]、boss=null），
 *     covers/roadJunctions/exitX/supplyStations 等其余字段全部走标准逻辑；
 *   · chunkRows 透传 env.stripChunkRows（makeNode 读 env 后传给 generateStrip）；
 *     screensX/Y 同样经 env.stripScreensX/Y 透传，但 makeNode **只在 noEnemies（生存）分支**消费它们
 *     ——Boss / 标准模式不再被 env 覆盖尺寸（B4-1）；chunkCount 由 makeNode 从 stripCfg 透传，不在此另写。
 *   · 波次敌人与 Boss 由 UI 层按波次手动生成（node.survival=true 供识别，exitX=Infinity
 *     表示无出口、不走推进式完成判定）。
 * @param {number|string} [seed] 整局确定性种子；缺省随机
 * @param {any} [env] 环境注入：{ viewport: { vw, vh }, difficultyLevel: number }
 * @returns {{ nodes: any[], seed: number|string, env: any, difficultyLevel: number }}
 */
function generateSurvivalRun(seed, env) {
  const cfg = nodeConfig();
  const surv = (cfg.strip && cfg.strip.survival) || {};
  const e = Object.assign({}, env || {}, {
    noEnemies: true,                                     // 常规敌军不生成（波次手动生成）
    stripScreensX: surv.screensX !== undefined ? surv.screensX : 3,
    stripScreensY: surv.screensY !== undefined ? surv.screensY : 3,
    stripChunkRows: surv.chunkRows !== undefined ? surv.chunkRows : 1
  });
  const run = generateRun(seed, 1, e);
  const node = run.nodes[0];
  node.survival = true;
  node.boss = null;        // 生存模式：Boss 按波次手动生成
  node.exitX = Infinity;   // 生存模式：无出口（波次制，无需撤离）
  node.quota = null;       // 波次制不走节点配额/清场链路（makeNode 已置 null，显式固化）
  node.defenseLines = [];
  // 补给站：四角各 1（配置唯一源 RULES.nodeMap.strip.survivalSupply；count 显式传 4）
  const supplyCfg = (cfg.strip && cfg.strip.survivalSupply) || null;
  node.supplyStations = placeSupplyStations(
    node, run.seed,
    supplyCfg && supplyCfg.count !== undefined ? supplyCfg.count : 4,
    supplyCfg
  );
  return run;
}

/**
 * 开放式节点链追加（P-34）：以 run 现有长度为下一节点索引追加生成一个节点并推入 run.nodes。
 * 确定性保证：从 run.seed 重放既有节点消耗的 rng 流（逐个重算前序节点、丢弃结果），
 * 再生成新节点 —— 同 seed 同 env 下 extendRun 结果与"一次性生成长链"完全一致。
 * 难度按新索引走饱和曲线并叠加 run.difficultyLevel（env.difficultyLevel）；
 * Boss 周期标记沿用 P-37 规则。
 * @param {any} run generateRun 产出（会被就地修改 nodes）
 * @param {any} [envOverride] 可选覆盖 env（缺省复用 run.env）
 * @param {any} [opts] 生成选项 { enemyAvailable? }（缺省复用 run.genOpts；口径同 generateRun）
 * @returns {any} 新追加的节点
 */
function extendRun(run, envOverride, opts) {
  if (!run || !Array.isArray(run.nodes)) return null;
  const e = (envOverride !== undefined) ? envOverride : (run.env || null);
  const o = (opts !== undefined) ? opts : (run.genOpts || null);
  // #N4（2026-10-10）：免重放续接——makeNode 在每个节点上记录收尾 rng 状态
  // （node.rngState），从最后一个已知状态恢复即可精确续接，无需重算全部前序节点
  // （strip 节点 ~80~370ms/个，重放续接在长链下是 O(n²) 冻结；状态恢复为 O(1)）。
  // 兼容回退：任一节点缺 rngState（旧数据/外部构造）→ 退回逐节点重放（原口径，结果一致）。
  let resume = null;
  for (let i = run.nodes.length - 1; i >= 0; i--) {
    const st = run.nodes[i] && run.nodes[i].rngState;
    if (Number.isFinite(st)) { resume = { index: i, state: st }; break; }
  }
  const rng = createRNG(run.seed);
  if (resume && resume.index === run.nodes.length - 1) {
    rng.setState(resume.state);
  } else {
    for (let i = 0; i < run.nodes.length; i++) {
      makeNode(i, rng, e, o);          // 重放 rng 流（丢弃结果）
    }
  }
  const next = makeNode(run.nodes.length, rng, e, o);
  run.env = e;
  run.genOpts = o;
  run.difficultyLevel = (e && Number.isFinite(e.difficultyLevel)) ? e.difficultyLevel : 0;
  run.nodes.push(next);
  // M3-B：只对新增节点应用链级规则（已打过的节点不重排语义）。关闭态空转。
  applyRunKinds(run.nodes, run.nodes.length - 1);
  return next;
}

// ---------- 通关奖励评分（§4.5 方案） ----------

/**
 * 节点通关得分。
 * @param {any} node 节点数据
 * @param {any} result 战斗结果（result.damageTaken / result.clearMs / result.outpostAlive）
 * @returns {{ base:number, bonuses:Array<{label:string, amount:number}>, total:number }}
 */
function scoreNode(node, result) {
  result = result || {};
  const base = Math.round(100 * (1 + node.index * 0.2));
  const bonuses = [];
  let total = base;

  if (result.damageTaken !== undefined && result.damageTaken <= 0) {
    const amt = Math.round(base * 0.5);
    bonuses.push({ label: '无伤通关 +50%', amount: amt });
    total += amt;
  }
  const cfg = nodeConfig();
  if (result.clearMs !== undefined && result.clearMs <= (cfg.speedClearMs || 120000)) {
    const amt = Math.round(base * 0.2);
    bonuses.push({ label: '速通 +20%', amount: amt });
    total += amt;
  }
  if (node.outpost && result.outpostAlive) {
    const amt = Math.round(base * 0.2);
    bonuses.push({ label: '据点存活 +20%', amount: amt });
    total += amt;
  }
  // M3-E（2026-11-02）：防御节点守点目标存活 bonus（目标被毁则归零；kind 非 defend 不生效）
  if (node.kind === 'defend' && result.objectiveAlive === true) {
    const dcfg = (typeof RULES !== 'undefined' && RULES.nodeKinds && RULES.nodeKinds.defend)
      ? RULES.nodeKinds.defend : {};
    const pct = Number.isFinite(dcfg.clearBonusPct) ? dcfg.clearBonusPct : 0.2;
    const amt = Math.round(base * pct);
    bonuses.push({ label: '守点目标存活 +' + Math.round(pct * 100) + '%', amount: amt });
    total += amt;
  }
  // M3-C（2026-11-02）：任务类型专属结算加成（reward.enabled 才生效；关闭态与现行逐项相等）
  const kindReward = (typeof RULES !== 'undefined' && RULES.nodeKinds && RULES.nodeKinds.reward
    && RULES.nodeKinds.reward.enabled === true) ? RULES.nodeKinds.reward : null;
  if (kindReward && node.kind && kindReward.scoreBonusPct) {
    const pct = kindReward.scoreBonusPct[node.kind];
    if (Number.isFinite(pct) && pct > 0) {
      const amt = Math.round(base * pct);
      bonuses.push({ label: '任务类型加成 +' + Math.round(pct * 100) + '%', amount: amt });
      total += amt;
    }
  }
  return { base: base, bonuses: bonuses, total: total };
}

// ---------- 敌方进度推进：镜头外递增生成（P-38） ----------

/**
 * 递增生成节奏 tick（纯逻辑，Node 可测）：常规节点内按配额/存量/节奏决定本帧是否补兵。
 *
 * 触发条件（全部满足才产出）：
 *   - quota 有效且 killedThisNode < quota（配额未满；quota=null/≤0 = Boss 节点，禁用）；
 *   - alive < desiredAlive = min(maxAlive, ceil(initialCount×desiredAliveRatio) + floor(effDiff×3))；
 *   - alive < maxAlive（场上封顶）；
 *   - timer ≥ reinforceInterval 秒（距上次生成间隔）；
 *   - 预算 budget = min(quota − killed − alive, maxAlive − alive) > 0，本批生成
 *     n = min(1~2[rng 决定], budget) 个。
 *
 * 落点约束（拒绝采样，仅消耗注入 rng、确定性）：
 *   - 视口 AABB 外扩 reinforceMargin(120px) 之外（玩家不可见刷兵）；
 *   - 世界边界 [margin, w−margin]×[margin, h−margin] 内；
 *   - 距玩家当前位置 ≥ aiTriggerDist×1.05（与开局敌军生成同规则）；
 *   - 距友军据点 ≥ reinforceOutpostDist(300px)；
 *   - 避开 solid 掩体（pointInCover padding=60 拒绝）。每目标最多尝试 60 次，
 *     极端布局（视口外扩覆盖全域等）下可能凑不齐——返回实际可行的子集或空数组。
 *
 * @param {any} state { alive, killedThisNode, quota, effDiff, initialCount,
 *   playerPos:{x,y}, viewBounds:{minX,minY,maxX,maxY}, worldSize:{w,h},
 *   covers?, outpostPos?, rng(createRNG 实例), timer, aiTriggerDist?, aiTier?,
 *   statMult?, entityMults?, tankPool? }
 * @returns {Array} spawn spec 数组（字段与 makeNode 敌军条目兼容 + reinforcement:true），空数组 = 本帧不生成
 */
function reinforcementTick(state) {
  const out = [];
  const cfg = nodeConfig();
  const s = state || {};
  // Boss 节点 / 无配额：递增生成禁用（summons 即 Boss 战机制）
  if (!Number.isFinite(s.quota) || s.quota <= 0) return out;
  if (!s.rng || !s.playerPos || !s.viewBounds || !s.worldSize) return out;
  const killed = Math.max(0, s.killedThisNode | 0);
  if (killed >= s.quota) return out;                       // 配额已满 → 节点应已结束
  const alive = Math.max(0, s.alive | 0);
  const maxAlive = cfg.maxAlive !== undefined ? cfg.maxAlive : 7;
  if (alive >= maxAlive) return out;                       // 场上封顶
  const initial = Number.isFinite(s.initialCount) ? Math.max(1, s.initialCount) : Math.max(1, alive + killed);
  const ratio = cfg.desiredAliveRatio !== undefined ? cfg.desiredAliveRatio : 0.6;
  const effDiff = Math.max(0, Number.isFinite(s.effDiff) ? s.effDiff : 0);
  const desired = Math.min(maxAlive, Math.ceil(initial * ratio) + Math.floor(effDiff * 3));
  if (alive >= desired) return out;                        // 存量仍达标 → 不补兵
  const interval = cfg.reinforceInterval !== undefined ? cfg.reinforceInterval : 8;
  if ((Number.isFinite(s.timer) ? s.timer : 0) < interval) return out;   // 节奏未到

  const w = s.worldSize.w, h = s.worldSize.h;
  if (!(w > 0) || !(h > 0)) return out;
  const margin = cfg.reinforceMargin !== undefined ? cfg.reinforceMargin : 120;
  const vb = s.viewBounds;
  const trig = (Number.isFinite(s.aiTriggerDist) && s.aiTriggerDist > 0)
    ? s.aiTriggerDist : triggerDistForDifficulty(effDiff);
  const minPlayerDist = trig * 1.05;
  const outpostDist = cfg.reinforceOutpostDist !== undefined ? cfg.reinforceOutpostDist : 300;
  const covers = Array.isArray(s.covers) ? s.covers : [];
  const pool = (Array.isArray(s.tankPool) && s.tankPool.length) ? s.tankPool : ['dummy'];

  // B 档②（2026-09-23）：增援只补玩家**前方**的防线——候选 x 区间限定为「x1 > 玩家 x」的防线桶
  // （沿推进轴由近至远累积；旧口径为全图随机，会把兵刷在玩家身后）。玩家已越过全部防线
  // （或调用方未提供 defenseLines / 显式关闭 reinforceFrontOnly）时按旧全向行为。
  const frontRanges = [];
  if (cfg.reinforceFrontOnly !== false && Array.isArray(s.defenseLines) && s.defenseLines.length) {
    for (const line of s.defenseLines) {
      if (!line || !Number.isFinite(line.x0) || !Number.isFinite(line.x1)) continue;
      if (line.x1 <= s.playerPos.x) continue;               // 玩家已越过该防线
      const rx0 = Math.max(margin, line.x0 - 60);
      const rx1 = Math.min(w - margin, line.x1 + 60);
      if (rx1 > rx0) frontRanges.push([rx0, rx1]);
    }
    if (!frontRanges.length) return out;                    // 已推进到全部防线前方尽头 → 不再增援
  }

  let n = Math.min(2, s.quota - killed - alive, maxAlive - alive);   // 预算钳制
  if (n <= 0) return out;
  n = Math.min(n, s.rng.int(1, 2));                                  // 每次生成 1~2 个（rng 确定性）

  for (let i = 0; i < n; i++) {
    for (let tries = 0; tries < 60; tries++) {
      // B 档②：有前方防线区间时在其中随机取（先选区间再取 x，rng 消耗序列固定、确定性不变）
      let x;
      if (frontRanges.length) {
        const fr = frontRanges[s.rng.int(0, frontRanges.length - 1)];
        x = s.rng.range(fr[0], fr[1]);
      } else {
        x = s.rng.range(margin, w - margin);
      }
      const y = s.rng.range(margin, h - margin);
      if (x >= vb.minX - margin && x <= vb.maxX + margin &&
          y >= vb.minY - margin && y <= vb.maxY + margin) continue;  // 视口外扩区内拒绝
      if (Math.hypot(x - s.playerPos.x, y - s.playerPos.y) < minPlayerDist) continue;
      if (s.outpostPos && Math.hypot(x - s.outpostPos.x, y - s.outpostPos.y) < outpostDist) continue;
      if (pointInCover(covers, x, y, 60)) continue;                  // solid 掩体拒绝
      const ang = Math.atan2(s.playerPos.y - y, s.playerPos.x - x);  // 朝向玩家（配合 spawn 后立即警觉）
      out.push({
        reinforcement: true,
        tankId: s.rng.choice(pool),
        x: Math.round(x), y: Math.round(y),
        hullAngle: ang, turretAngle: ang,
        heightClass: (effDiff > 0.6 || s.rng() < 0.35) ? 'heavy' : 'medium',
        statMult: s.statMult,
        entityMults: s.entityMults || null,
        aiTier: Number.isFinite(s.aiTier) ? s.aiTier : 0
      });
      break;
    }
  }
  return out;
}

/**
 * 推进式节点完成判定（B 档③，2026-09-23）。纯逻辑，供 battle 逐帧消费、可 Node 测试。
 * 常规节点：**抵达右端出口 +（防线清空 或 配额达成）**双条件——取代旧「击杀数 ≥ 配额」单条件
 * （旧口径与推进正交：玩家原地不动刷够配额即通关）。
 * Boss 节点：沿用「Boss + summons 全灭」（无配额、不增援），不要求出口。
 * @param {any} s { playerX, nodeW, exitX?, alive, quota, kills, canReinforce?, boss? }
 * @returns {{ exitReached:boolean, linesCleared:boolean, quotaDone:boolean, done:boolean, reason:string }}
 */
function nodeClearance(s) {
  const st = s || {};
  const cfg = nodeConfig();
  const alive = Math.max(0, st.alive | 0);
  if (st.boss) {
    const cleared = alive === 0;
    return { exitReached: false, linesCleared: cleared, quotaDone: false, done: cleared,
      reason: cleared ? 'boss-cleared' : 'boss' };
  }
  const elemCfg = cfg.exitZone || {};
  const exitFrac = elemCfg.xFraction !== undefined ? elemCfg.xFraction : 0.93;
  const nodeW = Number.isFinite(st.nodeW) ? st.nodeW : 0;
  const exitX = Number.isFinite(st.exitX) ? st.exitX : nodeW * exitFrac;
  const exitReached = nodeW > 0 && Number.isFinite(st.playerX) && st.playerX >= exitX;
  const kills = Math.max(0, st.kills | 0);
  const quota = Number.isFinite(st.quota) ? st.quota : 0;
  const quotaDone = quota > 0 && kills >= quota;
  const linesCleared = alive === 0 && !st.canReinforce;      // 场上清空且已无法增援
  const done = exitReached && (linesCleared || quotaDone);
  let reason = '';
  if (done) reason = linesCleared ? 'exit+cleared' : 'exit+quota';
  else if (!exitReached) reason = alive > 0 ? 'pushing' : 'advance';
  else reason = 'clearing';
  return { exitReached: exitReached, linesCleared: linesCleared, quotaDone: quotaDone, done: done, reason: reason };
}

/**
 * 「本节点是否还可能产生增援」——**必须与 reinforcementTick 的落点门控同源**（B 档②/③，2026-09-23）。
 * 动机（已核实的软锁）：tick 在「玩家越过全部防线」（frontRanges 为空）时不再增援，而 battle 侧
 * `canReinforce` 若仍只按 `kills < quota` 计算，则玩家冲过全部防线后清光残敌、但配额未达时
 * `linesCleared` 恒假（canReinforce 为真）且不会再有敌人 ⇒ 节点永久无法完成。
 * @param {any} node 节点（含 quota / boss / defenseLines）
 * @param {number} playerX 玩家推进轴坐标
 * @param {number} kills 本节点已击杀数
 * @returns {boolean}
 */
function reinforcementPossible(node, playerX, kills) {
  const cfg = nodeConfig();
  if (!node || node.boss) return false;
  const quota = Number.isFinite(node.quota) ? node.quota : 0;
  if (!(quota > 0)) return false;
  if (Math.max(0, kills | 0) >= quota) return false;              // 配额已满 ⇒ 不再增援
  const lines = Array.isArray(node.defenseLines) ? node.defenseLines : [];
  if (cfg.reinforceFrontOnly !== false && lines.length) {
    const px = Number.isFinite(playerX) ? playerX : 0;
    return lines.some(l => l && Number.isFinite(l.x1) && l.x1 > px);   // 仍有前方防线
  }
  return true;
}

// ---------- 节点实体化（注入浏览器全局） ----------

/**
 * 把节点数据实体化进运行环境。env 显式注入，浏览器侧传全局引用：
 *   env.setCovers(coversList)        —— 替换全局 covers 并快照（浏览器：清空+push+snapshotCovers）
 *   env.clearEntities(keepIds)       —— 移除保留 id 之外的实体（浏览器：entities filter）
 *   env.spawnTank(spec)              —— 生成实体（浏览器：spawnTank 全局；spec 含 id/team/x/y/hullAngle/turretAngle/heightClass）
 *   env.configureTank(tank, tankId)  —— 应用坦克配置（浏览器：applyTankConfig+resetEntity；测试可 no-op）
 *   env.applyDifficulty(tank, mults) —— 应用难度乘子表（#76 A：敌军全属性随 effDiff 插值叠乘；
 *      mults = entityMultsForDifficulty 产出；旧 statMult 敌军数据自动降级为三项表；测试可 no-op）
  * @param {any} node makeNode/generateRun 产出的节点
  * @param {any} env 运行环境注入
  * @returns {{ spawned: any[], outpost: any }}
  */

function materializeNode(node, env) {
  if (typeof env.setCovers === 'function') env.setCovers(node.covers);

  const keepIds = (env.keepIds && env.keepIds.length) ? env.keepIds : ['player'];
  if (typeof env.clearEntities === 'function') env.clearEntities(keepIds);

  const spawned = [];
  // 2026-10-30 MS2/C1：波次导演节点**跳过一次性铺敌**——敌人由页面接线（tank_battle.html
  //   的波次导演）按 `node.encounter` 分流投送。掩体/据点/防线照旧（本函数后半段不受影响）。
  //   `node.enemies` 保留在节点数据里（spec 不删，回退 `standardEnabled=false` 时仍走旧路径）。
  if (node.encounter === true) {
    let outpost = null;
    if (node.outpost) {
      outpost = env.spawnTank({
        id: `outpost_${node.index}`,
        team: 'ally',
        x: node.outpost.x, y: node.outpost.y,
        hullAngle: 0, turretAngle: 0,
        heightClass: 'heavy'
      });
      outpost.nodeSpawn = true;
      if (typeof env.configureTank === 'function') env.configureTank(outpost, 'allyOutpost');
      spawned.push(outpost);
    }
    return /** @type {{spawned:any[], outpost:any, encounter:boolean}} */ ({ spawned: spawned, outpost: outpost, encounter: true });
  }
  for (const e of node.enemies) {
    const t = env.spawnTank({
      id: `enemy_${node.index}_${spawned.length}`,
      team: 'enemy',
      x: e.x, y: e.y,
      hullAngle: e.hullAngle, turretAngle: e.turretAngle,
      heightClass: e.heightClass
    });
    t.nodeSpawn = true;
    t.aiTriggerDist = triggerDistForDifficulty(node.difficulty);   // AI 触发距离（难度化，生成时算好）
    t.aiTier = (e.aiTier !== undefined) ? e.aiTier : (node.aiTier || 0);   // P-34 C：AI 档位注入实体（#76 消费）
    t.aiReactEnabled = (e.aiReactEnabled === true);   // #2：#E7 反应延迟标记从 spec 传递到实体
    t.tankClass = e.tankClass || (e.heightClass === 'heavy' ? 'heavy' : 'medium');  // P-46：类别注入（浏览器 configureTank 可再覆盖 json class）
    if (typeof env.configureTank === 'function') env.configureTank(t, e.tankId);
    // #76 A：难度乘子应用点集中于此（敌军专属，玩家/据点不走此路径）。
    // 新数据带 entityMults 全表；旧 statMult 数据降级为 P-13 三项表，行为向后兼容。
    const mults = e.entityMults ||
      ((e.statMult && e.statMult !== 1)
        ? { maxHp: e.statMult, penetration: e.statMult, damage: e.statMult }
        : null);
    if (mults && typeof env.applyDifficulty === 'function') env.applyDifficulty(t, mults);
    spawned.push(t);
  }

  let outpost = null;
  if (node.outpost) {
    outpost = env.spawnTank({
      id: `outpost_${node.index}`,
      team: 'ally',
      x: node.outpost.x, y: node.outpost.y,
      hullAngle: 0, turretAngle: 0,
      heightClass: 'heavy'
    });
    outpost.nodeSpawn = true;
    if (typeof env.configureTank === 'function') env.configureTank(outpost, 'allyOutpost');
    spawned.push(outpost);
  }

  return { spawned: spawned, outpost: outpost };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    difficultyForIndex,
    isBossNodeIndex,
    enemyCompositionForDepth,
    enemyCountForDifficulty,
    aiTierForDifficulty,
    statMultForDifficulty,
    entityMultsForDifficulty,
    triggerDistForDifficulty,
    nodeScaleFor,
    quotaForDifficulty,
    planDefenseLines,
    defenseLineConfig,
    // E1/E3（2026-11-01）：防御点选址（纯几何、不依赖 covers）+ kind 回填（[C2] 选项 2）
    planDefensePoints,
    defensePointsConfig,
    backfillDefensePointKinds,
    nodeClearance,
    reinforcementPossible,
    reinforcementTick,
    makeNode,
    generateRun,
    // M3-B（2026-11-02）：节点任务类型标签（纯函数；关闭态空转）
    nodeKindsConfig,
    kindHash,
    baseKindFor,
    computeNodeKind,
    planNodeKindGeometry,
    applyRunKinds,
    generateSurvivalRun,
    placeSupplyStations,
    survivalSupplyConfig,
    isReachableFromSpawn,
    supplyBlockingCovers,
    supplyLiquidCovers,
    extendRun,
    scoreNode,
    materializeNode,
    pointInCover,
    pointInCoverOne,
    pointInCoverPoly,
    buildCoverIndex,
    pointInCoverIndexed
  };
}

// 2026-10-22（第五批 B4-2）：isReachableFromSpawn 同时挂到 globalThis——供浏览器侧调试/测试直调
// （浏览器端本函数的顶层声明已是全局，这里显式赋值保持「可预期可发现」，且对 Node 侧无害）。
if (typeof globalThis !== 'undefined') {
  globalThis.isReachableFromSpawn = isReachableFromSpawn;
  globalThis.placeSupplyStations = placeSupplyStations;
}
