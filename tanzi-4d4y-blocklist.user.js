// ==UserScript==
// @name         坛子 · 4D4Y 屏蔽列表
// @namespace    https://tranjazz.github.io/tanzi-site/
// @version      1.0.0
// @description  和 iPhone、iPad 上的坛子用同一份 4D4Y 屏蔽列表（存在你自己的 iCloud 里）：被屏蔽的人的主题、楼层不显示，每一楼多一个「屏蔽」。
// @author       坛子
// @match        https://www.4d4y.com/forum/*
// @require      https://cdn.apple-cloudkit.com/ck/2/cloudkit.js
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-end
// @updateURL    https://tranjazz.github.io/tanzi-site/tanzi-4d4y-blocklist.user.js
// @downloadURL  https://tranjazz.github.io/tanzi-site/tanzi-4d4y-blocklist.user.js
// ==/UserScript==

// 坛子 App 那边：「设置 → 屏蔽列表 → 和电脑浏览器同步（iCloud）」（`BrowserBlocklistSync`）。
// 两边读写的是同一条记录：容器 iCloud.jiang.tanzi、私有库默认区、记录类型 BlockList、记录名 blocklist.4d4y、字段 names（字符串列表）。
// 私有库只有登着那个 Apple 账户的人自己看得到。改一下：先读最新的那一份、在上面加或删、带着读到的版本号存回去；
// 中间被别处（App、另一个浏览器）改过就重新读了再来，最多三回。

(function () {
  'use strict';

  const CONFIG = {
    container: 'iCloud.jiang.tanzi',
    // 在 CloudKit 控制台给 iCloud.jiang.tanzi 建的 API Token（Sign In Callback 选 postMessage，允许 https://www.4d4y.com）。
    // 这个 token 本来就是给网页用的、会写在网页里，不是密码；名单在每个人自己的私有库里，拿着它也看不到别人的。
    apiToken: 'deb48db0f5264253562c4a8addba90a0383d1d89fbc6ff54bb5202e3211d2627',
    // App Store、TestFlight 装的坛子用正式环境；Xcode 直接装的调试版用开发环境，测试时改成 'development'。
    environment: 'development',
    recordType: 'BlockList',
    recordName: 'blocklist.4d4y',
    field: 'names',
  };

  // 离上次从 iCloud 拉不到这么久，开新页面时就用本机缓存的，不再去问。
  const PULL_INTERVAL = 60 * 1000;

  let names = GM_getValue('names', []);
  let keys = new Set(names.map((name) => name.toLowerCase()));
  let signedIn = false;
  let status = '';
  let hiddenCount = 0;

  // 读、改 iCloud 排成一队，一个一个来：连着点好几个「屏蔽」，后面的等前面的存完再读、再改，谁也不会被丢掉或者盖掉。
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
      if (!confirm('屏蔽 ' + name + '？\n他的主题和楼层都不再显示，坛子 App 里也跟着屏蔽。')) return;
      addNames([name]);
    });
    target.appendChild(document.createTextNode(' | '));
    target.appendChild(link);
  }

  // ================= iCloud =================

  function database() {
    return CloudKit.getDefaultContainer().privateCloudDatabase;
  }

  function describe(error) {
    if (!error) return '不知道哪儿出了错';
    return error.reason || error.ckErrorCode || error.message || String(error);
  }

  function namesOf(record) {
    const field = record && record.fields && record.fields[CONFIG.field];
    return field && Array.isArray(field.value) ? field.value : [];
  }

  async function fetchRecord() {
    const response = await database().fetchRecords([CONFIG.recordName]);
    if (response.hasErrors) {
      const error = response.errors[0];
      if (error.ckErrorCode === 'NOT_FOUND') return null;
      throw error;
    }
    return response.records[0] || null;
  }

  function pull(force) {
    if (!signedIn) return Promise.resolve();
    const last = GM_getValue('pulledAt', 0);
    if (!force && Date.now() - last < PULL_INTERVAL) return Promise.resolve();
    return enqueue(async () => {
      setStatus('正在从 iCloud 读…');
      try {
        const record = await fetchRecord();
        setNames(namesOf(record));
        GM_setValue('pulledAt', Date.now());
        setStatus(record ? '已同步 ' + timeLabel() : 'iCloud 里还没有名单：在坛子 App 里打开「和电脑浏览器同步」，或者在这里屏蔽一个人');
      } catch (error) {
        handleError(error);
      } finally {
        applyBlocks();
      }
    });
  }

  // 读最新的一份、改、带着版本号存回去；被别处改过（CONFLICT）就重来。
  function change(mutate) {
    if (!signedIn) {
      showPanel(true);
      setStatus('先点上面的按钮登录 iCloud（和 iPhone 上同一个 Apple 账户），才能屏蔽、解除');
      return Promise.resolve();
    }
    return enqueue(async () => {
      setStatus('正在存到 iCloud…');
      try {
        for (let attempt = 1; attempt <= 3; attempt += 1) {
          const fresh = await fetchRecord();
          const next = mutate(namesOf(fresh));
          const record = {
            recordType: CONFIG.recordType,
            recordName: CONFIG.recordName,
            fields: { [CONFIG.field]: { value: next } },
          };
          if (fresh) record.recordChangeTag = fresh.recordChangeTag;
          const response = await database().saveRecords([record]);
          if (response.hasErrors) {
            const error = response.errors[0];
            if (error.ckErrorCode === 'CONFLICT' && attempt < 3) continue;
            throw error;
          }
          setNames(namesOf(response.records[0]));
          GM_setValue('pulledAt', Date.now());
          setStatus('已同步 ' + timeLabel());
          return;
        }
      } catch (error) {
        handleError(error);
      } finally {
        applyBlocks();
      }
    });
  }

  function handleError(error) {
    if (error && error.ckErrorCode === 'AUTHENTICATION_REQUIRED') {
      signedIn = false;
      setStatus('iCloud 登录过期了，点上面的按钮重新登录');
      return;
    }
    setStatus('没同步上：' + describe(error));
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
    return change((current) => {
      const have = new Set(current.map((name) => name.toLowerCase()));
      return current.concat(list.filter((name) => !have.has(name.toLowerCase())));
    });
  }

  function removeName(name) {
    return change((current) => current.filter((item) => item.toLowerCase() !== name.toLowerCase()));
  }

  let cloudKitStarted = false;

  function startCloudKit() {
    if (cloudKitStarted || !window.CloudKit || !CloudKit.configure) return;
    cloudKitStarted = true;
    if (!CONFIG.apiToken) {
      setStatus('脚本里还没填 iCloud 的 API Token，眼下只按本机记着的名单藏人');
      return;
    }
    CloudKit.configure({
      locale: 'zh-cn',
      containers: [{
        containerIdentifier: CONFIG.container,
        apiTokenAuth: {
          apiToken: CONFIG.apiToken,
          persist: true,
          signInButton: { id: 'tanzi-ck-sign-in', theme: 'black' },
          signOutButton: { id: 'tanzi-ck-sign-out', theme: 'black' },
        },
        environment: CONFIG.environment,
      }],
    });
    const container = CloudKit.getDefaultContainer();

    function gotoSignedIn() {
      signedIn = true;
      render();
      pull(false);
      container.whenUserSignsOut().then(gotoSignedOut);
    }

    function gotoSignedOut() {
      signedIn = false;
      setStatus('没登录 iCloud：点上面的按钮，用和 iPhone 上同一个 Apple 账户登录');
      container.whenUserSignsIn().then(gotoSignedIn).catch(gotoSignedOut);
    }

    container.setUpAuth()
      .then((user) => (user ? gotoSignedIn() : gotoSignedOut()))
      .catch((error) => setStatus('iCloud 登录没准备好：' + describe(error)));
  }

  // ================= 面板 =================

  const style = document.createElement('style');
  style.textContent = `
    #tanzi-toggle { position: fixed; right: 16px; bottom: 16px; z-index: 9999; padding: 6px 12px; border-radius: 16px;
      background: #1f4b40; color: #f6eedc; font-size: 13px; cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,.25); }
    #tanzi-panel { position: fixed; right: 16px; bottom: 56px; z-index: 9999; width: 300px; max-height: 70vh; overflow-y: auto;
      padding: 14px; border-radius: 10px; background: #fff; color: #222; font-size: 13px; line-height: 1.6;
      box-shadow: 0 4px 20px rgba(0,0,0,.25); }
    #tanzi-panel h3 { margin: 0 0 6px; font-size: 15px; }
    #tanzi-panel .tanzi-muted { color: #777; font-size: 12px; }
    #tanzi-panel button { margin: 4px 6px 4px 0; padding: 2px 10px; cursor: pointer; }
    #tanzi-panel textarea { width: 100%; box-sizing: border-box; height: 56px; margin-top: 6px; }
    #tanzi-panel ul { margin: 6px 0 0; padding: 0; list-style: none; }
    #tanzi-panel li { display: flex; justify-content: space-between; border-bottom: 1px solid #eee; padding: 2px 0; }
    #tanzi-panel li a { color: #c33; cursor: pointer; }
  `;
  document.head.appendChild(style);

  const toggle = document.createElement('div');
  toggle.id = 'tanzi-toggle';
  document.body.appendChild(toggle);

  const panel = document.createElement('div');
  panel.id = 'tanzi-panel';
  panel.style.display = 'none';
  panel.innerHTML = `
    <h3>坛子 · 4D4Y 屏蔽列表</h3>
    <div class="tanzi-muted">和 iPhone、iPad 上的坛子同一份（坛子里打开「设置 → 屏蔽列表 → 和电脑浏览器同步」）。</div>
    <div id="tanzi-ck-sign-in"></div>
    <div id="tanzi-ck-sign-out"></div>
    <div id="tanzi-status" class="tanzi-muted"></div>
    <div>
      <button id="tanzi-sync">立即同步</button>
      <button id="tanzi-copy">复制全部</button>
    </div>
    <textarea id="tanzi-input" placeholder="要屏蔽的用户名，多个用逗号或换行隔开"></textarea>
    <button id="tanzi-add">添加</button>
    <ul id="tanzi-list"></ul>
  `;
  document.body.appendChild(panel);

  function showPanel(visible) {
    panel.style.display = visible ? '' : 'none';
    if (visible) pull(false);
  }

  toggle.addEventListener('click', () => showPanel(panel.style.display === 'none'));
  panel.querySelector('#tanzi-sync').addEventListener('click', () => pull(true));
  panel.querySelector('#tanzi-copy').addEventListener('click', () => {
    if (!names.length) return;
    navigator.clipboard.writeText(names.join(',')).then(
      () => setStatus('已复制 ' + names.length + ' 个用户名，逗号隔开'),
      () => setStatus('浏览器不让复制，手动选中下面的名单复制吧')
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

  function timeLabel() {
    const now = new Date();
    return String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  }

  function render() {
    toggle.textContent = '坛子屏蔽 · ' + names.length + (hiddenCount ? '（这一页藏了 ' + hiddenCount + '）' : '');
    panel.querySelector('#tanzi-status').textContent = status;
    const list = panel.querySelector('#tanzi-list');
    list.textContent = '';
    for (const name of names) {
      const item = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = name;
      const remove = document.createElement('a');
      remove.textContent = '移除';
      remove.addEventListener('click', () => {
        if (confirm('解除屏蔽 ' + name + '？')) removeName(name);
      });
      item.appendChild(label);
      item.appendChild(remove);
      list.appendChild(item);
    }
  }

  // ================= 开始 =================

  applyBlocks();
  window.addEventListener('cloudkitloaded', startCloudKit);
  // @require 进来的 cloudkit.js 可能已经加载完、事件早就发过了。
  setTimeout(startCloudKit, 0);
})();
