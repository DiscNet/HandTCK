// Reference poses for the interactive fitting view. Same 21 joints as a camera sample.
export function pose(T, slot, weights, aspect, yaw, pitch, zoom) {
  const sign = slot ? 1 : -1;
  const V = (x, y, z = 0) => new T.Vector3(x, y, z);
  const p = [
    V(0, -0.98),
    V(-0.48, -0.62, 0.12),
    V(-0.8, -0.34, 0.18),
    V(-1.01, -0.134, 0.255),
    V(-1.165, 0.094, 0.345),
  ];
  const bases = [
    [-0.495, 0.075, 0.025],
    [-0.155, 0.13, 0],
    [0.18, 0.065, 0.02],
    [0.5, -0.055, 0.05],
  ];
  const lengths = [
    [0.53, 0.335, 0.275],
    [0.595, 0.39, 0.295],
    [0.56, 0.35, 0.275],
    [0.44, 0.259, 0.233],
  ];
  const { fist, pinch } = weights;
  for (let i = 0; i < 4; i++) {
    let a = V(...bases[i]);
    p.push(a);
    const closed = [1.24 + i * 0.046, 2.98, 4.33];
    const open = [0.04, 0.21, 0.36].map((t) => t + 0.062 * i + slot * 0.06);
    const pinched = i ? open.map((t) => t + 0.109 * i) : [0.42, 1.83, 2.86];
    const spread = [-0.16, -0.038, 0.093, 0.28][i] * (1 - 0.86 * fist);
    for (let j = 0; j < 3; j++) {
      // Blend flexion angles before forward kinematics to preserve phalanx lengths.
      const theta = open[j] * (1 - pinch - fist) + closed[j] * fist + pinched[j] * pinch;
      const delta = V(spread, Math.cos(theta), Math.sin(theta)).normalize().multiplyScalar(lengths[i][j]);
      a = a.clone().add(delta);
      p.push(a);
    }
  }
  const pinchThumb = [V(-0.79, -0.32, 0.31), V(-0.81, 0.036, 0.6), V(-0.704, 0.482, 0.63)];
  const closedThumb = [V(-0.69, -0.437, 0.5), V(-0.424, -0.34, 0.804), V(-0.076, -0.257, 0.86)];
  for (let j = 0; j < 3; j++)
    p[j + 2]
      .multiplyScalar(1 - pinch - fist)
      .addScaledVector(pinchThumb[j], pinch)
      .addScaledVector(closedThumb[j], fist);
  if (pinch > 0.78) p[4].lerp(p[8].clone().add(V(0.014, 0.062, 0.01)), (pinch - 0.78) / 0.22);
  const factor = Math.min(1, aspect / 1.29) * 1.46 * zoom;
  const rotation = new T.Euler(pitch - 0.07, sign * 0.17 + yaw, -sign * 0.079, 'YXZ');
  return p.map((v) => {
    v.x *= sign;
    v.applyEuler(rotation);
    v.x += sign * 1.32;
    v.y += 0.08;
    return v.multiplyScalar(factor);
  });
}
