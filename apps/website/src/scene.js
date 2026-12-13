import * as THREE from "three";

// This is an original, procedural sculpture. No note data or remote assets enter it.
const INK = "#283d34";
const SAGE = "#8caa8a";
const PAPER = "#fff8e8";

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
