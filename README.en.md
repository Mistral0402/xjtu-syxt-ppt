<div align="center">
  <img src="assets/logo.svg" alt="xjtu-syxt-ppt Logo" width="84" height="84" />
  <h1>xjtu-syxt-ppt 助手</h1>
  <p>
    <strong>Course Slide Extraction &amp; A4 Handout Extension for XJTU RMS (<code>rms-v5.xjtu.edu.cn</code>)</strong><br />
    Standalone Chrome / Edge Extension · Local-First Offline Processing · Native PPTX &amp; Bookmarked A4 Handout PDF
  </p>

  <p>
    <a href="https://github.com/Mistral0402/xjtu-syxt-ppt/releases/latest"><img src="https://img.shields.io/badge/Release-v1.5.0-0ea5e9?style=for-the-badge" alt="Latest Release" /></a>
    <a href="https://mistral0402.github.io/xjtu-syxt-ppt/"><img src="https://img.shields.io/badge/Homepage-Launch-10b981?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Homepage" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-475569?style=for-the-badge" alt="MIT License" /></a>
  </p>

  <p>
    <a href="./README.md">简体中文</a> &nbsp;|&nbsp; <strong>English</strong>
  </p>
</div>

---

## Overview

**xjtu-syxt-ppt 助手** is a standalone Chrome / Edge browser extension built for the Xi'an Jiaotong University Resource Management System (`rms-v5.xjtu.edu.cn`). All video decoding, slide deduplication, offline text recognition, and document export execute strictly inside the local browser with zero external uploads and no dependency on third-party script managers.

## Quick Install

**Windows PowerShell one-line deployment:**
```powershell
irm https://raw.githubusercontent.com/Mistral0402/xjtu-syxt-ppt/main/installer/install.ps1 | iex
```

Or download **`xjtu-syxt-ppt.zip`** from [Releases](https://github.com/Mistral0402/xjtu-syxt-ppt/releases/latest) and unzip, then load the `extension` folder once in your browser:

- **Google Chrome**: Open `chrome://extensions` → enable **Developer mode** (top-right) → click **Load unpacked** (or drag the `extension` folder onto the page).
- **Microsoft Edge**: Open `edge://extensions` → enable **Developer mode** (left sidebar) → click **Load unpacked** (or drag the `extension` folder onto the page).

## Key Capabilities

- **Persistent Floating Workbench & Batch Directory Extraction**: Automatically lists all recorded sessions grouped by week on course directory pages for sequential background extraction.
- **Clean Watermark-Free Capture**: Automatically prioritizes the computer PPT stream while bypassing DOM watermarks, with optional switching to the classroom blackboard camera.
- **Intelligent Deduplication & Animation Merging**: Filters pre-class desktop and blank frames, merges multi-step slide animations into final static frames using offline visual and text recognition, and provides an interactive side-by-side review cleaner with draggable ignore-region masking.
- **Multi-Format Export**: Exports native **PPTX**, **single-page or A4 2-up note-taking handout PDF** with interactive chapter bookmarks, and **ZIP** study packs.

## Usage & Updates

1. Open `rms-v5.xjtu.edu.cn` and navigate to a course directory page (for batch extraction) or a playback page (for single-lecture extraction).
2. Select target sessions or time ranges in the right-side docked window and start extraction.
3. Review slides in the preview studio (side-by-side cleanup, ignore-region masking, manual recapture, or timestamp insertion) and export as PPTX, PDF, or ZIP.
4. To update later, re-run the deployment script and click the refresh icon (↻) on the extension card.
