'use strict';

// tank_schema.js — 坦克配置字段架构表（tank_compare.html 的 FIELD_ROWS + 枚举）。
// 字段架构的单一来源：designer 与 compare 后续如需字段一致性校验，以此为基准。
// 纯数据，无依赖。（注意：designer 页当前不消费 FIELD_ROWS，仅 compare 页渲染。）

// 炮口制退器 / 排烟器样式枚举（与 tank_paint.js 支持的绘制样式保持一致）
const MUZZLES = ['none','single','double','multi','slug','pepperpot','heavy_square','cylinder'];
const EVAC = ['none','ring','bulb','slotted','long'];
// 表面纹理枚举（与 js/tank_paint.js TEXTURE_DEFS 的键一一对应，P-27 接线）
const TEXTURES = ['none','armor_plate','weld_seam','rust','camo','camo_dunkelgelb','paint_panzergrau','camo_nato','paint_soviet','camo_desert','camo_winter','camo_urban','paint_olive','camo_digital'];

// 分组语义（对齐局内商店 RUN_SHOP_DEFS 的四分组）：'firepower'(火力) | 'armor'(防护) |
// 'mobility'(机动) | 'misc'(杂项)。消费方：tank_compare.html 按组分节渲染（组序固定
// 火力→防护→机动→杂项，组内保持表内顺序）。

// 可编辑字段描述表：label = 列头，path = tank_list 条目内的点路径，type = num | sel，
// group = 四分类分组标记。
//
// 可选 edit 元数据（单位直标编辑，纯数据描述；系数由消费方从 RULES 取，JSON 存储格式不变）：
//   edit.unit   — 输入框显示/输入的真实单位（如 'km/h' / 'm'）
//   edit.factor — [RULES 子键名, 系数键名]，系数唯一权威：RULES.speed.kmhFactor / RULES.scale.PX_PER_METER
//   edit.op     — 'div' = 存储值 = 输入值 ÷ 系数（maxSpeed px/s = km/h ÷ kmhFactor=0.4）
//                 'mul' = 存储值 = 输入值 × 系数（barrel.len px = m × PX_PER_METER≈10.92）
//
// 可选 special 元数据（消费方用特殊控件替换普通数字输入框）：
//   special:'spread100m' — 以「100m 散布范围(m)」口径设定三扩系数 spreadMult
//                          （映射公式见 tank_compare.html；底层仍写 spreadMult 单参数）
//
// ---- 整车精灵 sprite（设计器管理，不进 FIELD_ROWS/compare 页） ----
// tanks/<id>.json 可选 `sprite` 块：四层俯视贴图（后期美术提供）替换程序化绘制。
//   2026-10-23 用户裁定：`assets/tanks/` 现有 PNG 已全部删除，通道代码保留；当前全部 `enabled:false`。
//   图片不存在时不要置 `enabled:true`（scripts/test-tanks.js 有负向断言）。
//   {
//     enabled: bool,                       // 局内 drawTank 是否改用精灵绘制（默认 false）
//     track:  { img, scale, dx, dy, rot },  // img: assets/tanks/track-links.png（滚动履带条）
//     hull:   { img, scale, dx, dy, rot, pivot? },  // img: assets/tanks/<id>_hull.png（无履带车体）
//     turret: { img, scale, dx, dy, rot, pivot:[px,py] },  // 无炮管炮塔
//     barrel: { mountDx, mountDy, embed, scaleMult, gap,
//               imgStandard, imgAutocannon, imgRailgun,
//               imgVehicle? }               // 本车专用炮管贴图（standard/clip/double_barrel 优先）
//   }
//   scale — 模型单位/图片像素（图片显示尺寸 = 像素×scale 模型单位；track.scale=0 表示按
//           trackWidth/图片高自动推导）
//   dx,dy — 部件局部帧偏移（模型单位，+x 为前）；rot — 叠加旋转（度）
//   pivot — 部件图片像素坐标的旋转中心（炮塔必须给出：对齐座圈；车体可省=图片中心）
//   mountDx/mountDy — 炮管安装点相对炮塔 pivot 的炮塔局部坐标（+X 为前，模型单位）。
//           对齐契约：mountDx - embed 必须等于 turretFrontDist()（过中轴前缘、axis 归零帧），
//           否则炮口火焰/弹道起点（gunRoot/gunTip）与贴图炮管错位（2026-10-06 #L2 修订）。
//   embed — 炮管尾端嵌入炮塔的深度（模型单位）；scaleMult — 炮管长度缩放微调
//   gap — 双管时两炮管横向间距（模型单位，默认 3.7）
//   imgVehicle — 本车专用炮管贴图路径（缺省回退 imgStandard）；设计器读写时会保留本块
//           的未知键（2026-10-06 #L3），不再像旧版那样把额外字段删掉。
// 设计器「整车精灵」面板提供开关 + 四层对齐控件与自动对齐（前缘口径与运行时同源），
// 保存时写入；局内由 tank_battledraw.js drawTank 分支消费（图片未就绪/殉爆飞头时回退
// 程序化）。精灵分支只替换四层画法，血条/徽标/断履带/起火辉光/副炮塔/座圈/射界射线/
// 附件与程序化分支共用同一段收尾绘制（2026-10-06 #L1）。
const FIELD_ROWS = [
  // ---- 火力 firepower ----
  { label:'穿深',       path:'penetration',        type:'num', group:'firepower' },
  { label:'伤害',       path:'damage',             type:'num', group:'firepower' },
  { label:'装填(s)',    path:'reload',             type:'num', group:'firepower' },
  { label:'弹速(px/s)', path:'shellSpeed',         type:'num', group:'firepower' },
  { label:'射界(°)',    path:'traverseLimit',      type:'num', group:'firepower' },
  { label:'精度@100m(m)', path:'spreadMult',       type:'num', group:'firepower', special:'spread100m' },
  { label:'缩圈速度',   path:'aimSpeed',            type:'num', group:'firepower' },
  { label:'炮管长度(m)',path:'barrel.len',         type:'num', group:'firepower',
    edit:{ unit:'m', factor:['scale','PX_PER_METER'], op:'mul' } },
  { label:'炮口宽',     path:'barrel.width',       type:'num', group:'firepower' },
  { label:'炮口制退器', path:'barrel.muzzle',      type:'sel', options:MUZZLES, group:'firepower' },
  { label:'排烟器样式', path:'barrel.evac.style',  type:'sel', options:EVAC, group:'firepower' },
  { label:'排烟器位置', path:'barrel.evac.pos',    type:'num', group:'firepower' },
  { label:'护套长度',   path:'barrel.jacket.len',  type:'num', group:'firepower' },
  { label:'护套位置',   path:'barrel.jacket.pos',  type:'num', group:'firepower' },
  // ---- 防护 armor ----
  { label:'生命值',     path:'hp',                 type:'num', group:'armor' },
  { label:'装甲·车体正面', path:'hull.armor.front', type:'num', group:'armor' },
  { label:'装甲·车体侧面', path:'hull.armor.side',  type:'num', group:'armor' },
  { label:'装甲·车体后部', path:'hull.armor.rear',  type:'num', group:'armor' },
  { label:'装甲·炮塔正面', path:'turret.armor.front', type:'num', group:'armor' },
  { label:'装甲·炮塔侧面', path:'turret.armor.side',  type:'num', group:'armor' },
  { label:'装甲·炮塔后部', path:'turret.armor.rear',  type:'num', group:'armor' },
  { label:'身高等级',   path:'heightClass',        type:'sel', options:['medium','heavy'], group:'armor' },
  // ---- 机动 mobility ----
  { label:'极速(km/h)', path:'maxSpeed',            type:'num', group:'mobility',
    edit:{ unit:'km/h', factor:['speed','kmhFactor'], op:'div' } },
  { label:'转向速度(rad/s)',   path:'turnRate',           type:'num', group:'mobility' },
  { label:'炮塔转速(rad/s)',   path:'turretTurnRate',     type:'num', group:'mobility' },
  { label:'重量',       path:'weight',             type:'num', group:'mobility' },
  { label:'马力',       path:'enginePower',        type:'num', group:'mobility' },
  { label:'履带宽',     path:'trackWidth',         type:'num', group:'mobility' },
  { label:'履带偏置',   path:'trackOffset',        type:'num', group:'mobility' },
  { label:'履带锁定(s)',path:'trackLock',          type:'num', group:'mobility' },
  // ---- 杂项 misc ----
  { label:'纹理',       path:'texture',            type:'sel', options:TEXTURES, group:'misc' },
  { label:'炮塔枢轴 dx',path:'turret.pivot.dx',    type:'num', group:'misc' },
  { label:'炮塔枢轴 dy',path:'turret.pivot.dy',    type:'num', group:'misc' }
];

// =====================================================================================
// 外部 JSON 契约（车库武器固化 · 契约层，2026-12-25 §4.224）
//   设计口径：specs/editor/designer-weapon-config.md「阵营可用性字段 availability」与
//   「武器外观与发射点位」。**纯增量**：既有 6 台不带这些字段 ⇒ 全部缺省，行为与改动前逐位一致。
//   **本层只登记、校验与规范化，不改任何运行时读取点** —— 三池过滤（玩家车库 / 友军池 / 敌方池）与
//   弹道起点跟随锚点是后续批次；这里的作用是「契约一次定死，旧代码不会读到半截新格式」。
//   规范化读写（`normalize*` / `*ForExport`，§4.225 起）只给设计器面板与导出用，运行时模块不引用。
// =====================================================================================

// availability 的三个键（三布尔独立；整块缺省 = 全 true）
const AVAILABILITY_KEYS = ['player', 'ally', 'enemy'];

// 契约字段登记表：path = tank_list 条目内的点路径；type 决定校验方式。
//   boolTriple — 整块缺省合法；一旦出现必须是**恰好三个布尔**（缺键 / 多键 / 非布尔都拒绝）
//   point2     — [x, y] 两个有限数字（炮塔 / 车体局部坐标）
//   num        — 有限数字
const CONTRACT_FIELDS = [
  { path: 'availability', type: 'boolTriple', keys: AVAILABILITY_KEYS },
  { path: 'appearance.primaryWeapon.muzzleAnchor', type: 'point2' },
  { path: 'appearance.secondaryWeapon.mount', type: 'point2' },
  { path: 'appearance.secondaryWeapon.angle', type: 'num' },
  { path: 'appearance.secondaryWeapon.muzzleAnchor', type: 'point2' },
];

// 契约字段的父级块：出现就必须是对象（否则点路径取不到值，会静默放过畸形数据）。
const CONTRACT_PARENT_BLOCKS = ['appearance', 'appearance.primaryWeapon', 'appearance.secondaryWeapon'];

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isPoint2(v) {
  return Array.isArray(v) && v.length === 2 && v.every(n => typeof n === 'number' && Number.isFinite(n));
}

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

/**
 * 校验坦克配置里的**外部契约字段**（`availability` 与 `appearance.*` 武器锚点）。
 * 不校验几何 / 数值等既有字段（那由 `scripts/test-tanks.js` 负责）。
 *
 * 规则：
 * - `availability` 整块缺省合法（向后兼容）；一旦出现，必须是恰好含 `player` / `ally` / `enemy`
 *   三个布尔的对象——缺键、多键（防拼错键名静默放行）、非布尔值一律拒绝。
 * - `appearance.primaryWeapon.muzzleAnchor` / `appearance.secondaryWeapon.mount` / `.muzzleAnchor`
 *   出现时必须是 `[x, y]` 两个有限数字；`appearance.secondaryWeapon.angle` 必须是有限数字。
 * - `appearance` 下的其它子键（如既有 6 台的 `cupola` / `engineDeck`）不受影响。
 *
 * @param {object} spec `tanks/<id>.json` 解析后的对象
 * @returns {{ok: boolean, errors: string[]}} `errors` 为空即通过
 */
function validateTank(spec) {
  const errors = [];
  if (!isPlainObject(spec)) return { ok: false, errors: ['spec 必须是对象'] };
  const s = /** @type {any} */ (spec);   // JSDoc 标的是 object，直接点取属性过不了 tsc

  if (s.availability !== undefined) {
    const a = s.availability;
    if (!isPlainObject(a)) {
      errors.push('availability 必须是对象');
    } else {
      for (const k of AVAILABILITY_KEYS) {
        if (!(k in a)) errors.push(`availability.${k} 缺键（出现 availability 时三个键必须齐全）`);
        else if (typeof a[k] !== 'boolean') errors.push(`availability.${k} 必须是布尔（实际 ${typeof a[k]}）`);
      }
      for (const k of Object.keys(a)) {
        if (!AVAILABILITY_KEYS.includes(k)) errors.push(`availability.${k} 是未知键（只允许 ${AVAILABILITY_KEYS.join(' / ')}）`);
      }
    }
  }

  for (const path of CONTRACT_PARENT_BLOCKS) {
    const v = getPath(spec, path);
    if (v !== undefined && !isPlainObject(v)) errors.push(`${path} 必须是对象`);
  }

  for (const f of CONTRACT_FIELDS) {
    if (f.type === 'boolTriple') continue;   // 上面已单独校验
    const v = getPath(spec, f.path);
    if (v === undefined) continue;
    if (f.type === 'point2') {
      if (!isPoint2(v)) errors.push(`${f.path} 必须是 [x, y] 两个有限数字`);
    } else if (f.type === 'num') {
      if (!isFiniteNumber(v)) errors.push(`${f.path} 必须是有限数字`);
    }
  }

  return { ok: errors.length === 0, errors };
}

// =====================================================================================
// 契约字段的规范化读写（设计器面板与导出共用；纯函数、零 DOM，2026-12-25 §4.225）
//   设计器不自己拼 `availability` / `appearance.*Weapon` 的键名：读走 normalize*、写走 *ForExport，
//   形状规则只有这一处实现 ⇒ 面板导出的结果必然过 validateTank。
//   坐标帧（唯一口径，细则见 specs/editor/designer-weapon-config.md）：
//     primaryWeapon.muzzleAnchor   炮塔**作者局部帧**（与 JSON 的 turret.verts 同一坐标系）
//     secondaryWeapon.mount        车体局部帧（与 hull.verts 同一坐标系）
//     secondaryWeapon.angle        弧度；部件 +X 轴相对车体的夹角
//     secondaryWeapon.muzzleAnchor 部件局部帧（原点 = mount，+X 沿 angle 方向）
// =====================================================================================

/**
 * 读：把外部 JSON 的 `availability` 归一为恰好三个布尔。
 * 整块缺省 / 非对象 / 某键非布尔 ⇒ 该键取 `true`（与「缺省全 true」同口径；
 * 非法值由 `validateTank` 在入库侧拒绝，这里只保证面板拿到的一定是布尔）。
 * @param {any} raw `spec.availability`（可为 undefined）
 * @returns {{player: boolean, ally: boolean, enemy: boolean}}
 */
function normalizeAvailability(raw) {
  const src = isPlainObject(raw) ? raw : {};
  // 逐键写出（不走 for 循环）：返回类型是固定三键对象，tsc 不会把 `{}` 推断成它
  return { player: src.player !== false, ally: src.ally !== false, enemy: src.enemy !== false };
}

/**
 * 写：三个布尔全 `true` 时返回 `null`（不写键，避免给既有 JSON 加字段）；
 * 否则返回恰好三个布尔的对象。
 * @param {any} av 面板状态（三个布尔；非法值按 `true` 归一）
 * @returns {{player: boolean, ally: boolean, enemy: boolean}|null}
 */
function availabilityForExport(av) {
  const n = normalizeAvailability(av);
  return AVAILABILITY_KEYS.every(k => n[k]) ? null : { player: n.player, ally: n.ally, enemy: n.enemy };
}

/**
 * 面板状态对象的空形状：每个锚点字段 `null` = 不写该键。
 * @returns {{primaryMuzzle: number[]|null, secondaryMount: number[]|null, secondaryAngle: number|null, secondaryMuzzle: number[]|null}}
 */
function emptyWeaponAnchors() {
  return { primaryMuzzle: null, secondaryMount: null, secondaryAngle: null, secondaryMuzzle: null };
}

/**
 * 读：把 `spec.appearance` 里的武器锚点归一为面板状态（每个字段缺省或形状非法 ⇒ `null`）。
 * 返回的都是新对象 / 新数组，不与入参共享引用。
 * @param {any} appearance `spec.appearance`
 * @returns {ReturnType<typeof emptyWeaponAnchors>}
 */
function normalizeWeaponAnchors(appearance) {
  const app = isPlainObject(appearance) ? appearance : {};
  const pw = isPlainObject(app.primaryWeapon) ? app.primaryWeapon : {};
  const sw = isPlainObject(app.secondaryWeapon) ? app.secondaryWeapon : {};
  const point = v => (isPoint2(v) ? [v[0], v[1]] : null);
  return {
    primaryMuzzle: point(pw.muzzleAnchor),
    secondaryMount: point(sw.mount),
    secondaryAngle: isFiniteNumber(sw.angle) ? sw.angle : null,
    secondaryMuzzle: point(sw.muzzleAnchor)
  };
}

/**
 * 写：面板状态 → 要并入 `appearance` 的块；一个字段都没设时返回 `null`（不写键）。
 * `appearance`（可选）只用于保留 `primaryWeapon` / `secondaryWeapon` 块里本层不认识的兄弟键
 * （#L3 同类教训：读取→保存不得删掉面板未管理的键）；某块没有任何受管字段时不写出该块。
 * @param {any} anchors 面板状态（`normalizeWeaponAnchors` 的返回形状）
 * @param {any} [appearance] 载入时的 `spec.appearance`
 * @returns {{primaryWeapon?: object, secondaryWeapon?: object}|null}
 */
function weaponAnchorsForExport(anchors, appearance) {
  const a = isPlainObject(anchors) ? anchors : {};
  const app = isPlainObject(appearance) ? appearance : {};
  const out = {};
  if (isPoint2(a.primaryMuzzle)) {
    const block = isPlainObject(app.primaryWeapon) ? Object.assign({}, app.primaryWeapon) : {};
    block.muzzleAnchor = [a.primaryMuzzle[0], a.primaryMuzzle[1]];
    out.primaryWeapon = block;
  }
  const sec = {};
  if (isPoint2(a.secondaryMount)) sec.mount = [a.secondaryMount[0], a.secondaryMount[1]];
  if (isFiniteNumber(a.secondaryAngle)) sec.angle = a.secondaryAngle;
  if (isPoint2(a.secondaryMuzzle)) sec.muzzleAnchor = [a.secondaryMuzzle[0], a.secondaryMuzzle[1]];
  if (Object.keys(sec).length) {
    const block = isPlainObject(app.secondaryWeapon) ? Object.assign({}, app.secondaryWeapon) : {};
    out.secondaryWeapon = Object.assign(block, sec);
  }
  return Object.keys(out).length ? out : null;
}

/**
 * 某车型在某池里是否可用（`availability` 缺省 = 全 `true`）。
 * 未知池名一律 `false`——拼错池名会让列表变空（看得见的失败），而不是静默放行。
 * @param {any} spec `tanks/<id>.json` 解析后的对象（可为 undefined）
 * @param {string} pool `player` / `ally` / `enemy`
 * @returns {boolean}
 */
function tankAvailable(spec, pool) {
  if (!AVAILABILITY_KEYS.includes(pool)) return false;
  return normalizeAvailability(spec && spec.availability)[pool] === true;
}

/**
 * 车型表按池过滤后的 id 列表（保持入参键序）。
 * @param {any} tankList `{ id: spec }`（可为 null）
 * @param {string} pool `player` / `ally` / `enemy`
 * @param {string|string[]} [exclude] 额外排除的 id（如靶车 `dummy`）
 * @returns {string[]}
 */
function tankIdsForPool(tankList, pool, exclude) {
  if (!tankList || typeof tankList !== 'object') return [];
  const ex = Array.isArray(exclude) ? exclude : (exclude ? [exclude] : []);
  return Object.keys(tankList).filter(id => !ex.includes(id) && tankAvailable(tankList[id], pool));
}

// 设计器**未管理**、但「载入再保存」不得丢的车型字段（序 8 ⑤，2026-12-26 §4.231）。
//   设计器的 buildExport 是白名单式拼装——不在名单里的键会被静默丢掉。首发 8 台核心档带
//   `class` / `passiveSlots` / `weapons`，在设计器里改完别的字段点保存就会把它们抹掉。
//   本函数返回这些键的**深拷贝**，设计器载入时存下、导出时原样回写。
//   §4.232 起 `weapons` 改由设计器武器面板管理（type + stats + 槽位额外键），不再透传。
const DESIGNER_PASSTHROUGH_KEYS = ['class', 'passiveSlots'];
function designerPassthroughForExport(spec) {
  const out = {};
  if (!spec || typeof spec !== 'object') return out;
  for (const k of DESIGNER_PASSTHROUGH_KEYS) {
    if (spec[k] !== undefined) out[k] = JSON.parse(JSON.stringify(spec[k]));
  }
  return out;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    MUZZLES, EVAC, TEXTURES, FIELD_ROWS, AVAILABILITY_KEYS, CONTRACT_FIELDS, validateTank,
    isPoint2, isFiniteNumber,
    normalizeAvailability, availabilityForExport, emptyWeaponAnchors, normalizeWeaponAnchors, weaponAnchorsForExport,
    tankAvailable, tankIdsForPool,
    DESIGNER_PASSTHROUGH_KEYS, designerPassthroughForExport
  };
}
