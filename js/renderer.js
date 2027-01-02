import { Muxer as Mp4Muxer, ArrayBufferTarget as Mp4ArrayBufferTarget } from 'https://cdn.jsdelivr.net/npm/mp4-muxer@5.1.3/build/mp4-muxer.mjs';
import { Muxer as WebmMuxer, ArrayBufferTarget as WebmArrayBufferTarget } from 'https://cdn.jsdelivr.net/npm/webm-muxer@5.0.2/build/webm-muxer.mjs';
import JSZip from 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm';
import {
  executeFrame,
  createThreeSession,
  executeFrame3D,
  disposeThreeScene,
  loadHtmlFrame,
  executeFrameHtml,
  rasterizeIframeToCanvas,
} from './sandbox.js';

const H264_CODEC_CANDIDATES = [
  'avc1.640034', // High Profile Level 5.2 (4K 60fps)
  'avc1.640033', // High Profile Level 5.1 (4K 30fps)
  'avc1.64002a', // High Profile Level 4.2 (1080p 60fps)
  'avc1.4d0034', // Main Profile Level 5.2
  'avc1.4d002a', // Main Profile Level 4.2
  'avc1.420034', // Baseline Level 5.2
  'avc1.42001f', // Baseline Level 3.1
];

const ALPHA_WEBM_CODEC_CANDIDATES = [
  'vp09.00.10.08',
  'vp09.00.41.08',
  'vp09.00.51.08',
  'vp8',
];

export function isWebCodecsSupported() {
  return (
    typeof window !== 'undefined' &&
    'VideoEncoder' in window &&
    'VideoFrame' in window
  );
}

async function pickSupportedConfig(candidates, baseConfig, errorLabel) {
  for (const codec of candidates) {
    const hwConfig = {
      ...baseConfig,
      codec,
      hardwareAcceleration: 'prefer-hardware',
    };
    const hwSupport = await VideoEncoder.isConfigSupported(hwConfig);
    if (hwSupport.supported) {
      return hwSupport.config;
    }

    const defaultConfig = {
      ...baseConfig,
      codec,
    };
    const defaultSupport = await VideoEncoder.isConfigSupported(defaultConfig);
    if (defaultSupport.supported) {
      return defaultSupport.config;
    }
  }

  throw new Error(errorLabel);
}

async function pickSupportedH264Config(width, height, fps, bitrateBps) {
  return pickSupportedConfig(
    H264_CODEC_CANDIDATES,
    { width, height, bitrate: bitrateBps, framerate: fps },
    `Browser/GPU tidak mendukung encoding H.264 untuk ${width}×${height} @ ${fps} FPS.`
  );
}

/**
 * Mencoba codec VP9/VP8 Alpha dengan prefer-software terlebih dahulu,
 * karena hardware encoder umumnya tidak mendukung alpha: 'keep'.
 * Mengembalikan { config, muxerCodec } atau null jika tidak didukung.
 */
async function pickSupportedAlphaWebmConfig(width, height, fps, bitrateBps) {
  for (const codec of ALPHA_WEBM_CODEC_CANDIDATES) {
    const swConfig = {
      codec,
      width,
      height,
      bitrate: bitrateBps,
      framerate: fps,
      alpha: 'keep',
      hardwareAcceleration: 'prefer-software',
    };
    const swSupport = await VideoEncoder.isConfigSupported(swConfig);
    if (swSupport.supported) {
      return {
        config: swSupport.config,
        muxerCodec: codec === 'vp8' ? 'V_VP8' : 'V_VP9',
      };
    }

    const defaultConfig = {
      codec,
      width,
      height,
      bitrate: bitrateBps,
      framerate: fps,
      alpha: 'keep',
    };
    const defaultSupport = await VideoEncoder.isConfigSupported(defaultConfig);
    if (defaultSupport.supported) {
      return {
        config: defaultSupport.config,
        muxerCodec: codec === 'vp8' ? 'V_VP8' : 'V_VP9',
      };
    }
  }

  return null;
}

function waitForDequeue(encoder) {
  return new Promise((resolve) => {
    const onDequeue = () => {
      encoder.removeEventListener('dequeue', onDequeue);
      resolve();
    };
    encoder.addEventListener('dequeue', onDequeue, { once: true });
    setTimeout(() => {
      encoder.removeEventListener('dequeue', onDequeue);
      resolve();
    }, 30);
  });
}

function createRenderSurface(width, height) {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function createFrameProducer({
  engineMode,
  renderFn,
  threeHooks,
  htmlCode,
  width,
  height,
  duration,
  bgConfig,
}) {
  if (engineMode === '3d') {
    const canvas3d = document.createElement('canvas');
    canvas3d.width = width;
    canvas3d.height = height;

    const { session, error } = createThreeSession({
      canvas: canvas3d,
      width,
      height,
      bgConfig,
      setupScene: threeHooks.setupScene,
      updateScene: threeHooks.updateScene,
    });
    if (error || !session) {
      throw error || new Error('Gagal menginisialisasi WebGLRenderer Three.js.');
    }

    return {
      surface: session.renderer.domElement,
      renderAt: async (time) => executeFrame3D(session, time, duration),
      cleanup: () => {
        disposeThreeScene(session.scene);
        session.renderer.dispose();
      },
    };
  }

  if (engineMode === 'html') {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    iframe.style.position = 'fixed';
    iframe.style.left = '-99999px';
    iframe.style.top = '-99999px';
    iframe.style.width = `${width}px`;
    iframe.style.height = `${height}px`;
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    iframe.style.pointerEvents = 'none';
    document.body.appendChild(iframe);

    const loadRes = await loadHtmlFrame(iframe, htmlCode);
    if (!loadRes.ok) {
      iframe.remove();
      throw loadRes.error;
    }

    const surface = createRenderSurface(width, height);
    const ctx = surface.getContext('2d', { alpha: true });

    return {
      surface,
      renderAt: async (time) => {
        const execRes = executeFrameHtml(iframe, time, duration);
        if (!execRes.ok) return execRes;
        try {
          await rasterizeIframeToCanvas(iframe, ctx, width, height, bgConfig);
          return { ok: true, error: null };
        } catch (err) {
          return { ok: false, error: err };
        }
      },
      cleanup: () => {
        iframe.remove();
      },
    };
  }

  const surface = createRenderSurface(width, height);
  const ctx = surface.getContext('2d', { alpha: true });

  return {
    surface,
    renderAt: async (time) =>
      executeFrame(renderFn, ctx, width, height, time, duration, bgConfig),
    cleanup: () => {},
  };
}

function surfaceToImageBlob(surface, mimeType = 'image/png', quality) {
  try {
    if (typeof surface.convertToBlob === 'function') {
      const opts = quality !== undefined ? { type: mimeType, quality } : { type: mimeType };
      return surface.convertToBlob(opts);
    }
    return new Promise((resolve, reject) => {
      try {
        surface.toBlob(
          (blob) => {
            if (blob) resolve(blob);
            else reject(new Error(`Gagal mengonversi frame canvas ke ${mimeType}.`));
          },
          mimeType,
          quality
        );
      } catch (err) {
        if (err?.name === 'SecurityError') {
          reject(
            new Error(
              'Canvas terkena taint (aset eksternal lintas-origin). Gunakan SVG/aset inline atau CORS-enabled.'
            )
          );
        } else {
          reject(err);
        }
      }
    });
  } catch (err) {
    if (err?.name === 'SecurityError') {
      return Promise.reject(
        new Error(
          'Canvas terkena taint (aset eksternal lintas-origin). Gunakan SVG/aset inline atau CORS-enabled.'
        )
      );
    }
    return Promise.reject(err);
  }
}

function surfaceToPngBlob(surface) {
  return surfaceToImageBlob(surface, 'image/png');
}

/**
 * Render 1 frame deterministik pada timestamp tertentu menjadi PNG RGBA.
 */
export async function renderSinglePNG({
  engineMode = '2d',
  renderFn,
  threeHooks,
  htmlCode,
  width,
  height,
  time = 0,
  duration,
  speed = 1,
  bgConfig,
}) {
  const safeSpeed = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const producer = await createFrameProducer({
    engineMode,
    renderFn,
    threeHooks,
    htmlCode,
    width,
    height,
    duration,
    bgConfig,
  });

  try {
    const frameResult = await producer.renderAt(time * safeSpeed);
    if (!frameResult.ok) {
      throw frameResult.error;
    }

    const blob = await surfaceToPngBlob(producer.surface);
    return {
      blob,
      codec: 'PNG RGBA',
      extension: 'png',
    };
  } finally {
    producer.cleanup();
  }
}

/**
 * Render 1 frame deterministik pada timestamp tertentu menjadi JPEG.
 * Jika mode background transparan, diratakan ke warna solid fallback.
 */
export async function renderSingleJPG({
  engineMode = '2d',
  renderFn,
  threeHooks,
  htmlCode,
  width,
  height,
  time = 0,
  duration,
  speed = 1,
  bgConfig,
  quality = 0.92,
}) {
  const safeSpeed = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const effectiveBg =
    bgConfig?.mode === 'transparent'
      ? { mode: 'solid', color: bgConfig?.color || '#ffffff' }
      : bgConfig;

  const producer = await createFrameProducer({
    engineMode,
    renderFn,
    threeHooks,
    htmlCode,
    width,
    height,
    duration,
    bgConfig: effectiveBg,
  });

  try {
    const frameResult = await producer.renderAt(time * safeSpeed);
    if (!frameResult.ok) {
      throw frameResult.error;
    }

    const blob = await surfaceToImageBlob(producer.surface, 'image/jpeg', quality);
    return {
      blob,
      codec: `JPEG (${quality})`,
      extension: 'jpg',
    };
  } finally {
    producer.cleanup();
  }
}

/**
 * Render deterministik frame-by-frame menjadi PNG Sequence (.ZIP) dengan alpha channel.
 */
export async function renderDeterministicPNGSequence({
  engineMode = '2d',
  renderFn,
  threeHooks,
  htmlCode,
  width,
  height,
  fps,
  duration,
  speed = 1,
  bgConfig,
  onProgress,
  signal,
}) {
  const safeSpeed = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const totalFrames = Math.max(1, Math.round(duration * fps));
  const padLen = Math.max(4, String(totalFrames).length);
  const producer = await createFrameProducer({
    engineMode,
    renderFn,
    threeHooks,
    htmlCode,
    width,
    height,
    duration,
    bgConfig,
  });
  const zip = new JSZip();

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) {
        throw new DOMException('Render dibatalkan oleh pengguna.', 'AbortError');
      }

      const time = i / fps;
      const frameResult = await producer.renderAt(time * safeSpeed);
      if (!frameResult.ok) {
        throw frameResult.error;
      }

      const pngBlob = await surfaceToPngBlob(producer.surface);
      const frameNumber = String(i + 1).padStart(padLen, '0');
      zip.file(`frame_${frameNumber}.png`, pngBlob);

      if (onProgress) {
        onProgress({
          frameIndex: i + 1,
          totalFrames,
          percent: ((i + 1) / totalFrames) * 85,
          statusText: 'Merender PNG sequence...',
          codec: 'PNG RGBA · ZIP',
        });
      }

      if (i % 2 === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }

    if (signal?.aborted) {
      throw new DOMException('Render dibatalkan oleh pengguna.', 'AbortError');
    }

    const zipBlob = await zip.generateAsync(
      { type: 'blob', compression: 'STORE' },
      (metadata) => {
        if (onProgress) {
          onProgress({
            frameIndex: totalFrames,
            totalFrames,
            percent: 85 + metadata.percent * 0.15,
            statusText: 'Mengemas file ZIP...',
            codec: 'PNG RGBA · ZIP',
          });
        }
      }
    );

    return {
      blob: zipBlob,
      codec: 'PNG RGBA · ZIP',
      extension: 'zip',
      totalFrames,
    };
  } finally {
    producer.cleanup();
  }
}

/**
 * Render deterministik frame-by-frame menggunakan WebCodecs (VideoEncoder + VideoFrame).
 * - Mode transparent -> WebM (VP9/VP8 Alpha, prefer-software), fallback otomatis ke PNG Sequence (.ZIP) jika tidak didukung
 * - Mode solid/greenscreen -> MP4 (H.264) via mp4-muxer
 */
export async function renderDeterministicVideo({
  engineMode = '2d',
  renderFn,
  threeHooks,
  htmlCode,
  width,
  height,
  fps,
  duration,
  speed = 1,
  bitrateMbps,
  bgConfig,
  onProgress,
  signal,
}) {
  if (!isWebCodecsSupported()) {
    throw new Error(
      'WebCodecs API (VideoEncoder/VideoFrame) tidak tersedia di browser ini. Gunakan Chrome/Edge modern di localhost atau HTTPS.'
    );
  }

  if (width % 2 !== 0 || height % 2 !== 0) {
    throw new Error(`Dimensi video harus genap (${width}×${height}).`);
  }

  const isTransparent = bgConfig?.mode === 'transparent';
  const totalFrames = Math.max(1, Math.round(duration * fps));
  const bitrateBps = Math.max(100_000, Math.round(bitrateMbps * 1_000_000));

  let encoderConfig;
  let webmMuxerCodec = 'V_VP9';

  if (isTransparent) {
    const alphaChoice = await pickSupportedAlphaWebmConfig(
      width,
      height,
      fps,
      bitrateBps
    );
    if (!alphaChoice) {
      if (onProgress) {
        onProgress({
          frameIndex: 0,
          totalFrames,
          percent: 0,
          statusText: 'VP9/VP8 Alpha tidak didukung, beralih ke PNG Sequence (.ZIP)...',
          codec: 'PNG RGBA · ZIP',
        });
      }
      return renderDeterministicPNGSequence({
        engineMode,
        renderFn,
        threeHooks,
        htmlCode,
        width,
        height,
        fps,
        duration,
        speed,
        bgConfig,
        onProgress,
        signal,
      });
    }
    encoderConfig = alphaChoice.config;
    webmMuxerCodec = alphaChoice.muxerCodec;
  } else {
    encoderConfig = await pickSupportedH264Config(width, height, fps, bitrateBps);
  }

  const muxer = isTransparent
    ? new WebmMuxer({
        target: new WebmArrayBufferTarget(),
        video: {
          codec: webmMuxerCodec,
          width,
          height,
          alpha: true,
        },
        firstTimestampBehavior: 'offset',
      })
    : new Mp4Muxer({
        target: new Mp4ArrayBufferTarget(),
        video: {
          codec: 'avc',
          width,
          height,
        },
        fastStart: 'in-memory',
      });

  const mimeType = isTransparent ? 'video/webm' : 'video/mp4';
  const extension = isTransparent ? 'webm' : 'mp4';

  let encoderError = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      encoderError = err;
    },
  });

  encoder.configure(encoderConfig);

  const producer = await createFrameProducer({
    engineMode,
    renderFn,
    threeHooks,
    htmlCode,
    width,
    height,
    duration,
    bgConfig,
  });

  const safeSpeed = Number.isFinite(speed) && speed > 0 ? speed : 1;

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) {
        throw new DOMException('Render dibatalkan oleh pengguna.', 'AbortError');
      }
      if (encoderError) {
        throw encoderError;
      }

      const time = i / fps;
      const frameResult = await producer.renderAt(time * safeSpeed);
      if (!frameResult.ok) {
        throw frameResult.error;
      }

      const timestamp = Math.round(time * 1_000_000);
      const frameDuration = Math.round((1 / fps) * 1_000_000);
      const frame = new VideoFrame(producer.surface, {
        timestamp,
        duration: frameDuration,
      });

      while (encoder.encodeQueueSize > 8) {
        if (signal?.aborted) {
          frame.close();
          throw new DOMException('Render dibatalkan oleh pengguna.', 'AbortError');
        }
        await waitForDequeue(encoder);
      }

      const keyFrame = i % (fps * 2) === 0;
      encoder.encode(frame, { keyFrame });
      frame.close();

      if (onProgress) {
        onProgress({
          frameIndex: i + 1,
          totalFrames,
          percent: ((i + 1) / totalFrames) * 100,
          codec: encoderConfig.codec,
        });
      }

      if (i % 2 === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }

    await encoder.flush();
    muxer.finalize();

    const blob = new Blob([muxer.target.buffer], { type: mimeType });
    return {
      blob,
      codec: encoderConfig.codec,
      extension,
      totalFrames,
    };
  } finally {
    producer.cleanup();
    if (encoder.state !== 'closed') {
      encoder.close();
    }
  }
}

export function triggerVideoDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
