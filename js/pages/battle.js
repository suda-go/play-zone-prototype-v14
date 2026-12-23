/**
 * 对局公共层（1.1）：场次工具、旧入口转 Ludo、对手资料卡、加好友。
 * 四子棋（V7）的引擎、匹配页、对局页、结算页已全部去掉：没有任何代码再跳 match / game / result 页面，
 * 开局统一走 js/pages/ludo.js（lselect → lmatch → lgame → lresult）。
 *   Battle.stakeOf / pot / canEnter / pickStake / winRate   场次与战绩工具
 *   Battle.fromRoom(room, opp) / Battle.rematch(opp, stakeId)   旧入口，转 Ludo.startFriendRoom / Ludo.rematch
 *   Battle.showOpp(uid, ctx)    对手资料卡（对局页、结算页共用）
 *   Battle.friendState(uid) / Battle.addFriend(uid, ctx) / Battle.watchFriend(fn)   加好友（对局页、结算页共用）
 */
(() => {
  'use strict';
  const IMG = D.IMG;
  const FRIEND_MAX = 100; // 好友上限
  const REQ_DAY_MAX = 50; // 每天最多发 50 条好友申请
  // 本地对战的第二位玩家、旧人机对手（只在个别旧引用里用到）
  D.people.local2 = { id: 'local2', name: '玩家 2', lv: 1, avatar: `${IMG}avatars/p2.svg`, local: true, online: true, frame: null, bg: 'aurora', status: '' };
  D.people.bot = { id: 'bot', name: '诺娃', lv: 5, avatar: `${IMG}brand/blob-face.png`, ai: true, online: true, frame: null, bg: 'aurora', fav: ['ludo'], status: 'AI' };
  /* ---------- 场次 ---------- */
  const stakeOf = (id) => D.stake[id] || D.stake[Store.s.stake] || D.stakes[0];
  const pot = (st, double) => st.bet * (st.potX || 2) * (double ? 2 : 1);
  /** 场次是否可进：返回 'poor' | 'ok'（1.1 没有会员场、等级锁） */
  const canEnter = (st) => (Store.s.coins < st.bet ? 'poor' : 'ok');
  /** 快速开始用的场次：上次的能进就用它；进不了就换成底注不超过它、能进的最高一档；一档都进不了用最低一档（由 quick 弹金币不足） */
  function pickStake() {
    const last = stakeOf(Store.s.stake);
    if (canEnter(last) === 'ok') return last;
    const ok = D.stakes.filter((x) => canEnter(x) === 'ok');
    const lower = ok.filter((x) => x.bet <= last.bet);
    return lower[lower.length - 1] || ok[0] || D.stakes[0];
  }
  const winRate = (id = D.GAME) => {
    const gs = Store.s.gstats[id];
    return gs && gs.g ? `${Math.round((gs.w / gs.g) * 100)}%` : '—';
  };
  /* ---------- 旧入口 → Ludo ---------- */
  /** 旧的房间开局：房主设了入场金币就在这里扣；之后进入 Ludo 对局页（2 人，不匹配，不补机器人） */
  function fromRoom(room, opp) {
    const bet = (room && room.bet) || 0;
    if (bet && !Store.spend('coins', bet, '好友房 · 底注')) { Shop.lack({ need: bet, where: '好友房' }); return; }
    const st = D.stakes.find((x) => x.bet === bet);
    const P = D.people[opp] || {};
    Ludo.startFriendRoom({ stakeId: st ? st.id : '', bet, players: [{ uid: opp, name: P.name, avatar: P.avatar }] });
  }
  /** 旧的再战：转 Ludo.rematch（对方已同意，直接开局）。返回 true 表示已开局 */
  function rematch(opp, stakeId) {
    return Ludo.rematch({ stakeId, opponentUid: opp, direct: true, replace: true });
  }
  /** 是否有一局正在进行（换账号、退出登录前检查） */
  const active = () => !!(window.Ludo && Ludo.playing && Ludo.playing());
  Object.assign(window.Battle = window.Battle || {}, { stakeOf, pot, canEnter, pickStake, winRate, fromRoom, rematch, active });
  /* ================= 好友状态与加好友 ================= */
  const watchers = [];
  /** 好友状态变化时回调（对方通过申请等）。返回取消函数 */
  function watchFriend(fn) {
    watchers.push(fn);
    return () => { const i = watchers.indexOf(fn); if (i >= 0) watchers.splice(i, 1); };
  }
  const fire = (uid) => watchers.slice().forEach((fn) => { try { fn(uid); } catch (e) { console.error(e); } });
  /** 'blocked' 我拉黑了对方 | 'friend' | 'sent' 已申请 | 'incoming' 对方已申请我 | 'none' */
  function friendState(uid) {
    if (Store.isBlocked(uid)) return 'blocked';
    if (Store.isFriend(uid)) return 'friend';
    if (Store.s.sent.includes(uid)) return 'sent';
    if (Store.s.requests.includes(uid)) return 'incoming';
    return 'none';
  }
  const LABEL = { none: '加好友', sent: '已申请', incoming: '同意', friend: '已是好友', blocked: '已拉黑' };
  const LABEL_CARD = { none: '加好友', sent: '已发送好友申请', incoming: '同意好友申请', friend: '已是好友', blocked: '已拉黑' };
  const nameOf = (uid, ctx = {}) => ctx.name || (D.people[uid] && D.people[uid].name) || uid;
  /** 对方几秒后通过申请（演示）。机器人不通过；对局中只给轻提示，其余给通知 */
  function scheduleAccept(uid, ctx) {
    if (ctx.bot) return;
    setTimeout(() => {
      if (!Store.s.sent.includes(uid) || Store.isBlocked(uid)) return;
      Store.addFriend(uid);
      const nm = nameOf(uid, ctx);
      if (App.top() === 'lgame') UI.toast(`${UI.esc(nm)}通过了你的好友申请`, 2500);
      else UI.notify({ img: (D.people[uid] && D.people[uid].avatar) || ctx.avatar || `${IMG}avatars/happy.jpg`, title: `${UI.esc(nm)}通过了你的好友申请`, text: '你们已经是好友了，打个招呼吧！', btn: '去聊天', onTap: () => App.go('dm', { id: uid }) });
      fire(uid);
    }, 5500);
  }
  /**
   * 点“加好友 / 同意”。ctx：{ bot, name, avatar }。机器人不能加好友，直接忽略。
   * 对方已拉黑我时和普通用户一样提示已发送（演示里不记录“谁拉黑了我”）。返回操作后的状态
   */
  function addFriend(uid, ctx = {}) {
    if (ctx.bot) return friendState(uid);
    const st = friendState(uid);
    const nm = UI.esc(nameOf(uid, ctx));
    if (st === 'friend') { UI.toast(`你和${nm}已经是好友了`); return st; }
    if (st === 'sent' || st === 'blocked') return st;
    if (Store.s.friends.length >= FRIEND_MAX) {
      UI.dialog({ title: '好友已满', text: `你已经有${Store.s.friends.length}位好友，达到上限了。先删除一些好友再加吧。`, buttons: [{ label: '知道了', key: 'ok' }], x: false });
      return st;
    }
    if (st === 'incoming') {
      Store.addFriend(uid);
      UI.toast(`你和${nm}已经是好友了`);
      fire(uid);
      return friendState(uid);
    }
    const day = new Date().toDateString();
    const rq = Store.s.reqDay && Store.s.reqDay.d === day ? Store.s.reqDay : { d: day, n: 0 };
    if (rq.n >= REQ_DAY_MAX) { UI.toast('今天发出的好友申请太多了，明天再试'); return st; }
    Store.s.reqDay = { d: day, n: rq.n + 1 };
    Store.request(uid);
    UI.toast('好友申请已发送');
    scheduleAccept(uid, ctx);
    fire(uid);
    return friendState(uid);
  }
  Object.assign(window.Battle, { friendState, addFriend, watchFriend, friendLabel: (st) => LABEL[st] });
  /* ================= 对手资料卡（对局页点座位头像、结算页点对手头像） ================= */
  let CARD = null;
  const avHtml = (uid, ctx) => (D.people[uid] ? UI.av(uid, 64, { on: true }) : `<img class="op-av-img" src="${ctx.avatar || `${IMG}avatars/happy.jpg`}" alt="" width="64" height="64">`);
  function cardBtn() {
    if (!CARD || CARD.ctx.bot) return '';
    const st = friendState(CARD.uid);
    const done = st === 'friend' || st === 'sent' || st === 'blocked';
    return `<button class="btn ${done ? 'btn-ghost' : 'btn-primary'} btn-lg btn-block" data-act="addf" ${done ? 'disabled' : ''}>${LABEL_CARD[st]}</button>`;
  }
  /**
   * 打开资料卡。ctx：{ bot 机器人（只有“举报”）, live 对局进行中（显示“计时不会暂停”）, source 本局编号（举报去重）,
   *   name, avatar, bio, games, win（不在 D.people 里的人用）, own(ctrl) 登记浮层，对局结束时一并关掉, onChange() 状态变化回调 }
   */
  function showOpp(uid, ctx = {}) {
    const P = D.people[uid] || { name: ctx.name || uid, bio: ctx.bio || '', games: ctx.games || 0, win: ctx.win || 0 };
    const played = Store.s.history.filter((h) => h.vs === uid).length;
    const c = UI.sheet({
      cls: 'sheet-opp',
      html: `<div class="op-hd">${avHtml(uid, ctx)}<div class="op-m"><h3>${UI.esc(P.name)}</h3><p>${UI.esc(P.bio || '这个人很懒，什么都没写')}</p></div>
          <button class="op-report" data-act="report">${UI.ic('flag', 14)}举报</button></div>
        <div class="op-stats"><span><b>${P.games || 0}</b>对局</span><span><b>${P.win || 0}%</b>胜率</span><span><b>${played}</b>和你玩过</span></div>
        <div class="op-foot">${ctx.bot ? '' : ''}</div>
        ${ctx.live ? `<p class="op-tip">${UI.ic('info', 13)} 对局还在进行，计时不会暂停</p>` : ''}`,
      onClose: () => { if (CARD && CARD.c === c) CARD = null; },
      acts: {
        report: () => { c.close(); UI.report({ targetId: uid, targetName: P.name, source: ctx.source || 'game', bot: !!ctx.bot }); },
        addf: () => {
          addFriend(uid, ctx);
          paint();
          ctx.onChange?.();
        },
      },
    });
    CARD = { c, uid, ctx };
    const paint = () => { const f = c.$('.op-foot'); if (f) f.innerHTML = cardBtn(); };
    paint();
    if (ctx.own) ctx.own(c);
    return c;
  }
  // 资料卡开着时对方通过了申请：按钮实时变化
  watchFriend(() => { if (CARD && !CARD.c.closed) { const f = CARD.c.$('.op-foot'); if (f) f.innerHTML = cardBtn(); } });
  Battle.showOpp = showOpp;
})();
