<div align="center">
  <img src="assets/logo.svg" alt="xjtu-syxt-ppt Logo" width="84" height="84" />
  <h1>xjtu-syxt-ppt 助手</h1>
  <p>
    <strong>西安交通大学思源学堂 / 资源管理平台（<code>rms-v5.xjtu.edu.cn</code>）极速无水印 PPT 提取扩展</strong><br />
    独立 Chrome / Edge 浏览器扩展 · 8 路帧同步解码 · 内置离线中文 OCR · 原生 PPTX &amp; A4 双页笔记讲义 PDF
  </p>

  <p>
    <a href="https://github.com/Mistral0402/xjtu-syxt-ppt/releases/latest"><img src="https://img.shields.io/badge/Release-v1.0.0-0ea5e9?style=for-the-badge" alt="Latest Release" /></a>
    <a href="https://mistral0402.github.io/xjtu-syxt-ppt/"><img src="https://img.shields.io/badge/产品主页与安装指南-立即打开-10b981?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Homepage" /></a>
    <a href="https://github.com/Mistral0402/xjtu-syxt-ppt/actions/workflows/ci.yml"><img src="https://img.shields.io/badge/CI-Tests-6366f1?style=for-the-badge&logo=githubactions&logoColor=white" alt="CI Tests" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-475569?style=for-the-badge" alt="MIT License" /></a>
  </p>

  <p>
    <strong>简体中文</strong> &nbsp;|&nbsp; <a href="./README.en.md">English</a>
  </p>
</div>

---

## 快速安装（30 秒完成，无需篡改猴）

### 方式一：Windows PowerShell 单行命令一键部署（推荐）

打开 **Windows PowerShell**（按 `Win + X` → 选择「终端 / PowerShell」），点击下方代码块右上角复制按钮粘贴回车即可自动下载、解压、永久部署并打开对应浏览器（自动识别 Edge / Chrome）扩展页：

**国内加速镜像（校园网推荐）：**
```powershell
irm https://gh-proxy.com/https://raw.githubusercontent.com/Mistral0402/xjtu-syxt-ppt/main/installer/install.ps1 | iex
```

**GitHub 官方直连：**
```powershell
irm https://raw.githubusercontent.com/Mistral0402/xjtu-syxt-ppt/main/installer/install.ps1 | iex
```

### 方式二：在线安装页 / 离线分享包（适合发给同学或班级群）

- **产品主页与图文安装页（含一键复制分享文案）**：**[https://mistral0402.github.io/xjtu-syxt-ppt/](https://mistral0402.github.io/xjtu-syxt-ppt/)**
- **Windows 一键脚本**：直接下载 [xjtu-syxt-ppt-install.bat](https://github.com/Mistral0402/xjtu-syxt-ppt/releases/latest/download/xjtu-syxt-ppt-install.bat) 双击运行。
- **清爽 4 项离线分享包（Windows / macOS 通用，零联网安装）**：前往 [Releases v1.0.0](https://github.com/Mistral0402/xjtu-syxt-ppt/releases/latest) 下载 `xjtu-syxt-ppt.zip`（仅 3.16 MB，解压后仅含 `extension` 文件夹、`双击一键安装-Windows.bat`、`macOS一键部署.command` 与 `使用与安装指南.html` 四项）。

### 首次完成浏览器注册（仅需一次）

1. 脚本自动打开 `chrome://extensions` 或 `edge://extensions` 后，打开页面中的**开发者模式**开关；
2. 将自动弹出的 `extension` 文件夹**直接拖入扩展管理页**（或点击「加载已解压的扩展程序」→ 按 `Ctrl + V` 回车确认）；
3. 完成后重启浏览器依然**永久保持启用**；点击地址栏右侧 🧩 图标可将 **xjtu-syxt-ppt 助手** 固定到工具栏。

> [!NOTE]
> **关于首次开启开发者模式的说明**
> 受现代 Chrome / Edge 安全策略限制，未上架官方商店的独立扩展在普通个人电脑上不允许由外部脚本静默写入浏览器配置，因此首次安装需由用户在开发者模式下手动确认加载一次。项目代码 100% 开源，所有视频解码、OCR 识别与文档合成均在本地浏览器完成，不上传任何账号与课程数据。

---

## 核心功能

| 功能模块 | 说明 |
| :--- | :--- |
| **网页常驻悬浮工作窗** | 登录 `rms-v5.xjtu.edu.cn` 后在页面右侧自动挂载轻量级可拖拽小窗，跨课程列表、课程目录与回放页持续保持状态，支持随时折叠为迷你进度条，后台抓取不遮挡浏览。 |
| **课程目录多课时批量提取** | 在课程目录页自动分页拉取整门课程的全部已录播课时并按周次分组，支持单选、按周选择或全选多节课时后后台顺序静默提取，无需逐个打开播放页。 |
| **2 路无水印电脑原画直取** | 自动优先锁定平台 `2-*.mp4`（`ENCODER`）纯净电脑 HDMI 流，彻底避开 `0-*.mp4` 合成画面与页面斜向学号姓名 DOM 水印；同时支持一键切换老师路捕获黑板板书。 |
| **8 路帧同步并发防漏扫描** | 8 路离屏并发解码全面接入 `requestVideoFrameCallback` 合成器帧确认与 Phase 3 双向稳定帧复核（防淡入/淡出半帧），杜绝硬件解码并发跳帧读到旧帧；双端递归切分确保快速翻页不漏页，50 分钟单节课程约 8–14 秒扫完。 |
| **三重本地识别去重 + 离线中文 OCR** | 自动过滤课前 Windows 桌面/空白画面（可随时找回），融合 **RGB 三通道漂移补偿 + 320×180 Sobel 膨胀边缘与彩色批注分离 + 内置离线中文 WASM OCR 模型**，精准合并多步放映动画仅保留完整终版，且保证同标题不同页绝不误删。 |
| **交互式审核工作台** | 提供**「对比清理相似页」**左右并排放大确认弹窗（支持快捷键、一键留终版与撤销）、**「框选忽略区」**（屏蔽教室悬浮球/时钟/画中画）、**「本地 OCR 全页去重」**、单页 `±3s` 微调重截与任意时间点（`MM:SS`）手动补截。 |
| **原生 PPTX & A4 双页笔记讲义 PDF** | 自动读取课程名、教师、节次与日期命名，内置 60%–100% 画质/体积滑块，支持单节或合集导出高清 **PPTX**、带 UTF-16BE 侧边栏章节书签的 **单页原画 PDF** / **A4 每页 2 张带 10 行笔记横线讲义 PDF**，以及完整学习包 **ZIP**。 |

---

## 使用方法

### 1. 课程目录多节批量提取（推荐）
1. 登录 [西安交通大学资源管理平台（rms-v5.xjtu.edu.cn）](https://rms-v5.xjtu.edu.cn/my-capture-courses) 并点击进入任意课程的**课程目录页**；
2. 右侧常驻工作窗会自动切换到**「目录批量提取」**并按周次列出全部已录制课时；
3. 勾选需要提取的课时（可点「选本周」或「全选」），保持默认推荐项（`电脑路无水印`、`8 路极速防漏`、`过滤课前桌面`、`多步动画仅留终版`、`全局回翻去重`、`本地 OCR 核验去重`）；
4. 点击**「一并提取已选课时」**，完成后自动打开审核与导出工作台。

### 2. 单节回放页精准提取
1. 进入任意课时的**「观看回放」**页面，右侧悬浮窗会自动识别课程标题、时长与双路流；
2. 按需设置起止时间（例如跳过课前准备或课间休息），或切换「老师路（黑板实拍）」与扫描密度（`8 路超密精扫` 适合翻页极快的课程）；
3. 点击**「开始提取当前课时」**即可开始离屏并发扫描。

### 3. 预览工作台校对与清理
- **对比清理相似页**：若顶部出现整理建议（检测到疑似相似/半页动画或 15 秒高频连拍），点击**「对比清理相似页」**进入左右并排放大模式——快捷键 `1` 留前页、`2 / Enter` 留后页（终版）、`Space` 两页都保留、`Z` 撤销，也可直接点**「一键全部保留后页（终版）」**。
- **框选忽略区**：若课件角落有悬浮工具栏、时钟或画中画，点击**「框选忽略区」**在参考图上拖拽框选，保存后自动记住并在去重时忽略该区域。
- **本地 OCR 全页去重**：点击**「本地 OCR 全页去重」**可对当前课时全部已选页面运行内置离线中文 OCR 文字比对归并。
- **微调与手动补截**：每张卡片下方支持 `◀ -3s` / `+3s ▶` 微调重截；顶部输入框填写 `MM:SS`（如 `15:30`）点击**「+ 补截该页」**可按时间轴插入任意时刻画面；顶部黄色条可随时展开找回被自动过滤的桌面画面。

### 4. 导出与版本升级
- **选择导出格式**：右上角可切换 **「PDF：单页原画 + 书签」** 或 **「PDF：A4 双页笔记讲义」**（每页 2 张 PPT + 右侧 10 行笔记横线，适合打印或平板 GoodNotes / Notability 复习），拖动画质滑块预估体积后一键导出 **PPTX / PDF / ZIP**。
- **后续升级**：重新运行一遍顶部的 PowerShell 单行命令（或 `.bat` 脚本）覆盖部署目录，然后到 `chrome://extensions`（或 `edge://extensions`）点击 **xjtu-syxt-ppt 助手** 卡片上的刷新按钮（↻）即可生效，无需重新加载。

---

## 开发与自动化发版

仓库内置三条 GitHub Actions 工作流：
- **`.github/workflows/ci.yml`**：每次推送自动校验语法、扩展清单并运行 `npm test` 全量回归测试。
- **`.github/workflows/pages.yml`**：自动将 `web/public/` 部署至 GitHub Pages 产品主页。
- **`.github/workflows/release.yml`**：推送 `v*` 标签（或在 Actions 页面手动点击 `Run workflow`）时自动运行测试并打包发布 **`xjtu-syxt-ppt.zip`**、**`xjtu-syxt-ppt.crx`**、**`xjtu-syxt-ppt-install.bat`** 与 **`SHA256SUMS.txt`** 至 GitHub Releases。

本地构建与测试命令：
```bash
npm test      # 运行全量自动化回归测试
npm run pack  # 在 dist/ 目录生成离线压缩包、CRX3、一键脚本与 SHA256SUMS.txt
```

## 开源协议

基于 [MIT License](./LICENSE) 开源，仅供个人课程学习与复习整理使用，请遵守学校课程资料版权与平台使用规范。
