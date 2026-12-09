# Spotify 网页版广告跳过

一个跑在 Spotify Web Player 上的油猴脚本：识别音频广告后先静音并尽量无损快进，必要时回退到切断媒体源，广告结束自动恢复音乐；同时支持连播广告、播放器假死恢复，以及系统媒体卡片的点赞控制。

[English](README.md) | **简体中文**

**版本：** 3.9.5

- [从 Greasy Fork 安装](https://greasyfork.org/zh-CN/scripts/603454)
- [从 GitHub 安装](https://raw.githubusercontent.com/devycx/spotify-ad-skipper/main/spotify-ad-skipper.user.js)
- 适用于 `https://open.spotify.com/*`，桌面浏览器和支持油猴的移动浏览器均可使用。

## 它做什么

- 结合播放底栏 DOM 与 Media Session 元数据提前识别广告并预静音，不依赖歌曲或广告时长。
- 优先无损处理：提高广告播放速率并跳到接近自然结束的位置。若 metadata 一直未就绪，或 Spotify 反复撤销快进/倍速，则回退到 `pause()` + `removeAttribute('src')` + `load()`。
- 每条广告最多清 2 次媒体源，连续广告共享最多 6 次的清源预算；单轮跳过还有 35 秒硬上限，避免无限重试拖死播放器。
- 广告结束后自动恢复播放，并能区分连播广告，避免过早重置整组广告的安全计数。
- 后台或切网导致播放假死时，先尝试轻量重连；仍未恢复才自动刷新，3 分钟内最多一次，且页面会显示提示。
- 已点赞歌曲会在系统媒体卡片标题前显示 `♥`。默认把媒体卡片的**上一首**按钮映射为点赞/取消点赞切换；可在 `CONFIG` 中修改 `mediaCardLikeAction`、`mediaCardUnlikeAction` 来改键或关闭。

## 隐私与权限

脚本申请 `unsafeWindow`，用于在页面上下文 hook Spotify 的媒体元素、Media Session 和 WebSocket。没有统计、远程代码或数据收集。唯一主动发起的网络探测是在自动刷新前，向 `open.spotify.com` 发出的同源 `HEAD` 请求，用来确认网络是否可达。

## 已知限制与兼容性

- 本脚本主要在移动浏览器上开发和测试（例如支持油猴的安卓浏览器）。
- 在某些桌面浏览器 / 账号 / 地区，Spotify Web Player 会执行更严格的广告播放检测。打断广告流可能导致播放器暂停并卡在 0:00，需要刷新页面或禁用脚本才能恢复。
- 不要在 open.spotify.com 上把本脚本和网络层广告拦截器（uBlock Origin、Brave Shields、AdGuard）一起使用，因为拦截广告请求同样会让播放卡住。
- 这是业余时间维护的个人项目——如果在桌面浏览器上卡住，请改用专注于桌面端的拦截方案。


- 广告与点赞按钮识别依赖 Spotify 当前的 DOM、文案和 Media Session 行为，网站改版后可能需要更新。
- 处理的是媒体元素里的音频广告，不覆盖页面插屏或所有服务端直接切流的情况。
- 浏览器或系统直接冻结、杀掉后台标签页时，脚本无法执行；稳定后台播放仍取决于浏览器与系统省电设置。
- 可通过 `CONFIG.autoReload = false` 关闭自动刷新。界面语言默认跟随浏览器，也可用 `CONFIG.locale` 强制指定。
- 这不是 Spotify Premium 解锁工具；只有使用配置的媒体卡片按钮时，才会点击页面现有点赞/取消点赞控件，不会修改其他账户数据。

## 原始版本与许可

初版来自 [simonwep 的 gist](https://gist.github.com/simonwep/24f8cdcd6d32d86e929004013bd660ae)。这一版在其基础上重写了检测、跳过、恢复与媒体卡片逻辑。MIT License，见 [LICENSE](LICENSE)。
