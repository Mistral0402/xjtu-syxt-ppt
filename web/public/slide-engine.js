/**
 * Pure-browser dual-mode Slide Detector & OpenAI-compatible AI Handout Engine.
 * Works 100% client-side on GitHub Pages for:
 *   1. Live Tab / Screen Capture (getDisplayMedia) — works on ANY logged-in school portal / MOOC!
 *   2. Direct public video URL (.mp4 / .webm)
 *   3. Local video file drop (zero server upload!)
 */
(function (global) {
  'use strict';

  const SAMPLE_W = 160;
  const SAMPLE_H = 90;
  const FRAME_BYTES = SAMPLE_W * SAMPLE_H;

  function rgbaToGray(rgba) {
    const gray = new Uint8Array(FRAME_BYTES);
    for (let i = 0, p = 0; i < FRAME_BYTES; i++, p += 4) {
      gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    }
    return gray;
  }

  function normalizeBrightness(frame) {
    let sum = 0;
    for (let i = 0; i < frame.length; i++) sum += frame[i];
    const mean = sum / frame.length;
    const out = new Float32Array(frame.length);
    let sq = 0;
    for (let i = 0; i < frame.length; i++) {
      const v = frame[i] - mean;
      out[i] = v;
      sq += v * v;
    }
    const inv = 1 / (Math.sqrt(sq / frame.length) || 1);
    for (let i = 0; i < frame.length; i++) out[i] *= inv;
    return out;
  }

  function frameDiffScore(a, b, classroomMode) {
    if (classroomMode) {
      const na = normalizeBrightness(a);
      const nb = normalizeBrightness(b);
      const cols = 8, rows = 6;
      const bw = Math.floor(SAMPLE_W / cols);
      const bh = Math.floor(SAMPLE_H / rows);
      let diffBlocks = 0;
      let totalDiff = 0;
      for (let by = 0; by < rows; by++) {
        for (let bx = 0; bx < cols; bx++) {
          let sad = 0;
          for (let y = by * bh; y < (by + 1) * bh; y++) {
            const row = y * SAMPLE_W;
            for (let x = bx * bw; x < (bx + 1) * bw; x++) {
              sad += Math.abs(na[row + x] - nb[row + x]);
            }
          }
          const avg = sad / (bw * bh);
          totalDiff += avg;
          if (avg > 0.35) diffBlocks++;
        }
      }
      return Math.min(1, (totalDiff / (cols * rows)) * 0.33 + (diffBlocks / (cols * rows)) * 0.4);
    }

    // Text-aware online/PPT diff: combines global pixel change with 8x6 block-level change
    // so sparse white-background text/formula slides never slip below threshold!
    let changed = 0;
    let sad = 0;
    for (let i = 0; i < FRAME_BYTES; i++) {
      const d = Math.abs(a[i] - b[i]);
      sad += d;
      if (d > 15) changed++;
    }
    const globalScore = (changed / FRAME_BYTES) * 0.75 + (sad / (FRAME_BYTES * 255)) * 1.5;

    const cols = 8, rows = 6;
    const bw = Math.floor(SAMPLE_W / cols);
    const bh = Math.floor(SAMPLE_H / rows);
    const cnt = bw * bh;
    let weightedChangedBlocks = 0;
    let headerChangedBlocks = 0;

    for (let by = 0; by < rows; by++) {
      for (let bx = 0; bx < cols; bx++) {
        let bSad = 0;
        let bChanged = 0;
        for (let y = by * bh; y < (by + 1) * bh; y++) {
          const row = y * SAMPLE_W;
          for (let x = bx * bw; x < (bx + 1) * bw; x++) {
            const d = Math.abs(a[row + x] - b[row + x]);
            bSad += d;
            if (d > 20) bChanged++;
          }
        }
        const avgSad = bSad / cnt;
        if (avgSad > 6.0 || (bChanged / cnt) > 0.095) {
          // Half-weight bottom edge (by === 5) where PowerPoint hover controls / page footers appear
          weightedChangedBlocks += (by === rows - 1 ? 0.5 : 1.0);
          if (by === 0) headerChangedBlocks++;
        }
      }
    }

    // Boost score when multiple localized text blocks or title header blocks genuinely changed
    const blockScore = (weightedChangedBlocks / (cols * rows)) * 0.50 + (headerChangedBlocks >= 2 ? 0.024 : 0);
    return Math.min(1, Math.max(globalScore, blockScore));
  }

  function estimateBackground(gray) {
    const bins = new Uint32Array(16);
    const sums = new Uint32Array(16);
    for (let i = 0; i < FRAME_BYTES; i++) {
      const v = gray[i];
      const b = v >> 4;
      bins[b]++;
      sums[b] += v;
    }
    let bestBin = 0;
    for (let b = 1; b < 16; b++) {
      if (bins[b] > bins[bestBin]) bestBin = b;
    }
    let cnt = bins[bestBin];
    let sum = sums[bestBin];
    const leftCnt = bestBin > 0 ? bins[bestBin - 1] : 0;
    const rightCnt = bestBin < 15 ? bins[bestBin + 1] : 0;
    if (leftCnt >= rightCnt && leftCnt > 0) {
      cnt += leftCnt;
      sum += sums[bestBin - 1];
    } else if (rightCnt > 0) {
      cnt += rightCnt;
      sum += sums[bestBin + 1];
    }
    return {
      lum: cnt > 0 ? sum / cnt : 240,
      flatFrac: cnt / FRAME_BYTES,
    };
  }

  /**
   * Detects pure crossfade / dissolve transition frames where `mid` is simply a linear blend
   * between `a` and `b` (so recursive interval splitting never emits half-faded ghost slides).
   */
  function isBlendTransitionFrame(a, mid, b) {
    if (!a || !mid || !b) return false;
    let changedCnt = 0;
    let betweenCnt = 0;
    let staticCnt = 0;
    let staticMatchCnt = 0;
    for (let i = 0; i < FRAME_BYTES; i++) {
      const va = a[i], vm = mid[i], vb = b[i];
      const ab = Math.abs(va - vb);
      if (ab > 28) {
        changedCnt++;
        const lo = va < vb ? va : vb;
        const hi = va > vb ? va : vb;
        if (vm >= lo - 12 && vm <= hi + 12) betweenCnt++;
      } else if (ab <= 18) {
        staticCnt++;
        if (Math.abs(vm - va) <= 18) staticMatchCnt++;
      }
    }
    if (changedCnt < 120) return false;
    const betweenRatio = betweenCnt / changedCnt;
    const staticRatio = staticCnt > 0 ? staticMatchCnt / staticCnt : 1;
    return betweenRatio >= 0.88 && staticRatio >= 0.93;
  }

  function isBlockSupersetFallback(prevGray, currGray, headerSameRatio) {
    if (headerSameRatio < 0.88) return false;
    const cols = 16, rows = 9;
    const bw = Math.floor(SAMPLE_W / cols);
    const bh = Math.floor(SAMPLE_H / rows);
    const cnt = bw * bh;
    let unchanged = 0, added = 0, replaced = 0;
    for (let by = 0; by < rows - 1; by++) {
      for (let bx = 0; bx < cols; bx++) {
        let sad = 0, pSum = 0, cSum = 0;
        for (let y = by * bh; y < (by + 1) * bh; y++) {
          const row = y * SAMPLE_W;
          for (let x = bx * bw; x < (bx + 1) * bw; x++) {
            const pv = prevGray[row + x], cv = currGray[row + x];
            sad += Math.abs(pv - cv);
            pSum += pv;
            cSum += cv;
          }
        }
        const avgSad = sad / cnt;
        if (avgSad < 6.5) { unchanged++; continue; }
        const pMean = pSum / cnt, cMean = cSum / cnt;
        let pVar = 0, cVar = 0;
        for (let y = by * bh; y < (by + 1) * bh; y++) {
          const row = y * SAMPLE_W;
          for (let x = bx * bw; x < (bx + 1) * bw; x++) {
            const dp = prevGray[row + x] - pMean;
            const dc = currGray[row + x] - cMean;
            pVar += dp * dp;
            cVar += dc * dc;
          }
        }
        pVar /= cnt;
        cVar /= cnt;
        if (pVar < 30 && cVar > pVar * 1.8 + 22) added++;
        else if (cVar > pVar * 1.35 + 18) added++;
        else replaced++;
      }
    }
    const total = cols * (rows - 1);
    return (unchanged / total) >= 0.56 && added >= 1 && replaced <= Math.max(3, Math.floor(added * 0.6));
  }

  /**
   * Pixel-level foreground retention + structural comparison between two slides.
   * Returns `{ relation: 'duplicate' | 'superset' | 'subset' | 'different', headerSameRatio, bodySameRatio }`.
   *   - 'duplicate': essentially identical slide (cursor/laser/hover-bar/compression jitter)
   *   - 'superset':  `curr` preserves `prev`'s existing ink/text/diagrams and strictly adds more (animation step -> keep `curr`)
   *   - 'subset':    `curr` is an incomplete/earlier step of `prev` (back-click / reverse animation -> keep `prev`)
   *   - 'different': distinct slides (even if sharing the exact same title header!)
   */
  function analyzeSlideRelation(prevGray, currGray) {
    if (!prevGray || !currGray) return { relation: 'different', headerSameRatio: 0, bodySameRatio: 0 };

    const bgPrev = estimateBackground(prevGray);
    const bgCurr = estimateBackground(currGray);
    const hasFlatBg = bgPrev.flatFrac >= 0.35 && bgCurr.flatFrac >= 0.35 && Math.abs(bgPrev.lum - bgCurr.lum) <= 24;

    const x0 = 4, x1 = SAMPLE_W - 4;
    const hdrY1 = 16;
    const bodyY0 = 16, bodyY1 = 84; // exclude bottom 6px edge (PowerPoint hover bar / page numbers)

    let headerSame = 0, headerTotal = 0;
    let hPInk = 0, hCInk = 0, hErased = 0, hAdded = 0;
    for (let y = 0; y < hdrY1; y++) {
      const row = y * SAMPLE_W;
      for (let x = x0; x < x1; x++) {
        const pv = prevGray[row + x], cv = currGray[row + x];
        headerTotal++;
        const pxSame = Math.abs(pv - cv) <= 20;
        if (pxSame) headerSame++;
        if (hasFlatBg) {
          const pi = Math.abs(pv - bgPrev.lum) > 20;
          const ci = Math.abs(cv - bgCurr.lum) > 20;
          if (pi) {
            hPInk++;
            if (!ci && !pxSame) hErased++;
          } else if (ci && !pxSame) {
            hAdded++;
          }
          if (ci) hCInk++;
        }
      }
    }
    const headerSameRatio = headerSame / Math.max(1, headerTotal);
    const headerInkErasedRatio = hPInk > 0 ? hErased / hPInk : 0;
    const headerInkAddedRatio = hCInk > 0 ? hAdded / hCInk : 0;

    let bodySame = 0, bodyTotal = 0;
    let pInkCnt = 0, cInkCnt = 0;
    let keptExact = 0, keptAsInk = 0, erasedInk = 0, addedInk = 0;
    let revKeptExact = 0, revKeptAsInk = 0;

    for (let y = bodyY0; y < bodyY1; y++) {
      const row = y * SAMPLE_W;
      for (let x = x0; x < x1; x++) {
        const pv = prevGray[row + x], cv = currGray[row + x];
        bodyTotal++;
        const d = Math.abs(pv - cv);
        if (d <= 18) bodySame++;
        if (hasFlatBg) {
          const pxSame = d <= 22;
          const pi = Math.abs(pv - bgPrev.lum) > 20;
          const ci = Math.abs(cv - bgCurr.lum) > 20;
          if (pi) {
            pInkCnt++;
            if (pxSame) keptExact++;
            if (ci) keptAsInk++;
            if (!ci && !pxSame) erasedInk++;
          } else if (ci && !pxSame) {
            addedInk++;
          }
          if (ci) {
            cInkCnt++;
            if (pxSame) revKeptExact++;
            if (pi) revKeptAsInk++;
          }
        }
      }
    }

    const bodySameRatio = bodySame / Math.max(1, bodyTotal);
    const totalSameRatio = (headerSame + bodySame) / Math.max(1, headerTotal + bodyTotal);

    // Count strongly changed non-bottom 8x6 blocks to distinguish tiny cursor jitter from real formula changes
    const cols = 8, rows = 6;
    const bw = Math.floor(SAMPLE_W / cols);
    const bh = Math.floor(SAMPLE_H / rows);
    const cnt = bw * bh;
    let bigChangedBlocks = 0;
    for (let by = 0; by < rows - 1; by++) {
      for (let bx = 0; bx < cols; bx++) {
        let bSad = 0, bChg = 0;
        for (let y = by * bh; y < (by + 1) * bh; y++) {
          const row = y * SAMPLE_W;
          for (let x = bx * bw; x < (bx + 1) * bw; x++) {
            const d = Math.abs(prevGray[row + x] - currGray[row + x]);
            bSad += d;
            if (d > 22) bChg++;
          }
        }
        if (((bSad / cnt) > 11 && (bChg / cnt) > 0.085) || (bChg / cnt) > 0.14) bigChangedBlocks++;
      }
    }

    // 1. Duplicate check (mouse cursor, laser dot, PowerPoint bottom hover bar, H.264 jitter)
    if (hasFlatBg) {
      if (
        headerSameRatio >= 0.93 &&
        bodySameRatio >= 0.955 &&
        (hPInk < 25 || headerInkErasedRatio <= 0.22) &&
        (hCInk < 25 || headerInkAddedRatio <= 0.22) &&
        (addedInk / bodyTotal) < 0.009 &&
        (erasedInk / bodyTotal) < 0.009 &&
        bigChangedBlocks <= 1
      ) {
        return { relation: 'duplicate', headerSameRatio, bodySameRatio };
      }
    } else if (headerSameRatio >= 0.95 && totalSameRatio >= 0.965 && bigChangedBlocks <= 1) {
      return { relation: 'duplicate', headerSameRatio, bodySameRatio };
    }

    // 2. Directional true-superset check (prev -> curr = animation step forward; curr -> prev = reverse/back-click)
    const checkSuperset = (pInk, cInk, keptEx, keptIn, erased, added, hdrErasedRatio, hdrPInk) => {
      if (headerSameRatio < 0.88) return false;
      if (hdrPInk >= 25 && hdrErasedRatio > 0.20) return false;

      // Case A: Title-only / nearly empty body populates with content
      if ((pInk / bodyTotal) < 0.015 && cInk >= pInk + 35) {
        const er = pInk > 0 ? erased / pInk : 0;
        if (er <= 0.25 && headerSameRatio >= 0.91) return true;
      }

      // Case B: Existing body ink stays intact while net new ink (bullets/formulas/diagrams/boxes) is added
      if (pInk >= 20) {
        const erasedRatio = erased / pInk;
        const keptInkRatio = keptIn / pInk;
        const keptExactRatio = keptEx / pInk;
        if (
          erasedRatio <= 0.18 &&
          keptInkRatio >= 0.80 &&
          (keptExactRatio >= 0.65 || (headerSameRatio >= 0.92 && erasedRatio <= 0.12)) &&
          added >= Math.max(20, erased * 1.8)
        ) {
          return true;
        }
        // Case C: Small localized highlight/annotation added on top of nearly unchanged slide
        if (
          headerSameRatio >= 0.92 &&
          bodySameRatio >= 0.85 &&
          erasedRatio <= 0.14 &&
          keptInkRatio >= 0.84 &&
          added >= 18 &&
          added >= erased * 1.4
        ) {
          return true;
        }
      }
      return false;
    };

    if (hasFlatBg) {
      if (checkSuperset(pInkCnt, cInkCnt, keptExact, keptAsInk, erasedInk, addedInk, headerInkErasedRatio, hPInk)) {
        return { relation: 'superset', headerSameRatio, bodySameRatio };
      }
      // Symmetric reverse check: `curr` is an incomplete subset of `prev` (teacher pressed Back / transient partial frame)
      if (checkSuperset(cInkCnt, pInkCnt, revKeptExact, revKeptAsInk, addedInk, erasedInk, headerInkAddedRatio, hCInk)) {
        return { relation: 'subset', headerSameRatio, bodySameRatio };
      }
      return { relation: 'different', headerSameRatio, bodySameRatio };
    }

    // Non-flat background (photo / gradient slide) fallback
    if (isBlockSupersetFallback(prevGray, currGray, headerSameRatio)) {
      return { relation: 'superset', headerSameRatio, bodySameRatio };
    }
    if (isBlockSupersetFallback(currGray, prevGray, headerSameRatio)) {
      return { relation: 'subset', headerSameRatio, bodySameRatio };
    }
    return { relation: 'different', headerSameRatio, bodySameRatio };
  }

  function isIncrementalBuild(prev, curr) {
    const cols = 10, rows = 6;
    const bw = Math.floor(SAMPLE_W / cols);
    const bh = Math.floor(SAMPLE_H / rows);
    let unchanged = 0, added = 0, replaced = 0;

    for (let by = 0; by < rows; by++) {
      for (let bx = 0; bx < cols; bx++) {
        let sad = 0, pSum = 0, cSum = 0;
        const cnt = bw * bh;
        for (let y = by * bh; y < (by + 1) * bh; y++) {
          const row = y * SAMPLE_W;
          for (let x = bx * bw; x < (bx + 1) * bw; x++) {
            const pv = prev[row + x], cv = curr[row + x];
            sad += Math.abs(pv - cv);
            pSum += pv;
            cSum += cv;
          }
        }
        if (sad / cnt < 4.5) { unchanged++; continue; }
        const pMean = pSum / cnt, cMean = cSum / cnt;
        let pVar = 0, cVar = 0;
        for (let y = by * bh; y < (by + 1) * bh; y++) {
          const row = y * SAMPLE_W;
          for (let x = bx * bw; x < (bx + 1) * bw; x++) {
            const dp = prev[row + x] - pMean, dc = curr[row + x] - cMean;
            pVar += dp * dp;
            cVar += dc * dc;
          }
        }
        pVar /= cnt;
        cVar /= cnt;
        if (pVar < 35 && cVar > pVar * 2.2 + 25) added++;
        else replaced++;
      }
    }
    return (unchanged / (cols * rows)) >= 0.52 && added >= 1 && replaced <= Math.max(3, added);
  }

  function isBlankOrSolidFrame(gray) {
    if (!gray || !gray.length) return true;
    let sum = 0;
    for (let i = 0; i < gray.length; i++) sum += gray[i];
    const mean = sum / gray.length;
    if (mean >= 18 && mean <= 244) return false;
    let sq = 0;
    for (let i = 0; i < gray.length; i++) {
      const d = gray[i] - mean;
      sq += d * d;
    }
    const std = Math.sqrt(sq / gray.length);
    return std < 4.5;
  }

  function findDuplicateSlideIndex(slides, gray, classroomMode, threshold) {
    const dupThresh = classroomMode ? Math.max(0.08, threshold * 0.70) : Math.min(0.026, threshold * 0.78);
    for (let i = 0; i < slides.length; i++) {
      const s = slides[i];
      if (!s || !s.gray) continue;
      if (classroomMode) {
        if (frameDiffScore(s.gray, gray, true) < dupThresh) return i;
      } else {
        const rel = analyzeSlideRelation(s.gray, gray);
        if (rel.relation === 'duplicate') return i;
        if (frameDiffScore(s.gray, gray, false) < dupThresh * 0.65) return i;
      }
    }
    return -1;
  }

  function sampleVideoGray(video, scratchCanvas) {
    const c = scratchCanvas || document.createElement('canvas');
    if (c.width !== SAMPLE_W) c.width = SAMPLE_W;
    if (c.height !== SAMPLE_H) c.height = SAMPLE_H;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, SAMPLE_W, SAMPLE_H);
    return rgbaToGray(ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data);
  }

  /**
   * Multi-signal detector for pre-class Windows desktop / wallpaper / blank / non-PPT screens.
   * Operates on an RGBA pixel buffer (typically 320x180) and distinguishes:
   *   1. Blank / solid / projector no-signal frames
   *   2. Windows taskbar + desktop shortcut icon column / colorful photo wallpaper
   */
  function analyzeFrameForDesktop(rgba, w, h) {
    if (!rgba || !w || !h) return { isNonPpt: false, reason: '', score: 0 };

    const getLum = (x, y) => {
      const p = (y * w + x) * 4;
      return (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    };

    // 1. Central content area statistics (exclude edges)
    const x0 = Math.floor(w * 0.10), x1 = Math.floor(w * 0.90);
    const y0 = Math.floor(h * 0.08), y1 = Math.floor(h * 0.90);
    let lumSum = 0, lumCnt = 0, satHighCnt = 0, edgeCnt = 0;
    const colorBins = new Uint32Array(64); // 2-bit R,G,B quantized dominant background check

    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const p = (y * w + x) * 4;
        const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
        const lum = (r * 77 + g * 150 + b * 29) >> 8;
        lumSum += lum;
        lumCnt++;
        const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
        if (maxC - minC > 48 && maxC > 60) satHighCnt++;
        const bin = ((r >> 6) << 4) | ((g >> 6) << 2) | (b >> 6);
        colorBins[bin]++;
        if (x + 1 < x1 && y + 1 < y1) {
          const lumR = getLum(x + 1, y);
          const lumD = getLum(x, y + 1);
          if (Math.abs(lum - lumR) + Math.abs(lum - lumD) > 28) edgeCnt++;
        }
      }
    }

    const meanLum = lumSum / Math.max(1, lumCnt);
    let sq = 0;
    for (let y = y0; y < y1; y += 2) {
      for (let x = x0; x < x1; x += 2) {
        const d = getLum(x, y) - meanLum;
        sq += d * d;
      }
    }
    const stdLum = Math.sqrt(sq / Math.max(1, ((y1 - y0) * (x1 - x0)) / 4));
    const edgeRatio = edgeCnt / Math.max(1, lumCnt);
    const highSatRatio = satHighCnt / Math.max(1, lumCnt);

    // Top-2 quantized color coverage (slides typically have >42% clean uniform background)
    let top1 = 0, top2 = 0;
    for (let i = 0; i < 64; i++) {
      const c = colorBins[i];
      if (c > top1) { top2 = top1; top1 = c; }
      else if (c > top2) top2 = c;
    }
    const flatBgRatio = (top1 + top2) / Math.max(1, lumCnt);

    if (stdLum < 5.0 || (edgeRatio < 0.0022 && (meanLum < 30 || meanLum > 235))) {
      return { isNonPpt: true, reason: '空白或纯色过渡画面', score: 0.95 };
    }

    // 2. Windows 10/11 Taskbar signature in bottom 3.2%..6.8% band
    const seamMinY = Math.max(2, Math.floor(h * 0.925));
    const seamMaxY = Math.min(h - 3, Math.floor(h * 0.972));
    let bestSeamY = -1;
    let bestSeamScore = 0;

    for (let y = seamMinY; y <= seamMaxY; y++) {
      let strongCols = 0;
      const sampleCols = w - 8;
      for (let x = 4; x < w - 4; x++) {
        const pAbove = ((y - 2) * w + x) * 4;
        const pBelow = ((y + 1) * w + x) * 4;
        const diff = Math.abs(rgba[pAbove] - rgba[pBelow]) +
          Math.abs(rgba[pAbove + 1] - rgba[pBelow + 1]) +
          Math.abs(rgba[pAbove + 2] - rgba[pBelow + 2]);
        if (diff > 28) strongCols++;
      }
      const ratio = strongCols / Math.max(1, sampleCols);
      if (ratio > bestSeamScore) {
        bestSeamScore = ratio;
        bestSeamY = y;
      }
    }

    let hasTaskbar = false;
    if (bestSeamY > 0 && bestSeamScore >= 0.68) {
      // Check horizontal smoothness of middle-right taskbar empty zone (x in 45%..78%)
      const midY = Math.min(h - 1, Math.floor((bestSeamY + h) / 2));
      const mx0 = Math.floor(w * 0.45), mx1 = Math.floor(w * 0.78);
      let midDiff = 0;
      for (let x = mx0 + 1; x < mx1; x++) {
        midDiff += Math.abs(getLum(x, midY) - getLum(x - 1, midY));
      }
      const midAvgDiff = midDiff / Math.max(1, mx1 - mx0 - 1);

      // Check icon/tray activity in left (0..25%) and right (86..99%) of taskbar
      let leftEdge = 0, rightEdge = 0;
      const lx1 = Math.floor(w * 0.25);
      const rx0 = Math.floor(w * 0.86);
      for (let y = bestSeamY + 1; y < h - 1; y++) {
        for (let x = 2; x < lx1; x++) {
          if (Math.abs(getLum(x, y) - getLum(x - 1, y)) > 20) leftEdge++;
        }
        for (let x = rx0; x < w - 2; x++) {
          if (Math.abs(getLum(x, y) - getLum(x - 1, y)) > 18) rightEdge++;
        }
      }
      const barH = Math.max(1, h - bestSeamY - 2);
      const leftDensity = leftEdge / Math.max(1, barH * lx1);
      const rightDensity = rightEdge / Math.max(1, barH * (w - rx0));

      if (midAvgDiff < 3.2 && (leftDensity > 0.04 || rightDensity > 0.05)) {
        hasTaskbar = true;
      }
    }

    // 3. Left-edge Windows desktop shortcut icon column check (x in 0..9%, y in 4..86%)
    let iconRowsActive = 0;
    const iconX1 = Math.max(8, Math.floor(w * 0.085));
    const slotH = Math.max(6, Math.floor(h * 0.09));
    for (let sy = Math.floor(h * 0.04); sy + slotH < Math.floor(h * 0.88); sy += slotH) {
      let edges = 0;
      for (let y = sy; y < sy + slotH; y++) {
        for (let x = 2; x < iconX1; x++) {
          if (Math.abs(getLum(x, y) - getLum(x - 1, y)) > 22) edges++;
        }
      }
      if (edges / Math.max(1, slotH * iconX1) > 0.09) iconRowsActive++;
    }

    if (hasTaskbar && iconRowsActive >= 3) {
      return { isNonPpt: true, reason: 'Windows 桌面与任务栏', score: 0.92 };
    }
    if (hasTaskbar && (highSatRatio > 0.32 || flatBgRatio < 0.36)) {
      return { isNonPpt: true, reason: '课前桌面壁纸 / 非全屏窗口', score: 0.86 };
    }
    if (hasTaskbar && bestSeamScore >= 0.82 && flatBgRatio < 0.55) {
      return { isNonPpt: true, reason: '非全屏桌面窗口（含任务栏）', score: 0.80 };
    }

    return { isNonPpt: false, reason: '', score: 0 };
  }

  /**
   * Layer 1 High-Resolution Visual Recognition (320x180 Sobel Edge-Map + Chromatic Pen Mask).
   * Immune to gradient/colored PPT templates, shaded callout boxes, dimmed bullets & H.264 drift.
   */
  function buildHighResSignature(rgba, w, h) {
    if (!rgba || !w || !h) return null;
    const total = w * h;
    const lum = new Uint8Array(total);
    const pen = new Uint8Array(total);

    for (let i = 0, p = 0; i < total; i++, p += 4) {
      const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
      lum[i] = (r * 77 + g * 150 + b * 29) >> 8;
      // Detect high-saturation red/pink/magenta/neon-yellow teacher pen/highlighter annotations
      if ((r > 175 && g < 95 && b < 95) || (r > 210 && g < 110 && b > 165) || (r > 220 && g > 220 && b < 75)) {
        pen[i] = 1;
      }
    }

    const edge = new Uint8Array(total);
    const hdrY = Math.floor(h * 0.17);
    const bodyEndY = Math.floor(h * 0.91); // exclude bottom 9% PowerPoint hover controls / page footers
    const x0 = Math.max(2, Math.floor(w * 0.025));
    const x1 = Math.min(w - 2, Math.floor(w * 0.975));

    let headerEdges = 0;
    let bodyEdges = 0;
    for (let y = 1; y < h - 1; y++) {
      const rowU = (y - 1) * w;
      const rowM = y * w;
      const rowD = (y + 1) * w;
      for (let x = 1; x < w - 1; x++) {
        const gx = -lum[rowU + x - 1] + lum[rowU + x + 1]
          - 2 * lum[rowM + x - 1] + 2 * lum[rowM + x + 1]
          - lum[rowD + x - 1] + lum[rowD + x + 1];
        const gy = -lum[rowU + x - 1] - 2 * lum[rowU + x] - lum[rowU + x + 1]
          + lum[rowD + x - 1] + 2 * lum[rowD + x] + lum[rowD + x + 1];
        const mag = Math.abs(gx) + Math.abs(gy);
        if (mag >= 72) {
          const idx = rowM + x;
          edge[idx] = pen[idx] ? 2 : 1; // 1 = normal slide edge, 2 = chromatic pen stroke edge
          if (x >= x0 && x < x1) {
            if (y < hdrY) headerEdges++;
            else if (y < bodyEndY && edge[idx] === 1) bodyEdges++;
          }
        }
      }
    }

    // 3x3 dilated edge map for +/-1px tolerance against H.264 macroblock / subpixel shifts
    const dilated = new Uint8Array(total);
    for (let y = 1; y < h - 1; y++) {
      const r0 = (y - 1) * w, r1 = y * w, r2 = (y + 1) * w;
      for (let x = 1; x < w - 1; x++) {
        if (edge[r1 + x]) {
          dilated[r0 + x - 1] = 1; dilated[r0 + x] = 1; dilated[r0 + x + 1] = 1;
          dilated[r1 + x - 1] = 1; dilated[r1 + x] = 1; dilated[r1 + x + 1] = 1;
          dilated[r2 + x - 1] = 1; dilated[r2 + x] = 1; dilated[r2 + x + 1] = 1;
        }
      }
    }

    return { w, h, hdrY, bodyEndY, x0, x1, edge, dilated, headerEdges, bodyEdges };
  }

  function buildRgbSignature(rgba, w, h) {
    if (!rgba || !w || !h) return null;
    const total = w * h;
    const rgb = new Uint8Array(total * 3);
    for (let i = 0, p = 0, q = 0; i < total; i++, p += 4, q += 3) {
      rgb[q] = rgba[p];
      rgb[q + 1] = rgba[p + 1];
      rgb[q + 2] = rgba[p + 2];
    }
    return { w, h, rgb };
  }

  function makeIgnoreBounds(w, h, ignoreRect) {
    if (!ignoreRect || !(ignoreRect.w > 0.005 && ignoreRect.h > 0.005)) return null;
    return {
      ix0: Math.max(0, Math.floor((ignoreRect.x || 0) * w)),
      iy0: Math.max(0, Math.floor((ignoreRect.y || 0) * h)),
      ix1: Math.min(w, Math.ceil(((ignoreRect.x || 0) + ignoreRect.w) * w)),
      iy1: Math.min(h, Math.ceil(((ignoreRect.y || 0) + ignoreRect.h) * h)),
    };
  }

  /**
   * RGB per-channel mean-drift-compensated frame comparison (inspired by MeowSaint/XJTU-PPT-Capture-Extension).
   * Cancels subtle H.264 brightness/color shifts (|bias_c| <= 8), detects chromatic formulas & highlights
   * that grayscale misses, and supports an optional normalized `ignoreRect` mask for floating widgets/watermarks.
   */
  function compareRgbDriftCompensated(sigA, sigB, opts) {
    if (!sigA || !sigB || !sigA.rgb || !sigB.rgb || sigA.w !== sigB.w || sigA.h !== sigB.h) {
      return { changedPct: 100, meanPct: 100, similarityPct: 0, hasLocalDetail: true, isSimilar: false, isReviewSimilar: false };
    }
    const { w, h } = sigA;
    const a = sigA.rgb, b = sigB.rgb;
    const ig = makeIgnoreBounds(w, h, opts && opts.ignoreRect);
    const bodyEndY = Math.floor(h * 0.93); // ignore bottom 7% PowerPoint hover bar

    let sumR = 0, sumG = 0, sumB = 0, count = 0;
    for (let y = 0; y < bodyEndY; y++) {
      for (let x = 0; x < w; x++) {
        if (ig && x >= ig.ix0 && x < ig.ix1 && y >= ig.iy0 && y < ig.iy1) continue;
        const q = (y * w + x) * 3;
        sumR += a[q] - b[q];
        sumG += a[q + 1] - b[q + 1];
        sumB += a[q + 2] - b[q + 2];
        count++;
      }
    }
    if (count === 0) {
      return { changedPct: 0, meanPct: 0, similarityPct: 100, hasLocalDetail: false, isSimilar: true, isReviewSimilar: true };
    }

    let biasR = sumR / count;
    let biasG = sumG / count;
    let biasB = sumB / count;
    if (Math.abs(biasR) > 8) biasR = 0;
    if (Math.abs(biasG) > 8) biasG = 0;
    if (Math.abs(biasB) > 8) biasB = 0;

    let changed = 0;
    let totalAbs = 0;
    let strongDetailCount = 0;
    for (let y = 0; y < bodyEndY; y++) {
      for (let x = 0; x < w; x++) {
        if (ig && x >= ig.ix0 && x < ig.ix1 && y >= ig.iy0 && y < ig.iy1) continue;
        const q = (y * w + x) * 3;
        const dr = Math.abs(a[q] - b[q] - biasR);
        const dg = Math.abs(a[q + 1] - b[q + 1] - biasG);
        const db = Math.abs(a[q + 2] - b[q + 2] - biasB);
        const maxD = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
        if (maxD >= 24) changed++;
        if (maxD >= 52) strongDetailCount++;
        totalAbs += dr + dg + db;
      }
    }

    const changedPct = (changed * 100) / count;
    const meanPct = (totalAbs * 100) / (count * 765);
    const similarityPct = Math.max(0, Math.min(100, Math.round((100 - changedPct) * 10) / 10));
    const thresh = (opts && typeof opts.thresholdPct === 'number') ? opts.thresholdPct : 1.5;
    const reviewThresh = (opts && typeof opts.reviewThresholdPct === 'number') ? opts.reviewThresholdPct : 3.2;
    const hasLocalDetail = strongDetailCount >= 18;
    const isSimilar = changedPct < thresh && meanPct < Math.max(0.32, thresh / 2);
    const isReviewSimilar = changedPct < reviewThresh && meanPct < Math.max(0.75, reviewThresh / 2);

    return { changedPct, meanPct, similarityPct, hasLocalDetail, isSimilar, isReviewSimilar };
  }

  function isLowChangeRgb(sig, ignoreRect) {
    if (!sig || !sig.rgb) return false;
    const { w, h, rgb } = sig;
    const ig = makeIgnoreBounds(w, h, ignoreRect);
    let sumR = 0, sumG = 0, sumB = 0, cnt = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (ig && x >= ig.ix0 && x < ig.ix1 && y >= ig.iy0 && y < ig.iy1) continue;
        const q = (y * w + x) * 3;
        sumR += rgb[q]; sumG += rgb[q + 1]; sumB += rgb[q + 2];
        cnt++;
      }
    }
    if (!cnt) return true;
    const mr = sumR / cnt, mg = sumG / cnt, mb = sumB / cnt;
    let flat = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (ig && x >= ig.ix0 && x < ig.ix1 && y >= ig.iy0 && y < ig.iy1) continue;
        const q = (y * w + x) * 3;
        if (Math.abs(rgb[q] - mr) <= 8 && Math.abs(rgb[q + 1] - mg) <= 8 && Math.abs(rgb[q + 2] - mb) <= 8) {
          flat++;
        }
      }
    }
    return (flat / cnt) >= 0.945;
  }

  function compareHighResEdges(sigA, sigB, ignoreRect) {
    if (!sigA || !sigB || sigA.w !== sigB.w || sigA.h !== sigB.h) {
      return { relation: 'different', headerSym: 0, headerRecallAB: 0, headerRecallBA: 0, bodyRecallAB: 0, bodyRecallBA: 0 };
    }
    const { w, h, hdrY, bodyEndY, x0, x1 } = sigA;
    const ig = makeIgnoreBounds(w, h, ignoreRect);
    const eA = sigA.edge, dA = sigA.dilated;
    const eB = sigB.edge, dB = sigB.dilated;

    let hA = 0, hAMatch = 0, hB = 0, hBMatch = 0;
    let bA = 0, bAMatch = 0, bB = 0, bBMatch = 0;

    for (let y = 1; y < bodyEndY; y++) {
      const row = y * w;
      const isHdr = y < hdrY;
      for (let x = x0; x < x1; x++) {
        if (ig && x >= ig.ix0 && x < ig.ix1 && y >= ig.iy0 && y < ig.iy1) continue;
        const idx = row + x;
        const va = eA[idx];
        const vb = eB[idx];
        if (isHdr) {
          if (va === 1) { hA++; if (dB[idx]) hAMatch++; }
          if (vb === 1) { hB++; if (dA[idx]) hBMatch++; }
        } else {
          if (va === 1) { bA++; if (dB[idx]) bAMatch++; }
          if (vb === 1) { bB++; if (dA[idx]) bBMatch++; }
        }
      }
    }

    const headerRecallAB = hA >= 30 ? (hAMatch / hA) : 1;
    const headerRecallBA = hB >= 30 ? (hBMatch / hB) : 1;
    const headerSym = Math.min(headerRecallAB, headerRecallBA);
    const bodyRecallAB = bA > 0 ? (bAMatch / bA) : 1;
    const bodyRecallBA = bB > 0 ? (bBMatch / bB) : 1;
    const edgeGrowth = bB / Math.max(1, bA);

    // 1. High-resolution structural duplicate (immune to gradient/brightness/pen/bottom-hover jitter)
    if (headerSym >= 0.86 && bodyRecallAB >= 0.86 && bodyRecallBA >= 0.86) {
      return { relation: 'duplicate', headerSym, headerRecallAB, headerRecallBA, bodyRecallAB, bodyRecallBA, bA, bB };
    }

    // 2. High-resolution animation superset (A = partial first-half, B = complete slide)
    // Edge recall divides strictly by actual ink/text edges (never by white background), so distinct slides never false-merge!
    if (headerRecallAB >= 0.80) {
      if (bA < 120 && bB >= bA + 140 && headerSym >= 0.84) {
        return { relation: 'superset', headerSym, headerRecallAB, headerRecallBA, bodyRecallAB, bodyRecallBA, bA, bB };
      }
      if (bA >= 40 && bodyRecallAB >= 0.86 && bodyRecallBA <= bodyRecallAB - 0.06 && bB >= bA + 55) {
        return { relation: 'superset', headerSym, headerRecallAB, headerRecallBA, bodyRecallAB, bodyRecallBA, bA, bB };
      }
      if (bA >= 40 && bodyRecallAB >= 0.80 && bodyRecallBA <= bodyRecallAB - 0.08 && bB >= bA + 100) {
        return { relation: 'superset', headerSym, headerRecallAB, headerRecallBA, bodyRecallAB, bodyRecallBA, bA, bB };
      }
    }

    // 3. Reverse subset (A is already complete, B is incomplete back-click)
    if (headerRecallBA >= 0.80) {
      if (bB < 120 && bA >= bB + 140 && headerSym >= 0.84) {
        return { relation: 'subset', headerSym, headerRecallAB, headerRecallBA, bodyRecallAB, bodyRecallBA, bA, bB };
      }
      if (bB >= 40 && bodyRecallBA >= 0.86 && bodyRecallAB <= bodyRecallBA - 0.06 && bA >= bB + 55) {
        return { relation: 'subset', headerSym, headerRecallAB, headerRecallBA, bodyRecallAB, bodyRecallBA, bA, bB };
      }
      if (bB >= 40 && bodyRecallBA >= 0.80 && bodyRecallAB <= bodyRecallBA - 0.08 && bA >= bB + 100) {
        return { relation: 'subset', headerSym, headerRecallAB, headerRecallBA, bodyRecallAB, bodyRecallBA, bA, bB };
      }
    }

    // 4. Ambiguous / suspected animation pair -> route to Layer 2 Local Offline OCR text check!
    const hdrSimilar = headerRecallAB >= 0.68 || headerRecallBA >= 0.68;
    const maxBodyRec = Math.max(bodyRecallAB, bodyRecallBA);
    if ((hdrSimilar && maxBodyRec >= 0.40) || maxBodyRec >= 0.62 || (headerSym >= 0.82 && (edgeGrowth >= 1.15 || edgeGrowth <= 0.87))) {
      return { relation: 'suspect', headerSym, headerRecallAB, headerRecallBA, bodyRecallAB, bodyRecallBA, bA, bB };
    }

    return { relation: 'different', headerSym, headerRecallAB, headerRecallBA, bodyRecallAB, bodyRecallBA, bA, bB };
  }

  /**
   * Layer 2 Local Offline OCR Text Normalization & Subset/Duplicate Recognition.
   * Compares body text independently of shared title headers so two distinct slides
   * with the same section heading are NEVER falsely merged, while partial->complete
   * animation builds merge with semantic certainty even across mask/color/template shifts.
   */
  function normalizeOcrBlock(text) {
    const raw = String(text || '');
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, ''))
      .filter((l) => l.length >= 2);
    const clean = lines.join('');
    const tokens = new Set();

    // Extract CJK character bigrams (resilient to 10-15% OCR single-char typos!) + ASCII words/numbers
    const cjkRuns = clean.match(/[\u4e00-\u9fff]+/g) || [];
    for (const run of cjkRuns) {
      if (run.length === 1) {
        tokens.add(run);
      } else {
        for (let i = 0; i < run.length - 1; i++) tokens.add(run.slice(i, i + 2));
      }
    }
    const asciiRuns = raw.toLowerCase().match(/[a-z0-9]{2,}/g) || [];
    for (const w of asciiRuns) tokens.add(w);

    // Also include single CJK characters when total text is very short (< 14 chars)
    const chars = new Set(clean.split(''));
    return { clean, len: clean.length, lines, tokens, chars };
  }

  function tokenContainment(a, b) {
    if (!a || !b) return 0;
    const useChars = a.tokens.size < 5;
    const setA = useChars ? a.chars : a.tokens;
    const setB = useChars ? b.chars : b.tokens;
    if (setA.size === 0) return 0;
    let hit = 0;
    for (const t of setA) {
      if (setB.has(t)) hit++;
    }
    return hit / setA.size;
  }

  function normalizeOcrPayload(payload) {
    if (!payload) return { header: normalizeOcrBlock(''), body: normalizeOcrBlock(''), full: normalizeOcrBlock('') };
    if (typeof payload === 'string') {
      const split = payload.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const headerText = split.length > 1 ? split[0] : '';
      const bodyText = split.length > 1 ? split.slice(1).join('\n') : payload;
      return {
        header: normalizeOcrBlock(headerText),
        body: normalizeOcrBlock(bodyText),
        full: normalizeOcrBlock(payload),
      };
    }
    const hText = payload.headerText || '';
    const bText = payload.bodyText || '';
    const fText = payload.fullText || `${hText}\n${bText}`.trim();
    return {
      header: normalizeOcrBlock(hText),
      body: normalizeOcrBlock(bText),
      full: normalizeOcrBlock(fText),
    };
  }

  function compareOcrSlideTexts(ocrA, ocrB, visualHint) {
    const a = normalizeOcrPayload(ocrA);
    const b = normalizeOcrPayload(ocrB);
    const lenA = a.body.len;
    const lenB = b.body.len;
    const containAB = tokenContainment(a.body, b.body);
    const containBA = tokenContainment(b.body, a.body);
    const hdrAB = tokenContainment(a.header, b.header);
    const hdrBA = tokenContainment(b.header, a.header);
    const hdrMatch = (a.header.len >= 3 && b.header.len >= 3)
      ? Math.max(hdrAB, hdrBA) >= 0.55
      : Boolean(!visualHint || visualHint.headerSym >= 0.78 || visualHint.headerSameRatio >= 0.88);

    // 1. Duplicate slide (same body text even if pen annotations / floating widgets / colors changed)
    if (lenA >= 6 && lenB >= 6 && containAB >= 0.78 && containBA >= 0.78) {
      return { relation: 'duplicate', containAB, containBA, lenA, lenB };
    }

    // 2. Animation superset (A = partial first-half, B = complete version)
    if (hdrMatch) {
      // Title-only / very sparse body -> populated body
      if (lenA < 10 && lenB >= lenA + 12 && (a.header.len >= 3 ? hdrAB >= 0.60 : Boolean(visualHint && visualHint.headerSym >= 0.84))) {
        return { relation: 'superset', containAB, containBA, lenA, lenB };
      }
      // Partial body text contained in fuller body text
      if (lenA >= 6 && lenB >= lenA + 5 && containAB >= 0.70 && containBA <= containAB - 0.08) {
        return { relation: 'superset', containAB, containBA, lenA, lenB };
      }
      // High-overlap near-superset where B clearly has substantially more text (handles heavier OCR noise)
      if (lenA >= 12 && lenB >= Math.round(lenA * 1.28) && containAB >= 0.64 && containBA <= 0.68) {
        return { relation: 'superset', containAB, containBA, lenA, lenB };
      }
    }

    // 3. Reverse subset (A is already complete, B is incomplete back-click)
    if (hdrMatch) {
      if (lenB < 10 && lenA >= lenB + 12 && (b.header.len >= 3 ? hdrBA >= 0.60 : Boolean(visualHint && visualHint.headerSym >= 0.84))) {
        return { relation: 'subset', containAB, containBA, lenA, lenB };
      }
      if (lenB >= 6 && lenA >= lenB + 5 && containBA >= 0.70 && containAB <= containBA - 0.08) {
        return { relation: 'subset', containAB, containBA, lenA, lenB };
      }
      if (lenB >= 12 && lenA >= Math.round(lenB * 1.28) && containBA >= 0.64 && containAB <= 0.68) {
        return { relation: 'subset', containAB, containBA, lenA, lenB };
      }
    }

    return { relation: 'different', containAB, containBA, lenA, lenB };
  }

  function findOcrSuspectIndices(slides) {
    const idxSet = new Set();
    const pairs = [];
    if (!slides || slides.length <= 1) return { indices: [], pairs: [] };

    for (let i = 0; i < slides.length; i++) {
      const a = slides[i];
      if (!a || a.autoFiltered) continue;
      // Check adjacent slide and up to 5 slides ahead (catches back-flips / interleaved animations)
      for (let j = i + 1; j < Math.min(slides.length, i + 6); j++) {
        const b = slides[j];
        if (!b || b.autoFiltered) continue;
        const isAdjacent = (j === i + 1);
        let isSuspect = false;
        if (isAdjacent) {
          const dt = Math.abs((b.captureSec ?? b.startSec ?? 0) - (a.captureSec ?? a.startSec ?? 0));
          const aDur = Math.max(0, (a.endSec || 0) - (a.startSec || 0));
          if (dt <= 12 || aDur <= 5) isSuspect = true;
        }
        if (!isSuspect && a.hiResSig && b.hiResSig) {
          const er = compareHighResEdges(a.hiResSig, b.hiResSig);
          if (er.relation !== 'different') isSuspect = true;
          else if (isAdjacent && (er.headerSym >= 0.72 || Math.max(er.bodyRecallAB, er.bodyRecallBA) >= 0.34)) isSuspect = true;
        } else if (!isSuspect && a.gray && b.gray) {
          const pr = analyzeSlideRelation(a.gray, b.gray);
          if (pr.relation !== 'different' || (isAdjacent && pr.headerSameRatio >= 0.84) || pr.headerSameRatio >= 0.90) {
            isSuspect = true;
          }
        }
        if (!isSuspect && isAdjacent && a.gray && b.gray) {
          const sh = compareShiftedSlide(a.gray, b.gray, { shortInterval: true });
          if (sh.relation !== 'different' || Math.max(sh.edgeRecallAB, sh.edgeRecallBA) >= 0.62) {
            isSuspect = true;
          }
        }
        if (isSuspect) {
          idxSet.add(i);
          idxSet.add(j);
          pairs.push([i, j]);
        }
      }
    }
    return { indices: Array.from(idxSet).sort((x, y) => x - y), pairs };
  }

  function consolidateSlidesWithOcr(slides, ocrMap, opts) {
    if (!slides || slides.length <= 1 || !ocrMap) return { slides: slides || [], ocrMergedCount: 0, ocrDuplicateCount: 0 };
    const mergeAnimations = !opts || opts.mergeAnimations !== false;
    const globalDedup = !opts || opts.globalDedup !== false;

    const getOcr = (s) => (s && (s._ocrKey !== undefined ? ocrMap[s._ocrKey] : ocrMap[s.id])) || s.ocrData || null;
    const getVisualHint = (a, b) => {
      if (a.hiResSig && b.hiResSig) return compareHighResEdges(a.hiResSig, b.hiResSig);
      if (a.gray && b.gray) return analyzeSlideRelation(a.gray, b.gray);
      return null;
    };
    const adoptFinal = (target, src, isAnim) => {
      target.gray = src.gray || target.gray;
      target.hiResSig = src.hiResSig || target.hiResSig;
      target.endSec = Math.max(target.endSec || 0, src.endSec || 0);
      target.captureSec = src.captureSec;
      if (isAnim) target.mergedSteps = (target.mergedSteps || 1) + (src.mergedSteps || 1);
      if (src.jpgDataUrl) { target.jpgDataUrl = src.jpgDataUrl; target.width = src.width; target.height = src.height; }
      if (src.pngDataUrl) target.pngDataUrl = src.pngDataUrl;
      target.ocrData = getOcr(src) || target.ocrData;
      if (src._ocrKey !== undefined) target._ocrKey = src._ocrKey;
    };

    const pptOnly = slides.filter((s) => !s.autoFiltered);
    const deskOnly = slides.filter((s) => s.autoFiltered);
    let ocrMergedCount = 0;
    let ocrDuplicateCount = 0;

    const unique = [];
    for (const curr of pptOnly) {
      const currOcr = getOcr(curr);
      if (!currOcr) {
        unique.push(curr);
        continue;
      }
      let handled = false;
      // Check duplicates within last 8 slides, but restrict non-adjacent superset/subset strictly to tight nearby window (<= 2 slides & <= 90s)
      const minJ = Math.max(0, unique.length - 8);
      for (let j = unique.length - 1; j >= minJ; j--) {
        const prev = unique[j];
        const prevOcr = getOcr(prev);
        if (!prevOcr) continue;
        const rel = compareOcrSlideTexts(prevOcr, currOcr, getVisualHint(prev, curr));
        if (globalDedup && rel.relation === 'duplicate') {
          if (j === unique.length - 1 && rel.lenB >= rel.lenA) adoptFinal(prev, curr, false);
          else prev.endSec = Math.max(prev.endSec || 0, curr.endSec || 0);
          ocrDuplicateCount++;
          handled = true;
          break;
        }
        const withinNearWindow = (unique.length - 1 - j) <= 2 && Math.abs((curr.startSec || 0) - (prev.endSec || prev.startSec || 0)) <= 90;
        if (mergeAnimations && withinNearWindow && rel.relation === 'superset') {
          adoptFinal(prev, curr, true);
          ocrMergedCount++;
          handled = true;
          break;
        }
        if (mergeAnimations && withinNearWindow && rel.relation === 'subset') {
          prev.endSec = Math.max(prev.endSec || 0, curr.endSec || 0);
          prev.mergedSteps = (prev.mergedSteps || 1) + 1;
          ocrMergedCount++;
          handled = true;
          break;
        }
      }
      if (!handled) unique.push(curr);
    }

    const combined = [...unique, ...deskOnly].sort((a, b) => (a.startSec || 0) - (b.startSec || 0));
    return { slides: combined, ocrMergedCount, ocrDuplicateCount };
  }

  /**
   * Post-scan Smart Review Suggestion Engine (inspired by MeowSaint/XJTU-PPT-Capture-Extension):
   * Surfaces residual similar/partial-animation pairs, 15s dense capture bursts, and near-blank frames
   * for fast interactive side-by-side cleanup in the Review Workbench.
   */
  function findReviewSuggestions(slides, opts) {
    const ignoreRect = (opts && opts.ignoreRect) || null;
    const similarPairs = [];
    const denseBursts = [];
    const lowChangeIndices = [];
    if (!slides || !slides.length) return { similarPairs, denseBursts, lowChangeIndices };

    const activeIdx = [];
    for (let i = 0; i < slides.length; i++) {
      const s = slides[i];
      if (!s || s.selected === false || s.autoFiltered) continue;
      activeIdx.push(i);
      if (s.rgbSig && isLowChangeRgb(s.rgbSig, ignoreRect)) {
        lowChangeIndices.push(i);
      }
    }

    // 1. Detect suspected residual similar / partial->complete pairs among adjacent & near-adjacent active slides
    for (let ai = 0; ai < activeIdx.length - 1; ai++) {
      const i = activeIdx[ai];
      const a = slides[i];
      const maxAj = Math.min(activeIdx.length, ai + 3);
      for (let aj = ai + 1; aj < maxAj; aj++) {
        const j = activeIdx[aj];
        const b = slides[j];
        const isAdj = aj === ai + 1;

        let rgbInfo = null;
        if (a.rgbSig && b.rgbSig) {
          rgbInfo = compareRgbDriftCompensated(a.rgbSig, b.rgbSig, { ignoreRect, thresholdPct: 1.5, reviewThresholdPct: 4.5 });
        }
        const pxRel = (a.gray && b.gray) ? analyzeSlideRelation(a.gray, b.gray) : { relation: 'different', headerSameRatio: 0, bodySameRatio: 0 };

        let reason = '';
        let recommended = 'keep-after';
        let similarityPct = rgbInfo ? rgbInfo.similarityPct : Math.round((pxRel.bodySameRatio || 0) * 1000) / 10;

        if (rgbInfo && rgbInfo.isSimilar) {
          reason = `RGB 高度相似（相似度 ${rgbInfo.similarityPct}%）`;
          recommended = (b.edgeCount || 0) >= (a.edgeCount || 0) ? 'keep-after' : 'keep-before';
        } else if (pxRel.relation === 'duplicate' || pxRel.relation === 'superset' || pxRel.relation === 'subset') {
          reason = pxRel.relation === 'subset' ? '后页疑似不完整（建议保留前页）' : '疑似动画半页 → 完整终版';
          recommended = pxRel.relation === 'subset' ? 'keep-before' : 'keep-after';
        } else if (rgbInfo && rgbInfo.isReviewSimilar && (isAdj || pxRel.headerSameRatio >= 0.90)) {
          reason = `画面变化微小（RGB 变化 ${rgbInfo.changedPct.toFixed(1)}%）`;
          recommended = (b.edgeCount || 0) >= (a.edgeCount || 0) ? 'keep-after' : 'keep-before';
        } else if (isAdj && pxRel.headerSameRatio >= 0.90 && rgbInfo && rgbInfo.changedPct < 14 && (b.edgeCount || 0) > (a.edgeCount || 0) * 1.12) {
          reason = '同标题且后页内容显著增加（疑似多步动画）';
          recommended = 'keep-after';
        } else if (isAdj && pxRel.headerSameRatio >= 0.90 && rgbInfo && rgbInfo.changedPct < 14 && (a.edgeCount || 0) > (b.edgeCount || 0) * 1.12) {
          reason = '同标题且前页内容更完整（疑似回翻半页）';
          recommended = 'keep-before';
        } else if (isAdj && a.gray && b.gray) {
          const sh = compareShiftedSlide(a.gray, b.gray, { ignoreRect, shortInterval: true });
          if (sh.relation === 'duplicate' || (Math.min(sh.edgeRecallAB, sh.edgeRecallBA) >= 0.74 && sh.overlapFrac >= 0.60)) {
            reason = `疑似页面微移/换页过渡重复（偏移 ${sh.dx},${sh.dy}）`;
            recommended = 'keep-after';
            similarityPct = Math.round(Math.min(sh.edgeRecallAB, sh.edgeRecallBA) * 1000) / 10;
          }
        }

        if (reason) {
          similarPairs.push({ idxA: i, idxB: j, reason, recommended, similarityPct });
          break; // pair each slide `i` with its closest match first
        }
      }
    }

    // 2. Detect dense capture bursts (>= 5 active slides within 15 seconds)
    let start = 0;
    for (let end = 0; end < activeIdx.length; end++) {
      const tEnd = slides[activeIdx[end]].captureSec ?? slides[activeIdx[end]].startSec ?? 0;
      while (start < end && (tEnd - (slides[activeIdx[start]].captureSec ?? slides[activeIdx[start]].startSec ?? 0)) > 15) {
        start++;
      }
      if (end - start + 1 >= 5) {
        const prevBurst = denseBursts[denseBursts.length - 1];
        const sIdx = activeIdx[start], eIdx = activeIdx[end];
        if (prevBurst && prevBurst.endIdx >= sIdx) {
          prevBurst.endIdx = eIdx;
          prevBurst.count = end - start + 1;
        } else {
          denseBursts.push({ startIdx: sIdx, endIdx: eIdx, count: end - start + 1 });
        }
      }
    }

    return { similarPairs, denseBursts, lowChangeIndices };
  }

  // --- SOTA Perceptual Hash (64-bit 2D-DCT pHash) + Structural Similarity (SSIM) + Active-Tile Containment ---
  const DCT_COS = (() => {
    const t = Array.from({ length: 8 }, () => new Float32Array(32));
    for (let u = 0; u < 8; u++) {
      for (let x = 0; x < 32; x++) {
        t[u][x] = Math.cos(((2 * x + 1) * u * Math.PI) / 64);
      }
    }
    return t;
  })();

  function computePHash64(gray) {
    if (!gray || gray.length < FRAME_BYTES) return [0, 0];
    // Downsample active slide area (y in [0..82], x in [4..156]) to 32x32
    const small = new Float32Array(32 * 32);
    const xStart = 4, xSpan = SAMPLE_W - 8;
    const ySpan = 82;
    for (let sy = 0; sy < 32; sy++) {
      const y0 = Math.floor((sy * ySpan) / 32);
      const y1 = Math.max(y0 + 1, Math.floor(((sy + 1) * ySpan) / 32));
      for (let sx = 0; sx < 32; sx++) {
        const x0 = xStart + Math.floor((sx * xSpan) / 32);
        const x1 = xStart + Math.max(Math.floor((sx * xSpan) / 32) + 1, Math.floor(((sx + 1) * xSpan) / 32));
        let sum = 0, cnt = 0;
        for (let y = y0; y < y1; y++) {
          const row = y * SAMPLE_W;
          for (let x = x0; x < x1; x++) { sum += gray[row + x]; cnt++; }
        }
        small[sy * 32 + sx] = sum / Math.max(1, cnt);
      }
    }

    // Separable 2D-DCT (only top-left 8x8 low-frequency coefficients)
    const tmp = new Float32Array(32 * 8);
    for (let y = 0; y < 32; y++) {
      const row = y * 32;
      for (let u = 0; u < 8; u++) {
        let s = 0;
        const cu = DCT_COS[u];
        for (let x = 0; x < 32; x++) s += small[row + x] * cu[x];
        tmp[y * 8 + u] = s;
      }
    }
    const coeffs = new Float32Array(64);
    for (let v = 0; v < 8; v++) {
      const cv = DCT_COS[v];
      for (let u = 0; u < 8; u++) {
        let s = 0;
        for (let y = 0; y < 32; y++) s += tmp[y * 8 + u] * cv[y];
        coeffs[v * 8 + u] = s;
      }
    }

    // Median of the 63 AC coefficients (skip DC at index 0)
    const ac = Array.from(coeffs.subarray(1)).sort((a, b) => a - b);
    const med = ac[31];
    let hi = 0, lo = 0;
    for (let i = 1; i < 64; i++) {
      if (coeffs[i] > med) {
        if (i < 32) hi |= (1 << i);
        else lo |= (1 << (i - 32));
      }
    }
    return [hi >>> 0, lo >>> 0];
  }

  function popcount32(x) {
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  }

  function pHashHamming(hA, hB) {
    if (!hA || !hB) return 64;
    return popcount32((hA[0] ^ hB[0]) >>> 0) + popcount32((hA[1] ^ hB[1]) >>> 0);
  }

  /**
   * Computes Wang-Bovik SSIM on 8x8 tiles across header & body plus Active-Tile Content Containment:
   * detects BOTH structural duplicates (SSIM >= 0.935) AND partial->complete multi-step animations
   * even under H.264 compression jitter, dimmed bullets, or partial callout overlays!
   */
  function computeBodySSIM(grayA, grayB, ignoreRect) {
    if (!grayA || !grayB || grayA.length < FRAME_BYTES || grayB.length < FRAME_BYTES) {
      return { relation: 'different', headerSSIM: 0, meanSSIM: 0, keptTileSSIM_AB: 0, keptTileSSIM_BA: 0, activeA: 0, activeB: 0 };
    }
    const C1 = 6.5025;
    const C2 = 58.5225;
    const ig = makeIgnoreBounds(SAMPLE_W, SAMPLE_H, ignoreRect);

    const tileStats = (x0, y0, tw, th) => {
      let sA = 0, sB = 0, cnt = 0;
      for (let y = y0; y < y0 + th; y++) {
        const row = y * SAMPLE_W;
        for (let x = x0; x < x0 + tw; x++) {
          if (ig && x >= ig.ix0 && x < ig.ix1 && y >= ig.iy0 && y < ig.iy1) continue;
          sA += grayA[row + x];
          sB += grayB[row + x];
          cnt++;
        }
      }
      if (cnt < 8) return null;
      const mA = sA / cnt, mB = sB / cnt;
      let vA = 0, vB = 0, cov = 0;
      for (let y = y0; y < y0 + th; y++) {
        const row = y * SAMPLE_W;
        for (let x = x0; x < x0 + tw; x++) {
          if (ig && x >= ig.ix0 && x < ig.ix1 && y >= ig.iy0 && y < ig.iy1) continue;
          const dA = grayA[row + x] - mA;
          const dB = grayB[row + x] - mB;
          vA += dA * dA;
          vB += dB * dB;
          cov += dA * dB;
        }
      }
      vA /= cnt;
      vB /= cnt;
      cov /= cnt;
      const ssim = ((2 * mA * mB + C1) * (2 * cov + C2)) / ((mA * mA + mB * mB + C1) * (vA + vB + C2));
      return { ssim, vA, vB };
    };

    // Header strip (y: 0..14)
    let hSum = 0, hCnt = 0;
    for (let x = 4; x + 12 <= SAMPLE_W - 4; x += 12) {
      const st = tileStats(x, 1, 12, 13);
      if (st) { hSum += st.ssim; hCnt++; }
    }
    const headerSSIM = hCnt > 0 ? hSum / hCnt : 1;

    // Body micro-tiles (8x4 horizontal strips across y: 15..83, x: 4..156)
    // Using 4px tile height prevents tightly-spaced PPT bullet lines from bleeding across tile boundaries!
    let bSum = 0, bCnt = 0;
    const simsOnA = [];
    const simsOnB = [];
    for (let y = 15; y + 4 <= 83; y += 4) {
      for (let x = 4; x + 8 <= SAMPLE_W - 4; x += 8) {
        const st = tileStats(x, y, 8, 4);
        if (!st) continue;
        bSum += st.ssim;
        bCnt++;
        if (st.vA >= 24) simsOnA.push(st.ssim);
        if (st.vB >= 24) simsOnB.push(st.ssim);
      }
    }
    const meanSSIM = bCnt > 0 ? bSum / bCnt : 1;

    const trimmedMean = (arr) => {
      if (!arr.length) return 1;
      const sorted = arr.slice().sort((a, b) => a - b);
      const drop = Math.min(Math.floor(sorted.length * 0.15), Math.max(0, sorted.length - 2));
      let s = 0;
      for (let i = drop; i < sorted.length; i++) s += sorted[i];
      return s / Math.max(1, sorted.length - drop);
    };

    const activeA = simsOnA.length;
    const activeB = simsOnB.length;
    const keptTileSSIM_AB = trimmedMean(simsOnA);
    const keptTileSSIM_BA = trimmedMean(simsOnB);
    const highSimFracAB = activeA > 0 ? simsOnA.filter((v) => v >= 0.78).length / activeA : 1;
    const highSimFracBA = activeB > 0 ? simsOnB.filter((v) => v >= 0.78).length / activeB : 1;
    const maxActiveTol = Math.max(4, Math.round(Math.max(activeA, activeB) * 0.08));

    // 1. Structural duplicate (handles H.264 compression, cursor, laser, subtle color/pen drift)
    if (headerSSIM >= 0.92 && meanSSIM >= 0.935 && Math.abs(activeA - activeB) <= maxActiveTol && highSimFracAB >= 0.85 && highSimFracBA >= 0.85) {
      return { relation: 'duplicate', headerSSIM, meanSSIM, keptTileSSIM_AB, keptTileSSIM_BA, activeA, activeB };
    }

    // 2. Active-Tile Content Containment superset (A = partial first-half, B = complete slide)
    if (headerSSIM >= 0.88 && activeB >= activeA + 5) {
      if (activeA === 0 && activeB >= 6) {
        return { relation: 'superset', headerSSIM, meanSSIM, keptTileSSIM_AB, keptTileSSIM_BA, activeA, activeB };
      }
      if (activeA >= 1 && keptTileSSIM_AB >= 0.86 && highSimFracAB >= 0.76) {
        return { relation: 'superset', headerSSIM, meanSSIM, keptTileSSIM_AB, keptTileSSIM_BA, activeA, activeB };
      }
    }

    // 3. Reverse subset (A is already complete, B is incomplete back-click)
    if (headerSSIM >= 0.88 && activeA >= activeB + 5) {
      if (activeB === 0 && activeA >= 6) {
        return { relation: 'subset', headerSSIM, meanSSIM, keptTileSSIM_AB, keptTileSSIM_BA, activeA, activeB };
      }
      if (activeB >= 1 && keptTileSSIM_BA >= 0.86 && highSimFracBA >= 0.76) {
        return { relation: 'subset', headerSSIM, meanSSIM, keptTileSSIM_AB, keptTileSSIM_BA, activeA, activeB };
      }
    }

    return { relation: 'different', headerSSIM, meanSSIM, keptTileSSIM_AB, keptTileSSIM_BA, activeA, activeB };
  }

  /**
   * Translation-Invariant Shifted-Slide Deduplication:
   * Detects when two slides have identical content shifted by (dx, dy) pixels (e.g., PPT Push/Slide
   * transition frame, PDF slight scroll, window nudge, or toolbar pop-up).
   * Uses 1D Sobel row/column projection cross-correlation + 2D local refinement, then verifies strictly
   * on aligned ink/text edges (never empty white background) plus 8x8 local block consistency.
   */
  function compareShiftedSlide(grayA, grayB, opts) {
    const empty = { relation: 'different', dx: 0, dy: 0, edgeRecallAB: 0, edgeRecallBA: 0, shiftedDiff: 1, overlapFrac: 0, changedBlocks: 99 };
    if (!grayA || !grayB || grayA.length < FRAME_BYTES || grayB.length < FRAME_BYTES) return empty;

    const shortInterval = Boolean(opts && opts.shortInterval);
    const maxShiftX = (opts && opts.maxShiftX) || (shortInterval ? 22 : 16);
    const maxShiftY = (opts && opts.maxShiftY) || (shortInterval ? 18 : 14);
    const ig = makeIgnoreBounds(SAMPLE_W, SAMPLE_H, opts && opts.ignoreRect);

    const bx0 = 4, bx1 = SAMPLE_W - 4;
    const by0 = 6, by1 = 83;
    const bodyPx0 = 6, bodyPx1 = SAMPLE_W - 6;
    const bodyPy0 = 14, bodyPy1 = 82;

    const buildEdgeAndProj = (gray) => {
      const edge = new Uint8Array(FRAME_BYTES);
      const rowProj = new Float32Array(SAMPLE_H);
      const colProj = new Float32Array(SAMPLE_W);
      let totalEdges = 0;
      for (let y = by0; y < by1; y++) {
        const row = y * SAMPLE_W;
        for (let x = bx0; x < bx1; x++) {
          if (ig && x >= ig.ix0 && x < ig.ix1 && y >= ig.iy0 && y < ig.iy1) continue;
          const idx = row + x;
          const gx = Math.abs(gray[idx + 1] - gray[idx - 1]);
          const gy = Math.abs(gray[idx + SAMPLE_W] - gray[idx - SAMPLE_W]);
          const g = gx + gy;
          if (g >= 36) {
            edge[idx] = 1;
            totalEdges++;
          }
          if (y >= bodyPy0 && y < bodyPy1 && x >= bodyPx0 && x < bodyPx1) {
            rowProj[y] += g;
            colProj[x] += g;
          }
        }
      }
      // 3x3 dilation (+/-1px) absorbs sub-pixel resampling blur on shifted slides
      const dil = new Uint8Array(FRAME_BYTES);
      for (let y = by0; y < by1; y++) {
        const row = y * SAMPLE_W;
        for (let x = bx0; x < bx1; x++) {
          if (!edge[row + x]) continue;
          for (let dy = -1; dy <= 1; dy++) {
            const nr = (y + dy) * SAMPLE_W;
            dil[nr + x - 1] = 1;
            dil[nr + x] = 1;
            dil[nr + x + 1] = 1;
          }
        }
      }
      return { edge, dil, rowProj, colProj, totalEdges };
    };

    const pA = buildEdgeAndProj(grayA);
    const pB = buildEdgeAndProj(grayB);
    if (pA.totalEdges < 40 || pB.totalEdges < 40) return empty;

    const top1DShifts = (arrA, arrB, start, end, maxD) => {
      const scored = [];
      for (let d = -maxD; d <= maxD; d++) {
        const s0 = Math.max(start, start - d);
        const s1 = Math.min(end, end - d);
        const len = s1 - s0;
        if (len < 16) continue;
        let mA = 0, mB = 0;
        for (let i = s0; i < s1; i++) { mA += arrA[i]; mB += arrB[i + d]; }
        mA /= len; mB /= len;
        let num = 0, dA = 0, dB = 0;
        for (let i = s0; i < s1; i++) {
          const va = arrA[i] - mA;
          const vb = arrB[i + d] - mB;
          num += va * vb;
          dA += va * va;
          dB += vb * vb;
        }
        const corr = (dA > 1 && dB > 1) ? (num / Math.sqrt(dA * dB)) : 0;
        scored.push({ d, corr });
      }
      scored.sort((u, v) => v.corr - u.corr);
      const out = [];
      for (const s of scored) {
        if (out.every((prev) => Math.abs(prev - s.d) >= 2)) out.push(s.d);
        if (out.length >= 3) break;
      }
      if (!out.includes(0)) out.push(0);
      return out;
    };

    const candDx = top1DShifts(pA.colProj, pB.colProj, bodyPx0, bodyPx1, maxShiftX);
    const candDy = top1DShifts(pA.rowProj, pB.rowProj, bodyPy0, bodyPy1, maxShiftY);

    const totalBodyArea = (bx1 - bx0) * (by1 - by0);
    const evalShift = (dx, dy, fullCheck) => {
      const ox0 = Math.max(bx0, bx0 - dx);
      const ox1 = Math.min(bx1, bx1 - dx);
      const oy0 = Math.max(by0, by0 - dy);
      const oy1 = Math.min(by1, by1 - dy);
      if (ox1 - ox0 < 40 || oy1 - oy0 < 24) return null;
      const overlapFrac = ((ox1 - ox0) * (oy1 - oy0)) / totalBodyArea;

      let eA = 0, hitAB = 0, eB = 0, hitBA = 0;
      let sumA = 0, sumB = 0, pxCnt = 0;
      for (let y = oy0; y < oy1; y++) {
        const rA = y * SAMPLE_W;
        const rB = (y + dy) * SAMPLE_W;
        for (let x = ox0; x < ox1; x++) {
          if (ig && x >= ig.ix0 && x < ig.ix1 && y >= ig.iy0 && y < ig.iy1) continue;
          const iA = rA + x;
          const iB = rB + x + dx;
          if (pA.edge[iA]) { eA++; if (pB.dil[iB]) hitAB++; }
          if (pB.edge[iB]) { eB++; if (pA.dil[iA]) hitBA++; }
          if (fullCheck) {
            sumA += grayA[iA];
            sumB += grayB[iB];
            pxCnt++;
          }
        }
      }
      if (eA < 30 || eB < 30) return null;
      const edgeRecallAB = hitAB / eA;
      const edgeRecallBA = hitBA / eB;
      const score = (edgeRecallAB + edgeRecallBA) * 0.5;
      if (!fullCheck) return { dx, dy, eA, eB, edgeRecallAB, edgeRecallBA, overlapFrac, score };

      const drift = pxCnt > 0 ? (sumB - sumA) / pxCnt : 0;
      let absSum = 0;
      for (let y = oy0; y < oy1; y++) {
        const rA = y * SAMPLE_W;
        const rB = (y + dy) * SAMPLE_W;
        for (let x = ox0; x < ox1; x++) {
          if (ig && x >= ig.ix0 && x < ig.ix1 && y >= ig.iy0 && y < ig.iy1) continue;
          absSum += Math.abs((grayB[rB + x + dx] - drift) - grayA[rA + x]);
        }
      }
      const shiftedDiff = pxCnt > 0 ? (absSum / (pxCnt * 255)) : 1;

      let changedBlocks = 0;
      for (let y = oy0; y + 8 <= oy1; y += 8) {
        for (let x = ox0; x + 8 <= ox1; x += 8) {
          let bSum = 0, bCh = 0, bCnt = 0;
          for (let yy = y; yy < y + 8; yy++) {
            const rA = yy * SAMPLE_W;
            const rB = (yy + dy) * SAMPLE_W;
            for (let xx = x; xx < x + 8; xx++) {
              if (ig && xx >= ig.ix0 && xx < ig.ix1 && yy >= ig.iy0 && yy < ig.iy1) continue;
              const d = Math.abs((grayB[rB + xx + dx] - drift) - grayA[rA + xx]);
              bSum += d;
              if (d >= 24) bCh++;
              bCnt++;
            }
          }
          if (bCnt >= 24 && (bSum / bCnt) > 18 && bCh >= 10) changedBlocks++;
        }
      }

      return { dx, dy, eA, eB, edgeRecallAB, edgeRecallBA, overlapFrac, shiftedDiff, changedBlocks, score };
    };

    let best = null;
    for (const dx of candDx) {
      for (const dy of candDy) {
        const r = evalShift(dx, dy, false);
        if (r && (!best || r.score > best.score)) best = r;
      }
    }
    if (!best) return empty;

    // 2D +/-1px local refinement around best coarse shift
    const baseDx = best.dx, baseDy = best.dy;
    for (let ddx = -1; ddx <= 1; ddx++) {
      for (let ddy = -1; ddy <= 1; ddy++) {
        if (ddx === 0 && ddy === 0) continue;
        const nx = baseDx + ddx, ny = baseDy + ddy;
        if (Math.abs(nx) > maxShiftX || Math.abs(ny) > maxShiftY) continue;
        const r = evalShift(nx, ny, false);
        if (r && r.score > best.score) best = r;
      }
    }

    const fin = evalShift(best.dx, best.dy, true);
    if (!fin) return empty;

    const isShifted = (Math.abs(fin.dx) + Math.abs(fin.dy)) >= 1;
    if (isShifted) {
      const minOverlap = shortInterval ? 0.58 : 0.68;
      const maxChBlocks = shortInterval ? 3 : 2;
      // 1. Exact shifted duplicate (PPT push/slide transition, PDF scroll, window nudge)
      if (fin.overlapFrac >= minOverlap && fin.edgeRecallAB >= 0.87 && fin.edgeRecallBA >= 0.87 && fin.shiftedDiff <= 0.028 && fin.changedBlocks <= maxChBlocks) {
        return { relation: 'duplicate', ...fin };
      }
      // 1b. Mid-slide Push/Wipe transition (very short interval, >=55% slide visible & >=91% ink strokes align!)
      if (shortInterval && fin.overlapFrac >= 0.55 && fin.edgeRecallAB >= 0.91 && fin.edgeRecallBA >= 0.91 && fin.shiftedDiff <= 0.032 && fin.changedBlocks <= 3) {
        return { relation: 'duplicate', ...fin };
      }
      // 2. Small-shift animation superset / subset (e.g. slight 1-6px WPS/PDF redraw jitter during bullet reveal)
      if (Math.abs(fin.dx) <= 6 && Math.abs(fin.dy) <= 6 && fin.overlapFrac >= 0.78) {
        if (fin.edgeRecallAB >= 0.88 && fin.edgeRecallBA <= fin.edgeRecallAB - 0.08 && fin.eB >= fin.eA + 35) {
          return { relation: 'superset', ...fin };
        }
        if (fin.edgeRecallBA >= 0.88 && fin.edgeRecallAB <= fin.edgeRecallBA - 0.08 && fin.eA >= fin.eB + 35) {
          return { relation: 'subset', ...fin };
        }
      }
    }

    return { relation: 'different', ...fin };
  }

  /**
   * Consolidates multi-step PPT reveal animations across candidate slides:
   * keeps ONLY the final, most complete static slide of each animated sequence while
   * preserving the full [firstStep.startSec, finalStep.endSec] time range.
   */
  function isAnimationContinuation(prevGray, currGray) {
    return analyzeSlideRelation(prevGray, currGray).relation === 'superset';
  }

  function consolidateAnimationSlides(candidates, opts) {
    if (!candidates || candidates.length <= 1) return { slides: candidates || [], mergedCount: 0, duplicateCount: 0 };
    const classroomMode = Boolean(opts && opts.classroomMode);
    const mergeAnimations = !classroomMode && (!opts || opts.mergeAnimations !== false);
    const globalDedup = Boolean(opts && opts.globalDedup);
    const ignoreRect = (opts && opts.ignoreRect) || null;
    const threshold = (opts && opts.threshold) || (classroomMode ? 0.14 : 0.032);

    const applyReplace = (target, src, isAnim) => {
      target.gray = src.gray;
      if (src.hiResSig) target.hiResSig = src.hiResSig;
      if (src.rgbSig) target.rgbSig = src.rgbSig;
      if (typeof src.edgeCount === 'number') target.edgeCount = src.edgeCount;
      target.endSec = Math.max(target.endSec || 0, src.endSec || 0);
      target.captureSec = src.captureSec;
      if (isAnim) target.mergedSteps = (target.mergedSteps || 1) + (src.mergedSteps || 1);
      if (src.jpgDataUrl) {
        target.jpgDataUrl = src.jpgDataUrl;
        target.width = src.width;
        target.height = src.height;
      }
      if (src.pngDataUrl) target.pngDataUrl = src.pngDataUrl;
    };

    const resolveSlidePair = (prev, curr, isAdjacent) => {
      const pxRel = analyzeSlideRelation(prev.gray, curr.gray);

      let rgbSimilar = false;
      if (prev.rgbSig && curr.rgbSig) {
        const rgbInfo = compareRgbDriftCompensated(prev.rgbSig, curr.rgbSig, { ignoreRect, thresholdPct: 1.5 });
        if (rgbInfo.isSimilar && !rgbInfo.hasLocalDetail) rgbSimilar = true;
      }

      if (prev.hiResSig && curr.hiResSig) {
        const edgeRel = compareHighResEdges(prev.hiResSig, curr.hiResSig, ignoreRect);
        const hAll = Math.max(pxRel.headerSameRatio, edgeRel.headerSym);
        if (rgbSimilar || edgeRel.relation === 'duplicate' || pxRel.relation === 'duplicate') {
          return { relation: 'duplicate', headerSameRatio: hAll };
        }
        if (edgeRel.relation === 'superset' || pxRel.relation === 'superset') {
          return { relation: 'superset', headerSameRatio: hAll };
        }
        if (edgeRel.relation === 'subset' || pxRel.relation === 'subset') {
          return { relation: 'subset', headerSameRatio: hAll };
        }
      } else {
        if (rgbSimilar || pxRel.relation === 'duplicate') {
          return { relation: 'duplicate', headerSameRatio: Math.max(pxRel.headerSameRatio, 0.94) };
        }
        if (pxRel.relation === 'superset' || pxRel.relation === 'subset') {
          return pxRel;
        }
      }

      // Translation-invariant fallback: catches identical slides shifted by (dx, dy) during page transition / PDF scroll / window nudge
      const prevDur = Math.max(0, (prev.endSec || 0) - (prev.startSec || 0));
      const dt = Math.abs((curr.captureSec ?? curr.startSec ?? 0) - (prev.captureSec ?? prev.endSec ?? 0));
      const shortInterval = Boolean(isAdjacent && (prevDur <= 5.0 || dt <= 10.0));
      const sh = compareShiftedSlide(prev.gray, curr.gray, { ignoreRect, shortInterval });
      if (sh.relation === 'duplicate') {
        return { relation: 'duplicate', headerSameRatio: 0.95, shifted: true, dx: sh.dx, dy: sh.dy };
      }
      if (isAdjacent && (sh.relation === 'superset' || sh.relation === 'subset')) {
        return { relation: sh.relation, headerSameRatio: 0.92, shifted: true, dx: sh.dx, dy: sh.dy };
      }
      return { relation: 'different', headerSameRatio: pxRel.headerSameRatio };
    };

    let mergedCount = 0;
    let duplicateCount = 0;

    // Guarantee strictly ascending chronological input before any consolidation!
    const orderedCandidates = candidates.slice().sort((a, b) => (a.startSec || 0) - (b.startSec || 0) || (a.captureSec || 0) - (b.captureSec || 0));

    // Pass 1: Adjacent consolidation
    // When both mergeAnimations & globalDedup are OFF (default zero-miss mode):
    //   ONLY stitch truly static identical adjacent frames (e.g., 8-worker segment boundaries),
    //   preserving EVERY single real slide change / flip / reveal in strict chronological order!
    const captureEveryFlip = !classroomMode && !mergeAnimations && !globalDedup;
    const runAdjacentPass = (list) => {
      if (list.length <= 1) return list;
      const out = [list[0]];
      for (let i = 1; i < list.length; i++) {
        const curr = list[i];
        const prev = out[out.length - 1];
        if (classroomMode) {
          if (frameDiffScore(prev.gray, curr.gray, true) < threshold * 0.65) {
            applyReplace(prev, curr, false);
            duplicateCount++;
          } else {
            out.push(curr);
          }
          continue;
        }
        if (captureEveryFlip) {
          const sameStaticGray = frameDiffScore(prev.gray, curr.gray, false) < threshold * 0.70;
          let sameStaticRgb = false;
          if (!sameStaticGray && prev.rgbSig && curr.rgbSig) {
            const rgbInfo = compareRgbDriftCompensated(prev.rgbSig, curr.rgbSig, { ignoreRect, thresholdPct: 1.2 });
            if (rgbInfo.isSimilar && !rgbInfo.hasLocalDetail) sameStaticRgb = true;
          }
          if (sameStaticGray || sameStaticRgb) {
            applyReplace(prev, curr, false);
            duplicateCount++;
          } else {
            out.push(curr);
          }
          continue;
        }
        const rel = resolveSlidePair(prev, curr, true);
        if (rel.relation === 'duplicate' || frameDiffScore(prev.gray, curr.gray, false) < threshold * 0.50) {
          // Essentially identical slide (cursor/hover/boundary overlap/shifted transition) -> keep later settled frame
          applyReplace(prev, curr, false);
          duplicateCount++;
        } else if (mergeAnimations && rel.relation === 'superset') {
          // Same slide with further animation reveal -> replace with FINAL complete state
          applyReplace(prev, curr, true);
          mergedCount++;
        } else if (mergeAnimations && rel.relation === 'subset') {
          // Incomplete / regressed step after complete slide (e.g. teacher pressed Back) -> keep earlier COMPLETE state!
          prev.endSec = Math.max(prev.endSec || 0, curr.endSec || 0);
          prev.mergedSteps = (prev.mergedSteps || 1) + 1;
          mergedCount++;
        } else {
          out.push(curr);
        }
      }
      return out;
    };

    let slides = runAdjacentPass(orderedCandidates);

    // Pass 2: Safe global dedup & near-window non-adjacent animation consolidation
    // Strictly preserves chronological order (never teleports distant chapters out of sequence!)
    if (!classroomMode && (globalDedup || mergeAnimations) && slides.length > 1) {
      const unique = [];
      for (const curr of slides) {
        let handled = false;
        for (let j = unique.length - 1; j >= 0; j--) {
          const prev = unique[j];
          const rel = resolveSlidePair(prev, curr, false);
          if (globalDedup && rel.relation === 'duplicate') {
            duplicateCount++;
            handled = true;
            break;
          }
          // Non-adjacent animation match ONLY within tight nearby window (<= 2 slides & <= 90s gap) so chapter order never scrambles!
          const withinNearWindow = (unique.length - 1 - j) <= 2 && Math.abs((curr.startSec || 0) - (prev.endSec || prev.startSec || 0)) <= 90;
          if (mergeAnimations && withinNearWindow && rel.headerSameRatio >= 0.90) {
            if (rel.relation === 'subset') {
              prev.mergedSteps = (prev.mergedSteps || 1) + 1;
              mergedCount++;
              handled = true;
              break;
            }
            if (rel.relation === 'superset') {
              applyReplace(prev, curr, true);
              mergedCount++;
              handled = true;
              break;
            }
          }
        }
        if (!handled) unique.push(curr);
      }
      slides = runAdjacentPass(unique);
    }

    slides.sort((a, b) => (a.startSec || 0) - (b.startSec || 0) || (a.captureSec || 0) - (b.captureSec || 0));
    return { slides, mergedCount, duplicateCount };
  }

  function captureVideoRegion(video, roi, maxWidth, jpegQuality, scratchBag) {
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    const rx = roi ? Math.round(roi.x * vw) : 0;
    const ry = roi ? Math.round(roi.y * vh) : 0;
    const rw = roi ? Math.max(32, Math.round(roi.w * vw)) : vw;
    const rh = roi ? Math.max(32, Math.round(roi.h * vh)) : vh;

    const capW = maxWidth && rw > maxWidth ? maxWidth : rw;
    const capH = Math.max(16, Math.round(rh * (capW / rw)));
    const q = typeof jpegQuality === 'number' ? Math.max(0.4, Math.min(0.98, jpegQuality)) : 0.90;

    const fullCanvas = (scratchBag && scratchBag.fullCanvas) || document.createElement('canvas');
    if (fullCanvas.width !== capW) fullCanvas.width = capW;
    if (fullCanvas.height !== capH) fullCanvas.height = capH;
    const fCtx = fullCanvas.getContext('2d');
    fCtx.imageSmoothingEnabled = true;
    fCtx.imageSmoothingQuality = 'high';
    fCtx.drawImage(video, rx, ry, rw, rh, 0, 0, capW, capH);

    // 320x180 analysis buffer for non-PPT / Windows desktop detection
    const dw = 320, dh = 180;
    const deskCanvas = (scratchBag && scratchBag.deskCanvas) || document.createElement('canvas');
    if (deskCanvas.width !== dw) deskCanvas.width = dw;
    if (deskCanvas.height !== dh) deskCanvas.height = dh;
    const dCtx = deskCanvas.getContext('2d', { willReadFrequently: true });
    dCtx.drawImage(fullCanvas, 0, 0, dw, dh);
    const deskRgba = dCtx.getImageData(0, 0, dw, dh).data;
    const deskInfo = analyzeFrameForDesktop(deskRgba, dw, dh);
    const hiResSig = buildHighResSignature(deskRgba, dw, dh);

    const sampleCanvas = (scratchBag && scratchBag.sampleCanvas) || document.createElement('canvas');
    if (sampleCanvas.width !== SAMPLE_W) sampleCanvas.width = SAMPLE_W;
    if (sampleCanvas.height !== SAMPLE_H) sampleCanvas.height = SAMPLE_H;
    const sCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
    sCtx.drawImage(deskCanvas, 0, 0, SAMPLE_W, SAMPLE_H);
    const sampleRgba = sCtx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
    const gray = rgbaToGray(sampleRgba);
    const rgbSig = buildRgbSignature(sampleRgba, SAMPLE_W, SAMPLE_H);

    // Materialize JPEG immediately when scratchBag is reused across calls
    const materializedJpg = scratchBag ? fullCanvas.toDataURL('image/jpeg', q) : '';

    return {
      width: capW,
      height: capH,
      gray,
      rgbSig,
      hiResSig,
      edgeCount: hiResSig ? (hiResSig.headerEdges + hiResSig.bodyEdges) : 0,
      desktopCheck: deskInfo,
      jpgDataUrl: materializedJpg,
      toPngDataUrl: () => fullCanvas.toDataURL('image/png'),
      toJpgDataUrl: (overrideQ) => (overrideQ === undefined && materializedJpg)
        ? materializedJpg
        : fullCanvas.toDataURL('image/jpeg', typeof overrideQ === 'number' ? overrideQ : q),
    };
  }

  function recompressDataUrl(dataUrl, quality, maxWidth) {
    return new Promise((resolve) => {
      if (!dataUrl || typeof Image === 'undefined') return resolve({ dataUrl, width: 0, height: 0 });
      const img = new Image();
      img.onload = () => {
        const w = maxWidth && img.width > maxWidth ? maxWidth : img.width;
        const h = Math.max(16, Math.round(img.height * (w / img.width)));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);
        resolve({
          dataUrl: c.toDataURL('image/jpeg', Math.max(0.45, Math.min(0.96, quality || 0.86))),
          width: w,
          height: h,
        });
      };
      img.onerror = () => resolve({ dataUrl, width: 0, height: 0 });
      img.src = dataUrl;
    });
  }

  /**
   * Browser-side OpenAI-compatible AI helper (STT Whisper + Vision OCR + Structured Handout).
   */
  async function callChatCompletion(baseUrl, apiKey, model, messages) {
    const endpoint = baseUrl.replace(/\/+$/, '').endsWith('/chat/completions')
      ? baseUrl.replace(/\/+$/, '')
      : `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, messages, temperature: 0.2 }),
    });
    if (!res.ok) throw new Error(`LLM API HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = await res.json();
    return data.choices && data.choices[0] && data.choices[0].message
      ? String(data.choices[0].message.content || '').trim()
      : '';
  }

  const PROVIDER_PRESETS = {
    siliconflow: {
      name: '硅基流动 SiliconFlow（推荐 · 免费中文语音极准）',
      sttBaseUrl: 'https://api.siliconflow.cn/v1',
      sttModel: 'FunAudioLLM/SenseVoiceSmall',
      llmBaseUrl: 'https://api.siliconflow.cn/v1',
      llmModel: 'Qwen/Qwen2.5-72B-Instruct',
    },
    groq: {
      name: 'Groq（推荐 · 免费 Whisper 极速转写）',
      sttBaseUrl: 'https://api.groq.com/openai/v1',
      sttModel: 'whisper-large-v3-turbo',
      llmBaseUrl: 'https://api.groq.com/openai/v1',
      llmModel: 'llama-3.3-70b-versatile',
    },
    openai: {
      name: 'OpenAI / 兼容中转站',
      sttBaseUrl: 'https://api.openai.com/v1',
      sttModel: 'whisper-1',
      llmBaseUrl: 'https://api.openai.com/v1',
      llmModel: 'gpt-4o-mini',
    },
    local: {
      name: '本地 Whisper + Ollama（完全离线免费）',
      sttBaseUrl: 'http://127.0.0.1:8000/v1',
      sttModel: 'whisper-1',
      llmBaseUrl: 'http://127.0.0.1:11434/v1',
      llmModel: 'qwen2.5:7b',
    },
  };

  async function transcribeAudioBlob(audioBlob, config, onStatus, filename) {
    const sttBase = (config.sttBaseUrl || config.llmBaseUrl || '').replace(/\/+$/, '');
    const sttKey = config.sttApiKey || config.llmApiKey || '';
    const sttModel = config.sttModel || 'whisper-1';
    if (!sttBase || !audioBlob || audioBlob.size < 500) return [];

    if (onStatus) onStatus(`正在调用语音转写 API (${sttModel})...`);
    const form = new FormData();
    form.append('file', audioBlob, filename || 'lecture_audio.wav');
    form.append('model', sttModel);
    if (!sttModel.toLowerCase().includes('sensevoice')) {
      form.append('response_format', 'verbose_json');
    }

    const endpoint = sttBase.endsWith('/audio/transcriptions') ? sttBase : `${sttBase}/audio/transcriptions`;
    const headers = {};
    if (sttKey) headers.Authorization = `Bearer ${sttKey}`;
    const res = await fetch(endpoint, { method: 'POST', headers, body: form });
    if (!res.ok) throw new Error(`语音转写 HTTP ${res.status}: ${(await res.text()).slice(0, 220)}`);
    const json = await res.json();
    if (Array.isArray(json.segments) && json.segments.length) {
      return json.segments.map((s) => ({
        start: Number(s.start) || 0,
        end: Number(s.end) || 0,
        text: String(s.text || '').trim(),
      })).filter((s) => s.text);
    }
    return json.text ? [{ start: 0, end: 0, text: String(json.text).trim() }] : [];
  }

  /**
   * Transcribes an array of timed audio chunks `[{ startSec, endSec, blob, ext, fallbackToWav }]`
   * concurrently (up to 3 in parallel!) and returns globally timestamped segments.
   * Sends tiny zero-copy `.m4a` files first (6x smaller than WAV, 0ms CPU decoding) and
   * automatically falls back to WAV only if an endpoint rejects `.m4a`.
   */
  async function transcribeAudioChunks(chunks, config, onStatus) {
    if (!chunks || !chunks.length) return [];
    const results = new Array(chunks.length);
    let nextIdx = 0;
    let doneCount = 0;
    const conc = Math.min(3, chunks.length);

    await Promise.all(Array.from({ length: conc }, async () => {
      while (nextIdx < chunks.length) {
        const i = nextIdx++;
        const ch = chunks[i];
        if (onStatus) onStatus(`正在并发语音转写（已完成 ${doneCount}/${chunks.length} 段）...`);

        let rawSegs = [];
        try {
          rawSegs = await transcribeAudioBlob(ch.blob, config, null, `chunk_${i + 1}.${ch.ext || 'm4a'}`);
        } catch (err) {
          if (typeof ch.fallbackToWav === 'function' && /HTTP (400|415|422)/.test(String(err && err.message))) {
            const wav = await ch.fallbackToWav();
            rawSegs = await transcribeAudioBlob(wav.blob, config, null, `chunk_${i + 1}.${wav.ext || 'wav'}`);
          } else {
            throw err;
          }
        }

        const span = Math.max(1, ch.endSec - ch.startSec);
        const mapped = [];
        if (rawSegs.length === 1 && rawSegs[0].end === 0 && rawSegs[0].text) {
          const sentences = rawSegs[0].text
            .split(/(?<=[。！？.!?\n])\s*/)
            .map((s) => s.trim())
            .filter(Boolean);
          const totalChars = sentences.reduce((a, s) => a + s.length, 0) || 1;
          let acc = 0;
          for (const sent of sentences) {
            const sStart = ch.startSec + (acc / totalChars) * span;
            acc += sent.length;
            const sEnd = ch.startSec + (acc / totalChars) * span;
            mapped.push({ start: sStart, end: sEnd, text: sent });
          }
        } else {
          for (const s of rawSegs) {
            mapped.push({
              start: ch.startSec + (Number(s.start) || 0),
              end: ch.startSec + (Number(s.end) || Number(s.start) || 0),
              text: s.text,
            });
          }
        }
        results[i] = mapped;
        doneCount++;
        if (onStatus) onStatus(`语音转写进度 ${doneCount}/${chunks.length} 段...`);
      }
    }));

    return results.flat().filter(Boolean);
  }

  async function enrichSlidesInBrowser(slides, config, onStatus) {
    const llmBase = (config.llmBaseUrl || '').trim();
    const llmKey = (config.llmApiKey || '').trim();
    const llmModel = (config.llmModel || '').trim();
    let overallSummary = '';
    if (!llmBase || !llmModel) return { slides, overallSummary };

    if (config.enableVisionOcr) {
      for (let i = 0; i < slides.length; i++) {
        if (onStatus) onStatus(`AI 正在识别第 ${i + 1}/${slides.length} 页课件与板书文字...`);
        try {
          const txt = await callChatCompletion(llmBase, llmKey, llmModel, [{
            role: 'user',
            content: [
              { type: 'text', text: '请准确提取这页上课PPT/板书中的标题、正文要点与公式（公式用LaTeX表示），仅输出清晰Markdown文本。' },
              { type: 'image_url', image_url: { url: slides[i].jpgDataUrl || slides[i].pngDataUrl } },
            ],
          }]);
          if (txt) slides[i].ocrText = txt;
        } catch {}
      }
    }

    const batchSize = 6;
    const batchStarts = [];
    for (let start = 0; start < slides.length; start += batchSize) {
      const slice = slides.slice(start, start + batchSize);
      if (slice.some((s) => s.ocrText || s.transcript)) batchStarts.push(start);
    }
    let nextBatch = 0;
    let doneBatches = 0;
    await Promise.all(Array.from({ length: Math.min(3, batchStarts.length) }, async () => {
      while (nextBatch < batchStarts.length) {
        const start = batchStarts[nextBatch++];
        const slice = slides.slice(start, start + batchSize);
        if (onStatus) onStatus(`AI 正在并发整理讲义要点（${doneBatches}/${batchStarts.length} 批）...`);
        const prompt = slice.map((s) => (
          `=== SLIDE ${s.id} (${s.timeRange || s.timestamp}) ===\n` +
          (s.ocrText ? `[课件文字]\n${s.ocrText}\n` : '') +
          (s.transcript ? `[老师口述]\n${s.transcript}\n` : '')
        )).join('\n');
        try {
          const reply = await callChatCompletion(llmBase, llmKey, llmModel, [
            { role: 'system', content: '你是专业的大学助教，请将课堂PPT和老师讲解整理为精炼复习讲义。严格返回JSON数组：[{"id":1,"title":"简短页标题","summary":"本页核心知识点（Markdown列表）"}]，不要其他文字。' },
            { role: 'user', content: prompt },
          ]);
          const m = reply.match(/\[[\s\S]*\]/);
          if (m) {
            for (const item of JSON.parse(m[0])) {
              const target = slides.find((x) => x.id === Number(item.id));
              if (target) {
                if (item.title) target.aiTitle = String(item.title).trim();
                if (item.summary) target.aiSummary = String(item.summary).trim();
              }
            }
          }
        } catch {}
        doneBatches++;
      }
    }));

    const digest = slides
      .filter((s) => s.aiTitle || s.aiSummary || s.transcript || s.ocrText)
      .map((s) => `第${s.id}页 ${s.aiTitle || ''}: ${(s.aiSummary || s.ocrText || s.transcript).slice(0, 260)}`)
      .join('\n');

    if (digest) {
      if (onStatus) onStatus('AI 正在生成整节课总览与复习思考题...');
      try {
        overallSummary = await callChatCompletion(llmBase, llmKey, llmModel, [
          { role: 'system', content: '请根据以下逐页课堂内容，生成「课程总览、核心知识框架、关键公式/概念、3道复习思考题」（中文 Markdown）。' },
          { role: 'user', content: digest.slice(0, 12000) },
        ]);
      } catch {}
    }

    return { slides, overallSummary };
  }

  /**
   * Coarse-to-fine adaptive binary-jump slide extraction for seekable videos (100x-300x speed).
   * Jumps `coarseStepSec` at a time; when a slide change is detected, binary-searches
   * the transition interval to land cleanly on the post-transition slide frame.
   */
  async function extractSlidesBinaryJump({
    duration,
    seekAndCapture,
    classroomMode = false,
    threshold = classroomMode ? 0.14 : 0.045,
    coarseStepSec = 6,
    mergeAnimations = true,
    globalDedup = true,
    skipBlankFrames = true,
    preferJpegOnly = false,
    startSec = 0,
    endSec = duration,
    ignoreRect = null,
    ocrRecognizeBatch = null,
    onSlide,
    onProgress,
    shouldStop = () => false,
  }) {
    const step = Math.max(1.5, Number(coarseStepSec) || 6);
    const rangeStart = Math.max(0, Math.min(duration - 0.1, Number(startSec) || 0));
    const rangeEnd = Math.max(rangeStart + 0.5, Math.min(duration, Number(endSec) || duration));
    const rangeSpan = Math.max(0.5, rangeEnd - rangeStart);
    const slides = [];
    let seekCount = 0;
    let duplicateCount = 0;
    let skippedBlankCount = 0;

    function materialize(cap) {
      const jpgDataUrl = cap.toJpgDataUrl ? cap.toJpgDataUrl() : (cap.jpgDataUrl || '');
      const pngDataUrl = preferJpegOnly
        ? ''
        : (cap.toPngDataUrl ? cap.toPngDataUrl() : (cap.pngDataUrl || ''));
      return { pngDataUrl, jpgDataUrl };
    }

    async function sampleAt(sec) {
      seekCount++;
      const clamped = Math.max(0, Math.min(Math.max(0, duration - 0.05), sec));
      try {
        return await seekAndCapture(clamped);
      } catch (err) {
        if (err && err.name === 'SecurityError') throw err;
        // One resilience retry on transient seek/decode hiccups
        try {
          return await seekAndCapture(Math.min(Math.max(0, duration - 0.05), clamped + 0.25));
        } catch {
          return null;
        }
      }
    }

    let firstT = Math.min(rangeEnd - 0.08, rangeStart + Math.min(0.5, rangeSpan * 0.05));
    let first = await sampleAt(firstT);
    if (!first) return { slides, seekCount, duplicateCount, skippedBlankCount };

    // Skip leading blank/black frames if present
    if (skipBlankFrames && isBlankOrSolidFrame(first.gray)) {
      skippedBlankCount++;
      for (let probe = firstT + step; probe < rangeEnd; probe += step) {
        if (shouldStop()) break;
        const c = await sampleAt(Math.min(probe, rangeEnd - 0.08));
        if (c && !isBlankOrSolidFrame(c.gray)) {
          first = c;
          firstT = Math.min(probe, rangeEnd - 0.08);
          break;
        }
        skippedBlankCount++;
      }
    }

    const firstImgs = materialize(first);
    let lastCommitted = {
      gray: first.gray,
      width: first.width,
      height: first.height,
      pngDataUrl: firstImgs.pngDataUrl,
      jpgDataUrl: firstImgs.jpgDataUrl,
      startSec: rangeStart,
      endSec: rangeEnd,
      captureSec: firstT,
    };
    slides.push(lastCommitted);
    if (onSlide) onSlide(slides.length, false, lastCommitted);

    let prevT = firstT;
    let prevCap = first;

    for (let t = prevT + step; t < rangeEnd; t += step) {
      if (shouldStop()) break;
      const sampleT = Math.min(t, Math.max(0, rangeEnd - 0.08));
      const currCap = await sampleAt(sampleT);
      if (!currCap) continue;

      if (skipBlankFrames && isBlankOrSolidFrame(currCap.gray)) {
        skippedBlankCount++;
        prevT = sampleT;
        prevCap = currCap;
        if (onProgress) {
          onProgress(Math.min(96, Math.round(((sampleT - rangeStart) / rangeSpan) * 95)), slides.length, seekCount);
        }
        continue;
      }

      const diff = frameDiffScore(prevCap.gray, currCap.gray, classroomMode);
      if (diff >= threshold) {
        // Binary refine transition inside (prevT, sampleT) in up to 3 steps (~0.8s precision)
        let lo = prevT;
        let hi = sampleT;
        let bestCap = currCap;
        let bestT = sampleT;

        for (let iter = 0; iter < 3 && (hi - lo) > 1.2; iter++) {
          if (shouldStop()) break;
          const mid = (lo + hi) / 2;
          const midCap = await sampleAt(mid);
          if (!midCap) break;
          if (frameDiffScore(prevCap.gray, midCap.gray, classroomMode) >= threshold) {
            hi = mid;
            bestCap = midCap;
            bestT = mid;
          } else {
            lo = mid;
          }
        }

        // Settle slightly after transition edge so fade animations finish
        const cleanT = Math.min(sampleT, bestT + (classroomMode ? 0.6 : 0.35));
        const finalCap = cleanT > bestT + 0.15 ? (await sampleAt(cleanT) || bestCap) : bestCap;

        if (skipBlankFrames && isBlankOrSolidFrame(finalCap.gray)) {
          skippedBlankCount++;
          prevT = sampleT;
          prevCap = currCap;
          continue;
        }

        const finalDiff = frameDiffScore(lastCommitted.gray, finalCap.gray, classroomMode);

        if (finalDiff >= threshold) {
          const rel = !classroomMode ? analyzeSlideRelation(lastCommitted.gray, finalCap.gray) : { relation: 'different' };
          if (mergeAnimations && !classroomMode && (rel.relation === 'superset' || isIncrementalBuild(lastCommitted.gray, finalCap.gray))) {
            const imgs = materialize(finalCap);
            lastCommitted.gray = finalCap.gray;
            lastCommitted.width = finalCap.width;
            lastCommitted.height = finalCap.height;
            lastCommitted.pngDataUrl = imgs.pngDataUrl;
            lastCommitted.jpgDataUrl = imgs.jpgDataUrl;
            lastCommitted.captureSec = cleanT;
            if (onSlide) onSlide(slides.length, true, lastCommitted);
          } else if (mergeAnimations && !classroomMode && rel.relation === 'subset') {
            // Incomplete / regressed step -> keep existing complete slide
            duplicateCount++;
          } else {
            const dupIdx = globalDedup
              ? findDuplicateSlideIndex(slides, finalCap.gray, classroomMode, threshold)
              : -1;
            if (dupIdx !== -1) {
              duplicateCount++;
              // Update lastCommitted reference to the earlier slide so next diff compares against what is on screen
              lastCommitted = slides[dupIdx];
            } else {
              if (lastCommitted === slides[slides.length - 1]) {
                lastCommitted.endSec = bestT;
              }
              const imgs = materialize(finalCap);
              lastCommitted = {
                gray: finalCap.gray,
                width: finalCap.width,
                height: finalCap.height,
                pngDataUrl: imgs.pngDataUrl,
                jpgDataUrl: imgs.jpgDataUrl,
                startSec: bestT,
                endSec: rangeEnd,
                captureSec: cleanT,
              };
              slides.push(lastCommitted);
              if (onSlide) onSlide(slides.length, false, lastCommitted);
            }
          }
        }

        prevT = sampleT;
        prevCap = currCap;
      } else {
        prevT = sampleT;
        prevCap = currCap;
      }

      if (onProgress) {
        onProgress(Math.min(96, Math.round(((sampleT - rangeStart) / rangeSpan) * 95)), slides.length, seekCount);
      }
    }

    return { slides, seekCount, duplicateCount, skippedBlankCount };
  }

  /**
   * High-speed Parallel Multi-Worker Slide Extractor (~150x-300x real-world speed):
   *   Phase 1: Splits [startSec, endSec] across N parallel offscreen `<video>` workers using
   *            tiny 160x90 grayscale probes only (no 1080p canvas during scan!).
   *   Phase 2: Stitches worker boundaries, collapses multi-step PPT animations so ONLY the
   *            final complete frame of each slide survives, and runs global back-flip dedup.
   *   Phase 3: Captures full-HD 1920x1080 JPEG frames in parallel at `endSec - 1.5s` (the
   *            final static state right before the slide changes) and auto-tags pre-class
   *            Windows desktop / non-PPT screens.
   */
  async function extractSlidesParallelFast({
    duration,
    createWorker,
    concurrency = 8,
    classroomMode = false,
    threshold = classroomMode ? 0.14 : 0.032,
    coarseStepSec = 8,
    maxAdaptiveStepSec = 12,
    mergeAnimations = false,
    globalDedup = false,
    skipBlankFrames = true,
    filterDesktop = true,
    startSec = 0,
    endSec = duration,
    ignoreRect = null,
    ocrRecognizeBatch = null,
    onSlide,
    onProgress,
    shouldStop = () => false,
  }) {
    const baseStep = Math.max(3, Number(coarseStepSec) || 10);
    const maxStep = Math.max(baseStep, Number(maxAdaptiveStepSec) || Math.min(20, Math.round(baseStep * 1.8)));
    // Always stay strictly away from the dead EOF tail of MP4 containers (where audio runs past last video GOP)
    const safeEndLimit = duration > 4 ? duration - 1.6 : Math.max(0.2, duration - 0.15);
    const rangeStart = Math.max(0, Math.min(safeEndLimit - 0.5, Number(startSec) || 0));
    const rangeEnd = Math.max(rangeStart + 1, Math.min(safeEndLimit, Number(endSec) || safeEndLimit));
    const rangeSpan = Math.max(1, rangeEnd - rangeStart);
    const workerCount = Math.max(1, Math.min(8, Math.min(concurrency || 8, Math.ceil(rangeSpan / (baseStep * 2)))));

    // Spawn ALL workers simultaneously in parallel
    const workerPool = [];
    const created = await Promise.all(
      Array.from({ length: workerCount }, () => createWorker().catch(() => null))
    );
    for (const w of created) {
      if (w) workerPool.push(w);
    }
    if (!workerPool.length) {
      throw new Error('无法初始化离屏并发视频解码器。');
    }

    const totalWorkers = workerPool.length;
    const workerProgress = new Float32Array(totalWorkers);
    let totalSeeks = 0;
    let skippedBlankCount = 0;

    function reportScanProgress(foundSoFar) {
      if (!onProgress) return;
      let sum = 0;
      for (let i = 0; i < totalWorkers; i++) sum += workerProgress[i];
      const pct = Math.min(75, Math.round((sum / totalWorkers) * 75));
      onProgress(pct, foundSoFar, totalSeeks, totalWorkers, 'scan');
    }

    try {
      // Phase 1: Parallel zero-miss adaptive scan with two-sided recursive transition splitting
      const segSpan = rangeSpan / totalWorkers;
      const segResults = await Promise.all(workerPool.map(async (worker, wIdx) => {
        const sStart = rangeStart + wIdx * segSpan;
        const sEnd = wIdx === totalWorkers - 1 ? rangeEnd : (rangeStart + (wIdx + 1) * segSpan);
        const plateaus = [];

        const sampleGray = async (sec) => {
          totalSeeks++;
          const clamped = Math.max(0, Math.min(safeEndLimit, sec));
          try {
            return await worker.sampleGrayAt(clamped);
          } catch {
            return null;
          }
        };

        // Two-sided recursive refinement inside [tL, tR] where grayL !== grayR:
        // Detects & captures ANY intermediate slide flashed between tL and tR!
        async function refineInterval(tL, grayL, tR, grayR, depth) {
          if (shouldStop() || depth >= 3 || (tR - tL) <= 2.4) {
            return [{ edgeT: (tL + tR) / 2, prevEndT: tL, nextGray: grayR, nextT: tR }];
          }
          const midT = (tL + tR) / 2;
          const midGray = await sampleGray(midT);
          if (!midGray || (skipBlankFrames && isBlankOrSolidFrame(midGray))) {
            return [{ edgeT: midT, prevEndT: tL, nextGray: grayR, nextT: tR }];
          }
          const diffLM = frameDiffScore(grayL, midGray, classroomMode);
          const diffMR = frameDiffScore(midGray, grayR, classroomMode);

          if (diffLM >= threshold && diffMR >= threshold) {
            // Ignore pure crossfade/dissolve mid-transition frames so they never emit ghost slides
            if (!classroomMode && isBlendTransitionFrame(grayL, midGray, grayR)) {
              return [{ edgeT: midT, prevEndT: tL, nextGray: grayR, nextT: tR }];
            }
            // Genuine intermediate slide caught at midT! Refine BOTH halves so neither slide is ever missed!
            const leftEvents = await refineInterval(tL, grayL, midT, midGray, depth + 1);
            const rightEvents = await refineInterval(midT, midGray, tR, grayR, depth + 1);
            return [...leftEvents, ...rightEvents];
          }
          if (diffLM >= threshold) {
            // Transition occurred in left half [tL, midT]
            return await refineInterval(tL, grayL, midT, midGray, depth + 1);
          }
          if (diffMR >= threshold) {
            // Transition occurred in right half [midT, tR]
            return await refineInterval(midT, midGray, tR, grayR, depth + 1);
          }
          return [{ edgeT: midT, prevEndT: tL, nextGray: grayR, nextT: tR }];
        }

        let firstT = Math.min(sEnd - 0.2, sStart + 0.4);
        let prevGray = await sampleGray(firstT);
        if (!prevGray) {
          workerProgress[wIdx] = 1;
          return plateaus;
        }

        let currPlateau = { startSec: sStart, endSec: sEnd, gray: prevGray, captureSec: firstT, workerIdx: wIdx };
        let prevT = firstT;
        let curStep = baseStep;

        for (let t = firstT + curStep; t < sEnd; ) {
          if (shouldStop()) break;
          const probeT = Math.min(t, Math.max(0, sEnd - 0.15));
          const currGray = await sampleGray(probeT);
          if (!currGray) {
            if (probeT >= sEnd - 0.2) break;
            t = probeT + curStep;
            continue;
          }

          if (skipBlankFrames && isBlankOrSolidFrame(currGray)) {
            skippedBlankCount++;
            prevT = probeT;
            workerProgress[wIdx] = (probeT - sStart) / Math.max(1, sEnd - sStart);
            reportScanProgress(plateaus.length);
            if (probeT >= sEnd - 0.2) break;
            t = probeT + curStep;
            continue;
          }

          if (skipBlankFrames && isBlankOrSolidFrame(currPlateau.gray)) {
            currPlateau = { startSec: probeT, endSec: sEnd, gray: currGray, captureSec: probeT, workerIdx: wIdx };
            prevGray = currGray;
            prevT = probeT;
            if (probeT >= sEnd - 0.2) break;
            t = probeT + curStep;
            continue;
          }

          const diff = frameDiffScore(prevGray, currGray, classroomMode);
          if (diff >= threshold) {
            curStep = baseStep;
            const transitions = await refineInterval(prevT, prevGray, probeT, currGray, 0);
            for (const ev of transitions) {
              currPlateau.endSec = ev.edgeT;
              currPlateau.captureSec = Math.max(currPlateau.startSec + 0.1, ev.prevEndT);
              if (!skipBlankFrames || !isBlankOrSolidFrame(currPlateau.gray)) {
                plateaus.push(currPlateau);
              }
              currPlateau = { startSec: ev.edgeT, endSec: sEnd, gray: ev.nextGray, captureSec: ev.nextT, workerIdx: wIdx };
            }
          } else {
            currPlateau.gray = currGray;
            currPlateau.captureSec = probeT;
            if (diff < threshold * 0.45) {
              curStep = Math.min(maxStep, Math.round(curStep * 1.35));
            }
          }

          prevGray = currGray;
          prevT = probeT;
          workerProgress[wIdx] = (probeT - sStart) / Math.max(1, sEnd - sStart);
          reportScanProgress(plateaus.length + 1);
          if (probeT >= sEnd - 0.2) break;
          t = probeT + curStep;
        }

        currPlateau.endSec = sEnd;
        currPlateau.captureSec = Math.max(currPlateau.startSec + 0.3, Math.min(currPlateau.captureSec, Math.min(safeEndLimit, sEnd - 0.8)));
        if (!skipBlankFrames || !isBlankOrSolidFrame(currPlateau.gray)) {
          plateaus.push(currPlateau);
        }
        workerProgress[wIdx] = 1;
        reportScanProgress(plateaus.length);
        return plateaus;
      }));

      // Phase 2: Flatten, consolidate multi-step PPT animations & global back-flip dedup on probe frames
      const allPlateaus = segResults.flat().filter(Boolean);
      const consolidated = consolidateAnimationSlides(allPlateaus, {
        classroomMode,
        mergeAnimations,
        globalDedup,
        threshold,
      });

      const uniquePlateaus = consolidated.slides;
      let duplicateCount = consolidated.duplicateCount || 0;
      let mergedAnimationCount = consolidated.mergedCount || 0;

      // Phase 3: Spatial-Locality Parallel HD Capture with hard per-slide timeout (ZERO 99% tail hang!)
      const totalUnique = uniquePlateaus.length;
      const capturedSlides = new Array(totalUnique);
      const claimed = new Uint8Array(totalUnique);
      let doneCap = 0;
      let filteredDesktopCount = 0;

      // Helper: pick an unclaimed slide closest to worker's own time segment first (cache locality!), then steal any remaining
      function claimNextForWorker(wIdx) {
        for (let i = 0; i < totalUnique; i++) {
          if (!claimed[i] && uniquePlateaus[i].workerIdx === wIdx) {
            claimed[i] = 1;
            return i;
          }
        }
        for (let i = 0; i < totalUnique; i++) {
          if (!claimed[i]) {
            claimed[i] = 1;
            return i;
          }
        }
        return -1;
      }

      const raceCapture = (worker, tSec, timeoutMs) => new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => { if (!settled) { settled = true; resolve(null); } }, timeoutMs);
        worker.captureHdAt(tSec).then((res) => {
          if (!settled) { settled = true; clearTimeout(timer); resolve(res); }
        }).catch(() => {
          if (!settled) { settled = true; clearTimeout(timer); resolve(null); }
        });
      });

      await Promise.all(workerPool.map(async (worker, wIdx) => {
        while (!shouldStop()) {
          const idx = claimNextForWorker(wIdx);
          if (idx === -1) break;
          const p = uniquePlateaus[idx];
          const capT = Math.max(0, Math.min(safeEndLimit, p.captureSec));

          // Fast capture with hard 2.4s ceiling; if stalled, immediately try 2s earlier on the same slide
          let finalCapT = capT;
          let hd = await raceCapture(worker, capT, 2400);
          if (!hd && !shouldStop()) {
            const fallbackT = Math.max(p.startSec + 0.2, capT - 2.0);
            finalCapT = fallbackT;
            hd = await raceCapture(worker, fallbackT, 2200);
          }

          // Stability confirmation: settle fade-in forward when well inside slide, or step back if fading out near edge
          if (hd && !classroomMode && !shouldStop() && typeof worker.sampleGrayAt === 'function') {
            try {
              if ((p.endSec - finalCapT) >= 1.5 && (finalCapT + 0.45) <= safeEndLimit) {
                const afterGray = await worker.sampleGrayAt(finalCapT + 0.35);
                if (afterGray && hd.gray && frameDiffScore(hd.gray, afterGray, false) >= 0.024) {
                  const settleT = Math.min(safeEndLimit, finalCapT + 0.45);
                  const settledHd = await raceCapture(worker, settleT, 2200);
                  if (settledHd) { hd = settledHd; finalCapT = settleT; }
                }
              } else if ((finalCapT - p.startSec) >= 0.8) {
                const beforeGray = await worker.sampleGrayAt(finalCapT - 0.35);
                if (beforeGray && hd.gray && p.gray &&
                  frameDiffScore(hd.gray, beforeGray, false) >= 0.024 &&
                  frameDiffScore(beforeGray, p.gray, false) < frameDiffScore(hd.gray, p.gray, false)) {
                  const settleT = Math.max(p.startSec + 0.2, finalCapT - 0.45);
                  const settledHd = await raceCapture(worker, settleT, 2200);
                  if (settledHd) { hd = settledHd; finalCapT = settleT; }
                }
              }
            } catch {}
          }

          if (hd) {
            const desk = hd.desktopCheck || { isNonPpt: false, reason: '' };
            const isFiltered = Boolean(filterDesktop && !classroomMode && desk.isNonPpt);
            if (isFiltered) filteredDesktopCount++;
            capturedSlides[idx] = {
              gray: hd.gray || p.gray,
              rgbSig: hd.rgbSig || null,
              hiResSig: hd.hiResSig || null,
              edgeCount: hd.edgeCount || (hd.hiResSig ? (hd.hiResSig.headerEdges + hd.hiResSig.bodyEdges) : 0),
              width: hd.width,
              height: hd.height,
              pngDataUrl: '',
              jpgDataUrl: hd.jpgDataUrl || (hd.toJpgDataUrl ? hd.toJpgDataUrl() : ''),
              startSec: p.startSec,
              endSec: p.endSec,
              captureSec: finalCapT,
              mergedSteps: p.mergedSteps || 1,
              autoFiltered: isFiltered ? desk.reason : '',
              selected: !isFiltered,
            };
            if (onSlide && !isFiltered) onSlide(doneCap + 1, false, capturedSlides[idx]);
          }
          doneCap++;
          if (onProgress) {
            const pct = 75 + Math.round((doneCap / Math.max(1, totalUnique)) * 24);
            onProgress(Math.min(99, pct), doneCap, totalSeeks, totalWorkers, 'hd', totalUnique);
          }
        }
      }));

      // Phase 4: Layer 1 Post-HD Consolidation (320x180 Sobel edge + pixel-level recognition on ACTUAL HD frames)
      const rawCaptured = capturedSlides.filter(Boolean);
      const pptOnly = rawCaptured.filter((s) => !s.autoFiltered);
      const deskOnly = rawCaptured.filter((s) => s.autoFiltered);
      const postConsolidated = consolidateAnimationSlides(pptOnly, {
        classroomMode,
        mergeAnimations,
        globalDedup,
        ignoreRect,
        threshold,
      });
      mergedAnimationCount += postConsolidated.mergedCount || 0;
      duplicateCount += postConsolidated.duplicateCount || 0;

      let finalSlides = [...postConsolidated.slides, ...deskOnly]
        .sort((a, b) => (a.startSec || 0) - (b.startSec || 0));

      // Phase 5 (Layer 2): Automatic Local Offline OCR Text Verification on suspected animation/duplicate pairs
      let ocrCheckedCount = 0;
      if (!classroomMode && (mergeAnimations || globalDedup) && typeof ocrRecognizeBatch === 'function' && !shouldStop()) {
        const suspect = findOcrSuspectIndices(finalSlides);
        if (suspect.indices.length >= 2) {
          const ocrItems = suspect.indices
            .map((i) => ({ key: String(i), slideIdx: i, dataUrl: finalSlides[i].jpgDataUrl }))
            .filter((x) => x.dataUrl);
          if (ocrItems.length >= 2) {
            ocrCheckedCount = ocrItems.length;
            if (onProgress) onProgress(96, finalSlides.length, totalSeeks, totalWorkers, 'ocr', ocrItems.length);
            try {
              const ocrResults = await ocrRecognizeBatch(ocrItems, (doneOcr, totalOcr) => {
                if (onProgress) {
                  const pct = 96 + Math.min(3, Math.round((doneOcr / Math.max(1, totalOcr)) * 3));
                  onProgress(pct, doneOcr, totalSeeks, totalWorkers, 'ocr', totalOcr);
                }
              });
              if (ocrResults && typeof ocrResults === 'object') {
                for (const item of ocrItems) {
                  finalSlides[item.slideIdx]._ocrKey = item.key;
                }
                const ocrCons = consolidateSlidesWithOcr(finalSlides, ocrResults, { mergeAnimations, globalDedup });
                finalSlides = ocrCons.slides;
                mergedAnimationCount += ocrCons.ocrMergedCount || 0;
                duplicateCount += ocrCons.ocrDuplicateCount || 0;
              }
            } catch {}
          }
        }
      }

      // Free temporary 320x180 edge buffers after consolidation to keep memory footprint tiny
      for (const s of finalSlides) {
        if (s && s.hiResSig) delete s.hiResSig;
        if (s && '_ocrKey' in s) delete s._ocrKey;
        if (s && '_pHash' in s) delete s._pHash;
      }

      if (onProgress) onProgress(100, finalSlides.length, totalSeeks, totalWorkers, 'done', finalSlides.length);

      return {
        slides: finalSlides,
        seekCount: totalSeeks,
        mergedAnimationCount,
        duplicateCount,
        ocrCheckedCount,
        skippedBlankCount,
        filteredDesktopCount,
        workerCount: totalWorkers,
      };
    } finally {
      workerPool.forEach((w) => { try { w.dispose(); } catch {} });
    }
  }

  const api = {
    SAMPLE_W,
    SAMPLE_H,
    PROVIDER_PRESETS,
    rgbaToGray,
    sampleVideoGray,
    frameDiffScore,
    isIncrementalBuild,
    analyzeSlideRelation,
    isBlendTransitionFrame,
    isAnimationContinuation,
    consolidateAnimationSlides,
    isBlankOrSolidFrame,
    analyzeFrameForDesktop,
    buildHighResSignature,
    buildRgbSignature,
    compareRgbDriftCompensated,
    isLowChangeRgb,
    compareHighResEdges,
    computePHash64,
    pHashHamming,
    computeBodySSIM,
    compareShiftedSlide,
    normalizeOcrBlock,
    compareOcrSlideTexts,
    findOcrSuspectIndices,
    consolidateSlidesWithOcr,
    findReviewSuggestions,
    findDuplicateSlideIndex,
    captureVideoRegion,
    recompressDataUrl,
    extractSlidesBinaryJump,
    extractSlidesParallelFast,
    transcribeAudioBlob,
    transcribeAudioChunks,
    enrichSlidesInBrowser,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.LectureSlideEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
