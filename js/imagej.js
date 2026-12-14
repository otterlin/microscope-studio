/* ==========================================================================
   MicroScope Studio — ImageJ / Fiji-Inspired Scientific Image Processing Engine
   Features:
   - Histograms (Gray / RGB + Mean / StdDev / Min / Max)
   - LUT Pseudocolor Maps (Fire, Viridis, GFP, RFP, Cyan, Spectrum, HiLo)
   - RGB Channel Splitting & 2x2 Quad View
   - ImageJ Filters (8-bit, Invert, Auto-Contrast, HistEq, Subtract Background,
     Gaussian Blur, Median, Sharpen, Sobel Find Edges)
   - Auto/Manual Thresholding (Otsu, Triangle, Mean) + Red Overlay
   - Binary Watershed (Distance Transform + Peak Flooding for touching cells)
   - Analyze Particles (Area, Perimeter, Circularity, Aspect Ratio, Feret, IntDen)
   - Line Plot Profile (Gray / R / G / B intensity vs calibrated distance)
   ========================================================================== */
window.MicroApp = window.MicroApp || {};

(function (App) {
  // --------------------------------------------------------------------------
  // 1. Scientific Lookup Tables (256 x RGB)
  // --------------------------------------------------------------------------
  function lerpStops(stops) {
    const lut = new Uint8Array(256 * 3);
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let s0 = stops[0], s1 = stops[stops.length - 1];
      for (let k = 0; k < stops.length - 1; k++) {
        if (t >= stops[k][0] && t <= stops[k + 1][0]) {
          s0 = stops[k];
          s1 = stops[k + 1];
          break;
        }
      }
      const span = Math.max(1e-6, s1[0] - s0[0]);
      const u = (t - s0[0]) / span;
      lut[i * 3] = Math.round(s0[1] + (s1[1] - s0[1]) * u);
      lut[i * 3 + 1] = Math.round(s0[2] + (s1[2] - s0[2]) * u);
      lut[i * 3 + 2] = Math.round(s0[3] + (s1[3] - s0[3]) * u);
    }
    return lut;
  }

  const LUTS = {
    gray: lerpStops([[0, 0, 0, 0], [1, 255, 255, 255]]),
    fire: lerpStops([
      [0.0, 0, 0, 0],
      [0.18, 42, 0, 128],
      [0.38, 160, 0, 180],
      [0.58, 235, 60, 20],
      [0.80, 255, 195, 0],
      [1.0, 255, 255, 255]
    ]),
    viridis: lerpStops([
      [0.0, 68, 1, 84],
      [0.25, 59, 82, 139],
      [0.50, 33, 145, 140],
      [0.75, 94, 201, 98],
      [1.0, 253, 231, 37]
    ]),
    cyan: lerpStops([
      [0.0, 0, 0, 0],
      [0.45, 0, 145, 210],
      [0.80, 110, 240, 255],
      [1.0, 255, 255, 255]
    ]),
    gfp: lerpStops([
      [0.0, 0, 0, 0],
      [0.55, 0, 210, 45],
      [0.88, 150, 255, 120],
      [1.0, 255, 255, 255]
    ]),
    rfp: lerpStops([
      [0.0, 0, 0, 0],
      [0.55, 225, 20, 30],
      [0.88, 255, 150, 110],
      [1.0, 255, 255, 255]
    ]),
    spectrum: lerpStops([
      [0.0, 40, 0, 130],
      [0.2, 0, 70, 255],
      [0.4, 0, 220, 220],
      [0.6, 40, 230, 40],
      [0.8, 255, 210, 0],
      [1.0, 245, 20, 20]
    ]),
    hilo: (() => {
      const lut = lerpStops([[0, 0, 0, 0], [1, 255, 255, 255]]);
      // ImageJ HiLo: 0 -> pure Blue (underexposed), 255 -> pure Red (saturated)
      for (let i = 0; i <= 2; i++) {
        lut[i * 3] = 0; lut[i * 3 + 1] = 80; lut[i * 3 + 2] = 255;
      }
      for (let i = 253; i <= 255; i++) {
        lut[i * 3] = 255; lut[i * 3 + 1] = 20; lut[i * 3 + 2] = 20;
      }
      return lut;
    })()
  };

  function applyLUT(imageData, lutName) {
    if (!lutName || lutName === 'none') return;
    const lut = LUTS[lutName];
    if (!lut) return;
    const d = imageData.data;
    for (let i = 0; i < d.length; i += 4) {
      const g = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] + 0.5) | 0;
      const o = g * 3;
      d[i] = lut[o];
      d[i + 1] = lut[o + 1];
      d[i + 2] = lut[o + 2];
    }
  }

  function drawLutColorBar(ctx, lutName, imgW, imgH) {
    if (!lutName || lutName === 'none' || !LUTS[lutName]) return;
    const lut = LUTS[lutName];
    const barW = Math.max(18, Math.round(imgW * 0.018));
    const barH = Math.max(120, Math.round(imgH * 0.28));
    const margin = Math.max(18, Math.round(imgW * 0.022));
    const bx = imgW - margin - barW - 34;
    const by = margin;

    ctx.save();
    ctx.fillStyle = 'rgba(7, 11, 18, 0.78)';
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx - 8, by - 8, barW + 44, barH + 16, 6);
    ctx.fill();
    ctx.stroke();

    for (let y = 0; y < barH; y++) {
      const idx = Math.round(((barH - 1 - y) / Math.max(1, barH - 1)) * 255) * 3;
      ctx.fillStyle = `rgb(${lut[idx]},${lut[idx + 1]},${lut[idx + 2]})`;
      ctx.fillRect(bx, by + y, barW, 1.5);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.strokeRect(bx, by, barW, barH);

    const fontSize = Math.max(11, Math.round(imgW * 0.011));
    ctx.font = `700 ${fontSize}px Consolas, monospace`;
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('255', bx + barW + 6, by + 4);
    ctx.fillText('128', bx + barW + 6, by + barH / 2);
    ctx.fillText('0', bx + barW + 6, by + barH - 4);
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 2. Histogram & Image Statistics
  // --------------------------------------------------------------------------
  function computeHistogram(imageData) {
    const d = imageData.data;
    const gray = new Uint32Array(256);
    const rH = new Uint32Array(256);
    const gH = new Uint32Array(256);
    const bH = new Uint32Array(256);
    const n = d.length / 4;

    let sum = 0, sum2 = 0, min = 255, max = 0;
    let rSum = 0, gSum = 0, bSum = 0;

    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const y = (0.299 * r + 0.587 * g + 0.114 * b + 0.5) | 0;
      gray[y]++;
      rH[r]++; gH[g]++; bH[b]++;
      sum += y;
      sum2 += y * y;
      if (y < min) min = y;
      if (y > max) max = y;
      rSum += r; gSum += g; bSum += b;
    }

    const mean = n ? sum / n : 0;
    const variance = n ? Math.max(0, sum2 / n - mean * mean) : 0;
    return {
      gray, r: rH, g: gH, b: bH,
      count: n,
      mean,
      stdDev: Math.sqrt(variance),
      min, max,
      meanR: n ? rSum / n : 0,
      meanG: n ? gSum / n : 0,
      meanB: n ? bSum / n : 0
    };
  }

  function drawHistogram(canvas, hist, thresholdRange = null) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#080d16';
    ctx.fillRect(0, 0, w, h);

    if (!hist || !hist.count) return;

    let peak = 1;
    for (let i = 1; i < 255; i++) {
      if (hist.gray[i] > peak) peak = hist.gray[i];
    }
    peak = Math.max(peak, hist.gray[0] * 0.5, hist.gray[255] * 0.5, 1);

    // Subtle grid
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const x = (w * i) / 4;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }

    // Threshold highlight band (ImageJ red overlay indicator)
    if (thresholdRange) {
      const x0 = (thresholdRange.min / 255) * w;
      const x1 = (thresholdRange.max / 255) * w;
      ctx.fillStyle = 'rgba(239, 68, 68, 0.28)';
      ctx.fillRect(x0, 0, Math.max(1, x1 - x0), h);
    }

    // Draw gray histogram bars
    const bw = w / 256;
    for (let i = 0; i < 256; i++) {
      const norm = Math.min(1, hist.gray[i] / peak);
      const bh = norm * (h - 6);
      const inThresh = thresholdRange && i >= thresholdRange.min && i <= thresholdRange.max;
      ctx.fillStyle = inThresh ? '#f87171' : '#38bdf8';
      ctx.fillRect(i * bw, h - bh, Math.max(1, bw + 0.3), bh);
    }
  }

  // --------------------------------------------------------------------------
  // 3. Auto-Thresholding (Otsu, Triangle, Mean)
  // --------------------------------------------------------------------------
  function otsuThreshold(histGray, total) {
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * histGray[i];
    let sumB = 0, wB = 0, maxVar = -1, bestT = 128;
    for (let t = 0; t < 256; t++) {
      wB += histGray[t];
      if (wB === 0) continue;
      const wF = total - wB;
      if (wF === 0) break;
      sumB += t * histGray[t];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > maxVar) {
        maxVar = between;
        bestT = t;
      }
    }
    return bestT;
  }

  function triangleThreshold(histGray) {
    let minI = 0, maxI = 255, peakI = 0, peakV = 0;
    while (minI < 255 && histGray[minI] === 0) minI++;
    while (maxI > 0 && histGray[maxI] === 0) maxI--;
    for (let i = minI; i <= maxI; i++) {
      if (histGray[i] > peakV) { peakV = histGray[i]; peakI = i; }
    }
    const leftSpan = peakI - minI;
    const rightSpan = maxI - peakI;
    const useLeft = leftSpan > rightSpan;
    const endI = useLeft ? minI : maxI;

    const x1 = peakI, y1 = peakV;
    const x2 = endI, y2 = histGray[endI];
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;

    let bestI = peakI, bestDist = -1;
    const start = Math.min(peakI, endI), stop = Math.max(peakI, endI);
    for (let i = start; i <= stop; i++) {
      const dist = Math.abs(dy * i - dx * histGray[i] + x2 * y1 - y2 * x1) / len;
      if (dist > bestDist) { bestDist = dist; bestI = i; }
    }
    return bestI;
  }

  function computeAutoThreshold(imageData, method = 'otsu', darkObjects = true) {
    const hist = computeHistogram(imageData);
    let t = 128;
    if (method === 'otsu') t = otsuThreshold(hist.gray, hist.count);
    else if (method === 'triangle') t = triangleThreshold(hist.gray);
    else if (method === 'mean') t = Math.round(hist.mean);

    return darkObjects
      ? { min: 0, max: Math.max(1, t), threshold: t }
      : { min: Math.min(254, t), max: 255, threshold: t };
  }

  // --------------------------------------------------------------------------
  // 4. ImageJ Spatial Filters & Enhancement Pipeline
  // --------------------------------------------------------------------------
  function applyGrayscale(imageData) {
    const d = imageData.data;
    for (let i = 0; i < d.length; i += 4) {
      const y = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] + 0.5) | 0;
      d[i] = d[i + 1] = d[i + 2] = y;
    }
  }

  function applyInvert(imageData) {
    const d = imageData.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = 255 - d[i];
      d[i + 1] = 255 - d[i + 1];
      d[i + 2] = 255 - d[i + 2];
    }
  }

  /** ImageJ Enhance Contrast (0.35% saturated histogram stretch) */
  function applyAutoContrast(imageData, satPct = 0.35) {
    const hist = computeHistogram(imageData);
    const clip = Math.floor((hist.count * satPct) / 100);
    let lo = 0, hi = 255, acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist.gray[i];
      if (acc > clip) { lo = i; break; }
    }
    acc = 0;
    for (let i = 255; i >= 0; i--) {
      acc += hist.gray[i];
      if (acc > clip) { hi = i; break; }
    }
    if (hi <= lo) return;
    const scale = 255 / (hi - lo);
    const d = imageData.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = Math.max(0, Math.min(255, (d[i] - lo) * scale));
      d[i + 1] = Math.max(0, Math.min(255, (d[i + 1] - lo) * scale));
      d[i + 2] = Math.max(0, Math.min(255, (d[i + 2] - lo) * scale));
    }
  }

  /** Histogram Equalization (Luminance preserving) */
  function applyHistogramEq(imageData) {
    const hist = computeHistogram(imageData);
    const cdf = new Float32Array(256);
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist.gray[i];
      cdf[i] = acc / Math.max(1, hist.count);
    }
    const d = imageData.data;
    for (let i = 0; i < d.length; i += 4) {
      const y = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] + 0.5) | 0;
      const target = cdf[y] * 255;
      const ratio = y > 2 ? target / y : 1;
      d[i] = Math.max(0, Math.min(255, d[i] * ratio));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] * ratio));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] * ratio));
    }
  }

  /** Separable 1D Gaussian Blur (fast for real-time & high-res) */
  function applyGaussianBlur(imageData, sigma = 1.6) {
    const { width: w, height: h, data: d } = imageData;
    const radius = Math.max(1, Math.min(12, Math.ceil(sigma * 2.5)));
    const size = radius * 2 + 1;
    const kernel = new Float32Array(size);
    let kSum = 0;
    const s2 = 2 * sigma * sigma;
    for (let i = -radius; i <= radius; i++) {
      const v = Math.exp(-(i * i) / s2);
      kernel[i + radius] = v;
      kSum += v;
    }
    for (let i = 0; i < size; i++) kernel[i] /= kSum;

    const tmp = new Float32Array(w * h * 3);
    // Horizontal pass
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0;
        for (let k = -radius; k <= radius; k++) {
          const sx = x + k < 0 ? 0 : (x + k >= w ? w - 1 : x + k);
          const idx = (row + sx) * 4;
          const wt = kernel[k + radius];
          r += d[idx] * wt;
          g += d[idx + 1] * wt;
          b += d[idx + 2] * wt;
        }
        const tIdx = (row + x) * 3;
        tmp[tIdx] = r; tmp[tIdx + 1] = g; tmp[tIdx + 2] = b;
      }
    }
    // Vertical pass
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0;
        for (let k = -radius; k <= radius; k++) {
          const sy = y + k < 0 ? 0 : (y + k >= h ? h - 1 : y + k);
          const tIdx = (sy * w + x) * 3;
          const wt = kernel[k + radius];
          r += tmp[tIdx] * wt;
          g += tmp[tIdx + 1] * wt;
          b += tmp[tIdx + 2] * wt;
        }
        const idx = (row + x) * 4;
        d[idx] = r; d[idx + 1] = g; d[idx + 2] = b;
      }
    }
  }

  /** Fast 3x3 Median Filter (removes salt-and-pepper noise while preserving edges) */
  function applyMedianFilter(imageData) {
    const { width: w, height: h, data: d } = imageData;
    const src = new Uint8ClampedArray(d);
    const bufR = new Uint8Array(9), bufG = new Uint8Array(9), bufB = new Uint8Array(9);

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const row = (y + dy) * w;
          for (let dx = -1; dx <= 1; dx++) {
            const idx = (row + x + dx) * 4;
            bufR[n] = src[idx];
            bufG[n] = src[idx + 1];
            bufB[n] = src[idx + 2];
            n++;
          }
        }
        bufR.sort(); bufG.sort(); bufB.sort();
        const out = (y * w + x) * 4;
        d[out] = bufR[4];
        d[out + 1] = bufG[4];
        d[out + 2] = bufB[4];
      }
    }
  }

  /** ImageJ Sharpen (3x3 Laplacian enhancement) */
  function applySharpen(imageData) {
    const { width: w, height: h, data: d } = imageData;
    const src = new Uint8ClampedArray(d);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const c = (y * w + x) * 4;
        const t = ((y - 1) * w + x) * 4;
        const b = ((y + 1) * w + x) * 4;
        const l = c - 4;
        const r = c + 4;
        for (let ch = 0; ch < 3; ch++) {
          const val = 5 * src[c + ch] - src[t + ch] - src[b + ch] - src[l + ch] - src[r + ch];
          d[c + ch] = val < 0 ? 0 : (val > 255 ? 255 : val);
        }
      }
    }
  }

  /** ImageJ Find Edges (Sobel 3x3 gradient magnitude) */
  function applyFindEdges(imageData) {
    const { width: w, height: h, data: d } = imageData;
    const gray = new Float32Array(w * h);
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      gray[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    }
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const p = row + x;
        const gx =
          -gray[p - w - 1] + gray[p - w + 1]
          - 2 * gray[p - 1] + 2 * gray[p + 1]
          - gray[p + w - 1] + gray[p + w + 1];
        const gy =
          -gray[p - w - 1] - 2 * gray[p - w] - gray[p - w + 1]
          + gray[p + w - 1] + 2 * gray[p + w] + gray[p + w + 1];
        const mag = Math.min(255, Math.hypot(gx, gy));
        const idx = p * 4;
        d[idx] = d[idx + 1] = d[idx + 2] = mag;
      }
    }
  }

  /**
   * ImageJ-style Subtract Background (Fast large-radius illumination flattening
   * using integral image box-blur to estimate uneven brightfield/darkfield background).
   */
  function applySubtractBackground(imageData, radius = 35, lightBackground = true) {
    const { width: w, height: h, data: d } = imageData;
    const n = w * h;
    // Build integral images for R, G, B
    const w1 = w + 1;
    const intR = new Float64Array(w1 * (h + 1));
    const intG = new Float64Array(w1 * (h + 1));
    const intB = new Float64Array(w1 * (h + 1));

    for (let y = 1; y <= h; y++) {
      let rowR = 0, rowG = 0, rowB = 0;
      const srcRow = (y - 1) * w;
      const curRow = y * w1;
      const prevRow = (y - 1) * w1;
      for (let x = 1; x <= w; x++) {
        const idx = (srcRow + x - 1) * 4;
        rowR += d[idx]; rowG += d[idx + 1]; rowB += d[idx + 2];
        intR[curRow + x] = intR[prevRow + x] + rowR;
        intG[curRow + x] = intG[prevRow + x] + rowG;
        intB[curRow + x] = intB[prevRow + x] + rowB;
      }
    }

    const r = Math.max(8, Math.min(120, Math.round(radius)));
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r);
      const y1 = Math.min(h, y + r + 1);
      const r0 = y0 * w1, r1 = y1 * w1;
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r);
        const x1 = Math.min(w, x + r + 1);
        const area = (y1 - y0) * (x1 - x0);
        const bgR = (intR[r1 + x1] - intR[r0 + x1] - intR[r1 + x0] + intR[r0 + x0]) / area;
        const bgG = (intG[r1 + x1] - intG[r0 + x1] - intG[r1 + x0] + intG[r0 + x0]) / area;
        const bgB = (intB[r1 + x1] - intB[r0 + x1] - intB[r1 + x0] + intB[r0 + x0]) / area;

        const idx = (y * w + x) * 4;
        if (lightBackground) {
          // Brightfield flat-field correction: normalize background to clean white (~242)
          d[idx] = Math.max(0, Math.min(255, 242 + (d[idx] - bgR)));
          d[idx + 1] = Math.max(0, Math.min(255, 242 + (d[idx + 1] - bgG)));
          d[idx + 2] = Math.max(0, Math.min(255, 242 + (d[idx + 2] - bgB)));
        } else {
          // Darkfield/Fluorescence background subtraction
          d[idx] = Math.max(0, Math.min(255, d[idx] - bgR));
          d[idx + 1] = Math.max(0, Math.min(255, d[idx + 1] - bgG));
          d[idx + 2] = Math.max(0, Math.min(255, d[idx + 2] - bgB));
        }
      }
    }
    return n;
  }

  /**
   * RGB Channel View (Image -> Color -> Split Channels)
   * mode: 'composite' | 'red' | 'green' | 'blue' | 'quad'
   */
  function applyChannelMode(ctx, sourceCanvas, mode) {
    if (!mode || mode === 'composite') return;
    const w = sourceCanvas.width;
    const h = sourceCanvas.height;

    if (mode === 'quad') {
      const imgData = ctx.getImageData(0, 0, w, h);
      const hw = Math.floor(w / 2);
      const hh = Math.floor(h / 2);

      // Helper to render tinted channel quadrant
      const makeCh = (ch) => {
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const cctx = c.getContext('2d');
        const out = cctx.createImageData(w, h);
        const s = imgData.data, d = out.data;
        for (let i = 0; i < s.length; i += 4) {
          d[i] = ch === 0 ? s[i] : 0;
          d[i + 1] = ch === 1 ? s[i + 1] : 0;
          d[i + 2] = ch === 2 ? s[i + 2] : 0;
          d[i + 3] = 255;
        }
        cctx.putImageData(out, 0, 0);
        return c;
      };

      const copy = document.createElement('canvas');
      copy.width = w; copy.height = h;
      copy.getContext('2d').drawImage(sourceCanvas, 0, 0);

      const cR = makeCh(0), cG = makeCh(1), cB = makeCh(2);
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(copy, 0, 0, hw, hh);
      ctx.drawImage(cR, hw, 0, w - hw, hh);
      ctx.drawImage(cG, 0, hh, hw, h - hh);
      ctx.drawImage(cB, hw, hh, w - hw, h - hh);

      // Dividers & channel badges
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(hw, 0); ctx.lineTo(hw, h);
      ctx.moveTo(0, hh); ctx.lineTo(w, hh);
      ctx.stroke();

      const tags = [
        ['Composite (合成)', 10, 10, '#e2e8f0'],
        ['Red 通道', hw + 10, 10, '#fca5a5'],
        ['Green 通道', 10, hh + 10, '#86efac'],
        ['Blue 通道', hw + 10, hh + 10, '#93c5fd']
      ];
      ctx.font = '700 14px "Microsoft JhengHei", Consolas, sans-serif';
      for (const [text, tx, ty, col] of tags) {
        const tw = ctx.measureText(text).width + 14;
        ctx.fillStyle = 'rgba(7,11,18,0.78)';
        ctx.fillRect(tx, ty, tw, 24);
        ctx.fillStyle = col;
        ctx.textBaseline = 'top';
        ctx.fillText(text, tx + 7, ty + 4);
      }
      ctx.restore();
      return;
    }

    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    const chIdx = mode === 'red' ? 0 : (mode === 'green' ? 1 : 2);
    for (let i = 0; i < d.length; i += 4) {
      const v = d[i + chIdx];
      d[i] = chIdx === 0 ? v : 0;
      d[i + 1] = chIdx === 1 ? v : 0;
      d[i + 2] = chIdx === 2 ? v : 0;
    }
    ctx.putImageData(imgData, 0, 0);
  }

  // --------------------------------------------------------------------------
  // 5. Binary Threshold Mask + Watershed Splitting + Analyze Particles
  // --------------------------------------------------------------------------
  function buildThresholdMask(imageData, minT, maxT, overlayCanvas = null, style = 'red') {
    const { width: w, height: h, data: d } = imageData;
    const n = w * h;
    const mask = new Uint8Array(n);
    let count = 0;

    let mCtx = null, mImg = null, mData = null;
    if (overlayCanvas) {
      if (overlayCanvas.width !== w || overlayCanvas.height !== h) {
        overlayCanvas.width = w;
        overlayCanvas.height = h;
      }
      mCtx = overlayCanvas.getContext('2d');
      mImg = mCtx.createImageData(w, h);
      mData = mImg.data;
    }

    const isBW = style === 'bw';
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const y = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] + 0.5) | 0;
      if (y >= minT && y <= maxT) {
        mask[p] = 1;
        count++;
        if (mData) {
          if (isBW) {
            mData[i] = 255; mData[i + 1] = 255; mData[i + 2] = 255; mData[i + 3] = 255;
          } else {
            mData[i] = 239; mData[i + 1] = 48; mData[i + 2] = 48; mData[i + 3] = 215;
          }
        }
      } else if (mData && isBW) {
        mData[i] = 0; mData[i + 1] = 0; mData[i + 2] = 0; mData[i + 3] = 255;
      }
    }

    if (mCtx && mImg) mCtx.putImageData(mImg, 0, 0);
    return {
      mask,
      count,
      total: n,
      percentage: n > 0 ? (count / n) * 100 : 0
    };
  }

  /**
   * ImageJ-style Binary Watershed:
   * Computes chamfer distance transform -> detects interior distance maxima ->
   * grows labels from highest distance downward, drawing 1px watershed dams where
   * two distinct basins collide (splits touching cells/spores!).
   */
  function applyWatershed(mask, w, h) {
    const n = w * h;
    const dist = new Float32Array(n);
    const INF = 1e6;

    // 2-pass Chamfer 3-4 distance transform
    for (let i = 0; i < n; i++) dist[i] = mask[i] ? INF : 0;

    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const p = row + x;
        if (!mask[p]) continue;
        let v = dist[p];
        const a = dist[p - 1] + 1;
        const b = dist[p - w] + 1;
        const c = dist[p - w - 1] + 1.414;
        const e = dist[p - w + 1] + 1.414;
        if (a < v) v = a;
        if (b < v) v = b;
        if (c < v) v = c;
        if (e < v) v = e;
        dist[p] = v;
      }
    }
    for (let y = h - 2; y >= 1; y--) {
      const row = y * w;
      for (let x = w - 2; x >= 1; x--) {
        const p = row + x;
        if (!mask[p]) continue;
        let v = dist[p];
        const a = dist[p + 1] + 1;
        const b = dist[p + w] + 1;
        const c = dist[p + w + 1] + 1.414;
        const e = dist[p + w - 1] + 1.414;
        if (a < v) v = a;
        if (b < v) v = b;
        if (c < v) v = c;
        if (e < v) v = e;
        dist[p] = v;
      }
    }

    // Smooth distance lightly so flat plateaus yield clean single peaks
    const sDist = new Float32Array(n);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const p = row + x;
        if (!mask[p]) continue;
        sDist[p] = (
          dist[p] * 4 +
          dist[p - 1] + dist[p + 1] + dist[p - w] + dist[p + w]
        ) / 8;
      }
    }

    // Find local maxima seeds (within 5x5 neighborhood, min radius >= 2.2)
    const labels = new Int32Array(n);
    let nextLabel = 1;
    const fgPixels = [];

    for (let y = 2; y < h - 2; y++) {
      const row = y * w;
      for (let x = 2; x < w - 2; x++) {
        const p = row + x;
        if (!mask[p]) continue;
        const v = sDist[p];
        fgPixels.push(p);
        if (v < 2.2) continue;

        let isMax = true;
        for (let dy = -2; dy <= 2 && isMax; dy++) {
          const nr = (y + dy) * w;
          for (let dx = -2; dx <= 2; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nb = nr + x + dx;
            if (sDist[nb] > v || (sDist[nb] === v && nb < p)) {
              isMax = false;
              break;
            }
          }
        }
        if (isMax) {
          labels[p] = nextLabel++;
        }
      }
    }

    // Flood downward in descending order of distance
    fgPixels.sort((a, b) => sDist[b] - sDist[a]);
    const out = new Uint8Array(mask);
    const nbs = [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1];

    for (let k = 0; k < fgPixels.length; k++) {
      const p = fgPixels[k];
      if (labels[p] > 0) continue;
      let foundLabel = 0;
      let collision = false;
      for (let d = 0; d < 8; d++) {
        const lbl = labels[p + nbs[d]];
        if (lbl > 0) {
          if (foundLabel === 0) foundLabel = lbl;
          else if (foundLabel !== lbl) { collision = true; break; }
        }
      }
      if (collision) {
        labels[p] = -1; // watershed dam
        out[p] = 0;
      } else if (foundLabel > 0) {
        labels[p] = foundLabel;
      }
    }
    return out;
  }

  /**
   * ImageJ Analyze Particles:
   * Computes Area, Perimeter, Circularity (4πA/P²), Aspect Ratio, Feret Diameter,
   * Mean Gray Intensity, IntDen, Bounding Box, Centroid.
   */
  function analyzeParticles(imageData, options = {}) {
    const { width: w, height: h, data: d } = imageData;
    const minT = options.minT ?? 0;
    const maxT = options.maxT ?? 128;
    const useWatershed = !!options.watershed;
    const excludeEdges = !!options.excludeEdges;
    const minAreaPx = Math.max(4, options.minAreaPx ?? 25);
    const maxAreaPx = options.maxAreaPx ?? (w * h * 0.5);
    const minCirc = options.minCirc ?? 0.0;
    const maxCirc = options.maxCirc ?? 1.0;

    // 1. Binary mask
    const built = buildThresholdMask(imageData, minT, maxT, null);
    const mask = useWatershed ? applyWatershed(built.mask, w, h) : built.mask;

    // 2. Grayscale lookup for Mean Gray & IntDen
    const gray = new Uint8Array(w * h);
    for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
      gray[p] = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] + 0.5) | 0;
    }

    // 3. Connected Components (BFS)
    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    const dirs8 = [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1];
    const particles = [];

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const start = y * w + x;
        if (!mask[start] || visited[start]) continue;

        let head = 0, tail = 0;
        queue[tail++] = start;
        visited[start] = 1;

        let area = 0, perim = 0, graySum = 0;
        let sumX = 0, sumY = 0;
        let minX = x, maxX = x, minY = y, maxY = y;
        let touchesEdge = false;
        const boundaryPts = [];

        while (head < tail) {
          const cur = queue[head++];
          const cy = (cur / w) | 0;
          const cx = cur - cy * w;
          area++;
          graySum += gray[cur];
          sumX += cx;
          sumY += cy;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;
          if (cx === 0 || cy === 0 || cx === w - 1 || cy === h - 1) touchesEdge = true;

          // Count exposed 4-connected edges to estimate smooth perimeter
          const up = cy > 0 ? mask[cur - w] : 0;
          const dn = cy < h - 1 ? mask[cur + w] : 0;
          const lt = cx > 0 ? mask[cur - 1] : 0;
          const rt = cx < w - 1 ? mask[cur + 1] : 0;
          const exposed = 4 - (up + dn + lt + rt);
          if (exposed > 0) {
            perim += exposed === 1 ? 1.0 : (exposed === 2 ? 1.414 : exposed * 0.85);
            boundaryPts.push(cx, cy);
          }

          for (let k = 0; k < 8; k++) {
            const nb = cur + dirs8[k];
            if (nb < 0 || nb >= w * h || visited[nb] || !mask[nb]) continue;
            const nby = (nb / w) | 0;
            const nbx = nb - nby * w;
            if (Math.abs(nbx - cx) > 1) continue;
            visited[nb] = 1;
            queue[tail++] = nb;
          }
        }

        if (excludeEdges && touchesEdge) continue;
        if (area < minAreaPx || area > maxAreaPx) continue;

        const perimeter = Math.max(4, perim);
        const circularity = Math.min(1.0, (4 * Math.PI * area) / (perimeter * perimeter));
        if (circularity < minCirc || circularity > maxCirc) continue;

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const aspectRatio = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
        const equivDiamPx = 2 * Math.sqrt(area / Math.PI);

        // Feret Diameter (max caliper distance across uniformly sampled full perimeter)
        let feret2 = Math.max(bw * bw, bh * bh);
        if (boundaryPts.length >= 4) {
          const totalPts = boundaryPts.length / 2;
          const stridePts = Math.max(1, Math.floor(totalPts / 90));
          const step = stridePts * 2;
          for (let i = 0; i < boundaryPts.length; i += step) {
            const ax = boundaryPts[i], ay = boundaryPts[i + 1];
            for (let j = i + step; j < boundaryPts.length; j += step) {
              const dx = ax - boundaryPts[j];
              const dy = ay - boundaryPts[j + 1];
              const d2 = dx * dx + dy * dy;
              if (d2 > feret2) feret2 = d2;
            }
          }
        }

        particles.push({
          x: minX,
          y: minY,
          w: bw,
          h: bh,
          cx: sumX / area,
          cy: sumY / area,
          areaPx: area,
          perimeterPx: perimeter,
          circularity,
          aspectRatio,
          equivDiamPx,
          feretPx: Math.sqrt(feret2),
          meanGray: graySum / area,
          intDen: graySum // Integrated Density (sum of pixel intensities)
        });
      }
    }

    // Sort top-to-bottom, left-to-right like ImageJ
    particles.sort((a, b) => (Math.abs(a.cy - b.cy) > 20 ? a.cy - b.cy : a.cx - b.cx));
    particles.forEach((p, idx) => { p.id = idx + 1; });

    return { particles, mask };
  }

  // --------------------------------------------------------------------------
  // 6. Plot Profile (Line Intensity Profile — ImageJ Ctrl+K)
  // --------------------------------------------------------------------------
  function sampleLineProfile(imageData, p1, p2) {
    const { width: w, height: h, data: d } = imageData;
    const lengthPx = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const steps = Math.max(2, Math.min(800, Math.round(lengthPx)));

    const distPx = new Float32Array(steps + 1);
    const gray = new Float32Array(steps + 1);
    const rArr = new Float32Array(steps + 1);
    const gArr = new Float32Array(steps + 1);
    const bArr = new Float32Array(steps + 1);

    let sum = 0, min = 255, max = 0;

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = Math.max(0, Math.min(w - 1, Math.round(p1.x + (p2.x - p1.x) * t)));
      const y = Math.max(0, Math.min(h - 1, Math.round(p1.y + (p2.y - p1.y) * t)));
      const idx = (y * w + x) * 4;
      const r = d[idx], g = d[idx + 1], b = d[idx + 2];
      const v = 0.299 * r + 0.587 * g + 0.114 * b;

      distPx[i] = t * lengthPx;
      gray[i] = v;
      rArr[i] = r; gArr[i] = g; bArr[i] = b;

      sum += v;
      if (v < min) min = v;
      if (v > max) max = v;
    }

    const n = steps + 1;
    const mean = sum / n;
    let varSum = 0;
    for (let i = 0; i < n; i++) varSum += (gray[i] - mean) ** 2;

    return {
      p1: { ...p1 },
      p2: { ...p2 },
      lengthPx,
      distPx,
      gray,
      r: rArr,
      g: gArr,
      b: bArr,
      mean,
      stdDev: Math.sqrt(varSum / n),
      min,
      max
    };
  }

  function drawProfileChart(canvas, profile, showRGB = false, umPerPx = null) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#080d16';
    ctx.fillRect(0, 0, w, h);

    if (!profile || profile.gray.length < 2) {
      ctx.fillStyle = '#64748b';
      ctx.font = '12px "Microsoft JhengHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('請使用左側「強度剖面」工具在畫面上拉線', w / 2, h / 2);
      return;
    }

    const padL = 34, padR = 10, padT = 10, padB = 22;
    const pw = w - padL - padR;
    const ph = h - padT - padB;

    // Grid & Y labels (0..255)
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const val of [0, 64, 128, 192, 255]) {
      const y = padT + ph - (val / 255) * ph;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
      ctx.fillText(String(val), padL - 5, y);
    }

    // X axis labels
    const maxLen = umPerPx ? profile.lengthPx * umPerPx : profile.lengthPx;
    const unit = umPerPx ? 'μm' : 'px';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const frac of [0, 0.5, 1]) {
      const x = padL + frac * pw;
      const lbl = `${(maxLen * frac).toFixed(umPerPx ? 1 : 0)} ${unit}`;
      ctx.fillText(lbl, Math.min(w - 22, Math.max(padL + 12, x)), padT + ph + 6);
    }

    const drawCurve = (arr, color, lineWidth = 1.6) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      const n = arr.length;
      for (let i = 0; i < n; i++) {
        const x = padL + (i / (n - 1)) * pw;
        const y = padT + ph - (arr[i] / 255) * ph;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    };

    if (showRGB) {
      drawCurve(profile.r, 'rgba(248, 113, 113, 0.85)', 1.3);
      drawCurve(profile.g, 'rgba(74, 222, 128, 0.85)', 1.3);
      drawCurve(profile.b, 'rgba(96, 165, 250, 0.85)', 1.3);
      drawCurve(profile.gray, 'rgba(255, 255, 255, 0.45)', 1.0);
    } else {
      // Filled area under luminance curve
      ctx.save();
      ctx.fillStyle = 'rgba(6, 182, 212, 0.16)';
      ctx.beginPath();
      const n = profile.gray.length;
      ctx.moveTo(padL, padT + ph);
      for (let i = 0; i < n; i++) {
        const x = padL + (i / (n - 1)) * pw;
        const y = padT + ph - (profile.gray[i] / 255) * ph;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(padL + pw, padT + ph);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      drawCurve(profile.gray, '#22d3ee', 1.8);
    }
  }

  // --------------------------------------------------------------------------
  // 7. Region Intensity Statistics (for ImageJ Measure on Rect/Circle/Polygon)
  // --------------------------------------------------------------------------
  function computeRegionStats(imageData, item) {
    const { width: w, height: h, data: d } = imageData;
    let x0 = 0, y0 = 0, x1 = w - 1, y1 = h - 1;

    if (item.type === 'rect') {
      x0 = Math.max(0, Math.floor(item.x));
      y0 = Math.max(0, Math.floor(item.y));
      x1 = Math.min(w - 1, Math.ceil(item.x + item.w));
      y1 = Math.min(h - 1, Math.ceil(item.y + item.h));
    } else if (item.type === 'circle') {
      x0 = Math.max(0, Math.floor(item.cx - item.r));
      y0 = Math.max(0, Math.floor(item.cy - item.r));
      x1 = Math.min(w - 1, Math.ceil(item.cx + item.r));
      y1 = Math.min(h - 1, Math.ceil(item.cy + item.r));
    } else if (item.type === 'polygon' && item.points && item.points.length >= 3) {
      x0 = Math.max(0, Math.floor(Math.min(...item.points.map((p) => p.x))));
      y0 = Math.max(0, Math.floor(Math.min(...item.points.map((p) => p.y))));
      x1 = Math.min(w - 1, Math.ceil(Math.max(...item.points.map((p) => p.x))));
      y1 = Math.min(h - 1, Math.ceil(Math.max(...item.points.map((p) => p.y))));
    } else {
      return null;
    }

    const r2 = item.type === 'circle' ? item.r * item.r : 0;
    const pts = item.type === 'polygon' ? item.points : null;

    const pointInPoly = (px, py) => {
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i].x, yi = pts[i].y;
        const xj = pts[j].x, yj = pts[j].y;
        const intersect = ((yi > py) !== (yj > py)) &&
          (px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi);
        if (intersect) inside = !inside;
      }
      return inside;
    };

    let cnt = 0, sum = 0, sum2 = 0, min = 255, max = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (item.type === 'circle') {
          const dx = x - item.cx, dy = y - item.cy;
          if (dx * dx + dy * dy > r2) continue;
        } else if (pts) {
          if (!pointInPoly(x, y)) continue;
        }
        const idx = (y * w + x) * 4;
        const v = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
        cnt++;
        sum += v;
        sum2 += v * v;
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    if (!cnt) return null;
    const mean = sum / cnt;
    return {
      mean,
      stdDev: Math.sqrt(Math.max(0, sum2 / cnt - mean * mean)),
      min,
      max,
      intDen: sum
    };
  }

  App.ImageJ = {
    LUTS,
    applyLUT,
    drawLutColorBar,
    computeHistogram,
    drawHistogram,
    computeAutoThreshold,
    applyGrayscale,
    applyInvert,
    applyAutoContrast,
    applyHistogramEq,
    applyGaussianBlur,
    applyMedianFilter,
    applySharpen,
    applyFindEdges,
    applySubtractBackground,
    applyChannelMode,
    buildThresholdMask,
    applyWatershed,
    analyzeParticles,
    sampleLineProfile,
    drawProfileChart,
    computeRegionStats
  };
})(window.MicroApp);
