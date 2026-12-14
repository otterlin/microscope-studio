/* ==========================================================================
   MicroScope Studio — Main Application Controller
   ========================================================================== */
window.MicroApp = window.MicroApp || {};

(function (App) {
  const { CalibrationManager, MicroscopeSimulator, MeasurementManager, Vision, TimeLapseManager } = App;

  const TOOL_HINTS = {
    pan: '拖曳可平移畫面，滾輪可局部放大檢視。',
    calibrate: '【比例尺校正】在載物台測微尺的已知刻度間拖曳拉線，再於右側輸入實際長度並套用。',
    line: '【直線量測】按住滑鼠左鍵拖曳兩點以測量物體長度。',
    rect: '【矩形量測】按住左鍵拖曳繪製矩形，計算寬高與面積。',
    circle: '【圓形量測】由圓心向外拖曳，計算直徑、周長與面積。',
    polygon: '【多邊形量測】依序點擊輪廓頂點，雙擊左鍵或點回起點以閉合計算面積（Esc 取消）。',
    template: '【框選計數】拖曳框選一個目標物體自動偵測相似物體；Alt+左鍵可手動補點，右鍵點框可刪除。',
    eyedropper: '【吸管取色】點擊畫面上的目標顏色以計算其面積比例。',
    roi: '【ROI 區域】在畫面上拖曳框選限定分析區域。'
  };

  class MicroScopeApp {
    constructor() {
      // Core managers
      this.calibration = new CalibrationManager();
      this.simulator = new MicroscopeSimulator(1280, 720);
      this.measurements = new MeasurementManager(this.calibration);

      // Source state
      this.sourceMode = 'none'; // 'none' | 'camera' | 'image' | 'demo'
      this.stream = null;
      this.loadedImage = null;
      this.isFrozen = false;
      this.frozenCanvas = document.createElement('canvas');

      // Working offscreen canvases (native image dimensions)
      this.sourceCanvas = document.createElement('canvas');
      this.sourceCtx = this.sourceCanvas.getContext('2d', { willReadFrequently: true });
      this.colorMaskCanvas = document.createElement('canvas');

      this.imgW = 1280;
      this.imgH = 720;

      // Optical / visual adjustments
      this.opt = {
        flipX: false,
        flipY: false,
        rotation: 0, // 0, 90, 180, 270
        brightness: 100,
        contrast: 100,
        saturation: 100,
        showGrid: false,
        showScaleBar: true,
        showLoupe: true,
        snapshotOverlays: true
      };

      // Viewport transform (screen <-> image coords)
      this.zoom = 1;
      this.panX = 0;
      this.panY = 0;
      this.needsFit = true;

      // Interaction & active tool
      this.activeTool = 'pan';
      this.isDragging = false;
      this.dragStartImg = null;
      this.dragCurrImg = null;
      this.panStartScreen = null;
      this.panOrigin = null;
      this.polyPoints = [];
      this.calLine = null; // { p1, p2 }
      this.cursorImg = null;
      this.cursorScreen = null;

      // Analysis state: Similar Object Counting
      this.templateBox = null; // { x, y, w, h }
      this.detections = []; // [{ id, x, y, w, h, cx, cy, areaPx, equivDiamPx, score, manual }]

      // Analysis state: Selected Color Area Ratio
      this.colorSwatches = [];
      this.colorResult = { matchedPixels: 0, totalPixels: 0, percentage: 0 };
      this.colorHistory = [];
      this.customRoi = null; // { x, y, w, h }
      this._lastColorCalcAt = 0;

      // FPS tracker
      this._lastFrameTime = performance.now();
      this._fpsFrames = 0;
      this._fpsLastReport = performance.now();

      // Time-Lapse
      this.timelapse = new TimeLapseManager({
        captureFrameCanvas: (meta) => this._captureTimelapseFrame(meta),
        onUpdate: (prog, frames) => this._updateTimelapseUI(prog, frames),
        onComplete: (n) => this.toast(`縮時攝影完成！共擷取 ${n} 張影格。`, 'success')
      });
      this._playerTimer = null;
      this._playerIndex = 0;
      this._playerPlaying = false;

      this._cacheDOM();
      this._bindEvents();
      this._renderPresets();
      this._updateTimelapseEstimate();
      this._refreshCameraList();
      this._resizeCanvas();
      this._startLoop();
    }

    // ------------------------------------------------------------------------
    // DOM References
    // ------------------------------------------------------------------------
    _cacheDOM() {
      const $ = (id) => document.getElementById(id);
      this.dom = {
        // Header & source
        cameraSelect: $('cameraSelect'),
        btnRefreshCameras: $('btnRefreshCameras'),
        resolutionSelect: $('resolutionSelect'),
        btnToggleCamera: $('btnToggleCamera'),
        cameraBtnText: $('cameraBtnText'),
        btnFreeze: $('btnFreeze'),
        imageFileInput: $('imageFileInput'),
        demoSlideSelect: $('demoSlideSelect'),
        btnDemoMode: $('btnDemoMode'),
        btnSnapshot: $('btnSnapshot'),
        btnEmptyConnect: $('btnEmptyConnect'),
        btnEmptyDemo: $('btnEmptyDemo'),

        // Viewport
        viewportContainer: $('viewportContainer'),
        videoEl: $('videoEl'),
        mainCanvas: $('mainCanvas'),
        loupeCanvas: $('loupeCanvas'),
        emptyOverlay: $('emptyOverlay'),
        badgeSource: $('badgeSource'),
        badgeCalibration: $('badgeCalibration'),
        badgeFrozen: $('badgeFrozen'),
        badgeTimelapse: $('badgeTimelapse'),
        toolHint: $('toolHint'),

        // Statusbar
        statusDims: $('statusDims'),
        statusCursor: $('statusCursor'),
        statusSwatch: $('statusSwatch'),
        statusColorText: $('statusColorText'),
        statusZoom: $('statusZoom'),
        statusFps: $('statusFps'),

        // Zoom
        btnZoomIn: $('btnZoomIn'),
        btnZoomOut: $('btnZoomOut'),
        btnZoomFit: $('btnZoomFit'),

        // Calibration & Measurement
        btnStartCalibrate: $('btnStartCalibrate'),
        presetSelect: $('presetSelect'),
        btnDeletePreset: $('btnDeletePreset'),
        calPixels: $('calPixels'),
        calRealLength: $('calRealLength'),
        calUnit: $('calUnit'),
        calPresetName: $('calPresetName'),
        btnApplyCalibration: $('btnApplyCalibration'),
        calRatioText: $('calRatioText'),
        chkShowScaleBar: $('chkShowScaleBar'),
        btnExportMeasurements: $('btnExportMeasurements'),
        btnClearMeasurements: $('btnClearMeasurements'),
        measureStats: $('measureStats'),
        statMCount: $('statMCount'),
        statMMean: $('statMMean'),
        statMMinMax: $('statMMinMax'),
        measurementList: $('measurementList'),

        // Similar Object Counting
        btnPickTemplate: $('btnPickTemplate'),
        templateCanvas: $('templateCanvas'),
        templatePlaceholder: $('templatePlaceholder'),
        templateDims: $('templateDims'),
        templateRealSize: $('templateRealSize'),
        countMethod: $('countMethod'),
        countSimilarity: $('countSimilarity'),
        countSimilarityVal: $('countSimilarityVal'),
        sizeTolGroup: $('sizeTolGroup'),
        countSizeTol: $('countSizeTol'),
        countSizeTolVal: $('countSizeTolVal'),
        countMinDist: $('countMinDist'),
        countMinDistVal: $('countMinDistVal'),
        chkCountUseROI: $('chkCountUseROI'),
        chkShowCountBoxes: $('chkShowCountBoxes'),
        btnRunCount: $('btnRunCount'),
        btnClearCount: $('btnClearCount'),
        btnExportCount: $('btnExportCount'),
        countTotalValue: $('countTotalValue'),
        countAvgDiam: $('countAvgDiam'),
        countDensity: $('countDensity'),
        countList: $('countList'),

        // Color Area Ratio
        btnPickColor: $('btnPickColor'),
        manualColorInput: $('manualColorInput'),
        btnAddManualColor: $('btnAddManualColor'),
        chkMultiColor: $('chkMultiColor'),
        btnClearColors: $('btnClearColors'),
        colorSwatches: $('colorSwatches'),
        colorSpaceMode: $('colorSpaceMode'),
        hsvSliders: $('hsvSliders'),
        labSliders: $('labSliders'),
        tolHue: $('tolHue'),
        tolHueVal: $('tolHueVal'),
        tolSat: $('tolSat'),
        tolSatVal: $('tolSatVal'),
        tolVal: $('tolVal'),
        tolValVal: $('tolValVal'),
        tolDeltaE: $('tolDeltaE'),
        tolDeltaEVal: $('tolDeltaEVal'),
        colorRoiMode: $('colorRoiMode'),
        maskOverlayStyle: $('maskOverlayStyle'),
        maskOpacity: $('maskOpacity'),
        maskOpacityVal: $('maskOpacityVal'),
        chkColorShowMask: $('chkColorShowMask'),
        chkColorLive: $('chkColorLive'),
        btnLogColorResult: $('btnLogColorResult'),
        btnExportColorLog: $('btnExportColorLog'),
        colorPercentValue: $('colorPercentValue'),
        colorPercentBar: $('colorPercentBar'),
        colorPixelCount: $('colorPixelCount'),
        colorPhysicalArea: $('colorPhysicalArea'),
        colorHistoryList: $('colorHistoryList'),

        // Time-Lapse
        tlStatusTag: $('tlStatusTag'),
        tlInterval: $('tlInterval'),
        tlIntervalUnit: $('tlIntervalUnit'),
        tlStopMode: $('tlStopMode'),
        tlDurationRow: $('tlDurationRow'),
        tlDuration: $('tlDuration'),
        tlDurationUnit: $('tlDurationUnit'),
        tlFps: $('tlFps'),
        tlFramesRow: $('tlFramesRow'),
        tlMaxFrames: $('tlMaxFrames'),
        tlFpsAlt: $('tlFpsAlt'),
        tlEstFrames: $('tlEstFrames'),
        tlEstVideo: $('tlEstVideo'),
        tlSpeedup: $('tlSpeedup'),
        tlBurnTimestamp: $('tlBurnTimestamp'),
        tlBurnScaleBar: $('tlBurnScaleBar'),
        tlBurnOverlays: $('tlBurnOverlays'),
        btnTlStart: $('btnTlStart'),
        btnTlPause: $('btnTlPause'),
        btnTlStop: $('btnTlStop'),
        tlProgressBox: $('tlProgressBox'),
        tlProgressText: $('tlProgressText'),
        tlCountdownText: $('tlCountdownText'),
        tlProgressBar: $('tlProgressBar'),
        tlCountBadge: $('tlCountBadge'),
        btnTlClear: $('btnTlClear'),
        btnTlPreview: $('btnTlPreview'),
        btnTlExportVideo: $('btnTlExportVideo'),
        tlExportStatus: $('tlExportStatus'),
        tlFilmstrip: $('tlFilmstrip'),

        // Time-Lapse Modal
        tlPlayerModal: $('tlPlayerModal'),
        btnCloseTlModal: $('btnCloseTlModal'),
        tlPlayerImg: $('tlPlayerImg'),
        btnPlayerPlayPause: $('btnPlayerPlayPause'),
        tlPlayerScrubber: $('tlPlayerScrubber'),
        tlPlayerFrameLabel: $('tlPlayerFrameLabel'),
        tlPlayerFps: $('tlPlayerFps'),
        btnPlayerDownloadFrame: $('btnPlayerDownloadFrame'),
        btnPlayerExportVideo: $('btnPlayerExportVideo'),

        // Image Settings
        btnResetImageSettings: $('btnResetImageSettings'),
        btnFlipX: $('btnFlipX'),
        btnFlipY: $('btnFlipY'),
        btnRotate90: $('btnRotate90'),
        btnToggleGrid: $('btnToggleGrid'),
        imgBrightness: $('imgBrightness'),
        imgBrightnessVal: $('imgBrightnessVal'),
        imgContrast: $('imgContrast'),
        imgContrastVal: $('imgContrastVal'),
        imgSaturation: $('imgSaturation'),
        imgSaturationVal: $('imgSaturationVal'),
        chkShowLoupe: $('chkShowLoupe'),
        chkSnapshotOverlays: $('chkSnapshotOverlays'),

        toastContainer: $('toastContainer')
      };

      this.mainCtx = this.dom.mainCanvas.getContext('2d');
      this.loupeCtx = this.dom.loupeCanvas.getContext('2d');
    }

    // ------------------------------------------------------------------------
    // Event Binding
    // ------------------------------------------------------------------------
    _bindEvents() {
      const d = this.dom;

      // Resize
      window.addEventListener('resize', () => this._resizeCanvas());

      // Camera & Sources
      d.btnRefreshCameras.addEventListener('click', () => this._refreshCameraList(true));
      d.btnToggleCamera.addEventListener('click', () => this._toggleCamera());
      d.btnEmptyConnect.addEventListener('click', () => this._startCamera());
      d.cameraSelect.addEventListener('change', () => {
        if (this.sourceMode === 'camera') this._startCamera();
      });
      d.resolutionSelect.addEventListener('change', () => {
        if (this.sourceMode === 'camera') this._startCamera();
      });
      d.btnFreeze.addEventListener('click', () => this._toggleFreeze());

      d.imageFileInput.addEventListener('change', (e) => this._handleImageUpload(e));
      d.btnDemoMode.addEventListener('click', () => this._startDemoMode());
      d.btnEmptyDemo.addEventListener('click', () => this._startDemoMode());
      d.demoSlideSelect.addEventListener('change', () => {
        this.simulator.setSlide(d.demoSlideSelect.value);
        if (this.sourceMode !== 'demo') {
          this._startDemoMode();
        } else {
          this._updateSourceBadges();
          this._recomputeAfterSourceChange();
          this.toast(`已切換模擬樣本：${d.demoSlideSelect.selectedOptions[0].text}`);
        }
      });

      d.btnSnapshot.addEventListener('click', () => this._takeSnapshot());

      // Tool Rail & Quick Shortcuts
      document.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
        btn.addEventListener('click', () => this.setTool(btn.dataset.tool));
      });
      document.querySelectorAll('[data-tool-shortcut]').forEach((btn) => {
        btn.addEventListener('click', () => this.setTool(btn.dataset.toolShortcut));
      });

      // Inspector Tabs
      document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
        btn.addEventListener('click', () => this.setTab(btn.dataset.tab));
      });

      // Zoom
      d.btnZoomIn.addEventListener('click', () => this._zoomBy(1.25));
      d.btnZoomOut.addEventListener('click', () => this._zoomBy(0.8));
      d.btnZoomFit.addEventListener('click', () => this._fitToViewport());

      // Canvas Pointer & Wheel
      const canvas = d.mainCanvas;
      canvas.addEventListener('mousedown', (e) => this._onMouseDown(e));
      window.addEventListener('mousemove', (e) => this._onMouseMove(e));
      window.addEventListener('mouseup', (e) => this._onMouseUp(e));
      canvas.addEventListener('dblclick', (e) => this._onDoubleClick(e));
      canvas.addEventListener('contextmenu', (e) => this._onContextMenu(e));
      canvas.addEventListener('mouseleave', () => {
        this.cursorImg = null;
        this.cursorScreen = null;
        d.loupeCanvas.classList.add('hidden');
      });
      canvas.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });

      // Keyboard Shortcuts
      window.addEventListener('keydown', (e) => this._onKeyDown(e));

      // Calibration Controls
      d.btnStartCalibrate.addEventListener('click', () => this.setTool('calibrate'));
      d.btnApplyCalibration.addEventListener('click', () => this._applyCalibration());
      d.presetSelect.addEventListener('change', () => {
        this.calibration.selectPreset(d.presetSelect.value);
        this._updateCalibrationUI();
        this._renderMeasurementList();
        this._updateCountStats();
        this._updateColorResultUI();
      });
      d.btnDeletePreset.addEventListener('click', () => {
        const id = d.presetSelect.value;
        if (!id) return;
        this.calibration.deletePreset(id);
        this._renderPresets();
        this._updateCalibrationUI();
        this.toast('已刪除物鏡校正預設');
      });
      d.chkShowScaleBar.addEventListener('change', () => {
        this.opt.showScaleBar = d.chkShowScaleBar.checked;
      });

      // Measurement Controls
      d.btnClearMeasurements.addEventListener('click', () => {
        this.measurements.clear();
        this._renderMeasurementList();
        this.toast('已清除所有量測紀錄');
      });
      d.btnExportMeasurements.addEventListener('click', () => {
        if (!this.measurements.items.length) return this.toast('尚無量測紀錄可匯出', 'error');
        const csv = this.measurements.exportCSV(this.imgW);
        this._downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `microscope_measurements_${this._ts()}.csv`);
      });

      // Similar Object Counting Controls
      d.btnPickTemplate.addEventListener('click', () => this.setTool('template'));
      d.countMethod.addEventListener('change', () => {
        d.sizeTolGroup.classList.toggle('hidden', d.countMethod.value === 'ncc');
        if (this.templateBox) this.runObjectDetection();
      });
      const bindCountSlider = (el, valEl, fmt) => {
        el.addEventListener('input', () => { valEl.textContent = fmt(el.value); });
        el.addEventListener('change', () => { if (this.templateBox) this.runObjectDetection(); });
      };
      bindCountSlider(d.countSimilarity, d.countSimilarityVal, (v) => `${v}%`);
      bindCountSlider(d.countSizeTol, d.countSizeTolVal, (v) => `±${v}%`);
      bindCountSlider(d.countMinDist, d.countMinDistVal, (v) => `${v}%`);
      d.chkCountUseROI.addEventListener('change', () => { if (this.templateBox) this.runObjectDetection(); });
      d.btnRunCount.addEventListener('click', () => this.runObjectDetection());
      d.btnClearCount.addEventListener('click', () => {
        this.detections = [];
        this.templateBox = null;
        this._renderTemplatePreview();
        this._renderCountList();
        d.btnRunCount.disabled = true;
      });
      d.btnExportCount.addEventListener('click', () => this._exportCountCSV());

      // Color Area Ratio Controls
      d.btnPickColor.addEventListener('click', () => this.setTool('eyedropper'));
      d.btnAddManualColor.addEventListener('click', () => {
        const rgb = Vision.hexToRgb(d.manualColorInput.value);
        this._addColorSwatch(Vision.makeSwatch(rgb.r, rgb.g, rgb.b));
      });
      d.btnClearColors.addEventListener('click', () => {
        this.colorSwatches = [];
        this.colorResult = { matchedPixels: 0, totalPixels: 0, percentage: 0 };
        this._renderColorSwatches();
        this._updateColorResultUI();
      });
      d.colorSpaceMode.addEventListener('change', () => {
        const isHsv = d.colorSpaceMode.value === 'hsv';
        d.hsvSliders.classList.toggle('hidden', !isHsv);
        d.labSliders.classList.toggle('hidden', isHsv);
        this.runColorAnalysis();
      });
      const bindColorSlider = (el, valEl, fmt) => {
        el.addEventListener('input', () => {
          valEl.textContent = fmt(el.value);
          this.runColorAnalysis();
        });
      };
      bindColorSlider(d.tolHue, d.tolHueVal, (v) => `±${v}°`);
      bindColorSlider(d.tolSat, d.tolSatVal, (v) => `±${v}%`);
      bindColorSlider(d.tolVal, d.tolValVal, (v) => `±${v}%`);
      bindColorSlider(d.tolDeltaE, d.tolDeltaEVal, (v) => `${v}`);
      d.maskOpacity.addEventListener('input', () => {
        d.maskOpacityVal.textContent = `${d.maskOpacity.value}%`;
      });
      d.maskOverlayStyle.addEventListener('change', () => this.runColorAnalysis());
      d.colorRoiMode.addEventListener('change', () => {
        if (d.colorRoiMode.value === 'custom' && !this.customRoi) {
          this.setTool('roi');
          this.toast('請在畫面上拖曳框選 ROI 分析區域');
        }
        this.runColorAnalysis();
      });
      d.btnLogColorResult.addEventListener('click', () => this._logColorSnapshot());
      d.btnExportColorLog.addEventListener('click', () => this._exportColorHistoryCSV());

      // Time-Lapse Controls
      const syncFps = (from, to) => {
        to.value = from.value;
        this._updateTimelapseEstimate();
      };
      d.tlFps.addEventListener('change', () => syncFps(d.tlFps, d.tlFpsAlt));
      d.tlFpsAlt.addEventListener('change', () => syncFps(d.tlFpsAlt, d.tlFps));
      [d.tlInterval, d.tlIntervalUnit, d.tlDuration, d.tlDurationUnit, d.tlMaxFrames].forEach((el) => {
        el.addEventListener('input', () => this._updateTimelapseEstimate());
        el.addEventListener('change', () => this._updateTimelapseEstimate());
      });
      d.tlStopMode.addEventListener('change', () => {
        const mode = d.tlStopMode.value;
        d.tlDurationRow.classList.toggle('hidden', mode !== 'duration');
        d.tlFramesRow.classList.toggle('hidden', mode !== 'frames');
        this._updateTimelapseEstimate();
      });
      d.btnTlStart.addEventListener('click', () => this._startTimelapse());
      d.btnTlPause.addEventListener('click', () => {
        if (this.timelapse.state === 'running') {
          this.timelapse.pause();
          d.btnTlPause.textContent = '▶ 繼續';
        } else if (this.timelapse.state === 'paused') {
          this.timelapse.resume();
          d.btnTlPause.textContent = '暫停';
        }
      });
      d.btnTlStop.addEventListener('click', () => this.timelapse.stop(false));
      d.btnTlClear.addEventListener('click', () => {
        this.timelapse.clearFrames();
        this.toast('已清空縮時影格');
      });
      d.btnTlPreview.addEventListener('click', () => this._openTimelapsePlayer(0));
      d.btnTlExportVideo.addEventListener('click', () => this._exportTimelapseVideo());
      d.btnPlayerExportVideo.addEventListener('click', () => this._exportTimelapseVideo(Number(d.tlPlayerFps.value)));
      d.btnCloseTlModal.addEventListener('click', () => this._closeTimelapsePlayer());
      d.tlPlayerModal.querySelector('.modal-backdrop').addEventListener('click', () => this._closeTimelapsePlayer());
      d.btnPlayerPlayPause.addEventListener('click', () => this._togglePlayerPlay());
      d.tlPlayerScrubber.addEventListener('input', () => {
        this._playerIndex = Number(d.tlPlayerScrubber.value);
        this._renderPlayerFrame();
      });
      d.tlPlayerFps.addEventListener('change', () => {
        if (this._playerPlaying) {
          this._stopPlayerTimer();
          this._startPlayerTimer();
        }
      });
      d.btnPlayerDownloadFrame.addEventListener('click', () => {
        const f = this.timelapse.frames[this._playerIndex];
        if (!f) return;
        const a = document.createElement('a');
        a.href = f.dataUrl;
        a.download = `timelapse_frame_${String(this._playerIndex + 1).padStart(4, '0')}.jpg`;
        a.click();
      });

      // Image & Optics Settings
      d.btnFlipX.addEventListener('click', () => {
        this.opt.flipX = !this.opt.flipX;
        d.btnFlipX.classList.toggle('active', this.opt.flipX);
      });
      d.btnFlipY.addEventListener('click', () => {
        this.opt.flipY = !this.opt.flipY;
        d.btnFlipY.classList.toggle('active', this.opt.flipY);
      });
      d.btnRotate90.addEventListener('click', () => {
        this.opt.rotation = (this.opt.rotation + 90) % 360;
        this.needsFit = true;
      });
      d.btnToggleGrid.addEventListener('click', () => {
        this.opt.showGrid = !this.opt.showGrid;
        d.btnToggleGrid.classList.toggle('active', this.opt.showGrid);
      });
      const bindOptSlider = (el, valEl, key) => {
        el.addEventListener('input', () => {
          this.opt[key] = Number(el.value);
          valEl.textContent = `${el.value}%`;
        });
      };
      bindOptSlider(d.imgBrightness, d.imgBrightnessVal, 'brightness');
      bindOptSlider(d.imgContrast, d.imgContrastVal, 'contrast');
      bindOptSlider(d.imgSaturation, d.imgSaturationVal, 'saturation');
      d.chkShowLoupe.addEventListener('change', () => { this.opt.showLoupe = d.chkShowLoupe.checked; });
      d.chkSnapshotOverlays.addEventListener('change', () => { this.opt.snapshotOverlays = d.chkSnapshotOverlays.checked; });
      d.btnResetImageSettings.addEventListener('click', () => {
        this.opt.flipX = false;
        this.opt.flipY = false;
        this.opt.rotation = 0;
        this.opt.brightness = 100;
        this.opt.contrast = 100;
        this.opt.saturation = 100;
        d.btnFlipX.classList.remove('active');
        d.btnFlipY.classList.remove('active');
        d.imgBrightness.value = 100; d.imgBrightnessVal.textContent = '100%';
        d.imgContrast.value = 100; d.imgContrastVal.textContent = '100%';
        d.imgSaturation.value = 100; d.imgSaturationVal.textContent = '100%';
        this.needsFit = true;
      });
    }

    // ------------------------------------------------------------------------
    // Camera / Image / Simulator Source Management
    // ------------------------------------------------------------------------
    async _refreshCameraList(notify = false) {
      const sel = this.dom.cameraSelect;
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
        sel.innerHTML = '<option value="">瀏覽器不支援 Webcam API</option>';
        return;
      }
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const cams = devices.filter((d) => d.kind === 'videoinput');
        const prev = sel.value;
        sel.innerHTML = '';
        if (cams.length === 0) {
          sel.innerHTML = '<option value="">未偵測到攝影機 / 顯微鏡</option>';
        } else {
          cams.forEach((cam, idx) => {
            const opt = document.createElement('option');
            opt.value = cam.deviceId;
            opt.textContent = cam.label || `USB 顯微鏡 / 攝影機 #${idx + 1}`;
            sel.appendChild(opt);
          });
          if (prev && cams.some((c) => c.deviceId === prev)) sel.value = prev;
        }
        if (notify) this.toast(`已偵測到 ${cams.length} 個視訊輸入裝置`);
      } catch (err) {
        console.warn(err);
      }
    }

    _toggleCamera() {
      if (this.sourceMode === 'camera') {
        this._stopCamera();
      } else {
        this._startCamera();
      }
    }

    async _startCamera() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        this.toast('目前環境不支援攝影機連線，請使用 localhost / HTTPS 開啟網頁。', 'error');
        return;
      }
      this._stopStreamOnly();

      const deviceId = this.dom.cameraSelect.value;
      const resVal = this.dom.resolutionSelect.value;
      const videoConstraints = {};
      if (deviceId) videoConstraints.deviceId = { exact: deviceId };
      if (resVal !== 'auto') {
        const [w, h] = resVal.split('x').map(Number);
        videoConstraints.width = { ideal: w };
        videoConstraints.height = { ideal: h };
      } else {
        videoConstraints.width = { ideal: 1920 };
        videoConstraints.height = { ideal: 1080 };
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
        this.stream = stream;
        this.dom.videoEl.srcObject = stream;
        await this.dom.videoEl.play();

        this.sourceMode = 'camera';
        this.isFrozen = false;
        this.needsFit = true;
        this.dom.emptyOverlay.classList.add('hidden');
        this.dom.btnToggleCamera.classList.remove('btn-primary');
        this.dom.btnToggleCamera.classList.add('btn-danger');
        this.dom.cameraBtnText.textContent = '中斷顯微鏡';
        this.dom.btnFreeze.disabled = false;
        this._updateSourceBadges();

        // Refresh device labels now that permission is granted
        await this._refreshCameraList();
        const activeTrack = stream.getVideoTracks()[0];
        if (activeTrack && activeTrack.getSettings().deviceId) {
          this.dom.cameraSelect.value = activeTrack.getSettings().deviceId;
        }
        this.toast(`已連接顯微鏡：${activeTrack ? activeTrack.label : 'Webcam'}`, 'success');
      } catch (err) {
        console.error(err);
        let msg = '無法連接顯微鏡攝影機，請確認已插入 USB 並允許瀏覽器權限。';
        if (err.name === 'NotAllowedError') msg = '瀏覽器攝影機權限被拒絕，請在網址列允許存取攝影機。';
        if (err.name === 'NotFoundError') msg = '找不到可用的攝影機或 USB 顯微鏡，可先點「模擬樣本」體驗功能。';
        this.toast(msg, 'error');
      }
    }

    _stopStreamOnly() {
      if (this.stream) {
        this.stream.getTracks().forEach((t) => t.stop());
        this.stream = null;
      }
      this.dom.videoEl.srcObject = null;
    }

    _stopCamera() {
      this._stopStreamOnly();
      this.sourceMode = 'none';
      this.isFrozen = false;
      this.dom.btnToggleCamera.classList.add('btn-primary');
      this.dom.btnToggleCamera.classList.remove('btn-danger');
      this.dom.cameraBtnText.textContent = '連接顯微鏡';
      this.dom.btnFreeze.disabled = true;
      this.dom.emptyOverlay.classList.remove('hidden');
      this._updateSourceBadges();
    }

    _startDemoMode() {
      this._stopStreamOnly();
      this.dom.btnToggleCamera.classList.add('btn-primary');
      this.dom.btnToggleCamera.classList.remove('btn-danger');
      this.dom.cameraBtnText.textContent = '連接顯微鏡';

      this.simulator.setSlide(this.dom.demoSlideSelect.value);
      this.sourceMode = 'demo';
      this.isFrozen = false;
      this.needsFit = true;
      this.dom.emptyOverlay.classList.add('hidden');
      this.dom.btnFreeze.disabled = false;
      this._updateSourceBadges();
      this.toast('已啟動顯微鏡模擬器（可測試比例尺校正、量測、計數、色域與縮時）', 'success');
    }

    _handleImageUpload(e) {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        this._stopStreamOnly();
        this.dom.btnToggleCamera.classList.add('btn-primary');
        this.dom.btnToggleCamera.classList.remove('btn-danger');
        this.dom.cameraBtnText.textContent = '連接顯微鏡';

        this.loadedImage = img;
        this.sourceMode = 'image';
        this.isFrozen = false;
        this.needsFit = true;
        this.dom.emptyOverlay.classList.add('hidden');
        this.dom.btnFreeze.disabled = true;
        this._updateSourceBadges(file.name);
        this._syncSourceBuffer(0);
        this._recomputeAfterSourceChange();
        this.toast(`已載入顯微圖片：${file.name} (${img.naturalWidth}×${img.naturalHeight})`, 'success');
        URL.revokeObjectURL(url);
      };
      img.src = url;
      e.target.value = '';
    }

    _toggleFreeze() {
      if (this.sourceMode !== 'camera' && this.sourceMode !== 'demo') return;
      this.isFrozen = !this.isFrozen;
      if (this.isFrozen) {
        this.frozenCanvas.width = this.sourceCanvas.width;
        this.frozenCanvas.height = this.sourceCanvas.height;
        this.frozenCanvas.getContext('2d').drawImage(this.sourceCanvas, 0, 0);
        this.dom.btnFreeze.textContent = '繼續即時';
        this.dom.btnFreeze.classList.add('btn-primary');
        this.dom.btnFreeze.classList.remove('btn-secondary');
        this.dom.badgeFrozen.classList.remove('hidden');
      } else {
        this.dom.btnFreeze.textContent = '凍結畫面';
        this.dom.btnFreeze.classList.remove('btn-primary');
        this.dom.btnFreeze.classList.add('btn-secondary');
        this.dom.badgeFrozen.classList.add('hidden');
      }
    }

    _updateSourceBadges(extraLabel) {
      const b = this.dom.badgeSource;
      if (this.sourceMode === 'camera') {
        b.className = 'badge badge-ok';
        b.textContent = '即時顯微鏡訊號';
      } else if (this.sourceMode === 'demo') {
        b.className = 'badge badge-info';
        b.textContent = `模擬顯微鏡 (${this.dom.demoSlideSelect.selectedOptions[0].text.replace('模擬：', '')})`;
      } else if (this.sourceMode === 'image') {
        b.className = 'badge badge-info';
        b.textContent = `靜態影像: ${extraLabel || '已載入'}`;
      } else {
        b.className = 'badge badge-muted';
        b.textContent = '未連接訊號源';
      }
      this.dom.toolHint.textContent = TOOL_HINTS[this.activeTool] || '';
    }

    _recomputeAfterSourceChange() {
      if (this.colorSwatches.length > 0) this.runColorAnalysis();
      if (this.templateBox) this.runObjectDetection();
    }

    // ------------------------------------------------------------------------
    // Tools & Tabs
    // ------------------------------------------------------------------------
    setTool(tool) {
      this.activeTool = tool;
      this.polyPoints = [];
      this.isDragging = false;
      this.dragStartImg = null;
      this.dragCurrImg = null;

      document.querySelectorAll('.tool-btn[data-tool]').forEach((b) => {
        b.classList.toggle('active', b.dataset.tool === tool);
      });
      document.querySelectorAll('[data-tool-shortcut]').forEach((b) => {
        b.classList.toggle('active', b.dataset.toolShortcut === tool);
      });

      this.dom.mainCanvas.style.cursor = tool === 'pan' ? 'grab' : 'crosshair';
      this.dom.toolHint.textContent = TOOL_HINTS[tool] || '';

      // Auto switch inspector tab for convenience
      if (['calibrate', 'line', 'rect', 'circle', 'polygon'].includes(tool)) {
        this.setTab('measure');
      } else if (tool === 'template') {
        this.setTab('count');
      } else if (tool === 'eyedropper') {
        this.setTab('color');
      }
    }

    setTab(tab) {
      document.querySelectorAll('.tab-btn[data-tab]').forEach((b) => {
        b.classList.toggle('active', b.dataset.tab === tab);
      });
      document.querySelectorAll('.tab-panel').forEach((p) => {
        p.classList.toggle('active', p.id === `panel-${tab}`);
      });
    }

    // ------------------------------------------------------------------------
    // Viewport Geometry & Coordinate Conversion
    // ------------------------------------------------------------------------
    _resizeCanvas() {
      const rect = this.dom.viewportContainer.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      this.dom.mainCanvas.width = Math.max(1, Math.floor(rect.width * dpr));
      this.dom.mainCanvas.height = Math.max(1, Math.floor(rect.height * dpr));
      this.dpr = dpr;
      this.viewW = rect.width;
      this.viewH = rect.height;
      if (this.sourceMode !== 'none') this._fitToViewport();
    }

    _fitToViewport() {
      if (!this.viewW || !this.viewH || !this.imgW || !this.imgH) return;
      const pad = 28;
      const sx = (this.viewW - pad * 2) / this.imgW;
      const sy = (this.viewH - pad * 2) / this.imgH;
      this.zoom = Math.max(0.1, Math.min(sx, sy));
      this.panX = (this.viewW - this.imgW * this.zoom) / 2;
      this.panY = (this.viewH - this.imgH * this.zoom) / 2;
      this.needsFit = false;
      this.dom.statusZoom.textContent = `縮放: ${Math.round(this.zoom * 100)}%`;
    }

    _zoomBy(factor, pivotX = this.viewW / 2, pivotY = this.viewH / 2) {
      const newZoom = Math.max(0.15, Math.min(12, this.zoom * factor));
      const imgX = (pivotX - this.panX) / this.zoom;
      const imgY = (pivotY - this.panY) / this.zoom;
      this.zoom = newZoom;
      this.panX = pivotX - imgX * this.zoom;
      this.panY = pivotY - imgY * this.zoom;
      this.dom.statusZoom.textContent = `縮放: ${Math.round(this.zoom * 100)}%`;
    }

    _screenToImage(clientX, clientY) {
      const rect = this.dom.mainCanvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return {
        sx, sy,
        x: (sx - this.panX) / this.zoom,
        y: (sy - this.panY) / this.zoom
      };
    }

    _clampImgPt(pt) {
      return {
        x: Math.max(0, Math.min(this.imgW, pt.x)),
        y: Math.max(0, Math.min(this.imgH, pt.y))
      };
    }

    // ------------------------------------------------------------------------
    // Mouse & Keyboard Interaction
    // ------------------------------------------------------------------------
    _onWheel(e) {
      if (this.sourceMode === 'none') return;
      e.preventDefault();
      const rect = this.dom.mainCanvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      this._zoomBy(factor, sx, sy);
    }

    _onMouseDown(e) {
      if (this.sourceMode === 'none') return;
      if (e.button === 2) return; // handled by contextmenu

      const pt = this._screenToImage(e.clientX, e.clientY);

      // Middle click or Pan tool -> Pan viewport
      if (e.button === 1 || this.activeTool === 'pan') {
        this.isDragging = true;
        this.panStartScreen = { x: pt.sx, y: pt.sy };
        this.panOrigin = { x: this.panX, y: this.panY };
        this.dom.mainCanvas.style.cursor = 'grabbing';
        return;
      }

      const clamped = this._clampImgPt(pt);

      // Eyedropper: pick color immediately
      if (this.activeTool === 'eyedropper') {
        if (pt.x < 0 || pt.x >= this.imgW || pt.y < 0 || pt.y >= this.imgH) return;
        const imgData = this.sourceCtx.getImageData(0, 0, this.imgW, this.imgH);
        const swatch = Vision.sampleAverageColor(imgData, pt.x, pt.y, 3);
        this._addColorSwatch(swatch);
        return;
      }

      // Manual add object in Template Count tool (Alt + Left Click)
      if (this.activeTool === 'template' && e.altKey) {
        const refW = this.templateBox ? this.templateBox.w : 34;
        const refH = this.templateBox ? this.templateBox.h : 34;
        const areaPx = Math.PI * (refW / 2) * (refH / 2);
        this.detections.push({
          id: this.detections.length + 1,
          x: clamped.x - refW / 2,
          y: clamped.y - refH / 2,
          w: refW,
          h: refH,
          cx: clamped.x,
          cy: clamped.y,
          areaPx,
          equivDiamPx: (refW + refH) / 2,
          score: 1.0,
          manual: true
        });
        this._renumberDetections();
        this._renderCountList();
        this.toast('已手動新增一個計數標記');
        return;
      }

      // Polygon click-to-add-vertex
      if (this.activeTool === 'polygon') {
        // Close if clicking near first vertex with >= 3 points
        if (this.polyPoints.length >= 3) {
          const first = this.polyPoints[0];
          const distScreen = Math.hypot(first.x - clamped.x, first.y - clamped.y) * this.zoom;
          if (distScreen < 14) {
            this._commitPolygon();
            return;
          }
        }
        this.polyPoints.push(clamped);
        return;
      }

      // Drag tools: calibrate, line, rect, circle, template, roi
      this.isDragging = true;
      this.dragStartImg = clamped;
      this.dragCurrImg = clamped;
    }

    _onMouseMove(e) {
      if (this.sourceMode === 'none') return;
      const pt = this._screenToImage(e.clientX, e.clientY);
      this.cursorScreen = { x: pt.sx, y: pt.sy };
      this.cursorImg = { x: pt.x, y: pt.y };

      // Update statusbar cursor & pixel color
      if (pt.x >= 0 && pt.x < this.imgW && pt.y >= 0 && pt.y < this.imgH) {
        const ix = Math.floor(pt.x);
        const iy = Math.floor(pt.y);
        const umPerPx = this.calibration.getUmPerPx(this.imgW);
        const phys = umPerPx ? ` (${(ix * umPerPx).toFixed(1)}, ${(iy * umPerPx).toFixed(1)} μm)` : '';
        this.dom.statusCursor.textContent = `座標: (${ix}, ${iy}) px${phys}`;

        try {
          const p = this.sourceCtx.getImageData(ix, iy, 1, 1).data;
          const hex = Vision.rgbToHex(p[0], p[1], p[2]);
          this.dom.statusSwatch.style.background = hex;
          this.dom.statusColorText.textContent = `RGB(${p[0]},${p[1]},${p[2]}) ${hex}`;
        } catch (_) {}
      }

      // Handle dragging
      if (this.isDragging) {
        if (this.panStartScreen) {
          this.panX = this.panOrigin.x + (pt.sx - this.panStartScreen.x);
          this.panY = this.panOrigin.y + (pt.sy - this.panStartScreen.y);
          return;
        }
        this.dragCurrImg = this._clampImgPt(pt);
        if (this.activeTool === 'calibrate') {
          this.calLine = { p1: this.dragStartImg, p2: this.dragCurrImg };
          const len = Math.hypot(
            this.dragCurrImg.x - this.dragStartImg.x,
            this.dragCurrImg.y - this.dragStartImg.y
          );
          this.dom.calPixels.value = len.toFixed(1);
        }
      }

      this._updateLoupe();
    }

    _onMouseUp() {
      if (!this.isDragging) return;
      if (this.panStartScreen) {
        this.isDragging = false;
        this.panStartScreen = null;
        this.panOrigin = null;
        this.dom.mainCanvas.style.cursor = this.activeTool === 'pan' ? 'grab' : 'crosshair';
        return;
      }

      const p1 = this.dragStartImg;
      const p2 = this.dragCurrImg;
      this.isDragging = false;
      this.dragStartImg = null;
      this.dragCurrImg = null;

      if (!p1 || !p2) return;

      if (this.activeTool === 'calibrate') {
        const px = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        if (px >= 5) {
          this.calLine = { p1, p2 };
          this.dom.calPixels.value = px.toFixed(1);
          this.dom.calRealLength.focus();
          this.dom.calRealLength.select();
          this.toast(`已量得校正線 ${px.toFixed(1)} px，請於右側輸入實際長度並點「套用並儲存校正」`);
        }
      } else if (this.activeTool === 'line') {
        if (this.measurements.addLine(p1, p2)) this._renderMeasurementList();
      } else if (this.activeTool === 'rect') {
        if (this.measurements.addRect(p1, p2)) this._renderMeasurementList();
      } else if (this.activeTool === 'circle') {
        if (this.measurements.addCircle(p1, p2)) this._renderMeasurementList();
      } else if (this.activeTool === 'template') {
        const box = {
          x: Math.min(p1.x, p2.x),
          y: Math.min(p1.y, p2.y),
          w: Math.abs(p2.x - p1.x),
          h: Math.abs(p2.y - p1.y)
        };
        if (box.w >= 8 && box.h >= 8) {
          this.templateBox = box;
          this.dom.btnRunCount.disabled = false;
          this._renderTemplatePreview();
          this.runObjectDetection();
        }
      } else if (this.activeTool === 'roi') {
        const box = {
          x: Math.min(p1.x, p2.x),
          y: Math.min(p1.y, p2.y),
          w: Math.abs(p2.x - p1.x),
          h: Math.abs(p2.y - p1.y)
        };
        if (box.w >= 12 && box.h >= 12) {
          this.customRoi = box;
          this.dom.colorRoiMode.value = 'custom';
          this.runColorAnalysis();
          if (this.templateBox && this.dom.chkCountUseROI.checked) this.runObjectDetection();
          this.toast(`已設定 ROI 分析區域 (${Math.round(box.w)}×${Math.round(box.h)} px)`, 'success');
        }
      }
    }

    _onDoubleClick() {
      if (this.activeTool === 'polygon' && this.polyPoints.length >= 3) {
        this._commitPolygon();
      }
    }

    _onContextMenu(e) {
      e.preventDefault();
      if (this.activeTool === 'polygon' && this.polyPoints.length > 0) {
        this.polyPoints.pop();
        return;
      }
      // Right-click removes a detected object box when in template tool or count tab
      if (this.detections.length > 0) {
        const pt = this._screenToImage(e.clientX, e.clientY);
        const idx = this.detections.findIndex(
          (d) => pt.x >= d.x && pt.x <= d.x + d.w && pt.y >= d.y && pt.y <= d.y + d.h
        );
        if (idx >= 0) {
          this.detections.splice(idx, 1);
          this._renumberDetections();
          this._renderCountList();
          this.toast('已移除選取的計數方框');
        }
      }
    }

    _onKeyDown(e) {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
      const k = e.key.toLowerCase();
      if (k === 'v') this.setTool('pan');
      else if (k === 'c') this.setTool('calibrate');
      else if (k === 'l') this.setTool('line');
      else if (k === 'r') this.setTool('rect');
      else if (k === 'o') this.setTool('circle');
      else if (k === 'p') this.setTool('polygon');
      else if (k === 't') this.setTool('template');
      else if (k === 'i') this.setTool('eyedropper');
      else if (k === 'escape') {
        this.polyPoints = [];
        this.isDragging = false;
        this.calLine = null;
      } else if (k === '=' || k === '+') this._zoomBy(1.2);
      else if (k === '-') this._zoomBy(0.8);
    }

    _commitPolygon() {
      if (this.measurements.addPolygon(this.polyPoints)) {
        this._renderMeasurementList();
      }
      this.polyPoints = [];
    }

    // ------------------------------------------------------------------------
    // Calibration & Measurement UI
    // ------------------------------------------------------------------------
    _applyCalibration() {
      const px = parseFloat(this.dom.calPixels.value);
      const real = parseFloat(this.dom.calRealLength.value);
      const unit = this.dom.calUnit.value;
      const name = this.dom.calPresetName.value;
      if (!px || px <= 0) {
        this.toast('請先點選「拉線校正」並在測微尺畫面上拖曳已知長度', 'error');
        return;
      }
      if (!real || real <= 0) {
        this.toast('請輸入大於 0 的實際物理長度', 'error');
        return;
      }
      const rec = this.calibration.calibrate(px, real, unit, name, this.imgW, this.imgH);
      if (rec) {
        this.calLine = null;
        this._renderPresets();
        this.dom.presetSelect.value = rec.id;
        this._updateCalibrationUI();
        this._renderMeasurementList();
        this._updateCountStats();
        this._updateColorResultUI();
        this._renderTemplatePreview();
        this.toast(`比例尺校正成功！(${this.calibration.getRatioLabel(this.imgW)})`, 'success');
      }
    }

    _renderPresets() {
      const sel = this.dom.presetSelect;
      sel.innerHTML = '<option value="">— 未套用校正 (像素模式) —</option>';
      for (const p of this.calibration.presets) {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.name;
        sel.appendChild(opt);
      }
      if (this.calibration.active) {
        sel.value = this.calibration.active.id;
      }
    }

    _updateCalibrationUI() {
      const ratio = this.calibration.getRatioLabel(this.imgW);
      this.dom.calRatioText.textContent = ratio;
      if (this.calibration.isCalibrated()) {
        this.dom.badgeCalibration.className = 'badge badge-ok';
        this.dom.badgeCalibration.textContent = `已校正: ${this.calibration.active.name} (${ratio})`;
      } else {
        this.dom.badgeCalibration.className = 'badge badge-warn';
        this.dom.badgeCalibration.textContent = '未校正比例尺';
      }
    }

    _renderMeasurementList() {
      const list = this.dom.measurementList;
      const items = this.measurements.items;
      if (!items.length) {
        list.innerHTML = '<div class="list-empty">尚無量測紀錄，請選擇左側量測工具在畫面上拖曳繪製。</div>';
        this.dom.measureStats.classList.add('hidden');
        return;
      }

      const stats = this.measurements.getStats(this.imgW);
      this.dom.measureStats.classList.remove('hidden');
      this.dom.statMCount.textContent = stats.count;
      this.dom.statMMean.textContent = stats.meanText;
      this.dom.statMMinMax.textContent = stats.minMaxText;

      list.innerHTML = '';
      for (const item of [...items].reverse()) {
        const desc = this.measurements.describeItem(item, this.imgW);
        const row = document.createElement('div');
        row.className = 'list-item';
        row.innerHTML = `
          <div class="list-item-main">
            <span class="list-item-title">${desc.title} — ${desc.primary}</span>
            <span class="list-item-sub">${desc.detail}</span>
          </div>
          <button class="list-del-btn" title="刪除">✕</button>
        `;
        row.querySelector('.list-del-btn').addEventListener('click', () => {
          this.measurements.remove(item.id);
          this._renderMeasurementList();
        });
        list.appendChild(row);
      }
    }

    // ------------------------------------------------------------------------
    // Similar Object Counting
    // ------------------------------------------------------------------------
    _renderTemplatePreview() {
      const c = this.dom.templateCanvas;
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, c.width, c.height);

      if (!this.templateBox) {
        this.dom.templatePlaceholder.classList.remove('hidden');
        this.dom.templateDims.textContent = '—';
        this.dom.templateRealSize.textContent = '—';
        return;
      }

      this.dom.templatePlaceholder.classList.add('hidden');
      const { x, y, w, h } = this.templateBox;
      const scale = Math.min(c.width / w, c.height / h);
      const dw = w * scale;
      const dh = h * scale;
      ctx.drawImage(this.sourceCanvas, x, y, w, h, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);

      this.dom.templateDims.textContent = `${Math.round(w)} × ${Math.round(h)} px`;
      this.dom.templateRealSize.textContent = this.calibration.isCalibrated()
        ? `${this.calibration.formatLength(w, this.imgW)} × ${this.calibration.formatLength(h, this.imgW)}`
        : '未校正';
    }

    runObjectDetection() {
      if (!this.templateBox || this.sourceMode === 'none') return;
      const options = {
        method: this.dom.countMethod.value,
        similarity: Number(this.dom.countSimilarity.value),
        sizeTol: Number(this.dom.countSizeTol.value),
        minDistPct: Number(this.dom.countMinDist.value),
        roi: this.dom.chkCountUseROI.checked ? this.customRoi : null
      };

      const t0 = performance.now();
      this.detections = Vision.detectSimilarObjects(this.sourceCanvas, this.templateBox, options);
      const elapsed = Math.round(performance.now() - t0);

      this._renderCountList();
      this.toast(`偵測完成：共找到 ${this.detections.length} 個相似物體 (${elapsed} ms)`, 'success');
    }

    _renumberDetections() {
      this.detections.forEach((d, i) => { d.id = i + 1; });
    }

    _updateCountStats() {
      const n = this.detections.length;
      this.dom.countTotalValue.textContent = n;
      if (n === 0) {
        this.dom.countAvgDiam.textContent = '—';
        this.dom.countDensity.textContent = '—';
        return;
      }
      const avgDiamPx = this.detections.reduce((s, d) => s + d.equivDiamPx, 0) / n;
      this.dom.countAvgDiam.textContent = this.calibration.formatLength(avgDiamPx, this.imgW);

      const useRoi = this.dom.chkCountUseROI.checked && this.customRoi;
      const fovAreaPx = useRoi ? this.customRoi.w * this.customRoi.h : this.imgW * this.imgH;
      this.dom.countDensity.textContent = this.calibration.formatDensity(n, fovAreaPx, this.imgW);
    }

    _renderCountList() {
      this._updateCountStats();
      const list = this.dom.countList;
      if (!this.detections.length) {
        list.innerHTML = '<div class="list-empty">尚未偵測到相似物體，可調降「相似度門檻」後重新偵測。</div>';
        return;
      }
      list.innerHTML = '';
      for (const item of this.detections) {
        const row = document.createElement('div');
        row.className = 'list-item';
        const diamStr = this.calibration.formatLength(item.equivDiamPx, this.imgW);
        const areaStr = this.calibration.formatArea(item.areaPx, this.imgW);
        const tag = item.manual ? '手動' : `${Math.round(item.score * 100)}%`;
        row.innerHTML = `
          <div class="list-item-main">
            <span class="list-item-title">#${item.id} 相似物體 (${tag})</span>
            <span class="list-item-sub">等效直徑: ${diamStr} ｜ 面積: ${areaStr}</span>
          </div>
          <button class="list-del-btn" title="移除此計數">✕</button>
        `;
        row.querySelector('.list-del-btn').addEventListener('click', () => {
          this.detections = this.detections.filter((d) => d.id !== item.id);
          this._renumberDetections();
          this._renderCountList();
        });
        list.appendChild(row);
      }
    }

    _exportCountCSV() {
      if (!this.detections.length) return this.toast('尚無計數結果可匯出', 'error');
      const umPerPx = this.calibration.getUmPerPx(this.imgW);
      const headers = ['編號', '中心X(px)', '中心Y(px)', '寬(px)', '高(px)', '等效直徑', '面積', '相似度', '來源'];
      const rows = [headers.join(',')];
      for (const d of this.detections) {
        rows.push([
          d.id,
          d.cx.toFixed(1),
          d.cy.toFixed(1),
          d.w.toFixed(1),
          d.h.toFixed(1),
          `"${this.calibration.formatLength(d.equivDiamPx, this.imgW)}"`,
          `"${this.calibration.formatArea(d.areaPx, this.imgW)}"`,
          `${Math.round(d.score * 100)}%`,
          d.manual ? '手動補點' : '自動偵測'
        ].join(','));
      }
      if (umPerPx) {
        rows.push(`# 比例尺,${umPerPx.toFixed(6)} um/px`);
      }
      const csv = '\uFEFF' + rows.join('\n');
      this._downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `microscope_count_${this._ts()}.csv`);
    }

    // ------------------------------------------------------------------------
    // Selected Color Area Percentage Analysis
    // ------------------------------------------------------------------------
    _addColorSwatch(swatch) {
      if (!this.dom.chkMultiColor.checked) {
        this.colorSwatches = [swatch];
      } else {
        // Avoid exact duplicate hex
        if (!this.colorSwatches.some((s) => s.hex === swatch.hex)) {
          this.colorSwatches.push(swatch);
        }
      }
      this._renderColorSwatches();
      this.runColorAnalysis();
      this.toast(`已取樣顏色 ${swatch.hex} (面積佔比 ${this.colorResult.percentage.toFixed(2)}%)`);
    }

    _renderColorSwatches() {
      const container = this.dom.colorSwatches;
      if (!this.colorSwatches.length) {
        container.innerHTML = '<div class="swatch-empty">尚未挑選顏色，請點「吸管取色」點擊顯微畫面</div>';
        return;
      }
      container.innerHTML = '';
      for (const sw of this.colorSwatches) {
        const chip = document.createElement('span');
        chip.className = 'swatch-chip';
        chip.innerHTML = `
          <span class="swatch-dot" style="background:${sw.hex}"></span>
          <span>${sw.hex}</span>
          <button title="移除">✕</button>
        `;
        chip.querySelector('button').addEventListener('click', () => {
          this.colorSwatches = this.colorSwatches.filter((s) => s.id !== sw.id);
          this._renderColorSwatches();
          this.runColorAnalysis();
        });
        container.appendChild(chip);
      }
    }

    runColorAnalysis() {
      if (this.sourceMode === 'none' || !this.colorSwatches.length) {
        this.colorResult = { matchedPixels: 0, totalPixels: this.imgW * this.imgH, percentage: 0 };
        this._updateColorResultUI();
        return;
      }
      const imgData = this.sourceCtx.getImageData(0, 0, this.imgW, this.imgH);
      const opts = {
        mode: this.dom.colorSpaceMode.value,
        tolHue: Number(this.dom.tolHue.value),
        tolSat: Number(this.dom.tolSat.value),
        tolVal: Number(this.dom.tolVal.value),
        tolDeltaE: Number(this.dom.tolDeltaE.value),
        roiMode: this.dom.colorRoiMode.value,
        customRoi: this.customRoi,
        maskStyle: this.dom.maskOverlayStyle.value
      };
      this.colorResult = Vision.analyzeColorArea(imgData, this.colorSwatches, opts, this.colorMaskCanvas);
      this._updateColorResultUI();
    }

    _updateColorResultUI() {
      const { matchedPixels, totalPixels, percentage } = this.colorResult;
      this.dom.colorPercentValue.textContent = percentage.toFixed(2);
      this.dom.colorPercentBar.style.width = `${Math.min(100, percentage).toFixed(2)}%`;
      this.dom.colorPixelCount.textContent = `${matchedPixels.toLocaleString()} / ${totalPixels.toLocaleString()} px`;
      this.dom.colorPhysicalArea.textContent = this.calibration.isCalibrated()
        ? this.calibration.formatArea(matchedPixels, this.imgW)
        : '請先校正比例尺';
    }

    _logColorSnapshot() {
      if (!this.colorSwatches.length) return this.toast('請先取樣顏色再紀錄數據', 'error');
      const rec = {
        time: new Date().toLocaleTimeString('zh-TW', { hour12: false }),
        colors: this.colorSwatches.map((s) => s.hex).join('+'),
        pct: this.colorResult.percentage,
        matchedPx: this.colorResult.matchedPixels,
        totalPx: this.colorResult.totalPixels,
        areaText: this.calibration.isCalibrated()
          ? this.calibration.formatArea(this.colorResult.matchedPixels, this.imgW)
          : `${this.colorResult.matchedPixels} px²`
      };
      this.colorHistory.unshift(rec);
      this._renderColorHistory();
      this.toast(`已紀錄色域面積比例：${rec.pct.toFixed(2)}%`, 'success');
    }

    _renderColorHistory() {
      const list = this.dom.colorHistoryList;
      if (!this.colorHistory.length) {
        list.innerHTML = '<div class="list-empty">點選「紀錄數據」可追蹤不同樣本或時間點的色域比例變化。</div>';
        return;
      }
      list.innerHTML = '';
      this.colorHistory.forEach((rec, i) => {
        const row = document.createElement('div');
        row.className = 'list-item';
        row.innerHTML = `
          <div class="list-item-main">
            <span class="list-item-title">${rec.time} — ${rec.pct.toFixed(2)}%</span>
            <span class="list-item-sub">${rec.colors} ｜ 面積: ${rec.areaText}</span>
          </div>
          <button class="list-del-btn" title="刪除">✕</button>
        `;
        row.querySelector('.list-del-btn').addEventListener('click', () => {
          this.colorHistory.splice(i, 1);
          this._renderColorHistory();
        });
        list.appendChild(row);
      });
    }

    _exportColorHistoryCSV() {
      if (!this.colorHistory.length) return this.toast('尚無色域紀錄可匯出', 'error');
      const headers = ['時間', '取樣色碼', '面積比例(%)', '符合像素', '總分析像素', '實際面積'];
      const rows = [headers.join(',')];
      for (const r of this.colorHistory) {
        rows.push([r.time, `"${r.colors}"`, r.pct.toFixed(4), r.matchedPx, r.totalPx, `"${r.areaText}"`].join(','));
      }
      const csv = '\uFEFF' + rows.join('\n');
      this._downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `microscope_color_area_${this._ts()}.csv`);
    }

    // ------------------------------------------------------------------------
    // Time-Lapse Management
    // ------------------------------------------------------------------------
    _readTimelapseConfig() {
      const intervalSec = Math.max(0.2, parseFloat(this.dom.tlInterval.value) || 1) * Number(this.dom.tlIntervalUnit.value);
      const durationSec = Math.max(1, parseFloat(this.dom.tlDuration.value) || 30) * Number(this.dom.tlDurationUnit.value);
      const maxFrames = Math.max(2, parseInt(this.dom.tlMaxFrames.value, 10) || 60);
      const fps = Number(this.dom.tlFps.value) || 15;
      const stopMode = this.dom.tlStopMode.value;
      return { intervalSec, durationSec, maxFrames, fps, stopMode };
    }

    _updateTimelapseEstimate() {
      this.timelapse.configure(this._readTimelapseConfig());
      const est = this.timelapse.getEstimate();
      this.dom.tlEstFrames.textContent = est.estFrames ? `${est.estFrames} 張` : '無上限';
      this.dom.tlEstVideo.textContent = est.videoSec != null ? `${est.videoSec.toFixed(1)} 秒` : '視停止時間';
      this.dom.tlSpeedup.textContent = `${est.speedup >= 10 ? Math.round(est.speedup) : est.speedup.toFixed(1)}×`;
    }

    _startTimelapse() {
      if (this.sourceMode === 'none') {
        this.toast('請先連接顯微鏡或啟動模擬樣本再開始縮時攝影', 'error');
        return;
      }
      this.timelapse.configure(this._readTimelapseConfig());
      this.timelapse.start(true);
      this.dom.btnTlPause.textContent = '暫停';
      this.toast('縮時攝影已開始！', 'success');
    }

    _captureTimelapseFrame(meta) {
      const c = document.createElement('canvas');
      c.width = this.imgW;
      c.height = this.imgH;
      const ctx = c.getContext('2d');
      ctx.drawImage(this.sourceCanvas, 0, 0);

      if (this.dom.tlBurnOverlays.checked) {
        this._drawAnalysisOverlays(ctx, 1);
      }
      if (this.dom.tlBurnScaleBar.checked && this.calibration.isCalibrated()) {
        this.calibration.drawScaleBar(ctx, this.imgW, this.imgH, 1);
      }
      if (this.dom.tlBurnTimestamp.checked) {
        const fontSize = Math.max(14, Math.round(this.imgW * 0.017));
        ctx.save();
        ctx.font = `700 ${fontSize}px Consolas, monospace`;
        const label = `#${String(meta.frameIndex).padStart(3, '0')}  ${meta.timestampStr}`;
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(7, 11, 18, 0.72)';
        ctx.beginPath();
        ctx.roundRect(16, 16, tw + 20, fontSize + 14, 6);
        ctx.fill();
        ctx.fillStyle = '#f8fafc';
        ctx.textBaseline = 'top';
        ctx.fillText(label, 26, 23);
        ctx.restore();
      }
      return c;
    }

    _updateTimelapseUI(prog, frames) {
      const d = this.dom;
      const isRunning = prog.state === 'running';
      const isPaused = prog.state === 'paused';
      const isActive = isRunning || isPaused;

      d.btnTlStart.classList.toggle('hidden', isActive);
      d.btnTlPause.classList.toggle('hidden', !isActive);
      d.btnTlStop.classList.toggle('hidden', !isActive);
      d.tlProgressBox.classList.toggle('hidden', !isActive);
      d.badgeTimelapse.classList.toggle('hidden', !isActive);

      if (isRunning) {
        d.tlStatusTag.className = 'badge badge-danger';
        d.tlStatusTag.textContent = '● 拍攝中';
      } else if (isPaused) {
        d.tlStatusTag.className = 'badge badge-warn';
        d.tlStatusTag.textContent = '已暫停';
      } else {
        d.tlStatusTag.className = 'badge badge-muted';
        d.tlStatusTag.textContent = '待機中';
      }

      d.tlProgressText.textContent = prog.targetLabel;
      d.tlCountdownText.textContent = isRunning ? `下次拍攝: ${prog.remainingToNextSec.toFixed(1)}s` : '已暫停';
      d.tlProgressBar.style.width = `${prog.pct.toFixed(1)}%`;

      d.tlCountBadge.textContent = frames.length;
      d.btnTlPreview.disabled = frames.length === 0;
      d.btnTlExportVideo.disabled = frames.length < 2;

      // Update filmstrip only when count changed
      if (d.tlFilmstrip.dataset.count !== String(frames.length)) {
        d.tlFilmstrip.dataset.count = String(frames.length);
        if (frames.length === 0) {
          d.tlFilmstrip.innerHTML = '<div class="list-empty">尚未擷取縮時影格。</div>';
        } else {
          // Render last 36 thumbnails for smooth DOM performance
          const startIdx = Math.max(0, frames.length - 36);
          d.tlFilmstrip.innerHTML = '';
          for (let i = startIdx; i < frames.length; i++) {
            const thumb = document.createElement('div');
            thumb.className = 'film-thumb';
            thumb.title = `影格 #${i + 1} (${frames[i].timestampStr})`;
            thumb.innerHTML = `<img src="${frames[i].dataUrl}" alt="Frame ${i + 1}"><span>#${i + 1}</span>`;
            thumb.addEventListener('click', () => this._openTimelapsePlayer(i));
            d.tlFilmstrip.appendChild(thumb);
          }
          d.tlFilmstrip.scrollTop = d.tlFilmstrip.scrollHeight;
        }
      }
    }

    _openTimelapsePlayer(startIndex = 0) {
      if (!this.timelapse.frames.length) return;
      this._playerIndex = Math.max(0, Math.min(this.timelapse.frames.length - 1, startIndex));
      this.dom.tlPlayerFps.value = this.dom.tlFps.value;
      this.dom.tlPlayerScrubber.max = this.timelapse.frames.length - 1;
      this.dom.tlPlayerModal.classList.remove('hidden');
      this._renderPlayerFrame();
      this._playerPlaying = true;
      this.dom.btnPlayerPlayPause.textContent = '⏸ 暫停';
      this._startPlayerTimer();
    }

    _closeTimelapsePlayer() {
      this._stopPlayerTimer();
      this._playerPlaying = false;
      this.dom.tlPlayerModal.classList.add('hidden');
    }

    _togglePlayerPlay() {
      if (this._playerPlaying) {
        this._stopPlayerTimer();
        this._playerPlaying = false;
        this.dom.btnPlayerPlayPause.textContent = '▶ 播放';
      } else {
        this._playerPlaying = true;
        this.dom.btnPlayerPlayPause.textContent = '⏸ 暫停';
        this._startPlayerTimer();
      }
    }

    _startPlayerTimer() {
      this._stopPlayerTimer();
      const fps = Math.max(1, Math.min(60, Number(this.dom.tlPlayerFps.value) || 15));
      this._playerTimer = setInterval(() => {
        if (!this.timelapse.frames.length) return;
        this._playerIndex = (this._playerIndex + 1) % this.timelapse.frames.length;
        this._renderPlayerFrame();
      }, 1000 / fps);
    }

    _stopPlayerTimer() {
      clearInterval(this._playerTimer);
      this._playerTimer = null;
    }

    _renderPlayerFrame() {
      const f = this.timelapse.frames[this._playerIndex];
      if (!f) return;
      this.dom.tlPlayerImg.src = f.dataUrl;
      this.dom.tlPlayerScrubber.value = this._playerIndex;
      this.dom.tlPlayerFrameLabel.textContent = `${this._playerIndex + 1} / ${this.timelapse.frames.length}`;
    }

    async _exportTimelapseVideo(fpsOverride) {
      const statusEl = this.dom.tlExportStatus;
      try {
        statusEl.classList.remove('hidden');
        statusEl.textContent = '正在編碼縮時影片，請稍候...';
        this.dom.btnTlExportVideo.disabled = true;
        this.dom.btnPlayerExportVideo.disabled = true;

        const fps = fpsOverride || Number(this.dom.tlFps.value) || 15;
        const blob = await this.timelapse.exportVideo(fps, (cur, total) => {
          statusEl.textContent = `正在編碼縮時影片：${cur} / ${total} 影格...`;
        });

        this._downloadBlob(blob, `microscope_timelapse_${fps}fps_${this._ts()}.webm`);
        statusEl.textContent = `匯出完成！(${(blob.size / 1024 / 1024).toFixed(2)} MB)`;
        this.toast('縮時影片 (.webm) 匯出成功！', 'success');
      } catch (err) {
        statusEl.textContent = `匯出失敗：${err.message}`;
        this.toast(err.message, 'error');
      } finally {
        this.dom.btnTlExportVideo.disabled = this.timelapse.frames.length < 2;
        this.dom.btnPlayerExportVideo.disabled = false;
      }
    }

    // ------------------------------------------------------------------------
    // Snapshot Export
    // ------------------------------------------------------------------------
    _takeSnapshot() {
      if (this.sourceMode === 'none') {
        this.toast('目前無顯微影像可存檔', 'error');
        return;
      }
      const out = document.createElement('canvas');
      out.width = this.imgW;
      out.height = this.imgH;
      const ctx = out.getContext('2d');
      ctx.drawImage(this.sourceCanvas, 0, 0);

      if (this.opt.snapshotOverlays) {
        this._drawAnalysisOverlays(ctx, 1);
        if (this.opt.showScaleBar && this.calibration.isCalibrated()) {
          this.calibration.drawScaleBar(ctx, this.imgW, this.imgH, 1);
        }
      }

      out.toBlob((blob) => {
        if (blob) {
          this._downloadBlob(blob, `microscope_snapshot_${this._ts()}.png`);
          this.toast('顯微影像已拍照存檔 (.png)', 'success');
        }
      }, 'image/png');
    }

    // ------------------------------------------------------------------------
    // Main Render Loop
    // ------------------------------------------------------------------------
    _startLoop() {
      const tick = (now) => {
        const dt = Math.min(0.1, (now - this._lastFrameTime) / 1000);
        this._lastFrameTime = now;

        if (this.sourceMode !== 'none') {
          this._syncSourceBuffer(dt);

          // Live Color Area Ratio auto-refresh (throttled ~5Hz for smooth performance)
          if (
            this.colorSwatches.length > 0 &&
            this.dom.chkColorLive.checked &&
            !this.isFrozen &&
            this.sourceMode !== 'image' &&
            now - this._lastColorCalcAt > 200
          ) {
            this._lastColorCalcAt = now;
            this.runColorAnalysis();
          }

          this._renderViewport();
        }

        // FPS counter
        this._fpsFrames++;
        if (now - this._fpsLastReport >= 700) {
          const fps = Math.round((this._fpsFrames * 1000) / (now - this._fpsLastReport));
          this.dom.statusFps.textContent = `FPS: ${this.sourceMode === 'none' ? '—' : fps}`;
          this._fpsFrames = 0;
          this._fpsLastReport = now;
        }

        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }

    /**
     * Draw current raw source (camera / simulator / image / frozen) into sourceCanvas
     * applying optical flip, rotation, and brightness/contrast/saturation.
     */
    _syncSourceBuffer(dt) {
      let rawSource = null;
      let rawW = 0, rawH = 0;

      if (this.isFrozen) {
        rawSource = this.frozenCanvas;
        rawW = this.frozenCanvas.width;
        rawH = this.frozenCanvas.height;
      } else if (this.sourceMode === 'camera') {
        const v = this.dom.videoEl;
        if (v.readyState >= 2 && v.videoWidth > 0) {
          rawSource = v;
          rawW = v.videoWidth;
          rawH = v.videoHeight;
        }
      } else if (this.sourceMode === 'demo') {
        rawSource = this.simulator.renderFrame(dt);
        rawW = rawSource.width;
        rawH = rawSource.height;
      } else if (this.sourceMode === 'image' && this.loadedImage) {
        rawSource = this.loadedImage;
        rawW = this.loadedImage.naturalWidth;
        rawH = this.loadedImage.naturalHeight;
      }

      if (!rawSource || !rawW || !rawH) return;

      const rotated90 = this.opt.rotation === 90 || this.opt.rotation === 270;
      const targetW = rotated90 ? rawH : rawW;
      const targetH = rotated90 ? rawW : rawH;

      if (this.sourceCanvas.width !== targetW || this.sourceCanvas.height !== targetH) {
        this.sourceCanvas.width = targetW;
        this.sourceCanvas.height = targetH;
        this.imgW = targetW;
        this.imgH = targetH;
        this.dom.statusDims.textContent = `解析度: ${targetW} × ${targetH}`;
        this._updateCalibrationUI();
        this.needsFit = true;
      }

      const ctx = this.sourceCtx;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, targetW, targetH);

      if (this.isFrozen) {
        // Frozen buffer already had transforms applied when captured
        ctx.drawImage(rawSource, 0, 0);
      } else {
        const hasFilter =
          this.opt.brightness !== 100 ||
          this.opt.contrast !== 100 ||
          this.opt.saturation !== 100;
        ctx.filter = hasFilter
          ? `brightness(${this.opt.brightness}%) contrast(${this.opt.contrast}%) saturate(${this.opt.saturation}%)`
          : 'none';

        ctx.translate(targetW / 2, targetH / 2);
        if (this.opt.rotation) ctx.rotate((this.opt.rotation * Math.PI) / 180);
        ctx.scale(this.opt.flipX ? -1 : 1, this.opt.flipY ? -1 : 1);
        ctx.drawImage(rawSource, -rawW / 2, -rawH / 2, rawW, rawH);
      }
      ctx.restore();

      if (this.needsFit) this._fitToViewport();
    }

    _renderViewport() {
      const ctx = this.mainCtx;
      const dpr = this.dpr || 1;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, this.viewW, this.viewH);

      // Apply Pan & Zoom to draw in image coordinate space
      ctx.translate(this.panX, this.panY);
      ctx.scale(this.zoom, this.zoom);

      // Subtle frame shadow / border
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 1 / this.zoom;
      ctx.drawImage(this.sourceCanvas, 0, 0);
      ctx.strokeRect(0, 0, this.imgW, this.imgH);

      // Overlays
      this._drawAnalysisOverlays(ctx, this.zoom);

      // Scale bar
      if (this.opt.showScaleBar && this.calibration.isCalibrated()) {
        this.calibration.drawScaleBar(ctx, this.imgW, this.imgH, this.zoom);
      }

      ctx.restore();
    }

    _drawAnalysisOverlays(ctx, zoom) {
      const invZ = 1 / Math.sqrt(zoom);

      // 1. Color Area Mask Overlay
      if (this.colorSwatches.length > 0 && this.dom.chkColorShowMask.checked && this.colorMaskCanvas.width === this.imgW) {
        const opacity = Number(this.dom.maskOpacity.value) / 100;
        if (opacity > 0) {
          ctx.save();
          ctx.globalAlpha = opacity;
          ctx.drawImage(this.colorMaskCanvas, 0, 0);
          ctx.restore();
        }
      }

      // 2. ROI boundary indicator
      const roiMode = this.dom.colorRoiMode.value;
      if (roiMode === 'circle') {
        ctx.save();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
        ctx.lineWidth = 2 * invZ;
        ctx.setLineDash([8 * invZ, 6 * invZ]);
        ctx.beginPath();
        ctx.arc(this.imgW / 2, this.imgH / 2, Math.min(this.imgW, this.imgH) * 0.48, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (this.customRoi && (roiMode === 'custom' || this.dom.chkCountUseROI.checked)) {
        const r = this.customRoi;
        ctx.save();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2 * invZ;
        ctx.setLineDash([8 * invZ, 5 * invZ]);
        ctx.strokeRect(r.x, r.y, r.w, r.h);
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.9)';
        ctx.font = `700 ${Math.round(12 * invZ)}px Consolas, sans-serif`;
        ctx.fillText('ROI 分析區域', r.x + 6 * invZ, r.y - 6 * invZ);
        ctx.restore();
      }

      // 3. Optional Crosshair & Reticle Grid
      if (this.opt.showGrid) {
        ctx.save();
        ctx.strokeStyle = 'rgba(103, 232, 249, 0.25)';
        ctx.lineWidth = 1 / zoom;
        const step = 80;
        for (let x = step; x < this.imgW; x += step) {
          ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, this.imgH); ctx.stroke();
        }
        for (let y = step; y < this.imgH; y += step) {
          ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.imgW, y); ctx.stroke();
        }
        // Center crosshair
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.65)';
        ctx.lineWidth = 1.4 / zoom;
        ctx.beginPath();
        ctx.moveTo(this.imgW / 2, 0); ctx.lineTo(this.imgW / 2, this.imgH);
        ctx.moveTo(0, this.imgH / 2); ctx.lineTo(this.imgW, this.imgH / 2);
        ctx.stroke();
        ctx.restore();
      }

      // 4. Similar Object Detection Boxes & Template Box
      if (this.templateBox) {
        const tb = this.templateBox;
        ctx.save();
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2.2 * invZ;
        ctx.setLineDash([6 * invZ, 4 * invZ]);
        ctx.strokeRect(tb.x, tb.y, tb.w, tb.h);
        ctx.restore();
      }

      if (this.detections.length > 0 && this.dom.chkShowCountBoxes.checked) {
        ctx.save();
        const fontSize = Math.max(10, Math.round(11.5 * invZ));
        ctx.font = `700 ${fontSize}px Consolas, sans-serif`;
        for (const d of this.detections) {
          ctx.strokeStyle = d.manual ? '#facc15' : '#10b981';
          ctx.lineWidth = 2 * invZ;
          ctx.strokeRect(d.x, d.y, d.w, d.h);

          // Numbered badge
          const label = `#${d.id}`;
          const tw = ctx.measureText(label).width + 6 * invZ;
          const th = fontSize + 4 * invZ;
          const by = Math.max(0, d.y - th);
          ctx.fillStyle = d.manual ? 'rgba(161, 98, 7, 0.92)' : 'rgba(5, 150, 105, 0.92)';
          ctx.fillRect(d.x, by, tw, th);
          ctx.fillStyle = '#ffffff';
          ctx.textBaseline = 'top';
          ctx.fillText(label, d.x + 3 * invZ, by + 2 * invZ);
        }
        ctx.restore();
      }

      // 5. Draft shapes (Line / Rect / Circle / Polygon / Template / ROI)
      let draftMeasure = null;
      if (this.isDragging && this.dragStartImg && this.dragCurrImg) {
        const a = this.dragStartImg, b = this.dragCurrImg;
        if (this.activeTool === 'line') {
          draftMeasure = { type: 'line', p1: a, p2: b };
        } else if (this.activeTool === 'rect') {
          draftMeasure = {
            type: 'rect',
            x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
            w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y)
          };
        } else if (this.activeTool === 'circle') {
          draftMeasure = { type: 'circle', cx: a.x, cy: a.y, r: Math.hypot(b.x - a.x, b.y - a.y) };
        } else if (this.activeTool === 'template' || this.activeTool === 'roi') {
          ctx.save();
          ctx.strokeStyle = this.activeTool === 'template' ? '#f59e0b' : '#38bdf8';
          ctx.fillStyle = this.activeTool === 'template' ? 'rgba(245, 158, 11, 0.16)' : 'rgba(56, 189, 248, 0.14)';
          ctx.lineWidth = 2 * invZ;
          ctx.setLineDash([6 * invZ, 4 * invZ]);
          const rx = Math.min(a.x, b.x), ry = Math.min(a.y, b.y);
          const rw = Math.abs(b.x - a.x), rh = Math.abs(b.y - a.y);
          ctx.fillRect(rx, ry, rw, rh);
          ctx.strokeRect(rx, ry, rw, rh);
          ctx.restore();
        }
      } else if (this.activeTool === 'polygon' && this.polyPoints.length > 0) {
        const pts = [...this.polyPoints];
        if (this.cursorImg) pts.push(this._clampImgPt(this.cursorImg));
        draftMeasure = { type: 'polygon', points: pts };
      }

      // 6. Measurements & Calibration Reference Line
      this.measurements.render(ctx, this.imgW, zoom, draftMeasure, this.calLine);
    }

    _updateLoupe() {
      const loupe = this.dom.loupeCanvas;
      const showTools = ['calibrate', 'line', 'rect', 'circle', 'polygon', 'eyedropper', 'template'];
      if (
        !this.opt.showLoupe ||
        this.sourceMode === 'none' ||
        !this.cursorImg ||
        !showTools.includes(this.activeTool) ||
        this.cursorImg.x < 0 || this.cursorImg.x > this.imgW ||
        this.cursorImg.y < 0 || this.cursorImg.y > this.imgH
      ) {
        loupe.classList.add('hidden');
        return;
      }

      loupe.classList.remove('hidden');
      const size = loupe.width;
      const offset = 24;
      let lx = this.cursorScreen.x + offset;
      let ly = this.cursorScreen.y - size - offset;
      if (lx + size > this.viewW - 8) lx = this.cursorScreen.x - size - offset;
      if (ly < 8) ly = this.cursorScreen.y + offset;
      loupe.style.left = `${lx}px`;
      loupe.style.top = `${ly}px`;

      const ctx = this.loupeCtx;
      const zoomFactor = 4;
      const sampleSpan = size / zoomFactor;
      const sx = this.cursorImg.x - sampleSpan / 2;
      const sy = this.cursorImg.y - sampleSpan / 2;

      ctx.save();
      ctx.clearRect(0, 0, size, size);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this.sourceCanvas, sx, sy, sampleSpan, sampleSpan, 0, 0, size, size);

      // Precision crosshair
      const mid = size / 2;
      ctx.strokeStyle = 'rgba(6, 182, 212, 0.9)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(mid, 0); ctx.lineTo(mid, mid - 6);
      ctx.moveTo(mid, mid + 6); ctx.lineTo(mid, size);
      ctx.moveTo(0, mid); ctx.lineTo(mid - 6, mid);
      ctx.moveTo(mid + 6, mid); ctx.lineTo(size, mid);
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.strokeRect(mid - 3, mid - 3, 6, 6);
      ctx.restore();
    }

    // ------------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------------
    _ts() {
      const d = new Date();
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    }

    _downloadBlob(blob, filename) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }

    toast(msg, type = 'info') {
      const el = document.createElement('div');
      el.className = `toast ${type}`;
      el.textContent = msg;
      this.dom.toastContainer.appendChild(el);
      setTimeout(() => {
        el.style.opacity = '0';
        el.style.transition = 'opacity 0.25s';
        setTimeout(() => el.remove(), 260);
      }, 3200);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    window.microAppInstance = new MicroScopeApp();
  });
})(window.MicroApp);
