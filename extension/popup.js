'use strict';

const videoInfo = document.getElementById('videoInfo');
const streamSelect = document.getElementById('streamSelect');
const dockBtn = document.getElementById('dockBtn');
const startBtn = document.getElementById('startBtn');
let activeTabId = null;
let detectedPage = 'other';

function fmtDur(sec) {
  const s = Math.floor(sec || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
}

async function probeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) {
    videoInfo.className = 'info-pill warn';
    videoInfo.textContent = '无法读取当前标签页信息。';
    return;
  }
  activeTabId = tab.id;
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const isXjtu = location.hostname === 'rms-v5.xjtu.edu.cn';
        const p = location.pathname;
        let page = 'other';
        if (/\/my-capture-courses\/[^/]+\/preview-detail\/[^/]+/.test(p)) page = 'playback';
        else if (/\/my-capture-courses\/[^/]+\/preview-detail\/?$/.test(p)) page = 'course-detail';
        else if (p.includes('/my-capture-courses')) page = 'course-list';
        const titleEl = document.querySelector('span.text-lg.text-t4, .text-lg.font-medium.text-t4');
        const title = titleEl ? titleEl.textContent.trim() : document.title;
        let enc = null;
        let ins = null;
        let other = null;
        document.querySelectorAll('video').forEach((v) => {
          const id = String(v.id || '').toLowerCase();
          const info = { w: v.videoWidth || 0, h: v.videoHeight || 0, d: isFinite(v.duration) ? v.duration : 0 };
          if (id.startsWith('encoder')) enc = info;
          else if (id.startsWith('instructor')) ins = info;
          else if (info.d > 1) other = info;
        });
        return { isXjtu, page, title, enc, ins, other };
      },
    });

    detectedPage = (result && result.page) || 'other';
    if (result && result.isXjtu) {
      dockBtn.disabled = false;
      if (result.page === 'playback' && (result.enc || result.ins)) {
        const dur = (result.enc && result.enc.d) || (result.ins && result.ins.d) || 0;
        const tags = [];
        if (result.enc) tags.push(`电脑路 ${result.enc.w ? `${result.enc.w}×${result.enc.h}` : '已就绪'}`);
        if (result.ins) tags.push(`老师路 ${result.ins.w ? `${result.ins.w}×${result.ins.h}` : '已就绪'}`);
        if (dur > 0) tags.push(`时长 ${fmtDur(dur)}`);
        videoInfo.innerHTML = `已识别课程回放页：${result.title}<br/>${tags.join(' · ')}`;
        if (!result.enc && result.ins) streamSelect.value = 'instructor';
        startBtn.disabled = false;
      } else if (result.page === 'course-detail') {
        videoInfo.innerHTML = `已识别课程目录页<br/>可在常驻工作窗中直接勾选多节课时一并批量提取。`;
        dockBtn.textContent = '打开目录批量提取小窗';
      } else {
        videoInfo.innerHTML = `已连接西交大资源管理平台<br/>点击下方按钮展开常驻工作窗，选择课程后即可批量提取。`;
      }
    } else if (result && result.other) {
      videoInfo.textContent = `已检测到网页视频（时长 ${fmtDur(result.other.d)}），可展开提取工作窗。`;
      dockBtn.disabled = false;
      startBtn.disabled = false;
    } else {
      videoInfo.className = 'info-pill warn';
      videoInfo.textContent = '请切换至西交大资源管理平台（rms-v5.xjtu.edu.cn）课程列表、目录或回放标签页。';
    }
  } catch {
    videoInfo.className = 'info-pill warn';
    videoInfo.textContent = '当前页面不支持注入，请切换至 rms-v5.xjtu.edu.cn 标签页。';
  }
}

async function launch(autoStart) {
  if (!activeTabId) return;
  dockBtn.disabled = true;
  startBtn.disabled = true;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: activeTabId },
      files: ['lib/browser-exporters.js', 'lib/slide-engine.js', 'lib/xjtu-rms.js', 'content.js'],
    });
    const opts = {
      expand: true,
      autoStart,
      tab: autoStart ? 'single' : (detectedPage === 'playback' ? 'single' : 'batch'),
      stream: streamSelect.value,
      stepSec: document.getElementById('stepSelect').value || '10|8|18',
      mergeAnimations: document.getElementById('mergeAnimChk').checked,
      globalDedup: document.getElementById('globalDedupChk').checked,
    };
    await chrome.scripting.executeScript({
      target: { tabId: activeTabId },
      func: (o) => { if (window.__runLecture2PptFastScan) window.__runLecture2PptFastScan(o); },
      args: [opts],
    });
    window.close();
  } catch (err) {
    videoInfo.className = 'info-pill warn';
    videoInfo.textContent = `启动失败：${err.message}`;
    dockBtn.disabled = false;
    startBtn.disabled = false;
  }
}

dockBtn.onclick = () => launch(false);
startBtn.onclick = () => launch(true);

probeTab();
