'use strict';

let schedulerPromise = null;
let ocrJobCount = 0;
const OCR_RECYCLE_AFTER = 120;

async function resetOcrScheduler() {
  const prev = schedulerPromise;
  schedulerPromise = null;
  ocrJobCount = 0;
  if (prev) {
    try {
      const s = await prev;
      if (s && typeof s.terminate === 'function') await s.terminate();
    } catch {}
  }
}

async function getOcrScheduler() {
  if (ocrJobCount >= OCR_RECYCLE_AFTER) {
    await resetOcrScheduler();
  }
  if (schedulerPromise) return schedulerPromise;
  schedulerPromise = (async () => {
    if (typeof Tesseract === 'undefined' || !Tesseract.createWorker) {
      throw new Error('Local Tesseract runtime unavailable');
    }
    const scheduler = Tesseract.createScheduler();
    const workerCount = Math.min(2, Math.max(1, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
    const opts = {
      workerPath: chrome.runtime.getURL('vendor/ocr/worker.min.js'),
      corePath: chrome.runtime.getURL('vendor/ocr/tesseract-core-simd-lstm.wasm.js'),
      langPath: chrome.runtime.getURL('vendor/ocr/'),
      workerBlobURL: false,
      cacheMethod: 'none',
      gzip: true,
    };
    const workers = await Promise.all(
      Array.from({ length: workerCount }, () => Tesseract.createWorker('chi_sim', 1, opts))
    );
    for (const w of workers) {
      try {
        await w.setParameters({ tessedit_pageseg_mode: '6' });
      } catch {}
      scheduler.addWorker(w);
    }
    return scheduler;
  })().catch((err) => {
    schedulerPromise = null;
    throw err;
  });
  return schedulerPromise;
}

/**
 * Downscales a 1080p slide JPEG to crisp 960px grayscale with slight contrast stretch
 * so offline LSTM OCR runs ~3x faster while preserving slide headers, bullets & formulas.
 */
function preprocessSlideForOcr(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const targetW = Math.min(960, img.naturalWidth || 960);
      const targetH = Math.max(64, Math.round((img.naturalHeight || 540) * (targetW / Math.max(1, img.naturalWidth || 960))));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, targetW, targetH);

      // Mild grayscale + auto-contrast boost for faint/dimmed PPT text
      const imgData = ctx.getImageData(0, 0, targetW, targetH);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        let g = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
        g = g < 180 ? Math.max(0, Math.round((g - 20) * 1.15)) : Math.min(255, Math.round(180 + (g - 180) * 1.1));
        d[i] = g; d[i + 1] = g; d[i + 2] = g;
      }
      ctx.putImageData(imgData, 0, 0);
      resolve({ canvas, width: targetW, height: targetH });
    };
    img.onerror = () => reject(new Error('Failed to decode slide image for OCR'));
    img.src = dataUrl;
  });
}

async function recognizeSlideDataUrl(dataUrl) {
  const scheduler = await getOcrScheduler();
  const { canvas, height } = await preprocessSlideForOcr(dataUrl);
  let res;
  try {
    res = await scheduler.addJob('recognize', canvas);
    ocrJobCount++;
  } finally {
    // Release backing bitmap memory immediately (prevents OOM across 30+ lecture batches)
    canvas.width = 0;
    canvas.height = 0;
  }
  const data = (res && res.data) || {};
  const lines = Array.isArray(data.lines) ? data.lines : [];
  const hdrCutoff = height * 0.18;
  const footerCutoff = height * 0.93;
  const hdrLines = [];
  const bodyLines = [];

  for (const line of lines) {
    const txt = String((line && line.text) || '').trim();
    if (!txt) continue;
    const conf = typeof line.confidence === 'number' ? line.confidence : 100;
    if (conf < 22 && txt.length < 3) continue;
    const y0 = (line.bbox && typeof line.bbox.y0 === 'number') ? line.bbox.y0 : hdrCutoff;
    const y1 = (line.bbox && typeof line.bbox.y1 === 'number') ? line.bbox.y1 : y0;
    if (y0 < hdrCutoff) hdrLines.push(txt);
    else if (y1 <= footerCutoff) bodyLines.push(txt);
  }

  return {
    headerText: hdrLines.join('\n'),
    bodyText: bodyLines.join('\n') || String(data.text || '').trim(),
    fullText: String(data.text || '').trim(),
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return;

  if (msg.type === 'L2P_OFFSCREEN_OCR_ONE') {
    recognizeSlideDataUrl(msg.dataUrl)
      .then((ocr) => sendResponse({ ok: true, key: msg.key, ocr }))
      .catch((err) => sendResponse({ ok: false, key: msg.key, error: String(err && err.message || err) }));
    return true;
  }
});
