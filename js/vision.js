/* ==========================================================================
   MicroScope Studio — Computer Vision Engine
   (Color Area Percentage Analysis & Similar Object Detection / Counting)
   ========================================================================== */
window.MicroApp = window.MicroApp || {};

(function (App) {
  // --------------------------------------------------------------------------
  // Color Space Utilities
  // --------------------------------------------------------------------------
  function rgbToHex(r, g, b) {
    const to2 = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    return `#${to2(r)}${to2(g)}${to2(b)}`.toUpperCase();
  }

  function hexToRgb(hex) {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return { r: 0, g: 255, b: 0 };
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16)
    };
  }

  /** Returns { h: 0..360, s: 0..100, v: 0..100 } */
  function rgbToHsv(r, g, b) {
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === rn) h = ((gn - bn) / d) % 6;
      else if (max === gn) h = (bn - rn) / d + 2;
      else h = (rn - gn) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    const s = max === 0 ? 0 : (d / max) * 100;
    const v = max * 100;
    return { h, s, v };
  }

  // Fast sRGB -> CIE Lab (D65)
  const SRGB_LUT = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    SRGB_LUT[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function rgbToLab(r, g, b) {
    const rl = SRGB_LUT[r | 0];
    const gl = SRGB_LUT[g | 0];
    const bl = SRGB_LUT[b | 0];

    let x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
    let y = (rl * 0.2126729 + gl * 0.7151522 + bl * 0.0721750);
    let z = (rl * 0.0193339 + gl * 0.1191920 + bl * 0.9503041) / 1.08883;

    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    x = f(x); y = f(y); z = f(z);

    return {
      L: 116 * y - 16,
      a: 500 * (x - y),
      b: 200 * (y - z)
    };
  }

  function makeSwatch(r, g, b) {
    const rr = Math.round(r), gg = Math.round(g), bb = Math.round(b);
    const hsv = rgbToHsv(rr, gg, bb);
    const lab = rgbToLab(rr, gg, bb);
    return {
      id: 'sw_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      r: rr, g: gg, b: bb,
      hex: rgbToHex(rr, gg, bb),
      h: hsv.h, s: hsv.s, v: hsv.v,
      L: lab.L, a: lab.a, bLab: lab.b
    };
  }

  /** Sample average RGB in a small square radius around (x, y) to reduce camera sensor noise */
  function sampleAverageColor(imageData, x, y, radius = 3) {
    const { width, height, data } = imageData;
    const cx = Math.max(0, Math.min(width - 1, Math.round(x)));
    const cy = Math.max(0, Math.min(height - 1, Math.round(y)));
    let rSum = 0, gSum = 0, bSum = 0, count = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      const py = cy + dy;
      if (py < 0 || py >= height) continue;
      for (let dx = -radius; dx <= radius; dx++) {
        const px = cx + dx;
        if (px < 0 || px >= width) continue;
        const idx = (py * width + px) * 4;
        rSum += data[idx];
        gSum += data[idx + 1];
        bSum += data[idx + 2];
        count++;
      }
    }
    if (!count) return makeSwatch(0, 0, 0);
    return makeSwatch(rSum / count, gSum / count, bSum / count);
  }

  // --------------------------------------------------------------------------
  // Selected Color Area Ratio Analyzer
  // --------------------------------------------------------------------------
  const MASK_COLORS = {
    magenta: [255, 0, 210],
    cyan: [0, 238, 255],
    lime: [50, 255, 90],
    yellow: [255, 230, 0]
  };

  function analyzeColorArea(imageData, swatches, options, maskCanvas) {
    const { width, height, data } = imageData;
    if (!swatches || swatches.length === 0) {
      return { matchedPixels: 0, totalPixels: width * height, percentage: 0 };
    }

    const mode = options.mode || 'hsv'; // 'hsv' | 'lab'
    const tolH = options.tolHue ?? 18;
    const tolS = options.tolSat ?? 35;
    const tolV = options.tolVal ?? 40;
    const tolDE2 = (options.tolDeltaE ?? 22) ** 2;
    const roiMode = options.roiMode || 'full'; // 'full' | 'circle' | 'custom'
    const customRoi = options.customRoi || null;
    const style = options.maskStyle || 'magenta';
    const isBinary = style === 'binary';
    const maskRgb = MASK_COLORS[style] || MASK_COLORS.magenta;

    // Prepare mask output buffer
    let maskCtx = null;
    let maskImg = null;
    let mData = null;
    if (maskCanvas) {
      if (maskCanvas.width !== width || maskCanvas.height !== height) {
        maskCanvas.width = width;
        maskCanvas.height = height;
      }
      maskCtx = maskCanvas.getContext('2d');
      maskImg = maskCtx.createImageData(width, height);
      mData = maskImg.data;
    }

    // ROI bounds
    let x0 = 0, y0 = 0, x1 = width, y1 = height;
    let useCircle = false;
    const cx = width / 2, cy = height / 2;
    const radius2 = Math.pow(Math.min(width, height) * 0.48, 2);

    if (roiMode === 'circle') {
      useCircle = true;
    } else if (roiMode === 'custom' && customRoi && customRoi.w > 4 && customRoi.h > 4) {
      x0 = Math.max(0, Math.floor(customRoi.x));
      y0 = Math.max(0, Math.floor(customRoi.y));
      x1 = Math.min(width, Math.ceil(customRoi.x + customRoi.w));
      y1 = Math.min(height, Math.ceil(customRoi.y + customRoi.h));
    }

    const numSwatches = swatches.length;
    let matchedPixels = 0;
    let totalPixels = 0;

    for (let y = y0; y < y1; y++) {
      const dy = y - cy;
      const dy2 = dy * dy;
      const rowOffset = y * width;

      for (let x = x0; x < x1; x++) {
        if (useCircle) {
          const dx = x - cx;
          if (dx * dx + dy2 > radius2) continue;
        }

        totalPixels++;
        const idx = (rowOffset + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];

        let matched = false;
        if (mode === 'hsv') {
          const rn = r / 255, gn = g / 255, bn = b / 255;
          const max = rn > gn ? (rn > bn ? rn : bn) : (gn > bn ? gn : bn);
          const min = rn < gn ? (rn < bn ? rn : bn) : (gn < bn ? gn : bn);
          const d = max - min;
          let h = 0;
          if (d > 1e-6) {
            if (max === rn) h = ((gn - bn) / d) % 6;
            else if (max === gn) h = (bn - rn) / d + 2;
            else h = (rn - gn) / d + 4;
            h *= 60;
            if (h < 0) h += 360;
          }
          const s = max === 0 ? 0 : (d / max) * 100;
          const v = max * 100;

          for (let k = 0; k < numSwatches; k++) {
            const sw = swatches[k];
            const dv = Math.abs(v - sw.v);
            if (dv > tolV) continue;
            const ds = Math.abs(s - sw.s);
            if (ds > tolS) continue;
            // For near-achromatic swatches (white/gray/black), skip hue check
            if (sw.s >= 8 && s >= 6) {
              let dh = Math.abs(h - sw.h);
              if (dh > 180) dh = 360 - dh;
              if (dh > tolH) continue;
            }
            matched = true;
            break;
          }
        } else {
          // CIE Lab ΔE²
          const lab = rgbToLab(r, g, b);
          for (let k = 0; k < numSwatches; k++) {
            const sw = swatches[k];
            const dL = lab.L - sw.L;
            const da = lab.a - sw.a;
            const db = lab.b - sw.bLab;
            if (dL * dL + da * da + db * db <= tolDE2) {
              matched = true;
              break;
            }
          }
        }

        if (matched) {
          matchedPixels++;
          if (mData) {
            if (isBinary) {
              mData[idx] = 255;
              mData[idx + 1] = 255;
              mData[idx + 2] = 255;
              mData[idx + 3] = 255;
            } else {
              mData[idx] = maskRgb[0];
              mData[idx + 1] = maskRgb[1];
              mData[idx + 2] = maskRgb[2];
              mData[idx + 3] = 255;
            }
          }
        } else if (mData && isBinary) {
          mData[idx] = 0;
          mData[idx + 1] = 0;
          mData[idx + 2] = 0;
          mData[idx + 3] = 255;
        }
      }
    }

    if (maskCtx && maskImg) {
      maskCtx.putImageData(maskImg, 0, 0);
    }

    const percentage = totalPixels > 0 ? (matchedPixels / totalPixels) * 100 : 0;
    return {
      matchedPixels,
      totalPixels,
      percentage
    };
  }

  // --------------------------------------------------------------------------
  // Helper: Downscale ImageData onto a smaller buffer for fast CV detection
  // --------------------------------------------------------------------------
  function downscaleCanvas(sourceCanvas, maxDim) {
    const sw = sourceCanvas.width;
    const sh = sourceCanvas.height;
    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    const dw = Math.max(16, Math.round(sw * scale));
    const dh = Math.max(16, Math.round(sh * scale));
    const tmp = document.createElement('canvas');
    tmp.width = dw;
    tmp.height = dh;
    const tctx = tmp.getContext('2d', { willReadFrequently: true });
    tctx.drawImage(sourceCanvas, 0, 0, dw, dh);
    return {
      imageData: tctx.getImageData(0, 0, dw, dh),
      scaleX: dw / sw,
      scaleY: dh / sh,
      width: dw,
      height: dh
    };
  }

  // --------------------------------------------------------------------------
  // Similar Object Detector (Method 1: Feature & Color-Signature Blobs)
  // --------------------------------------------------------------------------
  function detectByFeatureBlobs(sourceCanvas, templateBox, options) {
    const { imageData, scaleX, scaleY, width, height } = downscaleCanvas(sourceCanvas, 640);
    const data = imageData.data;

    // Template box in downscaled coords
    const tx0 = Math.max(0, Math.floor(templateBox.x * scaleX));
    const ty0 = Math.max(0, Math.floor(templateBox.y * scaleY));
    const tw = Math.max(4, Math.round(templateBox.w * scaleX));
    const th = Math.max(4, Math.round(templateBox.h * scaleY));
    const tx1 = Math.min(width - 1, tx0 + tw);
    const ty1 = Math.min(height - 1, ty0 + th);

    // 1. Estimate local background Lab from a thin ring just outside/on border of template box
    let bgL = 0, bgA = 0, bgB = 0, bgCnt = 0;
    const pad = Math.max(2, Math.round(Math.min(tw, th) * 0.16));
    const rx0 = Math.max(0, tx0 - pad), ry0 = Math.max(0, ty0 - pad);
    const rx1 = Math.min(width - 1, tx1 + pad), ry1 = Math.min(height - 1, ty1 + pad);

    for (let y = ry0; y <= ry1; y++) {
      for (let x = rx0; x <= rx1; x++) {
        // Only sample the outer ring
        const inInner = x > tx0 + 1 && x < tx1 - 1 && y > ty0 + 1 && y < ty1 - 1;
        if (inInner) continue;
        const idx = (y * width + x) * 4;
        const lab = rgbToLab(data[idx], data[idx + 1], data[idx + 2]);
        bgL += lab.L; bgA += lab.a; bgB += lab.b; bgCnt++;
      }
    }
    if (bgCnt > 0) { bgL /= bgCnt; bgA /= bgCnt; bgB /= bgCnt; }

    // 2. Estimate target foreground Lab from the central 55% core of template box
    //    (weighted toward pixels that contrast with background)
    const cx0 = Math.floor(tx0 + tw * 0.22);
    const cx1 = Math.ceil(tx1 - tw * 0.22);
    const cy0 = Math.floor(ty0 + th * 0.22);
    const cy1 = Math.ceil(ty1 - th * 0.22);
    const coreSamples = [];
    for (let y = cy0; y <= cy1; y++) {
      for (let x = cx0; x <= cx1; x++) {
        const idx = (y * width + x) * 4;
        const lab = rgbToLab(data[idx], data[idx + 1], data[idx + 2]);
        const dBg = Math.hypot(lab.L - bgL, lab.a - bgA, lab.b - bgB);
        coreSamples.push({ lab, dBg });
      }
    }
    // Sort by contrast from background and use top 70% as pure object interior
    coreSamples.sort((a, b) => b.dBg - a.dBg);
    const keepN = Math.max(1, Math.ceil(coreSamples.length * 0.7));
    let fgL = 0, fgA = 0, fgB = 0;
    for (let i = 0; i < keepN; i++) {
      fgL += coreSamples[i].lab.L;
      fgA += coreSamples[i].lab.a;
      fgB += coreSamples[i].lab.b;
    }
    fgL /= keepN; fgA /= keepN; fgB /= keepN;

    // Measure foreground internal spread (std dev in Lab)
    let spreadSum = 0;
    for (let i = 0; i < keepN; i++) {
      const s = coreSamples[i].lab;
      spreadSum += Math.hypot(s.L - fgL, s.a - fgA, s.b - fgB);
    }
    const fgSpread = Math.max(6, spreadSum / keepN);
    const fgBgDist = Math.hypot(fgL - bgL, fgA - bgA, fgB - bgB);

    // Determine pixel Lab tolerance from user's similarity threshold (35..96%)
    const simThresh = (options.similarity ?? 72) / 100;
    // Higher similarity threshold -> tighter color gate
    const baseColorTol = fgSpread * (1.2 + (1 - simThresh) * 3.8);
    const colorGate = Math.max(14, Math.min(58, baseColorTol));
    // Ensure we don't bleed into background if contrast is clear
    const effectiveGate = fgBgDist > 12 ? Math.min(colorGate, fgBgDist * 0.72) : colorGate;

    // 3. Measure actual template foreground area inside templateBox
    let tplFgArea = 0;
    for (let y = ty0; y <= ty1; y++) {
      for (let x = tx0; x <= tx1; x++) {
        const idx = (y * width + x) * 4;
        const lab = rgbToLab(data[idx], data[idx + 1], data[idx + 2]);
        const dFg = Math.hypot(lab.L - fgL, lab.a - fgA, lab.b - fgB);
        const dBg = Math.hypot(lab.L - bgL, lab.a - bgA, lab.b - bgB);
        if (dFg <= effectiveGate && (fgBgDist < 10 || dFg < dBg * 0.92)) {
          tplFgArea++;
        }
      }
    }
    const boxArea = Math.max(9, tw * th);
    if (tplFgArea < boxArea * 0.12) {
      tplFgArea = boxArea * 0.55;
    }
    const tplAspect = Math.max(tw, th) / Math.max(1, Math.min(tw, th));

    // 4. Build binary foreground mask across image (or ROI)
    let rxStart = 0, ryStart = 0, rxEnd = width, ryEnd = height;
    if (options.roi && options.roi.w > 4 && options.roi.h > 4) {
      rxStart = Math.max(0, Math.floor(options.roi.x * scaleX));
      ryStart = Math.max(0, Math.floor(options.roi.y * scaleY));
      rxEnd = Math.min(width, Math.ceil((options.roi.x + options.roi.w) * scaleX));
      ryEnd = Math.min(height, Math.ceil((options.roi.y + options.roi.h) * scaleY));
    }

    const mask = new Uint8Array(width * height);
    const labDistMap = new Float32Array(width * height);
    const gateSq = effectiveGate * effectiveGate;

    for (let y = ryStart; y < ryEnd; y++) {
      const row = y * width;
      for (let x = rxStart; x < rxEnd; x++) {
        const p = row + x;
        const idx = p * 4;
        const lab = rgbToLab(data[idx], data[idx + 1], data[idx + 2]);
        const dFg2 = (lab.L - fgL) ** 2 + (lab.a - fgA) ** 2 + (lab.b - fgB) ** 2;
        if (dFg2 <= gateSq) {
          if (fgBgDist >= 10) {
            const dBg2 = (lab.L - bgL) ** 2 + (lab.a - bgA) ** 2 + (lab.b - bgB) ** 2;
            if (dFg2 >= dBg2 * 0.88) continue;
          }
          mask[p] = 1;
          labDistMap[p] = Math.sqrt(dFg2);
        }
      }
    }

    // 5. Light 3x3 morphological cleanup (removes isolated salt noise without merging cells)
    const cleaned = new Uint8Array(width * height);
    for (let y = Math.max(1, ryStart); y < Math.min(height - 1, ryEnd); y++) {
      const row = y * width;
      for (let x = Math.max(1, rxStart); x < Math.min(width - 1, rxEnd); x++) {
        const p = row + x;
        if (!mask[p]) continue;
        const neighbors =
          mask[p - 1] + mask[p + 1] +
          mask[p - width] + mask[p + width] +
          mask[p - width - 1] + mask[p - width + 1] +
          mask[p + width - 1] + mask[p + width + 1];
        if (neighbors >= 2) cleaned[p] = 1;
      }
    }

    // 6. Connected Component Labeling (BFS)
    const visited = new Uint8Array(width * height);
    const queue = new Int32Array(width * height);
    const sizeTol = (options.sizeTol ?? 55) / 100;
    const minArea = Math.max(6, tplFgArea * Math.max(0.15, 1 - sizeTol));
    const maxArea = tplFgArea * (1 + sizeTol * 1.45);
    const candidates = [];

    const dirs = [-1, 1, -width, width, -width - 1, -width + 1, width - 1, width + 1];

    for (let y = ryStart; y < ryEnd; y++) {
      for (let x = rxStart; x < rxEnd; x++) {
        const start = y * width + x;
        if (!cleaned[start] || visited[start]) continue;

        let head = 0, tail = 0;
        queue[tail++] = start;
        visited[start] = 1;

        let count = 0;
        let sumX = 0, sumY = 0, distSum = 0;
        let minX = x, maxX = x, minY = y, maxY = y;

        while (head < tail) {
          const cur = queue[head++];
          const cy = (cur / width) | 0;
          const cx = cur - cy * width;
          count++;
          sumX += cx;
          sumY += cy;
          distSum += labDistMap[cur];
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          for (let d = 0; d < 8; d++) {
            const nb = cur + dirs[d];
            if (nb < 0 || nb >= width * height) continue;
            if (visited[nb] || !cleaned[nb]) continue;
            const nby = (nb / width) | 0;
            const nbx = nb - nby * width;
            if (Math.abs(nbx - cx) > 1) continue; // wrap guard
            visited[nb] = 1;
            queue[tail++] = nb;
          }
        }

        if (count < minArea || count > maxArea) continue;

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
        const aspectDiff = Math.abs(aspect - tplAspect) / Math.max(1, tplAspect);
        if (aspectDiff > 1.35) continue;

        const meanDist = distSum / count;
        const colorScore = Math.max(0, 1 - meanDist / Math.max(effectiveGate * 1.35, 18));
        const sizeRatio = Math.min(count, tplFgArea) / Math.max(count, tplFgArea);
        const shapeScore = Math.max(0, 1 - aspectDiff * 0.45);
        const score = colorScore * 0.52 + sizeRatio * 0.30 + shapeScore * 0.18;

        if (score >= simThresh * 0.72) {
          // Convert back to native image coordinates with slight padding
          const padPx = 3;
          const nx = Math.max(0, minX / scaleX - padPx);
          const ny = Math.max(0, minY / scaleY - padPx);
          const nw = bw / scaleX + padPx * 2;
          const nh = bh / scaleY + padPx * 2;
          const areaNative = count / (scaleX * scaleY);
          candidates.push({
            x: nx,
            y: ny,
            w: nw,
            h: nh,
            cx: (sumX / count) / scaleX,
            cy: (sumY / count) / scaleY,
            areaPx: areaNative,
            equivDiamPx: 2 * Math.sqrt(areaNative / Math.PI),
            score: Math.min(0.99, Math.max(0.01, score)),
            manual: false
          });
        }
      }
    }

    return applyNMS(candidates, templateBox, options.minDistPct ?? 65);
  }

  // --------------------------------------------------------------------------
  // Similar Object Detector (Method 2: ZNCC Template Matching + Color Check)
  // --------------------------------------------------------------------------
  function detectByTemplateNCC(sourceCanvas, templateBox, options) {
    const { imageData, scaleX, scaleY, width, height } = downscaleCanvas(sourceCanvas, 440);
    const data = imageData.data;

    const tx0 = Math.max(0, Math.floor(templateBox.x * scaleX));
    const ty0 = Math.max(0, Math.floor(templateBox.y * scaleY));
    const tw = Math.max(6, Math.min(44, Math.round(templateBox.w * scaleX)));
    const th = Math.max(6, Math.min(44, Math.round(templateBox.h * scaleY)));

    // Grayscale buffer + mean Lab of template
    const gray = new Float32Array(width * height);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      gray[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }

    // Extract template grayscale stats & mean RGB
    const nPix = tw * th;
    const tpl = new Float32Array(nPix);
    let tplMean = 0;
    let tR = 0, tG = 0, tB = 0;
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) {
        const sy = Math.min(height - 1, ty0 + y);
        const sx = Math.min(width - 1, tx0 + x);
        const p = sy * width + sx;
        const v = gray[p];
        tpl[y * tw + x] = v;
        tplMean += v;
        const idx = p * 4;
        tR += data[idx]; tG += data[idx + 1]; tB += data[idx + 2];
      }
    }
    tplMean /= nPix;
    const tplLab = rgbToLab(tR / nPix, tG / nPix, tB / nPix);

    let tplVar = 0;
    for (let i = 0; i < nPix; i++) {
      tpl[i] -= tplMean;
      tplVar += tpl[i] * tpl[i];
    }
    const tplStd = Math.sqrt(tplVar);
    if (tplStd < 1e-4) return [];

    // Search bounds (ROI aware)
    let sx0 = 0, sy0 = 0, sx1 = width - tw, sy1 = height - th;
    if (options.roi && options.roi.w > 4 && options.roi.h > 4) {
      sx0 = Math.max(0, Math.floor(options.roi.x * scaleX));
      sy0 = Math.max(0, Math.floor(options.roi.y * scaleY));
      sx1 = Math.min(width - tw, Math.ceil((options.roi.x + options.roi.w) * scaleX) - tw);
      sy1 = Math.min(height - th, Math.ceil((options.roi.y + options.roi.h) * scaleY) - th);
    }

    const simThresh = (options.similarity ?? 72) / 100;
    const stride = (width > 300 && tw > 12 && th > 12) ? 2 : 1;
    const candidates = [];

    for (let y = sy0; y <= sy1; y += stride) {
      for (let x = sx0; x <= sx1; x += stride) {
        let sum = 0;
        for (let py = 0; py < th; py++) {
          const rowOff = (y + py) * width + x;
          for (let px = 0; px < tw; px++) {
            sum += gray[rowOff + px];
          }
        }
        const mean = sum / nPix;

        let num = 0, den = 0;
        for (let py = 0; py < th; py++) {
          const rowOff = (y + py) * width + x;
          const tOff = py * tw;
          for (let px = 0; px < tw; px++) {
            const diff = gray[rowOff + px] - mean;
            num += diff * tpl[tOff + px];
            den += diff * diff;
          }
        }
        const denom = Math.sqrt(den) * tplStd;
        if (denom < 1e-4) continue;
        const ncc = num / denom;
        if (ncc < simThresh * 0.85) continue;

        // Color consistency check (subsample 4x4 grid inside patch for speed)
        let pR = 0, pG = 0, pB = 0, pC = 0;
        const stepX = Math.max(1, (tw / 4) | 0);
        const stepY = Math.max(1, (th / 4) | 0);
        for (let py = 0; py < th; py += stepY) {
          for (let px = 0; px < tw; px += stepX) {
            const idx = ((y + py) * width + (x + px)) * 4;
            pR += data[idx]; pG += data[idx + 1]; pB += data[idx + 2];
            pC++;
          }
        }
        const patchLab = rgbToLab(pR / pC, pG / pC, pB / pC);
        const dE = Math.hypot(patchLab.L - tplLab.L, patchLab.a - tplLab.a, patchLab.b - tplLab.b);
        const colorFactor = Math.max(0, 1 - dE / 65);
        const score = ncc * 0.72 + colorFactor * 0.28;

        if (score >= simThresh) {
          const nx = x / scaleX;
          const ny = y / scaleY;
          const nw = templateBox.w;
          const nh = templateBox.h;
          const areaNative = Math.PI * (nw / 2) * (nh / 2);
          candidates.push({
            x: nx,
            y: ny,
            w: nw,
            h: nh,
            cx: nx + nw / 2,
            cy: ny + nh / 2,
            areaPx: areaNative,
            equivDiamPx: (nw + nh) / 2,
            score: Math.min(0.99, score),
            manual: false
          });
        }
      }
    }

    return applyNMS(candidates, templateBox, options.minDistPct ?? 65);
  }

  function applyNMS(candidates, templateBox, minDistPct) {
    candidates.sort((a, b) => b.score - a.score);
    const refSize = (templateBox.w + templateBox.h) / 2;
    const minDist = Math.max(8, refSize * (minDistPct / 100));
    const minDist2 = minDist * minDist;

    const kept = [];
    for (const c of candidates) {
      let overlap = false;
      for (const k of kept) {
        const dx = c.cx - k.cx;
        const dy = c.cy - k.cy;
        if (dx * dx + dy * dy < minDist2) {
          overlap = true;
          break;
        }
      }
      if (!overlap) kept.push(c);
    }

    // Sort neatly top-to-bottom, left-to-right for human-friendly numbering
    kept.sort((a, b) => {
      if (Math.abs(a.cy - b.cy) > refSize * 0.6) return a.cy - b.cy;
      return a.cx - b.cx;
    });
    kept.forEach((item, i) => { item.id = i + 1; });
    return kept;
  }

  function detectSimilarObjects(sourceCanvas, templateBox, options) {
    if (!sourceCanvas || !templateBox || templateBox.w < 6 || templateBox.h < 6) {
      return [];
    }
    if (options.method === 'ncc') {
      return detectByTemplateNCC(sourceCanvas, templateBox, options);
    }
    return detectByFeatureBlobs(sourceCanvas, templateBox, options);
  }

  App.Vision = {
    rgbToHex,
    hexToRgb,
    rgbToHsv,
    rgbToLab,
    makeSwatch,
    sampleAverageColor,
    analyzeColorArea,
    detectSimilarObjects
  };
})(window.MicroApp);
