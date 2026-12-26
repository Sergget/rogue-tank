// 浏览器集成测试（C 环节）：真实 run 链路验证 —— 合法存档出击 → map → battle，
// 验证 2b7d281 弹种三槽(数字键1/2/3) + Q/E 环形轮换（2026-09-14 定案 E=下一发/Q=上一发） + 卡牌直系演变(replaceAmmo) 在
// tank_battle.html 实际页面中的接线，以及 G/H/V 能力入口不抛错。
// 用法: node scripts/test-browser-run.cjs
'use strict';
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright-core');
const { launchBrowser } = require('./lib/browser-launch.cjs');

const ROOT = path.join(__dirname, '..');
const DEFAULT_PORT = 8000;
const ALT_PORT = 8124;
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
      child = await startServer(ALT_PORT);
      console.log(`[server] spawned: ${base}`);
    } else {
      base = `http://127.0.0.1:${DEFAULT_PORT}`;
      child = await startServer(DEFAULT_PORT);
      console.log(`[server] spawned: ${base}`);
    }

    // 取第一个坦克 id（存档 selectedTankId 需要合法值）
    const tanks = await new Promise((resolve, reject) => {
      http.get(`${base}/api/tanks`, res => {
        let body = '';
        res.on('data', c => { body += c; });
        res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
      }).on('error', reject);
    });
    const tankIds = Object.keys(tanks || {});
    check('api/tanks 返回至少 1 辆坦克', tankIds.length > 0, `count=${tankIds.length}`);
    // 2026-12-26（序 8 ⑤ §4.231）：首发 8 台核心档落盘后列表首台变成 2S19（自行火炮）——它的
    //   右键 / F 是主/副武器模式切换，副武器交互（布雷器等）不再走 F ⇒ 固定选 Leopard 1；
    //   列表里没有它时退到第一台非自行火炮。
    const tankId = tankIds.includes('Leapard_1') ? 'Leapard_1'
      : (tankIds.find(id => !(tanks[id] && tanks[id].weapons && tanks[id].weapons.primary
        && tanks[id].weapons.primary.type === 'howitzer')) || tankIds[0]);
    const slotId = 'e2e-run-slot';
    const savesMetaKey = 'rogue-tank-saves-meta';
    const slotKey = 'rogue-tank-save:' + slotId;

    browser = await launchBrowser(chromium);
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.bringToFront();   // 2026-11-02：整链顺序跑时防后台标签节流/失焦
    const errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));

    // 预置合法存档（meta + 槽位），页面 loadProfile 直接读到
    await page.goto(`${base}/tank_battle.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.evaluate(({ savesMetaKey, slotKey, slotId, tankId }) => {
      localStorage.setItem(savesMetaKey, JSON.stringify({
        activeSaveId: slotId,
        saves: [{ id: slotId, name: 'E2E-Run', updatedAt: 1 }]
      }));
      localStorage.setItem(slotKey, JSON.stringify({
        version: 1, points: 0, upgrades: {}, stats: { runs: 0, kills: 0 },
        selectedTankId: tankId, ammoLoadout: ['ap', 'he', 'heat'],
        bonusRevives: 0, difficultyLevel: 0, settings: {}
      }));
    }, { savesMetaKey, slotKey, slotId, tankId });
    await page.reload({ waitUntil: 'load', timeout: 30000 });
    await waitFor(1200);

    // Home 态：点击「选择进入」→ loadout
    const clickedEnter = await page.evaluate(() => {
      const btn = document.querySelector('.enter-btn');
      if (!btn) return false;
      btn.click();
      return true;
    });
    check('Home 显示存档卡片并可点击进入', clickedEnter);
    await waitFor(600);

    // #N5（2026-10-10）：loadout → START 直接开打（beginRunFromMenu → startNewRun → battle，
    // 旧口径经 map 中转屏再点「开始新的一局」——已简化移除）
    const started = await page.evaluate(() => {
      const btn = document.getElementById('loadStartBtn');
      if (!btn) return false;
      btn.click();
      return true;
    });
    check('loadout 点击 START（beginRunFromMenu）', started);
    await waitFor(2500);   // strip 节点生成 ~0.4s + 实体化 + 地面烘焙

    const flowState = await page.evaluate(() => window.__TEST__ ? window.__TEST__.flowState() : null);
    check('#N5: 出击后直接进入 battle 态（map 中转屏已移除）', flowState === 'battle', `state=${flowState}`);
    // 2026-10-27 用户裁定：标准模式保留 2 辆指挥友军，但不再预生成「友军据点」
    const stdAllies = await page.evaluate(() => window.__TEST__ ? window.__TEST__.allies().length : -1);
    const stdOutpost = await page.evaluate(() => window.__TEST__
      ? window.__TEST__.entities().some(e => e.team === 'ally' && e.nodeSpawn && !e.isAllySquad) : true);
    check('标准模式保留 2 辆指挥友军', stdAllies === 2, `allies=${stdAllies}`);
    check('标准模式无预生成友军据点', stdOutpost === false, `outpost=${stdOutpost}`);
    // 2026-10-30 MS2/C3 门③（负向断言）：encounter 节点（波次导演投送）上卡牌节奏不被打断——
    //   本链后续的全部卡牌断言（giveCard/应用/回滚）都跑在波次节点上，这里显式锁两件事：
    //   ① 节点确为 encounter（导演接管）② 导演在跑（telegraph/wave 推进中）。
    //   若将来有人改回一次性铺敌或让导演在选卡期间 spawn 顶掉选卡 UI，这条先红。
    const encNode = await page.evaluate(() => window.__TEST__ && window.__TEST__.currentNodeEncounter
      ? window.__TEST__.currentNodeEncounter() : null);
    check('MS2: 当前节点为 encounter（波次导演接管）', encNode === true, `encounter=${encNode}`);
    const encRunning = await page.evaluate(() => window.__TEST__ && window.__TEST__.encounter
      ? (window.__TEST__.encounter() !== null) : false);
    check('MS2: 波次导演实例在跑', encRunning, `enc=${encRunning}`);
    await waitFor(500);

    const boot = await page.evaluate(() => {
      const p = window.__TEST__.player();
      return {
        ammoLoadout: (p.ammoLoadout || []).slice(),
        ammoKey: p.ammoKey,
        currentAmmoIndex: p.currentAmmoIndex
      };
    });
    check('battle 态 player.ammoLoadout = [ap,he]（2026-09-14 新局从 0 开始，开局恒 ap/he）', boot.ammoLoadout.join(',') === 'ap,he', JSON.stringify(boot));
    check('初始 ammoKey = 槽0 (ap)', boot.ammoKey === 'ap', `ammoKey=${boot.ammoKey}`);

    // 阶段六键位重排：数字键 1/2/3 不再切弹（让位技能快捷键池），Q/E 环形循环承担切弹
    await page.keyboard.press('1');
    await waitFor(80);
    let k1 = await page.evaluate(() => ({ key: window.__TEST__.player().ammoKey, idx: window.__TEST__.player().currentAmmoIndex }));
    check('数字键 1 不再切弹（技能池让位）→ ammoKey 保持 ap', k1.key === 'ap', JSON.stringify(k1));

    // 2026-09-14 用户定案反向：E = 下一发（ap → he → ap → …）
    const eCycle = [];
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('e');
      await waitFor(60);
      eCycle.push(await page.evaluate(() => window.__TEST__.player().ammoKey));
    }
    check('E 键正向轮换 3 次序列 = [he,ap,he]', eCycle.join(',') === 'he,ap,he', eCycle.join(','));

    // Q = 上一发（ap → he → ap → …）
    const qCycle = [];
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('q');
      await waitFor(60);
      qCycle.push(await page.evaluate(() => window.__TEST__.player().ammoKey));
    }
    check('Q 键反向轮换 3 次序列 = [ap,he,ap]', qCycle.join(',') === 'ap,he,ap', qCycle.join(','));

    // 卡牌直系演变：giveCard 走 applyCardEffects → 按链上直系前驱替换（2026-09-15 用户定案三链）

    // KE 链逐级：ap → apcr → apds → apfsds（sniper_apfsds_conversion 前驱=apds，跳级 ap→apfsds 已废）
    const evo1 = await page.evaluate(() => {
      const before = (window.__TEST__.player().ammoLoadout || []).slice();
      window.__TEST__.giveCard('ammo_upgrade_apcr');
      window.__TEST__.giveCard('ammo_upgrade_apds');
      window.__TEST__.giveCard('sniper_apfsds_conversion');
      const p = window.__TEST__.player();
      return { before: before.join(','), after: (p.ammoLoadout || []).join(','), ammoKey: p.ammoKey };
    });
    check('giveCard KE 链逐级：ap→apcr→apds→apfsds', evo1.before === 'ap,he' && evo1.after === 'apfsds,he', JSON.stringify(evo1));
    check('演变后当前弹种同步为 apfsds（若原为 ap）', evo1.ammoKey === 'apfsds', `ammoKey=${evo1.ammoKey}`);

    // 跳级拒绝：直接给 blast_he（前驱 proximity_he 未在 loadout）→ 不新增不替换
    const antiJump = await page.evaluate(() => {
      const loadout0 = (window.__TEST__.player().ammoLoadout || []).slice();
      window.__TEST__.giveCard('ammo_upgrade_blast_he');
      const p = window.__TEST__.player();
      return { before: loadout0.join(','), after: (p.ammoLoadout || []).join(',') };
    });
    check('giveCard blast_he 跳级被拒（前驱缺失不新增不替换）', antiJump.before === 'apfsds,he' && antiJump.after === 'apfsds,he', JSON.stringify(antiJump));

    // HE 分支逐级（2026-09-15 用户定案：he→aphe→hesh→proximity_he→blast_he）
    const evo2 = await page.evaluate(() => {
      window.__TEST__.giveCard('ammo_upgrade_aphe');      // 首条 HE 分支：新增 aphe，保留 he
      window.__TEST__.giveCard('ammo_upgrade_hesh');      // hesh 替换 aphe
      window.__TEST__.giveCard('ammo_upgrade_proximity_he'); // proximity_he 替换 hesh
      window.__TEST__.giveCard('ammo_upgrade_blast_he');  // blast_he 替换 proximity_he
      const p = window.__TEST__.player();
      return { after: (p.ammoLoadout || []).join(','), ammoKey: p.ammoKey };
    });
    check('giveCard HE 分支逐级：he→aphe→hesh→proximity_he→blast_he', evo2.after === 'apfsds,he,blast_he', JSON.stringify(evo2));

    // #U41（2026-10-19）：G/H 专属键退役——btnG/btnH 元素已从 HUD 移除，技能统一走技能池 1/2/3
    //（同 #H3 删 btnV 先例：btnV/btnG/btnH 三者都必须是 removed）
    const abilityCalls = await page.evaluate(() => {
      const r = {};
      for (const id of ['btnG', 'btnH']) {
        r[id] = document.getElementById(id) ? 'still-present' : 'removed';
      }
      r.btnV = document.getElementById('btnV') ? 'still-present' : 'removed';
      return r;
    });
    check('G/H/V 专属键按钮全部移除（#U41 同 #H3 先例，技能统一技能池）',
      abilityCalls.btnG === 'removed' && abilityCalls.btnH === 'removed' && abilityCalls.btnV === 'removed',
      JSON.stringify(abilityCalls));

    // #F6（2026-09-20 用户反馈）：雷场预约门控 —— 有 pending 时再按 F 被拒绝（不新增、不替换旧预约）
    const mineFieldGate = await page.evaluate(() => {
      window.__TEST__.giveCard('weapon_secondary_mine_layer');
      const p = window.__TEST__.player();
      return { installed: !!(p.weapons && p.weapons.secondary && p.weapons.secondary.type === 'mine_layer') };
    });
    check('#F6 布雷器安装成功', mineFieldGate.installed, JSON.stringify(mineFieldGate));
    await page.keyboard.press('f');   // 第一次 F：预览（真实键盘，走 input controller）
    await waitFor(150);
    const hasPreview = await page.evaluate(() => window.__TEST__.mineFieldPreview());
    await page.keyboard.press('f');   // 第二次 F：确认预约
    await waitFor(150);
    const pending1 = await page.evaluate(() => window.__TEST__.pendingMineFields());
    await page.keyboard.press('f');   // 第三次 F：应拒绝
    await waitFor(150);
    const pending2 = await page.evaluate(() => window.__TEST__.pendingMineFields());
    check('#F6 有雷场待生成时再按 F 被拒绝（预约不新增、不替换）',
      mineFieldGate.installed && hasPreview && pending1 === 1 && pending2 === 1,
      `installed=${mineFieldGate.installed} preview=${hasPreview} pending=${pending1}->${pending2}`);

    // ===== #C5/PLAN§3（2026-09-19）：devPanel Tab 分页 + 卡牌选择器重构 =====
    const devTabs = await page.evaluate(() => {
      // 打开开发者面板（` 键）
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '`', bubbles: true }));
      const panel = document.getElementById('devPanel');
      const tabs = Array.from(document.querySelectorAll('#devPanel .dev-tab')).map(b => b.dataset.tab);
      // 切到卡牌 Tab → 分组选择器应渲染出分组头与卡牌项；搜索过滤生效
      const cardsTab = document.querySelector('#devPanel .dev-tab[data-tab="cards"]');
      if (cardsTab) cardsTab.click();
      const groups = document.querySelectorAll('#devPanel .dev-card-group').length;
      const items = document.querySelectorAll('#devPanel .dev-card-items button').length;
      const search = document.getElementById('devCardSearch');
      if (search) {
        search.value = 'apfsds';
        search.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const filtered = document.querySelectorAll('#devPanel .dev-card-items button').length;
      if (search) { search.value = ''; search.dispatchEvent(new Event('input', { bubbles: true })); }
      // 切到开关 Tab → 新增作弊项应存在
      const swTab = document.querySelector('#devPanel .dev-tab[data-tab="switch"]');
      if (swTab) swTab.click();
      const invuln = !!document.getElementById('devInvulnChk');
      const instant = !!document.getElementById('devInstantReloadChk');
      return {
        open: panel && panel.style.display !== 'none',
        tabs, groups, items, filtered, invuln, instant,
        width480: panel ? panel.getBoundingClientRect().width > 460 : false
      };
    });
    check('devPanel Tab 分页打开且含实时/卡牌/参数/开关四页',
      devTabs.open && devTabs.tabs.join(',') === 'live,cards,params,switch' && devTabs.width480,
      JSON.stringify(devTabs));
    check('卡牌选择器分组渲染 + 搜索过滤生效',
      devTabs.groups > 3 && devTabs.items > 20 && devTabs.filtered < devTabs.items && devTabs.filtered > 0,
      `groups=${devTabs.groups} items=${devTabs.items} filtered=${devTabs.filtered}`);
    check('开关 Tab 含无敌/秒装填作弊项（bench 独有功能对齐）', devTabs.invuln && devTabs.instant);

    // 选择器点击应用路径 + `/` 聚焦搜索 + 已持有 ×N 角标 + −1 单卡回滚（清空后重放语义）
    // 步骤：清空全部卡牌 → `/` 聚焦 → 搜索「反坦克导弹」→ 点击候选项安装 → 校验副武器已换装且已持有行出现
    //       → 点击行内 −1 → 校验还原到**车型基线**副武器且已持有区清空。
    // 2026-12-26（§4.232）：主武器安装卡已下架，原「双联火炮」用例改用副武器安装卡；还原目标是
    //   车型基线（Leopard 1 = rws），不是写死的 none —— 清除全部 / 回滚不得抹掉车型固化武器。
    const expectSecondary = (tanks[tankId] && tanks[tankId].weapons && tanks[tankId].weapons.secondary
      && tanks[tankId].weapons.secondary.type) || 'none';
    const pickerApply = await page.evaluate(() => {
      const clearBtn = document.getElementById('devClearCardsBtn');
      if (clearBtn) clearBtn.click();
      const baseSecondary = (((window.__TEST__.player().weapons || {}).secondary) || {}).type;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
      const focused = document.activeElement ? document.activeElement.id : null;
      const search = document.getElementById('devCardSearch');
      search.value = '反坦克导弹';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      const hits = Array.from(document.querySelectorAll('#devPanel .dev-card-items button'));
      const target = hits.find(b => b.textContent.indexOf('副武器：反坦克导弹') >= 0);
      if (target) target.click();
      const installed = (((window.__TEST__.player().weapons || {}).secondary) || {}).type;
      return { focused, hits: hits.length, clicked: !!target, baseSecondary, installed };
    });
    check('`/` 聚焦卡牌搜索 + 搜索命中 + 点击候选项应用卡牌（清除全部不抹掉车型副武器）',
      pickerApply.focused === 'devCardSearch' && pickerApply.clicked && pickerApply.hits >= 1
      && pickerApply.baseSecondary === expectSecondary
      && pickerApply.installed === 'missile' && pickerApply.installed !== pickerApply.baseSecondary,
      JSON.stringify(Object.assign({ expectSecondary }, pickerApply)));

    await waitFor(250);   // 等待 updateDevParams 逐帧刷新「已持有」区
    const rollbackRes = await page.evaluate(() => {
      const ws = (window.__TEST__.player().weapons || {}).secondary || {};
      const owned = document.getElementById('devOwnedCards');
      const row = owned ? owned.querySelector('.dev-owned-row') : null;
      const before = { type: ws.type, rowText: row ? row.textContent : null };
      const btn = row ? row.querySelector('button') : null;
      if (btn) btn.click();
      const ws2 = (window.__TEST__.player().weapons || {}).secondary || {};
      return { before, after: ws2.type, cleared: !owned.querySelector('.dev-owned-row') };
    });
    check('卡牌应用后已持有 ×N 行渲染 + −1 单卡回滚（还原车型基线副武器且该行消失）',
      rollbackRes.before.type === 'missile'
      && !!rollbackRes.before.rowText && rollbackRes.before.rowText.indexOf('×1') >= 0
      && rollbackRes.after === expectSecondary && rollbackRes.cleared,
      JSON.stringify(rollbackRes));

    const realErr = realErrorsOf(errors);
    check('全程无 console error / page error', realErr.length === 0, `errors=${JSON.stringify(realErr)}`);

    console.log('=== RESULT ===');
    if (FAILS.length === 0) { console.log('ALL PASS'); process.exit(0); }
    else { console.error(`FAILED (${FAILS.length}):`, FAILS.join(', ')); process.exit(1); }
  } catch (err) {
    console.error('EXCEPTION:', err);
    process.exit(2);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (child) { try { process.kill(child.pid); } catch (_) {} }
  }
})();