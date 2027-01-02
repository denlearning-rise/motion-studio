import * as THREE from 'https://esm.sh/three@0.170.0';

export { THREE };

export const DEFAULT_ANIMATION_CODE = `// Kontrak wajib: renderFrame(ctx, width, height, time, duration)
// Gunakan koordinat relatif terhadap width, height, dan minDim
// agar proporsi tetap presisi di 1080p, 4K, 9:16, 1:1, maupun 4:5.

function renderFrame(ctx, width, height, time, duration) {
  // CYCLE_SECONDS mengatur kecepatan siklus; duration hanya menentukan panjang video
  const CYCLE_SECONDS = 5;
  const progress = (time % CYCLE_SECONDS) / CYCLE_SECONDS; // 0.0 -> 1.0
  const tau = Math.PI * 2;
  const angle = progress * tau;

  const cx = width / 2;
  const cy = height / 2;
  const minDim = Math.min(width, height);

  // Subtle radial glow di tengah
  const glow = ctx.createRadialGradient(cx, cy, minDim * 0.02, cx, cy, minDim * 0.45);
  glow.addColorStop(0, 'rgba(91, 140, 255, 0.24)');
  glow.addColorStop(0.6, 'rgba(168, 85, 247, 0.08)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Cincin orbit luar
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = minDim * 0.004;
  ctx.beginPath();
  ctx.arc(cx, cy, minDim * 0.3, 0, tau);
  ctx.stroke();

  // Pola geometris berputar (12 node simetris)
  const count = 12;
  const orbitRadius = minDim * 0.3;

  for (let i = 0; i < count; i++) {
    const theta = angle + (i / count) * tau;
    const pulse = 0.5 + 0.5 * Math.sin(angle * 2 + (i / count) * tau);
    const x = cx + Math.cos(theta) * orbitRadius;
    const y = cy + Math.sin(theta) * orbitRadius;

    // Garis penghubung ke pusat
    ctx.strokeStyle = \`hsla(\${215 + i * 10}, 90%, 68%, \${0.18 + pulse * 0.25})\`;
    ctx.lineWidth = minDim * 0.003;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(x, y);
    ctx.stroke();

    // Node lingkaran
    const nodeRadius = minDim * (0.014 + pulse * 0.014);
    ctx.fillStyle = \`hsl(\${215 + i * 10}, 92%, 68%)\`;
    ctx.beginPath();
    ctx.arc(x, y, nodeRadius, 0, tau);
    ctx.fill();
  }

  // Poligon heksagon berlawanan arah di tengah
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-angle);
  const sides = 6;
  const polyRadius = minDim * 0.13;
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = minDim * 0.006;
  ctx.beginPath();
  for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * tau;
    const px = Math.cos(a) * polyRadius;
    const py = Math.sin(a) * polyRadius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.restore();
}
`;

/**
 * Mengkompilasi kode user menjadi fungsi renderFrame.
 * Mengembalikan { fn, error }.
 */
export function compileAnimation(code) {
  try {
    const factory = new Function(
      `${code}\n; return (typeof renderFrame === 'function') ? renderFrame : null;`
    );
    const fn = factory();
    if (typeof fn !== 'function') {
      return {
        fn: null,
        error: new Error(
          'Fungsi renderFrame(ctx, width, height, time, duration) tidak ditemukan.'
        ),
      };
    }
    return { fn, error: null };
  } catch (err) {
    return { fn: null, error: err };
  }
}

/**
 * Menggambar background sesuai mode: solid | greenscreen | transparent.
 */
export function paintBackground(ctx, width, height, bgConfig) {
  const mode = bgConfig?.mode || 'solid';
  if (mode === 'transparent') {
    ctx.clearRect(0, 0, width, height);
    return;
  }

  ctx.fillStyle = mode === 'greenscreen' ? '#00ff00' : bgConfig?.color || '#0b0e14';
  ctx.fillRect(0, 0, width, height);
}

/**
 * Menjalankan 1 frame secara aman dengan try/catch dan ctx.save/restore.
 */
export function executeFrame(renderFn, ctx, width, height, time, duration, bgConfig) {
  paintBackground(ctx, width, height, bgConfig);
  ctx.save();
  try {
    renderFn(ctx, width, height, time, duration);
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err };
  } finally {
    ctx.restore();
  }
}

export const DEFAULT_ANIMATION_3D_CODE = `// Kontrak wajib Mode 3D:
// 1. setupScene(THREE, scene, camera, width, height)
// 2. updateScene(THREE, scene, camera, time, duration)

let coreGroup;
let outerRing;
let innerRing;
let satellites = [];

function setupScene(THREE, scene, camera, width, height) {
  camera.position.set(0, 1.4, 6.2);
  camera.lookAt(0, 0, 0);

  // Studio Lighting: Ambient + Key + Fill + Rim
  const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x0f172a, 0.7);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xffffff, 2.4);
  keyLight.position.set(4, 6, 5);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.bias = -0.0005;
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0x60a5fa, 1.1);
  fillLight.position.set(-5, 2, 3);
  scene.add(fillLight);

  const rimLight = new THREE.PointLight(0xa855f7, 8, 18);
  rimLight.position.set(-2.5, 3.2, -4);
  scene.add(rimLight);

  // Shadow receiver transparan (bekerja di Solid, Green Screen, & Transparan)
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 14),
    new THREE.ShadowMaterial({ opacity: 0.35 })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = -2.1;
  shadowPlane.receiveShadow = true;
  scene.add(shadowPlane);

  coreGroup = new THREE.Group();
  scene.add(coreGroup);

  // Inti Icosahedron metalik
  const coreMesh = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.95, 1),
    new THREE.MeshStandardMaterial({
      color: 0x5b8cff,
      metalness: 0.78,
      roughness: 0.18,
    })
  );
  coreMesh.castShadow = true;
  coreMesh.receiveShadow = true;
  coreGroup.add(coreMesh);

  // Lapisan wireframe halus di sekitar inti
  const wireMesh = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.16, 1),
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      wireframe: true,
      transparent: true,
      opacity: 0.28,
    })
  );
  coreGroup.add(wireMesh);

  // Cincin luar & dalam
  const ringMatOuter = new THREE.MeshStandardMaterial({
    color: 0xa855f7,
    metalness: 0.85,
    roughness: 0.15,
  });
  outerRing = new THREE.Mesh(new THREE.TorusGeometry(1.85, 0.055, 24, 96), ringMatOuter);
  outerRing.castShadow = true;
  scene.add(outerRing);

  const ringMatInner = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    metalness: 0.8,
    roughness: 0.2,
  });
  innerRing = new THREE.Mesh(new THREE.TorusGeometry(1.48, 0.04, 24, 80), ringMatInner);
  innerRing.castShadow = true;
  scene.add(innerRing);

  // Satelit geometris mengorbit
  satellites = [];
  const satGeo = new THREE.OctahedronGeometry(0.16, 0);
  for (let i = 0; i < 6; i++) {
    const satMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color().setHSL(0.58 + i * 0.05, 0.88, 0.65),
      metalness: 0.7,
      roughness: 0.22,
    });
    const sat = new THREE.Mesh(satGeo, satMat);
    sat.castShadow = true;
    scene.add(sat);
    satellites.push(sat);
  }
}

function updateScene(THREE, scene, camera, time, duration) {
  // CYCLE_SECONDS mengatur kecepatan siklus; duration hanya menentukan panjang video
  const CYCLE_SECONDS = 5;
  const progress = (time % CYCLE_SECONDS) / CYCLE_SECONDS;
  const tau = Math.PI * 2;
  const angle = progress * tau;

  if (coreGroup) {
    coreGroup.rotation.y = angle;
    coreGroup.rotation.x = Math.sin(angle) * 0.35;
    coreGroup.position.y = Math.sin(angle * 2) * 0.14;
  }

  if (outerRing) {
    outerRing.rotation.x = Math.PI * 0.32 + Math.sin(angle) * 0.25;
    outerRing.rotation.y = -angle;
  }

  if (innerRing) {
    innerRing.rotation.x = -Math.PI * 0.28 + Math.cos(angle) * 0.25;
    innerRing.rotation.z = angle * 2;
  }

  satellites.forEach((sat, i) => {
    const theta = angle + (i / satellites.length) * tau;
    const radius = 2.35;
    sat.position.set(
      Math.cos(theta) * radius,
      Math.sin(theta * 2) * 0.45,
      Math.sin(theta) * radius
    );
    sat.rotation.y = -theta * 2;
    sat.rotation.x = theta;
  });
}
`;

/**
 * Mengkompilasi kode user Mode 3D menjadi { setupScene, updateScene }.
 */
export function compileAnimation3D(code) {
  try {
    const factory = new Function(
      `${code}\n; return { setupScene: (typeof setupScene === 'function') ? setupScene : null, updateScene: (typeof updateScene === 'function') ? updateScene : null };`
    );
    const result = factory();
    if (!result?.setupScene || !result?.updateScene) {
      return {
        setupScene: null,
        updateScene: null,
        error: new Error(
          'Fungsi setupScene(THREE, scene, camera, width, height) dan updateScene(THREE, scene, camera, time, duration) wajib didefinisikan.'
        ),
      };
    }
    return {
      setupScene: result.setupScene,
      updateScene: result.updateScene,
      error: null,
    };
  } catch (err) {
    return {
      setupScene: null,
      updateScene: null,
      error: err,
    };
  }
}

export function applyThreeBackground(renderer, scene, bgConfig) {
  const mode = bgConfig?.mode || 'solid';
  if (mode === 'transparent') {
    scene.background = null;
    renderer.setClearColor(0x000000, 0);
    return;
  }

  const colorHex = mode === 'greenscreen' ? '#00ff00' : bgConfig?.color || '#0b0e14';
  scene.background = new THREE.Color(colorHex);
  renderer.setClearColor(colorHex, 1);
}

export function disposeThreeScene(scene) {
  if (!scene) return;
  scene.traverse((obj) => {
    if (obj.geometry && typeof obj.geometry.dispose === 'function') {
      obj.geometry.dispose();
    }
    if (obj.material) {
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      materials.forEach((mat) => {
        if (mat && typeof mat.dispose === 'function') {
          mat.dispose();
        }
      });
    }
  });
}

/**
 * Membuat atau memperbarui session Three.js (WebGLRenderer + Scene + Camera).
 */
export function createThreeSession({
  canvas,
  existingRenderer,
  width,
  height,
  bgConfig,
  setupScene,
  updateScene,
}) {
  const renderer =
    existingRenderer ||
    new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
    });

  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
  applyThreeBackground(renderer, scene, bgConfig);

  try {
    setupScene(THREE, scene, camera, width, height);
    return {
      session: {
        renderer,
        scene,
        camera,
        updateScene,
      },
      error: null,
    };
  } catch (err) {
    disposeThreeScene(scene);
    return {
      session: null,
      error: err,
    };
  }
}

/**
 * Menjalankan 1 frame 3D secara aman: updateScene -> renderer.render.
 */
export function executeFrame3D(session, time, duration) {
  try {
    session.updateScene(THREE, session.scene, session.camera, time, duration);
    session.renderer.render(session.scene, session.camera);
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err };
  }
}

export const DEFAULT_ANIMATION_HTML_CODE = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <style>
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: transparent;
    }
    svg {
      display: block;
      width: 100%;
      height: 100%;
    }
  </style>
</head>
<body>
  <!-- Kontrak wajib: window.setFrame(time, duration) untuk animasi seamless loop -->
  <svg id="scene" viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="skyGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#060913" />
        <stop offset="55%" stop-color="#111a36" />
        <stop offset="100%" stop-color="#1d2b53" />
      </linearGradient>

      <linearGradient id="beamGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#5eead4" stop-opacity="0.72" />
        <stop offset="65%" stop-color="#38bdf8" stop-opacity="0.24" />
        <stop offset="100%" stop-color="#38bdf8" stop-opacity="0" />
      </linearGradient>

      <linearGradient id="hullGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#cbd5e1" />
        <stop offset="50%" stop-color="#64748b" />
        <stop offset="100%" stop-color="#334155" />
      </linearGradient>

      <radialGradient id="domeGrad" cx="40%" cy="35%" r="65%">
        <stop offset="0%" stop-color="#a5f3fc" stop-opacity="0.95" />
        <stop offset="60%" stop-color="#38bdf8" stop-opacity="0.7" />
        <stop offset="100%" stop-color="#0284c7" stop-opacity="0.85" />
      </radialGradient>

      <radialGradient id="moonGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#fef08a" stop-opacity="0.45" />
        <stop offset="100%" stop-color="#fef08a" stop-opacity="0" />
      </radialGradient>

      <filter id="softGlow" x="-40%" y="-40%" width="180%" height="180%">
        <feGaussianBlur stdDeviation="14" result="blur" />
        <feMerge>
          <feMergeNode in="blur" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
    </defs>

    <!-- Langit malam -->
    <rect width="1920" height="1080" fill="url(#skyGrad)" />

    <!-- Bulan & pendaran -->
    <circle cx="1520" cy="230" r="190" fill="url(#moonGlow)" />
    <circle cx="1520" cy="230" r="68" fill="#fef9c3" opacity="0.92" />

    <!-- Bintang-bintang -->
    <g id="stars"></g>

    <!-- Siluet pegunungan berlapis -->
    <path d="M0 840 L260 660 L540 790 L860 610 L1180 780 L1520 630 L1920 800 L1920 1080 L0 1080 Z" fill="#0f172a" opacity="0.82" />
    <path d="M0 910 L340 760 L720 880 L1080 730 L1460 870 L1920 750 L1920 1080 L0 1080 Z" fill="#080d1a" />

    <!-- Grup UFO -->
    <g id="ufo-group" transform="translate(960, 410)">
      <!-- Sinar traktor -->
      <polygon id="tractor-beam" points="-75,42 75,42 290,520 -290,520" fill="url(#beamGrad)" filter="url(#softGlow)" />

      <!-- Bayangan/pendaran bawah piring -->
      <ellipse cx="0" cy="36" rx="150" ry="28" fill="#2dd4bf" opacity="0.35" filter="url(#softGlow)" />

      <!-- Kubah kaca -->
      <path d="M-85,0 C-85,-72 85,-72 85,0 Z" fill="url(#domeGrad)" />

      <!-- Badan piring UFO -->
      <ellipse cx="0" cy="10" rx="195" ry="44" fill="url(#hullGrad)" />
      <ellipse cx="0" cy="18" rx="165" ry="24" fill="#1e293b" opacity="0.7" />

      <!-- Lampu-lampu perimeter -->
      <g id="ufo-lights" filter="url(#softGlow)"></g>
    </g>
  </svg>

  <script>
    (function () {
      const svgNS = 'http://www.w3.org/2000/svg';
      const starsGroup = document.getElementById('stars');
      const lightsGroup = document.getElementById('ufo-lights');
      const ufoGroup = document.getElementById('ufo-group');
      const tractorBeam = document.getElementById('tractor-beam');

      // Buat bintang deterministik
      const starNodes = [];
      for (let i = 0; i < 42; i++) {
        const x = ((i * 317) % 1860) + 30;
        const y = ((i * 193) % 580) + 30;
        const r = 1.4 + (i % 3) * 0.9;
        const c = document.createElementNS(svgNS, 'circle');
        c.setAttribute('cx', x);
        c.setAttribute('cy', y);
        c.setAttribute('r', r);
        c.setAttribute('fill', '#e2e8f0');
        starsGroup.appendChild(c);
        starNodes.push({ el: c, phase: (i / 42) * Math.PI * 2 });
      }

      // Buat 9 lampu UFO
      const lightNodes = [];
      const lightCount = 9;
      for (let i = 0; i < lightCount; i++) {
        const c = document.createElementNS(svgNS, 'circle');
        c.setAttribute('r', '7');
        lightsGroup.appendChild(c);
        lightNodes.push(c);
      }

      window.setFrame = function (time, duration) {
        // CYCLE_SECONDS mengatur kecepatan siklus; duration hanya menentukan panjang video
        const CYCLE_SECONDS = 5;
        const progress = (time % CYCLE_SECONDS) / CYCLE_SECONDS;
        const tau = Math.PI * 2;
        const angle = progress * tau;

        // Gerak melayang & miring halus (seamless loop)
        const hoverY = 395 + Math.sin(angle) * 28;
        const hoverX = 960 + Math.sin(angle * 2) * 36;
        const tilt = Math.sin(angle) * 4.5;
        ufoGroup.setAttribute(
          'transform',
          'translate(' + hoverX.toFixed(2) + ', ' + hoverY.toFixed(2) + ') rotate(' + tilt.toFixed(2) + ')'
        );

        // Denyut sinar traktor
        const beamOpacity = 0.55 + 0.35 * Math.sin(angle * 2);
        tractorBeam.setAttribute('opacity', beamOpacity.toFixed(3));

        // Bintang berkelip
        for (let i = 0; i < starNodes.length; i++) {
          const op = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(angle * 2 + starNodes[i].phase));
          starNodes[i].el.setAttribute('opacity', op.toFixed(3));
        }

        // Lampu perimeter berputar
        for (let i = 0; i < lightCount; i++) {
          const t = ((i / lightCount) + progress * 2) % 1;
          const lx = Math.cos(t * tau) * 145;
          const ly = 12 + Math.sin(t * tau) * 18;
          const active = Math.sin(t * tau) > -0.2;
          lightNodes[i].setAttribute('cx', lx.toFixed(2));
          lightNodes[i].setAttribute('cy', ly.toFixed(2));
          lightNodes[i].setAttribute('fill', i % 2 === 0 ? '#5eead4' : '#f472b6');
          lightNodes[i].setAttribute('opacity', active ? '0.95' : '0.2');
        }
      };
    })();
  </script>
</body>
</html>
`;

/**
 * Memuat HTML/SVG ke dalam iframe sandbox dan memverifikasi window.setFrame(time, duration).
 */
export function loadHtmlFrame(iframe, htmlCode) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      iframe.removeEventListener('load', onLoad);
      resolve(result);
    };

    const onLoad = () => {
      try {
        const win = iframe.contentWindow;
        if (!win || typeof win.setFrame !== 'function') {
          finish({
            ok: false,
            error: new Error(
              'Fungsi global window.setFrame(time, duration) tidak ditemukan di kode HTML/SVG.'
            ),
          });
          return;
        }
        finish({ ok: true, error: null });
      } catch (err) {
        finish({ ok: false, error: err });
      }
    };

    iframe.addEventListener('load', onLoad, { once: true });
    iframe.srcdoc = htmlCode;
  });
}

export function executeFrameHtml(iframe, time, duration) {
  try {
    const win = iframe.contentWindow;
    if (!win || typeof win.setFrame !== 'function') {
      return {
        ok: false,
        error: new Error('window.setFrame(time, duration) tidak tersedia.'),
      };
    }
    win.setFrame(time, duration);
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err };
  }
}

function buildSvgDataUrlFromIframe(doc, width, height) {
  const bodyChildren = Array.from(doc.body?.children || []).filter(
    (el) => !['script', 'style'].includes(el.tagName.toLowerCase())
  );

  const serializer = new XMLSerializer();

  // Jalur cepat & tajam jika konten utama adalah 1 elemen <svg>
  if (
    bodyChildren.length === 1 &&
    bodyChildren[0].tagName.toLowerCase() === 'svg'
  ) {
    const svgClone = bodyChildren[0].cloneNode(true);
    svgClone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    svgClone.setAttribute('width', String(width));
    svgClone.setAttribute('height', String(height));

    const styles = Array.from(doc.querySelectorAll('style'));
    if (styles.length > 0) {
      const defs =
        svgClone.querySelector('defs') ||
        svgClone.insertBefore(
          doc.createElementNS('http://www.w3.org/2000/svg', 'defs'),
          svgClone.firstChild
        );
      styles.forEach((st) => {
        const clonedStyle = doc.createElementNS(
          'http://www.w3.org/2000/svg',
          'style'
        );
        clonedStyle.textContent = st.textContent;
        defs.appendChild(clonedStyle);
      });
    }

    const svgText = serializer.serializeToString(svgClone);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
  }

  // Fallback <foreignObject> untuk HTML + CSS + SVG campuran
  const docClone = doc.documentElement.cloneNode(true);
  docClone.querySelectorAll('script').forEach((s) => s.remove());
  const xhtml = serializer.serializeToString(docClone);
  const wrappedSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${xhtml}</foreignObject></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(wrappedSvg)}`;
}

export async function rasterizeIframeToCanvas(iframe, ctx, width, height, bgConfig) {
  const doc = iframe.contentDocument;
  if (!doc) {
    throw new Error('Dokumen iframe tidak dapat diakses.');
  }

  paintBackground(ctx, width, height, bgConfig);

  const dataUrl = buildSvgDataUrlFromIframe(doc, width, height);
  const img = new Image();
  img.width = width;
  img.height = height;

  await new Promise((resolve, reject) => {
    img.onload = () => {
      img.onload = null;
      img.onerror = null;
      resolve();
    };
    img.onerror = () => {
      img.onload = null;
      img.onerror = null;
      reject(new Error('Gagal merasterisasi DOM/SVG ke canvas export.'));
    };
    img.src = dataUrl;
  });

  if (typeof img.decode === 'function') {
    try {
      await img.decode();
    } catch {
      // Sudah ter-load via onload
    }
  }

  ctx.drawImage(img, 0, 0, width, height);
  img.src = '';
}
