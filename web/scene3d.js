// Metropolis Syndicate · Wave 09 Interactive 3D Board, Buildings, Ambient City & Camera Rig (09.5 & 09.6)
// Uses locally vendored Three.js r180 (globalThis.THREE_BUNDLE) with zero runtime CDN calls.
// Strictly presentation-only: never mutates game state or dispatches commands directly.
(function initMetropolisScene3D(globalScope) {
  'use strict';

  const PI = Math.PI;
  const HOME_ANGLE = -0.54;
  const HOME_ELEV = 0.815;
  const TOP_ELEV = PI / 2 - 1e-5;

  // Exact clockwise 32-tile perimeter mapping matching engine/map.ts & tileGridPosition:
  // 0..8 top (L->R), 9..16 right (T->B), 17..24 bottom (R->L), 25..31 left (B->T).
  function parcelCoord(i) {
    if (i <= 8) return [i - 4, -4, 0];
    if (i <= 16) return [4, i - 12, 1];
    if (i <= 24) return [20 - i, 4, 2];
    return [-4, 28 - i, 3];
  }

  function plotWorld(i) {
    const [gx, gz, side] = parcelCoord(i);
    return [gx * 2.08, gz * 2.08, (side * PI) / 2];
  }

  function pad2(i) {
    return i < 10 ? '0' + i : String(i);
  }

  function clamp(n, a, b) {
    return Math.max(a, Math.min(b, n));
  }

  function createBoard3D(options) {
    const {
      canvas,
      mapOverlay,
      hoverHint,
      onSelectTile,
      onBackgroundClick,
      onCameraChange,
      onMotionChange,
      onWebglFallback,
      getTileTooltip,
      isSheetOpen,
      onCloseSheet,
      getInspectorHeight,
    } = options;

    const T = globalScope.THREE_BUNDLE;
    const Avatars = globalScope.MetropolisAvatars;

    let renderer = null;
    let scene = null;
    let cam = null;
    let ray = null;
    let disposed = false;

    if (T && canvas) {
      try {
        renderer = new T.WebGLRenderer({
          canvas,
          antialias: true,
          alpha: true,
          preserveDrawingBuffer: true,
        });
      } catch {
        renderer = null;
      }
    }

    if (!renderer) {
      globalScope.document?.body?.classList?.add('noGPU');
      if (typeof onWebglFallback === 'function') onWebglFallback('unavailable');
    }

    // Mutable camera & animation state (strictly independent of game clock & replay).
    let width = globalScope.innerWidth || 1280;
    let height = globalScope.innerHeight || 800;
    let zoom = 1;
    let angle = HOME_ANGLE;
    let elev = HOME_ELEV;
    let px = 30;
    let overhead = false;
    let beforeTop = null;
    let beforeFocus = null;
    let selectedTile = -1;
    let keyboardCursor = -1;
    let flyId = 0;
    let flying = false;
    let dirty = false;
    let ownershipOverlay = false;
    let highlightTiles = new Set();
    let actionableTiles = new Set();
    let latestView = null;
    let latestViewerId = null;

    const reduceQuery =
      typeof globalScope.matchMedia === 'function'
        ? globalScope.matchMedia('(prefers-reduced-motion: reduce)')
        : { matches: false };
    let motion = !reduceQuery.matches;
    let motionRunning = false;
    let motionTime = 0;
    let lastAnimMs = 0;

    // Three.js scene objects & resource pools for clean reuse and disposal.
    const geoCache = new Map();
    const colorCache = new Map();
    const lotGroups = new Array(32).fill(null);
    const lotSignatures = new Array(32).fill('');
    const ghostGroups = new Array(32).fill(null);
    const ghostSignatures = new Array(32).fill('');
    const traffic = [];
    let riverBoat = null;
    let markerGroup = null;
    let highlightGroup = null;
    let cityGroup = null;
    let floorMesh = null;
    let floorTex = null;
    let materials = [];

    const vec = T ? (...args) => new T.Vector3(...args) : (x = 0, y = 0, z = 0) => ({ x, y, z, clone() { return { ...this }; }, copy(o) { this.x = o.x; this.y = o.y; this.z = o.z; return this; }, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } });
    const pan = vec();
    const camX = vec();
    const camY = vec();

    // Shared scratch math objects when WebGL is active.
    let mat4, normMat, pt, nrm, quat, euler, tmpV, tmpS, unitCube;
    let buildBlocks, buildFrame, seed = 11;
    const rnd = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);

    const snow = '#fffdf5';
    const cream = '#fff0d3';
    const clay = '#ed6c42';
    const coal = '#203855';
    const glass = '#466883';
    const slate = '#89a1b3';
    const jade = '#338679';
    const sun = '#ffb136';
    const sea = '#49c3d9';

    function getGeo(key, fn) {
      if (!geoCache.has(key)) {
        let g = fn();
        if (g.index) g = g.toNonIndexed();
        geoCache.set(key, g);
      }
      return geoCache.get(key);
    }

    function startGroup(x = 0, z = 0, rotY = 0, y = 0) {
      buildFrame = new T.Group();
      buildFrame.position.set(x, y, z);
      buildFrame.rotation.y = -rotY;
      scene.add(buildFrame);
      buildBlocks = [
        { pos: [], nor: [], col: [] },
        { pos: [], nor: [], col: [] },
        { pos: [], nor: [], col: [] },
      ];
    }

    function finishGroup() {
      buildBlocks.forEach(({ pos, nor, col }, idx) => {
        if (!pos.length) return;
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
        g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
        g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
        g.computeBoundingSphere();
        const m = new T.Mesh(g, materials[idx]);
        m.castShadow = idx === 0;
        m.receiveShadow = idx === 0;
        buildFrame.add(m);
      });
      return buildFrame;
    }

    function disposeGroup(group) {
      if (!group) return;
      if (group.parent) group.parent.remove(group);
      for (const child of group.children) {
        if (child.geometry && typeof child.geometry.dispose === 'function') {
          child.geometry.dispose();
        }
      }
    }

    function addShape(g, x, y, z, w, h2, d, c, ry = 0, rx = 0, rz = 0, ao = 0.12, bucket = 0) {
      const b = buildBlocks[bucket];
      const p = g.attributes.position;
      const n = g.attributes.normal;
      mat4.compose(
        tmpV.set(x, y, z),
        quat.setFromEuler(euler.set(rx, ry, rz, 'YXZ')),
        tmpS.set(w, h2, d),
      );
      normMat.getNormalMatrix(mat4);
      if (!colorCache.has(c)) colorCache.set(c, new T.Color(c));
      const co = colorCache.get(c);
      for (let k = 0; k < p.count; k++) {
        pt.fromBufferAttribute(p, k).applyMatrix4(mat4);
        nrm.fromBufferAttribute(n, k).applyMatrix3(normMat).normalize();
        b.pos.push(pt.x, pt.y, pt.z);
        b.nor.push(nrm.x, nrm.y, nrm.z);
        const kL = bucket !== 0 ? 1 : 1 - ao * Math.max(0, 0.5 - p.getY(k));
        b.col.push(co.r * kL, co.g * kL, co.b * kL);
      }
    }

    function box(x, y, z, w, h2, d, c, a = 0, rx = 0, rz = 0, ao = 0.14, bucket = 0) {
      addShape(unitCube, x, y, z, w, h2, d, c, a, rx, rz, ao, bucket);
    }

    function soft(x, y, z, w, h2, d, c, r = 0.04, a = 0) {
      const key = [w, h2, d, r].join('/');
      addShape(
        getGeo(key, () => new T.RoundedBoxGeometry(w, h2, d, 1, r)),
        x, y, z, 1, 1, 1, c, a, 0, 0, 0.06, 0,
      );
    }

    function cy(x, y, z, r, h2, c, r2 = r, count = 16, a = 0, rx = 0, rz = 0, bucket = 0) {
      addShape(
        getGeo(['c', r2 / r, count].join(), () => new T.CylinderGeometry(r2 / r, 1, 1, count)),
        x, y, z, r, h2, r, c, a, rx, rz, 0.22, bucket,
      );
    }

    function leaf(x, y, z, a, h2, b, c, r = 0) {
      addShape(
        getGeo('tree', () => new T.IcosahedronGeometry(1, 1)),
        x, y, z, a, h2, b, c, r, 0.35, 0.1, 0.28, 0,
      );
    }

    function rod(x, y, z, x1, y1, z1, r, c) {
      const dx = x1 - x;
      const dy = y1 - y;
      const dz = z1 - z;
      const len = Math.hypot(dx, dy, dz);
      box((x + x1) / 2, (y + y1) / 2, (z + z1) / 2, r, len, r, c, Math.atan2(dx, dz), Math.acos(dy / len));
    }

    function blobShadow(x, y, z, w, d, a = 0) {
      addShape(
        getGeo('blob', () => new T.CircleGeometry(1, 16)),
        x, y, z, w, d, 1, '#324656', a, -PI / 2, 0, 0, 1,
      );
    }

    function shrub(x, y, z, h2, type = 0) {
      const green = ['#76b469', '#53965b', '#4d9c77', '#b4d46c', '#328766', '#84c655', '#56a676'][Math.floor(rnd() * 7)];
      cy(x, y + h2 * 0.24, z, h2 * 0.046, h2 * 0.42, '#88603f', h2 * 0.044, 6);
      if (type === 1) {
        cy(x, y + h2 * 0.63, z, h2 * 0.25, h2 * 0.85, green, 0.012, 8);
        cy(x, y + h2 * 0.86, z, h2 * 0.178, h2 * 0.55, green, 0.007, 8);
      } else {
        const r = type === 2 ? 0.18 : 0.29;
        leaf(x, y + h2 * 0.65, z, h2 * r, h2 * 0.36, h2 * r, green, rnd() * 5);
      }
      blobShadow(x, y + 0.008, z, h2 * 0.32, h2 * 0.26);
    }

    function carModel(x, y, z, c, a = 0) {
      const cp = (dx, dy, w, h2, d, color) =>
        box(x + dx * Math.cos(a), y + dy, z - dx * Math.sin(a), w, h2, d, color, a);
      cp(0, 0.055, 0.38, 0.073, 0.157, c);
      cp(-0.015, 0.112, 0.216, 0.065, 0.146, coal);
      cp(-0.023, 0.144, 0.162, 0.012, 0.15, c);
      for (const k of [-1, 1]) cp(k * 0.12, 0.033, 0.055, 0.058, 0.166, coal);
    }

    function houseModel(x, z, y, stories = 1, w = 0.91, d = 0.78, roof = clay) {
      const h2 = 0.44 * stories;
      box(x, y + h2 / 2, z, w, h2, d, snow);
      for (let k = 0; k < stories; k++) {
        const yy = y + 0.24 + k * 0.43;
        for (const i of [-1, 1]) {
          for (const j of [-1, 1]) {
            box(x + j * w * 0.305, yy, z + i * (d / 2 + 0.003), w * 0.167, 0.19, 0.02, glass);
            box(x + i * (w / 2 + 0.004), yy, z + j * 0.19, 0.018, 0.175, 0.13, glass);
          }
          box(x, yy - 0.035, z + i * (d / 2 + 0.014), 0.145, 0.3, 0.03, k ? glass : '#a36a47');
        }
      }
      for (const i of [-1, 1]) {
        box(x + i * (w * 0.25 + 0.016), y + h2 + 0.139, z, w * 0.63, 0.073, d + 0.123, roof, 0, 0, -i * 0.51);
        for (let k = 0; k < 4; k++) {
          box(x + i * (w * 0.25 + 0.016), y + h2 + 0.172, z + (k - 1.5) * 0.23, w * 0.613, 0.012, 0.012, '#fbbb8f', 0, 0, -i * 0.51);
        }
      }
      for (let j = 0; j < 8; j++) box(x, y + h2 + 0.019 + j * 0.032, z, w * (1 - j / 8), 0.036, d, snow);
      box(x + w * 0.305, y + h2 + 0.232, z - 0.18, 0.115, 0.365, 0.12, cream);
      box(x + w * 0.305, y + h2 + 0.426, z - 0.18, 0.135, 0.04, 0.14, clay);
    }

    function towerModel(x, z, y, w, d, h2, c, mode = 0) {
      const dark = mode === 1 ? '#4c8798' : mode === 2 ? '#426382' : '#507387';
      const levels = Math.max(2, Math.round(h2 / 0.315));
      box(x, y + h2 / 2, z, w, h2, d, dark, 0, 0, 0, 0.29);
      for (let l = 1; l <= levels; l++) {
        const yy = y + ((l - 0.12) * h2) / levels;
        box(x, yy, z, w + 0.026, mode === 1 ? 0.025 : 0.076, d + 0.026, c);
      }
      const slots = mode === 1 ? 6 : 4;
      for (let k = 0; k <= slots; k++) {
        for (const side of [-1, 1]) {
          const t = k / slots - 0.5;
          const bw = mode === 1 ? 0.018 : 0.052;
          box(x + t * w, y + h2 / 2, z + side * (d / 2 + 0.012), bw, h2, 0.048, c);
          box(x + side * (w / 2 + 0.012), y + h2 / 2, z + t * d, 0.048, h2, bw, c);
        }
      }
      box(x, y + h2 + 0.035, z, w + 0.074, 0.078, d + 0.074, c);
      box(x, y + h2 + 0.074, z, w * 0.85, 0.018, d * 0.85, '#b3c0c6');
      box(x - w * 0.139, y + h2 + 0.121, z, w * 0.405, 0.11, d * 0.49, snow);
      for (const k of [-1, 1]) cy(x + w * 0.227, y + h2 + 0.123, z + k * 0.126, 0.081, 0.08, slate, 0.081, 10);
    }

    // Distinct models for Industrial levels 1, 2, and 3 (09.6).
    function factoryModel(level) {
      if (level <= 1) {
        box(0, 0.28, 0.1, 1.02, 0.48, 0.86, '#e8a27c');
        for (let j = -1; j <= 0; j++) {
          box(j * 0.44 + 0.22, 0.59, 0.1, 0.46, 0.07, 0.9, snow, 0, 0, -0.38);
          box(j * 0.44 + 0.22, 0.53, 0.1, 0.36, 0.11, 0.84, glass);
        }
        cy(0.32, 0.52, -0.36, 0.11, 0.96, clay, 0.075, 12);
        cy(0.32, 0.82, -0.36, 0.09, 0.08, snow, 0.085, 12);
        cy(0.32, 1.01, -0.36, 0.078, 0.012, coal);
        box(0, 0.29, 0.54, 0.36, 0.2, 0.02, coal);
        return;
      }
      box(0, 0.36, 0.1, 1.18, 0.64, 0.97, level >= 3 ? '#dc8c64' : '#e8a27c');
      for (let j = -1; j < 2; j++) {
        box(j * 0.39, 0.761, 0.1, 0.46, 0.08, 1.03, snow, 0, 0, -0.42);
        box(j * 0.39, 0.694, 0.1, 0.37, 0.135, 0.955, glass);
        box(j * 0.4, 0.425, 0.59, 0.298, 0.16, 0.02, coal);
      }
      for (const k of [-1, 1]) {
        const stackH = level >= 3 ? 1.56 : 1.217;
        cy(0.38 * k, 0.04 + stackH / 2, -0.428, 0.126, stackH, clay, 0.079, 12);
        for (let l = 0; l < (level >= 3 ? 3 : 2); l++) {
          cy(0.38 * k, 0.894 + l * 0.23, -0.428, 0.101, 0.091, snow, 0.092, 12);
        }
        cy(0.38 * k, 0.05 + stackH, -0.428, 0.085, 0.012, coal);
      }
      for (let k = 0; k < 4; k++) box(0.6, 0.413, k * 0.21 - 0.19, 0.029, 0.2, 0.134, glass);
      if (level >= 3) {
        // Silo & elevated industrial gantry for Level 3 complex.
        cy(-0.56, 0.44, -0.4, 0.22, 0.8, slate, 0.22, 14);
        cy(-0.56, 0.86, -0.4, 0.23, 0.06, snow, 0.16, 14);
        box(0, 0.92, -0.42, 0.86, 0.08, 0.14, coal);
      }
    }

    // Distinct models for Civic corners 0 (City Hall), 8 (Central Bank), 16 (Courthouse), 24 (City Plaza).
    function civicModel(i) {
      const c = i === 8 ? '#bb705b' : snow;
      for (let k = 0; k < 3; k++) {
        box(0, 0.08 + k * 0.066, 0, 1.61 - k * 0.137, 0.088, 1.35 - k * 0.123, snow);
      }
      if (i === 16) {
        towerModel(-0.253, -0.081, 0.19, 0.688, 0.927, 1.489, '#bdd0dc', 1);
        towerModel(0.377, 0.131, 0.19, 0.548, 0.647, 0.953, snow, 2);
        return;
      }
      box(0, 0.567, 0, 0.98, 0.751, 0.679, c);
      for (const s of [-1, 1]) {
        for (let j = 0; j < 5; j++) {
          cy((j - 2) * 0.274, 0.588, 0.456 * s, 0.061, 0.732, snow, 0.052, 10);
          if (j < 4) box(s * 0.501, 0.573, (j - 1.5) * 0.179, 0.018, 0.372, 0.1, glass);
        }
      }
      box(0, 0.953, 0, 1.43, 0.121, 1.13, cream);
      box(0, 1.054, 0, 1.391, 0.086, 1.08, slate);
      if (i === 8) {
        cy(0, 1.173, 0, 0.401, 0.199, snow);
        leaf(0, 1.222, 0, 0.407, 0.469, 0.407, jade);
        cy(0, 1.77, 0, 0.06, 0.29, sun, 0.008);
      } else if (i === 0) {
        for (let k = 0; k < 6; k++) {
          box(0, 1.123 + k * 0.054, 0, 1.394 - 0.219 * k, 0.057, 1.047, snow);
        }
      } else {
        box(0, 1.126, 0, 1.054, 0.12, 0.88, glass);
        box(0, 1.226, 0, 0.747, 0.108, 0.585, snow);
      }
    }

    // Transit Hubs 4, 12, 20, 28 (active vs inactive/unowned distinction).
    function stationModel(active) {
      const canopy = active ? '#4a7f9d' : '#94a3b8';
      const stripe = active ? sun : '#cbd5e1';
      for (const side of [-1, 1]) {
        box(0, 0.117, 0.32 * side, 1.65, 0.076, 0.34, slate);
        box(0, 0.277, 0.32 * side, 1.416, 0.29, 0.266, snow);
        box(0, 0.291, 0.32 * side, 1.44, 0.127, 0.273, glass);
        box(0, 0.424, 0.32 * side, 1.412, 0.041, 0.28, stripe);
        for (const k of [-1, 1]) cy(k * 0.449, 0.39, side * 0.55, 0.038, 0.668, glass);
        box(0, 0.711, side * 0.277, 1.453, 0.071, 0.611, canopy, 0, side * 0.226);
      }
      cy(0, 0.85, 0, 0.17, 0.083, active ? '#fab447' : '#cbd5e1', 0.17, 20, 0, PI / 2);
      box(0, 0.86, 0.047, 0.023, 0.136, 0.016, coal);
    }

    // Parks levels 1 and 2 (09.6).
    function parkModel(level) {
      const treeCount = level >= 2 ? 9 : 6;
      for (let k = 0; k < treeCount; k++) {
        const a = k * 2.399;
        const rad = level >= 2 ? 0.66 : 0.62;
        shrub(Math.cos(a) * rad, 0.053, Math.sin(a) * (rad * 0.9), 0.46 + rnd() * (level >= 2 ? 0.62 : 0.45), k % 3);
      }
      cy(0, 0.082, 0, level >= 2 ? 0.48 : 0.39, 0.101, snow, level >= 2 ? 0.49 : 0.4, 24);
      cy(0, 0.139, 0, level >= 2 ? 0.4 : 0.32, 0.03, sea, level >= 2 ? 0.4 : 0.32, 24);
      cy(0, 0.233, 0, 0.06, 0.221, snow);
      cy(0, 0.36, 0, 0.191, 0.05, snow);
      if (level >= 2) {
        // Tiered fountain crown + park pavilion columns for P2.
        cy(0, 0.48, 0, 0.045, 0.18, snow);
        cy(0, 0.58, 0, 0.12, 0.04, cream);
        for (let k = 0; k < 4; k++) {
          const ang = (k * PI) / 2 + PI / 4;
          cy(Math.cos(ang) * 0.42, 0.3, Math.sin(ang) * 0.42, 0.032, 0.36, cream, 0.032, 8);
        }
        cy(0, 0.52, 0, 0.46, 0.06, '#5a9c74', 0.1, 8);
      }
    }

    function buildResidential(i, level) {
      box(0, 0.052, 0.646, 0.212, 0.018, 0.444, cream);
      const roofCol = [clay, '#f48b56', clay, '#4e81ae'][i % 4];
      if (level <= 2) {
        houseModel(0.066, 0.049, 0.037, level, 0.94, 0.79, roofCol);
        shrub(-0.614, 0.069, 0.376, 0.652);
        shrub(0.665, 0.065, -0.499, 0.748, 2);
      } else {
        // Level 3: terraced residential apartment building with pitched penthouse roof.
        houseModel(0.02, 0.02, 0.037, 3, 1.08, 0.88, '#4e81ae');
        box(-0.56, 0.36, 0.22, 0.28, 0.56, 0.58, cream);
        box(-0.56, 0.67, 0.22, 0.32, 0.06, 0.62, roofCol);
        shrub(-0.62, 0.069, -0.46, 0.66, 1);
        shrub(0.68, 0.065, -0.48, 0.72, 2);
      }
    }

    function buildCommercial(i, level) {
      const h = level === 1 ? 0.74 : level === 2 ? 1.38 : 1.95;
      const w = level >= 3 ? 1.12 : 1.019;
      const d = level >= 3 ? 0.94 : 0.852;
      towerModel(-0.08, -0.02, 0.052, w, d, h, level >= 3 ? '#eaf2f8' : snow, level >= 3 ? 1 : i % 2 ? 0 : 1);
      if (level >= 3) {
        // Setback upper pavilion & skyline accent for C3 (kept well below center landmark spire).
        towerModel(-0.08, -0.02, 0.052 + h + 0.08, 0.66, 0.58, 0.42, cream, 2);
        cy(-0.08, 0.052 + h + 0.66, -0.02, 0.035, 0.28, sun, 0.012, 8);
      }
      for (let l = 0; l < 7; l++) {
        box((l - 3) * 0.148 - 0.08, 0.36, 0.535, 0.146, 0.046, 0.219, l % 2 ? snow : clay, 0, 0.226);
      }
      shrub(0.64, 0.064, 0.46, 0.561, 2);
      shrub(0.62, 0.064, -0.476, 0.524, 2);
    }

    function buildTileMesh(tile, playerOrder, isActionable, isFiltered) {
      const i = tile.index;
      seed = 256 + i * 61;
      startGroup(...plotWorld(i));

      const bType = tile.building ? tile.building.type : '';
      const bLevel = tile.building ? tile.building.level : 0;
      const isCorner = tile.kind === 'corner';
      const isHub = tile.kind === 'hub';
      const controllerId = tile.ownerCEO;
      const bankOwned =
        !isCorner &&
        controllerId === null &&
        tile.bankShares > 0;
      const ownerColor = controllerId
        ? (Avatars ? Avatars.getSeatToken(playerOrder, controllerId).color : '#1d4ed8')
        : bankOwned
          ? '#475569'
          : null;

      const grass = !isCorner && !isHub && (!bType || bType === 'P' || bType === 'R');
      const padColor = isFiltered
        ? '#bfdbfe'
        : isActionable
          ? '#d5e5ff'
          : bankOwned
            ? '#e2e8f0'
            : '#f8fafb';
      const lawnColor = grass
        ? isActionable
          ? '#a5c5ff'
          : bType
            ? '#a1ce88'
            : '#c8dbac'
        : '#d6dee0';

      soft(0, -0.168, 0, 2.006, 0.334, 2.006, padColor, 0.068);
      soft(0, 0.018, 0, 1.799, 0.045, 1.63, lawnColor, 0.021);

      // Inset controller edge strip on both vertical outer rim and inner top lip (09.5).
      if (ownerColor) {
        soft(0, -0.109, -1, 1.201, 0.119, 0.024, ownerColor, 0.01);
        soft(0, 0.045, -0.836, 1.11, 0.031, 0.157, ownerColor, 0.012);
      }

      // Distinct acting CEO accent bar when a hired/locked CEO manages the tile.
      if (tile.actingCEO && tile.actingCEO !== tile.ownerCEO) {
        const ceoColor = Avatars ? Avatars.getSeatToken(playerOrder, tile.actingCEO).color : '#0f766e';
        soft(0, 0.056, 0.82, 0.84, 0.032, 0.12, ceoColor, 0.01);
      }

      // Public escrow build lock indicator (strictly from public buildContractLockedUntilStep2 projection).
      if (tile.buildContractLockedUntilStep2) {
        soft(0, 0.072, 0.82, 0.42, 0.036, 0.14, '#d97706', 0.01);
      }

      if (isCorner) {
        civicModel(i);
      } else if (isHub) {
        stationModel(Boolean(tile.ownerCEO || tile.bankShares > 0));
      } else if (bType === 'P') {
        parkModel(bLevel);
      } else if (bType === 'R') {
        buildResidential(i, bLevel);
      } else if (bType === 'I') {
        factoryModel(bLevel);
        shrub(-0.686, 0.063, 0.486, 0.377);
      } else if (bType === 'C') {
        buildCommercial(i, bLevel);
      } else {
        // Undeveloped bare land: survey corner markers + greenery.
        const edge = isActionable ? '#1d4ed8' : bankOwned ? '#475569' : snow;
        for (const d of [-1, 1]) {
          for (const e of [-1, 1]) {
            box(d * 0.553, 0.057, e * 0.613, 0.324, 0.015, 0.039, edge);
            box(d * 0.692, 0.057, e * 0.471, 0.039, 0.015, 0.298, edge);
          }
        }
        shrub(i % 2 ? 0.506 : -0.506, 0.05, -0.383, 0.412, i % 3);
        for (let j = 0; j < 3; j++) {
          leaf(-0.48 + j * 0.145, 0.069, 0.376 + Math.sin(j * 4) * 0.068, 0.08, 0.065, 0.081, '#81ad65');
        }
      }

      const grp = finishGroup();
      grp.userData.tile = i;
      return grp;
    }

    // Translucent viewer-only ghost volume for own pending builds/upgrades (strictly private, 09.6).
    function buildPendingGhostMesh(tileIndex, order) {
      startGroup(...plotWorld(tileIndex));
      const bType = order.buildingType || 'R';
      const color = '#2563eb';
      if (bType === 'P') {
        cy(0, 0.28, 0, 0.55, 0.42, '#0ea5e9', 0.55, 16, 0, 0, 0, 2);
      } else if (bType === 'I') {
        box(0, 0.46, 0.05, 1.16, 0.72, 0.96, color, 0, 0, 0, 0, 2);
        cy(0.36, 0.88, -0.4, 0.12, 0.9, '#38bdf8', 0.09, 10, 0, 0, 0, 2);
      } else if (bType === 'C') {
        box(0, 0.68, 0, 1.04, 1.24, 0.88, color, 0, 0, 0, 0, 2);
      } else {
        box(0, 0.44, 0, 0.98, 0.74, 0.82, color, 0, 0, 0, 0, 2);
      }
      // Corner beacon frame indicating pending (unsettled) state.
      for (const s of [-1, 1]) {
        box(s * 0.84, 0.09, 0, 0.06, 0.1, 1.66, '#0284c7', 0, 0, 0, 0, 2);
        box(0, 0.09, s * 0.84, 1.66, 0.1, 0.06, '#0284c7', 0, 0, 0, 0, 2);
      }
      const grp = finishGroup();
      grp.userData.tile = tileIndex;
      grp.userData.isGhost = true;
      return grp;
    }

    function placeCityTraffic(t) {
      if (!renderer || !riverBoat) return;
      traffic.forEach((carObj, i) => {
        const lane = i % 2;
        const r = lane ? 0.544 : 0.865;
        const l = 6.18;
        const len = l * 2 + (r * PI) / 2;
        const u = (((i >> 1) * len * 0.5 + len * 0.13 + t * (lane ? -0.715 : 0.824) + 4 * len * 1e6) % (4 * len));
        const quarter = Math.floor(u / len);
        const s = u - quarter * len;
        const turn2 = Math.max(0, (s - 2 * l) / r);
        const x = s < l * 2 ? s - l : l + r * Math.sin(turn2);
        const z = -l - r * Math.cos(turn2);
        const a2 = (quarter * PI) / 2;
        carObj.position.set(x * Math.cos(a2) - z * Math.sin(a2), 0.062, x * Math.sin(a2) + z * Math.cos(a2));
        carObj.rotation.y = -a2 - turn2 + lane * PI;
      });
      const a = t * 0.144 - 0.3;
      riverBoat.position.set(2.39 * Math.sin(a), Math.sin(t * 1.5) * 0.008, 2.033 - 0.665 * Math.cos(a));
      riverBoat.rotation.y = -Math.atan2(0.665 * Math.sin(a), 2.39 * Math.cos(a));
    }

    function buildCenterCity() {
      seed = 11;
      startGroup();
      soft(0, -0.45, 0, 18.89, 0.402, 18.89, '#aabccf', 0.18);
      soft(0, -0.316, 0, 18.91, 0.28, 18.91, '#f5f8ff', 0.137);
      soft(0, -0.081, 0, 14.59, 0.259, 14.59, '#9eafc3', 0.09);
      soft(0, 0.048, 0, 12.981, 0.1, 12.981, '#edf1ed', 0.047);
      for (let j = 0; j < 4; j++) {
        for (let k = -12; k <= 12; k++) {
          const x = k * 0.541;
          let z = 6.887;
          if (j > 1) z = -z;
          if (k % 6 !== 3 && k % 6 !== -3) {
            box(j % 2 ? z : x, 0.055, j % 2 ? x : z, j % 2 ? 0.033 : 0.256, 0.012, j % 2 ? 0.256 : 0.033, snow);
          } else {
            for (let l = -2; l <= 2; l++) {
              box(j % 2 ? z : x + l * 0.113, 0.055, j % 2 ? x + l * 0.113 : z, j % 2 ? 0.531 : 0.066, 0.014, j % 2 ? 0.066 : 0.531, snow);
            }
          }
        }
      }
      soft(0, 0.115, 0, 12.943, 0.066, 12.954, sea, 0.03);
      for (const [zc, d] of [[-2.923, 7.06], [4.936, 3.027]]) {
        soft(0, 0.16, zc, 12.918, 0.327, d, '#c4cbd0', 0.092);
        soft(0, 0.328, zc, 12.865, 0.073, d - 0.037, '#c2da96', 0.034);
        for (const ss of [-1, 1]) {
          box(0, 0.366, zc + (d / 2 - 0.19) * ss, 12.697, 0.041, 0.349, '#fff6e1');
          box(ss * 6.208, 0.368, zc, 0.315, 0.054, d - 0.14, cream);
        }
      }
      for (let j = 0; j < 49; j++) {
        const x = (rnd() - 0.5) * 12.47;
        const z = 1.06 + rnd() * 2.004;
        box(x, 0.155, z, 0.058 + rnd() * 0.368, 0.013, 0.021, j % 4 ? '#95e5eb' : '#35a2bd');
      }
      const y = 0.38;
      for (const x of [-3.97, 3.97]) {
        box(x, y, -2.91, 0.62, 0.032, 6.79, '#9eafc2');
        box(x, y, 4.892, 0.62, 0.033, 2.94, '#9eafc2');
        for (let k = -11; k <= 11; k++) {
          const z = k * 0.531;
          if (z < 0.63 || z > 3.48) box(x, 0.4, z, 0.026, 0.012, 0.21, snow);
        }
        box(x, 0.388, 2.103, 0.87, 0.199, 3.305, snow);
        box(x, 0.495, 2.103, 0.73, 0.026, 3.255, '#8f9da9');
        for (let i = -1; i <= 1; i++) {
          box(x, 0.261, 2.103 + i * 1.205, 0.727, 0.335, 0.141, cream);
          carModel(x + 0.167 * (i ? 1 : -1), 0.51, 2.108 + i * 0.99, i === 0 ? clay : snow, PI / 2);
        }
        for (const side of [-1, 1]) {
          const xx = x + side * 0.424;
          const col = x < 0 ? snow : '#e35d3b';
          box(xx, 0.565, 2.096, 0.073, 0.129, 3.312, col);
          if (x > 0) {
            for (let j = 0; j < 16; j++) {
              const t = j / 16;
              const yy = (t2) => 0.61 + 0.737 * Math.sin(t2 * PI);
              rod(xx, yy(t), 0.47 + t * 3.254, xx, yy(t + 0.0625), 0.47 + (t + 0.0625) * 3.254, 0.077, col);
              box(xx, (yy(t) + 0.56) / 2, 0.47 + t * 3.254, 0.024, yy(t) - 0.56, 0.026, col);
            }
          }
        }
      }
      soft(0, 0.381, -2.694, 6.62, 0.108, 5.437, '#e7e9e5', 0.048);
      for (const k of [-1, 1]) box(k * 1.759, 0.448, -2.719, 0.523, 0.017, 5.252, '#afbbc5');
      const towers = [
        [-2.62, -4.52, 0.92, 1.08, 1.66, cream, 2],
        [-2.62, -2.999, 0.902, 1.121, 2.787, '#b1d9e0', 1],
        [-2.59, -1.52, 1.04, 1.036, 1.694, snow, 2],
        [-0.976, -4.538, 0.832, 0.847, 2.349, snow, 2],
        [0.446, -4.368, 1.496, 1.166, 3.286, '#9acbcf', 1],
        [2.585, -4.58, 0.89, 1.024, 1.166, snow, 0],
        [2.66, -2.934, 0.984, 1.045, 2.561, snow, 0],
        [2.658, -1.478, 0.943, 1.114, 1.225, '#fcaf75', 2],
        [0.914, -2.364, 0.911, 1.085, 2.257, snow, 0],
        [-1.058, -0.937, 0.779, 0.89, 1.2, '#eaa581', 0],
        [0.131, -0.91, 0.992, 0.791, 0.739, snow, 2],
      ];
      for (const [x, z, w, d, h2, c, m] of towers) towerModel(x, z, 0.45, w, d, h2, c, m);
      const tx = -0.622;
      const tz = -2.855;
      function tier(y2, h2, w) {
        towerModel(tx, tz, y2, w, w, h2, '#ffdaa0', 2);
        for (const k of [-1, 1]) {
          for (const s of [-1, 1]) {
            box(tx + k * w * 0.469, y2 + h2 / 2, tz + s * w * 0.469, 0.139, h2 + 0.039, 0.139, '#ffbd61');
          }
        }
      }
      tier(0.45, 3.206, 1.341);
      tier(3.665, 1.16, 1.03);
      tier(4.849, 0.663, 0.641);
      cy(tx, 5.841, tz, 0.287, 0.535, '#ed9e35', 0.051, 4, PI / 4);
      cy(tx, 6.373, tz, 0.042, 0.803, cream, 0.017, 8);
      for (const side of [-1, 1]) {
        for (let k = 0; k < 4; k++) {
          houseModel(side * 5.228, -4.995 + k * 1.327, 0.379, 1, 0.809, 0.73, k % 2 ? clay : '#50839d');
          shrub(side * 5.87, 0.378, -5.418 + k * 1.391, 0.684 + rnd() * 0.303, k % 3);
        }
        for (let k = 0; k < 13; k++) {
          shrub(side * (4.6 + rnd() * 1.294), 0.377, 3.988 + rnd() * 1.888, 0.58 + rnd() * 0.761, k % 3);
        }
        for (let k = 0; k < 5; k++) {
          shrub(side * (k * 0.68 + 0.381), 0.395, 0.36, 0.462 + rnd() * 0.495, k % 3);
          shrub(side * (k * 0.68 + 0.37), 0.384, -5.743, 0.763 + rnd() * 0.448, k % 3);
        }
      }
      for (const x of [-2.789, -1.872, 1.93, 2.838]) {
        houseModel(x, 5.11, 0.375, 1, 0.672, 0.799, x < 0 ? '#d46c45' : clay);
        shrub(x, 0.374, 4.151, 0.552, 2);
      }
      cy(0, 0.419, 4.938, 1.337, 0.086, cream, 1.35, 36);
      cy(0, 0.538, 4.938, 0.934, 0.214, snow, 0.934, 32);
      cy(0, 0.642, 4.938, 0.792, 0.033, sea, 0.792, 32);
      cy(0, 0.788, 4.938, 0.13, 0.288, cream);
      cy(0, 0.95, 4.938, 0.468, 0.11, snow);
      cy(0, 1.08, 4.938, 0.092, 0.254, snow);
      cy(0, 1.222, 4.938, 0.235, 0.078, cream);
      for (let k = -5; k <= 5; k++) {
        if (k !== 0) shrub(k * 0.629, 0.372, 5.911, 0.411 + rnd() * 0.472, k % 2 ? 1 : 0);
      }
      for (const x of [-5.21, -2.37, 2.468, 5.181]) {
        const z = x < 0 ? 1.041 : 2.987;
        box(x, 0.207, z, 0.298, 0.121, 0.766, '#c79558');
        for (let i = -1; i <= 1; i += 2) cy(x + i * 0.152, 0.296, z, 0.037, 0.191, cream);
      }
      cityGroup = finishGroup();

      // River ferry
      startGroup(-0.82, 2.16);
      soft(0, 0.228, 0, 1.399, 0.158, 0.419, snow, 0.077);
      box(0, 0.327, 0, 0.971, 0.137, 0.371, glass);
      box(0, 0.415, 0, 1.028, 0.047, 0.398, snow);
      box(0.119, 0.486, 0, 0.288, 0.132, 0.251, clay);
      for (let i = -1; i <= 1; i += 2) {
        box(-0.991, 0.163, 0.206 * i, 0.558, 0.013, 0.035, '#eeffff', i * 0.182);
      }
      riverBoat = finishGroup();
      for (const obj of riverBoat.children) obj.castShadow = false;

      // 16 two-lane cars
      for (let n = 0; n < 16; n++) {
        startGroup();
        carModel(0, 0, 0, [clay, snow, sun, glass, snow][n % 5]);
        blobShadow(0, 0.006, 0, 0.213, 0.089);
        const carGrp = finishGroup();
        for (const c of carGrp.children) c.castShadow = false;
        traffic.push(carGrp);
      }
      placeCityTraffic(0);
    }

    function setupLighting() {
      const hemi = new T.HemisphereLight('#fffbff', '#cedbff', 1.47);
      scene.add(hemi);
      const sunLight = new T.DirectionalLight('#fff1da', 2.22);
      sunLight.position.set(-11, 16, -5);
      sunLight.castShadow = true;
      sunLight.shadow.mapSize.set(2048, 2048);
      Object.assign(sunLight.shadow.camera, {
        left: -14, right: 14, top: 14, bottom: -14, near: 0.2, far: 43,
      });
      sunLight.shadow.camera.updateProjectionMatrix();
      sunLight.shadow.bias = -0.00022;
      sunLight.shadow.normalBias = 0.021;
      sunLight.shadow.radius = 3;
      scene.add(sunLight);

      const skylight = new T.DirectionalLight('#c2e6ff', 0.31);
      skylight.position.set(6, 6, -6);
      scene.add(skylight);

      const cv = document.createElement('canvas');
      cv.width = cv.height = 512;
      const cx = cv.getContext('2d');
      cx.fillStyle = '#173665';
      cx.filter = 'blur(23px)';
      cx.globalAlpha = 0.46;
      cx.fillRect(68, 69, 391, 391);
      cx.filter = 'blur(8px)';
      cx.globalAlpha = 0.24;
      cx.fillRect(66, 66, 380, 380);
      floorTex = new T.CanvasTexture(cv);
      floorTex.colorSpace = T.SRGBColorSpace;
      floorMesh = new T.Mesh(
        new T.PlaneGeometry(25.39, 25.39),
        new T.MeshBasicMaterial({ map: floorTex, transparent: true, depthWrite: false }),
      );
      floorMesh.rotation.x = -PI / 2;
      floorMesh.position.y = -0.72;
      floorMesh.renderOrder = -2;
      scene.add(floorMesh);
    }

    if (renderer) {
      scene = new T.Scene();
      cam = new T.OrthographicCamera(-10, 10, 10, -10, 0.2, 120);
      ray = new T.Raycaster();
      mat4 = new T.Matrix4();
      normMat = new T.Matrix3();
      pt = vec();
      nrm = vec();
      quat = new T.Quaternion();
      euler = new T.Euler();
      tmpV = vec();
      tmpS = vec();
      unitCube = getGeo('cube', () => new T.BoxGeometry());
      materials = [
        new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, side: T.DoubleSide }),
        new T.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.25, depthWrite: false, side: T.DoubleSide }),
        new T.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.46, roughness: 0.4, metalness: 0.05, depthWrite: false, side: T.DoubleSide }),
      ];

      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = T.PCFSoftShadowMap;
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = true;

      buildCenterCity();
      setupLighting();

      // Build initial bare placeholder lots until live view arrives.
      for (let i = 0; i < 32; i++) {
        const placeholder = {
          index: i,
          kind: i % 8 === 0 ? 'corner' : i % 8 === 4 ? 'hub' : 'buildable',
          ownerCEO: null,
          actingCEO: null,
          bankShares: 0,
          building: null,
        };
        lotGroups[i] = buildTileMesh(placeholder, [], false, false);
        lotSignatures[i] = 'init';
      }
    }

    function pixelsForTilt(tilt) {
      const short = height < 590;
      const compact = width <= 680;
      const margins = short ? 114 : compact ? 266 : width < 1050 ? 222 : 179;
      return Math.min(
        (width * (compact ? 0.98 : 0.96)) / 26.85,
        Math.max(155, height - margins) / (26.85 * Math.sin(tilt) + 0.94),
      );
    }

    function projected(i, h2 = 0.15) {
      if (!renderer || !cam) return [0, 0];
      const [x, z] = plotWorld(i);
      const p = vec(x, h2, z).project(cam);
      return [(p.x + 1) * width * 0.5, (1 - p.y) * height * 0.5];
    }

    function positionPins() {
      if (!mapOverlay || !renderer) return;
      for (const b of mapOverlay.children) {
        const idx = Number(b.dataset.i);
        const [x, y] = projected(idx, 0.08);
        b.style.left = x + 'px';
        b.style.top = (overhead ? y : y - 27) + 'px';
        b.hidden = x < 15 || y < (overhead ? 62 : height < 590 ? 70 : 92) || x > width - 14 || y > height - 40;
      }
    }

    function rebuildPins() {
      if (!mapOverlay) return;
      mapOverlay.replaceChildren();
      if (!latestView || !renderer) return;
      const pub = latestView.publicState;
      const viewerId = latestView.viewerId;
      const showAll = overhead || ownershipOverlay || highlightTiles.size > 0;
      const indices = showAll
        ? Array.from({ length: 32 }, (_, k) => k)
        : [...actionableTiles];

      for (const i of indices) {
        const tile = pub.tiles[i];
        if (!tile) continue;
        const isAct = actionableTiles.has(i);
        const isFilt = highlightTiles.has(i);
        const controller = tile.ownerCEO;
        const bankOwned = tile.kind !== 'corner' && !controller && tile.bankShares > 0;
        const ownShares = tile.shares && Object.hasOwn(tile.shares, viewerId) ? tile.shares[viewerId] : 0;
        const isMinority = ownShares > 0 && controller !== viewerId;

        if (!overhead && !isAct && !isFilt && !(ownershipOverlay && (controller || bankOwned || isMinority))) {
          continue;
        }

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.i = String(i);
        const token = controller
          ? Avatars?.getSeatToken(pub.playerOrder, controller)
          : bankOwned
            ? Avatars?.BANK_TOKEN
            : null;

        const lockMark = tile.buildContractLockedUntilStep2 ? ' 🔒' : '';
        if (overhead) {
          btn.className = 'map-tag' + (isAct ? ' free' : '') + (isFilt ? ' filtered' : '');
          const shapeIcon = token && Avatars ? Avatars.renderShapeSvg(token.shape, token.color, 10) : '';
          const ceoMark = tile.actingCEO && tile.actingCEO !== controller ? '★' : '';
          btn.innerHTML = `${shapeIcon}<span>${isAct ? '+' : ''}${pad2(i)}${ceoMark}${lockMark}</span>`;
          if (token) btn.style.setProperty('--ink', token.color);
        } else if (ownershipOverlay || isFilt) {
          btn.className = 'map-tag overlay-badge' + (isAct ? ' free' : '') + (isFilt ? ' filtered' : '');
          const shapeIcon = token && Avatars ? Avatars.renderShapeSvg(token.shape, token.color, 11) : '';
          const shortCode = controller || (bankOwned ? 'BK' : pad2(i));
          const ceoFlag = tile.actingCEO && tile.actingCEO !== controller ? `/${tile.actingCEO}` : '';
          const minFlag = isMinority && tile.totalShares > 0 ? ` · ${Math.round((ownShares / tile.totalShares) * 100)}%` : '';
          btn.innerHTML = `${shapeIcon}<span>${shortCode}${ceoFlag}${minFlag}${lockMark}</span>`;
          if (token) btn.style.setProperty('--ink', token.color);
        } else {
          // Clean minimalist cobalt "+" pin on actionable tiles only (matching approved reference).
          btn.className = 'map-pin';
          btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5v14"/></svg>';
        }
        const tip = typeof getTileTooltip === 'function' ? getTileTooltip(i) : `#${pad2(i)}`;
        btn.title = tip;
        btn.setAttribute('aria-label', tip);
        btn.onclick = (ev) => {
          ev.stopPropagation();
          if (typeof onSelectTile === 'function') onSelectTile(i);
        };
        mapOverlay.appendChild(btn);
      }
      positionPins();
    }

    function draw() {
      if (!renderer || disposed) return;
      px = pixelsForTilt(elev) * zoom;
      const dir = vec(
        Math.cos(elev) * Math.sin(angle),
        Math.sin(elev),
        Math.cos(elev) * Math.cos(angle),
      );
      cam.left = -width / (2 * px);
      cam.right = -cam.left;
      cam.top = height / (2 * px);
      cam.bottom = -cam.top;
      cam.position.copy(dir).multiplyScalar(46).add(pan);
      cam.lookAt(pan);
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
      camX.setFromMatrixColumn(cam.matrixWorld, 0);
      camY.setFromMatrixColumn(cam.matrixWorld, 1);
      renderer.render(scene, cam);
      positionPins();
    }

    function scheduleDraw() {
      if (dirty || !renderer || disposed) return;
      dirty = true;
      requestAnimationFrame(() => {
        dirty = false;
        draw();
      });
    }

    function resize() {
      width = globalScope.innerWidth || 1280;
      height = globalScope.innerHeight || 800;
      if (!renderer || disposed) return;
      renderer.setPixelRatio(Math.min((globalScope.devicePixelRatio || 1) * 1.25, 1.8, 1950 / Math.max(width, 320)));
      renderer.setSize(width, height, false);
      draw();
    }

    function animTick(now) {
      if (!renderer || disposed || globalScope.document?.hidden || !motion) {
        lastAnimMs = 0;
        motionRunning = false;
        return;
      }
      if (!lastAnimMs) lastAnimMs = now;
      if (now - lastAnimMs > 33) {
        motionTime += Math.min(0.32, (now - lastAnimMs) / 1000);
        lastAnimMs = now;
        placeCityTraffic(motionTime);
        if (!dirty && !flying) renderer.render(scene, cam);
      }
      requestAnimationFrame(animTick);
    }

    function startMotion() {
      if (!motionRunning && renderer && !disposed && !globalScope.document?.hidden && motion) {
        motionRunning = true;
        requestAnimationFrame(animTick);
      }
    }

    function snap() {
      return { angle, elev, zoom, pan: pan.clone(), overhead };
    }

    function shortAngle(a) {
      return angle + Math.atan2(Math.sin(a - angle), Math.cos(a - angle));
    }

    function moveTo(dest, ms = 570) {
      if (!renderer || disposed) {
        angle = dest.angle;
        elev = dest.elev;
        zoom = dest.zoom;
        if (dest.pan) pan.copy(dest.pan);
        return;
      }
      flying = true;
      const id = ++flyId;
      const t0 = performance.now();
      const a = snap();
      const duration = reduceQuery.matches ? 0 : ms;
      function loop(now) {
        if (flyId !== id || disposed) return;
        let f = duration ? Math.min(1, Math.max(0, (now - t0) / duration)) : 1;
        f = f * f * (3 - 2 * f);
        angle = a.angle + (dest.angle - a.angle) * f;
        elev = a.elev + (dest.elev - a.elev) * f;
        zoom = a.zoom + (dest.zoom - a.zoom) * f;
        pan.copy(a.pan).lerp(dest.pan, f);
        draw();
        if (f < 1) {
          requestAnimationFrame(loop);
        } else {
          flying = false;
          if (typeof onCameraChange === 'function') onCameraChange(snap());
        }
      }
      loop(t0);
    }

    function markTile(i) {
      if (!renderer || disposed) return;
      if (!markerGroup) {
        startGroup();
        for (const s of [-1, 1]) {
          box(s * 0.966, 0.06, 0, 0.065, 0.079, 1.989, '#094cfe');
          box(0, 0.06, s * 0.966, 1.989, 0.079, 0.065, '#094cfe');
        }
        markerGroup = finishGroup();
        for (const ch of markerGroup.children) ch.castShadow = false;
      }
      const [x, z] = plotWorld(i);
      markerGroup.position.set(x, 0, z);
      markerGroup.visible = true;
    }

    function clearMark() {
      if (markerGroup) markerGroup.visible = false;
    }

    function rebuildFilterRings() {
      if (!renderer || disposed) return;
      if (highlightGroup) {
        disposeGroup(highlightGroup);
        highlightGroup = null;
      }
      if (highlightTiles.size === 0) return;
      startGroup();
      for (const idx of highlightTiles) {
        const [x, z] = plotWorld(idx);
        for (const s of [-1, 1]) {
          box(x + s * 0.94, 0.07, z, 0.06, 0.06, 1.92, '#0ea5e9');
          box(x, 0.07, z + s * 0.94, 1.92, 0.06, 0.06, '#0ea5e9');
        }
      }
      highlightGroup = finishGroup();
      for (const ch of highlightGroup.children) ch.castShadow = false;
    }

    function boundPan() {
      if (!renderer) return;
      const k = zoom <= 1 ? 0 : 9.3;
      pan.addScaledVector(vec(Math.sin(angle), 0, Math.cos(angle)), -pan.y / Math.tan(elev));
      pan.y = 0;
      pan.x = clamp(pan.x, -k, k);
      pan.z = clamp(pan.z, -k, k);
    }

    function dragPan(dx, dy) {
      if (!renderer) return;
      pan.addScaledVector(camX, -dx / px);
      pan.addScaledVector(camY, dy / px);
      boundPan();
    }

    function gestureStart() {
      ++flyId;
      flying = false;
      globalScope.document?.body?.classList?.add('moved');
      if (hoverHint) hoverHint.style.display = 'none';
      keyboardCursor = -1;
      clearMark();
    }

    function scaleCamera(delta, x = width / 2, y = height / 2) {
      if (!renderer || disposed) return;
      if (typeof isSheetOpen === 'function' && isSheetOpen()) return;
      gestureStart();
      const nextZoom = clamp(zoom * delta, 1, 4);
      const change = (1 - zoom / nextZoom) / px;
      pan.addScaledVector(camX, (x - width / 2) * change);
      pan.addScaledVector(camY, (height / 2 - y) * change);
      zoom = nextZoom;
      if (zoom === 1) pan.set(0, 0, 0);
      boundPan();
      scheduleDraw();
      if (typeof onCameraChange === 'function') onCameraChange(snap());
    }

    function turn(dir) {
      if (!renderer || disposed) return;
      const step = PI / 4;
      const goal =
        (dir > 0
          ? Math.floor(angle / step + 0.025) + 1
          : Math.ceil(angle / step - 0.025) - 1) * step;
      moveTo(
        { angle: goal, elev: overhead ? TOP_ELEV : HOME_ELEV, zoom, pan: pan.clone() },
        Math.max(410, Math.abs(goal - angle) * 1150),
      );
    }

    function toggleOverhead() {
      if (!renderer || disposed) return overhead;
      if (!overhead) {
        beforeTop = snap();
        overhead = true;
        moveTo(
          { angle: Math.round(angle / (PI / 2)) * (PI / 2), elev: TOP_ELEV, zoom: 1, pan: vec() },
          780,
        );
      } else {
        overhead = false;
        const a = beforeTop || { angle: HOME_ANGLE, elev: HOME_ELEV, zoom: 1, pan: vec() };
        moveTo({ ...a, angle: shortAngle(a.angle) }, 780);
      }
      rebuildPins();
      if (typeof onCameraChange === 'function') onCameraChange(snap());
      return overhead;
    }

    function resetCamera() {
      overhead = false;
      beforeFocus = null;
      selectedTile = -1;
      keyboardCursor = -1;
      globalScope.document?.body?.classList?.remove('moved');
      if (hoverHint) hoverHint.style.display = 'none';
      clearMark();
      rebuildPins();
      if (renderer && !disposed) {
        moveTo(
          { angle: shortAngle(HOME_ANGLE), elev: HOME_ELEV, zoom: 1, pan: vec() },
          Math.max(610, 800 * Math.abs(shortAngle(HOME_ANGLE) - angle)),
        );
      }
      if (typeof onCameraChange === 'function') onCameraChange(snap());
    }

    function focusTile(i) {
      if (i < 0 || i > 31) return;
      if (selectedTile < 0) beforeFocus = snap();
      selectedTile = i;
      if (!renderer || disposed) return;
      markTile(i);
      const [x, z] = plotWorld(i);
      const target = vec(x, 0.26, z);
      const mobile = width <= 680 && height > 590;
      const baseZoom = beforeFocus?.zoom || 1;
      const mag = Math.max(baseZoom, mobile ? Math.min(3.2, 1100 / Math.max(width, 320)) : 1.65);
      const pp = mag * pixelsForTilt(elev);
      const sheetH = typeof getInspectorHeight === 'function' ? getInspectorHeight() : 320;
      const dy = mobile ? Math.min(height * 0.222, sheetH * 0.46) : 0;
      target.addScaledVector(camY, -dy / pp);
      if (!mobile) target.addScaledVector(camX, Math.min(width * 0.237, 198) / pp);
      moveTo({ angle, elev, zoom: mag, pan: target }, 540);
    }

    function unfocusTile(restore = true) {
      if (restore && selectedTile >= 0 && beforeFocus) {
        const dest = beforeFocus;
        overhead = Boolean(dest.overhead);
        moveTo({ angle: shortAngle(dest.angle), elev: dest.elev, zoom: dest.zoom, pan: dest.pan.clone() }, 480);
      }
      selectedTile = -1;
      beforeFocus = null;
      keyboardCursor = -1;
      clearMark();
      rebuildPins();
    }

    function restoreCameraSnapshot(snapshot) {
      if (!snapshot) return;
      overhead = Boolean(snapshot.overhead);
      moveTo(
        {
          angle: shortAngle(snapshot.angle),
          elev: snapshot.elev,
          zoom: snapshot.zoom,
          pan: snapshot.pan ? snapshot.pan.clone() : vec(),
        },
        420,
      );
      rebuildPins();
    }

    function hitTest(clientX, clientY) {
      if (!renderer || !cam || disposed) return -1;
      const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, top: 0, width, height };
      const relX = clientX - rect.left;
      const relY = clientY - rect.top;
      const w = rect.width || width;
      const h = rect.height || height;
      ray.setFromCamera({ x: (relX / w) * 2 - 1, y: 1 - (2 * relY) / h }, cam);
      const hits = ray.intersectObjects(lotGroups.filter(Boolean), true);
      if (!hits.length) return -1;
      let obj = hits[0].object;
      while (obj && obj.userData?.tile === undefined) obj = obj.parent;
      return obj && typeof obj.userData?.tile === 'number' ? obj.userData.tile : -1;
    }

    function showHoverLabel(i, x, y) {
      if (!hoverHint) return;
      if (i < 0) {
        hoverHint.style.display = 'none';
        return;
      }
      hoverHint.textContent = typeof getTileTooltip === 'function' ? getTileTooltip(i) : `#${pad2(i)}`;
      hoverHint.style.display = 'block';
      const hw = (hoverHint.offsetWidth || 120) * 0.5;
      hoverHint.style.left = clamp(x, hw + 9, width - hw - 9) + 'px';
      hoverHint.style.top = clamp(y, 96, height - 16) + 'px';
    }

    // Pointer, wheel, touch, and keyboard handlers (zero game commands from camera gestures).
    const fingers = new Map();
    let track = null;
    const fingerPair = () => {
      const [a, b] = [...fingers.values()];
      return {
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
        d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      };
    };

    const onContextMenu = (e) => e.preventDefault();
    const onWheel = (e) => {
      e.preventDefault();
      scaleCamera(Math.exp(-clamp(e.deltaY * 0.00092, -0.17, 0.17)), e.clientX, e.clientY);
    };
    const onPointerDown = (e) => {
      if (typeof isSheetOpen === 'function' && isSheetOpen()) {
        if (typeof onCloseSheet === 'function') onCloseSheet();
        return;
      }
      if (fingers.size >= 2) return;
      if (flying) {
        flyId++;
        flying = false;
      }
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failures on synthetic pointer events.
      }
      const x = e.clientX;
      const y = e.clientY;
      fingers.set(e.pointerId, { x, y });
      track = {
        x,
        y,
        dx: x,
        dy: y,
        isPan: e.shiftKey || e.button === 2 || zoom > 1.05,
        moved: fingers.size > 1,
      };
      if (fingers.size === 2) track.pair = fingerPair();
      if (hoverHint) hoverHint.style.display = 'none';
    };

    const onPointerMove = (e) => {
      const x = e.clientX;
      const y = e.clientY;
      if (!fingers.has(e.pointerId) || !track) {
        if (!(typeof isSheetOpen === 'function' && isSheetOpen()) && e.pointerType === 'mouse' && fingers.size === 0) {
          const i = hitTest(x, y);
          canvas.style.cursor = i < 0 ? 'grab' : 'pointer';
          showHoverLabel(i, x, y);
        }
        return;
      }
      fingers.set(e.pointerId, { x, y });
      if (!track.moved && Math.hypot(x - track.dx, y - track.dy) < 5) return;
      track.moved = true;
      canvas.style.cursor = 'grabbing';
      if (fingers.size === 2) {
        const b = fingerPair();
        const a = track.pair;
        dragPan(b.x - a.x, b.y - a.y);
        scaleCamera(b.d / a.d, b.x, b.y);
        track.pair = b;
      } else {
        gestureStart();
        const dx = x - track.x;
        const dy = y - track.y;
        if (track.isPan) {
          dragPan(dx, dy);
        } else {
          // Exact approved slow horizontal orbit (~10 deg/100px mouse, ~12 deg/100px touch); pitch stays locked.
          angle -= dx * (e.pointerType === 'touch' ? 0.0021 : 0.00175);
        }
        scheduleDraw();
      }
      track.x = x;
      track.y = y;
    };

    const onPointerLeave = () => {
      if (hoverHint) hoverHint.style.display = 'none';
    };
    const onPointerCancel = () => {
      track = null;
      fingers.clear();
    };
    const onPointerUp = (e) => {
      if (!track || !fingers.has(e.pointerId)) return;
      fingers.delete(e.pointerId);
      canvas.style.cursor = 'grab';
      if (fingers.size) {
        const p = fingers.values().next().value;
        track.x = p.x;
        track.y = p.y;
        return;
      }
      const isTap = !track.moved;
      track = null;
      if (isTap) {
        const i = hitTest(e.clientX, e.clientY);
        if (i >= 0) {
          if (typeof onSelectTile === 'function') onSelectTile(i);
        } else {
          keyboardCursor = -1;
          clearMark();
          scheduleDraw();
          if (typeof onBackgroundClick === 'function') onBackgroundClick();
        }
      }
    };

    const onKeyDown = (e) => {
      if (disposed) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (typeof isSheetOpen === 'function' && isSheetOpen()) {
        if (e.key === 'Escape' && typeof onCloseSheet === 'function') {
          onCloseSheet();
        }
        return;
      }
      if (!renderer || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') {
        resetCamera();
        return;
      }
      if (e.key === '+' || e.key === '=') scaleCamera(1.26);
      else if (e.key === '-') scaleCamera(1 / 1.26);
      else if (e.key === '0') resetCamera();
      else if (e.key.toLowerCase() === 't') toggleOverhead();
      else if (e.key.toLowerCase() === 'a') turn(-1);
      else if (e.key.toLowerCase() === 'd') turn(1);
      else if (e.key.startsWith('Arrow')) {
        e.preventDefault();
        canvas.focus?.({ preventScroll: true });
        const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
        keyboardCursor = keyboardCursor < 0 ? (step === 1 ? 0 : 31) : (keyboardCursor + 32 + step) % 32;
        let [x, y] = projected(keyboardCursor);
        if (x < 22 || x > width - 22 || y < 75 || y > height - 77) {
          pan.set(0, 0, 0);
          zoom = 1;
          draw();
          [x, y] = projected(keyboardCursor);
        }
        markTile(keyboardCursor);
        draw();
        showHoverLabel(keyboardCursor, x, y);
      } else if (e.key === 'Enter' && globalScope.document?.activeElement === canvas && keyboardCursor >= 0) {
        e.preventDefault();
        if (typeof onSelectTile === 'function') onSelectTile(keyboardCursor);
      }
    };

    const onVisibilityChange = () => {
      lastAnimMs = 0;
      startMotion();
    };

    const onResize = () => {
      resize();
      if (selectedTile >= 0) focusTile(selectedTile);
    };

    const onContextLost = (e) => {
      e.preventDefault();
      motionRunning = false;
      globalScope.document?.body?.classList?.add('noGPU');
      if (typeof onWebglFallback === 'function') onWebglFallback('context_lost');
    };

    const onContextRestored = () => {
      globalScope.document?.body?.classList?.remove('noGPU');
      if (renderer) {
        renderer.shadowMap.needsUpdate = true;
        resize();
        startMotion();
      }
    };

    if (canvas && renderer) {
      canvas.addEventListener('contextmenu', onContextMenu);
      canvas.addEventListener('wheel', onWheel, { passive: false });
      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('pointerleave', onPointerLeave);
      canvas.addEventListener('pointercancel', onPointerCancel);
      canvas.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('webglcontextlost', onContextLost);
      canvas.addEventListener('webglcontextrestored', onContextRestored);
    }
    globalScope.addEventListener?.('keydown', onKeyDown);
    globalScope.addEventListener?.('resize', onResize);
    globalScope.document?.addEventListener?.('visibilitychange', onVisibilityChange);
    if (typeof reduceQuery.addEventListener === 'function') {
      reduceQuery.addEventListener('change', () => {
        motion = !reduceQuery.matches;
        startMotion();
        if (typeof onMotionChange === 'function') onMotionChange(motion);
      });
    }

    function clearPrivateOverlays() {
      actionableTiles = new Set();
      for (let i = 0; i < 32; i++) {
        if (ghostGroups[i]) {
          disposeGroup(ghostGroups[i]);
          ghostGroups[i] = null;
          ghostSignatures[i] = '';
        }
      }
      if (mapOverlay) mapOverlay.replaceChildren();
      if (hoverHint) hoverHint.style.display = 'none';
      if (renderer && !disposed) {
        renderer.shadowMap.needsUpdate = true;
        scheduleDraw();
      }
    }

    /**
     * Synchronizes all 32 tiles, ownership markers, filter highlights, and viewer-only
     * pending build ghosts from the authoritative WebViewerPayload without disturbing camera state.
     */
    function syncGameState(view, uiOpts = {}) {
      latestView = view;
      if (!view) {
        clearPrivateOverlays();
        return;
      }
      if (latestViewerId !== null && latestViewerId !== view.viewerId) {
        clearPrivateOverlays();
      }
      latestViewerId = view.viewerId;

      actionableTiles = new Set(uiOpts.actionableTileIndices || []);
      const nextFilter = new Set(uiOpts.filteredTileIndices || []);
      const filterChanged =
        nextFilter.size !== highlightTiles.size ||
        [...nextFilter].some((x) => !highlightTiles.has(x));
      highlightTiles = nextFilter;

      if (renderer && !disposed) {
        const pub = view.publicState;
        const priv = view.privateState;
        let shadowsDirty = false;

        // Rebuild ONLY tiles whose visual signature changed (09.6 resource reuse).
        for (let i = 0; i < 32; i++) {
          const tile = pub.tiles[i];
          if (!tile) continue;
          const bSig = tile.building ? `${tile.building.type}${tile.building.level}` : 'bare';
          const act = actionableTiles.has(i) ? '1' : '0';
          const filt = highlightTiles.has(i) ? '1' : '0';
          const bankFlag = tile.ownerCEO === null && tile.bankShares > 0 ? 'B' : '';
          const lockFlag = tile.buildContractLockedUntilStep2 ? 'L' : '';
          const sig = `${tile.kind}:${bSig}:${tile.ownerCEO || ''}:${tile.actingCEO || ''}:${bankFlag}:${lockFlag}:${act}:${filt}`;
          if (lotSignatures[i] !== sig) {
            if (lotGroups[i]) disposeGroup(lotGroups[i]);
            lotGroups[i] = buildTileMesh(tile, pub.playerOrder, actionableTiles.has(i), highlightTiles.has(i));
            lotSignatures[i] = sig;
            shadowsDirty = true;
          }
        }

        // Viewer-only pending construction ghosts (never includes rivals' hidden builds).
        const pendingByTile = new Map();
        for (const ord of priv?.ownConstructionOrders || []) {
          if (ord.year === pub.year && ord.status === 'pending' && (ord.action === 'build' || ord.action === 'upgrade')) {
            pendingByTile.set(ord.tileIndex, ord);
          }
        }
        for (let i = 0; i < 32; i++) {
          const ord = pendingByTile.get(i);
          const gSig = ord ? `${ord.id}:${ord.action}:${ord.buildingType || ''}` : '';
          if (ghostSignatures[i] !== gSig) {
            if (ghostGroups[i]) {
              disposeGroup(ghostGroups[i]);
              ghostGroups[i] = null;
            }
            if (ord) {
              ghostGroups[i] = buildPendingGhostMesh(i, ord);
            }
            ghostSignatures[i] = gSig;
          }
        }

        if (filterChanged) rebuildFilterRings();
        if (shadowsDirty) renderer.shadowMap.needsUpdate = true;
        scheduleDraw();
      }
      rebuildPins();
    }

    function setOwnershipOverlay(enabled) {
      ownershipOverlay = Boolean(enabled);
      rebuildPins();
      return ownershipOverlay;
    }

    function toggleMotion() {
      motion = !motion;
      startMotion();
      if (typeof onMotionChange === 'function') onMotionChange(motion);
      return motion;
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      motionRunning = false;
      ++flyId;
      if (canvas && renderer) {
        canvas.removeEventListener('contextmenu', onContextMenu);
        canvas.removeEventListener('wheel', onWheel);
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('pointermove', onPointerMove);
        canvas.removeEventListener('pointerleave', onPointerLeave);
        canvas.removeEventListener('pointercancel', onPointerCancel);
        canvas.removeEventListener('pointerup', onPointerUp);
        canvas.removeEventListener('webglcontextlost', onContextLost);
        canvas.removeEventListener('webglcontextrestored', onContextRestored);
      }
      globalScope.removeEventListener?.('keydown', onKeyDown);
      globalScope.removeEventListener?.('resize', onResize);
      globalScope.document?.removeEventListener?.('visibilitychange', onVisibilityChange);
      for (let i = 0; i < 32; i++) {
        disposeGroup(lotGroups[i]);
        disposeGroup(ghostGroups[i]);
      }
      disposeGroup(markerGroup);
      disposeGroup(highlightGroup);
      disposeGroup(cityGroup);
      disposeGroup(riverBoat);
      for (const carGrp of traffic) disposeGroup(carGrp);
      if (floorMesh) {
        floorMesh.geometry?.dispose?.();
        floorMesh.material?.dispose?.();
      }
      floorTex?.dispose?.();
      for (const g of geoCache.values()) g.dispose?.();
      for (const m of materials) m.dispose?.();
      geoCache.clear();
      renderer?.dispose?.();
    }

    if (renderer) {
      resize();
      startMotion();
    }

    return {
      isWebGLAvailable: () => Boolean(renderer) && !disposed && !globalScope.document?.body?.classList?.contains('noGPU'),
      syncGameState,
      clearPrivateOverlays,
      resize,
      draw,
      turn,
      scale: scaleCamera,
      toggleOverhead,
      isOverhead: () => overhead,
      resetCamera,
      focusTile,
      unfocusTile,
      getCameraSnapshot: snap,
      restoreCameraSnapshot,
      setOwnershipOverlay,
      isOwnershipOverlay: () => ownershipOverlay,
      toggleMotion,
      isMotionRunning: () => motion,
      hitTest,
      projected,
      dispose,
      getDebugMetrics: () => ({
        webgl: Boolean(renderer) && !disposed,
        angle,
        elev,
        zoom,
        px,
        overhead,
        motion,
        motionTime,
        selectedTile,
        tileCount: 32,
        pan: { x: pan.x, y: pan.y, z: pan.z },
      }),
    };
  }

  globalScope.MetropolisScene3D = {
    HOME_ANGLE,
    HOME_ELEV,
    TOP_ELEV,
    parcelCoord,
    plotWorld,
    createBoard3D,
  };
})(globalThis);
