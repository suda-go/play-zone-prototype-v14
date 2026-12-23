/**
 * 1.1 消息与社交（开发者 D）
 *   4.12 消息页（聊天 / 好友两个分段、新用户三个出口、会话排序、置顶、删除、最近一起玩）
 *   4.13 好友（列表、添加好友、好友申请、玩家主页、删除、拉黑、举报）
 *   4.14 私聊与游戏邀请卡片
 *   4.15 官方消息、在线状态、红点角标、app 内通知
 * 1.1 没有：群聊、通话、会员。机器人不是好友系统里的“人”（不能加好友、私聊、拉黑，没有主页）。
 *
 * 对外接口 window.Social：
 *   add(uid) 发好友申请（含好友已满、每天 50 条、已拉黑等检查）、accept(uid)、decline(uid)、rel(uid) 六种关系
 *   official(text) 官方会话发一条消息（违规、处罚、系统消息）
 *   cardInvite(uid, roomId) 在私聊里留一张邀请卡片（同一房间同一好友只留一张）
 *   simRequest(uid) 演示：收到好友申请；simInvite(uid) 演示：被好友邀请；blockedBy(uid, on) 演示：被对方拉黑
 *   rate 演示：对方通过申请的概率（默认 0.6，其余不处理）
 * 状态字段（都在 Store.s 上，缺省按空处理）：
 *   pins 置顶会话 id；mute { until, id } 禁言（G 在演示调试里设置）；blockedBy 把我拉黑的人；
 *   reqT / sentT { uid: { t, day } } 申请时间（7 天失效）；sentDay { day, n } 当天发出的申请数；net 'off' 模拟没网
 */
(() => {
  'use strict';

  const IMG = D.IMG;
  const CAP = 100; // 好友上限（所有人）
  const REQ_DAYS = 7; // 申请有效期
  const DAY_LIMIT = 50; // 每天最多发出申请
  const PIN_MAX = 5;
  const GAME = { name: 'Ludo', icon: `${IMG}games/ludo.svg`, cover: `${IMG}games/ludo.svg` };
  const EMOJI = ['😀', '😂', '😍', '😎', '🥳', '👍', '🔥', '🎉', '😭', '😡', '🤝', '❤️', '👋', '🙏', '💯', '🎮'];
  const PIN_IC = '<svg class="ic ch-pin" width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m15.5 3 5.5 5.5-1.8 1-3.2 3.2.4 4.3-1.5 1.5-4.2-4.2L5.6 19.6 4.4 18.4l5.3-5.3-4.2-4.2L7 7.4l4.3.4 3.2-3.2z"/></svg>';
  let seg = 'msgs';
  let lpT = 0; // 最近一次长按的时间：长按后松手会触发 click，要吞掉
  const lastInv = {}; // 同一位好友 30 秒内只能邀请一次
  const sentTimes = []; // 1 分钟内最多发 20 条
  const S = () => Store.s;

  /* ================= 基础工具 ================= */
  const esc = (v) => UI.esc(v);
  const isBot = (uid) => { const p = D.people[uid]; return !p || !!p.ai || !!p.bot || uid === 'bot' || /^bot/.test(uid); };
  const P = (uid) => D.people[uid];
  const nameOf = (uid) => (uid === 'me' ? '你' : P(uid) ? P(uid).name : '已注销用户');
  const offline = () => navigator.onLine === false || S().net === 'off';
  const bb = () => (S().blockedBy = S().blockedBy || []);
  const pins = () => (S().pins = S().pins || []);
  const muted = () => { const m = S().mute; return !!(m && m.until > Date.now()); };
  const copyText = (t) => { try { navigator.clipboard && navigator.clipboard.writeText(t).catch(() => {}); } catch (_) { /* 演示环境可能没有剪贴板权限 */ } };
  /** 头像：已注销（不在 D.people）时用默认头像 */
  const av = (uid, size = 44, opt = {}) => (P(uid) ? UI.av(uid, size, opt) : `<span class="av" style="--s:${size}px"><img class="av-img" src="${IMG}avatars/happy.jpg" alt=""></span>`);
  const id4 = (uid) => (P(uid) ? P(uid).uid.slice(-4) : '');
  /** 一组人里昵称重复的昵称集合；重复时在昵称后加灰色“#ID后4位” */
  const dupNames = (uids) => {
    const c = {};
    uids.forEach((u) => { if (P(u)) c[P(u).name] = (c[P(u).name] || 0) + 1; });
    return new Set(Object.keys(c).filter((n) => c[n] > 1));
  };
  const nm = (uid, dups) => `${esc(nameOf(uid))}${dups && P(uid) && dups.has(P(uid).name) ? ` <i class="nm-sfx">#${id4(uid)}</i>` : ''}`;
  const dayLabel = (ts) => {
    if (!ts) return '今天';
    const a = new Date(ts); const n = new Date();
    const diff = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 864e5);
    return diff <= 0 ? '今天' : diff === 1 ? '昨天' : `${a.getMonth() + 1}月${a.getDate()}日`;
  };
  const fmtTime = (ts) => { const d = new Date(ts); return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const unreadText = (n) => (n > 99 ? '99+' : n);

  /* ================= 好友关系与申请 ================= */
  /** 申请是否过期：按演示日历（跳到下一天）或真实时间满 7 天 */
  const expired = (meta) => !!meta && (S().day - (meta.day || S().day) >= REQ_DAYS || Date.now() - (meta.t || Date.now()) >= REQ_DAYS * 864e5);
  /** 清掉过期申请、已注销对方的申请，给没有时间戳的申请补上 */
  function sweep() {
    const s = S();
    s.reqT = s.reqT || {}; s.sentT = s.sentT || {};
    const before = s.requests.length + s.sent.length;
    s.requests = s.requests.filter((u) => P(u) && !isBot(u) && !Store.isBlocked(u) && !expired(s.reqT[u]));
    s.sent = s.sent.filter((u) => !expired(s.sentT[u]));
    s.requests.forEach((u) => { if (!s.reqT[u]) s.reqT[u] = { t: Date.now(), day: s.day }; });
    s.sent.forEach((u) => { if (!s.sentT[u]) s.sentT[u] = { t: Date.now(), day: s.day }; });
    if (before !== s.requests.length + s.sent.length) Store.save();
  }
  const reqList = () => { sweep(); return [...S().requests].sort((a, b) => ((S().reqT[b] || {}).t || 0) - ((S().reqT[a] || {}).t || 0)); };
  /** 六种关系：blocked 你拉黑了对方 > 被拉黑（看起来和陌生人一样）> 其他 */
  function rel(uid) {
    const s = S();
    sweep();
    if (Store.isBlocked(uid)) return 'blocked';
    if (Store.isFriend(uid)) return 'friend';
    if (s.requests.includes(uid)) return 'incoming';
    if (s.sent.includes(uid)) return 'sent';
    return 'stranger';
  }
  const fullDialog = () => UI.dialog({ title: '好友已满', text: `你已经有${CAP}位好友，达到上限了。先删除一些好友再加吧。`, x: false, buttons: [{ label: '知道了', key: 'ok' }] });

  /* ---- Store 扩展：用包装的方式补充（不改 store.js），其他页面直接调 Store.request / unfriend / block 也走这里 ---- */
  const _request = Store.request;
  const _unfriend = Store.unfriend;
  const _block = Store.block;
  const _dots = Store.dots;
  Store.request = (id) => {
    if (isBot(id)) return;
    const s = S();
    s.reqT = s.reqT || {}; s.sentT = s.sentT || {};
    s.sentT[id] = { t: Date.now(), day: s.day };
    if (!s.sentDay || s.sentDay.day !== s.day) s.sentDay = { day: s.day, n: 0 };
    s.sentDay.n += 1;
    _request(id);
    demoReply(id);
  };
  /** 演示：给对方发申请后几秒，随机通过或不处理；把我拉黑的人、机器人永远收不到 */
  function demoReply(uid) {
    if (bb().includes(uid) || isBot(uid)) return;
    setTimeout(() => {
      if (!S().sent.includes(uid) || Math.random() >= Social.rate) return;
      if (S().friends.length >= CAP) return;
      Store.addFriend(uid);
      notify({ img: P(uid).avatar, title: `${nameOf(uid)}通过了你的好友申请`, text: '你们已经是好友了，打个招呼吧！', btn: '去聊天', onTap: () => App.go('dm', { id: uid }), light: `${nameOf(uid)}通过了你的好友申请` });
      refreshSoon();
    }, 3000 + Math.random() * 4000);
  }
  /** 取消你们之间没结束的邀请卡片（删除好友、拉黑时） */
  function cancelCards(uid) {
    const c = S().chats[uid];
    if (!c) return;
    c.msgs.forEach((m) => { if (m.type === 'invite' && !m.final) m.final = 'cancel'; });
  }
  Store.unfriend = (id) => {
    _unfriend(id);
    const s = S();
    s.requests = s.requests.filter((x) => x !== id);
    s.sent = s.sent.filter((x) => x !== id);
    cancelCards(id);
    Store.save();
  };
  Store.block = (id) => {
    if (isBot(id)) return 'bot';
    const r = _block(id);
    if (r === 'ok') {
      cancelCards(id);
      if (S().chats[id]) S().chats[id].unread = 0;
      Store.emit('chat', { cid: id });
    }
    return r;
  };
  /** 红点：好友申请数只算有效的（过期、被拉黑的不算） */
  Store.dots = () => { const d = _dots(); sweep(); d.requests = S().requests.length; return d; };

  /** 发好友申请（页面上所有“加好友”按钮都走这里） */
  function add(uid) {
    const s = S();
    if (isBot(uid)) return false;
    const r = rel(uid);
    if (r === 'blocked') { UI.toast('已拉黑，先移出黑名单'); return false; }
    if (r === 'friend' || r === 'sent') return false;
    if (r === 'incoming') return accept(uid);
    if (s.friends.length >= CAP) { fullDialog(); return false; }
    if (s.sentDay && s.sentDay.day === s.day && s.sentDay.n >= DAY_LIMIT) { UI.toast('今天发出的好友申请太多了，明天再试'); return false; }
    if (offline()) { UI.toast('网络不太好，请稍后再试'); return false; }
    Store.request(uid);
    UI.toast('好友申请已发送');
    return true;
  }
  function accept(uid) {
    const s = S();
    sweep();
    if (!s.requests.includes(uid)) { UI.toast('这条好友申请已失效'); return false; }
    if (s.friends.length >= CAP) { fullDialog(); return false; }
    if (offline()) { UI.toast('网络不太好，请稍后再试'); return false; }
    Store.addFriend(uid);
    UI.toast(`你和${nameOf(uid)}已经是好友了`);
    Sfx.play('reward');
    return true;
  }
  function decline(uid) {
    sweep();
    if (!S().requests.includes(uid)) { UI.toast('这条好友申请已失效'); return false; }
    Store.decline(uid);
    UI.toast('已拒绝申请');
    return true;
  }

  /* ================= app 内通知（顶部横幅 7 秒收起，同一时间一条） ================= */
  const pending = [];
  const IN_GAME = ['lmatch', 'lgame', 'lresult'];
  function flush() {
    if (!pending.length) return;
    const top = App.top();
    if (!App.TABS.includes(top) || UI.hasOverlay() || App.isBusy() || document.querySelector('.coach')) return;
    const n = pending.shift();
    UI.notify({ img: n.img, title: n.title, text: n.text, btn: n.btn, onTap: n.onTap, ms: 7000 });
  }
  setInterval(flush, 900);
  /** o.light：在匹配、对局、结算页改成轻提示；其他通知等回到 Tab 页再弹，不会丢 */
  function notify(o) {
    if (o.light && IN_GAME.includes(App.top())) { UI.toast(o.light); return; }
    pending.push(o);
    flush();
  }
  /** 好友列表、会话等页面上有变化时刷新 */
  function refreshSoon() {
    if (['chat', 'addfriend', 'profile', 'requests'].includes(App.top())) App.refresh();
  }

  /* ================= 官方消息 ================= */
  /** 官方账号发一条只读消息（欢迎、违规通知、处罚通知、后台系统消息）：只增加未读数，不弹通知 */
  function official(text) {
    const s = S();
    if (!s.chats.system) { s.chats.system = clone(D.chats.system); s.chats.system.msgs = []; }
    if (!s.chatOrder.includes('system')) s.chatOrder.push('system');
    Store.post('system', { from: 'system', text, ts: Date.now() }, { read: App.top() === 'dm' && App.params('dm').id === 'system' });
  }
  const clone = (o) => JSON.parse(JSON.stringify(o));

  /* ================= 会话列表数据 ================= */
  function chatIds() {
    const s = S();
    const list = s.chatOrder.filter((id) => { const c = s.chats[id]; return c && (c.type === 'system' || (c.type === 'dm' && c.msgs.length)); });
    const pinned = list.filter((id) => pins().includes(id));
    return [...pinned, ...list.filter((id) => !pins().includes(id))];
  }
  function preview(m) {
    if (!m) return '';
    const who = m.from === 'me' ? '你：' : '';
    if (m.type === 'invite') return `${who}[游戏邀请] ${GAME.name}`;
    if (m.type === 'share') return `${who}[分享] ${m.text}`;
    if (m.from === 'system') return String(m.text).split('\n')[0];
    return who + m.text;
  }
  function chatAvatar(c, size = 48) {
    if (c.type === 'system') return `<span class="sys-av" style="--s:${size}px"><img src="${IMG}brand/app-icon.png" alt=""></span>`;
    return av(c.with, size, { on: true });
  }
  /** 和某人一起下过的局数 */
  function playedWith(uid) {
    const n = S().history.filter((h) => h.vs === uid).length;
    return Math.max(n, S().mateGames[uid] || 0);
  }
  const recentList = () => S().recent.filter((u) => P(u) && !isBot(u) && !Store.isBlocked(u)).slice(0, 8);

  /* ================= 新用户引导（三个出口） ================= */
  function noFriendsHtml(text) {
    return `<div class="nf-card"><img src="${IMG}brand/mascot-cheer.png" alt=""><b>还没有好友</b><p>${text}</p>
      <div class="nf-btns"><button class="btn btn-primary btn-md" data-act="sgNfPlay">${UI.ic('play', 14)} 快速开始一局</button>
        <button class="btn btn-line btn-md" data-go="addfriend">${UI.ic('userPlus', 15)} 添加好友</button></div>
      <button class="nf-invite" data-act="sgNfInvite">${UI.ic('share', 14)} 邀请朋友来 Soulgame</button></div>`;
  }
  const inviteOut = () => UI.share({ title: '邀请朋友', text: `来 Soulgame 和我一起下游戏！我的ID是${S().user.uid}` });
  App.act({
    sgNfPlay: () => {
      if (offline()) { UI.toast('网络不太好，请稍后再试'); return; }
      if (window.Battle && Battle.quick) Battle.quick();
    },
    sgNfInvite: () => inviteOut(),
    sgAdd: (el) => { add(el.dataset.uid); refreshSoon(); },
    sgAccept: (el) => { accept(el.dataset.uid); refreshSoon(); },
    sgInvite: (el) => {
      const uid = el.dataset.uid;
      if (!P(uid).online) { UI.toast(`${nameOf(uid)}现在不在线`); return; }
      if (window.Rooms && Rooms.withFriend) Rooms.withFriend(uid);
    },
  });

  /** 按关系显示的按钮（最近一起玩、添加好友页、搜索结果） */
  function relBtn(uid, friendText = '已是好友') {
    switch (rel(uid)) {
      case 'friend': return `<span class="af-st">${UI.ic('userCheck', 14)} ${friendText}</span>`;
      case 'blocked': return `<span class="af-st">${UI.ic('ban', 14)} 已拉黑</span>`;
      case 'sent': return '<span class="af-st">已申请</span>';
      case 'incoming': return `<button class="btn btn-primary btn-sm" data-act="sgAccept" data-uid="${uid}">同意</button>`;
      default: return `<button class="btn btn-primary btn-sm" data-act="sgAdd" data-uid="${uid}">${UI.ic('plus', 14)} 加好友</button>`;
    }
  }

  /* ================= 4.12 消息页：聊天分段 ================= */
  function reqEntry() {
    const list = reqList();
    if (!list.length) return '';
    const first = nameOf(list[0]);
    const sub = list.length === 1 ? `${esc(first)}想加你为好友` : `${esc(first)}等${list.length}人想加你为好友`;
    return `<button class="ch-req" data-go="requests">${UI.ic('userPlus', 20)}<span class="row-main"><b>好友申请</b><span>${sub}</span></span><i class="count is-inline">${unreadText(list.length)}</i>${UI.ic('right', 18)}</button>`;
  }
  function msgsSeg() {
    const s = S();
    const recent = s.friends.length ? [] : recentList();
    const ids = chatIds();
    const dups = dupNames(ids.filter((id) => s.chats[id].type === 'dm').map((id) => s.chats[id].with));
    const rows = ids.map((id) => {
      const c = s.chats[id];
      const last = c.msgs[c.msgs.length - 1];
      const title = c.type === 'system' ? `Soulgame <i class="tag">官方</i>` : nm(c.with, dups);
      return `<button class="ch-row ${pins().includes(id) ? 'is-pin' : ''}" data-go="dm" data-id="${id}" data-cid="${id}">
        ${chatAvatar(c)}
        <span class="row-main"><b>${title}</b><span class="${last && last.type === 'invite' && last.from !== 'me' ? 'is-invite' : ''}">${esc(preview(last))}</span></span>
        <span class="ch-meta"><em>${last ? esc(last.t) : ''}</em>${c.unread ? `<i class="count is-inline">${unreadText(c.unread)}</i>` : pins().includes(id) ? PIN_IC : ''}</span>
      </button>`;
    }).join('');
    const rdups = dupNames(recent);
    return `${recent.length ? `<div class="sec-hd"><h2>最近一起玩</h2><button class="more" data-go="addfriend">找更多 ${UI.ic('right', 14)}</button></div>
      <div class="hscroll ch-recent" data-scroll="recent">${recent.map((u) => `<div class="ch-rp"><button data-go="profile" data-uid="${u}">${UI.av(u, 52, { on: true })}</button><b>${esc(nameOf(u))}</b>
          ${rdups.has(P(u).name) ? `<i class="ch-rp-id">ID ${P(u).uid}</i>` : ''}${relMini(u)}</div>`).join('')}</div>` : ''}
      ${reqEntry()}
      <div class="ch-list">${rows}</div>
      ${s.friends.length ? '' : noFriendsHtml('和对手打完一局，在结算页点“加好友”，通过后就能在这里聊天。')}`;
  }
  /** “最近一起玩”小按钮：+ 加好友 / 已申请 / 同意 / 好友 */
  function relMini(u) {
    switch (rel(u)) {
      case 'friend': return `<span class="ch-rp-st">${UI.ic('userCheck', 12)} 好友</span>`;
      case 'sent': return '<span class="ch-rp-st">已申请</span>';
      case 'incoming': return `<button class="ch-rp-add" data-act="sgAccept" data-uid="${u}">同意</button>`;
      case 'blocked': return '<span class="ch-rp-st">已拉黑</span>';
      default: return `<button class="ch-rp-add" data-act="sgAdd" data-uid="${u}">${UI.ic('plus', 12)} 加好友</button>`;
    }
  }

  /* ================= 4.13 消息页：好友分段 ================= */
  function recentLine(uid) {
    const h = S().history.find((x) => x.vs === uid);
    if (!h) return '刚刚和你下过一局';
    return `${dayLabel(h.ts)}和你下过一局 · ${h.draw ? '平局' : h.win ? '你赢了' : '你输了'}`;
  }
  /** 好友页顶部“最近一起玩”：只在还没有好友时显示 */
  function recentSec() {
    const list = recentList();
    const dups = dupNames(list);
    const rows = list.map((u) => `<div class="fr-row fr-rc" data-go="profile" data-uid="${u}">${UI.av(u, 46, { on: true })}
        <span class="row-main"><b>${nm(u, dups)}</b><span>${recentLine(u)}</span></span>${relBtn(u, '好友')}</div>`).join('');
    return `<section class="fr-recent" id="fr-recent">
      <div class="fr-hd fr-recent-hd">最近一起玩 · ${list.length}<span>加个好友，下次直接约</span></div>${rows}</section>`;
  }
  /** 好友排序：在线在前；同组里最近聊过天的在前，没有的按成为好友的时间（新的在前） */
  function friendSort(uids) {
    const order = S().chatOrder;
    const key = (u) => { const i = order.indexOf(u); return i >= 0 && S().chats[u] && S().chats[u].msgs.length ? i : 1000 + S().friends.indexOf(u); };
    return [...uids].sort((a, b) => key(a) - key(b));
  }
  function friendsSeg() {
    const s = S();
    const all = s.friends.filter((u) => P(u));
    const dups = dupNames(all);
    const on = friendSort(all.filter((u) => P(u).online));
    const off = friendSort(all.filter((u) => !P(u).online));
    const row = (u) => {
      const p = P(u);
      return `<div class="fr-row" data-go="profile" data-uid="${u}">${UI.av(u, 46, { on: true })}
        <span class="row-main"><b>${nm(u, dups)}</b><span class="${p.online ? 'is-on' : ''}">${p.online ? esc(p.status || '在线') : `${esc(p.seen)}在线`}</span></span>
        ${p.online ? `<button class="btn btn-line btn-sm" data-act="sgInvite" data-uid="${u}">邀请</button>` : `<button class="btn btn-ghost btn-sm" data-go="dm" data-id="${u}">发消息</button>`}</div>`;
    };
    const n = reqList().length;
    return `<div class="fr-search field" data-go="addfriend">${UI.ic('search', 18)}<span>搜索昵称或ID</span></div>
      <div class="fr-cap"><span>好友 <b>${all.length}</b>/${CAP}</span>${UI.bar(all.length, CAP, 'fr-cap-bar')}</div>
      <button class="ch-req" data-go="requests">${UI.ic('userPlus', 20)}<span class="row-main"><b>好友申请</b><span>${n ? `${n}条待处理` : '暂无新申请'}</span></span>${n ? `<i class="count is-inline">${unreadText(n)}</i>` : ''}${UI.ic('right', 18)}</button>
      ${!all.length && recentList().length ? recentSec() : ''}
      ${all.length ? `${on.length ? `<div class="fr-hd">在线 · ${on.length}</div>${on.map(row).join('')}` : ''}${off.length ? `<div class="fr-hd">离线 · ${off.length}</div>${off.map(row).join('')}` : ''}`
        : noFriendsHtml('先玩一局：对局中点对手头像、结算页点“加好友”都能加；也可以按昵称或 ID 搜索。')}`;
  }

  /* ---- 长按（Android）会话行：置顶 / 删除会话 ---- */
  function pressable(el, sel, onPress) {
    let timer = 0; let sx = 0; let sy = 0;
    el.addEventListener('pointerdown', (e) => {
      const t = e.target.closest(sel);
      if (!t) return;
      sx = e.clientX; sy = e.clientY;
      clearTimeout(timer);
      timer = setTimeout(() => { timer = 0; lpT = Date.now(); onPress(t); }, 520);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => el.addEventListener(ev, () => { clearTimeout(timer); timer = 0; }));
    el.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 8) { clearTimeout(timer); timer = 0; } });
    el.addEventListener('contextmenu', (e) => {
      const t = e.target.closest(sel);
      if (!t) return;
      e.preventDefault(); lpT = Date.now(); onPress(t);
    });
    // 长按后松手会触发 click：在捕获阶段吞掉，避免进入会话
    el.addEventListener('click', (e) => { if (Date.now() - lpT < 500 && e.target.closest(sel)) { e.stopPropagation(); e.preventDefault(); } }, true);
  }
  function rowMenu(id) {
    const c = S().chats[id];
    if (!c) return;
    const pinned = pins().includes(id);
    const sys = c.type === 'system';
    const ctl = UI.sheet({
      html: `<div class="cells sheet-cells">
        <button class="cell" data-act="pin">${UI.ic('star', 20, 'cell-ic')}<span class="cell-main">${pinned ? '取消置顶' : '置顶'}</span></button>
        ${sys ? '' : `<button class="cell" data-act="del">${UI.ic('trash', 20, 'cell-ic')}<span class="cell-main">删除会话</span></button>`}
        <button class="cell" data-act="close"><span class="cell-main" style="text-align:center">取消</span></button></div>`,
      acts: {
        pin: () => {
          ctl.close();
          if (pinned) S().pins = pins().filter((x) => x !== id);
          else if (pins().length >= PIN_MAX) { UI.toast('最多置顶5个会话'); return; } else pins().push(id);
          Store.save();
          App.refresh('chat');
        },
        del: async () => {
          ctl.close();
          const ok = await UI.confirm({ title: '删除会话？', text: `删除后，你和${esc(nameOf(c.with))}的聊天记录会从你的账号中清除，对方不受影响。`, ok: '删除', danger: true });
          if (!ok) return;
          delete S().chats[id];
          S().chatOrder = S().chatOrder.filter((x) => x !== id);
          S().pins = pins().filter((x) => x !== id);
          Store.emit('chat', { cid: id });
          UI.toast('已删除会话');
          App.refresh('chat');
        },
      },
    });
  }

  App.page('chat', {
    render(el, p) {
      if (p.seg) { seg = p.seg === 'friends' ? 'friends' : 'msgs'; p.seg = ''; }
      const focus = seg === 'friends' && p.focus === 'recent';
      if (p.focus) p.focus = '';
      sweep();
      const unread = Store.unread();
      el.innerHTML = `
        <header class="tab-hd safe-top"><h1>消息</h1><div class="nav-right">
          <button class="icon-btn" data-go="addfriend" aria-label="添加好友">${UI.ic('userPlus', 22)}</button></div></header>
        ${offline() ? '<div class="net-bar">网络不太好，请稍后再试</div>' : ''}
        <div class="seg ch-seg">
          <button class="seg-it ${seg === 'msgs' ? 'is-active' : ''}" data-act="seg" data-s="msgs">聊天${unread ? `<i class="count">${unreadText(unread)}</i>` : ''}</button>
          <button class="seg-it ${seg === 'friends' ? 'is-active' : ''}" data-act="seg" data-s="friends">好友 <em class="seg-n">${S().friends.length}/${CAP}</em></button>
        </div>
        <div class="body ch-body" data-scroll="main">${seg === 'msgs' ? msgsSeg() : friendsSeg()}<div class="bottom-space"></div></div>
        ${UI.tabbar('chat')}`;
      if (!el._k) { el._k = 1; pressable(el, '.ch-row', (row) => rowMenu(row.dataset.cid)); }
      if (focus) {
        requestAnimationFrame(() => {
          const sec = el.querySelector('.fr-recent');
          const body = el.querySelector('[data-scroll="main"]');
          if (!sec || !body) return;
          body.scrollTo({ top: Math.max(0, sec.offsetTop - 8), behavior: 'smooth' });
          sec.classList.add('is-flash');
        });
      }
    },
    back() { App.tab('play'); return false; },
    act: { seg: (el) => { seg = el.dataset.s; App.refresh('chat'); } },
  });
  // 收到新消息、好友变化时，停在消息页就跟着变
  Store.on((type) => { if ((type === 'chat' || type === 'friend') && App.top && App.top() === 'chat') App.refresh('chat'); });

  /* ================= 4.14 私聊 / 游戏邀请卡片 ================= */
  /** 卡片状态：valid 有效 / full 已满 / playing 已开始 / cancel 已取消 / expire 已过期 */
  function cardState(m) {
    if (m.final) return m.final;
    const r = m.room ? Store.room(m.room) : null;
    if (!r) return 'expire';
    if (r.closed === 'cancel' || r.status === 'cancel') return 'cancel';
    if (r.closed === 'expire' || r.status === 'expire') return 'expire';
    if (r.playing || r.status === 'playing' || r.state === 'playing') return 'playing';
    if (r.seats.length >= r.max) return 'full';
    return 'valid';
  }
  const CARD_TIP = { full: '房间已经满了', playing: '对局已经开始了', cancel: '邀请已取消', expire: '邀请已过期' };
  const CARD_LABEL = { full: '已满', playing: '已开始', cancel: '已取消', expire: '已过期' };
  function inviteCard(m) {
    const st = cardState(m);
    const r = m.room ? Store.room(m.room) : null;
    const mine = m.from === 'me';
    const closed = st === 'cancel' || st === 'expire';
    const inRoom = !closed && r && (r.seats.includes('me') || mine);
    const label = inRoom ? '进入房间' : st === 'valid' ? '加入' : CARD_LABEL[st];
    const dis = !inRoom && st !== 'valid';
    const bet = r ? (r.bet || D.roomBets[0]) : (m.bet || 0);
    return `<div class="ivc is-${st}">
      <div class="ivc-cover" style="background-image:url(${GAME.cover})"><span class="tag tag-dark">${UI.ic('gamepad', 11)} 游戏邀请</span></div>
      <div class="ivc-b"><img src="${GAME.icon}" alt=""><span class="row-main"><b>${GAME.name}</b><span>${closed || !r ? '房间已关闭' : `${esc(r.name)} · ${r.seats.length}/${r.max} · 底注${UI.fmt(bet)}`}</span></span></div>
      <p>${esc(m.text)}</p>
      <button class="btn ${dis ? 'is-disabled' : 'btn-primary'} btn-md btn-block" data-act="join" data-room="${m.room || ''}" data-i="${m.id || ''}">${label}</button>
    </div>`;
  }
  const mkId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  function bubble(c, m, idx) {
    if (m.from === 'system') return `<div class="dm-sys"><span>${esc(m.text)}</span></div>`;
    const me = m.from === 'me';
    let body;
    if (m.type === 'invite') body = inviteCard(m);
    else if (m.type === 'share') body = `<div class="dm-bub ${me ? UI.bubble(S().equip.bubble) : ''} is-share">${m.game && D.game[m.game] ? `<img src="${D.game[m.game].icon}" alt="">` : ''}<span>${esc(m.text)}</span></div>`;
    else body = `<div class="dm-bub ${me ? UI.bubble(S().equip.bubble) : ''}">${esc(m.text)}</div>`;
    return `<div class="dm-row ${me ? 'is-me' : ''}" data-mi="${idx}">
      ${me ? '' : `<button class="dm-av" data-go="profile" data-uid="${m.from}">${av(m.from, 34)}</button>`}
      ${me && m.fail ? `<button class="dm-fail" data-act="retry" data-mid="${m.id}" aria-label="发送失败，点击重发">!</button>` : ''}
      <div class="dm-col">${body}</div>
      ${me ? `<span class="dm-av">${UI.av('me', 34)}</span>` : ''}
    </div>`;
  }
  function msgsHtml(id) {
    const c = S().chats[id];
    let out = '';
    let prev = null;
    c.msgs.forEach((m, i) => {
      const gap = m.ts && prev && prev.ts ? m.ts - prev.ts > 5 * 60000 : false;
      const legacy = !(m.ts && prev && prev.ts) && m.t !== (prev && prev.t) && (i === 0 || /[^\d:]/.test(m.t) || /[^\d:]/.test(prev.t || ''));
      if (i === 0 || gap || legacy) out += `<div class="dm-time">${esc(m.t)}</div>`;
      prev = m;
      out += bubble(c, m, i);
    });
    return out || `<div class="dm-empty">${av(c.with || 'me', 64)}<p>和${esc(nameOf(c.with))}打个招呼吧 👋</p></div>`;
  }
  function paintMsgs(id) {
    const el = document.querySelector('.page[data-page="dm"]');
    if (!el || App.top() !== 'dm' || App.params('dm').id !== id || !S().chats[id]) return;
    const box = el.querySelector('.dm-msgs');
    box.innerHTML = msgsHtml(id);
    box.scrollTop = box.scrollHeight;
    UI.decorate(box);
    Store.read(id);
  }
  /** 输入栏：按关系和处罚状态 */
  function barHtml(id, c) {
    if (c.type === 'system') return '<div class="dm-ro">官方账号暂不支持回复</div>';
    const uid = c.with;
    if (!P(uid)) return '<div class="dm-ro">对方已注销，不能再发消息</div>';
    const r = rel(uid);
    const canType = r === 'friend' || r === 'blocked' || bb().includes(uid);
    if (!canType) {
      const btn = r === 'sent' ? '<span class="btn is-disabled btn-sm">已申请</span>'
        : r === 'incoming' ? `<button class="btn btn-primary btn-sm" data-act="barAdd">同意</button>`
          : '<button class="btn btn-primary btn-sm" data-act="barAdd">加好友</button>';
      return `<div class="dm-nf"><span>你们已经不是好友了，加好友后才能聊天</span>${btn}</div>`;
    }
    if (muted()) return '<button class="dm-ro dm-lock" data-act="muteInfo">你正在被禁言，暂时不能发送消息</button>';
    return `<div class="dm-emoji" hidden>${EMOJI.map((e) => `<button data-act="emoji" data-e="${e}">${e}</button>`).join('')}</div>
      <div class="dm-bar">
        <button type="button" class="icon-btn dm-game" data-act="game" aria-label="发送游戏邀请">${UI.ic('gamepad', 22)}</button>
        <button type="button" class="dm-pick" data-act="presets" aria-label="选一句话发送">${UI.ic('msgText', 20)}<span>选一句话发送</span></button>
        <button type="button" class="dm-emo" data-act="emojiPanel" aria-label="表情">${UI.ic('smile', 22)}</button>
      </div>`;
  }
  function muteDialog() {
    const m = S().mute || {};
    UI.dialog({
      title: '你被禁言了',
      text: `因为违反社区规范，你的聊天功能和资料修改暂时被限制，将在${fmtTime(m.until || Date.now())}恢复。如有疑问请联系客服，并告诉客服事件编号 ${esc(m.id || 'MT-1218-0001')}。`,
      x: false, row: true,
      buttons: [{ label: '知道了', key: 'ok', cls: 'btn-ghost' }, { label: '联系客服', key: 'cs' }],
    }).then((k) => { if (k === 'cs') UI.toast('演示不包含邮件应用'); });
  }
  /** 模拟回复：在线好友会回 */
  function autoReply(id, text) {
    const c = S().chats[id];
    if (!c || c.type !== 'dm') return;
    const P0 = P(c.with);
    if (!P0 || !P0.online || !Store.isFriend(c.with)) return;
    setTimeout(() => {
      if (!S().chats[id]) Store.dm(id);
      // 对方自动回复只从预设文案里选（D.dmPresets）
      const all = D.dmPresets.flatMap((g) => g.items);
      let reply = UI.pick(['好的', '没问题', '谢谢！', '打得不错！', 'GG']);
      if (/来一局|房间|再来/.test(text || '')) reply = UI.pick(['好的', '没问题', '等我一下，马上来']);
      if (/你好|在吗/.test(text || '')) reply = '你好呀！';
      if (!all.includes(reply)) reply = all[0];
      Store.post(id, { from: c.with, text: reply, ts: Date.now(), id: mkId() }, { read: App.top() === 'dm' && App.params('dm').id === id });
      Sfx.play('msg');
      paintMsgs(id);
    }, 1600 + Math.random() * 900);
  }
  /** 发出一条我的消息：没网、被对方拉黑时带红色感叹号 */
  function postMine(id, msg) {
    const c = S().chats[id];
    const m = { from: 'me', ts: Date.now(), id: mkId(), ...msg };
    if (offline()) m.fail = 'net'; else if (bb().includes(c.with)) m.fail = 'blocked';
    Store.post(id, m);
    return m;
  }
  /** 发一条预设文案或预设表情：检查禁言和每分钟 20 条，没网、被拉黑时带感叹号 */
  function sendText(id, text) {
    const c = S().chats[id];
    if (!c || c.type !== 'dm' || !text) return;
    if (muted()) { UI.toast('你正在被禁言，暂时不能发送消息'); return; }
    const now = Date.now();
    while (sentTimes.length && now - sentTimes[0] > 60000) sentTimes.shift();
    if (sentTimes.length >= 20) { UI.toast('发得太快了，请稍后再试'); return; }
    sentTimes.push(now);
    const emo = document.querySelector('.page[data-page="dm"] .dm-emoji');
    if (emo) emo.hidden = true;
    const m = postMine(id, { text });
    Sfx.play('tap');
    paintMsgs(id);
    if (!m.fail) autoReply(id, text);
  }
  /** 私聊页：对方在黑名单里时不能发消息和游戏邀请 */
  function blockedDm() {
    const c = S().chats[App.params('dm').id];
    if (!c || c.type !== 'dm' || !Store.isBlocked(c.with)) return false;
    UI.toast('你已拉黑对方，移出黑名单后才能发消息');
    return true;
  }
  function report(o) {
    if (window.UI && UI.report) UI.report(o);
    else UI.toast('已收到举报，我们会尽快处理');
  }
  function msgMenu(row) {
    const id = App.params('dm').id;
    const c = S().chats[id];
    const m = c && c.msgs[+row.dataset.mi];
    if (!m || m.from === 'system') return;
    const other = m.from !== 'me';
    const ctl = UI.sheet({
      html: `<div class="cells sheet-cells">
        ${m.type === 'invite' ? '' : `<button class="cell" data-act="copy">${UI.ic('copy', 20, 'cell-ic')}<span class="cell-main">复制</span></button>`}
        ${other && c.type === 'dm' && P(c.with) ? `<button class="cell" data-act="report">${UI.ic('flag', 20, 'cell-ic')}<span class="cell-main">举报</span></button>` : ''}
        <button class="cell" data-act="close"><span class="cell-main" style="text-align:center">取消</span></button></div>`,
      acts: {
        copy: () => { ctl.close(); copyText(m.text); UI.toast('已复制'); },
        report: () => { ctl.close(); report({ type: 'chat', targetId: c.with, name: nameOf(c.with), msg: { text: m.text, id: m.id, t: m.t }, fromChat: true }); },
      },
    });
  }

  App.page('dm', {
    render(el, p) {
      const id = p.id;
      let c = S().chats[id];
      if (!c) {
        if (id === 'system' || isBot(id)) { el.innerHTML = UI.nav({ title: '私聊' }) + UI.empty('这里没有消息'); return; }
        c = Store.dm(id);
      }
      const sys = c.type === 'system';
      let title = 'Soulgame'; let sub = '官方账号'; let right = '';
      if (!sys) {
        const P0 = P(c.with);
        title = nameOf(c.with);
        sub = !P0 ? '' : P0.online ? `在线 · ${esc(P0.status || '在线')}` : `${esc(P0.seen)}在线`;
        right = P0 ? `<button class="icon-btn" data-go="profile" data-uid="${c.with}" aria-label="个人主页">${UI.ic('users', 21)}</button>` : '';
      }
      el.innerHTML = `${UI.nav({ title: esc(title), sub, cls: 'is-white dm-nav', right })}
        <div class="body dm-msgs" data-scroll="chat">${msgsHtml(id)}</div>${barHtml(id, c)}`;
      Store.read(id);
      const box = el.querySelector('.dm-msgs');
      requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
      if (!el._k) { el._k = 1; pressable(el, '.dm-row[data-mi]', msgMenu); }
    },
    act: {
      muteInfo: () => muteDialog(),
      barAdd: () => {
        const uid = S().chats[App.params('dm').id].with;
        add(uid);
        App.refresh('dm');
      },
      /** 打开预设文案面板（底部弹层）；被禁言时底栏已换成禁言提示，打不开 */
      presets: () => {
        const id = App.params('dm').id;
        const c = S().chats[id];
        if (!c || c.type !== 'dm') return;
        if (blockedDm()) return;
        if (muted()) { UI.toast('你正在被禁言，暂时不能发送消息'); return; }
        const ctl = UI.sheet({
          title: '选一句话发送',
          html: D.dmPresets.map((g) => `<div class="dm-pg"><h4>${esc(g.title)}</h4><div class="dm-pl">${g.items.map((t) => `<button class="dm-pi" data-act="pick" data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div></div>`).join(''),
          acts: { pick: (el) => { ctl.close(); sendText(App.params('dm').id, el.dataset.t); } },
        });
      },
      emojiPanel: () => {
        const p = document.querySelector('.page[data-page="dm"] .dm-emoji');
        if (p) p.hidden = !p.hidden;
      },
      emoji: (el) => {
        const id = App.params('dm').id;
        if (blockedDm()) return;
        sendText(id, el.dataset.e);
      },
      retry: (el) => {
        const id = App.params('dm').id;
        const c = S().chats[id];
        const i = c.msgs.findIndex((m) => m.id === el.dataset.mid);
        if (i < 0) return;
        if (offline()) { UI.toast('网络不太好，请稍后再试'); return; }
        if (bb().includes(c.with)) { UI.toast('消息未送达'); return; }
        const [m] = c.msgs.splice(i, 1);
        delete m.fail;
        m.ts = Date.now(); m.t = Store.now();
        c.msgs.push(m);
        Store.emit('chat', { cid: id });
        paintMsgs(id);
      },
      game: async () => {
        const id = App.params('dm').id;
        const c = S().chats[id];
        if (blockedDm()) return;
        if (offline()) { UI.toast('网络不太好，请稍后再试'); return; }
        const min = D.roomBets[0];
        if (S().coins < min) { Shop.lack({ need: min }); return; }
        if (S().rooms.some((r) => r.mine)) { UI.toast('你已经有一个房间了'); return; }
        const uid = c.with;
        if (lastInv[uid] && Date.now() - lastInv[uid] < 30000) { UI.toast('已经邀请过了，等等TA吧'); return; }
        if (!window.Rooms || !Rooms.pickBet) { UI.toast('好友房加载中'); return; }
        const bet = await Rooms.pickBet();
        if (bet === null || bet === undefined || App.top() !== 'dm' || App.params('dm').id !== id) return;
        const r = Store.createRoom({ name: `${S().user.name}的${GAME.name}房间`, game: D.GAME, max: 2, private: true, premium: false, lang: '中文', bet });
        lastInv[uid] = Date.now();
        Store.post(id, { from: 'me', type: 'invite', room: r.id, bet, ts: Date.now(), id: mkId(), text: `来我房间下一局${GAME.name}！底注${UI.fmt(bet)}金币，赢家拿走奖池` });
        Store.count('invites');
        paintMsgs(id);
        if (!P(uid).online) { UI.toast(`${nameOf(uid)}不在线，上线后会看到邀请`); return; }
        if (bb().includes(uid)) return; // 对方把我拉黑：卡片照常发出，对方收不到
        setTimeout(() => {
          Store.post(id, { from: uid, text: '等我一下，马上来', ts: Date.now(), id: mkId() }, { read: App.top() === 'dm' });
          paintMsgs(id);
          setTimeout(() => {
            if (!S().rooms.includes(r) || r.seats.length >= r.max || r.seats.includes(uid)) return;
            Store.sit(r.id, uid);
            notify({ img: P(uid).avatar, title: `${nameOf(uid)}加入了你的房间`, text: `${GAME.name} · ${r.seats.length}/${r.max}`, btn: '进入', onTap: () => App.go('room', { id: r.id }) });
            paintMsgs(id);
          }, 2200);
        }, 1500);
      },
      join: (el) => {
        const id = App.params('dm').id;
        const c = S().chats[id];
        const m = c.msgs.find((x) => x.room === el.dataset.room && (!el.dataset.i || x.id === el.dataset.i)) || c.msgs.find((x) => x.room === el.dataset.room);
        if (!m) return;
        const st = cardState(m);
        const r = m.room ? Store.room(m.room) : null;
        const closed = st === 'cancel' || st === 'expire';
        if (!closed && r && (r.seats.includes('me') || m.from === 'me')) { App.go('room', { id: m.room }); return; }
        if (st !== 'valid') { UI.toast(CARD_TIP[st]); paintMsgs(id); return; }
        const bet = r.bet || D.roomBets[0];
        if (S().coins < bet) { const stk = D.stakes.find((x) => x.bet === bet); Shop.lack({ need: bet, stake: stk && stk.id }); return; }
        if (window.Rooms && Rooms.join) Rooms.join(m.room);
      },
    },
  });

  /** 在私聊里留一张邀请卡片（首页“和好友玩”、玩家主页“邀请”、房间“邀请好友”发出的邀请）；同一房间同一好友只留一张 */
  function cardInvite(uid, roomId) {
    const r = Store.room(roomId);
    if (!r || !P(uid)) return;
    const c = Store.dm(uid);
    if (c.msgs.some((m) => m.type === 'invite' && m.room === roomId)) return;
    const bet = r.bet || D.roomBets[0];
    Store.post(uid, { from: 'me', type: 'invite', room: roomId, bet, ts: Date.now(), id: mkId(), text: `来我房间下一局${GAME.name}！底注${UI.fmt(bet)}金币，赢家拿走奖池` });
  }

  /* ================= 4.13 好友申请页 ================= */
  App.page('requests', {
    render(el) {
      const list = reqList();
      el.innerHTML = `${UI.nav({ title: '好友申请', cls: 'is-white' })}
        <div class="body" data-scroll="main">${list.length ? `<div class="req-list">${list.map((u) => {
          const p = P(u);
          const n = playedWith(u);
          return `<div class="req-row">${UI.av(u, 52, { on: true })}
            <span class="row-main" data-go="profile" data-uid="${u}"><b>${esc(p.name)}</b><span>ID ${p.uid} · ${n ? `和你玩过${n}局` : `对局${p.games}局`} · 胜率${p.win}%</span></span>
            <button class="btn btn-ghost btn-sm" data-act="decline" data-uid="${u}">拒绝</button>
            <button class="btn btn-primary btn-sm" data-act="accept" data-uid="${u}">同意</button>
          </div>`;
        }).join('')}</div>` : UI.empty('暂时没有好友申请', `${IMG}brand/mascot.png`)}</div>`;
    },
    act: {
      accept: (el) => { accept(el.dataset.uid); App.refresh('requests'); },
      decline: (el) => { decline(el.dataset.uid); App.refresh('requests'); },
    },
  });

  /* ================= 4.13 添加好友 ================= */
  let query = ''; // 离开再进来保留上次的搜索；重新打开 app 后清空
  let draft = '';
  /** 搜索：完整 8 位 ID 找人；昵称包含关键词（不区分大小写）；不足 8 位数字只按昵称；不显示自己、机器人 */
  function search(q) {
    q = q.trim();
    if (!q) return [];
    const lo = q.toLowerCase();
    const full = /^\d{8}$/.test(q);
    const hits = Object.values(D.people).filter((p) => !['stella', 'me'].includes(p.id) && !isBot(p.id) && ((full && p.uid === q) || p.name.toLowerCase().includes(lo)));
    const tier = (p) => (full && p.uid === q ? 0 : p.name.toLowerCase() === lo ? 1 : 2);
    return hits.sort((a, b) => tier(a) - tier(b) || (b.online ? 1 : 0) - (a.online ? 1 : 0));
  }
  function personRow(p) {
    return `<div class="fr-row" data-go="profile" data-uid="${p.id}">${UI.av(p.id, 46, { on: true })}<span class="row-main"><b>${esc(p.name)}</b><span>ID ${p.uid}</span></span>${relBtn(p.id)}</div>`;
  }
  function results() {
    if (!query.trim()) return '';
    const all = search(query);
    if (!all.length) return `<p class="af-none">没有找到“${esc(query.trim())}”</p>`;
    const hits = all.slice(0, 20);
    const names = {};
    hits.forEach((p) => { names[p.name] = (names[p.name] || 0) + 1; });
    const dup = Object.values(names).some((n) => n >= 2);
    return `${dup ? '<p class="af-tip">有重名的玩家，请核对ID再添加</p>' : ''}${hits.map(personRow).join('')}${all.length >= 20 ? '<p class="af-tip">只显示前20个结果，输入完整的ID可以准确找到TA</p>' : ''}`;
  }
  App.page('addfriend', {
    render(el) {
      sweep();
      const recent = recentList();
      draft = draft || query;
      el.innerHTML = `${UI.nav({ title: '添加好友', cls: 'is-white' })}
        <div class="body af-body" data-scroll="main">
          <form class="field af-search" onsubmit="return false">${UI.ic('search', 18)}<input class="af-in" maxlength="30" placeholder="搜索昵称或ID" value="${esc(draft)}" enterkeyhint="search"><button type="button" class="af-clear" data-act="clear" aria-label="清除" ${draft ? '' : 'hidden'}>${UI.ic('x', 16)}</button><button type="button" class="btn btn-primary btn-sm" data-act="search">搜索</button></form>
          <div class="af-results">${results()}</div>
          <div class="af-me card"><div class="row-main"><b>我的ID · ${S().user.uid}</b><span>分享ID，让好友快速找到你</span></div><button class="btn btn-line btn-sm" data-act="copy">${UI.ic('copy', 14)} 复制</button><button class="btn btn-primary btn-sm" data-act="shareId">${UI.ic('share', 14)} 分享</button></div>
          <button class="af-inv" data-act="sgNfInvite">${UI.ic('share', 20)}<span class="row-main"><b>邀请朋友来 Soulgame</b><span>发链接给朋友，下载后就能一起玩</span></span>${UI.ic('right', 18)}</button>
          <div class="fr-hd">最近一起玩过</div>
          ${recent.map((u) => personRow(P(u))).join('') || UI.empty('玩一局就能认识新朋友')}
          <div class="bottom-space"></div>
        </div>`;
      const input = el.querySelector('.af-in');
      input.addEventListener('input', () => { draft = input.value; el.querySelector('.af-clear').hidden = !draft; });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.querySelector('[data-act="search"]').click(); } });
    },
    act: {
      search: (el) => {
        const page = document.querySelector('.page[data-page="addfriend"]');
        const q = page.querySelector('.af-in').value.trim();
        if (!q) return; // 空关键词：不搜索，也不提示
        if (offline()) { UI.toast('网络不太好，请稍后再试'); return; }
        if (el.classList.contains('is-loading')) return;
        el.classList.add('is-loading');
        setTimeout(() => { query = q; draft = q; App.refresh('addfriend'); }, 220);
      },
      clear: () => { query = ''; draft = ''; App.refresh('addfriend'); },
      copy: () => { copyText(S().user.uid); UI.toast(`已复制ID ${S().user.uid}`); },
      shareId: () => UI.share({ title: '分享我的ID', text: `来 Soulgame 加我好友吧！我的ID是${S().user.uid}` }),
    },
  });

  /* ================= 4.13 玩家主页 ================= */
  const playerOk = (uid) => !!P(uid) && !isBot(uid);
  App.page('profile', {
    render(el, p) {
      const uid = p.uid;
      if (isBot(uid) && P(uid)) { el.innerHTML = UI.nav({ title: '个人主页' }) + UI.empty('该玩家没有个人主页'); return; }
      const Pl = P(uid);
      if (!Pl) {
        el.innerHTML = `${UI.nav({ title: '个人主页', cls: 'is-white' })}<div class="body"><div class="pf-gone">${av(uid, 92)}<h1>已注销用户</h1></div></div>`;
        return;
      }
      sweep();
      const r = rel(uid);
      const played = playedWith(uid);
      el.innerHTML = `
        <div class="pf-bg" style="background:${UI.bg(Pl.bg)}"></div>
        ${UI.nav({ cls: 'is-light', right: `<button class="icon-btn" data-act="more" aria-label="更多">${UI.ic('more', 22)}</button>` })}
        <div class="body pf-body" data-scroll="main">
          <div class="pf-card">
            <div class="pf-av">${UI.av(uid, 92, { on: true })}</div>
            <h1>${esc(Pl.name)}</h1>
            <p class="pf-id"><button class="pf-idb" data-act="copyId">ID ${Pl.uid}</button> · ${Pl.online ? `<span class="is-on">${esc(Pl.status || '在线')}</span>` : `${esc(Pl.seen)}在线`}</p>
            <p class="pf-bio">${esc(Pl.bio || '这个人很懒，什么都没写')}</p>
            <div class="pf-stats"><span><b>${Pl.games}</b>对局</span><span><b>${Pl.games ? `${Pl.win}%` : '—'}</b>胜率</span></div>
          </div>
          <div class="sec-hd"><h2>${GAME.name}战绩</h2></div>
          <div class="pf-c4 card">
            <img class="pf-c4-ic" src="${GAME.icon}" alt="">
            <span class="row-main"><b>${GAME.name}</b><span>共${Pl.games}局 · 胜率${Pl.games ? `${Pl.win}%` : '—'}</span></span>
            <span class="pf-c4-vs">${played ? `<b>${played}<small>局</small></b><i>和你玩过</i>` : '<i>还没和你<br>一起玩过</i>'}</span>
          </div>
          <div class="bottom-space" style="height:100px"></div>
        </div>
        <div class="pf-foot">
          ${r === 'blocked' ? `<button class="btn btn-ghost btn-lg btn-block" data-act="unblock">${UI.ic('ban', 18)} 已拉黑 · 移出黑名单</button>`
            : r === 'friend' ? `<button class="btn btn-ghost btn-lg" data-go="dm" data-id="${uid}">${UI.ic('msg', 18)} 发消息</button><button class="btn btn-primary btn-lg" data-act="invite">${UI.ic('gamepad', 18)} 邀请</button>`
              : r === 'incoming' ? `<button class="btn btn-primary btn-lg btn-block" data-act="accept">${UI.ic('userCheck', 18)} 同意申请</button>`
                : r === 'sent' ? `<button class="btn is-disabled btn-lg btn-block">${UI.ic('check', 18)} 已发送申请</button>`
                  : `<button class="btn btn-primary btn-lg btn-block" data-act="add">${UI.ic('userPlus', 18)} 加好友</button>`}
        </div>`;
    },
    act: {
      copyId: () => { const u = P(App.params('profile').uid).uid; copyText(u); UI.toast(`已复制ID ${u}`); },
      invite: () => {
        const uid = App.params('profile').uid;
        if (!P(uid).online) { UI.toast(`${nameOf(uid)}现在不在线`); return; }
        if (window.Rooms && Rooms.withFriend) Rooms.withFriend(uid);
      },
      add: () => { add(App.params('profile').uid); App.refresh('profile'); },
      accept: () => { accept(App.params('profile').uid); App.refresh('profile'); },
      unblock: () => unblockOf(App.params('profile').uid),
      more: () => {
        const uid = App.params('profile').uid;
        if (!playerOk(uid)) return;
        const f = Store.isFriend(uid);
        const b = Store.isBlocked(uid);
        const c = UI.sheet({
          html: `<div class="cells sheet-cells">
            ${f ? `<button class="cell" data-act="remove">${UI.ic('userMinus', 20, 'cell-ic')}<span class="cell-main">删除好友</span></button>` : ''}
            ${b ? `<button class="cell" data-act="unblock">${UI.ic('ban', 20, 'cell-ic')}<span class="cell-main">移出黑名单</span></button>`
              : `<button class="cell" data-act="block">${UI.ic('ban', 20, 'cell-ic')}<span class="cell-main">拉黑</span></button>`}
            <button class="cell" data-act="report">${UI.ic('flag', 20, 'cell-ic')}<span class="cell-main">举报</span></button>
            <button class="cell" data-act="close"><span class="cell-main" style="text-align:center">取消</span></button></div>`,
          acts: {
            remove: async () => {
              c.close();
              const ok = await UI.confirm({ title: `删除好友${esc(nameOf(uid))}？`, text: '删除后你们将从彼此的好友列表中消失。', ok: '删除', danger: true });
              if (!ok) return;
              Store.unfriend(uid);
              UI.toast('已删除好友');
              App.refresh('profile');
            },
            report: () => { c.close(); report({ type: 'profile', targetId: uid, name: nameOf(uid) }); },
            block: async () => {
              c.close();
              const ok = await UI.confirm({ title: `拉黑${esc(nameOf(uid))}？`, text: `拉黑后对方不能给你发消息、发游戏邀请、申请加你好友${f ? '，你们的好友关系也会解除' : ''}。可以在“设置 → 黑名单”里移出。`, ok: '拉黑', danger: true });
              if (!ok) return;
              if (Store.block(uid) === 'full') { UI.toast('黑名单已满，先移出一些人'); return; }
              UI.toast(`已拉黑${nameOf(uid)}`);
              App.refresh('profile');
            },
            unblock: () => { c.close(); unblockOf(uid); },
          },
        });
      },
    },
  });
  async function unblockOf(uid) {
    const ok = await UI.confirm({ title: `把${esc(nameOf(uid))}移出黑名单？`, text: '移出后对方可以再给你发消息、加你好友。', ok: '移出' });
    if (!ok) return;
    Store.unblock(uid);
    UI.toast('已移出黑名单');
    App.refresh('profile');
  }

  /* ================= 演示：示例好友、模拟收到申请 / 邀请、被拉黑 ================= */
  /** 填充示例好友：变成有好友、聊天记录、好友申请的老用户（已有的好友和聊天保留）。设置 → 演示调试的按钮调用 Store.seedFriends() */
  const DEMO_FRIENDS = ['lily', 'kai', 'mia', 'alex', 'daniel', 'lucas', 'sofia', 'emma', 'aisha', 'sg2', 'sg3'];
  function seedFriends() {
    const s = S();
    sweep();
    const keep = (u) => !Store.isBlocked(u) && u !== 'ryan';
    s.friends = [...new Set([...s.friends, ...DEMO_FRIENDS])].filter(keep);
    s.requests = [...new Set([...s.requests, 'noah', 'grace', 'sg4'])].filter((u) => !s.friends.includes(u) && !Store.isBlocked(u));
    s.reqT = s.reqT || {};
    // grace 的申请还剩 1 天有效：点“跳到下一天”后会自动失效
    s.requests.forEach((u) => { if (!s.reqT[u]) s.reqT[u] = { t: Date.now() - (u === 'noah' ? 3600e3 : u === 'sg4' ? 600e3 : 2 * 864e5), day: u === 'grace' ? s.day - (REQ_DAYS - 1) : s.day }; });
    if (!s.sent.includes('marco') && !s.friends.includes('marco')) { s.sent.push('marco'); s.sentT = s.sentT || {}; s.sentT.marco = { t: Date.now() - 864e5, day: s.day }; }
    s.recent = [...new Set([...s.recent, 'victor', 'marco', 'hana'])].slice(0, 8);
    // ryan 把你拉黑了：好友关系已解除，聊天保留；你给他发消息会显示红色感叹号
    if (!bb().includes('ryan')) bb().push('ryan');
    const demo = clone(D.chats);
    delete demo.squad; // 1.1 没有群聊
    demo.sg2 = { type: 'dm', with: 'sg2', unread: 1, msgs: [{ from: 'sg2', text: '来一局？', t: '08:12' }] };
    demo.sg3 = { type: 'dm', with: 'sg3', unread: 0, msgs: [{ from: 'me', text: '改天约', t: '周日' }] };
    demo.ryan = { type: 'dm', with: 'ryan', unread: 0, msgs: [{ from: 'ryan', text: '上次那局真险', t: '周五' }, { from: 'me', text: '哈哈下次再来', t: '周五' }] };
    // 邀请卡片的五种状态
    demo.lily.msgs.forEach((m) => { if (m.type === 'invite') m.text = `来我房间下一局${GAME.name}！底注100金币，赢家拿走奖池`; });
    demo.kai.msgs.push({ from: 'kai', type: 'invite', room: 'full1', text: `来我房间下一局${GAME.name}！底注500金币，赢家拿走奖池`, t: '08:50' });
    demo.mia.msgs.push({ from: 'mia', type: 'invite', room: 'play1', text: `来我房间下一局${GAME.name}！底注100金币，赢家拿走奖池`, t: '周日' });
    demo.alex.msgs.push({ from: 'alex', type: 'invite', room: 'gone1', final: 'cancel', text: `来我房间下一局${GAME.name}！底注100金币，赢家拿走奖池`, t: '周六' });
    demo.sofia = { type: 'dm', with: 'sofia', unread: 0, msgs: [{ from: 'sofia', type: 'invite', room: 'gone2', final: 'expire', text: `来我房间下一局${GAME.name}！底注100金币，赢家拿走奖池`, t: '周六' }] };
    Object.keys(demo).forEach((id) => { if (!s.chats[id]) s.chats[id] = demo[id]; });
    s.chatOrder = [...new Set([...s.chatOrder, 'lily', 'sg2', 'kai', 'system', 'mia', 'alex', 'sg3', 'sofia', 'ryan'])].filter((id) => s.chats[id]);
    if (!s.seededOfficial) {
      s.seededOfficial = true;
      const sys = s.chats.system;
      sys.msgs.push({ from: 'system', text: '你的个性签名不符合社区规范，已被清除。', t: '周二' });
      sys.unread = (sys.unread || 0) + 1;
    }
    Store.emit('friend', {});
  }
  function simRequest(uid) {
    const s = S();
    uid = uid || ['noah', 'grace', 'sg4', 'zoe', 'jade', 'ethan'].find((u) => rel(u) === 'stranger');
    if (!uid || Store.isBlocked(uid)) return;
    s.requests.push(uid);
    s.reqT = s.reqT || {};
    s.reqT[uid] = { t: Date.now(), day: s.day };
    Store.emit('friend', { id: uid });
    if (s.settings.friend !== false) notify({ img: P(uid).avatar, title: `${nameOf(uid)}想加你为好友`, text: `ID ${P(uid).uid} · 点击查看`, btn: '查看', onTap: () => App.go('requests') });
    refreshSoon();
  }
  /** 演示：好友邀请你一起玩（在私聊里留一张有效的邀请卡片，弹通知） */
  function simInvite(uid) {
    const s = S();
    uid = uid || s.friends.find((u) => P(u) && P(u).online && !bb().includes(u));
    if (!uid) { UI.toast('先填充示例好友'); return; }
    const rid = `inv${Date.now().toString(36)}`;
    s.rooms.push({ id: rid, name: `${nameOf(uid)}的房间`, game: D.GAME, max: 2, seats: [uid], host: uid, lang: '中文', premium: false, private: true, bet: 100 });
    Store.dm(uid);
    Store.post(uid, { from: uid, type: 'invite', room: rid, bet: 100, ts: Date.now(), id: mkId(), text: `来我房间下一局${GAME.name}！底注100金币，赢家拿走奖池` }, { read: App.top() === 'dm' && App.params('dm').id === uid });
    if (s.settings.invite !== false) notify({ img: P(uid).avatar, title: `${nameOf(uid)}邀请你一起玩`, text: `${GAME.name} · ${nameOf(uid)}的房间 1/2`, btn: '查看', onTap: () => App.go('dm', { id: uid }) });
    paintMsgs(uid);
  }
  function blockedBy(uid, on = true) {
    const list = bb();
    if (on && !list.includes(uid)) { list.push(uid); if (Store.isFriend(uid)) Store.unfriend(uid); }
    if (!on) S().blockedBy = list.filter((x) => x !== uid);
    Store.save();
  }
  Store.seedFriends = seedFriends;
  Store.official = official;

  const Social = { add, accept, decline, rel, isBot, official, cardInvite, simRequest, simInvite, blockedBy, notify, sweep, search, rate: 0.6, CAP };
  window.Social = Social;
})();
