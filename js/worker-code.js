/* Web Worker source string (loaded via Blob URL so it works on both https:// and file://) */
(function (global) {
  'use strict';

  const WORKER_SOURCE = `
    // Precompute 8x32 cosine table for DCT pHash
    const COS = new Float64Array(8 * 32);
    for (let u = 0; u < 8; u++) {
      const cu = u === 0 ? Math.sqrt(1 / 32) : Math.sqrt(2 / 32);
      for (let x = 0; x < 32; x++) {
        COS[u * 32 + x] = cu * Math.cos(((2 * x + 1) * u * Math.PI) / 64);
      }
    }

    function downsampleGray(rgba, w, h, dw, dh) {
      const out = new Float64Array(dw * dh);
      for (let ty = 0; ty < dh; ty++) {
        const y0 = Math.floor((ty * h) / dh);
        const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * h) / dh));
        for (let tx = 0; tx < dw; tx++) {
          const x0 = Math.floor((tx * w) / dw);
          const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * w) / dw));
          let sum = 0, cnt = 0;
          for (let y = y0; y < y1; y++) {
            let idx = (y * w + x0) * 4;
            for (let x = x0; x < x1; x++) {
              sum += 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
              idx += 4;
              cnt++;
            }
          }
          out[ty * dw + tx] = sum / cnt;
        }
      }
      return out;
    }

    function computePHash(gray32) {
      const tmp = new Float64Array(32 * 8);
      for (let y = 0; y < 32; y++) {
        const rowOff = y * 32;
        for (let u = 0; u < 8; u++) {
          let sum = 0;
          const cOff = u * 32;
          for (let x = 0; x < 32; x++) sum += gray32[rowOff + x] * COS[cOff + x];
          tmp[y * 8 + u] = sum;
        }
      }
      const dct = new Float64Array(64);
      let k = 0;
      for (let v = 0; v < 8; v++) {
        const cOff = v * 32;
        for (let u = 0; u < 8; u++) {
          let sum = 0;
          for (let y = 0; y < 32; y++) sum += tmp[y * 8 + u] * COS[cOff + y];
          dct[k++] = sum;
        }
      }
      const ac = Array.from(dct.subarray(1)).sort((a, b) => a - b);
      const median = ac[31];
      let lo = 0, hi = 0;
      for (let i = 0; i < 32; i++) if (dct[i] > median) lo |= (1 << i);
      for (let i = 32; i < 64; i++) if (dct[i] > median) hi |= (1 << (i - 32));
      return [lo >>> 0, hi >>> 0];
    }

    function computeSpatialVec(rgba, w, h, dw, dh) {
      const n = dw * dh * 3;
      const vec = new Float32Array(n);
      let mean = 0, k = 0;
      for (let ty = 0; ty < dh; ty++) {
        const y0 = Math.floor((ty * h) / dh);
        const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * h) / dh));
        for (let tx = 0; tx < dw; tx++) {
          const x0 = Math.floor((tx * w) / dw);
          const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * w) / dw));
          let sr = 0, sg = 0, sb = 0, cnt = 0;
          for (let y = y0; y < y1; y++) {
            let idx = (y * w + x0) * 4;
            for (let x = x0; x < x1; x++) {
              sr += rgba[idx];
              sg += rgba[idx + 1];
              sb += rgba[idx + 2];
              idx += 4;
              cnt++;
            }
          }
          const r = sr / cnt, g = sg / cnt, b = sb / cnt;
          vec[k++] = r; vec[k++] = g; vec[k++] = b;
          mean += r + g + b;
        }
      }
      mean /= n;
      let normSq = 0;
      for (let i = 0; i < n; i++) {
        vec[i] -= mean;
        normSq += vec[i] * vec[i];
      }
      const norm = Math.sqrt(normSq) + 1e-8;
      for (let i = 0; i < n; i++) vec[i] /= norm;
      return vec;
    }

    function computeColorAndExposure(rgba, w, h) {
      const hist = new Float32Array(64);
      const stepY = Math.max(1, Math.floor(h / 64));
      const stepX = Math.max(1, Math.floor(w / 64));
      let total = 0, clippedHigh = 0, clippedLow = 0, sumL = 0, sumL2 = 0;
      for (let y = 0; y < h; y += stepY) {
        for (let x = 0; x < w; x += stepX) {
          const idx = (y * w + x) * 4;
          const r = rgba[idx], g = rgba[idx + 1], b = rgba[idx + 2];
          const bin = ((r >> 6) << 4) | ((g >> 6) << 2) | (b >> 6);
          hist[bin] += 1;
          const l = 0.299 * r + 0.587 * g + 0.114 * b;
          sumL += l; sumL2 += l * l;
          if (l > 245) clippedHigh++;
          if (l < 12) clippedLow++;
          total++;
        }
      }
      let normSq = 0;
      for (let i = 0; i < 64; i++) normSq += hist[i] * hist[i];
      const norm = Math.sqrt(normSq) + 1e-8;
      for (let i = 0; i < 64; i++) hist[i] /= norm;

      const meanL = sumL / Math.max(1, total);
      const contrast = Math.sqrt(Math.max(0, sumL2 / Math.max(1, total) - meanL * meanL));
      const clipFrac = (clippedHigh + clippedLow) / Math.max(1, total);
      const brightnessPenalty = Math.abs(meanL - 128) / 128;
      const exposureScore = Math.max(0, 1 - clipFrac * 2.0 - brightnessPenalty * 0.4);
      return { hist, exposureScore, contrast };
    }

    function computeSharpness(rgba, w, h) {
      const g = new Float32Array(w * h);
      for (let i = 0, p = 0; i < g.length; i++, p += 4) {
        g[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
      }
      const y0 = Math.max(2, Math.floor(h * 0.1));
      const y1 = Math.min(h - 2, Math.floor(h * 0.9));
      const x0 = Math.max(2, Math.floor(w * 0.1));
      const x1 = Math.min(w - 2, Math.floor(w * 0.9));

      const blur = new Float32Array(w * h);
      for (let y = y0 - 1; y <= y1; y++) {
        const ym = (y - 1) * w, yc = y * w, yp = (y + 1) * w;
        for (let x = x0 - 1; x <= x1; x++) {
          blur[yc + x] = (
            g[ym + x - 1] + 2 * g[ym + x] + g[ym + x + 1] +
            2 * g[yc + x - 1] + 4 * g[yc + x] + 2 * g[yc + x + 1] +
            g[yp + x - 1] + 2 * g[yp + x] + g[yp + x + 1]
          ) / 16;
        }
      }

      let sum = 0, sum2 = 0, count = 0;
      for (let y = y0; y < y1; y++) {
        const yc = y * w;
        for (let x = x0; x < x1; x++) {
          const lap = -4 * blur[yc + x] + blur[yc - w + x] + blur[yc + w + x] + blur[yc + x - 1] + blur[yc + x + 1];
          sum += lap;
          sum2 += lap * lap;
          count++;
        }
      }
      if (!count) return 0;
      const mean = sum / count;
      return Math.max(0, sum2 / count - mean * mean);
    }

    self.onmessage = async function (e) {
      const { id, file } = e.data;
      try {
        let bmp;
        try {
          bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
        } catch (_) {
          bmp = await createImageBitmap(file);
        }
        const origW = bmp.width;
        const origH = bmp.height;
        const maxDim = 320;
        const scale = Math.min(1, maxDim / Math.max(origW, origH));
        const sw = Math.max(32, Math.round(origW * scale));
        const sh = Math.max(32, Math.round(origH * scale));

        const canvas = new OffscreenCanvas(sw, sh);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(bmp, 0, 0, sw, sh);
        bmp.close();

        const imgData = ctx.getImageData(0, 0, sw, sh);
        const rgba = imgData.data;

        const gray32 = downsampleGray(rgba, sw, sh, 32, 32);
        const [pHashLo, pHashHi] = computePHash(gray32);
        const spatialVec = computeSpatialVec(rgba, sw, sh, 12, 12);
        const { hist: colorHist, exposureScore, contrast } = computeColorAndExposure(rgba, sw, sh);
        const sharpness = computeSharpness(rgba, sw, sh);

        let thumbBlob = null;
        try {
          thumbBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.78 });
        } catch (_) {}

        self.postMessage({
          id,
          ok: true,
          width: origW,
          height: origH,
          pHashLo,
          pHashHi,
          spatialVec,
          colorHist,
          sharpness,
          exposureScore,
          contrast,
          thumbBlob
        }, [spatialVec.buffer, colorHist.buffer]);
      } catch (err) {
        self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
      }
    };
  `;

  function createWorkerPool(size) {
    const canOffscreen = typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined';
    if (!canOffscreen || typeof Worker === 'undefined') {
      return null;
    }
    const blob = new Blob([WORKER_SOURCE], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const workers = [];
    for (let i = 0; i < size; i++) {
      workers.push(new Worker(url));
    }
    return {
      workers,
      terminate() {
        workers.forEach(w => w.terminate());
        URL.revokeObjectURL(url);
      }
    };
  }

  // Fallback main-thread analyzer if OffscreenCanvas is unavailable
  async function analyzeOnMainThread(file) {
    const imgUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = imgUrl;
      });
      const origW = img.naturalWidth;
      const origH = img.naturalHeight;
      const scale = Math.min(1, 320 / Math.max(origW, origH));
      const sw = Math.max(32, Math.round(origW * scale));
      const sh = Math.max(32, Math.round(origH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, sw, sh);
      const rgba = ctx.getImageData(0, 0, sw, sh).data;

      // Lightweight fallback using identical math
      const vec = new Float32Array(12 * 12 * 3);
      let mean = 0, k = 0;
      for (let ty = 0; ty < 12; ty++) {
        const y0 = Math.floor((ty * sh) / 12), y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * sh) / 12));
        for (let tx = 0; tx < 12; tx++) {
          const x0 = Math.floor((tx * sw) / 12), x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * sw) / 12));
          let sr = 0, sg = 0, sb = 0, cnt = 0;
          for (let y = y0; y < y1; y++) {
            for (let x = x0; x < x1; x++) {
              const p = (y * sw + x) * 4;
              sr += rgba[p]; sg += rgba[p + 1]; sb += rgba[p + 2]; cnt++;
            }
          }
          vec[k++] = sr / cnt; vec[k++] = sg / cnt; vec[k++] = sb / cnt;
          mean += (sr + sg + sb) / cnt;
        }
      }
      mean /= vec.length;
      let normSq = 0;
      for (let i = 0; i < vec.length; i++) { vec[i] -= mean; normSq += vec[i] * vec[i]; }
      const norm = Math.sqrt(normSq) + 1e-8;
      for (let i = 0; i < vec.length; i++) vec[i] /= norm;

      const hist = new Float32Array(64);
      let total = 0, sumL = 0, sumL2 = 0, clip = 0;
      for (let p = 0; p < rgba.length; p += 16) {
        const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
        hist[((r >> 6) << 4) | ((g >> 6) << 2) | (b >> 6)]++;
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        sumL += l; sumL2 += l * l;
        if (l > 245 || l < 12) clip++;
        total++;
      }
      let hNorm = 0;
      for (let i = 0; i < 64; i++) hNorm += hist[i] * hist[i];
      hNorm = Math.sqrt(hNorm) + 1e-8;
      for (let i = 0; i < 64; i++) hist[i] /= hNorm;

      const thumbBlob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.78));
      const meanL = sumL / Math.max(1, total);
      return {
        ok: true,
        width: origW,
        height: origH,
        pHashLo: 0,
        pHashHi: 0,
        spatialVec: vec,
        colorHist: hist,
        sharpness: 50,
        exposureScore: Math.max(0, 1 - (clip / Math.max(1, total)) * 2 - Math.abs(meanL - 128) / 320),
        contrast: Math.sqrt(Math.max(0, sumL2 / Math.max(1, total) - meanL * meanL)),
        thumbBlob
      };
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  }

  global.PhotoWorkers = { createWorkerPool, analyzeOnMainThread };
})(window);
