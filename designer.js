(() => {
const canvas = document.getElementById('editor-canvas');
const ctx = canvas.getContext('2d');
// 高分屏（devicePixelRatio > 1）下按物理像素建后备缓冲，并用 setTransform 保持全部绘图逻辑
// 沿用 CSS 像素坐标（命中测试/坐标读数均为 CSS px，无需改动）；避免画布被浏览器放大导致画面模糊。
let canvasDpr = 1;
function resize(){
  canvasDpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(canvas.clientWidth * canvasDpr));
  canvas.height = Math.max(1, Math.round(canvas.clientHeight * canvasDpr));
  ctx.setTransform(canvasDpr, 0, 0, canvasDpr, 0, 0);
  render();
}
window.addEventListener('resize', resize);

// ================= geometry / mirror helpers =================
// Local convention matches tank_battle.html: +x = forward, +y = left. We only ever let the user edit
// the y<=0 ("right") half of a polygon; the y>0 half is generated automatically by mirroring across
// the x-axis (the hull/turret centerline). Shared helper functions (buildFullVerts, buildFullFaces,
// defaultHull, defaultTurret, halfFromFull, recenterPoly, normalizeBarrel, etc.) are loaded from
// js/tank_halfgeom.js.

// 正 n 边形炮塔形状预设：以原点（=炮塔旋转中心）为外接圆圆心，顶点按 -x 方向顺时针落位，
// n∈[3,8]。`flatFront`=true 时绕起点偏移 半步角，使最前方落在"边中点"上（齐边朝前），否则落在
// "顶点"上（尖角朝前）。两种朝向的图形都以车体中轴线(y=0)为对称轴，可直接提取右半侧半形。
function turretRegularPreset(n, R, flatFront){
  const step = 2*Math.PI/n;
  const start = flatFront ? step/2 : 0;
  const pts = [];
  for(let k=0;k<n;k++){
    const a = start - k*step;
    pts.push({ a, x:R*Math.cos(a), y:R*Math.sin(a) });
  }
  const halfPts = pts.filter(p=>p.y <= CENTER_EPS);
  const r1 = v=>Math.round(v*10)/10;
  const half = halfPts.map(p=>[r1(p.x), r1(p.y)]);
  const halfFaces = [];
  for(let k=0;k<halfPts.length-1;k++){
    const midA = (halfPts[k].a + halfPts[k+1].a)/2;
    const mx = R*Math.cos(midA);
    halfFaces.push(Math.abs(mx) < 1e-6 ? 'side' : (mx > 0 ? 'front' : 'rear'));
  }
  return {
    half,
    halfFaces,
    frontSeamFace: 'front',
    rearSeamFace: 'rear',
    armor: state.turret.armor,
    pivot: state.turret.pivot
  };
}

// ================= state =================
let state = {
   id:'new_tank', traverseLimit:180,
   maxSpeed:120, turnRate:2.0, turretTurnRate:2.2,
   hp:100, penetration:120, damage:34, reload:1.3, heightClass:'medium',
   spreadMult: 1, aimSpeed: 0.15,
   trackWidth: 8, trackOffset: 0,
   texture: 'none', // 表面纹理（TEXTURE_DEFS 键：none/armor_plate/weld_seam/rust/camo/camo_dunkelgelb/paint_panzergrau/camo_nato/paint_soviet）
   sprite: defaultSprite(), // 整车精灵（后期美术四层贴图）：{ enabled, hull:{img,scale,dx,dy,rot}, turret:{img,scale,dx,dy,rot,pivot:[px,py]} }
   // 仅设计器画布叠加显示，不写入存档。
   // #L7：默认关闭——未对齐（或贴图带残留白底）时叠加会直接盖住多边形，让「顶点/装甲」
   // 编辑变得无法判读；对齐时由用户显式勾选「画布显示精灵」。
   spritePreview: false,
   hull: defaultHull(),
   turret: defaultTurret(),
   barrel: { len:120, width:18, muzzle:'none', evac:{ style:'ring', pos:30 }, jacket:{ len:0, pos:45 }, mantlet:{ style:'none', pos:0, width:40 } }
};

// gun barrel / mantlet presets 已下沉为配置模块 js/tank_presets.js（BARREL_PRESETS / MANTLE_PRESETS）

// ================= state =================
let mode = 'hull'; // 'hull' | 'turret' | 'pivot' | 'preview'（#Z1：不再接受 Tab 名）
let viewScale = 5;
let drag = null;
let selected = null; // { poly:'hull'|'turret', index }
let hoverEdge = null;   // { poly, index } edge under cursor (canvas highlight)
let selectedEdge = null; // { poly, index, seam:'front'|'rear' } edge chosen in list/canvas
let snapToGrid = false;
let previewAngle = 0;
let trackPhase = 0; // scrolling track animation phase for edit modes (driven at fixed rate)
// 编辑标签（2026-10-15 #TEX3 三标签重构）：'data' | 'armor' | 'appearance'
let editTab = 'data';
// #Z1（2026-10-22 B6）：装甲模型 Tab 的子目标。此前 setMode 把 Tab 名直接写进画布 mode，
// 点过任意 Tab 后 mode 永不再是 hull/turret，顶点拾取分支再也命中不了；现用独立子状态承载
// 「车体 / 炮塔」，armor 模式下 mode 恒为 hull|turret。
let armorPart = 'hull';   // 'hull' | 'turret'
// #Z1/F（2026-10-22 B6，需求 12）新设计能力状态——三者都只在**非缺省**时才写入导出，
// 避免污染现有 6 个坦克 JSON（回归：载入→保存 round-trip 必须逐键不变）。
let turretType = 'rotating';   // 'rotating' | 'fixed' → 导出 hasTurret:false 仅当 fixed
let weaponConfig = weaponsForDesigner(null);   // 序 8 ⑤（§4.232）：武器面板状态 { primary:{type,stats,extra}, secondary:{…} }
let barrelCount = 1;           // 1 | 2 → 导出 barrel.count / barrel.gap 仅当 2
let barrelGap = 3.7;           // 双管间距（px，模型单位）
// 车库武器固化 · 第二批（2026-12-25 §4.225）：外部契约字段的面板状态。
//   availability 缺省全 true（导出时不写键）；锚点每个字段 null = 不写该键。
//   读写一律经 tank_schema.js 的纯函数（normalize* / *ForExport），本页不自己拼契约键名。
let availability = { player: true, ally: true, enemy: true };
let weaponAnchors = emptyWeaponAnchors();
// 序 8 ⑤（2026-12-26 §4.231）：设计器未管理的车型字段（class / passiveSlots / weapons）——
//   载入时存下、导出时原样回写，避免「在设计器里改完别的字段点保存」把它们静默抹掉。
let passthroughFields = {};
// 部件可见性开关（纯编辑辅助，不写入任何导出/JSON）：隐藏的部件不渲染、不参与画布命中
let partVisible = { hull: true, turret: true };
// 内部模块判定区叠加显示（只读可视化，不写入任何导出/JSON）
let showModuleZones = false;
// 模块固定配色（与图例/画布叠加共用）
const MODULE_COLORS = {
  driver:    '#4aa8ff',  // 驾驶员 蓝
  gunner:    '#5fd97a',  // 炮手 绿
  loader:    '#ffd24a',  // 装填手 黄
  commander: '#b07aff',  // 车长 紫
  ammo:      '#ff5040',  // 弹药架 红
  engine:    '#ff9a3c',  // 发动机 橙
  breech:    '#40e0d0'   // 炮闩 青
};
// 背景参考图片（设计器本地，仅预览，不写入存档）
let bgImage = null;          // HTMLImageElement，由文件上传的 ObjectURL 加载
let bgObjectUrl = null;      // 用于释放内存
let bgOpacity = 0.4;         // 0~1
let bgScale = 1.0;           // 相对于「整图完整显示在画布内」的缩放倍数
let bgOffsetX = 0;           // 屏幕像素偏移（仅设计器本地）
let bgOffsetY = 0;           // 屏幕像素偏移（仅设计器本地）
let bgEnabled = false;       // 是否显示背景
let bgFilename = '';
const HIT_R = 9, EDGE_HIT_R = 8;
const ZOOM_MIN = 0.3, ZOOM_MAX = 8;

function hullCenter(){ return { x: canvas.clientWidth/2, y: canvas.clientHeight/2 }; }
function turretCenter(){ const c = hullCenter(); return { x: c.x + state.turret.pivot.dx*viewScale, y: c.y + state.turret.pivot.dy*viewScale }; }
// 炮塔坐标系点 -> 屏幕世界坐标点
// 炮塔坐标系：原点 (0,0) 为炮塔基础几何原点；
// 炮塔的座圈圆心横坐标为 axis.dx，纵坐标始终为 0；
// 车体的座圈圆心坐标为 pivot (pivot.dx, pivot.dy)。
function turretToScreen(localPt, angle){
  const hc = hullCenter();
  const ringX = hc.x + state.turret.pivot.dx * viewScale;
  const ringY = hc.y + (state.turret.pivot.dy || 0) * viewScale;
  const ax = (state.turret.axis && state.turret.axis.dx) || 0;
  
  // 局部点相对于炮塔座圈圆心 (ax, 0) 的偏移向量
  const relX = localPt[0] - ax;
  const relY = localPt[1] - 0;
  
  if (angle) {
    const r = rotate(relX, relY, angle);
    return { x: ringX + r.x * viewScale, y: ringY + r.y * viewScale };
  }
  return { x: ringX + relX * viewScale, y: ringY + relY * viewScale };
}
function getCanvasPos(e){ const r = canvas.getBoundingClientRect(); return { x: e.clientX-r.left, y: e.clientY-r.top }; }
function toScreen(center, local, angle){
  const p = angle ? rotate(local[0],local[1],angle) : { x:local[0], y:local[1] };
  return { x: center.x + p.x*viewScale, y: center.y + p.y*viewScale };
}
function toLocal(center, sx, sy){ return [ (sx-center.x)/viewScale, (sy-center.y)/viewScale ]; }

const FACE_COLOR = { front:'#ff5c4d', side:'#5cc8ff', rear:'#b98aff' };

// ================= hit testing for turret / hull =================
function findVertexHit(poly, center, sx, sy){
  for(let i=0;i<poly.half.length;i++){
    const w = toScreen(center, poly.half[i]);
    if(Math.hypot(sx-w.x, sy-w.y) <= HIT_R) return i;
  }
  return -1;
}
function findVertexHitForTurret(poly, sx, sy){
  for(let i=0;i<poly.half.length;i++){
    const w = turretToScreen(poly.half[i], mode==='preview' ? previewAngle : 0);
    if(Math.hypot(sx-w.x, sy-w.y) <= HIT_R) return i;
  }
  return -1;
}
function findEdgeHitForTurret(poly, sx, sy){
  const n = poly.half.length;
  if(n<2) return -1;
  const ang = mode==='preview' ? previewAngle : 0;
  for(let i=0;i<n-1;i++){
    const a = turretToScreen(poly.half[i], ang), b = turretToScreen(poly.half[i+1], ang);
    if(distToSegment(sx,sy,a.x,a.y,b.x,b.y) <= EDGE_HIT_R) return i;
  }
  return -1;
}
function findEdgeMidpointHitForTurret(poly, sx, sy){
  const n = poly.half.length;
  if(n<2) return -1;
  const ang = mode==='preview' ? previewAngle : 0;
  for(let i=0;i<n-1;i++){
    const a = turretToScreen(poly.half[i], ang), b = turretToScreen(poly.half[i+1], ang);
    const mx = (a.x+b.x)/2, my = (a.y+b.y)/2;
    if(Math.hypot(sx-mx, sy-my) <= EDGE_HIT_R) return i;
  }
  return -1;
}
function findEdgeHit(poly, center, sx, sy){
  const n = poly.half.length;
  if(n<2) return -1;
  for(let i=0;i<n-1;i++){
    const a = toScreen(center, poly.half[i]), b = toScreen(center, poly.half[i+1]);
    if(distToSegment(sx,sy,a.x,a.y,b.x,b.y) <= EDGE_HIT_R) return i;
  }
  return -1;
}
// Edge-midpoint hit (used to cycle an edge's armor classification front→side→rear).
function findEdgeMidpointHit(poly, center, sx, sy){
  const n = poly.half.length;
  if(n<2) return -1;
  for(let i=0;i<n-1;i++){
    const a = toScreen(center, poly.half[i]), b = toScreen(center, poly.half[i+1]);
    const mx = (a.x+b.x)/2, my = (a.y+b.y)/2;
    if(Math.hypot(sx-mx, sy-my) <= EDGE_HIT_R) return i;
  }
  return -1;
}
// 接缝边（前/后板）命中：mirror(v0)↔v0 为前接缝、v(n-1)↔mirror(v(n-1)) 为后接缝（均为中心线上的
// 竖直段，跨 y=0，与全形闭合边中的接缝段一致）。返回 { seam:'front'|'rear', nearMid:bool } 或 null；
// nearMid = 点击落在接缝中点附近（与内部边一致：中点点击 = 循环切换装甲面，非中点 = 插入顶点）。
// 接缝边参与画布命中（findEdgeHit* 只遍历半形链内部边 i<n-1，接缝恒 miss → 恒追加的根因）。
function findSeamHitAtScreen(part, sx, sy){
  const poly = state[part];
  const n = poly.half.length;
  if(n<2) return null;
  const ang = mode==='preview' ? previewAngle : 0;
  const toS = (part==='turret') ? (pt => turretToScreen(pt, ang)) : (pt => toScreen(hullCenter(), pt));
  const segs = [];
  if(!onCenterline(poly.half[0])){
    const A = toS(mirrorPt(poly.half[0])), B = toS(poly.half[0]);
    segs.push({ seam:'front', ax:A.x, ay:A.y, bx:B.x, by:B.y });
  }
  if(!onCenterline(poly.half[n-1])){
    const A = toS(poly.half[n-1]), B = toS(mirrorPt(poly.half[n-1]));
    segs.push({ seam:'rear', ax:A.x, ay:A.y, bx:B.x, by:B.y });
  }
  for(const s of segs){
    if(distToSegment(sx, sy, s.ax, s.ay, s.bx, s.by) <= EDGE_HIT_R){
      const mx = (s.ax+s.bx)/2, my = (s.ay+s.by)/2;
      return { seam: s.seam, nearMid: Math.hypot(sx-mx, sy-my) <= EDGE_HIT_R };
    }
  }
  return null;
}

// ================= mouse interaction =================
canvas.addEventListener('mousedown', e=>{
  const {x:sx,y:sy} = getCanvasPos(e);
  // 部件可见性：隐藏的部件不接受任何画布编辑（顶点/边/座圈/新增顶点）
  if((mode==='hull' && !partVisible.hull) || (mode==='turret' && !partVisible.turret)){
    pushHint('该部件已隐藏 — 在「部件可见」中重新显示后再编辑');
    return;
  }
  if(mode==='hull'){
    // 车体模式：先测试是否点击车体上的炮塔座圈圆心 (pivot) 标记
    const hc = hullCenter();
    const ringCenter = {
      x: hc.x + state.turret.pivot.dx * viewScale,
      y: hc.y + (state.turret.pivot.dy || 0) * viewScale
    };
    if(Math.hypot(sx - ringCenter.x, sy - ringCenter.y) <= 16){
      drag = { poly:'hullPivot', moved:false, downX:sx, downY:sy };
      return;
    }
    const poly = state.hull;
    const vi = findVertexHit(poly, hc, sx, sy);
    if(vi>=0){
      drag = { poly:'hull', index:vi, moved:false, downX:sx, downY:sy };
      selectVertex('hull', vi);
      return;
    }
    drag = { poly:'hull', index:-1, moved:false, downX:sx, downY:sy, isNew:true };
  } else if(mode==='turret'){
    // 炮塔模式：测试是否按住”炮塔座圈圆心”十字标记 (axis.dx, 0)
    const ax = (state.turret.axis && state.turret.axis.dx) || 0;
    const axisPos = turretToScreen([ax, 0], 0);
    if(Math.hypot(sx - axisPos.x, sy - axisPos.y) <= 16){
      drag = { poly:'turretAxis', moved:false, downX:sx, downY:sy };
      return;
    }
    const poly = state.turret;
    const vi = findVertexHitForTurret(poly, sx, sy);
    if(vi>=0){
      drag = { poly:'turret', index:vi, moved:false, downX:sx, downY:sy };
      selectVertex('turret', vi);
      return;
    }
    drag = { poly:'turret', index:-1, moved:false, downX:sx, downY:sy, isNew:true };
  } else if(mode==='pivot'){
    drag = { poly:'hullPivot', moved:false, downX:sx, downY:sy };
  }
});
window.addEventListener('mousemove', e=>{
  const {x:sx,y:sy} = getCanvasPos(e);
  updateReadout(sx,sy);
  if(mode==='preview' && !drag){ updatePreviewAim(sx,sy); render(); return; }
  if(!drag){
    // hover highlight: closest editable half-chain edge under the cursor
    // 部件可见性：隐藏部件的边/带不参与 hover 高亮
    if(mode==='hull'){
      if(!partVisible.hull){ if(hoverEdge){ hoverEdge = null; render(); } return; }
      const poly = state.hull;
      const ei = poly.half.length>=2 ? findEdgeHit(poly, hullCenter(), sx, sy) : -1;
      const key = ei>=0 ? 'hull:'+ei : null;
      const cur = hoverEdge ? hoverEdge.poly+':'+hoverEdge.index : null;
      if(key !== cur){ hoverEdge = ei>=0 ? { poly:'hull', index:ei } : null; render(); }
    } else if(mode==='turret'){
      if(!partVisible.turret){ if(hoverEdge){ hoverEdge = null; render(); } return; }
      const poly = state.turret;
      const ei = poly.half.length>=2 ? findEdgeHitForTurret(poly, sx, sy) : -1;
      const key = ei>=0 ? 'turret:'+ei : null;
      const cur = hoverEdge ? hoverEdge.poly+':'+hoverEdge.index : null;
      if(key !== cur){ hoverEdge = ei>=0 ? { poly:'turret', index:ei } : null; render(); }
    }
    // #Z1/A3（2026-10-22）：return 必须落在 if(!drag) 块末尾、与 hull/turret 分支同级。
    // 旧代码把 return 缩进进了 else-if(turret) 分支内，hull 模式下一路执行到 drag.downX 抛 TypeError。
    return;
  }
  if(Math.hypot(sx-drag.downX, sy-drag.downY) > 3) drag.moved = true;
  if(!drag.moved) return;
  if(drag.poly==='hullPivot'){
    // 拖动车体上的炮塔座圈圆心 (pivot)：可修改 dx 和 dy
    const c = hullCenter();
    const [lx, ly] = toLocal(c, sx, sy);
    let dx = lx, dy = ly;
    if(snapToGrid){ dx = Math.round(dx); dy = Math.round(dy); }
    state.turret.pivot.dx = Math.round(dx*10)/10;
    state.turret.pivot.dy = Math.round(dy*10)/10;
    syncArmorInputsFromState();
    render();
  } else if(drag.poly==='turretAxis'){
    // 拖动炮塔上的炮塔座圈圆心 (axis)：纵坐标强制为 0，仅修改横坐标 dx
    const hc = hullCenter();
    const ringX = hc.x + state.turret.pivot.dx * viewScale;
    const axOld = (state.turret.axis && state.turret.axis.dx) || 0;
    const ddx = (sx - drag.downX) / viewScale;
    let newAx = axOld - ddx;
    if(snapToGrid) newAx = Math.round(newAx);
    state.turret.axis.dx = Math.round(newAx*10)/10;
    state.turret.axis.dy = 0; // 纵坐标始终为 0
    drag.downX = sx;
    syncRingInputs();
    render();
  } else if(drag.index>=0){
    if(drag.poly==='hull'){
      let [lx,ly] = toLocal(hullCenter(), sx, sy);
      if(snapToGrid){ lx = Math.round(lx); ly = Math.round(ly); }
      acceptVertex('hull', drag.index, constrainVertex('hull', drag.index, lx, ly));
    } else if(drag.poly==='turret'){
      // 拖动炮塔顶点：用 turretToScreen 的逆算法，反推本地坐标 lx, ly
      const hc = hullCenter();
      const ringX = hc.x + state.turret.pivot.dx * viewScale;
      const ringY = hc.y + (state.turret.pivot.dy||0) * viewScale;
      const ax = (state.turret.axis && state.turret.axis.dx) || 0;
      let lx = (sx - ringX)/viewScale + ax;
      let ly = (sy - ringY)/viewScale;
      if(snapToGrid){ lx = Math.round(lx); ly = Math.round(ly); }
      acceptVertex('turret', drag.index, constrainVertex('turret', drag.index, lx, ly));
    }
    syncSelectedInputs();
  }
  render();
});
window.addEventListener('mouseup', e=>{
  if(!drag) return;
  const {x:sx,y:sy} = getCanvasPos(e);
  if(!drag.moved){
    if(drag.poly==='hullPivot'){
      const c = hullCenter();
      const [lx, ly] = toLocal(c, sx, sy);
      state.turret.pivot.dx = Math.round(lx);
      state.turret.pivot.dy = Math.round(ly);
      syncRingInputs();
    } else if(drag.poly==='turretAxis'){
      pushHint('拖拽“炮塔座圈圆心”标记可调整旋转轴在炮塔上的横坐标 (axis.dx, y 轴锁死 0)');
    } else if(drag.index>=0){
      selectVertex(drag.poly, drag.index);
    } else if(drag.isNew){
      const poly = state[drag.poly];
      const snapH = poly.half.slice(), snapF = poly.halfFaces.slice();
      if(drag.poly==='hull'){
        const center = hullCenter();
        const mid = poly.half.length>=2 ? findEdgeMidpointHit(poly, center, sx, sy) : -1;
        if(mid>=0){
          const nxt = nextFace(getFace(poly.halfFaces, mid));
          setFace(poly.halfFaces, mid, nxt);
          selectedEdge = { poly: 'hull', index: mid };
          pushHint(`车体边 #${mid} 装甲 → ${nxt}`);
        } else {
          const ei = poly.half.length>=2 ? findEdgeHit(poly, center, sx, sy) : -1;
          // 接缝边（前/后板）命中：跨中心线，须先于 y≤0 检查（点击其 y>0 半段同样有效）
          const sh = findSeamHitAtScreen('hull', sx, sy);
          let [lx,ly] = toLocal(center, sx, sy);
          if(snapToGrid){ lx = Math.round(lx); ly = Math.round(ly); }
          if(sh){
            if(sh.nearMid){
              // 接缝中点 → 循环切换接缝装甲面（与内部边行为一致）
              const nxt = nextFace(sh.seam==='front' ? poly.frontSeamFace : poly.rearSeamFace);
              if(sh.seam==='front') poly.frontSeamFace = nxt; else poly.rearSeamFace = nxt;
              selectedEdge = { poly: 'hull', seam: sh.seam };
              pushHint(`车体接缝(${sh.seam==='front'?'前':'后'}) 装甲 → ${nxt}`);
            } else {
              // 插入顶点：新边继承接缝装甲面；y 取镜像（点击接缝 y>0 半段 → 顶点落在镜像侧对应位置）
              const newPt = [ Math.round(lx*10)/10, Math.round(-Math.abs(ly)*10)/10 ];
              if(sh.seam==='front'){
                // 前接缝 → 链头插入：新边 v(new)→v(旧0) 继承 frontSeamFace，新前接缝保持原面
                poly.half.splice(0, 0, newPt);
                poly.halfFaces.splice(0, 0, poly.frontSeamFace);
                selectVertex('hull', 0);
              } else {
                // 后接缝 → 链尾追加：新边继承 rearSeamFace，新后接缝保持原面
                poly.half.push(newPt);
                poly.halfFaces.push(poly.rearSeamFace);
                selectVertex('hull', poly.half.length-1);
              }
            }
          } else if(ly > 2/viewScale){
            pushHint('请在中心线一侧 (y ≤ 0) 绘制，另一侧会自动镜像生成');
          } else if(ei>=0){
            const newPt = [ Math.round(lx*10)/10, Math.round(Math.min(0,ly)*10)/10 ];
            poly.half.splice(ei+1, 0, newPt);
            poly.halfFaces.splice(ei, 0, getFace(poly.halfFaces, ei));
            selectVertex('hull', ei+1);
          } else {
            const newPt = [ Math.round(lx*10)/10, Math.round(Math.min(0,ly)*10)/10 ];
            poly.half.push(newPt);
            poly.halfFaces.push('side'); // 空白追加：新边按侧装甲计（保证 halfFaces = half.length-1）
            selectVertex('hull', poly.half.length-1);
          }
        }
      } else if(drag.poly==='turret'){
        const hc = hullCenter();
        const ringX = hc.x + state.turret.pivot.dx * viewScale;
        const ringY = hc.y + (state.turret.pivot.dy||0) * viewScale;
        const ax = (state.turret.axis && state.turret.axis.dx) || 0;
        const mid = poly.half.length>=2 ? findEdgeMidpointHitForTurret(poly, sx, sy) : -1;
        if(mid>=0){
          const nxt = nextFace(getFace(poly.halfFaces, mid));
          setFace(poly.halfFaces, mid, nxt);
          selectedEdge = { poly: 'turret', index: mid };
          pushHint(`炮塔边 #${mid} 装甲 → ${nxt}`);
        } else {
          const ei = poly.half.length>=2 ? findEdgeHitForTurret(poly, sx, sy) : -1;
          // 接缝边（前/后板）命中：跨中心线，须先于 y≤0 检查（点击其 y>0 半段同样有效）
          const sh = findSeamHitAtScreen('turret', sx, sy);
          let lx = (sx - ringX)/viewScale + ax;
          let ly = (sy - ringY)/viewScale;
          if(snapToGrid){ lx = Math.round(lx); ly = Math.round(ly); }
          if(sh){
            if(sh.nearMid){
              // 接缝中点 → 循环切换接缝装甲面（与内部边行为一致）
              const nxt = nextFace(sh.seam==='front' ? poly.frontSeamFace : poly.rearSeamFace);
              if(sh.seam==='front') poly.frontSeamFace = nxt; else poly.rearSeamFace = nxt;
              selectedEdge = { poly: 'turret', seam: sh.seam };
              pushHint(`炮塔接缝(${sh.seam==='front'?'前':'后'}) 装甲 → ${nxt}`);
            } else {
              // 插入顶点：新边继承接缝装甲面；y 取镜像（点击接缝 y>0 半段 → 顶点落在镜像侧对应位置）
              const newPt = [ Math.round(lx*10)/10, Math.round(-Math.abs(ly)*10)/10 ];
              if(sh.seam==='front'){
                // 前接缝 → 链头插入：新边 v(new)→v(旧0) 继承 frontSeamFace，新前接缝保持原面
                poly.half.splice(0, 0, newPt);
                poly.halfFaces.splice(0, 0, poly.frontSeamFace);
                selectVertex('turret', 0);
              } else {
                // 后接缝 → 链尾追加：新边继承 rearSeamFace，新后接缝保持原面
                poly.half.push(newPt);
                poly.halfFaces.push(poly.rearSeamFace);
                selectVertex('turret', poly.half.length-1);
              }
            }
          } else if(ly > 2/viewScale){
            pushHint('请在中心线一侧 (y ≤ 0) 绘制，另一侧会自动镜像生成');
          } else if(ei>=0){
            const newPt = [ Math.round(lx*10)/10, Math.round(Math.min(0,ly)*10)/10 ];
            poly.half.splice(ei+1, 0, newPt);
            poly.halfFaces.splice(ei, 0, getFace(poly.halfFaces, ei));
            selectVertex('turret', ei+1);
          } else {
            const newPt = [ Math.round(lx*10)/10, Math.round(Math.min(0,ly)*10)/10 ];
            poly.half.push(newPt);
            poly.halfFaces.push('side'); // 空白追加：新边按侧装甲计（保证 halfFaces = half.length-1）
            selectVertex('turret', poly.half.length-1);
          }
        }
      }
      // P-49 重量闸门：新增顶点使派生重量突破 80t 上限 → 撤销本次新增（仅针对坦克部件）
      if(derivedWeightT() > RULES.parameterLimits.weight.max + 1e-9){
        state[drag.poly].half = snapH; state[drag.poly].halfFaces = snapF;
        clearSelection();
        pushHint('已达 80t 设计上限 — 新增顶点会继续增加派生重量，已撤销', 3000);
      }
    }
  }
  drag = null;
  render();
  renderEdgeLists();
});
canvas.addEventListener('wheel', e=>{
  e.preventDefault();
  const factor = e.deltaY < 0 ? 1.1 : 1/1.1;
  viewScale = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, viewScale*factor));
  updateZoomReadout();
  render();
}, { passive:false });

function updatePreviewAim(sx,sy){
  // #Z1/F（需求 12）：固定战斗室不随鼠标转向 —— 预览角度恒 0（炮管固定在车体朝向）
  if(isFixedTurret()){ previewAngle = 0; return; }
  const tc = turretCenter();
  let ang = Math.atan2(sy-tc.y, sx-tc.x);
  // 射界限制：仅当射界 < 180° 时炮塔受限于车体中线左右 ±射界；180° 表示 360° 全向旋转
  if(state.traverseLimit < 180){
    const limit = state.traverseLimit * Math.PI/180;
    let rel = Math.atan2(Math.sin(ang), Math.cos(ang));
    rel = Math.max(-limit, Math.min(limit, rel));
    ang = rel;
  }
  previewAngle = ang;
}

let hintTimer=null;
function pushHint(msg, ms){
  const el = document.getElementById('hint');
  const base = el.dataset.base || '';
  el.textContent = msg;
  clearTimeout(hintTimer);
  hintTimer = setTimeout(()=>{ el.textContent = base; }, ms || 1600);
}
function updateReadout(sx,sy){
  const el = document.getElementById('coordReadout');
  const center = mode==='turret' ? turretCenter() : hullCenter();
  const [lx,ly] = toLocal(center, sx, sy);
  el.textContent = `局部坐标 (${mode==='pivot'?'相对车体中心':mode}): ${lx.toFixed(1)}, ${ly.toFixed(1)}`;
}
function updateZoomReadout(){ document.getElementById('zoomReadout').textContent = `缩放: ${Math.round(viewScale*100)}%`; }

// ================= selected-vertex numeric editor =================
function selectVertex(poly, index){
  selected = { poly, index };
  syncSelectedInputs();
  updateEditTargetBar();      // #Z1/D1：状态条带出「选中顶点 #N」
}
function clearSelection(){
  selected = null;
  syncSelectedInputs();
  updateEditTargetBar();
}
function syncSelectedInputs(){
  const xEl = document.getElementById('v-x'), yEl = document.getElementById('v-y');
  const delBtn = document.getElementById('deleteVertBtn');
  const info = document.getElementById('selInfo');
  if(!selected || !state[selected.poly] || !state[selected.poly].half[selected.index]){
    selected = null;
    xEl.disabled = true; yEl.disabled = true; delBtn.disabled = true;
    xEl.value=''; yEl.value='';
    info.innerHTML = '未选中顶点 — 点击画布上一个顶点即可选中并精确编辑坐标';
    return;
  }
  const p = state[selected.poly].half[selected.index];
  xEl.disabled = false; yEl.disabled = false; delBtn.disabled = false;
  xEl.value = p[0]; yEl.value = p[1];
  // #Z1/D1：状态条与选中信息都带坐标，便于确认「真的选中了这个顶点」
  info.innerHTML = `已选中：<b>${selected.poly==='hull'?'车体':'炮塔'}</b> 顶点 #${selected.index}`
    + ` · 坐标 <b>(${p[0].toFixed(1)}, ${p[1].toFixed(1)})</b>`;
}
document.getElementById('v-x').addEventListener('input', ()=>{
  if(!selected) return;
  const v = parseFloat(document.getElementById('v-x').value);
  if(Number.isNaN(v)) return;
  const px_ = selected.poly, ix_ = selected.index;
  if(!acceptVertex(px_, ix_, constrainVertex(px_, ix_, v, state[px_].half[ix_][1]))) syncSelectedInputs();
  render();
});
document.getElementById('v-y').addEventListener('input', ()=>{
  if(!selected) return;
  let v = parseFloat(document.getElementById('v-y').value);
  if(Number.isNaN(v)) return;
  if(v>0){ v=0; document.getElementById('v-y').value = 0; pushHint('Y 已钳制为 0（不能越过中心线到镜像侧）'); }
  const py_ = selected.poly, iy_ = selected.index;
  if(!acceptVertex(py_, iy_, constrainVertex(py_, iy_, state[py_].half[iy_][0], v))) syncSelectedInputs();
  render();
});
function deleteSelectedVertex(){
  if(!selected) return;
  const poly = state[selected.poly];
  if(poly.half.length<=2){ pushHint('每侧至少保留 2 个顶点'); return; }
  poly.half.splice(selected.index,1);
  // halfFaces has length half.length-1 (one entry per internal edge); drop the entry that most
  // directly corresponded to the deleted vertex, if one exists. Any resulting misalignment is
  // harmless — getFace() falls back to 'side' and the sidebar edge list lets the user re-check
  // classifications immediately after a deletion.
  if(selected.index < poly.halfFaces.length) poly.halfFaces.splice(selected.index,1);
  else if(poly.halfFaces.length>0) poly.halfFaces.pop();
  clearSelection();
  render(); renderEdgeLists();
}
document.getElementById('deleteVertBtn').addEventListener('click', deleteSelectedVertex);
// keyboard: Delete/Backspace removes the selected vertex; arrows nudge it 1px; Esc clears selection
window.addEventListener('keydown', e=>{
  if(e.key === 'Escape'){
    clearSelection(); selectedEdge = null;
    render(); renderEdgeLists();
    return;
  }
  if(selected){
    if(e.key==='Delete' || e.key==='Backspace'){
      e.preventDefault(); deleteSelectedVertex(); return;
    }
    const step = snapToGrid ? 1 : 0.5;
    let dx=0, dy=0;
    if(e.key==='ArrowLeft') dx = -step;
    else if(e.key==='ArrowRight') dx = step;
    else if(e.key==='ArrowUp') dy = -step;
    else if(e.key==='ArrowDown') dy = step;
    if(dx || dy){
      e.preventDefault();
      const p = state[selected.poly].half[selected.index];
      acceptVertex(selected.poly, selected.index, constrainVertex(selected.poly, selected.index, p[0]+dx, p[1]+dy));
      syncSelectedInputs(); render();
    }
  }
});

// ================= mode switching（编辑列表驱动：editTab 控制面板显隐，mode 控制画布） =================
const HINTS = {
  data: '数据标签：只读查看/编辑基础与战斗参数（含主炮模式）——画布不参与顶点编辑；要改几何请切到「装甲模型」',
  hull: '点击空白添加车体顶点（仅限 y≤0 一侧）· 拖动顶点移动 · 点击”车体座圈圆心”标记或在侧栏编辑 pivot (X,Y) 可调整座圈在车体上的相对安装位置',
  turret: '点击空白添加炮塔顶点（仅限 y≤0 一侧）· 拖动顶点移动 · 点击”炮塔座圈圆心”标记或在侧栏编辑 axis.dx 可调整座圈在炮塔中的相对横坐标（y 轴固定为 0）· 炮管及附件锚定在前缘装甲交点',
  preview: '移动鼠标预览炮塔瞄准方向；射界 = 180° 时炮塔 360° 全向旋转，低于 180° 时将受限在 ±射界 内',
  appearance: '外观件编辑：炮管预设（长度/粗细/制退器/抽烟器/护套）、炮盾、履带外观均为整车外观参数；画布处于预览模式，移动鼠标可旋转炮塔查看效果'
};
// 面板显隐：panel-<tab> 类命中当前 editTab 的面板显示，其余隐藏
//
// #Z1/C（2026-10-22 B6，需求 7）按钮归属：每个 Tab 只显示自己的工具按钮——此前 8 个按钮平铺，
// 其中 5 个在别的 Tab 下不可用，造成「点了没反应」的错觉。现在统一在此处按 editTab 显隐：
//   · tab-tools[data-tab]  ：工具条分组（编辑区里按 Tab 拆分的 btnrow / hint）
//   · modePreview          ：仅 appearance
//   · 撤销/清空/重置/吸附/部件可见/内部模块 ：仅 armor
function toggleBtns(list, show){
  list.forEach(id=>{
    const el = document.getElementById(id);
    if(el) el.style.display = show ? '' : 'none';
  });
}
function updatePanelVisibility(){
  document.querySelectorAll('.panel-data, .panel-armor, .panel-appearance').forEach(el=>{
    el.style.display = el.classList.contains('panel-'+editTab) ? '' : 'none';
  });
  // 工具条按 Tab 重排：data-tab 与当前 editTab 不符的整组隐藏
  document.querySelectorAll('.tab-tools').forEach(el=>{
    el.style.display = (el.dataset.tab === editTab) ? '' : 'none';
  });
  // 内部模块图例：显隐同时受「内部模块」开关控制（避免被上面的 panel-armor 统显覆盖）
  const _mzl = document.getElementById('moduleZoneLegend');
  if(_mzl) _mzl.style.display = (editTab==='armor' && showModuleZones) ? '' : 'none';
  // #3（2026-10-15）：外观标签时，外观件面板移到左栏
  const leftSidebar = document.getElementById('left-sidebar');
  if(leftSidebar){
    const appearancePanels = Array.from(document.querySelectorAll('.panel-appearance'));
    if(!window._appearancePanelsOrigin){
      window._appearancePanelsOrigin = appearancePanels.map(el => ({ el, parent: el.parentNode, next: el.nextSibling }));
    }
    if(editTab === 'appearance'){
      for(const el of appearancePanels) leftSidebar.appendChild(el);
    } else {
      for(const { el, parent, next } of window._appearancePanelsOrigin){
        if(next && next.parentNode === parent) parent.insertBefore(el, next);
        else parent.appendChild(el);
      }
    }
  }
  // 装甲模型专属（可见性 + 可用性）
  const armor = (editTab === 'armor');
  toggleBtns(['undoVertBtn','clearPolyBtn','resetDefaultBtn','snapToggleBtn',
              'partVisHullBtn','partVisTurretBtn','moduleZoneBtn'], armor);
  document.getElementById('undoVertBtn').disabled = !armor;
  document.getElementById('clearPolyBtn').disabled = !armor;
  document.getElementById('resetDefaultBtn').disabled = !armor;
  // 预览瞄准：仅外观 Tab 可见
  toggleBtns(['modePreview'], editTab === 'appearance');
}
// ================= 当前编辑目标状态条（#Z1/D1，2026-10-22 B6） =================
// 目的：解决「不知道现在在改什么」——顶部 #top-bar 下方常驻一条状态条，文案随 Tab / 子目标 /
// 选中顶点 / 外观小节动态刷新。纯展示，不参与任何导出。
let appearanceTarget = '炮管';   // 外观 Tab 当前聚焦的小节名（h3 文本）
// 「预览瞄准」是外观 Tab 下的独立视图辅助（外观 Tab 本身也以 preview 画布模式渲染并支持旋转），
// 两者 mode 值相同 ⇒ 需要独立布尔区分状态条文案与按钮高亮。
let previewAimOn = false;
function _appearanceSectionLabel(el){
  const sec = el && el.closest ? el.closest('.panel-appearance') : null;
  if(!sec) return '';
  const h3 = sec.querySelector('h3');
  if(!h3) return '';
  // h3 里可能含按钮（如车长塔的「+ 添加」），只取首个文本节点
  const txt = (h3.firstChild && h3.firstChild.textContent) || h3.textContent || '';
  return txt.trim().split(/\s+/)[0] || '';
}
document.addEventListener('focusin', e=>{
  const lab = _appearanceSectionLabel(e.target);
  if(lab){ appearanceTarget = lab; updateEditTargetBar(); }
});
document.addEventListener('click', e=>{
  const lab = _appearanceSectionLabel(e.target);
  if(lab){ appearanceTarget = lab; updateEditTargetBar(); }
});
function updateEditTargetBar(){
  const el = document.getElementById('editTargetBar');
  if(!el) return;
  let txt;
  if(editTab === 'data'){
    txt = '数据 · 基础参数';
  } else if(editTab === 'armor'){
    const partCn = armorPart === 'turret' ? '炮塔' : '车体';
    const sel = (selected && selected.poly === armorPart) ? ` · 选中顶点 #${selected.index}` : '';
    txt = `装甲模型 · ${partCn}${sel}`;
  } else if(editTab === 'appearance'){
    // 外观 Tab 的画布恒为 preview 模式；只有用户显式点「预览瞄准」时才显示为「预览瞄准」
    txt = previewAimOn ? ('预览瞄准 · ' + appearanceTarget) : ('外观 · ' + appearanceTarget);
  } else {
    txt = editTab;
  }
  el.textContent = '当前编辑：' + txt;
  el.dataset.target = txt;
}
// 列表条目高亮 = editTab；「预览瞄准」为独立视图辅助（高亮由 mode==='preview' 决定，不影响条目状态）
function updateModeButtons(){
  document.querySelectorAll('.edit-tab-btn').forEach(b=>b.classList.remove('active'));
  const tabBtn = document.getElementById('mode'+editTab[0].toUpperCase()+editTab.slice(1));
  if(tabBtn) tabBtn.classList.add('active');
  const previewBtn = document.getElementById('modePreview');
  if(previewBtn) previewBtn.classList.toggle('active', previewAimOn && editTab === 'appearance');
  // #Z1：装甲模型子目标（车体/炮塔）高亮
  const hullBtn = document.getElementById('armorPartHullBtn');
  const turretBtn = document.getElementById('armorPartTurretBtn');
  if(hullBtn) hullBtn.classList.toggle('active', armorPart==='hull');
  if(turretBtn) turretBtn.classList.toggle('active', armorPart==='turret');
  updateEditTargetBar();
}
// #Z1（2026-10-22 B6）：setMode 只接受 Tab 名（data/armor/appearance/preview）与旧调用（hull/turret）。
// 关键不变量：**armor 模式下画布 mode 恒为 hull|turret**（= armorPart），否则 mousedown 的
// 顶点拾取分支（只认 hull/turret）永远命中不了。
function setMode(m){
  if(m === 'armor'){
    editTab = 'armor'; mode = armorPart; previewAimOn = false;
  } else if(m === 'data'){
    editTab = 'data'; mode = 'data'; previewAimOn = false;
  } else if(m === 'appearance'){
    editTab = 'appearance'; mode = 'preview'; previewAimOn = false;
  } else if(m === 'preview'){
    // 独立视图辅助：不改 editTab（外观 Tab 下的「预览瞄准」按钮也不改变当前子小节）
    mode = 'preview';
    previewAimOn = (editTab === 'appearance');
  } else {
    // 兼容旧调用 setMode('hull'|'turret')：同步子目标
    armorPart = (m === 'turret') ? 'turret' : 'hull';
    editTab = 'armor'; mode = armorPart; previewAimOn = false;
  }
  clearSelection();
  hoverEdge = null;
  updateModeButtons();
  const hintEl = document.getElementById('hint');
  hintEl.textContent = HINTS[mode] || HINTS[editTab] || '';
  hintEl.dataset.base = hintEl.textContent;
  updatePanelVisibility();
  render();
}
document.getElementById('modeData').addEventListener('click', ()=>setMode('data'));
document.getElementById('modeArmor').addEventListener('click', ()=>setMode('armor'));
document.getElementById('modeAppearance').addEventListener('click', ()=>setMode('appearance'));
document.getElementById('modePreview').addEventListener('click', ()=>setMode('preview'));
// #Z1：装甲模型子目标切换（车体 / 炮塔）——同步 mode 并清空选中，避免跨部件残留选中索引
['hull','turret'].forEach(part=>{
  const btn = document.getElementById('armorPart' + (part==='hull' ? 'Hull' : 'Turret') + 'Btn');
  if(!btn) return;
  btn.addEventListener('click', ()=>{
    armorPart = part;
    editTab = 'armor';
    mode = armorPart;
    previewAimOn = false;
    clearSelection();
    updateModeButtons();
    const hintEl = document.getElementById('hint');
    hintEl.textContent = HINTS[mode] || '';
    hintEl.dataset.base = hintEl.textContent;
    updatePanelVisibility();
    render();
  });
});

// ================= 部件可见性（纯编辑辅助，不写入导出/JSON） =================
function setPartVisible(part, vis){
  partVisible[part] = vis;
  document.getElementById('partVis' + (part==='hull' ? 'Hull' : 'Turret') + 'Btn').classList.toggle('active', vis);
  // 隐藏当前编辑目标部件 → 切到模块条目（防止画布交互落空）；另一侧仍可正常挂载/选择/拖拽
  if(!vis){
    pushHint((part==='hull' ? '车体' : '炮塔') + '已隐藏 — 不渲染、不参与命中；点击「部件可见」重新显示', 2200);
  }
  render();
}
document.getElementById('partVisHullBtn').addEventListener('click', ()=>{
  // 至少保留一个部件可见（避免画布完全空白）
  if(partVisible.hull && !partVisible.turret){ pushHint('至少保留一个部件可见'); return; }
  setPartVisible('hull', !partVisible.hull);
});
document.getElementById('partVisTurretBtn').addEventListener('click', ()=>{
  if(partVisible.turret && !partVisible.hull){ pushHint('至少保留一个部件可见'); return; }
  setPartVisible('turret', !partVisible.turret);
});

// ================= 内部模块判定区叠加（只读可视化，口径 RULES.modules.zonesV2） =================
document.getElementById('moduleZoneBtn').addEventListener('click', ()=>{
  showModuleZones = !showModuleZones;
  document.getElementById('moduleZoneBtn').classList.toggle('active', showModuleZones);
  if(showModuleZones) renderModuleZoneLegend();
  updatePanelVisibility(); // 图例显隐经此处统一（含 editTab 门控）
  render();
});

// Sutherland–Hodgman：多边形按轴对齐半平面裁剪（pts 为 [x,y] 数组）
// plane: 'x>=' | 'x<=' | 'y>=' | 'y<='
function clipPolyHalfPlane(pts, plane, v){
  const out = [];
  const inside = (p) => plane==='x>=' ? p[0]>=v-1e-9 : plane==='x<=' ? p[0]<=v+1e-9
    : plane==='y>=' ? p[1]>=v-1e-9 : p[1]<=v+1e-9;
  const cross = (a, b) => {
    const dx = b[0]-a[0], dy = b[1]-a[1];
    let t = 0.5;
    if(plane[0]==='x' && Math.abs(dx)>1e-12) t = (v-a[0])/dx;
    else if(plane[0]==='y' && Math.abs(dy)>1e-12) t = (v-a[1])/dy;
    return [a[0]+dx*t, a[1]+dy*t];
  };
  for(let i=0;i<pts.length;i++){
    const a = pts[i], b = pts[(i+1)%pts.length];
    const ain = inside(a), bin = inside(b);
    if(ain) out.push(a);
    if(ain !== bin) out.push(cross(a,b));
  }
  return out;
}

// 区内最高权重模块（并列取键序第一；空 → null）
function dominantModule(weights){
  let best = null, bv = -1;
  for(const k of Object.keys(weights||{})){
    const w = weights[k];
    if(w > bv){ bv = w; best = k; }
  }
  return best;
}

function moduleLabel(k){
  return (RULES.modules.labels && RULES.modules.labels[k]) || k;
}

// 车体当前构型：座圈 dx ≥ 车体 centroid.x → 前置炮塔（与 moduleFromHit 同口径）
function hullPivotConfig(){
  const full = buildFullVerts(state.hull.half);
  const hc = polyCentroidLocal(full);
  const dx = (state.turret.pivot && Number.isFinite(state.turret.pivot.dx)) ? state.turret.pivot.dx : 8;
  return (dx >= hc.x) ? 'hullFrontPivot' : 'hullRearPivot';
}

function fillClippedZone(screenPts, color, labelLines){
  if(!screenPts || screenPts.length < 3) return;
  ctx.save();
  ctx.beginPath();
  screenPts.forEach((p,i)=>{ if(i===0) ctx.moveTo(p.x,p.y); else ctx.lineTo(p.x,p.y); });
  ctx.closePath();
  ctx.globalAlpha = 0.32;
  ctx.fillStyle = color;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // 标签：区域 centroid 处深色底 pill
  let sx=0, sy=0;
  for(const p of screenPts){ sx+=p.x; sy+=p.y; }
  sx/=screenPts.length; sy/=screenPts.length;
  ctx.font = '10px "JetBrains Mono", monospace';
  const lineH = 13;
  const wMax = Math.max(...labelLines.map(l=>ctx.measureText(l).width));
  const hBox = labelLines.length*lineH + 6;
  ctx.fillStyle = 'rgba(8,10,12,0.82)';
  ctx.fillRect(sx-wMax/2-5, sy-hBox/2, wMax+10, hBox);
  ctx.strokeStyle = color; ctx.lineWidth = 1;
  ctx.strokeRect(sx-wMax/2-5, sy-hBox/2, wMax+10, hBox);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  labelLines.forEach((l,i)=>ctx.fillText(l, sx, sy-hBox/2+3+lineH*(i+0.5)));
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.restore();
}

const QUAD_LABEL = { frontLeft:'前·左', frontRight:'前·右', rearLeft:'后·左', rearRight:'后·右' };

// 内部模块判定区叠加绘制（装甲标签 + 开关打开时由 render() 调用）
function drawModuleZones(turretAngle){
  const ZV = (RULES.modules && RULES.modules.zonesV2) || {};
  turretAngle = turretAngle || 0;
  // ---- 炮塔四象限（原点 = 炮塔装甲多边形 centroid，炮塔局部系 x=朝向） ----
  if(partVisible.turret && ZV.turretQuadrants){
    const full = buildFullVerts(state.turret.half);
    if(full.length >= 3){
      const c = polyCentroidLocal(full);
      const quads = {
        frontLeft:  [['x>=', c.x], ['y<=', c.y]],
        frontRight: [['x>=', c.x], ['y>=', c.y]],
        rearLeft:   [['x<=', c.x], ['y<=', c.y]],
        rearRight:  [['x<=', c.x], ['y>=', c.y]]
      };
      for(const qk of Object.keys(ZV.turretQuadrants)){
        const weights = ZV.turretQuadrants[qk];
        const planes = quads[qk];
        if(!planes) continue;
        let pts = full.slice();
        for(const [pl, v] of planes) pts = clipPolyHalfPlane(pts, pl, v);
        const dom = dominantModule(weights);
        const color = MODULE_COLORS[dom] || '#ffffff';
        const lines = Object.keys(weights).map(k=>`${moduleLabel(k)} ${Math.round(weights[k]*100)}%`);
        lines.unshift('炮塔' + (QUAD_LABEL[qk]||qk));
        fillClippedZone(pts.map(p=>turretToScreen(p, turretAngle)), color, lines);
      }
      // centroid 十字标记（象限原点）
      const cc = turretToScreen([c.x, c.y], turretAngle);
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.65)'; ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cc.x-8,cc.y); ctx.lineTo(cc.x+8,cc.y);
      ctx.moveTo(cc.x,cc.y-8); ctx.lineTo(cc.x,cc.y+8);
      ctx.stroke();
      ctx.restore();
    }
  }
  // ---- 车体纵轴区段（t=0 车头；构型由座圈位置决定） ----
  if(partVisible.hull){
    const cfgKey = hullPivotConfig();
    const segs = ZV[cfgKey] || [];
    const full = buildFullVerts(state.hull.half);
    if(full.length >= 3 && segs.length){
      let minX=Infinity, maxX=-Infinity;
      for(const v of full){ if(v[0]<minX) minX=v[0]; if(v[0]>maxX) maxX=v[0]; }
      const range = Math.max(1e-6, maxX-minX);
      const hc = hullCenter();
      segs.forEach((seg, si)=>{
        const xHi = maxX - seg.tMin*range;  // t 小 → 车头(+x)
        const xLo = maxX - seg.tMax*range;
        let pts = clipPolyHalfPlane(full.slice(), 'x<=', xHi);
        pts = clipPolyHalfPlane(pts, 'x>=', xLo);
        const dom = dominantModule(seg.weights);
        const color = MODULE_COLORS[dom] || '#ffffff';
        const lines = Object.keys(seg.weights).map(k=>`${moduleLabel(k)} ${Math.round(seg.weights[k]*100)}%`);
        lines.unshift(`车体 t∈[${seg.tMin},${seg.tMax}]`);
        fillClippedZone(pts.map(p=>toScreen(hc, p, 0)), color, lines);
      });
    }
  }
}

// 图例面板（左栏装甲区）：颜色 = 模块固定色；概率 = zonesV2 原始权重
function renderModuleZoneLegend(){
  const body = document.getElementById('moduleZoneLegendBody');
  if(!body) return;
  const ZV = (RULES.modules && RULES.modules.zonesV2) || {};
  const labels = (RULES.modules && RULES.modules.labels) || {};
  const cfgKey = hullPivotConfig();
  const cfgName = cfgKey==='hullFrontPivot' ? '前置炮塔' : '后置炮塔';
  const sw = (k)=>`<span class="sw" style="background:${MODULE_COLORS[k]||'#fff'};"></span>`;
  let html = `<div class="hint-text" style="font-size:10px; color:var(--text-dim); margin-bottom:6px;">车体构型：<b style="color:var(--amber);">${cfgName}</b>（<span class="mono">${cfgKey}</span>，由座圈 dx 相对车体 centroid 位置决定）</div>`;
  html += `<div style="font-size:11px; font-weight:700; margin:6px 0 3px;">炮塔四象限 <span style="font-weight:normal; color:var(--text-dim);">（原点=炮塔装甲 centroid）</span></div>`;
  for(const qk of Object.keys(ZV.turretQuadrants||{})){
    const w = ZV.turretQuadrants[qk];
    const items = Object.keys(w).map(k=>`${sw(k)}${labels[k]||k} <b>${Math.round(w[k]*100)}%</b>`).join('　');
    html += `<div style="font-size:11px; margin:2px 0;">${QUAD_LABEL[qk]||qk}：${items}</div>`;
  }
  html += `<div style="font-size:11px; font-weight:700; margin:8px 0 3px;">车体纵轴区段 <span style="font-weight:normal; color:var(--text-dim);">（t=0 车头）</span></div>`;
  for(const seg of (ZV[cfgKey]||[])){
    const items = Object.keys(seg.weights).map(k=>`${sw(k)}${labels[k]||k} <b>${Math.round(seg.weights[k]*100)}%</b>`).join('　');
    html += `<div style="font-size:11px; margin:2px 0;"><span class="mono">t∈[${seg.tMin},${seg.tMax}]</span>：${items}</div>`;
  }
  html += `<div class="legend" style="margin-top:8px;">` +
    Object.keys(MODULE_COLORS).map(k=>`<div>${sw(k)}${labels[k]||k}</div>`).join('') + `</div>`;
  html += `<div class="hint-text" style="font-size:10px; color:var(--text-dim); margin-top:6px;">注：履带走侧面 trackBound（|x|&gt;0.78·半长）恒先截获，不在 zonesV2 着色；各区权重和&lt;1 的余量=正常结算、无模块加成。</div>`;
  body.innerHTML = html;
}

// ================= zoom controls =================
document.getElementById('zoomInBtn').addEventListener('click', ()=>{ viewScale=Math.min(ZOOM_MAX,viewScale*1.2); updateZoomReadout(); render(); });
document.getElementById('zoomOutBtn').addEventListener('click', ()=>{ viewScale=Math.max(ZOOM_MIN,viewScale/1.2); updateZoomReadout(); render(); });
document.getElementById('zoomResetBtn').addEventListener('click', ()=>{ viewScale=1; updateZoomReadout(); render(); });

// ================= 背景参考图片 Background =================
document.getElementById('bgUploadBtn').addEventListener('click', ()=>{
  document.getElementById('bg-file-input').click();
});
// 文件上传：读取为 ObjectURL，创建 Image 对象，加载完成后触发重绘
document.getElementById('bg-file-input').addEventListener('change', e=>{
  const file = e.target.files[0];
  if(!file){
    e.target.value = ''; // 清空 input value，便于重复选择同一文件
    return;
  }
  // 释放上一个 ObjectURL 避免内存泄漏
  if(bgObjectUrl) URL.revokeObjectURL(bgObjectUrl);
  const url = URL.createObjectURL(file);
  bgObjectUrl = url;
  bgFilename = file.name;
  document.getElementById('bg-filename').textContent = file.name;
  const img = new Image();
  img.onload = () => { render(); };
  img.onerror = () => {
    pushHint('背景图片加载失败: ' + file.name, 3000);
  };
  img.src = url;
  bgImage = img;
  bgEnabled = true;
  document.getElementById('bg-enabled').checked = true;
  e.target.value = ''; // 清空，便于重复上传
});
document.getElementById('bgClearBtn').addEventListener('click', ()=>{
  if(bgObjectUrl) URL.revokeObjectURL(bgObjectUrl);
  bgObjectUrl = null;
  bgImage = null;
  bgFilename = '';
  document.getElementById('bg-filename').textContent = '—';
  bgEnabled = false;
  document.getElementById('bg-enabled').checked = false;
  pushHint('背景图片已清除', 2000);
  render();
});
document.getElementById('bg-enabled').addEventListener('change', e=>{
  bgEnabled = e.target.checked;
  render();
});
// 透明度/缩放/偏移实时更新
function updateBgControls(){
  bgOpacity = Math.max(0, Math.min(1, (parseFloat(document.getElementById('bg-opacity').value) || 0) / 100));
  bgScale = (parseFloat(document.getElementById('bg-scale').value) || 100) / 100;
  bgOffsetX = parseFloat(document.getElementById('bg-offset-x').value) || 0;
  bgOffsetY = parseFloat(document.getElementById('bg-offset-y').value) || 0;
  render();
}
['bg-opacity', 'bg-scale', 'bg-offset-x', 'bg-offset-y'].forEach(id=>{
  document.getElementById(id).addEventListener('input', updateBgControls);
  document.getElementById(id).addEventListener('change', updateBgControls);
});

// ================= vertex/polygon bulk ops =================
// #Z1/A4（2026-10-22 B6）：撤销/清空的目标 = 装甲模型子目标 armorPart。
// 旧写法 `(editTab==='hull'||editTab==='turret')` 是死判定（editTab 只会是 data/armor/appearance），
// 结果在任何 Tab 下都静默作用于车体。
function armorBulkTarget(){
  if(editTab !== 'armor'){
    pushHint('请先切到「装甲模型」再使用撤销/清空');
    return null;
  }
  return armorPart;
}
document.getElementById('undoVertBtn').addEventListener('click', ()=>{
  const target = armorBulkTarget();
  if(!target) return;
  const poly = state[target];
  if(poly.half.length<=2){ pushHint('每侧至少保留 2 个顶点'); return; }
  poly.half.pop(); poly.halfFaces.pop();
  clearSelection();
  render(); renderEdgeLists();
});
document.getElementById('clearPolyBtn').addEventListener('click', ()=>{
  const target = armorBulkTarget();
  if(!target) return;
  if(!confirm(`清空当前「${target==='hull'?'车体':'炮塔'}」多边形，重新绘制？`)) return;
  state[target].half = [];
  state[target].halfFaces = [];
  clearSelection();
  render(); renderEdgeLists();
});
document.getElementById('resetDefaultBtn').addEventListener('click', ()=>{
  if(!confirm('重置车体与炮塔为默认形状？（会丢失当前编辑内容）')) return;
  state.hull = defaultHull();
  state.turret = defaultTurret();
  clearSelection();
  syncArmorInputsFromState();
  render(); renderEdgeLists();
});
// ----------------- turret own center vs rotation axis (issue #1 fix) -----------------
// 炮塔自身旋转中心（本地帧内的轴点，=多边型原点）与"炮塔自身几何中心（包围盒中心）"是两个
// 独立概念；后者偏离轴点时，旋转会让炮塔甩尾。该工具把两者对齐（平移多边形），并提供实时
// 偏离读数与画布标记，避免手写数据把旋转中心带偏到炮塔尾部。
function turretOwnCenter(){
  const full = buildFullVerts(state.turret.half);
  if(full.length < 2) return { cx:0, cy:0 };
  let minX=Infinity, maxX=-Infinity, minY=Infinity, maxY=-Infinity;
  for(const [vx,vy] of full){
    if(vx<minX)minX=vx; if(vx>maxX)maxX=vx; if(vy<minY)minY=vy; if(vy>maxY)maxY=vy;
  }
  return { cx:(minX+maxX)/2, cy:(minY+maxY)/2, minX, maxX, minY, maxY };
}
function updateAxisDevReadout(){
  const el = document.getElementById('axisDevReadout');
  if(!el) return;
  const { cx, cy } = turretOwnCenter();
  // 甩尾距离 = 炮塔自身中心 (bbox 中心) 与炮塔自身旋转中心 (axis) 的距离
  const dev = Math.hypot((state.turret.axis.dx||0) - cx, (state.turret.axis.dy||0) - cy);
  el.textContent = dev.toFixed(1);
}
function syncRingInputs(){
  const pdxEl = document.getElementById('t-pivotDx');
  const pdyEl = document.getElementById('t-pivotDy');
  const adxEl = document.getElementById('t-axisDx');
  const adyEl = document.getElementById('t-axisDy');
  if(pdxEl) pdxEl.value = (state.turret.pivot && state.turret.pivot.dx) || 0;
  if(pdyEl) pdyEl.value = (state.turret.pivot && state.turret.pivot.dy) || 0;
  if(adxEl) adxEl.value = (state.turret.axis && state.turret.axis.dx) || 0;
  if(adyEl){ adyEl.value = 0; adyEl.disabled = true; }
}

['t-pivotDx', 't-pivotDy'].forEach(id => {
  const el = document.getElementById(id);
  if(!el) return;
  el.addEventListener('input', () => {
    const v = parseFloat(el.value);
    if(Number.isNaN(v)) return;
    if(!state.turret.pivot) state.turret.pivot = { dx:0, dy:0 };
    if(id === 't-pivotDx') state.turret.pivot.dx = v;
    else state.turret.pivot.dy = v;
    render();
  });
});

const adxEl = document.getElementById('t-axisDx');
if(adxEl){
  adxEl.addEventListener('input', () => {
    const v = parseFloat(adxEl.value);
    if(Number.isNaN(v)) return;
    if(!state.turret.axis) state.turret.axis = { dx:0, dy:0 };
    state.turret.axis.dx = v;
    state.turret.axis.dy = 0;
    render();
  });
}

function syncArmorInputsFromState(){
  document.getElementById('a-hull-front').value = state.hull.armor.front;
  document.getElementById('a-hull-side').value = state.hull.armor.side;
  document.getElementById('a-hull-rear').value = state.hull.armor.rear;
  document.getElementById('a-turret-front').value = state.turret.armor.front;
  document.getElementById('a-turret-side').value = state.turret.armor.side;
  document.getElementById('a-turret-rear').value = state.turret.armor.rear;
  syncRingInputs();
}
// P-49 装甲输入：逐输入框独立更新（不再整组回读），先按 parameterLimits 钳制，
// 再过 80t 派生重量闸门——厚度只允许加到临界值（二分求解），超限提示「已达 80t 设计上限」。
const ARMOR_INPUT_MAP = {
  'a-hull-front':   ['hull','front','车体正面'],
  'a-hull-side':    ['hull','side','车体侧面'],
  'a-hull-rear':    ['hull','rear','车体后部'],
  'a-turret-front': ['turret','front','炮塔正面'],
  'a-turret-side':  ['turret','side','炮塔侧面'],
  'a-turret-rear':  ['turret','rear','炮塔后部']
};
Object.keys(ARMOR_INPUT_MAP).forEach(id=>{
  const [part, face, label] = ARMOR_INPUT_MAP[id];
  document.getElementById(id).addEventListener('input', ()=>{
    const el = document.getElementById(id);
    const v = parseFloat(el.value);
    if(Number.isNaN(v)){ updateArmorSelReadout(); return; }
    const lim = RULES.parameterLimits.armor[part][face];
    let c = limClamp(v, lim);
    if(c !== v) pushHint(label+'='+v+'mm 超出参数极限，已钳制到 ['+lim.min+', '+lim.max+']mm', 2600);
    const tMax = Math.floor(maxArmorThicknessAtWeightCap(part, face)*10)/10;
    if(c > tMax){
      c = tMax;
      pushHint('已达 80t 设计上限 — '+label+' 只能设到 '+tMax+'mm', 3000);
    }
    state[part].armor[face] = c;
    el.value = c;
    updateArmorSelReadout(); updateWeightReadout();
  });
});

// ================= barrel preset =================
function applyBarrelPreset(key){
   const p = BARREL_PRESETS[key];
   if(!p) return;
   state.barrel = { len:p.len, width:p.width, muzzle:p.muzzle,
     evac:{ style:p.evac.style, pos:p.evac.pos },
     jacket:{ len:p.jacket.len, pos:p.jacket.pos },
     mantlet: state.barrel.mantlet || { style:'none', pos:0, width:40 } };
   document.getElementById('barrelLen').value = p.len;
   document.getElementById('barrelWidth').value = p.width;
   document.getElementById('barrelMuzzle').value = p.muzzle;
   document.getElementById('barrelEvacStyle').value = p.evac.style;
   document.getElementById('barrelEvac').value = p.evac.pos;
   document.getElementById('jacketLen').value = p.jacket.len;
   document.getElementById('jacketPos').value = p.jacket.pos;
   render();
}
document.getElementById('barrelPreset').addEventListener('change', ()=>{
   applyBarrelPreset(document.getElementById('barrelPreset').value);
});
['barrelLen','barrelWidth'].forEach(id=>{
   document.getElementById(id).addEventListener('input', ()=>{
      state.barrel.len = parseFloat(document.getElementById('barrelLen').value)||120;
      state.barrel.width = parseFloat(document.getElementById('barrelWidth').value)||18;
      render();
   });
});
['jacketLen','jacketPos'].forEach(id=>{
   document.getElementById(id).addEventListener('input', ()=>{
      state.barrel.jacket.len = parseFloat(document.getElementById('jacketLen').value)||0;
      state.barrel.jacket.pos = parseFloat(document.getElementById('jacketPos').value)||45;
      render();
   });
});
document.getElementById('barrelEvac').addEventListener('input', ()=>{
   state.barrel.evac.pos = parseFloat(document.getElementById('barrelEvac').value)||30;
   render();
});
document.getElementById('barrelEvacStyle').addEventListener('change', ()=>{
   state.barrel.evac.style = document.getElementById('barrelEvacStyle').value;
   render();
});
function updateTrackRanges(){
  const w = parseFloat(document.getElementById('trackWidthInput').value)||8;
  const oEl = document.getElementById('trackOffsetInput');
  oEl.min = -w; oEl.max = w/2;
  state.trackWidth = w;
  state.trackOffset = Math.max(oEl.min, Math.min(oEl.max, parseFloat(oEl.value)||0));
  oEl.value = state.trackOffset;
  render();
}
['trackWidthInput'].forEach(id=>{
  document.getElementById(id).addEventListener('input', updateTrackRanges);
});
document.getElementById('trackOffsetInput').addEventListener('input', ()=>{
  const oEl = document.getElementById('trackOffsetInput');
  const w = parseFloat(document.getElementById('trackWidthInput').value)||8;
  oEl.min = -w; oEl.max = w/2;
  const v = Math.max(oEl.min, Math.min(oEl.max, parseFloat(oEl.value)||0));
  oEl.value = v;
  state.trackOffset = v;
  render();
});
document.getElementById('textureSelect').addEventListener('change', ()=>{
  state.texture = document.getElementById('textureSelect').value;
  render();
});

// #TEX3 外观件编辑器：车长塔/发动机舱（样式+位置+镜像）
function _getAppearance(){
  if(!state.appearance) state.appearance = {};
  return state.appearance;
}
// 同步 UI 控件到 state.appearance（载入坦克时调用）
function _syncAppearanceUI(){
  _syncAvailabilityUI();
  _syncWeaponAnchorUI();
  const app = _getAppearance();
  // #3（2026-10-15）：cupola 改为列表 UI
  _renderCupolaList();
  // engineDeck 保持单个
  const cfg = app.engineDeck || { style:'', dx:0, dy:0 };
  const styleEl = document.getElementById('engineDeckStyle');
  if(styleEl) styleEl.value = cfg.style || '';
  const dxEl = document.getElementById('engineDeckDx');
  if(dxEl) dxEl.value = cfg.dx || 0;
  const dyEl = document.getElementById('engineDeckDy');
  if(dyEl) dyEl.value = cfg.dy || 0;
}
// 保存时提取外观件配置（全默认则返回 null，不写入 JSON）
function _appearanceForSave(){
  const app = _getAppearance();
  const out = {};
  // #3（2026-10-15）：cupola 支持数组；#Z1/E（2026-10-22）：新增 scale（缺省 1，范围 0.5~2.0）
  if(app.cupola){
    const raw = Array.isArray(app.cupola) ? app.cupola : [app.cupola];
    const list = raw.filter(c => c && (c.style || c.dx || c.dy || (c.scale && c.scale !== 1)));
    if(list.length){
      out.cupola = list.map(c => ({
        style: c.style || '', dx: c.dx || 0, dy: c.dy || 0, mirror: !!c.mirror,
        scale: clampCupolaScale(c.scale)
      }));
    }
  }
  // engineDeck 保持单个
  const cfg = app.engineDeck;
  if(cfg && (cfg.style || cfg.dx || cfg.dy)){
    out.engineDeck = { style: cfg.style || '', dx: cfg.dx || 0, dy: cfg.dy || 0 };
  }
  // 武器锚点（§4.225）：返回值已是「要并入 appearance 的块」，一个字段都没设时为 null、不写任何键
  Object.assign(out, weaponAnchorsForExport(weaponAnchors, app));
  return Object.keys(out).length ? out : null;
}

// ================= 契约字段面板：availability 三勾选框 + 武器锚点（§4.225） =================
// 面板只维护 availability / weaponAnchors 两个状态对象；导出走 tank_schema.js 的纯函数，
// 入库前再过一遍 validateTank（见 saveToTankList）——本页不自己拼契约键名。

// 契约字段导出：availability 全 true 时不写键（返回空对象，展开后无痕）。
function _contractForSave(){
  const av = availabilityForExport(availability);
  return av ? { availability: av } : {};
}

function _syncAvailabilityUI(){
  AVAILABILITY_KEYS.forEach(k=>{
    const el = document.getElementById(`avail-${k}`);
    if(el) el.checked = availability[k];
  });
}
AVAILABILITY_KEYS.forEach(k=>{
  const el = document.getElementById(`avail-${k}`);
  if(!el) return;
  el.addEventListener('change', e=>{
    availability[k] = !!e.target.checked;
    pushHint(`availability.${k} = ${availability[k]}（三个全勾时不写 availability 键）`, 2600);
  });
});

// 炮口尖端（炮塔局部）：与 drawDesignerBarrel 同口径——根部在炮塔前缘与 y=0 的交点，长度 = turLen × len%
function _barrelTipLocal(){
  const { turLen } = turretBBox();
  return [ +(turretFrontX() + turLen * (state.barrel.len / 100)).toFixed(2), 0 ];
}

// 锚点控件绑定：勾选框 = 该字段是否导出；勾上时用 defaultFn 给初值，坐标框改完即写状态。
// 坐标框填了非数字 → 恢复上一个有效值（状态里永远是有限数字，导出必然过 validateTank）。
const _anchorSyncs = [];
function _bindAnchorPoint(onId, xId, yId, key, defaultFn, label){
  const onEl = document.getElementById(onId), xEl = document.getElementById(xId), yEl = document.getElementById(yId);
  if(!onEl || !xEl || !yEl) return;
  const sync = ()=>{
    const v = weaponAnchors[key];
    onEl.checked = !!v;
    xEl.disabled = yEl.disabled = !v;
    xEl.value = v ? v[0] : '';
    yEl.value = v ? v[1] : '';
  };
  onEl.addEventListener('change', e=>{
    weaponAnchors[key] = e.target.checked ? defaultFn() : null;
    sync(); render();
    pushHint(e.target.checked ? `${label}：已启用，导出时写入` : `${label}：已关闭，导出时不写该字段`, 2400);
  });
  const onEdit = ()=>{
    const x = parseFloat(xEl.value), y = parseFloat(yEl.value);
    if(!isFinite(x) || !isFinite(y)){ sync(); pushHint(`${label}：坐标必须是数字，已恢复上一个有效值`, 2600); return; }
    weaponAnchors[key] = [x, y];
    render();
  };
  xEl.addEventListener('change', onEdit);
  yEl.addEventListener('change', onEdit);
  _anchorSyncs.push(sync);
}
// 单值锚点（朝向）：显示与输入用角度，状态与导出用弧度；用户没动过的值原样保留（不因显示取整而漂移）。
function _bindAnchorNumber(onId, inputId, key, toDisplay, fromDisplay, defaultFn, label){
  const onEl = document.getElementById(onId), el = document.getElementById(inputId);
  if(!onEl || !el) return;
  const sync = ()=>{
    const v = weaponAnchors[key];
    onEl.checked = v !== null;
    el.disabled = v === null;
    el.value = v === null ? '' : toDisplay(v);
  };
  onEl.addEventListener('change', e=>{
    weaponAnchors[key] = e.target.checked ? defaultFn() : null;
    sync(); render();
    pushHint(e.target.checked ? `${label}：已启用，导出时写入` : `${label}：已关闭，导出时不写该字段`, 2400);
  });
  el.addEventListener('change', e=>{
    const v = fromDisplay(e.target.value);
    if(v === null){ sync(); pushHint(`${label}：必须是数字，已恢复上一个有效值`, 2600); return; }
    weaponAnchors[key] = v;
    render();
  });
  _anchorSyncs.push(sync);
}
const RAD2DEG = 180 / Math.PI;
function _degToRad(s){
  const d = parseFloat(s);
  return isFinite(d) ? d / RAD2DEG : null;
}
_bindAnchorPoint('waPrimaryOn', 'waPrimaryX', 'waPrimaryY', 'primaryMuzzle', _barrelTipLocal, '主炮炮口锚点');
_bindAnchorPoint('waSecMountOn', 'waSecMountX', 'waSecMountY', 'secondaryMount', () => [0, 0], '副武器安装点');
_bindAnchorNumber('waSecAngleOn', 'waSecAngle', 'secondaryAngle', v => +(v * RAD2DEG).toFixed(2), _degToRad, () => 0, '副武器朝向');
_bindAnchorPoint('waSecMuzzleOn', 'waSecMuzzleX', 'waSecMuzzleY', 'secondaryMuzzle', () => [0, 0], '副武器发射点');
{
  const tipBtn = document.getElementById('waPrimaryTipBtn');
  if(tipBtn) tipBtn.addEventListener('click', ()=>{
    weaponAnchors.primaryMuzzle = _barrelTipLocal();
    _syncWeaponAnchorUI(); render();
    pushHint('主炮炮口锚点 = 当前炮管尖端（炮塔局部坐标）', 2400);
  });
}
function _syncWeaponAnchorUI(){ _anchorSyncs.forEach(fn=>fn()); }

// ================= 武器锚点标记（§4.225，只读可视化） =================
// 主炮炮口锚点：炮塔局部帧，随炮塔角旋转；副武器部件：车体局部帧，朝向 = angle（缺省 0）。
function drawWeaponAnchorMarkers(turretAngle, hc){
  const a = weaponAnchors;
  ctx.save();
  ctx.font = '10px "JetBrains Mono", monospace';
  ctx.lineWidth = 2;
  if(a.primaryMuzzle && partVisible.turret){
    const p = turretToScreen(a.primaryMuzzle, turretAngle);
    ctx.strokeStyle = '#ff6bd6'; ctx.fillStyle = '#ff6bd6';
    ctx.beginPath(); ctx.arc(p.x, p.y, 6, 0, Math.PI*2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(p.x-10, p.y); ctx.lineTo(p.x+10, p.y);
    ctx.moveTo(p.x, p.y-10); ctx.lineTo(p.x, p.y+10); ctx.stroke();
    ctx.fillText('炮口锚点', p.x+10, p.y+16);
  }
  if(a.secondaryMount){
    const m = toScreen(hc, a.secondaryMount, 0);
    const ang = a.secondaryAngle !== null ? a.secondaryAngle : 0;
    ctx.strokeStyle = '#6bf0ff'; ctx.fillStyle = '#6bf0ff';
    ctx.strokeRect(m.x-5, m.y-5, 10, 10);
    ctx.fillText('副武器安装点', m.x+9, m.y-7);
    if(a.secondaryAngle !== null){
      // 朝向指示线：部件 +X 轴方向（16 模型单位）
      ctx.setLineDash([4,3]);
      ctx.beginPath(); ctx.moveTo(m.x, m.y);
      ctx.lineTo(m.x + Math.cos(ang)*16*viewScale, m.y + Math.sin(ang)*16*viewScale); ctx.stroke();
      ctx.setLineDash([]);
    }
    if(a.secondaryMuzzle){
      const r = rotate(a.secondaryMuzzle[0], a.secondaryMuzzle[1], ang);
      const q = toScreen(hc, [a.secondaryMount[0] + r.x, a.secondaryMount[1] + r.y], 0);
      ctx.beginPath(); ctx.arc(q.x, q.y, 5, 0, Math.PI*2); ctx.stroke();
      ctx.fillText('副武器发射点', q.x+9, q.y+14);
    }
  }
  ctx.restore();
}
function _bindAppearancePart(part, styleId, dxId, dyId, mirrorId){
  const app = _getAppearance();
  if(!app[part]) app[part] = { style:'', dx:0, dy:0, mirror:false };
  document.getElementById(styleId).addEventListener('change', e=>{
    app[part].style = e.target.value;
    render();
  });
  document.getElementById(dxId).addEventListener('input', e=>{
    app[part].dx = parseFloat(e.target.value) || 0;
    render();
  });
  document.getElementById(dyId).addEventListener('input', e=>{
    app[part].dy = parseFloat(e.target.value) || 0;
    render();
  });
  // #3（2026-10-15）：engineDeck 无镜像选项（mirrorId 可能不存在）
  const mirrorEl = mirrorId && document.getElementById(mirrorId);
  if(mirrorEl){
    mirrorEl.addEventListener('change', e=>{
      app[part].mirror = e.target.checked;
      render();
    });
  }
}
// #3（2026-10-15）：车长塔支持多个——列表 UI
function _getCupolaList(){
  const app = _getAppearance();
  if(!Array.isArray(app.cupola)) app.cupola = app.cupola ? [app.cupola] : [];
  return app.cupola;
}
function _renderCupolaList(){
  const list = document.getElementById('cupolaList');
  if(!list) return;
  const cupolas = _getCupolaList();
  list.innerHTML = '';
  cupolas.forEach((c, idx) => {
    const div = document.createElement('div');
    div.className = 'prop-row';
    div.style.cssText = 'border:1px solid var(--line); padding:6px; margin-bottom:4px;';
    // #Z1/E（2026-10-22 B6）：新增「缩放」输入（appearance.cupola[i].scale，缺省 1，范围 0.5~2.0）
    div.innerHTML = `
      <span class="lbl">车长塔 ${idx + 1}</span>
      <select data-idx="${idx}" class="cupola-style" style="width:110px;">
        <option value="">内置默认</option>
        <option value="standard" ${c.style === 'standard' ? 'selected' : ''}>标准 Standard</option>
        <option value="low" ${c.style === 'low' ? 'selected' : ''}>低轮廓 Low</option>
        <option value="panoramic" ${c.style === 'panoramic' ? 'selected' : ''}>全景 Panoramic</option>
        <option value="none" ${c.style === 'none' ? 'selected' : ''}>无 None</option>
      </select>
      <input type="number" data-idx="${idx}" class="cupola-dx" value="${c.dx || 0}" step="1" style="width:48px;" title="X">
      <input type="number" data-idx="${idx}" class="cupola-dy" value="${c.dy || 0}" step="1" style="width:48px;" title="Y">
      <input type="number" data-idx="${idx}" class="cupola-scale" value="${(c.scale || 1)}" min="0.5" max="2" step="0.05" style="width:48px;" title="缩放 0.5~2.0">
      <button data-idx="${idx}" class="cupola-del" style="font-size:11px;">删除</button>
    `;
    list.appendChild(div);
  });
  // 绑定事件
  list.querySelectorAll('.cupola-style').forEach(el => {
    el.addEventListener('change', e => {
      _getCupolaList()[+e.target.dataset.idx].style = e.target.value;
      render();
    });
  });
  list.querySelectorAll('.cupola-dx').forEach(el => {
    el.addEventListener('input', e => {
      _getCupolaList()[+e.target.dataset.idx].dx = parseFloat(e.target.value) || 0;
      render();
    });
  });
  list.querySelectorAll('.cupola-dy').forEach(el => {
    el.addEventListener('input', e => {
      _getCupolaList()[+e.target.dataset.idx].dy = parseFloat(e.target.value) || 0;
      render();
    });
  });
  // #Z1/E：缩放 —— change 时钳制到 [0.5, 2.0] 并回写输入框
  list.querySelectorAll('.cupola-scale').forEach(el => {
    el.addEventListener('change', e => {
      const idx = +e.target.dataset.idx;
      const v = clampCupolaScale(e.target.value);
      _getCupolaList()[idx].scale = v;
      e.target.value = v;
      render();
    });
  });
  list.querySelectorAll('.cupola-del').forEach(el => {
    el.addEventListener('click', e => {
      _getCupolaList().splice(+e.target.dataset.idx, 1);
      _renderCupolaList();
      render();
    });
  });
}
// #Z1/E：车长塔缩放钳制（缺省 1，范围 0.5~2.0）
function clampCupolaScale(v){
  const n = parseFloat(v);
  if(!isFinite(n)) return 1;
  return Math.max(0.5, Math.min(2, Math.round(n * 100) / 100));
}
document.getElementById('addCupolaBtn').addEventListener('click', () => {
  _getCupolaList().push({ style: 'standard', dx: 0, dy: 0, mirror: false, scale: 1 });
  _renderCupolaList();
  render();
});
// 初始化时渲染列表
_renderCupolaList();
_bindAppearancePart('engineDeck', 'engineDeckStyle', 'engineDeckDx', 'engineDeckDy', 'engineDeckMirror');

// ================= 整车精灵 Sprite（对齐控件） =================
function defaultSprite(){
  return {
    enabled: false,
    track:  { img:'assets/tanks/track-links.png', scale:0, dx:0, dy:0 },
    hull:   { img:'', scale:0, dx:0, dy:0, rot:0 },
    turret: { img:'', scale:0, dx:0, dy:0, rot:0, pivot:[0,0] },
    barrel: { mountDx:0, mountDy:0, embed:2, scaleMult:1, gap:3.7,
              imgStandard:'assets/tanks/barrels/barrel-standard.png',
              imgAutocannon:'assets/tanks/barrels/barrel-autocannon.png',
              imgRailgun:'assets/tanks/barrels/barrel-railgun.png' }
  };
}
// #L3：normalizeSprite* 必须**保留未知键**。此前只回填固定键并在 buildExport 只写固定键，
// 导致设计器「读取→保存」把 tanks/*.json 里的额外字段（imgHummel/imgPanzerIV/lenPxPanzerIV、
// hull.pivot、track.rot）永久删除。现在先浅拷贝原始对象，再覆盖已知键。
function normalizeSpritePart(p){
  p = p || {};
  const out = Object.assign({}, p);
  out.img = p.img || '';
  out.scale = +p.scale || 0;
  out.dx = +p.dx || 0;
  out.dy = +p.dy || 0;
  out.rot = +p.rot || 0;
  if(p.pivot) out.pivot = [+p.pivot[0] || 0, +p.pivot[1] || 0];
  return out;
}
function normalizeSpriteBarrel(p){
  p = p || {};
  const out = Object.assign({}, p);
  out.mountDx = +p.mountDx || 0;
  out.mountDy = +p.mountDy || 0;
  out.embed = (p.embed !== undefined && p.embed !== null && p.embed !== '') ? +p.embed : 2;
  out.scaleMult = +p.scaleMult || 1;
  out.gap = +p.gap || 3.7;
  out.imgStandard = p.imgStandard || 'assets/tanks/barrels/barrel-standard.png';
  out.imgAutocannon = p.imgAutocannon || 'assets/tanks/barrels/barrel-autocannon.png';
  out.imgRailgun = p.imgRailgun || 'assets/tanks/barrels/barrel-railgun.png';
  return out;
}
function normalizeSprite(data){
  data = data || {};
  const sp = defaultSprite();
  sp.enabled = !!data.enabled;
  sp.track = Object.assign(sp.track, normalizeSpritePart(data.track));
  if(!sp.track.img) sp.track.img = 'assets/tanks/track-links.png';
  sp.hull = Object.assign(sp.hull, normalizeSpritePart(data.hull));
  sp.turret = Object.assign(sp.turret, normalizeSpritePart(data.turret));
  sp.barrel = Object.assign(sp.barrel, normalizeSpriteBarrel(data.barrel));
  return sp;
}
function syncSpriteInputs(){
  const sp = state.sprite;
  document.getElementById('sp-enabled').checked = !!sp.enabled;
  document.getElementById('sp-preview').checked = !!state.spritePreview;
  document.getElementById('sp-track-img').textContent = sp.track.img || '—';
  document.getElementById('sp-track-scale').value = sp.track.scale || 0;
  document.getElementById('sp-track-dx').value = sp.track.dx || 0;
  document.getElementById('sp-track-dy').value = sp.track.dy || 0;
  document.getElementById('sp-hull-img').textContent = sp.hull.img || '—';
  document.getElementById('sp-hull-scale').value = sp.hull.scale || 0;
  document.getElementById('sp-hull-dx').value = sp.hull.dx || 0;
  document.getElementById('sp-hull-dy').value = sp.hull.dy || 0;
  document.getElementById('sp-hull-rot').value = sp.hull.rot || 0;
  document.getElementById('sp-turret-img').textContent = sp.turret.img || '—';
  document.getElementById('sp-turret-scale').value = sp.turret.scale || 0;
  document.getElementById('sp-turret-dx').value = sp.turret.dx || 0;
  document.getElementById('sp-turret-dy').value = sp.turret.dy || 0;
  document.getElementById('sp-turret-rot').value = sp.turret.rot || 0;
  document.getElementById('sp-turret-pivotx').value = (sp.turret.pivot && sp.turret.pivot[0]) || 0;
  document.getElementById('sp-turret-pivoty').value = (sp.turret.pivot && sp.turret.pivot[1]) || 0;
  document.getElementById('sp-barrel-mountdx').value = sp.barrel.mountDx || 0;
  document.getElementById('sp-barrel-mountdy').value = sp.barrel.mountDy || 0;
  document.getElementById('sp-barrel-embed').value = sp.barrel.embed;
  document.getElementById('sp-barrel-scalemult').value = sp.barrel.scaleMult || 1;
  document.getElementById('sp-barrel-gap').value = sp.barrel.gap || 3.7;
  document.getElementById('sp-barrel-imgstd').textContent = sp.barrel.imgStandard || '—';
  document.getElementById('sp-barrel-imgveh').textContent = sp.barrel.imgVehicle || '—';
  document.getElementById('sp-barrel-imgac').textContent = sp.barrel.imgAutocannon || '—';
  document.getElementById('sp-barrel-imgrg').textContent = sp.barrel.imgRailgun || '—';
  document.getElementById('sp-barrel-imgstd-in').value = sp.barrel.imgStandard || '';
  document.getElementById('sp-barrel-imgveh-in').value = sp.barrel.imgVehicle || '';
  document.getElementById('sp-barrel-imgac-in').value = sp.barrel.imgAutocannon || '';
  document.getElementById('sp-barrel-imgrg-in').value = sp.barrel.imgRailgun || '';
}
function spriteAutoAlign(){
  // 按车体/炮塔多边形包围盒长度重算缩放，清零位移与旋转（轴心保留）；
  // 履带缩放默认 = 履带宽/图片高；炮管安装点 = 炮塔前缘 + 嵌入深度（axis 归零帧）。
  const sp = state.sprite;
  for(const [part, poly] of [['hull', state.hull], ['turret', state.turret]]){
    const v = buildFullVerts(poly.half);
    if(v.length < 3 || !sp[part].img) continue;
    const img = spriteImage(sp[part].img);
    if(!img || !img.naturalWidth) continue;
    let minX=Infinity, maxX=-Infinity;
    for(const p of v){ minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); }
    sp[part].scale = +(((maxX - minX) / img.naturalWidth).toFixed(5));
    sp[part].dx = 0; sp[part].dy = 0; sp[part].rot = 0;
  }
  // 履带：图片高度对应履带宽
  {
    const img = spriteImage(sp.track.img);
    if(img && img.naturalHeight) sp.track.scale = +(((state.trackWidth || 8) / img.naturalHeight).toFixed(5));
    sp.track.dx = 0; sp.track.dy = 0;
  }
  // 炮管：安装点 = 炮塔前缘（与运行时 turretFrontDist/gunRoot 同源，口径见
  // js/tank_geometry.js frontDistFromVerts）。#L2：此前用**未减 axis** 的原始顶点 maxX×0.8，
  // 而运行时的「炮塔前缘」定义在 **axis 归零后**的局部帧上——两者不同源会让贴图炮管
  // 相对 gunRoot/gunTip（弹道起点与炮口火焰所在）系统性偏后 1.9~8.0 单位。
  // 这里把设计器作者帧换算到运行时帧（x - axis.dx）后再取前缘；embed 由用户在面板上给。
  {
    const v = buildFullVerts(state.turret.half);
    if(v.length >= 2){
      const ax = (state.turret.axis && state.turret.axis.dx) || 0;
      const runtimeVerts = v.map(p => [p[0] - ax, p[1]]);
      const front = (typeof frontDistFromVerts === 'function')
        ? frontDistFromVerts(runtimeVerts, 0)
        : runtimeVerts.reduce((m, p) => Math.max(m, p[0]), -Infinity);
      const embed = +state.sprite.barrel.embed || 0;
      sp.barrel.mountDx = +(front + embed).toFixed(2);
      sp.barrel.mountDy = 0;
    }
  }
  syncSpriteInputs();
  render();
  pushHint('已按多边形包围盒重算精灵缩放（位移/旋转清零，轴心保留）；履带/炮管已给初值（炮管安装点 = 炮塔前缘 + 嵌入深度）');
}
document.getElementById('sp-enabled').addEventListener('change', e=>{
  state.sprite.enabled = e.target.checked; render();
});
document.getElementById('sp-preview').addEventListener('change', e=>{
  state.spritePreview = e.target.checked;
  preloadSpriteImages(); // #M2：勾选瞬间预热（此刻才开始加载也不至于空白一帧）
  render();
});
for(const [id, part, key] of [
  ['sp-track-scale','track','scale'], ['sp-track-dx','track','dx'], ['sp-track-dy','track','dy'],
  ['sp-hull-scale','hull','scale'], ['sp-hull-dx','hull','dx'], ['sp-hull-dy','hull','dy'], ['sp-hull-rot','hull','rot'],
  ['sp-turret-scale','turret','scale'], ['sp-turret-dx','turret','dx'], ['sp-turret-dy','turret','dy'], ['sp-turret-rot','turret','rot'],
  ['sp-turret-pivotx','turret','pivotx'], ['sp-turret-pivoty','turret','pivoty'],
  ['sp-barrel-mountdx','barrel','mountDx'], ['sp-barrel-mountdy','barrel','mountDy'],
  ['sp-barrel-embed','barrel','embed'], ['sp-barrel-scalemult','barrel','scaleMult'], ['sp-barrel-gap','barrel','gap']
]){
  document.getElementById(id).addEventListener('change', e=>{
    const v = parseFloat(e.target.value) || 0;
    if(key === 'pivotx') state.sprite[part].pivot[0] = v;
    else if(key === 'pivoty') state.sprite[part].pivot[1] = v;
    else state.sprite[part][key] = v;
    render();
  });
}
document.getElementById('sp-autoalign').addEventListener('click', spriteAutoAlign);
// #M2：炮管贴图路径输入（含本车专用 imgVehicle）。路径变更后必须做两件事：
// ① 预热 spriteImage 缓存（首次请求才会创建 Image，否则下一帧渲染时图片未就绪 → 空白一帧）；
// ② 给 Image 挂 onload 触发一次重绘——设计器 render() 只在交互时被调用，没有逐帧循环，
//    图片异步解码完成后若无人叫醒 render，贴图永远停留在「未加载」状态（用户实测反馈）。
for(const [id, key] of [
  ['sp-barrel-imgstd-in','imgStandard'], ['sp-barrel-imgveh-in','imgVehicle'],
  ['sp-barrel-imgac-in','imgAutocannon'], ['sp-barrel-imgrg-in','imgRailgun']
]){
  document.getElementById(id).addEventListener('change', e=>{
    state.sprite.barrel[key] = e.target.value.trim();
    preloadSpriteImages();
    syncSpriteInputs();
    render();
  });
}
// 预热全部精灵图片缓存并挂载 onload 重绘（幂等：已缓存的图片不会重复创建）。
function preloadSpriteImages(){
  const sp = state.sprite;
  const paths = [sp.hull && sp.hull.img, sp.turret && sp.turret.img, sp.track && sp.track.img,
                 sp.barrel.imgVehicle, sp.barrel.imgStandard, sp.barrel.imgAutocannon, sp.barrel.imgRailgun];
  for(const p of paths){
    if(!p) continue;
    const img = spriteImage(p);
    if(img && !img.complete && !img._onloadHooked){
      img._onloadHooked = true;
      img.addEventListener('load', render, { once:true });
      img.addEventListener('error', ()=>{ pushHint('精灵贴图加载失败: ' + p, 3000); }, { once:true });
    }
  }
}
document.getElementById('barrelMuzzle').addEventListener('change', ()=>{
   state.barrel.muzzle = document.getElementById('barrelMuzzle').value;
   render();
});

// ================= regular polygon turret preset =================
document.getElementById('turretPresetApplyBtn').addEventListener('click', ()=>{
  const n = Math.max(3, Math.min(8, parseInt(document.getElementById('turretPresetN').value,10)||6));
  const R = parseFloat(document.getElementById('turretPresetR').value)||20;
  const flat = document.getElementById('turretPresetFlat').value === 'flat';
  state.turret = turretRegularPreset(n, R, flat);
  clearSelection();
  syncArmorInputsFromState();
  render(); renderEdgeLists();
  pushHint(`炮塔已替换为正${n}边形（外接圆半径 ${R}，${flat?'齐边朝前':'尖角朝前'}）`);
});

// ================= mantlet preset =================
function applyMantletPreset(key){
  const p = MANTLE_PRESETS[key];
  if(!p) return;
  state.barrel.mantlet = { style:p.style, pos:p.pos, width:p.width };
  document.getElementById('mantletPos').value = p.pos;
  document.getElementById('mantletWid').value = p.width;
  render();
}
document.getElementById('mantletPreset').addEventListener('change', ()=>{
  applyMantletPreset(document.getElementById('mantletPreset').value);
});
document.getElementById('mantletPos').addEventListener('input', ()=>{
  state.barrel.mantlet = Object.assign({style:'none',pos:0,width:40}, state.barrel.mantlet, { pos: parseFloat(document.getElementById('mantletPos').value)||0 });
  render();
});
document.getElementById('mantletWid').addEventListener('input', ()=>{
  state.barrel.mantlet = Object.assign({style:'none',pos:0,width:40}, state.barrel.mantlet, { width: parseFloat(document.getElementById('mantletWid').value)||40 });
  render();
});

// ================= base params =================
function syncBaseFromInputs(){
  const prevId = state.id;
  state.id = document.getElementById('t-id').value;
  // 顶部下拉同步：名称框改名时，让下拉跟随（未保存项由 populate 补带后缀的选项）
  if(prevId !== state.id) populateTankListSelect(tankListCache || {});
  state.traverseLimit = parseFloat(document.getElementById('t-traverse').value)||180;
  // P-49 参数极限：编辑即钳制到 [min,max] 并提示（钳制策略说明见文件底部区块注释）
  state.maxSpeed = clampParamInput('t-maxSpeed','maxSpeed','最大速度')||0;
  state.turnRate = clampParamInput('t-turnRate','turnRate','车体转速')||0;
  state.turretTurnRate = clampParamInput('t-turretTurnRate','turretTurnRate','炮塔转速')||0;
  state.hp = clampParamInput('t-hp','maxHp','满血 HP')||100;
  state.penetration = clampParamInput('t-penetration','penetration','穿深')||0;
  state.damage = clampParamInput('t-damage','damage','单发伤害')||0;
  state.reload = clampParamInput('t-reload','reload','装填')||0;
  state.shellSpeed = clampParamInput('t-shellSpeed','shellSpeed','弹速')||1200;
  state.weight = parseFloat(document.getElementById('t-weight').value)||300;
  state.enginePower = clampParamInput('t-enginePower','enginePower','马力')||900;
  state.heightClass = document.getElementById('t-heightClass').value || 'medium';
  state.spreadMult = clampParamInput('t-spreadMult','spreadMult','三扩系数')||1;
  state.aimSpeed = parseFloat(document.getElementById('t-aimSpeed').value)||0.15;
  render();
}
['t-id','t-traverse','t-maxSpeed','t-turnRate','t-turretTurnRate',
 't-hp','t-penetration','t-damage','t-reload','t-shellSpeed','t-weight','t-enginePower','t-heightClass',
 't-spreadMult','t-aimSpeed'].forEach(id=>{
  document.getElementById(id).addEventListener('input', syncBaseFromInputs);
  document.getElementById(id).addEventListener('change', syncBaseFromInputs);
});

// ================= 需求 12 新设计能力：炮塔类型 / 主炮模式 / 炮管数量 =================
// 三者都遵守「只在非缺省时写键」：缺省（旋转炮塔 / 直射 / 单管）导出里不出现
// hasTurret / weapons / barrel.count / barrel.gap，保证现有 6 个坦克 JSON round-trip 不被污染。
function isFixedTurret(){ return turretType === 'fixed'; }
// 切到固定战斗室时暂存原 pivot / 射界，切回旋转炮塔时还原——避免「切一下再切回」永久丢失编辑值
let pivotBeforeFixed = null;
let traverseBeforeFixed = null;

// 固定战斗室联动：射界强制 180、炮塔 pivot 强制 (0,0)、预览角度恒 0。
// D5（禁用态替代隐藏）：射界输入与座圈 X 输入改为 disabled + title，让用户看得见但改不动。
function applyTurretTypeUI(){
  const sel = document.getElementById('turretType');
  if(sel) sel.value = turretType;
  const fixed = isFixedTurret();
  const tr = document.getElementById('t-traverse');   // 射界输入（HTML id 为 t-traverse）
  if(tr){
    tr.disabled = fixed;
    tr.title = fixed ? '固定战斗室：射界强制 180°（战斗室不随鼠标转向，炮管固定在车体朝向）'
                     : '180° = 炮塔可 360° 全向旋转；低于 180° 时只能在车体中线左右 ±射界 内转动';
  }
  ['t-pivotDx','t-pivotDy'].forEach(id=>{
    const el = document.getElementById(id);
    if(!el) return;
    el.disabled = fixed;
    el.title = fixed ? '固定战斗室：炮塔 pivot 强制 (0,0)' : '';
  });
  if(fixed){
    state.traverseLimit = 180;
    state.turret.pivot = { dx: 0, dy: 0 };
    previewAngle = 0;
  }
  if(tr) tr.value = state.traverseLimit;
  syncRingInputs();
}
function setTurretType(v){
  const next = (v === 'fixed') ? 'fixed' : 'rotating';
  if(next === 'fixed' && turretType !== 'fixed'){
    pivotBeforeFixed = { dx: state.turret.pivot.dx || 0, dy: 0 };
    traverseBeforeFixed = state.traverseLimit;
  }
  if(next === 'rotating' && turretType === 'fixed'){
    // 还原切到固定战斗室前的座圈偏移与射界（强制值只在固定态生效，不应污染旋转态）
    const back = pivotBeforeFixed || { dx: 8, dy: 0 };
    state.turret.pivot = { dx: back.dx, dy: 0 };
    state.traverseLimit = (traverseBeforeFixed === null || traverseBeforeFixed === undefined) ? 180 : traverseBeforeFixed;
    pivotBeforeFixed = null;
    traverseBeforeFixed = null;
  }
  turretType = next;
  applyTurretTypeUI();
  render();
}
{
  const sel = document.getElementById('turretType');
  if(sel) sel.addEventListener('change', e=>{
    setTurretType(e.target.value);
    pushHint(turretType === 'fixed'
      ? '固定战斗室：已强制射界 180、pivot (0,0)；战斗室不随鼠标转向，炮管固定在车体朝向'
      : '旋转炮塔：射界/座圈恢复可编辑（导出不含 hasTurret）', 2600);
  });
}

// ================= 序 8 ⑤（§4.232）：武器选型与参数赋值面板 =================
// 状态只有 weaponConfig（{ primary:{type,stats,extra}, secondary:{type,stats,extra} }）；
// 参数行由 weaponParamRows 按 WEAPON_DEFAULTS 键集生成、编辑走 weaponStatApply、导出走
// weaponsForExport（三个纯函数都在 js/tank_weapons.js）—— 本页不拼契约键名、不写死参数表。
// 旧「主炮模式」下拉（直射 / 曲射）并入此处：曲射 = 主武器类型 howitzer。
const WEAPON_TYPE_LABELS = {
  standard: '标准主炮', autocannon: '速射机炮', double_barrel: '双联火炮', railgun: '电磁轨道炮',
  clip: '弹夹炮', howitzer: '榴弹炮（曲射）', none: '无',
  rws: '自动机枪塔', agl: '自动榴弹枪塔', sam: '自动导弹塔',
  missile: '反坦克导弹（锁定式）', missile_wire: '反坦克导弹（线导式）', rocket: '火箭巢'
};
function _weaponTypeLabel(t){ return WEAPON_TYPE_LABELS[t] || `${t}（表外·保留）`; }
function _weaponSelectId(category){ return category === 'primary' ? 'weaponPrimaryType' : 'weaponSecondaryType'; }
function _weaponStatsHostId(category){ return category === 'primary' ? 'weaponPrimaryStats' : 'weaponSecondaryStats'; }

function _syncWeaponTypeSelect(category){
  const sel = document.getElementById(_weaponSelectId(category));
  if(!sel) return;
  const cur = weaponConfig[category].type;
  const base = (category === 'primary') ? designerPrimaryTypes() : designerSecondaryTypes();
  const list = base.includes(cur) ? base.slice() : base.concat([cur]);   // 表外 / 池外旧键：作为保留项出现
  sel.innerHTML = '';
  list.forEach(t=>{
    const o = document.createElement('option');
    o.value = t; o.textContent = _weaponTypeLabel(t);
    sel.appendChild(o);
  });
  sel.value = cur;
}

function _renderWeaponStats(category){
  const host = document.getElementById(_weaponStatsHostId(category));
  if(!host) return;
  host.innerHTML = '';
  const slot = weaponConfig[category];
  const def = getWeaponDefaults(category, slot.type) || {};
  const rows = weaponParamRows(category, slot.type, slot.stats);
  rows.forEach(r=>{
    const row = document.createElement('div'); row.className = 'prop-row';
    const lbl = document.createElement('span'); lbl.className = 'lbl'; lbl.textContent = r.key; lbl.title = `缺省 ${def[r.key]}`;
    row.appendChild(lbl);
    const input = document.createElement('input');
    if(r.kind === 'boolean'){
      input.type = 'checkbox'; input.checked = !!r.value; input.style.width = '16px';
      input.addEventListener('change', ()=>{ slot.stats = weaponStatApply(category, slot.type, slot.stats, r.key, input.checked); _renderWeaponStats(category); });
    } else {
      input.type = 'number'; input.step = 'any'; input.value = String(r.value);
      input.addEventListener('change', ()=>{ slot.stats = weaponStatApply(category, slot.type, slot.stats, r.key, input.value); _renderWeaponStats(category); });
    }
    row.appendChild(input);
    const hint = document.createElement('span'); hint.className = 'mono';
    hint.style.cssText = 'font-size:9px; color:var(--text-dim); margin-left:6px;';
    hint.textContent = r.isDefault ? `缺省 ${def[r.key]}` : `覆盖（缺省 ${def[r.key]}）`;
    row.appendChild(hint);
    host.appendChild(row);
  });
  const readOnly = Object.keys(def).filter(k => typeof def[k] !== 'number' && typeof def[k] !== 'boolean');
  const extraKeys = Object.keys(slot.stats).filter(k => !Object.prototype.hasOwnProperty.call(def, k));
  const notes = [];
  if(readOnly.length) notes.push(`只读键：${readOnly.join(' / ')}`);
  if(extraKeys.length) notes.push(`表外覆盖键（原样保留）：${extraKeys.join(' / ')}`);
  if(notes.length){
    const n = document.createElement('div'); n.className = 'hint-text';
    n.style.cssText = 'font-size:var(--fs-xs); color:var(--text-dim);'; n.textContent = notes.join('；');
    host.appendChild(n);
  }
}

function _syncWeaponPanelUI(){
  _syncWeaponTypeSelect('primary'); _syncWeaponTypeSelect('secondary');
  _renderWeaponStats('primary'); _renderWeaponStats('secondary');
}

['primary','secondary'].forEach(category=>{
  const sel = document.getElementById(_weaponSelectId(category));
  if(!sel) return;
  sel.addEventListener('change', e=>{
    weaponConfig[category] = { type: e.target.value, stats: {}, extra: weaponConfig[category].extra };
    _syncWeaponPanelUI();
    pushHint(`${category === 'primary' ? '主' : '副'}武器切到 ${_weaponTypeLabel(e.target.value)}：参数恢复该型缺省`, 2600);
  });
});

// 炮管数量 / 双管间距
function updateBarrelCountUI(){
  const sel = document.getElementById('barrelCount');
  if(sel) sel.value = String(barrelCount);
  const row = document.getElementById('barrelGapRow');
  if(row) row.style.display = (barrelCount === 2) ? '' : 'none';
  const gapEl = document.getElementById('barrelGap');
  if(gapEl) gapEl.value = barrelGap;
}
function setBarrelCount(v){
  barrelCount = (Number(v) === 2) ? 2 : 1;
  updateBarrelCountUI();
  render();
}
{
  const sel = document.getElementById('barrelCount');
  if(sel) sel.addEventListener('change', e=>{
    setBarrelCount(e.target.value);
    pushHint(barrelCount === 2 ? '双管炮：导出 barrel.count=2 + barrel.gap（间距 px）' : '单管炮：不写 barrel.count/gap', 2200);
  });
  const gapEl = document.getElementById('barrelGap');
  if(gapEl) gapEl.addEventListener('change', e=>{
    const v = parseFloat(e.target.value);
    barrelGap = isFinite(v) ? Math.max(0, Math.min(40, v)) : 3.7;
    e.target.value = barrelGap;
    render();
  });
}
updateBarrelCountUI();
applyTurretTypeUI();

// ================= edge list panel (only the editable half + seams — mirrored edges are implicit) =================
// 当前选中装甲段 → 面板读数 + 对应 mm 输入框高亮（Change: 装甲编辑面板高亮正在编辑的段）
function selectedEdgeFace(){
  if(!selectedEdge || !state[selectedEdge.poly]) return null;
  const poly = state[selectedEdge.poly];
  if(selectedEdge.seam){
    return {
      face: selectedEdge.seam==='front' ? poly.frontSeamFace : poly.rearSeamFace,
      label: selectedEdge.seam==='front' ? '前接缝' : '后接缝'
    };
  }
  if(selectedEdge.index >= poly.half.length-1) return null;
  return { face: getFace(poly.halfFaces, selectedEdge.index), label:`边 v${selectedEdge.index}→v${selectedEdge.index+1}` };
}
function updateArmorSelReadout(){
  const readouts = document.querySelectorAll('.armor-sel-readout');
  document.querySelectorAll('.armor-active').forEach(i=>i.classList.remove('armor-active'));
  if(!selectedEdge || !selectedEdgeFace()){
    readouts.forEach(el=>{ el.innerHTML = '未选择 — 点击画布边线或下方列表选择'; });
    return;
  }
  const poly = state[selectedEdge.poly];
  const sf = selectedEdgeFace();
  const mm = (poly.armor && poly.armor[sf.face] !== undefined) ? poly.armor[sf.face] : '-';
  const key = selectedEdge.poly;
  const html = `${key==='hull'?'车体':'炮塔'} · ${sf.label} · <b style="color:${FACE_COLOR[sf.face]}">${sf.face}</b> ${mm}mm`;
  readouts.forEach(el=>{ el.innerHTML = html; });
  const inp = document.getElementById(`a-${key==='hull'?'hull':'turret'}-${sf.face}`);
  if(inp) inp.classList.add('armor-active');
}
function renderEdgeLists(){
  renderEdgeListFor('hull', document.getElementById('hullEdgeList'));
  renderEdgeListFor('turret', document.getElementById('turretEdgeList'));
  updateArmorSelReadout();
}
function renderEdgeListFor(key, container){
  const poly = state[key];
  container.innerHTML = '';
  const n = poly.half.length;
  if(n<2){ container.innerHTML = '<div class="ename">（顶点不足，无边）</div>'; return; }

  const addRow = (label, faceVal, onChange, isSeam, edgeRef)=>{
    const row = document.createElement('div');
    row.className = 'edge-row' + (isSeam?' seam':'');
    const isActive = selectedEdge && selectedEdge.poly===key &&
      ((selectedEdge.seam && edgeRef.seam===selectedEdge.seam) || (selectedEdge.index!==undefined && edgeRef.index===selectedEdge.index));
    if(isActive) row.classList.add('active');
    const left = document.createElement('span');
    const dot = document.createElement('span');
    dot.className = 'face-dot'; dot.style.background = FACE_COLOR[faceVal] || '#5a5f4a';
    const lab = document.createElement('span'); lab.className='ename'; lab.textContent = label;
    left.appendChild(dot); left.appendChild(lab);
    const armorVal = document.createElement('span');
    armorVal.className = 'armor-val';
    const mm = (poly.armor && poly.armor[faceVal]) ? poly.armor[faceVal] : '';
    armorVal.textContent = mm ? mm+'mm' : '';
    const sel = document.createElement('select');
    ['front','side','rear'].forEach(f=>{
      const opt=document.createElement('option'); opt.value=f; opt.textContent=f;
      if(faceVal===f) opt.selected=true;
      sel.appendChild(opt);
    });
    sel.addEventListener('change', ()=>{ onChange(sel.value); render(); renderEdgeLists(); });
    row.appendChild(left); row.appendChild(armorVal); row.appendChild(sel);
    row.addEventListener('click', e=>{
      if(e.target === sel) return; // let the dropdown take the click
      selectedEdge = { poly:key, index:edgeRef.index, seam:edgeRef.seam };
      clearSelection();
      render(); renderEdgeLists();
    });
    container.appendChild(row);
  };

  // 面板顺序：前接缝 → 内部边（链序）→ 后接缝（按坦克朝向「前→后」排列，仅显示顺序）
  if(!onCenterline(poly.half[0])){
    addRow('接缝(前) front seam', poly.frontSeamFace, v=>{ poly.frontSeamFace=v; }, true, { seam:'front' });
  }
  for(let i=0;i<n-1;i++){
    addRow(`边 v${i}→v${i+1}`, getFace(poly.halfFaces,i), v=>setFace(poly.halfFaces,i,v), false, { index:i });
  }
  if(!onCenterline(poly.half[n-1])){
    addRow('接缝(后) rear seam', poly.rearSeamFace, v=>{ poly.rearSeamFace=v; }, true, { seam:'rear' });
  }
  // per-class summary: how many primary edges are in front/side/rear (mirrored side copies them)
  const counts = { front:0, side:0, rear:0 };
  for(let i=0;i<n-1;i++) counts[getFace(poly.halfFaces,i)]++;
  if(!onCenterline(poly.half[n-1])) counts[poly.rearSeamFace]++;
  if(!onCenterline(poly.half[0])) counts[poly.frontSeamFace]++;
  const note = document.createElement('div');
  note.className='ename'; note.style.marginTop='2px';
  note.innerHTML = `合计：<span style="color:var(--front)">前 ${counts.front}</span> · <span style="color:var(--side)">侧 ${counts.side}</span> · <span style="color:var(--rear)">后 ${counts.rear}</span><span style="opacity:.6">（镜像侧自动沿用）</span>`;
  container.appendChild(note);
}

// ================= barrel rendering =================
// 炮塔装甲多边形与对称轴 y=0 的前缘交点（最大 x 坐标），炮管根部、炮盾、护套、制退器均绑定在此点
function turretFrontX(){
  const full = buildFullVerts(state.turret.half);
  if(full.length < 2) return 0;
  let maxInterX = -Infinity;
  const n = full.length;
  for(let i=0; i<n; i++){
    const p1 = full[i], p2 = full[(i+1)%n];
    if((p1[1] <= 0 && p2[1] >= 0) || (p1[1] >= 0 && p2[1] <= 0)){
      if(Math.abs(p1[1] - p2[1]) < 1e-6){
        maxInterX = Math.max(maxInterX, p1[0], p2[0]);
      } else {
        const tVal = (0 - p1[1]) / (p2[1] - p1[1]);
        const ix = p1[0] + tVal * (p2[0] - p1[0]);
        maxInterX = Math.max(maxInterX, ix);
      }
    }
  }
  if(maxInterX === -Infinity){
    for(const p of full) maxInterX = Math.max(maxInterX, p[0]);
  }
  return maxInterX;
}
function turretBBox(){
   const full = buildFullVerts(state.turret.half);
   let minX=0, maxX=0;
   for(const [vx] of full){
      if(vx < minX) minX = vx;
      if(vx > maxX) maxX = vx;
   }
   return { minX, maxX, turLen: Math.max(1, maxX - minX) };
}
function drawDesignerBarrel(angle, scale){
   const b = state.barrel;
   const { turLen } = turretBBox();
   const frontX = turretFrontX();
   const turWid = 36; // approx turret width
   // barrel length is a % of turret length, measured FROM the front intersection of the turret armor with y=0
   const barrelLen = turLen * (b.len/100);
   const barrelWid = Math.max(3, turWid * (b.width/100) * 0.5);

   // 炮管根部完全绑定在炮塔前缘装甲与 y=0 对称轴的交点 (frontX, 0)
   const base = turretToScreen([frontX, 0], angle);
   const baseX = base.x, baseY = base.y;
   const cos = Math.cos(angle), sin = Math.sin(angle);
   const endX = baseX + cos*barrelLen*scale;
   const endY = baseY + sin*barrelLen*scale;
   const U = barrelLen*scale; // barrel screen length in px

   // box along the barrel axis: from off0..off1 px from the root, halfH = half thickness (px)
   const box = (off0, off1, halfH, fill, stroke)=>{
     const ax = baseX + cos*off0, ay = baseY + sin*off0;
     const bx = baseX + cos*off1, by = baseY + sin*off1;
     const L = Math.max(1, Math.hypot(bx-ax, by-ay));
     ctx.save();
     ctx.translate(ax, ay);
     ctx.rotate(angle);
     ctx.fillStyle = fill; ctx.lineWidth = 1;
     ctx.fillRect(0, -halfH, L, halfH*2);
     if(stroke){ ctx.strokeStyle = stroke; ctx.strokeRect(0, -halfH, L, halfH*2); }
     ctx.restore();
   };

   // main barrel tube
   ctx.strokeStyle = '#8a8a7a'; ctx.lineWidth = barrelWid*scale;
   ctx.lineCap = 'butt';
   ctx.beginPath(); ctx.moveTo(baseX, baseY); ctx.lineTo(endX, endY); ctx.stroke();
   // barrel highlight
   ctx.strokeStyle = '#b5b5a5'; ctx.lineWidth = Math.max(1, barrelWid*scale*0.4);
   ctx.beginPath(); ctx.moveTo(baseX, baseY); ctx.lineTo(endX, endY); ctx.stroke();

   // 炮盾 mantlet（纯视觉，样式 none/single/double/collar/box/winged/wedge）：
   // 位于炮管根部（可沿炮管前后偏移 pos/%），宽度按炮塔全宽百分比计算
   const mt = b.mantlet || { style:'none', pos:0, width:40 };
   if(mt.style && mt.style !== 'none'){
      const mPos = (mt.pos||0)/100 * U;
      const mW = Math.max(barrelWid*scale*1.2, turWid*Math.max(0, mt.width||40)/100*0.5*scale);
      const mdx = baseX + cos*mPos, mdy = baseY + sin*mPos;
      const d = mW*0.6;
      ctx.save(); ctx.translate(mdx, mdy); ctx.rotate(angle);
      ctx.lineWidth = 1;
      if(mt.style === 'single'){
         ctx.fillStyle = '#4a4a40'; ctx.strokeStyle = '#b5b5a5';
         ctx.fillRect(-d/2, -mW, d, mW*2); ctx.strokeRect(-d/2, -mW, d, mW*2);
      } else if(mt.style === 'double'){
         ctx.fillStyle = '#4a4a40'; ctx.strokeStyle = '#b5b5a5';
         ctx.fillRect(-d*0.6, -mW*0.85, d*0.55, mW*1.7); ctx.strokeRect(-d*0.6, -mW*0.85, d*0.55, mW*1.7);
         ctx.fillStyle = '#5c5c50';
         ctx.fillRect(d*0.1, -mW*0.58, d*0.5, mW*1.16); ctx.strokeRect(d*0.1, -mW*0.58, d*0.5, mW*1.16);
      } else if(mt.style === 'collar'){
         ctx.fillStyle = '#5a5a4a'; ctx.strokeStyle = '#b5b5a5';
         ctx.fillRect(-d*0.3, -mW, d*0.6, mW*2); ctx.strokeRect(-d*0.3, -mW, d*0.6, mW*2);
         ctx.fillStyle = '#23231c';
         ctx.fillRect(-d*0.05, -mW*0.72, d*0.1, mW*1.44);
      } else if(mt.style === 'box'){
         ctx.fillStyle = '#4a4a40'; ctx.strokeStyle = '#b5b5a5';
         ctx.fillRect(-d*0.9, -mW, d*1.8, mW*2); ctx.strokeRect(-d*0.9, -mW, d*1.8, mW*2);
         ctx.fillStyle = '#5c5c50';
         ctx.fillRect(d*0.55, -mW*0.9, d*0.2, mW*1.8);
      } else if(mt.style === 'winged'){
         ctx.fillStyle = '#4a4a40'; ctx.strokeStyle = '#b5b5a5';
         ctx.fillRect(-d*0.5, -mW*0.42, d, mW*0.84); ctx.strokeRect(-d*0.5, -mW*0.42, d, mW*0.84);
         ctx.fillRect(-d*0.5, -mW*1.1, d*0.55, mW*0.62); ctx.strokeRect(-d*0.5, -mW*1.1, d*0.55, mW*0.62);
         ctx.fillRect(-d*0.5, mW*0.48, d*0.55, mW*0.62); ctx.strokeRect(-d*0.5, mW*0.48, d*0.55, mW*0.62);
      } else if(mt.style === 'wedge'){
         ctx.fillStyle = '#4a4a40'; ctx.strokeStyle = '#b5b5a5';
         ctx.beginPath();
         ctx.moveTo(-d, -mW); ctx.lineTo(d, -mW*0.5); ctx.lineTo(d, mW*0.5); ctx.lineTo(-d, mW);
         ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      ctx.restore();
   }

   // 炮管护套 jacket: thicker rectangle sleeve over part of the barrel (len>0 → active)
   const jk = b.jacket || { len:0, pos:45 };
   const jkLen = Math.max(0, Math.min(100, jk.len||0));
   if(jkLen > 0){
      const jkS = Math.max(0, Math.min(90, jk.pos||45));
      const jkE = Math.min(100, jkS + jkLen);
      box(jkS/100*U, jkE/100*U, barrelWid*scale*0.9, '#5c5c50', '#b5b5a5');
      box(jkS/100*U, jkS/100*U + Math.max(2, barrelWid*scale*0.15), barrelWid*scale*0.98, '#3f3f36', null);
   }

   // 抽烟器 bore evacuator: styles none / ring / bulb / slotted / long
   const ev = b.evac || { style:'none', pos:30 };
   if(ev.style && ev.style !== 'none'){
      const epos = Math.max(0, Math.min(95, ev.pos||30))/100*U;
      const w = barrelWid*scale; // half-width of tube in px
      if(ev.style === 'ring'){
         box(epos - U*0.04, epos + U*0.04, w*0.72, '#5a5a4a', '#b5b5a5');
      } else if(ev.style === 'bulb'){
         ctx.save(); ctx.translate(baseX+cos*epos, baseY+sin*epos); ctx.rotate(angle);
         ctx.fillStyle = '#5a5a4a'; ctx.strokeStyle = '#b5b5a5'; ctx.lineWidth = 1;
         ctx.beginPath(); ctx.ellipse(0, 0, w*0.75, w*1.15, 0, 0, Math.PI*2);
         ctx.fill(); ctx.stroke();
         ctx.restore();
      } else if(ev.style === 'slotted'){
         box(epos - U*0.05, epos + U*0.05, w*0.8, '#4c4c40', '#b5b5a5');
         ctx.save(); ctx.translate(baseX+cos*epos, baseY+sin*epos); ctx.rotate(angle);
         ctx.fillStyle = '#1a1a14';
         ctx.fillRect(-U*0.035, -w*0.62, U*0.012, w*1.24);
         ctx.fillRect(U*0.01, -w*0.62, U*0.012, w*1.24);
         ctx.restore();
      } else if(ev.style === 'long'){
         box(epos - U*0.005, epos + U*0.12, w*0.68, '#5a5a4a', '#b5b5a5');
      }
   }

   // 制退器 muzzle brake (drawn at the muzzle tip; `mw` = tube half-width px)
   const mw = barrelWid*scale;
   if(b.muzzle && b.muzzle !== 'none'){
      if(b.muzzle === 'single'){
         box(U - mw*0.7, U + mw*0.45, mw*0.9, '#5a5a4a', '#a5a595');
      } else if(b.muzzle === 'double'){
         box(U - mw*0.4, U + mw*0.55, mw*0.95, '#5a5a4a', '#a5a595');
         ctx.save(); ctx.translate(endX, endY); ctx.rotate(angle);
         ctx.fillStyle = '#111'; ctx.fillRect(-mw*0.1, -mw*0.85, mw*0.2, mw*1.7);
         ctx.restore();
      } else if(b.muzzle === 'multi'){
         box(U - mw*0.1, U + mw*0.75, mw*0.95, '#5a5a4a', '#a5a595');
         ctx.save(); ctx.translate(endX, endY); ctx.rotate(angle);
         ctx.fillStyle = '#111';
         for(const s of [0.15, 0.45, 0.75]) ctx.fillRect(mw*s, -mw*0.85, mw*0.09, mw*1.7);
         ctx.restore();
      } else if(b.muzzle === 'slug'){
         box(U - mw*0.5, U + mw*0.6, mw*0.8, '#4c4c40', '#a5a595');
         ctx.save(); ctx.translate(endX, endY); ctx.rotate(angle);
         ctx.fillStyle = '#111';
         ctx.fillRect(0, -mw*0.8, mw*0.25, mw*0.45); ctx.fillRect(0, mw*0.35, mw*0.25, mw*0.45);
         ctx.restore();
      } else if(b.muzzle === 'pepperpot'){
         box(U - mw*0.3, U + mw*0.7, mw*0.75, '#4c4c44', '#a5a595');
         ctx.save(); ctx.translate(endX, endY); ctx.rotate(angle);
         ctx.fillStyle = '#111';
         for(const s of [-0.6, -0.2, 0.2, 0.6]) ctx.fillRect(-mw*0.5, s*mw, mw*0.2, mw*0.32);
         ctx.restore();
      } else if(b.muzzle === 'heavy_square'){
         box(U - mw*0.2, U + mw*0.8, mw*1.1, '#4c4c40', '#a5a595');
      } else if(b.muzzle === 'cylinder'){
         box(U - mw*0.6, U + mw*0.2, mw*1.0, '#54544c', '#a5a595');
         ctx.save(); ctx.translate(endX, endY); ctx.rotate(angle);
         ctx.fillStyle = '#222';
         ctx.fillRect(-mw*0.6, -mw*1.05, mw*0.9, mw*0.25);
         ctx.fillRect(-mw*0.6, mw*0.8, mw*0.9, mw*0.25);
         ctx.restore();
      }
   }
   ctx.lineCap = 'butt';
}

// ================= 背景参考图片绘制 =================
// 在 CSS 像素空间（非模型单位）里将背景图居中「contain」显示在画布上，
// 然后应用缩放倍数与偏移。不受 viewScale 影响——随着缩放/缩放操作，背景图
// 保持固定大小作为参考，便于用户在不同缩放等级下对照绘制装甲模型。
function drawBackground(){
  if(!bgEnabled || !bgImage || !bgImage.complete || !bgImage.naturalWidth) return;
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  const iw = bgImage.naturalWidth, ih = bgImage.naturalHeight;
  // contain-fit：整图完整显示在画布内
  const containScale = Math.min(cw / iw, ch / ih);
  const sw = iw * containScale * bgScale;
  const sh = ih * containScale * bgScale;
  const x = (cw - sw) / 2 + bgOffsetX;
  const y = (ch - sh) / 2 + bgOffsetY;
  ctx.save();
  ctx.globalAlpha = bgOpacity;
  ctx.drawImage(bgImage, x, y, sw, sh);
  ctx.restore();
}

// ================= render =================
function drawGrid(){
  ctx.strokeStyle = 'rgba(255,255,255,0.035)'; ctx.lineWidth = 1;
  const step = 40*viewScale;
  if(step>4){
    for(let x=canvas.clientWidth/2 % step; x<canvas.clientWidth; x+=step){ ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,canvas.clientHeight); ctx.stroke(); }
    for(let y=canvas.clientHeight/2 % step; y<canvas.clientHeight; y+=step){ ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(canvas.clientWidth,y); ctx.stroke(); }
  }
}
// neutral base tone for the designer's procedural paint (no per-tank color exists here)
const DESIGN_PAINT = '#9aa48a';
// The paint/track code below delegates to the shared tank_paint.js module (single source of
// truth for tracks & top-down textures), keeping names the designer already uses.
function shade(hex, pct){ return paintShade(hex, pct); }
// full closed vertex list of a part, in LOCAL coords (helper retained for the designer's call sites)
function fullVertsBounds(poly){
  return { fullVerts: buildFullVerts(poly.half) };
}
// 精灵履带预览（设计器对齐用）：track-links.png 平铺滚动条，画在车体精灵之下
function drawPreviewSpriteTracks(){
  const sp = state.sprite;
  if(!state.spritePreview || !sp.track.img) return;
  const img = spriteImage(sp.track.img);
  if(!img || !img.naturalWidth) return;
  const hc = hullCenter();
  const v = buildFullVerts(state.hull.half);
  if(v.length < 3) return;
  let minX=Infinity, maxX=-Infinity, minY=Infinity, maxY=-Infinity;
  for(const p of v){ minX=Math.min(minX,p[0]); maxX=Math.max(maxX,p[0]); minY=Math.min(minY,p[1]); maxY=Math.max(maxY,p[1]); }
  const hullLen = maxX - minX, hullWid = maxY - minY;
  const tw = state.trackWidth || 8;
  const s = (sp.track.scale > 0) ? sp.track.scale : tw / img.naturalHeight;
  const trackOff = state.trackOffset || 0;
  const dx = sp.track.dx || 0, dy = sp.track.dy || 0;
  // 与局内 drawSpriteTracks 同口径：滚动周期 = 整幅贴图宽（不硬编码 196），相位向 +x 推进
  // （与程序化 paintTracks 的 lineDashOffset=-phase 同向）。
  const tileLen = img.naturalWidth * s * viewScale;
  const period = tileLen;
  const phase = (((performance.now()*0.02) % period) + period) % period;
  ctx.save();
  ctx.translate(hc.x, hc.y);
  for(const dir of [-1, 1]){
    const cy = (dir * (hullWid/2 + trackOff + tw/2) + dy) * viewScale;
    const x0 = (dx - hullLen/2) * viewScale, x1 = (dx + hullLen/2) * viewScale;
    const y0 = cy - (tw/2)*viewScale, y1 = cy + (tw/2)*viewScale;
    ctx.save();
    ctx.beginPath(); ctx.rect(x0, y0, x1-x0, y1-y0); ctx.clip();
    const drawH = img.naturalHeight * s * viewScale;
    const yImg = cy - drawH/2;
    // #15①（2026-10-20）：与局内 drawSpriteTracks 同口径——**以车体中心对称平铺**
    // （旧实现从 x0 + phase − tileLen 单向铺，一端完整一端残块，视觉上「动画比贴图长」）。
    const halfTiles = Math.ceil((hullLen * viewScale / 2) / tileLen) + 1;
    const cx0 = dx * viewScale;
    const ph = ((phase % tileLen) + tileLen) % tileLen;
    for(let k = -halfTiles; k <= halfTiles; k++){
      const x = cx0 + k * tileLen - ph;
      if(x > x1 || x + tileLen < x0) continue;
      ctx.drawImage(img, x, yImg, tileLen, drawH);
    }
    ctx.restore();
  }
  ctx.restore();
}
// 精灵炮管预览（设计器对齐用）：标准炮管贴图，安装点由 mountDx/mountDy/embed 决定
function drawPreviewSpriteBarrel(turretAngle){
  const sp = state.sprite;
  if(!state.spritePreview) return;
  const img = spriteImage(sp.barrel.imgVehicle || sp.barrel.imgStandard);
  if(!img || !img.naturalWidth) return;
  const hc = hullCenter();
  const ring = { x: hc.x + state.turret.pivot.dx*viewScale, y: hc.y + (state.turret.pivot.dy||0)*viewScale };
  const b = sp.barrel;
  const mountDx = +b.mountDx || 0, mountDy = +b.mountDy || 0;
  const embed = (b.embed !== undefined && b.embed !== null && b.embed !== '') ? +b.embed : 2;
  const scaleMult = +b.scaleMult || 1;
  const tv = buildFullVerts(state.turret.half);
  let turLen = 34;
  if(tv.length >= 2){
    let minX=Infinity, maxX=-Infinity;
    for(const p of tv){ minX=Math.min(minX,p[0]); maxX=Math.max(maxX,p[0]); }
    turLen = maxX - minX;
  }
  const barrelLen = turLen * Math.max(0, Math.min(3, (state.barrel.len || 120) / 100));
  const scaleUPP = barrelLen / img.naturalWidth * scaleMult;
  const r = rotate((mountDx - embed)*viewScale, mountDy*viewScale, turretAngle);
  paintPartSprite(ctx, img, ring.x + r.x, ring.y + r.y, turretAngle, viewScale, scaleUPP, 0, 0, 0, [0, img.naturalHeight/2]);
}
// rolling track strips under the hull. `phase` scrolls the links; a slowly-changing phase animates it.
function drawDesignerTracks(phase, scale){
  const { fullVerts } = fullVertsBounds(state.hull);
  const hc = hullCenter();
  const trackW = state.trackWidth || 8;
  const trackOff = state.trackOffset || 0;
  paintTracks(ctx, fullVerts, hc.x, hc.y, 0, scale, DESIGN_PAINT, phase, { trackWidth: trackW, trackOffset: trackOff });
}
// Flat base fill — the designer intentionally does NOT render procedural textures (deck plates,
// grilles, cupolas, …) so vertex/edge/armor editing stays clean and readable. `faded` = edit modes
// (faint), otherwise slightly stronger for preview.
function paintPart(poly, center, angle, scale, opts){
  const fullVerts = buildFullVerts(poly.half);
  if(fullVerts.length < 3) return;
  const faded = !!(opts && opts.faded);
  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.rotate(angle||0);
  ctx.scale(scale, scale);
  ctx.beginPath();
  fullVerts.forEach((p,i)=>{ if(i===0) ctx.moveTo(p[0],p[1]); else ctx.lineTo(p[0],p[1]); });
  ctx.closePath();
  ctx.fillStyle = paintShade(DESIGN_PAINT, poly===state.hull ? -10 : -2);
  ctx.globalAlpha = faded ? 0.4 : 0.85;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.restore();
}
function drawPolygon(poly, center, angle, opts){
  const active = opts.active;
  const fullVerts = buildFullVerts(poly.half);
  const { faces: fullFaces, primary } = buildFullFacesWithFlags(poly.half, i=>getFace(poly.halfFaces,i), poly.frontSeamFace, poly.rearSeamFace);
  const n = fullVerts.length;
  const hN = poly.half.length;
  const touchesFront = onCenterline(poly.half[0]);
  const touchesRear = onCenterline(poly.half[hN-1]);
  const isTurret = (poly === state.turret);
  const world = fullVerts.map(p => isTurret ? turretToScreen(p, angle) : toScreen(center, p, angle));
  // map a full-edge index back to the half-chain index / seam it mirrors (for highlight matching)
  function fullEdgeHalfRef(i){
    if(i < hN-1) return { index:i };
    const mstart = hN-1 + (touchesRear ? 0 : 1);
    if(!touchesRear && i === hN-1) return { seam:'rear' };
    const mlen = hN-1;
    if(i >= mstart && i < mstart+mlen) return { index: (hN-2) - (i-mstart) };
    if(!touchesFront && i === mstart+mlen) return { seam:'front' };
    return null;
  }
  if(n>=3){
    // flat paint fill (no texture) — see paintPart()
    const partOpts = {};
    if (opts.detail) partOpts.detail = true;
    if (opts.faded) partOpts.faded = true;
    
    // 整车精灵叠加（设计器对齐用）：图片就绪时替代纯色填充，描边/顶点/装甲色仍绘制以便对齐
    let spriteDrawn = false;
    if(state.spritePreview){
      const sp = state.sprite, part = sp && (isTurret ? sp.turret : sp.hull);
      if(part && part.img){
        const img = spriteImage(part.img);
        if(isTurret){
          const hc2 = hullCenter();
          const ring = { x: hc2.x + state.turret.pivot.dx*viewScale, y: hc2.y + (state.turret.pivot.dy||0)*viewScale };
          spriteDrawn = paintPartSprite(ctx, img, ring.x, ring.y, angle, viewScale, part.scale, part.dx, part.dy, part.rot, part.pivot);
        } else if(center){
          spriteDrawn = paintPartSprite(ctx, img, center.x, center.y, angle, viewScale, part.scale, part.dx, part.dy, part.rot);
        }
      }
    }
    if(!spriteDrawn){
    // Fill background path
    ctx.save();
    ctx.beginPath();
    world.forEach((p,i)=>{ if(i===0) ctx.moveTo(p.x,p.y); else ctx.lineTo(p.x,p.y); });
    ctx.closePath();
    ctx.fillStyle = paintShade(DESIGN_PAINT, poly===state.hull ? -10 : -2);
    ctx.globalAlpha = opts.faded ? 0.4 : 0.85;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.restore();
    }

    // P-27 纹理叠层：仅预览模式（detail && !faded）下贴与 battle 同款的 paintPartTexture 纹理，
    // 车体以 hullCenter 为原点、炮塔换算到座圈圆心 + axis 平移帧（与 turretToScreen 同帧约定）；
    // 编辑模式保持纯色填充便于看顶点/边/装甲。切换外观件下拉即时生效。
    // 精灵已绘制时跳过（AI 贴图自带涂装，不再叠程序化纹理）。
    //
    // #15②（2026-10-20 用户反馈「发动机舱盖位置不能实时预览」）：
    //   根因是**门控过严**——上一版要求 `state.texture && state.texture !== 'none'` 才走
    //   paintPartTexture，而 **appearance（舱盖/车长塔/侧裙等外观件）就画在那个函数里**
    //   ⇒ 纯色涂装（texture='none'，设计器默认）下外观件模型完全不渲染，改 dx/dy 无反馈。
    //   现改为：**外观件存在时也走该通道**（texture 传 'none' 时 paintPartTexture 只画外观件
    //   与几何细节，不叠迷彩——与其内部 `opts.texture` 处理一致）。
    const _hasAppearance = !!(state.appearance && Object.keys(state.appearance).length);
    if(!spriteDrawn && opts.detail && !opts.faded && ((state.texture && state.texture !== 'none') || _hasAppearance)){
      const texOpts = { detail:true, texture: (state.texture && state.texture !== 'none') ? state.texture : 'none',
        heightClass: state.heightClass,
        appearance: state.appearance || undefined };
      // #TEX11：设计器预览与局内同口径——车体/炮塔共用「整车图案框」，炮塔按座圈偏移平移。
      // 否则预览里炮塔迷彩色块只有车体一半大，改完进游戏才发现比例不对。
      const hullV = (poly === state.hull) ? fullVerts : buildFullVerts(state.hull.half);
      if(isTurret){
        const ax = (state.turret.axis && state.turret.axis.dx) || 0;
        const ay = (state.turret.axis && state.turret.axis.dy) || 0;
        const hc = hullCenter();
        const ring = { x: hc.x + state.turret.pivot.dx*viewScale, y: hc.y + (state.turret.pivot.dy||0)*viewScale };
        texOpts.texBox = paintPatternBox(hullV, 'turret', state.turret.pivot, 1);
        paintPartTexture(ctx, fullVerts.map(([vx,vy]) => [vx-ax, vy-ay]), ring.x, ring.y, angle, viewScale, DESIGN_PAINT, 'turret', texOpts);
      } else {
        texOpts.texBox = paintPatternBox(hullV, 'hull', null, 1);
        paintPartTexture(ctx, fullVerts, center.x, center.y, angle, viewScale, DESIGN_PAINT, 'hull', texOpts);
      }
    }

    for(let i=0;i<n;i++){
      const a = world[i], b = world[(i+1)%n];
      const editable = primary[i]; // half-chain + seam edges are user-controlled; mirrored-chain edges just copy them
      // Color outline based on face type (front/side/rear)
      const faceType = fullFaces[i] || 'side';
      ctx.strokeStyle = editable ? FACE_COLOR[faceType] : 'rgba(90,95,74,0.7)';
      ctx.lineWidth = active ? (editable?4:2.5) : 2;
      ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke();
      if(active){
        const ref = fullEdgeHalfRef(i);
        const isHover = hoverEdge && ref && !ref.seam &&
          hoverEdge.poly===(poly===state.hull?'hull':'turret') && ref.index===hoverEdge.index;
        const isSel = selectedEdge && ref && selectedEdge.poly===(poly===state.hull?'hull':'turret') &&
          ((ref.seam && selectedEdge.seam===ref.seam) || (ref.index!==undefined && selectedEdge.index===ref.index));
        if(isSel || isHover){
          ctx.strokeStyle = isSel ? 'rgba(255,180,84,0.95)' : 'rgba(255,180,84,0.45)';
          ctx.lineWidth = 9;
          ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke();
        }
        const mx=(a.x+b.x)/2, my=(a.y+b.y)/2;
        ctx.fillStyle = FACE_COLOR[faceType];
        ctx.font = '9px "JetBrains Mono", monospace';
        ctx.fillText(faceType, mx+4, my-4);
      }
    }
  } else if(n===2){
    ctx.strokeStyle = active ? '#5cc8ff' : 'rgba(255,255,255,0.15)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(world[0].x,world[0].y); ctx.lineTo(world[1].x,world[1].y); ctx.stroke();
  }
  // vertex handles: interactive (bright) only for the editable half; mirrored side shown as small read-only dots
  poly.half.forEach((p,i)=>{
    const w = isTurret ? turretToScreen(p, angle) : toScreen(center, p, angle);
    const isSel = active && selected && selected.poly===(poly===state.hull?'hull':'turret') && selected.index===i;
    ctx.beginPath();
    ctx.arc(w.x, w.y, active ? (isSel?7:5) : 3, 0, Math.PI*2);
    ctx.fillStyle = isSel ? '#7ed957' : (active ? '#fff' : 'rgba(255,255,255,0.3)');
    ctx.fill();
    ctx.strokeStyle = active ? '#000' : 'transparent'; ctx.lineWidth = 1; ctx.stroke();
    if(active){
      ctx.fillStyle = isSel ? '#7ed957' : 'rgba(255,255,255,0.8)';
      ctx.font = '9px "JetBrains Mono", monospace';
      ctx.fillText(`v${i}`, w.x + 6, w.y - 6);
    }
  });
  if(active){
    const mirroredHalf = poly.half.filter(p=>!onCenterline(p)).map(mirrorPt);
    mirroredHalf.forEach(p=>{
      const w = isTurret ? turretToScreen(p, angle) : toScreen(center, p, angle);
      ctx.beginPath(); ctx.arc(w.x, w.y, 3, 0, Math.PI*2);
      ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fill();
    });
  }
  // #3（2026-10-15）：外观件（车长塔/发动机舱）实时渲染——编辑模式也绘制，位置变化即时可见。
  //
  // #X1-后半（2026-10-20 role-systems）**基准对齐 + 去重**：
  //   旧实现此处直接用「座圈中心 ring + dx」定位车长塔、用「hullCenter + dx」定位发动机舱，
  //   而局内 js/tank_paint.js 的同一外观件用的是**另一套基准**：
  //     · cupola   : `cxm + dx`, `(cym − W*0.44) + dy`            （:879，炮塔局部系）
  //     · engineDeck: `cxm + dx`, `cym + dy`                       （:789，车体局部系）
  //   其中 cxm/cym = 传入 verts 的 bbox 中心、W = 竖向半宽 ⇒ 设计器预览与局内**差一个
  //   `cxm` 平移 + 纵向 `−W*0.44` 常数偏移**：面板里把 dx/dy 归零后看到的车长塔位置，
  //   与进游戏后不一致；而编辑器里「相对座圈」的直觉也不等于局内的「相对 bbox 中心」。
  //   现改为复用与 tank_paint 完全相同的基准（同一 verts → 同一 cxm/cym/W → 同一公式），
  //   并补上炮塔角度的旋转换算（预览模式下炮塔会转）。
  // 另外：预览模式下 paintPartTexture 通道**已经**按 appearance 画过一次外观件
  //   （drawPolygon :2104-2121 传 appearance），此处再画一遍属重复叠加 ⇒ 仅在
  //   **未被纹理通道绘制**时补画（即编辑模式 detail=false / faded=true 的情况）。
  const _app = state.appearance || {};
  if(!opts.detail){
    if(!isTurret && _app.engineDeck && _app.engineDeck.style && _app.engineDeck.style !== 'none'){
      const hc = hullCenter();
      // 与 tank_paint.paintPartTextureDirect 同基准：车体局部系 bbox 中心（verts 未平移）
      const _hv = buildFullVerts(state.hull.half);
      let _hminX=Infinity,_hmaxX=-Infinity,_hminY=Infinity,_hmaxY=-Infinity;
      for(const v of _hv){ if(v[0]<_hminX)_hminX=v[0]; if(v[0]>_hmaxX)_hmaxX=v[0];
                           if(v[1]<_hminY)_hminY=v[1]; if(v[1]>_hmaxY)_hmaxY=v[1]; }
      const _hcxm = (_hminX+_hmaxX)/2, _hcym = (_hminY+_hmaxY)/2;
      // 车体角度在设计器恒为 0（drawPolygon(state.hull, hc, 0, …)），故无需旋转
      paintAppearancePart(ctx, 'engineDeck', _app.engineDeck.style,
        hc.x + (_hcxm + (_app.engineDeck.dx || 0)) * viewScale,
        hc.y + (_hcym + (_app.engineDeck.dy || 0)) * viewScale,
        viewScale, DESIGN_PAINT, { mirror: !!_app.engineDeck.mirror });
    }
    if(isTurret && _app.cupola){
      const hc = hullCenter();
      const ring = { x: hc.x + state.turret.pivot.dx*viewScale, y: hc.y + (state.turret.pivot.dy||0)*viewScale };
      // 与 tank_paint.paintPartTextureDirect 同基准：炮塔 verts 先按 axis 平移（与 :2117 一致），
      // bbox 中心取平移后坐标；W = 竖向半宽。cupola 纵向基准 = cym − W*0.44。
      const _ax = (state.turret.axis && state.turret.axis.dx) || 0;
      const _ay = (state.turret.axis && state.turret.axis.dy) || 0;
      const _tv = buildFullVerts(state.turret.half);
      let _tminX=Infinity,_tmaxX=-Infinity,_tminY=Infinity,_tmaxY=-Infinity;
      for(const v of _tv){ if(v[0]<_tminX)_tminX=v[0]; if(v[0]>_tmaxX)_tmaxX=v[0];
                           if(v[1]<_tminY)_tminY=v[1]; if(v[1]>_tmaxY)_tmaxY=v[1]; }
      const _tcxm = (_tminX+_tmaxX)/2 - _ax;
      const _tcym = (_tminY+_tmaxY)/2 - _ay;
      const _tW = (_tmaxY-_tminY)/2;
      // #3（2026-10-15）：cupola 支持数组（多个）
      const cupList = Array.isArray(_app.cupola) ? _app.cupola : [_app.cupola];
      for(const _cup of cupList){
        if(!_cup || !_cup.style || _cup.style === 'none') continue;
        // 局部偏移 → 按炮塔角度旋转 → 缩放到屏幕（与 paintPartTexture 的
        // translate(ring) → rotate(angle) → scale 同序）
        const _lx = _tcxm + (_cup.dx || 0);
        const _ly = (_tcym - _tW * 0.44) + (_cup.dy || 0);
        const _r = angle ? rotate(_lx, _ly, angle) : { x: _lx, y: _ly };
        // #Z1/E（2026-10-22 B6）：scale 作为第 6 参传入——与局内 tank_paint 的
        // paintAppearancePart(..., s) 同口径（设计器这里还要乘上画布 viewScale）。
        paintAppearancePart(ctx, 'cupola', _cup.style,
          ring.x + _r.x * viewScale, ring.y + _r.y * viewScale,
          viewScale * (_cup.scale || 1), DESIGN_PAINT, { mirror: !!_cup.mirror });
      }
    }
  }
}

function render(){
  ctx.clearRect(0,0,canvas.clientWidth,canvas.clientHeight);
  drawBackground();
  drawGrid();
  trackPhase = (trackPhase + 0.6) % 1000; // steady rolling-track scroll across static re-renders

  const hc = hullCenter();
  const tc = turretCenter(); // 车体与座圈圆心（基础参考点）

  // centerline (mirror axis) reference
  ctx.strokeStyle = 'rgba(126,217,87,0.35)'; ctx.setLineDash([4,4]); ctx.lineWidth=1;
  ctx.beginPath(); ctx.moveTo(hc.x, hc.y); ctx.lineTo(hc.x+120*viewScale, hc.y); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(126,217,87,0.6)'; ctx.font='10px "JetBrains Mono", monospace';
  ctx.fillText('FRONT →', hc.x+124*viewScale, hc.y+4);

  // #Z1/F（需求 12）：固定战斗室时预览角度恒 0（不随鼠标旋转）
  const turretAngle = (mode==='preview' && !isFixedTurret()) ? previewAngle : 0;
  // tracks under everything (animated scroll in preview via wall-clock time)
  const fullDetail = (mode==='preview');
  const partOpts = { active:false, detail: fullDetail, faded: !fullDetail };

  // 部件可见性：隐藏的部件（含履带/炮管等其附属视觉）不渲染
  // 精灵预览开时履带改用精灵贴图（对齐用），否则走程序化履带
  // #M1 绘制顺序（2026-10-08）：必须与局内 drawTank 同层级——履带 → 车体 → 炮塔 → 炮管。
  // 此前炮塔画在车体之前，车体的精灵贴图/程序化纹理/纯色填充整块盖住炮塔（用户实测反馈）。
  if(partVisible.hull){
    if(state.spritePreview && state.sprite.track.img) drawPreviewSpriteTracks();
    else drawDesignerTracks(fullDetail ? performance.now()*0.02 : trackPhase, viewScale);
  }
  if(partVisible.hull) drawPolygon(state.hull, hc, 0, Object.assign({ active: mode==='hull' }, partOpts));
  if(partVisible.turret){
    drawPolygon(state.turret, null, turretAngle, Object.assign({ active: mode==='turret' || mode==='pivot' }, partOpts));
    if(state.spritePreview) drawPreviewSpriteBarrel(turretAngle);
  }

  // 内部模块判定区叠加（只读可视化；装甲标签下经「内部模块」开关开启）
  if(showModuleZones && editTab==='armor') drawModuleZones(turretAngle);

  // 1. 车体上的炮塔座圈圆心 (pivot) 标记位置：
  const ringCenter = {
    x: hc.x + state.turret.pivot.dx * viewScale,
    y: hc.y + (state.turret.pivot.dy || 0) * viewScale
  };

  // 2. 炮塔上的炮塔座圈圆心 (axis) 标记位置 (以 turretToScreen 计算)：
  const ax = (state.turret.axis && state.turret.axis.dx) || 0;
  const ay = (state.turret.axis && state.turret.axis.dy) || 0;
  const axisPos = turretToScreen([ax, 0], turretAngle);

  // 绘制座圈圆心 / 旋转中心标记：
  ctx.beginPath(); ctx.arc(axisPos.x, axisPos.y, (mode==='pivot'||mode==='turret')?7:4, 0, Math.PI*2);
  ctx.strokeStyle = '#ffb454'; ctx.lineWidth=2; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(axisPos.x-9,axisPos.y); ctx.lineTo(axisPos.x+9,axisPos.y);
  ctx.moveTo(axisPos.x,axisPos.y-9); ctx.lineTo(axisPos.x,axisPos.y+9); ctx.stroke();
  ctx.fillStyle = '#ffb454'; ctx.font='10px "JetBrains Mono", monospace';
  ctx.fillText(mode==='turret' ? '炮塔座圈圆心 (x)' : '座圈圆心', axisPos.x+10, axisPos.y-10);
  
  if(mode==='turret' && partVisible.turret){
    ctx.strokeStyle = 'rgba(92,200,255,0.3)'; ctx.lineWidth=1; ctx.setLineDash([3,3]);
    ctx.beginPath(); ctx.arc(axisPos.x, axisPos.y, 16, 0, Math.PI*2); ctx.stroke();
    ctx.setLineDash([]);
  }

  // 绘制炮管与附件：全套绑定在 turretToScreen([frontX, 0], turretAngle) 上（炮塔隐藏时一并隐藏）
  // #Z1/F1（需求 12）：双管（barrel.count=2）时按 barrel.gap 横向并排绘制两根，与局内
  // tank_battledraw 的双管并排同语义（gap 为两管中心距，模型单位）。
  if(partVisible.turret){
    if(barrelCount === 2){
      // 间距语义 gap = 两管中心距（模型单位）；不足一根管宽时按管宽撑开，避免预览里两管糊成一根
      const _halfW = Math.max(3, 36 * (state.barrel.width/100) * 0.5);
      const _off = Math.max((barrelGap || 3.7) * 0.5, _halfW * 1.05) * viewScale;
      const _px = -Math.sin(turretAngle) * _off, _py = Math.cos(turretAngle) * _off;
      ctx.save(); ctx.translate(_px, _py); drawDesignerBarrel(turretAngle, viewScale); ctx.restore();
      ctx.save(); ctx.translate(-_px, -_py); drawDesignerBarrel(turretAngle, viewScale); ctx.restore();
    } else {
      drawDesignerBarrel(turretAngle, viewScale);
    }
  }

  // turret's OWN center (bbox center)
  if(mode==='turret' && partVisible.turret){
    const oc = turretOwnCenter();
    const cosA = Math.cos(turretAngle), sinA = Math.sin(turretAngle);
    const wpx = tc.x + (oc.cx*cosA - oc.cy*sinA)*viewScale;
    const wpy = tc.y + (oc.cx*sinA + oc.cy*cosA)*viewScale;
    const offLocal = Math.hypot(oc.cx - ax, oc.cy - ay);
    ctx.beginPath(); ctx.arc(wpx, wpy, 4, 0, Math.PI*2);
    ctx.strokeStyle = offLocal > 0.05 ? '#5cc8ff' : 'rgba(92,200,255,0.45)'; ctx.lineWidth=2; ctx.stroke();
    ctx.fillStyle = '#5cc8ff'; ctx.font='9px "JetBrains Mono", monospace';
    ctx.fillText('炮塔自身中心', wpx+8, wpy-6);
    if(offLocal > 0.05){
      ctx.setLineDash([3,3]); ctx.strokeStyle = 'rgba(92,200,255,0.5)'; ctx.lineWidth=1;
      ctx.beginPath(); ctx.moveTo(axisPos.x, axisPos.y); ctx.lineTo(wpx,wpy); ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // 射界限制射线：仅当射界 < 180° 时绘制（180° = 全向旋转，无限制）；炮塔隐藏时不绘制
  if(partVisible.turret && state.traverseLimit < 180){
    const limit = state.traverseLimit * Math.PI/180;
    ctx.strokeStyle = 'rgba(255,180,84,0.35)'; ctx.setLineDash([5,5]); ctx.lineWidth=1;
    ctx.beginPath();
    ctx.moveTo(axisPos.x, axisPos.y);
    ctx.lineTo(axisPos.x+Math.cos(limit)*90*viewScale, axisPos.y+Math.sin(limit)*90*viewScale);
    ctx.moveTo(axisPos.x, axisPos.y);
    ctx.lineTo(axisPos.x+Math.cos(-limit)*90*viewScale, axisPos.y+Math.sin(-limit)*90*viewScale);
    ctx.stroke(); ctx.setLineDash([]);
  }

  drawWeaponAnchorMarkers(turretAngle, hc);
  updateWeightReadout();
}

// ================= P-49 参数极限校验 + 派生重量联动（tank_model.js 单一数据源） =================
// 越界处理策略：「钳制到界限并提示」——数值参数即时钳回 [min,max]；几何顶点按 hullLen/hullWid/
// turLen/turWid 上限钳制包围盒；任何增重编辑使派生重量 ≥ 80t 时拦截增量（装甲厚度只允许设到
// 临界值，顶点移动回退、新增顶点撤销）。存量 JSON 载入不做追溯校验（applyTankData 原样消费）。
function designerSpec(){
  return {
    hull: { verts: buildFullVerts(state.hull.half),
            faces: buildFullFaces(state.hull.half, i=>getFace(state.hull.halfFaces,i), state.hull.frontSeamFace, state.hull.rearSeamFace),
            armor: state.hull.armor },
    turret: { verts: buildFullVerts(state.turret.half),
              faces: buildFullFaces(state.turret.half, i=>getFace(state.turret.halfFaces,i), state.turret.frontSeamFace, state.turret.rearSeamFace),
              armor: state.turret.armor }
  };
}
function derivedWeightT(){ return deriveWeight(designerSpec()); }
function limClamp(v, lim){ return Math.max(lim.min, Math.min(lim.max, v)); }
// 数值参数输入钳制：越界写回输入框并提示
function clampParamInput(id, limKey, label){
  const lim = RULES.parameterLimits[limKey];
  const el = document.getElementById(id);
  const v = parseFloat(el.value);
  if(!lim || Number.isNaN(v)) return v;
  const c = limClamp(v, lim);
  if(c !== v){
    el.value = Math.round(c*100)/100;
    pushHint(label+'='+v+' 超出参数极限，已钳制到 ['+lim.min+', '+lim.max+']', 2600);
  }
  return c;
}
// 重量闸门：保持其他参数不变，二分求某面装甲厚度在派生重量 ≤ 上限下的最大可用值
function maxArmorThicknessAtWeightCap(part, face){
  const cap = RULES.parameterLimits.weight.max;
  const cur = state[part].armor[face];
  const test = t => {
    state[part].armor[face] = t;
    const ok = derivedWeightT() <= cap + 1e-9;
    state[part].armor[face] = cur;
    return ok;
  };
  if(test(500)) return 500;
  let lo = 0, hi = 500;
  for(let i=0;i<30;i++){ const mid = (lo+hi)/2; if(test(mid)) lo = mid; else hi = mid; }
  return lo;
}
// 只读派生读数：派生重量 + 功重比（enginePower ÷ 派生重量，t 即内部值无换算）
function updateWeightReadout(){
  const dW = derivedWeightT();
  const wEl = document.getElementById('derivedWeightReadout');
  const pEl = document.getElementById('pwRatioReadout');
  const over = dW > RULES.parameterLimits.weight.max + 1e-9;
  if(wEl) wEl.textContent = dW.toFixed(1) + ' t' + (over ? ' ⚠ 超80t（存量数据，增重编辑将被拦截）' : '');
  if(pEl){
    const ep = state.enginePower || 0;
    pEl.textContent = (dW > 0 && ep > 0) ? (ep / dW).toFixed(1) + ' hp/t' : '—';
  }
  // P-49 属性耦合链只读读数：穿深/伤害 → 装填·三扩惩罚；车体尺寸 → 可用马力上限
  updateCouplingReadout();
}
function updateCouplingReadout(){
  const rEl = document.getElementById('reloadCouplingReadout');
  const sEl = document.getElementById('spreadCouplingReadout');
  const pEl = document.getElementById('powerCouplingReadout');
  const mEl = document.getElementById('moduleSizeFactorReadout');
  const c = deriveCoupledStats ? deriveCoupledStats(buildExport()) : null;
  if(c){
    if(rEl) rEl.textContent = '×' + c.reloadMultiplier.toFixed(3);
    if(sEl) sEl.textContent = '×' + c.spreadMultiplier.toFixed(3);
    const overPower = (state.enginePower||0) > c.maxAllowedEnginePower;
    if(pEl) pEl.textContent = c.maxAllowedEnginePower + ' hp' + (overPower ? ' ⚠ 当前马力超可用上限' : '');
    if(mEl){
      const sf = c.moduleSizeFactor || 1.0;
      const tag = sf < 0.95 ? '（宽敞）' : (sf > 1.05 ? '（紧凑）' : '（标准）');
      mEl.textContent = '×' + sf.toFixed(2) + ' ' + tag;
      mEl.style.color = sf <= 1.0 ? 'var(--green)' : 'var(--amber)';
    }
  }
}
// 顶点几何约束：按全形包围盒长/宽上限钳制（半形链 |y| 对称、x 共享）
function constrainVertex(part, idx, x, y){
  const lim = RULES.parameterLimits.geometry;
  const poly = state[part];
  const lenLim = part==='hull' ? lim.hullLen.max : lim.turLen.max;
  const widLim = (part==='hull' ? lim.hullWid.max : lim.turWid.max) / 2;
  let minX = Infinity, maxX = -Infinity;
  poly.half.forEach((p,i)=>{
    if(i === idx) return;
    if(p[0] < minX) minX = p[0];
    if(p[0] > maxX) maxX = p[0];
  });
  if(minX === Infinity){ minX = x; maxX = x; }
  x = Math.min(minX + lenLim, Math.max(maxX - lenLim, x));
  y = Math.min(0, Math.min(widLim, Math.max(-widLim, y)));
  return [Math.round(x*10)/10, Math.round(y*10)/10];
}
// 试探赋值：派生重量超上限 → 回退原坐标并提示（节流），返回是否接受
let weightGateHintAt = 0;
function acceptVertex(part, idx, pt){
  const prev = state[part].half[idx];
  state[part].half[idx] = pt;
  if(derivedWeightT() > RULES.parameterLimits.weight.max + 1e-9){
    state[part].half[idx] = prev;
    const now = performance.now();
    if(now - weightGateHintAt > 800){
      weightGateHintAt = now;
      pushHint('已达 80t 设计上限 — 该编辑会继续增加派生重量，已被拦截', 2200);
    }
    return false;
  }
  return true;
}

// ================= export / import =================
function buildExport(){
   // 序 8 ⑤（§4.232）：class / passiveSlots 仍原样回写；weapons 改由武器面板管理（不再透传）
   const _pt = JSON.parse(JSON.stringify(passthroughFields));
   const _weapons = weaponsForExport(weaponConfig);
   if (_weapons) _pt.weapons = _weapons; else delete _pt.weapons;
   return {
     ..._pt,
     id: state.id,
     traverseLimit: state.traverseLimit,
     maxSpeed: state.maxSpeed,
     turnRate: state.turnRate,
     turretTurnRate: state.turretTurnRate,
     weight: state.weight || 300,
     enginePower: state.enginePower || 900,
     hp: state.hp,
     penetration: state.penetration,
     damage: state.damage,
     reload: state.reload,
     shellSpeed: state.shellSpeed || 1200,
     heightClass: state.heightClass,
     trackWidth: state.trackWidth,
     trackOffset: state.trackOffset,
     spreadMult: state.spreadMult,
     aimSpeed: state.aimSpeed,
     texture: state.texture,
     // #TEX3 外观件配置（仅当用户设置过非默认样式时写入，避免污染旧 JSON）
     ...(_appearanceForSave() ? { appearance: _appearanceForSave() } : {}),
     // §4.225：availability 三布尔（与缺省全 true 相同时不写键）
     ..._contractForSave(),
     // 整车精灵：enabled 控制局内是否替换程序化绘制；preview 标志不写入（设计器本地）
     // #L3：以 state.sprite 的对象为底做浅拷贝（保留 imgHummel/imgPanzerIV/lenPxPanzerIV 等
     // 本面板未管理的额外键），再覆盖面板管理的字段；hull/turret/track 均对称写出 pivot/rot。
     sprite: (() => {
       const s = state.sprite;
       const part = (src) => Object.assign({}, src);
       return {
         enabled: !!s.enabled,
         track: Object.assign(part(s.track), { img: s.track.img, scale: s.track.scale, dx: s.track.dx, dy: s.track.dy, rot: s.track.rot || 0 }),
         hull: Object.assign(part(s.hull), { img: s.hull.img, scale: s.hull.scale, dx: s.hull.dx, dy: s.hull.dy, rot: s.hull.rot }),
         turret: Object.assign(part(s.turret), { img: s.turret.img, scale: s.turret.scale, dx: s.turret.dx, dy: s.turret.dy, rot: s.turret.rot, pivot: [s.turret.pivot[0], s.turret.pivot[1]] }),
         barrel: Object.assign(part(s.barrel), {
           mountDx: s.barrel.mountDx, mountDy: s.barrel.mountDy, embed: s.barrel.embed,
           scaleMult: s.barrel.scaleMult, gap: s.barrel.gap,
           imgStandard: s.barrel.imgStandard, imgAutocannon: s.barrel.imgAutocannon, imgRailgun: s.barrel.imgRailgun
         })
       };
     })(),
     barrel: {
       len: state.barrel.len,
       width: state.barrel.width,
       muzzle: state.barrel.muzzle,
       evac: { style: state.barrel.evac.style, pos: state.barrel.evac.pos },
       jacket: { len: state.barrel.jacket.len, pos: state.barrel.jacket.pos },
       mantlet: { style: state.barrel.mantlet.style, pos: state.barrel.mantlet.pos, width: state.barrel.mantlet.width },
       // #Z1/F1（需求 12）：双管才写 count/gap（缺省单管不写，避免污染现有 JSON）
       ...(barrelCount === 2 ? { count: 2, gap: barrelGap } : {})
     },
     // #Z1/F2（需求 12）：曲射模式由副武器槽承载——导出见函数头部（与未管理字段合并处理）
     // #Z1/F3（需求 12）：固定战斗室才写 hasTurret:false（缺省旋转炮塔不写该键）
     ...(isFixedTurret() ? { hasTurret: false } : {}),
      hull: {
        verts: buildFullVerts(state.hull.half),
        faces: buildFullFaces(state.hull.half, i=>getFace(state.hull.halfFaces,i), state.hull.frontSeamFace, state.hull.rearSeamFace),
        armor: state.hull.armor
      },
        turret: {
        verts: buildFullVerts(state.turret.half),
        faces: buildFullFaces(state.turret.half, i=>getFace(state.turret.halfFaces,i), state.turret.frontSeamFace, state.turret.rearSeamFace),
        armor: state.turret.armor,
        // #Z1/F3：固定战斗室强制 pivot (0,0)
        pivot: isFixedTurret() ? { dx: 0, dy: 0 } : { dx: state.turret.pivot.dx, dy: 0 },
        // axis = 炮塔自身旋转中心（旋转轴在炮塔几何内的位置）：网格顶点按原样导出、axis 实时写入，
        // 导入时不再做 -axis 平移（见 applyTankData），round-trip 恒稳定、无漂移。
        axis: { dx: state.turret.axis.dx || 0, dy: state.turret.axis.dy || 0 }
      },
   };
}
document.getElementById('tankListSaveBtn').addEventListener('click', ()=>{
  saveToTankList();
});
function applyTankData(data, opts){
  opts = opts || {};
  state.id = data.id ?? state.id;
  state.traverseLimit = data.traverseLimit ?? 180;
  state.maxSpeed = data.maxSpeed ?? state.maxSpeed;
  state.turnRate = data.turnRate ?? state.turnRate;
  state.turretTurnRate = data.turretTurnRate ?? state.turretTurnRate;
  state.weight = data.weight ?? 300;
  state.enginePower = data.enginePower ?? 900;
  state.hp = data.hp ?? state.hp;
  state.penetration = data.penetration ?? state.penetration;
  state.damage = data.damage ?? state.damage;
  state.reload = data.reload ?? state.reload;
  state.shellSpeed = data.shellSpeed ?? 1200;
  state.heightClass = data.heightClass ?? state.heightClass;
  // #Z1/F（需求 12）：三种新能力的状态回填——缺省值一律「不写键」的反向映射。
  turretType = (data.hasTurret === false) ? 'fixed' : 'rotating';
  pivotBeforeFixed = null;   // 换车时丢弃上一台车的 pivot 暂存，避免串味
  traverseBeforeFixed = null;
  weaponConfig = weaponsForDesigner(data);   // 序 8 ⑤（§4.232）：武器面板状态随车切换
  barrelCount = (data.barrel && Number(data.barrel.count) === 2) ? 2 : 1;
  {
    const g = data.barrel && parseFloat(data.barrel.gap);
    barrelGap = (isFinite(g) && g > 0) ? Math.min(40, g) : 3.7;
  }
  // 固定战斗室：射界强制 180、pivot 强制 (0,0)（与导出/渲染口径一致）
  if(turretType === 'fixed'){ state.traverseLimit = 180; }
  if(data.hull){
    if(data.hull.half){
      state.hull = { half:data.hull.half, halfFaces:data.hull.halfFaces.slice(),
        frontSeamFace:data.hull.frontSeamFace||'front', rearSeamFace:data.hull.rearSeamFace||'rear',
        armor: Object.assign({front:110,side:38,rear:26}, data.hull.armor) };
      recenterPoly(state.hull);
    } else {
      const h = halfFromFull(data.hull.verts, data.hull.faces);
      state.hull = Object.assign(h, { armor: Object.assign({front:110,side:38,rear:26}, data.hull.armor) });
      recenterPoly(state.hull);
    }
  }
     if(data.turret){
       // pivot is locked to the centerline: only dx is editable, dy forced to 0
       const pivot = { dx: (data.turret.pivot && data.turret.pivot.dx !== undefined) ? data.turret.pivot.dx : 8, dy:0 };
       // turret.axis = 炮塔自身旋转中心（旋转轴在炮塔几何帧内的坐标，dx/dy 均可自由设置），
       // 与车体上的 pivot（座圈圆心锚点）分开。几何顶点按原样导入（不做 -axis 平移），
       // 绘制时由 turretDrawCenter() 偏移，保证设计器画面 == 运行时（tank_model.js 同款渲染）。
       const ax = (data.turret.axis && data.turret.axis.dx) || 0;
       const ay = (data.turret.axis && data.turret.axis.dy) || 0;
       let fullVerts, fullFaces;
       if(data.turret.verts && data.turret.faces){
         fullVerts = data.turret.verts;
         fullFaces = data.turret.faces;
       } else if(data.turret.half){
         fullVerts = buildFullVerts(data.turret.half);
         fullFaces = buildFullFaces(data.turret.half, i=>getFace(data.turret.halfFaces,i), data.turret.frontSeamFace||'front', data.turret.rearSeamFace||'rear');
       } else {
         fullVerts = buildFullVerts(state.turret.half);
         fullFaces = buildFullFaces(state.turret.half, i=>getFace(state.turret.halfFaces,i), state.turret.frontSeamFace, state.turret.rearSeamFace);
       }
        const h = halfFromFull(fullVerts, fullFaces);
        state.turret = Object.assign(h, { armor: Object.assign({front:140,side:50,rear:24}, data.turret.armor), pivot, axis: { dx: ax, dy: ay } });
     }
   if(data.barrel) state.barrel = normalizeBarrel(data.barrel);
   if(data.trackWidth !== undefined) state.trackWidth = data.trackWidth;
   if(data.trackOffset !== undefined) state.trackOffset = data.trackOffset;
   if(data.texture !== undefined && ['none','armor_plate','weld_seam','rust','camo','camo_dunkelgelb','paint_panzergrau','camo_nato','paint_soviet'].includes(data.texture)) state.texture = data.texture;
   else state.texture = 'none'; // 旧数据缺省无纹理
   // #TEX3 外观件配置载入
   state.appearance = data.appearance ? JSON.parse(JSON.stringify(data.appearance)) : {};
   // §4.225：契约字段面板状态（缺省 = 全 true / 无锚点）
   availability = normalizeAvailability(data.availability);
   weaponAnchors = normalizeWeaponAnchors(data.appearance);
   // 序 8 ⑤（§4.231）：未管理字段随车切换——换车即丢弃上一台的，不串味
   passthroughFields = designerPassthroughForExport(data);
   // #Z1/E（2026-10-22 B6）：cupola 兼容**数组**与**对象**两种形态，统一归一并保留 scale
   // （缺省 1，钳制 0.5~2.0）。旧 JSON 无 scale ⇒ 补 1；保存时统一写数组。
   if(state.appearance.cupola){
     const rawCup = Array.isArray(state.appearance.cupola) ? state.appearance.cupola : [state.appearance.cupola];
     state.appearance.cupola = rawCup.filter(c => c && typeof c === 'object').map(c => ({
       style: c.style || '', dx: +c.dx || 0, dy: +c.dy || 0, mirror: !!c.mirror,
       scale: clampCupolaScale(c.scale)
     }));
   }
   _syncAppearanceUI();
   state.sprite = normalizeSprite(data.sprite); // 整车精灵（无则默认关闭）
   preloadSpriteImages(); // #M2：载入即预热贴图缓存 + onload 重绘，防「首帧未就绪永远空白」
   if(data.spreadMult !== undefined) state.spreadMult = data.spreadMult;
   if(data.aimSpeed !== undefined) state.aimSpeed = data.aimSpeed;
   document.getElementById('trackWidthInput').value = state.trackWidth || 8;
   document.getElementById('trackOffsetInput').value = state.trackOffset || 0;
   document.getElementById('textureSelect').value = state.texture;
   syncSpriteInputs();
   document.getElementById('t-spreadMult').value = state.spreadMult;
   document.getElementById('t-aimSpeed').value = state.aimSpeed;
   updateTrackRanges();
   document.getElementById('t-id').value = state.id;
   document.getElementById('t-traverse').value = state.traverseLimit;
   // #Z1/F：回填炮塔类型 / 主炮模式 / 炮管数量下拉，并应用联动（固定战斗室禁用射界/座圈输入）
   applyTurretTypeUI();
  _syncWeaponPanelUI();
   updateBarrelCountUI();
   document.getElementById('t-maxSpeed').value = state.maxSpeed;
   document.getElementById('t-turnRate').value = state.turnRate;
   document.getElementById('t-turretTurnRate').value = state.turretTurnRate;
   document.getElementById('t-weight').value = state.weight;
   document.getElementById('t-enginePower').value = state.enginePower;
   document.getElementById('t-hp').value = state.hp;
   document.getElementById('t-penetration').value = state.penetration;
   document.getElementById('t-damage').value = state.damage;
   document.getElementById('t-reload').value = state.reload;
   document.getElementById('t-shellSpeed').value = state.shellSpeed;
   document.getElementById('t-heightClass').value = state.heightClass;
   clearSelection();
   syncArmorInputsFromState();
   document.getElementById('barrelLen').value = state.barrel.len;
   document.getElementById('barrelWidth').value = state.barrel.width;
   document.getElementById('barrelMuzzle').value = state.barrel.muzzle;
   document.getElementById('barrelEvacStyle').value = state.barrel.evac.style;
   document.getElementById('barrelEvac').value = state.barrel.evac.pos;
   document.getElementById('jacketLen').value = state.barrel.jacket.len;
   document.getElementById('jacketPos').value = state.barrel.jacket.pos;
   document.getElementById('mantletPreset').value = state.barrel.mantlet.style;
   document.getElementById('mantletPos').value = state.barrel.mantlet.pos;
   document.getElementById('mantletWid').value = state.barrel.mantlet.width;
   // find matching preset to highlight it
   let matchedPreset = '';
   for(const k in BARREL_PRESETS){
      const p = BARREL_PRESETS[k];
      if(p.len===state.barrel.len && p.width===state.barrel.width && p.muzzle===state.barrel.muzzle &&
         p.evac.style===state.barrel.evac.style && p.evac.pos===state.barrel.evac.pos &&
         p.jacket.len===state.barrel.jacket.len && p.jacket.pos===state.barrel.jacket.pos){
         matchedPreset = k; break;
      }
   }
   document.getElementById('barrelPreset').value = matchedPreset;
   // 旧数据若携带 modules 字段（线段挂载模块体系已废除）：静默忽略，不报错、不写入 state
   render(); renderEdgeLists();
}

// ================= tanks/ I/O（一型一文件，js/tank_listio.js） =================
// 数据源 = tanks/ 目录（与 battle/compare 同源），经 GET /api/tanks 聚合读取；
// 保存 = POST /api/tanks/<id> 单文件写；删除 = DELETE /api/tanks/<id>；
// 服务器不可用时降级下载 <id>.json 供手动放入 tanks/。
let tankListCache = null;
function populateTankListSelect(list){
  const sel = document.getElementById('tankListSelect');
  sel.innerHTML = '';
  const added = new Set();
  Object.keys(list).forEach(k=>{
    const opt = document.createElement('option');
    opt.value = k;
    opt.textContent = k;
    sel.appendChild(opt);
    added.add(k);
  });
  // 当前设计（含未保存的新坦克）始终出现在下拉里，避免与列表不一致造成混淆
  if(!added.has(state.id) && state.id){
    const opt = document.createElement('option');
    opt.value = state.id;
    opt.textContent = state.id + ' (未保存)';
    sel.appendChild(opt);
  }
  if(sel.options.length) sel.value = state.id;
}
// 载入 tanks/ 列表（带缓存），首次进入后直接复用。init / load 按钮 / 保存流程共用。
function loadTankListAll(then){
  if(tankListCache){ then(tankListCache); return; }
  fetchTankList(list => { tankListCache = list; then(list); });
}
function loadTankFromList(key){
  if(!tankListCache || !tankListCache[key]) return false;
  try{ applyTankData(tankListCache[key]); return true; }catch(e){ alert('载入失败: '+e.message); return false; }
}
document.getElementById('tankListLoadBtn').addEventListener('click', ()=>{
  const key = document.getElementById('tankListSelect').value;
  loadTankListAll(list=>{
    if(list && list[key]) loadTankFromList(key);
    else pushHint('请先点击「载入」刷新列表，或该条目不存在');
  });
});
document.getElementById('tankListSaveBtn').addEventListener('click', ()=>{
  saveToTankList();
});
document.getElementById('tankListNewBtn').addEventListener('click', ()=>{
  // fresh default design with a unique id — user renames it via 名称 框 then hits 保存 to add it.
  const base = state.id === 'new_tank' ? 'new_tank' : state.id.replace(/_\d+$/, '');
  let n = 1; let candidate = base + '_1';
  while(tankListCache && tankListCache[candidate]){ n++; candidate = base + '_' + n; }
  applyTankData({
    id: candidate,
    traverseLimit: 180,
    maxSpeed: 120, turnRate: 2.0, turretTurnRate: 2.2,
    hp: 100, penetration: 120, damage: 34, reload: 1.3, heightClass: 'medium',
    barrel: { len:120, width:18, muzzle:'none', evac:{ style:'ring', pos:30 }, jacket:{ len:0, pos:45 } }
    // no hull/turret keys => keeps designer default shapes
  });
  populateTankListSelect(tankListCache || {});
  pushHint('已新建坦克 "'+candidate+'" — 已在顶部下拉选中，编辑后在名称框改好名字，点击「保存」即添加到列表');
});
document.getElementById('tankListDeleteBtn').addEventListener('click', ()=>{
  const key = document.getElementById('tankListSelect').value;
  if(!tankListCache){ pushHint('尚未载入 tanks/ 列表'); return; }
  if(!(key in tankListCache)){ pushHint('列表中没有该条目'); return; }
  if(!confirm(`从 tanks/ 中删除「${key}」？`)) return;
  delete tankListCache[key];
  populateTankListSelect(tankListCache);

  deleteTank(key, ok => {
    if(ok) pushHint(`已从 tanks/ 删除 ${key}.json`);
    else pushHint(`服务器删除失败 — 请手动删除 tanks/${key}.json`);
  });
});
function saveToTankList(){
  const out = buildExport();
  // §4.225：入库前自检——不通过就停在面板提示，不发请求、不降级下载（否则非法 JSON 会被当成「保存失败」下载出去）
  const v = validateTank(out);
  if(!v.ok){ pushHint(`导出未通过契约校验，未保存：${v.errors.join('；')}`, 6000); return; }
  if(tankListCache){ tankListCache[out.id] = out; populateTankListSelect(tankListCache); }
  // 单文件原子写（POST /api/tanks/<id>）；失败降级下载单条目
  saveTankEntry(out.id, out, ok => {
    if(ok){
      pushHint(`已保存 tanks/${out.id}.json`);
    } else {
      downloadTankFile(out.id, out);
      pushHint(`服务器保存失败，已下载 ${out.id}.json — 请手动放入 tanks/ 目录`);
    }
  });
}

// ================= init =================
syncArmorInputsFromState();
document.getElementById('barrelEvacStyle').value = state.barrel.evac.style;
document.getElementById('barrelEvac').value = state.barrel.evac.pos;
document.getElementById('jacketLen').value = state.barrel.jacket.len;
document.getElementById('jacketPos').value = state.barrel.jacket.pos;
document.getElementById('mantletPreset').value = state.barrel.mantlet.style;
document.getElementById('mantletPos').value = state.barrel.mantlet.pos;
document.getElementById('mantletWid').value = state.barrel.mantlet.width;
document.getElementById('trackWidthInput').value = state.trackWidth;
document.getElementById('textureSelect').value = state.texture;
syncSpriteInputs();
// 序 8 ⑤（§4.232）：武器面板首帧渲染（下拉选项与参数行）
_syncWeaponPanelUI();
updateTrackRanges();
// #Z1/A2（2026-10-22 B6）：网格吸附按钮此前**没有任何监听**（全文 snapToggleBtn 零命中），
// 按钮文案恒为「网格吸附 关」。现补 click 监听 + 状态同步（含 .active 高亮）。
(function(){
  const btn = document.getElementById('snapToggleBtn');
  if(!btn) return;
  const sync = () => {
    btn.textContent = '网格吸附 ' + (snapToGrid ? '开' : '关');
    btn.classList.toggle('active', snapToGrid);
  };
  btn.addEventListener('click', () => {
    snapToGrid = !snapToGrid;
    sync();
    pushHint('网格吸附 ' + (snapToGrid ? '已开启（对齐整数格）' : '已关闭'));
  });
  sync();
})();
setMode('data');   // #Z1/C：默认落在「数据」Tab（画布只读），顶点编辑需显式切到装甲模型
updateZoomReadout();
// 预先载入 tanks/ 列表，让顶部「坦克列表」下拉立即可用。
loadTankListAll(list=>{ if(list) populateTankListSelect(list); });
resize();
renderEdgeLists();
})();
