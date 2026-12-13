/* Calibrated similarity clustering + diversity-preserving target-count curation engine */
(function (global) {
  'use strict';

  function popcount32(x) {
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
  }

  function hamming64(aLo, aHi, bLo, bHi) {
    return popcount32((aLo ^ bLo) >>> 0) + popcount32((aHi ^ bHi) >>> 0);
  }

  function dot(a, b) {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += a[i] * b[i];
    return s;
  }

  function dateKeyUTC(tsSec) {
    if (!tsSec) return 'unknown';
    const d = new Date(tsSec * 1000);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function monthKeyUTC(tsSec) {
    if (!tsSec) return 'unknown';
    const d = new Date(tsSec * 1000);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }

  const PRESETS = {
    strict: {
      visDupPHash: 8, visDupSp: 0.82, visDupCol: 0.88,
      highSp: 0.89, highCol: 0.93,
      burstMaxDt: 60, burstSp: 0.58, burstCol: 0.72,
      flipDt: 20, flipSp: 0.48, flipCol: 0.85,
      colorDt: 35, colorSp: 0.38, colorCol: 0.93,
      rapidDt: 8, rapidSp: 0.34, rapidCol: 0.88,
      winMaxDt: 240, winSp: 0.74, winCol: 0.86,
      cohCol: 0.78, cohSp: 0.48, cohSpCol: 0.68
    },
    balanced: {
      visDupPHash: 10, visDupSp: 0.75, visDupCol: 0.85,
      highSp: 0.85, highCol: 0.90,
      burstMaxDt: 90, burstSp: 0.48, burstCol: 0.62,
      flipDt: 30, flipSp: 0.40, flipCol: 0.80,
      colorDt: 55, colorSp: 0.30, colorCol: 0.90,
      rapidDt: 10, rapidSp: 0.25, rapidCol: 0.85,
      winMaxDt: 360, winSp: 0.65, winCol: 0.82,
      cohCol: 0.72, cohSp: 0.40, cohSpCol: 0.60
    },
    aggressive: {
      visDupPHash: 13, visDupSp: 0.68, visDupCol: 0.80,
      highSp: 0.78, highCol: 0.85,
      burstMaxDt: 150, burstSp: 0.40, burstCol: 0.58,
      flipDt: 45, flipSp: 0.33, flipCol: 0.75,
      colorDt: 90, colorSp: 0.24, colorCol: 0.86,
      rapidDt: 20, rapidSp: 0.20, rapidCol: 0.80,
      winMaxDt: 600, winSp: 0.56, winCol: 0.78,
      cohCol: 0.65, cohSp: 0.32, cohSpCol: 0.54
    }
  };

  function areSimilar(a, b, P) {
    const dt = (a.timestampSec > 0 && b.timestampSec > 0) ? Math.abs(a.timestampSec - b.timestampSec) : -1;
    const pDist = hamming64(a.pHashLo, a.pHashHi, b.pHashLo, b.pHashHi);
    const sVal = dot(a.spatialVec, b.spatialVec);
    const cVal = dot(a.colorHist, b.colorHist);

    // 1. Visual near-duplicate regardless of timestamp
    if ((pDist <= P.visDupPHash && sVal >= P.visDupSp && cVal >= P.visDupCol) ||
        (sVal >= P.highSp && cVal >= P.highCol)) {
      return true;
    }

    // 1b. Same-day messaging copy matching camera photo
    if ((a.isWhatsApp !== b.isWhatsApp) && a.dayKey === b.dayKey && a.dayKey !== 'unknown' &&
        sVal >= 0.74 && cVal >= 0.85) {
      return true;
    }

    // Don't rely on timestamp proximity if either is a messaging copy, timestamps unknown, or only filesystem mtime
    if (a.isWhatsApp || b.isWhatsApp || !a.hasReliableTime || !b.hasReliableTime || dt < 0) return false;

    // 2a. Burst / rapid sequence
    if (dt <= P.burstMaxDt && sVal >= P.burstSp && cVal >= P.burstCol) return true;
    // 2b. Portrait/landscape or framing flip within short burst
    if (dt <= P.flipDt && sVal >= P.flipSp && cVal >= P.flipCol) return true;
    // 2c. High color consistency within close burst
    if (dt <= P.colorDt && cVal >= P.colorCol && sVal >= P.colorSp) return true;
    // 2d. Immediate burst with large framing shift
    if (dt <= P.rapidDt && cVal >= P.rapidCol && sVal >= P.rapidSp) return true;
    // 3. Wider window requires strong visual match
    if (dt > P.burstMaxDt && dt <= P.winMaxDt && sVal >= P.winSp && cVal >= P.winCol) return true;

    return false;
  }

  function isCohesive(indices, items, P) {
    if (indices.length <= 2) return true;
    for (let x = 0; x < indices.length; x++) {
      const a = items[indices[x]];
      for (let y = x + 1; y < indices.length; y++) {
        const b = items[indices[y]];
        const sv = dot(a.spatialVec, b.spatialVec);
        const cv = dot(a.colorHist, b.colorHist);
        const dt = (a.timestampSec > 0 && b.timestampSec > 0) ? Math.abs(a.timestampSec - b.timestampSec) : 0;

        if (!a.isWhatsApp && !b.isWhatsApp && dt > 300 && !(sv >= 0.60 && cv >= 0.80)) {
          return false;
        }
        if (!(cv >= P.cohCol || (sv >= P.cohSp && cv >= P.cohSpCol))) {
          return false;
        }
      }
    }
    return true;
  }

  function splitIfChained(comp, items, P) {
    if (isCohesive(comp, items, P)) return [comp];

    const subs = comp.map(idx => [idx]);
    while (subs.length > 1) {
      let bestA = -1, bestB = -1, bestSim = -1e9;
      for (let a = 0; a < subs.length; a++) {
        for (let b = a + 1; b < subs.length; b++) {
          const merged = subs[a].concat(subs[b]);
          if (!isCohesive(merged, items, P)) continue;
          let sum = 0, cnt = 0;
          for (const i of subs[a]) {
            for (const j of subs[b]) {
              sum += 0.6 * dot(items[i].spatialVec, items[j].spatialVec) +
                     0.4 * dot(items[i].colorHist, items[j].colorHist);
              cnt++;
            }
          }
          const avg = sum / cnt;
          if (avg > bestSim) { bestSim = avg; bestA = a; bestB = b; }
        }
      }
      if (bestA < 0) break;
      subs[bestA] = subs[bestA].concat(subs[bestB]).sort((u, v) => items[u].timestampSec - items[v].timestampSec);
      subs.splice(bestB, 1);
    }
    return subs;
  }

  function clusterSimilarPhotos(items, sensitivity = 'balanced') {
    const P = PRESETS[sensitivity] || PRESETS.balanced;
    const n = items.length;
    const adj = Array.from({ length: n }, () => []);

    for (let i = 0; i < n; i++) {
      const a = items[i];
      for (let j = i + 1; j < n; j++) {
        const b = items[j];
        const dt = (a.timestampSec > 0 && b.timestampSec > 0) ? Math.abs(a.timestampSec - b.timestampSec) : -1;
        const pDist = hamming64(a.pHashLo, a.pHashHi, b.pHashLo, b.pHashHi);
        if (dt > P.winMaxDt && pDist > 26 && a.isWhatsApp === b.isWhatsApp) continue;
        if (areSimilar(a, b, P)) {
          adj[i].push(j);
          adj[j].push(i);
        }
      }
    }

    const visited = new Uint8Array(n);
    const rawComps = [];
    for (let i = 0; i < n; i++) {
      if (visited[i]) continue;
      const comp = [];
      const q = [i];
      visited[i] = 1;
      for (let head = 0; head < q.length; head++) {
        const u = q[head];
        comp.push(u);
        for (const v of adj[u]) {
          if (!visited[v]) { visited[v] = 1; q.push(v); }
        }
      }
      comp.sort((u, v) => items[u].timestampSec - items[v].timestampSec);
      rawComps.push(comp);
    }

    const finalComps = [];
    for (const comp of rawComps) {
      if (comp.length <= 2) finalComps.push(comp);
      else finalComps.push(...splitIfChained(comp, items, P));
    }

    // Sort clusters chronologically by earliest non-WA member
    finalComps.sort((cA, cB) => items[cA[0]].timestampSec - items[cB[0]].timestampSec);

    const groups = finalComps.map((members, gIdx) => {
      let maxPix = 1, maxSharp = 1e-6, maxSize = 1, maxContrast = 1e-6;
      for (const idx of members) {
        const it = items[idx];
        const pix = it.width * it.height;
        if (pix > maxPix) maxPix = pix;
        if (it.sharpness > maxSharp) maxSharp = it.sharpness;
        if (it.fileSize > maxSize) maxSize = it.fileSize;
        if (it.contrast > maxContrast) maxContrast = it.contrast;
      }

      let bestIdx = members[0];
      let bestScore = -1e9;
      const memberScores = {};

      for (const idx of members) {
        const it = items[idx];
        const pix = it.width * it.height;
        const sharpN = it.sharpness / maxSharp;
        const sizeN = it.fileSize / maxSize;
        const expN = it.exposureScore;
        const conN = it.contrast / maxContrast;
        let score = 0.45 * sharpN + 0.25 * sizeN + 0.20 * expN + 0.10 * conN;
        if (!it.isWhatsApp && pix >= maxPix * 0.75) score += 10;
        else if (pix >= maxPix * 0.75) score += 5;
        memberScores[it.id] = score;
        if (score > bestScore) { bestScore = score; bestIdx = idx; }
      }

      const nonWA = members.filter(idx => !items[idx].isWhatsApp);
      const tList = (nonWA.length ? nonWA : members).map(idx => items[idx].timestampSec).filter(t => t > 0);
      const span = tList.length > 1 ? Math.max(...tList) - Math.min(...tList) : 0;

      return {
        groupId: gIdx + 1,
        memberIndices: members,
        memberIds: members.map(idx => items[idx].id),
        autoBestIdx: bestIdx,
        selectedIdx: bestIdx,
        memberScores,
        timeSpanSec: span
      };
    });

    return groups;
  }

  function pruneToTargetCount(items, groups, targetCount) {
    const m = groups.length;
    if (!targetCount || targetCount >= m || targetCount < 1) {
      return {
        keptGroupIndices: groups.map((_, i) => i),
        prunedSteps: []
      };
    }

    const reps = groups.map(g => items[g.selectedIdx]);
    const active = new Uint8Array(m).fill(1);

    const monthCount = new Map();
    const dayCount = new Map();
    for (let i = 0; i < m; i++) {
      const mk = reps[i].monthKey;
      const dk = reps[i].dayKey;
      monthCount.set(mk, (monthCount.get(mk) || 0) + 1);
      dayCount.set(dk, (dayCount.get(dk) || 0) + 1);
    }

    // Precompute pairwise visual similarity and dt
    const visSim = new Float32Array(m * m);
    const dtArr = new Float64Array(m * m);
    for (let i = 0; i < m; i++) {
      const a = reps[i];
      for (let j = i + 1; j < m; j++) {
        const b = reps[j];
        const s = Math.max(0, dot(a.spatialVec, b.spatialVec));
        const c = Math.max(0, dot(a.colorHist, b.colorHist));
        const p = 1 - hamming64(a.pHashLo, a.pHashHi, b.pHashLo, b.pHashHi) / 64;
        const v = 0.45 * s + 0.40 * c + 0.15 * p;
        visSim[i * m + j] = visSim[j * m + i] = v;
        const dt = (a.timestampSec > 0 && b.timestampSec > 0) ? Math.abs(a.timestampSec - b.timestampSec) : 1e12;
        dtArr[i * m + j] = dtArr[j * m + i] = dt;
      }
    }

    // Scene-fair intrinsic quality score
    const qual = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      const it = reps[i];
      const sharpScore = Math.min(1, Math.log(1 + it.sharpness) / Math.log(1 + 180));
      const resBonus = (!it.isWhatsApp && it.width * it.height >= 4000000) ? 0.25 : 0;
      const burstBonus = 0.08 * Math.log2(1 + groups[i].memberIndices.length);
      const tinyPen = (it.fileSize < 450000 && !it.isWhatsApp) ? -0.35 : 0;
      const blurPen = (it.sharpness < 7) ? -0.30 : 0;
      qual[i] = 0.35 * sharpScore + 0.30 * it.exposureScore + resBonus + burstBonus + tinyPen + blurPen;
    }

    const prunedSteps = [];
    let remaining = m;

    while (remaining > targetCount) {
      let bestI = -1, bestJ = -1, bestRed = -1e9;

      for (let i = 0; i < m; i++) {
        if (!active[i]) continue;
        const a = reps[i];
        const mcI = monthCount.get(a.monthKey) || 1;
        const dcI = dayCount.get(a.dayKey) || 1;
        const rowOff = i * m;

        for (let j = i + 1; j < m; j++) {
          if (!active[j]) continue;
          const b = reps[j];
          const dt = dtArr[rowOff + j];
          const v = visSim[rowOff + j];

          let timeScore = 0;
          if (!a.isWhatsApp && !b.isWhatsApp && a.hasReliableTime && b.hasReliableTime) {
            if (dt <= 120) timeScore = 1.45;
            else if (dt <= 300) timeScore = 1.12;
            else if (dt <= 600) timeScore = 0.88;
            else if (dt <= 1800) timeScore = 0.68;
            else if (dt <= 7200) timeScore = 0.42;
            else if (a.dayKey === b.dayKey && a.dayKey !== 'unknown') timeScore = 0.12;
            else if (dt <= 14 * 86400) timeScore = 0.03;
          } else if (a.dayKey === b.dayKey && a.dayKey !== 'unknown') {
            timeScore = 0.10;
          }

          const mcJ = monthCount.get(b.monthKey) || 1;
          const minMonthCnt = Math.min(mcI, mcJ);
          let sparseProtect = 0;
          if (minMonthCnt <= 4 && dt > 120) sparseProtect = -1.50;
          else if (minMonthCnt <= 10 && dt > 300) sparseProtect = -0.80;

          let densityBonus = 0;
          if (dt <= 1800 && dcI >= 3) densityBonus += 0.08 * Math.log2(dcI);
          const maxMonthCnt = Math.max(mcI, mcJ);
          if (maxMonthCnt > 22) densityBonus += 0.08 * Math.log2(maxMonthCnt / 18);

          const red = timeScore + 2.00 * v + densityBonus + sparseProtect;
          if (red > bestRed) {
            bestRed = red;
            bestI = i;
            bestJ = j;
          }
        }
      }

      let scoreI = qual[bestI];
      let scoreJ = qual[bestJ];
      const a = reps[bestI], b = reps[bestJ];

      if (a.monthKey !== b.monthKey) {
        const mcI = monthCount.get(a.monthKey), mcJ = monthCount.get(b.monthKey);
        if (mcI > mcJ) scoreI -= 0.25;
        else if (mcJ > mcI) scoreJ -= 0.25;
      }
      if (a.dayKey !== b.dayKey) {
        const dcI = dayCount.get(a.dayKey), dcJ = dayCount.get(b.dayKey);
        if (dcI > dcJ) scoreI -= 0.20;
        else if (dcJ > dcI) scoreJ -= 0.20;
      }

      let crowdI = 0, crowdJ = 0;
      for (let k = 0; k < m; k++) {
        if (!active[k] || k === bestI || k === bestJ) continue;
        if (dtArr[bestI * m + k] <= 1800) crowdI += 0.12 + 0.10 * visSim[bestI * m + k];
        if (dtArr[bestJ * m + k] <= 1800) crowdJ += 0.12 + 0.10 * visSim[bestJ * m + k];
      }
      scoreI -= Math.min(0.25, crowdI * 0.15);
      scoreJ -= Math.min(0.25, crowdJ * 0.15);

      const keptG = scoreI >= scoreJ ? bestI : bestJ;
      const droppedG = scoreI >= scoreJ ? bestJ : bestI;

      active[droppedG] = 0;
      monthCount.set(reps[droppedG].monthKey, (monthCount.get(reps[droppedG].monthKey) || 1) - 1);
      dayCount.set(reps[droppedG].dayKey, (dayCount.get(reps[droppedG].dayKey) || 1) - 1);
      remaining--;

      prunedSteps.push({
        step: prunedSteps.length + 1,
        keptGroupIdx: keptG,
        droppedGroupIdx: droppedG,
        dtSec: dtArr[bestI * m + bestJ],
        visualSim: visSim[bestI * m + bestJ],
        redundancy: bestRed
      });
    }

    const keptGroupIndices = [];
    for (let i = 0; i < m; i++) if (active[i]) keptGroupIndices.push(i);
    return { keptGroupIndices, prunedSteps };
  }

  global.PhotoCluster = {
    clusterSimilarPhotos,
    pruneToTargetCount,
    dateKeyUTC,
    monthKeyUTC
  };
})(window);
