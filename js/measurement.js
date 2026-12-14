/* ==========================================================================
   MicroScope Studio — Geometric Measurement Engine & Renderer
   ========================================================================== */
window.MicroApp = window.MicroApp || {};

(function (App) {
  class MeasurementManager {
    constructor(calibration) {
      this.calibration = calibration;
      this.items = [];
      this.nextId = 1;
    }

    addLine(p1, p2) {
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const lengthPx = Math.hypot(dx, dy);
      if (lengthPx < 2) return null;
      const item = {
        id: this.nextId++,
        type: 'line',
        p1: { ...p1 },
        p2: { ...p2 },
        lengthPx,
        areaPx: 0
      };
      this.items.push(item);
      return item;
    }

    addRect(p1, p2) {
      const x = Math.min(p1.x, p2.x);
      const y = Math.min(p1.y, p2.y);
      const w = Math.abs(p2.x - p1.x);
      const h = Math.abs(p2.y - p1.y);
      if (w < 3 || h < 3) return null;
      const item = {
        id: this.nextId++,
        type: 'rect',
        x, y, w, h,
        lengthPx: 2 * (w + h), // perimeter
        diagPx: Math.hypot(w, h),
        areaPx: w * h
      };
      this.items.push(item);
      return item;
    }

    addCircle(center, edge) {
      const r = Math.hypot(edge.x - center.x, edge.y - center.y);
      if (r < 2) return null;
      const item = {
        id: this.nextId++,
        type: 'circle',
        cx: center.x,
        cy: center.y,
        r,
        diameterPx: r * 2,
        lengthPx: 2 * Math.PI * r, // circumference
        areaPx: Math.PI * r * r
      };
      this.items.push(item);
      return item;
    }

    addPolygon(points) {
      if (!points || points.length < 3) return null;
      let perimeter = 0;
      let area2 = 0;
      const n = points.length;
      for (let i = 0; i < n; i++) {
        const a = points[i];
        const b = points[(i + 1) % n];
        perimeter += Math.hypot(b.x - a.x, b.y - a.y);
        area2 += a.x * b.y - b.x * a.y;
      }
      const areaPx = Math.abs(area2) / 2;
      if (areaPx < 4) return null;
      const item = {
        id: this.nextId++,
        type: 'polygon',
        points: points.map((p) => ({ ...p })),
        lengthPx: perimeter,
        areaPx
      };
      this.items.push(item);
      return item;
    }

    remove(id) {
      this.items = this.items.filter((m) => m.id !== id);
    }

    clear() {
      this.items = [];
      this.nextId = 1;
    }

    getTypeLabel(type) {
      switch (type) {
        case 'line': return '直線';
        case 'rect': return '矩形';
        case 'circle': return '圓形';
        case 'polygon': return '多邊形';
        default: return type;
      }
    }

    getPrimarySizePx(item) {
      if (item.type === 'line') return item.lengthPx;
      if (item.type === 'circle') return item.diameterPx;
      if (item.type === 'rect') return item.diagPx;
      // Equivalent diameter for polygon
      return 2 * Math.sqrt(item.areaPx / Math.PI);
    }

    describeItem(item, imgWidth) {
      const cal = this.calibration;
      if (item.type === 'line') {
        return {
          title: `#${item.id} 直線`,
          primary: cal.formatLength(item.lengthPx, imgWidth),
          detail: `長度: ${cal.formatLength(item.lengthPx, imgWidth)} (${item.lengthPx.toFixed(1)} px)`
        };
      }
      if (item.type === 'rect') {
        return {
          title: `#${item.id} 矩形`,
          primary: `${cal.formatLength(item.w, imgWidth)} × ${cal.formatLength(item.h, imgWidth)}`,
          detail: `寬×高: ${cal.formatLength(item.w, imgWidth)} × ${cal.formatLength(item.h, imgWidth)} ｜ 面積: ${cal.formatArea(item.areaPx, imgWidth)}`
        };
      }
      if (item.type === 'circle') {
        return {
          title: `#${item.id} 圓形`,
          primary: `Ø ${cal.formatLength(item.diameterPx, imgWidth)}`,
          detail: `直徑: ${cal.formatLength(item.diameterPx, imgWidth)} ｜ 面積: ${cal.formatArea(item.areaPx, imgWidth)}`
        };
      }
      return {
        title: `#${item.id} 多邊形 (${item.points.length}點)`,
        primary: cal.formatArea(item.areaPx, imgWidth),
        detail: `面積: ${cal.formatArea(item.areaPx, imgWidth)} ｜ 周長: ${cal.formatLength(item.lengthPx, imgWidth)}`
      };
    }

    getStats(imgWidth) {
      if (this.items.length === 0) return null;
      const vals = this.items.map((m) => this.getPrimarySizePx(m));
      const sum = vals.reduce((a, b) => a + b, 0);
      const mean = sum / vals.length;
      const min = Math.min(...vals);
      const max = Math.max(...vals);
      return {
        count: this.items.length,
        meanText: this.calibration.formatLength(mean, imgWidth),
        minMaxText: `${this.calibration.formatLength(max, imgWidth)} / ${this.calibration.formatLength(min, imgWidth)}`
      };
    }

    exportCSV(imgWidth) {
      const cal = this.calibration;
      const umPerPx = cal.getUmPerPx(imgWidth);
      const headers = [
        '編號', '類型', '主要數值', '長度/直徑/寬(px)', '高(px)',
        '面積(px^2)', '校正比例(um/px)', '主要長度(um)', '面積(um^2)'
      ];
      const rows = [headers.join(',')];

      for (const m of this.items) {
        const desc = this.describeItem(m, imgWidth);
        const primaryPx = this.getPrimarySizePx(m);
        const wPx = m.type === 'rect' ? m.w : primaryPx;
        const hPx = m.type === 'rect' ? m.h : '';
        const primaryUm = umPerPx ? (primaryPx * umPerPx).toFixed(3) : '';
        const areaUm2 = umPerPx && m.areaPx ? (m.areaPx * umPerPx * umPerPx).toFixed(3) : '';
        rows.push([
          m.id,
          this.getTypeLabel(m.type),
          `"${desc.primary}"`,
          wPx.toFixed(2),
          hPx !== '' ? hPx.toFixed(2) : '',
          m.areaPx ? m.areaPx.toFixed(2) : '',
          umPerPx ? umPerPx.toFixed(6) : '未校正',
          primaryUm,
          areaUm2
        ].join(','));
      }
      return '\uFEFF' + rows.join('\n');
    }

    /**
     * Draw pill label helper in image coordinates.
     */
    _drawLabel(ctx, text, x, y, bgColor = 'rgba(6, 18, 32, 0.85)', textColor = '#67e8f9', zoom = 1) {
      const fontSize = Math.max(11, Math.min(15, 13 / Math.sqrt(zoom)));
      ctx.save();
      ctx.font = `700 ${fontSize}px "Cascadia Code", Consolas, "Microsoft JhengHei", sans-serif`;
      const metrics = ctx.measureText(text);
      const padX = 6 / Math.sqrt(zoom);
      const padY = 3 / Math.sqrt(zoom);
      const w = metrics.width + padX * 2;
      const h = fontSize + padY * 2;

      ctx.fillStyle = bgColor;
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1 / Math.sqrt(zoom);
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - h / 2, w, h, 4 / Math.sqrt(zoom));
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = textColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x, y + 0.5);
      ctx.restore();
    }

    /**
     * Render all committed measurements + optional active draft shape + calibration line.
     */
    render(ctx, imgWidth, zoom = 1, draft = null, calLine = null) {
      const lw = Math.max(1.5, 2.2 / Math.sqrt(zoom));
      const dotR = Math.max(3, 4.2 / Math.sqrt(zoom));

      // 1. Committed measurements
      for (const m of this.items) {
        this._drawItem(ctx, m, imgWidth, lw, dotR, zoom, false);
      }

      // 2. Active draft measurement
      if (draft) {
        this._drawItem(ctx, draft, imgWidth, lw, dotR, zoom, true);
      }

      // 3. Calibration reference line (if currently drawn)
      if (calLine && calLine.p1 && calLine.p2) {
        const { p1, p2 } = calLine;
        const lenPx = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        ctx.save();
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = lw * 1.25;
        ctx.setLineDash([8 / Math.sqrt(zoom), 5 / Math.sqrt(zoom)]);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // Perpendicular end-ticks for micrometer precision
        const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x) + Math.PI / 2;
        const tick = 10 / Math.sqrt(zoom);
        for (const pt of [p1, p2]) {
          ctx.beginPath();
          ctx.moveTo(pt.x - Math.cos(ang) * tick, pt.y - Math.sin(ang) * tick);
          ctx.lineTo(pt.x + Math.cos(ang) * tick, pt.y + Math.sin(ang) * tick);
          ctx.stroke();
        }

        const midX = (p1.x + p2.x) / 2;
        const midY = (p1.y + p2.y) / 2 - 16 / Math.sqrt(zoom);
        this._drawLabel(
          ctx,
          `校正線: ${lenPx.toFixed(1)} px`,
          midX,
          midY,
          'rgba(30, 18, 4, 0.9)',
          '#fcd34d',
          zoom
        );
        ctx.restore();
      }
    }

    _drawItem(ctx, m, imgWidth, lw, dotR, zoom, isDraft) {
      const cal = this.calibration;
      const stroke = isDraft ? '#38bdf8' : '#06b6d4';
      const fill = isDraft ? 'rgba(56, 189, 248, 0.14)' : 'rgba(6, 182, 212, 0.12)';
      const tagPrefix = m.id ? `#${m.id} ` : '';

      ctx.save();
      ctx.strokeStyle = stroke;
      ctx.fillStyle = fill;
      ctx.lineWidth = lw;
      if (isDraft) ctx.setLineDash([6 / Math.sqrt(zoom), 4 / Math.sqrt(zoom)]);

      if (m.type === 'line') {
        const lenPx = Math.hypot(m.p2.x - m.p1.x, m.p2.y - m.p1.y);
        ctx.beginPath();
        ctx.moveTo(m.p1.x, m.p1.y);
        ctx.lineTo(m.p2.x, m.p2.y);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.fillStyle = '#fff';
        for (const pt of [m.p1, m.p2]) {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, dotR, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        const midX = (m.p1.x + m.p2.x) / 2;
        const midY = (m.p1.y + m.p2.y) / 2 - 14 / Math.sqrt(zoom);
        this._drawLabel(ctx, `${tagPrefix}${cal.formatLength(lenPx, imgWidth)}`, midX, midY, undefined, undefined, zoom);
      } else if (m.type === 'rect') {
        ctx.fillRect(m.x, m.y, m.w, m.h);
        ctx.strokeRect(m.x, m.y, m.w, m.h);
        const label = `${tagPrefix}${cal.formatLength(m.w, imgWidth)} × ${cal.formatLength(m.h, imgWidth)} (${cal.formatArea(m.w * m.h, imgWidth)})`;
        this._drawLabel(ctx, label, m.x + m.w / 2, m.y - 12 / Math.sqrt(zoom), undefined, undefined, zoom);
      } else if (m.type === 'circle') {
        ctx.beginPath();
        ctx.arc(m.cx, m.cy, m.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Diameter crosshair line
        ctx.setLineDash([4 / Math.sqrt(zoom), 4 / Math.sqrt(zoom)]);
        ctx.beginPath();
        ctx.moveTo(m.cx - m.r, m.cy);
        ctx.lineTo(m.cx + m.r, m.cy);
        ctx.stroke();
        ctx.setLineDash([]);

        // Center dot
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(m.cx, m.cy, dotR * 0.75, 0, Math.PI * 2);
        ctx.fill();

        const diamPx = m.r * 2;
        const areaPx = Math.PI * m.r * m.r;
        const label = `${tagPrefix}Ø ${cal.formatLength(diamPx, imgWidth)} (${cal.formatArea(areaPx, imgWidth)})`;
        this._drawLabel(ctx, label, m.cx, m.cy - m.r - 12 / Math.sqrt(zoom), undefined, undefined, zoom);
      } else if (m.type === 'polygon' && m.points && m.points.length >= 2) {
        ctx.beginPath();
        ctx.moveTo(m.points[0].x, m.points[0].y);
        for (let i = 1; i < m.points.length; i++) {
          ctx.lineTo(m.points[i].x, m.points[i].y);
        }
        if (!isDraft) {
          ctx.closePath();
          ctx.fill();
        }
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.fillStyle = '#fff';
        let sumX = 0, sumY = 0;
        for (const pt of m.points) {
          sumX += pt.x;
          sumY += pt.y;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, dotR * 0.85, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        if (m.points.length >= 3) {
          let area2 = 0;
          for (let i = 0; i < m.points.length; i++) {
            const a = m.points[i];
            const b = m.points[(i + 1) % m.points.length];
            area2 += a.x * b.y - b.x * a.y;
          }
          const areaPx = Math.abs(area2) / 2;
          const cx = sumX / m.points.length;
          const cy = sumY / m.points.length;
          this._drawLabel(ctx, `${tagPrefix}${cal.formatArea(areaPx, imgWidth)}`, cx, cy, undefined, undefined, zoom);
        }
      }

      ctx.restore();
    }
  }

  App.MeasurementManager = MeasurementManager;
})(window.MicroApp);
