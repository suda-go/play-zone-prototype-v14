/**
 * 1.1 账号体系（需求文档 4.2 启动与登录、4.3 游客绑定退出换账号、4.4 注销账号）
 *
 * 页面  login   登录页：开始游戏（游客）、Apple（仅 iOS）、Google、Facebook、邮箱；上次使用角标；风控场景入口
 *       email   邮箱页：登录 / 注册 / 找回密码（params.mode = 'login' | 'register' | 'forgot'）；params.bind = 1 是游客绑定邮箱
 *       delete  注销须知页（入口 App.go('delete')，设置页里放入口）
 *
 * window.Auth（给我的页、设置页用，调用前用 if (window.Auth && Auth.bind) 保护）
 *   ok()                是否已登录（游客也算）
 *   isGuest()           当前是不是游客
 *   by()                登录方式 'guest' | 'google' | 'facebook' | 'apple' | 'email'，未登录返回 ''
 *   label()             设置页“当前账号”文案，例如“Google · xingxing.soul@gmail.com”“游客 · 未绑定”
 *   bind()              游客打开“绑定账号”弹层（Google / Facebook / Apple / 邮箱），进度保留；非游客不做任何事
 *   logout()            退出登录：正式账号和游客是不同的确认弹窗，游客退出会清空本机数据；返回 Promise<boolean>（是否真的退出）
 *   switchAccount()     换账号登录：等同退出登录，回到登录页后选别的账号；返回 Promise<boolean>
 *   remove()            打开注销须知页，等同 App.go('delete')
 *   platform() / isIOS() / setPlatform(p)   演示平台：默认 both（显示 Apple 登录，也有退出挽留）；?platform=android 隐藏 Apple；?platform=ios 关闭退出挽留
 *   onEnter(fn)         进入 app 后执行：启动时已登录就马上执行，否则等登录完成
 *   ICON                { google, facebook, apple } 三个品牌图标 svg
 *
 * 数据在 Store.s：auth 当前账号 { by, id, email, name, at }；owner 本机进度属于哪个账号；lastBy 上次的登录方式；
 *   accounts 邮箱注册表 { 邮箱: { h, name, at } }；linked 已关联 Soulgame 账号的三方账号
 * 另存 localStorage 'soulgame.v14.snaps'：各账号退出时的进度快照 { 账号id: 进度 }，换账号登录时取回（数据跟着账号走）
 * 演示说明：三方授权页是模拟的，不接真实 SDK；邮箱密码只存散列；验证码用一条“新邮件”通知送达
 */
(() => {
  'use strict';

  const IMG = D.IMG;
  const STELLA = `${IMG}avatars/stella.jpg`;
  // 默认头像和昵称：游客、邮箱注册的新账号用（Google / Facebook 用第三方的）
  const DEFAULT_AV = `${IMG}avatars/happy.jpg`;
  const DEFAULT_NAME = 'SuperGamer';
  const DEMO = { email: 'demo@soulgame.com', pwd: 'soul2026', name: '星星' }; // 预置的演示邮箱账号
  const CODE_TTL = 10 * 60 * 1000; // 验证码 10 分钟有效
  const RESEND = 60;               // 重新获取验证码的间隔（秒）
  const EMAIL_RE = /^[^\s@<>"'()]+@[^\s@<>"'()]+\.[a-z]{2,}$/i;

  /* 演示平台：默认两端都演示；地址栏 ?platform=android 隐藏 Apple，?platform=ios 关闭退出挽留。setPlatform 只在本次运行里生效 */
  let platOverride = '';
  function platform() {
    if (platOverride) return platOverride;
    try {
      const q = new URLSearchParams(location.search).get('platform');
      if (q === 'ios' || q === 'android') return q;
    } catch (_) { /* 忽略 */ }
    return 'both'; // 不指定：两端的功能都演示（有 Apple 登录，也有退出挽留）
  }
  const isIOS = () => platform() === 'ios';
  const showApple = () => platform() !== 'android'; // Apple 登录只在 iOS 出现；原型默认也显示，方便演示
  const isAndroid = () => platform() !== 'ios'; // 退出挽留只在 Android 出现；原型默认也有
  const setPlatform = (p) => { if (p === 'ios' || p === 'android') platOverride = p; };
  const offline = () => navigator.onLine === false;
  const NET = '网络不太好，请稍后再试';

  /* 第三方账号（模拟授权页里显示的账号） */
  // Google 账号选择里列出手机上的两个 Google 账号；第二个一开始就已经关联了别的 Soulgame 账号，用来演示“已被绑定”
  const GOOGLE = [
    { name: '星星', email: 'xingxing.soul@gmail.com', avatar: STELLA },
    { name: 'Soul Player', email: 'soulplayer.mix@gmail.com', avatar: null, letter: 'S' },
  ];
  const PROVIDER = {
    facebook: { name: '星星', fbid: '100078224031', avatar: STELLA },
    // Apple 不提供头像；用户选“隐藏邮件地址”时给的是转发地址
    apple: { name: '星星', email: 'xingxing.soul@icloud.com', relay: 'k7x2p9qm4d@privaterelay.appleid.com', sub: '001234.5f8e2c' },
  };
  const BY_NAME = { google: 'Google', facebook: 'Facebook', apple: 'Apple', email: '邮箱', guest: '游客' };

  const ICON = {
    google: `<svg class="lg-logo" width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3c-1.6 4.7-6.1 8-11.3 8-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/>
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2A11.9 11.9 0 0 1 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
      <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3a12 12 0 0 1-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/>
    </svg>`,
    facebook: `<svg class="lg-logo" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9.1 23.7v-8H6.6V12h2.5v-1.6c0-4.1 1.8-6 5.9-6 .8 0 2.1.2 2.6.3v3.3h-1.4c-1.5 0-2 .6-2 2V12h3.3l-.6 3.7h-2.7v8.2C19.4 23.2 24 18.2 24 12c0-6.6-5.4-12-12-12S0 5.4 0 12c0 5.6 3.9 10.4 9.1 11.7z"/></svg>`,
    apple: `<svg class="lg-logo" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.37 12.62c-.02-2.33 1.9-3.45 1.99-3.5-1.08-1.58-2.77-1.8-3.37-1.82-1.43-.15-2.8.84-3.53.84-.73 0-1.85-.82-3.04-.8-1.56.02-3.01.91-3.81 2.31-1.63 2.83-.42 7.01 1.17 9.3.78 1.12 1.7 2.38 2.91 2.34 1.17-.05 1.61-.76 3.02-.76 1.41 0 1.81.76 3.04.73 1.26-.02 2.05-1.14 2.82-2.27.89-1.3 1.25-2.56 1.27-2.62-.03-.01-2.44-.94-2.47-3.75zM14.05 5.78c.64-.78 1.08-1.86.96-2.94-.93.04-2.05.62-2.72 1.4-.6.69-1.12 1.8-.98 2.86 1.03.08 2.09-.53 2.74-1.32z"/></svg>`,
  };

  /* ================= 账号数据 ================= */
  const ok = () => !!Store.s.auth;
  const isGuest = () => !!Store.s.auth && Store.s.auth.by === 'guest';

  /** 演示用散列：本机只存它，不存明文密码 */
  function hash(email, pwd) {
    let h = 2166136261;
    for (const c of `soulgame|${email}|${pwd}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return (h >>> 0).toString(16).padStart(8, '0');
  }
  const account = (email) => Store.s.accounts[email]
    || (email === DEMO.email && !Store.s.demoGone ? { h: hash(DEMO.email, DEMO.pwd), name: DEMO.name, demo: true } : null);

  const idGoogle = (acc = GOOGLE[0]) => ({ by: 'google', id: `google:${acc.email}`, email: acc.email, name: acc.name, avatar: acc.avatar });
  const idApple = (hide) => ({ by: 'apple', id: `apple:${PROVIDER.apple.sub}`, email: hide ? PROVIDER.apple.relay : PROVIDER.apple.email, name: PROVIDER.apple.name, avatar: null });
  const idFacebook = () => ({ by: 'facebook', id: `facebook:${PROVIDER.facebook.fbid}`, name: PROVIDER.facebook.name, avatar: PROVIDER.facebook.avatar });
  const idEmail = (email, name = DEFAULT_NAME, avatar = DEFAULT_AV) => ({ by: 'email', id: `email:${email}`, email, name, avatar });
  const authOf = (idt) => ({ by: idt.by, id: idt.id, email: idt.email || '', name: idt.name, at: Date.now() });

  function label() {
    const a = Store.s.auth;
    if (!a) return '未登录';
    if (a.by === 'guest') return '游客 · 未绑定';
    if (a.by === 'facebook') return `Facebook · ${a.name}`;
    if (a.by === 'apple') return /@privaterelay\.appleid\.com$/.test(a.email) ? 'Apple · 已隐藏邮箱' : `Apple · ${a.email}`;
    return `${BY_NAME[a.by]} · ${a.email}`;
  }

  /** 三方账号是否已经关联了 Soulgame 账号（用它登录过或被绑定过）。一个三方账号只能被绑定一次 */
  const THIRD = ['google', 'facebook', 'apple'];
  // 已关联的三方账号记在 Store.s.linked（初始就有一个演示用的 Soul Player，见 store.js），换账号、退出、注销时带到新状态里
  const isLinked = (id) => (Store.s.linked || []).includes(id);
  const withLinked = (idt) => (THIRD.includes(idt.by) ? [...new Set([...(Store.s.linked || []), idt.id])] : (Store.s.linked || []));
  /** 头像和昵称还是默认的，才换成三方资料；用户自己设置过的保留。三方名字过长截断、命中敏感词用默认昵称、为空用默认昵称 */
  const NICK_MAX = 12;
  const isDefaultAvatar = (av) => !av || av === DEFAULT_AV;
  const cleanName = (n) => {
    const v = Array.from(String(n || '').trim()).slice(0, NICK_MAX).join('');
    return !v || D.censor(v) !== v ? DEFAULT_NAME : v;
  };
  function profileOf(user, idt) {
    const u = { ...user };
    if (idt.avatar && isDefaultAvatar(u.avatar)) u.avatar = idt.avatar;
    if (idt.name && (!u.name || u.name === DEFAULT_NAME)) u.name = cleanName(idt.name);
    return u;
  }
  /** 换账号、退出、注销时要带到新状态里的本机记录：邮箱注册表、已关联的三方账号、Apple 邮箱选择、演示账号是否已注销 */
  const keep = (extra = {}) => ({
    accounts: Store.s.accounts, linked: Store.s.linked || [], appleHide: !!Store.s.appleHide, demoGone: !!Store.s.demoGone, ...extra,
  });

  /* ---------- 各账号的进度快照：数据跟着账号走，换账号不混 ---------- */
  const SNAP_KEY = 'soulgame.v14.snaps';
  const snaps = () => { try { return JSON.parse(localStorage.getItem(SNAP_KEY)) || {}; } catch (_) { return {}; } };
  const snapSave = (m) => { try { localStorage.setItem(SNAP_KEY, JSON.stringify(m)); } catch (_) { /* 忽略 */ } };
  const snapPut = (id, st) => { if (!id) return; const m = snaps(); m[id] = JSON.parse(JSON.stringify(st)); snapSave(m); };
  const snapGet = (id) => snaps()[id] || null;
  const snapDel = (id) => { const m = snaps(); delete m[id]; snapSave(m); };
  const randUid = () => String(UI.rand(10000000, 99999999));
  /** 本机还在的游客账号 id（正在用的，或者登录别的账号前留下快照的） */
  const guestId = () => {
    const o = Store.s.owner;
    if (o && o.startsWith('guest:')) return o;
    return Object.keys(snaps()).find((k) => k.startsWith('guest:')) || '';
  };
  const idGuest = () => ({ by: 'guest', id: guestId() || `guest:${randUid()}`, name: DEFAULT_NAME, avatar: DEFAULT_AV });
  const uidOf = (idt) => (idt.by === 'guest' ? idt.id.split(':')[1] : randUid());

  /* ================= 进入 app ================= */
  const enterFns = [];
  let entered = false;
  function runEnter() {
    if (entered) return;
    entered = true;
    enterFns.forEach((fn) => fn());
  }
  App.onInit(() => { if (ok()) runEnter(); });
  // 重置后刷新页面时带过来的一次性提示，例如“账号已注销”
  App.onInit(() => {
    const msg = Store.s.flash;
    if (!msg) return;
    Store.s.flash = '';
    Store.save();
    setTimeout(() => UI.toast(msg, 3000), 500);
  });
  // 登录页带的一次性提示（登录已过期、账号已注销），显示 3 秒
  App.onInit(() => { if (!ok() && Store.s.notice) { const m = Store.s.notice; Store.s.notice = ''; Store.save(); setTimeout(() => UI.toast(m, 3000), 500); } });

  /**
   * 登录成功进大厅。opt.isNew 是新建的账号（提示“xx登录成功”，新手礼包由首页弹）；opt.restricted 受限的新账号（不发礼包）
   * 本机进度属于别的账号时：先把当前进度存快照，再取这个账号自己的进度（没有就是新用户），刷新页面
   */
  function enter(idt, opt = {}) {
    const s = Store.s;
    const welcome = () => opt.msg || (idt.by === 'guest' && opt.isNew ? '已用游客身份进入，可在设置里绑定账号'
      : opt.isNew ? `${BY_NAME[idt.by]}登录成功` : null);
    if (s.owner !== idt.id && (s.owner || snapGet(idt.id))) {
      if (s.owner) snapPut(s.owner, s);
      const snap = snapGet(idt.id);
      const base = snap ? snap.user : { name: DEFAULT_NAME, avatar: null, uid: uidOf(idt) };
      const user = profileOf({ ...base, avatar: base.avatar || null }, idt);
      const seed = snap ? { ...snap } : { restricted: !!opt.restricted };
      Store.reset(keep({
        ...seed, user, auth: authOf(idt), owner: idt.id, lastBy: idt.by, linked: withLinked(idt),
        flash: welcome() || `欢迎回来，${UI.esc(user.name)}`,
      }));
      return;
    }
    const first = s.owner !== idt.id;
    s.auth = authOf(idt);
    s.owner = idt.id;
    s.lastBy = idt.by;
    s.linked = withLinked(idt);
    if (first) {
      s.user = profileOf({ ...s.user, name: DEFAULT_NAME, avatar: null, uid: uidOf(idt) }, idt);
      if (opt.restricted) s.restricted = true;
    } else s.user = profileOf(s.user, idt);
    Store.emit('auth');
    UI.closeAll();
    App.root('play', {}, { anim: 'fade' });
    runEnter();
    App.whenIdle(() => UI.toast(welcome() || `欢迎回来，${UI.esc(s.user.name)}`, 3000));
  }

  /**
   * 登录前的检查：被封禁的设备或账号弹封禁弹窗；要新建账号时先过 1.0 的创建账号检查（Risk.gate）
   * 返回 'ok' | 'restricted' | 'stop'；老账号没有创建检查，只受封禁约束
   */
  async function precheck(isNew) {
    if (Risk.s.banned) { await Risk.banned(); return 'stop'; }
    if (!isNew) return 'ok';
    return Risk.gate();
  }

  /** 三方登录授权完成后的统一出口：游客进度提醒 → 风控检查 → 进入。老账号（已关联过）不做创建检查 */
  async function loginWith(idt) {
    const s = Store.s;
    // 异常情形：登录页下本机还留着游客进度，登录其他账号前提醒一次
    const gid = guestId();
    if (gid && gid !== idt.id && !s.auth && idt.by !== 'guest') {
      const k = await UI.dialog({
        title: '这台手机上还有游客进度',
        text: '登录其他账号不会带上游客进度。游客进度会继续保存在这台手机上，之后可以点“开始游戏”回来。',
        buttons: [{ label: '取消', key: 'cancel', cls: 'btn-ghost' }, { label: '继续登录', key: 'go' }],
        row: true,
      });
      if (k !== 'go') return false;
    }
    const isNew = !isLinked(idt.id);
    const res = await precheck(isNew);
    if (res === 'stop') return false;
    enter(idt, { isNew, restricted: res === 'restricted' });
    return true;
  }

  /** 游客绑定账号：游客的数据全部同步到这个账号（同一份进度换成正式登录方式），原游客身份随之清除；头像和昵称还是默认的才换成三方资料 */
  function link(idt) {
    const s = Store.s;
    snapDel(s.owner);
    s.auth = authOf(idt);
    s.owner = idt.id;
    s.lastBy = idt.by;
    s.linked = withLinked(idt);
    if (idt.by === 'google' || idt.by === 'facebook' || idt.by === 'apple') s.user = profileOf(s.user, idt);
    Store.emit('auth');
    UI.toast(`绑定成功，进度已保存到你的${idt.by === 'email' ? '邮箱' : ` ${BY_NAME[idt.by]} `}账号`, 2600);
    App.refresh();
  }

  /** 绑定前检查：已经是正式账号不再绑；三方账号已经关联了别的 Soulgame 账号时不绑定，提示已被绑定 */
  async function tryLink(idt) {
    if (!isGuest()) { UI.toast('这个账号已经绑定过了'); return; }
    if (!isLinked(idt.id)) { link(idt); return; }
    const N = { google: 'Google 账号', facebook: 'Facebook 账号', apple: 'Apple ID' }[idt.by];
    const sp = idt.by === 'apple' ? ' ' : ''; // “Apple ID 已被绑定”中间有空格
    Sfx.play('error');
    // 弹窗里不告诉用户是哪个账号占用了它，也不提示对方是否被封禁
    const k = await UI.dialog({
      title: `这个 ${N}${sp}已被绑定`,
      text: `一个 ${N}${sp}只能绑定一个 Soulgame 账号。请换一个 ${N}，或用其他方式绑定。`,
      buttons: [{ label: '换个账号', key: 'switch' }, { label: '知道了', key: 'ok', cls: 'btn-ghost' }],
    });
    if (k === 'switch') ({ google, facebook, apple })[idt.by]({ mode: 'bind' });
  }

  /** 退出登录（settings 里调用）。返回 Promise<boolean>：是否真的退出了 */
  async function logout() {
    const s = Store.s;
    if (!s.auth) return false;
    if (window.Battle && Battle.active && Battle.active()) { UI.toast('你有一局正在进行，先下完这局'); return false; }
    // 好友房里对局还没开始：确认退出后离开房间；匹配中的退出由对局页处理
    const leaveRoom = () => { try { if (window.Rooms && Rooms.current && Rooms.current() && Rooms.exitRoom) Rooms.exitRoom(); } catch (_) { /* 忽略 */ } };
    if (s.auth.by === 'guest') {
      const k = await UI.dialog({
        title: '退出游客账号？',
        text: '游客数据只保存在这台手机上，退出后金币、好友和对局记录都会清空，无法找回。',
        buttons: [{ label: '先绑定账号', key: 'bind' }, { label: '仍然退出', key: 'out', cls: 'btn-ghost' }],
      });
      if (k === 'bind') { bind(); return false; }
      if (k !== 'out') return false;
      leaveRoom();
      Store.clearLive();
      snapDel(s.owner);
      Store.reset(keep()); // 清空本机数据和游客凭证，“上次使用”一起清空
      return true;
    }
    const yes = await UI.confirm({ title: '退出登录？', text: `进度已保存在你的${BY_NAME[s.auth.by]}账号里，下次登录可以接着玩。`, ok: '退出登录', danger: true });
    if (!yes) return false;
    leaveRoom();
    Store.clearLive(); // 对局快照不跟着账号走
    snapPut(s.owner, s);
    s.auth = null;
    Store.emit('auth');
    UI.closeAll();
    App.root('login', {}, { anim: 'fade' });
    return true;
  }
  /** 换账号登录：退出当前账号，回到登录页后选另一个账号（进度各归各的账号） */
  const switchAccount = () => logout();

  /* ================= 三方登录（模拟授权页） ================= */
  // opt.mode：login 登录 / bind 游客绑定 / verify 注销前验证身份（opt.done 验证通过，opt.cancel 用户关掉了）
  const VERB = { login: '登录', bind: '绑定', verify: '验证' };
  // 演示：模拟授权页上可以切换这次授权的结果（成功 / 失败 / 超时）；取消就是关掉授权页
  let outcome = 'ok';
  const OUTCOME = { ok: '成功', fail: '失败', timeout: '超时' };
  const outcomeHtml = () => `<button class="au-demo" data-act="outcome">演示 · 授权结果：${OUTCOME[outcome]}</button>`;
  const cycleOutcome = (el) => { outcome = { ok: 'fail', fail: 'timeout', timeout: 'ok' }[outcome]; el.textContent = `演示 · 授权结果：${OUTCOME[outcome]}`; };
  /** 授权结果不是成功时给提示：失败“登录失败，请重试”，超时“网络不太好，请稍后再试” */
  function failed(mode) {
    if (outcome === 'ok') return false;
    Sfx.play('error');
    UI.toast(outcome === 'timeout' ? NET : `${VERB[mode]}失败，请重试`);
    return true;
  }
  // 登录流程进行中（授权页已拉起、请求还没返回）：再点任何登录按钮都不响应
  let flow = false;
  /** 授权完成后的统一出口：验证 → 回调；绑定 → 检查是否已被绑定；登录 → 风控检查后进入 */
  async function after(mode, idt, opt) {
    if (mode === 'verify') { if (failed(mode)) { if (opt.cancel) opt.cancel(); return; } opt.done(); return; }
    if (failed(mode)) { flow = false; return; }
    if (mode === 'bind') { await tryLink(idt); return; }
    try { await loginWith(idt); } finally { flow = false; }
  }

  /** Google：安卓的“选择账号”底部弹层，列出手机上的两个 Google 账号 */
  function google(opt = {}) {
    const mode = opt.mode || 'login';
    if (mode === 'login') flow = true;
    let busy = false;
    let finished = false;
    const c = UI.sheet({
      cls: 'sheet-google',
      html: `<div class="gg">
        <div class="gg-hd">${ICON.google}<span>使用 Google 账号${VERB[mode]}</span></div>
        <div class="gg-app"><img src="${IMG}brand/app-icon.png" alt=""><b>选择账号</b><span>以继续使用 <em>Soulgame</em></span></div>
        ${GOOGLE.map((a, i) => `<button class="gg-acc" data-act="pick" data-i="${i}">${a.avatar ? `<img src="${a.avatar}" alt="">` : `<span class="gg-letter">${a.letter}</span>`}<span class="gg-acc-m"><b>${a.name}</b><small>${a.email}</small></span><i class="gg-spin" hidden></i></button>`).join('')}
        <button class="gg-acc" data-act="other"><span class="gg-add">${UI.ic('userPlus', 18)}</span><span class="gg-acc-m"><b>使用其他账号</b></span></button>
        <p class="gg-note">为继续操作，Google 会与 Soulgame 分享你的姓名、电子邮件地址和个人资料照片。</p>
        ${outcomeHtml()}
      </div>`,
      onClose: () => { if (!finished) { if (mode === 'login') flow = false; if (opt.cancel) opt.cancel(); } },
      acts: {
        pick: async (el) => {
          if (busy) return;
          busy = true;
          const idt = idGoogle(GOOGLE[+el.dataset.i]);
          el.classList.add('is-busy');
          el.querySelector('.gg-spin').hidden = false;
          await UI.sleep(900);
          // 注销前验证：必须选当前绑定的那个 Google 账号
          if (mode === 'verify' && idt.id !== (Store.s.auth || {}).id) {
            busy = false;
            el.classList.remove('is-busy');
            el.querySelector('.gg-spin').hidden = true;
            UI.toast('请使用当前绑定的 Google 账号验证');
            return;
          }
          finished = true;
          c.close();
          await UI.sleep(220);
          await after(mode, idt, opt);
        },
        other: () => UI.toast('演示中只能用这两个 Google 账号'),
        outcome: (el) => cycleOutcome(el),
      },
    });
  }

  /** Facebook：授权确认页 */
  function facebook(opt = {}) {
    const mode = opt.mode || 'login';
    if (mode === 'login') flow = true;
    const p = PROVIDER.facebook;
    let busy = false;
    let finished = false;
    const c = UI.open({
      type: 'sheet',
      cls: 'sheet-fb',
      html: `<div class="fb">
        <div class="fb-bar">facebook</div>
        <div class="fb-bd">
          <div class="fb-pair"><img src="${p.avatar}" alt=""><i class="fb-link">${UI.ic('link', 16)}</i><img class="fb-app" src="${IMG}brand/app-icon.png" alt=""></div>
          ${mode === 'verify'
            ? '<h3>确认是你本人</h3><p>使用 Facebook 确认身份后，才能继续注销 Soulgame 账号。</p>'
            : '<h3>Soulgame 想获取你的公开资料</h3><p>包括你的名字和头像。Soulgame 不会在 Facebook 上替你发布任何内容。</p>'}
          <button class="fb-go" data-act="go"><span>以 ${p.name} 的身份继续</span><i class="gg-spin is-white" hidden></i></button>
          <button class="fb-cancel" data-act="close">取消</button>
          <p class="fb-note">继续即表示你允许 Soulgame 按照其隐私政策使用这些信息。</p>
          ${outcomeHtml()}
        </div>
      </div>`,
      onClose: () => { if (!finished) { if (mode === 'login') flow = false; if (opt.cancel) opt.cancel(); } },
      acts: {
        outcome: (el) => cycleOutcome(el),
        go: async (el) => {
          if (busy) return;
          busy = true;
          el.querySelector('.gg-spin').hidden = false;
          await UI.sleep(900);
          finished = true;
          c.close();
          await UI.sleep(220);
          await after(mode, idFacebook(), opt);
        },
      },
    });
  }

  /** Apple（仅 iOS）：模拟系统的 Apple ID 授权面板。第一次授权可以选共享或隐藏邮箱，以后只需确认 */
  function apple(opt = {}) {
    const mode = opt.mode || 'login';
    if (mode === 'login') flow = true;
    const p = PROVIDER.apple;
    const first = mode !== 'verify' && !isLinked(`apple:${p.sub}`);
    let hide = !!Store.s.appleHide;
    let busy = false;
    let finished = false;
    const title = mode === 'verify' ? '验证你的 Apple 账户'
      : first ? '使用 Apple 账户创建 Soulgame 账户' : `使用 Apple 账户${VERB[mode]} Soulgame`;
    const c = UI.sheet({
      cls: 'sheet-apple',
      html: `<div class="ap">
        <div class="ap-hd">${ICON.apple}<span>Apple 账户</span></div>
        <img class="ap-app" src="${IMG}brand/app-icon.png" alt="">
        <h3>${title}</h3>
        ${first ? `<div class="ap-rows">
          <div class="ap-row"><small>名字</small><b>${p.name}</b></div>
          <button class="ap-opt ${hide ? '' : 'is-on'}" data-act="mail" data-h="0"><i></i><span><b>共享我的电子邮件</b><small>${p.email}</small></span></button>
          <button class="ap-opt ${hide ? 'is-on' : ''}" data-act="mail" data-h="1"><i></i><span><b>隐藏邮件地址</b><small>转发至 ${p.email}</small></span></button>
        </div>` : `<p class="ap-acc">${p.email}</p>`}
        <button class="ap-go" data-act="go"><span>继续</span><i class="gg-spin is-white" hidden></i></button>
        <p class="ap-note">${first ? 'Soulgame 只会收到你选择分享的信息。' : '使用面容 ID 确认'}</p>
        ${outcomeHtml()}
      </div>`,
      onClose: () => { if (!finished) { if (mode === 'login') flow = false; if (opt.cancel) opt.cancel(); } },
      acts: {
        outcome: (el) => cycleOutcome(el),
        mail: (el) => {
          hide = el.dataset.h === '1';
          c.panel.querySelectorAll('.ap-opt').forEach((b) => b.classList.toggle('is-on', b === el));
        },
        go: async (el) => {
          if (busy) return;
          busy = true;
          el.querySelector('span').textContent = '正在验证面容 ID…';
          el.querySelector('.gg-spin').hidden = false;
          await UI.sleep(1000);
          finished = true;
          c.close();
          await UI.sleep(220);
          if (first) Store.s.appleHide = hide;
          const idt = idApple(Store.s.appleHide);
          await after(mode, idt, opt);
        },
      },
    });
  }

  /** 登录按钮，登录页和绑定弹层共用；iOS 多一个 Apple 放在最上面；登录页上给上次用过的方式标“上次使用” */
  function btnsHtml(opt = {}) {
    const last = opt.bind ? '' : Store.s.lastBy;
    const tag = (by) => (last === by ? '<i class="lg-last">上次使用</i>' : '');
    const T = opt.bind
      ? { apple: '绑定 Apple 账号', google: '绑定 Google 账号', facebook: '绑定 Facebook 账号', email: '绑定邮箱' }
      : { apple: '通过 Apple 登录', google: '使用 Google 账号登录', facebook: '使用 Facebook 账号登录', email: '使用邮箱登录 / 注册' };
    const appleBtn = showApple() ? `<button class="lg-btn is-apple" data-act="apple">${ICON.apple}<span>${T.apple}</span>${tag('apple')}</button>` : '';
    return `${appleBtn}<button class="lg-btn is-google" data-act="google">${ICON.google}<span>${T.google}</span>${tag('google')}</button>
      <button class="lg-btn is-facebook" data-act="facebook">${ICON.facebook}<span>${T.facebook}</span>${tag('facebook')}</button>
      <button class="lg-btn is-email" data-act="email">${UI.ic('mail', 20)}<span>${T.email}</span>${tag('email')}</button>`;
  }

  /** 游客绑定账号（我的页提示条、设置 → 账号、游客退出弹窗的“先绑定账号”调用） */
  function bind() {
    if (!isGuest()) return;
    // 没有网络：提示后弹层保持
    const go = (fn) => () => { if (offline()) { UI.toast(NET); return; } c.close(); fn(); };
    const c = UI.sheet({
      title: '绑定账号',
      sub: '绑定后换手机、重装 app 也能找回进度',
      html: `<div class="lg-btns is-sheet">${btnsHtml({ bind: true })}</div>`,
      acts: {
        apple: go(() => apple({ mode: 'bind' })),
        google: go(() => google({ mode: 'bind' })),
        facebook: go(() => facebook({ mode: 'bind' })),
        email: go(() => openEmail({ mode: 'register', bind: 1 })),
      },
    });
  }

  /* ================= 登录页 ================= */
  App.page('login', {
    render(el) {
      el.innerHTML = `
        <div class="lg-bg"><img src="${IMG}fx/galaxy.jpg" alt=""><i></i></div>
        <div class="lg-hero">
          <img class="lg-icon" src="${IMG}brand/app-icon.png" alt="">
          <h1 class="lg-name">Soulgame</h1>
          <p class="lg-slogan">Soulgame, play with your soulmates.</p>
          <img class="lg-art" src="${IMG}brand/blobs-vs.png" alt="">
          <p class="lg-online"><i class="live-dot"></i>超过1000人正在一起玩游戏</p>
        </div>
        <button class="lg-scn is-top" data-act="scn">演示 · 风控：${Risk.SCN[Risk.s.scn]}</button>
        <div class="lg-panel">
          <div class="lg-btns">${btnsHtml()}</div>
          <button class="lg-guest lg-start" data-act="guest">${UI.ic('user', 17)}游客模式，直接进入${UI.ic('right', 16)}</button>
          <p class="lg-terms">登录即表示你同意<button data-act="terms">《用户协议》</button>和<button data-act="privacy">《隐私政策》</button></p>
        </div>`;
    },
    // 登录页是未登录状态的根页面：返回键退出 app
    back() { if (window.Channel) Channel.exit(); return false; },
    act: {
      guest: () => startGuest(),
      apple: () => tryStart(() => apple()),
      google: () => tryStart(() => google()),
      facebook: () => tryStart(() => facebook()),
      // “上次使用”是邮箱时默认停在“登录”，否则停在“注册”
      email: () => tryStart(() => openEmail({ mode: Store.s.lastBy === 'email' ? 'login' : 'register' })),
      scn: () => Risk.pickScn(),
      terms: () => Legal.open('terms'),
      privacy: () => Legal.open('privacy'),
    },
  });
  /** 登录流程进行中不响应；没有网络提示后停在登录页 */
  function tryStart(fn) {
    if (flow) return false;
    if (offline()) { UI.toast(NET); return false; }
    fn();
    return true;
  }
  async function startGuest() {
    if (flow) return; // 请求返回前再点不响应
    if (offline()) { UI.toast(NET); return; }
    flow = true;
    const b = document.querySelector('.page[data-page="login"] .lg-start');
    if (b) { b.disabled = true; b.innerHTML = '<i class="gg-spin is-white"></i>请稍候…'; }
    await UI.sleep(500);
    // 本机已有游客账号是恢复，不做创建检查（封禁除外）；没有才新建并过风控
    const isNew = !guestId();
    const res = await precheck(isNew);
    flow = false;
    if (res === 'stop') {
      const b2 = document.querySelector('.page[data-page="login"] .lg-start');
      if (b2) { b2.disabled = false; b2.innerHTML = `${UI.ic('user', 17)}游客模式，直接进入${UI.ic('right', 16)}`; }
      return;
    }
    enter(idGuest(), { isNew, restricted: res === 'restricted' });
  }

  /* ================= 邮箱登录 / 注册 / 找回密码 ================= */
  // 表单状态（不存盘）：sent 是最近一次发出的验证码 { email, code, at, tries }
  // v：每次进入邮箱页的编号（App.go 时带上），变了就清空上次的错误和密码；邮箱在本次 app 运行期间保留
  const F = { v: null, mode: 'login', email: '', pwd: '', code: '', show: false, err: {}, sent: null, left: 0, busy: false };
  const openEmail = (p) => App.go('email', { ...p, v: Date.now() });
  let tick = 0;
  const emailPage = () => document.querySelector('.page[data-page="email"]');
  const isBind = () => !!App.params('email').bind;
  const isReg = () => isBind() || F.mode === 'register';
  const isForgot = () => !isBind() && F.mode === 'forgot';
  const needCode = () => isReg() || isForgot();
  const LOCK_MS = 15 * 60 * 1000;   // 密码连续输错 5 次：这个邮箱锁定 15 分钟
  const locks = {};                 // { 邮箱: { n, until } }
  const sendLog = {};               // { 邮箱: [发送时间] }：同一邮箱 60 秒 1 次、每天 10 次

  const field = (name, label, inner) => `<div class="em-field ${F.err[name] ? 'is-err' : ''}" data-f="${name}">
      <label class="em-lab" for="em-${name}">${label}</label><div class="em-box">${inner}</div><em class="em-err">${F.err[name] || ''}</em></div>`;

  function setErr(name, msg) {
    F.err[name] = msg;
    const f = emailPage() && emailPage().querySelector(`.em-field[data-f="${name}"]`);
    if (!f) return;
    f.classList.toggle('is-err', !!msg);
    f.querySelector('.em-err').innerHTML = msg;
  }
  /** 校验邮箱，通过返回去掉空格并转小写后的邮箱 */
  function checkEmail() {
    const v = F.email.trim().toLowerCase();
    if (!v) { setErr('email', '请输入邮箱'); return null; }
    if (!EMAIL_RE.test(v)) { setErr('email', '邮箱格式不对，例如 name@example.com'); return null; }
    return v;
  }
  const pwdOk = (p) => p.length >= 8 && p.length <= 20 && /[a-z]/i.test(p) && /\d/.test(p);
  const PWD_ERR = '密码要8–20位，同时包含字母和数字';
  const taken = () => (isBind() ? '这个邮箱已被其他账号使用' : '这个邮箱已经注册过了，<button type="button" class="em-link" data-act="mode" data-m="login">直接登录</button>');
  const unknown = () => '这个邮箱还没注册，<button type="button" class="em-link" data-act="mode" data-m="register">去注册</button>';

  function stopTick() { clearInterval(tick); tick = 0; }
  function startTick() {
    stopTick();
    tick = setInterval(() => {
      F.left = Math.max(0, F.left - 1);
      const b = emailPage() && emailPage().querySelector('.em-send');
      if (b) { b.disabled = F.left > 0; b.textContent = F.left ? `${F.left}秒后重发` : '重新获取'; }
      if (!F.left) stopTick();
    }, 1000);
  }
  function fillCode(code) {
    if (App.top() !== 'email') return;
    F.code = code;
    const inp = emailPage().querySelector('input[name="code"]');
    if (inp) inp.value = code;
    setErr('code', '');
  }
  /** 发送频率：同一邮箱 60 秒 1 次、每天 10 次（注册、找回密码、绑定、注销共用）。超限返回提示文案 */
  function rateLimit(email) {
    const now = Date.now();
    const log = (sendLog[email] || []).filter((t) => now - t < 86400000);
    sendLog[email] = log;
    if (log.length >= 10) return '今天获取次数太多了，明天再试';
    const last = log[log.length - 1];
    if (last && now - last < RESEND * 1000) return `获取太频繁了，${Math.ceil((RESEND * 1000 - (now - last)) / 1000)}秒后再试`;
    return '';
  }
  /** 获取验证码：演示里用一条“新邮件”通知把验证码送过来，点通知自动填入 */
  function sendCode() {
    if (F.busy) return;
    const email = checkEmail();
    if (!email) return;
    if (offline()) { UI.toast(NET); return; }
    if (!isForgot() && account(email)) { setErr('email', taken()); return; }
    if (isForgot() && !account(email)) { setErr('email', unknown()); return; }
    const lim = rateLimit(email);
    if (lim) { setErr('code', lim); Sfx.play('error'); return; }
    const code = String(UI.rand(100000, 999999));
    F.sent = { email, code, at: Date.now(), tries: 0 }; // 重新获取：之前发过的全部作废
    sendLog[email].push(Date.now());
    F.left = RESEND;
    const b = emailPage().querySelector('.em-send');
    if (b) { b.disabled = true; b.textContent = `${RESEND}秒后重发`; }
    const help = emailPage().querySelector('.em-help');
    if (help) help.hidden = false;
    startTick();
    setErr('code', '');
    UI.toast(`验证码已发送到 ${UI.esc(email)}`);
    setTimeout(() => UI.notify({
      force: true, img: `${IMG}brand/app-icon.png`, title: `新邮件 · Soulgame 验证码：${code}`, text: '10分钟内有效，不是本人操作请忽略', btn: '填入', ms: 8000,
      onTap: () => fillCode(code),
    }), 1200);
  }
  /** 校验验证码，通过返回 true；错误提示写在验证码框下面 */
  function checkCode(email) {
    const code = F.code.trim();
    const sn = F.sent;
    let msg = '';
    if (!sn) msg = '先获取验证码';
    else if (!/^\d{6}$/.test(code)) msg = '请输入6位验证码';
    else if (email && sn.email !== email) msg = '邮箱改过了，请重新获取验证码';
    else if (sn.tries >= 5) msg = '验证码错误次数太多，请重新获取';
    else if (Date.now() - sn.at > CODE_TTL) msg = '验证码过期了，请重新获取';
    else if (sn.code !== code) { sn.tries += 1; msg = sn.tries >= 5 ? '验证码错误次数太多，请重新获取' : '验证码不对，请看看邮件'; }
    if (msg) setErr('code', msg);
    return !msg;
  }

  async function wait() {
    F.busy = true;
    const b = emailPage().querySelector('.em-submit');
    b.disabled = true;
    b.innerHTML = '<i class="gg-spin is-white"></i>请稍候…';
    await UI.sleep(700);
  }
  /** 提交被拒绝或失败：按钮恢复，输入内容保留 */
  function unwait() {
    F.busy = false;
    if (App.top() === 'email') App.refresh('email');
  }
  const sent0 = () => { F.pwd = ''; F.code = ''; F.sent = null; F.left = 0; stopTick(); };

  async function submit() {
    if (F.busy) return;
    const email = checkEmail();
    if (offline()) { UI.toast(NET); return; }
    // ---- 找回密码 ----
    if (isForgot()) {
      let good = !!email;
      if (email && !account(email)) { setErr('email', unknown()); good = false; }
      if (good && !checkCode(email)) good = false;
      else if (!good && !F.sent) setErr('code', '先获取验证码');
      if (!pwdOk(F.pwd)) { setErr('pwd', PWD_ERR); good = false; }
      if (!good) { Sfx.play('error'); return; }
      await wait();
      const acc = account(email);
      Store.s.accounts[email] = { ...acc, h: hash(email, F.pwd), at: Date.now() }; // 新密码可以和旧密码相同
      delete locks[email];
      Store.save();
      sent0();
      F.busy = false;
      if ((await precheck(false)) === 'stop') { App.refresh('email'); return; }
      enter(acc.demo ? idEmail(email, DEMO.name, STELLA) : idEmail(email, acc.name), { isNew: false, msg: '密码已重置' });
      return;
    }
    // ---- 注册 / 绑定 ----
    if (isReg()) {
      let good = !!email;
      if (email && account(email)) { setErr('email', taken()); good = false; }
      if (good) { if (!checkCode(email)) good = false; } else if (!F.sent) setErr('code', '先获取验证码');
      if (!pwdOk(F.pwd)) { setErr('pwd', PWD_ERR); good = false; }
      if (!good) { Sfx.play('error'); return; }
      await wait();
      if (isBind()) {
        if (!isGuest()) { unwait(); UI.toast('这个账号已经绑定过了'); return; }
        Store.s.accounts[email] = { h: hash(email, F.pwd), name: DEFAULT_NAME, at: Date.now() };
        Store.save();
        sent0();
        F.busy = false;
        link(idEmail(email, DEFAULT_NAME));
        App.back();
        return;
      }
      // 创建账号检查：被拒绝时停在邮箱页，内容保留
      const res = await precheck(true);
      if (res === 'stop') { unwait(); return; }
      Store.s.accounts[email] = { h: hash(email, F.pwd), name: DEFAULT_NAME, at: Date.now() };
      Store.save();
      sent0();
      F.busy = false;
      enter(idEmail(email, DEFAULT_NAME), { isNew: true, restricted: res === 'restricted' });
      return;
    }
    // ---- 登录 ----
    let good = !!email;
    if (!F.pwd) { setErr('pwd', '请输入密码'); good = false; }
    if (!good) { Sfx.play('error'); return; }
    const acc = account(email);
    if (!acc) { setErr('email', unknown()); Sfx.play('error'); return; }
    const lk = locks[email] || (locks[email] = { n: 0, until: 0 });
    const lockMsg = '密码错误次数太多，请15分钟后再试，或<button type="button" class="em-link" data-act="forgot">找回密码</button>';
    if (lk.until > Date.now()) { setErr('pwd', lockMsg); Sfx.play('error'); return; }
    if (acc.h !== hash(email, F.pwd)) {
      lk.n += 1;
      if (lk.n >= 5) { lk.until = Date.now() + LOCK_MS; lk.n = 0; setErr('pwd', lockMsg); } else setErr('pwd', '密码不对，再试一次');
      Sfx.play('error');
      return;
    }
    await wait();
    lk.n = 0;
    F.busy = false;
    F.pwd = '';
    if ((await precheck(false)) === 'stop') { App.refresh('email'); return; }
    enter(acc.demo ? idEmail(email, DEMO.name, STELLA) : idEmail(email, acc.name), { isNew: false });
  }

  App.page('email', {
    render(el, p) {
      // 每次从登录页进来：清掉上次的错误和密码，邮箱保留
      if (p.v !== F.v) { Object.assign(F, { v: p.v, mode: p.mode === 'register' ? 'register' : 'login', pwd: '', code: '', show: false, err: {}, busy: false }); }
      const bindMode = !!p.bind;
      const reg = isReg();
      const forgot = isForgot();
      const code = needCode();
      el.innerHTML = `${UI.nav({ title: bindMode ? '绑定邮箱' : forgot ? '找回密码' : reg ? '邮箱注册' : '邮箱登录', cls: 'is-white' })}
        <div class="body em-body" data-scroll="main">
          ${bindMode ? '<p class="em-lead">绑定后，用这个邮箱和密码登录就能找回进度。</p>'
            : forgot ? '<p class="em-lead">输入注册时的邮箱，验证后设置新密码。</p>'
              : `<div class="seg em-seg"><button class="seg-it ${reg ? '' : 'is-active'}" data-act="mode" data-m="login">登录</button><button class="seg-it ${reg ? 'is-active' : ''}" data-act="mode" data-m="register">注册</button></div>`}
          <form class="em-form" novalidate>
            ${field('email', '邮箱', `<input class="em-in" id="em-email" name="email" type="email" inputmode="email" autocomplete="email" placeholder="name@example.com" maxlength="60" value="${UI.esc(F.email)}">`)}
            ${code ? field('code', '验证码', `<input class="em-in" id="em-code" name="code" inputmode="numeric" autocomplete="one-time-code" placeholder="6位数字" maxlength="6" value="${UI.esc(F.code)}"><button type="button" class="em-send" data-act="send" ${F.left ? 'disabled' : ''}>${F.left ? `${F.left}秒后重发` : F.sent ? '重新获取' : '获取验证码'}</button>`) : ''}
            ${code ? `<p class="em-help" ${F.sent ? '' : 'hidden'}>没收到？看看垃圾邮件，或者稍后重新获取</p>` : ''}
            ${field('pwd', forgot ? '新密码' : reg ? '设置密码' : '密码', `<input class="em-in" id="em-pwd" name="pwd" type="${F.show ? 'text' : 'password'}" autocomplete="${code ? 'new-password' : 'current-password'}" placeholder="${code ? '8–20位，包含字母和数字' : '输入密码'}" maxlength="20" value="${UI.esc(F.pwd)}"><button type="button" class="em-eye" data-act="eye" aria-label="${F.show ? '隐藏密码' : '显示密码'}">${UI.ic(F.show ? 'eye' : 'eyeOff', 20)}</button>`)}
            ${code ? '' : '<div class="em-row"><button type="button" class="em-link" data-act="forgot">忘记密码？</button></div>'}
            <button type="submit" class="btn btn-primary btn-lg btn-block em-submit">${bindMode ? '绑定' : forgot ? '重置密码' : reg ? '注册并登录' : '登录'}</button>
          </form>
          ${reg || forgot ? '' : `<div class="em-demo">${UI.ic('info', 15)}<span>演示账号 ${DEMO.email}<br>密码 ${DEMO.pwd}</span><button type="button" class="em-link" data-act="fill">一键填入</button></div>`}
          <p class="em-safe">${UI.ic('lock', 13)}演示环境，数据只存在这个浏览器里，请不要输入常用密码</p>
          <div class="bottom-space"></div>
        </div>`;
      const form = el.querySelector('.em-form');
      form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
      form.querySelectorAll('.em-in').forEach((inp) => inp.addEventListener('input', () => {
        // 验证码只能输入数字
        if (inp.name === 'code') inp.value = inp.value.replace(/\D/g, '').slice(0, 6);
        F[inp.name] = inp.value;
        if (F.err[inp.name]) setErr(inp.name, '');
      }));
    },
    leave() { stopTick(); F.left = 0; },
    // 找回密码页返回邮箱登录；其他情况回到上一页
    back() {
      if (isForgot()) { F.mode = 'login'; F.err = {}; F.pwd = ''; F.code = ''; App.refresh('email'); return false; }
      return true;
    },
    act: {
      // 切换登录 / 注册：保留邮箱，清空密码、验证码和所有报错
      mode: (el) => {
        F.mode = el.dataset.m;
        F.err = {};
        F.pwd = '';
        F.code = '';
        App.refresh('email');
      },
      send: () => sendCode(),
      eye: (el) => {
        F.show = !F.show;
        const inp = emailPage().querySelector('input[name="pwd"]');
        inp.type = F.show ? 'text' : 'password';
        el.innerHTML = UI.ic(F.show ? 'eye' : 'eyeOff', 20);
        el.setAttribute('aria-label', F.show ? '隐藏密码' : '显示密码');
      },
      // 忘记密码：进入找回密码页，带入已输入的邮箱
      forgot: () => {
        Object.assign(F, { mode: 'forgot', err: {}, pwd: '', code: '' });
        App.refresh('email');
      },
      fill: () => {
        Object.assign(F, { mode: 'login', email: DEMO.email, pwd: DEMO.pwd, err: {} });
        App.refresh('email');
      },
    },
  });

  /* ================= 注销账号（1.1，需求文档 4.4） ================= */
  // 入口：设置 → 账号 → 注销账号（App.go('delete')）。须知页勾选 → 申请注销 → 对局中拦截 → 好友房提醒 → 未领奖励提醒
  //       → 已绑定账号重新验证身份 → 5 秒倒计时确认 → 清除数据回登录页
  const delItems = () => {
    const a = Store.s.auth;
    const guest = !a || a.by === 'guest';
    return [
      ['账号', guest ? 'Soulgame 游客账号、展示 ID' : `Soulgame 账号、展示 ID，以及和 ${BY_NAME[a.by]} 的关联`],
      ['个人资料', '昵称、头像、个性签名、主页背景'],
      ['资产', '金币、背包里的装扮'],
      ['社交', '好友关系、好友申请、聊天记录'],
      ['游戏', '对局记录、战绩、任务和签到进度'],
    ];
  };
  // 好友数和未领奖励数在进入须知页时取一次，不实时更新
  let delSnap = null;
  const rewardsLeft = () => Store.claimable() + (Store.canSign() ? 1 : 0);
  const delNotes = () => {
    const a = Store.s.auth;
    const guest = !a || a.by === 'guest';
    if (!delSnap) delSnap = { friends: Store.s.friends.length, rewards: rewardsLeft() };
    const list = ['剩余的金币作废，不退款。'];
    list.push(guest ? '注销后再打开 app 会得到一个全新的游客账号，原来的数据不会恢复。'
      : `注销后用同一个 ${BY_NAME[a.by]} 账号可以重新注册，但得到的是全新的账号，原来的数据不会恢复。`);
    if (delSnap.friends > 0) list.push(`你有 ${delSnap.friends} 位好友。注销后好友列表里不再有你，对方和你的聊天里会显示“已注销用户”。`);
    if (delSnap.rewards > 0) list.push(`你还有 ${delSnap.rewards} 项签到或任务奖励没有领取，注销后会作废。`);
    return list;
  };
  let delAgree = false;
  let deleting = false;

  App.page('delete', {
    render(el) {
      el.innerHTML = `${UI.nav({ title: '注销账号', cls: 'is-white' })}
        <div class="body del-body" data-scroll="main">
          <div class="del-warn">${UI.ic('info', 18)}<b>注销后账号无法恢复，请谨慎操作</b></div>
          <h3 class="del-hd">注销后会被永久删除的内容</h3>
          <div class="del-list">${delItems().map(([t, d]) => `<div class="del-it"><b>${t}</b><span>${d}</span></div>`).join('')}</div>
          <h3 class="del-hd">注意事项</h3>
          <ul class="del-notes">${delNotes().map((n) => `<li>${n}</li>`).join('')}</ul>
          <button class="del-check ${delAgree ? 'is-on' : ''}" data-act="agree" role="checkbox" aria-checked="${delAgree}"><i>${UI.ic('check', 14)}</i>我已阅读并了解以上内容</button>
          <button class="btn btn-danger btn-lg btn-block del-go" data-act="apply" ${delAgree ? '' : 'disabled'}>申请注销</button>
          <div class="bottom-space"></div>
        </div>`;
    },
    leave() { delAgree = false; delSnap = null; },
    act: {
      agree: () => { delAgree = !delAgree; App.refresh('delete'); },
      apply: () => startDelete(),
    },
  });

  /** 申请注销：按顺序检查，前面通过了才进入后面的。返回 Promise<boolean>（是否注销了） */
  async function startDelete() {
    if (!ok() || deleting) return false;
    if (window.Battle && Battle.active && Battle.active()) { UI.toast('你有一局正在进行，先下完这局'); return false; }
    // 在好友房里、对局还没开始：注销会退出房间
    const inRoom = !!(window.Rooms && Rooms.current && Rooms.current());
    if (inRoom) {
      const k = await UI.dialog({
        title: '你还在好友房里',
        text: '注销后会退出房间，房间里的其他人会看到你已离开。',
        buttons: [{ label: '再想想', key: 'no', cls: 'btn-ghost' }, { label: '继续注销', key: 'go' }],
        row: true,
      });
      if (k !== 'go') return false;
    }
    // 有没领取的签到或任务奖励：只提醒、不拦截
    const left = rewardsLeft();
    if (left > 0) {
      const k = await UI.dialog({
        title: '还有奖励没有领取',
        text: `你还有 ${left} 项签到或任务奖励没有领取，注销后会作废。`,
        buttons: [{ label: '去领取', key: 'claim' }, { label: '仍要注销', key: 'on', cls: 'btn-ghost' }],
      });
      if (k === 'claim') { App.go('tasks'); return false; }
      if (k !== 'on') return false;
    }
    if (offline()) { UI.toast(NET); return false; }
    if (!(await verifyIdentity())) return false;
    if (!(await finalConfirm())) return false;
    deleting = true;
    try {
      if (inRoom) { try { if (Rooms.exitRoom) Rooms.exitRoom(); } catch (_) { /* 忽略 */ } }
      await doDelete();
    } finally { deleting = false; }
    return true;
  }

  /** 身份验证：三方账号重新授权一次（必须是当前绑定的账号），邮箱账号输验证码，游客只做最终确认 */
  function verifyIdentity() {
    const a = Store.s.auth;
    return new Promise((resolve) => {
      const cb = { mode: 'verify', done: () => resolve(true), cancel: () => resolve(false) };
      if (!a || a.by === 'guest') resolve(true);
      else if (a.by === 'google') google(cb);
      else if (a.by === 'facebook') facebook(cb);
      else if (a.by === 'apple') apple(cb);
      else emailVerify(a.email, resolve);
    });
  }

  /** 邮箱账号注销前的验证码：规则和注册一样（6 位、60 秒重发、10 分钟有效），演示里用一条新邮件通知送达 */
  function emailVerify(email, resolve) {
    const mask = email.replace(/^(.)[^@]*(@.+)$/, '$1***$2');
    let sent = null;
    let left = 0;
    let timer = 0;
    let done = false;
    const c = UI.sheet({
      title: '验证邮箱',
      sub: `验证码将发送到 ${mask}`,
      html: `<div class="dv">
        <div class="em-field" data-f="code"><div class="em-box"><input class="em-in dv-code" inputmode="numeric" autocomplete="one-time-code" placeholder="6位数字" maxlength="6"><button type="button" class="em-send dv-send" data-act="send">获取验证码</button></div><em class="em-err"></em></div>
        <button class="btn btn-primary btn-lg btn-block dv-next" data-act="next">验证</button>
      </div>`,
      onClose: () => { clearInterval(timer); if (!done) resolve(false); },
      acts: {
        send: (el) => {
          if (left) return;
          const lim = rateLimit(email);
          if (lim) { setErr(lim); return; }
          const code = String(UI.rand(100000, 999999));
          sent = { code, at: Date.now(), tries: 0 };
          sendLog[email].push(Date.now());
          left = RESEND;
          el.disabled = true;
          el.textContent = `${left}秒后重发`;
          clearInterval(timer);
          timer = setInterval(() => {
            left = Math.max(0, left - 1);
            el.disabled = left > 0;
            el.textContent = left ? `${left}秒后重发` : '重新获取';
            if (!left) clearInterval(timer);
          }, 1000);
          setErr('');
          UI.toast(`验证码已发送到 ${mask}`);
          setTimeout(() => UI.notify({
            force: true, img: `${IMG}brand/app-icon.png`, title: `新邮件 · Soulgame 注销验证码：${code}`, text: '10分钟内有效，不是本人操作请忽略', btn: '填入', ms: 8000,
            onTap: () => { const i = c.$('.dv-code'); if (i && !done) { i.value = code; setErr(''); } },
          }), 1200);
        },
        next: async (el) => {
          const v = c.$('.dv-code').value.trim();
          if (!sent) { setErr('先获取验证码'); return; }
          if (!/^\d{6}$/.test(v)) { setErr('请输入6位验证码'); return; }
          if (sent.tries >= 5) { setErr('验证码错误次数太多，请重新获取'); return; }
          if (Date.now() - sent.at > CODE_TTL) { setErr('验证码过期了，请重新获取'); return; }
          if (v !== sent.code) { sent.tries += 1; setErr(sent.tries >= 5 ? '验证码错误次数太多，请重新获取' : '验证码不对，请看看邮件'); return; }
          done = true;
          el.disabled = true;
          el.innerHTML = '<i class="gg-spin is-white"></i>请稍候…';
          await UI.sleep(600);
          c.close();
          resolve(true);
        },
      },
    });
    c.$('.dv-code').addEventListener('input', () => setErr(''));
    function setErr(msg) {
      const f = c.$('.em-field');
      f.classList.toggle('is-err', !!msg);
      f.querySelector('.em-err').textContent = msg;
      if (msg) Sfx.play('error');
    }
  }

  /** 最终确认：“确定注销”先倒计时 5 秒，防止误触 */
  function finalConfirm() {
    let timer = 0;
    return UI.dialog({
      title: '确定注销账号？',
      text: '注销后无法恢复，账号和所有数据都会被删除。',
      x: false,
      row: true,
      buttons: [{ label: '再想想', key: 'cancel', cls: 'btn-ghost' }, { label: '确定注销（5）', key: 'ok', cls: 'btn-danger' }],
      onOpen: (c) => {
        const b = c.panel.querySelector('[data-key="ok"]');
        let n = 5;
        b.disabled = true;
        timer = setInterval(() => {
          n -= 1;
          if (n > 0) { b.textContent = `确定注销（${n}）`; return; }
          clearInterval(timer);
          b.textContent = '确定注销';
          b.disabled = false;
        }, 1000);
      },
    }).then((k) => { clearInterval(timer); return k === 'ok'; });
  }

  /** 提交注销：释放这个账号关联的三方账号和邮箱（之后可以重新注册），清除本机数据，回到登录页并提示 */
  async function doDelete() {
    const s = Store.s;
    const a = s.auth;
    UI.open({ type: 'dialog', closable: false, html: '<div class="del-wait"><i class="gg-spin"></i>正在注销…</div>' });
    await UI.sleep(900);
    Store.clearLive();
    snapDel(s.owner);
    const accounts = { ...s.accounts };
    if (a && a.by === 'email') delete accounts[a.email];
    const linked = (s.linked || []).filter((x) => !a || x !== a.id);
    Store.reset(keep({
      accounts,
      linked,
      appleHide: a && a.by === 'apple' ? false : !!s.appleHide,
      demoGone: !!s.demoGone || !!(a && a.by === 'email' && a.email === DEMO.email),
      flash: '账号已注销',
    }));
  }

  window.Auth = {
    ok, isGuest, label, logout, switchAccount, bind, platform, setPlatform, isIOS, isAndroid, showApple,
    remove: () => App.go('delete'),
    by: () => (Store.s.auth ? Store.s.auth.by : ''),
    onEnter: (fn) => { enterFns.push(fn); if (entered) fn(); },
    ICON,
  };
})();
