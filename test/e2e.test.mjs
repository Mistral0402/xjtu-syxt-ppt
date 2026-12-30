#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

const Exporters = require(path.join(root, 'web/public/browser-exporters.js'));
const SlideEngine = require(path.join(root, 'web/public/slide-engine.js'));
const XjtuRms = require(path.join(root, 'web/public/xjtu-rms.js'));

// Minimal valid 1x1 JPEG bytes for exporter verification
const TINY_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64'
);
const TINY_JPEG_URL = `data:image/jpeg;base64,${TINY_JPEG.toString('base64')}`;

console.log('1. Validating MV3 manifest & bundled offline OCR runtime...');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8'));
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.name, 'xjtu-syxt-ppt 助手');
assert.equal(manifest.version, '1.5.0');
assert.ok(manifest.permissions.includes('offscreen'));
assert.ok(!manifest.content_scripts[0].js.includes('lib/mp4-webcodecs.js'), 'I-frame-only decoder must not be in content_scripts');
assert.ok(manifest.content_security_policy.extension_pages.includes('wasm-unsafe-eval'));
for (const rel of [
  'extension/offscreen.html',
  'extension/offscreen.js',
  'extension/vendor/ocr/tesseract.min.js',
  'extension/vendor/ocr/worker.min.js',
  'extension/vendor/ocr/tesseract-core-simd-lstm.wasm.js',
  'extension/vendor/ocr/chi_sim.traineddata.gz',
]) {
  assert.ok(fs.existsSync(path.join(root, rel)), `Missing required extension asset: ${rel}`);
}

console.log('2. Testing PPTX, Bookmarked PDF, A4 2-up Handout PDF & Multi-Lecture ZIP exporters...');
const mockSlides = [
  { id: 1, timestamp: '00:05', timeRange: '00:00 - 00:45', width: 1920, height: 1080, jpgBytes: new Uint8Array(TINY_JPEG), jpgDataUrl: TINY_JPEG_URL, selected: true },
  { id: 2, timestamp: '01:10', timeRange: '00:45 - 02:00', width: 1920, height: 1080, jpgBytes: new Uint8Array(TINY_JPEG), jpgDataUrl: TINY_JPEG_URL, selected: true },
  { id: 3, timestamp: '02:30', timeRange: '02:00 - 03:20', width: 1920, height: 1080, jpgBytes: new Uint8Array(TINY_JPEG), jpgDataUrl: TINY_JPEG_URL, selected: true },
];
const pptx = Exporters.buildPptxBytes(mockSlides, '光电检测技术', { preferJpeg: true });
assert.equal(Buffer.from(pptx.subarray(0, 2)).toString('ascii'), 'PK');
assert.ok(Buffer.from(pptx).toString('latin1').includes('ppt/media/image1.jpeg'));

const singlePdf = Exporters.buildPdfBytes(mockSlides, { layout: 'single', showTimestamp: true });
const singlePdfStr = Buffer.from(singlePdf).toString('latin1');
assert.equal(singlePdfStr.slice(0, 8), '%PDF-1.4');
assert.ok(singlePdfStr.includes('/Type /Outlines'));

const handoutPdf = Exporters.buildPdfBytes(mockSlides, {
  layout: 'handout',
  showTimestamp: true,
  sections: [{ title: '第1周 第1节', startIndex: 0 }, { title: '第1周 第2节', startIndex: 2 }],
});
const handoutPdfStr = Buffer.from(handoutPdf).toString('latin1');
assert.ok(handoutPdfStr.includes('/MediaBox [0 0 595 842]'));
assert.ok(handoutPdfStr.includes('/PageMode /UseOutlines'));
assert.ok(handoutPdfStr.includes('(Notes) Tj'));

const multiZip = Exporters.buildMultiLecturePackZipBytes('光电检测技术', [
  { title: '光电检测技术_第1节', shortLabel: '第1周 第1节', slides: mockSlides },
  { title: '光电检测技术_第2节', shortLabel: '第1周 第2节', slides: mockSlides },
], { preferJpeg: true, includeMerged: true, pdfLayout: 'handout' });
assert.equal(Buffer.from(multiZip.subarray(0, 2)).toString('ascii'), 'PK');

console.log('3. Testing XJTU RMS route, schedule normalizer & 2-*.mp4 ENCODER track priority...');
assert.deepEqual(XjtuRms.parseXjtuRoute('/my-capture-courses/1001/preview-detail/2002'), {
  page: 'playback',
  courseId: '1001',
  scheduleId: '2002',
});
assert.equal(XjtuRms.parseTimeInput('01:05:30', 0), 3930);
const prio = XjtuRms.extractLessonVideoUrls({
  data: {
    lesson_videos: [
      { id: 1, label: 'ENCODER', file_key: 'rec/0-composite.mp4', play_url: 'https://example.invalid/0-composite.mp4' },
      { id: 2, label: 'ENCODER', file_key: 'rec/2-computer.mp4', play_url: 'https://example.invalid/2-computer.mp4' },
      { id: 3, label: 'INSTRUCTOR', file_key: 'rec/1-camera.mp4', play_url: 'https://example.invalid/1-camera.mp4' },
    ],
  },
});
assert.equal(prio.encoderUrl, 'https://example.invalid/2-computer.mp4');
assert.equal(prio.instructorUrl, 'https://example.invalid/1-camera.mp4');

const norm = XjtuRms.normalizeXjtuSchedules({
  data: [
    { id: 202, week: 2, slot_nos: '3', status: 'FINISHED', capture_code: 'c2', start_time: '2026-09-22T02:10:00Z', end_time: '2026-09-22T03:00:00Z', course: { id: 10, name: '光学' } },
    { id: 201, week: 1, slot_nos: '1', status: 'FINISHED', capture_code: 'c1', start_time: '2026-09-15T02:10:00Z', end_time: '2026-09-15T03:00:00Z', course: { id: 10, name: '光学' } },
  ],
});
assert.equal(norm[0].scheduleId, '201');
assert.equal(norm[0].hasReplay, true);

console.log('4. Testing pre-class Windows desktop filter, zero-miss scan & multi-step animation merge...');
const dw = 320, dh = 180;
const deskRgba = new Uint8Array(dw * dh * 4);
for (let y = 0; y < dh; y++) {
  for (let x = 0; x < dw; x++) {
    const p = (y * dw + x) * 4;
    if (y >= Math.floor(dh * 0.95)) {
      const isIcon = (x < 70 && x % 12 < 7) || (x > 282 && x % 7 < 4);
      deskRgba[p] = isIcon ? 210 : 24; deskRgba[p + 1] = isIcon ? 225 : 28; deskRgba[p + 2] = isIcon ? 245 : 38;
    } else {
      const isLeftIcon = x > 6 && x < 22 && (y % 18 > 4 && y % 18 < 13);
      deskRgba[p] = isLeftIcon ? 255 : Math.min(255, Math.round((x / dw) * 240));
      deskRgba[p + 1] = isLeftIcon ? 255 : Math.min(255, Math.round((y / dh) * 180));
      deskRgba[p + 2] = isLeftIcon ? 40 : 220;
    }
    deskRgba[p + 3] = 255;
  }
}
assert.equal(SlideEngine.analyzeFrameForDesktop(deskRgba, dw, dh).isNonPpt, true);

const makePattern = (base, stripe) => {
  const arr = new Uint8Array(160 * 90);
  for (let i = 0; i < arr.length; i++) arr[i] = (i % 160 < stripe) ? base : (255 - base);
  return arr;
};
const fA = makePattern(25, 40), fB = makePattern(120, 90), fC = makePattern(215, 130);

// Zero-miss two-sided recursive refinement catches brief 7s Slide B inside 14s stride
const zm = await SlideEngine.extractSlidesParallelFast({
  duration: 120,
  concurrency: 2,
  coarseStepSec: 14,
  maxAdaptiveStepSec: 18,
  createWorker: async () => ({
    sampleGrayAt: async (sec) => (sec < 30 ? fA : (sec < 37 ? fB : fC)),
    captureHdAt: async (sec) => ({ width: 1920, height: 1080, gray: sec < 30 ? fA : (sec < 37 ? fB : fC), desktopCheck: { isNonPpt: false, reason: '' }, jpgDataUrl: TINY_JPEG_URL }),
    dispose: () => {},
  }),
});
assert.equal(zm.slides.length, 3, `Expected 3 slides including brief 7s Slide B, got ${zm.slides.length}`);

// Distinct same-header white-background formula slides MUST NOT be falsely merged
const makeSameHdr = (yOff, xOff) => {
  const g = new Uint8Array(160 * 90).fill(248);
  for (let y = 3; y < 13; y++) for (let x = 10; x < 120; x++) g[y * 160 + x] = (x % 3 === 0) ? 245 : 22;
  for (let r = 0; r < 3; r++) {
    const y0 = yOff + r * 16;
    for (let y = y0; y < y0 + 7; y++) for (let x = xOff; x < xOff + 90; x++) g[y * 160 + x] = ((x + y) % 2 === 0) ? 25 : 240;
  }
  return g;
};
const sameHdrA = makeSameHdr(24, 14), sameHdrB = makeSameHdr(30, 56);
assert.equal(SlideEngine.consolidateAnimationSlides([
  { startSec: 0, endSec: 40, captureSec: 38, gray: sameHdrA, jpgDataUrl: 'A' },
  { startSec: 40, endSec: 80, captureSec: 78, gray: sameHdrB, jpgDataUrl: 'B' },
], { mergeAnimations: true }).slides.length, 2);

// Tightly-spaced multi-step animation with dimmed bullet + reverse back-click + cursor/hover dedup
const makeAnim = (step, opts = {}) => {
  const g = new Uint8Array(160 * 90).fill(248);
  for (let y = 3; y < 13; y++) for (let x = 10; x < 120; x++) g[y * 160 + x] = (x % 3 === 0) ? 245 : 22;
  if (step >= 1) {
    const ink = opts.dim ? 115 : 24;
    for (let y = 20; y < 26; y++) for (let x = 16; x < 130; x++) g[y * 160 + x] = ((x + y) % 2 === 0) ? ink : 244;
  }
  if (step >= 2) {
    for (let y = 28; y < 34; y++) for (let x = 16; x < 136; x++) g[y * 160 + x] = ((x + y) % 2 === 0) ? 24 : 244;
    for (let y = 42; y < 52; y++) for (let x = 16; x < 140; x++) g[y * 160 + x] = ((x + y) % 2 === 0) ? 24 : 244;
  }
  if (opts.cursor) {
    const [cx, cy] = opts.cursor;
    for (let y = cy; y < cy + 4; y++) for (let x = cx; x < cx + 4; x++) g[y * 160 + x] = 20;
  }
  if (opts.hoverBar) {
    for (let y = 85; y < 90; y++) for (let x = 4; x < 68; x++) g[y * 160 + x] = 80;
  }
  return g;
};
const anim0 = makeAnim(0), anim1 = makeAnim(1), anim2 = makeAnim(2, { dim: true });
const mergedAnim = SlideEngine.consolidateAnimationSlides([
  { startSec: 0, endSec: 10, captureSec: 9, gray: anim0, jpgDataUrl: 'S0' },
  { startSec: 10, endSec: 25, captureSec: 24, gray: anim1, jpgDataUrl: 'S1' },
  { startSec: 25, endSec: 55, captureSec: 54, gray: anim2, jpgDataUrl: 'S2' },
  { startSec: 55, endSec: 65, captureSec: 64, gray: anim1, jpgDataUrl: 'BACK' },
], { mergeAnimations: true, globalDedup: true });
assert.equal(mergedAnim.slides.length, 1);
assert.equal(mergedAnim.slides[0].jpgDataUrl, 'S2');

assert.equal(SlideEngine.analyzeSlideRelation(makeAnim(2, { cursor: [40, 62] }), makeAnim(2, { cursor: [110, 70], hoverBar: true })).relation, 'duplicate');

console.log('5. Testing triple-layer recognition (RGB drift + Ignore Region + 320x180 Sobel Edge + Offline OCR)...');
const rw = 160, rh = 90;
const baseRgba = new Uint8Array(rw * rh * 4), driftRgba = new Uint8Array(rw * rh * 4), widgetRgba = new Uint8Array(rw * rh * 4);
for (let y = 0; y < rh; y++) {
  for (let x = 0; x < rw; x++) {
    const p = (y * rw + x) * 4;
    const isText = y >= 20 && y <= 65 && x >= 15 && x <= 115 && ((x + y) % 3 === 0);
    const r = isText ? 28 : 240, g = isText ? 42 : 242, b = isText ? 90 : 246;
    baseRgba[p] = r; baseRgba[p + 1] = g; baseRgba[p + 2] = b; baseRgba[p + 3] = 255;
    driftRgba[p] = Math.min(255, r + 5); driftRgba[p + 1] = Math.max(0, g - 4); driftRgba[p + 2] = Math.min(255, b + 6); driftRgba[p + 3] = 255;
    const inCorner = x >= 125 && y <= 24;
    widgetRgba[p] = inCorner ? 20 : r; widgetRgba[p + 1] = inCorner ? 190 : g; widgetRgba[p + 2] = inCorner ? 40 : b; widgetRgba[p + 3] = 255;
  }
}
const sigBase = SlideEngine.buildRgbSignature(baseRgba, rw, rh);
const sigDrift = SlideEngine.buildRgbSignature(driftRgba, rw, rh);
const sigWidget = SlideEngine.buildRgbSignature(widgetRgba, rw, rh);
assert.equal(SlideEngine.compareRgbDriftCompensated(sigBase, sigDrift).isSimilar, true);
const igRect = { x: 0.77, y: 0.0, w: 0.23, h: 0.29 };
assert.equal(SlideEngine.compareRgbDriftCompensated(sigBase, sigWidget).isSimilar, false);
assert.equal(SlideEngine.compareRgbDriftCompensated(sigBase, sigWidget, { ignoreRect: igRect }).isSimilar, true);

// Layer 2 OCR text subset merge + same-header distinct preservation
const ocrPart = { headerText: '第三章 光电检测技术', bodyText: '1. 光电二极管工作原理\nPN结反偏时光照产生光生载流子' };
const ocrFull = { headerText: '第三章 光电检测技术', bodyText: '1. 光电二极营工作原理\nPN结反偏时光照产生光生载流子\n2. 伏安特性曲线与线性区\n3. 响应速度与结电容分析' };
const ocrOther = { headerText: '第三章 光电检测技术', bodyText: '4. 雪崩光电二极管APD内部倍增机理\n雪崩击穿区的噪声因子计算公式' };
assert.equal(SlideEngine.compareOcrSlideTexts(ocrPart, ocrFull).relation, 'superset');
assert.equal(SlideEngine.compareOcrSlideTexts(ocrPart, ocrOther).relation, 'different');

const p5 = await SlideEngine.extractSlidesParallelFast({
  duration: 90,
  concurrency: 2,
  coarseStepSec: 12,
  maxAdaptiveStepSec: 16,
  mergeAnimations: true,
  globalDedup: true,
  ocrRecognizeBatch: async (items) => {
    const map = {};
    for (const it of items) map[it.key] = it.dataUrl === 'PART' ? ocrPart : ocrFull;
    return map;
  },
  createWorker: async () => ({
    sampleGrayAt: async (sec) => (sec < 40 ? sameHdrA : sameHdrB),
    captureHdAt: async (sec) => ({ width: 1920, height: 1080, gray: sec < 40 ? sameHdrA : sameHdrB, desktopCheck: { isNonPpt: false, reason: '' }, jpgDataUrl: sec < 40 ? 'PART' : 'FULL' }),
    dispose: () => {},
  }),
});
assert.equal(p5.slides.length, 1);
assert.equal(p5.slides[0].jpgDataUrl, 'FULL');

console.log('6. Testing v1.2.0 strict chronological order, white-bg template protection & installer safety...');
// 6a. Same-template white-background distinct slides MUST NOT falsely merge or reorder!
const makeTplSlide = (blockY, blockX, extraBlock) => {
  const g = new Uint8Array(160 * 90).fill(250);
  // Shared template header bar + left sidebar stripe + bottom footer bar
  for (let y = 0; y < 12; y++) for (let x = 0; x < 160; x++) g[y * 160 + x] = (x % 4 === 0) ? 235 : 30;
  for (let y = 12; y < 84; y++) for (let x = 0; x < 6; x++) g[y * 160 + x] = 40;
  for (let y = 84; y < 90; y++) for (let x = 0; x < 160; x++) g[y * 160 + x] = 60;
  // Distinct compact formula block in the white body
  for (let y = blockY; y < blockY + 10; y++) {
    for (let x = blockX; x < blockX + 48; x++) g[y * 160 + x] = ((x + y) % 2 === 0) ? 24 : 246;
  }
  if (extraBlock) {
    for (let y = 58; y < 74; y++) {
      for (let x = 22; x < 132; x++) g[y * 160 + x] = ((x * 3 + y) % 2 === 0) ? 24 : 246;
    }
  }
  return g;
};
const tpl1 = makeTplSlide(22, 18, false);
const tpl2 = makeTplSlide(38, 66, false);
const tpl3 = makeTplSlide(26, 92, false);
const tpl4 = makeTplSlide(22, 18, true); // Distant chapter (>90s later) with overlapping top formula -> must stay at end, NEVER teleport to index 0!
const tplRes = SlideEngine.consolidateAnimationSlides([
  { startSec: 200, endSec: 290, captureSec: 280, gray: tpl3, jpgDataUrl: 'T3' },
  { startSec: 0, endSec: 90, captureSec: 80, gray: tpl1, jpgDataUrl: 'T1' },
  { startSec: 320, endSec: 410, captureSec: 400, gray: tpl4, jpgDataUrl: 'T4' },
  { startSec: 100, endSec: 190, captureSec: 180, gray: tpl2, jpgDataUrl: 'T2' },
], { mergeAnimations: true, globalDedup: true });
assert.deepEqual(tplRes.slides.map((s) => s.jpgDataUrl), ['T1', 'T2', 'T3', 'T4'], 'Distinct white-bg template slides must preserve all 4 pages in strict chronological order');

// 6b. Installer scripts: no explorer auto-open, no PowerShell array '+' precedence bug, both Chrome & Edge steps present
for (const rel of ['installer/install.ps1', 'installer/xjtu-syxt-ppt-install.bat']) {
  const txt = fs.readFileSync(path.join(root, rel), 'utf8');
  assert.ok(!txt.includes('explorer.exe'), `${rel} must not auto-open Explorer folder`);
  assert.ok(!/'https:\/\/[^']+'\s*\+\s*\$zipUrl\s*,/.test(txt), `${rel} must not use + before , inside PowerShell array`);
  assert.ok(txt.includes('chrome://extensions') && txt.includes('edge://extensions'), `${rel} must include Chrome & Edge instructions`);
}

// 6c. v1.2.1 Translation-invariant shifted-slide deduplication (PPT push/slide transition, PDF slight scroll, window nudge)
const shiftGray = (src, dx, dy, bg = 250) => {
  const out = new Uint8Array(160 * 90).fill(bg);
  for (let y = 0; y < 90; y++) {
    const ny = y + dy;
    if (ny < 0 || ny >= 90) continue;
    for (let x = 0; x < 160; x++) {
      const nx = x + dx;
      if (nx < 0 || nx >= 160) continue;
      out[ny * 160 + nx] = src[y * 160 + x];
    }
  }
  return out;
};
const richSlide = new Uint8Array(160 * 90).fill(250);
for (let y = 16; y < 24; y++) for (let x = 22; x < 126; x++) richSlide[y * 160 + x] = ((x + y) % 2 === 0) ? 24 : 246;
for (let y = 32; y < 44; y++) for (let x = 28; x < 118; x++) richSlide[y * 160 + x] = ((x * 2 + y) % 3 === 0) ? 30 : 244;
for (let y = 52; y < 68; y++) for (let x = 34; x < 130; x++) richSlide[y * 160 + x] = ((x + y * 2) % 3 === 0) ? 20 : 245;

// Horizontal shift (+9px = ~108px in 1080p push transition)
const hShifted = shiftGray(richSlide, 9, 0);
const hRel = SlideEngine.compareShiftedSlide(richSlide, hShifted, { shortInterval: true });
assert.equal(hRel.relation, 'duplicate');
assert.equal(hRel.dx, 9);
assert.equal(hRel.dy, 0);

// Vertical shift (-6px = ~72px in 1080p PDF slight scroll)
const vShifted = shiftGray(richSlide, 0, -6);
const vRel = SlideEngine.compareShiftedSlide(richSlide, vShifted, { shortInterval: true });
assert.equal(vRel.relation, 'duplicate');
assert.equal(vRel.dx, 0);
assert.equal(vRel.dy, -6);

// Diagonal shift (+4, +5) inside short-interval consolidation -> keeps ONLY the later settled frame!
const dShifted = shiftGray(richSlide, 4, 5);
const shiftCons = SlideEngine.consolidateAnimationSlides([
  { startSec: 120, endSec: 122.5, captureSec: 121.5, gray: dShifted, jpgDataUrl: 'MOVING_SHIFTED' },
  { startSec: 122.5, endSec: 185, captureSec: 182, gray: richSlide, jpgDataUrl: 'SETTLED_FINAL' },
], { mergeAnimations: true, globalDedup: true });
assert.equal(shiftCons.slides.length, 1, 'Shifted short-interval duplicate must collapse into 1 settled slide');
assert.equal(shiftCons.slides[0].jpgDataUrl, 'SETTLED_FINAL');

// Distinct slides with shared template must NEVER falsely match under shift search!
assert.equal(SlideEngine.compareShiftedSlide(tpl1, tpl2, { shortInterval: true }).relation, 'different');

console.log('7. Stress-testing v1.3.0 zero-copy Blob exporters across 30 lectures (900 slides, zero base64 strings)...');
const tinyBlob = Exporters.dataUrlToBlob(TINY_JPEG_URL, 'image/jpeg');
assert.equal(tinyBlob.size, TINY_JPEG.length);
const blobJobs30 = Array.from({ length: 30 }, (_, lecIdx) => ({
  title: `高等数学_第${lecIdx + 1}节`,
  shortLabel: `第${Math.floor(lecIdx / 2) + 1}周 第${(lecIdx % 2) + 1}节`,
  slides: Array.from({ length: 30 }, (_, sIdx) => ({
    id: sIdx + 1,
    timestamp: Exporters.formatTimestamp(sIdx * 60),
    timeRange: `${Exporters.formatTimestamp(sIdx * 60)} - ${Exporters.formatTimestamp((sIdx + 1) * 60)}`,
    width: 1600,
    height: 900,
    jpgBlob: tinyBlob,
    jpgSize: tinyBlob.size,
    jpgDataUrl: '',
    selected: true,
  })),
}));
const pptxBlob = await Exporters.buildPptxBlob(blobJobs30[0].slides, blobJobs30[0].title, { preferJpeg: true });
assert.equal(Buffer.from(await pptxBlob.slice(0, 2).arrayBuffer()).toString('ascii'), 'PK');

const pdfBlob = Exporters.buildPdfBlob(blobJobs30[0].slides, { layout: 'handout', showTimestamp: true });
assert.equal(Buffer.from(await pdfBlob.slice(0, 8).arrayBuffer()).toString('ascii'), '%PDF-1.4');

const multiZipBlob = await Exporters.buildMultiLecturePackZipBlob('高等数学', blobJobs30, { preferJpeg: true, pdfLayout: 'single' });
assert.equal(Buffer.from(await multiZipBlob.slice(0, 2).arrayBuffer()).toString('ascii'), 'PK');
assert.ok(multiZipBlob.size > 100000, `Expected valid 30-lecture ZIP Blob, got ${multiZipBlob.size} bytes`);

console.log('8. Testing v1.4.0 canonical course numbering & standalone retry filename restoration...');
const course32 = Array.from({ length: 34 }, (_, idx) => ({
  scheduleId: String(5000 + idx),
  hasReplay: idx !== 3 && idx !== 18, // 32 recorded lectures + 2 unrecorded
  shortLabel: `第${Math.floor(idx / 2) + 1}周 第${(idx % 2) + 1}节`,
  suggestedTitle: `线性代数_第${idx + 1}讲`,
}));
const seqRes = XjtuRms.assignCanonicalSequenceNumbers(course32);
assert.equal(seqRes.totalRecorded, 32);
assert.equal(seqRes.seqMap['5000'].seqLabel, '01');
assert.equal(seqRes.seqMap['5014'].seqLabel, '14'); // skips unrecorded idx 3 -> 14th recorded lecture!
assert.equal(course32[3].seqLabel, '');
assert.equal(XjtuRms.formatNumberedExportName('14', '线性代数_第15讲', 'pptx'), '14_线性代数_第15讲.pptx');
assert.equal(XjtuRms.formatNumberedExportName('14', '14_线性代数_第15讲', 'pptx'), '14_线性代数_第15讲.pptx');
assert.equal(XjtuRms.formatNumberedExportName('5', '高等数学:第5讲', 'handout'), '05_高等数学_第5讲_笔记讲义.pdf');

console.log('9. Testing v1.5.0 default every-flip zero-miss capture mode (mergeAnimations=false, globalDedup=false)...');
// Captures EVERY distinct screen change/flip & back-flip in strict order, while still stitching exact static worker-boundary duplicates!
const zeroMissRes = SlideEngine.consolidateAnimationSlides([
  { startSec: 0, endSec: 15, captureSec: 12, gray: anim0, jpgDataUrl: 'F0' },
  { startSec: 15, endSec: 30, captureSec: 28, gray: anim1, jpgDataUrl: 'F1' },
  { startSec: 30, endSec: 45, captureSec: 42, gray: anim2, jpgDataUrl: 'F2_A' },
  { startSec: 45, endSec: 60, captureSec: 58, gray: anim2, jpgDataUrl: 'F2_B_BOUNDARY' },
  { startSec: 60, endSec: 75, captureSec: 72, gray: anim1, jpgDataUrl: 'F3_BACKFLIP' },
], { mergeAnimations: false, globalDedup: false });
assert.deepEqual(
  zeroMissRes.slides.map((s) => s.jpgDataUrl),
  ['F0', 'F1', 'F2_B_BOUNDARY', 'F3_BACKFLIP'],
  'Default every-flip mode must keep every distinct flip/back-flip while stitching exact static boundary duplicates'
);

console.log('\nALL_XJTU_SYXT_PPT_TESTS_PASSED=TRUE');
