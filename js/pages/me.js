/**
 * 1.1 我的：我的页（4.22）、编辑资料（4.23）、战绩（4.24）、钱包（4.25）、背包（4.21）、黑名单（4.26）、
 * 设置（4.27，含演示调试）、禁言与处罚的客户端表现（4.28）
 * 没有会员、通话、充值、广告、等级段位
 */
(() => {
  'use strict';
  const IMG = D.IMG;
  const pad = (n) => String(n).padStart(2, '0');
  const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const mdOf = (d) => `${d.getMonth() + 1}月${d.getDate()}日`;
  /** 收支明细的时间：刚刚 / N分钟前 / N小时前 / 11月17日 21:08 / 2025年11月17日 21:08 */
  const ago = (t) => {
    const s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return '刚刚';
    if (s < 3600) return `${Math.floor(s / 60)}分钟前`;
    if (s < 86400) return `${Math.floor(s / 3600)}小时前`;
    const d = new Date(t);
    const md = `${mdOf(d)} ${hm(d)}`;
    return d.getFullYear() === new Date().getFullYear() ? md : `${d.getFullYear()}年${md}`;
  };
  /** 对局记录的时间：今天 21:08 / 昨天 21:08 / 11月16日 21:08 / 2025年11月16日 */
  const dayTime = (t) => {
    const d = new Date(t);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (t >= today) return hm(d);
    if (t >= today - 86400000) return `昨天 ${hm(d)}`;
    return d.getFullYear() === now.getFullYear() ? `${mdOf(d)} ${hm(d)}` : `${d.getFullYear()}年${mdOf(d)}`;
  };
  /** 胜率：还没有对局时显示“—” */
  const rateText = (w, g) => (g ? `${Math.round((w / g) * 100)}%` : '—');
  /** 游戏时长：不到 1 小时“N分钟”；1 小时及以上“N小时”，保留 1 位小数、向下取整，去掉末尾的“.0” */
  const playTime = (sec) => {
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}分钟`;
    return `${String(Math.floor(sec / 360) / 10).replace(/\.0$/, '')}小时`;
  };
  /* ---------- 昵称、签名：按“用户看到的一个字”计数，一个 emoji 算 1 个；不支持换行 ---------- */
  const BIO_MAX = 60;
  const NAME_MAX = 20;
  const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : null;
  const chars = (str) => (segmenter ? [...segmenter.segment(str)].map((x) => x.segment) : Array.from(str));
  const bioLen = (str) => chars(str).length;
  const clip = (str, n) => chars(str).slice(0, n).join('');
  /** 对局记录右侧：这一局的金币净变化（赢了 +N，输了 -N，平局退还底注） */
  function matchVal(m) {
    const n = m.coins || 0;
    if (!n) return m.draw ? `<i>${UI.cur('coins', 14)}退还底注</i>` : '';
    return `<i class="${n > 0 ? 'is-up' : 'is-down'}">${UI.cur('coins', 14)}${n > 0 ? '+' : '-'}${UI.fmt(Math.abs(n))}金币</i>`;
  }

  /* ---------- 内容检查（演示：正式产品由服务端词库检查，含印尼语词库） ---------- */
  const CONTACT = [/https?:\/\//i, /www\./i, /\.(com|net|org|cn|io|me|id)\b/i, /(微信|vx|wechat|whatsapp|telegram|t\.me|line\s?id|instagram|ig[:：])/i, /[\w.+-]+@[\w-]+\.[\w.]+/];
  const EXTRA_BAD = [/(赌博|色情|代练|外挂|judi\s?online|slot\s?gacor|pinjol)/i];
  const FAKE_OFFICIAL = [/(官方|客服|管理员|official|soulgame\s?(team|staff))/i];
  const norm = (str) => String(str).toLowerCase().replace(/[\s.\-_*]+/g, '');
  /** 敏感词（D.badWords）、联系方式、网址、长数字串；昵称额外检查冒充官方 */
  function badText(str, nick) {
    const n = norm(str);
    if ((D.badWords || []).some((w) => n.includes(norm(w)))) return true;
    if ([...CONTACT, ...EXTRA_BAD].some((re) => re.test(str))) return true;
    if (/\d{9,}/.test(String(str).replace(/[\s-]/g, ''))) return true;
    return !!nick && FAKE_OFFICIAL.some((re) => re.test(str));
  }
  /** 当前是否被禁言：Store.s.mute = { until, id }（演示调试里设置，聊天页和房间页读同一个字段） */
  const isMuted = () => { const m = Store.s.mute; return !!m && (typeof m === 'object' ? !m.until || m.until > Date.now() : true); };
  const DEF_AV = `${IMG}avatars/happy.jpg`;
  /** 12 个系统头像，第一个是默认头像 */
  const SYS_AV = ['happy', 'chloe', 'ethan', 'george', 'hana', 'isabella', 'jade', 'leo', 'olivia', 'priya', 'ruby', 'zoe'].map((n) => `${IMG}avatars/${n}.jpg`);
  const COOL_DAYS = 7;
  /** 昵称冷却：还要几天可以再改（0 表示可以改）。用“演示里的第几天”算，设置 → 演示调试的“跳到下一天”会让它减少 */
  const nameLeft = () => { const u = Store.s.user; return u.nameDay ? Math.max(0, COOL_DAYS - (Store.s.day - u.nameDay)) : 0; };
  const myAv = (src, size, frame) => `<span class="av ${frame ? 'has-frame' : ''}" style="--s:${size}px"><img class="av-img" src="${src}" alt="">${frame ? UI.frame(frame) : ''}</span>`;
  const bind = () => { if (window.Auth && Auth.bind) Auth.bind(); else UI.toast('演示不包含绑定账号'); };
  const official = (text) => { if (Store.official) Store.official(text); else if (window.Social && Social.official) Social.official(text); };
  const copyId = (id) => {
    try { if (navigator.clipboard) navigator.clipboard.writeText(String(id)).catch(() => {}); } catch (_) { /* 剪贴板不可用时只提示 */ }
    UI.toast(`已复制ID ${id}`);
  };

  /* ================= 我的页（4.22） ================= */
  App.page('me', {
    render(el) {
      const s = Store.s;
      const guest = window.Auth && Auth.isGuest && Auth.isGuest();
      const reqN = s.requests.length;
      const blkN = (s.blocked || []).length;
      const g = s.record.games;
      const row = (go, ic, label, val, extra = '') => `<button class="cell" ${go}><span class="cell-ic">${UI.ic(ic, 21)}</span><span class="cell-main">${label}</span>${val ? `<span class="cell-val">${val}</span>` : ''}${extra}${UI.ic('right', 18, 'cell-arrow')}</button>`;
      el.innerHTML = `
        <div class="me-bg" style="background:${UI.bg(s.equip.bg)}"><i></i></div>
        <header class="me-top safe-top">
          <button class="icon-btn" data-go="edit" aria-label="编辑资料">${UI.ic('edit', 21)}</button>
          <button class="icon-btn" data-go="settings" aria-label="设置">${UI.ic('gear', 22)}</button>
        </header>
        <div class="body me-body" data-scroll="main">
          <div class="me-card">
            <div class="me-av">${UI.av('me', 92)}</div>
            <h1><span class="me-name">${UI.esc(s.user.name)}</span></h1>
            <button class="me-id" data-act="copy">ID ${s.user.uid} ${UI.ic('copy', 13)}</button>
            ${s.user.bio ? `<p class="me-bio">${UI.esc(s.user.bio)}</p>` : '<button class="me-bio is-empty" data-go="edit">写一句个性签名吧</button>'}
          </div>
          ${guest ? `<button class="me-guest" data-act="bind"><span class="me-guest-ic">${UI.ic('user', 20)}</span>
            <span class="me-guest-m"><b>你正在使用游客账号</b><small>绑定账号，换手机也不会丢进度</small></span><span class="me-guest-btn">去绑定</span></button>` : ''}
          <div class="me-coin">
            <button class="me-coin-hit" data-go="wallet" aria-label="收支明细"></button>
            <span class="me-coin-ic">${UI.cur('coins', 46)}</span>
            <span class="me-coin-m"><small>我的金币</small>${UI.bind('coins', 'me-coin-n')}<em>收支明细 ${UI.ic('right', 12)}</em></span>
          </div>
          <button class="me-rec card" data-go="stats" aria-label="战绩">
            <span><b>${UI.fmt(g)}</b>对局</span><span><b>${UI.fmt(s.record.wins)}</b>胜场</span><span><b>${rateText(s.record.wins, g)}</b>胜率</span>${UI.ic('right', 18, 'cell-arrow')}
          </button>
          <div class="cells me-cells">
            ${row('data-go="bag" data-kind="frame"', 'bag', '背包', `${Store.ownedCount()}件`)}
            ${row('data-go="wallet"', 'wallet', '钱包与明细', '')}
            ${row('data-act="friends"', 'users', '好友', `${s.friends.length}人`, reqN ? `<i class="count me-req">${reqN > 99 ? '99+' : reqN}</i>` : '')}
            ${row('data-go="shop"', 'gift', '商城', '装扮')}
            ${row('data-go="blocks"', 'ban', '黑名单', blkN ? `${blkN}人` : '')}
            ${row('data-go="settings"', 'gear', '设置', '')}
          </div>
          <div class="bottom-space"></div>
        </div>
        ${UI.tabbar('me')}`;
    },
    back() { App.tab('play'); return false; },
    act: {
      copy: () => copyId(Store.s.user.uid),
      bind,
      friends: () => App.tab('chat', { seg: 'friends' }),
    },
  });

  /* ================= 编辑资料（4.23） =================
   * 改的内容先放在草稿 ed 里，点“保存”才一起提交；去背包换头像框再回来，草稿还在。
   */
  let ed = null; // { p, name, bio, bg, avatar, err: { name, bio } }
  const edDirty = () => {
    if (!ed) return false;
    const u = Store.s.user;
    return ed.name.trim() !== u.name || ed.bio.trim() !== (u.bio || '') || ed.bg !== Store.s.equip.bg || ed.avatar !== (u.avatar || DEF_AV);
  };
  const edPage = () => document.querySelector('.page[data-page="edit"]');
  /** 输入整理：回车无效，换行换成空格，超过上限截掉；输入后清掉这一项的红字 */
  const tidyOf = (ta, n, max, key) => () => {
    let v = ta.value.replace(/[\r\n]+/g, ' ');
    if (bioLen(v) > max) v = clip(v, max);
    if (v !== ta.value) ta.value = v;
    ed[key] = v;
    ed.err[key] = '';
    n.textContent = `${bioLen(v)}/${max}`;
    const e = ta.closest('.ed-sec').querySelector('.ed-err');
    if (e) e.remove();
    if (key === 'name') { const b = edPage().querySelector('.ed-prev b'); if (b) b.textContent = v.trim() || ' '; }
  };
  App.page('edit', {
    render(el, p) {
      const s = Store.s;
      if (!ed || ed.p !== p) ed = { p, name: s.user.name, bio: s.user.bio || '', bg: s.equip.bg, avatar: s.user.avatar || DEF_AV, err: {} };
      const left = nameLeft();
      const err = (k) => (ed.err[k] ? `<p class="ed-err">${ed.err[k]}</p>` : '');
      el.innerHTML = `${UI.nav({ title: '编辑资料', cls: 'is-white', right: '<button class="btn btn-primary btn-sm" data-act="save">保存</button>' })}
        <div class="body ed-body" data-scroll="main">
          <div class="ed-prev" style="background:${UI.bg(ed.bg)}">${myAv(ed.avatar, 72, s.equip.frame)}<b>${UI.esc(ed.name.trim() || ' ')}</b></div>
          <div class="ed-sec"><h3>头像</h3><button class="cell card" data-act="avatar"><span class="cell-ic">${myAv(ed.avatar, 40, false)}</span><span class="cell-main">更换头像</span>${UI.ic('right', 18, 'cell-arrow')}</button></div>
          <div class="ed-sec"><h3>昵称</h3>
            <div class="ed-nm ${left ? 'is-lock' : ''}"><input class="ed-name" type="text" value="${UI.esc(ed.name)}" placeholder="请输入昵称" enterkeyhint="done" ${left ? 'disabled' : ''}>${left ? '<button class="ed-nm-hit" data-act="nameLock" aria-label="昵称冷却中"></button>' : `<span class="ed-n2">${bioLen(ed.name)}/${NAME_MAX}</span>`}</div>
            ${left ? `<p class="ed-tip">昵称每7天可以修改1次，还有${left}天可以再改</p>` : ''}${err('name')}</div>
          <div class="ed-sec"><h3>展示 ID</h3><button class="cell card ed-uid" data-act="copy"><span class="cell-main">${s.user.uid}</span>${UI.ic('copy', 16, 'cell-arrow')}</button></div>
          <div class="ed-sec"><h3>个性签名</h3><textarea class="ed-bio" rows="3" placeholder="写一句个性签名吧">${UI.esc(ed.bio)}</textarea><span class="ed-n">${bioLen(ed.bio)}/${BIO_MAX}</span>${err('bio')}</div>
          <div class="ed-sec"><h3>主页背景</h3><div class="ed-bgs">${Object.entries(D.bgs).map(([id, b]) => {
            const own = Store.owns('bg', id);
            return `<button class="ed-bg ${id === ed.bg ? 'is-on' : ''} ${own ? '' : 'is-lock'}" data-act="bg" data-id="${id}"><span style="background:${b.css}"></span><b>${b.name}</b>${own ? '' : `<i>${UI.ic('lock', 12)} ${b.price}</i>`}</button>`;
          }).join('')}</div>
          <p class="ed-tip">${UI.ic('info', 14)} 未解锁的背景可以在商城用金币购买。</p></div>
          <div class="ed-sec"><h3>头像框</h3><button class="cell card" data-go="bag" data-kind="frame"><span class="cell-ic">${UI.av('me', 34)}</span><span class="cell-main">${s.equip.frame && D.frames[s.equip.frame] ? D.frames[s.equip.frame].name : '未佩戴头像框'}<small>去背包更换</small></span>${UI.ic('right', 18, 'cell-arrow')}</button></div>
          <div class="bottom-space"></div>
        </div>`;
      const wire = (inp, n, max, key) => {
        const tidy = tidyOf(inp, n, max, key);
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
        inp.addEventListener('input', (e) => { if (e.isComposing) return; tidy(); });
        inp.addEventListener('compositionend', tidy);
      };
      wire(el.querySelector('.ed-bio'), el.querySelector('.ed-n'), BIO_MAX, 'bio');
      const nm = el.querySelector('.ed-name');
      if (nm && !left) wire(nm, el.querySelector('.ed-n2'), NAME_MAX, 'name');
    },
    back() {
      if (!edDirty()) { ed = null; return true; }
      UI.confirm({ title: '放弃修改？', text: '你改的内容还没有保存。', ok: '放弃', cancel: '继续编辑', danger: true })
        .then((yes) => { if (yes) { ed = null; App.pop(); } });
      return false;
    },
    act: {
      copy: () => copyId(Store.s.user.uid),
      nameLock: () => UI.toast(`昵称每7天只能修改1次，还有${nameLeft()}天可以再改`),
      /** 选择头像弹层：只有系统头像（12 个）；第三方头像登录的账号第一格是“当前头像” */
      avatar: () => {
        const cur = Store.s.user.avatar || DEF_AV;
        const third = SYS_AV.includes(cur) ? '' : cur;
        const list = third ? [third, ...SYS_AV] : SYS_AV;
        let pick = ed.avatar;
        const c = UI.sheet({
          title: '选择头像',
          html: `<div class="av-grid">${list.map((src, i) => `<button class="av-pick ${src === pick ? 'is-on' : ''}" data-act="pick" data-src="${src}"><img src="${src}" alt="" onerror="this.parentNode.disabled=true;this.style.visibility='hidden'">${third && i === 0 ? '<em>当前头像</em>' : ''}<i>${UI.ic('check', 14)}</i></button>`).join('')}</div>`,
          foot: '<button class="btn btn-primary btn-lg btn-block" data-act="ok">确定</button>',
          acts: {
            pick: (b) => {
              pick = b.dataset.src;
              document.querySelectorAll('.av-pick').forEach((x) => x.classList.toggle('is-on', x === b));
            },
            ok: () => { c.close(); ed.avatar = pick; App.refresh('edit'); },
          },
        });
      },
      bg: (el) => {
        const id = el.dataset.id;
        if (!Store.owns('bg', id)) {
          UI.dialog({ title: `${D.bgs[id].name}未解锁`, text: `去商城花${UI.cur('coins', 15)}${D.bgs[id].price}金币就能获得。`, buttons: [{ label: '去商城', key: 'shop' }, { label: '取消', key: 'no', cls: 'btn-ghost' }] })
            .then((k) => {
              if (k !== 'shop') return;
              // 买到后回到编辑资料，自动选中这个背景，点“保存”生效
              if (window.Shop && Shop.openItem) Shop.openItem('bg', id, { onBought: () => { if (ed) { ed.bg = id; App.refresh('edit'); } } });
              else App.go('shop');
            });
          return;
        }
        ed.bg = id;
        App.refresh('edit');
      },
      save: async () => {
        if (!edDirty()) { ed = null; App.back(); return; }
        const s = Store.s;
        const name = ed.name.replace(/\s+/g, ' ').trim();
        const bio = ed.bio.replace(/[\r\n]+/g, ' ').trim();
        const nameChanged = name !== s.user.name;
        const bioChanged = bio !== (s.user.bio || '');
        // 禁言：改昵称或签名整次保存失败（背景、头像框、头像可以改）
        if (isMuted() && (nameChanged || bioChanged)) { Sfx.play('error'); UI.toast('你正在被禁言，暂时不能修改昵称和个性签名'); return; }
        if (!name) { Sfx.play('error'); ed.err = { name: '请输入昵称' }; UI.toast('请输入昵称'); App.refresh('edit'); return; }
        ed.err = {};
        if (nameChanged && badText(name, true)) ed.err.name = '昵称包含不适合展示的内容，请修改';
        if (bioChanged && bio && badText(bio)) ed.err.bio = '签名包含不适合展示的内容，请修改';
        if (ed.err.name || ed.err.bio) {
          Sfx.play('error');
          UI.toast(ed.err.name || ed.err.bio);
          App.refresh('edit');
          return;
        }
        if (nameChanged) {
          const ok = await UI.confirm({ title: '确定修改昵称？', text: `修改后${COOL_DAYS}天内不能再改昵称。`, ok: '确定', cancel: '再想想' });
          if (!ok) return;
          s.user.name = name;
          s.user.nameDay = s.day;
        }
        s.user.bio = bio;
        if (ed.avatar === DEF_AV) delete s.user.avatar; else s.user.avatar = ed.avatar;
        if (ed.bg !== s.equip.bg) Store.equip('bg', ed.bg); else Store.emit('profile');
        ed = null;
        UI.toast('资料已保存');
        App.pop(); // 确认弹窗刚关，直接出栈回到上一页
      },
    },
  });

  /* ================= 钱包与收支明细（4.25） =================
   * 筛选：全部 / 收入 / 支出；余额和金额都显示完整数字；只显示最近 90 天，一页 20 条，滑到底加载下一页
   * 没有充值、会员、通话、离线收益、广告类型
   */
  const WL_PAGE = 20;
  const WL_DAYS = 90;
  let wlShown = WL_PAGE;
  const wlBody = () => document.querySelector('.page[data-page="wallet"] [data-scroll="main"]');
  App.page('wallet', {
    render(el, p) {
      const s = Store.s;
      if (p !== this._p) { this._p = p; wlShown = WL_PAGE; }
      const f = ['in', 'out'].includes(p.f) ? p.f : 'all';
      const since = Date.now() - WL_DAYS * 86400000;
      const logs = s.log.filter((x) => x.cur === 'coins' && x.t >= since && (f === 'all' || (f === 'in' ? x.n > 0 : x.n < 0)));
      const page = logs.slice(0, wlShown);
      const more = logs.length > page.length;
      const tabs = [['all', '全部'], ['in', '收入'], ['out', '支出']];
      el.innerHTML = `${UI.nav({ title: '钱包', cls: 'is-white' })}
        <div class="body wl-body" data-scroll="main">
          <div class="wl-sum">
            <div><span>${UI.cur('coins', 26)}金币</span>${UI.bind('coins', '', { full: true })}</div>
          </div>
          <p class="wl-rule">金币：用于对局入场金币和购买装扮，赢了拿走奖池，做任务、签到也能领。金币不能提现，也不能兑换现金。</p>
          <div class="pills wl-tabs">${tabs.map(([id, label]) => `<button class="pill ${id === f ? 'is-active' : ''}" data-act="f" data-f="${id}">${label}</button>`).join('')}</div>
          <div class="wl-list">${page.length ? page.map((x) => `<div class="wl-row">${UI.cur(x.cur, 30)}<span class="row-main"><b>${UI.esc(x.note)}</b><span>${ago(x.t)}</span></span><em class="${x.n > 0 ? 'is-in' : 'is-out'}">${x.n > 0 ? '+' : '-'}${UI.fmtFull(Math.abs(x.n))}</em></div>`).join('')
            : UI.empty('还没有收支记录')}</div>
          ${more ? '<p class="wl-end">加载中…</p>' : page.length ? `<p class="wl-end">只显示最近 ${WL_DAYS} 天的记录</p>` : ''}
          <div class="bottom-space"></div>
        </div>`;
      if (more) {
        const body = el.querySelector('.wl-body');
        const onScroll = () => {
          if (body.scrollTop + body.clientHeight < body.scrollHeight - 120) return;
          body.removeEventListener('scroll', onScroll);
          wlShown += WL_PAGE;
          setTimeout(() => App.refresh('wallet'), 250);
        };
        body.addEventListener('scroll', onScroll, { passive: true });
      }
    },
    act: {
      f: (el) => {
        App.params('wallet').f = el.dataset.f;
        wlShown = WL_PAGE;
        App.refresh('wallet');
        const b = wlBody();
        if (b) b.scrollTop = 0;
      },
    },
  });
  // 停留在钱包页时金币有变化：余额马上更新，列表顶部插入新的一行
  Store.on((type) => { if (type === 'wallet' && App.top() === 'wallet') App.refresh('wallet'); });

  /* ================= 背包（4.21） =================
   * 第一个格子固定（不戴头像框 / 经典 / 极光），其余按获得时间倒序；新获得的标“新”，装备后或离开背包时消失
   * Store.s.bagSeen：每类已经看过的装扮 id；没看过的就是“新”
   */
  const KINDS = [['frame', '头像框'], ['bubble', '气泡'], ['bg', '背景']];
  const DEF = { frame: null, bubble: 'default', bg: 'aurora' };
  const HINT = { frame: '买到或领到的头像框会放在这里', bubble: '买到的气泡会放在这里', bg: '买到的背景会放在这里' };
  let visited = new Set();
  const seen = (kind) => { const s = Store.s; s.bagSeen = s.bagSeen || { frame: [], bubble: [], bg: [] }; return (s.bagSeen[kind] = s.bagSeen[kind] || []); };
  const isNew = (kind, id) => !!id && id !== DEF[kind] && !seen(kind).includes(id);
  const markSeen = (kind, id) => { if (id && !seen(kind).includes(id)) { seen(kind).push(id); Store.save(); } };
  const markAll = () => KINDS.forEach(([k]) => Store.s.owned[k].forEach((id) => markSeen(k, id)));
  // 买了直接装备的不显示“新”
  Store.on((type, meta) => { if (type === 'equip' && meta && meta.id) markSeen(meta.kind, meta.id); });
  App.page('bag', {
    render(el, p) {
      const s = Store.s;
      const kind = KINDS.some(([k]) => k === p.kind) ? p.kind : 'frame';
      visited.add(kind);
      const cat = Store.catalog(kind);
      const rest = s.owned[kind].filter((id) => cat[id] && id !== DEF[kind]).reverse();
      const list = [DEF[kind], ...rest];
      const card = (id) => {
        const eq = (s.equip[kind] || null) === id;
        const prev = kind === 'frame' ? UI.av('me', 64, { frame: id || false }) : kind === 'bubble' ? `<span class="sh-bub ${UI.bubble(id)}">好棋！👋</span>` : `<span class="sh-bgprev" style="background:${UI.bg(id)}"></span>`;
        const name = id ? cat[id].name : '不戴头像框';
        const st = eq ? `${UI.ic('check', 12)} 使用中` : id === null || id === DEF[kind] ? '默认' : '点击装备';
        return `<button class="sh-item ${eq ? 'is-eq' : ''}" data-act="equip" data-kind="${kind}" data-id="${id || ''}">${isNew(kind, id) ? '<i class="bag-new">新</i>' : ''}<span class="sh-prev is-${kind}">${prev}</span><b>${name}</b><span class="sh-state ${eq ? 'is-eq' : ''}">${st}</span></button>`;
      };
      const dot = (k) => (!visited.has(k) && s.owned[k].some((id) => isNew(k, id)) ? '<i class="bag-dot"></i>' : '');
      el.innerHTML = `${UI.nav({ title: '背包', cls: 'is-white' })}
        <div class="seg bag-seg">${KINDS.map(([k, label]) => `<button class="seg-it ${k === kind ? 'is-active' : ''}" data-act="kind" data-k="${k}">${label}${dot(k)}</button>`).join('')}</div>
        <div class="body bag-body" data-scroll="main"><div class="sh-grid">${list.map(card).join('')}</div>
          ${list.length === 1 ? `<p class="bag-hint">${HINT[kind]}</p>` : ''}
          <button class="bag-more" data-go="shop" data-t="decor">${UI.ic('gift', 18)} 去商城获取更多</button>
          <div class="bottom-space"></div></div>`;
    },
    leave() { markAll(); visited = new Set(); },
    act: {
      kind: (el) => { App.params('bag').kind = el.dataset.k; App.refresh('bag'); },
      equip: (el) => {
        const kind = el.dataset.kind;
        const id = el.dataset.id || null;
        markSeen(kind, id);
        if ((Store.s.equip[kind] || null) === id) { App.refresh('bag'); return; }
        if (!Store.equip(kind, id)) return;
        Sfx.play('tap');
        UI.toast(id && id !== DEF[kind] ? `${Store.catalog(kind)[id].name}已装备` : kind === 'frame' ? '已卸下头像框' : '已恢复默认');
        App.refresh('bag');
      },
    },
  });

  /* ================= 战绩（4.24）：最近 50 局，真人对手可点，机器人局不可点，本地对战不计 ================= */
  App.page('stats', {
    render(el) {
      const s = Store.s;
      const list = s.history.filter((m) => !m.practice && m.mode !== 'local').slice(0, 50);
      const n = s.record.games;
      el.innerHTML = `${UI.nav({ title: '战绩', cls: 'is-white' })}
        <div class="body st-body" data-scroll="main">
          <div class="st-sum card"><span><b>${UI.fmt(n)}</b>对局</span><span><b>${UI.fmt(s.record.wins)}</b>胜场</span><span><b>${rateText(s.record.wins, n)}</b>胜率</span><span><b>${n ? playTime(s.cnt.all.seconds) : '—'}</b>游戏时长</span></div>
          <div class="sec-hd"><h2>最近对局</h2></div>
          <div class="st-list">${list.length ? list.map((m) => {
            const P = D.people[m.vs];
            const bot = !!m.bot || !!(P && P.ai);
            const st = m.stake && D.stake[m.stake];
            const how = m.mode === 'room' ? '好友房' : st ? st.name : '';
            const tap = !!P && !bot && !P.local && m.vs !== 'me';
            const gm = D.game[m.game] || D.game[D.GAME] || Object.values(D.game)[0];
            return `<div class="st-row ${tap ? 'is-tap' : ''}" ${tap ? `data-go="profile" data-uid="${m.vs}"` : ''}><img src="${gm ? gm.icon : ''}" alt="">
              <span class="row-main"><b>VS ${UI.esc(P ? P.name : m.name || '玩家')}</b><span>${m.ts ? dayTime(m.ts) : m.t}${how ? ` · ${how}` : ''}</span></span>
              <em class="${m.win ? 'is-win' : m.draw ? '' : 'is-lose'}">${m.win ? '胜利' : m.draw ? '平局' : '失败'}</em>${matchVal(m)}</div>`;
          }).join('') : `${UI.empty('还没有对局记录')}<div class="st-go"><button class="btn btn-primary btn-md" data-act="play">去开一局</button></div>`}</div>
          <div class="bottom-space"></div>
        </div>`;
    },
    act: {
      play: () => App.tab('play'),
    },
  });

  /* ================= 设置（4.27）：含账号区、通知开关和“演示调试”（只有原型有） ================= */
  const LANGS = ['Bahasa Indonesia', 'English'];
  const VERSION = '1.1.0';
  const by = () => (window.Auth && Auth.by ? Auth.by() : 'guest') || 'guest';
  const fmtMute = (t) => { const d = new Date(t); return `${mdOf(d)} ${hm(d)}`; };
  App.page('settings', {
    render(el) {
      const st = Store.s.settings;
      const lang = LANGS.includes(st.lang) ? st.lang : LANGS[0];
      const guest = by() === 'guest';
      const ICON = (window.Auth && Auth.ICON) || {};
      const accIc = guest ? UI.ic('user', 20) : by() === 'email' ? UI.ic('mail', 20) : (ICON[by()] || UI.ic('user', 20));
      const label = window.Auth && Auth.label ? Auth.label() : '游客 · 未绑定';
      const blkN = (Store.s.blocked || []).length;
      const muted = isMuted();
      const R = (window.Risk && Risk.s) || {};
      const aid = window.Shop && Shop.aidUsed ? `本账号已领 ${Shop.aidUsed()} / ${Shop.AID_MAX} 次，本设备合计 ${Shop.devUsed()} / ${Shop.AID_MAX} 次` : '每天 2 次，每次 300 金币';
      el.innerHTML = `${UI.nav({ title: '设置', cls: 'is-white' })}
        <div class="body set-body" data-scroll="main">
          <div class="set-hd">账号</div>
          <div class="cells">
            ${guest ? `<button class="cell set-acc" data-act="bind"><span class="set-acc-ic is-guest">${accIc}</span><span class="cell-main">账号与绑定<small>${UI.esc(label)}</small></span><span class="set-go">去绑定 ${UI.ic('right', 14)}</span></button>`
    : `<div class="cell set-acc"><span class="set-acc-ic is-${by()}">${accIc}</span><span class="cell-main">当前账号<small>${UI.esc(label)}</small></span><span class="cell-val">已登录</span></div>`}
            <button class="cell set-out" data-act="logout"><span class="cell-ic">${UI.ic('logout', 20)}</span><span class="cell-main">${guest ? '退出游客账号' : '退出登录'}</span></button>
            <button class="cell set-del" data-go="delete"><span class="cell-main">注销账号</span></button>
          </div>
          <div class="set-hd">资料与隐私</div>
          <div class="cells">
            <button class="cell" data-go="edit"><span class="cell-ic">${UI.ic('edit', 20)}</span><span class="cell-main">编辑资料</span><span class="cell-val set-clip">${UI.esc(Store.s.user.name)}</span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <button class="cell" data-go="blocks"><span class="cell-ic">${UI.ic('ban', 20)}</span><span class="cell-main">黑名单</span>${blkN ? `<span class="cell-val">${blkN}人</span>` : ''}${UI.ic('right', 18, 'cell-arrow')}</button>
          </div>
          <div class="set-hd">通用</div>
          <div class="cells">
            <button class="cell" data-act="lang"><span class="cell-ic">${UI.ic('globe', 20)}</span><span class="cell-main">语言</span><span class="cell-val">${UI.esc(lang)}</span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <div class="cell"><span class="cell-ic">${UI.ic('volume', 20)}</span><span class="cell-main">音效</span>${UI.toggle(st.sound, 'toggle', 'data-k="sound"')}</div>
          </div>
          <div class="set-hd">通知</div>
          <div class="cells">
            <div class="cell"><span class="cell-ic">${UI.ic('gamepad', 20)}</span><span class="cell-main">游戏邀请<small>好友邀请你一起玩时提醒</small></span>${UI.toggle(st.invite !== false, 'toggle', 'data-k="invite"')}</div>
            <div class="cell"><span class="cell-ic">${UI.ic('userPlus', 20)}</span><span class="cell-main">好友申请<small>有人想加你好友时提醒</small></span>${UI.toggle(st.friend !== false, 'toggle', 'data-k="friend"')}</div>
          </div>
          <div class="set-hd">关于</div>
          <div class="cells">
            <button class="cell" data-act="terms"><span class="cell-main">用户协议</span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <button class="cell" data-act="privacy"><span class="cell-main">隐私政策</span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <button class="cell" data-act="contact"><span class="cell-main">联系我们<small>发邮件给客服，会自动带上你的 ID 和版本号</small></span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <div class="cell"><span class="cell-main">版本</span><span class="cell-val">${VERSION}</span></div>
          </div>
          <div class="set-hd">演示调试（只有原型有，正式包没有）</div>
          <div class="cells set-demo">
            <button class="cell" data-act="seed"><span class="cell-ic">${UI.ic('users', 20)}</span><span class="cell-main">填充示例好友<small>变成有好友、好友申请、聊天记录和官方消息的老用户</small></span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <button class="cell" data-act="invite"><span class="cell-ic">${UI.ic('gamepad', 20)}</span><span class="cell-main">模拟被好友邀请<small>需要先有在线好友</small></span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <button class="cell" data-act="nextDay"><span class="cell-ic">${UI.ic('calendar', 20)}</span><span class="cell-main">跳到下一天<small>现在是第 ${Store.s.day} 天；签到、任务刷新，昵称冷却减 1 天</small></span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <button class="cell" data-act="skipBreak"><span class="cell-ic">${UI.ic('calendar', 20)}</span><span class="cell-main">跳过 1 天且今天没玩（演示断签）<small>今天没打完一局，直接到下一天：已签天数清零，进任务中心弹“签到已重置”</small></span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <button class="cell" data-act="nextDayPlayed"><span class="cell-ic">${UI.ic('calendar', 20)}</span><span class="cell-main">跳到下一天（今天已玩过）<small>先算今天打完一局，再到下一天：连续签到不断（今天没领的奖励作废）</small></span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <button class="cell" data-act="signPlayed"><span class="cell-ic">${UI.ic('calendar', 20)}</span><span class="cell-main">模拟今天已打完一局<small>${Store.signPlayed() ? '今天已算打完一局，可以去任务中心签到' : '不用真的打一局，直接解锁今天的签到'}</small></span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <button class="cell" data-act="signMin"><span class="cell-ic">${UI.ic('shield', 20)}</span><span class="cell-main">签到最短对局时长：${Store.signMinSec()} 秒<small>点击切换 0 / 3 / 10 / 30 秒；不够时长的对局不计入今天的签到（风控）</small></span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <button class="cell" data-act="coins"><span class="cell-ic">${UI.cur('coins', 20)}</span><span class="cell-main">金币清零<small>用于演示“金币不足”和免费补助</small></span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <button class="cell" data-act="aidReset"><span class="cell-ic">${UI.ic('gift', 20)}</span><span class="cell-main">重置今天的免费补助次数<small>${aid}</small></span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <button class="cell" data-act="mute"><span class="cell-ic">${UI.ic('mute', 20)}</span><span class="cell-main">${muted ? '解除禁言' : '模拟禁言（1 天）'}<small>${muted ? `现在被禁言至 ${fmtMute(Store.s.mute.until)}` : '不能发聊天文字、不能改昵称和签名'}</small></span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <button class="cell" data-act="clearName"><span class="cell-ic">${UI.ic('flag', 20)}</span><span class="cell-main">模拟昵称被后台清除<small>昵称重置为 SuperGamer，并收到官方消息</small></span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <button class="cell" data-act="ban"><span class="cell-ic">${UI.ic('info', 20)}</span><span class="cell-main">${R.banned ? '解除封号' : '模拟封号'}<small>${R.banned ? '现在设备上的账号是封禁状态' : '弹出封禁提示，并回到登录页'}</small></span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <div class="cell"><span class="cell-ic">${UI.ic('gift', 20)}</span><span class="cell-main">暂停新手礼包<small>后台一键开关，现在：${R.pauseGift ? '已暂停（新账号不发礼包）' : '正常发放'}</small></span>${UI.toggle(!!R.pauseGift, 'pauseGift')}</div>
            <div class="cell"><span class="cell-ic">${UI.ic('gift', 20)}</span><span class="cell-main">暂停免费补助<small>后台一键开关，现在：${R.pauseAid ? '已暂停（显示灰色提示）' : '正常发放'}</small></span>${UI.toggle(!!R.pauseAid, 'pauseAid')}</div>
            <button class="cell" data-act="scn"><span class="cell-ic">${UI.ic('shield', 20)}</span><span class="cell-main">风控场景<small>下次“开始游戏”创建新账号时生效：${window.Risk ? Risk.SCN[R.scn] : ''}</small></span>${UI.ic('right', 18, 'cell-arrow')}</button>
            <button class="cell set-reset" data-act="reset"><span class="cell-ic">${UI.ic('refresh', 20)}</span><span class="cell-main">重置演示<small>恢复成全新玩家，从登录页重新开始</small></span>${UI.ic('right', 18, 'cell-arrow')}</button>
          </div>
          <div class="bottom-space"></div>
        </div>`;
    },
    act: {
      bind,
      logout: () => { if (window.Auth && Auth.logout) Auth.logout(); else UI.toast('演示不包含退出登录'); },
      toggle: (el) => {
        const k = el.dataset.k;
        const cur = k === 'sound' ? !!Store.s.settings[k] : Store.s.settings[k] !== false; // 邀请、好友申请通知默认打开
        Store.s.settings[k] = !cur;
        Store.emit('settings');
        el.classList.toggle('is-on', !cur);
        el.setAttribute('aria-checked', String(!cur));
      },
      lang: () => {
        const cur = LANGS.includes(Store.s.settings.lang) ? Store.s.settings.lang : LANGS[0];
        const c = UI.sheet({
          title: '语言',
          html: `<div class="cells sheet-cells">${LANGS.map((l) => `<button class="cell" data-act="pick" data-l="${l}"><span class="cell-main">${l}</span>${l === cur ? UI.ic('check', 20, 'cell-ic') : ''}</button>`).join('')}</div>`,
          acts: {
            pick: (el) => {
              c.close();
              if (el.dataset.l === cur) return;
              Store.s.settings.lang = el.dataset.l;
              Store.save();
              App.refresh('settings');
              UI.toast('原型只有中文界面；印尼语和英语的文案见需求文档的翻译清单');
            },
          },
        });
      },
      terms: () => Legal.open('terms'),
      privacy: () => Legal.open('privacy'),
      contact: () => UI.toast('会打开邮件 app，收件人 xxx@soulgame.com，正文带展示 ID、app 版本和系统版本', 3200),
      /* ---------- 演示调试 ---------- */
      seed: () => {
        if (Store.seedFriends) Store.seedFriends();
        const sys = Store.s.chats.system;
        if (!sys || (sys.msgs || []).length < 2) official('你的好友申请已通过，快去和好友一起玩一局吧。');
        App.refresh('settings');
        UI.toast(`已填充示例好友：${Store.s.friends.length} 位好友、${Store.s.requests.length} 条好友申请`);
      },
      invite: () => { if (window.Social && Social.simInvite) Social.simInvite(); else UI.toast('演示不包含邀请'); },
      nextDay: () => { Store.nextDay(); App.refresh('settings'); UI.toast(`已跳到第 ${Store.s.day} 天`); },
      // 演示断签：今天一局都没打（清掉今天的达成），直接跨天
      skipBreak: () => {
        if (Store.s.signPlayedDay === Store.s.day) Store.s.signPlayedDay = 0;
        Store.nextDay();
        App.refresh('settings');
        UI.toast(`已跳到第 ${Store.s.day} 天（昨天没玩）`);
      },
      // 演示连续：先算今天打完一局，再跨天
      nextDayPlayed: () => {
        Store.s.signPlayedDay = Store.s.day;
        Store.nextDay();
        App.refresh('settings');
        UI.toast(`已跳到第 ${Store.s.day} 天（昨天已打完一局）`);
      },
      signPlayed: () => {
        Store.s.signPlayedDay = Store.s.day;
        Store.save();
        Store.emit('sign');
        App.refresh('settings');
        UI.toast('已模拟今天打完一局，可以去任务中心签到');
      },
      signMin: () => {
        const seq = [0, 3, 10, 30];
        const nx = seq[(seq.indexOf(Store.signMinSec()) + 1) % seq.length];
        Store.s.cfg = Object.assign({}, Store.s.cfg, { signMinSec: nx });
        Store.save();
        App.refresh('settings');
        UI.toast(`签到最短对局时长：${nx} 秒`);
      },
      coins: () => {
        if (Store.s.coins) Store.add('coins', -Store.s.coins, '系统调整');
        UI.toast('金币已清零');
      },
      aidReset: () => {
        Store.s.aid = { d: '', n: 0, day: 0, used: 0 };
        if (window.Risk) { Risk.s.aid = { d: '', n: 0 }; Risk.save(); }
        Store.save();
        App.refresh('settings');
        UI.toast('今天的免费补助次数已重置');
      },
      mute: () => {
        const s = Store.s;
        if (isMuted()) {
          s.mute = null;
          Store.save();
          official('你的禁言已解除，请文明交流。');
          App.refresh('settings');
          UI.toast('已解除禁言');
          return;
        }
        const until = Date.now() + 86400000;
        s.mute = { until, id: `MT-${String(Date.now()).slice(-6)}` };
        Store.save();
        official(`你的账号因辱骂和骚扰被禁言至${fmtMute(until)}。禁言期间不能聊天和修改资料。事件编号 ${s.mute.id}，如有疑问请联系客服。`);
        App.refresh('settings');
        UI.toast('已模拟禁言 1 天');
      },
      clearName: () => {
        const u = Store.s.user;
        u.name = 'SuperGamer';
        u.nameDay = null; // 后台重置不进入冷却期，可以马上再改
        ed = null;
        Store.emit('profile');
        official('你的昵称不符合社区规范，已被重置为 SuperGamer。你可以重新设置一个昵称。');
        App.refresh('settings');
        UI.toast('昵称已被后台重置为 SuperGamer');
      },
      pauseGift: () => { Risk.s.pauseGift = !Risk.s.pauseGift; Risk.save(); App.refresh('settings'); UI.toast(Risk.s.pauseGift ? '新手礼包已暂停，新账号不发' : '新手礼包恢复发放'); },
      pauseAid: () => { Risk.s.pauseAid = !Risk.s.pauseAid; Risk.save(); App.refresh('settings'); UI.toast(Risk.s.pauseAid ? '免费补助已暂停' : '免费补助恢复发放'); },
      scn: () => Risk.pickScn(() => App.refresh('settings')),
      ban: async () => {
        if (Risk.s.banned) { Risk.s.banned = false; Risk.save(); App.refresh('settings'); UI.toast('已解除封号'); return; }
        Risk.s.banned = true; Risk.save();
        await Risk.banned();
        Store.reset();
      },
      reset: async () => {
        const ok = await UI.confirm({ title: '确定重置演示？', text: '所有进度和登录信息都会清空，你将以新玩家身份重新开始。', ok: '重置', danger: true });
        if (ok) Store.reset();
      },
    },
  });

  /* ================= 黑名单（4.26）：查看和移出；拉黑的入口在玩家主页 ================= */
  App.page('blocks', {
    render(el) {
      const list = (Store.s.blocked || []).filter((b) => D.people[b.id]);
      el.innerHTML = `${UI.nav({ title: '黑名单', cls: 'is-white' })}
        <div class="body bl-body" data-scroll="main">${list.length ? `<p class="bl-n">已拉黑 ${list.length}/500 人</p><div class="bl-list">${list.map((b) => {
          const P = D.people[b.id];
          return `<div class="bl-row is-tap" data-go="profile" data-uid="${b.id}">${UI.av(b.id, 44, { frame: false })}<span class="row-main"><b>${UI.esc(P.name)}</b><span>ID ${P.uid}</span></span><button class="btn btn-ghost btn-sm" data-act="unblock" data-uid="${b.id}">移出</button></div>`;
        }).join('')}</div>` : UI.empty('你还没有拉黑任何人')}
          <div class="bottom-space"></div>
        </div>`;
    },
    act: {
      unblock: async (el) => {
        const uid = el.dataset.uid;
        const ok = await UI.confirm({ title: `把${D.people[uid].name}移出黑名单？`, text: '移出后对方可以再给你发消息、加你好友。', ok: '移出' });
        if (!ok) return;
        Store.unblock(uid);
        UI.toast('已移出黑名单');
        App.refresh('blocks');
      },
    },
  });
})();
