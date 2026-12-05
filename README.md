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

还有一个 `tanzi-4d4y-blocklist.user.js`：**电脑浏览器（Tampermonkey）里用的 4D4Y 屏蔽脚本**，和坛子 App 用同一份屏蔽列表
（App 那边是 `BrowserBlocklistSync`，地址写死为 `https://tranjazz.github.io/tanzi-site/tanzi-4d4y-blocklist.user.js`）。
同样放根目录。**传上去之前先把里面的 `apiToken` 填好**，见下面「浏览器屏蔽脚本要的 iCloud 设置」。

## 浏览器屏蔽脚本要的 iCloud 设置（只做一次）

脚本和 App 读写的是 iCloud 里同一条记录：容器 `iCloud.jiang.tanzi`、私有库默认区、记录类型 `BlockList`、记录名 `blocklist.4d4y`、
字段 `names`（String List）。浏览器要能读写，得在 [CloudKit 控制台](https://icloud.developer.apple.com/) 做三件事：

1. **建表结构**：Xcode 直接装一个调试版到登着 iCloud 的手机上，进 4D4Y 的「设置 → 屏蔽列表」，打开「和电脑浏览器同步（iCloud）」。
   App 会在**开发环境**里建出 `BlockList` 这种记录和 `names` 这个字段（控制台 → Schema → Record Types 里能看到）。
2. **发布到正式环境**：控制台 → 左下角 Deploy Schema Changes… → 确认里面有 `BlockList` → Deploy。不发布的话，App Store、TestFlight 装的
   坛子一打开这个开关就报错（大意是正式环境里没有这个记录类型），浏览器脚本也读不到。
3. **建一个给网页用的 API Token**：控制台 → 容器 `iCloud.jiang.tanzi` → Tokens & Keys（API Access）→ 新建 API Token，
   名字随便（比如「4D4Y 屏蔽脚本」），Sign In Callback 选 **postMessage**，允许的来源填 `https://www.4d4y.com`。
   把生成的 token 填进 `tanzi-4d4y-blocklist.user.js` 里的 `apiToken`，再传到 GitHub。
   这个 token 本来就是写在网页里的、不是密码：每个人的名单在他自己的私有库里，拿着 token 也看不到别人的。

测试时：Xcode 装的调试版连的是开发环境，脚本里的 `environment` 临时改成 `'development'` 才看得到同一份；
上架前改回 `'production'`。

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
   - 移除一楼：pid 加进 `posts`（V2EX 的主楼 pid 是负的帖子号，照抄邮件里的数字）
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
    "nga":      { "users": [], "threads": [], "posts": [] }
  }
}
```

**JSON 写错了 App 会忽略整份新名单、继续用上一份**，推之前可以用 `python -m json.tool moderation.json` 检查一下。
