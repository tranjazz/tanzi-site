# 上架用的两个网页

App Store Connect 要求两个**必须能打开**的网址：

| 用途 | 文件 |
|---|---|
| App 支持 URL | `support.html` |
| 隐私政策 URL | `privacy.html` |

`index.html` 是落地页，两个都链着，顺便说明「非官方」。

还有一个 `moderation.json`，**不是网页，是 App 每次回到前台都会去拉的移除名单**
（`Tanzi/Core/ContentModeration.swift` 里的 `ModerationList`，地址写死为
`https://tranjazz.github.io/tanzi-site/moderation.json`）。必须和 html 放在同一个仓库根目录。

还有一个 `tanzi-4d4y-blocklist.user.js`：**电脑浏览器（Tampermonkey）里用的 4D4Y 屏蔽脚本**
（App 里「复制脚本地址」给的就是它，地址写死在 `PMBlacklistSync.scriptAddress`：`https://tranjazz.github.io/tanzi-site/tanzi-4d4y-blocklist.user.js`）。
同样放根目录。不用填任何 token、不用后台设置。

## 浏览器屏蔽脚本

名单就是 4D4Y 论坛自己的**短消息黑名单**（`pm.php?action=viewblack`）：脚本在浏览器里用你登着的论坛账号直接读写它，
坛子 App 打开「设置 → 屏蔽列表 → 和论坛黑名单同步」读写的也是它，两边就是同一份。名单里的人发不了短消息给你（论坛黑名单本来的意思）。

- 装法：电脑上装 Tampermonkey（Chrome 的话，扩展页里 Tampermonkey 的「允许运行用户脚本」要打开），浏览器里打开上面那个地址，点安装。
- 用法：4D4Y 右上角菜单最后多一个「黑名单」，点开右上角紫色面板（样子照旧版客户端的「HiPDA BlackList」脚本）；每一楼多一个「屏蔽」。
- 装着那个旧脚本的，先在 Tampermonkey 里停用它：两个都开，菜单里两个「黑名单」、每一楼两个「屏蔽」。旧脚本用的 iCloud 对国区 Apple 账户也已经登不上了。
- 出问题看浏览器 F12 → Console 里 `[坛子屏蔽]` 开头的几行。

为什么不走 iCloud：苹果的 CloudKit 网页登录（CloudKit JS）不认中国大陆的 Apple 账户（iCloud 由云上贵州运营）——
登录窗口给了凭据，CloudKit 服务器第一次用就回 421「没登录」。3.8 测试时试过（脚本 1.0.x），新旧两个脚本都一样，就改成了现在这样。
CloudKit 控制台里那时建的 `BlockList` 记录类型、API Token 用不上了，留着不碍事，想清可以删掉 token。

## 内容来源

`privacy.html` 的正文**逐字取自** `Tanzi/Features/Settings/LegalScreens.swift` 里的
`LegalText.privacy`。审核员会拿网页和 App 内的文字对照，**改一边就得改另一边**。

比对方法：

```bash
bash Tools/check_legal.sh
```

## 怎么发布（GitHub Pages，免费）

1. 在 GitHub 建一个**公开**仓库，比如 `tanzi-site`
2. 把这三个 html、`moderation.json` 和 `tanzi-4d4y-blocklist.user.js` 传上去（放根目录，不要放子目录）
3. 仓库 → Settings → Pages → Source 选 `Deploy from a branch` → 分支 `main`、目录 `/ (root)` → Save
4. 等一两分钟，地址是：

```
https://<你的用户名>.github.io/tanzi-site/
https://<你的用户名>.github.io/tanzi-site/support.html
https://<你的用户名>.github.io/tanzi-site/privacy.html
```

5. 在 App Store Connect 里填后两个

## 检查

发布后先在**手机 Safari** 里打开一遍，确认：

- 能打开，不是 404
- 中文不乱码
- 深色模式下文字看得清
- 邮件链接能点

审核员打不开这两个链接会直接拒。

另外在 Safari 里打开 `https://tranjazz.github.io/tanzi-site/moderation.json`，确认能看到 JSON 原文（不是 404）。

## 处理举报（24 小时内）

苹果 1.2 要求：收到举报 24 小时内**移除内容并逐出发布者**。App 没有服务器，靠的就是 `moderation.json`。

举报邮件长这样（App 自动生成，标题 `[举报] 论坛名 · 原因`）：

```
论坛：4D4Y（4d4y）
帖子：某某某（tid 3469094）
楼层：12 楼（pid 71234567）
发布者：someone
原因：辱骂、骚扰或人身攻击
链接：https://...
```

收到后：

1. 点链接核实
2. 改 `moderation.json`，按括号里的站点 id 找到对应那一段：
   - 逐出这个人：用户名加进 `users`（不分大小写）
   - 移除一楼：pid 加进 `posts`（V2EX、NGA、LINUX SB 的主楼 pid 是负的帖子号，照抄邮件里的数字，负号别丢）
   - 移除整个帖子：tid 加进 `threads`
   - 某个词以后一律过滤：加进最外层的 `keywords`（所有论坛通用）
3. 推到 GitHub。Pages 一两分钟生效，App 回到前台时最多再等 30 分钟就会拉到
4. 回信告诉举报人已处理；论坛那边的帖子请同时向论坛版主反映

格式：

```json
{
  "keywords": ["某个词"],
  "sites": {
    "4d4y":     { "users": ["someone"], "threads": [3469094], "posts": [71234567] },
    "chiphell": { "users": [], "threads": [], "posts": [] },
    "v2ex":     { "users": [], "threads": [], "posts": [-1234567] },
    "nga":      { "users": [], "threads": [], "posts": [] },
    "enshan":   { "users": [], "threads": [], "posts": [] },
    "stage1st": { "users": [], "threads": [], "posts": [] },
    "linuxdo":  { "users": [], "threads": [], "posts": [] },
    "linuxsb":  { "users": [], "threads": [], "posts": [] },
    "nodeseek": { "users": [], "threads": [], "posts": [] },
    "deepflood": { "users": [], "threads": [], "posts": [] }
  }
}
```

各论坛的键（`ForumSite.id`）：4D4Y 是 `4d4y`、Chiphell `chiphell`、V2EX `v2ex`、NGA `nga`、恩山 `enshan`、Stage1st `stage1st`、
LINUX DO `linuxdo`（3.8 build 78 起）、LINUX SB `linuxsb`（3.9 build 11 起）、NodeSeek `nodeseek`（3.9 build 75 起）、DeepFlood `deepflood`（3.9 build 76 起），就是举报邮件「论坛：」后面括号里的那个。
NodeSeek、DeepFlood 的楼层号（`posts`）是楼层上的 `data-comment-id`，不是楼号。少一段不会出错（那个论坛当成没有要移除的），可键写错了那一段就不生效。

**JSON 写错了 App 会忽略整份新名单、继续用上一份**，推之前可以用 `python -m json.tool moderation.json` 检查一下。
