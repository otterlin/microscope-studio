/* ==========================================================================
   MicroScope Studio — Built-in Microscope Simulator (3 Virtual Slides)
   ========================================================================== */
window.MicroApp = window.MicroApp || {};

(function (App) {
  class MicroscopeSimulator {
    constructor(width = 1280, height = 720) {
      this.width = width;
      this.height = height;
      this.canvas = document.createElement('canvas');
      this.canvas.width = width;
      this.canvas.height = height;
      this.ctx = this.canvas.getContext('2d');
      this.slideType = 'micrometer';
      this.time = 0;

      // Seeded deterministic PRNG for reproducible test slides
      this._initEntities();
    }

    _rng(seed) {
      let s = seed >>> 0;
      return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
      };
    }

    _initEntities() {
      // Slide 1: Micrometer + 18 Yeast/Pollen Cells (radii 16..24 px -> diameter 12.8..19.2 um at 0.4 um/px)
      const r1 = this._rng(4201);
      this.yeastCells = [];
      for (let i = 0; i < 18; i++) {
        // Keep clear of the micrometer ruler band (y: 440..580)
        const inUpper = i < 13;
        const x = 140 + r1() * (this.width - 280);
        const y = inUpper ? 95 + r1() * 315 : 595 + r1() * 80;
        const radius = 18 + r1() * 6; // consistent size ~36-48px diameter
        this.yeastCells.push({
          x, y,
          baseX: x, baseY: y,
          r: radius,
          aspect: 0.88 + r1() * 0.24,
          angle: r1() * Math.PI * 2,
          phase: r1() * Math.PI * 2,
          speed: 0.4 + r1() * 0.6,
          vacuoleOffset: (r1() - 0.5) * radius * 0.35
        });
      }

      // Slide 2: Microalgae (24 green Chlorella cells + 5 golden diatoms + gentle swimming)
      const r2 = this._rng(8821);
      this.algaeCells = [];
      for (let i = 0; i < 24; i++) {
        const x = 110 + r2() * (this.width - 220);
        const y = 85 + r2() * (this.height - 170);
        const rx = 20 + r2() * 6;
        const ry = rx * (0.78 + r2() * 0.25);
        const dir = r2() * Math.PI * 2;
        const spd = 8 + r2() * 14;
        this.algaeCells.push({
          x, y, rx, ry,
          vx: Math.cos(dir) * spd,
          vy: Math.sin(dir) * spd,
          angle: r2() * Math.PI * 2,
          spin: (r2() - 0.5) * 0.6,
          hueShift: (r2() - 0.5) * 14
        });
      }
      // Large chlorophyll colony blobs for rich green area testing
      this.chlorophyllPatches = [
        { x: 310, y: 260, r: 78 },
        { x: 890, y: 450, r: 86 },
        { x: 640, y: 200, r: 62 }
      ];
      // 5 Golden diatoms (distinct color/shape so similar-object counter can separate them!)
      this.diatoms = [];
      for (let i = 0; i < 5; i++) {
        this.diatoms.push({
          x: 180 + r2() * (this.width - 360),
          y: 120 + r2() * (this.height - 240),
          len: 54 + r2() * 18,
          w: 14 + r2() * 4,
          angle: r2() * Math.PI,
          vx: (r2() - 0.5) * 10,
          vy: (r2() - 0.5) * 10
        });
      }

      // Slide 3: Stained Histology (Red tissue regions + 28 uniform purple spores)
      const r3 = this._rng(1337);
      this.redRegions = [
        { x: 260, y: 230, rx: 145, ry: 95, rot: 0.25 },
        { x: 930, y: 260, rx: 120, ry: 110, rot: -0.4 },
        { x: 560, y: 510, rx: 170, ry: 85, rot: 0.12 },
        { x: 1010, y: 545, rx: 95, ry: 72, rot: -0.2 }
      ];
      this.spores = [];
      // Place 28 well-separated uniform violet spores
      let attempts = 0;
      while (this.spores.length < 28 && attempts < 2000) {
        attempts++;
        const x = 90 + r3() * (this.width - 180);
        const y = 70 + r3() * (this.height - 140);
        const r = 15 + r3() * 3.2;
        const tooClose = this.spores.some((s) => Math.hypot(s.x - x, s.y - y) < (s.r + r) * 2.1);
        if (!tooClose) {
          this.spores.push({ x, y, r, phase: r3() * Math.PI * 2 });
        }
      }
    }

    setSlide(type) {
      this.slideType = type || 'micrometer';
    }

    renderFrame(dtSeconds = 0.033) {
      this.time += dtSeconds;
      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;

      if (this.slideType === 'micrometer') {
        this._renderMicrometerSlide(ctx, w, h);
      } else if (this.slideType === 'algae') {
        this._renderAlgaeSlide(ctx, w, h, dtSeconds);
      } else {
        this._renderStainedSlide(ctx, w, h);
      }

      // Subtle brightfield optical vignette (realistic microscope condenser illumination)
      const vig = ctx.createRadialGradient(w / 2, h / 2, h * 0.34, w / 2, h / 2, w * 0.62);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(0.82, 'rgba(12,18,28,0.08)');
      vig.addColorStop(1, 'rgba(8,12,20,0.34)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);

      return this.canvas;
    }

    _renderMicrometerSlide(ctx, w, h) {
      // Brightfield warm-ivory illumination
      const bg = ctx.createRadialGradient(w * 0.5, h * 0.48, 60, w * 0.5, h * 0.5, w * 0.7);
      bg.addColorStop(0, '#eef3f0');
      bg.addColorStop(1, '#cfd9d5');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Subtle glass dust specks
      ctx.fillStyle = 'rgba(90, 105, 100, 0.12)';
      for (let i = 0; i < 40; i++) {
        const sx = (i * 197 + 43) % w;
        const sy = (i * 311 + 89) % h;
        ctx.beginPath();
        ctx.arc(sx, sy, 1.4, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw Yeast Cells with subtle Brownian drift
      for (const c of this.yeastCells) {
        const dx = Math.sin(this.time * c.speed + c.phase) * 3.5;
        const dy = Math.cos(this.time * c.speed * 0.85 + c.phase) * 3.5;
        const cx = c.baseX + dx;
        const cy = c.baseY + dy;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(c.angle);

        // Outer halo
        ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.beginPath();
        ctx.ellipse(0, 0, c.r + 3, c.r * c.aspect + 3, 0, 0, Math.PI * 2);
        ctx.fill();

        // Cell body (amber-brown translucent yeast)
        const grad = ctx.createRadialGradient(-c.r * 0.25, -c.r * 0.25, 2, 0, 0, c.r);
        grad.addColorStop(0, '#e3be8a');
        grad.addColorStop(0.7, '#b57b3d');
        grad.addColorStop(1, '#6d441b');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(0, 0, c.r, c.r * c.aspect, 0, 0, Math.PI * 2);
        ctx.fill();

        // Cell wall border
        ctx.strokeStyle = '#5a3512';
        ctx.lineWidth = 2;
        ctx.stroke();

        // Inner vacuole / nucleus highlight
        ctx.fillStyle = 'rgba(255, 245, 224, 0.55)';
        ctx.beginPath();
        ctx.arc(c.vacuoleOffset, -c.vacuoleOffset * 0.6, c.r * 0.34, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      }

      // Draw Precision Stage Micrometer Ruler:
      // Exact calibration reference: 250 px = 100 μm (so 1 small division = 25 px = 10 μm, 0.4 μm/px)
      // Total ruler: 0 to 300 μm (750 px, from x=265 to x=1015)
      const startX = 265;
      const baseY = 520;
      const pxPer10Um = 25;
      const divisions = 30; // 300 μm total

      ctx.save();
      ctx.strokeStyle = '#141920';
      ctx.fillStyle = '#141920';

      // Baseline
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(startX, baseY);
      ctx.lineTo(startX + divisions * pxPer10Um, baseY);
      ctx.stroke();

      ctx.font = '700 15px Consolas, monospace';
      ctx.textAlign = 'center';

      for (let i = 0; i <= divisions; i++) {
        const x = startX + i * pxPer10Um;
        let tickH = 16;
        if (i % 10 === 0) {
          tickH = 38;
          ctx.lineWidth = 2.4;
        } else if (i % 5 === 0) {
          tickH = 26;
          ctx.lineWidth = 1.8;
        } else {
          ctx.lineWidth = 1.3;
        }
        ctx.beginPath();
        ctx.moveTo(x, baseY);
        ctx.lineTo(x, baseY - tickH);
        ctx.stroke();

        if (i % 5 === 0) {
          const valUm = i * 10;
          ctx.fillText(i === divisions ? `${valUm} μm` : `${valUm}`, x, baseY + 22);
        }
      }

      ctx.font = '600 13px "Microsoft JhengHei", sans-serif';
      ctx.fillStyle = 'rgba(20, 25, 32, 0.72)';
      ctx.textAlign = 'left';
      ctx.fillText('載物台測微尺 (每小格 = 10 μm；0 → 100 μm = 250 px)', startX, baseY + 46);
      ctx.restore();
    }

    _renderAlgaeSlide(ctx, w, h, dt) {
      // Pond water pale-cyan brightfield background
      const bg = ctx.createRadialGradient(w * 0.5, h * 0.5, 80, w * 0.5, h * 0.5, w * 0.68);
      bg.addColorStop(0, '#e8f3f4');
      bg.addColorStop(1, '#c3d6da');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Chlorophyll colonial algae patches (distinct vivid green for color area ratio!)
      for (const p of this.chlorophyllPatches) {
        const pulse = 1 + Math.sin(this.time * 0.8 + p.x) * 0.025;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.scale(pulse, pulse);
        const g = ctx.createRadialGradient(-p.r * 0.2, -p.r * 0.2, 6, 0, 0, p.r);
        g.addColorStop(0, 'rgba(46, 196, 86, 0.82)');
        g.addColorStop(0.7, 'rgba(28, 152, 64, 0.76)');
        g.addColorStop(1, 'rgba(20, 112, 48, 0.15)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, p.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Moving golden diatoms
      for (const d of this.diatoms) {
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        if (d.x < 70 || d.x > w - 70) d.vx *= -1;
        if (d.y < 70 || d.y > h - 70) d.vy *= -1;

        ctx.save();
        ctx.translate(d.x, d.y);
        ctx.rotate(d.angle + Math.sin(this.time * 0.5) * 0.05);
        ctx.fillStyle = 'rgba(218, 158, 36, 0.85)';
        ctx.strokeStyle = '#7c5308';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(0, 0, d.len / 2, d.w / 2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Central raphe line
        ctx.strokeStyle = 'rgba(255, 240, 190, 0.75)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(-d.len * 0.36, 0);
        ctx.lineTo(d.len * 0.36, 0);
        ctx.stroke();
        ctx.restore();
      }

      // Swimming vivid-green microalgae cells (24 similar cells)
      for (const a of this.algaeCells) {
        a.x += a.vx * dt;
        a.y += a.vy * dt;
        a.angle += a.spin * dt;
        if (a.x < 55 || a.x > w - 55) a.vx *= -1;
        if (a.y < 55 || a.y > h - 55) a.vy *= -1;

        ctx.save();
        ctx.translate(a.x, a.y);
        ctx.rotate(a.angle);

        const g = ctx.createRadialGradient(-a.rx * 0.2, -a.ry * 0.2, 2, 0, 0, a.rx);
        g.addColorStop(0, `hsl(${132 + a.hueShift}, 72%, 52%)`);
        g.addColorStop(0.75, `hsl(${136 + a.hueShift}, 68%, 35%)`);
        g.addColorStop(1, `hsl(${140 + a.hueShift}, 65%, 22%)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(0, 0, a.rx, a.ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#114d23';
        ctx.lineWidth = 1.8;
        ctx.stroke();

        // Pyrenoid dot
        ctx.fillStyle = 'rgba(187, 247, 208, 0.6)';
        ctx.beginPath();
        ctx.arc(a.rx * 0.22, -a.ry * 0.12, a.rx * 0.24, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    _renderStainedSlide(ctx, w, h) {
      // Pale pink-white histology background
      ctx.fillStyle = '#f3edf2';
      ctx.fillRect(0, 0, w, h);

      // Crimson-red eosin stained tissue regions (great for color area ratio!)
      for (const reg of this.redRegions) {
        ctx.save();
        ctx.translate(reg.x, reg.y);
        ctx.rotate(reg.rot);
        const g = ctx.createRadialGradient(0, 0, 10, 0, 0, reg.rx);
        g.addColorStop(0, '#dc3558');
        g.addColorStop(0.85, '#c42449');
        g.addColorStop(1, 'rgba(196, 36, 73, 0.78)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(0, 0, reg.rx, reg.ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 28 Uniform deep-violet / indigo stained spherical spores (great for similar object counting!)
      for (const s of this.spores) {
        const wobX = Math.sin(this.time * 0.6 + s.phase) * 1.2;
        const wobY = Math.cos(this.time * 0.6 + s.phase) * 1.2;
        const cx = s.x + wobX;
        const cy = s.y + wobY;

        const g = ctx.createRadialGradient(cx - s.r * 0.28, cy - s.r * 0.28, 2, cx, cy, s.r);
        g.addColorStop(0, '#7c5cf6');
        g.addColorStop(0.7, '#4c2db8');
        g.addColorStop(1, '#2d167a');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, s.r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#1e0e57';
        ctx.lineWidth = 1.6;
        ctx.stroke();

        // Specular center
        ctx.fillStyle = 'rgba(224, 214, 255, 0.55)';
        ctx.beginPath();
        ctx.arc(cx - s.r * 0.25, cy - s.r * 0.25, s.r * 0.24, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  App.MicroscopeSimulator = MicroscopeSimulator;
})(window.MicroApp);
