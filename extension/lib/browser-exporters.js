/**
 * Pure-browser zero-dependency exporters for xjtu-syxt-ppt:
 *   - ZIP writer (CRC32 + Store, UTF-8 filenames)
 *   - OOXML PowerPoint (.pptx) builder with embedded PNGs & real Speaker Notes
 *   - PDF 1.4 multi-page slide deck builder (/DCTDecode JPEGs)
 *   - Markdown & printable self-contained HTML handout builders
 *   - SRT / WebVTT subtitle parser & timestamp aligner
 */
(function (global) {
  'use strict';

  const encoder = new TextEncoder();

  // --- CRC32 & ZIP ---
  const CRC_TABLE = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    CRC_TABLE[n] = c >>> 0;
  }

  function crc32Update(c, bytes) {
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return c >>> 0;
  }

  function crc32(bytes) {
    return (crc32Update(0xffffffff, bytes) ^ 0xffffffff) >>> 0;
  }

  async function crc32Blob(blob) {
    let c = 0xffffffff;
    const chunkSize = 1048576; // 1 MB streaming slices -> constant low RAM even on 500MB+ batches
    for (let pos = 0; pos < blob.size; pos += chunkSize) {
      const slice = blob.slice(pos, Math.min(blob.size, pos + chunkSize));
      const buf = new Uint8Array(await slice.arrayBuffer());
      c = crc32Update(c, buf);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function isBlobLike(v) {
    return Boolean(v && typeof Blob !== 'undefined' && v instanceof Blob);
  }

  function concatBytes(arrays) {
    let total = 0;
    for (let i = 0; i < arrays.length; i++) total += arrays[i].length;
    const out = new Uint8Array(total);
    let off = 0;
    for (let i = 0; i < arrays.length; i++) {
      out.set(arrays[i], off);
      off += arrays[i].length;
    }
    return out;
  }

  function toBytes(data) {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    return encoder.encode(String(data || ''));
  }

  function dataUrlToBytes(dataUrl) {
    const idx = String(dataUrl || '').indexOf(',');
    const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
    if (typeof atob === 'function') {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }

  function dataUrlToBlob(dataUrl, mime) {
    const bytes = dataUrlToBytes(dataUrl);
    return new Blob([bytes], { type: mime || 'image/jpeg' });
  }

  async function createZipBlob(entries, mimeType) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
      const nameBytes = encoder.encode(entry.name.replace(/\\/g, '/'));
      const isBlob = isBlobLike(entry.data);
      const payload = isBlob ? entry.data : toBytes(entry.data);
      const size = isBlob ? payload.size : payload.length;
      const crc = isBlob ? await crc32Blob(payload) : crc32(payload);

      const lfh = new Uint8Array(30);
      const lv = new DataView(lfh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8
      lv.setUint16(8, 0, true);      // Store
      lv.setUint16(10, 0, true);
      lv.setUint16(12, 0x5421, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      localParts.push(lfh, nameBytes, payload);

      const cdh = new Uint8Array(46);
      const cv = new DataView(cdh.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x5421, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      centralParts.push(cdh, nameBytes);

      offset += lfh.length + nameBytes.length + size;
    }

    const central = concatBytes(centralParts);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, central.length, true);
    ev.setUint32(16, offset, true);

    return new Blob([...localParts, central, eocd], { type: mimeType || 'application/zip' });
  }

  function createZipBytes(entries) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
      const nameBytes = encoder.encode(entry.name.replace(/\\/g, '/'));
      const payload = toBytes(entry.data);
      const crc = crc32(payload);

      const lfh = new Uint8Array(30);
      const lv = new DataView(lfh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8
      lv.setUint16(8, 0, true);      // Store (fast & universal)
      lv.setUint16(10, 0, true);
      lv.setUint16(12, 0x5421, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, payload.length, true);
      lv.setUint32(22, payload.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      localParts.push(lfh, nameBytes, payload);

      const cdh = new Uint8Array(46);
      const cv = new DataView(cdh.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x5421, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, payload.length, true);
      cv.setUint32(24, payload.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      centralParts.push(cdh, nameBytes);

      offset += lfh.length + nameBytes.length + payload.length;
    }

    const central = concatBytes(centralParts);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, central.length, true);
    ev.setUint32(16, offset, true);

    return concatBytes([...localParts, central, eocd]);
  }

  // --- Helpers ---
  function xmlEscape(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatTimestamp(seconds) {
    const s = Math.max(0, Math.floor(seconds || 0));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  // --- SRT / WebVTT Parser & Aligner ---
  function parseTimeToSec(ts) {
    const clean = String(ts || '').trim().replace(',', '.');
    const parts = clean.split(':').map(Number);
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return Number(clean) || 0;
  }

  function parseSubtitles(rawText) {
    const text = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const blocks = text.split(/\n{2,}/);
    const segments = [];
    for (const block of blocks) {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!lines.length || lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE')) continue;
      const timeIdx = lines.findIndex((l) => l.includes('-->'));
      if (timeIdx === -1) continue;
      const m = lines[timeIdx].match(/([\d:.,]+)\s*-->\s*([\d:.,]+)/);
      if (!m) continue;
      const body = lines.slice(timeIdx + 1).join(' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      if (body) segments.push({ start: parseTimeToSec(m[1]), end: parseTimeToSec(m[2]), text: body });
    }
    return segments;
  }

  function alignTranscriptToSlides(slides, segments) {
    if (!slides.length || !segments.length) return slides;
    const buckets = slides.map(() => []);
    for (const seg of segments) {
      const mid = (seg.start + seg.end) / 2;
      let idx = slides.findIndex((s) => mid >= s.startSec && mid < s.endSec);
      if (idx === -1) idx = mid < slides[0].startSec ? 0 : slides.length - 1;
      buckets[idx].push(seg.text);
    }
    for (let i = 0; i < slides.length; i++) {
      const joined = buckets[i].join(' ').trim();
      if (joined) slides[i].transcript = joined;
    }
    return slides;
  }

  function parsePlatformCaptions(payload) {
    if (!payload) return [];
    if (typeof payload === 'string') return parseSubtitles(payload);
    const list = Array.isArray(payload)
      ? payload
      : (payload.items || payload.captions || payload.list || payload.data || payload.results || []);
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const text = String(item.text || item.content || item.caption || item.subtitle || item.transcript || '').trim();
      if (!text) continue;
      let start = Number(item.start ?? item.startSec ?? item.start_time ?? item.startTime ?? item.begin_time ?? item.beginTime ?? 0);
      let end = Number(item.end ?? item.endSec ?? item.end_time ?? item.endTime ?? (start + 3));
      // Auto-convert millisecond timestamps when clearly in ms (> 12 hours in seconds)
      if (start > 43200 || end > 43200) {
        start /= 1000;
        end /= 1000;
      }
      out.push({ start: Math.max(0, start), end: Math.max(start, end), text });
    }
    return out;
  }

  // --- OOXML PPTX Builder ---
  function buildNotesParagraphs(text) {
    return String(text || '').split(/\r?\n/)
      .map((line) => `<a:p><a:r><a:rPr lang="zh-CN" dirty="0"/><a:t>${xmlEscape(line)}</a:t></a:r></a:p>`)
      .join('');
  }

  function buildPptxEntries(slides, title, opts, allowBlob) {
    const active = slides.filter((s) => s.selected !== false);
    if (!active.length) throw new Error('请至少勾选一页 PPT 再导出。');
    const preferJpeg = Boolean(opts && opts.preferJpeg);

    const SLIDE_W = 12192000;
    const SLIDE_H = 6858000;
    const entries = [];
    const overrides = [
      `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>`,
      `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>`,
      `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>`,
      `<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/>`,
      `<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>`,
    ];
    const presRels = [
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>`,
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster" Target="notesMasters/notesMaster1.xml"/>`,
      `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>`,
    ];
    const sldIds = [];

    for (let i = 0; i < active.length; i++) {
      const s = active[i];
      const num = i + 1;
      const relId = `rId${num + 3}`;
      const hasJpeg = Boolean((allowBlob && s.jpgBlob) || s.jpgBytes || s.jpgDataUrl);
      const hasPng = Boolean(s.pngBytes || s.pngDataUrl);
      const useJpeg = (preferJpeg && hasJpeg) || (!hasPng && hasJpeg);
      const imgExt = useJpeg ? 'jpeg' : 'png';
      const imgData = useJpeg
        ? ((allowBlob && s.jpgBlob) || s.jpgBytes || dataUrlToBytes(s.jpgDataUrl))
        : (s.pngBytes || dataUrlToBytes(s.pngDataUrl));
      entries.push({ name: `ppt/media/image${num}.${imgExt}`, data: imgData });

      const imgW = s.width || 1280;
      const imgH = s.height || 720;
      const scale = Math.min(SLIDE_W / imgW, SLIDE_H / imgH);
      const drawW = Math.round(imgW * scale);
      const drawH = Math.round(imgH * scale);
      const offX = Math.round((SLIDE_W - drawW) / 2);
      const offY = Math.round((SLIDE_H - drawH) / 2);

      entries.push({
        name: `ppt/slides/slide${num}.xml`,
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      <p:pic>
        <p:nvPicPr><p:cNvPr id="2" name="Slide ${num}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
        <p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
        <p:spPr><a:xfrm><a:off x="${offX}" y="${offY}"/><a:ext cx="${drawW}" cy="${drawH}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
      </p:pic>
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`,
      });

      entries.push({
        name: `ppt/slides/_rels/slide${num}.xml.rels`,
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image${num}.${imgExt}"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${num}.xml"/>
</Relationships>`,
      });

      const noteParts = [`[第 ${num} 页 | ${s.timeRange || s.timestamp}]${s.aiTitle ? ' ' + s.aiTitle : ''}`];
      if (s.aiSummary) noteParts.push(`【要点整理】\n${s.aiSummary}`);
      if (s.transcript) noteParts.push(`【老师讲解】\n${s.transcript}`);
      if (s.ocrText) noteParts.push(`【课件文字】\n${s.ocrText}`);

      entries.push({
        name: `ppt/notesSlides/notesSlide${num}.xml`,
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree>
    <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
    <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
    <p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>
    <p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${buildNotesParagraphs(noteParts.join('\n\n'))}</p:txBody></p:sp>
  </p:spTree></p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:notes>`,
      });

      entries.push({
        name: `ppt/notesSlides/_rels/notesSlide${num}.xml.rels`,
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster" Target="../notesMasters/notesMaster1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="../slides/slide${num}.xml"/>
</Relationships>`,
      });

      overrides.push(
        `<Override PartName="/ppt/slides/slide${num}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
        `<Override PartName="/ppt/notesSlides/notesSlide${num}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`
      );
      presRels.push(`<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${num}.xml"/>`);
      sldIds.push(`<p:sldId id="${256 + i}" r:id="${relId}"/>`);
    }

    entries.push(
      {
        name: '[Content_Types].xml',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  ${overrides.join('\n  ')}
</Types>`,
      },
      {
        name: '_rels/.rels',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`,
      },
      {
        name: 'ppt/presentation.xml',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>
  <p:sldIdLst>${sldIds.join('')}</p:sldIdLst>
  <p:sldSz cx="${SLIDE_W}" cy="${SLIDE_H}" type="screen16x9"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`,
      },
      {
        name: 'ppt/_rels/presentation.xml.rels',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${presRels.join('\n  ')}
</Relationships>`,
      },
      {
        name: 'ppt/slideMasters/slideMaster1.xml',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>`,
      },
      {
        name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`,
      },
      {
        name: 'ppt/slideLayouts/slideLayout1.xml',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">
  <p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sldLayout>`,
      },
      {
        name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`,
      },
      {
        name: 'ppt/notesMasters/notesMaster1.xml',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notesMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
</p:notesMaster>`,
      },
      {
        name: 'ppt/notesMasters/_rels/notesMaster1.xml.rels',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`,
      },
      {
        name: 'ppt/theme/theme1.xml',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${xmlEscape(title || 'xjtu-syxt-ppt')}">
  <a:themeElements>
    <a:clrScheme name="xjtu-syxt-ppt">
      <a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="1E293B"/></a:dk2><a:lt2><a:srgbClr val="F8FAFC"/></a:lt2>
      <a:accent1><a:srgbClr val="0EA5E9"/></a:accent1><a:accent2><a:srgbClr val="10B981"/></a:accent2>
      <a:accent3><a:srgbClr val="8B5CF6"/></a:accent3><a:accent4><a:srgbClr val="F59E0B"/></a:accent4>
      <a:accent5><a:srgbClr val="EC4899"/></a:accent5><a:accent6><a:srgbClr val="6366F1"/></a:accent6>
      <a:hlink><a:srgbClr val="0284C7"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="Default">
      <a:majorFont><a:latin typeface="Calibri"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Calibri"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface=""/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="Default">
      <a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
      <a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
      <a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
      <a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
</a:theme>`,
      }
    );

    return entries;
  }

  function buildPptxBytes(slides, title, opts) {
    return createZipBytes(buildPptxEntries(slides, title, opts, false));
  }

  async function buildPptxBlob(slides, title, opts) {
    return await createZipBlob(
      buildPptxEntries(slides, title, opts, true),
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    );
  }

  // --- PDF 1.4 Builder (Supports single full-bleed & A4 2-up note handout + UTF-16BE /Outlines bookmarks) ---
  function encodePdfUtf16BeHex(str) {
    const s = String(str || '');
    let hex = 'FEFF';
    for (let i = 0; i < s.length; i++) {
      const code = s.charCodeAt(i);
      hex += code.toString(16).toUpperCase().padStart(4, '0');
    }
    return `<${hex}>`;
  }

  function escapePdfAscii(str) {
    return String(str || '').replace(/[^\x20-\x7e]/g, ' ').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  }

  function buildPdfParts(slides, opts, allowBlob) {
    const active = slides.filter((s) => s.selected !== false);
    if (!active.length) throw new Error('请至少勾选一页 PPT 再导出。');

    const layout = (opts && opts.layout === 'handout') ? 'handout' : 'single';
    const showTimestamp = Boolean(opts && opts.showTimestamp);
    const sections = Array.isArray(opts && opts.sections) ? opts.sections : null;

    const objects = [];
    const addObj = (partOrParts) => {
      objects.push(Array.isArray(partOrParts) ? partOrParts : (partOrParts ? [partOrParts] : []));
      return objects.length;
    };
    const partSize = (p) => (isBlobLike(p) ? p.size : p.length);
    const getImgPayload = (s) => {
      if (allowBlob && s.jpgBlob) return { data: s.jpgBlob, len: s.jpgBlob.size };
      const bytes = s.jpgBytes || dataUrlToBytes(s.jpgDataUrl);
      return { data: bytes, len: bytes.length };
    };

    const catalogId = addObj(null);
    const pagesId = addObj(null);
    const fontId = (layout === 'handout' || showTimestamp)
      ? addObj(encoder.encode('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'))
      : null;

    const pageIds = [];
    const slideToPageId = [];

    if (layout === 'handout') {
      const A4_W = 595;
      const A4_H = 842;
      const totalSheets = Math.ceil(active.length / 2);
      const slots = [
        { topY: 792, imgBottomY: 452, imgMaxH: 270, labelY: 774 },
        { topY: 406, imgBottomY: 66, imgMaxH: 270, labelY: 388 },
      ];

      for (let sheetIdx = 0; sheetIdx < totalSheets; sheetIdx++) {
        const pair = active.slice(sheetIdx * 2, sheetIdx * 2 + 2);
        const xObjRefs = [];
        const ops = ['1 1 1 rg 0 0 595 842 re f'];

        pair.forEach((s, slotIdx) => {
          const globalNum = sheetIdx * 2 + slotIdx + 1;
          const img = getImgPayload(s);
          const width = s.width || 1280;
          const height = s.height || 720;
          const imgObjId = addObj([
            encoder.encode(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.len} >>\nstream\n`),
            img.data,
            encoder.encode('\nendstream'),
          ]);
          const imName = `/Im${slotIdx}`;
          xObjRefs.push(`${imName} ${imgObjId} 0 R`);

          const slot = slots[slotIdx];
          const maxImgW = 318;
          const maxImgH = 220;
          const scale = Math.min(maxImgW / width, maxImgH / height);
          const drawW = Math.round(width * scale * 10) / 10;
          const drawH = Math.round(height * scale * 10) / 10;
          const imgX = 30;
          const imgY = Math.round((slot.labelY - 14 - drawH) * 10) / 10;

          const tsAscii = escapePdfAscii(`Slide ${String(globalNum).padStart(2, '0')}  |  ${s.timestamp || ''}`);
          ops.push(`0.2 0.25 0.35 rg BT /F1 10 Tf ${imgX} ${slot.labelY} Td (${tsAscii}) Tj ET`);
          ops.push(`0.45 0.52 0.62 rg BT /F1 9 Tf 368 ${slot.labelY} Td (Notes) Tj ET`);
          ops.push(`q ${drawW} 0 0 ${drawH} ${imgX} ${imgY} cm ${imName} Do Q`);
          ops.push(`0.78 0.82 0.88 RG 0.6 w ${imgX} ${imgY} ${drawW} ${drawH} re S`);

          ops.push('0.80 0.84 0.89 RG 0.55 w');
          const lineTop = slot.labelY - 18;
          for (let ln = 0; ln < 10; ln++) {
            const ly = lineTop - ln * 24;
            if (ly < imgY - 40) break;
            ops.push(`366 ${ly} m 565 ${ly} l S`);
          }
        });

        ops.push('0.88 0.90 0.93 RG 0.5 w 30 422 m 565 422 l S');
        const footTxt = escapePdfAscii(`xjtu-syxt-ppt Handout  -  Page ${sheetIdx + 1} / ${totalSheets}`);
        ops.push(`0.50 0.55 0.62 rg BT /F1 8.5 Tf 220 26 Td (${footTxt}) Tj ET`);

        const streamBytes = encoder.encode(ops.join('\n') + '\n');
        const contentObjId = addObj([
          encoder.encode(`<< /Length ${streamBytes.length} >>\nstream\n`),
          streamBytes,
          encoder.encode('endstream'),
        ]);

        const pageObjId = addObj(
          encoder.encode(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${A4_W} ${A4_H}] /Resources << /XObject << ${xObjRefs.join(' ')} >> /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentObjId} 0 R >>`)
        );
        pageIds.push(pageObjId);
        for (let k = 0; k < pair.length; k++) slideToPageId.push(pageObjId);
      }
    } else {
      for (let idx = 0; idx < active.length; idx++) {
        const s = active[idx];
        const img = getImgPayload(s);
        const width = s.width || 1280;
        const height = s.height || 720;
        const pageW = 842;
        const imgH = Math.max(100, Math.round((height / width) * pageW));
        const footH = showTimestamp ? 24 : 0;
        const pageH = imgH + footH;

        const imgObjId = addObj([
          encoder.encode(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.len} >>\nstream\n`),
          img.data,
          encoder.encode('\nendstream'),
        ]);

        const ops = [];
        if (footH) {
          ops.push(`0.97 0.98 0.99 rg 0 0 ${pageW} ${footH} re f`);
          const footTxt = escapePdfAscii(`Slide ${idx + 1} / ${active.length}   ${s.timestamp || ''}`);
          ops.push(`0.35 0.42 0.50 rg BT /F1 9.5 Tf 16 8 Td (${footTxt}) Tj ET`);
        }
        ops.push(`q\n${pageW} 0 0 ${imgH} 0 ${footH} cm\n/Im0 Do\nQ\n`);
        const streamBytes = encoder.encode(ops.join('\n'));
        const contentObjId = addObj([
          encoder.encode(`<< /Length ${streamBytes.length} >>\nstream\n`),
          streamBytes,
          encoder.encode('endstream'),
        ]);

        const fontRes = fontId ? ` /Font << /F1 ${fontId} 0 R >>` : '';
        const pageObjId = addObj(
          encoder.encode(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 ${imgObjId} 0 R >>${fontRes} >> /Contents ${contentObjId} 0 R >>`)
        );
        pageIds.push(pageObjId);
        slideToPageId.push(pageObjId);
      }
    }

    let outlinesId = null;
    if (slideToPageId.length > 0) {
      outlinesId = addObj(null);
      if (sections && sections.length > 1) {
        const secIds = [];
        const secChildrenIds = [];
        for (let si = 0; si < sections.length; si++) {
          const sec = sections[si];
          const secStart = Math.max(0, Math.min(active.length - 1, sec.startIndex || 0));
          const secEnd = si + 1 < sections.length ? Math.min(active.length, sections[si + 1].startIndex || active.length) : active.length;
          const secObjId = addObj(null);
          secIds.push(secObjId);
          const childIds = [];
          for (let k = secStart; k < secEnd; k++) childIds.push(addObj(null));
          secChildrenIds.push({ secObjId, secStart, secEnd, title: sec.title || `第 ${si + 1} 节`, childIds });
        }
        secChildrenIds.forEach((secInfo, si) => {
          const prevSec = si > 0 ? `/Prev ${secIds[si - 1]} 0 R ` : '';
          const nextSec = si + 1 < secIds.length ? `/Next ${secIds[si + 1]} 0 R ` : '';
          const cids = secInfo.childIds;
          const childLinks = cids.length ? `/First ${cids[0]} 0 R /Last ${cids[cids.length - 1]} 0 R /Count ${cids.length} ` : '';
          objects[secInfo.secObjId - 1] = [encoder.encode(
            `<< /Title ${encodePdfUtf16BeHex(secInfo.title)} /Parent ${outlinesId} 0 R ${prevSec}${nextSec}${childLinks}/Dest [${slideToPageId[secInfo.secStart]} 0 R /Fit] >>`
          )];
          cids.forEach((cid, ci) => {
            const slideIdx = secInfo.secStart + ci;
            const s = active[slideIdx];
            const label = `第 ${ci + 1} 页${s.timestamp ? ' · ' + s.timestamp : ''}`;
            const pRef = ci > 0 ? `/Prev ${cids[ci - 1]} 0 R ` : '';
            const nRef = ci + 1 < cids.length ? `/Next ${cids[ci + 1]} 0 R ` : '';
            objects[cid - 1] = [encoder.encode(
              `<< /Title ${encodePdfUtf16BeHex(label)} /Parent ${secInfo.secObjId} 0 R ${pRef}${nRef}/Dest [${slideToPageId[slideIdx]} 0 R /Fit] >>`
            )];
          });
        });
        objects[outlinesId - 1] = [encoder.encode(
          `<< /Type /Outlines /First ${secIds[0]} 0 R /Last ${secIds[secIds.length - 1]} 0 R /Count ${secIds.length} >>`
        )];
      } else {
        const itemIds = active.map(() => addObj(null));
        itemIds.forEach((oid, idx) => {
          const s = active[idx];
          const label = `第 ${idx + 1} 页${s.timestamp ? ' · ' + s.timestamp : ''}`;
          const pRef = idx > 0 ? `/Prev ${itemIds[idx - 1]} 0 R ` : '';
          const nRef = idx + 1 < itemIds.length ? `/Next ${itemIds[idx + 1]} 0 R ` : '';
          objects[oid - 1] = [encoder.encode(
            `<< /Title ${encodePdfUtf16BeHex(label)} /Parent ${outlinesId} 0 R ${pRef}${nRef}/Dest [${slideToPageId[idx]} 0 R /Fit] >>`
          )];
        });
        objects[outlinesId - 1] = [encoder.encode(
          `<< /Type /Outlines /First ${itemIds[0]} 0 R /Last ${itemIds[itemIds.length - 1]} 0 R /Count ${itemIds.length} >>`
        )];
      }
    }

    const outlineRef = outlinesId ? ` /Outlines ${outlinesId} 0 R /PageMode /UseOutlines` : '';
    objects[catalogId - 1] = [encoder.encode(`<< /Type /Catalog /Pages ${pagesId} 0 R${outlineRef} >>`)];
    objects[pagesId - 1] = [encoder.encode(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`)];

    const header = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
    const chunks = [header];
    const offsets = [0];
    let byteOffset = header.length;

    for (let i = 0; i < objects.length; i++) {
      offsets.push(byteOffset);
      const head = encoder.encode(`${i + 1} 0 obj\n`);
      const tail = encoder.encode('\nendobj\n');
      chunks.push(head);
      byteOffset += head.length;
      for (const p of objects[i]) {
        chunks.push(p);
        byteOffset += partSize(p);
      }
      chunks.push(tail);
      byteOffset += tail.length;
    }

    const xrefStart = byteOffset;
    let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objects.length; i++) {
      xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    xref += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
    chunks.push(encoder.encode(xref));
    return chunks;
  }

  function buildPdfBytes(slides, opts) {
    return concatBytes(buildPdfParts(slides, opts, false));
  }

  function buildPdfBlob(slides, opts) {
    return new Blob(buildPdfParts(slides, opts, true), { type: 'application/pdf' });
  }

  // --- Markdown & HTML Handouts ---
  function buildMarkdownHandout(job) {
    const active = (job.slides || []).filter((s) => s.selected !== false);
    const title = job.title || '课程讲义与 PPT 整理';
    const metaInfo = job.metaLine ? ` · ${job.metaLine}` : '';
    const lines = [`# ${title}`, '', `> 共 **${active.length}** 页精选 PPT${metaInfo}（Generated by xjtu-syxt-ppt 助手）`, ''];

    if (job.overallSummary) {
      lines.push('## 课程总览与重点复习', '', job.overallSummary.trim(), '');
    }

    lines.push('## 目录', '');
    active.forEach((s, i) => {
      const n = i + 1;
      lines.push(`- [${s.aiTitle ? `第 ${n} 页：${s.aiTitle}` : `第 ${n} 页（${s.timestamp}）`}](#slide-${n}) — \`${s.timeRange || s.timestamp}\``);
    });
    lines.push('', '---', '');

    active.forEach((s, i) => {
      const n = i + 1;
      const fname = s.fileName || `slide_${String(n).padStart(3, '0')}.jpg`;
      lines.push(`<a id="slide-${n}"></a>`);
      lines.push(`## ${s.aiTitle ? `第 ${n} 页：${s.aiTitle}` : `第 ${n} 页`} \`${s.timeRange || s.timestamp}\``, '');
      lines.push(`![Slide ${n}](./slides/${fname})`, '');
      if (s.aiSummary) lines.push('### 讲义要点整理', '', s.aiSummary.trim(), '');
      if (s.ocrText) lines.push('### 课件 / 板书文字', '', s.ocrText.trim(), '');
      if (s.transcript) lines.push('### 老师口述讲解', '', s.transcript.trim(), '');
      lines.push('---', '');
    });
    return lines.join('\n');
  }

  function buildHtmlHandout(job) {
    const active = (job.slides || []).filter((s) => s.selected !== false);
    const title = job.title || '课程讲义与 PPT 整理';
    const metaSuffix = job.metaLine ? ` · ${escapeHtml(job.metaLine)}` : '';

    const toc = active.map((s, i) => {
      const n = i + 1;
      return `<li><a href="#slide-${n}">${s.aiTitle ? `${n}. ${escapeHtml(s.aiTitle)}` : `第 ${n} 页 (${escapeHtml(s.timestamp)})`}</a></li>`;
    }).join('\n');

    const body = active.map((s, i) => {
      const n = i + 1;
      const imgSrc = s.jpgDataUrl || s.pngDataUrl || '';
      const blocks = [];
      if (s.aiSummary) blocks.push(`<div class="note-box ai"><h4>讲义要点整理</h4><div class="pre">${escapeHtml(s.aiSummary)}</div></div>`);
      if (s.ocrText) blocks.push(`<div class="note-box ocr"><h4>课件 / 板书文字</h4><div class="pre">${escapeHtml(s.ocrText)}</div></div>`);
      if (s.transcript) blocks.push(`<div class="note-box"><h4>老师口述讲解</h4><div class="pre">${escapeHtml(s.transcript)}</div></div>`);
      if (!blocks.length) blocks.push('<p class="empty">（本页暂无文字讲义）</p>');
      return `<article class="slide" id="slide-${n}"><div class="head"><h2>${s.aiTitle ? `第 ${n} 页：${escapeHtml(s.aiTitle)}` : `第 ${n} 页`}</h2><span class="ts">${escapeHtml(s.timeRange || s.timestamp)}</span></div><img src="${imgSrc}" alt="Slide ${n}" />${blocks.join('')}</article>`;
    }).join('\n');

    const summary = job.overallSummary
      ? `<section class="summary"><h2>课程总览与重点复习</h2><div class="pre">${escapeHtml(job.overallSummary)}</div></section>`
      : '';

    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${escapeHtml(title)}</title>
<style>
  *{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;background:#f8fafc;color:#0f172a;line-height:1.65}
  .layout{display:grid;grid-template-columns:250px 1fr;max-width:1200px;margin:0 auto;gap:24px;padding:24px 18px}
  aside{position:sticky;top:20px;align-self:start;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:16px;max-height:calc(100vh - 40px);overflow-y:auto}
  aside h3{margin:0 0 10px;font-size:13px;color:#64748b}aside ul{list-style:none;padding:0;margin:0}aside li{margin:5px 0;font-size:13px}
  aside a{color:#0f172a;text-decoration:none;display:block;padding:4px 8px;border-radius:6px}aside a:hover{background:#e0f2fe;color:#0284c7}
  .print-btn{float:right;background:#0284c7;color:#fff;border:none;border-radius:8px;padding:8px 14px;cursor:pointer;font-weight:600}
  .summary,.slide{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:20px;margin-bottom:20px}
  .head{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}.head h2{margin:0;font-size:18px}
  .ts{font-size:12px;background:#e0f2fe;color:#0369a1;padding:3px 10px;border-radius:999px;font-weight:600}
  .slide img{width:100%;border-radius:8px;border:1px solid #e2e8f0;display:block;margin-bottom:12px}
  .note-box{border-left:4px solid #0284c7;background:#f8fafc;padding:10px 14px;border-radius:0 8px 8px 0;margin-top:8px}
  .note-box.ai{border-left-color:#10b981;background:#f0fdf4}.note-box.ocr{border-left-color:#8b5cf6;background:#f5f3ff}
  .note-box h4{margin:0 0 5px;font-size:13px;color:#475569}.pre{white-space:pre-wrap;font-size:14px}.empty{color:#94a3b8;font-size:13px;margin:0}
  @media(max-width:860px){.layout{grid-template-columns:1fr}aside{position:static;max-height:none}}
  @media print{aside,.print-btn{display:none!important}.layout{display:block;padding:0}.slide{break-inside:avoid;border:none;border-bottom:1px solid #cbd5e1;border-radius:0}}
</style></head><body><div class="layout"><aside><h3>讲义目录 (${active.length} 页)</h3><ul>${toc}</ul></aside>
<main><button class="print-btn" onclick="window.print()">打印 / 另存为 PDF</button><h1>${escapeHtml(title)}</h1><p style="color:#64748b;font-size:13px">共 ${active.length} 页 PPT${metaSuffix} · Generated by xjtu-syxt-ppt 助手</p>${summary}${body}</main></div></body></html>`;
  }

  function buildStudyPackZipBytes(job, opts) {
    const active = (job.slides || []).filter((s) => s.selected !== false);
    const safeTitle = String(job.title || 'lecture').replace(/[<>:"/\\|?*]/g, '_').slice(0, 60) || 'lecture';
    const preferJpeg = Boolean(opts && opts.preferJpeg);
    const pdfLayout = (opts && opts.pdfLayout) || 'single';
    const entries = [
      { name: `${safeTitle}.pptx`, data: buildPptxBytes(active, job.title, { preferJpeg }) },
      { name: `${safeTitle}.pdf`, data: buildPdfBytes(active, { layout: pdfLayout, showTimestamp: true }) },
      { name: 'handout.md', data: buildMarkdownHandout(job) },
      { name: 'handout.html', data: buildHtmlHandout(job) },
      ...active.map((s, i) => {
        const useJpg = (preferJpeg && (s.jpgBytes || s.jpgDataUrl)) || !(s.pngBytes || s.pngDataUrl);
        const rawName = s.fileName || `slide_${String(i + 1).padStart(3, '0')}.${useJpg ? 'jpg' : 'png'}`;
        const imgName = useJpg ? rawName.replace(/\.png$/i, '.jpg') : rawName;
        const imgBytes = useJpg
          ? (s.jpgBytes || dataUrlToBytes(s.jpgDataUrl))
          : (s.pngBytes || dataUrlToBytes(s.pngDataUrl));
        return { name: `slides/${imgName}`, data: imgBytes };
      }),
    ];
    return createZipBytes(entries);
  }

  function buildMultiLecturePackZipBytes(courseTitle, lectureJobs, opts) {
    const validJobs = (lectureJobs || []).filter((j) => j && Array.isArray(j.slides) && j.slides.some((s) => s.selected !== false));
    if (!validJobs.length) throw new Error('请至少保留一节包含有效 PPT 的课时再打包导出。');

    const preferJpeg = !opts || opts.preferJpeg !== false;
    const includeMerged = !opts || opts.includeMerged !== false;
    const pdfLayout = (opts && opts.pdfLayout) || 'single';
    const safeCourse = String(courseTitle || '课程合集').replace(/[<>:"/\\|?*]/g, '_').slice(0, 50) || '课程合集';
    const entries = [];
    const mergedSlides = [];
    const pdfSections = [];

    validJobs.forEach((job, idx) => {
      const active = job.slides.filter((s) => s.selected !== false);
      pdfSections.push({ title: job.shortLabel || job.title || `第 ${idx + 1} 节`, startIndex: mergedSlides.length });
      const prefix = String(idx + 1).padStart(2, '0');
      const safeName = String(job.title || `第${idx + 1}节`).replace(/[<>:"/\\|?*]/g, '_').slice(0, 56) || `lecture_${prefix}`;
      const folder = `${prefix}_${safeName}`;
      entries.push(
        { name: `${folder}/${safeName}.pptx`, data: buildPptxBytes(active, job.title, { preferJpeg }) },
        { name: `${folder}/${safeName}.pdf`, data: buildPdfBytes(active, { layout: pdfLayout, showTimestamp: true }) },
        { name: `${folder}/讲义.html`, data: buildHtmlHandout(job) },
        { name: `${folder}/讲义.md`, data: buildMarkdownHandout(job) }
      );
      active.forEach((s) => {
        mergedSlides.push({
          ...s,
          aiTitle: s.aiTitle ? `[${job.shortLabel || safeName}] ${s.aiTitle}` : `[${job.shortLabel || safeName}]`,
        });
      });
    });

    if (includeMerged && validJobs.length > 1 && mergedSlides.length) {
      const mergedTitle = `${safeCourse}_合集_共${validJobs.length}节`;
      entries.push(
        { name: `${mergedTitle}.pptx`, data: buildPptxBytes(mergedSlides, mergedTitle, { preferJpeg }) },
        { name: `${mergedTitle}.pdf`, data: buildPdfBytes(mergedSlides, { layout: pdfLayout, showTimestamp: true, sections: pdfSections }) },
        { name: `${mergedTitle}_讲义.html`, data: buildHtmlHandout({ title: mergedTitle, slides: mergedSlides, overallSummary: '' }) }
      );
    }

    return createZipBytes(entries);
  }

  async function buildStudyPackZipBlob(job, opts) {
    const active = (job.slides || []).filter((s) => s.selected !== false);
    const safeTitle = String(job.title || 'lecture').replace(/[<>:"/\\|?*]/g, '_').slice(0, 60) || 'lecture';
    const preferJpeg = !opts || opts.preferJpeg !== false;
    const pdfLayout = (opts && opts.pdfLayout) || 'single';
    const entries = [
      { name: `${safeTitle}.pptx`, data: await buildPptxBlob(active, job.title, { preferJpeg }) },
      { name: `${safeTitle}.pdf`, data: buildPdfBlob(active, { layout: pdfLayout, showTimestamp: true }) },
      ...active.map((s, i) => {
        const useJpg = (preferJpeg && (s.jpgBlob || s.jpgBytes || s.jpgDataUrl)) || !(s.pngBytes || s.pngDataUrl);
        const rawName = s.fileName || `slide_${String(i + 1).padStart(3, '0')}.${useJpg ? 'jpg' : 'png'}`;
        const imgName = useJpg ? rawName.replace(/\.png$/i, '.jpg') : rawName;
        const imgData = useJpg
          ? (s.jpgBlob || s.jpgBytes || dataUrlToBytes(s.jpgDataUrl))
          : (s.pngBytes || dataUrlToBytes(s.pngDataUrl));
        return { name: `slides/${imgName}`, data: imgData };
      }),
    ];
    return await createZipBlob(entries, 'application/zip');
  }

  /**
   * Zero-copy multi-lecture ZIP Blob builder (safe for 20-50+ lectures without OOM!).
   * Avoids redundant base64 HTML copies and skips duplicating merged decks inside >8-lecture ZIPs
   * (users can export merged PPTX / merged PDF directly via zero-copy Blob buttons).
   */
  async function buildMultiLecturePackZipBlob(courseTitle, lectureJobs, opts) {
    const validJobs = (lectureJobs || []).filter((j) => j && Array.isArray(j.slides) && j.slides.some((s) => s.selected !== false));
    if (!validJobs.length) throw new Error('请至少保留一节包含有效 PPT 的课时再打包导出。');

    const preferJpeg = !opts || opts.preferJpeg !== false;
    const includeMerged = opts && typeof opts.includeMerged === 'boolean'
      ? opts.includeMerged
      : (validJobs.length <= 8);
    const pdfLayout = (opts && opts.pdfLayout) || 'single';
    const safeCourse = String(courseTitle || '课程合集').replace(/[<>:"/\\|?*]/g, '_').slice(0, 50) || '课程合集';
    const entries = [];
    const mergedSlides = [];
    const pdfSections = [];

    for (let idx = 0; idx < validJobs.length; idx++) {
      const job = validJobs[idx];
      const active = job.slides.filter((s) => s.selected !== false);
      pdfSections.push({ title: job.shortLabel || job.title || `第 ${idx + 1} 节`, startIndex: mergedSlides.length });
      const prefix = String(idx + 1).padStart(2, '0');
      const safeName = String(job.title || `第${idx + 1}节`).replace(/[<>:"/\\|?*]/g, '_').slice(0, 56) || `lecture_${prefix}`;
      const folder = `${prefix}_${safeName}`;
      entries.push(
        { name: `${folder}/${safeName}.pptx`, data: await buildPptxBlob(active, job.title, { preferJpeg }) },
        { name: `${folder}/${safeName}.pdf`, data: buildPdfBlob(active, { layout: pdfLayout, showTimestamp: true }) }
      );
      if (includeMerged && validJobs.length > 1) {
        active.forEach((s) => {
          mergedSlides.push({
            ...s,
            aiTitle: s.aiTitle ? `[${job.shortLabel || safeName}] ${s.aiTitle}` : `[${job.shortLabel || safeName}]`,
          });
        });
      }
    }

    if (includeMerged && validJobs.length > 1 && mergedSlides.length) {
      const mergedTitle = `${safeCourse}_合集_共${validJobs.length}节`;
      entries.push(
        { name: `${mergedTitle}.pptx`, data: await buildPptxBlob(mergedSlides, mergedTitle, { preferJpeg }) },
        { name: `${mergedTitle}.pdf`, data: buildPdfBlob(mergedSlides, { layout: pdfLayout, showTimestamp: true, sections: pdfSections }) }
      );
    }

    return await createZipBlob(entries, 'application/zip');
  }

  const api = {
    createZipBytes,
    createZipBlob,
    buildPptxBytes,
    buildPptxBlob,
    buildPdfBytes,
    buildPdfBlob,
    buildMarkdownHandout,
    buildHtmlHandout,
    buildStudyPackZipBytes,
    buildStudyPackZipBlob,
    buildMultiLecturePackZipBytes,
    buildMultiLecturePackZipBlob,
    parseSubtitles,
    parsePlatformCaptions,
    alignTranscriptToSlides,
    formatTimestamp,
    dataUrlToBytes,
    dataUrlToBlob,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.LectureExporters = api;
})(typeof window !== 'undefined' ? window : globalThis);
