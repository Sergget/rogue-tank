// 浏览器集成测试（#F7 2026-09-20 特性补全）：在真实 Edge (channel=msedge, headless) 中验证
// tank_battle.html 的（A）主武器各类型实战（standard / double_barrel 空格齐射 / autocannon 连发+热量 /
// railgun 单发）（B）副武器 F 击发（mortar 曲射 / rocket burst / missile 锁定发射 / mine_layer 雷场生成）
// （C）主动技能实战效果（artillery 呼叫+落弹伤害 / shield 吸收池 / overdrive 装填归零）
// （D）商店整备购买结算（升级扣点+记录 / 复活加购 / 升级作用于开局）。
// 敌人 AI / Boss 深层行为不在浏览器覆盖（Node 侧 test-ai.js / test-boss.js 覆盖）。
// 用法: node scripts/test-browser-r4.cjs
'use strict';
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright-core');
const { launchBrowser } = require('./lib/browser-launch.cjs');

const ROOT = path.join(__dirname, '..');
const DEFAULT_PORT = 8000;
const ALT_PORT = 8125;
const BASE_PROBE = `http://127.0.0.1:${DEFAULT_PORT}/`;
const API_PROBE = `http://127.0.0.1:${DEFAULT_PORT}/api/tanks`;

const FAILS = [];
function check(name, cond, detail) {
  const ok = !!cond;
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ' | ' + detail : ''}`);
  if (!ok) FAILS.push(name);
}

function probeOk(url, timeoutMs = 1200) {
  return new Promise(resolve => {
    const req = http.get(url, res => { res.resume(); resolve(true); });
    req.setTimeout(timeoutMs, () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

function probeOurApi(url, timeoutMs = 1500) {
  return new Promise(resolve => {
    const req = http.get(url, res => {
      let body = '';
      res.on('data', c => { body += c; });
      res.on('end', () => { try { JSON.parse(body); resolve(true); } catch { resolve(false); } });
    });
    req.setTimeout(timeoutMs, () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

function startServer(port) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let log = '';
    child.stdout.on('data', d => { log += d; });
    child.stderr.on('data', d => { log += d; });
    const url = `http://127.0.0.1:${port}/api/tanks`;
    const deadline = Date.now() + 10000;
    const poll = async () => {
      if (await probeOurApi(url, 800)) { resolve(child); return; }
      if (child.exitCode !== null) { reject(new Error(`server.js exited early (code ${child.exitCode})\n${log}`)); return; }
      if (Date.now() > deadline) { reject(new Error(`server.js not ready on :${port} within 10s\n${log}`)); return; }
      setTimeout(poll, 500);
    };
    poll();
  });
}

function realErrorsOf(errs) {
  return errs.filter(e => !String(e).includes('Failed to load resource'));
}

const waitFor = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  let child = null;
  let browser = null;
  try {
    let base = null;
    if (await probeOk(BASE_PROBE) && await probeOurApi(API_PROBE)) {
      base = `http://127.0.0.1:${DEFAULT_PORT}`;
      console.log(`[server] reuse existing: ${base}`);
    } else if (await probeOk(BASE_PROBE)) {
      base = `http://127.0.0.1:${ALT_PORT}`;
      console.log(`[server] :${DEFAULT_PORT} occupied by foreign service, spawning on :${ALT_PORT}`);
      child = await startServer(ALT_PORT);
      console.log(`[server] spawned: ${base}`);
    } else {
      base = `http://127.0.0.1:${DEFAULT_PORT}`;
      console.log(`[server] spawning on :${DEFAULT_PORT}`);
      child = await startServer(DEFAULT_PORT);
      console.log(`[server] spawned: ${base}`);
    }

    browser = await launchBrowser(chromium);
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.bringToFront();   // 2026-11-02：整链顺序跑时防后台标签节流/失焦
    const errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));

    await page.goto(`${base}/tank_battle.html`, { waitUntil: 'load', timeout: 30000 });
    await waitFor(1500);

    // ---- 存档 + 局外链路：Home → loadout → 商店（购买结算）→ START RUN → map → battle ----
    const tankResp = await fetch(`${base}/api/tanks`);
    const tanks = await tankResp.json();
    const tankIds = Object.keys(tanks || {});
    check('api/tanks 返回至少 1 辆坦克（r4）', tankIds.length > 0, `count=${tankIds.length}`);
    // 2026-12-26（序 8 ⑤ §4.231）：首发 8 台核心档落盘后列表首台变成 2S19（自行火炮，装填 3.0s），
    //   而 A 段的连发时序断言按 1.5s 装填标定（reloadMult 0.25 × 1.5s ≈ 0.375s/发）⇒ 固定选 Leopard 1；
    //   列表里没有它时退到第一台非自行火炮。
    const tankId = tankIds.includes('Leapard_1') ? 'Leapard_1'
      : (tankIds.find(id => !(tanks[id] && tanks[id].weapons && tanks[id].weapons.primary
        && tanks[id].weapons.primary.type === 'howitzer')) || tankIds[0]);
    const slotId = 'e2e-r4-slot';
    const savesMetaKey = 'rogue-tank-saves-meta';
    const slotKey = 'rogue-tank-save:' + slotId;

    await page.evaluate(({ savesMetaKey, slotKey, slotId, tankId }) => {
      localStorage.setItem(savesMetaKey, JSON.stringify({
        activeSaveId: slotId,
        saves: [{ id: slotId, name: 'E2E-R4', updatedAt: 1 }]
      }));
      localStorage.setItem(slotKey, JSON.stringify({
        version: 1, points: 0, upgrades: {}, stats: { runs: 0, kills: 0 },
        selectedTankId: tankId, ammoLoadout: ['ap', 'he'],
        bonusRevives: 0, difficultyLevel: 0, settings: {}
      }));
    }, { savesMetaKey, slotKey, slotId, tankId });
    await page.reload({ waitUntil: 'load', timeout: 30000 });
    await waitFor(1200);

    // 主世界注入（必须在 reload 之后：reload 会重建页面，注入随之丢失）：
    // 包装全局函数截获 IIFE 闭包对象（cam/流动状态/玩家命中弹）
    await page.addScriptTag({ content: `
      (() => {
        const origGen = window.generateRun, origTrans = window.transition,
              origVB = window.viewBounds, origHit = window.resolveHit;
        window.__shellHits = [];
        window.generateRun = function(...a){ const r = origGen.apply(this, a); window.__lastRun = r; return r; };
        window.transition = function(f, ...a){ window.__flow = f; return origTrans.apply(this, [f, ...a]); };
        window.viewBounds = function(c, ...a){ window.__cam = c; return origVB.apply(this, [c, ...a]); };
        window.resolveHit = function(s, t, h, ab){
          const r = origHit.apply(this, [s, t, h, ab]);
          if (s && s.shooter && s.shooter.id === 'player')
            window.__shellHits.push({ key: s.ammoKey || null });
          return r;
        };
        window.__dbg = {
          get flow(){ return window.__flow; }, get cam(){ return window.__cam; },
          get run(){ return window.__lastRun; }, get shots(){ return window.__shots; }
        };
        // 发射事件计数：炮弹命中/出界后即从 shells 移除（瞬时长度不可靠，尤其敌人贴近时），
        // 改为包装发射函数累计「玩家确实击发过几次」。
        // 注意**必须过滤 shooter**：firePrimaryShell/fireActiveSecondary 也服务于敌方/友军 AI
        //（主循环 AI 段直接调 fireTank），不过滤会把敌方射击算到玩家头上（实测「空格 1 发」偶发 2 发）。
        window.__shots = { primary: 0, secondary: 0 };
        const origPrimary = window.firePrimaryShell, origSecFire = window.fireActiveSecondary;
        if (origPrimary) window.firePrimaryShell = function(sh, ...a){
          if (sh && sh.id === 'player') window.__shots.primary++;
          return origPrimary.apply(this, [sh, ...a]);
        };
        if (origSecFire) window.fireActiveSecondary = function(sh, ...a){
          if (sh && sh.id === 'player') window.__shots.secondary++;
          return origSecFire.apply(this, [sh, ...a]);
        };
        // 雷场生成枚数：地雷触发半径 45px，若目标就站在雷场里会被立即引爆，
        // 用「存活地雷数」会少算，故直接统计 spawnMine 真实调用次数
        window.__minesSpawned = 0;
        const origSpawnMine = window.spawnMine;
        if (origSpawnMine) window.spawnMine = function(...a){ window.__minesSpawned++; return origSpawnMine.apply(this, a); };
      })();
    `});

    const entered = await page.evaluate(() => {
      const btn = document.querySelector('.enter-btn');
      if (!btn) return false;
      btn.click();
      return true;
    });
    check('Home 显示存档卡片并可点击进入（r4）', entered);
    await page.waitForFunction(() => window.__dbg && window.__dbg.flow && window.__dbg.flow.state === 'loadout', null, { timeout: 8000 });

    // ---- D：商店整备购买结算（loadout ⇄ shop）----
    await page.evaluate(() => document.getElementById('loadShopBtn').click());
    await page.waitForFunction(() => window.__dbg && window.__dbg.flow && window.__dbg.flow.state === 'shop', null, { timeout: 5000 });
    // D1：25 点恰可购买 hp_up（cost 25；pen_up/dmg_up 30 不可买）→ 点数扣减 + 升级记录 + UI 刷新
    const buyRes = await page.evaluate(() => {
      const p = window.__TEST__.profile();
      p.points = 25;
      window.__TEST__.rerenderShop();
      const cards = Array.from(document.querySelectorAll('#shopUpgradeList .shop-card'));
      const buyable = cards.filter(c => !c.classList.contains('off'));
      const name = buyable.length ? ((buyable[0].querySelector('.sname span') || {}).textContent || null) : null;
      if (buyable.length) buyable[0].click();
      const after = window.__TEST__.profile();
      return {
        buyable: buyable.length, name,
        points: after.points, hpUp: (after.upgrades || {}).hp_up,
        ptsText: document.getElementById('shopPoints').textContent
      };
    });
    check('商店购买结算：25 点购 hp_up → 点数归零 + 升级 Lv1 + UI 刷新',
      buyRes.name === '车体耐久' && buyRes.buyable >= 1 && buyRes.points === 0 && buyRes.hpUp === 1 &&
      /0/.test(buyRes.ptsText), JSON.stringify(buyRes));
    // D2：复活加购（cost 40）→ bonusRevives +1 + 点数扣减
    const reviveRes = await page.evaluate(() => {
      const p = window.__TEST__.profile();
      p.points = 120;
      window.__TEST__.rerenderShop();
      const btn = document.querySelector('#shopReviveRow button');
      const disabled0 = !btn || btn.disabled;
      if (btn && !btn.disabled) btn.click();
      const after = window.__TEST__.profile();
      return { disabled0, revives: after.bonusRevives, points: after.points };
    });
    check('商店复活加购：40 点 → bonusRevives +1 且点数扣减',
      reviveRes.disabled0 === false && reviveRes.revives === 1 && reviveRes.points === 80, JSON.stringify(reviveRes));
    await page.evaluate(() => document.getElementById('shopLoadoutBtn').click());
    await page.waitForFunction(() => window.__dbg && window.__dbg.flow && window.__dbg.flow.state === 'loadout', null, { timeout: 5000 });
    check('商店返回 loadout', true);

    await page.evaluate(() => document.getElementById('loadStartBtn').click());
    // #N5（2026-10-10）：出击直接进 battle（map 中转屏已移除）——strip 节点生成 ~0.4s
    await page.waitForFunction(() => window.__dbg && window.__dbg.flow && window.__dbg.flow.state === 'battle', null, { timeout: 20000 });
    const battleState = await page.evaluate(() => window.__TEST__.flowState());
    check('#N5: START RUN → battle（直达，无 map 中转）', battleState === 'battle', `state=${battleState}`);
    await waitFor(800);

    // D3：商店升级作用于开局（hp_up Lv1 → stats.maxHp ≥ base + 10）
    const hpBoost = await page.evaluate(() => {
      const p = entities.find(e => e.id === 'player');
      return { maxHp: p.stats.maxHp, baseMaxHp: p.base.maxHp, diff: p.stats.maxHp - p.base.maxHp };
    });
    check('商店升级作用于开局：maxHp ≥ base + 10', hpBoost.diff >= 10, JSON.stringify(hpBoost));

    // 开火前置：清装填/压制/双管就绪/副武器冷却（测试作弊，帧内必可开火）
    const fireReady = () => page.evaluate(() => {
      const p = entities.find(e => e.id === 'player');
      p.reloadT = 0; p.immobT = 0; p.secondaryReloadT = 0;
      p.invulnT = 9999;   // 夹具：本链只验证玩家输出，敌人不还击也不允许把玩家打死
      // 夹具：全体敌人冻结（不移动/不还击/不可击杀）。敌方 AI 会自主开火（主循环 AI 段
      // 直接调 fireTank），既污染发射计数，也可能在长链中把玩家打死造成假失败。
      for (const e of entities) {
        if (e.team !== 'enemy') continue;
        e.stats.maxHp = 1e6; e.hp = 1e6; e.immobT = 9999; e.reloadT = 9999;
      }
      // 双管就绪表仅在当前主武器确为 double_barrel 时保留（否则清掉，防单管武器走双管路径被拒）；
      // 注意**不**清 _rocketBurst/_missileLock 等武器自身状态——清掉会破坏 burst 链与锁定语义
      const isDb = !!(p.weapons && p.weapons.primary && p.weapons.primary.type === 'double_barrel');
      if (!isDb) p._dbState = null;
      else if (p._dbState) { p._dbState.ready.fill(true); p._dbState.loadT.fill(0); }
      return true;
    });
    const shellsLen = () => page.evaluate(() => window.__TEST__.shells().length);
    const shotsNow = () => page.evaluate(() => ({ primary: window.__shots.primary, secondary: window.__shots.secondary }));
    const primaryType = () => page.evaluate(() => entities.find(e => e.id === 'player').weapons.primary.type);
    // 敌人右前方放置 + 屏幕坐标（炮塔追踪鼠标）
    // 2026-10-30：遭遇节点由波次导演投送（telegraph 2s 后首波落地）——进入 battle 的同一拍
    //   可能一个敌人都没有，直接取 en 会 undefined。先等首波，再放置。
    const waitForEnemy = () => page.waitForFunction(
      () => (typeof entities !== 'undefined') && entities.some(e => e.team === 'enemy' && e.hp > 0),
      null, { timeout: 15000 }).catch(() => {});
    const placeEnemy = async (dx) => {
      await waitForEnemy();
      return page.evaluate(([dx]) => {
      const p = entities.find(e => e.id === 'player');
      const en = entities.find(e => e.team === 'enemy' && e.hp > 0) || entities.find(e => e.team === 'enemy');
      en.x = p.x + dx; en.y = p.y;
      // 夹具：敌人巨大血量（不可击杀——否则敌方全灭触发清场 isClearing，主循环整块跳过开火轮询，
      // 后续段"不开火"全是假失败）+ 冻结且不还击（reloadT 极大，防玩家中途战死）
      en.stats.maxHp = 1e6; en.hp = 1e6; en.immobT = 9999; en.reloadT = 9999;
      return { x: en.x, y: en.y, maxHp: en.stats.maxHp };
      }, [dx]);
    };
    const mouseTo = async (wx, wy) => {
      const scr = await page.evaluate(([wx, wy]) => {
        const s = worldToScreen(window.__dbg.cam, wx, wy);
        return [s.x, s.y];
      }, [wx, wy]);
      await page.mouse.move(scr[0], scr[1]);
      await waitFor(300);
    };

    // ---- A：主武器各类型实战（判据=发射事件计数：敌人贴近时炮弹命中后立即离开 shells） ----
    await fireReady();
    const pe = await placeEnemy(220);
    await mouseTo(pe.x, pe.y);
    {
      const s0 = (await shotsNow()).primary;
      const t1 = await primaryType();
      // 默认主炮可能是双管（车型配置）——按类型给出对应期望发射数（单管 1 / 双管齐射 2）
      const expect1 = (t1 === 'double_barrel') ? 2 : 1;
      // 2026-12-24：抗长帧。原实现固定「按住 200ms + 等 150ms」，在首波落地后的长帧里会被整段吞掉
      //   （实测无头软件渲染下主循环 650ms 内一帧都没跑：空格 keydown 到达页面，但开火轮询没执行
      //   ⇒ shots=0）。改为「短按 → 查计数 → 最多 8 次」，**语义不变**（空格击发恰好 expect1 发）：
      //   单管装填 ≥1.5s，240ms 一次的短按不会连发；双管齐射一次出 2 发，计数一到即停。
      let fired = 0;
      for (let i = 0; i < 8 && fired === 0; i++) {
        await page.keyboard.down(' ');
        await waitFor(120);
        await page.keyboard.up(' ');
        await waitFor(120);
        fired = (await shotsNow()).primary - s0;
      }
      await waitFor(150);
      const s1 = (await shotsNow()).primary;
      const rej = await page.evaluate(() => { const p = entities.find(e => e.id === 'player'); return p._lastFireReject || null; });
      check(`A1 默认主炮（${t1}）：空格击发 → 发射 ${expect1} 发`, s1 - s0 === expect1, `type=${t1} shots=${s1 - s0} reject=${rej}`);
    }
    {
      // 序 8 ⑤（§4.232）：主武器安装卡已下架——主武器各类型改由 installPrimaryWeapon 直接装型
      await page.evaluate(() => { installPrimaryWeapon(entities.find(e => e.id === 'player'), 'double_barrel'); });
      await fireReady();
      const s0 = (await shotsNow()).primary;
      // 2026-12-26（序 8 ⑤ §4.231）：抗长帧——原实现固定「按住 200ms + 等 150ms」，主循环一帧都没跑时
      //   空格 keydown 到达页面但开火轮询没执行 ⇒ shots=0。改为「短按 → 查计数 → 最多 8 次」，语义不变
      //   （一次齐射恰好 2 发；换管 0.8s 内的后续短按不会连发）。
      let fired = 0;
      for (let i = 0; i < 8 && fired === 0; i++) {
        await page.keyboard.down(' ');
        await waitFor(120);
        await page.keyboard.up(' ');
        await waitFor(120);
        fired = (await shotsNow()).primary - s0;
      }
      await waitFor(150);
      const s1 = (await shotsNow()).primary;
      const db = await page.evaluate(() => {
        const p = entities.find(e => e.id === 'player');
        return { type: p.weapons.primary.type, count: p._dbState ? p._dbState.count : null };
      });
      check('A2 double_barrel：空格齐射 2 发（两管都就绪，#F2 接线）',
        db.type === 'double_barrel' && db.count === 2 && s1 - s0 === 2, `type=${db.type} count=${db.count} shots=${s1 - s0}`);
    }
    {
      // 序 8 ⑤（§4.232）：主武器安装卡已下架——主武器各类型改由 installPrimaryWeapon 直接装型
      await page.evaluate(() => { installPrimaryWeapon(entities.find(e => e.id === 'player'), 'autocannon'); });
      await fireReady();
      const s0 = (await shotsNow()).primary;
      // 2026-12-26（序 8 ⑤ §4.231）：抗首发延迟——原实现固定按住 400ms，而机炮间隔 = reloadMult 0.25
      //   × 1.5s = 0.375s ⇒ 首发只要晚 25ms，窗口里就只剩 1 发。改为「按住 → 查计数 → 最多 10 次」，
      //   语义不变（按住连发 ≥2 发且热量积累）。
      let fired = 0;
      await page.keyboard.down(' ');
      for (let i = 0; i < 10 && fired < 2; i++) {
        await waitFor(200);
        fired = (await shotsNow()).primary - s0;
      }
      await page.keyboard.up(' ');
      await waitFor(120);
      const s1 = (await shotsNow()).primary;
      const heat = await page.evaluate(() => entities.find(e => e.id === 'player').heatPct);
      // autocannon 装填 = reloadMult 0.25 × 1.5s ≈ 0.375s/发 → 按住期间打出第 2 发即「连发」成立
      check('A3 autocannon：空格按住连发（≥2 发）且热量积累（heatPct>0）',
        s1 - s0 >= 2 && heat && heat > 0, `shots=${s1 - s0} heatPct=${heat}`);
    }
    {
      // 序 8 ⑤（§4.232）：主武器安装卡已下架——主武器各类型改由 installPrimaryWeapon 直接装型
      await page.evaluate(() => { installPrimaryWeapon(entities.find(e => e.id === 'player'), 'railgun'); });
      await fireReady();
      const s0 = (await shotsNow()).primary;
      await page.keyboard.down(' ');
      await waitFor(200); await page.keyboard.up(' ');
      await waitFor(150);
      const s1 = (await shotsNow()).primary;
      const tp = await primaryType();
      check('A4 railgun：直接装型生效 + 空格单发', tp === 'railgun' && s1 - s0 === 1, `type=${tp} shots=${s1 - s0}`);
    }

    // ---- B：副武器 F 击发（五类）----
    {
      await page.evaluate(() => window.__TEST__.giveCard('weapon_secondary_mortar'));
      await fireReady();
      const en3 = await placeEnemy(600);   // 目标放远：曲射弹飞行时间长，便于在 shells 里观察到 isArc
      await mouseTo(en3.x, en3.y);
      await page.keyboard.down('f'); await waitFor(250); await page.keyboard.up('f');
      await waitFor(200);
      const arc = await page.evaluate(() => {
        const s = window.__TEST__.shells();
        const pl = entities.find(e => e.id === 'player');
        return { arc: s.some(x => x.isArc), shells: s.length, sec: (pl.weapons.secondary || {}).type,
                 secT: +(pl.secondaryReloadT || 0).toFixed(2) };
      });
      check('B1 mortar：F 击发 → 曲射炮弹（isArc）入 shells 且装填启动',
        arc.arc && arc.secT > 0,
        `arc=${arc.arc} shells=${arc.shells} sec=${arc.sec} secT=${arc.secT}`);
    }
    {
      await page.evaluate(() => window.__TEST__.giveCard('weapon_secondary_rocket'));
      await fireReady();
      await page.keyboard.down('f'); await waitFor(250); await page.keyboard.up('f');
      await waitFor(200);
      // 注：__shots.secondary 计数的是「击发尝试」（含被装填门控拒绝的帧），
      // 因此这里以「装填启动 / burst 队列建立」作为真实发射证据
      const k1 = await page.evaluate(() => {
        const pl = entities.find(e => e.id === 'player');
        return { secT: +(pl.secondaryReloadT || 0).toFixed(2), burst: !!pl._rocketBurst, sec: (pl.weapons.secondary || {}).type };
      });
      check('B2 rocket：F 击发 → 装填启动 + burst 链建立',
        k1.sec === 'rocket' && (k1.secT > 0 || k1.burst), JSON.stringify(k1));
    }
    {
      await page.evaluate(() => window.__TEST__.giveCard('weapon_secondary_missile'));
      await fireReady();
      const en2 = await placeEnemy(260);
      await mouseTo(en2.x, en2.y);
      const s0 = (await shotsNow()).secondary;
      // 按住 250ms 才松手：同时回归「激活是开关、不得被逐帧轮询翻转」——此前每帧翻转，
      // 松手后的状态取决于帧数奇偶（约一半概率停在已取消）
      await page.keyboard.down('f');
      await waitFor(120);
      const midHold = await page.evaluate(() => !!entities.find(e => e.id === 'player')._missileActivated);
      await waitFor(130); await page.keyboard.up('f');
      const activated = await page.evaluate(() => !!entities.find(e => e.id === 'player')._missileActivated);
      await waitFor(2800);              // lockSeconds 1.0 + 飞行
      const s1 = (await shotsNow()).secondary;
      const stillLocking = await page.evaluate(() => !!entities.find(e => e.id === 'player')._missileActivated);
      check('B3 missile：F 激活 → 锁定 1s 自动发射（按住期间不被逐帧轮询翻转）',
        activated && midHold && (s1 - s0 >= 1 || stillLocking === false),
        `activated=${activated} midHold=${midHold} shots=${s1 - s0} stillLocking=${stillLocking}`);
    }
    {
      await page.evaluate(() => window.__TEST__.giveCard('weapon_secondary_mine_layer'));
      await fireReady();
      const dStart = await page.evaluate(() => window.deployables.filter(d => d.isMine).length);
      const spawn0 = await page.evaluate(() => window.__minesSpawned);
      // B4a（#F7 回归）：**按住** F 400ms 只算一次边沿——此前 mine_layer 走主循环逐帧轮询，
      // 一次按住会跨帧连走「预形态 → 确认」（一按即预约完成，预形态名存实亡）
      await page.keyboard.down('f'); await waitFor(400); await page.keyboard.up('f');
      await waitFor(150);
      const held = await page.evaluate(() => ({
        pv: !!window.__TEST__.mineFieldPreview(), pend: window.__TEST__.pendingMineFields()
      }));
      check('B4a mine_layer：按住 F 只走一次边沿（仅显示预形态，未预约）',
        held.pv && held.pend === 0, `preview=${held.pv} pending=${held.pend}`);
      await page.keyboard.press('f'); await waitFor(150);   // 第二次 F：确认预约
      const pending1 = await page.evaluate(() => window.__TEST__.pendingMineFields());
      await waitFor(4800);              // mineFieldDelay 4s
      const suspended = await page.evaluate(() => ({
        pend: window.__TEST__.pendingMineFields(),
        mines: window.deployables.filter(d => d.isMine).length,
        spawned: window.__minesSpawned
      }));
      check('B4 mine_layer：两次 F 预约 → 4s 后端雷场生成（预约清空 + 整场 ≥3 枚）',
        pending1 === 1 && suspended.pend === 0 && suspended.spawned - spawn0 >= 3,
        `pending=${pending1} → ${suspended.pend} 生成 ${suspended.spawned - spawn0} 枚 存活 ${dStart}→${suspended.mines}`);
      // B4b（#F5 用户反馈核心）：地雷触爆必须造成真实伤害——把敌人移到第一枚地雷上
      const mineHit = await page.evaluate(() => {
        const mine = window.deployables.filter(d => d.isMine)[0];
        if (!mine) return null;
        const en = entities.find(e => e.team === 'enemy' && e.hp > 0) || entities.find(e => e.team === 'enemy');
        if (!en) return null;
        const before = en.hp;
        en.x = mine.x; en.y = mine.y;
        return { before };
      });
      await waitFor(1400);
      const mineAfter = await page.evaluate(() => {
        const en = entities.find(e => e.team === 'enemy' && e.hp > 0) || entities.find(e => e.team === 'enemy');
        return { hp: en ? en.hp : 0, alive: !!en && en.hp > 0 };
      });
      check('B4b 地雷触爆对敌人造成伤害（#F5 核心）',
        !!mineHit && (!mineAfter.alive || mineAfter.hp < mineHit.before),
        `before=${mineHit ? mineHit.before.toFixed(1) : 'n/a'} after=${mineAfter.hp.toFixed(1)} alive=${mineAfter.alive}`);
    }

    // ---- C：主动技能实战效果 ----
    // #U41（2026-10-19）：G/H 专属键退役——技能触发统一走技能池数字键（同 C3 overdrive 路径）
    {
      await page.evaluate(() => window.__TEST__.giveCard('artillery_strike'));
      const en = await placeEnemy(200);
      await mouseTo(en.x, en.y);
      const artySlot = await page.evaluate(() => {
        const p = entities.find(e => e.id === 'player');
        const keys = (p.cardEffects || []).filter(ef => ef && ef.type === 'ability' && ef.key)
          .map(ef => ef.key).filter((k, i, a) => a.indexOf(k) === i);
        return keys.indexOf('artillery');
      });
      if (artySlot < 0) throw new Error('artillery 不在技能池（artillery_strike 卡未生效）');
      const st0 = await page.evaluate(() => window.__TEST__.strikes().length);
      await page.keyboard.press(String(artySlot + 1));
      await waitFor(200);
      const st1 = await page.evaluate(() => window.__TEST__.strikes().length);
      await waitFor(400);
      // 落点由呼叫瞬间的鼠标世界点决定（相机会随后移动，落点会与敌人位置有偏差）
      // ——直接把敌人搬到落点上做伤害验证（与 B4b 同思路，稳定且真实验证 AOE 结算）
      const strikePos = await page.evaluate(() => {
        const st = window.__TEST__.strikes();
        const en = entities.find(e => e.team === 'enemy' && e.hp > 0) || entities.find(e => e.team === 'enemy');
        const before = en ? en.hp : 0;
        if (st.length && en) { en.x = st[0].x; en.y = st[0].y; }
        return { sx: st.length ? st[0].x : null, sy: st.length ? st[0].y : null, before };
      });
      await waitFor(3200);   // delay 2.5 + 落弹
      const hp = await page.evaluate(() => {
        const en = entities.find(e => e.team === 'enemy' && e.hp > 0) || entities.find(e => e.team === 'enemy');
        return { hp: en.hp, maxHp: en.stats.maxHp };
      });
      const posTxt = strikePos.sx === null ? 'strike=none'
        : `strike=(${strikePos.sx.toFixed(0)},${strikePos.sy.toFixed(0)})`;
      check('C1 artillery：技能池数字键呼叫 → strikes +3 登记 + 落弹后敌人掉血',
        st1 - st0 >= 3 && hp.hp < strikePos.before,
        `strikes ${st0}→${st1} hp ${strikePos.before.toFixed(1)}→${hp.hp.toFixed(1)} ${posTxt}`);
    }
    {
      await page.evaluate(() => window.__TEST__.giveCard('tactical_shield'));
      // #U41：H 专属键退役——shield 经技能池数字键触发（owned 序列动态定位）
      const shieldSlot = await page.evaluate(() => {
        const p = entities.find(e => e.id === 'player');
        const keys = (p.cardEffects || []).filter(ef => ef && ef.type === 'ability' && ef.key)
          .map(ef => ef.key).filter((k, i, a) => a.indexOf(k) === i);
        return keys.indexOf('shield');
      });
      if (shieldSlot < 0) throw new Error('shield 不在技能池（tactical_shield 卡未生效）');
      await page.keyboard.press(String(shieldSlot + 1));
      await waitFor(180);
      const sh = await page.evaluate(() => {
        const p = entities.find(e => e.id === 'player');
        return p.shield ? { hp: p.shield.hp, t: p.shield.t } : null;
      });
      check('C2 shield：技能池数字键展开 → 吸收池 hp>0 且存活', sh && sh.hp > 0 && sh.t > 0, JSON.stringify(sh));
    }
    {
      await page.evaluate(() => window.__TEST__.giveCard('super_reload'));
      await fireReady();
      await page.evaluate(() => { entities.find(e => e.id === 'player').reloadT = 5; });
      // #H3（2026-09-21）：V 键删除——超装填经技能池数字键触发（与正式游戏同路径）。
      // owned 序列 = cardEffects ability 键去重（C1/C2 已给 artillery/shield 卡）→ 动态定位
      // overdrive 的槽位后按对应数字键（不写死 1，避免前文卡序耦合）。
      const slotIdx = await page.evaluate(() => {
        const p = entities.find(e => e.id === 'player');
        const keys = (p.cardEffects || []).filter(ef => ef && ef.type === 'ability' && ef.key)
          .map(ef => ef.key).filter((k, i, a) => a.indexOf(k) === i);
        return keys.indexOf('overdrive');
      });
      if (slotIdx < 0) throw new Error('overdrive 不在技能池（super_reload 卡未生效）');
      await page.keyboard.press(String(slotIdx + 1));
      await waitFor(150);
      const od = await page.evaluate(() => {
        const p = entities.find(e => e.id === 'player');
        return { reloadT: p.reloadT, cd: (p.abilityCds || {}).overdrive };
      });
      check('C3 overdrive：技能池数字键 → 装填归零 + 冷却入池（>0）', od.reloadT === 0 && od.cd && od.cd > 0, JSON.stringify(od));
    }

    // ---- E：#H1~#H4 修复回归（2026-09-30）----
    // E1 #H2：布雷器装填门控 + 余量裁剪（旧实现确认后不入冷却、可无冷却连点；且 mineFieldCount(5)
    //    被 mineMax(3) 钳死 + 「existing+n>cap」判据导致首轮之后所有雷场 100% 静默丢弃）。
    {
      await fireReady();
      await page.evaluate(() => { entities.find(e => e.id === 'player').secondaryReloadT = 0; window.deployables.length = 0; });
      const b1 = await page.evaluate(() => document.getElementById('btnF').click());
      await waitFor(150);
      const b2 = await page.evaluate(() => document.getElementById('btnF').click());
      await waitFor(150);
      const st1 = await page.evaluate(() => {
        const p = entities.find(e => e.id === 'player');
        return { pending: window.__TEST__.pendingMineFields(), reloadT: p.secondaryReloadT };
      });
      check('#H2 布雷确认后进入装填冷却（原恒为 0）', st1.pending === 1 && st1.reloadT > 0, JSON.stringify(st1));
      // 冷却中按 F 应被拒（不产生预形态）
      const b3 = await page.evaluate(() => document.getElementById('btnF').click());
      await waitFor(150);
      const st2 = await page.evaluate(() => window.__TEST__.mineFieldPreview());
      check('#H2 装填冷却中拒绝布雷（无预形态）', st2 === false, `preview=${st2}`);
      // 清空冷却与余量后可再次布设
      await page.evaluate(() => {
        const p = entities.find(e => e.id === 'player');
        p.secondaryReloadT = 0; window.deployables.length = 0;
      });
      const s0 = await page.evaluate(() => window.__minesSpawned);
      await page.evaluate(() => document.getElementById('btnF').click()); await waitFor(120);
      await page.evaluate(() => document.getElementById('btnF').click());
      await waitFor(4800);
      const s1 = await page.evaluate(() => ({ spawned: window.__minesSpawned, pending: window.__TEST__.pendingMineFields() }));
      check('#H2 第二次雷场可正常生成（旧实现恒为 0 新增）', s1.spawned > s0 && s1.pending === 0, `spawned ${s0} → ${s1.spawned}`);
    }
    // E2 #U41：G/H 专属键已彻底退役——btnG/btnH 元素不存在于 DOM，无任何重复入口可言
    {
      const dup = await page.evaluate(() => {
        const vis = id => { const e = document.getElementById(id); return e ? (e.style.display !== 'none') : null; };
        return {
          slots: window.__TEST__.skillSlots(),
          g: document.getElementById('btnG') ? 'present' : 'removed',
          h: document.getElementById('btnH') ? 'present' : 'removed'
        };
      });
      check('#U41 btnG 已从 DOM 移除（G 键专属通道退役）', dup.g === 'removed', JSON.stringify(dup));
      check('#U41 btnH 已从 DOM 移除（H 键专属通道退役）', dup.h === 'removed', JSON.stringify(dup));
    }
    // E3 #H3(b)：槽满后新技能弹「选槽位」面板，由玩家指定顶替；队列中后续技能继续弹
    {
      const owned0 = await page.evaluate(() => window.__TEST__.skillSlots().filter(Boolean).length);
      await page.evaluate(() => window.__TEST__.giveCard('ability_aps'));   // 第 4 个（此时 3 槽已满）
      await waitFor(300);
      const pk = await page.evaluate(() => ({
        open: window.__TEST__.skillSlotPickerOpen(),
        rows: document.querySelectorAll('#skillSlotPickerList .picker-row').length
      }));
      check('#H3(b) 槽满时新技能弹选槽位面板', owned0 >= 3 ? pk.open === true : pk.open === false, `owned=${owned0} ${JSON.stringify(pk)}`);
      if (pk.open) {
        const before = await page.evaluate(() => window.__TEST__.skillSlots().slice());
        await page.evaluate(() => window.__TEST__.pickSkillSlotRow(2));
        await waitFor(250);
        const after = await page.evaluate(() => ({ slots: window.__TEST__.skillSlots(), open: window.__TEST__.skillSlotPickerOpen() }));
        check('#H3(b) 玩家可指定顶替第 3 槽', after.slots[2] === 'aps' && after.slots[0] === before[0], JSON.stringify(after));
      }
      // 任意技能都可经 Shift+点击槽位改指 —— 直接验接口：把第 1 槽改指为 shield
      const reassign = await page.evaluate(() => window.__TEST__.assignSkillSlot(0, 'shield'));
      await waitFor(200);
      const slots2 = await page.evaluate(() => window.__TEST__.skillSlots());
      check('#H3(b) 槽位可循环复用（改指不产生重复入口）', reassign === true && slots2.filter(x => x === 'shield').length === 1, JSON.stringify(slots2));
    }
    // E4 #H4：数字键严格映射槽位，空槽不触发任何技能（旧实现回落 fallbackList 会误触发 deploy_cover）
    {
      const cleared = await page.evaluate(() => {
        const p = entities.find(e => e.id === 'player');
        p.abilityCds = {}; p.reloadT = 0; p.immobT = 0;
        // 清空第 3 槽制造「有技能但槽为空」的场景
        window.__TEST__.setSkillSlot(2, null);
        return window.__TEST__.skillSlots();
      });
      await page.keyboard.press('3'); await waitFor(300);
      const cdEmpty = await page.evaluate(() => JSON.parse(JSON.stringify(entities.find(e => e.id === 'player').abilityCds)));
      check('#H4 空槽按数字键不误触发任何技能', Object.keys(cdEmpty).length === 0, `slots=${JSON.stringify(cleared)} cd=${JSON.stringify(cdEmpty)}`);
      // 恢复第 3 槽为 aps 并验证命中
      await page.evaluate(() => { const p = entities.find(e => e.id === 'player'); p.abilityCds = {}; window.__TEST__.assignSkillSlot(2, 'aps'); });
      await page.keyboard.press('3'); await waitFor(300);
      const cdHit = await page.evaluate(() => JSON.parse(JSON.stringify(entities.find(e => e.id === 'player').abilityCds)));
      check('#H4 数字键 3 精确命中第 3 槽技能', Object.keys(cdHit).length === 1 && cdHit.aps !== undefined, JSON.stringify(cdHit));
    }

    // ---- F：#J 批次（2026-09-30 用户反馈三项）----
    // ---- F：#J 批次（2026-09-30 用户反馈三项）----
    // F1 #J1 雷场布设：
    //   2026-10-22（第五批，用户裁定「地雷总数不设上限，只设雷场」）后本用例的语义已变：
    //   · 雷场**槽位**默认 1（RULES.abilities.deploy_limits.mineFieldMaxDeploy），升级卡 +1/张、上限 3；
    //   · 地雷本身不设总数上限（旧 mineMax 已删除）——曾经「mineMax === 单场数导致第 2 轮全被丢」的
    //     原始缺陷已随上限删除而消失，故断言改为「槽位语义」：默认 1 槽时第 2 轮被拒，加卡后可再布。
    {
      await fireReady();
      // 雷场延时 RULES.abilities.deploy_limits.mineFieldDelay=4s；轮询到真正生成（上限 12s）再断言。
      const snapMines = () => page.evaluate(() => ({
        mines: window.deployables.filter(d => d.isMine).length
      }));
      const lay = async (baseline) => {
        await page.evaluate(() => { const p = entities.find(e => e.id === 'player'); p.secondaryReloadT = 0; });
        await page.evaluate(() => document.getElementById('btnF').click()); await waitFor(120);
        await page.evaluate(() => document.getElementById('btnF').click());
        let snap = await snapMines();
        for (let i = 0; i < 60 && snap.mines <= baseline; i++) {
          await waitFor(200);
          snap = await snapMines();
        }
        return snap;
      };
      await page.evaluate(() => { window.deployables.length = 0; });
      const r1 = await lay(0);
      check('#J1 第 1 轮雷场成功布设（空场、槽位 1/1）', r1.mines > 0,
        `第 1 轮 ${r1.mines} 枚地雷`);

      // 第 2 轮：槽位已满 ⇒ handleMineFieldF 直接 return（不产生预形态、不 push pendingMineFields）。
      //   用 pending/preview 账本判定「被拒绝」，不依赖雷数（敌人踩雷会让计数下降）。
      await page.evaluate(() => { const p = entities.find(e => e.id === 'player'); p.secondaryReloadT = 0; });
      await page.evaluate(() => document.getElementById('btnF').click()); await waitFor(120);
      await page.evaluate(() => document.getElementById('btnF').click());
      await waitFor(300);
      const slotRejected = await page.evaluate(() =>
        window.__TEST__.pendingMineFields() === 0 && window.__TEST__.mineFieldPreview() === false);
      check('#J1 默认 1 个雷场槽位：第 2 轮被拒绝（无预形态、无待生成雷场）', slotRejected,
        `pending=${await page.evaluate(() => window.__TEST__.pendingMineFields())} preview=${await page.evaluate(() => window.__TEST__.mineFieldPreview())}`);

      // 给 2 张「多雷场控制器」（1→2→3）后，第 2 轮应可正常布设。
      await page.evaluate(() => {
        window.__TEST__.giveCard('weapon_secondary_mine_slot');
        window.__TEST__.giveCard('weapon_secondary_mine_slot');
      });
      const r2 = await lay(r1.mines);
      check('#J1 持 2 张槽位卡后（1→3）可再布一轮', r2.mines > r1.mines,
        `第 2 轮 ${r2.mines} 枚（上一轮 ${r1.mines}）`);
    }
    // F2 序 8 ⑤（§4.232）：主武器安装卡已下架——卡池里没有，手工构造的安装效果也不施加
    {
      const r = await page.evaluate(() => {
        const p = entities.find(e => e.id === 'player');
        const before = p.weapons.primary.type;
        const rail = window.__TEST__.findCard('weapon_primary_railgun');
        const applied = window.__TEST__.applyCard({ id: 'x_primary_install', name: 'x', rarity: 'epic', maxStacks: 1,
          effects: [{ type: 'weapon', action: 'install', slot: 'primary', weaponType: 'standard', statOverrides: { pierce: 1 } }] });
        return { hasRail: !!rail, before: before, appliedLen: Array.isArray(applied) ? applied.length : -1, after: p.weapons.primary.type };
      });
      check('F2 主武器安装卡已下架：卡池无此卡', r.hasRail === false, JSON.stringify(r));
      check('F2 手工构造的主武器安装效果不施加（主武器与底盘固化）',
        r.appliedLen === 0 && r.after === r.before, JSON.stringify(r));
    }
    // F3 #J3 全屏幕渲染敌人：不再有视野距离剔除（远处敌人仍被绘制 / 可被命中）
    {
      const vis = await page.evaluate(() => {
        const p = entities.find(e => e.id === 'player');
        const far = entities.find(e => e.team === 'enemy' && e.hp > 0);
        const dist = far ? Math.round(Math.hypot(far.x - p.x, far.y - p.y)) : -1;
        // entityHiddenByVision 恒 false ⇒ 视野圆不再剔除任何敌人（函数在 IIFE 闭包内，经测试钩子访问）
        const hidden = window.__TEST__.hiddenByVision(far);
        return { dist: dist, hidden: hidden };
      });
      check('#J3 视野剔除恒不生效（远处敌人不被隐藏）', vis.hidden === false, `敌人距离 ${vis.dist}px，hidden=${vis.hidden}`);
      const los = await page.evaluate(() => ({
        hasLoS: typeof hasLineOfSight === 'function',
        // 注意：tank_rules.js 顶层 `const RULES` 是**全局词法绑定**，不是 window 属性 ——
        // 只能在页面作用域内用裸标识符访问（window.RULES 为 undefined）。
        reqLoS: !!(typeof RULES !== 'undefined' && RULES.ai && RULES.ai.engageRequiresLoS)
      }));
      check('#J3 敌人 AI 仍需距离+直线视野（LoS 原语可用）',
        los.hasLoS === true && los.reqLoS === true, JSON.stringify(los));
    }
    // F4 #J4 导弹：激活反馈（无目标时可见「索」+ 一次性原因提示），对准后可发射
    {
      await page.evaluate(() => window.__TEST__.giveCard('weapon_secondary_missile'));
      await waitFor(300);
      // 关键前置：B3 段激活过导弹且激活态是**开关**，装回导弹前须显式复位，
      // 否则会在玩家没按 F 的情况下自动索敌发射（这也正是 #J4 修复的产品侧状态残留缺陷）。
      const armed = await page.evaluate(() => {
        const p = entities.find(e => e.id === 'player');
        p._missileActivated = false; p._missileLock = null; p._missileHintT = 0; p._missileHintShown = false;
        p.secondaryReloadT = 0; p.invulnT = 9999;
        for (const e of entities) if (e.team === 'enemy') { e.x = p.x + 6000; e.y = p.y; }   // 全部移出射程
        return { type: p.weapons.secondary.type, act: !!p._missileActivated };
      });
      await waitFor(120);
      await page.keyboard.press('f');
      await waitFor(160);                       // 尽早采样：锁定需 1s，此刻必为「未锁定」
      const hunt = await page.evaluate(() => {
        const b = document.getElementById('btnF');
        return { act: !!window.__TEST__.missileState().activated, badge: (document.getElementById('cdF') || {}).textContent,
                 cls: b ? b.className : '' };
      });
      await waitFor(900);                       // 越过 0.6s 提示阈值
      const logs = await page.evaluate(() => window.__TEST__.logs());
      check('#J4 换装导弹后激活态已复位（不凭空自动索敌）', armed.type === 'missile' && armed.act === false, JSON.stringify(armed));
      check('#J4 激活后无目标 → 角标「索」+ lock-hunting 态',
        hunt.act && hunt.badge === '索' && /lock-hunting/.test(hunt.cls), JSON.stringify(hunt));
      check('#J4 无目标时日志说明原因（射程内无敌人 / 炮塔未对准）',
        logs.some(t => t.indexOf('射程内没有敌对目标') >= 0 || t.indexOf('炮塔需指向目标') >= 0),
        JSON.stringify(logs.slice(0, 3)));
      // 把敌人移到炮塔正前方 → 锁定并发射（轮询捕获 lock-on 态，避免采样时机抖动）
      const shotsBefore = await page.evaluate(() => window.__shots.secondary);
      await page.evaluate(() => {
        const p = entities.find(e => e.id === 'player');
        const a = p.turretAngle || 0;
        const en = entities.find(e => e.team === 'enemy' && e.hp > 0);
        if (en) { en.x = p.x + Math.cos(a) * 200; en.y = p.y + Math.sin(a) * 200; en.immobT = 9999; en.reloadT = 9999; }
      });
      let sawLockOn = false;
      for (let i = 0; i < 12; i++) {
        await waitFor(180);
        const s = await page.evaluate(() => {
          const b = document.getElementById('btnF');
          return { cls: b ? b.className : '', badge: (document.getElementById('cdF') || {}).textContent, hasLock: !!window.__TEST__.missileState().lock };
        });
        if (s.hasLock && /lock-on/.test(s.cls) && /%/.test(s.badge || '')) { sawLockOn = true; break; }
      }
      // #AB5：原来这里固定等 1200ms 再比对 shots，而导弹是「对准 → lock-on → 发射」
      // 三段时序，慢帧机器上 1200ms 常常刚好卡在发射前 ⇒ 假红（实测 shots 72 → 72，
      // 紧接着重跑又 75 → 76）。改成条件等待，但**保留一个上限**：真有「永不发射」
      // 的回归时，4000ms 后仍判红——用固定上限兜住真缺陷，而不是用固定等待赌时序。
      const fired = await page.waitForFunction(
        prev => window.__shots.secondary > prev, shotsBefore, { timeout: 4000 }
      ).then(() => true).catch(() => false);
      const shotsAfter = await page.evaluate(() => window.__shots.secondary);
      check('#J4 对准后进入 lock-on（百分比）并成功发射',
        sawLockOn && fired, `lockOn=${sawLockOn} fired=${fired} shots ${shotsBefore} → ${shotsAfter}`);
    }

    // ---- 收尾：无 console/page 错误 ----
    await waitFor(400);
    check('全程无 console error / page error', realErrorsOf(errors).length === 0, JSON.stringify(realErrorsOf(errors).slice(0, 5)));

    console.log(`test-browser-r4: ${FAILS.length === 0 ? '全部通过' : FAILS.length + ' 项失败'}`);
  } catch (e) {
    console.error('test-browser-r4: 异常 —', e.message);
    process.exitCode = 2;
    return;
  } finally {
    try { if (browser) browser.close(); } catch {}
    try { if (child) child.kill(); } catch {}
  }
  process.exitCode = FAILS.length > 0 ? 1 : 0;
})();
