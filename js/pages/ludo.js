/**
 * Ludo 2 人场 / 4 人场（原型只做入口、匹配、结算和对局页的外框，游戏画面是占位图，不含玩法）
 *   Battle.quick(场次, {n})   快速开始：扣底注 → 匹配页
 *   Battle.local({n})         本地对战：选 2 人 / 4 人 → 对局页
 *   lmatch 匹配页   lgame 对局页（占位）   lresult 结算页
 * 1.1 新增：匹配避开好友和已拉黑的人、局内表情和快捷语、对手资料卡（battle.js）、结算页加好友 / 再战TA / 分享 / 任务进度 / 奖池翻倍
 *   Ludo.startFriendRoom({ stakeId, players })   好友房开局（2 人，不匹配，不补机器人；底注由好友房扣，赢家拿奖池）
 *   Ludo.rematch({ stakeId, opponentUid })        再战 TA（Promise<boolean>）
 * 结算规则（Ludo 游戏需求文档 2.7）：奖池 = 入场费 × 人数，平台抽成 10%
 *   2 人场：第 1 名拿 奖池 − 抽成；4 人场：第 1 名拿 奖池 − 第 2 名奖励 − 抽成，第 2 名拿回入场费，第 3、4 名没有
 */
(() => {
  'use strict';
  const IMG = D.IMG;
  /* ================= 游戏与常量 ================= */
  D.game.ludo = {
    id: 'ludo', name: 'Ludo', cat: '棋盘', online: 52300, icon: `${IMG}games/ludo.svg`, cover: null, tag: null,
    rating: 4.7, players: '2–4人', dur: '8分钟', max: 4, desc: '掷骰走棋，先把自己的棋子全部送到终点。', playable: true,
  };
  D.GAME = 'ludo';
  // 座位：0 左上 绿、1 右上 黄、2 右下 红、3 左下 蓝（自己固定在左下）；2 人场用 左下 和 右上
  const SEAT = [
    { c: '#2fb457', name: '绿方', pos: 'tl' },
    { c: '#f5b800', name: '黄方', pos: 'tr' },
    { c: '#e8403f', name: '红方', pos: 'br' },
    { c: '#2f6df0', name: '蓝方', pos: 'bl' },
  ];
  const SEATS = { 2: [3, 1], 4: [3, 0, 1, 2] };
  const FEE = 0.1; // 平台抽成
  const WAIT_BOT_MS = 12000; // 满 12 秒还没满员，补齐空位
  const TURN_SEC = 10; // 回合倒计时
  const nOf = () => (Store.s.players === 4 ? 4 : 2);
  const setN = (n) => { Store.s.players = n; Store.save(); };
  /** 各名次到账金币：{1: 数, 2: 数}，没有的名次没有奖励 */
  function prize(st, n) {
    const bet = st.bet;
    if (st.room) return { 1: bet * n }; // 好友房：赢家拿走奖池，没有抽成
    const pool = bet * n;
    const fee = Math.round(pool * FEE);
    if (n === 2) return { 1: pool - fee };
    return { 1: pool - bet - fee, 2: bet };
  }
  const gainOf = (st, n, rank) => prize(st, n)[rank] || 0;
  const pool = (st, n) => st.bet * n;
  const winners = (n) => (n === 2 ? 1 : 2);
  /** 这一局的场次：好友房用房间的底注（场次名“好友房”），其余按场次表 */
  const stOf = (p) => (p.mode === 'room' ? { id: p.stake || 'room', name: '好友房', bet: p.bet || 0, room: true } : Battle.stakeOf(p.stake));
  const matchId = () => `L${Date.now().toString(36)}${Math.floor(Math.random() * 1e3)}`;
  const REMATCH_ACCEPT = 0.7; // 演示：对方接受再战的概率
  const rankName = (r) => `第${r}名`;
  const esc = (v) => UI.esc(v);
  /** 匹配对手：避开好友（好友走“和好友玩”）和已拉黑的人；不够时从所有路人里补（演示里的机器人补位用） */
  const okOpp = (id) => !Store.isBlocked(id) && !Store.isFriend(id);
  const pickOpps = (k, skip = []) => {
    const shuffle = (a) => [...a].sort(() => Math.random() - 0.5);
    const pri = shuffle(D.matchPool.filter((id) => okOpp(id) && !skip.includes(id)));
    const rest = shuffle(Object.keys(D.people).filter((id) => !['me', 'bot', 'local2'].includes(id) && !D.people[id].ai && !D.people[id].local && okOpp(id) && !skip.includes(id) && !pri.includes(id)));
    return [...pri, ...rest].slice(0, k);
  };
  const isMine = (uid) => uid === 'me';
  const personOf = (uid, extra = {}) => D.people[uid] || { id: uid, name: extra.name || uid, avatar: extra.avatar || `${IMG}avatars/happy.jpg`, bio: '', games: 0, win: 0 };
  /* ================= 入口 ================= */
  /** 快速开始：检查金币 → 扣底注 → 匹配页。n 不传用上次选的人数 */
  function quick(stakeId, opt = {}) {
    if (!opt.guarded && window.Rooms && Rooms.current && Rooms.current() && Rooms.guard) {
      Rooms.guard('快速开始').then((ok) => { if (ok) quick(stakeId, Object.assign({}, opt, { guarded: true })); });
      return;
    }
    const n = opt.n || nOf();
    const st = stakeId ? Battle.stakeOf(stakeId) : Battle.pickStake();
    if (Battle.canEnter(st) !== 'ok') { Shop.lack({ need: st.bet, stake: st.id }); return; }
    Store.s.stake = st.id;
    Store.save();
    Store.add('coins', -st.bet, `${st.name} · ${n}人场 · 底注`);
    // 持有奖池翻倍：开始匹配时锁定，赢了翻倍，打完（赢输都）用掉
    const p = { n, stake: st.id, mode: 'quick', double: Store.s.doubleNext ? 1 : 0 };
    App.whenIdle(() => { if (opt.replace) App.replace('lmatch', p, { anim: 'fade' }); else App.go('lmatch', p, { anim: 'up' }); });
  }
  /** 本地对战：不扣金币、没有奖励。没指定人数先选 2 人 / 4 人 */
  function local(opt = {}) {
    if (!opt.guarded && window.Rooms && Rooms.current && Rooms.current() && Rooms.guard) {
      Rooms.guard('本地对战').then((ok) => { if (ok) local(Object.assign({}, opt, { guarded: true })); });
      return;
    }
    const go = (n) => {
      const p = { n, mode: 'local' };
      if (opt.replace) App.replace('lgame', p); else App.go('lgame', p, { anim: 'up' });
    };
    if (opt.n) { go(opt.n); return; }
    const c = UI.sheet({
      title: '本地对战', sub: '同一台手机，轮流操作 · 不扣金币、没有奖励、不计战绩',
      html: `<div class="lu-pick"><button data-act="pick" data-n="2"><b>2 人</b><span>两人对战</span></button><button data-act="pick" data-n="4"><b>4 人</b><span>四人同玩</span></button></div>`,
      acts: { pick: (el) => { c.close(); go(+el.dataset.n); } },
    });
  }
  /** 规则说明（只写平台规则：人数、奖励、托管、退出；游戏玩法由游戏自己说明） */
  function rules() {
    const st = Battle.stakeOf();
    const a = prize(st, 2);
    const b = prize(st, 4);
    return new Promise((resolve) => UI.sheet({
      title: '规则说明', sub: `以${st.name}底注 ${UI.fmt(st.bet)} 为例`, cls: 'sheet-legal', onClose: resolve,
      html: `<div class="legal">
        <h4>2 人场</h4><p>奖池 ${UI.fmt(pool(st, 2))}，先到终点的获胜，拿走 ${UI.fmt(a[1])}（已扣 10% 平台抽成）；另一位没有奖励。</p>
        <h4>4 人场</h4><p>奖池 ${UI.fmt(pool(st, 4))}。前两名到终点的算赢：第 1 名拿 ${UI.fmt(b[1])}，第 2 名拿回入场费 ${UI.fmt(b[2])}；第 2 名确定后本局结束，第 3、4 名没有奖励。</p>
        <h4>托管</h4><p>连续 2 次操作超时，系统会替你操作并显示“托管中”，点一下可以取消托管。断线、切后台时倒计时照常，到时间自动操作。</p>
        <h4>中途退出</h4><p>退出视为放弃本局：不发奖励，已扣的底注不退，也不能重新加入。其余玩家都退出时，剩下的人直接获胜。</p>
      </div>`,
    }));
  }
  /** 点“开始游戏”后进入单独的选择页：选人数和底注 */
  const select = () => App.go('lselect', {}, { anim: 'push' });
  /** 好友房开局：{ stakeId, bet?, players: [{uid, name, avatar}] }。2 人，不匹配、不补机器人，直接进对局页；扣底注由好友房做，这里只在结算时发奖池 */
  function startFriendRoom(opt = {}) {
    const st = opt.stakeId && D.stake[opt.stakeId] ? D.stake[opt.stakeId] : null;
    const bet = opt.bet != null ? opt.bet : st ? st.bet : 0;
    const o = (opt.players || []).find((x) => x && x.uid && x.uid !== 'me' && x.uid !== Store.s.user.uid);
    if (!o) return;
    const p = { n: 2, mode: 'room', roomId: opt.roomId, stake: st ? st.id : '', bet, id: matchId(), players: [{ seat: 1, uid: o.uid, bot: false, name: o.name, avatar: o.avatar }] };
    App.whenIdle(() => { if (opt.replace) App.replace('lgame', p, { anim: 'fade' }); else App.go('lgame', p, { anim: 'fade' }); });
  }
  /**
   * 再战 TA：{ stakeId, opponentUid, direct?, replace?, onWait?(bool), alive?() }。返回 Promise<boolean>（是否开局）
   * 先查金币（不够弹金币不足）→ 等对方 10 秒内接受或拒绝（演示里随机，约 1.6–4 秒出结果；direct 为真则对方已同意）→
   * 接受后同场次再扣底注（备注“…（再战）”）并进入 2 人对局页；拒绝提示“对方拒绝了再战”
   */
  async function rematch(opt = {}) {
    const st = opt.stakeId && D.stake[opt.stakeId] ? D.stake[opt.stakeId] : null;
    if (!st) { UI.toast('场次有调整，暂时不能再战'); return false; }
    const uid = opt.opponentUid;
    if (Battle.canEnter(st) !== 'ok') { Shop.lack({ need: st.bet, stake: st.id }); return false; }
    if (!opt.direct) {
      opt.onWait?.(true);
      await UI.sleep(1600 + Math.random() * 2400);
      opt.onWait?.(false);
      if (opt.alive && !opt.alive()) return false;
      if (Store.isBlocked(uid) || Math.random() >= REMATCH_ACCEPT) { UI.toast('对方拒绝了再战'); return false; }
      if (Battle.canEnter(st) !== 'ok') { Shop.lack({ need: st.bet, stake: st.id }); return false; }
      UI.toast(`${UI.esc(personOf(uid).name)}接受了再战！`);
    }
    Store.add('coins', -st.bet, `${st.name} · 底注（再战）`);
    const p = { n: 2, mode: 'quick', stake: st.id, rematch: 1, id: matchId(), players: [{ seat: 1, uid, bot: false }] };
    App.whenIdle(() => { if (opt.replace) App.replace('lgame', p, { anim: 'fade' }); else App.go('lgame', p, { anim: 'up' }); });
    return true;
  }
  Object.assign(window.Battle, { quick, local, select, howto: rules, prize, pool });
  window.Ludo = {
    prize, gainOf, pool, nOf, setN, SEAT, winners, startFriendRoom, rematch,
    lastResult: null, // 最近一局的结算 { mode, stake, players, rank, gain, opponents }
    playing: () => !!G, // 有一局正在进行
    resume, // 首页“继续游戏”悬浮按钮调用（意外退出后按快照回到对局）
    inMatch: () => ['lmatch', 'lgame', 'lresult'].includes(App.top()), // 匹配、对局、结算页：好友邀请、系统通知不弹，邀请进私聊

    // 自动化验证用（只读状态和触发对手发言），正式产品没有
    __test: { game: () => G, say: (seat) => { const x = G && G.seats.find((q) => q.seat === seat); return !!x && oppSay(x); } },
  };
  /* ================= 选择页：人数 + 底注 ================= */
  const CHK = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
  let SEL = null;
  function paintSelect(el) {
    const st = D.stakes[SEL.i];
    const n = SEL.n;
    const pr = prize(st, n);
    el.querySelectorAll('.ls-mode').forEach((b) => b.classList.toggle('is-on', +b.dataset.n === n));
    el.querySelector('.ls-minus').disabled = SEL.i === 0;
    el.querySelector('.ls-plus').disabled = SEL.i === D.stakes.length - 1;
    el.querySelector('.ls-box').innerHTML = `
      <small class="ls-name">${st.name} · ${n}人场</small>
      <div class="ls-row is-win"><span>赢取</span><b>${UI.cur('coins', 26)}${UI.fmtFull(pr[1])}</b></div>
      <div class="ls-row"><span>入场</span><b>${UI.cur('coins', 22)}${UI.fmtFull(st.bet)}</b></div>`;
    el.querySelector('.ls-note').innerHTML = (n === 4
      ? `第 2 名拿回入场费 ${UI.fmt(pr[2])} · 第 3、4 名没有奖励`
      : '第 2 名没有奖励') + `<br>奖池 ${UI.fmt(pool(st, n))}，平台抽成 10%`;
    const poor = Store.s.coins < st.bet;
    el.querySelector('.ls-warn').textContent = poor ? `金币不足，还差 ${UI.fmt(st.bet - Store.s.coins)}` : '';
  }
  App.page('lselect', {
    render(el) {
      const idx = D.stakes.findIndex((x) => x.id === Store.s.stake);
      SEL = { n: nOf(), i: idx >= 0 ? idx : 0 };
      el.innerHTML = `
        <div class="ls-bg"><i class="b1"></i><i class="b2"></i><i class="b3"></i></div>
        <header class="ls-top safe-top">
          <button class="nav-back" data-back aria-label="返回">${UI.ic('back', 26)}</button>
          <h1>Ludo</h1>
          <div class="lobby-chips">${UI.chips(['coins'], { plus: false })}</div>
        </header>
        <div class="body ls-body" data-scroll="main">
          <section class="ls-card">
            <h2>选择人数</h2>
            <div class="ls-modes">${[2, 4].map((k) => `<button class="ls-mode" data-act="mode" data-n="${k}"><b>${k}</b><span>人场</span><i class="ls-chk">${CHK}</i></button>`).join('')}</div>
          </section>
          <section class="ls-card">
            <h2>选择底注</h2>
            <div class="ls-bet">
              <button class="ls-pm ls-minus" data-act="minus" aria-label="减少底注"><i></i></button>
              <div class="ls-box"></div>
              <button class="ls-pm ls-plus" data-act="plus" aria-label="增加底注"><i></i><i></i></button>
            </div>
            <p class="ls-note"></p>
            <p class="ls-warn"></p>
          </section>
          <button class="ls-start" data-act="start">开始</button>
        </div>`;
      paintSelect(el);
    },
    act: {
      mode: (el) => { SEL.n = +el.dataset.n; setN(SEL.n); Sfx.play('tap'); paintSelect(document.querySelector('.page[data-page="lselect"]')); },
      minus: () => { if (SEL.i > 0) { SEL.i -= 1; Sfx.play('tap'); paintSelect(document.querySelector('.page[data-page="lselect"]')); } },
      plus: () => { if (SEL.i < D.stakes.length - 1) { SEL.i += 1; Sfx.play('tap'); paintSelect(document.querySelector('.page[data-page="lselect"]')); } },
      start: () => quick(D.stakes[SEL.i].id, { n: SEL.n }),
    },
  });
  /* ================= 匹配页 ================= */
  const BOT_TIP = '正在为你寻找水平相近的玩家';
  let M = null;
  function stopMatch() {
    if (!M) return;
    clearInterval(M.tick);
    M.timers.forEach(clearTimeout);
    M = null;
  }
  const prizeLine = (st, n) => {
    const pr = prize(st, n);
    return Object.entries(pr).map(([r, v]) => `<span class="lu-pz">${UI.ic('crown', 12)}${rankName(r)} <em>+${UI.fmt(v)}</em></span>`).join('');
  };
  /** 时间线（文档 5.1）：0–6 秒找真人，6–12 秒放宽，满 12 秒补齐空位；演示里随机出现几种情况 */
  function plan(n) {
    const r = Math.random();
    const k = n - 1;
    const jit = (t) => t + Math.floor(Math.random() * 500);
    if (n === 2) return [r < 0.75 ? jit(3000) : WAIT_BOT_MS];
    if (r < 0.4) return [jit(1700), jit(3500), jit(5400)]; // 全是真人
    if (r < 0.65) return [jit(2400), WAIT_BOT_MS, WAIT_BOT_MS]; // 1 位真人，其余补齐
    return Array.from({ length: k }, (_, i) => (i < 2 ? jit(1800 + i * 2200) : WAIT_BOT_MS)); // 2 位真人，最后一位补齐
  }
  function slotHtml(seat, n) {
    const me = seat === 3;
    const S = SEAT[seat];
    const body = me
      ? `${UI.av('me', n === 2 ? 92 : 72)}<b>${esc(Store.s.user.name)}</b><span>${Battle.winRate('ludo') === '—' ? '新玩家' : `胜率${Battle.winRate('ludo')}`}</span>`
      : `<span class="mt-search is-s${n}"><i></i><i></i><i></i></span><b>搜索中</b><span>&nbsp;</span>`;
    return `<div class="lu-slot ${me ? 'is-me' : ''}" data-seat="${seat}" style="--c:${S.c}">${body}</div>`;
  }
  function reveal(seat, uid, bot) {
    // 配对那一刻再检查一次：期间刚成为好友或被拉黑的，换一个人
    if (!okOpp(uid)) uid = pickOpps(1, M.joined.map((x) => x.uid))[0] || uid;
    const el = M.el.querySelector(`.lu-slot[data-seat="${seat}"], .mt-opp[data-seat="${seat}"]`);
    const P = D.people[uid];
    const size = M.p.n === 2 ? 92 : 72;
    el.innerHTML = `${UI.av(uid, size)}<b>${esc(P.name)}</b><span>胜率${P.win}%</span>`;
    el.classList.add('is-in');
    M.found += 1;
    M.joined.push({ seat, uid, bot: !!bot });
    Sfx.play('tap');
    M.el.querySelector('.mt-tip').textContent = M.found >= M.p.n ? `${M.p.n}/${M.p.n} 已满员，锁定阵容` : `${BOT_TIP} · 已找到 ${M.found}/${M.p.n}`;
    M.el.querySelector('.lu-count').textContent = `${M.found}/${M.p.n}`;
  }
  function allIn() {
    const el = M.el;
    clearInterval(M.tick);
    el.querySelector('.mt-title').innerHTML = '匹配成功！';
    el.classList.add('is-found');
    Sfx.play('reward');
    const p = M.p;
    const players = M.joined.slice();
    M.timers.push(setTimeout(() => el.classList.add('is-loading'), 900));
    M.timers.push(setTimeout(() => {
      stopMatch();
      App.replace('lgame', { n: p.n, mode: 'quick', stake: p.stake, players, double: p.double, id: matchId() });
    }, 2300));
  }
  async function cancelMatch() {
    if (!M) return;
    if (M.found >= M.p.n) { UI.toast('匹配成功！游戏加载中…'); return; }
    const cur = M;
    const bet = Battle.stakeOf(cur.p.stake).bet;
    const ok = await UI.confirm({ title: '取消匹配？', text: `底注<b>${UI.fmt(bet)}金币</b>将全额退还。`, ok: '取消匹配', cancel: '继续等待' });
    if (!M || M !== cur || M.found >= M.p.n || !ok) return;
    stopMatch();
    Store.add('coins', bet, '取消匹配 · 退还底注');
    App.pop();
    UI.toast(`已取消匹配 · 退还${UI.fmt(bet)}金币`);
  }
  const arena = (n) => {
    if (n === 2) {
      return `<div class="mt-arena">
        <div class="mt-half is-blue"><img class="mt-lines" src="${IMG}fx/speedlines.png" alt=""><img class="mt-tone" src="${IMG}fx/halftone.png" alt=""></div>
        <div class="mt-half is-red"><img class="mt-lines" src="${IMG}fx/speedlines.png" alt=""><img class="mt-tone" src="${IMG}fx/halftone.png" alt=""></div>
        <i class="mt-split"></i><img class="mt-blobs" src="${IMG}brand/blobs-vs.png" alt="">
        <div class="mt-p mt-me">${UI.av('me', 92)}<b>${esc(Store.s.user.name)}</b><span>${Battle.winRate('ludo') === '—' ? '新玩家' : `胜率${Battle.winRate('ludo')}`}</span></div>
        <div class="mt-p mt-opp" data-seat="1"><span class="mt-search"><i></i><i></i><i></i></span><b>搜索中</b><span>&nbsp;</span></div>
        <div class="mt-vs"><b class="v">V</b><b class="s">S</b></div>
        <div class="mt-load"><span>Ludo 加载中…</span><div class="bar"><i></i></div></div>
      </div>`;
    }
    return `<div class="mt-arena lu-a4">
      ${[0, 1, 3, 2].map((s) => `<div class="lu-q q${s}" style="--c:${SEAT[s].c}"><img class="mt-tone" src="${IMG}fx/halftone.png" alt="">${slotHtml(s, 4)}<em class="lu-qn">${SEAT[s].name}</em></div>`).join('')}
      <div class="lu-hub"><img src="${IMG}games/ludo.svg" alt=""></div>
      <div class="mt-load"><span>Ludo 加载中…</span><div class="bar"><i></i></div></div>
    </div>`;
  };
  App.page('lmatch', {
    render(el, p) {
      const st = Battle.stakeOf(p.stake);
      el.classList.remove('is-found', 'is-loading');
      el.innerHTML = `
        <div class="mt-sky"><img src="${IMG}fx/galaxy.jpg" alt=""><i class="mt-glow g1"></i><i class="mt-glow g2"></i></div>
        <header class="mt-top safe-top lu-mt-top">
          <button class="icon-btn mt-x" data-act="sound" aria-label="音效">${UI.ic(Store.s.settings.sound ? 'volume' : 'mute', 24)}</button>
          <button class="icon-btn mt-x" data-act="cancel" aria-label="取消匹配">${UI.ic('x', 26)}</button>
        </header>
        <div class="mt-game">
          <span class="mt-icon"><img src="${D.game.ludo.icon}" alt=""></span>
          <b>Ludo <span class="lu-mode">${p.n}人场</span></b>
          <p class="mt-stake">${st.name} · 底注${UI.cur('coins', 18)}<em>${UI.fmt(st.bet)}</em> · 奖池<em>${UI.fmt(pool(st, p.n))}</em></p>
          <div class="lu-pzs">${prizeLine(st, p.n)}</div>
        </div>
        <h2 class="mt-title">匹配中<i class="mt-dots"><b>.</b><b>.</b><b>.</b></i></h2>
        <div class="mt-wait"><span class="mt-time">00:00</span><span class="mt-tip">${BOT_TIP} · 已找到 1/${p.n}</span><span class="lu-count">1/${p.n}</span></div>
        ${arena(p.n)}`;
    },
    shown(el, p) {
      stopMatch();
      M = { p, el, t0: Date.now(), found: 1, joined: [{ seat: 3, uid: 'me' }], timers: [] };
      Sfx.play('match');
      M.tick = setInterval(() => {
        if (!M) return;
        const sec = Math.floor((Date.now() - M.t0) / 1000);
        el.querySelector('.mt-time').textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
        if (sec >= 6 && M.found < M.p.n) el.querySelector('.mt-tip').textContent = `正在扩大匹配范围 · 已找到 ${M.found}/${M.p.n}`;
      }, 250);
      // 文档 5.1：满 12 秒仍没有满员，一次补齐所有空位；补位和真人显示一样
      const seats = SEATS[p.n].filter((s) => s !== 3);
      const uids = pickOpps(seats.length);
      const times = plan(p.n);
      seats.forEach((seat, i) => {
        M.timers.push(setTimeout(() => {
          if (!M) return;
          reveal(seat, uids[i], times[i] >= WAIT_BOT_MS); // 满 12 秒补位的是机器人，界面不告诉用户
          if (M.found >= M.p.n) allIn();
        }, times[i]));
      });
    },
    leave: () => stopMatch(),
    back() { cancelMatch(); return false; },
    act: {
      cancel: () => cancelMatch(),
      sound: () => {
        Store.s.settings.sound = !Store.s.settings.sound;
        Store.save();
        const b = document.querySelector('.page[data-page="lmatch"] [data-act="sound"]');
        if (b) b.innerHTML = UI.ic(Store.s.settings.sound ? 'volume' : 'mute', 24);
      },
    },
  });
  /* ================= 对局页（占位：只有外框和座位） ================= */
  let G = null;
  function stopGame() {
    if (!G) return;
    clearInterval(G.turnTimer);
    G.timers.forEach(clearTimeout);
    if (G.unwatch) G.unwatch();
    G = null;
  }
  /* ---------- 1.1 对局意外退出恢复：快照存在 Store.s.live ----------
   * 字段：v, mode(quick/room), n, stake, bet, roomId, id, rematch, double, turn(轮到的座位号), turnLeft(当前回合剩余毫秒),
   *       elapsed(已用秒), sent(已发表情数), at(最后一次保存的时间戳), seats[{seat,uid,name,avatar,bot,me,rank,home,quit,off,auto}]
   * 保存时机：开局、座位状态变化、换回合、页面隐藏 / 关闭；结束（结算、认输、退出确认、剩一人获胜）时清除。本地对战不存。 */
  const TURN_MS = 4500; // 演示里每隔多久轮到下一位
  const AWAY_MAX = 2 * 60 * 1000; // 离开超过 2 分钟：系统托管打完
  let BOOT = false; // 刚打开 / 刷新页面的那一刻（这时路由停在 #lgame，内存里没有 G）
  App.onInit(() => { BOOT = true; setTimeout(() => { BOOT = false; }, 0); });
  function snapLive() {
    const p = G.p;
    return {
      v: 1, mode: p.mode, n: G.n, stake: p.stake || '', bet: p.bet || 0, roomId: p.roomId || '', id: G.id, rematch: p.rematch ? 1 : 0, double: p.double ? 1 : 0,
      turn: G.turn, turnLeft: Math.max(300, TURN_MS - (Date.now() - (G.turnAt || Date.now()))),
      elapsed: Math.round((Date.now() - G.t0) / 1000), sent: G.sentN, at: Date.now(),
      seats: G.seats.map((s) => ({ seat: s.seat, uid: s.uid, name: s.name, avatar: s.avatar, bot: s.bot, me: s.me, rank: s.rank, home: s.home, quit: s.quit, off: s.off, auto: s.auto })),
    };
  }
  function saveLive() {
    if (!G || G.p.mode === 'local' || G.ending || G.frozen) return;
    Store.setLive(snapLive());
  }
  addEventListener('pagehide', saveLive);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveLive(); });
  /** 停掉计时但不清快照（模拟意外退出用）：之后不再覆盖保存时间 */
  function suspend() {
    clearInterval(G.turnTimer);
    G.timers.forEach(clearTimeout);
    G.timers = [];
    G.frozen = true;
  }
  const hasLive = () => !!(Store.s.live && Store.s.live.v === 1 && Store.s.live.seats && Store.s.live.seats.length);
  /** 首页“继续游戏”：按快照回到对局页（离开超过 2 分钟由对局页弹托管提示并结算） */
  function resume() {
    if (!hasLive() || G) return false;
    const l = Store.s.live;
    const players = l.seats.filter((x) => !x.me).map((x) => ({ seat: x.seat, uid: x.uid, bot: x.bot, name: x.name, avatar: x.avatar }));
    const p = { n: l.n, mode: l.mode, stake: l.stake, bet: l.bet, roomId: l.roomId, id: l.id, rematch: l.rematch, double: l.double, players, resume: 1, away: Date.now() - (l.at || Date.now()) };
    App.whenIdle(() => App.go('lgame', p, { anim: 'fade' }));
    return true;
  }
  const modeText = (l) => (l.mode === 'room' ? '好友房' : `${l.n} 人场 · ${stOf(l).name}`);
  Object.assign(window.Battle, { resumable: hasLive, resume, liveText: () => (hasLive() ? modeText(Store.s.live) : '') });
  const avSrc = (s) => s.avatar;
  function mkSeats(p) {
    const local = p.mode === 'local';
    const ids = SEATS[p.n];
    return ids.map((seat, i) => {
      let uid = 'me';
      const j = (p.players || []).find((x) => x.seat === seat);
      if (j) uid = j.uid;
      const P = uid === 'me' ? UI.person('me') : personOf(uid, j);
      return {
        seat, uid, rank: 0, home: 0, quit: false, off: false, auto: false, bot: !!(j && j.bot),
        name: local ? `玩家 ${i + 1}` : (uid === 'me' ? Store.s.user.name : (j && j.name) || P.name),
        avatar: local && uid !== 'me' ? `${IMG}avatars/p2.svg` : (uid !== 'me' && j && j.avatar) || P.avatar,
        me: !local && uid === 'me',
      };
    });
  }
  /** 对手座位的头像可点（打开资料卡）；本地对战和自己的头像不能点。真人、还不是好友时头像右下角有蓝色“+” */
  const seatHtml = (s) => {
    const tap = G.p.mode !== 'local' && !s.me;
    return `<div class="lu-seat pos-${SEAT[s.seat].pos}" data-seat="${s.seat}" style="--c:${SEAT[s.seat].c}">
    <div class="lu-av${tap ? ' is-tap' : ''}"${tap ? ` data-act="seat" data-seat="${s.seat}" role="button" aria-label="查看${esc(s.name)}的资料"` : ''}><svg class="lu-ring" viewBox="0 0 70 70"><circle cx="35" cy="35" r="32"/></svg><img src="${avSrc(s)}" alt=""><i class="lu-rank"></i><span class="gm-pop"></span><i class="lu-plus" hidden>+</i></div>
    <b class="lu-name">${esc(s.name)}${s.me ? '（我）' : ''}</b><span class="lu-tag"></span></div>`;
  };
  const corner = (pos) => {
    const s = G.seats.find((x) => SEAT[x.seat].pos === pos);
    return s ? seatHtml(s) : '<div class="lu-seat is-empty"></div>';
  };
  function refreshSeat(s) {
    const el = G.el.querySelector(`.lu-seat[data-seat="${s.seat}"]`);
    if (!el) return;
    el.classList.toggle('is-off', s.off || s.quit);
    el.classList.toggle('is-quit', s.quit);
    el.classList.toggle('is-done', !!s.rank);
    el.querySelector('.lu-rank').textContent = s.rank ? (s.rank === 1 ? '1st' : s.rank === 2 ? '2nd' : `${s.rank}th`) : '';
    el.querySelector('.lu-tag').textContent = s.quit ? '已退出' : s.off ? '离线' : s.auto ? '托管中' : '';
    el.querySelector('.lu-tag').classList.toggle('is-auto', !!s.auto && !s.quit && !s.off);
    const plus = el.querySelector('.lu-plus');
    if (plus) plus.hidden = !(G.p.mode !== 'local' && !s.me && !s.bot && Battle.friendState(s.uid) === 'none');
    saveLive();
  }
  function tip(text) {
    const t = G.el.querySelector('.lgm-tip');
    if (t) t.innerHTML = text;
  }
  const active = () => G.seats.filter((s) => !s.rank && !s.quit);
  function setTurn(s) {
    G.turn = s ? s.seat : -1;
    G.turnAt = Date.now();
    saveLive();
    G.el.querySelectorAll('.lu-seat').forEach((e) => e.classList.remove('is-turn'));
    if (s && s.me) closePanel(); // 轮到自己：面板自动收起，不提示
    barState();
    if (!s) return;
    const e = G.el.querySelector(`.lu-seat[data-seat="${s.seat}"]`);
    void e.offsetWidth;
    e.classList.add('is-turn');
    const name = s.me ? '你' : esc(s.name);
    tip(`<b>${s.me ? '轮到你了' : `轮到 ${name}`}</b>${G.p.mode === 'local' ? ` · ${SEAT[s.seat].name}` : s.auto ? ' · 托管中' : ''}`);
  }
  /** 演示：每隔几秒轮到下一位（正式产品由服务端推进回合） */
  function rotate() {
    const list = active();
    if (!list.length) return;
    const i = list.findIndex((s) => s.seat === G.turn);
    setTurn(list[(i + 1) % list.length]);
  }
  const lastRank = (list) => list.reduce((m, s) => Math.max(m, s.rank), 0);
  /** 定名次：已到家的按先后，其余按到家棋子数（演示里随机），中途退出的排在最后 */
  function finalRows() {
    const ranked = G.seats.filter((s) => s.rank).sort((a, b) => a.rank - b.rank);
    let r = lastRank(G.seats);
    const rest = G.seats.filter((s) => !s.rank && !s.quit).map((s) => ({ s, h: G.meLast && s.me ? -1 : Math.floor(Math.random() * 4) })).sort((a, b) => b.h - a.h);
    rest.forEach((x) => { r += 1; x.s.rank = r; x.s.home = Math.max(0, x.h); });
    G.seats.filter((s) => s.quit).forEach((s) => { r += 1; s.rank = r; });
    return [...ranked, ...rest.map((x) => x.s), ...G.seats.filter((s) => s.quit)].filter((s, i, a) => a.indexOf(s) === i);
  }
  function listText(rows) {
    return rows.map((s) => `${rankName(s.rank)}　${esc(s.name)}（${SEAT[s.seat].name}）`).join('<br>');
  }
  /** 一局结束：关掉资料卡、举报弹层、面板，清掉弹幕和气泡 */
  function closeOverlays() {
    if (!G) return;
    closePanel();
    G.el.querySelectorAll('.gm-dm .dm').forEach((e) => e.remove());
    G.el.querySelectorAll('.gm-pop').forEach((e) => e.classList.remove('is-show'));
    if (G.p.mode !== 'local') UI.closeAll();
  }
  async function endGame() {
    if (!G) return;
    const p = G.p;
    G.ending = true;
    Store.clearLive();
    barState();
    closeOverlays();
    const me = G.seats.find((s) => s.me);
    const rows = finalRows();
    const seatsCopy = rows.map((s) => ({ seat: s.seat, uid: s.uid, name: s.name, avatar: s.avatar, rank: s.rank, home: s.home, quit: s.quit, me: s.me, bot: s.bot }));
    const meQuit = !!(me && me.quit);
    const secs = G.fixedSecs != null ? G.fixedSecs : Math.round((Date.now() - G.t0) / 1000); // 实际游玩秒数：从对局页开始到出结算，不含匹配等待
    const mid = G.id;
    stopGame();
    if (p.mode === 'local') {
      const k = await UI.dialog({
        img: `${IMG}ui/trophy.png`, title: `${esc(seatsCopy[0].name)}（${SEAT[seatsCopy[0].seat].name}）赢了！`, x: false,
        text: seatsCopy.slice(0, winners(p.n)).map((s) => `${rankName(s.rank)}　${esc(s.name)}`).join('，') + '。再来一局？',
        buttons: [{ label: '返回大厅', key: 'lobby', cls: 'btn-ghost' }, { label: '再来一局', key: 'again' }], row: true,
      });
      if (k === 'again') Battle.local({ n: p.n, replace: true }); else App.backTo('play');
      return; // 本地对战：不计战绩、不计任务
    }
    const st = stOf(p);
    const myRank = me.rank;
    let gain = meQuit ? 0 : gainOf(st, p.n, myRank);
    const win = !meQuit && myRank <= winners(p.n);
    // 奖池翻倍：开始匹配时锁定，赢了（第 1 名）翻倍，不管输赢打完就用掉；好友房、再战不翻倍
    let doubled = false;
    if (p.mode === 'quick' && !p.rematch && p.double) {
      if (!meQuit && myRank === 1 && gain) { gain *= 2; doubled = true; }
      Store.s.doubleNext = false;
      Store.save();
    }
    // 任务计数：有效对局（打完、认输都算）、赢局、游玩时长；好友房局由 addMatch 里对好友计 friendGames；和机器人的局只计对局类任务
    const opps = seatsCopy.filter((s) => !s.me);
    const real = opps.filter((s) => !s.bot);
    const signWas = Store.signPlayed(); // 结算前今天是否已经达成签到
    const signFirst = Store.s.signPlayedDay !== Store.s.day && Store.s.sign.last !== Store.s.day && Store.s.sign.count < 7; // 当天第一次有效对局
    if (Store.countGame) Store.countGame({ win, seconds: secs, friend: p.mode === 'room' || real.some((s) => Store.isFriend && Store.isFriend(s.uid)) });
    else { Store.count('games'); if (win) Store.count('wins'); if (secs > 0) Store.count('seconds', secs); }
    const signShort = !signWas && !Store.signPlayed(); // 今天还没达成，且这一局时长不够
    const top = real[0] || opps[0];
    // 机器人不进“最近一起玩”
    real.forEach((s) => { if (!Store.isBlocked(s.uid)) Store.addRecent(s.uid); });
    Store.addMatch({ game: 'ludo', vs: top ? top.uid : '', win, draw: false, coins: gain - st.bet, stake: st.id, bet: 0, practice: false, mode: p.mode, rank: myRank, n: p.n, bot: !!(top && top.bot) });
    if (gain) {
      UI.hold('coins');
      Store.add('coins', gain, `${st.name} · ${p.n}人场 · ${rankName(myRank)}${myRank > 1 && p.n === 4 ? '（返还入场费）' : ''}`);
    }
    Ludo.lastResult = { mode: p.mode, stake: st.id, players: seatsCopy, rank: myRank, gain, opponents: opps };
    App.replace('lresult', { roomId: p.roomId, n: p.n, mode: p.mode, stake: p.stake, bet: p.bet, id: mid, rows: seatsCopy, myRank, gain, net: gain - st.bet, quit: meQuit ? 1 : 0, doubled, win, signFirst: signFirst && !signShort, signShort });
  }
  function checkEnd() {
    if (active().length === 0 || lastRank(G.seats) >= winners(G.n)) { endAfter(); return true; }
    // 除一人外其余玩家都主动退出：剩下的人直接获胜
    if (G.seats.filter((s) => !s.quit).length <= 1) { const w = G.seats.find((s) => !s.quit); if (w && !w.rank) { w.rank = 1; w.home = 4; refreshSeat(w); } endAfter(); return true; }
    return false;
  }
  function endAfter() {
    clearInterval(G.turnTimer);
    G.ending = true;
    Store.clearLive();
    setTurn(null);
    closeOverlays();
    barState();
    tip('<b>本局结束</b> · 正在结算…');
    G.timers.push(setTimeout(endGame, 1100));
  }
  /* ---------- 局内表情和快捷语（需求 4.9）：互动栏只有“快捷语”“表情”两个按钮，没有麦克风和扬声器 ---------- */
  // 表情：编号对应 D.emojis；名称（中文 / 印尼语 / 英语）用于无障碍朗读
  const EMO_NAME = [['开心', 'Senang', 'Happy'], ['喜欢', 'Suka', 'Love'], ['大笑', 'Tertawa', 'Laughing'], ['眨眼', 'Mengedip', 'Wink'], ['酷', 'Keren', 'Cool'], ['吐舌头', 'Menjulurkan lidah', 'Tongue out'],
    ['惊讶', 'Terkejut', 'Surprised'], ['哭', 'Menangis', 'Crying'], ['生气', 'Marah', 'Angry'], ['困', 'Mengantuk', 'Sleepy'], ['晕', 'Pusing', 'Dizzy'], ['星星眼', 'Mata berbintang', 'Starry-eyed']];
  // 快捷语：中文是内部基准（界面只做中文），印尼语、英语按接收方语言显示
  const PHRASES = [['你好！👋', 'Halo! 👋', 'Hello! 👋'], ['好棋！', 'Langkah bagus!', 'Nice move!'], ['快点啦！⏰', 'Ayo cepat! ⏰', 'Hurry up! ⏰'], ['差一点哦 😏', 'Hampir saja 😏', 'So close 😏'],
    ['哎呀！', 'Aduh!', 'Oops!'], ['你真厉害！', 'Kamu hebat!', 'You are great!'], ['看我的！', 'Lihat aku!', 'Watch this!'], ['打得好 🤝', 'Main bagus 🤝', 'Good game 🤝']];
  const SEND_GAP = 3000; // 每 3 秒最多发 1 条
  const SEND_MAX = 30; // 一局最多 30 条
  const hasBar = () => !!(G && G.p.mode !== 'local');
  const meSeat = () => G && G.seats.find((s) => s.me);
  /** 自己的回合（回合制）：不能发 */
  const myTurn = () => !!(G && meSeat() && G.turn === meSeat().seat && !G.ending);
  /** 互动栏按钮状态：自己回合、一局结束时置灰 */
  function barState() {
    if (!hasBar()) return;
    const lock = myTurn() || G.ending;
    G.el.querySelectorAll('.gm-bar .gm-btn').forEach((b) => { b.classList.toggle('is-lock', lock); b.setAttribute('aria-disabled', lock ? 'true' : 'false'); });
  }
  function openPanel(tab) {
    if (!hasBar() || G.ending) return;
    if (myTurn()) { UI.toast('专心对局！对手回合才能发表情'); return; }
    G.tab = tab || G.tab || 'emoji';
    const panel = G.el.querySelector('.gm-panel');
    panel.hidden = false;
    panel.querySelectorAll('.gm-ptab').forEach((b) => b.classList.toggle('is-active', b.dataset.p === G.tab));
    panel.querySelector('.gm-emojis').hidden = G.tab !== 'emoji';
    panel.querySelector('.gm-phrases').hidden = G.tab !== 'phrases';
  }
  function closePanel() {
    const panel = G && G.el.querySelector('.gm-panel');
    if (panel) panel.hidden = true;
  }
  /** 弹幕：同一时间最多 3 条，多出来的排队，最多排 5 条 */
  function danmaku(uid, content, mine) {
    const layer = G.el.querySelector('.gm-dm');
    if (!layer) return;
    if (G.dmLive >= 3) { if (G.dmQ.length < 5) G.dmQ.push([uid, content, mine]); return; }
    G.dmLive += 1;
    const it = document.createElement('div');
    it.className = `dm ${mine ? 'is-me' : 'is-opp'}`;
    it.innerHTML = `${D.people[uid] || uid === 'me' ? UI.av(uid, 26, { frame: false }) : ''}${content}`;
    it.style.top = `${4 + Math.random() * 70}%`;
    layer.appendChild(it);
    const w = it.offsetWidth;
    const anim = it.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${-(392 + w + 30)}px)` }], { duration: 5000, easing: 'linear' });
    anim.onfinish = () => {
      it.remove();
      if (!G) return;
      G.dmLive = Math.max(0, G.dmLive - 1);
      const n = G.dmQ.shift();
      if (n) danmaku(...n);
    };
  }
  function pop(seat, content) {
    const el = G.el.querySelector(`.lu-seat[data-seat="${seat}"] .gm-pop`);
    if (!el) return;
    el.innerHTML = content;
    el.classList.remove('is-show');
    void el.offsetWidth;
    el.classList.add('is-show');
  }
  const emoHtml = (e, size) => UI.blob(e, size);
  const txtHtml = (t, cls) => `<span class="${cls}">${esc(t)}</span>`;
  /** 显示一条：头像上方气泡 + 从右往左飘过的弹幕 */
  function showMsg(seat, uid, kind, val, mine) {
    if (!G || !G.el.querySelector('.gm-dm')) return;
    pop(seat, kind === 'emo' ? emoHtml(val, 48) : txtHtml(val, 'pop-txt'));
    danmaku(uid, kind === 'emo' ? emoHtml(val, 34) : txtHtml(val, 'dm-txt'), mine);
  }
  /** 自己发出：受频率限制，计入任务“对局中发3个表情” */
  function sendMine(kind, val) {
    if (!hasBar() || G.ending) return;
    if (myTurn()) { UI.toast('专心对局！对手回合才能发表情'); return; }
    const now = Date.now();
    if (now - G.lastSend < SEND_GAP || G.sentN >= SEND_MAX) { UI.toast('发得太快了，歇一会儿吧'); return; }
    G.lastSend = now;
    G.sentN += 1;
    closePanel();
    if (Store.countEmoji) Store.countEmoji(); else Store.count('emojis');
    Sfx.play('tap'); // 受音效开关控制
    showMsg(meSeat().seat, 'me', kind, val, true);
    // 机器人 30% 概率在 1–3 秒后回应，真人对手 15%
    G.seats.filter((x) => !x.me && !x.quit && !x.rank).forEach((x) => {
      if (Math.random() < (x.bot ? 0.3 : 0.15)) G.timers.push(setTimeout(() => oppSay(x), 1000 + Math.random() * 2000));
    });
  }
  /** 对手发一条（演示）：自己不是行动方时才发；每 3 秒最多 1 条；我拉黑了的真人，表情和快捷语不显示 */
  function oppSay(x) {
    if (!G || G.ending || x.quit || x.off || x.rank) return false;
    if (G.turn === x.seat) return false;
    const now = Date.now();
    if (now - (x.lastSay || 0) < SEND_GAP) return false;
    x.lastSay = now;
    if (!x.bot && Store.isBlocked(x.uid)) return true; // 不显示、不提示
    if (Math.random() < 0.65) showMsg(x.seat, x.uid, 'emo', UI.pick(D.emojis), false);
    else showMsg(x.seat, x.uid, 'txt', UI.pick(PHRASES)[0], false);
    return true;
  }
  /** 对手每隔一阵主动发一条，一局平均 2–4 条 */
  function chatLoop(x, left) {
    if (!G || left <= 0) return;
    G.timers.push(setTimeout(() => {
      if (!G || G.ending) return;
      const ok = oppSay(x);
      chatLoop(x, ok ? left - 1 : left);
    }, 6000 + Math.random() * 7000));
  }
  function startChat() {
    if (!hasBar()) return;
    G.seats.filter((x) => !x.me).forEach((x) => chatLoop(x, G.n === 2 ? 2 + Math.floor(Math.random() * 3) : 1 + Math.floor(Math.random() * 2)));
  }
  /* ---------- 演示按钮 ---------- */
  function demoNext() {
    const left = active();
    if (!left.length || G.ending) return;
    const s = UI.pick(left);
    s.rank = lastRank(G.seats) + 1;
    s.home = 4;
    refreshSeat(s);
    Sfx.play('reward');
    UI.toast(`${s.me ? '你' : esc(s.name)}第 ${s.rank} 名到家`);
    if (checkEnd()) { G.ending = true; return; }
    if (G.turn === s.seat) rotate();
  }
  function demoAuto() {
    const me = G.seats.find((s) => s.me) || G.seats[0];
    me.auto = !me.auto;
    refreshSeat(me);
    G.el.querySelector('.lgm-auto').classList.toggle('is-on', G.seats.some((s) => s.auto && s.me));
    G.el.querySelector('.lgm-auto').style.display = me.auto && G.p.mode === 'quick' ? '' : 'none';
    if (G.turn === me.seat) setTurn(me);
  }
  function demoOffline() {
    const others = G.seats.filter((s) => !s.me && !s.quit && !s.rank);
    if (!others.length) return;
    const s = others.find((x) => !x.off) || others[0];
    s.off = !s.off;
    refreshSeat(s);
    UI.toast(s.off ? `${esc(s.name)}离线了，棋子保留，到时间自动操作` : `${esc(s.name)}重新连上了`);
  }
  function demoQuit() {
    const others = G.seats.filter((s) => !s.me && !s.quit && !s.rank);
    if (!others.length || G.ending) return;
    const s = UI.pick(others);
    s.quit = true;
    refreshSeat(s);
    UI.toast(`${esc(s.name)}退出了本局`);
    if (checkEnd()) { G.ending = true; return; }
    if (G.turn === s.seat) rotate();
  }
  function demoJump(rank) {
    if (G.ending) return;
    const me = G.seats.find((s) => s.me) || G.seats[0];
    const left = G.seats.filter((s) => s !== me);
    const others = [];
    for (let r = 1; r <= G.n; r += 1) if (r !== rank) others.push(r);
    left.sort(() => Math.random() - 0.5).forEach((s, i) => { s.rank = others[i]; s.home = s.rank <= winners(G.n) ? 4 : Math.floor(Math.random() * 4); s.quit = false; });
    me.rank = rank;
    me.home = rank <= winners(G.n) ? 4 : Math.floor(Math.random() * 4);
    G.seats.forEach(refreshSeat);
    G.ending = true;
    endAfter();
  }
  async function exitGame() {
    if (!G || G.ending) return;
    const local = G.p.mode === 'local';
    const ok = local
      ? await UI.confirm({ title: '结束本局？', text: '本地对战不计输赢，随时可以再开一局。', ok: '结束', cancel: '继续玩' })
      : await UI.confirm({ title: '退出本局？', text: '退出将视为放弃本局，移除你的棋子，且无法重新加入。是否退出？', ok: '确认退出', cancel: '取消', danger: true });
    if (!ok || !G || G.ending) return;
    if (local) { stopGame(); App.backTo('play'); return; }
    const me = G.seats.find((s) => s.me);
    me.quit = true;
    G.ending = true;
    refreshSeat(me);
    // 其余玩家照常结算：2 人场对手获胜；4 人场其余玩家按名次
    const others = G.seats.filter((s) => !s.me);
    others.forEach((s, i) => { s.rank = i + 1; s.home = s.rank <= winners(G.n) ? 4 : Math.floor(Math.random() * 4); });
    endGame();
  }
  function prizeDialog() {
    const st = stOf(G.p);
    const pr = prize(st, G.n);
    UI.dialog({
      cls: 'dlg-prize', title: `${G.n}人场 · ${st.name}奖励`, x: true,
      html: `<div class="lu-prz">${Object.entries(pr).map(([r, v]) => `<div class="lu-prz-r r${r}"><span class="lu-medal">${UI.ic('crown', 20)}</span><b>${rankName(r)}</b>${+r === 2 ? '<small>返还入场费</small>' : ''}<em>${UI.cur('coins', 20)}+${UI.fmt(v)}</em></div>`).join('')}
        <p class="lu-prz-n">奖池 ${UI.fmt(pool(st, G.n))} · 平台抽成 10%${G.n === 4 ? ' · 第 3、4 名没有奖励' : ' · 第 2 名没有奖励'}</p></div>`,
      buttons: [{ label: '知道了', key: 'ok' }],
    });
  }
  /** 离开超过 2 分钟：系统托管打完，弹提示后直接结算（自己排在没到家的玩家最后） */
  async function trustee() {
    const g = G;
    g.p.resume = 0;
    await UI.dialog({ img: `${IMG}brand/mascot-sad.png`, title: '你离开了一会儿', text: '你离开了一会儿，系统帮你托管了这一局', x: false, maskClose: false, buttons: [{ label: '知道了', key: 'ok' }] });
    if (G !== g) return;
    const me = g.seats.find((s) => s.me);
    if (me) { me.auto = true; refreshSeat(me); }
    Store.clearLive();
    endAfter();
  }
  /** 演示：模拟意外退出 / 离开 3 分钟：直接回首页，不结算、不退底注、不认输，快照保留 */
  function demoLeave(minutes) {
    if (!G || G.ending || G.p.mode === 'local') return;
    saveLive();
    suspend();
    if (minutes && Store.s.live) { Store.s.live.at = Date.now() - minutes * 60 * 1000; Store.save(); }
    UI.closeAll();
    App.backTo('play', { anim: 'fade' });
  }
  App.page('lgame', {
    render(el, p) {
      stopGame();
      // 刷新 / 重新打开 app 时路由停在 #lgame、内存里没有对局：回首页（有快照就显示“继续游戏”悬浮按钮）
      if (BOOT || (p.resume && !hasLive())) {
        el.innerHTML = '';
        setTimeout(() => { if (App.top() === 'lgame') App.root('play', {}, { anim: 'none' }); }, 0);
        return;
      }
      const local = p.mode === 'local';
      const st = local ? null : stOf(p);
      const L = p.resume ? Store.s.live : null;
      G = { p, n: p.n, el, seats: [], timers: [], turn: -1, turnTimer: 0, ending: false, id: p.id || matchId(), t0: Date.now(), tab: 'emoji', lastSend: 0, sentN: 0, dmLive: 0, dmQ: [] };
      G.seats = mkSeats(p);
      if (L) {
        // 从快照恢复：座位、名次、到家数、退出 / 离线 / 托管、已用时间、发言数
        G.seats.forEach((s) => { const q = L.seats.find((x) => x.seat === s.seat); if (q) Object.assign(s, { rank: q.rank, home: q.home, quit: q.quit, off: q.off, auto: q.auto, bot: q.bot, name: q.name, avatar: q.avatar }); });
        G.t0 = Date.now() - (L.elapsed || 0) * 1000; // 已游玩时间接着算，离开的时间不计
        if (p.away > AWAY_MAX) G.fixedSecs = L.elapsed || 0; // 托管结算：按离开前已游玩的秒数判断签到时长
        G.sentN = L.sent || 0;
        G.resumeTurn = L.turn;
        G.resumeLeft = L.turnLeft || TURN_MS;
        if (p.away > AWAY_MAX) { G.ending = true; G.meLast = true; } // 离开太久：托管打完，不再保存快照
      }
      el.innerHTML = `
        <div class="lg-bg"><i></i></div>
        <header class="lgm-top safe-top">
          <button class="icon-btn" data-act="menu" aria-label="菜单">${UI.ic('gear', 22)}</button>
          ${local ? '' : `<button class="icon-btn" data-act="prize" aria-label="奖励">${UI.ic('trophy', 22)}</button>`}
          <div class="lgm-title"><b>Ludo · ${p.n}人场</b><span>${local ? '本地对战 · 同一台手机' : `${st.name} · 奖池${UI.fmt(pool(st, p.n))}`}</span></div>
          ${local ? '' : `<div class="lobby-chips">${UI.chips(['coins'], { plus: false })}</div>`}
          <div class="lgm-menu"><button data-act="msnd">${UI.ic(Store.s.settings.sound ? 'volume' : 'mute', 18)}<span>音效</span></button><button data-act="mrules">${UI.ic('help', 18)}<span>规则说明</span></button><button data-act="mexit">${UI.ic('door', 18)}<span>${local ? '结束本局' : '退出本局'}</span></button></div>
        </header>
        <div class="lgm-row">${corner('tl')}${corner('tr')}</div>
        <div class="lgm-board"><img src="${D.game.ludo.icon}" alt=""><span>游戏画面（占位）</span></div>
        <div class="lgm-row is-b">${corner('bl')}${corner('br')}</div>
        <div class="lgm-tip"></div>
        ${local ? '' : `<div class="gm-dm"></div>
        <div class="gm-bar">
          <button class="gm-btn" data-act="panel" data-p="phrases" aria-label="快捷语">${UI.ic('msgText', 22)}</button>
          <button class="gm-btn gm-emo" data-act="panel" data-p="emoji" aria-label="表情">${UI.ic('smile', 24)}</button>
        </div>
        <div class="gm-panel" hidden>
          <div class="gm-panel-hd">
            <button class="gm-ptab is-active" data-act="ptab" data-p="emoji">表情</button>
            <button class="gm-ptab" data-act="ptab" data-p="phrases">快捷语</button>
            <button class="gm-panel-x" data-act="closePanel" aria-label="关闭">${UI.ic('x', 18)}</button>
          </div>
          <div class="gm-emojis">${D.emojis.map((e, i) => `<button class="gm-e" data-act="emo" data-e="${e}" aria-label="${EMO_NAME[i][0]}" title="${EMO_NAME[i].join(' / ')}">${UI.blob(e, 44)}</button>`).join('')}</div>
          <div class="gm-phrases" hidden>${PHRASES.map((t, i) => `<button class="gm-ph" data-act="say" data-i="${i}" title="${esc(t.join(' / '))}">${esc(t[0])}</button>`).join('')}</div>
        </div>`}
        <button class="lgm-auto" data-act="unauto" style="display:none"><b>Auto</b><span>点此取消托管</span></button>
        <div class="lgm-demo">
          <div class="lgm-demo-hd">演示（只有原型有）</div>
          <div class="lgm-demo-bt">
            <button data-act="dnext">模拟下一位到家</button>
            <button data-act="dauto">${local ? '—' : '我进入/取消托管'}</button>
            <button data-act="doff">某位玩家离线/恢复</button>
            <button data-act="dquit">某位玩家退出</button>
          </div>
          ${local ? '' : `<div class="lgm-demo-bt is-rank"><i>直接结算：</i>${Array.from({ length: p.n }, (_, i) => `<button data-act="djump" data-r="${i + 1}">第${i + 1}名</button>`).join('')}</div>
          <div class="lgm-demo-bt"><button data-act="dleave">模拟意外退出</button><button data-act="dleave3">模拟离开 3 分钟</button></div>`}
        </div>`;
      if (local) el.querySelector('[data-act="dauto"]').style.visibility = 'hidden';
      G.seats.forEach(refreshSeat);
    },
    shown() {
      if (!G) return;
      // 真人对手进“最近一起玩”（机器人不进）；对方通过好友申请时刷新座位上的“+”
      if (G.p.mode !== 'local') G.seats.filter((x) => !x.me && !x.bot && !Store.isBlocked(x.uid)).forEach((x) => Store.addRecent(x.uid));
      G.unwatch = Battle.watchFriend(() => { if (G) G.seats.forEach(refreshSeat); });
      G.seats.forEach(refreshSeat);
      const resumed = !!G.p.resume;
      if (resumed && G.p.away > AWAY_MAX) { trustee(); return; }
      startChat();
      const left = resumed ? active().find((s) => s.seat === G.resumeTurn) : null;
      setTurn(left || (resumed ? UI.pick(active()) : UI.pick(G.seats)));
      if (G.p.mode === 'quick') G.el.style.setProperty('--turn', `${TURN_SEC}s`);
      const loop = () => { G.turnTimer = setInterval(() => { if (G && !G.ending) rotate(); }, TURN_MS); };
      if (resumed) {
        // 倒计时从快照恢复：先走完这一回合剩下的时间，再每隔一个回合换人
        G.timers.push(setTimeout(() => { if (!G || G.ending) return; rotate(); loop(); }, G.resumeLeft));
        G.p.resume = 0;
        UI.toast('已回到对局');
      } else loop();
    },
    leave: () => stopGame(),
    back() {
      // 返回键先关面板，不触发认输
      const panel = G && G.el.querySelector('.gm-panel');
      if (panel && !panel.hidden) { closePanel(); return false; }
      exitGame();
      return false;
    },
    act: {
      panel: (el) => openPanel(el.dataset.p),
      ptab: (el) => openPanel(el.dataset.p),
      closePanel: () => closePanel(),
      emo: (el) => sendMine('emo', el.dataset.e),
      say: (el) => sendMine('txt', PHRASES[+el.dataset.i][0]),
      seat: (el) => {
        const x = G && G.seats.find((q) => q.seat === +el.dataset.seat);
        if (!x || x.me || G.ending) return;
        Battle.showOpp(x.uid, { bot: x.bot, live: true, source: G.id, name: x.name, avatar: x.avatar, onChange: () => { if (G) G.seats.forEach(refreshSeat); } });
      },
      menu: () => document.querySelector('.page[data-page="lgame"] .lgm-menu').classList.toggle('is-open'),
      msnd: (el) => {
        Store.s.settings.sound = !Store.s.settings.sound;
        Store.save();
        el.innerHTML = `${UI.ic(Store.s.settings.sound ? 'volume' : 'mute', 18)}<span>音效</span>`;
      },
      mrules: () => { document.querySelector('.page[data-page="lgame"] .lgm-menu').classList.remove('is-open'); rules(); },
      mexit: () => { document.querySelector('.page[data-page="lgame"] .lgm-menu').classList.remove('is-open'); exitGame(); },
      prize: () => prizeDialog(),
      unauto: () => { const me = G && G.seats.find((s) => s.me); if (me && me.auto) demoAuto(); },
      dnext: () => G && demoNext(),
      dauto: () => G && G.p.mode === 'quick' && demoAuto(),
      doff: () => G && demoOffline(),
      dquit: () => G && demoQuit(),
      djump: (el) => G && demoJump(+el.dataset.r),
      dleave: () => demoLeave(0),
      dleave3: () => demoLeave(3),
    },
  });
  /* ================= 结算页 ================= */
  const crownSvg = '<svg viewBox="0 0 48 40" width="46" height="38"><path d="M3 11 14 20 24 4l10 16 11-9-4 25H7z" fill="currentColor" stroke="rgba(0,0,0,.18)" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  const medal = (r) => (r <= 2 ? `<span class="lr-medal m${r}">${crownSvg}<b>${r}</b></span>` : `<span class="lr-medal is-n"><b>${r}</b></span>`);
  function headline(p) {
    const st = stOf(p);
    const dbl = p.doubled ? '<br><span class="lr-dbl">⚡ 奖池翻倍已生效</span>' : ''; // 赢了才有
    if (p.quit) return { cls: 'is-quit', title: '已退出', sub: '中途退出：不发奖励，底注不退' };
    if (p.myRank === 1) return { cls: 'is-win', title: '胜利', sub: `第 1 名 · 赢得 ${UI.fmt(p.gain)} 金币${dbl}` };
    if (p.myRank === 2 && p.n === 4) return { cls: 'is-win', title: '胜利', sub: `第 2 名 · 返还入场费 ${UI.fmt(p.gain)} 金币` };
    return { cls: 'is-lose', title: '失败', sub: `${rankName(p.myRank)} · 本局没有奖励（底注 ${UI.fmt(st.bet)}）` };
  }
  /** 每个真人对手行右侧的好友按钮；机器人和自己没有 */
  function frBtn(s) {
    if (s.me || s.bot) return '';
    const st = Battle.friendState(s.uid);
    const lab = Battle.friendLabel(st);
    return st === 'none' || st === 'incoming'
      ? `<button class="lr-fr${st === 'incoming' ? ' is-agree' : ''}" data-act="addf" data-uid="${esc(s.uid)}">${lab}</button>`
      : `<span class="lr-fr is-done">${lab}</span>`;
  }
  const row = (s, p, st) => {
    const g = s.quit ? 0 : gainOf(st, p.n, s.rank) * (s.me && p.doubled ? 2 : 1);
    const mine = s.me;
    const av = `<span class="lr-av" style="--c:${SEAT[s.seat].c}"><img src="${s.avatar}" alt=""></span>`;
    return `<div class="lr-row ${mine ? 'is-me' : ''} ${s.quit ? 'is-quit' : ''}">
      ${medal(s.rank)}
      <span class="lr-pl">${mine ? av : `<button class="lr-avb" data-act="opp" data-seat="${s.seat}" aria-label="查看${esc(s.name)}的资料">${av}</button>`}<b>${esc(s.name)}${mine ? '（我）' : ''}</b></span>
      <span class="lr-stat"><i>${s.quit ? '中途退出' : `到家 ${s.home}/4`}</i></span>
      <span class="lr-end"><span class="lr-gain">${g ? `${UI.cur('coins', 24)}<em>+${UI.fmt(g)}</em>` : `<span class="lr-none">${s.quit ? '已退出' : '无'}</span>`}</span><span class="lr-frw" data-uid="${esc(s.uid)}">${frBtn(s)}</span></span>
    </div>`;
  };
  const confetti = () => Array.from({ length: 22 }, (_, i) => `<i style="left:${Math.round(Math.random() * 100)}%;background:${['#ffe14d', '#3fd8ff', '#ff5a7a', '#6dff9a', '#fff'][i % 5]};animation-delay:${(Math.random() * 2.4).toFixed(2)}s;animation-duration:${(2.4 + Math.random() * 2).toFixed(2)}s"></i>`).join('');
  /** 再战TA：只有 2 人场、快速开始、对手是真人且没被我拉黑 */
  const rematchOpp = (p) => (p.n === 2 && p.mode === 'quick' ? p.rows.find((s) => !s.me && !s.bot && !Store.isBlocked(s.uid)) : null);
  /** 任务进度：最多 3 条和对局相关、还没领取的任务，可领取的排前面 */
  function taskList() {
    const ids = ['n_first', 'd_win', 'd_play', 'l_mate', 'w_friend', 'd_emoji', 'n_time'];
    const all = Store.tasks();
    const list = ids.map((id) => all.find((t) => t.id === id)).filter((t) => t && t.state !== 'done');
    list.sort((a, b) => (b.state === 'claim') - (a.state === 'claim'));
    return list.slice(0, 3);
  }
  function tasksHtml() {
    const list = taskList();
    if (!list.length) return '';
    return `<div class="lr-tasks-hd"><b>任务进度</b><button class="more" data-go="tasks">全部任务 ${UI.ic('right', 14)}</button></div>
      ${list.map((t) => `<div class="lr-task ${t.state === 'claim' ? 'is-claim' : ''}">
        <div class="lr-task-m"><b>${t.title}</b>${UI.bar(t.cur, t.goal, 'is-thin is-gold')}<span>${t.cur}/${t.goal}${t.unit || ''}<i>${UI.rewardInline(t.reward)}</i></span></div>
        ${t.state === 'claim' ? `<button class="btn btn-orange btn-sm" data-act="claim" data-id="${t.id}">领取</button>` : `<span class="lr-task-n">${t.cur}/${t.goal}</span>`}
      </div>`).join('')}`;
  }
  let unwatchR = null;
  const pageR = () => document.querySelector('.page[data-page="lresult"]');
  App.page('lresult', {
    render(el, p) {
      const st = stOf(p);
      const h = headline(p);
      const room = p.mode === 'room';
      const again = room
        ? '<button class="lr-b is-again" data-act="toRoom">返回房间</button>'
        : `<button class="lr-b is-again" data-act="again">再来一局<span>${UI.cur('coins', 16)}${UI.fmt(st.bet)}</span></button>`;
      el.innerHTML = `
        <div class="lr-bg ${h.cls}"><img src="${D.game.ludo.icon}" alt=""><i class="lr-dim"></i><i class="lr-glow"></i>${h.cls === 'is-win' ? `<div class="lr-conf">${confetti()}</div>` : ''}</div>
        <header class="rs-top safe-top">
          ${UI.chips(['coins'], { plus: false, cls: 'is-dark' })}
          <span class="rs-game"><img src="${D.game.ludo.icon}" alt="">Ludo · ${p.n}人场 · ${st.name}</span>
        </header>
        <div class="lr-stage" data-scroll="main">
          <div class="lr-pop ${h.cls}">
            <button class="lr-x" data-act="lobby" aria-label="关闭">${UI.ic('x', 20)}</button>
            <img class="lr-crown2" src="${IMG}ui/crown.png" alt="">
            <div class="lr-rib"><b>${h.title}</b></div>
            <div class="lr-panel">
              <p class="lr-sub">${h.sub}</p>
              ${p.rows.map((s) => row(s, p, st)).join('')}
              <p class="lr-note">${room ? `好友房 · 底注 ${UI.fmt(st.bet)} 金币，赢家拿走奖池 ${UI.fmt(st.bet * 2)}。` : `奖池 ${UI.fmt(pool(st, p.n))}（平台抽成 10%）`}</p>
            </div>
            <div class="lr-btns">
              <button class="lr-b is-back" data-act="lobby">返回</button>
              ${again}
            </div>
            <div class="lr-sec">
              ${rematchOpp(p) ? `<button class="lr-pill" data-act="rematch">${UI.ic('swords', 15)} 再战TA</button>` : ''}
              <button class="lr-pill" data-act="share">${UI.ic('share', 15)} 分享</button>
            </div>
            ${p.signFirst && Store.canSign() ? `<div class="lr-sign"><span>${UI.ic('calendar', 18)}<b>今天的签到奖励可以领啦</b></span><button class="btn btn-orange btn-sm" data-go="tasks">去领取</button></div>` : ''}
            ${p.signShort ? '<p class="lr-signshort">这一局时间太短，不计入今天的签到</p>' : ''}
            <div class="lr-tasks">${tasksHtml()}</div>
          </div>
        </div>`;
    },
    async shown(el, p) {
      if (unwatchR) unwatchR();
      // 对方通过申请：按钮变成“已是好友”
      unwatchR = Battle.watchFriend(() => {
        const root = pageR();
        if (!root) return;
        root.querySelectorAll('.lr-frw').forEach((w) => { const s = p.rows.find((x) => x.uid === w.dataset.uid); if (s) w.innerHTML = frBtn(s); });
      });
      if (p.granted) return;
      p.granted = true;
      await UI.sleep(450);
      if (p.gain) {
        const tgt = el.querySelector('.lr-row.is-me .lr-gain');
        await UI.fly('coins', tgt, p.gain);
        UI.release('coins');
      }
    },
    leave() { if (unwatchR) { unwatchR(); unwatchR = null; } },
    act: {
      lobby: () => {
        const p = App.params('lresult');
        if (p && p.mode === 'room' && window.Rooms && Rooms.exitRoom) { Rooms.exitRoom(); return; }
        App.backTo('play');
      },
      toRoom: () => {
        const p = App.params('lresult');
        if (window.Rooms && Rooms.backToRoom) Rooms.backToRoom(p && p.roomId);
        else App.pop();
      },
      again: () => { const p = App.params('lresult'); quick(p.stake, { replace: true, n: p.n }); },
      opp: (el) => {
        const p = App.params('lresult');
        const s = p.rows.find((x) => x.seat === +el.dataset.seat);
        if (!s || s.me) return;
        Battle.showOpp(s.uid, { bot: s.bot, live: false, source: p.id, name: s.name, avatar: s.avatar });
      },
      addf: (el) => {
        const p = App.params('lresult');
        const s = p.rows.find((x) => x.uid === el.dataset.uid);
        if (!s || s.bot) return;
        Battle.addFriend(s.uid, { name: s.name, avatar: s.avatar });
        const w = el.closest('.lr-frw');
        if (w) w.innerHTML = frBtn(s);
      },
      rematch: async (el) => {
        const p = App.params('lresult');
        const o = rematchOpp(p);
        if (!o || el.classList.contains('is-wait')) return;
        const alive = () => App.top() === 'lresult' && App.params('lresult') === p;
        await rematch({
          stakeId: p.stake, opponentUid: o.uid, replace: true, alive,
          onWait: (w) => {
            if (!el.isConnected) return;
            el.classList.toggle('is-wait', w);
            el.disabled = w;
            el.innerHTML = w ? `<i class="rs-spin"></i> 等待${esc(o.name)}…` : `${UI.ic('swords', 15)} 再战TA`;
          },
        });
      },
      share: () => {
        const p = App.params('lresult');
        const g = D.game.ludo;
        const oth = p.rows.find((s) => !s.me);
        const win = !p.quit && p.myRank <= winners(p.n);
        const text = win ? `我刚在${g.name}里赢了${oth ? oth.name : '对手'}！🏆` : `来${g.name}和我再战一局！`;
        UI.share({
          title: win ? '分享胜利' : '分享对局', text, game: g.id,
          preview: `<div class="share-prev"><img src="${g.icon}" alt=""><div><b>${esc(text)}</b><span>${g.name} · Soulgame</span></div></div>`,
        });
      },
      claim: async (el) => {
        const id = el.dataset.id;
        const t = D.tasks.find((x) => x.id === id);
        const before = Store.s.streak.days;
        const r = Store.claim(id);
        if (!r) { UI.toast('领取失败，请重试'); return; }
        el.disabled = true;
        await UI.grant(r, t.title, el);
        const box = document.querySelector('.page[data-page="lresult"] .lr-tasks');
        if (box) { box.innerHTML = tasksHtml(); UI.decorate(box); }
        window.Tasks?.streakToast(before);
      },
    },
  });
})();
