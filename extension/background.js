'use strict';

// Keeps the latest captured slide session in memory (keyed by sessionId) for studio.html
const sessions = new Map();
let offscreenCreating = null;

async function ensureOffscreenDocument() {
  if (!chrome.offscreen || !chrome.offscreen.createDocument) {
    throw new Error('当前浏览器版本不支持 MV3 离屏本地 OCR');
  }
  const url = chrome.runtime.getURL('offscreen.html');
  if (chrome.runtime.getContexts) {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [url],
    });
    if (existing && existing.length > 0) return;
  }
  if (offscreenCreating) {
    await offscreenCreating;
    return;
  }
  offscreenCreating = (async () => {
    try {
      await chrome.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: ['WORKERS'],
        justification: 'Run local offline Tesseract.js WebAssembly OCR for PPT slide deduplication and animation merging',
      });
    } catch (err) {
      const m = String(err && err.message || err);
      if (m.includes('Only a single offscreen')) return;
      // Fallback reason for older Chromium/Edge builds before WORKERS reason was added
      await chrome.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: ['BLOBS'],
        justification: 'Run local offline Tesseract.js WebAssembly OCR for PPT slide deduplication and animation merging',
      });
    }
  })();
  try {
    await offscreenCreating;
  } finally {
    offscreenCreating = null;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type || msg.target === 'offscreen') return;

  if (msg.type === 'L2P_OCR_ONE') {
    (async () => {
      try {
        await ensureOffscreenDocument();
        chrome.runtime.sendMessage(
          { target: 'offscreen', type: 'L2P_OFFSCREEN_OCR_ONE', key: msg.key, dataUrl: msg.dataUrl },
          (resp) => {
            if (chrome.runtime.lastError || !resp) {
              sendResponse({ ok: false, key: msg.key, error: chrome.runtime.lastError ? chrome.runtime.lastError.message : 'offscreen no response' });
            } else {
              sendResponse(resp);
            }
          }
        );
      } catch (err) {
        sendResponse({ ok: false, key: msg.key, error: String(err && err.message || err) });
      }
    })();
    return true;
  }

  if (msg.type === 'CAPTURE_VISIBLE_TAB') {
    const winId = sender.tab ? sender.tab.windowId : undefined;
    chrome.tabs.captureVisibleTab(winId, { format: 'jpeg', quality: 92 }, (dataUrl) => {
      if (chrome.runtime.lastError || !dataUrl) {
        sendResponse({ ok: false, error: chrome.runtime.lastError ? chrome.runtime.lastError.message : 'capture failed' });
      } else {
        sendResponse({ ok: true, dataUrl });
      }
    });
    return true;
  }

  if (msg.type === 'STORE_SESSION_AND_OPEN') {
    const id = String(Date.now()) + '_' + Math.random().toString(36).slice(2, 7);
    sessions.set(id, {
      title: msg.title || '课程PPT',
      mode: msg.mode || 'online',
      duration: msg.duration || 0,
      captureMethod: msg.captureMethod || 'canvas',
      elapsedSec: msg.elapsedSec || 0,
      slides: msg.slides || [],
    });
    // Keep only the 3 most recent sessions in memory
    while (sessions.size > 3) {
      const oldestKey = sessions.keys().next().value;
      sessions.delete(oldestKey);
    }
    const studioUrl = chrome.runtime.getURL(`studio.html?session=${encodeURIComponent(id)}`);
    chrome.tabs.create({ url: studioUrl });
    sendResponse({ ok: true, id });
    return true;
  }

  if (msg.type === 'GET_SESSION') {
    const data = sessions.get(msg.sessionId) || null;
    sendResponse({ ok: Boolean(data), data });
    return true;
  }
});
