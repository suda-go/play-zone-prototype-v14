/**
 * 1.1 和好友玩与好友房（需求文档 4.16）
 * 房间是私密的 2 人房：房主 + 1 位被邀请的好友，没有机器人、没有房间列表、没有分享链接、没有房卡、没有免费档。
 * 流程：和好友玩 / 好友邀请 → 选入场金币（100、500、2,000、10k）→ 建房间并向好友发邀请卡片 → 好友加入 →
 *       两个人都准备 → 3 秒倒计时 → 扣入场金币（每人）→ Ludo.startFriendRoom → 一局结束回到同一个房间再来一局
 *
 * 对外接口（window.Rooms）
 *   withFriend(uid, stakeId?, opt?)  开房并邀请好友；不传 stakeId 弹“选入场金币”；opt.stay=true 时开好后不进房间页（私聊页入口）
 *   join(roomId)                     邀请卡片点“加入”（房主自己点是“进入房间”）
 *   checkCoins()                     金币连最低一档都不够时弹 Shop.lack 返回 false
 *   guard('快速开始'|'本地对战')      在好友房里想开别的玩法：弹“你还在好友房里”，确认后离开房间，返回 Promise<boolean>
 *   current()                        我所在的好友房（没有返回 null）
 *   backToRoom(roomId?)              一局结束后“返回房间”
 *   exitRoom()                       一局结束后点“大厅”：直接离开房间（房主离开则解散），不弹确认
 *   simInvite(uid?, stakeId?)        演示：好友开房间并邀请我（设置 → 演示调试 → 模拟被好友邀请）
 *   cfg                              演示参数（倒计时秒数、掉线保留、自动解散时长），自动化测试里可调小
 * 房间数据存在 Store.s.rooms（fr:true 的是好友房），字段：
 *   id、no（6 位房间号）、name、game、max:2、seats:[uid]、host、mine、stakeId、bet、
 *   state（等人 / 人齐了 / 倒计时 / 对局中 / 已解散）、endWhy（host 房主离开 / expire 超时 / away 房主掉线）、invited（最近一次邀请的好友）
 * 邀请卡片（私聊里）：{ type:'invite', roomId, stakeId, state:'有效'|'已满'|'已开始'|'已取消'|'已过期', room, game, text }
 */
(() => {
  'use strict';
  const cfg = { cd: 3, away: 60000, idle: 30 * 60000, reinvite: 30000, join: [3000, 6000], gap: 2000 };
  const rt = {}; // 房间运行时状态（准备、聊天、定时器），不存盘
  const PHRASES = ['大家好 👋', '准备好了吗？', '冲冲冲！', '再来一局？', 'GG 🤝'];
  const HELLO = ['嗨！👋', '开整！', '我随时可以', '哈喽哈喽', '大家加油 🍀'];
  const REPLY = ['😂', '好嘞！', '+1', '冲冲冲', '准备好了！', 'GG'];
  const BAD = ['傻逼', '傻B', 'bodoh', 'anjing', 'fuck'];
  const FINAL = ['已取消', '已过期'];
  const esc = (v) => UI.esc(v);
  const rooms = () => Store.s.rooms;
  const find = (id) => rooms().find((r) => r.id === id);
  const live = (r) => !!r && r.fr && r.state !== '已解散';
  const myRoom = () => rooms().find((r) => live(r) && r.seats.includes('me')) || null;
  const nameOf = (uid) => (uid === 'me' ? '你' : (D.people[uid] ? D.people[uid].name : '好友'));
  const stakeOf = (id) => D.stake[id] || D.stakes[0];
  const minBet = () => D.stakes[0].bet;
  const gameName = () => (D.game[D.GAME] || { name: 'Ludo' }).name;
  const pageEl = () => document.querySelector('.page[data-page="room"]');
  const curRoom = () => (App.top() === 'room' ? App.params('room').id : null);
  const otherOf = (r) => r.seats.find((u) => u !== 'me') || null;
  const muted = () => {
    const m = Store.s.mute;
    if (!m) return false;
    if (typeof m === 'object') return !m.until || m.until > Date.now();
    if (typeof m === 'number') return m === 1 || m > Date.now();
    return true;
  };
  /** 敏感词替换成 ***（不拦截整条）；词表放在 data.js（D.sensitive / D.badWords），没有时用演示词 */
  function censor(text) {
    if (window.UI && typeof UI.censor === 'function') return UI.censor(text);
    const list = [...(D.sensitive || D.sensitiveWords || D.badWords || []), ...BAD];
    return list.reduce((t, w) => (w ? t.replace(new RegExp(String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '***') : t), text);
  }
  /** 能弹顶部通知的页面：不在房间页、匹配页、对局页、结算页 */
  const canNotify = () => !['room', 'lmatch', 'lgame', 'lresult'].includes(App.top());
  function state(id) {
    if (!rt[id]) rt[id] = { ready: {}, away: {}, poor: {}, msgs: [], timers: [], cd: 0, n: 0, last: 0, idleT: 0, joinT: 0 };
    return rt[id];
  }
  function later(r, fn, ms) {
    const st = state(r.id);
    const t = setTimeout(() => { st.timers = st.timers.filter((x) => x !== t); if (live(r)) fn(); }, ms);
    st.timers.push(t);
    return t;
  }
  function stopSim(id) {
    const st = rt[id];
    if (!st) return;
    st.timers.forEach(clearTimeout);
    st.timers = [];
    clearTimeout(st.idleT);
    clearTimeout(st.joinT);
    clearInterval(st.cd);
    st.cd = 0;
  }
  /* ================= 金币检查、选入场金币 ================= */
  /** 金币连最低一档都不够：弹金币不足（Shop.lack），返回 false */
  function checkCoins() {
    if (Store.s.coins >= minBet()) return true;
    Shop.lack({ need: minBet(), stake: D.stakes[0].id, where: '好友房最低' });
    return false;
  }
  function stakeOpt(st, sel) {
    const poor = st.bet > Store.s.coins;
    return `<button class="bet-op ${sel ? 'is-on' : ''} ${poor ? 'is-poor' : ''}" data-act="bet" data-id="${st.id}">
      <b>${UI.cur('coins', 18)}${UI.fmt(st.bet)}</b><span>奖池 ${UI.fmt(st.bet * 2)}</span>${poor ? '<i>金币不足</i>' : ''}</button>`;
  }
  const poorToast = () => { UI.toast('金币不够这一档，选低一点或先去赚金币'); Sfx.play('error'); };
  /** 选入场金币，返回 Promise<stakeId|null>；点档位的瞬间再校验一次余额 */
  function pickStake(uid) {
    return new Promise((resolve) => {
      let val = null;
      const c = UI.sheet({
        title: uid ? `和${esc(nameOf(uid))}玩 · 选入场金币` : '选择入场金币',
        sub: '赢家拿走奖池（底注×2），平局退还', cls: 'sheet-bet',
        html: `<div class="bet-grid">${D.stakes.map((st, i) => stakeOpt(st, i === 0)).join('')}</div>`,
        acts: { bet: (el) => { const st = stakeOf(el.dataset.id); if (st.bet > Store.s.coins) { poorToast(); return; } val = st.id; c.close(); } },
        onClose: () => resolve(val),
      });
    });
  }
  /** 兼容旧调用：返回入场金币数 */
  async function pickBet() {
    if (!checkCoins()) return null;
    const id = await pickStake();
    return id ? stakeOf(id).bet : null;
  }
  /* ================= 邀请卡片 ================= */
  function cardState(r, st, onlyUid) {
    let n = 0;
    Object.entries(Store.s.chats).forEach(([cid, c]) => {
      if (onlyUid && c.with !== onlyUid) return;
      (c.msgs || []).forEach((m) => {
        if (m.type === 'invite' && (m.roomId || m.room) === r.id && !FINAL.includes(m.state) && m.state !== st) { m.state = st; n += 1; }
      });
      if (n) Store.emit('chat', { cid });
    });
    if (n) Store.save();
  }
  function syncCard(r) {
    if (r.state === '已解散') return;
    cardState(r, r.state === '对局中' ? '已开始' : r.seats.length >= r.max ? '已满' : '有效');
  }
  function postCard(r, uid) {
    Store.dm(uid);
    Store.post(uid, {
      from: 'me', type: 'invite', game: D.GAME, room: r.id, roomId: r.id, stakeId: r.stakeId, state: '有效',
      text: `来我房间下一局 ${gameName()}！底注${UI.fmt(r.bet)}金币，赢家拿走奖池`,
    }, { read: true });
  }
  /* ================= 房间状态 ================= */
  function sync(r) {
    if (r.state === '已解散') return;
    if (r.state !== '对局中') r.state = state(r.id).cd ? '倒计时' : r.seats.length >= r.max ? '人齐了' : '等人';
    syncCard(r);
    Store.save();
  }
  function sys(r, text) {
    state(r.id).msgs.push({ type: 'sys', text });
    paint(r);
  }
  function say(r, uid, text) {
    state(r.id).msgs.push({ type: 'msg', uid, text });
    paint(r);
  }
  /** 房间里的“模拟对方”：进房后过一会儿自动准备（回来、再来一局后同样） */
  function autoReady(r, uid) {
    const st = state(r.id);
    st.ready[uid] = false;
    later(r, () => { if (r.seats.includes(uid) && !st.away[uid] && r.state !== '对局中') { st.ready[uid] = true; paint(r); check(r); } }, 1800 + Math.random() * 900);
  }
  function armIdle(r) {
    const st = state(r.id);
    clearTimeout(st.idleT);
    st.idleT = setTimeout(() => expire(r), cfg.idle);
  }
  /* ================= 开房 ================= */
  function busyMsg(kind) {
    const stack = App.stack();
    if (stack.includes('lmatch')) return `正在匹配中，先取消匹配再${kind}`;
    if (stack.includes('lgame')) return `正在对局中，先结束对局再${kind}`;
    return '';
  }
  /**
   * 开房并邀请好友。检查顺序（4.16.5）：金币够 100 → 好友状态 → 不在匹配或对局中 → 选入场金币 → 是否在别的房间 → 再查好友关系 → 建房
   * @returns {Promise<string|false>} 房间 id，失败 false
   */
  async function withFriend(uid, stakeId, opt = {}) {
    if (!checkCoins()) return false;
    const p = D.people[uid];
    if (!p || p.bot) return false;
    if (!Store.isFriend(uid) || Store.isBlocked(uid)) { UI.toast(`暂时无法邀请${p.name}`); return false; }
    if (!p.online) { UI.toast(`${p.name}现在不在线`); return false; }
    const bm = busyMsg('开房间');
    if (bm) { UI.toast(bm); return false; }
    const sid = stakeId ? stakeOf(stakeId).id : await pickStake(uid);
    if (!sid) return false;
    const stake = stakeOf(sid);
    if (stake.bet > Store.s.coins) { poorToast(); return false; }
    const old = myRoom();
    if (old) {
      const ok = await UI.confirm({ title: `你已经在${esc(old.name)}里`, text: '要离开那个房间，开一个新房间吗？', ok: '离开并新开', cancel: '取消' });
      if (!ok) return false;
      leaveRoom(old);
    }
    if (!Store.isFriend(uid) || Store.isBlocked(uid)) { UI.toast(`暂时无法邀请${p.name}`); return false; }
    const r = {
      id: 'fr' + Date.now().toString(36), fr: true, no: String(100000 + Math.floor(Math.random() * 900000)),
      name: `${Store.s.user.name}的${gameName()}房间`, game: D.GAME, max: 2, seats: ['me'], host: 'me', mine: true, private: true, lang: '中文',
      stakeId: stake.id, bet: stake.bet, state: '等人', invited: null, invAt: {}, counted: {}, born: Date.now(),
    };
    rooms().unshift(r);
    state(r.id).msgs.push({ type: 'sys', text: `房间已创建，入场金币${UI.fmt(r.bet)}，赢家拿走奖池${UI.fmt(r.bet * 2)}。` });
    armIdle(r);
    Store.save();
    invite(r, uid);
    if (opt.stay) return r.id;
    App.whenIdle(() => App.go('room', { id: r.id }));
    return r.id;
  }
  /** 向好友发邀请：留一张私聊卡片，好友 3 到 6 秒后加入（演示）；同一好友 30 秒内只能邀请一次 */
  function invite(r, uid) {
    if (r.seats.length >= r.max) { UI.toast('房间已满'); return false; }
    if (!Store.isFriend(uid) || Store.isBlocked(uid)) { UI.toast(`暂时无法邀请${nameOf(uid)}`); return false; }
    const now = Date.now();
    if (r.invAt[uid] && now - r.invAt[uid] < cfg.reinvite) { UI.toast('已经邀请过了，等等TA吧'); return false; }
    r.invAt[uid] = now;
    r.invited = uid;
    postCard(r, uid);
    if (!r.counted[uid]) { r.counted[uid] = 1; Store.count('invites'); }
    Store.save();
    const p = D.people[uid];
    sys(r, `你邀请了${p.name}`);
    UI.toast(p.online ? `已向${p.name}发送邀请` : `${p.name}不在线，上线后会看到邀请`);
    const st = state(r.id);
    clearTimeout(st.joinT);
    if (p.online) {
      // 在“对局中”“在房间中”的好友：邀请照常发，对方晚一点才看到
      const busy = ['对局中', '在房间中', '正在开房'].includes(p.status);
      const wait = UI.rand(cfg.join[0], cfg.join[1]) + (busy ? 6000 : 0);
      if (busy) sys(r, `${p.name}${p.status}，结束后会看到邀请`);
      st.joinT = later(r, () => friendJoin(r, uid), wait);
    }
    paint(r);
    return true;
  }
  function friendJoin(r, uid) {
    if (r.seats.length >= r.max || !Store.isFriend(uid) || Store.isBlocked(uid)) return;
    r.seats.push(uid);
    const st = state(r.id);
    st.msgs.push({ type: 'sys', text: `${nameOf(uid)}加入了房间` });
    sync(r);
    paint(r);
    if (curRoom() !== r.id && canNotify()) {
      UI.notify({ img: D.people[uid].avatar, title: `${esc(nameOf(uid))}加入了你的房间`, text: `${gameName()} · ${r.seats.length}/${r.max}`, btn: '进入', onTap: () => App.go('room', { id: r.id }) });
    }
    later(r, () => say(r, uid, UI.pick(HELLO)), 1100);
    autoReady(r, uid);
  }
  /* ================= 加入（邀请卡片点“加入”） ================= */
  async function join(id) {
    const r = find(id);
    if (!live(r)) { UI.toast('邀请已过期'); return false; }
    if (r.seats.includes('me')) { App.go('room', { id }); return true; }
    if (r.seats.length >= r.max) { UI.toast('房间已经满了'); cardState(r, '已满'); return false; }
    if (!Store.isFriend(r.host) || Store.isBlocked(r.host)) { UI.toast('邀请已过期'); cardState(r, '已取消', r.host); return false; }
    const bm = busyMsg('加入房间');
    if (bm) { UI.toast(bm); return false; }
    if (r.bet > Store.s.coins) { Shop.lack({ need: r.bet, stake: r.stakeId, where: '好友房' }); return false; }
    const old = myRoom();
    if (old) {
      const ok = await UI.confirm({ title: `你已经在${esc(old.name)}里`, text: '要离开那个房间，加入这个房间吗？', ok: '离开并加入', cancel: '取消' });
      if (!ok) return false;
      leaveRoom(old);
      if (!live(r) || r.seats.length >= r.max) { UI.toast(live(r) ? '房间已经满了' : '邀请已过期'); return false; }
    }
    r.seats.push('me');
    const st = state(r.id);
    st.ready = {};
    st.msgs.push({ type: 'sys', text: `你加入了房间。入场金币${UI.fmt(r.bet)}，开局时扣除` });
    sync(r);
    armIdle(r);
    autoReady(r, r.host);
    later(r, () => say(r, r.host, UI.pick(HELLO)), 1200);
    App.go('room', { id });
    return true;
  }
  /** 演示：好友开了房间并邀请我（私聊里出现卡片，顶部弹通知） */
  function simInvite(uid, stakeId) {
    const cand = Store.s.friends.filter((u) => D.people[u] && D.people[u].online && !Store.isBlocked(u));
    const who = uid || (cand.length ? UI.pick(cand) : null);
    if (!who) { UI.toast('还没有在线好友，先填充示例好友'); return null; }
    const stake = stakeOf(stakeId || 's1');
    const p = D.people[who];
    const r = {
      id: 'fr' + Date.now().toString(36), fr: true, no: String(100000 + Math.floor(Math.random() * 900000)),
      name: `${p.name}的${gameName()}房间`, game: D.GAME, max: 2, seats: [who], host: who, mine: false, private: true, lang: '中文',
      stakeId: stake.id, bet: stake.bet, state: '等人', invited: 'me', invAt: {}, counted: {}, born: Date.now(),
    };
    rooms().unshift(r);
    state(r.id).msgs.push({ type: 'sys', text: `房间已创建，入场金币${UI.fmt(r.bet)}，赢家拿走奖池${UI.fmt(r.bet * 2)}。` });
    Store.dm(who);
    Store.post(who, {
      from: who, type: 'invite', game: D.GAME, room: r.id, roomId: r.id, stakeId: r.stakeId, state: '有效',
      text: `来我房间下一局 ${gameName()}！底注${UI.fmt(r.bet)}金币，赢家拿走奖池`,
    });
    Store.save();
    if (canNotify() && Store.s.settings.invite !== false) {
      UI.notify({ img: p.avatar, title: `${esc(p.name)}邀请你一起玩`, text: `${gameName()} · ${esc(r.name)} 1/2`, btn: '查看', ms: 7000, onTap: () => App.go('dm', { id: who }) });
    }
    return r.id;
  }
  /* ================= 离开、解散 ================= */
  /** 我离开房间（不弹确认）：房主离开房间解散，客人离开座位空出 */
  function leaveRoom(r) {
    if (!r) return;
    if (r.host === 'me') { dissolve(r, 'host'); return; }
    const st = state(r.id);
    clearInterval(st.cd);
    st.cd = 0;
    r.seats = r.seats.filter((u) => u !== 'me');
    r.state = '等人';
    stopSim(r.id);
    delete rt[r.id];
    syncCard(r);
    Store.save();
  }
  /** 房间解散：why = host（房主主动离开，卡片“已取消”）/ expire、away（自动解散，卡片“已过期”） */
  function dissolve(r, why) {
    if (!live(r)) return;
    const mineAction = why === 'host' && r.host === 'me';
    r.state = '已解散';
    r.endWhy = why;
    const st = state(r.id);
    clearInterval(st.cd);
    st.cd = 0;
    stopSim(r.id);
    cardState(r, why === 'host' ? '已取消' : '已过期');
    // 只留最近 10 个已解散的房间
    const dead = rooms().filter((x) => x.fr && x.state === '已解散');
    dead.slice(10).forEach((x) => { rooms().splice(rooms().indexOf(x), 1); delete rt[x.id]; });
    Store.save();
    if (!mineAction && r.seats.includes('me')) endNotice(r);
  }
  const ENDTEXT = { host: '房主离开了房间。', expire: '房间太久没有开局，已自动关闭。', away: '房主离开了房间。' };
  async function endNotice(r) {
    const top = App.top();
    if (top === 'room' && App.params('room').id === r.id) {
      await UI.dialog({ title: '房间已解散', text: ENDTEXT[r.endWhy] || ENDTEXT.host, x: false, closable: false, buttons: [{ label: '知道了', key: 'ok' }] });
      App.root('play');
    } else if (!['lmatch', 'lgame', 'lresult'].includes(top)) {
      if (r.endWhy === 'expire' && r.host === 'me') UI.notify({ img: UI.person('me').avatar, title: '你的房间已关闭', text: '房间太久没有开局', ms: 5000 });
      else UI.toast('房间已解散');
    }
  }
  function expire(r) {
    if (!live(r) || r.state === '对局中') return;
    dissolve(r, 'expire');
  }
  /** 对方（好友）离开房间 */
  function otherLeaves(r, uid, text) {
    if (!r.seats.includes(uid)) return;
    if (uid === r.host) { dissolve(r, 'host'); return; }
    const st = state(r.id);
    clearInterval(st.cd);
    st.cd = 0;
    r.seats = r.seats.filter((u) => u !== uid);
    delete st.ready[uid];
    delete st.away[uid];
    r.state = '等人';
    st.ready = {};
    st.msgs.push({ type: 'sys', text: text || `${nameOf(uid)}离开了房间` });
    sync(r);
    paint(r);
  }
  /** 一局结束、回到房间前后，检查好友关系变化（拉黑、删除）对房间的影响（4.16.10、4.16.15） */
  function relationCheck(r) {
    if (!live(r) || r.state === '对局中') return;
    const st = state(r.id);
    // 还没加入的被邀请好友被拉黑：卡片已取消，不再等 TA
    if (r.invited && !r.seats.includes(r.invited) && Store.isBlocked(r.invited)) {
      cardState(r, '已取消', r.invited);
      clearTimeout(st.joinT);
      r.invited = null;
    }
    const other = otherOf(r);
    if (!other || !Store.isBlocked(other)) return;
    cardState(r, '已取消', other);
    if (r.host === 'me') {
      otherLeaves(r, other);
      r.invited = null;
    } else {
      leaveRoom(r);
      UI.toast('你已离开房间');
      if (App.top() === 'room') { if (App.stack().length > 1) App.pop(); else App.root('play'); }
    }
  }
  Store.on((name) => {
    if (name !== 'friend') return;
    const r = myRoom();
    if (r && r.state !== '对局中') relationCheck(r);
  });
  /** 在好友房里想开快速开始、本地对战：弹窗确认后离开房间 */
  async function guard(kind = '快速开始') {
    const r = myRoom();
    if (!r) return true;
    const ok = await UI.confirm({ title: '你还在好友房里', text: `要离开房间，开始${kind}吗？`, ok: '离开并开始', cancel: '取消' });
    if (!ok) return false;
    leaveRoom(r);
    return true;
  }
  function exitRoom() { const r = myRoom(); if (r) leaveRoom(r); }
  /* ================= 倒计时和开局 ================= */
  function check(r) {
    const st = state(r.id);
    if (!live(r) || st.cd || r.state === '对局中') return;
    const all = r.seats.length >= r.max && r.seats.every((u) => st.ready[u] && !st.away[u]);
    if (!all) return;
    st.n = cfg.cd;
    Sfx.play('tick');
    st.cd = setInterval(() => {
      st.n -= 1;
      if (st.n > 0) { Sfx.play('tick'); paint(r); return; }
      clearInterval(st.cd);
      st.cd = 0;
      startGame(r);
    }, 1000);
    r.state = '倒计时';
    paint(r);
  }
  function cancelCd(r) {
    const st = state(r.id);
    clearInterval(st.cd);
    st.cd = 0;
    sync(r);
  }
  /** 倒计时结束：两个人金币都够才开局，每人扣底注；有一方不够不开局、不扣任何人的金币（4.16.9） */
  function startGame(r) {
    const st = state(r.id);
    const other = otherOf(r);
    sync(r);
    if (Store.s.coins < r.bet) {
      st.ready.me = false;
      paint(r);
      Shop.lack({ need: r.bet, stake: r.stakeId, where: '好友房' });
      return;
    }
    if (other && st.poor[other]) {
      st.poor[other] = false;
      st.ready[other] = false;
      paint(r);
      UI.toast(`${nameOf(other)}金币不够，没能开局`);
      return;
    }
    Store.add('coins', -r.bet, '好友房 · 底注');
    r.state = '对局中';
    st.ready = {};
    clearTimeout(st.idleT);
    syncCard(r);
    Store.save();
    const players = r.seats.map((u) => ({ uid: u, name: u === 'me' ? Store.s.user.name : D.people[u].name, avatar: UI.person(u).avatar }));
    const stake = r.stakeId;
    App.whenIdle(() => {
      if (window.Ludo && Ludo.startFriendRoom) Ludo.startFriendRoom({ stakeId: stake, players, roomId: r.id, bet: r.bet });
      else App.go('lgame', { n: 2, mode: 'room' });
    });
  }
  /** 一局结束，两个人回到房间：都变回“未准备”，30 分钟自动解散重新计时 */
  function afterGame(r) {
    const st = state(r.id);
    r.state = '人齐了';
    st.ready = {};
    st.away = {};
    sync(r);
    armIdle(r);
    const other = otherOf(r);
    if (other) autoReady(r, other);
    relationCheck(r);
    paint(r);
  }
  /** 结算页“返回房间” */
  async function backToRoom(id) {
    const r = find(id || (myRoom() || {}).id);
    if (!r || !r.seats.includes('me')) { App.root('play'); return false; }
    if (!live(r)) {
      await UI.dialog({ title: '房间已解散', text: ENDTEXT[r.endWhy] || ENDTEXT.host, x: false, closable: false, buttons: [{ label: '知道了', key: 'ok' }] });
      App.root('play');
      return false;
    }
    if (r.state === '对局中') afterGame(r);
    if (App.stack().includes('room') && App.params('room').id === r.id) App.backTo('room'); else App.go('room', { id: r.id });
    return true;
  }
  /* ================= 房间页 ================= */
  function seatsHtml(r, st) {
    let html = '';
    for (let i = 0; i < r.max; i += 1) {
      const uid = r.seats[i];
      if (!uid) {
        const inv = r.invited && r.invited !== 'me' && Store.isFriend(r.invited) ? `已邀请${esc(nameOf(r.invited))}` : '空座位';
        html += `<button class="seat is-empty" data-act="invite"><span class="seat-plus">${UI.ic('plus', 22)}</span><b>邀请</b><span class="seat-st">${inv}</span></button>`;
        continue;
      }
      const away = !!st.away[uid];
      const ready = !!st.ready[uid] && !away;
      html += `<div class="seat ${ready ? 'is-ready' : ''} ${uid === 'me' ? 'is-me' : ''} ${away ? 'is-away' : ''}">
        ${r.host === uid ? `<i class="seat-host">${UI.ic('crown', 11)} 房主</i>` : ''}
        <button class="seat-av" ${uid === 'me' ? '' : `data-act="peek" data-uid="${uid}"`} aria-label="${esc(nameOf(uid))}">${UI.av(uid, 58)}</button><b>${esc(nameOf(uid))}</b>
        <span class="seat-st">${away ? '暂时离开' : ready ? `${UI.ic('check', 12)} 已准备` : '未准备'}</span>
      </div>`;
    }
    return `<div class="seats n${r.max}">${html}</div>`;
  }
  function statusText(r, st) {
    if (st.cd) return `<b><em class="rm-cd-n">${st.n}</em>秒后开局…</b>`;
    if (r.seats.length < r.max) return `<b>等待玩家 · ${r.seats.length}/${r.max}</b><span>邀请好友来坐满吧</span>`;
    if (!st.ready.me) return '<b>人齐了！</b><span>点击准备即可开局</span>';
    return '<b>等待所有人准备</b>';
  }
  function msgsHtml(st) {
    return st.msgs.map((m) => (m.type === 'sys'
      ? `<p class="rm-sys">${esc(m.text)}</p>`
      : `<div class="rm-msg ${m.uid === 'me' ? 'is-me' : ''}" ${m.uid === 'me' ? '' : `data-uid="${m.uid}" data-t="${esc(m.text)}"`}>${UI.av(m.uid, 26, { frame: false })}<span class="rm-bub ${m.uid === 'me' ? UI.bubble(Store.s.equip.bubble) : ''}">${m.uid === 'me' ? '' : `<i>${esc(nameOf(m.uid))}</i>`}${esc(m.text)}</span></div>`)).join('');
  }
  function footHtml(r, st) {
    const other = otherOf(r);
    const btn = st.cd ? '<button class="btn btn-ghost btn-lg btn-block" data-act="ready">取消</button>'
      : st.ready.me ? '<button class="btn btn-ghost btn-lg btn-block" data-act="ready">取消准备</button>'
        : '<button class="btn btn-orange btn-lg btn-block" data-act="ready">准备</button>';
    const demo = `<div class="rm-demo"><span>演示</span>
      ${other ? (st.away[other] ? '<button data-act="simBack">对方回来</button>' : '<button data-act="simAway">模拟对方掉线</button>') : ''}
      ${other ? '<button data-act="simLeave">模拟对方离开</button><button data-act="simPoor">模拟对方金币不够</button>' : ''}
      <button data-act="simIdle">快进30分钟</button></div>`;
    return btn + demo;
  }
  function chatBarHtml() {
    if (muted()) return '<button class="rm-muted" data-act="mutedTip">你正在被禁言，暂时不能发送消息</button>';
    return `<div class="hscroll rm-phrases">${PHRASES.map((t) => `<button class="rm-ph" data-act="phrase" data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div>
      <form class="rm-input" onsubmit="return false"><input class="rm-in" maxlength="60" placeholder="说点什么…" enterkeyhint="send"><button type="button" class="rm-send" data-act="send" aria-label="发送">${UI.ic('send', 18)}</button></form>`;
  }
  /** 局部刷新，不打断输入框和聊天滚动 */
  function paint(r) {
    const el = pageEl();
    if (!el || curRoom() !== r.id || !el.querySelector('.rm-seats-box')) return;
    const st = state(r.id);
    el.querySelector('.rm-seats-box').innerHTML = seatsHtml(r, st);
    el.querySelector('.rm-status').innerHTML = statusText(r, st);
    el.querySelector('.rm-foot').innerHTML = footHtml(r, st);
    el.querySelector('.rm-count').textContent = `${r.seats.length}/${r.max}`;
    const box = el.querySelector('.rm-msgs');
    box.innerHTML = msgsHtml(st);
    box.scrollTop = box.scrollHeight;
  }
  async function leave(r) {
    const ok = await UI.confirm({ title: '离开房间？', text: r.host === 'me' ? '你离开后房间会解散，所有人都会退出。' : '只要还有空位，随时可以回来。', ok: '离开', cancel: '留下' });
    if (!ok) return;
    leaveRoom(r);
    if (App.stack().length > 1) App.pop(); else App.root('play');
  }
  const cur = () => find(App.params('room').id);
  function reportMsg(uid, text) {
    const c = UI.sheet({
      title: '消息', html: `<div class="pick-list"><button class="btn btn-line btn-lg btn-block" data-act="rp">${UI.ic('flag', 16)} 举报</button></div>`,
      acts: { rp: () => { c.close(); if (UI.report) UI.report({ type: 'roomChat', targetId: uid, text }); else UI.toast('已收到举报，我们会尽快处理'); } },
    });
  }
  App.page('room', {
    render(el, p) {
      const r = find(p.id);
      if (!live(r) || !r.seats.includes('me')) { el.innerHTML = `${UI.nav({ title: '房间' })}${UI.empty('房间已关闭')}`; return; }
      const g = D.game[r.game] || D.game[D.GAME];
      const st = state(r.id);
      el.innerHTML = `
        <div class="rm-bg"><img src="${g.cover || g.icon}" alt=""></div>
        ${UI.nav({ title: esc(r.name), sub: `房间号 ${r.no} · 私密`, cls: 'is-light', right: `<button class="icon-btn" data-act="invite" aria-label="邀请好友">${UI.ic('userPlus', 21)}</button>` })}
        <div class="rm-game">
          <img src="${g.icon}" alt="">
          <div class="row-main"><b>${esc(g.name)}</b><span>底注${UI.cur('coins', 13)}${UI.fmt(r.bet)} · 奖池${UI.fmt(r.bet * 2)}</span></div>
          <span class="rm-count">${r.seats.length}/${r.max}</span>
        </div>
        <div class="rm-seats-box">${seatsHtml(r, st)}</div>
        <div class="rm-status">${statusText(r, st)}</div>
        <div class="rm-chat">
          <div class="rm-msgs" data-scroll="chat">${msgsHtml(st)}</div>
          ${chatBarHtml()}
        </div>
        <div class="rm-foot">${footHtml(r, st)}</div>`;
      const box = el.querySelector('.rm-msgs');
      requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
      const input = el.querySelector('.rm-in');
      if (input) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.querySelector('.rm-send').click(); } });
      if (!el._lp) {
        // 长按对方的消息：举报
        el._lp = 1;
        let t = 0;
        el.addEventListener('pointerdown', (e) => {
          const m = e.target.closest('.rm-msg[data-uid]');
          if (!m) return;
          clearTimeout(t);
          t = setTimeout(() => reportMsg(m.dataset.uid, m.dataset.t), 500);
        });
        ['pointerup', 'pointerleave', 'pointermove', 'pointercancel'].forEach((ev) => el.addEventListener(ev, () => clearTimeout(t)));
        el.addEventListener('contextmenu', (e) => { const m = e.target.closest('.rm-msg[data-uid]'); if (m) { e.preventDefault(); reportMsg(m.dataset.uid, m.dataset.t); } });
      }
    },
    shown(el, p) {
      const r = find(p.id);
      if (!live(r) || !r.seats.includes('me')) return;
      const st = state(r.id);
      if (r.state === '对局中') afterGame(r);
      else relationCheck(r);
      if (!live(r) || !r.seats.includes('me')) return;
      if (!st.idleT) armIdle(r);
      r.seats.filter((u) => u !== 'me' && st.ready[u] === undefined).forEach((u) => autoReady(r, u));
      paint(r);
    },
    back() {
      const r = find(App.params('room').id);
      if (!live(r) || !r.seats.includes('me')) { if (App.stack().length > 1) App.pop(); else App.root('play'); return false; }
      leave(r);
      return false;
    },
    act: {
      ready: () => {
        const r = cur();
        const st = state(r.id);
        if (st.cd) { cancelCd(r); st.ready.me = false; sys(r, '已取消倒计时'); paint(r); return; }
        if (!st.ready.me && r.bet > Store.s.coins) { Shop.lack({ need: r.bet, stake: r.stakeId, where: '好友房' }); return; }
        st.ready.me = !st.ready.me;
        Sfx.play('tap');
        paint(r);
        check(r);
      },
      invite: async () => {
        const r = cur();
        if (r.seats.length >= r.max) { UI.toast('房间已满'); return; }
        const uid = await UI.pickFriend({ title: '邀请好友', sub: '在线好友可以马上加入', onlineOnly: true, exclude: r.seats });
        if (uid) invite(r, uid);
      },
      peek: (el) => App.go('profile', { uid: el.dataset.uid }), // 举报和拉黑在玩家主页的“更多”里
      phrase: (el) => {
        const r = cur();
        if (muted()) { UI.toast('你正在被禁言，暂时不能发送消息'); return; }
        say(r, 'me', el.dataset.t);
        reply(r);
      },
      send: () => {
        const r = cur();
        const input = pageEl().querySelector('.rm-in');
        if (!input) return;
        const text = input.value.trim();
        if (!text) return;
        if (muted()) { UI.toast('你正在被禁言，暂时不能发送消息'); return; }
        const now = Date.now();
        if (now - state(r.id).last < cfg.gap) { UI.toast('发得太快了，歇一会儿吧'); return; }
        state(r.id).last = now;
        input.value = '';
        say(r, 'me', censor(text));
        reply(r);
      },
      mutedTip: () => UI.toast('你正在被禁言，暂时不能发送消息'),
      /* 演示区 */
      simAway: () => {
        const r = cur();
        const u = otherOf(r);
        if (!u) return;
        const st = state(r.id);
        st.away[u] = true;
        st.ready[u] = false;
        cancelCd(r);
        sys(r, `${nameOf(u)}暂时离开`);
        later(r, () => { if (state(r.id).away[u]) { delete state(r.id).away[u]; otherLeaves(r, u); } }, cfg.away);
      },
      simBack: () => {
        const r = cur();
        const u = otherOf(r);
        if (!u) return;
        const st = state(r.id);
        delete st.away[u];
        sys(r, `${nameOf(u)}回来了`);
        autoReady(r, u);
      },
      simLeave: () => { const r = cur(); const u = otherOf(r); if (u) otherLeaves(r, u); },
      simPoor: () => { const r = cur(); const u = otherOf(r); if (u) { state(r.id).poor[u] = true; UI.toast(`下一局开局时${nameOf(u)}金币不够`); } },
      simIdle: () => expire(cur()),
    },
  });
  function reply(r) {
    const u = otherOf(r);
    if (!u || state(r.id).away[u]) return;
    later(r, () => say(r, u, UI.pick(REPLY)), 1400 + Math.random() * 1200);
  }
  /* 演示区、禁言条、离开座位的少量样式（房间页其余样式在 social.css） */
  const css = document.createElement('style');
  css.textContent = `
    .rm-demo { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 10px; font-size: 11px; color: rgba(255,255,255,.55); }
    .rm-demo button { height: 24px; padding: 0 9px; border-radius: 12px; background: rgba(255,255,255,.12); color: rgba(255,255,255,.85); font-size: 11px; }
    .seat-av { display: block; background: none; padding: 0; }
    .seat.is-away .av { filter: grayscale(1); opacity: .55; }
    .seat.is-away .seat-st { color: #ffc46b; }
    .rm-muted { flex-shrink: 0; margin: 6px 10px 10px; height: 38px; border-radius: 19px; background: rgba(255,255,255,.12); color: rgba(255,255,255,.7); font-size: 13px; }`;
  document.head.appendChild(css);
  window.Rooms = { withFriend, join, checkCoins, guard, current: myRoom, backToRoom, exitRoom, simInvite, pickBet, cfg };
})();
