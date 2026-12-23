/**
 * 1.1 任务中心（需求文档 4.17 签到、4.18 任务、4.19 神秘任务与 7 天大宝箱）：
 * 顶部 7 日签到，下面是连续 7 天、神秘任务、新手/每日/每周/限时任务
 * 对外：window.Tasks
 *   go(target)            “去完成”的跳转（c4 回首页、addfriend、shop、friends、recent；不认识的回首页）
 *   claim(id, fromEl)     原地领取一个任务（结算页用）：到账、飞金币、连续 7 天提示
 *   streakToast(before)   领完最后一个每日任务时的提示
 */
(() => {
  'use strict';

  const IMG = D.IMG;
  const CHEST = `${IMG}ui/chest.svg`;

  /* ---------- G8 Go：跳到能完成任务的地方 ---------- */
  function go(target) {
    switch (target) {
      case 'addfriend': case 'recent': App.go('addfriend'); break;
      case 'shop': App.go('shop'); break;
      case 'friends': App.tab('chat', { seg: 'friends' }); break; // 没有好友时好友列表里有添加好友的引导
      default: App.tab('play'); // c4（对局类任务）和不认识的目标：回到首页，用户自己点“开始游戏”
    }
  }
  /* ---------- B3 7 日签到（任务列表顶部，入口是大厅顶栏的日历按钮） ---------- */
  function signCard() {
    Store.signSync();
    const s = Store.s;
    const can = Store.canSign();
    const signedToday = s.sign.last === s.day;
    const pending = !signedToday && s.sign.count < 7; // 今天这格还没领（不管有没有打完一局）
    const cell = (i) => {
      const r = Store.signShown(i); // 已领的天显示当时实际到账的数
      const st = i < s.sign.count ? 'is-done' : i === s.sign.count ? (pending ? 'is-today' : 'is-next') : '';
      const it = UI.items(r);
      const main = it[0];
      const missed = i < s.sign.count && s.sign.miss && s.sign.miss[i]; // 达成了但没领：奖励作废，仍算已签到
      const label = missed ? '已签到' : i < s.sign.count ? '已领取' : i === s.sign.count ? (pending ? '今天' : '明天') : `第${i + 1}天`;
      if (i === 6) {
        return `<button class="sign-day sign-big ${st}" data-act="sign" data-i="6">
          <span class="sign-d">第7天 · 大奖</span>
          <img class="sign-gift" src="${IMG}brand/mascot-gift.png" alt="">
          <span class="sign-big-items">${it.map((x) => `<b>${x.label}</b>`).join('')}</span>
          <i class="sign-check">${UI.ic('check', 18)}</i>
        </button>`;
      }
      return `<button class="sign-day ${st}" data-act="sign" data-i="${i}">
        <span class="sign-d">${label}</span>
        <span class="sign-ic">${main.icon}</span>
        <b>${main.short}</b>
        ${missed ? '<small class="sign-miss">未领取</small>' : ''}
        <i class="sign-check">${UI.ic('check', 18)}</i>
      </button>`;
    };
    return `<div class="tk-sign card">
      <div class="tk-sign-hd"><h2>7日签到</h2><span>已连续签到 ${s.sign.count} 天</span></div>
      <div class="sign-grid">${[0, 1, 2, 3, 4, 5, 6].map(cell).join('')}</div>
      ${can ? `<button class="btn btn-orange btn-lg btn-block tk-sign-btn" data-act="sign">签到 · 第${s.sign.count + 1}天</button>`
    : signedToday ? '<button class="btn is-disabled btn-lg btn-block tk-sign-btn" data-act="sign">今天已签到</button>'
      : s.sign.count >= 7 ? '<button class="btn is-disabled btn-lg btn-block tk-sign-btn" data-act="sign">7天奖励已全部领取🎉</button>'
        : `<button class="btn btn-orange btn-lg btn-block tk-sign-btn" data-act="signGo">去玩一局</button>
      <p class="tk-sign-tip">今天玩一局游戏，就能签到领奖励</p>`}
    </div>`;
  }
  /* ---------- G1 连续 7 天 ---------- */
  function streak() {
    const s = Store.s.streak;
    const today = Store.s.streak.last === Store.s.day;
    const daily = Store.tasks('daily');
    const done = daily.filter((t) => t.state === 'done').length;
    const ok = `今日已完成！${UI.ic('check', 13)}`;
    const ft = !today ? `今日：已领取${done}/${daily.length}个每日任务`
      : s.days < 7 ? `${ok} 明天再来完成第${s.days + 1}天`
        : s.chest ? `${ok} 7天全勤，快打开大宝箱` : `${ok} 明天开始新一轮`;
    return `<div class="tk-streak">
      <div class="tk-streak-hd">
        <div><b>连续7天</b><span>连续7天完成全部每日任务，即可打开大宝箱</span></div>
        <button class="tk-chest ${s.chest ? 'is-ready' : ''} ${!s.chest && s.opened && s.days >= 7 ? 'is-opened' : ''}" data-act="streakChest"><img src="${CHEST}" alt="大宝箱"></button>
      </div>
      <div class="tk-days">${[1, 2, 3, 4, 5, 6, 7].map((d) => {
        const st = d <= s.days ? 'is-done' : d === s.days + 1 && !today ? 'is-now' : '';
        return `<span class="tk-day ${st}"><i>${d <= s.days ? UI.ic('check', 14) : d}</i><em>第${d}天</em></span>`;
      }).join('')}</div>
      <p class="tk-streak-ft">${ft}</p>
    </div>`;
  }

  /* ---------- G6 盲盒任务 ---------- */
  function mystery() {
    const m = Store.mystery();
    if (!m.revealed) {
      return `<button class="tk-mys" data-act="reveal">
        <span class="tk-mys-card"><b>?</b><i>???</i></span>
        <span class="tk-mys-txt"><b>神秘任务</b><span>翻开今日惊喜任务，赢神秘宝箱！</span></span>
        <span class="tk-mys-cta">翻开</span>
      </button>`;
    }
    // 领取时奖励已经到账，没有“打开”这个中间状态
    const btn = m.claimed ? '<span class="tk-btn is-done">已打开</span>'
      : m.state === 'claim' ? '<button class="btn btn-orange btn-sm" data-act="mysClaim">领取</button>'
        : `<button class="btn btn-line btn-sm" data-act="go" data-go-to="${m.go}">去完成</button>`;
    return `<div class="tk-mys is-open">
      <span class="tk-mys-card is-front"><img src="${CHEST}" alt=""></span>
      <span class="tk-mys-txt"><b>神秘任务：${m.title}</b>${UI.bar(m.cur, m.goal, 'is-thin is-purple')}<span>${m.cur}/${m.goal} · 奖励：神秘宝箱</span></span>
      ${btn}
    </div>`;
  }

  /* ---------- 任务行 ---------- */
  function row(t) {
    const btn = t.state === 'claim' ? `<button class="btn btn-orange btn-sm tk-claim" data-act="claim" data-id="${t.id}">领取</button>`
      : t.state === 'done' ? `<span class="tk-btn is-done">${UI.ic('check', 14)} 已完成</span>`
        : `<button class="btn btn-line btn-sm" data-act="go" data-go-to="${t.go}">去完成</button>`;
    return `<div class="tk-row is-${t.state}">
      ${t.period ? `<span class="tk-period">${t.period}</span>` : ''}
      <div class="tk-main">
        <b>${t.title}</b>
        <div class="tk-prog">${UI.bar(t.cur, t.goal, 'is-thin')}<em>${t.cur}/${t.goal}${t.unit || ''}</em></div>
        <span class="tk-reward">${UI.rewardInline(t.reward)}</span>
      </div>
      ${btn}
    </div>`;
  }

  /** 神秘宝箱：点“领取”时奖励已经到账（余额先停在旧值），两个弹窗只是展示，最后点“领取”金币飞入余额 */
  async function claimMysteryChest() {
    UI.hold('coins');
    const r = Store.claimMystery();
    if (!r) { UI.release('coins'); return; }
    App.refresh('tasks');
    const art = `<span class="chest-art is-shake"><img src="${CHEST}" alt=""><i class="chest-burst"></i></span>`;
    await UI.dialog({
      cls: 'dlg-chest', art, title: '恭喜！神秘宝箱已解锁', text: '神秘任务完成啦，打开宝箱看看里面有什么！',
      x: false, buttons: [{ label: '打开宝箱', key: 'open', cls: 'btn-orange' }], closable: false,
    });
    Sfx.play('chest');
    const from = await UI.reward({ title: '宝箱已打开！', sub: '神秘宝箱里开出了这些：', img: CHEST, items: r, grant: false });
    await UI.fly('coins', from.coins, r.coins);
    UI.release('coins');
  }

  /** 领完最后一个每日任务时的提示（任务中心和结算页共用） */
  function streakToast(before) {
    const d = Store.s.streak.days;
    if (d > before) UI.toast(d >= 7 ? '连续7天达成！快去打开大宝箱' : `每日任务全部完成 · 已连续${d}/7天！`);
  }
  /** 领取一个任务：奖励马上到账，金币从按钮飞向余额；钱包明细备注用任务名。可以连续点多个，各自独立 */
  async function claimTask(id, el) {
    const t = D.tasks.find((x) => x.id === id);
    const before = Store.s.streak.days;
    const r = Store.claim(id);
    if (!r) { UI.toast('已经领取过了'); App.refresh('tasks'); return false; }
    if (el) { el.disabled = true; el.textContent = '已领取'; }
    await UI.grant(r, t.title, el);
    App.refresh('tasks');
    streakToast(before);
    return true;
  }
  window.Tasks = { go, claim: claimTask, streakToast };

  App.page('tasks', {
    // 断签后第一次进任务中心：弹一次提示（s.signBroke 刚断签标记，弹完清掉）
    async shown() {
      Store.signSync();
      if (!Store.s.signBroke) return;
      Store.s.signBroke = false;
      Store.save();
      await UI.dialog({ title: '签到已重置', text: '昨天没有玩游戏，签到天数已重置，从第 1 天重新开始', x: false, buttons: [{ label: '知道了', key: 'ok' }] });
    },
    render(el) {
      el.innerHTML = `<div class="tk-bg"></div>
        ${UI.nav({ title: '任务中心', right: `<div class="nav-chips">${UI.chips(['coins'], { plus: false })}</div>` })}
        <div class="body tk-body" data-scroll="main">
          ${signCard()}
          ${streak()}
          <div class="tk-sec"><div class="tk-sec-hd"><h2>神秘任务</h2><span>每天都有新惊喜</span></div>${mystery()}</div>
          ${D.taskGroups.map((gr) => {
            const list = Store.tasks(gr.id);
            // 分组里没有任务时不显示（例如没有进行中的限时活动）；新手任务全部领完后整组隐藏
            if (!list.length || (gr.id === 'newbie' && list.every((t) => t.state === 'done'))) return '';
            const n = list.filter((t) => t.state === 'claim').length;
            return `<div class="tk-sec"><div class="tk-sec-hd"><h2>${gr.name}${n ? ` <i class="count is-inline">${n}</i>` : ''}</h2><span>${gr.sub}</span></div>
              <div class="tk-list">${list.map(row).join('')}</div></div>`;
          }).join('')}
          <p class="tk-foot">每日任务0点刷新 · 每周任务每周一刷新</p>
          <div class="bottom-space"></div>
        </div>`;
    },
    act: {
      sign: async () => {
        if (!Store.canSign()) {
          const done = Store.s.sign.last === Store.s.day;
          UI.toast(Store.s.sign.count >= 7 ? '7天奖励已全部领取！' : done ? '今天已经签到过了，明天见！' : '今天玩一局游戏，就能签到领奖励');
          return;
        }
        const i = Store.s.sign.count;
        const tile = document.querySelector(`.page[data-page="tasks"] .sign-day[data-i="${i}"]`);
        const r = Store.sign();
        tile.classList.add('is-claiming');
        Sfx.play('reward');
        await UI.grant(r, `签到第${i + 1}天`, tile.querySelector('.sign-ic, .sign-gift'));
        App.refresh('tasks');
      },
      signGo: () => go('c4'), // 去玩一局：关闭任务中心回到首页，不领奖
      go: (el) => go(el.dataset.goTo),
      claim: (el) => claimTask(el.dataset.id, el),
      reveal: (el) => {
        const card = el.querySelector('.tk-mys-card');
        card.classList.add('is-flip');
        Sfx.play('reward');
        setTimeout(() => {
          const m = Store.revealMystery();
          App.refresh('tasks');
          UI.toast(m.state === 'claim' ? `神秘任务「${m.title}」已完成，快去领取！` : `神秘任务：${m.title}`);
        }, 520);
      },
      mysClaim: () => claimMysteryChest(),
      streakChest: async () => {
        const s = Store.s.streak;
        if (!s.chest) {
          UI.toast(s.opened && s.days >= 7 ? '大宝箱已经打开过了，明天开始新一轮' : `再完成${7 - s.days}天的全部每日任务，就能打开大宝箱`);
          return;
        }
        // 打开时金币已经到账（余额先停在旧值），奖励弹窗只是展示，点“领取”金币飞入余额
        Sfx.play('chest');
        UI.hold('coins');
        const r = Store.openStreakChest();
        App.refresh('tasks');
        const from = await UI.reward({ title: '大宝箱已打开！', sub: '连续7天全勤，你就是每日达人！', img: CHEST, items: r, grant: false });
        await UI.fly('coins', from.coins, r.coins);
        UI.release('coins');
      },
    },
  });
})();
