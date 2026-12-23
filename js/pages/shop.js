/**
 * 1.1 商城（需求文档 4.20）：只有“装扮”一页，头像框、聊天气泡、主页背景三个分区，没有 Tab、充值、会员、道具、广告
 * 对外：window.Shop
 *   lack({ need, stake, where })   开局金币不足弹窗（4.7）：领取免费补助 / 换个场次 / 做任务 / 本地对战；其他开发者统一调这个
 *   openItem(kind, id, opt)        打开商品详情弹层（编辑资料里买背景用 opt.onBought）
 *   devUsed / aidUsed / aidLeft / useAid / AID_MAX / AID_COINS   免费补助（来自 v10.js，设置里的演示调试在用）
 */
(() => {
  'use strict';
  const IMG = D.IMG;
  const base = window.Shop || {}; // v10.js 先加载，免费补助的逻辑和数值在那里，这里只接着用
  // 商城只卖这三类；会员框（vip、svip）不上架
  const KINDS = [['frame', '头像框', D.frames], ['bubble', '聊天气泡', D.bubbles], ['bg', '主页背景', D.bgs]];
  const KIND_NAME = { frame: '头像框', bubble: '聊天气泡', bg: '主页背景' };
  const DEFAULT = { frame: null, bubble: 'default', bg: 'aurora' };
  const ids = (kind, cat) => Object.keys(cat).filter((id) => !cat[id].vip);
  /* ---------- 预览 ---------- */
  function preview(kind, id, size = 64) {
    if (kind === 'frame') return UI.av('me', size, { frame: id });
    if (kind === 'bubble') return `<span class="sh-bub ${UI.bubble(id)}">好棋！👋</span>`;
    return `<span class="sh-bgprev" style="background:${UI.bg(id)}"></span>`;
  }
  function state(kind, id) {
    const it = Store.catalog(kind)[id];
    const owned = Store.owns(kind, id);
    const equipped = Store.s.equip[kind] === id || (kind !== 'frame' && !Store.s.equip[kind] && id === DEFAULT[kind]);
    const isDefault = DEFAULT[kind] === id;
    return { it, owned, equipped: owned && equipped, isDefault };
  }
  /* ---------- 商品卡 ---------- */
  function itemCard(kind, id) {
    const { it, owned, equipped } = state(kind, id);
    const price = equipped ? `<span class="sh-state is-eq">${UI.ic('check', 12)} 已装备</span>`
      : owned ? '<span class="sh-state">已拥有</span>'
        : `<span class="sh-price">${UI.cur('coins', 16)}${it.price}</span>`;
    const btn = equipped ? '<span class="sh-btn is-owned" data-act="none">使用中</span>'
      : owned ? `<span class="sh-btn is-owned" data-act="cardEquip" data-kind="${kind}" data-id="${id}">装备</span>`
        : `<span class="sh-btn" data-act="item" data-kind="${kind}" data-id="${id}">购买</span>`;
    return `<div class="sh-item ${equipped ? 'is-eq' : ''}" role="button" tabindex="0" data-act="item" data-kind="${kind}" data-id="${id}">
      <span class="sh-prev is-${kind}">${preview(kind, id)}</span>
      <b>${it.name}</b>${price}${btn}
    </div>`;
  }
  /* ---------- 商品详情 ---------- */
  function detailHtml(kind, id) {
    const { it, owned, equipped, isDefault } = state(kind, id);
    let big;
    if (kind === 'frame') {
      big = `<div class="sd-frame">${UI.av('me', 116, { frame: id })}<b>${UI.esc(Store.s.user.name)}</b></div>`;
    } else if (kind === 'bubble') {
      big = `<div class="sd-chat"><div class="sd-msg">${UI.av('lily', 30)}<span class="sd-bub">打得漂亮！再来一局？</span></div>
        <div class="sd-msg is-me"><span class="sd-bub ${UI.bubble(id)}">没问题！等我1分钟😎</span>${UI.av('me', 30)}</div></div>`;
    } else {
      // 资料卡上的头像戴着当前正在用的头像框
      big = `<div class="sd-bg" style="background:${UI.bg(id)}"><div class="sd-bg-card">${UI.av('me', 52)}<b>${UI.esc(Store.s.user.name)}</b><span>ID ${Store.s.user.uid}</span></div></div>`;
    }
    const where = { frame: '会显示在个人主页、聊天、房间和对局中。', bubble: '你发出的聊天消息会使用这个样式。', bg: '显示在个人主页顶部。' }[kind];
    const foot = equipped
      ? (isDefault ? '<button class="btn btn-ghost btn-lg btn-block is-disabled" data-act="none">使用中</button>'
        : `<button class="btn btn-ghost btn-lg btn-block" data-act="unequip">${kind === 'frame' ? '卸下' : '恢复默认'}</button>`)
      : owned ? '<button class="btn btn-primary btn-lg btn-block" data-act="equip">装备</button>'
        : `<button class="btn btn-orange btn-lg btn-block" data-act="buy">购买 <span class="btn-price">${UI.cur('coins', 18)}${it.price}</span></button>`;
    return `<div class="sd">${big}
      <div class="sd-info"><span class="tag">${KIND_NAME[kind]}</span><p>${where}</p>${owned ? '' : `<p class="sd-bal">我的金币：${UI.cur('coins', 15)}${UI.bind('coins', '', { full: true })}</p>`}</div>
      ${foot}</div>`;
  }
  /** opt.onBought(id)：买到后回调（编辑资料里买背景，买到后回到编辑资料并选中它） */
  function openItem(kind, id, opt = {}) {
    const it = Store.catalog(kind)[id];
    if (!it) return null;
    let buying = false;
    const redraw = () => { c.$('.sheet-bd').innerHTML = detailHtml(kind, id); };
    const c = UI.sheet({
      title: it.name,
      html: detailHtml(kind, id),
      acts: {
        none: () => {},
        buy: async () => {
          if (buying) return;
          buying = true;
          try {
            const ok = await UI.confirm({ title: `购买${it.name}？`, text: `将花费${UI.cur('coins', 16)}<b>${UI.fmtFull(it.price)}金币</b>，你当前有${UI.fmtFull(Store.s.coins)}金币。`, ok: '购买' });
            if (!ok) return;
            const res = Store.buy(kind, id);
            if (res === 'owned') { UI.toast('你已经拥有这件装扮'); redraw(); App.refresh('shop'); return; }
            if (res === 'poor') { lackCoins(it.price); return; }
            Sfx.play('reward');
            if (opt.onBought) {
              c.$('.sheet-bd').innerHTML = `<div class="sd-done"><img src="${IMG}fx/confetti.png" class="sd-confetti" alt="">${preview(kind, id, 96)}<h3>购买成功！</h3><p>${it.name}已放入背包，已为你选中，点“保存”就能用上。</p>
                <button class="btn btn-primary btn-lg btn-block" data-act="close">知道了</button></div>`;
              opt.onBought(id);
              return;
            }
            c.$('.sheet-bd').innerHTML = `<div class="sd-done"><img src="${IMG}fx/confetti.png" class="sd-confetti" alt="">${preview(kind, id, 96)}<h3>购买成功！</h3><p>${it.name}已放入背包。</p>
              <button class="btn btn-primary btn-lg btn-block" data-act="equipNow">立即装备</button><button class="btn btn-ghost btn-lg btn-block" data-act="close">稍后</button></div>`;
            App.refresh('shop');
          } finally { buying = false; }
        },
        // 购买成功后的“立即装备”：关闭弹层并装上，顶部通知
        equipNow: () => {
          Store.equip(kind, id);
          c.close();
          App.refresh('shop');
          UI.notify({ img: UI.person('me').avatar, title: `${it.name}已装备`, text: '去个人主页看看效果吧', btn: '查看', ms: 4000, onTap: () => App.tab('me') });
        },
        // 详情里的“装备”：弹层保持打开，按钮变成“卸下 / 恢复默认 / 使用中”
        equip: () => {
          Store.equip(kind, id);
          redraw();
          App.refresh('shop');
          UI.toast(`${it.name}已装备`);
        },
        unequip: () => {
          Store.equip(kind, DEFAULT[kind]);
          redraw();
          App.refresh('shop');
          UI.toast(kind === 'frame' ? '已卸下头像框' : '已恢复默认');
        },
      },
    });
    return c;
  }
  /* ---------- 买装扮时金币不足：只有“做任务领金币”和“关闭” ---------- */
  function waitingCoins() {
    return Store.tasks().filter((t) => t.state === 'claim').reduce((a, t) => a + (t.reward.coins || 0), 0);
  }
  async function lackCoins(need) {
    const waiting = waitingCoins();
    const k = await UI.dialog({
      cls: 'dlg-lack',
      img: `${IMG}ui/coin.svg`, imgCls: 'is-small',
      title: '金币不足', x: false,
      text: `需要<b>${UI.fmt(need)}金币</b>，你当前只有<b>${UI.fmt(Store.s.coins)}</b>。`,
      html: `<div class="lack-ops"><button class="lack-op" data-act="__btn" data-key="tasks"><img src="${IMG}ui/calendar.png" alt=""><span><b>做任务领金币</b><small>${waiting ? `${UI.fmt(waiting)}金币待领取` : '完成任务领金币'}</small></span>${UI.ic('right', 18)}</button></div>`,
      buttons: [{ label: '关闭', key: 'close', cls: 'btn-ghost' }],
    });
    if (k === 'tasks') { UI.closeAll(); App.go('tasks'); }
  }
  /* ---------- 开局金币不足（4.7）：快速开始入场、好友房入场；where 是文案里“底注”前面的说明 ---------- */
  let showing = false;
  async function lack(o = {}) {
    // 兼容旧调用 lack(need)
    const { need, stake, where } = typeof o === 'object' && o ? o : { need: o };
    if (showing) return;
    showing = true;
    const st = stake ? D.stake[stake] : null;
    const bet = need || (st ? st.bet : 0);
    const label = where || (st ? st.name : '');
    const coins = Store.s.coins;
    const minBet = Math.min(...D.stakes.map((x) => x.bet));
    const poor = coins < minBet; // 连最低一档都进不了：才有免费补助，没有“换个场次”
    const left = base.aidLeft ? base.aidLeft() : 0;
    const paused = !!(window.Risk && Risk.s.pauseAid);
    const waiting = waitingCoins();
    const ops = [];
    if (poor && paused) {
      ops.push(`<div class="lack-op is-off"><span class="lack-vip-ic is-off">${UI.ic('gift', 20)}</span><span><b>暂时不可领取，请稍后再试</b></span></div>`);
    } else if (poor && left > 0) {
      ops.push(`<button class="lack-op is-vip" data-act="__btn" data-key="aid"><span class="lack-vip-ic">${UI.ic('gift', 20)}</span><span><b>领取免费补助 · +${base.AID_COINS || 300}金币</b><small>今日还剩${left}次</small></span>${UI.ic('right', 18)}</button>`);
    } else if (poor) {
      ops.push(`<div class="lack-op is-off"><span class="lack-vip-ic is-off">${UI.ic('gift', 20)}</span><span><b>今天的免费补助已用完</b><small>明天再来，或者先玩本地对战</small></span></div>`);
    } else {
      ops.push(`<button class="lack-op" data-act="__btn" data-key="stakes"><span class="lack-vip-ic is-blue">${UI.ic('swords', 20)}</span><span><b>换个场次</b><small>选一个你够得上的场次</small></span>${UI.ic('right', 18)}</button>`);
    }
    ops.push(`<button class="lack-op" data-act="__btn" data-key="tasks"><img src="${IMG}ui/calendar.png" alt=""><span><b>做任务</b><small>${waiting ? `${UI.fmt(waiting)}金币待领取` : '完成任务领金币'}</small></span>${UI.ic('right', 18)}</button>`);
    ops.push(`<button class="lack-op" data-act="__btn" data-key="local"><img src="${IMG}brand/blobs-vs.png" alt=""><span><b>本地对战</b><small>不扣金币，不用联网</small></span>${UI.ic('right', 18)}</button>`);
    const k = await UI.dialog({
      cls: 'dlg-lack',
      img: `${IMG}ui/coin.svg`, imgCls: 'is-small',
      title: '金币不足',
      text: `${label}底注<b>${UI.fmt(bet)}金币</b>，你只有<b>${UI.fmt(coins)}</b>`,
      html: `<div class="lack-ops">${ops.join('')}</div>`,
    });
    showing = false;
    if (k === 'aid') {
      const n = base.useAid ? base.useAid() : 0;
      if (!n) { UI.toast('今天的免费补助已用完'); return; }
      await UI.grant({ coins: n }, '免费补助');
      UI.toast('补助已到账，再点一次就能开局');
      App.refresh();
    } else if (k === 'stakes') {
      if (window.Channel && Channel.stakes) Channel.stakes(); else if (window.Battle && Battle.select) Battle.select();
    } else if (k === 'tasks') {
      UI.closeAll();
      App.go('tasks');
    } else if (k === 'local') {
      Battle.local({ replace: App.top() === 'result' || App.top() === 'lresult' });
    }
  }
  /* ---------- 页面 ---------- */
  function section([kind, title, cat]) {
    const list = ids(kind, cat);
    if (!list.length) return '';
    return `<section class="sh-sec">
      <div class="sh-sec-hd"><h2>${title}</h2><span>已拥有${list.filter((id) => Store.owns(kind, id)).length}/${list.length}</span></div>
      <div class="sh-grid">${list.map((id) => itemCard(kind, id)).join('')}</div></section>`;
  }
  App.page('shop', {
    render(el) {
      const sections = KINDS.map(section).join('');
      el.innerHTML = `<div class="sh-bg"></div>
        ${UI.nav({ title: '商城', right: `<div class="nav-chips">${UI.chips(['coins'], { plus: false })}</div>` })}
        <img class="sh-mascot" src="${IMG}brand/mascot-gift.png" alt="">
        <div class="body sh-body" data-scroll="main">
          <div class="anim-in sh-top">${sections || UI.empty('商城暂时没有商品，过几天再来看看吧')}</div>
          <div class="bottom-space"></div>
        </div>`;
    },
    act: {
      none: () => {},
      item: (el) => openItem(el.dataset.kind, el.dataset.id),
      // 商品卡上的“装备”：直接装上，不打开详情
      cardEquip: (el) => {
        const { kind, id } = el.dataset;
        const it = Store.catalog(kind)[id];
        Store.equip(kind, id);
        App.refresh('shop');
        UI.toast(`${it.name}已装备`);
      },
    },
  });
  window.Shop = { ...base, lack, openItem, pay() {} };
})();
