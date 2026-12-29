#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

const Exporters = require(path.join(root, 'web/public/browser-exporters.js'));
const Mp4WebCodecs = require(path.join(root, 'web/public/mp4-webcodecs.js'));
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
assert.equal(manifest.version, '1.1.0');
assert.ok(manifest.permissions.includes('offscreen'));
assert.ok(manifest.content_security_policy.extension_pages.includes('wasm-unsafe-eval'));
for (const rel of [
  'extension/offscreen.html',
  'extension/offscreen.js',
  'extension/lib/mp4-webcodecs.js',
  'web/public/mp4-webcodecs.js',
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

console.log('6. Testing v1.1.0 64-bit DCT pHash, 8x8 tile SSIM containment & MP4 moov/stss keyframe parser...');
// 6a. pHash invariance under mild brightness drift + separation on distinct slides
const driftAnim2 = new Uint8Array(anim2.length);
for (let i = 0; i < anim2.length; i++) driftAnim2[i] = Math.min(255, Math.max(0, anim2[i] - 6));
const phAnim2 = SlideEngine.computePHash64(anim2);
const phAnim2Drift = SlideEngine.computePHash64(driftAnim2);
const phDistinct = SlideEngine.computePHash64(fC);
assert.ok(SlideEngine.pHashHamming(phAnim2, phAnim2Drift) <= 4, 'Mild brightness drift must stay within pHash <= 4');
assert.ok(SlideEngine.pHashHamming(phAnim2, phDistinct) >= 10, 'Distinct slide must have large pHash distance');

// 6b. 8x8 tile SSIM structural duplicate, active-tile animation containment, reverse subset & distinct same-header guard
const ssimDup = SlideEngine.computeBodySSIM(anim2, driftAnim2);
assert.equal(ssimDup.relation, 'duplicate');
assert.ok(ssimDup.meanSSIM >= 0.935);

const ssimSup = SlideEngine.computeBodySSIM(anim1, makeAnim(2));
assert.equal(ssimSup.relation, 'superset');
assert.equal(SlideEngine.computeBodySSIM(makeAnim(2), anim1).relation, 'subset');
assert.equal(SlideEngine.computeBodySSIM(sameHdrA, sameHdrB).relation, 'different');

// 6c. Minimal synthesized MP4 moov/stss box verification
const box = (type, ...parts) => {
  const payload = Buffer.concat(parts);
  const out = Buffer.alloc(8 + payload.length);
  out.writeUInt32BE(out.length, 0);
  out.write(type, 4, 4, 'ascii');
  payload.copy(out, 8);
  return out;
};
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0, 0); return b; };
const fullBox = (type, ver, flags, ...parts) => {
  const hdr = Buffer.alloc(4);
  hdr[0] = ver;
  hdr[1] = (flags >> 16) & 0xff;
  hdr[2] = (flags >> 8) & 0xff;
  hdr[3] = flags & 0xff;
  return box(type, hdr, ...parts);
};
const mdhd = fullBox('mdhd', 0, 0, u32(0), u32(0), u32(1000), u32(20000), Buffer.alloc(4));
const hdlr = fullBox('hdlr', 0, 0, u32(0), Buffer.from('vide', 'ascii'), Buffer.alloc(12));
const avcC = box('avcC', Buffer.from([1, 0x64, 0x00, 0x28, 0xff, 0xe1, 0x00, 0x02, 0x67, 0x64, 0x01, 0x00, 0x02, 0x68, 0xee]));
const avc1Hdr = Buffer.alloc(78);
avc1Hdr.writeUInt16BE(1920, 24);
avc1Hdr.writeUInt16BE(1080, 26);
const avc1 = box('avc1', avc1Hdr, avcC);
const stsd = fullBox('stsd', 0, 0, u32(1), avc1);
const stts = fullBox('stts', 0, 0, u32(1), u32(4), u32(5000));
const stss = fullBox('stss', 0, 0, u32(2), u32(1), u32(3));
const stsz = fullBox('stsz', 0, 0, u32(0), u32(4), u32(50000), u32(6000), u32(42000), u32(5000));
const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(4), u32(1));
const stco = fullBox('stco', 0, 0, u32(1), u32(4096));
const moov = box('moov', box('trak', box('mdia', mdhd, hdlr, box('minf', box('stbl', stsd, stts, stss, stsz, stsc, stco)))));

const parsedMp4 = Mp4WebCodecs.parseMoovKeyframes(new Uint8Array(moov));
assert.ok(parsedMp4, 'parseMoovKeyframes must parse synthesized moov');
assert.equal(parsedMp4.codec, 'avc1.640028');
assert.equal(parsedMp4.width, 1920);
assert.equal(parsedMp4.height, 1080);
assert.equal(parsedMp4.durationSec, 20);
assert.equal(parsedMp4.keyframes.length, 2);
assert.deepEqual(parsedMp4.keyframes[0], { sampleIdx: 0, timeSec: 0, offset: 4096, size: 50000 });
assert.deepEqual(parsedMp4.keyframes[1], { sampleIdx: 2, timeSec: 10, offset: 60096, size: 42000 });

console.log('\nALL_XJTU_SYXT_PPT_TESTS_PASSED=TRUE');
