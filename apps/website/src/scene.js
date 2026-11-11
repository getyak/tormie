import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

// This is an original, procedural sculpture. No note data or remote assets enter it.
const INK = "#283d34";
const SAGE = "#8caa8a";
const PAPER = "#fff8e8";
const clamp = THREE.MathUtils.clamp;
const inertScene = () => ({
  setProgress() {},
  setMode() {},
  setPaused() {},
  dispose() {},
});

function paperShape() {
  const s = new THREE.Shape();
  s.moveTo(-0.5, -1.2);
  s.bezierCurveTo(-0.79, -1.25, -0.79, -1.06, -0.72, -0.89);
  s.lineTo(-0.83, -0.63);
  s.bezierCurveTo(-1.31, -0.67, -1.43, -0.42, -1.29, -0.06);
  s.bezierCurveTo(-1.15, 0.26, -1.22, 0.7, -0.98, 0.98);
  s.bezierCurveTo(-0.64, 1.34, -0.02, 1.54, 0.42, 1.49);
  s.bezierCurveTo(0.63, 1.48, 0.86, 0.99, 1.12, 0.67);
  s.bezierCurveTo(1.32, 0.55, 1.26, 0.29, 1.22, 0.08);
  s.bezierCurveTo(1.18, -0.13, 1.35, -0.39, 1.29, -0.57);
  s.bezierCurveTo(1.23, -0.75, 0.99, -0.74, 0.78, -0.68);
  s.lineTo(0.7, -0.98);
  s.bezierCurveTo(0.76, -1.23, 0.55, -1.3, 0.36, -1.2);
  s.lineTo(0.03, -1.12);
  s.bezierCurveTo(-0.14, -1.22, -0.36, -1.26, -0.5, -1.2);
  return s;
}

function extrudedPaper(shape, depth = 0.12, bevel = 0.035) {
  return new THREE.ExtrudeGeometry(shape, {
    depth,
    steps: 1,
    bevelEnabled: true,
    bevelSegments: 3,
    bevelSize: bevel,
    bevelThickness: bevel,
    curveSegments: 24,
  });
}

function curveMesh(points, radius, material) {
  const curve = new THREE.CatmullRomCurve3(
    points.map((p) => new THREE.Vector3(...p)),
  );
  return new THREE.Mesh(
    new THREE.TubeGeometry(curve, 32, radius, 6, false),
    material,
  );
}

function ellipse(parent, material, x, y, z, sx, sy, sz = 0.027) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), material);
  mesh.position.set(x, y, z);
  mesh.scale.set(sx, sy, sz);
  parent.add(mesh);
  return mesh;
}

export function createCompanion() {
  const companion = new THREE.Group();
  const paper = new THREE.MeshPhysicalMaterial({
    color: PAPER,
    roughness: 0.77,
    metalness: 0,
    sheen: 0.18,
    sheenColor: new THREE.Color("#fffdf4"),
    sheenRoughness: 0.8,
  });
  const side = new THREE.MeshStandardMaterial({
    color: "#d7d2bb",
    roughness: 0.86,
  });
  const ink = new THREE.MeshStandardMaterial({
    color: "#15271d",
    roughness: 0.68,
  });
  const sage = new THREE.MeshPhysicalMaterial({
    color: SAGE,
    roughness: 0.62,
    sheen: 0.2,
    sheenColor: new THREE.Color("#dce6cd"),
  });
  const paleSage = new THREE.MeshStandardMaterial({
    color: "#bac7a7",
    roughness: 0.81,
  });
  const white = new THREE.MeshBasicMaterial({ color: "#fffdf3" });
  const blush = new THREE.MeshStandardMaterial({
    color: "#dba88b",
    roughness: 0.8,
  });

  const geometry = extrudedPaper(paperShape(), 0.22, 0.04);
  // A shallow convex face makes the paper catch light as a volume, not a billboard.
  const positions = geometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const bulge =
      0.095 * Math.max(0, 1 - (x * x) / 1.8) * Math.max(0, 1 - (y * y) / 2.7);
    positions.setZ(i, positions.getZ(i) + bulge);
  }
  geometry.computeVertexNormals();
  const body = new THREE.Mesh(geometry, [paper, side]);
  body.castShadow = true;
  body.receiveShadow = true;
  companion.add(body);

  // A fine, physical dark rim keeps the selected companion's ink contour.
  const outline = new THREE.LineSegments(
    new THREE.EdgesGeometry(geometry, 44),
    new THREE.LineBasicMaterial({
      color: INK,
      transparent: true,
      opacity: 0.45,
    }),
  );
  companion.add(outline);

  // The sage forelock is a bent triangular sheet, with a lifted cream underside.
  const foldGeometry = new THREE.BufferGeometry();
  const foldPoints = [
    0.4, 1.51, 0.28, 0.55, 1.16, 0.38, 0.76, 0.81, 0.44, 1.16, 0.62, 0.38, 0.61,
    0.61, 0.52, 0.26, 0.87, 0.54,
  ];
  foldGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(foldPoints, 3),
  );
  foldGeometry.setIndex([0, 5, 1, 1, 5, 2, 2, 5, 4, 2, 4, 3]);
  foldGeometry.computeVertexNormals();
  const foldMaterial = sage.clone();
  foldMaterial.side = THREE.DoubleSide;
  const fold = new THREE.Mesh(foldGeometry, foldMaterial);
  fold.castShadow = true;
  companion.add(fold);
  const underside = new THREE.BufferGeometry();
  underside.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [
        0.26, 0.87, 0.54, 0.61, 0.61, 0.52, 1.16, 0.62, 0.38, 0.7, 0.48, 0.43,
        0.38, 0.63, 0.42,
      ],
      3,
    ),
  );
  underside.setIndex([0, 4, 1, 1, 4, 3, 1, 3, 2]);
  underside.computeVertexNormals();
  const undersideMesh = new THREE.Mesh(underside, side);
  undersideMesh.castShadow = true;
  companion.add(undersideMesh);
  companion.add(
    curveMesh(
      [
        [0.4, 1.51, 0.285],
        [0.53, 1.13, 0.393],
        [0.76, 0.81, 0.455],
        [1.16, 0.62, 0.395],
      ],
      0.012,
      ink,
    ),
  );
  companion.add(
    curveMesh(
      [
        [0.26, 0.87, 0.55],
        [0.6, 0.62, 0.535],
        [0.91, 0.6, 0.48],
        [1.16, 0.62, 0.395],
      ],
      0.011,
      ink,
    ),
  );

  const eyes = new THREE.Group();
  companion.add(eyes);
  [-1, 1].forEach((sign) => {
    const eye = new THREE.Group();
    eye.position.set(sign * 0.46, 0.22 - (sign === 1 ? 0.055 : 0), 0.33);
    eye.rotation.z = sign * -0.065;
    ellipse(eye, ink, 0, 0, 0, 0.275, 0.354, 0.065);
    ellipse(eye, sage, 0.012, -0.11, 0.061, 0.203, 0.222, 0.022);
    ellipse(eye, ink, 0.01, 0.046, 0.081, 0.191, 0.237, 0.022);
    ellipse(eye, white, -0.073, 0.135, 0.108, 0.07, 0.078, 0.012);
    ellipse(eye, paleSage, 0.105, -0.15, 0.087, 0.023, 0.033, 0.01);
    eyes.add(eye);
    const browY = sign === -1 ? 0.75 : 0.68;
    companion.add(
      curveMesh(
        [
          [sign * 0.69, browY - 0.035, 0.32],
          [sign * 0.56, browY + 0.035, 0.35],
          [sign * 0.4, browY + 0.037, 0.36],
        ],
        0.024,
        ink,
      ),
    );
    [-0.035, 0.04].forEach((offset) => {
      const cheek = ellipse(
        companion,
        blush,
        sign * 0.9 + offset,
        -0.21,
        0.329,
        0.024,
        0.055,
        0.009,
      );
      cheek.rotation.z = -0.47;
    });
  });
  const smile = curveMesh(
    [
      [-0.13, -0.22, 0.386],
      [-0.07, -0.285, 0.396],
      [0.035, -0.303, 0.396],
      [0.12, -0.253, 0.388],
    ],
    0.024,
    ink,
  );
  companion.add(smile);

  // Small folded sleeves cast shadows over the body. Their seam is part of the model.
  const arms = [];
  [-1, 1].forEach((sign) => {
    const arm = new THREE.Group();
    arm.position.set(sign * 0.76, -0.55, 0.27);
    const shape = new THREE.Shape();
    shape.moveTo(0, 0.05);
    shape.bezierCurveTo(
      sign * 0.075,
      -0.1,
      sign * 0.24,
      -0.34,
      sign * 0.2,
      -0.48,
    );
    shape.bezierCurveTo(
      sign * 0.1,
      -0.6,
      -sign * 0.12,
      -0.53,
      -sign * 0.14,
      -0.41,
    );
    shape.quadraticCurveTo(-sign * 0.06, -0.15, 0, 0.05);
    const sleeve = new THREE.Mesh(extrudedPaper(shape, 0.055, 0.025), [
      paper,
      side,
    ]);
    sleeve.castShadow = true;
    arm.add(sleeve);
    arm.add(
      curveMesh(
        [
          [0, 0.04, 0.078],
          [-sign * 0.018, -0.22, 0.093],
          [-sign * 0.1, -0.47, 0.08],
        ],
        0.009,
        side,
      ),
    );
    arm.rotation.y = sign * 0.16;
    companion.add(arm);
    arms.push(arm);
  });
  return { companion, eyes, arms, smile };
}

function noteTexture(index) {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas textures unavailable");
  ctx.fillStyle = ["#fffdf5", "#e5ebdb", "#fff9eb", "#f4ead7"][index];
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#5c735c";
  ctx.font = "500 18px sans-serif";
  ctx.fillText(
    [
      "A LITTLE MOMENT",
      "A THOUGHT TO KEEP",
      "ROOM TO WANDER",
      "AN ORDINARY DAY",
    ][index],
    60,
    68,
  );
  ctx.fillStyle = "#304638";
  ctx.font = "40px Georgia, serif";
  const titles = [
    ["The long way", "home."],
    ["There is time", "for this."],
    ["More afternoons", "like today."],
    ["A small thing", "worth keeping."],
  ];
  titles[index].forEach((line, i) => ctx.fillText(line, 60, 150 + i * 54));
  ctx.strokeStyle = "#52694f";
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.18;
  [278, 311, 344].forEach((y, i) => {
    ctx.beginPath();
    ctx.moveTo(60, y);
    ctx.lineTo(600 - i * 86, y);
    ctx.stroke();
  });
  ctx.globalAlpha = 0.65;
  ctx.fillStyle = "#65735c";
  ctx.font = "15px sans-serif";
  ctx.fillText("SYNTHETIC EXAMPLE  /  ORIGINAL", 60, 449);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 2;
  return texture;
}

function createNote(index) {
  const group = new THREE.Group();
  const geometry = new THREE.PlaneGeometry(1.3, 0.87, 16, 12);
  const position = geometry.attributes.position;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const curl =
      0.09 * Math.sin((x / 1.3 + 0.5) * Math.PI) +
      0.17 * Math.pow(Math.max(0, (x + y) * 0.8), 3);
    position.setZ(i, curl);
  }
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({
    map: noteTexture(index),
    roughness: 0.86,
    side: THREE.DoubleSide,
  });
  const page = new THREE.Mesh(geometry, material);
  page.castShadow = true;
  page.receiveShadow = true;
  group.add(page);
  const back = new THREE.Mesh(
    geometry.clone(),
    new THREE.MeshStandardMaterial({
      color: "#dad7c6",
      roughness: 0.9,
      side: THREE.BackSide,
    }),
  );
  back.position.z = -0.018;
  group.add(back);
  const border = new THREE.LineSegments(
    new THREE.EdgesGeometry(geometry, 35),
    new THREE.LineBasicMaterial({
      color: "#89917b",
      transparent: true,
      opacity: 0.38,
    }),
  );
  group.add(border);
  return group;
}

function softShadowTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas textures unavailable");
  const gradient = ctx.createRadialGradient(64, 64, 3, 64, 64, 64);
  gradient.addColorStop(0, "rgba(34, 52, 31, 0.22)");
  gradient.addColorStop(0.4, "rgba(34, 52, 31, 0.12)");
  gradient.addColorStop(1, "rgba(34, 52, 31, 0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

function disposeTree(root) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root?.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    const list = Array.isArray(object.material)
      ? object.material
      : [object.material];
    list.filter(Boolean).forEach((material) => {
      materials.add(material);
      Object.values(material).forEach((value) => {
        if (value?.isTexture) textures.add(value);
      });
    });
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
  textures.forEach((texture) => texture.dispose());
}

export function initScene(container, { reducedMotion = false, onSelect = () => {} } = {}) {
  if (!container) return inertScene();
  let renderer;
  let scene;
  let environment;
  let resizeObserver;
  let intersectionObserver;
  let raf = 0;
  let destroyed = false;
  let ready = false;
  let paused = false;
  let contextLost = false;
  let inView = true;
  let dirty = true;
  let progress = 0;
  let currentProgress = 0;
  let currentMode = "home";
  const modeAmounts = { capture: 0, connect: 0, return: 0 };
  let lastRender = 0;
  let elapsed = 0;
  let helloStarted = -10;
  let coarse = false;
  let dragging = false;
  let dragYaw = 0;
  let previousPointerX = 0;
  let pointerDownX = 0;
  let pointerDownY = 0;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const smoothedPointer = new THREE.Vector2();
  const listeners = [];
  const on = (target, type, callback, options) => {
    target.addEventListener(type, callback, options);
    listeners.push(() => target.removeEventListener(type, callback, options));
  };

  const markFallback = () => {
    ready = false;
    container.classList.remove("scene-ready");
    delete container.dataset.sceneReady;
    if (renderer) renderer.domElement.style.visibility = "hidden";
  };

  const dispose = () => {
    if (destroyed) return;
    destroyed = true;
    cancelAnimationFrame(raf);
    resizeObserver?.disconnect();
    intersectionObserver?.disconnect();
    listeners.forEach((remove) => remove());
    markFallback();
    disposeTree(scene);
    environment?.dispose();
    scene?.children
      .filter((child) => child.isLight)
      .forEach((light) => light.shadow?.dispose());
    renderer?.dispose();
    renderer?.domElement.remove();
  };

  try {
    renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: "low-power",
    });
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.VSMShadowMap;
    const canvas = renderer.domElement;
    canvas.className = "paper-world-canvas";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;display:block;visibility:hidden;touch-action:pan-y;";
    container.append(canvas);

    scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 40);
    camera.position.set(0, 0.95, 8.4);
    camera.lookAt(0, 0.08, 0);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const environmentScene = new RoomEnvironment();
    environment = pmrem.fromScene(environmentScene, 0.05);
    scene.environment = environment.texture;
    scene.environmentIntensity = 0.45;
    disposeTree(environmentScene);
    pmrem.dispose();

    scene.add(new THREE.HemisphereLight("#fff9e9", "#8a9c78", 1.3));
    const key = new THREE.DirectionalLight("#fff5df", 2.4);
    key.position.set(-3.5, 6, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = key.shadow.camera.bottom = -4;
    key.shadow.camera.right = key.shadow.camera.top = 4;
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 18;
    key.shadow.bias = -0.0003;
    key.shadow.normalBias = 0.035;
    key.shadow.radius = 4;
    scene.add(key);
    const rim = new THREE.DirectionalLight("#e5f3d8", 1.4);
    rim.position.set(4, 2, -2);
    scene.add(rim);

    const world = new THREE.Group();
    scene.add(world);
    const { companion, eyes, arms, smile } = createCompanion();
    companion.position.set(0, 0.2, 0.4);
    companion.rotation.set(-0.025, -0.16, -0.085);
    world.add(companion);

    const pool = new THREE.Group();
    pool.position.y = -1.65;
    world.add(pool);
    const poolMaterial = new THREE.MeshPhysicalMaterial({
      color: "#c5d3b8",
      roughness: 0.61,
      metalness: 0,
      transparent: true,
      opacity: 0.64,
    });
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(1.72, 1.72, 0.055, 96),
      poolMaterial,
    );
    disc.receiveShadow = true;
    pool.add(disc);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.8, 0.016, 8, 120),
      new THREE.MeshStandardMaterial({ color: "#66835e", roughness: 0.53 }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.006;
    pool.add(ring);
    const outerRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.94, 0.0035, 4, 120),
      new THREE.MeshBasicMaterial({
        color: "#94a386",
        transparent: true,
        opacity: 0.32,
      }),
    );
    outerRing.rotation.x = -Math.PI / 2;
    pool.add(outerRing);
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(3.6, 3.6),
      new THREE.MeshBasicMaterial({
        map: softShadowTexture(),
        transparent: true,
        depthWrite: false,
      }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = -1.595;
    world.add(shadow);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 18),
      new THREE.ShadowMaterial({ color: "#5b6853", opacity: 0.11 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1.69;
    ground.receiveShadow = true;
    world.add(ground);

    const positions = [
      [-1.82, 0.86, -0.5, 0.16, 0.32, 0.17, 0.92],
      [1.83, 0.35, -0.22, -0.1, -0.42, -0.15, 0.83],
      [0.94, 1.76, -1.0, 0.12, -0.22, 0.17, 0.71],
      [-1.66, -0.94, 0.65, -0.25, 0.26, -0.19, 0.64],
    ];
    const notes = positions.map((base, index) => {
      const note = createNote(index);
      note.position.set(...base.slice(0, 3));
      note.rotation.set(...base.slice(3, 6));
      note.scale.setScalar(base[6]);
      world.add(note);
      return note;
    });
    // The curves reveal a relationship only in the deliberate thread mode.
    const threads = notes.map((note) => {
      const curve = new THREE.QuadraticBezierCurve3(
        note.position.clone(),
        new THREE.Vector3(note.position.x * 0.5, note.position.y + 0.45, 0.2),
        new THREE.Vector3(0, 0.2, 0.4),
      );
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(curve.getPoints(40)),
        new THREE.LineBasicMaterial({ color: '#78956a', transparent: true, opacity: 0, depthWrite: false }),
      );
      line.userData.curve = curve;
      world.add(line);
      return line;
    });

    const glassMaterial = new THREE.MeshPhysicalMaterial({
      color: "#96b58f",
      roughness: 0.14,
      metalness: 0.05,
      transmission: 0.68,
      thickness: 0.34,
      ior: 1.38,
      clearcoat: 1,
      attenuationColor: new THREE.Color("#7b9c73"),
      attenuationDistance: 1.5,
    });
    const glass = new THREE.Group();
    const crystal = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.2, 1),
      glassMaterial,
    );
    crystal.position.set(1.71, -0.97, 0.93);
    crystal.rotation.set(0.35, 0.4, 0.3);
    crystal.castShadow = true;
    glass.add(crystal);
    const lens = new THREE.Mesh(
      new THREE.SphereGeometry(0.135, 24, 16),
      glassMaterial,
    );
    lens.scale.set(1, 1.4, 0.62);
    lens.position.set(-1.57, 1.74, 0.23);
    lens.rotation.z = -0.55;
    glass.add(lens);
    world.add(glass);

    function update(delta, animate) {
      const easing = reducedMotion || paused ? 1 : 1 - Math.exp(-delta * 5.5);
      currentProgress += (progress - currentProgress) * easing;
      Object.keys(modeAmounts).forEach((mode) => {
        modeAmounts[mode] +=
          ((currentMode === mode ? 1 : 0) - modeAmounts[mode]) * easing;
      });
      smoothedPointer.lerp(pointer, easing);
      const float = animate ? Math.sin(elapsed * 0.9) * 0.055 : 0;
      const helloTime = elapsed - helloStarted;
      const hello =
        animate && helloTime >= 0 && helloTime < 1.6
          ? Math.sin((helloTime / 1.6) * Math.PI) ** 2
          : 0;
      const connect = modeAmounts.connect;
      threads.forEach(thread => { thread.material.opacity = connect * 0.6; });
      const capture = modeAmounts.capture;
      const returning = modeAmounts.return;
      companion.position.y =
        0.2 + float + currentProgress * 0.12 + hello * 0.16;
      companion.rotation.y =
        -0.16 + smoothedPointer.x * 0.17 + dragYaw + currentProgress * 0.25;
      companion.rotation.x = -0.025 - smoothedPointer.y * 0.08;
      companion.rotation.z =
        -0.085 +
        (animate ? Math.sin(elapsed * 0.7) * 0.017 : 0) +
        capture * 0.055 +
        hello * Math.sin(helloTime * 9) * 0.09;
      arms[0].rotation.z = -capture * 0.26 - connect * 0.12;
      arms[1].rotation.z =
        capture * 0.26 +
        connect * 0.12 +
        hello * (0.46 + Math.sin(helloTime * 16) * 0.18);
      eyes.position.x = smoothedPointer.x * 0.022;
      eyes.position.y = smoothedPointer.y * 0.015;
      eyes.scale.y = 1 - hello * 0.055;
      smile.rotation.z = returning * -0.06;
      shadow.material.opacity = 1 - Math.max(float, 0) * 1.4;
      notes.forEach((note, index) => {
        const base = positions[index];
        const side = base[0] < 0 ? -1 : 1;
        const phase = index * 1.6;
        note.position.x =
          base[0] +
          side * (connect * 0.32 + currentProgress * 0.2 - capture * 0.22);
        note.position.y =
          base[1] +
          currentProgress * (index % 2 === 0 ? 0.28 : -0.1) +
          (animate ? Math.sin(elapsed * 0.65 + phase) * 0.07 : 0);
        note.position.z =
          base[2] +
          capture * 0.3 +
          (index === 0 ? returning * 1.05 : -returning * 0.25);
        note.rotation.x = base[3] + currentProgress * 0.1;
        note.rotation.y =
          base[4] - currentProgress * base[4] * 0.8 + connect * side * 0.2;
        note.rotation.z =
          base[5] +
          (animate ? Math.sin(elapsed * 0.45 + phase) * 0.027 : 0) +
          currentProgress * side * 0.1;
      });
      if (connect > 0.002) threads.forEach((thread, index) => {
        const curve = thread.userData.curve;
        curve.v0.copy(notes[index].position);
        curve.v1.set(notes[index].position.x * 0.5, notes[index].position.y + 0.45, 0.2);
        const points = thread.geometry.attributes.position;
        const point = new THREE.Vector3();
        for (let i = 0; i < points.count; i++) {
          curve.getPoint(i / (points.count - 1), point);
          points.setXYZ(i, point.x, point.y, point.z);
        }
        points.needsUpdate = true;
      });
      glass.rotation.y = currentProgress * 0.15;
      crystal.rotation.y = 0.4 + (animate ? elapsed * 0.08 : 0);
      lens.position.y = 1.74 + (animate ? Math.sin(elapsed * 0.7) * 0.06 : 0);
    }

    const canShow = () =>
      !destroyed && !contextLost && !document.hidden && inView;
    function schedule() {
      if (!raf && canShow() && (dirty || (!reducedMotion && !paused)))
        raf = requestAnimationFrame(frame);
    }
    function invalidate() {
      dirty = true;
      schedule();
    }
    function frame(timestamp) {
      raf = 0;
      if (!canShow()) return;
      const interval = coarse ? 1000 / 30 : 1000 / 60;
      if (!lastRender || timestamp - lastRender >= interval - 0.5) {
        const delta = Math.min(
          0.06,
          Math.max(0.001, (timestamp - lastRender) / 1000),
        );
        lastRender = timestamp;
        const animate = !reducedMotion && !paused;
        if (animate) elapsed += delta;
        update(delta, animate);
        try {
          renderer.render(scene, camera);
          if (!ready && !renderer.getContext().isContextLost()) {
            ready = true;
            canvas.style.visibility = "visible";
            container.classList.add("scene-ready");
            container.dataset.sceneReady = "true";
          }
        } catch {
          dispose();
        }
        dirty = false;
      }
      schedule();
    }

    function resize() {
      if (destroyed) return;
      const { width, height } = container.getBoundingClientRect();
      if (width < 1 || height < 1) return;
      coarse = width < 600 || window.matchMedia("(pointer: coarse)").matches;
      renderer.setPixelRatio(
        Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 1.7),
      );
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.position.z = 8.4 * Math.max(1, 0.98 / camera.aspect);
      camera.updateProjectionMatrix();
      invalidate();
    }
    if ("ResizeObserver" in window) {
      resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(container);
    } else on(window, "resize", resize, { passive: true });
    if ("IntersectionObserver" in window) {
      intersectionObserver = new IntersectionObserver(
        ([entry]) => {
          inView = entry.isIntersecting;
          if (!inView) {
            cancelAnimationFrame(raf);
            raf = 0;
          } else invalidate();
        },
        { rootMargin: "0px", threshold: 0 },
      );
      intersectionObserver.observe(container);
    }
    on(document, "visibilitychange", () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
        raf = 0;
      } else {
        lastRender = performance.now();
        invalidate();
      }
    });
    on(
      canvas,
      "pointermove",
      (event) => {
        const bounds = canvas.getBoundingClientRect();
        pointer.set(
          clamp(
            ((event.clientX - bounds.left) / bounds.width - 0.5) * 2,
            -1,
            1,
          ),
          clamp(
            -((event.clientY - bounds.top) / bounds.height - 0.5) * 2,
            -1,
            1,
          ),
        );
        if (dragging) {
          dragYaw = clamp(
            dragYaw + (event.clientX - previousPointerX) * 0.005,
            -0.55,
            0.55,
          );
          previousPointerX = event.clientX;
        }
        invalidate();
      },
      { passive: true },
    );
    on(
      canvas,
      "pointerdown",
      (event) => {
        if (event.isPrimary === false) return;
        dragging = true;
        previousPointerX = event.clientX;
        pointerDownX = event.clientX;
        pointerDownY = event.clientY;
        canvas.setPointerCapture?.(event.pointerId);
      },
      { passive: true },
    );
    const endDrag = () => {
      dragging = false;
    };
    on(canvas, "pointerup", event => {
      const isClick = dragging && Math.hypot(event.clientX - pointerDownX, event.clientY - pointerDownY) < 7;
      endDrag();
      if (!isClick) return;
      const bounds = canvas.getBoundingClientRect();
      raycaster.setFromCamera(new THREE.Vector2(
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
      ), camera);
      const hit = raycaster.intersectObjects(notes, true)[0];
      if (hit) { const index = notes.findIndex(note => note === hit.object || note.children.includes(hit.object)); if (index >= 0) onSelect(index); }
    }, { passive: true });
    on(canvas, "pointercancel", endDrag, { passive: true });
    on(canvas, "lostpointercapture", endDrag, { passive: true });
    on(
      canvas,
      "pointerleave",
      () => {
        if (!dragging) {
          pointer.set(0, 0);
          invalidate();
        }
      },
      { passive: true },
    );
    on(canvas, "webglcontextlost", (event) => {
      event.preventDefault();
      cancelAnimationFrame(raf);
      raf = 0;
      contextLost = true;
      markFallback();
    });
    on(canvas, "webglcontextrestored", () => {
      contextLost = false;
      invalidate();
    });
    resize();
    return {
      setProgress(value) {
        if (destroyed || !Number.isFinite(value)) return;
        progress = clamp(value, 0, 1);
        invalidate();
      },
      setMode(mode) {
        if (destroyed) return;
        if (mode === "hello") {
          helloStarted = elapsed;
          invalidate();
          return;
        }
        currentMode = ["capture", "connect", "return"].includes(mode)
          ? mode
          : "home";
        invalidate();
      },
      setPaused(value) {
        if (destroyed) return;
        paused = Boolean(value);
        if (paused) helloStarted = -10;
        if (paused) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
        lastRender = performance.now();
        invalidate();
      },
      dispose,
    };
  } catch {
    dispose();
    return inertScene();
  }
}
