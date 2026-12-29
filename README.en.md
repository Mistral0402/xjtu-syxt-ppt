<div align="center">
  <img src="assets/logo.svg" alt="xjtu-syxt-ppt Logo" width="84" height="84" />
  <h1>xjtu-syxt-ppt 助手</h1>
  <p>
    <strong>High-Speed Watermark-Free Slide Extraction &amp; A4 Handout Extension for XJTU RMS (<code>rms-v5.xjtu.edu.cn</code>)</strong><br />
    Standalone Chrome / Edge Extension · 8× Frame-Synced Parallel Engine · Bundled Offline Chinese OCR · Native PPTX &amp; Bookmarked A4 PDF
  </p>

  <p>
    <a href="https://github.com/Mistral0402/xjtu-syxt-ppt/releases/latest"><img src="https://img.shields.io/badge/Release-v1.0.0-0ea5e9?style=for-the-badge" alt="Latest Release" /></a>
    <a href="https://mistral0402.github.io/xjtu-syxt-ppt/"><img src="https://img.shields.io/badge/Homepage%20%26%20Guide-Launch-10b981?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Homepage" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-475569?style=for-the-badge" alt="MIT License" /></a>
  </p>

  <p>
    <a href="./README.md">简体中文</a> &nbsp;|&nbsp; <strong>English</strong>
  </p>
</div>

---

## Quick Install (Windows PowerShell 1-Liner)

```powershell
irm https://raw.githubusercontent.com/Mistral0402/xjtu-syxt-ppt/main/installer/install.ps1 | iex
```

*(Campus mirror for mainland China: `irm https://gh-proxy.com/https://raw.githubusercontent.com/Mistral0402/xjtu-syxt-ppt/main/installer/install.ps1 | iex`)*

Or download the clean 4-item offline package **`xjtu-syxt-ppt.zip`** from [Releases v1.0.0](https://github.com/Mistral0402/xjtu-syxt-ppt/releases/latest), unzip, and load the `extension` folder once in Chrome/Edge **Developer mode** (`chrome://extensions` or `edge://extensions`). After initial registration, the extension stays permanently enabled with zero dependency on Tampermonkey.

---

## Key Features

- **Persistent Docked Mini-Window & Paginated Directory Batch Extraction**: Automatically lists all recorded sessions grouped by week on `rms-v5.xjtu.edu.cn` course directory pages for sequential background multi-lecture extraction.
- **Clean `2-*.mp4` `ENCODER` Track & Frame-Synced 8× Parallel Engine**: Prioritizes watermark-free computer HDMI streams (`2-*.mp4`) with `requestVideoFrameCallback` compositor-verified seeking, Phase 3 bidirectional stability checks, and two-sided recursive transition splitting (~8–14s per 50-min lecture).
- **Triple-Layer Local Deduplication & Bundled Offline OCR**: Combines per-channel RGB drift-compensated comparison (with draggable Ignore Region mask), `320×180` dilated Sobel edge-map & chromatic pen separation, and bundled offline Chinese/English `Tesseract.js` v5 WASM OCR (`chi_sim` fast) in MV3 Offscreen to collapse multi-step animations while keeping distinct same-header slides intact.
- **Interactive Review Studio & Multi-Format Export**: Includes Side-by-Side Similar Page Cleaner (with keyboard shortcuts & Undo), Ignore Region selector, `±3s` recapture, manual `MM:SS` timestamp capture, and export to **PPTX**, **single-page or A4 2-up note-taking handout PDF** (with UTF-16BE `/Outlines` bookmarks), and **ZIP** packs.

## Automated Releases & Local Testing

- `.github/workflows/release.yml` automatically runs tests and publishes `xjtu-syxt-ppt.zip`, `xjtu-syxt-ppt.crx`, `xjtu-syxt-ppt-install.bat`, and `SHA256SUMS.txt` on every `v*` tag push or manual `workflow_dispatch`.
- Run `npm test` to execute the automated test suite and `npm run pack` to build release artifacts locally into `dist/`.
