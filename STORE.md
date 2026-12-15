# 上架清单 · Chrome Web Store / Microsoft Edge Add-ons

## 0. 发布前必须先确认

1. **名称冲突**：Chrome 商店已有一个非常流行的同名扩展 **Global Speed**。继续使用同名可能造成审核混淆、品牌投诉或用户误认。建议改成更有区分度的名称，例如 `Site Speed`、`Video Pace`、`Speedmark`，并同步修改 `manifest.json`、弹窗/选项页标题、README。改名前不要提交。
2. **素材版权**：确认 `app.png`、图标和截图均由你本人创作、购买或获得授权。
3. **隐私政策 URL**：把 `PRIVACY.md` 发布到公开可访问的 URL（GitHub Pages、个人网站、公开 Gist 等），填入商店后台。即使后台不强制，也建议提供。
4. **截图**：准备至少 1 张商店截图（见第 5 节），不要包含个人信息或调试界面。
5. **版本号**：每次提交前同步提升 `manifest.json` 与 `package.json` 的 `version`（打包脚本会校验两者一致）。

## 1. 本地打包

```bash
npm run pack
```

产物：

- `dist/global-speed-<version>.zip`：上传到商店的 ZIP
- `dist/global-speed-<version>/`：解压后的运行时目录，可直接「加载已解压的扩展程序」验证

打包脚本只复制运行时文件：`manifest.json`、`background.js`、`content.js`、`quality.js`、`shared/`、`popup/`、`options/`、`icons/`。测试页、`app.png`、`tools/`、`README.md`、`package.json` 都不会进入 ZIP。ZIP 根目录必须是 `manifest.json`，脚本会校验。

需要 Python 3（创建 ZIP；也可用 `PYTHON` 环境变量指定解释器）。

上架前请把 `dist/global-speed-<version>/` 加载到干净的 Chrome/Edge 配置中，确认：

- 弹窗能打开，当前站点调速生效
- 刷新页面后规则保留
- 选项页可增删改规则
- 工具栏徽章正常
- 无控制台报错

## 2. Chrome Web Store

1. 注册 **Chrome Web Store Developer Dashboard**（Google 账号，通常一次性 $5 注册费，需身份验证；以控制台为准）。
2. 新建项目，上传 `dist/global-speed-<version>.zip`。
3. 填写 Store listing：
   - 名称、简短说明（≤132 字符）、详细说明
   - 分类：Productivity / Tools
   - 语言：中文（简体）；有余力可加英文
   - 截图：至少 1 张，1280×800 或 640×400，PNG/JPEG，最多 5 张
   - 小型宣传图 440×280（可选）；顶部宣传图 1400×560（可选）
   - 隐私政策 URL、支持 URL、支持邮箱
4. 填写 Privacy practices（隐私实务）：
   - **Single purpose**：控制并记忆 HTML5 视频的站点级播放速度，并可选自动选择最高播放画质。
   - **权限理由**：
     - `http://*/*`、`https://*/*`：视频可能出现在任意网站；扩展需要在页面中查找 `<video>`、读取顶层域名实现按站点调速，并在开启「默认最高画质」时访问页面播放器的清晰度接口。扩展不会上传页面内容。
     - `storage`：保存站点规则、默认速度、最高画质开关和总开关状态。
     - 未申请 `tabs` 或 `scripting`，能力保持在最小范围。
   - **远程代码**：No。所有脚本都打包在扩展内，无 `eval`、无远程加载。
   - **数据用途**：不向开发者服务器收集/传输数据。规则保存在 `chrome.storage.sync`，可能由浏览器账号同步；不包含浏览历史或页面内容。
5. 选择可见性：先用 **Unlisted**（仅链接可见）或受信任测试者测试，确认后再改 Public。
6. 提交审核。全站 host 权限可能触发更严格的人工审核，说明单一用途和最小权限即可；审核时间以控制台为准。

## 3. Microsoft Edge Add-ons

1. 打开 **Microsoft Edge Partner Center**，用 Microsoft 账号注册开发者（目前通常免费）。
2. 创建新扩展，上传同一个 ZIP。
3. 填写 Listing：
   - 名称、简短/详细说明、分类、语言
   - 商店 Logo：控制台通常要求 300×300 PNG（可用 `app.png` 重新生成）
   - 截图：1280×800 或 640×480（以控制台提示为准）
   - 宣传图 440×280（可选）
   - 隐私政策 URL、支持信息
4. 填写隐私/数据使用说明，提交审核。
5. Edge 审核周期与要求以 Partner Center 为准。

## 4. 商店文案（可直接改）

**简短说明**

> 为任意网站控制 HTML5 视频播放速度，并按站点记住不同倍速；可选默认最高画质。支持 0.1×–16×、快捷键和规则管理。

**详细说明**

```text
Global Speed 让你为不同网站记住不同的视频播放速度。

· 0.1× – 16×，支持预设按钮、对数滑块和 Alt+↑ / ↓ / 0 快捷键
· 调整后自动保存到当前域名；子域名自动匹配父域规则
· 未标记网站使用默认速度；1× 时不主动干预网站自身速度
· iframe 内的视频同步使用顶层页面的规则
· 工具栏徽章显示当前生效倍速
· 可选「默认最高画质」：在 YouTube、Bilibili、抖音及常见 HLS/DASH 播放器自动选择最高清晰度
· 独立的规则管理页，可集中增删改
· 设置保存在浏览器同步存储中，可跨设备同步

扩展不发起网络请求，不上传页面内容，不包含广告、统计或远程代码。
```

**权限理由**（可粘贴到审核说明）

```text
This extension has a single purpose: let users control and remember HTML5 video playback speed per website, with an optional "highest quality" preference.

Host access (http/https): Videos can be embedded on any website. The content script must run on all HTTP(S) pages to locate <video> elements and read the top-level hostname for rule matching. When the user enables the optional highest-quality switch, a page-world script selects the highest available quality through the site's player controls or quality API (YouTube, Bilibili, Douyin, or common HLS/DASH player libraries). It does not transmit page content.

Storage: Saves per-site speed rules, the default speed, the highest-quality switch, and the enabled state in chrome.storage.sync. No data is sent to the developer. No remote code is used.
```

**测试说明**（可粘贴到 Test instructions）

```text
1. Install the extension and open any public page containing an HTML5 <video>.
2. Click the toolbar icon, choose 1.5×, and confirm the video speeds up.
3. Reload the page; the 1.5× rule should persist for that hostname.
4. Open the extension options page; add/edit/delete a site rule and change the default speed.
5. No login, account, or special credentials are required.
```

## 5. 截图建议

准备 3–4 张：

1. 弹窗主界面（某视频站点 + 当前速度）
2. 弹窗暗色模式
3. 规则管理页（有 2–3 条规则）
4. 快捷键/作用范围说明（可选，用真实界面截图，不要只放文字）

Chrome 用 1280×800 或 640×400；Edge 用 1280×800 或 640×480。避免显示个人域名、书签、聊天内容或真实账号信息。可以用一个中性渐变背景 + 居中的扩展界面截屏，保持品牌一致。

## 6. 更新版本

1. 修改 `manifest.json` 和 `package.json` 的 `version` 为更高版本（例如 1.0.1）。
2. `npm run pack` 重新生成 ZIP。
3. 在 Chrome/Edge 后台创建新版本并上传，填写更新说明。
4. 审核通过后商店会自动分发更新。

## 7. 审核前自查

- [ ] 名称与已有产品不冲突
- [ ] 图标/截图有使用权
- [ ] ZIP 根目录有 `manifest.json`，无 `test/`、`tools/`、`app.png`
- [ ] 版本号已提升，且 manifest/package.json 一致
- [ ] 干净配置下加载 `dist/global-speed-<version>/` 通过
- [ ] 隐私政策 URL 可公开访问，联系方式有效
- [ ] 单一用途、权限理由、远程代码、数据用途填写完整
- [ ] 无远程代码、无广告/联盟链接、无数据采集