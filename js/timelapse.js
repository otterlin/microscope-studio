/* ==========================================================================
   MicroScope Studio — Time-Lapse Capture, Preview Player & WebM Exporter
   ========================================================================== */
window.MicroApp = window.MicroApp || {};

(function (App) {
  class TimeLapseManager {
    constructor(callbacks) {
      this.callbacks = callbacks || {}; // { captureFrameCanvas, onUpdate, onComplete, onToast }
      this.frames = []; // Array of { dataUrl, timestampStr, elapsedSec, width, height }
      this.state = 'idle'; // 'idle' | 'running' | 'paused'

      this.intervalMs = 1000;
      this.stopMode = 'duration'; // 'duration' | 'frames' | 'manual'
      this.totalDurationMs = 30000;
      this.targetFrames = 31;
      this.outputFps = 15;

      this._timerId = null;
      this._tickId = null;
      this._startTime = 0;
      this._pausedAccumMs = 0;
      this._pauseStartedAt = 0;
      this._nextCaptureAt = 0;
    }

    configure(cfg) {
      this.intervalMs = Math.max(200, Math.round((cfg.intervalSec || 1) * 1000));
      this.stopMode = cfg.stopMode || 'duration';
      this.totalDurationMs = Math.max(1000, Math.round((cfg.durationSec || 30) * 1000));
      this.targetFrames = Math.max(2, Math.round(cfg.maxFrames || 60));
      this.outputFps = Math.max(1, Math.min(60, Math.round(cfg.fps || 15)));
    }

    getEstimate() {
      let estFrames;
      if (this.stopMode === 'duration') {
        estFrames = Math.floor(this.totalDurationMs / this.intervalMs) + 1;
      } else if (this.stopMode === 'frames') {
        estFrames = this.targetFrames;
      } else {
        estFrames = null; // manual
      }
      const videoSec = estFrames ? estFrames / this.outputFps : null;
      const speedup = (this.intervalMs / 1000) * this.outputFps;
      return { estFrames, videoSec, speedup };
    }

    start(clearExisting = true) {
      if (this.state === 'running') return;
      if (clearExisting) {
        this.frames = [];
      }
      this.state = 'running';
      this._startTime = performance.now();
      this._pausedAccumMs = 0;
      this._pauseStartedAt = 0;

      // Capture first frame immediately
      this._captureOne();
      if (this.state === 'running') {
        this._scheduleNext();
        this._startTick();
      }
      this._notify();
    }

    pause() {
      if (this.state !== 'running') return;
      this.state = 'paused';
      this._pauseStartedAt = performance.now();
      clearTimeout(this._timerId);
      clearInterval(this._tickId);
      this._notify();
    }

    resume() {
      if (this.state !== 'paused') return;
      this.state = 'running';
      this._pausedAccumMs += performance.now() - this._pauseStartedAt;
      this._scheduleNext();
      this._startTick();
      this._notify();
    }

    stop(completed = false) {
      if (this.state === 'idle') return;
      this.state = 'idle';
      clearTimeout(this._timerId);
      clearInterval(this._tickId);
      this._notify();
      if (completed && this.callbacks.onComplete) {
        this.callbacks.onComplete(this.frames.length);
      }
    }

    clearFrames() {
      if (this.state !== 'idle') this.stop(false);
      this.frames = [];
      this._notify();
    }

    _elapsedMs() {
      if (this.state === 'idle') return 0;
      const now = this.state === 'paused' ? this._pauseStartedAt : performance.now();
      return Math.max(0, now - this._startTime - this._pausedAccumMs);
    }

    _captureOne() {
      if (!this.callbacks.captureFrameCanvas) return;
      const elapsedSec = this._elapsedMs() / 1000;
      const nowDate = new Date();
      const timestampStr = nowDate.toLocaleTimeString('zh-TW', { hour12: false }) +
        ` (+${elapsedSec.toFixed(1)}s)`;

      const canvas = this.callbacks.captureFrameCanvas({
        frameIndex: this.frames.length + 1,
        timestampStr,
        elapsedSec
      });
      if (!canvas) return;

      // JPEG at 0.90 keeps memory efficient for hundreds of frames while preserving microscopy detail
      const dataUrl = canvas.toDataURL('image/jpeg', 0.90);
      this.frames.push({
        dataUrl,
        timestampStr,
        elapsedSec,
        width: canvas.width,
        height: canvas.height
      });

      // Check completion limits
      if (this.stopMode === 'frames' && this.frames.length >= this.targetFrames) {
        this.stop(true);
        return;
      }
      if (this.stopMode === 'duration' && this._elapsedMs() >= this.totalDurationMs) {
        this.stop(true);
        return;
      }
      this._notify();
    }

    _scheduleNext() {
      clearTimeout(this._timerId);
      this._nextCaptureAt = performance.now() + this.intervalMs;
      this._timerId = setTimeout(() => {
        if (this.state !== 'running') return;
        this._captureOne();
        if (this.state === 'running') {
          this._scheduleNext();
        }
      }, this.intervalMs);
    }

    _startTick() {
      clearInterval(this._tickId);
      this._tickId = setInterval(() => {
        if (this.state === 'running') {
          this._notify();
        }
      }, 150);
    }

    getProgress() {
      const captured = this.frames.length;
      const elapsedMs = this._elapsedMs();
      const remainingToNextSec = this.state === 'running'
        ? Math.max(0, (this._nextCaptureAt - performance.now()) / 1000)
        : 0;

      let pct = 0;
      let targetLabel = '';
      if (this.stopMode === 'frames') {
        pct = Math.min(100, (captured / this.targetFrames) * 100);
        targetLabel = `${captured} / ${this.targetFrames} 張`;
      } else if (this.stopMode === 'duration') {
        pct = Math.min(100, (elapsedMs / this.totalDurationMs) * 100);
        targetLabel = `已拍 ${captured} 張 (${(elapsedMs / 1000).toFixed(1)}s / ${(this.totalDurationMs / 1000).toFixed(0)}s)`;
      } else {
        pct = 100;
        targetLabel = `已拍 ${captured} 張 (手動模式)`;
      }

      return {
        state: this.state,
        captured,
        pct,
        targetLabel,
        remainingToNextSec
      };
    }

    _notify() {
      if (this.callbacks.onUpdate) {
        this.callbacks.onUpdate(this.getProgress(), this.frames);
      }
    }

    /**
     * Encode captured frames into a smooth downloadable WebM video using Canvas + MediaRecorder.
     */
    async exportVideo(fpsOverride, onProgress) {
      if (this.frames.length < 2) {
        throw new Error('至少需要 2 張影格才能匯出縮時影片');
      }
      if (typeof MediaRecorder === 'undefined') {
        throw new Error('您的瀏覽器不支援 MediaRecorder 影片編碼');
      }

      const fps = Math.max(1, Math.min(60, fpsOverride || this.outputFps || 15));
      const first = this.frames[0];
      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = first.width;
      exportCanvas.height = first.height;
      const ctx = exportCanvas.getContext('2d');

      // Pick best supported mimeType
      const candidates = [
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm'
      ];
      let mimeType = '';
      for (const m of candidates) {
        if (MediaRecorder.isTypeSupported(m)) {
          mimeType = m;
          break;
        }
      }

      const stream = exportCanvas.captureStream(fps);
      const recorder = new MediaRecorder(stream, {
        mimeType: mimeType || undefined,
        videoBitsPerSecond: 5_000_000
      });

      const chunks = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      const stoppedPromise = new Promise((resolve, reject) => {
        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
          resolve(blob);
        };
        recorder.onerror = (err) => reject(err);
      });

      // Preload all frame Image elements first for stutter-free encoding
      const loadedImgs = await Promise.all(
        this.frames.map((f) => new Promise((res, rej) => {
          const img = new Image();
          img.onload = () => res(img);
          img.onerror = rej;
          img.src = f.dataUrl;
        }))
      );

      recorder.start();
      const frameDurationMs = 1000 / fps;

      for (let i = 0; i < loadedImgs.length; i++) {
        ctx.drawImage(loadedImgs[i], 0, 0, exportCanvas.width, exportCanvas.height);
        if (onProgress) onProgress(i + 1, loadedImgs.length);
        await new Promise((r) => setTimeout(r, frameDurationMs));
      }

      // Hold final frame slightly so players don't clip the end
      await new Promise((r) => setTimeout(r, Math.max(120, frameDurationMs)));
      recorder.stop();
      stream.getTracks().forEach((t) => t.stop());

      return stoppedPromise;
    }
  }

  App.TimeLapseManager = TimeLapseManager;
})(window.MicroApp);
