// A single continuous subdivision surface. Compile topology and weights once,
// then deform only the control cage from the 21 tracked joint positions.
function subdivision(faces, count) {
  const edges = new Map(),
    neighbours = Array.from({ length: count }, () => []),
    incident = neighbours.map(() => []);
  const edge = (a, b) => edges.get(Math.min(a, b) * count + Math.max(a, b));
  const average = (ids, w = 1) => ids.map((i) => [i, w / ids.length]);
  const centers = faces.map((f) => average(f));
  faces.forEach((f, k) =>
    f.forEach((a, j) => {
      const b = f[(j + 1) % f.length];
      let e = edge(a, b);
      if (!e) {
        e = { a, b, faces: [], id: count + edges.size };
        edges.set(Math.min(a, b) * count + Math.max(a, b), e);
        neighbours[a].push(b);
        neighbours[b].push(a);
      }
      e.faces.push(k);
      incident[a].push(k);
    }),
  );
  const weights = neighbours.map((adj, i) => {
    if (!adj.length) return [[i, 1]];
    const n = adj.length;
    return [
      [i, (n - 2) / n],
      ...average(adj, 1 / n),
      ...incident[i].flatMap((k) => average(faces[k], 1 / (n * n))),
    ];
  });
  for (const e of edges.values()) {
    if (e.faces.length !== 2) throw Error('Incomplete hand surface');
    weights.push([[e.a, 0.25], [e.b, 0.25], ...e.faces.flatMap((k) => average(faces[k], 0.25))]);
  }
  const base = weights.length;
  weights.push(...centers);
  const quads = faces.flatMap((f, k) =>
    f.map((v, j) => [v, edge(v, f[(j + 1) % 4]).id, base + k, edge(v, f[(j + 3) % 4]).id]),
  );
  const offset = [0],
    from = [],
    coeff = [];
  weights.forEach((row) => {
    const merged = new Map();
    for (const [v, w] of row) merged.set(v, (merged.get(v) || 0) + w);
    for (const [v, w] of merged) {
      from.push(3 * v);
      coeff.push(w);
    }
    offset.push(from.length);
  });
  const ids = new Uint16Array(from),
    factors = new Float32Array(coeff),
    offsets = new Uint32Array(offset);
  return {
    quads,
    count: weights.length,
    apply(src, dst) {
      for (let i = 0, k = 0; i < offsets.length - 1; i++) {
        let x = 0,
          y = 0,
          z = 0;
        for (let j = offsets[i]; j < offsets[i + 1]; j++) {
          const a = ids[j],
            w = factors[j];
          x += w * src[a];
          y += w * src[a + 1];
          z += w * src[a + 2];
        }
        dst[k++] = x;
        dst[k++] = y;
        dst[k++] = z;
      }
    },
  };
}
const levels = [-0.61, -0.53, -0.33, -0.12, 0, 0.22, 0.46, 0.72, 1];
const radii = [0.495, 0.482, 0.437, 0.404, 0.407, 0.493, 0.608, 0.664, 0.666];
const thick = [0.335, 0.327, 0.301, 0.268, 0.265, 0.308, 0.336, 0.298, 0.238];
const folds = [
  [0, 0.27, 1.04],
  [0, 0.68, 0.98],
  [0, 0.91, 1.01],
  [0, 1, 1.04],
  [1, 0.13, 0.96],
  [1, 0.58, 0.89],
  [1, 0.91, 0.91],
  [1, 1, 0.94],
  [2, 0.13, 0.86],
  [2, 0.54, 0.84],
  [2, 0.82, 0.74],
  [2, 0.965, 0.49],
  [2, 1, 0.21],
];
const oct = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
];
const palm = (r, c, z) => r * 27 + c * 3 + z;
function topology() {
  let n = levels.length * 27;
  const quads = [],
    rings = [];
  const connect = (a, b) =>
    a.forEach((v, j) => quads.push([v, b[j], b[(j + 1) % a.length], a[(j + 1) % a.length]]));
  const patch = (r, start, flip) => {
    for (let i = start; i < start + 2; i++)
      for (let j = 0; j < 2; j++) {
        const f = [r(i, j), r(i + 1, j), r(i + 1, j + 1), r(i, j + 1)];
        quads.push(flip ? f.reverse() : f);
      }
  };
  for (let i = 0; i < 8; i += 2) patch((c, z) => palm(0, c, z), i, false);
  for (let i = 0; i < levels.length - 1; i++) {
    for (let j = 0; j < 8; j++)
      for (const z of [0, 2]) {
        const f = [palm(i, j, z), palm(i + 1, j, z), palm(i + 1, j + 1, z), palm(i, j + 1, z)];
        quads.push(z === 2 ? f.reverse() : f);
      }
    for (const c of [0, 8])
      for (let z = 0; z < 2; z++) {
        if (!c && (i === 5 || i === 6)) continue;
        const f = [palm(i, c, z), palm(i + 1, c, z), palm(i + 1, c, z + 1), palm(i, c, z + 1)];
        quads.push(c ? f : f.reverse());
      }
  }
  for (let finger = 0; finger < 5; finger++) {
    let ring = oct.map(([x, z]) => (finger ? palm(8, finger * 2 - 1 + x, z + 1) : palm(6 + x, 0, z + 1)));
    const rows = [];
    for (const _ of folds) {
      const next = oct.map(() => n++);
      connect(ring, next);
      rows.push(next);
      ring = next;
    }
    const center = n++;
    for (let j = 0; j < 8; j += 2) quads.push([ring[j], ring[(j + 7) % 8], center, ring[j + 1]]);
    rings.push({ rows, center });
  }
  const coarse = subdivision(quads, n),
    fine = subdivision(coarse.quads, coarse.count);
  return { n, rings, coarse, fine };
}
// Accumulate area-weighted triangle normals directly in the persistent attributes.
// This is the real-time hot path for both levels of detail.
function refreshNormals(g) {
  const p = g.attributes.position.array,
    n = g.attributes.normal.array,
    index = g.index.array;
  n.fill(0);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3,
      b = index[i + 1] * 3,
      c = index[i + 2] * 3;
    const ux = p[b] - p[a],
      uy = p[b + 1] - p[a + 1],
      uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a],
      vy = p[c + 1] - p[a + 1],
      vz = p[c + 2] - p[a + 2];
    const x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx;
    n[a] += x;
    n[a + 1] += y;
    n[a + 2] += z;
    n[b] += x;
    n[b + 1] += y;
    n[b + 2] += z;
    n[c] += x;
    n[c + 1] += y;
    n[c + 2] += z;
  }
  for (let i = 0; i < n.length; i += 3) {
    const x = n[i],
      y = n[i + 1],
      z = n[i + 2],
      k = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
    n[i] = x * k;
    n[i + 1] = y * k;
    n[i + 2] = z * k;
  }
  g.attributes.normal.needsUpdate = true;
}
let layout, foldMap;
// Fold lines remain anchored to the palm as the wrist turns.
function palmMap(T) {
  if (typeof document === 'undefined') return null;
  if (foldMap) return foldMap;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 512, 512);
  ctx.lineCap = 'round';
  const stroke = (path, width, opacity) => {
    ctx.strokeStyle = 'rgba(135,53,39,' + opacity + ')';
    ctx.lineWidth = width;
    ctx.stroke(path);
  };
  for (const d of [
    'M112 193 C155 189 198 207 221 258 S245 333 307 370',
    'M122 202 C207 180 246 243 358 255',
    'M181 152 C241 189 344 165 406 190',
    'M218 341 Q267 304 272 219',
    'M178 391 Q240 409 306 391',
  ]) {
    const path = new Path2D(d);
    stroke(path, 10, 0.026);
    stroke(path, 4, 0.055);
    stroke(path, 1.7, 0.12);
  }
  foldMap = new T.CanvasTexture(canvas);
  foldMap.colorSpace = T.SRGBColorSpace;
  return foldMap;
}

export function makeAnatomy(T, scene, slot) {
  const { n, rings, coarse, fine } = (layout ??= topology());
  const vec = () => new T.Vector3(),
    cage = new Float32Array(n * 3),
    mid = new Float32Array(coarse.count * 3);
  // Unmirrored camera coordinates: left and right retain their anatomical chirality.
  const side = slot === 0 ? 1 : -1;
  // Vertex normals and per-vertex occlusion hints give the creases depth without shadow maps.
  const tone = new Float32Array(cage.length).fill(1);
  const shade = (i, v) => tone.fill(v, i * 3, i * 3 + 3);
  for (let i = 0; i <= 8; i++)
    for (let z = 0; z < 3; z++) {
      shade(palm(8, i, z), i % 2 ? 1 : i > 0 && i < 8 ? 0.58 : 0.96);
      shade(palm(4, i, z), 0.85);
    }
  for (const { rows } of rings)
    rows.forEach((row, j) =>
      row.forEach((v, k) => {
        const crease = (j === 3 || j === 7) && k >= 4 && k <= 6;
        shade(v, crease ? 0.58 : j === 0 ? 0.89 : j >= 9 ? 1.05 : 1);
        if (j >= 9) {
          tone[3 * v + 1] *= 0.93;
          tone[3 * v + 2] *= 0.92;
        }
      }),
    );
  const sourceUV = new Float32Array(n * 3);
  for (let r = 0; r < levels.length; r++)
    for (let j = 0; j < 9; j++)
      for (let k = 0; k < 3; k++) {
        const i = palm(r, j, k) * 3;
        sourceUV[i] = 0.05 + (0.9 * j) / 8;
        sourceUV[i + 1] = k === 2 ? 0.22 + 0.66 * levels[r] : k === 1 ? 0.05 : 0;
      }
  for (const { rows, center } of rings) for (const j of [...rows.flat(), center]) sourceUV[3 * j + 1] = 1;
  const surface = new T.MeshPhongMaterial({
    map: palmMap(T),
    color: 0xe8af90,
    specular: 0x302323,
    shininess: 24,
    vertexColors: true,
  });
  const uvMid = new Float32Array(mid.length);
  coarse.apply(sourceUV, uvMid);
  const builds = [coarse, fine].map((step, i) => {
    const g = new T.BufferGeometry(),
      pos = new T.BufferAttribute(new Float32Array(3 * step.count), 3);
    pos.setUsage(T.DynamicDrawUsage);
    g.setAttribute('position', pos);
    g.setAttribute(
      'normal',
      new T.BufferAttribute(new Float32Array(pos.array.length), 3).setUsage(T.DynamicDrawUsage),
    );
    const colors = new Float32Array(pos.array.length);
    if (i) fine.apply(mid, colors);
    else {
      coarse.apply(tone, mid);
      colors.set(mid);
    }
    g.setAttribute('color', new T.BufferAttribute(colors, 3));
    const uv3 = i ? new Float32Array(colors.length) : uvMid;
    if (i) fine.apply(uvMid, uv3);
    const uv = new Float32Array(step.count * 2);
    for (let k = 0; k < step.count; k++) {
      uv[2 * k] = uv3[3 * k];
      uv[2 * k + 1] = uv3[3 * k + 1];
    }
    g.setAttribute('uv', new T.BufferAttribute(uv, 2));
    g.setIndex(step.quads.flatMap(([a, b, c, d]) => (side < 0 ? [a, c, b, a, d, c] : [a, b, c, a, c, d])));
    return g;
  });
  const group = new T.Group(),
    skin = new T.Mesh(builds[1], surface);
  skin.frustumCulled = false;
  const profile = [
    [0.76, 0.5],
    [0.96, 0.5],
    [1, 0.39],
    [1, -0.39],
    [0.96, -0.5],
    [0.76, -0.5],
    [0.76, 0.5],
  ];
  const rim = new T.LatheGeometry(
    profile.reverse().map(([r, h]) => new T.Vector2(r, h)),
    36,
  );
  const cuff = new T.Mesh(rim, new T.MeshPhongMaterial({ color: slot ? 0xf66b2d : 0x377afb, shininess: 16 }));
  const nails = new T.InstancedMesh(
    new T.SphereGeometry(1, 12, 8),
    new T.MeshPhongMaterial({ color: 0xf3c4ad, shininess: 48 }),
    5,
  );
  nails.frustumCulled = false;
  nails.instanceMatrix.setUsage(T.DynamicDrawUsage);
  group.add(skin, nails, cuff);
  group.visible = false;
  scene.add(group);
  const x = vec(),
    y = vec(),
    z = vec(),
    q = vec(),
    c = vec(),
    kn = vec(),
    along = vec(),
    across = vec(),
    front = vec(),
    basis = vec();
  const rot = new T.Matrix4(),
    quat = new T.Quaternion(),
    scale = vec();
  const digits = [1, 5, 9, 13, 17],
    widths = [0.181, 0.146, 0.154, 0.142, 0.121];
  const chain = [vec(), vec(), vec(), vec()],
    dirs = [vec(), vec(), vec()];
  const ends = Array.from({ length: 9 }, vec);
  let span = 0;
  function update(p, light, alpha, reset, freeProportions=false) {
    kn.copy(p[5]).add(p[9]).add(p[13]).add(p[17]).multiplyScalar(0.25);
    x.subVectors(p[17], p[5]);
    y.subVectors(kn, p[0]);
    const length = y.length(),
      measure = freeProportions?x.length():T.MathUtils.clamp(x.length(), length * 0.63, length * 1.17);
    if (length < 0.001 || x.lengthSq() < 1e-8 || q.crossVectors(x, y).lengthSq() < 1e-10) {
      group.visible = false;
      return;
    }
    span = freeProportions || !span || reset ? measure : span + (measure - span) * 0.52;
    const w = span;
    y.normalize();
    z.crossVectors(x, y).normalize();
    x.crossVectors(y, z).normalize();
    z.multiplyScalar(side);
    for (let j = 1; j < 9; j += 2) ends[j].copy(p[3 + 2 * j]);
    for (let j = 2; j < 8; j += 2)
      ends[j]
        .copy(ends[j - 1])
        .lerp(ends[j + 1], 0.5)
        .addScaledVector(y, -0.052 * w);
    ends[0].copy(p[5]).addScaledVector(x, -0.163 * w);
    ends[8].copy(p[17]).addScaledVector(x, 0.131 * w);
    for (let r = 0; r < levels.length; r++) {
      const t = levels[r],
        blend = Math.max(0, (t - 0.36) / 0.64);
      for (let j = 0; j < 9; j++) {
        const u = (j - 4) / 4;
        c.copy(p[0])
          .addScaledVector(y, length * t)
          .addScaledVector(x, radii[r] * u * w);
        if (blend) c.lerp(q.copy(ends[j]).addScaledVector(y, (t - 1) * length), blend);
        const arch = Math.max(0, 1 - Math.abs(t - 0.45) * 2);
        const pad = arch * (0.091 * Math.exp(-((u + 0.62) ** 2) * 6) + 0.052 * u * u - 0.027);
        for (let k = 0; k < 3; k++) {
          const tendon = k === 0 && j % 2 && r >= 5 && r <= 7 ? 0.026 : 0;
          const depth = (k - 1) * thick[r] * (1 - 0.38 * u * u) + pad * (k === 2 ? 1 : 0.22) - tendon;
          q.copy(c).addScaledVector(z, depth * w);
          // Blend only the thumb-side palm cage into the observed CMC.
          // The weight falls to zero at the wrist and index knuckle.
          if (r >= 5 && r <= 7 && j <= 2) {
            const radial = (r === 6 ? 1 : 0.45) * (1 - j / 3) * 0.42;
            basis.copy(p[0]).addScaledVector(y, length * 0.46).addScaledVector(x, -0.5 * w);
            basis.subVectors(p[1], basis);
            if (basis.length() > w * 0.48) basis.setLength(w * 0.48);
            q.addScaledVector(basis, radial);
          }
          q.toArray(cage, 3 * palm(r, j, k));
        }
      }
    }
    cuff.position.copy(p[0]).addScaledVector(y, -0.295 * length);
    cuff.scale.set(0.51 * w, 0.18 * length, 0.38 * w);
    cuff.quaternion.setFromRotationMatrix(rot.makeBasis(x, y, q.copy(z).multiplyScalar(side)));
    for (let i = 0; i < 5; i++) {
      const thumb = i === 0,
        start = digits[i],
        radius = widths[i] * w;
      for (let j = 0; j < 4; j++) chain[j].copy(p[start + j]);
      // Keep the entire metacarpal from the tracked CMC instead of shortening it.
      if (thumb) chain[0].copy(p[1]);
      for (let j = 0; j < 3; j++) dirs[j].subVectors(chain[j + 1], chain[j]).normalize();
      basis.copy(x);
      if (thumb) basis.multiplyScalar(0.6).addScaledVector(y, 0.8);
      const { rows, center } = rings[i];
      for (let j = 0; j < rows.length; j++) {
        const [s, t, girth] = folds[j];
        c.copy(chain[s]).lerp(chain[s + 1], t);
        along.copy(dirs[s]);
        if (t > 0.58 && s < 2) along.lerp(dirs[s + 1], (t - 0.58) / 0.84);
        if (t < 0.38 && s > 0) along.lerp(dirs[s - 1], (0.38 - t) / 0.76);
        along.normalize();
        front.crossVectors(basis, along);
        if (front.lengthSq() < 0.003) front.crossVectors(z, along);
        front.normalize().multiplyScalar(side);
        across.crossVectors(along, front).multiplyScalar(side);
        basis.copy(across);
        for (let k = 0; k < 8; k++) {
          const [u, v] = oct[k],
            r = radius * girth * (u && v ? 0.791 : 1.09);
          q.copy(c)
            .addScaledVector(across, r * u)
            .addScaledVector(front, r * v * (v < 0 ? 0.83 : 0.98))
            .toArray(cage, rows[j][k] * 3);
        }
        if (j === 9) {
          q.copy(c).addScaledVector(front, -radius * 0.675);
          quat.setFromRotationMatrix(rot.makeBasis(across, along, front.multiplyScalar(side)));
          scale.set(
            radius * 0.63,
            Math.min(radius * 0.84, chain[2].distanceTo(chain[3]) * 0.39),
            radius * 0.134,
          );
          nails.setMatrixAt(i, rot.compose(q, quat, scale));
        }
      }
      chain[3].toArray(cage, center * 3);
    }
    nails.instanceMatrix.needsUpdate = true;
    skin.geometry = builds[light ? 0 : 1];
    const pos = skin.geometry.attributes.position;
    coarse.apply(cage, light ? pos.array : mid);
    if (!light) fine.apply(mid, pos.array);
    pos.needsUpdate = true;
    refreshNormals(skin.geometry);
    group.position.copy(kn).multiplyScalar(1 - alpha);
    group.scale.setScalar(alpha);
  }
  return { group, update };
}
