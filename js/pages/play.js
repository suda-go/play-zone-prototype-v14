/**
 * Play 首页（1.1，登录后的启动页）。需求文档 4.5 首页、4.6 新手礼包与引导、4.7 快速开始入口、4.8 退出挽留与奖池翻倍：
 *   顶栏（头像、金币、签到任务、商城）→ 标志行 → 快速开始（大卡片，点“开始游戏”进选择页 Battle.select）→ 和好友玩、本地对战（并排）
 *   弹出顺序：新手礼包 → 签到引导 / 快速开始引导，同一时刻只出一个；1.1 没有离线收益
 *   退出挽留（仅 Android，?platform=ios 关闭）、奖池翻倍（Store.s.doubleNext / doubleDay）、好友主动邀请通知
 * 对外：window.Channel（exit / stakes）、window.Home（invite：演示“模拟被好友邀请”用；doubleOn：奖池翻倍是否有效）
 */
(() => {
  'use strict';
  const IMG = D.IMG;
  let retainShown = false; // 每次打开 app 只出一次退出挽留（刷新页面 = 重新打开）
  let pingTimer = 0;
  const pageEl = () => document.querySelector('.page[data-page="play"]');
  const isAndroid = () => !(window.Auth && Auth.isAndroid) || Auth.isAndroid();
  /* ================= 启动 / 退出 ================= */
  App.onInit(() => {
    Store.s.visits += 1;
    Store.save();
  });
  window.Channel = {
    exit() {
      UI.toast('已退出 Soulgame（演示）');
    },
  };
  /* ================= 奖池翻倍（4.8） =================
   * Store.s.doubleNext  true = 持有一次翻倍（C 在 ludo.js 开局时锁定、结算后清掉）
   * Store.s.doubleDay   最近一次获得翻倍的那一天（Store.s.day），当天有效、每天最多获得 1 次 */
  function doubleOn() {
    const s = Store.s;
    if (s.doubleNext && s.doubleDay !== s.day) { s.doubleNext = false; Store.save(); } // 跨天作废
    return !!s.doubleNext;
  }
  const doubleGot = () => Store.s.doubleDay === Store.s.day;
  /* ================= 大厅各区块 ================= */
  function header() {
    return `<header class="lobby-top safe-top">
      <button class="lobby-me" data-tab="me" aria-label="我的资料">${UI.av('me', 36)}</button>
      <div class="lobby-chips">${UI.chips(['coins'], { plus: false })}</div>
      <button class="icon-btn lobby-sign" data-go="tasks" aria-label="签到和任务"><img src="${IMG}ui/calendar.png" alt="">${UI.count('welfare')}</button>
      <button class="icon-btn lobby-shop" data-go="shop" aria-label="商城"><img src="${IMG}ui/store.png" alt=""></button>
    </header>`;
  }
  /** Ludo 标志缩成一行（左边标志，右边在玩人数和玩法），把位置让给“开始游戏” */
  function logo() {
    const g = D.game[D.GAME];
    const chars = [...g.name];
    const x = (i) => 38 + i * 59;
    return `<div class="hm-logo">
      <svg class="hm-title" viewBox="0 0 252 86" width="150" height="51" role="img" aria-label="${g.name}">
        <defs>
          <linearGradient id="hmg1" x1="0" y1="0" x2="0" y2="1"><stop offset=".1" stop-color="#7cc0ff"/><stop offset="1" stop-color="#1f4fe0"/></linearGradient>
          <linearGradient id="hmg2" x1="0" y1="0" x2="0" y2="1"><stop offset=".1" stop-color="#ff9aa6"/><stop offset="1" stop-color="#e01f3d"/></linearGradient>
          <linearGradient id="hmg3" x1="0" y1="0" x2="0" y2="1"><stop offset=".1" stop-color="#ffe98a"/><stop offset="1" stop-color="#ff9500"/></linearGradient>
        </defs>
        <g class="hm-title-o">${chars.map((ch, i) => `<text x="${x(i)}" y="66">${ch}</text>`).join('')}</g>
        <g class="hm-title-i">${chars.map((ch, i) => `<text x="${x(i)}" y="66" class="c${(i % 3) + 1}">${ch}</text>`).join('')}</g>
      </svg>
      <div class="hm-meta"><span class="hm-live"><i class="live-dot"></i>${UI.fmt(g.online)}人在玩</span><button class="hm-howto" data-act="howto">${UI.ic('book', 13)}玩法</button></div>
    </div>`;
  }
  /** 快速开始用的场次（规则见 battle.js 的 pickStake，消息页的“快速开始一局”也用它） */
  const pickStake = () => Battle.pickStake();
  /** 和好友玩卡片底部一行：没有好友 / 在线好友头像 + 人数 / 好友都不在线 */
  function friendFoot() {
    const fs = Store.s.friends.map((id) => D.people[id]).filter(Boolean);
    if (!fs.length) return `<i class="hm-avs-add">${UI.ic('userPlus', 14)}</i><em>还没有好友</em>`;
    const on = fs.filter((p) => p.online);
    if (!on.length) return '<em class="hm-off">好友都不在线</em>';
    return `${on.slice(0, 3).map((p) => UI.av(p.id, 24)).join('')}<em>${on.length}人在线</em>`;
  }
  function modes() {
    const st = pickStake();
    const has = Store.s.friends.length > 0;
    return `<div class="hm-modes">
      <div class="hm-tile is-quick is-big">
        <button class="hm-hit" data-act="quick" data-id="${st.id}" aria-label="开始游戏 · ${st.name}"></button>
        <img class="hm-art" src="${D.game.ludo.icon}" alt="">
        <b class="hm-name">快速开始</b>
        <span class="hm-desc">实时对战 · 赢家拿走奖池</span>
        <span class="hm-change is-info">2 / 4 人场 · 底注${UI.cur('coins', 14)}${UI.fmt(D.stakes[0].bet)}起</span>
        <span class="hm-dbl" ${doubleOn() ? '' : 'hidden'}>${UI.ic('zap', 12)}奖池翻倍</span>
        <span class="hm-go">${UI.ic('play', 18)}开始游戏</span>
      </div>
      <button class="hm-tile is-friends" data-act="friends">
        <img class="hm-art" src="${IMG}brand/mascot-cheer.png" alt="">
        <b class="hm-name">和好友玩</b>
        <span class="hm-desc">${has ? '选入场金币' : '约朋友来下一局'}</span>
        <span class="hm-avs">${friendFoot()}</span>
      </button>
      <button class="hm-tile is-local" data-act="local">
        <img class="hm-art" src="${IMG}brand/blobs-vs.png" alt="">
        <b class="hm-name">本地对战</b>
        <span class="hm-desc">同一台手机 · 轮流玩</span>
        <span class="hm-free">免费 · 不用联网匹配</span>
      </button>
    </div>`;
  }
  /* ================= 对局意外退出：首页“继续游戏”悬浮按钮 =================
   * 有快照（Store.s.live）且当前不在对局里时显示；不能关闭，可拖动（松手吸附左 / 右，位置存 Store.s.liveFab），点击回到对局 */
  const DRAG_MIN = 6; // 拖动距离小于 6px 算点击
  let drag = null;
  let dragged = false; // 刚拖过：吞掉紧接着的 click
  const fabEl = () => document.querySelector('.page[data-page="play"] .live-fab');
  /** 页面内坐标（页面可能被外框缩放：鼠标 / 手指的屏幕距离要除以缩放） */
  function fabBox(el, fab) {
    const r = el.getBoundingClientRect();
    const k = r.width / el.offsetWidth || 1;
    const hd = el.querySelector('.lobby-top');
    const tb = el.querySelector('.tabbar');
    const W = el.offsetWidth;
    const w = fab.offsetWidth;
    const h = fab.offsetHeight;
    const top = hd ? (hd.getBoundingClientRect().bottom - r.top) / k + 6 : 90;
    const bottom = (tb ? (tb.getBoundingClientRect().top - r.top) / k : el.offsetHeight - 80) - h - 8;
    return { k, W, w, h, top, bottom, minX: 8, maxX: W - w - 8 };
  }
  const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
  function placeFab(el, fab, side, y, smooth) {
    const b = fabBox(el, fab);
    const yy = clampN(y == null ? b.bottom : y, b.top, b.bottom);
    fab.classList.toggle('is-smooth', !!smooth);
    fab.style.left = `${side === 'l' ? b.minX : b.maxX}px`;
    fab.style.top = `${yy}px`;
    fab.classList.toggle('is-left', side === 'l');
    return yy;
  }
  function syncFab() {
    const el = pageEl();
    const fab = fabEl();
    if (!el || !fab || drag) return;
    const on = !!(Battle.resumable && Battle.resumable()) && !(window.Ludo && Ludo.playing());
    fab.hidden = !on;
    if (!on) return;
    fab.querySelector('small').textContent = Battle.liveText();
    if (!el.classList.contains('is-active') && App.top() !== 'play') return;
    const pos = Store.s.liveFab || {};
    placeFab(el, fab, pos.side === 'l' ? 'l' : 'r', pos.y, false);
  }
  document.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const fab = fabEl();
    const el = pageEl();
    if (!fab || !el) return;
    const b = fabBox(el, fab);
    const dx = (e.clientX - drag.sx) / b.k;
    const dy = (e.clientY - drag.sy) / b.k;
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_MIN) return;
    drag.moved = true;
    fab.classList.add('is-drag');
    fab.classList.remove('is-smooth');
    fab.style.left = `${clampN(drag.x0 + dx, b.minX, b.maxX)}px`;
    fab.style.top = `${clampN(drag.y0 + dy, b.top, b.bottom)}px`;
  });
  function endDrag() {
    if (!drag) return;
    const d = drag;
    drag = null;
    const fab = fabEl();
    const el = pageEl();
    if (!fab || !el) return;
    fab.classList.remove('is-drag');
    if (!d.moved) return;
    dragged = true;
    setTimeout(() => { dragged = false; }, 60);
    const b = fabBox(el, fab);
    const cx = fab.offsetLeft + b.w / 2;
    const side = cx < b.W / 2 ? 'l' : 'r';
    const y = placeFab(el, fab, side, fab.offsetTop, true);
    Store.setLiveFab(side, y);
  }
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);
  function bindFab(el) {
    const fab = el.querySelector('.live-fab');
    if (!fab) return;
    fab.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      drag = { sx: e.clientX, sy: e.clientY, x0: fab.offsetLeft, y0: fab.offsetTop, moved: false };
    });
    fab.addEventListener('click', (e) => {
      e.stopPropagation();
      if (dragged) return;
      Battle.resume();
    });
  }
  /** 有一局没打完时，首页的开局入口不开新局 */
  function liveBusy() {
    if (Battle.resumable && Battle.resumable()) { UI.toast('你有一局正在进行，先回到对局'); return true; }
    return false;
  }
  /** 好友上下线、加好友等变化后，只替换和好友玩卡片的底部一行和翻倍小标（不闪烁） */
  function refreshTiles() {
    const el = pageEl();
    if (!el) return;
    const foot = el.querySelector('.hm-tile.is-friends .hm-avs');
    if (foot) foot.innerHTML = friendFoot();
    const d = el.querySelector('.hm-tile.is-friends .hm-desc');
    if (d) d.textContent = Store.s.friends.length ? '选入场金币' : '约朋友来下一局';
    const b = el.querySelector('.hm-dbl');
    if (b) b.hidden = !doubleOn();
    syncFab();
  }
  Store.on(refreshTiles);
  setInterval(() => { if (App.top() === 'play') refreshTiles(); }, 5000);
  Channel.stakes = () => { if (!liveBusy()) Battle.select(); };
  /* ================= 好友房入口（4.5 和好友玩卡片 → 4.16） ================= */
  /** 选入场金币弹层（和好友玩）：四档底注，金币不够的档加“金币不足”角标，点了弹金币不足 */
  function pickRoomStake() {
    return new Promise((resolve) => {
      let val = null;
      const c = UI.sheet({
        title: '选入场金币', sub: '赢家拿走奖池，平局退还',
        cls: 'sheet-stakes',
        html: `<div class="lb-stakes is-sheet">${D.stakes.map((st, i) => {
          const poor = st.bet > Store.s.coins;
          return `<button class="stake st-${i + 1} ${poor ? 'is-poor' : ''}" data-act="rstake" data-id="${st.id}">
            <b class="stake-name">${st.name}</b>
            <span class="stake-bet">${UI.cur('coins', 22)}${UI.fmt(st.bet)}</span>
            <span class="stake-pot">奖池 ${UI.fmt(st.bet * 2)}</span>
            ${poor ? '<i class="stake-tag is-poor">金币不足</i>' : ''}
          </button>`;
        }).join('')}</div>`,
        acts: {
          rstake: (el) => {
            const st = D.stake[el.dataset.id];
            if (st.bet > Store.s.coins) { c.close(); Shop.lack({ need: st.bet, where: '好友房', stake: st.id }); return; }
            val = st.id; c.close();
          },
        },
        onClose: () => resolve(val),
      });
    });
  }
  async function playWithFriend() {
    if (liveBusy()) return;
    if (!Store.s.friends.length) { noFriends(); return; }
    // 金币连最低一档都不够：不打开选好友弹层，直接弹金币不足“好友房最低底注…”
    if (Store.s.coins < D.stakes[0].bet) { Shop.lack({ need: D.stakes[0].bet, where: '好友房最低' }); return; }
    const uid = await UI.pickFriend({ title: '邀请好友一起玩', sub: '选好友后再选入场金币', onlineOnly: true });
    if (!uid) return;
    const stakeId = await pickRoomStake();
    if (stakeId) Rooms.withFriend(uid, stakeId); // E 提供：建好友房并邀请 uid
  }
  /** 纯新用户还没有好友：引导先玩一局、加好友或邀请朋友 */
  function noFriends() {
    const c = UI.sheet({
      title: '还没有好友',
      sub: '先玩游戏，再交朋友：对局中点对手头像、结算页点“加好友”都能加',
      html: `<div class="nf-ops">
        <button class="nf-op is-main" data-act="play"><span class="nf-op-ic">${UI.ic('play', 18)}</span><span class="row-main"><b>快速开始一局</b><span>和真人对战，打完就能加对手为好友</span></span>${UI.ic('right', 16)}</button>
        <button class="nf-op" data-act="add"><span class="nf-op-ic">${UI.ic('userPlus', 18)}</span><span class="row-main"><b>添加好友</b><span>按昵称或 ID 搜索，或从“可能认识的人”里加</span></span>${UI.ic('right', 16)}</button>
        <button class="nf-op" data-act="invite"><span class="nf-op-ic">${UI.ic('share', 18)}</span><span class="row-main"><b>邀请朋友来 Soulgame</b><span>发链接给朋友，下载后就能一起玩</span></span>${UI.ic('right', 16)}</button>
      </div>`,
      acts: {
        play: () => { c.close(); if (!liveBusy()) Battle.quick(pickStake().id); }, // 按场次自动选择开局，金币不足时 Battle.quick 内部弹 Shop.lack
        add: () => { c.close(); App.go('addfriend'); },
        invite: () => { c.close(); UI.share({ title: '邀请朋友', text: `来 Soulgame 和我一起玩 Ludo！我的ID是${Store.s.user.uid}` }); },
      },
    });
  }
  /* ================= 4.6 新手礼包与引导 ================= */
  // 点“全部领取”才算领过，和金币一起存盘：弹窗开着时关掉 app，下次进首页还会弹
  const GIFT = { coins: 1500 };
  let gifting = null; // 礼包弹窗开着时再进首页，不重复弹
  let guiding = false; // 引导气泡显示期间不重复触发
  function welcome() {
    if (!gifting) gifting = gift().finally(() => { gifting = null; });
    return gifting;
  }
  async function gift() {
    await UI.sleep(200);
    // 受限账号（同设备已有 2 个账号）和后台暂停礼包：不弹、不提示，直接进快速开始引导
    if (Store.s.restricted || Risk.s.pauseGift) {
      Store.s.welcome = true;
      Store.save();
      return;
    }
    const from = await UI.reward({
      title: '欢迎来到 Soulgame！',
      sub: '先下一局，再交个朋友。见面礼请收好！',
      img: `${IMG}brand/mascot-gift.png`,
      items: GIFT,
      btn: '全部领取',
      grant: false,
      closable: false, // 不能关闭：没有关闭按钮，遮罩和返回键都没反应
    });
    Store.s.welcome = true; // 下一行发金币时一起存盘
    await UI.grant(GIFT, '新手礼包', from);
    await UI.sleep(350);
  }
  /** 引导：高亮目标，点高亮区域 = 点目标，点其他位置只关闭 */
  async function coach(target, text, key) {
    if (!target || Store.s.tips[key]) return false;
    const r = target.getBoundingClientRect();
    let hit = false;
    const rec = (e) => { if (e.target.closest && e.target.closest('.coach')) hit = e.clientX >= r.left - 6 && e.clientX <= r.right + 6 && e.clientY >= r.top - 6 && e.clientY <= r.bottom + 6; };
    document.addEventListener('click', rec, true);
    guiding = true;
    await UI.coach(target, text, { key });
    guiding = false;
    document.removeEventListener('click', rec, true);
    return hit;
  }
  /** 每次进首页按顺序检查，一次只出一个：1 新手礼包 → 2 签到引导（打完第一局） → 3 快速开始引导 */
  async function guides(el) {
    if (guiding || UI.hasOverlay() || document.querySelector('.coach')) return;
    const s = Store.s;
    if (!s.welcome) await welcome();
    if (App.top() !== 'play' || UI.hasOverlay()) return; // 用户操作优先：本次不出，下次回首页再检查
    if (!s.tips.sign && s.cnt.all.games > 0) {
      await coach(el.querySelector('.lobby-sign'), '每天签到、做任务，免费领金币，第7天有大奖！', 'sign');
    } else if (!s.tips.play && s.cnt.all.games === 0) {
      if (await coach(el.querySelector('.hm-tile.is-quick'), '点这里马上开一局，赢家拿走奖池。先从新手场试试！', 'play')) { if (!liveBusy()) Battle.select(); }
    }
  }
  /* ================= 4.8 退出挽留 ================= */
  /** 弹挽留的条件：Android、这次打开还没出过、有没领的奖励（数字同顶栏角标） */
  const rewardsLeft = () => Store.dots().welfare;
  async function retain() {
    const n = rewardsLeft();
    const got = doubleGot();
    const buttons = [
      !got && { label: '再玩1局 · 奖池翻倍', key: 'play', cls: 'btn-orange' },
      { label: '领取奖励', key: 'claim', cls: 'btn-line' },
      { label: '离开', key: 'leave', cls: 'btn-ghost' },
    ].filter(Boolean);
    const k = await UI.dialog({
      img: `${IMG}brand/mascot-sad.png`,
      title: '这就要走了？',
      text: got ? `还有<b>${n}个奖励</b>没领，领完再走吧！` : `还有<b>${n}个奖励</b>没领，再玩1局赢了<b>奖池翻倍</b>！`,
      maskClose: false,
      buttons,
    });
    if (k === 'play') {
      if (liveBusy()) return;
      // 获得奖池翻倍（当天有效，每天 1 次），马上按场次自动选择开始快速开始；金币不够时弹金币不足，翻倍保留
      Store.s.doubleNext = true;
      Store.s.doubleDay = Store.s.day;
      Store.save();
      refreshTiles();
      Battle.quick(pickStake().id);
    } else if (k === 'claim') {
      App.go('tasks');
    } else if (k === 'leave') {
      Channel.exit();
    }
  }
  /* ================= 好友主动发来房间邀请（4.5 好友邀请通知） ================= */
  /** 发一条邀请：进私聊（邀请卡片）；条件允许时顶部弹通知，7 秒自动收起，点通知进私聊 */
  function sendInvite(uid) {
    const p = D.people[uid];
    if (!p) return;
    Store.post(uid, { from: uid, type: 'invite', game: D.GAME, room: uid, text: '来一局？我在房间等你！' });
    // 设置 → 通知 →“游戏邀请”关掉后不弹 app 内通知，邀请照常进私聊
    if (Store.s.settings.invite) UI.notify({ img: p.avatar, title: `${p.name}邀请你一起玩`, text: `${D.game[D.GAME].name} · ${p.name}的房间 1/2`, btn: '查看', ms: 7000, onTap: () => App.go('dm', { id: uid }) });
  }
  /** 只在三个 Tab 页、且没有弹窗、弹层、引导气泡时弹；匹配、对局、结算、好友房等页面不弹 */
  const idle = () => App.TABS.includes(App.top()) && !UI.hasOverlay() && !document.querySelector('.coach');
  const inviter = () => ['lily', ...Store.s.friends].find((u) => Store.isFriend(u) && !Store.isBlocked(u) && D.people[u] && D.people[u].online);
  function schedulePing() {
    if (Store.s.pinged || pingTimer) return;
    const tryPing = () => {
      const u = inviter();
      if (!idle() || !u) { pingTimer = setTimeout(tryPing, 4000); return; }
      pingTimer = 0;
      Store.s.pinged = true;
      Store.save();
      sendInvite(u);
    };
    pingTimer = setTimeout(tryPing, 35000);
  }
  window.Home = {
    doubleOn,
    /** 演示调试“模拟被好友邀请”：立刻发一条（没传 uid 取一位在线好友）；等页面空闲再弹通知 */
    invite(uid) {
      const u = uid || inviter();
      if (!u) { UI.toast('还没有好友，先填充示例好友'); return false; }
      const go = () => (idle() ? sendInvite(u) : setTimeout(go, 4000));
      go();
      return true;
    },
  };
  /* ================= 页面 ================= */
  App.page('play', {
    render(el) {
      doubleOn();
      el.innerHTML = `<div class="lobby-bg"></div>${header()}
        <div class="body lobby-body hm-body" data-scroll="main">
          ${logo()}
          ${modes()}
          <i class="hm-foot" aria-hidden="true"></i>
        </div>
        ${UI.tabbar('play')}
        <button class="live-fab" hidden aria-label="继续游戏"><span class="lf-ic"><img src="${D.game.ludo.icon}" alt=""></span><span class="lf-tx"><b>继续游戏</b><small></small></span></button>`;
      bindFab(el);
      syncFab();
    },
    async shown(el) {
      refreshTiles();
      await guides(el);
      schedulePing();
    },
    /** 返回键：先到这里的前提是没有引导和弹层（UI.closeTop 已处理）；Android 且有未领奖励、这次打开还没出过 → 退出挽留 */
    back() {
      if (isAndroid() && !retainShown && rewardsLeft() > 0) {
        retainShown = true;
        retain();
        return false;
      }
      Channel.exit();
      return false;
    },
    act: {
      quick: () => { if (!liveBusy()) Battle.select(); },
      local: () => { if (!liveBusy()) Battle.local(); },
      stakes: () => { if (!liveBusy()) Battle.select(); },
      friends: () => playWithFriend(),
      howto: () => Battle.howto(D.GAME, { manual: true }),
    },
  });
})();
