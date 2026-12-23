/**
 * 状态层：全部运行数据存在 localStorage（键 soulgame.v14，和同域名下其他版本的预览分开存），刷新后保留
 * 每次修改后 emit(type, meta)，ui.js 订阅后同步余额、红点
 * Store.reset() 清空数据回到新用户状态（需要重新登录）；Store.reset(seed) 换账号登录时用，新状态里预先写入登录信息
 */
(() => {
  'use strict';

  const KEY = 'soulgame.v14';
  const subs = [];
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const zero = () => ({ games: 0, wins: 0, emojis: 0, invites: 0, seconds: 0, friendGames: 0, mates: 0 });
  const now = () => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  /** 和 Kai 的回合制四子棋初始局面：0 空、1 我（蓝）、2 对方（红）；board[行][列]，第 0 行在最上面 */
  function turnBoard() {
    const b = Array.from({ length: 6 }, () => Array(7).fill(0));
    b[5][1] = 2; b[5][2] = 2; b[5][3] = 1; b[5][4] = 1;
    b[4][2] = 1; b[4][3] = 2;
    return b;
  }

  function fresh() {
    return {
      v: 1,
      day: 1,
      visits: 0,
      welcome: false,
      tips: {},
      lastExit: 0,
      // 默认昵称 happy、默认头像 avatars/happy.jpg（游客和邮箱注册用）；Google / Facebook 登录换成第三方的昵称和头像
      // 我的与设置：新账号的个性签名为空，我的页显示“写一句个性签名吧”
      user: { name: 'SuperGamer', uid: '82640317', bio: '', lv: 3, exp: 320 },
      gems: 0, coins: 0, boost: 0, pass: 0,
      mi: 25,
      vip: false, firstPay: {},
      log: [],
      sign: { count: 0, last: 0 },
      cfg: { signMinSec: 3 }, // 后台配置（风控）：签到要求这一局实际游玩至少几秒（旧存档没有这个字段时按 3 处理）
      cnt: { day: zero(), week: zero(), all: zero(), act: {} }, // act：每个限时任务活动期内的计数
      friendsAdded: 0, framesEquipped: 0,
      claimed: {},
      mystery: { pick: 0, claimed: false, chest: false },
      // chest：有没打开的大宝箱，n 是没打开的个数（又达成一轮时一起发）；opened：第 7 天当天已经打开过
      streak: { days: 0, last: 0, chest: false, n: 0, opened: false },
      ranks: { c4: { tier: 1, pts: 60 } },
      // V7：纯新用户没有对局记录、好友、聊天、好友申请和一起玩过的人；演示老用户用设置里的“填充示例好友”（Store.seedFriends）
      record: { games: 0, wins: 0 },
      gstats: { c4: { g: 0, w: 0 } },
      history: [],
      owned: { frame: [], bubble: ['default'], bg: ['aurora'] },
      equip: { frame: null, bubble: 'default', bg: 'aurora' },
      friends: [],
      requests: [],
      sent: [],
      blocked: [],                      // 黑名单 [{ id, t }]，新拉黑的在前（我的与设置 4.10）
      recent: [],
      chats: { system: clone(D.chats.system) },
      chatOrder: ['system'],
      turn: { with: 'kai', board: turnBoard(), my: true, wins: 0 },
      rooms: clone(D.rooms),
      badges: {},
      settings: { invite: true, friend: true, turn: false, sound: true, lang: '简体中文' },
      doubleNext: false,
      howto: {},
      pinged: false,
      stake: '',                        // 上次选的金币场（新账号没有，快速开始默认新手场）
      voice: { mic: false, spk: true }, // 局内语音：麦克风、扬声器
      mateGames: {},                    // 和每位好友玩过的局数（默契搭档徽章）
      vipDaily: 0,                      // 会员每日福利上次领取的 day
      aid: { day: 0, used: 0 },         // 破产补助：当天已领次数
      protectUsed: { week: 0, n: 0 },   // 段位保护卡：本周已用张数
      callPerm: { mic: false, cam: false }, // 通话授权
      rang: false,                      // 是否已模拟过好友来电
      // V4 登录：auth 当前登录的账号（null 表示没登录）；owner 本机进度属于哪个账号；lastBy 上次用的登录方式；
      // accounts 邮箱注册表 { 邮箱: { h 密码散列, name, at } }（演示数据只在本机，真实产品在服务端）
      auth: null,
      owner: '',
      lastBy: '',
      accounts: {},
      // V7 账号补充：linked 已经关联了 Soulgame 账号的三方账号（一个三方账号只能被绑定一次；初始的 Soul Player 用来演示“已被绑定”）；
      // appleHide 第一次 Apple 授权时选了隐藏邮箱；demoGone 演示邮箱账号已被注销；flash 刷新后提示一次（例如“账号已注销”）
      linked: ['google:soulplayer.mix@gmail.com'],
      appleHide: false,
      demoGone: false,
      flash: '',
      visitors: [
        { id: 'hana', t: '10分钟前' }, { id: 'victor', t: '1小时前' }, { id: 'zoe', t: '3小时前' },
        { id: 'marco', t: '昨天' }, { id: 'ruby', t: '昨天' }, { id: 'noah', t: '2天前' },
      ],
      // 1.1 对局意外退出恢复：live 是进行中的在线对局快照（null = 没有），liveFab 是首页“继续游戏”悬浮按钮的位置 { side: 'l'|'r', y: 距页面顶部的像素，null 用默认 }
      live: null,
      liveFab: { side: 'r', y: null },
    };
  }

  let s = noFreeRooms(load());

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const o = JSON.parse(raw);
        if (o && o.v === 1) return Object.assign(fresh(), o);
      }
    } catch (_) { /* 数据损坏时回到初始状态 */ }
    return fresh();
  }
  /** V7 好友房去掉免费档：入场金币为 0 的房间（包括旧数据里的）改成最低一档 */
  function noFreeRooms(st) {
    (st.rooms || []).forEach((r) => { if (!r.bet) r.bet = D.roomBets[0]; });
    return st;
  }
  let resetting = false;
  function save() {
    // 重置后页面刷新前还会触发 pagehide，这时不能把旧数据写回去
    if (resetting) return;
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (_) { /* 存储不可用时只在内存里运行 */ }
  }
  function emit(type, meta) {
    save();
    subs.forEach((fn) => {
      try { fn(type, meta || {}); } catch (e) { console.error(e); }
    });
  }

  /* ---------- 钱包 ---------- */
  function add(cur, n, note) {
    if (!n) return;
    s[cur] = Math.max(0, (s[cur] || 0) + n);
    s.log.unshift({ t: Date.now(), cur, n, note });
    if (s.log.length > 200) s.log.length = 200;
    emit('wallet', { cur, n });
  }
  function spend(cur, n, note) {
    if ((s[cur] || 0) < n) return false;
    add(cur, -n, note);
    return true;
  }
  function pay(usd) {
    if (s.mi < usd) return false;
    s.mi = Math.round((s.mi - usd) * 100) / 100;
    emit('pay');
    return true;
  }

  /* ---------- 等级 ---------- */
  const need = (lv) => 200 + 100 * lv;
  function addExp(n, note) {
    const ups = [];
    s.user.exp += n;
    while (s.user.exp >= need(s.user.lv)) {
      s.user.exp -= need(s.user.lv);
      s.user.lv += 1;
      ups.push(s.user.lv);
    }
    s.log.unshift({ t: Date.now(), cur: 'exp', n, note });
    emit('exp', { ups });
    return ups;
  }

  /* ---------- 段位 ---------- */
  const rank = (g) => s.ranks[g] || { tier: 0, pts: 0 };
  const score = (g) => rank(g).tier * 100 + rank(g).pts;
  function addRank(g, d) {
    const before = { ...rank(g) };
    const total = Math.max(0, Math.min(499, before.tier * 100 + before.pts + d));
    const after = { tier: Math.min(4, Math.floor(total / 100)), pts: 0 };
    after.pts = total - after.tier * 100;
    s.ranks[g] = after;
    checkBadges();
    emit('rank', { g, before, after });
    return { before, after, up: after.tier > before.tier, down: after.tier < before.tier };
  }

  /* ---------- 演示日历 ---------- */
  /** 当前演示日期 yyyy-mm-dd：第 1 天是 D.DAY1，之后每“跳到下一天”加一天 */
  function today() {
    const d = new Date(`${D.DAY1}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + s.day - 1);
    return d.toISOString().slice(0, 10);
  }
  /** 限时任务是否在活动期内（其他任务一直有效） */
  const active = (t) => !t.start || (t.start <= today() && today() <= t.end);

  /* ---------- 计数（驱动任务进度） ---------- */
  function count(metric, n = 1, val) {
    ['day', 'week', 'all'].forEach((k) => {
      const c = s.cnt[k];
      if (Array.isArray(c[metric])) { if (!c[metric].includes(val)) c[metric].push(val); } else c[metric] = (c[metric] || 0) + n;
    });
    // 限时任务只算活动期内的行为：每个活动单独计数
    D.tasks.filter((t) => t.group === 'limited' && t.metric === metric && active(t)).forEach((t) => {
      s.cnt.act = s.cnt.act || {};
      s.cnt.act[t.id] = (s.cnt.act[t.id] || 0) + n;
    });
    checkBadges();
    emit('count', { metric });
  }

  /* ---------- 任务 ---------- */
  // 1.1：每周任务周一 00:00 刷新，按演示日历的真实星期算（第 1 天 2026-11-18 是周三）
  const dayNum = () => Math.floor(Date.parse(today()) / 86400000);
  const week = () => Math.floor((dayNum() + 3) / 7); // 1970-01-01 是周四，+3 后以周一为一周的开始
  function metricVal(t) {
    if (t.group === 'limited') return (s.cnt.act || {})[t.id] || 0;
    const c = t.group === 'weekly' ? s.cnt.week : (t.group === 'daily' || t.group === 'mystery') ? s.cnt.day : s.cnt.all;
    switch (t.metric) {
      case 'minutes': return Math.floor(c.seconds / 60);
      case 'friendsAdded': return s.friendsAdded;
      case 'framesEquipped': return s.framesEquipped;
      case 'notify': return s.settings.turn ? 1 : 0;
      default: return c[t.metric] || 0;
    }
  }
  function isClaimed(t) {
    const v = s.claimed[t.id];
    if (t.group === 'daily') return v === s.day;
    if (t.group === 'weekly') return v === week();
    return !!v;
  }
  function task(t) {
    const cur = Math.min(t.goal, metricVal(t));
    const claimed = isClaimed(t);
    return { ...t, cur, claimed, state: claimed ? 'done' : cur >= t.goal ? 'claim' : 'go' };
  }
  // 不在活动期内的限时任务不显示、不能领
  const tasks = (group) => D.tasks.filter((t) => (!group || t.group === group) && active(t)).map(task);
  function claim(id) {
    const def = D.tasks.find((x) => x.id === id);
    if (!active(def)) return null;
    const t = task(def);
    if (t.state !== 'claim') return null;
    s.claimed[id] = t.group === 'daily' ? s.day : t.group === 'weekly' ? week() : true;
    const dailyAll = D.tasks.filter((x) => x.group === 'daily').every(isClaimed);
    if (dailyAll && s.streak.last !== s.day) {
      s.streak.days = Math.min(7, s.streak.days + 1);
      s.streak.last = s.day;
      if (s.streak.days >= 7) {
        // 上一轮的大宝箱还没打开时一起保留，打开时一起发
        s.streak.n = (s.streak.chest ? s.streak.n || 1 : 0) + 1;
        s.streak.chest = true;
      }
    }
    checkBadges();
    emit('task', { id });
    return t.reward;
  }
  function mystery() {
    const m = s.mystery;
    if (!m.pick) return { revealed: false, chest: m.chest };
    const def = D.mystery[m.pick - 1];
    const t = { id: 'mystery', group: 'mystery', ...def };
    const cur = Math.min(def.goal, metricVal(t));
    return { ...t, revealed: true, cur, claimed: m.claimed, chest: m.chest, state: m.claimed ? 'done' : cur >= def.goal ? 'claim' : 'go' };
  }
  function revealMystery() {
    const ready = D.mystery.findIndex((d) => metricVal({ group: 'mystery', ...d }) >= d.goal);
    s.mystery.pick = (ready >= 0 ? ready : Math.floor(Math.random() * D.mystery.length)) + 1;
    emit('task');
    return mystery();
  }
  /** 领取神秘任务：一次完成标记领取、随机开箱和加金币，之后的宝箱弹窗只是展示 */
  function claimMystery() {
    if (mystery().state !== 'claim') return null;
    const r = { coins: 600 + 100 * Math.floor(Math.random() * 4) };
    s.mystery.claimed = true;
    s.mystery.chest = true;
    s.mystery.reward = r;
    add('coins', r.coins, '神秘宝箱');
    emit('task');
    return r;
  }
  /** 打开大宝箱：没打开的几个一起发；只有第 7 天当天打开才算“已打开”，第二天开始新一轮 */
  function openStreakChest() {
    const n = s.streak.chest ? s.streak.n || 1 : 0;
    const r = { coins: 4000 * Math.max(1, n) };
    s.streak.chest = false;
    s.streak.n = 0;
    s.streak.opened = s.streak.days >= 7;
    add('coins', r.coins, '连续7天宝箱'); // 打开时就到账，弹窗只是展示
    emit('task');
    return r;
  }
  function claimable() {
    let n = tasks().filter((t) => t.state === 'claim').length;
    if (mystery().state === 'claim') n += 1;
    if (s.streak.chest) n += 1;
    return n;
  }

  /* ---------- 签到 ---------- */
  // 1.1：玩一局游戏才算签到。signPlayedDay = 最近一次有效对局所在的 day（跨天自然失效）
  const signPlayed = () => { signSync(); return s.signPlayedDay === s.day; };
  const canSign = () => signPlayed() && s.sign.last !== s.day && s.sign.count < 7;
  /**
   * 1.2 连续签到：每天结束时判定（nextDay 和 s.day 变化都会走 signSync，补齐 signSeen → day 之间的每一天）
   * 字段：s.sign.count 已连续签到天数（含“达成但没领”的天）、s.sign.last 最近领取日、s.sign.got[i] 实际到账奖励、
   *       s.sign.miss[i] 第 i+1 天达成了但没领（奖励作废，格子显示“已签到 / 未领取”）、
   *       s.signPlayedDay 最近一次“打完一局”（达成）的 day、s.signLog[day] = { played, claimed } 已结算日的记录、
   *       s.signSeen 已结算到哪一天（下一个要判定的 day）、s.signBroke 刚断签标记（进任务中心弹一次提示后清掉）
   */
  function signSync() {
    if (!s.signLog) s.signLog = {};
    if (!s.sign.miss) s.sign.miss = [];
    if (!s.signSeen || s.signSeen > s.day) s.signSeen = s.day;
    while (s.signSeen < s.day) {
      const d = s.signSeen;
      const played = s.signPlayedDay === d;
      const claimed = s.sign.last === d;
      s.signLog[d] = { played, claimed };
      delete s.signLog[d - 30];
      if (played) {
        // 达成没领：奖励作废，这一天算已签到，连续不断
        if (!claimed && s.sign.count < 7) { s.sign.miss[s.sign.count] = true; s.sign.count += 1; }
        // 7 天一轮满了：第 8 天重新从第 1 天开始
        if (s.sign.count >= 7) s.sign = { count: 0, last: s.sign.last, got: [], miss: [] };
      } else if (s.sign.count > 0) {
        // 前一天一局都没打完：断签，已签天数清零（没有补签）；已领到的奖励不收回
        s.sign = { count: 0, last: s.sign.last, got: [], miss: [] };
        s.signBroke = true;
      }
      s.signSeen += 1;
    }
  }
  function signReward(i) {
    const r = { ...D.signin[i] };
    if (r.frame && s.owned.frame.includes(r.frame)) { delete r.frame; r.coins = (r.coins || 0) + 300; }
    return r; // 1.1：签到奖励只有一档，没有会员加倍
  }
  /** 签到格子上显示的奖励：已领的天显示当时实际到账的，没领的天按现在的会员身份和头像框算 */
  const signShown = (i) => (i < s.sign.count && s.sign.got && s.sign.got[i]) || signReward(i);
  function sign() {
    if (!canSign()) return null;
    if (s.sign.miss) s.sign.miss[s.sign.count] = false;
    const r = signReward(s.sign.count);
    // 记下实际到账的奖励：已领的格子显示这个数，不再按现在的会员身份重新算
    s.sign.got = s.sign.got || [];
    s.sign.got[s.sign.count] = r;
    s.sign.count += 1;
    s.sign.last = s.day;
    emit('sign');
    return r;
  }

  /* ---------- 装扮与道具 ---------- */
  const catalog = (kind) => (kind === 'frame' ? D.frames : kind === 'bubble' ? D.bubbles : D.bgs);
  const owns = (kind, id) => s.owned[kind].includes(id);
  function own(kind, id) {
    if (owns(kind, id)) return;
    s.owned[kind].push(id);
    checkBadges();
    emit('own', { kind, id });
  }
  function buy(kind, id) {
    const it = catalog(kind)[id];
    if (owns(kind, id)) return 'owned';
    if (s.coins < it.price) return 'poor';
    s.owned[kind].push(id);
    add('coins', -it.price, `购买${it.name}`);
    checkBadges();
    return 'ok';
  }
  /** 会员框要求的会员档位：会员金框 1、超级会员框 2，其他装扮 0。会员到期后会员框留在背包里，但不能用 */
  const needTier = (kind, id) => (kind === 'frame' && D.frames[id] ? +(D.frames[id].vip || 0) : 0);
  const canUse = (kind, id) => !id || needTier(kind, id) <= vipTier();
  /** 背包件数：不算默认装扮（经典气泡、极光背景），也不算会员到期后不能用的会员框 */
  const DEFAULT_ITEMS = { frame: [], bubble: ['default'], bg: ['aurora'] };
  const ownedCount = () => ['frame', 'bubble', 'bg'].reduce((n, k) => n + s.owned[k].filter((id) => !DEFAULT_ITEMS[k].includes(id) && canUse(k, id)).length, 0);
  function equip(kind, id) {
    if (!canUse(kind, id)) return false;
    s.equip[kind] = id;
    if (kind === 'frame' && id) s.framesEquipped += 1;
    emit('equip', { kind, id });
    return true;
  }
  function buyItem(id) {
    const it = D.items.find((x) => x.id === id);
    if (s.coins < it.price) return 'poor';
    add('coins', -it.price, `购买${it.name}`);
    Object.entries(it.give).forEach(([k, n]) => add(k, n, it.name));
    return 'ok';
  }

  /* ---------- 好友 ---------- */
  const isFriend = (id) => s.friends.includes(id);
  function addFriend(id) {
    if (isFriend(id)) return;
    s.friends.unshift(id);
    // 1.1：同一个人删了再加，任务只算一次
    s.friendedEver = s.friendedEver || [];
    const firstTime = !s.friendedEver.includes(id);
    if (firstTime) { s.friendedEver.push(id); s.friendsAdded += 1; }
    s.requests = s.requests.filter((x) => x !== id);
    s.sent = s.sent.filter((x) => x !== id);
    // 一起对局过的人加成好友：计入限时任务
    if (firstTime && s.recent.includes(id)) count('mates');
    checkBadges();
    emit('friend', { id });
  }
  function request(id) {
    if (!s.sent.includes(id)) s.sent.push(id);
    emit('friend', { id });
  }
  function decline(id) {
    s.requests = s.requests.filter((x) => x !== id);
    emit('friend', { id });
  }
  function unfriend(id) {
    s.friends = s.friends.filter((x) => x !== id);
    emit('friend', { id });
  }
  /* ---------- 黑名单（我的与设置 4.10）：拉黑同时解除好友、清掉双方的申请；最多 500 人 ---------- */
  const BLOCK_MAX = 500;
  const isBlocked = (id) => (s.blocked || []).some((b) => b.id === id);
  function block(id) {
    if (!s.blocked) s.blocked = [];
    if (isBlocked(id)) return 'already';
    if (s.blocked.length >= BLOCK_MAX) return 'full';
    s.blocked.unshift({ id, t: Date.now() });
    s.friends = s.friends.filter((x) => x !== id);
    s.requests = s.requests.filter((x) => x !== id);
    s.sent = s.sent.filter((x) => x !== id);
    emit('friend', { id });
    return 'ok';
  }
  function unblock(id) {
    s.blocked = (s.blocked || []).filter((b) => b.id !== id);
    emit('friend', { id });
  }
  function addRecent(id) {
    s.recent = [id, ...s.recent.filter((x) => x !== id)].slice(0, 8);
    save();
  }

  /* ---------- 聊天 ---------- */
  function dm(uid) {
    if (!s.chats[uid]) {
      s.chats[uid] = { type: 'dm', with: uid, unread: 0, msgs: [] };
      s.chatOrder.unshift(uid);
      save();
    }
    return s.chats[uid];
  }
  function post(cid, msg, opt = {}) {
    const c = s.chats[cid];
    if (!c) return;
    c.msgs.push({ t: now(), ...msg });
    if (msg.from !== 'me' && !opt.read) c.unread = (c.unread || 0) + 1;
    s.chatOrder = [cid, ...s.chatOrder.filter((x) => x !== cid)];
    emit('chat', { cid, msg });
  }
  function read(cid) {
    const c = s.chats[cid];
    if (c && c.unread) { c.unread = 0; emit('chat', { cid }); }
  }
  const unread = () => Object.values(s.chats).reduce((a, c) => a + (c.unread || 0), 0);
  function newGroup(members) {
    const id = 'g' + Date.now().toString(36);
    const names = [s.user.name, ...members.map((m) => D.people[m].name)];
    s.chats[id] = {
      type: 'group', name: names.slice(0, 3).join('、') + (names.length > 3 ? '…' : ''), members, unread: 0,
      msgs: [{ from: 'system', text: `你创建了群聊，成员有${members.map((m) => D.people[m].name).join('、')}`, t: now() }],
    };
    s.chatOrder.unshift(id);
    emit('chat', { cid: id });
    return id;
  }

  /* ---------- 房间 ---------- */
  function room(id) {
    let r = s.rooms.find((x) => x.id === id);
    if (!r && D.inviteRooms[id]) {
      r = clone(D.inviteRooms[id]);
      s.rooms.push(r);
      save();
    }
    return r;
  }
  function createRoom(o) {
    const r = { id: 'my' + Date.now().toString(36), game: D.GAME, max: 2, seats: ['me'], host: 'me', lang: '中文', mine: true, ...o };
    s.rooms.unshift(r);
    checkBadges();
    emit('room', { id: r.id });
    return r;
  }
  function sit(id, uid) {
    const r = room(id);
    if (r && !r.seats.includes(uid) && r.seats.length < r.max) { r.seats.push(uid); emit('room', { id }); }
  }
  /** 离开房间：自己建的房间解散；别人的房间恢复成初始座位，避免模拟加入的人越积越多 */
  function leaveRoom(id) {
    const i = s.rooms.findIndex((x) => x.id === id);
    if (i < 0) return;
    const r = s.rooms[i];
    if (r.mine) s.rooms.splice(i, 1);
    else {
      const orig = D.rooms.find((x) => x.id === id) || D.inviteRooms[id];
      r.seats = orig ? [...orig.seats] : r.seats.filter((u) => u !== 'me');
    }
    emit('room', { id });
  }

  /* ---------- 对局记录 ---------- */
  let gameCounted = false; // countGame 已经算过好友对局，addMatch 不再重复算
  function addMatch(m) {
    // ts：结束时间，战绩页按它显示“今天 / 昨天 / 几月几日”；最多保留最近 50 局
    s.history.unshift({ t: now(), ts: Date.now(), ...m });
    if (s.history.length > 50) s.history.length = 50;
    if (!m.practice) {
      s.record.games += 1;
      if (m.win) s.record.wins += 1;
      const gs = (s.gstats[m.game] = s.gstats[m.game] || { g: 0, w: 0 });
      gs.g += 1;
      if (m.win) gs.w += 1;
      // 和好友对局：计入每周任务和默契搭档徽章
      if (isFriend(m.vs) && !gameCounted) {
        s.mateGames[m.vs] = (s.mateGames[m.vs] || 0) + 1;
        count('friendGames');
      }
    }
    gameCounted = false;
    emit('match');
  }

  /* ---------- 徽章（V7 首发版不展示：没有徽章页和解锁提示，这里只记录解锁时间，以后开放时直接可用） ---------- */
  function checkBadges() {
    const cond = {
      first_win: s.cnt.all.wins >= 1,
      social: s.friends.length >= 10,
      host: s.rooms.some((r) => r.mine),
      collector: s.owned.frame.length + s.owned.bubble.length + s.owned.bg.length - 2 >= 3,
      explorer: Object.values(s.mateGames).some((n) => n >= 10),
      gold: Object.values(s.ranks).some((r) => r.tier >= 2),
      streak: s.streak.days >= 7,
    };
    const got = [];
    Object.entries(cond).forEach(([id, ok]) => {
      if (ok && !s.badges[id]) { s.badges[id] = Date.now(); got.push(id); }
    });
    if (got.length) subs.forEach((fn) => fn('badge', { got }));
    return got;
  }
  function badge(id) {
    if (s.badges[id]) return;
    s.badges[id] = Date.now();
    emit('badge', { got: [id] });
  }

  /* ---------- 模拟下一天 ---------- */
  function nextDay() {
    signSync(); // 先把今天结算完整（以防 s.day 被外部改过）
    const st = s.streak;
    // 连续 7 天：第 7 天达成后的第二天开始新一轮（没打开的大宝箱继续保留）；今天没达成就清零
    if (st.days >= 7) { st.days = 0; st.opened = false; } else if (st.last !== s.day) st.days = 0;
    const wk = week();
    s.day += 1;
    signSync(); // 连续签到：判定刚过去的这一天（没打完一局断签；达成没领作废但连续；7 天满一轮重来）
    s.cnt.day = zero();
    if (week() !== wk) s.cnt.week = zero(); // 跨过周一 00:00
    s.mystery = { pick: 0, claimed: false, chest: false };
    emit('day');
  }

  /* ---------- 会员：s.vip 为档位 0 / 1 / 2（兼容旧数据的 true = 1） ---------- */
  const vipTier = () => (s.vip === true ? 1 : Math.max(0, Math.min(2, +s.vip || 0)));
  const perk = (key) => D.vip.tiers[vipTier()][key];
  function setVip(tier) {
    s.vip = tier;
    const f = D.vip.tiers[tier].frame;
    if (f && !s.owned.frame.includes(f)) s.owned.frame.push(f);
    if (tier === 2 && !s.owned.frame.includes('vip')) s.owned.frame.push('vip');
    // 会员到期或降档：超出档位的会员框不能再用，正在用的卸下（我的与设置 4.8）
    if (s.equip.frame && !canUse('frame', s.equip.frame)) s.equip.frame = null;
    emit('vip', { tier });
  }
  /** 会员每日福利：返回奖励对象，已领或非会员返回 null */
  const canVipDaily = () => vipTier() > 0 && s.vipDaily !== s.day;
  function vipDaily() {
    if (!canVipDaily()) return null;
    s.vipDaily = s.day;
    save();
    return { coins: perk('dailyCoins') };
  }
  /** 破产补助：每次补 AID 金币 */
  const AID = 500;
  const aidLeft = () => Math.max(0, perk('aid') - (s.aid.day === s.day ? s.aid.used : 0));
  function useAid() {
    if (!aidLeft()) return 0;
    if (s.aid.day !== s.day) s.aid = { day: s.day, used: 0 };
    s.aid.used += 1;
    save();
    return AID;
  }
  /** 段位保护卡：每周按档位发放 */
  const protectLeft = () => Math.max(0, perk('protect') - (s.protectUsed.week === week() ? s.protectUsed.n : 0));
  function useProtect() {
    if (!protectLeft()) return false;
    if (s.protectUsed.week !== week()) s.protectUsed = { week: week(), n: 0 };
    s.protectUsed.n += 1;
    save();
    return true;
  }

  function dots() {
    signSync();
    // welfare：顶栏签到按钮的角标 = 今天可签到（1）+ 可领取的任务数
    return { vip: canVipDaily(), sign: canSign(), tasks: claimable(), welfare: (canSign() ? 1 : 0) + claimable(), chat: unread(), requests: s.requests.length };
  }

  /**
   * 回到新用户状态并刷新页面
   * seed 可选：新状态里预先写入的字段（换账号登录时带上登录信息和邮箱注册表），user 按字段合并
   */
  /** 演示：变成有好友的老用户（10位好友、2条好友申请、聊天记录、最近一起玩），已有的好友和聊天保留 */
  const DEMO_FRIENDS = ['lily', 'kai', 'mia', 'alex', 'daniel', 'lucas', 'sofia', 'emma', 'aisha', 'ryan'];
  function seedFriends() {
    s.friends = [...new Set([...s.friends, ...DEMO_FRIENDS])].filter((u) => !isBlocked(u));
    s.requests = [...new Set([...s.requests, 'noah', 'grace'])].filter((u) => !s.friends.includes(u) && !isBlocked(u));
    s.recent = [...new Set([...s.recent, 'victor', 'marco', 'hana'])].slice(0, 8);
    const demo = clone(D.chats);
    Object.keys(demo).forEach((id) => { if (!s.chats[id]) s.chats[id] = demo[id]; });
    s.chatOrder = [...new Set([...s.chatOrder, ...D.chatOrder])];
    emit('friend', {});
  }

  function reset(seed) {
    resetting = true;
    try {
      if (seed) {
        const base = fresh();
        localStorage.setItem(KEY, JSON.stringify({ ...base, ...seed, user: { ...base.user, ...(seed.user || {}) } }));
      } else localStorage.removeItem(KEY);
      sessionStorage.clear();
    } catch (_) { /* 忽略 */ }
    location.hash = '#play';
    location.reload();
  }

  /* ---------- 1.1 任务计数接口（F）：其他页面只调这些，口径见需求文档 4.18“进度计数口径” ---------- */
  /**
   * 一局有效对局出结果（快速开始含机器人局、好友房；本地对战不要调）：
   * o = { win:是否赢（平局 false）, seconds:局时长秒, friend:对手里有好友（真人且是好友）, taken:自己落子数, otherTaken:对手落子数 }
   * 局数、赢的局数、时长（单局最多 30 分钟）、和好友的对局都在这里一次算好；之后再调 addMatch 不会重复算好友局。
   * 防刷门槛：taken 和 otherTaken 都给了且任一方少于 3 次时不计入（建议值）。
   */
  const signMinSec = () => { const v = s.cfg && Number(s.cfg.signMinSec); return Number.isFinite(v) && v >= 0 ? v : 3; };
  function countGame(o = {}) {
    // 签到：只要出了结算（赢、输、认输、托管、超时判负）就算今天打完一局，不受下面“双方至少 3 次有效操作”的门槛限制
    signSync();
    // 风控：这一局实际游玩时长（不含匹配等待）要满 cfg.signMinSec 秒才算；不够只是不计签到，金币和任务照常
    if (s.signPlayedDay !== s.day && Math.round(o.seconds || 0) >= signMinSec()) s.signPlayedDay = s.day; // 当天第一次满时长的一局：达成，解锁今天的签到
    // 任务计数仍受防刷门槛限制
    if (o.taken != null && o.otherTaken != null && (o.taken < 3 || o.otherTaken < 3)) { save(); return false; }
    count('games');
    if (o.win) count('wins');
    count('seconds', Math.max(0, Math.min(1800, Math.round(o.seconds || 0))));
    if (o.friend) count('friendGames');
    gameCounted = true;
    return true;
  }
  /** 对局中发出 1 个表情或快捷语（发送成功才调；本地对战没有） */
  const countEmoji = () => count('emojis');
  /** 给好友发出 1 次房间邀请（发出就算；同一个房间同一个人只算一次） */
  function countInvite(roomId, uid) {
    s.inviteSeen = s.inviteSeen || {};
    const k = `${roomId}:${uid}`;
    if (s.inviteSeen[k]) return false;
    s.inviteSeen[k] = 1;
    count('invites');
    return true;
  }
  /**
   * 结算页“任务进度”：从 [完成第一局对战、赢1局、玩3局、加1位一起对局过的玩家为好友、和好友玩3局、对局中发3个表情、游玩3分钟]
   * 里去掉已领取的，可领取的排前面，取前 3 个；opt.bot 为 true（对手全是机器人）时“加一起对局过的玩家”排在可领取任务之后
   */
  function settleTasks(opt = {}) {
    const order = ['n_first', 'd_win', 'd_play', 'l_mate', 'w_friend', 'd_emoji', 'n_time'];
    const all = tasks();
    const list = order.map((id) => all.find((t) => t.id === id)).filter((t) => t && t.state !== 'done');
    const rank = (t) => (t.state === 'claim' ? 0 : opt.bot && t.id === 'l_mate' ? 2 : 1);
    return list.map((t, i) => ({ t, i })).sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i).map((x) => x.t).slice(0, 3);
  }
  /* ---------- 1.1 对局意外退出恢复：快照读写（字段见 ludo.js 的 snapLive） ---------- */
  function setLive(o) { s.live = o; save(); }
  function clearLive() { if (s.live) { s.live = null; save(); } }
  function setLiveFab(side, y) { s.liveFab = { side: side === 'l' ? 'l' : 'r', y }; save(); }
  /** 买装扮、装备头像框：Store.buy / Store.equip 已经自己计数，不用另外调 */
  window.Store = {
    get s() { return s; },
    save, emit, on: (fn) => subs.push(fn), reset, now,
    add, spend, pay,
    need, addExp,
    rank, score, addRank,
    count,
    tasks, task, claim, claimable, mystery, revealMystery, claimMystery, openStreakChest, metricVal, today,
    canSign, signPlayed, sign, signReward, signShown, signSync,
    catalog, owns, own, buy, equip, buyItem, canUse, ownedCount,
    isFriend, addFriend, request, decline, unfriend, addRecent, isBlocked, block, unblock,
    dm, post, read, unread, newGroup,
    room, createRoom, sit, leaveRoom,
    addMatch, checkBadges, badge,
    nextDay, dots, seedFriends,
    countGame, signMinSec, countEmoji, countInvite, settleTasks,
    setLive, clearLive, setLiveFab,
    vipTier, perk, setVip, canVipDaily, vipDaily, AID, aidLeft, useAid, protectLeft, useProtect,
  };
})();
