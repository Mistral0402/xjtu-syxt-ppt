/**
 * xjtu-syxt-ppt 助手 v1.0.0 — Dedicated Persistent Mini-Window & Multi-Lecture Batch Engine
 * for XJTU Resource Management System (rms-v5.xjtu.edu.cn).
 *
 * Highlights:
 *   1. Persistent draggable & collapsible floating mini-window across Vue SPA routes
 *      (/my-capture-courses -> /preview-detail -> /preview-detail/:scheduleId).
 *   2. Directory-level multi-lecture selection & sequential offscreen batch extraction
 *      via native XJTU RMS APIs (/schedules + /captures/:captureCode -> lesson_videos).
 *   3. Dual-stream precision: unambiguously targets `ENCODER` (电脑路 PPT, watermark-free)
 *      with 1-click switch to `INSTRUCTOR` (老师路 classroom camera).
 *   4. Multi-lecture Review & AI Handout Studio with lecture switcher, single-slide ±3s
 *      instant re-capture, 60%-100% export quality/size slider, merged PPTX/PDF & ZIP pack.
 */
(function (global) {
  'use strict';

  const BASE_URL = 'https://mistral0402.github.io/xjtu-syxt-ppt';
  const AI_STORAGE_KEY = 'l2p_xjtu_ai_config_v1';
  const DOCK_STATE_KEY = 'l2p_xjtu_dock_state_v2';
  const IGNORE_RECT_KEY = 'l2p_xjtu_ignore_rect_v1';
  const COURSE_SEQ_KEY = 'l2p_xjtu_course_seq_v1';
  const BATCH_STATUS_KEY = 'l2p_xjtu_batch_status_v1';

  function loadScriptOnce(url) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = url;
      s.onload = resolve;
      s.onerror = () => reject(new Error(`脚本加载失败：${url}`));
      (document.head || document.documentElement).appendChild(s);
    });
  }

  async function ensureCoreLibs() {
    if (!global.LectureExporters) {
      await loadScriptOnce(`${BASE_URL}/browser-exporters.js?v=1.5.0`);
    }
    if (!global.LectureSlideEngine) {
      await loadScriptOnce(`${BASE_URL}/slide-engine.js?v=1.5.0`);
    }
  }

  function canUseLocalExtensionOcr() {
    return typeof chrome !== 'undefined' && Boolean(chrome.runtime && chrome.runtime.sendMessage);
  }

  function recognizeOneViaExtensionOcr(key, dataUrl, timeoutMs) {
    return new Promise((resolve) => {
      if (!canUseLocalExtensionOcr() || !dataUrl) return resolve(null);
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; resolve(null); }
      }, timeoutMs || 18000);
      try {
        chrome.runtime.sendMessage({ type: 'L2P_OCR_ONE', key, dataUrl }, (resp) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (chrome.runtime.lastError || !resp || !resp.ok || !resp.ocr) resolve(null);
          else resolve(resp.ocr);
        });
      } catch {
        if (!settled) { settled = true; clearTimeout(timer); resolve(null); }
      }
    });
  }

  async function runLocalOcrBatch(items, onItemDone, shouldStop) {
    if (!canUseLocalExtensionOcr() || !Array.isArray(items) || !items.length) return {};
    const results = {};
    let nextIdx = 0;
    let doneCount = 0;
    const conc = Math.min(2, items.length);
    await Promise.all(Array.from({ length: conc }, async () => {
      while (nextIdx < items.length) {
        if (typeof shouldStop === 'function' && shouldStop()) break;
        const item = items[nextIdx++];
        const ocr = await recognizeOneViaExtensionOcr(item.key, item.dataUrl, 18000);
        if (ocr) results[item.key] = ocr;
        doneCount++;
        if (typeof onItemDone === 'function') onItemDone(doneCount, items.length);
      }
    }));
    return results;
  }

  function isXjtuRmsHost(hostname) {
    const h = String(hostname || (typeof location !== 'undefined' ? location.hostname : '')).toLowerCase();
    return h === 'rms-v5.xjtu.edu.cn' || h.endsWith('.rms-v5.xjtu.edu.cn');
  }

  function parseXjtuRoute(pathname) {
    const p = String(pathname || (typeof location !== 'undefined' ? location.pathname : ''));
    const m = p.match(/\/my-capture-courses\/([^/?#]+)\/preview-detail\/([^/?#]+)/);
    if (m) return { page: 'playback', courseId: decodeURIComponent(m[1]), scheduleId: decodeURIComponent(m[2]) };
    const m2 = p.match(/\/my-capture-courses\/([^/?#]+)\/preview-detail\/?$/);
    if (m2) return { page: 'course-detail', courseId: decodeURIComponent(m2[1]), scheduleId: null };
    if (p.includes('/my-capture-courses')) return { page: 'course-list', courseId: null, scheduleId: null };
    return { page: 'other', courseId: null, scheduleId: null };
  }

  function parseTimeInput(str, fallbackSec) {
    const clean = String(str || '').trim();
    if (!clean) return fallbackSec;
    if (/^\d+(\.\d+)?$/.test(clean)) return Number(clean);
    const parts = clean.split(':').map((x) => Number(x.trim()));
    if (parts.some((n) => !isFinite(n) || n < 0)) return fallbackSec;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return fallbackSec;
  }

  function formatIsoShort(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return String(isoStr).slice(0, 16);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function formatIsoDateOnly(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return String(isoStr).slice(0, 10);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function parseDisplayDuration(doc) {
    const d = doc || document;
    const durEl = d.querySelector('.mvp-time-display .duration');
    if (durEl && durEl.textContent) {
      const sec = parseTimeInput(durEl.textContent.replace(/[^0-9:]/g, ''), 0);
      if (sec > 2) return sec;
    }
    return 0;
  }

  function collectAllVideos(rootDoc) {
    const list = [];
    const visited = new Set();
    const walk = (root) => {
      if (!root || visited.has(root)) return;
      visited.add(root);
      try {
        root.querySelectorAll('video').forEach((v) => list.push(v));
        root.querySelectorAll('*').forEach((el) => {
          if (el.shadowRoot) walk(el.shadowRoot);
        });
        root.querySelectorAll('iframe').forEach((fr) => {
          try { if (fr.contentDocument) walk(fr.contentDocument); } catch {}
        });
      } catch {}
    };
    walk(rootDoc || document);
    return list;
  }

  function detectXjtuStreams(rootDoc) {
    const doc = rootDoc || document;
    const videos = collectAllVideos(doc);
    let encoder = null;
    let instructor = null;
    const others = [];

    for (const v of videos) {
      const id = String(v.id || '').toLowerCase();
      const cls = String(v.className || '').toLowerCase();
      if (id.startsWith('encoder') || cls.includes('encoder')) {
        if (!encoder || (v.videoWidth || 0) > (encoder.videoWidth || 0)) encoder = v;
      } else if (id.startsWith('instructor') || cls.includes('instructor')) {
        if (!instructor || (v.videoWidth || 0) > (instructor.videoWidth || 0)) instructor = v;
      } else {
        others.push(v);
      }
    }

    if (!encoder && videos.length >= 2) {
      const sub = doc.querySelector('.sub-video-player video, .mvp-child-video-player video');
      if (sub && sub !== instructor) encoder = sub;
    }

    let primary = encoder || instructor || null;
    if (!primary && others.length) {
      others.sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return ((b.videoWidth || rb.width) * (b.videoHeight || rb.height)) -
               ((a.videoWidth || ra.width) * (a.videoHeight || ra.height));
      });
      primary = others[0];
    }

    const displayDur = parseDisplayDuration(doc);
    const getDuration = (v) => (v && v.duration && isFinite(v.duration) && v.duration > 1 ? v.duration : displayDur);

    return {
      isXjtu: isXjtuRmsHost() || Boolean(encoder || instructor),
      encoder,
      instructor,
      primary,
      duration: getDuration(encoder) || getDuration(instructor) || getDuration(primary) || 0,
      encoderSrc: encoder ? (encoder.currentSrc || encoder.src || '') : '',
      instructorSrc: instructor ? (instructor.currentSrc || instructor.src || '') : '',
    };
  }

  function extractXjtuDomMeta(rootDoc) {
    const doc = rootDoc || document;
    const titleEl = doc.querySelector('span.text-lg.text-t4, .text-lg.font-medium.text-t4');
    const courseTitle = titleEl ? titleEl.textContent.trim() : (doc.title || '课程PPT').replace(/\s*[-|–]\s*资源管理平台.*$/, '').trim();

    const metaPs = Array.from(doc.querySelectorAll('section.text-t3 p.truncate, section.text-t3 .inline-flex p'))
      .map((el) => el.textContent.trim())
      .filter(Boolean);

    const teacher = metaPs[1] || '';
    const period = metaPs[2] || '';
    const dateTime = metaPs[3] || '';
    const dateOnly = (dateTime.match(/\d{4}[.\-/]\d{2}[.\-/]\d{2}/) || [''])[0];
    const classroom = metaPs[5] || '';

    const titleParts = [courseTitle];
    if (period) titleParts.push(period);
    if (dateOnly) titleParts.push(dateOnly);
    const suggestedTitle = titleParts.filter(Boolean).join('_').slice(0, 72) || '课程PPT';
    const metaLine = [teacher, period, dateTime, classroom].filter(Boolean).join(' · ');

    return { courseTitle, teacher, period, dateTime, dateOnly, classroom, suggestedTitle, metaLine };
  }

  /**
   * Normalizes XJTU RMS `/captures/:captureCode` JSON (`data.lesson_videos`) into stream URLs.
   * Prioritizes pure computer HDMI `ENCODER` (`2-*.mp4`) over classroom composite (`0-*.mp4`).
   */
  function extractLessonVideoUrls(capPayload) {
    const out = {
      encoderUrl: '',
      instructorUrl: '',
      encoderDownloadUrl: '',
      instructorDownloadUrl: '',
    };
    const capData = (capPayload && (capPayload.data || capPayload)) || {};
    const videos = capData.lesson_videos || capData.lessonVideos || capData.videos || capData.video_list || capData.streams || [];
    if (!Array.isArray(videos)) return out;

    const isTrack2 = (item, url) => /(?:^|\/)2-[^/]+\.mp4(?:$|\?)/i.test(String(item.file_key || item.fileKey || url || ''));
    const isTrack0 = (item, url) => /(?:^|\/)0-[^/]+\.mp4(?:$|\?)/i.test(String(item.file_key || item.fileKey || url || ''));

    let bestEncScore = -1;
    let bestInsScore = -1;

    for (const item of videos) {
      if (!item || typeof item !== 'object') continue;
      const label = String(item.label || item.type || item.role || '').toUpperCase();
      const playUrl = item.play_url || item.preview_url || item.previewUrl || item.url || '';
      const dlUrl = item.download_url || item.downloadUrl || playUrl;
      if (!playUrl && !dlUrl) continue;

      const isEncLabel = label.includes('ENCODER') || label.includes('COMPUTER') || label.includes('SCREEN') || label.includes('PPT');
      const isInsLabel = label.includes('INSTRUCTOR') || label.includes('TEACHER') || label.includes('CAMERA');
      const t2 = isTrack2(item, playUrl || dlUrl);
      const t0 = isTrack0(item, playUrl || dlUrl);

      if (isEncLabel || t2) {
        const score = (isEncLabel && t2) ? 4 : (t2 ? 3 : (isEncLabel && !t0 ? 2 : 1));
        if (score > bestEncScore) {
          bestEncScore = score;
          if (playUrl) out.encoderUrl = playUrl;
          if (dlUrl) out.encoderDownloadUrl = dlUrl;
        }
      }
      if (isInsLabel || (t0 && !isEncLabel)) {
        const score = isInsLabel ? 2 : 1;
        if (score > bestInsScore) {
          bestInsScore = score;
          if (playUrl) out.instructorUrl = playUrl;
          if (dlUrl) out.instructorDownloadUrl = dlUrl;
        }
      }
    }
    return out;
  }

  /**
   * Normalizes XJTU RMS `/schedules` JSON into clean lecture objects sorted by week & time.
   */
  function normalizeXjtuSchedules(payload, courseFallbackName) {
    const rawList = Array.isArray(payload) ? payload : (payload && Array.isArray(payload.data) ? payload.data : (payload && payload.data && Array.isArray(payload.data.items) ? payload.data.items : []));
    return rawList
      .filter((item) => item && !item.deleted)
      .map((item) => {
        const courseName = (item.course && item.course.name) || courseFallbackName || '课程';
        const teacher = Array.isArray(item.instructors) && item.instructors[0] ? (item.instructors[0].username || '') : '';
        const campus = item.classroom && item.classroom.building && item.classroom.building.campus ? item.classroom.building.campus.name : '';
        const room = item.classroom ? item.classroom.name : '';
        const classroom = [campus, room].filter(Boolean).join(' ');
        const week = Number(item.week) || 0;
        const slot = item.slot_nos ? `第${item.slot_nos}节` : '';
        const dateOnly = formatIsoDateOnly(item.start_time);
        const startLabel = formatIsoShort(item.start_time);
        const hasReplay = Boolean(item.capture_code) && (item.status === 'FINISHED' || Boolean(item.first_replay_created_at));
        const durationSec = (item.start_time && item.end_time)
          ? Math.max(0, Math.round((new Date(item.end_time).getTime() - new Date(item.start_time).getTime()) / 1000))
          : 0;
        const shortLabel = [week ? `第${week}周` : '', slot || dateOnly].filter(Boolean).join(' ');
        const titleParts = [courseName, slot || item.name || '', dateOnly].filter(Boolean);
        return {
          scheduleId: String(item.id || ''),
          courseId: String((item.course && item.course.id) || ''),
          courseName,
          name: item.name || `${courseName} ${slot}`.trim(),
          captureCode: item.capture_code ? String(item.capture_code) : '',
          status: String(item.status || ''),
          hasReplay,
          week,
          slot,
          teacher,
          classroom,
          startTime: item.start_time || '',
          startLabel,
          dateOnly,
          durationSec,
          shortLabel: shortLabel || item.name || `课时${item.id}`,
          suggestedTitle: titleParts.join('_').slice(0, 68) || '课程PPT',
          metaLine: [teacher, week ? `第${week}周` : '', slot, startLabel, classroom].filter(Boolean).join(' · '),
        };
      })
      .sort((a, b) => {
        if (a.week !== b.week) return a.week - b.week;
        return String(a.startTime).localeCompare(String(b.startTime));
      });
  }

  /**
   * Assigns permanent course-wide 1-based sequence numbers (01..N, or 001..N) to all recorded lectures
   * in chronological order so retrying or individually re-extracting any lecture ALWAYS restores its
   * exact original sequence prefix!
   */
  function assignCanonicalSequenceNumbers(schedules) {
    const list = Array.isArray(schedules) ? schedules : [];
    const recorded = list.filter((s) => s && s.hasReplay);
    const totalRecorded = recorded.length;
    const padWidth = totalRecorded >= 100 ? 3 : 2;
    const seqMap = {};
    let idx = 0;
    for (const s of list) {
      if (!s) continue;
      if (s.hasReplay) {
        idx++;
        const seqLabel = String(idx).padStart(padWidth, '0');
        s.seqNo = idx;
        s.seqLabel = seqLabel;
        if (s.scheduleId) {
          seqMap[s.scheduleId] = {
            seqNo: idx,
            seqLabel,
            total: totalRecorded,
            shortLabel: s.shortLabel || '',
            suggestedTitle: s.suggestedTitle || '',
          };
        }
      } else {
        s.seqNo = 0;
        s.seqLabel = '';
      }
    }
    return { schedules: list, totalRecorded, seqMap };
  }

  function formatNumberedExportName(seqLabel, title, format) {
    const rawNum = String(seqLabel || '').trim().replace(/^#/, '');
    const cleanNum = /^\d+$/.test(rawNum) ? (rawNum.length === 1 ? `0${rawNum}` : rawNum) : '';
    const safeTitle = String(title || '课程PPT').replace(/[<>:"/\\|?*]/g, '_').replace(/^\s+|\s+$/g, '').slice(0, 64) || '课程PPT';
    const hasPrefix = cleanNum && safeTitle.startsWith(`${cleanNum}_`);
    const base = cleanNum ? (hasPrefix ? safeTitle : `${cleanNum}_${safeTitle}`) : safeTitle;
    if (format === 'pdf') return `${base}.pdf`;
    if (format === 'handout') return `${base}_笔记讲义.pdf`;
    return `${base}.pptx`;
  }

  function saveCourseSeqCache(courseId, seqMap, total) {
    if (!courseId || !seqMap) return;
    const store = loadJsonStorage(COURSE_SEQ_KEY, {});
    store[String(courseId)] = { total: total || 0, byId: seqMap, updatedAt: Date.now() };
    saveJsonStorage(COURSE_SEQ_KEY, store);
  }

  function lookupCachedSeqInfo(courseId, scheduleId) {
    if (!scheduleId) return null;
    const store = loadJsonStorage(COURSE_SEQ_KEY, {});
    const sid = String(scheduleId);
    if (courseId && store[String(courseId)] && store[String(courseId)].byId && store[String(courseId)].byId[sid]) {
      return store[String(courseId)].byId[sid];
    }
    for (const cid of Object.keys(store)) {
      if (store[cid] && store[cid].byId && store[cid].byId[sid]) return store[cid].byId[sid];
    }
    return null;
  }

  function getCourseStatusMap(courseId) {
    if (!courseId) return {};
    const store = loadJsonStorage(BATCH_STATUS_KEY, {});
    return (store[String(courseId)] && typeof store[String(courseId)] === 'object') ? store[String(courseId)] : {};
  }

  function setScheduleRunStatus(courseId, scheduleId, info) {
    if (!courseId || !scheduleId) return;
    const store = loadJsonStorage(BATCH_STATUS_KEY, {});
    const cid = String(courseId);
    if (!store[cid] || typeof store[cid] !== 'object') store[cid] = {};
    store[cid][String(scheduleId)] = { ...info, updatedAt: Date.now() };
    saveJsonStorage(BATCH_STATUS_KEY, store);
  }

  async function fetchJsonSafe(url) {
    try {
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  async function fetchCourseDirectory(courseId) {
    if (!isXjtuRmsHost() || !courseId) return { courseName: '', schedules: [] };
    const firstSchedUrl = `/api/frontend/study-capture-courses/${encodeURIComponent(courseId)}/schedules?in_course_preview=false`;
    const [courseRes, firstSchedRes] = await Promise.all([
      fetchJsonSafe(`/api/frontend/study-capture-courses/${encodeURIComponent(courseId)}?in_course_preview=false`),
      fetchJsonSafe(firstSchedUrl),
    ]);
    const courseName = (courseRes && courseRes.data && courseRes.data.name) || '';
    const mergedMap = new Map();
    const collect = (payload) => {
      for (const s of normalizeXjtuSchedules(payload, courseName)) {
        if (s.scheduleId && !mergedMap.has(s.scheduleId)) mergedMap.set(s.scheduleId, s);
      }
    };
    collect(firstSchedRes);

    // Follow paginated `next` links (up to 20 pages) for large multi-month courses
    let nextUrl = firstSchedRes && (firstSchedRes.next || (firstSchedRes.data && firstSchedRes.data.next));
    let pages = 1;
    while (nextUrl && typeof nextUrl === 'string' && pages < 20) {
      pages++;
      const pageRes = await fetchJsonSafe(nextUrl);
      if (!pageRes) break;
      collect(pageRes);
      const cand = pageRes.next || (pageRes.data && pageRes.data.next);
      nextUrl = (cand && cand !== nextUrl) ? cand : null;
    }

    const schedules = Array.from(mergedMap.values()).sort((a, b) => {
      if (a.week !== b.week) return a.week - b.week;
      return String(a.startTime).localeCompare(String(b.startTime));
    });
    const numbered = assignCanonicalSequenceNumbers(schedules);
    saveCourseSeqCache(courseId, numbered.seqMap, numbered.totalRecorded);
    return {
      courseName: courseName || (numbered.schedules[0] && numbered.schedules[0].courseName) || '课程目录',
      schedules: numbered.schedules,
      seqMap: numbered.seqMap,
      totalRecorded: numbered.totalRecorded,
    };
  }

  async function fetchUserCoursesList() {
    if (!isXjtuRmsHost()) return [];
    const today = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const dateStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    const res = await fetchJsonSafe(
      `/api/frontend/user-courses?order_by=START_TIME_DESC&calendar_date=${encodeURIComponent(dateStr)}&page=1&page_size=50`
    );
    const items = (res && res.data && Array.isArray(res.data.items)) ? res.data.items : [];
    return items.map((c) => ({
      id: String(c.id || ''),
      name: c.name || '未命名课程',
      code: c.code || '',
      teacher: Array.isArray(c.instructors) && c.instructors[0] ? (c.instructors[0].username || '') : '',
    })).filter((c) => c.id);
  }

  async function fetchCaptureDetails(courseId, captureCode) {
    const out = {
      captureCode: String(captureCode || ''),
      encoderUrl: '',
      instructorUrl: '',
      encoderDownloadUrl: '',
      instructorDownloadUrl: '',
      captions: [],
      chapters: [],
    };
    if (!isXjtuRmsHost() || !courseId || !captureCode) return out;

    const [capRes, captionRes, chapterRes] = await Promise.all([
      fetchJsonSafe(`/api/frontend/study-capture-courses/${encodeURIComponent(courseId)}/captures/${encodeURIComponent(captureCode)}?in_course_preview=false`),
      fetchJsonSafe(`/video-editor/api/org/xjtu/media/${encodeURIComponent(captureCode)}/captions?page=1&page_size=500`),
      fetchJsonSafe(`/video-editor/api/org/xjtu/media/${encodeURIComponent(captureCode)}/chapters:batchGet`),
    ]);

    Object.assign(out, extractLessonVideoUrls(capRes));

    const Exporters = global.LectureExporters;
    if (Exporters && captionRes) {
      out.captions = Exporters.parsePlatformCaptions(captionRes);
    }
    const chList = chapterRes && (chapterRes.chapters || chapterRes.items || chapterRes.data || (Array.isArray(chapterRes) ? chapterRes : []));
    if (Array.isArray(chList)) {
      out.chapters = chList.map((c) => {
        let start = Number(c.start_time ?? c.startTime ?? c.start ?? 0);
        if (start > 43200) start /= 1000;
        return { start: Math.max(0, start), title: String(c.title || c.name || '').trim() };
      }).filter((c) => c.title);
    }
    return out;
  }

  async function fetchXjtuPlatformExtras(route) {
    if (!isXjtuRmsHost() || !route || !route.courseId || !route.scheduleId) {
      return { captureCode: '', encoderUrl: '', instructorUrl: '', encoderDownloadUrl: '', instructorDownloadUrl: '', captions: [], chapters: [] };
    }
    const sched = await fetchJsonSafe(
      `/api/frontend/study-capture-courses/${encodeURIComponent(route.courseId)}/schedules/${encodeURIComponent(route.scheduleId)}?in_course_preview=false`
    );
    const schedData = (sched && (sched.data || sched)) || {};
    const captureCode = schedData.capture_code || schedData.captureCode ||
      (schedData.capture && (schedData.capture.code || schedData.capture.capture_code)) || '';
    if (!captureCode) {
      return { captureCode: '', encoderUrl: '', instructorUrl: '', encoderDownloadUrl: '', instructorDownloadUrl: '', captions: [], chapters: [] };
    }
    return await fetchCaptureDetails(route.courseId, captureCode);
  }

  async function createStreamSeeker(streamUrl, fallbackVideo, opts) {
    const Engine = global.LectureSlideEngine;
    const maxWidth = (opts && opts.maxWidth) || 1920;
    const jpegQuality = (opts && opts.jpegQuality) || 0.90;
    const useOffscreen = Boolean(streamUrl) && !String(streamUrl).startsWith('blob:');

    let activeVideo = null;
    let ownsVideo = false;
    let savedState = null;

    async function buildOffscreenVideo() {
      const v = document.createElement('video');
      v.crossOrigin = 'anonymous';
      v.muted = true;
      v.playsInline = true;
      v.preload = 'metadata';
      // Keep tiny 2x2px transparent video INSIDE viewport so Chromium compositor ALWAYS fires requestVideoFrameCallback immediately (never throttled offscreen!)
      v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.001;pointer-events:none;z-index:-1;';
      if (document.documentElement) document.documentElement.appendChild(v);
      v.src = streamUrl;
      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => { cleanup(); reject(new Error('离屏解码器加载超时')); }, 10000);
          const onLoaded = () => { cleanup(); resolve(); };
          const onErr = () => { cleanup(); reject(new Error('离屏视频加载失败')); };
          const cleanup = () => {
            clearTimeout(timer);
            v.removeEventListener('loadedmetadata', onLoaded);
            v.removeEventListener('error', onErr);
          };
          v.addEventListener('loadedmetadata', onLoaded, { once: true });
          v.addEventListener('error', onErr, { once: true });
          v.load();
        });
        return v;
      } catch (err) {
        try { v.remove(); } catch {}
        throw err;
      }
    }

    if (useOffscreen) {
      try {
        activeVideo = await buildOffscreenVideo();
        ownsVideo = true;
      } catch {
        activeVideo = fallbackVideo;
        ownsVideo = false;
      }
    } else {
      activeVideo = fallbackVideo;
      ownsVideo = false;
    }

    if (!activeVideo) throw new Error('未能获取到可解码的视频流。');

    if (!ownsVideo) {
      savedState = { time: activeVideo.currentTime, muted: activeVideo.muted, paused: activeVideo.paused };
      activeVideo.pause();
      activeVideo.muted = true;
    }

    async function waitSeek(v, targetSec) {
      const dur = (v.duration && isFinite(v.duration)) ? v.duration : targetSec + 1;
      const safeMax = dur > 4 ? dur - 1.5 : Math.max(0, dur - 0.1);
      const clamped = Math.max(0, Math.min(safeMax, targetSec));
      if (Math.abs(v.currentTime - clamped) < 0.04 && v.readyState >= 2) return;
      await new Promise((resolve, reject) => {
        let settled = false;
        let seekedDone = false;
        let frameCommitted = false;
        let postSeekTimer = null;
        let rvfcId = null;

        const finish = (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (postSeekTimer) clearTimeout(postSeekTimer);
          if (rvfcId !== null && typeof v.cancelVideoFrameCallback === 'function') {
            try { v.cancelVideoFrameCallback(rvfcId); } catch {}
          }
          v.removeEventListener('seeked', onSeeked);
          v.removeEventListener('error', onErr);
          if (err) reject(err);
          else resolve();
        };

        const armRvfc = () => {
          if (settled || typeof v.requestVideoFrameCallback !== 'function') return;
          try {
            rvfcId = v.requestVideoFrameCallback((_now, meta) => {
              rvfcId = null;
              if (settled) return;
              const mt = meta && typeof meta.mediaTime === 'number' ? meta.mediaTime : v.currentTime;
              // Only accept the compositor frame once mediaTime matches target (eliminates stale GPU frames & out-of-order captures!)
              if (Math.abs(mt - clamped) <= 0.75 || (seekedDone && Math.abs(v.currentTime - clamped) <= 0.75)) {
                frameCommitted = true;
                if (seekedDone && v.readyState >= 2) finish();
              } else {
                armRvfc();
              }
            });
          } catch {}
        };
        armRvfc();

        const onSeeked = () => {
          seekedDone = true;
          if (frameCommitted && v.readyState >= 2) {
            finish();
            return;
          }
          // Re-arm rVFC after seeked in case an earlier callback fired with the old frame
          if (rvfcId === null) armRvfc();
          const waitReady = () => {
            if (settled) return;
            requestAnimationFrame(() => {
              if (!settled) requestAnimationFrame(() => finish());
            });
          };
          if (v.readyState >= 2) {
            postSeekTimer = setTimeout(waitReady, typeof v.requestVideoFrameCallback === 'function' ? 120 : 24);
          } else {
            v.addEventListener('canplay', () => {
              if (frameCommitted) finish();
              else postSeekTimer = setTimeout(waitReady, 120);
            }, { once: true });
            postSeekTimer = setTimeout(waitReady, 220);
          }
        };
        const onErr = () => finish(new Error('视频解码出错'));
        const timer = setTimeout(() => finish(), 1900);
        v.addEventListener('seeked', onSeeked, { once: true });
        v.addEventListener('error', onErr, { once: true });
        v.currentTime = clamped;
      });
    }

    const tinyScratch = document.createElement('canvas');
    const hdScratchBag = {
      fullCanvas: document.createElement('canvas'),
      deskCanvas: document.createElement('canvas'),
      sampleCanvas: document.createElement('canvas'),
    };

    async function ensureSeekReady(sec) {
      try {
        if (ownsVideo && activeVideo.error) activeVideo = await buildOffscreenVideo();
        await waitSeek(activeVideo, sec);
      } catch {
        if (ownsVideo) {
          try {
            activeVideo.pause();
            activeVideo.removeAttribute('src');
            activeVideo.remove();
            activeVideo = await buildOffscreenVideo();
            await waitSeek(activeVideo, sec);
          } catch {
            if (!fallbackVideo) throw new Error('离屏跳帧解码失败');
            ownsVideo = false;
            activeVideo = fallbackVideo;
            savedState = { time: activeVideo.currentTime, muted: activeVideo.muted, paused: activeVideo.paused };
            activeVideo.pause();
            activeVideo.muted = true;
            await waitSeek(activeVideo, sec);
          }
        } else {
          throw new Error('视频跳帧失败');
        }
      }
    }

    async function sampleGrayAt(sec) {
      await ensureSeekReady(sec);
      return Engine.sampleVideoGray(activeVideo, tinyScratch);
    }

    async function captureHdAt(sec, overrideQuality) {
      await ensureSeekReady(sec);
      const cap = Engine.captureVideoRegion(activeVideo, null, maxWidth, overrideQuality || jpegQuality, hdScratchBag);
      return {
        width: cap.width,
        height: cap.height,
        gray: cap.gray,
        rgbSig: cap.rgbSig,
        hiResSig: cap.hiResSig,
        edgeCount: cap.edgeCount,
        desktopCheck: cap.desktopCheck,
        jpgDataUrl: cap.jpgDataUrl,
        toPngDataUrl: cap.toPngDataUrl,
        toJpgDataUrl: cap.toJpgDataUrl,
      };
    }

    function dispose() {
      try {
        tinyScratch.width = 0; tinyScratch.height = 0;
        hdScratchBag.fullCanvas.width = 0; hdScratchBag.fullCanvas.height = 0;
        hdScratchBag.deskCanvas.width = 0; hdScratchBag.deskCanvas.height = 0;
        hdScratchBag.sampleCanvas.width = 0; hdScratchBag.sampleCanvas.height = 0;
      } catch {}
      if (ownsVideo && activeVideo) {
        try {
          activeVideo.pause();
          activeVideo.removeAttribute('src');
          activeVideo.load();
          activeVideo.remove();
        } catch {}
      } else if (savedState && activeVideo) {
        try {
          activeVideo.currentTime = savedState.time;
          activeVideo.muted = savedState.muted;
          if (!savedState.paused) activeVideo.play().catch(() => {});
        } catch {}
      }
    }

    return {
      sampleGrayAt,
      captureHdAt,
      seekAndCapture: captureHdAt,
      dispose,
      modeLabel: ownsVideo ? '离屏并发解码' : '页面播放器解码',
      duration: (activeVideo.duration && isFinite(activeVideo.duration)) ? activeVideo.duration : 0,
    };
  }

  function triggerBlob(blob, filename) {
    const a = document.createElement('a');
    const u = URL.createObjectURL(blob);
    a.href = u;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 15000);
  }

  function compactSlideToBlob(slide, Exporters, dropHeavySigs) {
    if (!slide) return slide;
    if (!slide.jpgBlob && slide.jpgDataUrl && Exporters && typeof Exporters.dataUrlToBlob === 'function') {
      try {
        slide.jpgBlob = Exporters.dataUrlToBlob(slide.jpgDataUrl, 'image/jpeg');
        slide.jpgSize = slide.jpgBlob.size;
        slide.jpgDataUrl = '';
      } catch {}
    } else if (slide.jpgBlob && !slide.jpgSize) {
      slide.jpgSize = slide.jpgBlob.size;
    }
    if (dropHeavySigs) {
      slide.rgbSig = null;
      slide.hiResSig = null;
    }
    return slide;
  }

  function slideImgUrl(slide, urlPool) {
    if (!slide) return '';
    if (slide.jpgDataUrl) return slide.jpgDataUrl;
    if (slide.pngDataUrl) return slide.pngDataUrl;
    if (slide.jpgBlob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const u = URL.createObjectURL(slide.jpgBlob);
      if (urlPool) urlPool.push(u);
      return u;
    }
    return '';
  }

  function revokeUrlPool(urlPool) {
    if (!urlPool || !urlPool.length) return;
    for (let i = 0; i < urlPool.length; i++) {
      try { URL.revokeObjectURL(urlPool[i]); } catch {}
    }
    urlPool.length = 0;
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      if (!blob) return resolve('');
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('读取图片 Blob 失败'));
      reader.readAsDataURL(blob);
    });
  }

  function recompressSlideToBlob(slide, quality, maxWidth) {
    return new Promise((resolve) => {
      const tempUrls = [];
      const src = slideImgUrl(slide, tempUrls);
      if (!src || typeof Image === 'undefined') {
        revokeUrlPool(tempUrls);
        return resolve(slide);
      }
      const img = new Image();
      img.onload = () => {
        const w = maxWidth && img.width > maxWidth ? maxWidth : img.width;
        const h = Math.max(16, Math.round(img.height * (w / Math.max(1, img.width))));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);
        revokeUrlPool(tempUrls);
        const q = Math.max(0.50, Math.min(0.96, quality || 0.84));
        if (typeof c.toBlob === 'function') {
          c.toBlob((blob) => {
            c.width = 0; c.height = 0;
            if (blob) {
              resolve({ ...slide, width: w, height: h, jpgBlob: blob, jpgSize: blob.size, jpgDataUrl: '', pngDataUrl: '' });
            } else {
              resolve(slide);
            }
          }, 'image/jpeg', q);
        } else {
          const dataUrl = c.toDataURL('image/jpeg', q);
          c.width = 0; c.height = 0;
          resolve({ ...slide, width: w, height: h, jpgDataUrl: dataUrl, jpgBlob: null, jpgSize: Math.round(dataUrl.length * 0.74), pngDataUrl: '' });
        }
      };
      img.onerror = () => {
        revokeUrlPool(tempUrls);
        resolve(slide);
      };
      img.src = src;
    });
  }

  function sleepMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function formatSizeMb(bytes) {
    if (!bytes || bytes < 1024) return `${bytes || 0} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function loadJsonStorage(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key) || 'null') || fallback; } catch { return fallback; }
  }

  function saveJsonStorage(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  }

  function openLightbox(slides, startIdx) {
    const old = document.getElementById('l2p-lightbox');
    if (old) old.remove();
    let idx = Math.max(0, Math.min(slides.length - 1, startIdx));

    const box = document.createElement('div');
    box.id = 'l2p-lightbox';
    box.style.cssText = [
      'position:fixed', 'inset:0', 'z-index:2147483647',
      'background:rgba(2,6,23,0.94)', 'display:flex', 'flex-direction:column',
      'align-items:center', 'justify-content:center', 'padding:20px',
      'font-family:-apple-system,Segoe UI,PingFang SC,Microsoft YaHei,sans-serif',
    ].join(';');

    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;width:100%;max-width:1180px;margin-bottom:10px;color:#e2e8f0;font-size:13px;">
        <span id="l2p-lb-title"></span>
        <div style="display:flex;gap:8px;">
          <button id="l2p-lb-prev" style="padding:6px 12px;border:1px solid #475569;border-radius:8px;background:#1e293b;color:#fff;cursor:pointer;">← 上一页</button>
          <button id="l2p-lb-next" style="padding:6px 12px;border:1px solid #475569;border-radius:8px;background:#1e293b;color:#fff;cursor:pointer;">下一页 →</button>
          <button id="l2p-lb-close" style="padding:6px 12px;border:none;border-radius:8px;background:#ef4444;color:#fff;cursor:pointer;">关闭 (Esc)</button>
        </div>
      </div>
      <img id="l2p-lb-img" style="max-width:96vw;max-height:82vh;object-fit:contain;border-radius:10px;border:1px solid #334155;box-shadow:0 20px 60px rgba(0,0,0,0.6);" />
    `;
    document.documentElement.appendChild(box);

    const imgEl = box.querySelector('#l2p-lb-img');
    const titleEl = box.querySelector('#l2p-lb-title');
    const lbUrls = [];

    function show() {
      revokeUrlPool(lbUrls);
      const s = slides[idx];
      imgEl.src = slideImgUrl(s, lbUrls);
      titleEl.textContent = `第 ${idx + 1} / ${slides.length} 页 · ${s.timeRange || s.timestamp}${s.aiTitle ? ' · ' + s.aiTitle : ''}`;
    }
    const onKey = (e) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowLeft' && idx > 0) { idx--; show(); }
      else if (e.key === 'ArrowRight' && idx < slides.length - 1) { idx++; show(); }
    };
    function close() { revokeUrlPool(lbUrls); document.removeEventListener('keydown', onKey); box.remove(); }
    box.querySelector('#l2p-lb-prev').onclick = () => { if (idx > 0) { idx--; show(); } };
    box.querySelector('#l2p-lb-next').onclick = () => { if (idx < slides.length - 1) { idx++; show(); } };
    box.querySelector('#l2p-lb-close').onclick = close;
    box.onclick = (e) => { if (e.target === box) close(); };
    document.addEventListener('keydown', onKey);
    show();
  }

  /**
   * Pure-PPT Single-Lecture & Multi-Lecture Review & Export Studio (zero AI clutter).
   */
  function openBatchReviewModal(lectures, batchMeta) {
    const Exporters = global.LectureExporters;
    const Engine = global.LectureSlideEngine;
    const old = document.getElementById('l2p-review-overlay');
    if (old) old.remove();

    const validLectures = (lectures || []).filter((l) => l && Array.isArray(l.slides) && l.slides.length);
    if (!validLectures.length) return alert('当前没有可导出的课件页面。');

    let activeLecIdx = 0;
    const activeSeekers = new Map();
    const gridUrlPool = [];
    const isMulti = validLectures.length > 1;
    const courseTitle = (batchMeta && batchMeta.courseTitle) || validLectures[0].courseName || validLectures[0].title || '课程PPT';

    const overlay = document.createElement('div');
    overlay.id = 'l2p-review-overlay';
    overlay.style.cssText = [
      'position:fixed', 'inset:0', 'z-index:2147483647',
      'background:rgba(2,6,23,0.94)', 'backdrop-filter:blur(10px)',
      'color:#f8fafc', 'font-family:-apple-system,Segoe UI,PingFang SC,Microsoft YaHei,sans-serif',
      'overflow-y:auto', 'padding:22px 20px 64px',
    ].join(';');

    overlay.innerHTML = `
      <div style="max-width:1240px;margin:0 auto;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:12px;margin-bottom:14px;">
          <div>
            <h2 style="margin:0;font-size:20px;color:#f8fafc;">xjtu-syxt-ppt 助手 · 课件预览与导出工作台</h2>
            <div id="l2p-modal-meta" style="font-size:13px;color:#7dd3fc;margin-top:4px;"></div>
            <div id="l2p-modal-submeta" style="font-size:12px;color:#94a3b8;margin-top:3px;"></div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
            <select id="l2p-pdf-layout" title="选择 PDF 导出样式" style="padding:8px 10px;border:1px solid #334155;border-radius:9px;background:#0f172a;color:#e2e8f0;font-size:12px;cursor:pointer;">
              <option value="single" selected>PDF：单页原画 + 书签</option>
              <option value="handout">PDF：A4 双页笔记讲义</option>
            </select>
            ${isMulti ? `
              <button data-exp="batch-zip" style="padding:9px 14px;border:none;border-radius:9px;background:linear-gradient(135deg,#059669,#10b981);color:#fff;font-weight:700;cursor:pointer;">打包全部 ${validLectures.length} 节 (ZIP)</button>
              <button data-exp="batch-pptx" style="padding:9px 14px;border:none;border-radius:9px;background:#0ea5e9;color:#fff;font-weight:700;cursor:pointer;">合并总 PPTX</button>
              <button data-exp="batch-pdf" style="padding:9px 14px;border:1px solid #334155;border-radius:9px;background:#1e293b;color:#fff;font-weight:600;cursor:pointer;">合并总 PDF</button>
            ` : ''}
            <button data-exp="pptx" style="padding:9px 14px;border:${isMulti ? '1px solid #334155' : 'none'};border-radius:9px;background:${isMulti ? '#1e293b' : '#0ea5e9'};color:#fff;font-weight:700;cursor:pointer;">${isMulti ? '本节 PPTX' : '导出 PPTX'}</button>
            <button data-exp="pdf" style="padding:9px 14px;border:1px solid #334155;border-radius:9px;background:#1e293b;color:#fff;font-weight:600;cursor:pointer;">${isMulti ? '本节 PDF' : '导出 PDF'}</button>
            ${!isMulti ? '<button data-exp="zip" style="padding:9px 14px;border:none;border-radius:9px;background:linear-gradient(135deg,#059669,#10b981);color:#fff;font-weight:700;cursor:pointer;">打包 PPT + 图片 (ZIP)</button>' : ''}
            <button id="l2p-close-modal" style="padding:9px 12px;border:1px solid #475569;border-radius:9px;background:#0f172a;color:#cbd5e1;cursor:pointer;">✕ 关闭</button>
          </div>
        </div>

        ${isMulti ? '<div id="l2p-lec-tabs" style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px;"></div>' : ''}

        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;background:#111827;border:1px solid #334155;border-radius:12px;padding:12px 14px;margin-bottom:12px;align-items:center;">
          <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;flex:1;min-width:260px;">
            <input id="l2p-title-inp" type="text" placeholder="本节导出文件名" style="flex:1;min-width:170px;background:#0b1120;color:#f8fafc;border:1px solid #334155;border-radius:8px;padding:7px 10px;font-size:13px;" />
            <button id="l2p-sel-all" style="padding:7px 10px;border:1px solid #334155;border-radius:8px;background:#1e293b;color:#e2e8f0;font-size:12px;cursor:pointer;">全选</button>
            <button id="l2p-sel-inv" style="padding:7px 10px;border:1px solid #334155;border-radius:8px;background:#1e293b;color:#e2e8f0;font-size:12px;cursor:pointer;">反选</button>
            <button id="l2p-compare-btn" title="左右并排放大对比疑似残留的重复页与半页动画，支持一键保留终版与撤销" style="padding:7px 11px;border:1px solid #10b981;border-radius:8px;background:rgba(16,185,129,0.18);color:#6ee7b7;font-size:12px;font-weight:700;cursor:pointer;">对比清理相似页</button>
            <button id="l2p-ignore-btn" title="在课件画面上框选一个忽略区域（屏蔽角标、时钟、悬浮工具栏或画中画）" style="padding:7px 10px;border:1px solid #475569;border-radius:8px;background:#1e293b;color:#cbd5e1;font-size:12px;cursor:pointer;">框选忽略区</button>
            ${canUseLocalExtensionOcr() ? '<button id="l2p-ocr-dedup-btn" title="对当前课时全部已选页面运行本地离线 OCR 文字比对，自动合并残余半页动画与重复页" style="padding:7px 11px;border:1px solid #0284c7;border-radius:8px;background:rgba(2,132,199,0.2);color:#7dd3fc;font-size:12px;font-weight:700;cursor:pointer;">本地 OCR 全页去重</button>' : ''}
            <div style="display:inline-flex;align-items:center;gap:4px;background:#0b1120;border:1px solid #334155;border-radius:8px;padding:3px 5px;">
              <input id="l2p-add-ts" type="text" placeholder="补截时间 如 15:30" style="width:112px;background:transparent;color:#f8fafc;border:none;outline:none;padding:3px 5px;font-size:12px;" />
              <button id="l2p-add-ts-btn" style="padding:4px 9px;border:none;border-radius:6px;background:#0284c7;color:#fff;font-size:11px;font-weight:700;cursor:pointer;">+ 补截该页</button>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <span style="font-size:12px;color:#94a3b8;">导出画质/体积：</span>
            <input id="l2p-qual-slider" type="range" min="60" max="100" step="5" value="88" style="width:105px;accent-color:#0ea5e9;" />
            <span id="l2p-qual-label" style="font-size:12px;color:#38bdf8;font-weight:700;min-width:128px;">88% · 高清紧凑</span>
          </div>
        </div>

        <div id="l2p-suggest-bar" style="display:none;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;background:rgba(16,185,129,0.12);border:1px solid rgba(52,211,153,0.35);border-radius:10px;padding:8px 12px;margin-bottom:10px;font-size:12px;color:#a7f3d0;">
          <span id="l2p-suggest-info"></span>
          <div style="display:flex;gap:6px;align-items:center;">
            <button id="l2p-suggest-open" style="padding:4px 10px;border:none;border-radius:7px;background:#059669;color:#fff;font-size:11px;font-weight:700;cursor:pointer;">逐对并排对比</button>
            <button id="l2p-suggest-keep-after" style="padding:4px 10px;border:1px solid rgba(52,211,153,0.5);border-radius:7px;background:rgba(15,23,42,0.7);color:#a7f3d0;font-size:11px;cursor:pointer;">一键全部保留后页（终版）</button>
          </div>
        </div>

        <div id="l2p-filter-bar" style="display:none;align-items:center;justify-content:space-between;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.35);border-radius:10px;padding:8px 12px;margin-bottom:12px;font-size:12px;color:#fde68a;">
          <span id="l2p-filter-info"></span>
          <button id="l2p-filter-toggle" style="padding:4px 10px;border:1px solid rgba(251,191,36,0.5);border-radius:7px;background:rgba(15,23,42,0.7);color:#fde68a;font-size:11px;cursor:pointer;">显示已过滤画面（可勾选恢复）</button>
        </div>

        <div id="l2p-slide-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:14px;"></div>
      </div>`;

    document.documentElement.appendChild(overlay);

    const titleInp = overlay.querySelector('#l2p-title-inp');
    const grid = overlay.querySelector('#l2p-slide-grid');
    const metaEl = overlay.querySelector('#l2p-modal-meta');
    const subMetaEl = overlay.querySelector('#l2p-modal-submeta');
    const lecTabsEl = overlay.querySelector('#l2p-lec-tabs');
    const qualSlider = overlay.querySelector('#l2p-qual-slider');
    const qualLabel = overlay.querySelector('#l2p-qual-label');
    const addTsInp = overlay.querySelector('#l2p-add-ts');
    const addTsBtn = overlay.querySelector('#l2p-add-ts-btn');
    const pdfLayoutSel = overlay.querySelector('#l2p-pdf-layout');
    const compareBtn = overlay.querySelector('#l2p-compare-btn');
    const ignoreBtn = overlay.querySelector('#l2p-ignore-btn');
    const ocrDedupBtn = overlay.querySelector('#l2p-ocr-dedup-btn');
    const suggestBar = overlay.querySelector('#l2p-suggest-bar');
    const suggestInfo = overlay.querySelector('#l2p-suggest-info');
    const suggestOpenBtn = overlay.querySelector('#l2p-suggest-open');
    const suggestKeepAfterBtn = overlay.querySelector('#l2p-suggest-keep-after');
    const filterBar = overlay.querySelector('#l2p-filter-bar');
    const filterInfo = overlay.querySelector('#l2p-filter-info');
    const filterToggle = overlay.querySelector('#l2p-filter-toggle');
    let showFilteredDesktop = false;
    let activeIgnoreRect = loadJsonStorage(IGNORE_RECT_KEY, null);
    let currentSuggestions = { similarPairs: [], denseBursts: [], lowChangeIndices: [] };

    function updateIgnoreBtnState() {
      if (!ignoreBtn) return;
      if (activeIgnoreRect && activeIgnoreRect.w > 0.01 && activeIgnoreRect.h > 0.01) {
        ignoreBtn.textContent = '忽略区已设 ✓';
        ignoreBtn.style.borderColor = '#f59e0b';
        ignoreBtn.style.color = '#fde68a';
      } else {
        ignoreBtn.textContent = '框选忽略区';
        ignoreBtn.style.borderColor = '#475569';
        ignoreBtn.style.color = '#cbd5e1';
      }
    }
    updateIgnoreBtnState();

    filterToggle.onclick = () => {
      showFilteredDesktop = !showFilteredDesktop;
      filterToggle.textContent = showFilteredDesktop ? '隐藏已过滤桌面画面' : '显示已过滤画面（可勾选恢复）';
      render();
    };

    const currentLec = () => validLectures[activeLecIdx];

    async function ensureLectureSeeker(lec) {
      if (lec.recaptureHelper) return lec.recaptureHelper;
      if (activeSeekers.has(lec)) return activeSeekers.get(lec);
      if (!lec.streamUrl) return null;
      const seeker = await createStreamSeeker(lec.streamUrl, null, { maxWidth: 1920, jpegQuality: 0.92 });
      const helper = { recaptureAt: (sec) => seeker.seekAndCapture(sec, 0.92), dispose: () => seeker.dispose() };
      activeSeekers.set(lec, helper);
      return helper;
    }

    function estimateBytes(slides) {
      const q = Number(qualSlider.value) || 88;
      const factor = q >= 98 ? 1.15 : (q / 88) * (q / 88);
      let sum = 0;
      for (const s of slides) {
        if (s.selected === false) continue;
        const base = s.jpgSize || (s.jpgBlob ? s.jpgBlob.size : ((s.jpgDataUrl || s.pngDataUrl || '').length * 0.74));
        sum += base * factor;
      }
      return Math.round(sum + 48000);
    }

    function updateQualLabel() {
      const q = Number(qualSlider.value) || 88;
      const tag = q >= 95 ? '超清原画' : (q >= 80 ? '高清紧凑' : '轻量小体积');
      const allSlides = isMulti ? validLectures.flatMap((l) => l.slides) : currentLec().slides;
      qualLabel.textContent = `${q}% · ${tag}（约 ${formatSizeMb(estimateBytes(allSlides))}）`;
    }
    qualSlider.oninput = updateQualLabel;
    titleInp.oninput = () => { currentLec().title = titleInp.value; };

    function renderLectureTabs() {
      if (!lecTabsEl) return;
      lecTabsEl.innerHTML = '';
      validLectures.forEach((lec, i) => {
        const activeCount = lec.slides.filter((s) => s.selected !== false).length;
        const btn = document.createElement('button');
        const active = i === activeLecIdx;
        btn.style.cssText = [
          'padding:7px 12px', 'border-radius:9px', 'font-size:12px', 'font-weight:600', 'cursor:pointer',
          active ? 'background:#0ea5e9;color:#fff;border:1px solid #38bdf8;' : 'background:#111827;color:#cbd5e1;border:1px solid #334155;',
        ].join(';');
        btn.textContent = `${i + 1}. ${lec.shortLabel || lec.title}（${activeCount} 页）`;
        btn.onclick = () => { activeLecIdx = i; render(); };
        lecTabsEl.appendChild(btn);
      });
    }

    function render() {
      const lec = currentLec();
      const slides = lec.slides;
      const active = slides.filter((s) => s.selected !== false).length;
      const filteredList = slides.filter((s) => s.autoFiltered);
      const totalAll = validLectures.reduce((acc, l) => acc + l.slides.filter((s) => s.selected !== false).length, 0);
      const badges = [];
      if (lec.streamLabel) badges.push(lec.streamLabel);
      if (lec.mergedAnimationCount > 0) badges.push(`合并动画 ${lec.mergedAnimationCount} 步`);
      if (lec.ocrCheckedCount > 0) badges.push(`本地 OCR 核验 ${lec.ocrCheckedCount} 页`);
      if (lec.duplicateCount > 0) badges.push(`去重 ${lec.duplicateCount} 页`);
      if (filteredList.length > 0) badges.push(`过滤非PPT ${filteredList.length} 页`);

      metaEl.textContent = isMulti
        ? `共 ${validLectures.length} 节课时（合计有效 PPT ${totalAll} 页） · 当前查看：${lec.shortLabel || lec.title}（已选 ${active} 页）`
        : `有效 PPT ${active} 页（耗时 ${lec.elapsedSec || 0}s）${badges.length ? ' · ' + badges.join(' · ') : ''}`;
      subMetaEl.textContent = lec.metaLine || (isMulti && badges.length ? badges.join(' · ') : '');

      if (filteredList.length > 0) {
        filterBar.style.display = 'flex';
        filterInfo.textContent = `已自动识别并过滤 ${filteredList.length} 页课前桌面 / 非 PPT 画面（默认不参与导出，如需找回可展开勾选）。`;
      } else {
        filterBar.style.display = 'none';
      }

      // Compute smart cleanup suggestions (similar/partial pairs, 15s dense bursts, near-blank frames)
      currentSuggestions = (Engine && typeof Engine.findReviewSuggestions === 'function')
        ? Engine.findReviewSuggestions(slides, { ignoreRect: activeIgnoreRect })
        : { similarPairs: [], denseBursts: [], lowChangeIndices: [] };
      const pairCnt = currentSuggestions.similarPairs.length;
      const burstCnt = currentSuggestions.denseBursts.length;
      const lowCnt = currentSuggestions.lowChangeIndices.length;
      if (compareBtn) {
        compareBtn.textContent = pairCnt > 0 ? `对比清理相似页 (${pairCnt} 对)` : '对比清理相似页';
      }
      if (pairCnt > 0 || burstCnt > 0 || lowCnt > 0) {
        const parts = [];
        if (pairCnt > 0) parts.push(`${pairCnt} 对疑似相似/半页动画`);
        if (burstCnt > 0) parts.push(`${burstCnt} 段 15 秒高频连拍`);
        if (lowCnt > 0) parts.push(`${lowCnt} 页纯色/空白过渡`);
        suggestInfo.textContent = `整理建议：检测到 ${parts.join('、')}，可并排对比确认或一键保留终版。`;
        suggestBar.style.display = 'flex';
        suggestOpenBtn.style.display = pairCnt > 0 ? 'inline-block' : 'none';
        suggestKeepAfterBtn.style.display = pairCnt > 0 ? 'inline-block' : 'none';
      } else {
        suggestBar.style.display = 'none';
      }

      titleInp.value = lec.title || '课程PPT';
      renderLectureTabs();
      updateQualLabel();

      revokeUrlPool(gridUrlPool);
      grid.innerHTML = '';
      let visibleNum = 0;
      slides.forEach((s, idx) => {
        if (s.autoFiltered && !showFilteredDesktop && s.selected === false) return;
        visibleNum++;
        const card = document.createElement('div');
        card.style.cssText = `background:#111827;border:1px solid ${s.autoFiltered ? '#f59e0b' : '#334155'};border-radius:12px;overflow:hidden;opacity:${s.selected === false ? '0.45' : '1'};display:flex;flex-direction:column;`;
        const canRecapture = Boolean(lec.recaptureHelper || lec.streamUrl);
        const imgSrc = slideImgUrl(s, gridUrlPool);
        card.innerHTML = `
          <div style="position:relative;background:#020617;cursor:zoom-in;" class="img-wrap" title="点击高清放大预览">
            <img src="${imgSrc}" loading="lazy" decoding="async" style="width:100%;aspect-ratio:16/9;object-fit:contain;display:block;" />
            ${s.autoFiltered ? `<span style="position:absolute;top:6px;left:8px;font-size:10px;background:rgba(217,119,6,0.9);color:#fff;padding:2px 7px;border-radius:6px;font-weight:700;">已过滤：${escapeHtml(s.autoFiltered)}</span>` : ''}
            ${s.mergedSteps > 1 ? `<span style="position:absolute;top:6px;right:8px;font-size:10px;background:rgba(16,185,129,0.85);color:#fff;padding:2px 6px;border-radius:6px;">终版(合${s.mergedSteps}步)</span>` : ''}
            <span style="position:absolute;bottom:6px;right:8px;font-size:11px;background:rgba(2,6,23,0.75);color:#e2e8f0;padding:2px 6px;border-radius:6px;">放大</span>
          </div>
          <div style="padding:9px 10px;display:flex;justify-content:space-between;align-items:center;font-size:12px;gap:6px;">
            <label style="cursor:pointer;display:flex;align-items:center;gap:5px;font-weight:600;"><input type="checkbox" class="c" ${s.selected !== false ? 'checked' : ''} /> 第 ${visibleNum} 页</label>
            <div style="display:flex;align-items:center;gap:4px;">
              ${canRecapture ? '<button class="nudge-m" title="往前 3 秒重新截取本页" style="padding:2px 6px;border:1px solid #334155;border-radius:6px;background:#1e293b;color:#cbd5e1;font-size:11px;cursor:pointer;">◀ -3s</button>' : ''}
              <button class="jump-ts" title="跳转播放器到此页时间" style="font-size:11px;color:#7dd3fc;background:rgba(14,165,233,0.16);border:none;padding:2px 8px;border-radius:999px;cursor:pointer;">${s.timestamp}</button>
              ${canRecapture ? '<button class="nudge-p" title="往后 3 秒重新截取本页" style="padding:2px 6px;border:1px solid #334155;border-radius:6px;background:#1e293b;color:#cbd5e1;font-size:11px;cursor:pointer;">+3s ▶</button>' : ''}
            </div>
          </div>`;

        const imgEl = card.querySelector('img');
        const chk = card.querySelector('.c');
        const jumpBtn = card.querySelector('.jump-ts');

        card.querySelector('.img-wrap').onclick = () => openLightbox(slides.filter((x) => x.selected !== false || showFilteredDesktop), visibleNum - 1);
        chk.onchange = () => { s.selected = chk.checked; render(); };

        jumpBtn.onclick = () => {
          const streams = detectXjtuStreams();
          const target = streams.encoder || streams.instructor || streams.primary;
          if (target && !isMulti) target.currentTime = s.captureSec || s.startSec || 0;
        };

        const nudge = async (deltaSec, btn) => {
          btn.disabled = true;
          const prevTxt = btn.textContent;
          btn.textContent = '...';
          try {
            const helper = await ensureLectureSeeker(lec);
            if (helper) {
              const safeMax = (lec.duration || 3600) > 4 ? (lec.duration || 3600) - 1.5 : 3600;
              const nextT = Math.max(0, Math.min(safeMax, (s.captureSec ?? s.startSec ?? 0) + deltaSec));
              const cap = await helper.recaptureAt(nextT);
              if (cap) {
                s.captureSec = nextT;
                s.timestamp = Exporters.formatTimestamp(nextT);
                s.width = cap.width;
                s.height = cap.height;
                s.jpgDataUrl = cap.jpgDataUrl || (cap.toJpgDataUrl ? cap.toJpgDataUrl() : '');
                s.jpgBlob = null;
                s.pngDataUrl = '';
                compactSlideToBlob(s, Exporters, false);
                imgEl.src = slideImgUrl(s, gridUrlPool);
                jumpBtn.textContent = `${s.timestamp} (已微调)`;
              }
            }
          } catch {}
          btn.disabled = false;
          btn.textContent = prevTxt;
        };
        const mBtn = card.querySelector('.nudge-m');
        const pBtn = card.querySelector('.nudge-p');
        if (mBtn) mBtn.onclick = () => nudge(-3, mBtn);
        if (pBtn) pBtn.onclick = () => nudge(3, pBtn);

        grid.appendChild(card);
      });
    }

    overlay.querySelector('#l2p-sel-all').onclick = () => { currentLec().slides.forEach((s) => { s.selected = true; }); render(); };
    overlay.querySelector('#l2p-sel-inv').onclick = () => { currentLec().slides.forEach((s) => { s.selected = s.selected === false; }); render(); };

    // Side-by-side "对比清理相似页" modal (with keyboard shortcuts & Undo)
    function openSideBySideCleaner() {
      const lec = currentLec();
      const sug = Engine.findReviewSuggestions(lec.slides, { ignoreRect: activeIgnoreRect });
      const queue = sug.similarPairs.slice();
      if (!queue.length) {
        return alert('当前课时未检测到疑似残留的相似页或动画半页。');
      }
      let cursor = 0;
      const undoStack = [];

      const dlg = document.createElement('div');
      dlg.id = 'l2p-compare-modal';
      dlg.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(2,6,23,0.92);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:18px;font-family:-apple-system,Segoe UI,PingFang SC,Microsoft YaHei,sans-serif;color:#f8fafc;';
      dlg.innerHTML = `
        <div style="width:min(1120px,96vw);background:#0f172a;border:1px solid #334155;border-radius:16px;padding:18px 20px;box-shadow:0 24px 70px rgba(0,0,0,0.65);">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
            <div>
              <strong id="l2p-cmp-title" style="font-size:16px;color:#f8fafc;"></strong>
              <div id="l2p-cmp-reason" style="font-size:12px;color:#6ee7b7;margin-top:3px;"></div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;">
              <button id="l2p-cmp-undo" disabled style="padding:6px 11px;border:1px solid #475569;border-radius:8px;background:#1e293b;color:#cbd5e1;font-size:12px;cursor:pointer;">↶ 撤销 (Z)</button>
              <button id="l2p-cmp-all-after" style="padding:6px 11px;border:1px solid #10b981;border-radius:8px;background:rgba(16,185,129,0.2);color:#6ee7b7;font-size:12px;font-weight:700;cursor:pointer;">剩余全部留后页</button>
              <button id="l2p-cmp-close" style="padding:6px 11px;border:1px solid #475569;border-radius:8px;background:#0b1120;color:#cbd5e1;font-size:12px;cursor:pointer;">✕ 完成 (Esc)</button>
            </div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:14px;">
            <div style="background:#020617;border:1px solid #334155;border-radius:12px;overflow:hidden;">
              <div id="l2p-cmp-cap-a" style="padding:7px 12px;background:#111827;font-size:12px;color:#cbd5e1;display:flex;justify-content:space-between;"></div>
              <img id="l2p-cmp-img-a" style="width:100%;aspect-ratio:16/9;object-fit:contain;display:block;" />
            </div>
            <div style="background:#020617;border:1px solid #10b981;border-radius:12px;overflow:hidden;">
              <div id="l2p-cmp-cap-b" style="padding:7px 12px;background:#111827;font-size:12px;color:#6ee7b7;display:flex;justify-content:space-between;"></div>
              <img id="l2p-cmp-img-b" style="width:100%;aspect-ratio:16/9;object-fit:contain;display:block;" />
            </div>
          </div>
          <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;">
            <button id="l2p-cmp-keep-a" style="padding:9px 18px;border:1px solid #334155;border-radius:9px;background:#1e293b;color:#f8fafc;font-size:13px;font-weight:600;cursor:pointer;">保留前页 (1)</button>
            <button id="l2p-cmp-keep-b" style="padding:9px 20px;border:none;border-radius:9px;background:linear-gradient(135deg,#059669,#10b981);color:#fff;font-size:13px;font-weight:700;cursor:pointer;">保留后页 · 终版 (2 / Enter)</button>
            <button id="l2p-cmp-keep-both" style="padding:9px 18px;border:1px solid #334155;border-radius:9px;background:#0b1120;color:#cbd5e1;font-size:13px;cursor:pointer;">两页都保留 (Space)</button>
          </div>
        </div>
      `;
      document.documentElement.appendChild(dlg);

      const titleEl = dlg.querySelector('#l2p-cmp-title');
      const reasonEl = dlg.querySelector('#l2p-cmp-reason');
      const capA = dlg.querySelector('#l2p-cmp-cap-a');
      const capB = dlg.querySelector('#l2p-cmp-cap-b');
      const imgA = dlg.querySelector('#l2p-cmp-img-a');
      const imgB = dlg.querySelector('#l2p-cmp-img-b');
      const undoBtn = dlg.querySelector('#l2p-cmp-undo');

      const cmpUrls = [];
      const closeDlg = () => {
        revokeUrlPool(cmpUrls);
        document.removeEventListener('keydown', onKey);
        dlg.remove();
        render();
      };

      const skipInactive = () => {
        while (cursor < queue.length) {
          const p = queue[cursor];
          if (lec.slides[p.idxA] && lec.slides[p.idxB] && lec.slides[p.idxA].selected !== false && lec.slides[p.idxB].selected !== false) {
            break;
          }
          cursor++;
        }
      };

      const paint = () => {
        revokeUrlPool(cmpUrls);
        skipInactive();
        undoBtn.disabled = undoStack.length === 0;
        if (cursor >= queue.length) {
          closeDlg();
          return;
        }
        const pair = queue[cursor];
        const a = lec.slides[pair.idxA];
        const b = lec.slides[pair.idxB];
        titleEl.textContent = `对比清理相似页（第 ${cursor + 1} / ${queue.length} 对）`;
        reasonEl.textContent = `判定依据：${pair.reason}${pair.recommended === 'keep-before' ? ' · 推荐保留前页' : ' · 推荐保留后页（终版）'}`;
        capA.innerHTML = `<span>前页 · 原第 ${pair.idxA + 1} 页</span><span>${escapeHtml(a.timestamp || '')}</span>`;
        capB.innerHTML = `<span>后页 · 原第 ${pair.idxB + 1} 页</span><span>${escapeHtml(b.timestamp || '')}</span>`;
        imgA.src = slideImgUrl(a, cmpUrls);
        imgB.src = slideImgUrl(b, cmpUrls);
      };

      const act = (choice) => {
        if (cursor >= queue.length) return;
        const pair = queue[cursor];
        const a = lec.slides[pair.idxA];
        const b = lec.slides[pair.idxB];
        undoStack.push({ cursor, idxA: pair.idxA, idxB: pair.idxB, prevA: a.selected, prevB: b.selected });
        if (choice === 'a') b.selected = false;
        else if (choice === 'b') a.selected = false;
        cursor++;
        paint();
      };

      const undo = () => {
        if (!undoStack.length) return;
        const last = undoStack.pop();
        if (lec.slides[last.idxA]) lec.slides[last.idxA].selected = last.prevA;
        if (lec.slides[last.idxB]) lec.slides[last.idxB].selected = last.prevB;
        cursor = last.cursor;
        paint();
      };

      dlg.querySelector('#l2p-cmp-keep-a').onclick = () => act('a');
      dlg.querySelector('#l2p-cmp-keep-b').onclick = () => act('b');
      dlg.querySelector('#l2p-cmp-keep-both').onclick = () => act('both');
      undoBtn.onclick = undo;
      dlg.querySelector('#l2p-cmp-all-after').onclick = () => {
        while (cursor < queue.length) {
          skipInactive();
          if (cursor >= queue.length) break;
          const pair = queue[cursor];
          if (lec.slides[pair.idxA]) lec.slides[pair.idxA].selected = false;
          cursor++;
        }
        closeDlg();
      };
      dlg.querySelector('#l2p-cmp-close').onclick = closeDlg;

      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); closeDlg(); }
        else if (e.key === '1') { e.preventDefault(); act('a'); }
        else if (e.key === '2' || e.key === 'Enter') { e.preventDefault(); act('b'); }
        else if (e.key === ' ') { e.preventDefault(); act('both'); }
        else if (e.key === 'z' || e.key === 'Z') { e.preventDefault(); undo(); }
      };
      document.addEventListener('keydown', onKey);
      paint();
    }

    if (compareBtn) compareBtn.onclick = openSideBySideCleaner;
    if (suggestOpenBtn) suggestOpenBtn.onclick = openSideBySideCleaner;
    if (suggestKeepAfterBtn) {
      suggestKeepAfterBtn.onclick = () => {
        const lec = currentLec();
        let removed = 0;
        for (const pair of currentSuggestions.similarPairs) {
          const dropIdx = pair.recommended === 'keep-before' ? pair.idxB : pair.idxA;
          if (lec.slides[dropIdx] && lec.slides[dropIdx].selected !== false) {
            lec.slides[dropIdx].selected = false;
            removed++;
          }
        }
        render();
        if (removed > 0) metaEl.textContent = `已按整理建议自动取消勾选 ${removed} 页重复/半页动画（可随时重新勾选恢复）。`;
      };
    }

    // Interactive "框选忽略区" modal (shields corner toolbars, PIP webcams, or clocks during comparison)
    if (ignoreBtn) {
      ignoreBtn.onclick = () => {
        const lec = currentLec();
        const sampleSlide = lec.slides.find((s) => s.selected !== false && (s.jpgBlob || s.jpgDataUrl)) || lec.slides[0];
        const igUrls = [];
        const sampleSrc = slideImgUrl(sampleSlide, igUrls);
        if (!sampleSrc) return alert('当前没有可用于框选的参考画面。');

        let draftRect = activeIgnoreRect ? { ...activeIgnoreRect } : null;
        const dlg = document.createElement('div');
        dlg.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(2,6,23,0.92);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:18px;font-family:-apple-system,Segoe UI,PingFang SC,Microsoft YaHei,sans-serif;color:#f8fafc;';
        dlg.innerHTML = `
          <div style="width:min(880px,95vw);background:#0f172a;border:1px solid #334155;border-radius:16px;padding:16px 18px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
              <div>
                <strong style="font-size:15px;">框选忽略区域（屏蔽角标 / 悬浮工具栏 / 摄像头画中画）</strong>
                <div style="font-size:12px;color:#94a3b8;margin-top:2px;">在下方参考图上按住鼠标左键拖拽框选，保存后将自动记住并在去重比对时忽略该区域。</div>
              </div>
              <button id="l2p-ig-close" style="padding:5px 10px;border:1px solid #475569;border-radius:7px;background:#1e293b;color:#cbd5e1;cursor:pointer;">✕</button>
            </div>
            <div id="l2p-ig-stage" style="position:relative;user-select:none;cursor:crosshair;background:#020617;border:1px solid #334155;border-radius:10px;overflow:hidden;">
              <img src="${sampleSrc}" draggable="false" style="width:100%;display:block;pointer-events:none;" />
              <div id="l2p-ig-box" style="display:none;position:absolute;border:2px dashed #f59e0b;background:rgba(245,158,11,0.22);pointer-events:none;"></div>
            </div>
            <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
              <button id="l2p-ig-clear" style="padding:7px 12px;border:1px solid #475569;border-radius:8px;background:#1e293b;color:#cbd5e1;font-size:12px;cursor:pointer;">清除忽略区</button>
              <button id="l2p-ig-save" style="padding:7px 14px;border:none;border-radius:8px;background:#0ea5e9;color:#fff;font-size:12px;font-weight:700;cursor:pointer;">保存并重新分析相似页</button>
            </div>
          </div>
        `;
        document.documentElement.appendChild(dlg);
        const stage = dlg.querySelector('#l2p-ig-stage');
        const box = dlg.querySelector('#l2p-ig-box');

        const paintBox = () => {
          if (!draftRect || draftRect.w < 0.01 || draftRect.h < 0.01) {
            box.style.display = 'none';
            return;
          }
          box.style.display = 'block';
          box.style.left = `${(draftRect.x * 100).toFixed(2)}%`;
          box.style.top = `${(draftRect.y * 100).toFixed(2)}%`;
          box.style.width = `${(draftRect.w * 100).toFixed(2)}%`;
          box.style.height = `${(draftRect.h * 100).toFixed(2)}%`;
        };
        paintBox();

        let dragging = false, sx = 0, sy = 0;
        stage.onmousedown = (e) => {
          const r = stage.getBoundingClientRect();
          sx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
          sy = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
          dragging = true;
          draftRect = { x: sx, y: sy, w: 0, h: 0 };
          paintBox();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        function onMove(e) {
          if (!dragging) return;
          const r = stage.getBoundingClientRect();
          const cx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
          const cy = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
          draftRect = { x: Math.min(sx, cx), y: Math.min(sy, cy), w: Math.abs(cx - sx), h: Math.abs(cy - sy) };
          paintBox();
        }
        function onUp() { dragging = false; }
        const cleanup = () => {
          revokeUrlPool(igUrls);
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          dlg.remove();
        };
        dlg.querySelector('#l2p-ig-close').onclick = cleanup;
        dlg.querySelector('#l2p-ig-clear').onclick = () => {
          activeIgnoreRect = null;
          saveJsonStorage(IGNORE_RECT_KEY, null);
          updateIgnoreBtnState();
          cleanup();
          render();
        };
        dlg.querySelector('#l2p-ig-save').onclick = () => {
          activeIgnoreRect = (draftRect && draftRect.w > 0.01 && draftRect.h > 0.01) ? draftRect : null;
          saveJsonStorage(IGNORE_RECT_KEY, activeIgnoreRect);
          updateIgnoreBtnState();
          cleanup();
          render();
        };
      };
    }

    if (ocrDedupBtn) {
      ocrDedupBtn.onclick = async () => {
        const lec = currentLec();
        const activeSlides = lec.slides.filter((s) => s.selected !== false && !s.autoFiltered && (s.jpgBlob || s.jpgDataUrl));
        if (activeSlides.length < 2) return alert('当前已选页面不足 2 页，无需去重。');
        const origText = ocrDedupBtn.textContent;
        ocrDedupBtn.disabled = true;
        try {
          const items = [];
          for (let idx = 0; idx < activeSlides.length; idx++) {
            const s = activeSlides[idx];
            const dataUrl = s.jpgDataUrl || await blobToDataUrl(s.jpgBlob);
            items.push({ key: String(s.id || idx), slide: s, dataUrl });
          }
          ocrDedupBtn.textContent = `OCR 识别中 0/${items.length}...`;
          const ocrMap = await runLocalOcrBatch(items, (done, total) => {
            ocrDedupBtn.textContent = `OCR 识别中 ${done}/${total}...`;
          });
          for (const item of items) {
            item.slide._ocrKey = item.key;
            if (ocrMap[item.key]) item.slide.ocrData = ocrMap[item.key];
          }
          const beforeCnt = lec.slides.filter((s) => s.selected !== false && !s.autoFiltered).length;
          const cons = Engine.consolidateSlidesWithOcr(lec.slides, ocrMap, { mergeAnimations: true, globalDedup: true });
          for (const s of cons.slides) {
            if (s && '_ocrKey' in s) delete s._ocrKey;
          }
          lec.slides = cons.slides;
          lec.slides.forEach((s, i) => { s.id = i + 1; });
          lec.mergedAnimationCount = (lec.mergedAnimationCount || 0) + (cons.ocrMergedCount || 0);
          lec.duplicateCount = (lec.duplicateCount || 0) + (cons.ocrDuplicateCount || 0);
          lec.ocrCheckedCount = Math.max(lec.ocrCheckedCount || 0, items.length);
          const afterCnt = lec.slides.filter((s) => s.selected !== false && !s.autoFiltered).length;
          render();
          const removed = Math.max(0, beforeCnt - afterCnt);
          ocrDedupBtn.textContent = removed > 0 ? `✓ 已合并 ${removed} 页重复/半页` : '✓ 核验完成（无残留重复）';
          setTimeout(() => { ocrDedupBtn.textContent = origText; }, 3500);
        } catch (err) {
          alert(`本地 OCR 去重失败：${err && err.message || err}`);
          ocrDedupBtn.textContent = origText;
        } finally {
          ocrDedupBtn.disabled = false;
        }
      };
    }

    // Manual timestamp capture: lets user insert any specific moment in chronological order
    addTsBtn.onclick = async () => {
      const lec = currentLec();
      const targetSec = parseTimeInput(addTsInp.value, -1);
      if (targetSec < 0) return alert('请输入有效时间点（例如 12:35 或 01:02:10）。');
      addTsBtn.disabled = true;
      addTsBtn.textContent = '截取中...';
      try {
        const helper = await ensureLectureSeeker(lec);
        if (!helper) throw new Error('当前课时不支持补截');
        const safeMax = (lec.duration || 3600) > 4 ? (lec.duration || 3600) - 1.5 : 3600;
        const clamped = Math.max(0, Math.min(safeMax, targetSec));
        const cap = await helper.recaptureAt(clamped);
        if (!cap) throw new Error('未能解码该时间点画面');
        const ts = Exporters.formatTimestamp(clamped);
        const newSlide = compactSlideToBlob({
          id: lec.slides.length + 1,
          fileName: `slide_manual_${ts.replace(/:/g, '-')}.jpg`,
          pngDataUrl: '',
          jpgDataUrl: cap.jpgDataUrl || (cap.toJpgDataUrl ? cap.toJpgDataUrl() : ''),
          width: cap.width,
          height: cap.height,
          startSec: clamped,
          endSec: clamped + 1,
          captureSec: clamped,
          timestamp: ts,
          timeRange: ts,
          selected: true,
          autoFiltered: '',
        }, Exporters, false);
        lec.slides.push(newSlide);
        lec.slides.sort((a, b) => (a.captureSec || a.startSec || 0) - (b.captureSec || b.startSec || 0));
        addTsInp.value = '';
        render();
      } catch (err) {
        alert(`补截失败：${err.message || err}`);
      } finally {
        addTsBtn.disabled = false;
        addTsBtn.textContent = '+ 补截该页';
      }
    };

    async function recompressSlides(slides) {
      const qPct = Number(qualSlider.value) || 88;
      const active = slides.filter((s) => s.selected !== false);
      // Skip re-encoding when user kept default quality (zero extra RAM/CPU!)
      if (qPct >= 82 && qPct <= 92) return active;
      const quality = Math.max(0.55, Math.min(0.96, qPct / 100));
      const maxW = qPct <= 70 ? 1280 : (qPct <= 80 ? 1600 : 1920);
      const out = [];
      for (let i = 0; i < active.length; i++) {
        out.push(await recompressSlideToBlob(active[i], quality, maxW));
      }
      return out;
    }

    overlay.querySelectorAll('[data-exp]').forEach((btn) => {
      btn.onclick = async () => {
        const fmt = btn.dataset.exp;
        const origText = btn.textContent;
        btn.disabled = true;
        btn.textContent = '生成中...';
        try {
          const lec = currentLec();
          const safeCourse = courseTitle.replace(/[<>:"/\\|?*]/g, '_').slice(0, 56) || '课程合集';
          const safeLec = (lec.title || 'lecture').replace(/[<>:"/\\|?*]/g, '_').slice(0, 64) || 'lecture';
          let blob = null;
          let filename = '';

          const pdfLayout = pdfLayoutSel ? pdfLayoutSel.value : 'single';
          const pdfSuffix = pdfLayout === 'handout' ? '_笔记讲义' : '';

          if (fmt === 'batch-zip') {
            const preparedJobs = [];
            for (const item of validLectures) {
              preparedJobs.push({ ...item, slides: await recompressSlides(item.slides) });
            }
            blob = await Exporters.buildMultiLecturePackZipBlob(courseTitle, preparedJobs, { preferJpeg: true, pdfLayout });
            filename = `${safeCourse}_合集_共${preparedJobs.length}节.zip`;
          } else if (fmt === 'batch-pptx' || fmt === 'batch-pdf') {
            const merged = [];
            const pdfSections = [];
            for (const item of validLectures) {
              const comp = await recompressSlides(item.slides);
              if (comp.length) pdfSections.push({ title: item.shortLabel || item.title, startIndex: merged.length });
              comp.forEach((s) => merged.push({ ...s, aiTitle: s.aiTitle ? `[${item.shortLabel || item.title}] ${s.aiTitle}` : `[${item.shortLabel || item.title}]` }));
            }
            const mTitle = `${safeCourse}_合集_共${validLectures.length}节`;
            if (fmt === 'batch-pptx') {
              blob = await Exporters.buildPptxBlob(merged, mTitle, { preferJpeg: true });
              filename = `${mTitle}.pptx`;
            } else {
              blob = Exporters.buildPdfBlob(merged, { layout: pdfLayout, showTimestamp: true, sections: pdfSections });
              filename = `${mTitle}${pdfSuffix}.pdf`;
            }
          } else {
            const exportSlides = await recompressSlides(lec.slides);
            const job = { title: lec.title || safeLec, metaLine: lec.metaLine || '', slides: exportSlides, overallSummary: lec.overallSummary || '' };
            if (fmt === 'pptx') {
              blob = await Exporters.buildPptxBlob(exportSlides, job.title, { preferJpeg: true });
              filename = `${safeLec}.pptx`;
            } else if (fmt === 'pdf') {
              blob = Exporters.buildPdfBlob(exportSlides, { layout: pdfLayout, showTimestamp: true });
              filename = `${safeLec}${pdfSuffix}.pdf`;
            } else if (fmt === 'html') {
              blob = new Blob([Exporters.buildHtmlHandout(job)], { type: 'text/html;charset=utf-8' });
              filename = `${safeLec}_讲义.html`;
            } else if (fmt === 'md') {
              blob = new Blob([Exporters.buildMarkdownHandout(job)], { type: 'text/markdown;charset=utf-8' });
              filename = `${safeLec}_讲义.md`;
            } else if (fmt === 'zip') {
              blob = await Exporters.buildStudyPackZipBlob(job, { preferJpeg: true, pdfLayout });
              filename = `${safeLec}_学习包.zip`;
            }
          }

          if (blob) {
            triggerBlob(blob, filename);
            metaEl.textContent = `已导出 ${filename}（${formatSizeMb(blob.size)}）`;
          }
        } catch (err) {
          alert(`导出失败：${err.message || err}`);
        } finally {
          btn.disabled = false;
          btn.textContent = origText;
        }
      };
    });

    overlay.querySelector('#l2p-close-modal').onclick = () => {
      revokeUrlPool(gridUrlPool);
      activeSeekers.forEach((h) => { try { h.dispose(); } catch {} });
      validLectures.forEach((l) => { if (l.recaptureHelper && l.recaptureHelper.dispose) { try { l.recaptureHelper.dispose(); } catch {} } });
      overlay.remove();
    };
    render();
  }

  function openReviewModal(slides, meta, recaptureHelper) {
    openBatchReviewModal([{
      title: (meta && meta.suggestedTitle) || '课程PPT',
      shortLabel: (meta && meta.suggestedTitle) || '当前课时',
      metaLine: (meta && meta.metaLine) || '',
      duration: (meta && meta.duration) || 3600,
      elapsedSec: (meta && meta.elapsedSec) || 0,
      streamLabel: (meta && meta.streamLabel) || '',
      duplicateCount: (meta && meta.duplicateCount) || 0,
      skippedBlankCount: (meta && meta.skippedBlankCount) || 0,
      autoCaptionsCount: (meta && meta.autoCaptionsCount) || 0,
      slides,
      overallSummary: '',
      recaptureHelper,
    }], { courseTitle: (meta && meta.suggestedTitle) || '课程PPT' });
  }

  /**
   * Core single-lecture extraction helper (used by both Single mode and Batch Queue).
   */
  async function extractSingleStreamSlides({
    streamUrl,
    fallbackVideo,
    knownDuration,
    title,
    shortLabel,
    metaLine,
    courseName,
    streamChoice,
    stepSec,
    concurrency,
    maxAdaptiveStepSec,
    startSecInput,
    endSecInput,
    mergeAnimations,
    globalDedup,
    skipBlankFrames,
    filterDesktop,
    enableLocalOcr,
    maxWidth = 1920,
    jpegQuality = 0.90,
    compactBatch = false,
    captions,
    chapters,
    keepSeeker,
    shouldStop,
    onSlidePreview,
    onProgress,
  }) {
    const Exporters = global.LectureExporters;
    const Engine = global.LectureSlideEngine;
    const classroomMode = streamChoice === 'instructor';
    const t0 = performance.now();
    const canParallel = Boolean(streamUrl) && !String(streamUrl).startsWith('blob:') && typeof Engine.extractSlidesParallelFast === 'function';

    let res = null;
    let totalDuration = (knownDuration && knownDuration > 5)
      ? knownDuration
      : ((fallbackVideo && isFinite(fallbackVideo.duration) && fallbackVideo.duration > 1) ? fallbackVideo.duration : 0);
    let recaptureHelper = null;

    if (canParallel) {
      let firstWorker = null;
      let usedFirst = false;
      if (!totalDuration) {
        firstWorker = await createStreamSeeker(streamUrl, fallbackVideo, { maxWidth, jpegQuality });
        totalDuration = firstWorker.duration || 3600;
      }
      const startSec = Math.max(0, Math.min(totalDuration - 2, parseTimeInput(startSecInput, 0)));
      const endSec = Math.max(startSec + 1, Math.min(totalDuration, parseTimeInput(endSecInput, totalDuration)));

      res = await Engine.extractSlidesParallelFast({
        duration: totalDuration,
        startSec,
        endSec,
        concurrency: concurrency || 8,
        createWorker: async () => {
          if (firstWorker && !usedFirst) { usedFirst = true; return firstWorker; }
          return await createStreamSeeker(streamUrl, null, { maxWidth, jpegQuality });
        },
        classroomMode,
        threshold: classroomMode ? 0.14 : 0.032,
        coarseStepSec: stepSec || 8,
        maxAdaptiveStepSec: maxAdaptiveStepSec || Math.min(14, Math.round((stepSec || 8) * 1.5)),
        mergeAnimations: Boolean(mergeAnimations) && !classroomMode,
        globalDedup: Boolean(globalDedup),
        skipBlankFrames: Boolean(skipBlankFrames),
        filterDesktop: filterDesktop !== false,
        ignoreRect: loadJsonStorage(IGNORE_RECT_KEY, null),
        ocrRecognizeBatch: (enableLocalOcr !== false && !classroomMode && canUseLocalExtensionOcr())
          ? (items, onItemDone) => runLocalOcrBatch(items, onItemDone, shouldStop)
          : null,
        shouldStop,
        onSlide: (count, merged, slide) => {
          if (onSlidePreview && slide && slide.jpgDataUrl) onSlidePreview(slide.jpgDataUrl, count);
        },
        onProgress: (pct, count, seeks, workers, phase, totalUnique) => {
          if (onProgress) onProgress(pct, count, seeks, `${workers}路帧同步并发`, Math.max(0.1, (performance.now() - t0) / 1000), endSec - startSec, phase, totalUnique);
        },
      });
    } else {
      const seeker = await createStreamSeeker(streamUrl, fallbackVideo, { maxWidth: 1920, jpegQuality: 0.90 });
      try {
        totalDuration = seeker.duration || totalDuration || 3600;
        const startSec = Math.max(0, Math.min(totalDuration - 1, parseTimeInput(startSecInput, 0)));
        const endSec = Math.max(startSec + 1, Math.min(totalDuration, parseTimeInput(endSecInput, totalDuration)));

        res = await Engine.extractSlidesBinaryJump({
          duration: totalDuration,
          startSec,
          endSec,
          seekAndCapture: (sec) => seeker.seekAndCapture(sec),
          classroomMode,
          threshold: classroomMode ? 0.14 : 0.042,
          coarseStepSec: stepSec || 12,
          mergeAnimations: Boolean(mergeAnimations) && !classroomMode,
          globalDedup: Boolean(globalDedup),
          skipBlankFrames: Boolean(skipBlankFrames),
          preferJpegOnly: true,
          shouldStop,
          onSlide: (count, merged, slide) => {
            if (onSlidePreview && slide && slide.jpgDataUrl) onSlidePreview(slide.jpgDataUrl, count);
          },
          onProgress: (pct, count, seeks) => {
            if (onProgress) onProgress(pct, count, seeks, seeker.modeLabel, Math.max(0.1, (performance.now() - t0) / 1000), endSec - startSec);
          },
        });
        if (keepSeeker) {
          recaptureHelper = { recaptureAt: (sec) => seeker.seekAndCapture(sec, 0.92), dispose: () => seeker.dispose() };
        } else {
          seeker.dispose();
        }
      } catch (err) {
        seeker.dispose();
        throw err;
      }
    }

    const slides = res.slides.map((raw, idx) => {
      const id = idx + 1;
      const ts = Exporters.formatTimestamp(raw.captureSec);
      const slideObj = {
        id,
        fileName: `slide_${String(id).padStart(3, '0')}_${ts.replace(/:/g, '-')}.jpg`,
        pngDataUrl: '',
        jpgDataUrl: raw.jpgDataUrl,
        jpgBlob: null,
        jpgSize: 0,
        gray: raw.gray || null,
        rgbSig: compactBatch ? null : (raw.rgbSig || null),
        edgeCount: raw.edgeCount || 0,
        width: raw.width,
        height: raw.height,
        startSec: raw.startSec,
        endSec: raw.endSec,
        captureSec: raw.captureSec,
        mergedSteps: raw.mergedSteps || 1,
        autoFiltered: raw.autoFiltered || '',
        timestamp: ts,
        timeRange: `${Exporters.formatTimestamp(raw.startSec)} - ${Exporters.formatTimestamp(raw.endSec)}`,
        ocrText: '',
        transcript: '',
        aiTitle: '',
        aiSummary: '',
        selected: raw.selected !== false,
      };
      // Convert base64 string -> native disk-spillable Blob immediately to keep V8 heap tiny!
      return compactSlideToBlob(slideObj, Exporters, compactBatch);
    });

    let autoCaptionsCount = 0;
    if (captions && captions.length) {
      Exporters.alignTranscriptToSlides(slides, captions);
      autoCaptionsCount = captions.length;
    }
    if (chapters && chapters.length) {
      for (const ch of chapters) {
        const targetSlide = slides.find((s) => s.selected !== false && ch.start >= s.startSec && ch.start < s.endSec);
        if (targetSlide && !targetSlide.aiTitle) targetSlide.aiTitle = ch.title;
      }
    }

    return {
      title,
      shortLabel: shortLabel || title,
      courseName: courseName || '',
      metaLine: metaLine || '',
      streamUrl,
      duration: totalDuration,
      elapsedSec: Math.round(((performance.now() - t0) / 1000) * 10) / 10,
      streamLabel: streamChoice === 'encoder' ? '电脑路原画(无水印)' : (streamChoice === 'instructor' ? '老师路实拍' : '课程视频'),
      mergedAnimationCount: res.mergedAnimationCount || 0,
      duplicateCount: res.duplicateCount || 0,
      ocrCheckedCount: res.ocrCheckedCount || 0,
      skippedBlankCount: res.skippedBlankCount || 0,
      filteredDesktopCount: res.filteredDesktopCount || 0,
      autoCaptionsCount,
      slides,
      overallSummary: '',
      recaptureHelper,
    };
  }

  /**
   * Persistent, Draggable, Collapsible Dock Mini-Window on rms-v5.xjtu.edu.cn.
   * Remains active across Vue SPA route transitions and supports both:
   *   - Batch Multi-Lecture Extraction (from Course Directory or Course List)
   *   - Single-Lecture Instant Extraction (on Playback page)
   */
  let dockController = null;

  function ensurePersistentDock(initialOptions) {
    if (dockController && document.getElementById('l2p-dock-window')) {
      if (initialOptions && initialOptions.expand) dockController.setMinimized(false);
      if (initialOptions && initialOptions.tab) dockController.switchTab(initialOptions.tab);
      return dockController;
    }

    const savedState = loadJsonStorage(DOCK_STATE_KEY, { minimized: false, right: 20, top: 76 });
    const state = {
      minimized: Boolean(initialOptions && typeof initialOptions.minimized === 'boolean' ? initialOptions.minimized : savedState.minimized),
      activeTab: 'batch',
      courseId: '',
      courseName: '',
      courses: [],
      schedules: [],
      selectedIds: new Set(),
      failedIds: new Set(),
      lastSingleFailed: false,
      running: false,
      stopRequested: false,
      lastResults: [],
      lastCourseTitle: '',
      statusText: '就绪',
      miniPillText: 'xjtu-syxt-ppt 助手 · 就绪',
    };

    const dock = document.createElement('div');
    dock.id = 'l2p-dock-window';
    dock.style.cssText = [
      'position:fixed',
      `top:${Math.max(12, Math.min(window.innerHeight - 80, Number(savedState.top) || 76))}px`,
      `right:${Math.max(12, Math.min(window.innerWidth - 180, Number(savedState.right) || 20))}px`,
      'z-index:2147483645',
      'font-family:-apple-system,Segoe UI,PingFang SC,Microsoft YaHei,sans-serif',
      'color:#f8fafc',
      'user-select:none',
    ].join(';');

    dock.innerHTML = `
      <div id="l2p-dock-pill" style="display:none;align-items:center;gap:8px;background:rgba(15,23,42,0.95);border:1px solid rgba(14,165,233,0.8);border-radius:999px;padding:8px 14px;box-shadow:0 10px 28px rgba(0,0,0,0.45);backdrop-filter:blur(10px);cursor:pointer;">
        <span style="width:8px;height:8px;border-radius:50%;background:#10b981;display:inline-block;flex-shrink:0;" id="l2p-pill-dot"></span>
        <span id="l2p-pill-text" style="font-size:12px;font-weight:700;color:#e0f2fe;max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">xjtu-syxt-ppt 助手 · 展开</span>
        <span style="font-size:11px;color:#38bdf8;font-weight:700;">展开</span>
      </div>

      <div id="l2p-dock-panel" style="width:368px;max-height:calc(100vh - 96px);display:flex;flex-direction:column;background:rgba(15,23,42,0.97);border:1px solid rgba(56,189,248,0.65);border-radius:16px;box-shadow:0 20px 52px rgba(0,0,0,0.58);backdrop-filter:blur(12px);overflow:hidden;">
        <div id="l2p-dock-header" style="display:flex;justify-content:space-between;align-items:center;padding:11px 14px;background:rgba(30,41,59,0.92);border-bottom:1px solid rgba(148,163,184,0.18);cursor:move;">
          <div style="display:flex;align-items:center;gap:8px;min-width:0;">
            <span style="width:8px;height:8px;border-radius:50%;background:#10b981;flex-shrink:0;" id="l2p-hdr-dot"></span>
            <strong style="font-size:13px;color:#f8fafc;white-space:nowrap;">xjtu-syxt-ppt 助手</strong>
            <span id="l2p-hdr-badge" style="font-size:11px;color:#7dd3fc;background:rgba(14,165,233,0.16);padding:2px 7px;border-radius:999px;white-space:nowrap;">XJTU 常驻工作窗</span>
          </div>
          <div style="display:flex;align-items:center;gap:4px;">
            <button id="l2p-btn-refresh" title="刷新当前页课程/视频状态" style="background:none;border:none;color:#94a3b8;font-size:13px;cursor:pointer;padding:2px 6px;border-radius:6px;">↻</button>
            <button id="l2p-btn-min" title="折叠为迷你悬浮条" style="background:none;border:none;color:#cbd5e1;font-size:15px;cursor:pointer;padding:0 6px;border-radius:6px;font-weight:700;">—</button>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:8px 12px 0;background:rgba(15,23,42,0.6);">
          <button id="l2p-tab-batch" style="padding:7px 8px;border-radius:9px;border:1px solid #334155;font-size:12px;font-weight:700;cursor:pointer;">目录批量提取</button>
          <button id="l2p-tab-single" style="padding:7px 8px;border-radius:9px;border:1px solid #334155;font-size:12px;font-weight:700;cursor:pointer;">当前课时提取</button>
        </div>

        <div style="padding:10px 14px 14px;overflow-y:auto;display:flex;flex-direction:column;gap:9px;user-select:text;">
          <!-- Pane A: Directory Multi-Lecture Batch -->
          <div id="l2p-pane-batch" style="display:flex;flex-direction:column;gap:8px;">
            <div id="l2p-batch-course-bar" style="font-size:12px;color:#7dd3fc;line-height:1.45;">正在读取课程目录...</div>
            <div id="l2p-course-picker-wrap" style="display:none;">
              <select id="l2p-course-picker" style="width:100%;padding:7px 9px;border-radius:8px;background:#0b1120;color:#f8fafc;border:1px solid #334155;font-size:12px;"></select>
            </div>
            <div id="l2p-batch-tools" style="display:none;justify-content:space-between;align-items:center;gap:6px;">
              <span id="l2p-batch-count" style="font-size:11px;color:#94a3b8;">已选 0 节</span>
              <div style="display:flex;gap:4px;">
                <button id="l2p-chk-missing" title="快速勾选全部失败或尚未下载的课时" style="padding:3px 7px;border:1px solid rgba(245,158,11,0.45);border-radius:6px;background:rgba(245,158,11,0.12);color:#fde68a;font-size:11px;cursor:pointer;">选失败/未下</button>
                <button id="l2p-chk-all" style="padding:3px 7px;border:1px solid #334155;border-radius:6px;background:#1e293b;color:#e2e8f0;font-size:11px;cursor:pointer;">全选</button>
                <button id="l2p-chk-none" style="padding:3px 7px;border:1px solid #334155;border-radius:6px;background:#1e293b;color:#e2e8f0;font-size:11px;cursor:pointer;">清空</button>
              </div>
            </div>
            <div id="l2p-sched-list" style="max-height:190px;overflow-y:auto;background:#0b1120;border:1px solid #1e293b;border-radius:10px;padding:6px;display:flex;flex-direction:column;gap:4px;"></div>
          </div>

          <!-- Pane B: Single Playback Page -->
          <div id="l2p-pane-single" style="display:none;flex-direction:column;gap:8px;">
            <div id="l2p-single-info" style="font-size:12px;color:#7dd3fc;line-height:1.45;">正在检测当前播放页视频流...</div>
            <div style="display:grid;grid-template-columns:1fr 1fr 78px;gap:6px;">
              <div>
                <label style="display:block;font-size:11px;color:#94a3b8;margin-bottom:3px;">开始时间</label>
                <input id="l2p-s-start" type="text" value="00:00" placeholder="00:00" style="width:100%;box-sizing:border-box;padding:6px 7px;border-radius:7px;background:#0b1120;color:#f8fafc;border:1px solid #334155;font-size:12px;" />
              </div>
              <div>
                <label style="display:block;font-size:11px;color:#94a3b8;margin-bottom:3px;">结束时间</label>
                <input id="l2p-s-end" type="text" value="" placeholder="全程" style="width:100%;box-sizing:border-box;padding:6px 7px;border-radius:7px;background:#0b1120;color:#f8fafc;border:1px solid #334155;font-size:12px;" />
              </div>
              <div>
                <label style="display:block;font-size:11px;color:#94a3b8;margin-bottom:3px;" title="自动匹配该课时在全课程中的固定序号，单独补截可直接恢复原编号">课程编号</label>
                <input id="l2p-s-seq" type="text" value="" placeholder="自动" style="width:100%;box-sizing:border-box;padding:6px 7px;border-radius:7px;background:#0b1120;color:#7dd3fc;font-weight:700;border:1px solid #334155;font-size:12px;text-align:center;" />
              </div>
            </div>
            <div id="l2p-single-dl" style="display:none;font-size:11px;gap:8px;flex-wrap:wrap;"></div>
          </div>

          <!-- Shared Extraction Options -->
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <div>
              <label style="display:block;font-size:11px;color:#94a3b8;margin-bottom:3px;">画面源</label>
              <select id="l2p-opt-stream" style="width:100%;padding:6px 8px;border-radius:8px;background:#0b1120;color:#f8fafc;border:1px solid #334155;font-size:12px;">
                <option value="encoder" selected>电脑路 PPT（无水印）</option>
                <option value="instructor">老师路（黑板实拍）</option>
              </select>
            </div>
            <div>
              <label style="display:block;font-size:11px;color:#94a3b8;margin-bottom:3px;">扫描模式（8路并发防漏）</label>
              <select id="l2p-opt-step" style="width:100%;padding:6px 8px;border-radius:8px;background:#0b1120;color:#f8fafc;border:1px solid #334155;font-size:12px;">
                <option value="8|8|12" selected>8路精准极速 (8–12s · 推荐)</option>
                <option value="5|8|8">8路超密精扫 (5–8s · 零漏页)</option>
                <option value="12|8|18">8路快速概览 (12–18s · 最快)</option>
              </select>
            </div>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;background:rgba(16,185,129,0.08);border:1px solid rgba(52,211,153,0.28);border-radius:8px;padding:6px 9px;font-size:11px;color:#a7f3d0;">
            <span>提取后自动下载（保留固定编号）</span>
            <select id="l2p-opt-autosave-fmt" style="padding:3px 7px;border-radius:6px;background:#0b1120;color:#e2e8f0;border:1px solid #334155;font-size:11px;">
              <option value="pptx" selected>自动下载 PPTX</option>
              <option value="pdf">自动下载 PDF</option>
              <option value="handout">自动下载 A4 讲义</option>
            </select>
          </div>

          <div style="display:flex;flex-wrap:wrap;gap:8px 12px;font-size:11px;color:#cbd5e1;">
            <label style="display:flex;align-items:center;gap:4px;cursor:pointer;"><input id="l2p-opt-desktop" type="checkbox" checked /> 过滤课前桌面/非PPT</label>
            <label style="display:flex;align-items:center;gap:4px;cursor:pointer;" title="默认关闭：每次翻页/画面变化均完整截屏，绝不漏页；勾选后可合并渐显动画"><input id="l2p-opt-anim" type="checkbox" /> 合并多步动画</label>
            <label style="display:flex;align-items:center;gap:4px;cursor:pointer;" title="默认关闭：保留老师回翻的每一页；勾选后自动折叠历史重复页"><input id="l2p-opt-dedup" type="checkbox" /> 全局回翻去重</label>
            <label style="display:flex;align-items:center;gap:4px;cursor:pointer;" title="可选：启用本地离线中文 OCR 核验相邻疑似重复页"><input id="l2p-opt-ocr" type="checkbox" /> 本地 OCR 核验</label>
          </div>

          <!-- Live Progress & Thumbnail -->
          <div id="l2p-prog-box" style="display:none;background:#0b1120;border:1px solid #1e293b;border-radius:10px;padding:8px;">
            <div style="height:6px;background:#1e293b;border-radius:999px;overflow:hidden;margin-bottom:6px;">
              <div id="l2p-prog-fill" style="height:100%;width:0%;background:linear-gradient(90deg,#0ea5e9,#10b981);transition:width 0.2s;"></div>
            </div>
            <div id="l2p-prog-text" style="font-size:11px;color:#a7f3d0;line-height:1.45;"></div>
            <img id="l2p-prog-thumb" style="display:none;width:100%;aspect-ratio:16/9;object-fit:contain;background:#020617;border-radius:7px;border:1px solid #334155;margin-top:6px;" />
          </div>

          <!-- Primary Action Row -->
          <div style="display:flex;gap:8px;">
            <button id="l2p-btn-run" style="flex:1;padding:10px;border:none;border-radius:10px;background:linear-gradient(135deg,#0284c7,#10b981);color:#fff;font-weight:700;cursor:pointer;font-size:13px;">开始提取</button>
            <button id="l2p-btn-stop" style="display:none;padding:10px 14px;border:none;border-radius:10px;background:#ef4444;color:#fff;font-weight:700;cursor:pointer;font-size:13px;">停止</button>
          </div>

          <!-- Completed Result Quick Actions (Secondary click for Preview + One-Click Retry) -->
          <div id="l2p-result-bar" style="display:none;flex-direction:column;gap:6px;padding-top:8px;border-top:1px solid #1e293b;">
            <div id="l2p-result-summary" style="font-size:12px;color:#34d399;font-weight:600;"></div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button id="l2p-btn-retry-failed" style="display:none;flex:1;padding:8px 10px;border:1px solid rgba(245,158,11,0.65);border-radius:8px;background:rgba(245,158,11,0.18);color:#fde68a;font-weight:700;font-size:12px;cursor:pointer;">↻ 重试失败课时</button>
              <button id="l2p-btn-open-studio" style="flex:1;padding:8px 10px;border:none;border-radius:8px;background:#0ea5e9;color:#fff;font-weight:700;font-size:12px;cursor:pointer;">打开预览与校对工作台</button>
              <button id="l2p-btn-quick-zip" style="padding:8px 10px;border:1px solid #334155;border-radius:8px;background:#1e293b;color:#e2e8f0;font-weight:600;font-size:12px;cursor:pointer;">打包 ZIP</button>
            </div>
          </div>
        </div>
      </div>
    `;

    document.documentElement.appendChild(dock);

    const pillEl = dock.querySelector('#l2p-dock-pill');
    const pillText = dock.querySelector('#l2p-pill-text');
    const pillDot = dock.querySelector('#l2p-pill-dot');
    const panelEl = dock.querySelector('#l2p-dock-panel');
    const headerEl = dock.querySelector('#l2p-dock-header');
    const hdrDot = dock.querySelector('#l2p-hdr-dot');
    const hdrBadge = dock.querySelector('#l2p-hdr-badge');
    const tabBatchBtn = dock.querySelector('#l2p-tab-batch');
    const tabSingleBtn = dock.querySelector('#l2p-tab-single');
    const paneBatch = dock.querySelector('#l2p-pane-batch');
    const paneSingle = dock.querySelector('#l2p-pane-single');
    const batchCourseBar = dock.querySelector('#l2p-batch-course-bar');
    const coursePickerWrap = dock.querySelector('#l2p-course-picker-wrap');
    const coursePicker = dock.querySelector('#l2p-course-picker');
    const batchTools = dock.querySelector('#l2p-batch-tools');
    const batchCount = dock.querySelector('#l2p-batch-count');
    const schedListEl = dock.querySelector('#l2p-sched-list');
    const singleInfoEl = dock.querySelector('#l2p-single-info');
    const singleStartInp = dock.querySelector('#l2p-s-start');
    const singleEndInp = dock.querySelector('#l2p-s-end');
    const singleSeqInp = dock.querySelector('#l2p-s-seq');
    const singleDlEl = dock.querySelector('#l2p-single-dl');
    const optStream = dock.querySelector('#l2p-opt-stream');
    const optStep = dock.querySelector('#l2p-opt-step');
    const optDesktop = dock.querySelector('#l2p-opt-desktop');
    const optAnim = dock.querySelector('#l2p-opt-anim');
    const optDedup = dock.querySelector('#l2p-opt-dedup');
    const optOcr = dock.querySelector('#l2p-opt-ocr');
    const optAutoSaveFmt = dock.querySelector('#l2p-opt-autosave-fmt');
    const progBox = dock.querySelector('#l2p-prog-box');
    const progFill = dock.querySelector('#l2p-prog-fill');
    const progText = dock.querySelector('#l2p-prog-text');
    const progThumb = dock.querySelector('#l2p-prog-thumb');
    const runBtn = dock.querySelector('#l2p-btn-run');
    const stopBtn = dock.querySelector('#l2p-btn-stop');
    const resultBar = dock.querySelector('#l2p-result-bar');
    const resultSummary = dock.querySelector('#l2p-result-summary');
    const retryFailedBtn = dock.querySelector('#l2p-btn-retry-failed');
    const openStudioBtn = dock.querySelector('#l2p-btn-open-studio');
    const quickZipBtn = dock.querySelector('#l2p-btn-quick-zip');

    function persistDockPos() {
      const rect = dock.getBoundingClientRect();
      saveJsonStorage(DOCK_STATE_KEY, {
        minimized: state.minimized,
        top: Math.round(rect.top),
        right: Math.round(Math.max(12, window.innerWidth - rect.right)),
      });
    }

    function setMinimized(min) {
      state.minimized = Boolean(min);
      pillEl.style.display = state.minimized ? 'inline-flex' : 'none';
      panelEl.style.display = state.minimized ? 'none' : 'flex';
      persistDockPos();
    }

    function updateRunButtonLabel() {
      if (state.running) return;
      if (state.activeTab === 'batch') {
        const n = state.selectedIds.size;
        runBtn.textContent = n > 0 ? `一并提取已选课时（${n} 节）` : '请先勾选至少 1 节课时';
        runBtn.disabled = n === 0;
        runBtn.style.opacity = n === 0 ? '0.5' : '1';
      } else {
        const streams = detectXjtuStreams();
        const ready = Boolean(streams.encoder || streams.instructor || streams.primary);
        runBtn.textContent = ready ? '开始提取当前课时' : '请先进入课程回放页';
        runBtn.disabled = !ready;
        runBtn.style.opacity = ready ? '1' : '0.5';
      }
    }

    function switchTab(tab) {
      state.activeTab = tab === 'single' ? 'single' : 'batch';
      const isBatch = state.activeTab === 'batch';
      paneBatch.style.display = isBatch ? 'flex' : 'none';
      paneSingle.style.display = isBatch ? 'none' : 'flex';
      tabBatchBtn.style.background = isBatch ? 'rgba(14,165,233,0.2)' : '#0b1120';
      tabBatchBtn.style.color = isBatch ? '#38bdf8' : '#94a3b8';
      tabBatchBtn.style.borderColor = isBatch ? '#38bdf8' : '#334155';
      tabSingleBtn.style.background = !isBatch ? 'rgba(14,165,233,0.2)' : '#0b1120';
      tabSingleBtn.style.color = !isBatch ? '#38bdf8' : '#94a3b8';
      tabSingleBtn.style.borderColor = !isBatch ? '#38bdf8' : '#334155';
      updateRunButtonLabel();
    }

    function setLiveStatus(text, pct, isRunning, isError) {
      progBox.style.display = 'block';
      progText.style.color = isError ? '#fecaca' : '#a7f3d0';
      progText.textContent = text;
      if (typeof pct === 'number') progFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
      pillText.textContent = isRunning ? text : (isError ? '提取失败 · 点击查看' : 'xjtu-syxt-ppt 助手 · 展开');
      const dotColor = isError ? '#ef4444' : (isRunning ? '#f59e0b' : '#10b981');
      pillDot.style.background = dotColor;
      hdrDot.style.background = dotColor;
      hdrBadge.textContent = isRunning ? '提取中...' : (state.lastResults.length ? `已完成 ${state.lastResults.length} 节` : 'XJTU 常驻工作窗');
    }

    function renderScheduleChecklist() {
      const recorded = state.schedules.filter((s) => s.hasReplay);
      const unrecordedCount = state.schedules.length - recorded.length;
      if (!recorded.length) {
        batchTools.style.display = 'none';
        schedListEl.innerHTML = `<div style="padding:12px 8px;font-size:12px;color:#94a3b8;text-align:center;">${state.courseId ? '当前课程暂无已录制完成的回放课时。' : '请选择一门课程，或点击进入任意课程目录页。'}</div>`;
        updateRunButtonLabel();
        return;
      }

      batchTools.style.display = 'flex';
      batchCount.textContent = `已选 ${state.selectedIds.size} / ${recorded.length} 节${unrecordedCount > 0 ? `（另有 ${unrecordedCount} 节未录制）` : ''}`;

      // Group by week
      const statusMap = getCourseStatusMap(state.courseId);
      const groups = new Map();
      for (const s of recorded) {
        const wk = s.week ? `第 ${s.week} 周` : '课程回放列表';
        if (!groups.has(wk)) groups.set(wk, []);
        groups.get(wk).push(s);
      }

      schedListEl.innerHTML = '';
      groups.forEach((items, wkLabel) => {
        const header = document.createElement('div');
        header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:4px 6px;margin-top:2px;background:rgba(30,41,59,0.75);border-radius:6px;font-size:11px;color:#94a3b8;font-weight:700;';
        const allWkChecked = items.every((x) => state.selectedIds.has(x.scheduleId));
        header.innerHTML = `<span>${escapeHtml(wkLabel)}（${items.length} 节）</span><button type="button" style="background:none;border:none;color:#38bdf8;font-size:11px;cursor:pointer;padding:0;">${allWkChecked ? '取消本周' : '选本周'}</button>`;
        header.querySelector('button').onclick = () => {
          if (allWkChecked) items.forEach((x) => state.selectedIds.delete(x.scheduleId));
          else items.forEach((x) => state.selectedIds.add(x.scheduleId));
          renderScheduleChecklist();
        };
        schedListEl.appendChild(header);

        for (const item of items) {
          const checked = state.selectedIds.has(item.scheduleId);
          const st = statusMap[item.scheduleId] || null;
          const isFailed = state.failedIds.has(item.scheduleId) || (st && st.status === 'failed');
          const isDone = !isFailed && st && st.status === 'done';
          const row = document.createElement('label');
          row.style.cssText = `display:flex;align-items:flex-start;gap:6px;padding:6px 7px;border-radius:7px;cursor:pointer;font-size:12px;background:${checked ? 'rgba(14,165,233,0.12)' : 'transparent'};border:1px solid ${isFailed ? 'rgba(239,68,68,0.45)' : (checked ? 'rgba(56,189,248,0.35)' : 'transparent')};`;
          row.innerHTML = `
            <input type="checkbox" ${checked ? 'checked' : ''} style="margin-top:2px;accent-color:#0ea5e9;" />
            <span style="font-family:Consolas,monospace;font-size:10.5px;font-weight:700;color:#7dd3fc;background:rgba(14,165,233,0.16);padding:1px 5px;border-radius:4px;margin-top:1px;flex-shrink:0;">#${escapeHtml(item.seqLabel || '00')}</span>
            <div style="flex:1;min-width:0;">
              <div style="color:#f1f5f9;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(item.slot || item.name)}${item.dateOnly ? ` · ${escapeHtml(item.dateOnly)}` : ''}</div>
              <div style="color:#94a3b8;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml([item.startLabel ? item.startLabel.slice(11) : '', item.teacher, item.classroom].filter(Boolean).join(' · ') || item.name)}</div>
            </div>
            <span class="l2p-row-tag" data-sid="${escapeHtml(item.scheduleId)}" style="font-size:10px;color:${isFailed ? '#f87171' : (isDone ? '#34d399' : '#64748b')};white-space:nowrap;display:inline-flex;align-items:center;gap:4px;">${isFailed ? '失败' : (isDone ? `✓ ${st.pages || ''}页` : '')}</span>
            ${isFailed ? `<button type="button" class="l2p-row-retry" data-sid="${escapeHtml(item.scheduleId)}" style="padding:1px 6px;border:1px solid rgba(245,158,11,0.6);border-radius:5px;background:rgba(245,158,11,0.18);color:#fde68a;font-size:10px;font-weight:700;cursor:pointer;flex-shrink:0;">重试</button>` : ''}
          `;
          row.querySelector('input').onchange = (e) => {
            if (e.target.checked) state.selectedIds.add(item.scheduleId);
            else state.selectedIds.delete(item.scheduleId);
            renderScheduleChecklist();
          };
          const retryOneBtn = row.querySelector('.l2p-row-retry');
          if (retryOneBtn) {
            retryOneBtn.onclick = (ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              if (!state.running) runBatchQueue([item]);
            };
          }
          schedListEl.appendChild(row);
        }
      });
      updateRunButtonLabel();
    }

    async function loadCourseIntoBatch(courseId) {
      if (!courseId) return;
      state.courseId = String(courseId);
      batchCourseBar.textContent = '正在加载该课程的录播课时目录...';
      schedListEl.innerHTML = '<div style="padding:12px;font-size:12px;color:#94a3b8;text-align:center;">正在读取接口数据...</div>';
      const dir = await fetchCourseDirectory(courseId);
      state.courseName = dir.courseName;
      state.schedules = dir.schedules;
      state.selectedIds.clear();
      state.failedIds.clear();
      const statusMap = getCourseStatusMap(courseId);
      const recorded = dir.schedules.filter((s) => s.hasReplay);
      for (const s of recorded) {
        if (statusMap[s.scheduleId] && statusMap[s.scheduleId].status === 'failed') {
          state.failedIds.add(s.scheduleId);
        }
      }
      const route = parseXjtuRoute();
      if (route.scheduleId && recorded.some((s) => s.scheduleId === route.scheduleId)) {
        state.selectedIds.add(route.scheduleId);
      }
      const doneCnt = recorded.filter((s) => statusMap[s.scheduleId] && statusMap[s.scheduleId].status === 'done').length;
      const failCnt = state.failedIds.size;
      const statsHint = (doneCnt || failCnt) ? ` · 已下 ${doneCnt}${failCnt ? ` / 失败 ${failCnt}` : ''}` : '';
      batchCourseBar.innerHTML = `当前课程：<strong>${escapeHtml(dir.courseName)}</strong>（共 ${recorded.length} 节${statsHint}）`;
      renderScheduleChecklist();
      updateResultBarActions();
    }

    async function syncContext(forceReload) {
      const route = parseXjtuRoute();
      const streams = detectXjtuStreams();
      const domMeta = extractXjtuDomMeta();
      const Exporters = global.LectureExporters;

      // Update Single Playback pane & auto-fill canonical course sequence number (#01..#N)
      if (streams.encoder || streams.instructor || streams.primary) {
        const durStr = streams.duration && Exporters ? Exporters.formatTimestamp(streams.duration) : '加载中';
        const cachedSeq = lookupCachedSeqInfo(route.courseId, route.scheduleId);
        if (singleSeqInp && cachedSeq && cachedSeq.seqLabel && !singleSeqInp.dataset.userEdited) {
          singleSeqInp.value = cachedSeq.seqLabel;
        }
        const seqBadge = cachedSeq && cachedSeq.seqLabel ? ` <span style="color:#38bdf8;font-family:Consolas,monospace;">[#${escapeHtml(cachedSeq.seqLabel)}/${cachedSeq.total || '?'}]</span>` : '';
        singleInfoEl.innerHTML = `<strong>${escapeHtml(domMeta.courseTitle)}</strong>${seqBadge}${domMeta.period ? ` · ${escapeHtml(domMeta.period)}` : ''} · 时长 ${durStr}<br/><span style="color:#34d399;">✓ 电脑路直取无水印原画（提取后自动带编号下载）</span>`;
        if (!singleEndInp.value && streams.duration && Exporters) {
          singleEndInp.value = Exporters.formatTimestamp(streams.duration);
        }
        const dlLinks = [];
        if (streams.encoderSrc) dlLinks.push(`<a href="${streams.encoderSrc}" target="_blank" rel="noopener" style="color:#7dd3fc;text-decoration:none;">下载电脑路 MP4</a>`);
        if (streams.instructorSrc) dlLinks.push(`<a href="${streams.instructorSrc}" target="_blank" rel="noopener" style="color:#94a3b8;text-decoration:none;">下载老师路 MP4</a>`);
        if (dlLinks.length) {
          singleDlEl.innerHTML = dlLinks.join('<span style="color:#334155;">|</span>');
          singleDlEl.style.display = 'flex';
        }
      } else {
        singleInfoEl.textContent = '当前位于课程目录或列表页。请直接使用「目录批量提取」勾选多节课时，或点进某节回放页提取单节。';
        singleDlEl.style.display = 'none';
      }

      // Sync Batch Directory pane (also populates canonical seqNo cache for single playback page!)
      if (route.courseId) {
        coursePickerWrap.style.display = 'none';
        if (forceReload || state.courseId !== route.courseId) {
          await loadCourseIntoBatch(route.courseId);
          if (route.scheduleId && singleSeqInp && !singleSeqInp.dataset.userEdited) {
            const freshSeq = lookupCachedSeqInfo(route.courseId, route.scheduleId);
            if (freshSeq && freshSeq.seqLabel) singleSeqInp.value = freshSeq.seqLabel;
          }
        }
      } else if (route.page === 'course-list' && isXjtuRmsHost()) {
        if (forceReload || !state.courses.length) {
          batchCourseBar.textContent = '当前位于课程总列表，可在此直接选择课程并批量提取：';
          state.courses = await fetchUserCoursesList();
          if (state.courses.length) {
            coursePickerWrap.style.display = 'block';
            coursePicker.innerHTML = '<option value="">— 选择一门课程加载其全部录播目录 —</option>' +
              state.courses.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}${c.teacher ? ` (${escapeHtml(c.teacher)})` : ''}</option>`).join('');
            if (state.courseId && state.courses.some((c) => c.id === state.courseId)) {
              coursePicker.value = state.courseId;
            }
          } else {
            coursePickerWrap.style.display = 'none';
            batchCourseBar.textContent = '请点击页面中任意课程卡片进入「课程目录」后，即可勾选多节课时一并提取。';
          }
          renderScheduleChecklist();
        }
      } else {
        coursePickerWrap.style.display = 'none';
        if (!state.schedules.length) {
          batchCourseBar.textContent = '打开任意课程目录页即可加载多节课时清单并批量提取。';
          renderScheduleChecklist();
        }
      }

      // Auto-select most natural tab when navigating (only when idle)
      if (!state.running) {
        if (route.page === 'course-detail' || route.page === 'course-list') switchTab('batch');
        else if (route.page === 'playback' && (streams.encoder || streams.instructor)) switchTab('single');
        else updateRunButtonLabel();
      }
    }

    coursePicker.onchange = () => {
      if (coursePicker.value) loadCourseIntoBatch(coursePicker.value);
    };

    if (singleSeqInp) {
      singleSeqInp.oninput = () => { singleSeqInp.dataset.userEdited = singleSeqInp.value.trim() ? '1' : ''; };
    }
    dock.querySelector('#l2p-chk-missing').onclick = () => {
      const statusMap = getCourseStatusMap(state.courseId);
      state.selectedIds.clear();
      state.schedules.filter((s) => s.hasReplay).forEach((s) => {
        const st = statusMap[s.scheduleId];
        if (!st || st.status !== 'done' || state.failedIds.has(s.scheduleId)) {
          state.selectedIds.add(s.scheduleId);
        }
      });
      renderScheduleChecklist();
    };
    dock.querySelector('#l2p-chk-all').onclick = () => {
      state.schedules.filter((s) => s.hasReplay).forEach((s) => state.selectedIds.add(s.scheduleId));
      renderScheduleChecklist();
    };
    dock.querySelector('#l2p-chk-none').onclick = () => {
      state.selectedIds.clear();
      renderScheduleChecklist();
    };
    dock.querySelector('#l2p-btn-refresh').onclick = () => syncContext(true);
    dock.querySelector('#l2p-btn-min').onclick = () => setMinimized(true);
    pillEl.onclick = () => setMinimized(false);
    tabBatchBtn.onclick = () => switchTab('batch');
    tabSingleBtn.onclick = () => switchTab('single');

    // Draggable header
    let dragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let origTop = 0;
    let origRight = 0;
    headerEl.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      dragging = true;
      const rect = dock.getBoundingClientRect();
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      origTop = rect.top;
      origRight = window.innerWidth - rect.right;
      e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - dragStartX;
      const dy = e.clientY - dragStartY;
      const nextTop = Math.max(8, Math.min(window.innerHeight - 60, origTop + dy));
      const nextRight = Math.max(8, Math.min(window.innerWidth - 180, origRight - dx));
      dock.style.top = `${nextTop}px`;
      dock.style.right = `${nextRight}px`;
    });
    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      persistDockPos();
    });

    function updateResultBarActions(summaryMsg) {
      const hasPreviewable = state.lastResults.length > 0 && state.lastResults.some((r) => r && r.slides && r.slides.some((s) => s.jpgBlob || s.jpgDataUrl));
      const failCnt = state.failedIds.size;
      const showSingleRetry = state.activeTab === 'single' && state.lastSingleFailed;

      if (summaryMsg) resultSummary.textContent = summaryMsg;
      if (retryFailedBtn) {
        if (failCnt > 0) {
          retryFailedBtn.style.display = 'inline-block';
          retryFailedBtn.textContent = `↻ 重试失败课时 (${failCnt} 节)`;
        } else if (showSingleRetry) {
          retryFailedBtn.style.display = 'inline-block';
          retryFailedBtn.textContent = '↻ 重试当前课时';
        } else {
          retryFailedBtn.style.display = 'none';
        }
      }
      if (openStudioBtn) {
        openStudioBtn.style.display = hasPreviewable ? 'inline-block' : 'none';
      }
      if (quickZipBtn) {
        quickZipBtn.style.display = hasPreviewable ? 'inline-block' : 'none';
      }
      resultBar.style.display = (hasPreviewable || failCnt > 0 || showSingleRetry || Boolean(summaryMsg)) ? 'flex' : 'none';
    }

    function showResultActions(results, courseTitle, summaryMsg) {
      state.lastResults = results || [];
      state.lastCourseTitle = courseTitle || '';
      const totalSlides = state.lastResults.reduce((acc, r) => acc + (r.slides ? r.slides.filter((s) => s.selected !== false).length : 0), 0);
      updateResultBarActions(summaryMsg || `已自动下载 ${state.lastResults.length} 节（共 ${totalSlides} 页 PPT）· 可点下方按钮打开预览`);
    }

    async function autoDownloadLecture(lecRes, seqLabel, fmt) {
      const Exporters = global.LectureExporters;
      const validSlides = (lecRes && lecRes.slides || []).filter((s) => s.selected !== false);
      if (!validSlides.length) throw new Error('未能识别到有效 PPT 页面');
      const filename = formatNumberedExportName(seqLabel, lecRes.title, fmt);
      let blob = null;
      if (fmt === 'pdf') {
        blob = Exporters.buildPdfBlob(validSlides, { layout: 'single', showTimestamp: true });
      } else if (fmt === 'handout') {
        blob = Exporters.buildPdfBlob(validSlides, { layout: 'handout', showTimestamp: true });
      } else {
        blob = await Exporters.buildPptxBlob(validSlides, lecRes.title, { preferJpeg: true });
      }
      triggerBlob(blob, filename);
      return { filename, validCount: validSlides.length, sizeBytes: blob.size };
    }

    openStudioBtn.onclick = () => {
      if (state.lastResults.length) {
        openBatchReviewModal(state.lastResults, { courseTitle: state.lastCourseTitle });
      }
    };

    quickZipBtn.onclick = async () => {
      if (!state.lastResults.length) return;
      const prevTxt = quickZipBtn.textContent;
      quickZipBtn.disabled = true;
      quickZipBtn.textContent = '打包中...';
      try {
        const Exporters = global.LectureExporters;
        const safe = (state.lastCourseTitle || '课程合集').replace(/[<>:"/\\|?*]/g, '_').slice(0, 56);
        const blob = state.lastResults.length > 1
          ? await Exporters.buildMultiLecturePackZipBlob(state.lastCourseTitle, state.lastResults, { preferJpeg: true })
          : await Exporters.buildStudyPackZipBlob(state.lastResults[0], { preferJpeg: true });
        triggerBlob(blob, state.lastResults.length > 1 ? `${safe}_合集_共${state.lastResults.length}节.zip` : `${safe}_学习包.zip`);
      } catch (err) {
        alert(`打包失败：${err && err.message || err}`);
      } finally {
        quickZipBtn.disabled = false;
        quickZipBtn.textContent = prevTxt;
      }
    };

    stopBtn.onclick = () => { state.stopRequested = true; };

    function getSharedScanOpts() {
      const [rawStep, rawConc, rawMaxStep] = String(optStep.value || '8|8|12').split('|');
      return {
        streamChoice: optStream.value,
        stepSec: Number(rawStep) || 8,
        concurrency: Number(rawConc) || 8,
        maxAdaptiveStepSec: Number(rawMaxStep) || 12,
        filterDesktop: optDesktop.checked,
        mergeAnimations: optAnim.checked,
        globalDedup: optDedup.checked,
        enableLocalOcr: optOcr ? optOcr.checked : true,
        autoSaveFmt: (optAutoSaveFmt && optAutoSaveFmt.value) || 'pptx',
        skipBlankFrames: true,
      };
    }

    const formatPhaseMsg = (prefix, pct, count, modeLabel, elapsed, span, phase, totalUnique) => {
      if (phase === 'ocr') {
        return `${prefix}本地离线 OCR 核验动画页 ${pct}%（${count}/${totalUnique || count} 页）`;
      }
      if (phase === 'hd') {
        return `${prefix}抓取终版高清页 ${pct}%（${count}/${totalUnique || count} 页）`;
      }
      const eff = Math.round((((pct / 75) * span) / Math.max(0.2, elapsed)));
      return `${prefix}扫描换页 ${pct}% · ${eff}× (${modeLabel}) · 候选 ${count} 页`;
    };

    async function runBatchQueue(queue) {
      if (state.running || !queue || !queue.length) return;
      await ensureCoreLibs();
      state.running = true;
      state.stopRequested = false;
      state.lastSingleFailed = false;
      runBtn.disabled = true;
      stopBtn.style.display = 'inline-block';
      progThumb.style.display = 'none';

      const opts = getSharedScanOpts();
      const totalCount = queue.length;
      const isLargeBatch = totalCount >= 8;
      const keepForPreview = totalCount <= 8;
      const batchConc = isLargeBatch ? Math.min(opts.concurrency, 6) : opts.concurrency;
      const batchMaxW = isLargeBatch ? 1600 : 1920;
      const batchQual = isLargeBatch ? 0.84 : 0.90;
      const retainedResults = [];
      let savedLectures = 0;
      let savedPagesTotal = 0;
      let runFailed = 0;

      try {
        for (let i = 0; i < totalCount; i++) {
          if (state.stopRequested) break;
          const item = queue[i];
          const cid = item.courseId || state.courseId;
          const seqLabel = item.seqLabel || String(i + 1).padStart(2, '0');
          const rowTag = schedListEl.querySelector(`.l2p-row-tag[data-sid="${CSS.escape(item.scheduleId)}"]`);
          if (rowTag) { rowTag.textContent = '提取中...'; rowTag.style.color = '#38bdf8'; }

          let lecSuccess = false;
          let lastErrMsg = '';

          // Automatic 1x silent retry on transient stream/decode hiccup before marking failed
          for (let attempt = 1; attempt <= 2 && !state.stopRequested; attempt++) {
            try {
              const attemptPrefix = attempt > 1 ? `[重试] ` : '';
              setLiveStatus(`${attemptPrefix}第 ${i + 1}/${totalCount} 节 (#${seqLabel} ${item.shortLabel}) 获取流地址...`, Math.round((i / totalCount) * 100), true, false);
              const cap = await fetchCaptureDetails(cid, item.captureCode);
              const targetUrl = opts.streamChoice === 'instructor'
                ? (cap.instructorUrl || cap.encoderUrl)
                : (cap.encoderUrl || cap.instructorUrl);

              if (!targetUrl) throw new Error('无可用视频流');

              const lecRes = await extractSingleStreamSlides({
                streamUrl: targetUrl,
                fallbackVideo: null,
                knownDuration: item.durationSec || 0,
                title: item.suggestedTitle,
                shortLabel: `#${seqLabel} ${item.shortLabel}`,
                metaLine: item.metaLine,
                courseName: item.courseName || state.courseName,
                streamChoice: opts.streamChoice,
                stepSec: opts.stepSec,
                concurrency: batchConc,
                maxAdaptiveStepSec: opts.maxAdaptiveStepSec,
                startSecInput: '00:00',
                endSecInput: '',
                mergeAnimations: opts.mergeAnimations,
                globalDedup: opts.globalDedup,
                skipBlankFrames: opts.skipBlankFrames,
                filterDesktop: opts.filterDesktop,
                enableLocalOcr: opts.enableLocalOcr,
                maxWidth: batchMaxW,
                jpegQuality: batchQual,
                compactBatch: totalCount >= 4,
                captions: cap.captions,
                chapters: cap.chapters,
                keepSeeker: false,
                shouldStop: () => state.stopRequested,
                onSlidePreview: (jpg) => {
                  progThumb.style.display = 'block';
                  progThumb.src = jpg;
                },
                onProgress: (pct, count, seeks, modeLabel, elapsed, span, phase, totalUnique) => {
                  const overallPct = Math.round(((i + pct / 100) / totalCount) * 100);
                  setLiveStatus(formatPhaseMsg(`${attemptPrefix}批量 ${i + 1}/${totalCount} (#${seqLabel} ${item.shortLabel}) · `, pct, count, modeLabel, elapsed, span, phase, totalUnique), overallPct, true, false);
                },
              });

              const dlInfo = await autoDownloadLecture(lecRes, seqLabel, opts.autoSaveFmt);
              savedLectures++;
              savedPagesTotal += dlInfo.validCount;
              state.failedIds.delete(item.scheduleId);
              setScheduleRunStatus(cid, item.scheduleId, { status: 'done', pages: dlInfo.validCount, seqLabel });

              if (keepForPreview) {
                lecRes.title = formatNumberedExportName(seqLabel, lecRes.title, 'pptx').replace(/\.pptx$/i, '');
                retainedResults.push(lecRes);
              } else {
                // Free image blobs immediately for >8 lecture batches so memory stays flat (<80 MB)!
                for (const s of lecRes.slides) {
                  s.jpgBlob = null; s.jpgDataUrl = ''; s.pngDataUrl = ''; s.gray = null; s.rgbSig = null; s.hiResSig = null;
                }
                lecRes.slides.length = 0;
              }

              if (rowTag) { rowTag.textContent = `✓ 已下 ${dlInfo.validCount}页`; rowTag.style.color = '#34d399'; }
              lecSuccess = true;
              await sleepMs(400);
              break;
            } catch (lecErr) {
              lastErrMsg = String(lecErr && lecErr.message || lecErr);
              if (attempt === 1 && !state.stopRequested) {
                setLiveStatus(`#${seqLabel} ${item.shortLabel} 临时异常，1.2 秒后自动重试一次...`, Math.round(((i + 0.5) / totalCount) * 100), true, false);
                await sleepMs(1200);
              }
            }
          }

          if (!lecSuccess && !state.stopRequested) {
            runFailed++;
            state.failedIds.add(item.scheduleId);
            setScheduleRunStatus(cid, item.scheduleId, { status: 'failed', seqLabel, error: lastErrMsg });
            if (rowTag) { rowTag.textContent = '失败'; rowTag.style.color = '#f87171'; }
          }

          progThumb.removeAttribute('src');
          progThumb.style.display = 'none';
          if (i + 1 < totalCount && !state.stopRequested) {
            await sleepMs(350);
          }
        }

        const totalFailNow = state.failedIds.size;
        const failNote = totalFailNow > 0 ? `，失败 ${totalFailNow} 节可一键重试` : '';
        const previewNote = keepForPreview && retainedResults.length ? ' · 点击下方按钮可打开预览' : (savedLectures > 0 ? ' · 已自动释放内存' : '');
        const summaryMsg = `已自动下载 ${savedLectures} 节（共 ${savedPagesTotal} 页 PPT${failNote}）${previewNote}`;
        setLiveStatus(summaryMsg, 100, false, savedLectures === 0 && runFailed > 0);

        const courseTitle = state.courseName || (retainedResults[0] && retainedResults[0].courseName) || '课程合集';
        showResultActions(retainedResults, courseTitle, summaryMsg);
        renderScheduleChecklist();
      } catch (err) {
        setLiveStatus(`批量提取失败：${err.message || err}`, undefined, false, true);
      } finally {
        state.running = false;
        stopBtn.style.display = 'none';
        updateRunButtonLabel();
      }
    }

    async function runSingleExtraction() {
      if (state.running) return;
      await ensureCoreLibs();
      state.running = true;
      state.stopRequested = false;
      state.lastSingleFailed = false;
      runBtn.disabled = true;
      stopBtn.style.display = 'inline-block';
      progThumb.style.display = 'none';

      const opts = getSharedScanOpts();
      try {
        const route = parseXjtuRoute();
        const streams = detectXjtuStreams();
        const domMeta = extractXjtuDomMeta();
        setLiveStatus(`正在启动 ${opts.concurrency} 路帧同步并发扫描...`, 4, true, false);
        const extras = await fetchXjtuPlatformExtras(route);
        const targetVideo = opts.streamChoice === 'encoder'
          ? streams.encoder
          : (opts.streamChoice === 'instructor' ? streams.instructor : streams.primary);
        const streamUrl = opts.streamChoice === 'encoder'
          ? (streams.encoderSrc || extras.encoderUrl || '')
          : (opts.streamChoice === 'instructor' ? (streams.instructorSrc || extras.instructorUrl || '') : (targetVideo && (targetVideo.currentSrc || targetVideo.src)) || '');

        // Resolve canonical sequence number (user input > cached course seqMap > fetch directory once)
        let seqLabel = singleSeqInp ? singleSeqInp.value.trim() : '';
        if (!seqLabel && route.courseId && route.scheduleId) {
          let cached = lookupCachedSeqInfo(route.courseId, route.scheduleId);
          if (!cached) {
            await fetchCourseDirectory(route.courseId).catch(() => {});
            cached = lookupCachedSeqInfo(route.courseId, route.scheduleId);
          }
          if (cached && cached.seqLabel) {
            seqLabel = cached.seqLabel;
            if (singleSeqInp) singleSeqInp.value = seqLabel;
          }
        }

        const lecRes = await extractSingleStreamSlides({
          streamUrl,
          fallbackVideo: targetVideo,
          knownDuration: streams.duration || 0,
          title: domMeta.suggestedTitle,
          shortLabel: seqLabel ? `#${seqLabel} ${domMeta.period || domMeta.courseTitle}` : (domMeta.period || domMeta.courseTitle),
          metaLine: domMeta.metaLine,
          courseName: domMeta.courseTitle,
          streamChoice: opts.streamChoice,
          stepSec: opts.stepSec,
          concurrency: opts.concurrency,
          maxAdaptiveStepSec: opts.maxAdaptiveStepSec,
          startSecInput: singleStartInp.value,
          endSecInput: singleEndInp.value,
          mergeAnimations: opts.mergeAnimations,
          globalDedup: opts.globalDedup,
          skipBlankFrames: opts.skipBlankFrames,
          filterDesktop: opts.filterDesktop,
          enableLocalOcr: opts.enableLocalOcr,
          captions: extras.captions,
          chapters: extras.chapters,
          keepSeeker: true,
          shouldStop: () => state.stopRequested,
          onSlidePreview: (jpg) => {
            progThumb.style.display = 'block';
            progThumb.src = jpg;
          },
          onProgress: (pct, count, seeks, modeLabel, elapsed, span, phase, totalUnique) => {
            setLiveStatus(formatPhaseMsg(seqLabel ? `#${seqLabel} ` : '', pct, count, modeLabel, elapsed, span, phase, totalUnique), pct, true, false);
          },
        });

        const dlInfo = await autoDownloadLecture(lecRes, seqLabel, opts.autoSaveFmt);
        lecRes.title = formatNumberedExportName(seqLabel, lecRes.title, 'pptx').replace(/\.pptx$/i, '');
        if (route.courseId && route.scheduleId) {
          state.failedIds.delete(route.scheduleId);
          setScheduleRunStatus(route.courseId, route.scheduleId, { status: 'done', pages: dlInfo.validCount, seqLabel });
        }

        const summaryMsg = `已自动下载 ${dlInfo.filename}（${dlInfo.validCount} 页，耗时 ${lecRes.elapsedSec}s）· 点击下方可预览校对`;
        setLiveStatus(summaryMsg, 100, false, false);
        showResultActions([lecRes], lecRes.title, summaryMsg);
      } catch (err) {
        state.lastSingleFailed = true;
        const msg = err && err.name === 'SecurityError'
          ? '检测到跨域画布限制，请确认已使用 xjtu-syxt-ppt 助手独立浏览器扩展。'
          : `提取失败：${err.message || err}`;
        setLiveStatus(msg, undefined, false, true);
        updateResultBarActions(msg);
      } finally {
        state.running = false;
        stopBtn.style.display = 'none';
        updateRunButtonLabel();
      }
    }

    if (retryFailedBtn) {
      retryFailedBtn.onclick = () => {
        if (state.running) return;
        if (state.failedIds.size > 0) {
          const failedQueue = state.schedules.filter((s) => s.hasReplay && state.failedIds.has(s.scheduleId));
          if (failedQueue.length) runBatchQueue(failedQueue);
        } else if (state.activeTab === 'single' && state.lastSingleFailed) {
          runSingleExtraction();
        }
      };
    }

    runBtn.onclick = async () => {
      if (state.running) return;
      if (state.activeTab === 'batch') {
        const queue = state.schedules.filter((s) => s.hasReplay && state.selectedIds.has(s.scheduleId));
        if (!queue.length) {
          setLiveStatus('请先勾选至少 1 节已录制的课时。', undefined, false, true);
          return;
        }
        await runBatchQueue(queue);
      } else {
        await runSingleExtraction();
      }
    };

    // Initial UI state
    setMinimized(state.minimized);
    const initialRoute = parseXjtuRoute();
    switchTab(initialRoute.page === 'playback' ? 'single' : 'batch');
    syncContext(true);

    dockController = {
      setMinimized,
      switchTab,
      syncContext,
      applyPopupOptions: (opts) => {
        if (!opts) return;
        setMinimized(false);
        if (opts.stream && Array.from(optStream.options).some((o) => o.value === opts.stream)) optStream.value = opts.stream;
        if (opts.stepSec) optStep.value = String(opts.stepSec);
        if (typeof opts.mergeAnimations === 'boolean') optAnim.checked = opts.mergeAnimations;
        if (typeof opts.globalDedup === 'boolean') optDedup.checked = opts.globalDedup;
        if (opts.tab) switchTab(opts.tab);
        if (opts.autoStart && !state.running) {
          syncContext(false).then(() => {
            if (!runBtn.disabled) runBtn.click();
          });
        }
      },
    };
    return dockController;
  }

  async function runScannerPanel(opts) {
    await ensureCoreLibs();
    const ctrl = ensurePersistentDock({ minimized: false, expand: true, tab: opts && opts.tab });
    if (opts) ctrl.applyPopupOptions(opts);
  }

  /**
   * Automatically mounts the persistent Lecture2PPT dock window across all rms-v5.xjtu.edu.cn pages
   * and keeps its course directory / playback context synchronized on Vue SPA navigation.
   */
  function mountXjtuAutoLauncher() {
    if (global.__L2P_XJTU_MOUNTED__) return;
    global.__L2P_XJTU_MOUNTED__ = true;

    let lastHref = location.href;
    const onRouteCheck = () => {
      if (!isXjtuRmsHost()) return;
      const ctrl = ensurePersistentDock();
      if (location.href !== lastHref) {
        lastHref = location.href;
        setTimeout(() => ctrl.syncContext(false), 350);
        setTimeout(() => ctrl.syncContext(false), 1400);
      } else {
        // Light refresh if playback video just finished mounting
        const route = parseXjtuRoute();
        if (route.page === 'playback') {
          const streams = detectXjtuStreams();
          if (streams.encoder || streams.instructor) ctrl.syncContext(false);
        }
      }
    };

    const wrapHistory = (fnName) => {
      const orig = history[fnName];
      if (typeof orig !== 'function') return;
      history[fnName] = function () {
        const ret = orig.apply(this, arguments);
        setTimeout(onRouteCheck, 300);
        setTimeout(onRouteCheck, 1200);
        return ret;
      };
    };
    wrapHistory('pushState');
    wrapHistory('replaceState');
    window.addEventListener('popstate', () => setTimeout(onRouteCheck, 300));

    // Mount immediately on page ready
    setTimeout(() => {
      if (isXjtuRmsHost()) ensurePersistentDock();
    }, 600);
    setInterval(onRouteCheck, 2500);
  }

  const api = {
    isXjtuRmsHost,
    parseXjtuRoute,
    parseTimeInput,
    extractLessonVideoUrls,
    normalizeXjtuSchedules,
    assignCanonicalSequenceNumbers,
    formatNumberedExportName,
    detectXjtuStreams,
    extractXjtuDomMeta,
    fetchCourseDirectory,
    fetchUserCoursesList,
    fetchCaptureDetails,
    fetchXjtuPlatformExtras,
    ensurePersistentDock,
    runScannerPanel,
    openReviewModal,
    openBatchReviewModal,
    mountXjtuAutoLauncher,
    findBestVideo: () => {
      const s = detectXjtuStreams();
      return s.encoder || s.primary || s.instructor;
    },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    global.Lecture2PptXjtu = api;
    global.Lecture2PptRunner = api;
    if (global.__L2P_BOOKMARKLET_AUTO__) {
      global.__L2P_BOOKMARKLET_AUTO__ = false;
      runScannerPanel();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
