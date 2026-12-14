/* ==========================================================================
   MicroScope Studio — Scale Calibration & Scale Bar Renderer
   ========================================================================== */
window.MicroApp = window.MicroApp || {};

(function (App) {
  const STORAGE_KEY = 'microscope_studio_calibrations_v1';

  const UNIT_TO_UM = {
    nm: 0.001,
    um: 1,
    mm: 1000
  };

  const UNIT_LABEL = {
    nm: 'nm',
    um: 'μm',
    mm: 'mm'
  };

  class CalibrationManager {
    constructor() {
      this.presets = this._loadPresets();
      this.active = null; // { id, name, umPerPx, unit, refWidth, refHeight }
    }

    _loadPresets() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      } catch (e) {
        console.warn('Failed to load calibration presets:', e);
      }
      // Helpful default preset for the built-in 1280x720 micrometer demo (100 um = 250 px -> 0.4 um/px)
      return [
        {
          id: 'demo-40x',
          name: '模擬範例 40x (0.4 μm/px)',
          umPerPx: 0.4,
          unit: 'um',
          refWidth: 1280,
          refHeight: 720
        }
      ];
    }

    _savePresets() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.presets));
      } catch (e) {
        console.warn('Failed to save calibration presets:', e);
      }
    }

    isCalibrated() {
      return !!(this.active && this.active.umPerPx > 0);
    }

    /**
     * Effective um/px adjusted if source resolution changed relative to when preset was saved.
     */
    getUmPerPx(currentWidth) {
      if (!this.active || !this.active.umPerPx) return null;
      if (currentWidth && this.active.refWidth && this.active.refWidth !== currentWidth) {
        return this.active.umPerPx * (this.active.refWidth / currentWidth);
      }
      return this.active.umPerPx;
    }

    calibrate(pixelLength, realLength, unit, presetName, refWidth, refHeight) {
      if (!pixelLength || pixelLength <= 0 || !realLength || realLength <= 0) {
        return null;
      }
      const umLength = realLength * (UNIT_TO_UM[unit] || 1);
      const umPerPx = umLength / pixelLength;
      const name = (presetName || '').trim() || `校正 ${new Date().toLocaleTimeString()}`;

      const existingIdx = this.presets.findIndex((p) => p.name === name);
      const record = {
        id: existingIdx >= 0 ? this.presets[existingIdx].id : 'cal_' + Date.now(),
        name,
        umPerPx,
        unit: unit || 'um',
        refWidth: refWidth || 1280,
        refHeight: refHeight || 720
      };

      if (existingIdx >= 0) {
        this.presets[existingIdx] = record;
      } else {
        this.presets.push(record);
      }
      this._savePresets();
      this.active = record;
      return record;
    }

    selectPreset(id) {
      if (!id) {
        this.active = null;
        return null;
      }
      const found = this.presets.find((p) => p.id === id) || null;
      this.active = found;
      return found;
    }

    deletePreset(id) {
      this.presets = this.presets.filter((p) => p.id !== id);
      if (this.active && this.active.id === id) {
        this.active = null;
      }
      this._savePresets();
    }

    /**
     * Format a pixel distance into calibrated physical units (or px if uncalibrated).
     */
    formatLength(px, currentWidth) {
      const umPerPx = this.getUmPerPx(currentWidth);
      if (!umPerPx) return `${px.toFixed(1)} px`;
      const um = px * umPerPx;
      return this.formatUm(um);
    }

    formatUm(um) {
      if (um >= 1000) {
        return `${(um / 1000).toFixed(3)} mm`;
      }
      if (um < 1) {
        return `${(um * 1000).toFixed(1)} nm`;
      }
      if (um >= 100) {
        return `${um.toFixed(1)} μm`;
      }
      return `${um.toFixed(2)} μm`;
    }

    /**
     * Format a pixel area into calibrated physical area (μm² / mm² / px²).
     */
    formatArea(pxArea, currentWidth) {
      const umPerPx = this.getUmPerPx(currentWidth);
      if (!umPerPx) return `${Math.round(pxArea).toLocaleString()} px²`;
      const um2 = pxArea * umPerPx * umPerPx;
      if (um2 >= 1_000_000) {
        return `${(um2 / 1_000_000).toFixed(4)} mm²`;
      }
      if (um2 >= 1000) {
        return `${um2.toFixed(1)} μm²`;
      }
      return `${um2.toFixed(2)} μm²`;
    }

    /**
     * Format density (count per area) in count / mm².
     */
    formatDensity(count, pixelArea, currentWidth) {
      const umPerPx = this.getUmPerPx(currentWidth);
      if (!umPerPx || !pixelArea) return '需校正比例尺';
      const mm2 = (pixelArea * umPerPx * umPerPx) / 1_000_000;
      if (mm2 <= 0) return '—';
      const perMm2 = count / mm2;
      if (perMm2 >= 100) return `${Math.round(perMm2).toLocaleString()} 個/mm²`;
      return `${perMm2.toFixed(1)} 個/mm²`;
    }

    getRatioLabel(currentWidth) {
      const umPerPx = this.getUmPerPx(currentWidth);
      if (!umPerPx) return '未校正';
      if (umPerPx >= 1000) return `${(umPerPx / 1000).toFixed(4)} mm/px`;
      if (umPerPx < 0.01) return `${(umPerPx * 1000).toFixed(2)} nm/px`;
      return `${umPerPx.toFixed(4)} μm/px`;
    }

    /**
     * Compute a nice round scale bar length that spans roughly 15% of image width.
     */
    computeScaleBar(imgWidth) {
      const umPerPx = this.getUmPerPx(imgWidth);
      if (!umPerPx || !imgWidth) return null;

      const targetPx = Math.max(80, Math.min(240, imgWidth * 0.16));
      const targetUm = targetPx * umPerPx;

      const niceSteps = [
        0.01, 0.02, 0.05, 0.1, 0.2, 0.5,
        1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500,
        1000, 2000, 5000, 10000, 20000, 50000
      ];

      let bestUm = niceSteps[0];
      let bestDiff = Infinity;
      for (const s of niceSteps) {
        const diff = Math.abs(s - targetUm);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestUm = s;
        }
      }

      const barPx = bestUm / umPerPx;
      let label;
      if (bestUm >= 1000) label = `${bestUm / 1000} mm`;
      else if (bestUm < 1) label = `${Math.round(bestUm * 1000)} nm`;
      else label = `${bestUm} μm`;

      return { barPx, label, um: bestUm };
    }

    /**
     * Draw a high-contrast scientific scale bar onto a canvas in image-pixel coordinates.
     */
    drawScaleBar(ctx, imgWidth, imgHeight, zoomScale = 1) {
      const info = this.computeScaleBar(imgWidth);
      if (!info) return;

      const margin = Math.max(18, imgWidth * 0.024);
      const padX = Math.max(12, 12 / zoomScale);
      const padY = Math.max(8, 8 / zoomScale);
      const barH = Math.max(5, imgHeight * 0.009);
      const fontSize = Math.max(13, Math.round(imgWidth * 0.016));

      ctx.save();
      ctx.font = `700 ${fontSize}px "Cascadia Code", Consolas, sans-serif`;
      const textWidth = ctx.measureText(info.label).width;
      const boxW = Math.max(info.barPx, textWidth) + padX * 2;
      const boxH = fontSize + barH + padY * 2 + 8;

      const bx = imgWidth - margin - boxW;
      const by = imgHeight - margin - boxH;

      // Translucent dark pill background for readability on bright or dark specimens
      ctx.fillStyle = 'rgba(7, 11, 18, 0.78)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = Math.max(1, imgWidth * 0.0012);
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, 6);
      ctx.fill();
      ctx.stroke();

      // Scale bar line with end ticks
      const lineX = bx + (boxW - info.barPx) / 2;
      const lineY = by + boxH - padY - barH;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(lineX, lineY, info.barPx, barH);
      // End caps
      const capH = barH * 2.1;
      const capW = Math.max(2, barH * 0.45);
      ctx.fillRect(lineX, lineY - (capH - barH) / 2, capW, capH);
      ctx.fillRect(lineX + info.barPx - capW, lineY - (capH - barH) / 2, capW, capH);

      // Label centered above bar
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(info.label, bx + boxW / 2, lineY - 5);

      ctx.restore();
    }
  }

  App.CalibrationManager = CalibrationManager;
  App.UNIT_LABEL = UNIT_LABEL;
})(window.MicroApp);
