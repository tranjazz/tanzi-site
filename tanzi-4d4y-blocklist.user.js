// ==UserScript==
// @name         坛子 · 4D4Y 屏蔽列表
// @namespace    https://tranjazz.github.io/tanzi-site/
// @version      2.0.0
// @description  和 iPhone、iPad 上的坛子用同一份 4D4Y 屏蔽列表（就是论坛自己的短消息黑名单）：被屏蔽的人的主题、楼层不显示，每一楼多一个「屏蔽」。
// @author       坛子
// @match        https://www.4d4y.com/forum/*
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-end
// @updateURL    https://tranjazz.github.io/tanzi-site/tanzi-4d4y-blocklist.user.js
// @downloadURL  https://tranjazz.github.io/tanzi-site/tanzi-4d4y-blocklist.user.js
// ==/UserScript==

// 名单就是论坛的短消息黑名单（`pm.php?action=viewblack`）。坛子 App 打开「设置 → 屏蔽列表 → 和论坛黑名单同步」（`PMBlacklistSync`）
// 读写的也是它，网页插件 hipda 助手、安卓客户端也是，几边就是同一份。名单里的人发不了短消息给你，这是论坛黑名单本来的意思。
// 加、删和 App 一样：带 formhash 的 GET（`pm.php?action=addblack|delblack&formhash=…&user=…`），名字按 GBK 编码；
// 加完再读一遍黑名单页，论坛上没出现的就是没收下（多半是用户名不对）。
// 不走 iCloud：苹果的 CloudKit 网页登录不认中国大陆的 Apple 账户（云上贵州运营），登录成功了服务器也不认那个凭据。

(function () {
  'use strict';

  const LOG = (...items) => console.log('[坛子屏蔽]', ...items);

  const PM_URL = location.origin + '/forum/pm.php';
  // 「屏蔽所有会员消息」在黑名单里记成 {ALL}，不是用户名。
  const EVERYONE = '{all}';
  // 离上次读论坛黑名单不到这么久，开新页面就用本机记着的，不再去问。
  const PULL_INTERVAL = 60 * 1000;
  // 两次往论坛上加、删之间隔多久：一次贴一百多人时别一口气发一百多个请求（和 App 一样）。
  const PUSH_INTERVAL = 1000;

  let names = GM_getValue('names', []);
  let keys = new Set(names.map((name) => name.toLowerCase()));
  let status = GM_getValue('pulledAt', 0) ? '上次同步 ' + timeLabel(new Date(GM_getValue('pulledAt', 0))) : '';
  let hiddenCount = 0;

  // 读、改论坛黑名单排成一队，一个一个来：连着点好几个「屏蔽」，后面的等前面的推完再读、再改。
  let queue = Promise.resolve();

  function enqueue(task) {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  }

  // ================= 屏蔽 =================

  function isBlocked(name) {
    return !!name && keys.has(name.toLowerCase());
  }

  function setNames(list) {
    names = list.slice();
    keys = new Set(names.map((name) => name.toLowerCase()));
    GM_setValue('names', names);
  }

  // 版块列表：一个主题一个 <tbody id="normalthread_TID">（置顶 stickthread_），作者在 td.author 的 cite 里。
  function threadRows() {
    return document.querySelectorAll('tbody[id^="normalthread_"], tbody[id^="stickthread_"]');
  }

  function rowAuthor(row) {
    const cite = row.querySelector('td.author cite');
    return cite ? cite.textContent.trim() : '';
  }

  // 帖子页：一楼一个 div#post_PID（老模板是 table#pidPID）。作者那一栏挑里面真有人的那个 td.postauthor：
  // 从帖子消息跳过来时最上面会插一行「以下是新回复」，那一行的 postauthor 是空的。
  function postContainers() {
    const posts = Array.from(document.querySelectorAll('div[id^="post_"]'))
      .filter((node) => /^post_\d+$/.test(node.id) && node.querySelector('td.postauthor'));
    if (posts.length) return posts;
    return Array.from(document.querySelectorAll('table[id^="pid"]')).filter((node) => /^pid\d+$/.test(node.id));
  }

  function postAuthor(post) {
    const cells = Array.from(post.querySelectorAll('td.postauthor'));
    const cell = cells.find((td) => td.querySelector('cite, a[href*="space.php"]'));
    if (!cell) return '';
    const cite = cell.querySelector('cite');
    if (cite && cite.textContent.trim()) return cite.textContent.trim();
    const link = cell.querySelector('a[href*="space.php"]');
    return link ? link.textContent.trim() : '';
  }

  function applyBlocks() {
    hiddenCount = 0;
    for (const row of threadRows()) {
      const blocked = isBlocked(rowAuthor(row));
      row.style.display = blocked ? 'none' : '';
      if (blocked) hiddenCount += 1;
    }
    for (const post of postContainers()) {
      const name = postAuthor(post);
      const blocked = isBlocked(name);
      post.style.display = blocked ? 'none' : '';
      if (blocked) hiddenCount += 1;
      addBlockButton(post, name);
    }
    render();
  }

  // 每一楼「发表于 …」那一行后面多一个「屏蔽」。
  function addBlockButton(post, name) {
    if (!name || post.querySelector('.tanzi-block-button')) return;
    const target = post.querySelector('.authorinfo') || post.querySelector('td.postauthor .postinfo');
    if (!target) return;
    const link = document.createElement('a');
    link.href = 'javascript:;';
    link.className = 'tanzi-block-button';
    link.textContent = '屏蔽';
    link.addEventListener('click', (event) => {
      event.preventDefault();
      if (!confirm('屏蔽 ' + name + '？\n他的主题和楼层都不再显示，也加进论坛的短消息黑名单（他发不了短消息给你）；'
        + '坛子 App 开着「和论坛黑名单同步」的话也跟着屏蔽。')) return;
      addNames([name]);
    });
    target.appendChild(document.createTextNode(' | '));
    target.appendChild(link);
  }

  // ================= 论坛黑名单 =================

  function problem(message, notLoggedIn) {
    const error = new Error(message);
    error.notLoggedIn = !!notLoggedIn;
    return error;
  }

  // fetch 的 text() 一律按 UTF-8 解，论坛是 GBK，得自己解。
  async function fetchPage(url) {
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw problem('论坛回了 ' + response.status);
    const match = /charset=([\w-]+)/i.exec(response.headers.get('content-type') || '');
    const buffer = await response.arrayBuffer();
    let html;
    try {
      html = new TextDecoder(match ? match[1] : 'gbk').decode(buffer);
    } catch (error) {
      html = new TextDecoder('gbk').decode(buffer);
    }
    return { html, doc: new DOMParser().parseFromString(html, 'text/html') };
  }

  // 和 App 的 DiscuzPage.alert 一样：提示框里最后一段不是按钮的字。
  function alertMessage(doc, selector) {
    const box = doc.querySelector(selector);
    if (!box) return null;
    const paragraphs = Array.from(box.querySelectorAll('p'))
      .filter((p) => !p.classList.contains('alert_btnleft') && !p.classList.contains('alert_btn'))
      .map((p) => p.textContent.trim())
      .filter((text) => text && !/^\[.*\]$|点击这里返回|浏览器没有自动跳转/.test(text));
    return paragraphs.length ? paragraphs[paragraphs.length - 1] : box.textContent.trim() || null;
  }

  function asksToLogIn(message) {
    return !!message && /未登录|尚未登录|先登录|登录后才/.test(message);
  }

  function isLoginWall(html, doc) {
    return asksToLogIn(alertMessage(doc, '.alert_error, .alert_info')) || /discuz_uid\s*=\s*0\b/.test(html);
  }

  function isRemoveLink(link) {
    return link.classList.contains('remove') || (link.getAttribute('href') || '').includes('action=delblack');
  }

  // 和 App 的 PMBlacklistParser 一样：一个人是 div.blacklist 里的一行 li，先是指向资料页的名字，后面跟着「移除」链接。
  async function readBlacklist() {
    const { html, doc } = await fetchPage(PM_URL + '?action=viewblack');
    const container = doc.querySelector('div.blacklist');
    if (!container) {
      if (isLoginWall(html, doc)) throw problem('先登录论坛才能同步', true);
      throw problem('论坛的黑名单页认不出来');
    }
    const list = [];
    const seen = new Set();
    for (const item of container.querySelectorAll('li')) {
      const links = Array.from(item.querySelectorAll('a'));
      if (!links.some(isRemoveLink)) continue;
      const link = links.find((a) => !isRemoveLink(a));
      const name = link ? link.textContent.trim() : '';
      const key = name.toLowerCase();
      if (!name || key === EVERYONE || seen.has(key)) continue;
      seen.add(key);
      list.push(name);
    }
    const hash = /formhash=([0-9a-fA-F]{8})/.exec(html) || /name="formhash"\s+value="([0-9a-fA-F]+)"/.exec(html);
    return { names: list, formHash: hash ? hash[1] : null };
  }

  // 网址里的名字要 GBK 编码。浏览器没有 GBK 编码器，借这一页本身：页面是 GBK，链接网址问号后面的中文浏览器就照 GBK 编。
  // ASCII 里在网址中有特殊意思的先自己编掉。编完用 GBK 解回来对一遍，对不上（名字里有 GBK 没有的字）就是 null，不发。
  function blacklistURL(action, name, formHash) {
    let value = '';
    for (const char of name) {
      const code = char.codePointAt(0);
      if (code >= 0x80 || /[A-Za-z0-9\-._~]/.test(char)) value += char;
      else value += '%' + code.toString(16).toUpperCase().padStart(2, '0');
    }
    const link = document.createElement('a');
    link.href = PM_URL + '?action=' + action + '&formhash=' + formHash + '&user=' + value;
    const url = link.href;
    const encoded = url.slice(url.indexOf('&user=') + '&user='.length);
    return decodeGBK(encoded) === name ? url : null;
  }

  function decodeGBK(text) {
    const bytes = [];
    for (let i = 0; i < text.length; i += 1) {
      const hex = text.substr(i + 1, 2);
      if (text[i] === '%' && /^[0-9A-Fa-f]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16));
        i += 2;
      } else {
        bytes.push(text.charCodeAt(i) & 0xff);
      }
    }
    return new TextDecoder('gbk').decode(new Uint8Array(bytes));
  }

  // 论坛明说不行（比如没这个人）返回它的原话，别的接着推；没登录直接停。
  async function sendUpdate(url) {
    const { html, doc } = await fetchPage(url);
    const message = alertMessage(doc, '.alert_error');
    if (message) {
      if (asksToLogIn(message)) throw problem('先登录论坛才能同步', true);
      return message;
    }
    if (isLoginWall(html, doc)) throw problem('先登录论坛才能同步', true);
    return null;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function preview(list) {
    return list.slice(0, 10).join('、') + (list.length > 10 ? ' 等' : '');
  }

  function pull(force) {
    if (!force && Date.now() - GM_getValue('pulledAt', 0) < PULL_INTERVAL) return Promise.resolve(true);
    return enqueue(async () => {
      setStatus('正在读论坛黑名单…');
      try {
        const current = await readBlacklist();
        settle(current.names, '');
        return true;
      } catch (error) {
        handleError(error);
        return false;
      } finally {
        applyBlocks();
      }
    });
  }

  // 先读一遍拿到最新的名单和 formhash，论坛上已经有的不再加、没有的不再删，一个个推完再读一遍。
  function push(adds, removes) {
    return enqueue(async () => {
      setStatus('正在读论坛黑名单…');
      try {
        const current = await readBlacklist();
        const spelled = new Map(current.names.map((name) => [name.toLowerCase(), name]));
        const toAdd = adds.filter((name) => !spelled.has(name.toLowerCase()) && name.toLowerCase() !== EVERYONE);
        // 删的时候用论坛上的写法：大小写和论坛上记的不一样，论坛可能认不出来。
        const toRemove = removes.map((name) => spelled.get(name.toLowerCase())).filter(Boolean);
        const operations = toAdd.map((name) => ({ adding: true, name }))
          .concat(toRemove.map((name) => ({ adding: false, name })));
        if (operations.length && !current.formHash) throw problem('黑名单页上没找到 formhash');

        const unencodable = [];
        for (let index = 0; index < operations.length; index += 1) {
          const operation = operations[index];
          setStatus('正在同步到论坛黑名单' + (operations.length > 1 ? '：' + index + '/' + operations.length : '…'));
          const url = blacklistURL(operation.adding ? 'addblack' : 'delblack', operation.name, current.formHash);
          if (!url) {
            LOG('名字没法按论坛的 GBK 编码放进网址，没发：', operation.name, '（这一页的编码是', document.characterSet + '）');
            unencodable.push(operation.name);
            continue;
          }
          if (index > 0) await sleep(PUSH_INTERVAL);
          const message = await sendUpdate(url);
          if (message) LOG('论坛没收下一个' + (operation.adding ? '加' : '删') + '：', message);
        }

        const settled = operations.length ? await readBlacklist() : current;
        const settledKeys = new Set(settled.names.map((name) => name.toLowerCase()));
        const skipped = new Set(unencodable.map((name) => name.toLowerCase()));
        const refused = toAdd.filter((name) => !settledKeys.has(name.toLowerCase()) && !skipped.has(name.toLowerCase()));
        const stuck = toRemove.filter((name) => settledKeys.has(name.toLowerCase()) && !skipped.has(name.toLowerCase()));
        let note = '';
        if (refused.length) note += '。论坛没加上这 ' + refused.length + ' 人（多半是用户名不对）：' + preview(refused);
        if (stuck.length) note += '。论坛上没删掉：' + preview(stuck);
        if (unencodable.length) note += '。这几个名字没法按论坛的编码发出去：' + preview(unencodable);
        settle(settled.names, note);
        return true;
      } catch (error) {
        handleError(error);
        return false;
      } finally {
        applyBlocks();
      }
    });
  }

  function settle(list, note) {
    setNames(list);
    GM_setValue('pulledAt', Date.now());
    setStatus('已同步 ' + timeLabel(new Date()) + (list.length ? '' : '，论坛黑名单上还没有人') + note);
  }

  function handleError(error) {
    LOG('论坛黑名单没同步上', error);
    setStatus(error && error.notLoggedIn ? '先登录论坛才能同步' : '没同步上：' + ((error && error.message) || String(error)));
  }

  // 和坛子 App 一样：英文逗号、中文逗号、换行隔开；顿号、点、感叹号、空格是名字的一部分；重复的（不分大小写）只留一个。
  function splitNames(text) {
    const seen = new Set();
    const result = [];
    for (const piece of text.split(/[,，\r\n]+/)) {
      const name = piece.trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      result.push(name);
    }
    return result;
  }

  function addNames(list) {
    return push(list, []);
  }

  function removeName(name) {
    return push([], [name]);
  }

  // ================= 面板 =================

  // 样子照旧版客户端的「HiPDA BlackList」脚本：右上角菜单最后多一个「黑名单」，点开是右上角一块紫色面板，
  // 名单在最上面、每人后面一个 x，底下白色「同步」大按钮。id 用自己的：两个脚本都装着时别抢同一个元素。
  const panel = document.createElement('div');
  panel.id = 'tanzi-panel';
  panel.style.cssText = 'position:fixed;width: 303px;padding: 15px;top:20px;right:20px;z-index:99;color:#fff;background:#9287AE;'
    + 'border:2px solid #bfbfbf;opacity:0.95;text-align:left;font-size:14px !important; overflow-y: scroll; height:80%;';
  panel.innerHTML = `
    <a href="javascript:void(0)" id="tanzi-close" style="position:fixed; top:25px; right:25px; color:white">关闭</a>
    <a href="https://tranjazz.github.io/tanzi-site/" target="_blank" style="position:fixed; top:50px; right:25px; color:white">坛子 App</a>
    <div id="tanzi-list"></div><br /><br />
    <span id="tanzi-status"></span>
    <button id="tanzi-sync" style="height: 40px; width: 218px; cursor: pointer; border: 1px solid black; border-radius: 5px; display: block; opacity: 1; background-color: white; font-size:18px; margin-top: 8px">同步</button>
    <textarea id="tanzi-input" placeholder="要屏蔽的用户名，多个用逗号或换行隔开" style="display: block; width: 218px; height: 56px; box-sizing: border-box; margin-top: 8px"></textarea>
    <button id="tanzi-add">添加</button>
    <button id="tanzi-copy">复制全部</button>
  `;
  panel.style.display = 'none';
  const header = document.getElementById('header');
  if (header) header.insertBefore(panel, header.firstChild);
  else document.body.appendChild(panel);

  const entry = document.createElement('a');
  entry.href = 'javascript:void(0)';
  entry.textContent = '黑名单';
  const menu = document.getElementById('umenu');
  if (menu) {
    menu.appendChild(document.createTextNode(' | '));
    menu.appendChild(entry);
  } else {
    entry.style.cssText = 'position:fixed; top:20px; right:20px; z-index:99;';
    document.body.appendChild(entry);
  }

  function showPanel(visible) {
    panel.style.display = visible ? '' : 'none';
    if (visible) pull(false);
  }

  const syncButton = panel.querySelector('#tanzi-sync');

  entry.addEventListener('click', () => showPanel(panel.style.display === 'none'));
  panel.querySelector('#tanzi-close').addEventListener('click', () => showPanel(false));
  syncButton.addEventListener('click', () => {
    syncButton.textContent = '同步中...';
    pull(true).then((ok) => {
      syncButton.textContent = ok ? '同步成功' : '同步失败';
    });
  });
  panel.querySelector('#tanzi-copy').addEventListener('click', () => {
    if (!names.length) return;
    navigator.clipboard.writeText(names.join(',')).then(
      () => setStatus('已复制 ' + names.length + ' 个用户名，逗号隔开'),
      () => setStatus('浏览器不让复制，手动选中上面的名单复制吧')
    );
  });
  panel.querySelector('#tanzi-add').addEventListener('click', () => {
    const input = panel.querySelector('#tanzi-input');
    const list = splitNames(input.value);
    if (!list.length) return;
    input.value = '';
    addNames(list);
  });

  function setStatus(text) {
    status = text;
    render();
  }

  function timeLabel(date) {
    return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
  }

  function render() {
    const summary = names.length ? '（共 ' + names.length + ' 人' + (hiddenCount ? '，这一页藏了 ' + hiddenCount + ' 个' : '') + '）' : '';
    panel.querySelector('#tanzi-status').textContent = status + summary;
    // 名字用 textContent 放：用户名里可能有尖括号之类，不能拼成 HTML。
    const list = panel.querySelector('#tanzi-list');
    list.textContent = '';
    names.forEach((name, index) => {
      if (index > 0) list.appendChild(document.createElement('br'));
      const label = document.createElement('span');
      label.style.fontSize = '12px';
      label.textContent = name;
      const remove = document.createElement('a');
      remove.textContent = 'x';
      remove.addEventListener('click', () => {
        if (confirm('解除屏蔽 ' + name + '？\n也会从论坛的短消息黑名单里删掉。')) removeName(name);
      });
      list.appendChild(label);
      list.appendChild(document.createTextNode('\u00a0\u00a0'));
      list.appendChild(remove);
    });
  }

  // ================= 开始 =================

  applyBlocks();
  pull(false);
})();
