import {
  DEFAULT_ANIMATION_CODE,
  DEFAULT_ANIMATION_3D_CODE,
  DEFAULT_ANIMATION_HTML_CODE,
  compileAnimation,
  compileAnimation3D,
  executeFrame,
  createThreeSession,
  executeFrame3D,
  applyThreeBackground,
  disposeThreeScene,
  loadHtmlFrame,
  executeFrameHtml,
} from './sandbox.js';
import {
  isWebCodecsSupported,
  renderDeterministicVideo,
  renderDeterministicPNGSequence,
  renderSinglePNG,
  renderSingleJPG,
  triggerVideoDownload,
} from './renderer.js';

const ASPECT_RATIOS = {
  '16:9': { w: 16, h: 9, preview: [1280, 720], '1080p': [1920, 1080], '4k': [3840, 2160] },
  '9:16': { w: 9, h: 16, preview: [720, 1280], '1080p': [1080, 1920], '4k': [2160, 3840] },
  '1:1': { w: 1, h: 1, preview: [900, 900], '1080p': [1080, 1080], '4k': [2160, 2160] },
  '4:5': { w: 4, h: 5, preview: [864, 1080], '1080p': [1080, 1350], '4k': [2160, 2700] },
};

const els = {
  webcodecsStatus: document.getElementById('webcodecs-status'),
  contractHint: document.getElementById('contract-hint'),
  modeButtons: Array.from(document.querySelectorAll('.mode-btn')),
  codeEditor: document.getElementById('code-editor'),
  copyToast: document.getElementById('copy-toast'),
  btnCopyPrompt: document.getElementById('btn-copy-prompt'),
  btnRunPreview: document.getElementById('btn-run-preview'),
  btnResetCode: document.getElementById('btn-reset-code'),
  errorBox: document.getElementById('error-box'),
  errorMessage: document.getElementById('error-message'),

  previewResolutionLabel: document.getElementById('preview-resolution-label'),
  aspectButtons: Array.from(document.querySelectorAll('.aspect-btn')),
  stageContainer: document.querySelector('.stage-container'),
  canvasFrame: document.getElementById('canvas-frame'),
  previewCanvas: document.getElementById('preview-canvas'),
  previewCanvas3d: document.getElementById('preview-canvas-3d'),
  previewIframe: document.getElementById('preview-iframe'),

  btnPlayPause: document.getElementById('btn-play-pause'),
  btnRestart: document.getElementById('btn-restart'),
  timelineSlider: document.getElementById('timeline-slider'),
  timeReadout: document.getElementById('time-readout'),

  settingResolution: document.getElementById('setting-resolution'),
  computedDimensions: document.getElementById('computed-dimensions'),
  settingFps: document.getElementById('setting-fps'),
  settingDuration: document.getElementById('setting-duration'),
  settingBitrate: document.getElementById('setting-bitrate'),
  settingSpeed: document.getElementById('setting-speed'),
  settingBackground: document.getElementById('setting-background'),
  solidColorGroup: document.getElementById('solid-color-group'),
  settingBgColor: document.getElementById('setting-bg-color'),
  bgColorHex: document.getElementById('bg-color-hex'),
  transparentNote: document.getElementById('transparent-note'),
  settingPngSource: document.getElementById('setting-png-source'),

  btnExportMp4: document.getElementById('btn-export-mp4'),
  btnExportPng: document.getElementById('btn-export-png'),
  btnExportJpg: document.getElementById('btn-export-jpg'),
  btnExportPngZip: document.getElementById('btn-export-png-zip'),
  btnCancelExport: document.getElementById('btn-cancel-export'),
  renderStatusText: document.getElementById('render-status-text'),
  renderPercentText: document.getElementById('render-percent-text'),
  renderProgressTrack: document.getElementById('render-progress-track'),
  renderProgressFill: document.getElementById('render-progress-fill'),
  renderFrameText: document.getElementById('render-frame-text'),
  renderCodecText: document.getElementById('render-codec-text'),
};

const previewCtx = els.previewCanvas.getContext('2d', { alpha: true });

const state = {
  engineMode: '2d',
  codeByMode: {
    '2d': DEFAULT_ANIMATION_CODE,
    '3d': DEFAULT_ANIMATION_3D_CODE,
    html: DEFAULT_ANIMATION_HTML_CODE,
  },
  aspect: '16:9',
  resolution: '1080p',
  fps: 60,
  duration: 5,
  speed: 1,
  bitrateMbps: 40,
  bgMode: 'solid',
  bgColor: '#0b0e14',

  isPlaying: true,
  currentTime: 0,
  lastTimestamp: null,
  renderFn: null,
  threeHooks: null,
  threeSession: null,
  htmlReady: false,
  copyToastTimer: null,
  isExporting: false,
  abortController: null,
};

function setErrorStatus(error) {
  if (!error) {
    els.errorBox.classList.remove('is-error');
    els.errorBox.classList.add('is-ok');
    els.errorMessage.textContent = 'Ready — tidak ada error.';
    return;
  }

  els.errorBox.classList.remove('is-ok');
  els.errorBox.classList.add('is-error');
  els.errorMessage.textContent = error.stack
    ? `${error.name}: ${error.message}`
    : String(error);
}

function getExportDimensions() {
  return ASPECT_RATIOS[state.aspect][state.resolution];
}

function getPreviewDimensions() {
  return ASPECT_RATIOS[state.aspect].preview;
}

function getBgConfig() {
  return {
    mode: state.bgMode,
    color: state.bgColor,
  };
}

function fitCanvasFrameToStage() {
  const rect = els.stageContainer.getBoundingClientRect();
  const padding = 40;
  const availW = Math.max(120, rect.width - padding);
  const availH = Math.max(120, rect.height - padding);

  const ratioObj = ASPECT_RATIOS[state.aspect];
  const targetRatio = ratioObj.w / ratioObj.h;
  const stageRatio = availW / availH;

  let boxW;
  let boxH;
  if (stageRatio > targetRatio) {
    boxH = availH;
    boxW = boxH * targetRatio;
  } else {
    boxW = availW;
    boxH = boxW / targetRatio;
  }

  els.canvasFrame.style.width = `${Math.floor(boxW)}px`;
  els.canvasFrame.style.height = `${Math.floor(boxH)}px`;
}

function syncCanvasAndDimensionLabels() {
  const [pw, ph] = getPreviewDimensions();
  els.previewCanvas.width = pw;
  els.previewCanvas.height = ph;
  els.previewCanvas3d.width = pw;
  els.previewCanvas3d.height = ph;
  els.previewResolutionLabel.textContent = `${pw} × ${ph} (preview)`;

  if (state.threeSession) {
    state.threeSession.renderer.setSize(pw, ph, false);
    state.threeSession.camera.aspect = pw / ph;
    state.threeSession.camera.updateProjectionMatrix();
  }

  const [ew, eh] = getExportDimensions();
  els.computedDimensions.textContent = `Output: ${ew} × ${eh} px`;

  fitCanvasFrameToStage();
}

function syncBackgroundUI() {
  const isSolid = state.bgMode === 'solid';
  const isTransparent = state.bgMode === 'transparent';

  els.solidColorGroup.classList.toggle('is-hidden', !isSolid);
  els.transparentNote.classList.toggle('is-hidden', !isTransparent);
  els.canvasFrame.classList.toggle('is-transparent', isTransparent);
  els.btnExportPngZip.classList.toggle('is-hidden', !isTransparent);
  els.bgColorHex.textContent = state.bgColor;

  if (isTransparent) {
    els.canvasFrame.style.backgroundColor = '';
  } else if (state.bgMode === 'greenscreen') {
    els.canvasFrame.style.backgroundColor = '#00ff00';
  } else {
    els.canvasFrame.style.backgroundColor = state.bgColor;
  }

  if (state.threeSession) {
    applyThreeBackground(
      state.threeSession.renderer,
      state.threeSession.scene,
      getBgConfig()
    );
  }

  els.btnExportMp4.textContent = isTransparent
    ? 'Export WebM (Alpha)'
    : 'Export MP4';

  if (!state.isExporting) {
    els.renderCodecText.textContent = isTransparent
      ? 'VP9 Alpha · WebM'
      : 'H.264 · No Audio';
  }
}

function syncTimelineUI() {
  els.timelineSlider.max = String(state.duration);
  els.timelineSlider.value = String(state.currentTime);
  els.timeReadout.textContent = `${state.currentTime.toFixed(2)}s / ${state.duration.toFixed(2)}s`;
}

function renderSinglePreviewFrame() {
  const animTime = state.currentTime * state.speed;

  if (state.engineMode === 'html') {
    if (!state.htmlReady) return;
    const result = executeFrameHtml(
      els.previewIframe,
      animTime,
      state.duration
    );
    if (!result.ok) {
      setErrorStatus(result.error);
      state.isPlaying = false;
      els.btnPlayPause.textContent = 'Play';
    }
    return;
  }

  if (state.engineMode === '3d') {
    if (!state.threeSession) return;
    const result = executeFrame3D(
      state.threeSession,
      animTime,
      state.duration
    );
    if (!result.ok) {
      setErrorStatus(result.error);
      state.isPlaying = false;
      els.btnPlayPause.textContent = 'Play';
    }
    return;
  }

  if (!state.renderFn) return;
  const result = executeFrame(
    state.renderFn,
    previewCtx,
    els.previewCanvas.width,
    els.previewCanvas.height,
    animTime,
    state.duration,
    getBgConfig()
  );

  if (!result.ok) {
    setErrorStatus(result.error);
    state.isPlaying = false;
    els.btnPlayPause.textContent = 'Play';
  }
}

async function compileAndRunPreview() {
  const code = els.codeEditor.value;
  state.codeByMode[state.engineMode] = code;

  if (state.engineMode === 'html') {
    state.htmlReady = false;
    const loadRes = await loadHtmlFrame(els.previewIframe, code);
    if (!loadRes.ok) {
      setErrorStatus(loadRes.error);
      return false;
    }
    state.htmlReady = true;
    setErrorStatus(null);
    renderSinglePreviewFrame();
    return true;
  }

  if (state.engineMode === '3d') {
    const compiled = compileAnimation3D(code);
    if (compiled.error) {
      state.threeHooks = null;
      setErrorStatus(compiled.error);
      return false;
    }

    const [pw, ph] = getPreviewDimensions();
    const existingRenderer = state.threeSession?.renderer || null;
    if (state.threeSession?.scene) {
      disposeThreeScene(state.threeSession.scene);
    }

    const { session, error } = createThreeSession({
      canvas: els.previewCanvas3d,
      existingRenderer,
      width: pw,
      height: ph,
      bgConfig: getBgConfig(),
      setupScene: compiled.setupScene,
      updateScene: compiled.updateScene,
    });

    if (error || !session) {
      state.threeHooks = null;
      if (existingRenderer) {
        state.threeSession = { renderer: existingRenderer, scene: null, camera: null, updateScene: null };
      }
      setErrorStatus(error);
      return false;
    }

    state.threeHooks = {
      setupScene: compiled.setupScene,
      updateScene: compiled.updateScene,
    };
    state.threeSession = session;
    setErrorStatus(null);
    renderSinglePreviewFrame();
    return true;
  }

  const { fn, error } = compileAnimation(code);
  if (error) {
    state.renderFn = null;
    setErrorStatus(error);
    return false;
  }

  state.renderFn = fn;
  setErrorStatus(null);
  renderSinglePreviewFrame();
  return true;
}

function switchEngineMode(nextMode) {
  if (nextMode === state.engineMode || state.isExporting) return;

  state.codeByMode[state.engineMode] = els.codeEditor.value;
  state.engineMode = nextMode;

  const is2D = nextMode === '2d';
  const is3D = nextMode === '3d';
  const isHtml = nextMode === 'html';

  els.modeButtons.forEach((btn) => {
    const active = btn.dataset.mode === nextMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  if (is3D) {
    els.contractHint.textContent =
      'setupScene & updateScene(THREE, scene, camera, ...)';
  } else if (isHtml) {
    els.contractHint.textContent = 'window.setFrame(time, duration) — HTML/SVG';
  } else {
    els.contractHint.textContent =
      'renderFrame(ctx, width, height, time, duration)';
  }

  els.previewCanvas.classList.toggle('is-hidden', !is2D);
  els.previewCanvas3d.classList.toggle('is-hidden', !is3D);
  els.previewIframe.classList.toggle('is-hidden', !isHtml);

  els.codeEditor.value = state.codeByMode[nextMode];
  compileAndRunPreview();
}

function animationLoop(now) {
  if (state.lastTimestamp === null) {
    state.lastTimestamp = now;
  }
  const dt = Math.min(0.1, (now - state.lastTimestamp) / 1000);
  state.lastTimestamp = now;

  let hasActiveEngine = false;
  if (state.engineMode === '3d') {
    hasActiveEngine = Boolean(state.threeSession?.scene);
  } else if (state.engineMode === 'html') {
    hasActiveEngine = state.htmlReady;
  } else {
    hasActiveEngine = Boolean(state.renderFn);
  }

  if (state.isPlaying && !state.isExporting && hasActiveEngine) {
    state.currentTime = (state.currentTime + dt) % state.duration;
    syncTimelineUI();
    renderSinglePreviewFrame();
  }

  requestAnimationFrame(animationLoop);
}

function setExportingState(exporting) {
  state.isExporting = exporting;
  els.btnExportMp4.disabled = exporting;
  els.btnExportPng.disabled = exporting;
  els.btnExportJpg.disabled = exporting;
  els.btnExportPngZip.disabled = exporting;
  els.btnCancelExport.classList.toggle('is-hidden', !exporting);

  const controls = [
    ...els.modeButtons,
    els.settingResolution,
    els.settingFps,
    els.settingDuration,
    els.settingBitrate,
    els.settingSpeed,
    els.settingBackground,
    els.settingBgColor,
    els.settingPngSource,
    els.btnRunPreview,
    els.btnResetCode,
    els.btnCopyPrompt,
  ];
  controls.forEach((el) => {
    el.disabled = exporting;
  });
}

function updateProgressUI({ frameIndex, totalFrames, percent, statusText, codec }) {
  const clamped = Math.max(0, Math.min(100, percent));
  els.renderProgressFill.style.width = `${clamped.toFixed(1)}%`;
  els.renderProgressTrack.setAttribute('aria-valuenow', clamped.toFixed(0));
  els.renderPercentText.textContent = `${clamped.toFixed(1)}%`;
  els.renderFrameText.textContent = `${frameIndex} / ${totalFrames} frames`;
  if (statusText) {
    els.renderStatusText.textContent = statusText;
  }
  if (codec) {
    els.renderCodecText.textContent = `${codec} · No Audio`;
  }
}

async function handleExportSingleImage(format = 'png') {
  if (state.isExporting) return;

  const isJpg = format === 'jpg';
  const label = isJpg ? 'JPG' : 'PNG';
  const targetTime =
    els.settingPngSource.value === 'zero' ? 0 : state.currentTime;

  const compiledOk = await compileAndRunPreview();
  let ready = false;
  if (state.engineMode === '3d') ready = Boolean(state.threeHooks);
  else if (state.engineMode === 'html') ready = state.htmlReady;
  else ready = Boolean(state.renderFn);
  if (!compiledOk || !ready) return;

  const [width, height] = getExportDimensions();
  els.btnExportPng.disabled = true;
  els.btnExportJpg.disabled = true;
  els.btnExportMp4.disabled = true;
  els.btnExportPngZip.disabled = true;

  updateProgressUI({
    frameIndex: 0,
    totalFrames: 1,
    percent: 25,
    statusText: `Merender ${label}...`,
    codec: isJpg ? 'JPEG (0.92)' : 'PNG RGBA',
  });

  try {
    const rendererFn = isJpg ? renderSingleJPG : renderSinglePNG;
    const { blob, codec, extension } = await rendererFn({
      engineMode: state.engineMode,
      renderFn: state.renderFn,
      threeHooks: state.threeHooks,
      htmlCode: els.codeEditor.value,
      width,
      height,
      time: targetTime,
      duration: state.duration,
      speed: state.speed,
      bgConfig: getBgConfig(),
    });

    updateProgressUI({
      frameIndex: 1,
      totalFrames: 1,
      percent: 100,
      statusText: `${label} exported`,
      codec,
    });

    const filename = `motion-studio-${state.resolution}-t${targetTime.toFixed(2)}s.${extension}`;
    triggerVideoDownload(blob, filename);
  } catch (err) {
    setErrorStatus(err);
    updateProgressUI({
      frameIndex: 0,
      totalFrames: 1,
      percent: 0,
      statusText: `Export ${label} gagal — cek error`,
    });
  } finally {
    if (!state.isExporting) {
      els.btnExportPng.disabled = false;
      els.btnExportJpg.disabled = false;
      els.btnExportMp4.disabled = false;
      els.btnExportPngZip.disabled = false;
    }
  }
}

async function runExport(mode = 'video') {
  if (state.isExporting) return;

  const compiledOk = await compileAndRunPreview();
  let ready = false;
  if (state.engineMode === '3d') ready = Boolean(state.threeHooks);
  else if (state.engineMode === 'html') ready = state.htmlReady;
  else ready = Boolean(state.renderFn);
  if (!compiledOk || !ready) return;

  const isTransparent = state.bgMode === 'transparent';
  const isPngZip = mode === 'png-zip';
  const [width, height] = getExportDimensions();
  const totalFrames = Math.max(1, Math.round(state.duration * state.fps));
  const abortController = new AbortController();
  state.abortController = abortController;

  setExportingState(true);
  updateProgressUI({
    frameIndex: 0,
    totalFrames,
    percent: 0,
    statusText: isPngZip
      ? 'Menyiapkan PNG sequence...'
      : 'Menginisialisasi encoder...',
    codec: isPngZip ? 'PNG RGBA · ZIP' : isTransparent ? 'VP9 Alpha' : 'H.264',
  });

  try {
    const progressHandler = ({
      frameIndex,
      totalFrames: total,
      percent,
      statusText,
      codec: activeCodec,
    }) => {
      updateProgressUI({
        frameIndex,
        totalFrames: total,
        percent,
        statusText: statusText || 'Rendering frame-by-frame...',
        codec: activeCodec,
      });
    };

    const result = isPngZip
      ? await renderDeterministicPNGSequence({
          engineMode: state.engineMode,
          renderFn: state.renderFn,
          threeHooks: state.threeHooks,
          htmlCode: els.codeEditor.value,
          width,
          height,
          fps: state.fps,
          duration: state.duration,
          speed: state.speed,
          bgConfig: getBgConfig(),
          signal: abortController.signal,
          onProgress: progressHandler,
        })
      : await renderDeterministicVideo({
          engineMode: state.engineMode,
          renderFn: state.renderFn,
          threeHooks: state.threeHooks,
          htmlCode: els.codeEditor.value,
          width,
          height,
          fps: state.fps,
          duration: state.duration,
          speed: state.speed,
          bitrateMbps: state.bitrateMbps,
          bgConfig: getBgConfig(),
          signal: abortController.signal,
          onProgress: progressHandler,
        });

    const { blob, codec, extension } = result;
    const formatLabel = extension.toUpperCase();
    updateProgressUI({
      frameIndex: totalFrames,
      totalFrames,
      percent: 100,
      statusText: `Selesai! Mengunduh ${formatLabel}...`,
      codec,
    });

    const suffix =
      extension === 'zip'
        ? '-png-sequence'
        : isTransparent
          ? '-alpha'
          : '';
    const filename = `motion-studio-${width}x${height}-${state.fps}fps${suffix}.${extension}`;
    triggerVideoDownload(blob, filename);
  } catch (err) {
    if (err?.name === 'AbortError') {
      updateProgressUI({
        frameIndex: 0,
        totalFrames,
        percent: 0,
        statusText: 'Render dibatalkan',
      });
    } else {
      setErrorStatus(err);
      updateProgressUI({
        frameIndex: 0,
        totalFrames,
        percent: 0,
        statusText: 'Render gagal — cek error',
      });
    }
  } finally {
    state.abortController = null;
    setExportingState(false);
  }
}

function buildAIPrompt() {
  const [ew, eh] = getExportDimensions();
  const bgDesc =
    state.bgMode === 'transparent'
      ? 'Transparan (jangan menggambar background solid; biarkan latar belakang kosong/alpha)'
      : state.bgMode === 'greenscreen'
        ? 'Green Screen (#00ff00) — biarkan latar belakang dikelola host atau jangan menimpa area kosong'
        : `Solid (${state.bgColor})`;

  let modeName = '2D Canvas';
  let contractSpec = `Kontrak Kode (2D Canvas):
- Tulis JavaScript murni dengan fungsi wajib:
  function renderFrame(ctx, width, height, time, duration)
- Gunakan koordinat relatif terhadap width, height, dan minDim = Math.min(width, height) agar proporsi tetap presisi di semua resolusi.
- Jangan menggambar background penuh jika menggunakan mode transparan.`;

  if (state.engineMode === '3d') {
    modeName = '3D (Three.js + WebGL)';
    contractSpec = `Kontrak Kode (3D Three.js):
- Tulis JavaScript murni dengan dua fungsi wajib:
  function setupScene(THREE, scene, camera, width, height)
  function updateScene(THREE, scene, camera, time, duration)
- Jangan membuat WebGLRenderer baru (renderer, scene, dan camera sudah disediakan dan dikelola oleh Motion Studio).
- Jangan mengubah scene.background secara paksa agar setting Background (Solid / Green Screen / Transparan) tetap berfungsi.`;
  } else if (state.engineMode === 'html') {
    modeName = 'HTML / SVG';
    contractSpec = `Kontrak Kode (HTML / SVG):
- Tulis dokumen HTML lengkap (<!DOCTYPE html>...) berisi SVG berlapis atau elemen HTML/CSS yang responsif (100% width/height atau viewBox).
- Wajib mendefinisikan fungsi global:
  window.setFrame = function(time, duration) { ... }
- Semua animasi (transform SVG, opacity, posisi, dll.) harus dihitung secara deterministik di dalam window.setFrame(time, duration). Jangan mengandalkan CSS @keyframes atau requestAnimationFrame yang berjalan sendiri.
- Set html, body { background: transparent; } jika ingin mendukung background transparan.`;
  }

  return `Buatkan kode animasi motion graphics untuk Motion Studio pada mode: ${modeName}.

Spesifikasi Render Saat Ini:
- Resolusi Output: ${ew} x ${eh} px
- Rasio Aspek: ${state.aspect}
- Frame Rate: ${state.fps} FPS
- Durasi: ${state.duration} detik
- Background: ${bgDesc}

${contractSpec}

Aturan Wajib:
1. Kecepatan animasi WAJIB independen dari \`duration\`: hitung semua gerakan berdasarkan waktu absolut \`time\` (dalam detik) atau konstanta siklus tetap \`CYCLE_SECONDS\` / \`speed\` (misalnya \`const CYCLE_SECONDS = 5; const progress = (time % CYCLE_SECONDS) / CYCLE_SECONDS;\` atau \`const angle = (time * Math.PI * 2) / CYCLE_SECONDS;\`). JANGAN PERNAH membagi \`time / duration\` untuk animasi loop/kontinu karena \`duration\` hanya menentukan panjang durasi video/export, bukan kecepatan gerak.
2. Deterministik: jangan gunakan Math.random() di dalam fungsi render/update per frame (gunakan fungsi sinus/kosinus atau posisi pre-computed).
3. Tanpa teks, watermark, logo, atau merek berhak cipta apa pun.
4. Berikan hanya kode siap pakai yang bersih dan terstruktur rapi.`;
}

function showCopyToast() {
  els.copyToast.classList.remove('is-hidden');
  if (state.copyToastTimer) {
    clearTimeout(state.copyToastTimer);
  }
  state.copyToastTimer = setTimeout(() => {
    els.copyToast.classList.add('is-hidden');
  }, 2200);
}

async function handleCopyAIPrompt() {
  const promptText = buildAIPrompt();
  try {
    await navigator.clipboard.writeText(promptText);
    showCopyToast();
  } catch {
    const temp = document.createElement('textarea');
    temp.value = promptText;
    temp.style.position = 'fixed';
    temp.style.left = '-9999px';
    document.body.appendChild(temp);
    temp.select();
    document.execCommand('copy');
    temp.remove();
    showCopyToast();
  }
}

function bindEvents() {
  els.modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      switchEngineMode(btn.dataset.mode);
    });
  });

  els.btnCopyPrompt.addEventListener('click', handleCopyAIPrompt);

  els.btnRunPreview.addEventListener('click', () => {
    compileAndRunPreview();
  });

  els.btnResetCode.addEventListener('click', () => {
    let defaultCode = DEFAULT_ANIMATION_CODE;
    if (state.engineMode === '3d') defaultCode = DEFAULT_ANIMATION_3D_CODE;
    else if (state.engineMode === 'html') defaultCode = DEFAULT_ANIMATION_HTML_CODE;
    state.codeByMode[state.engineMode] = defaultCode;
    els.codeEditor.value = defaultCode;
    state.currentTime = 0;
    syncTimelineUI();
    compileAndRunPreview();
  });

  els.codeEditor.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      compileAndRunPreview();
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const start = els.codeEditor.selectionStart;
      const end = els.codeEditor.selectionEnd;
      const value = els.codeEditor.value;
      els.codeEditor.value = `${value.slice(0, start)}  ${value.slice(end)}`;
      els.codeEditor.selectionStart = start + 2;
      els.codeEditor.selectionEnd = start + 2;
    }
  });

  els.aspectButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.aspect = btn.dataset.aspect;
      els.aspectButtons.forEach((b) => b.classList.toggle('is-active', b === btn));
      syncCanvasAndDimensionLabels();
      renderSinglePreviewFrame();
    });
  });

  els.btnPlayPause.addEventListener('click', () => {
    state.isPlaying = !state.isPlaying;
    els.btnPlayPause.textContent = state.isPlaying ? 'Pause' : 'Play';
    if (state.isPlaying) {
      state.lastTimestamp = performance.now();
    }
  });

  els.btnRestart.addEventListener('click', () => {
    state.currentTime = 0;
    state.isPlaying = true;
    state.lastTimestamp = performance.now();
    els.btnPlayPause.textContent = 'Pause';
    syncTimelineUI();
    renderSinglePreviewFrame();
  });

  els.timelineSlider.addEventListener('input', (e) => {
    state.currentTime = parseFloat(e.target.value) || 0;
    syncTimelineUI();
    renderSinglePreviewFrame();
  });

  els.settingResolution.addEventListener('change', (e) => {
    state.resolution = e.target.value;
    syncCanvasAndDimensionLabels();
  });

  els.settingFps.addEventListener('change', (e) => {
    state.fps = parseInt(e.target.value, 10) || 60;
  });

  els.settingDuration.addEventListener('change', (e) => {
    const val = parseFloat(e.target.value);
    state.duration = Number.isFinite(val) && val >= 0.5 ? Math.min(120, val) : 5;
    e.target.value = String(state.duration);
    if (state.currentTime >= state.duration) {
      state.currentTime = 0;
    }
    syncTimelineUI();
    renderSinglePreviewFrame();
  });

  els.settingBitrate.addEventListener('change', (e) => {
    const val = parseFloat(e.target.value);
    state.bitrateMbps = Number.isFinite(val) && val >= 1 ? Math.min(150, val) : 40;
    e.target.value = String(state.bitrateMbps);
  });

  els.settingSpeed.addEventListener('input', (e) => {
    const val = parseFloat(e.target.value);
    if (Number.isFinite(val) && val >= 0.1 && val <= 5) {
      state.speed = val;
      renderSinglePreviewFrame();
    }
  });

  els.settingSpeed.addEventListener('change', (e) => {
    const val = parseFloat(e.target.value);
    state.speed = Number.isFinite(val) && val >= 0.1 ? Math.min(5, val) : 1;
    e.target.value = String(state.speed);
    renderSinglePreviewFrame();
  });

  els.settingBackground.addEventListener('change', (e) => {
    state.bgMode = e.target.value;
    syncBackgroundUI();
    renderSinglePreviewFrame();
  });

  els.settingBgColor.addEventListener('input', (e) => {
    state.bgColor = e.target.value;
    syncBackgroundUI();
    renderSinglePreviewFrame();
  });

  els.btnExportMp4.addEventListener('click', () => runExport('video'));
  els.btnExportPng.addEventListener('click', () => handleExportSingleImage('png'));
  els.btnExportJpg.addEventListener('click', () => handleExportSingleImage('jpg'));
  els.btnExportPngZip.addEventListener('click', () => runExport('png-zip'));

  els.btnCancelExport.addEventListener('click', () => {
    if (state.abortController) {
      state.abortController.abort();
    }
  });

  const resizeObserver = new ResizeObserver(() => {
    fitCanvasFrameToStage();
  });
  resizeObserver.observe(els.stageContainer);
}

function init() {
  if (!isWebCodecsSupported()) {
    els.webcodecsStatus.textContent = 'WebCodecs Unavailable';
    els.webcodecsStatus.classList.remove('status-ok');
    els.webcodecsStatus.classList.add('status-error');
  }

  els.codeEditor.value = DEFAULT_ANIMATION_CODE;
  syncCanvasAndDimensionLabels();
  syncBackgroundUI();
  syncTimelineUI();
  bindEvents();
  compileAndRunPreview();
  requestAnimationFrame(animationLoop);
}

init();
