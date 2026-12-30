<div align="center">
  <img src="assets/logo.svg" alt="xjtu-syxt-ppt Logo" width="84" height="84" />
  <h1>xjtu-syxt-ppt 助手</h1>
  <p>
    <strong>西安交通大学思源学堂与资源管理平台（<code>rms-v5.xjtu.edu.cn</code>）课件提取扩展</strong><br />
    独立 Chrome / Edge 浏览器扩展 · 纯本地离线运行 · 高清 PPTX 与 A4 笔记讲义 PDF 导出
  </p>

  <p>
    <a href="https://github.com/Mistral0402/xjtu-syxt-ppt/releases/latest"><img src="https://img.shields.io/badge/Release-v1.5.0-0ea5e9?style=for-the-badge" alt="Latest Release" /></a>
    <a href="https://mistral0402.github.io/xjtu-syxt-ppt/"><img src="https://img.shields.io/badge/产品主页-在线访问-10b981?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Homepage" /></a>
    <a href="https://github.com/Mistral0402/xjtu-syxt-ppt/actions/workflows/ci.yml"><img src="https://img.shields.io/badge/CI-Tests-6366f1?style=for-the-badge&logo=githubactions&logoColor=white" alt="CI Tests" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-475569?style=for-the-badge" alt="MIT License" /></a>
  </p>

  <p>
    <strong>简体中文</strong> &nbsp;|&nbsp; <a href="./README.en.md">English</a>
  </p>
</div>

---

## 产品概述

**xjtu-syxt-ppt 助手**是一款专为西安交通大学课程录播平台（`rms-v5.xjtu.edu.cn`）设计的独立浏览器扩展，致力于解决课程回放中手动截屏繁琐、多步动画重复、课件难以系统归档等问题。

扩展无需依赖第三方脚本管理器，所有视频解析、画面比对、离线文字识别与文档生成均在本地浏览器内完成，不上传任何账号信息与课程画面。

---

## 快速安装

### 方式一：Windows PowerShell 一键部署（推荐）

打开 **Windows PowerShell**（按 `Win + X` 选择「终端 / PowerShell」，或在开始菜单搜索 `PowerShell` 打开），复制以下任一命令粘贴并回车，脚本将自动获取最新扩展、部署至本地固定目录并打开安装引导：

**国内加速通道：**
```powershell
irm https://gh-proxy.com/https://raw.githubusercontent.com/Mistral0402/xjtu-syxt-ppt/main/installer/install.ps1 | iex
```

**GitHub 官方直连：**
```powershell
irm https://raw.githubusercontent.com/Mistral0402/xjtu-syxt-ppt/main/installer/install.ps1 | iex
```

### 方式二：在线主页与离线安装包

- **产品主页**：**[https://mistral0402.github.io/xjtu-syxt-ppt/](https://mistral0402.github.io/xjtu-syxt-ppt/)**
- **Windows 部署脚本**：下载 [xjtu-syxt-ppt-install.bat](https://github.com/Mistral0402/xjtu-syxt-ppt/releases/latest/download/xjtu-syxt-ppt-install.bat) 双击运行。
- **完整离线安装包（Windows / macOS 通用）**：前往 [Releases](https://github.com/Mistral0402/xjtu-syxt-ppt/releases/latest) 下载 `xjtu-syxt-ppt.zip`，解压后包含扩展文件夹、部署脚本与离线说明文档，全程无需联网即可安装。

### 完成浏览器导入（支持 Google Chrome 与 Microsoft Edge）

部署完成后，按您使用的浏览器完成一次导入即可（路径已自动复制到剪贴板，后续重启浏览器仍会保持启用）：

#### Google Chrome
1. 在地址栏输入 `chrome://extensions` 并回车；
2. 开启页面**右上角**的 **「开发者模式」** 开关；
3. 点击左上角 **「加载已解压的扩展程序」** 并选择部署好的 `extension` 文件夹（或直接将该文件夹拖入扩展管理页）。

#### Microsoft Edge
1. 在地址栏输入 `edge://extensions` 并回车；
2. 开启页面**左侧边栏**的 **「开发人员模式」** 开关；
3. 点击右上角 **「加载解压缩的扩展」** 并选择部署好的 `extension` 文件夹（或直接将该文件夹拖入扩展管理页）。

> [!NOTE]
> **关于首次加载与后续更新**
> 受现代 Chrome 与 Edge 浏览器安全策略限制，未上架官方商店的独立扩展需在首次安装时手动确认加载一次。完成加载后扩展将永久生效；后续版本更新仅需重新运行部署命令或脚本，随后在扩展卡片上点击刷新按钮（↻）即可。

---

## 核心功能

| 功能模块 | 功能说明 |
| :--- | :--- |
| **常驻悬浮工作窗** | 登录 `rms-v5.xjtu.edu.cn` 后在页面右侧自动呈现可拖拽、可折叠的悬浮工作窗，在课程列表、课程目录与回放页间无缝衔接，后台运行时可折叠为迷你进度条。 |
| **固定编号自动下载与重试** | 按课程录制顺序分配并持久化固定编号（`01_`、`02_`…），批量与单节提取均默认自动下载；单节失败提供一键重试，事后单独补截亦自动恢复原编号，预览工作台按需二次点击打开。 |
| **纯净无水印画面** | 自动优先提取教室电脑直录画面，有效避开页面水印覆层与讲台人物遮挡；同时支持按需切换至教室黑板实拍画面。 |
| **帧同步高速并发扫描** | 采用多通道后台并发与浏览器帧同步机制，逐帧精准定位翻页节点并杜绝旧帧与乱序，常规单节课程十余秒即可完成提取。 |
| **逐次翻页零漏截** | 默认按时间顺序忠实捕获每一次有效翻页与画面变化（绝不漏页），自动过滤空白过渡与课前桌面等明显非课件画面；按需可开启多步动画合并、全局去重或离线 OCR 核验。 |
| **可视化校对工作台** | 提供并排对比清理相似页（支持快捷键与撤销）、框选忽略干扰区域、一键离线文字深度去重、单页时间微调重截及按时间点手动补截。 |
| **多格式复习资料导出** | 自动读取课程元数据规范命名，自由调节画质与文件体积，支持导出高清 **PPTX**、带章节目录书签的 **单页原画 PDF** 与 **A4 双页笔记讲义 PDF**，以及完整打包 **ZIP**。 |

---

## 使用方法

### 1. 课程目录多课时批量提取
1. 登录 [西安交通大学资源管理平台](https://rms-v5.xjtu.edu.cn/my-capture-courses) 并进入任意课程的**目录页**；
2. 右侧工作窗将自动列出该课程全部已录制课时，勾选需要提取的节次；
3. 点击**「一并提取已选课时」**，系统将按固定编号自动顺序下载；若个别课时失败，可直接点击行内或底部的**「重试失败课时」**补齐，也可点击**「打开预览与校对工作台」**按需审核。

### 2. 单节回放页精准提取
1. 进入任意课时的**「观看回放」**页面，右侧工作窗自动识别当前课程标题与视频时长；
2. 可按需设置提取的起止时间段，或切换画面源（电脑路课件 / 老师路黑板）与扫描精度档位；
3. 点击**「开始提取当前课时」**即可开始后台提取。

### 3. 预览工作台校对与清理
- **对比清理相似页**：当检测到疑似重复或半页动画时，点击「对比清理相似页」进入左右并排放大视图，使用快捷键（`1` 留前页、`2 / Enter` 留后页终版、`Space` 两页都保留、`Z` 撤销）或一键保留终版完成快速整理。
- **框选忽略区**：若课件角落存在悬浮工具栏、时钟或画中画，点击「框选忽略区」在参考图上拖拽框选，保存后即可在去重比对时自动屏蔽该区域。
- **离线文字去重与精准补截**：支持点击「本地 OCR 全页去重」进行全量语义核验；单页支持前后微调重截，顶部输入时间点可随时补截任意时刻画面。

### 4. 导出与版本更新
- **导出文档**：在右上角选择导出样式（**单页原画 PDF** 或 **A4 双页笔记讲义 PDF**），拖动画质滑块预估文件体积后，点击按钮即可下载 **PPTX / PDF / ZIP**。
- **版本更新**：重新执行顶部 PowerShell 命令或部署脚本覆盖原目录，随后在浏览器扩展页点击 **xjtu-syxt-ppt 助手** 卡片上的刷新按钮（↻）即可完成升级。

---

## 开发与自动发布

项目内置完整的 GitHub Actions 自动化流程：
- **持续集成（`.github/workflows/ci.yml`）**：自动校验代码语法、扩展清单并执行回归测试。
- **主页部署（`.github/workflows/pages.yml`）**：自动发布 `web/public/` 至 GitHub Pages 产品主页。
- **自动打包发版（`.github/workflows/release.yml`）**：推送 `v*` 标签或手动触发工作流即可自动测试并打包发布离线压缩包、`.crx`、一键部署脚本与 `SHA256SUMS.txt`。

```bash
npm test      # 运行自动化测试
npm run pack  # 构建本地发行包至 dist/
```

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源，仅供个人课程学习与复习整理使用，请遵守学校课程资料版权与平台使用规范。
