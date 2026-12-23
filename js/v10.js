/**
 * 首发 1.0 的新增和替换：
 *   Shop.lack     金币不足弹窗（1.0 版）：免费补助、换个场次、本地对战；没有会员、任务、充值
 *   Shop.aidUsed  今天已经领了几次免费补助
 *   Legal.open    用户协议、隐私政策（网页版的演示）
 * 其余的 Vip / Tasks 只是占位：V7 原型里别处还会引用它们，首发 1.0 没有这些功能
 */
(() => {
  'use strict';

  /* ================= 本地风控（1.0 需求文档 4.17）：演示用，正式产品的规则在 CMS 配置 ================= */
  // 单独存盘：注销账号、重置演示都不清掉（设备上的记录和后台开关不跟账号走）
  const RKEY = 'soulgame.v13.dev';
  const Risk = {
    s: Object.assign({ scn: 'normal', aid: { d: '', n: 0 }, pauseGift: false, pauseAid: false, banned: false, lock: 0, fails: 0 }, (() => { try { return JSON.parse(localStorage.getItem(RKEY)) || {}; } catch (_) { return {}; } })()),
    save() { try { localStorage.setItem(RKEY, JSON.stringify(this.s)); } catch (_) { /* 忽略 */ } },
    SCN: { normal: '正常设备', env: 'R1 环境异常（模拟器/root）', burst: 'R2 同设备 10 分钟内第 3 个账号', two: 'R3 设备已有 2 个账号（受限）', ip: 'R4 同 IP 短时间大量账号（安全验证）', black: 'R7 黑名单设备' },
    /** 事件编号：字母和数字，长度不固定 */
    code() { const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; return 'E' + Array.from({ length: UI.rand(7, 11) }, () => c[UI.rand(0, c.length - 1)]).join(''); },
    mail: 'xxx@soulgame.com',
    async reject() {
      const code = this.code();
      const k = await UI.dialog({
        title: '暂时无法进入', x: false,
        text: `当前环境暂时无法使用，请稍后再试。如有疑问请联系客服，并告诉客服事件编号 <b>${code}</b>。`,
        buttons: [{ label: '联系客服', key: 'mail', cls: 'btn-ghost' }, { label: '知道了', key: 'ok' }],
        row: true,
      });
      if (k === 'mail') UI.toast(`会打开邮件 app，收件人 ${this.mail}，正文带事件编号 ${code}`, 3200);
    },
    async banned() {
      const code = this.code();
      const k = await UI.dialog({
        title: '账号已被封禁', x: false,
        text: `事件编号 <b>${code}</b>，如有疑问请联系客服`,
        buttons: [{ label: '联系客服', key: 'mail', cls: 'btn-ghost' }, { label: '知道了', key: 'ok' }],
        row: true,
      });
      if (k === 'mail') UI.toast(`会打开邮件 app，收件人 ${this.mail}，正文带事件编号 ${code}`, 3200);
    },
    /** 安全验证（滑块拼图）：返回 true 通过，false 取消，'lock' 失败 3 次被锁 10 分钟 */
    verify() {
      return new Promise((resolve) => {
        const target = UI.rand(35, 85);
        let done = false;
        const finish = (v, c) => { if (done) return; done = true; resolve(v); if (c) c.close(); };
        const c = UI.sheet({
          title: '安全验证', sub: '拖动滑块，把拼图块放进缺口', cls: 'sheet-verify',
          html: `<div class="vf"><div class="vf-pic"><i class="vf-gap" style="left:${target}%"></i><i class="vf-piece" style="left:0"></i></div>
            <input class="vf-range" type="range" min="0" max="100" value="0" aria-label="拖动滑块"><p class="vf-tip">验证通过后继续进入游戏</p></div>`,
          onOpen: (ctrl) => {
            const r = ctrl.panel.querySelector('.vf-range');
            const piece = ctrl.panel.querySelector('.vf-piece');
            r.addEventListener('input', () => { piece.style.left = r.value + '%'; });
            r.addEventListener('change', () => {
              if (Math.abs(+r.value - target) <= 4) { finish(true, ctrl); return; }
              Risk.s.fails += 1;
              r.value = 0; piece.style.left = '0';
              if (Risk.s.fails >= 3) { Risk.s.fails = 0; Risk.s.lock = Date.now() + 10 * 60 * 1000; Risk.save(); finish('lock', ctrl); return; }
              Risk.save();
              UI.toast(`没对准，再试一次（还剩 ${3 - Risk.s.fails} 次）`);
            });
          },
          onClose: () => finish(false), // 点 × 取消：不算失败
        });
      });
    },
    /** 创建新游客账号前的检查。返回 'ok' | 'restricted' | 'stop' */
    async gate() {
      const sc = this.s.scn;
      if (this.s.banned) { await this.banned(); return 'stop'; }
      if (sc === 'ip' && this.s.lock > Date.now()) { UI.toast('操作太频繁，请 10 分钟后再试', 2800); return 'stop'; }
      if (sc === 'env' || sc === 'burst' || sc === 'black') { await this.reject(); return 'stop'; }
      if (sc === 'ip') {
        const r = await this.verify();
        if (r === 'lock') { UI.toast('操作太频繁，请 10 分钟后再试', 2800); return 'stop'; }
        if (!r) return 'stop';
      }
      return sc === 'two' ? 'restricted' : 'ok';
    },
  };
  /** 演示：选一个风控场景（登录页和设置里都能点） */
  Risk.pickScn = function (done) {
    const c = UI.sheet({
      title: '风控场景（演示）', sub: '决定下次创建新账号时遇到什么情况',
      html: `<div class="cells">${Object.entries(Risk.SCN).map(([k, t]) => `<button class="cell" data-act="__pick" data-k="${k}"><span class="cell-main">${t}</span>${Risk.s.scn === k ? UI.ic('check', 18, 'cell-arrow') : ''}</button>`).join('')}</div>`,
      acts: { __pick: (el) => { Risk.s.scn = el.dataset.k; Risk.s.fails = 0; Risk.s.lock = 0; Risk.save(); c.close(); UI.toast(`已选：${Risk.SCN[Risk.s.scn]}`); const b = document.querySelector('.lg-scn'); if (b) b.textContent = `演示 · 风控场景：${Risk.SCN[Risk.s.scn]}`; if (typeof done === 'function') done(); } },
    });
  };
  window.Risk = Risk;
  /* ================= 免费补助（1.0 新增，见需求文档 4.5） ================= */
  // 示例数值：余额低于最低场次底注时才能领；每个自然日最多 2 次，每次 300 金币；正式产品在后台配置
  const AID_MAX = 2;
  const AID_COINS = 300;
  const dayKey = () => new Date().toDateString();
  const minBet = () => Math.min(...D.stakes.map((x) => x.bet));
  function aidUsed() {
    const a = Store.s.aid;
    return a && a.d === dayKey() ? a.n : 0;
  }
  const devUsed = () => (Risk.s.aid && Risk.s.aid.d === dayKey() ? Risk.s.aid.n : 0);
  // 每个账号每天 2 次，同一台设备上所有账号合计每天 2 次，两个都要满足
  const aidLeft = () => Math.max(0, Math.min(AID_MAX - aidUsed(), AID_MAX - devUsed()));
  /** 领一次：成功返回金币数，今天已经用完返回 0 */
  function useAid() {
    if (Risk.s.pauseAid || !aidLeft()) return 0;
    Store.s.aid = { d: dayKey(), n: aidUsed() + 1 };
    Risk.s.aid = { d: dayKey(), n: devUsed() + 1 };
    Risk.save();
    Store.save();
    return AID_COINS;
  }
  /* ================= 金币不足弹窗 ================= */
  let showing = false;
  async function lack({ need, stake }) {
    if (showing) return;
    showing = true;
    const st = stake ? D.stake[stake] : null;
    const coins = Store.s.coins;
    const poor = coins < minBet(); // 连最低一档都进不了：才有免费补助
    const left = aidLeft();
    const IMG = D.IMG;
    const ops = [];
    if (poor && Risk.s.pauseAid) {
      ops.push(`<div class="lack-op is-off"><span class="lack-vip-ic is-off">${UI.ic('gift', 20)}</span><span><b>免费补助</b><small>暂时不可领取，请稍后再试</small></span></div>`);
    } else if (poor && left > 0) {
      ops.push(`<button class="lack-op is-vip" data-act="__btn" data-key="aid"><span class="lack-vip-ic">${UI.ic('gift', 20)}</span><span><b>领取免费补助 · +${AID_COINS}金币</b><small>今日还剩${left}次</small></span>${UI.ic('right', 18)}</button>`);
    } else if (poor) {
      ops.push(`<div class="lack-op is-off"><span class="lack-vip-ic is-off">${UI.ic('gift', 20)}</span><span><b>今天的免费补助已用完</b><small>明天再来，或者先玩本地对战</small></span></div>`);
    } else {
      ops.push(`<button class="lack-op" data-act="__btn" data-key="stakes"><span class="lack-vip-ic is-blue">${UI.ic('swords', 20)}</span><span><b>换个场次</b><small>选一个你够得上的场次</small></span>${UI.ic('right', 18)}</button>`);
    }
    ops.push(`<button class="lack-op" data-act="__btn" data-key="local"><img src="${IMG}brand/blobs-vs.png" alt=""><span><b>本地对战</b><small>不扣金币，不用联网</small></span>${UI.ic('right', 18)}</button>`);
    const k = await UI.dialog({
      cls: 'dlg-lack',
      img: `${IMG}ui/coin.svg`, imgCls: 'is-small',
      title: '金币不足',
      text: `${st ? `${st.name}` : ''}底注<b>${UI.fmt(need)}金币</b>，你只有<b>${UI.fmt(coins)}</b>`,
      html: `<div class="lack-ops">${ops.join('')}</div>`,
    });
    showing = false;
    if (k === 'aid') {
      const n = useAid();
      if (!n) { UI.toast('今天的免费补助已用完'); return; }
      await UI.grant({ coins: n }, '免费补助');
      UI.toast('补助已到账，再点一次就能开局');
      App.refresh();
    } else if (k === 'stakes') {
      if (window.Channel && Channel.stakes) Channel.stakes();
    } else if (k === 'local') {
      Battle.local({ replace: App.top() === 'result' });
    }
  }

  window.Shop = { lack, devUsed, aidUsed, aidLeft, useAid, AID_MAX, AID_COINS, openItem() {}, pay() {} };
  window.Vip = { open() {} };
  window.Tasks = { streakToast() {} };
  window.Rooms = { checkCoins: () => true };

  /* ================= 用户协议、隐私政策（演示：网页版的摘要） ================= */
  const DOCS = {
    terms: {
      title: '用户协议',
      body: [
        ['一、服务说明', 'Soulgame 提供 Ludo 等棋类游戏的 2 人、4 人实时对战服务。金币只能在 Soulgame 里使用：对局底注、赢得奖池。金币不能提现，不能兑换现金或实物，也不能转让给他人。'],
        ['二、对局和对手', '快速开始会为你匹配水平相近的对手。匹配不到玩家时，系统可能安排其他玩家陪你对局。对局按公布的规则判定输赢，认输、连续超时、掉线过久都按判负处理。'],
        ['三、账号', '你以游客身份使用 Soulgame 时，数据只保存在这台手机上；卸载、换手机或清除应用数据后无法找回。你可以在“设置 → 注销账号”里随时注销账号，注销后数据会被删除，不能恢复。'],
        ['四、行为规范', '请不要使用作弊程序，不要故意挂机或消极对局。发现违规的玩家，我们会视情况限制或封禁账号。你可以在对局中或结算页举报对手。'],
        ['五、联系我们', '遇到问题可以在“设置 → 联系我们”给客服发邮件，我们会带上你的展示 ID 和版本号，方便核实。'],
      ],
    },
    privacy: {
      title: '隐私政策',
      body: [
        ['我们收集什么', '设备标识和设备环境信息（用来创建游客账号、识别作弊和批量注册，只在设备上判断，不传给第三方，随账号注销删除）、对局记录和金币记录（用来结算和客服核对）、必要的运行日志（用来排查崩溃和断线）。1.0 不收集你的通讯录、位置、麦克风和摄像头数据。'],
        ['用来做什么', '提供对局、匹配和金币结算，处理举报，保障账号和金币安全，改进产品。'],
        ['保存多久', '账号存续期间保存。你注销账号后，账号和对局记录会被删除；备份数据按备份周期滚动删除，最长 30 天；日志去标识化后保留。'],
        ['你的权利', '你可以在“设置 → 注销账号”里删除自己的账号和数据；也可以通过客服邮箱查询、更正或删除个人数据。'],
        ['未成年人', '请在监护人同意下使用 Soulgame。'],
        ['联系方式', '客服邮箱以应用商店页面和“设置 → 联系我们”显示的为准。'],
      ],
    },
  };
  window.Legal = {
    open(kind) {
      const d = DOCS[kind];
      if (!d) return;
      UI.sheet({
        title: d.title,
        sub: '演示摘要 · 正式版是网页，印尼语和英语各一份',
        cls: 'sheet-legal',
        html: `<div class="legal">${d.body.map(([h, t]) => `<h4>${h}</h4><p>${t}</p>`).join('')}</div>`,
      });
    },
  };
})();
