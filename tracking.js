// Select the minimum total cost for up to two detections. Keep position continuity
// even if the detector flips a handedness label for one frame.
const cap = (n, l, h) => Math.max(l, Math.min(h, n));
export function matchTracks(candidates, previous, aspect, now) {
  const costs = candidates.map(({ f, label, confidence }) =>
    previous.map((h) => {
      const elapsed = cap(now - (h.captureTime??h.lastSeen), 0, 180);
      const dx = (f.centerU - h.centerU - (h.vx || 0) * elapsed) * aspect;
      const dy = f.centerV - h.centerV - (h.vy || 0) * elapsed;
      const dist = Math.hypot(dx, dy);
      const gate = cap(h.palm * 2.05 + elapsed * 0.0018, 0.23, 0.63);
      const labelCost = label && h.label && label !== h.label ? 0.14 * (confidence || 0.55) : 0;
      const sizeCost = 0.082 * Math.abs(Math.log(f.palm / h.palm));
      return dist > gate ? Infinity : dist + labelCost + sizeCost + (h.missing ? .025 : 0);
    }),
  );
  let bestScore = Infinity,
    best = [];
  function scan(i, mask, score, ids) {
    if (score >= bestScore) return;
    if (i === costs.length) {
      bestScore = score;
      best = ids;
      return;
    }
    for (let k = 0; k < previous.length; k++)
      if (!(mask & (1 << k))) scan(i + 1, mask | (1 << k), score + costs[i][k], ids.concat(k));
    scan(i + 1, mask, score + 0.60, ids.concat(-1));
  }
  scan(0, 0, 0, []);
  const assigned = new Map();
  best.forEach((k, i) => {
    if (k >= 0) assigned.set(candidates[i], previous[k]);
  });
  return assigned;
}
export function widthFor(quality, ms, count, small, last) {
  if (quality === 'fast') return 320;
  if (quality === 'high') return 640;
  // Preserve detail for tiny or temporarily lost hands when the device has headroom.
  if (ms > 95) return 320;
  if (ms > 65) return 384;
  if ((!count || small) && ms <= 42) return 576;
  if ((!count || small) && ms <= 65) return 448;
  if (ms > 42) return Math.min(last, 448);
  if (ms < 31) return 480;
  return last;
}
// Reject collapsed predictions and use relative bone lengths as a soft constraint.
// Preserve the observed direction. Never propagate invalid joints into the rig.
export function stabilize(rig, points) {
  const sizes = (rig.lengths ??= new Float32Array(21));
  const palm = Math.max(0.01, points[0].distanceTo(points[9]));
  for (let k = 1; k <= 17; k += 4) {
    for (let j = 1; j <= 3; j++) {
      const i = k + j,
        p = points[i],
        base = points[i - 1];
      const size = p.distanceTo(base) / palm;
      if (size < 0.01) continue;
      const ref = sizes[i] || cap(size, 0.14, 0.74);
      const next = cap(size, ref * 0.78, ref * 1.23);
      sizes[i] = ref + (next - ref) * 0.09;
      const weight = Math.abs(size - ref) > 0.24 * ref ? 0.73 : 0.22;
      const target = (next * (1 - weight) + ref * weight) / size;
      p.sub(base).multiplyScalar(target).add(base);
    }
  }
}
export function recognize(f, previous, now, sensitivity = 50) {
  const adjust = (sensitivity - 50) * 0.0014;
  const close = 0.275 + adjust,
    open = 0.455 + adjust;
  const fist = f.curls >= 3 && f.indexCurl && f.extended === 0;
  const fistHold = f.curls >= 2 && f.extended <= 1 && !f.pointing;
  const pin = f.pinch < close && f.planarPinch < close + 0.035 && f.thumbDepth < 0.29;
  const pinHold = f.pinch < open && f.planarPinch < open + 0.035 && f.thumbDepth < 0.43;
  let candidate = 'open';
  if (fist) candidate = 'fist';
  else if (previous?.grip === 'fist' && fistHold && !pin) candidate = 'fist';
  else if (pin || (previous?.grip === 'pinch' && pinHold)) candidate = 'pinch';
  const current = previous?.grip || 'open';
  if (candidate === current) return { grip: current, pending: null, since: now };
  const strong =
    candidate === 'fist'
      ? f.curls === 4
      : candidate === 'pinch'
        ? f.pinch < close * 0.64 && f.thumbDepth < 0.18
        : (f.extended >= 3 || f.pointing) && f.pinch > open;
  // Require confirmation after a gap or for a new hand, even on a strong first frame.
  if (strong && previous && !previous.missing) return { grip: candidate, pending: null, since: now };
  const pending = previous?.pending === candidate && !previous.missing;
  const since = pending ? previous.since : now;
  const wait = candidate === 'open' ? 48 : 26;
  if (pending && now - since >= wait) return { grip: candidate, pending: null, since: now };
  return { grip: current, pending: candidate, since };
}

export function gestureFeatures(a, aspect, worldPoints) {
  const p = (i) => [a[i].x * aspect, a[i].y, (a[i].z || 0) * aspect * 0.65];
  const d = (x, y) => Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
  const pts = Array.from({ length: 21 }, (_, i) => p(i));
  const len = (i, j) => d(pts[i], pts[j]);
  const palm = Math.max(0.018, (len(0, 9) + len(5, 17)) * 0.5);
  const center = [0, 1, 2].map((k) => (pts[0][k] + pts[5][k] + pts[9][k] + pts[13][k] + pts[17][k]) / 5);
  const bend = (i, j, k) => {
    const x = pts[i].map((v, n) => v - pts[j][n]),
      y = pts[k].map((v, n) => v - pts[j][n]);
    const mag = Math.hypot(...x) * Math.hypot(...y);
    return mag > 1e-8 ? Math.max(-1, Math.min(1, x.reduce((sum, v, n) => sum + v * y[n], 0) / mag)) : -1;
  };
  const metric = worldPoints?.length === 21 && worldPoints.every((p) => Number.isFinite(p.x + p.y + p.z));
  const mDist = (i, j) => {
    const u = worldPoints[i],
      v = worldPoints[j];
    return Math.hypot(u.x - v.x, u.y - v.y, u.z - v.z);
  };
  const mSize = metric ? (mDist(0, 9) + mDist(5, 17)) * 0.5 : 0;
  const fingers = [5, 9, 13, 17].map((i) => {
    const pip = bend(i, i + 1, i + 2),
      dip = bend(i + 1, i + 2, i + 3);
    const reach = len(i, i + 3) / Math.max(0.008, len(i, i + 1) + len(i + 1, i + 2) + len(i + 2, i + 3));
    const inward = d(pts[i + 3], center) / palm;
    const compact =
      mSize > 0.015 &&
      mDist(i, i + 3) / Math.max(0.001, mDist(i, i + 1) + mDist(i + 1, i + 2) + mDist(i + 2, i + 3)) < 0.72 &&
      mDist(0, i + 3) < mSize * 1.28;
    const curled =
      compact ||
      (pip > -0.52 && reach < 0.83) ||
      (reach < 0.67 && inward < 0.95) ||
      (pip > -0.72 && dip > -0.5 && inward < 0.9);
    const extended = !curled && pip < -0.78 && reach > 0.85 && inward > 1.04;
    return { curled, extended, reach, inward };
  });
  const curls = fingers.filter((f) => f.curled).length,
    extended = fingers.filter((f) => f.extended).length;
  const pinch = mSize > 0.015 ? (0.62 * len(4, 8)) / palm + (0.38 * mDist(4, 8)) / mSize : len(4, 8) / palm;
  const planarPinch = Math.hypot((a[4].x - a[8].x) * aspect, a[4].y - a[8].y) / palm;
  const thumbDepth = Math.abs(pts[4][2] - pts[8][2]) / palm;
  return {
    palm,
    pinch,
    planarPinch,
    thumbDepth,
    curls,
    extended,
    pointing: fingers[0].extended && curls >= 2,
    indexCurl: fingers[0].curled,
    centerU: center[0] / aspect,
    centerV: center[1],
  };
}

// Time-based scalar filtering, including log-depth to suppress proportional jitter.
// A single anomalous depth measurement cannot move a hand through the scene.
export function stableDepth(raw,old,t){
 if(!Number.isFinite(raw)||raw<=0)return old??null;
 const x=Math.log(raw);
 if(!old||t-old.t>450||t<=old.t)return {t,value:x,raw:x,velocity:0,pending:null};
 const dt=cap((t-old.t)/1000,.008,.2);
 let sample=x,pending=null;
 if(Math.abs(x-old.raw)>.34){
  if(old.pending===null||Math.abs(old.pending-x)>.18){pending=x;sample=old.raw;}
 }
 const a=(f)=>1/(1+1/(2*Math.PI*f*dt));
 const velocity=old.velocity+( (sample-old.raw)/dt-old.velocity)*a(3);
 const cutoff=cap(2.2+Math.abs(velocity)*1.8,2.2,16);
 return {t,value:old.value+(sample-old.value)*a(cutoff),raw:sample,velocity,pending};
}
// Keep contact geometry from becoming rubbery due to framewise neural bone-length noise.
export function stabilizePhysical(rig,points){
 const lengths=rig.physicalLengths??=new Float32Array(21);
 for(const base of [1,5,9,13,17])for(let i=base+1;i<=base+3;i++){
  const p=points[i],parent=points[i-1],d=p.distanceTo(parent);
  if(d<.005||!Number.isFinite(d))continue;
  const ref=lengths[i]||d;
  const bounded=cap(d,ref*.84,ref*1.16);
  lengths[i]=ref+(bounded-ref)*.035;
  p.sub(parent).multiplyScalar((ref*.70+bounded*.30)/d).add(parent);
 }
}

// Filter rigid translation, observed scale and dimensionless joint offsets separately.
// This preserves free proportions and coherent movement instead of stretching the hand
// when different joints happen to receive different smoothing coefficients.
const palmIds=[0,5,9,13,17];
export function smoothPhysicalPose(points,previous,t,smooth=.2){
 const root=[0,0,0];
 for(const i of palmIds){root[0]+=points[i].x/5;root[1]+=points[i].y/5;root[2]+=points[i].z/5}
 const xyz=p=>[p.x,p.y,p.z],distance=(a,b)=>Math.hypot(...a.map((v,k)=>v-b[k]));
 const scale=Math.max(.001,(distance(xyz(points[0]),xyz(points[9]))+distance(xyz(points[5]),xyz(points[17])))*.5);
 const shape=points.map(p=>xyz(p).map((v,k)=>(v-root[k])/scale));
 if(!previous||t<=previous.t||t-previous.t>450)return {t,root,scale,shape,rawRoot:root,rawScale:scale,rawShape:shape,velocity:[0,0,0],scaleSpeed:0};
 const dt=cap((t-previous.t)/1000,.008,.25),a=f=>1-Math.exp(-2*Math.PI*f*dt);
 const mix=(v,w,k)=>v+(w-v)*k;
 const velocity=root.map((v,k)=>mix(previous.velocity[k],(v-previous.rawRoot[k])/dt,a(4)));
 const rootRate=cap(3.6-smooth*1.4+Math.hypot(...velocity)*2.8,2,30);
 const filteredRoot=root.map((v,k)=>mix(previous.root[k],v,a(rootRate)));
 const scaleSpeed=mix(previous.scaleSpeed,Math.log(scale/previous.rawScale)/dt,a(4));
 const filteredScale=Math.exp(mix(Math.log(previous.scale),Math.log(scale),a(cap(3.2-smooth+Math.abs(scaleSpeed)*2,2,24))));
 const filteredShape=shape.map((p,i)=>{
  const speed=distance(p,previous.rawShape[i])/dt;
  const cutoff=cap(4.2-smooth*1.6+speed*.95,2.5,27);
  return p.map((v,k)=>mix(previous.shape[i][k],v,a(cutoff)));
 });
 // Track each phalanx relative to its parent, rather than smoothing the tip
 // independently of the joint beneath it. No fixed bone-length template.
 const rawSegments=Array(21).fill(null),pendingSegments=Array(21).fill(null);
 const diff=(p,q)=>p.map((v,k)=>v-q[k]);
 const norm=p=>Math.hypot(...p);
 for(const base of [1,5,9,13,17])for(let i=base+1;i<=base+3;i++){
  const measured=diff(shape[i],shape[i-1]);
  const lastRaw=previous.rawSegments?.[i]??diff(previous.rawShape[i],previous.rawShape[i-1]);
  const lastFiltered=diff(previous.shape[i],previous.shape[i-1]);
  const ratio=norm(measured)/Math.max(.0001,norm(lastRaw));
  let target=measured;
  // Reject an isolated collapsed or elongated segment, but accept a confirmed
  // change on the next observation. This is temporal, not a size restriction.
  if(ratio<.48||ratio>2.05){
   const pending=previous.pendingSegments?.[i];
   if(!pending||distance(pending,measured)>Math.max(.025,norm(measured)*.3)){
    pendingSegments[i]=measured;target=lastRaw;
   }
  }
  rawSegments[i]=target;
  const speed=distance(target,lastRaw)/dt;
  const cutoff=cap(4.8-smooth*1.5+speed*2.2,3,36);
  const segment=lastFiltered.map((v,k)=>mix(v,target[k],a(cutoff)));
  filteredShape[i]=filteredShape[i-1].map((v,k)=>v+segment[k]);
 }
 return {t,root:filteredRoot,scale:filteredScale,shape:filteredShape,rawRoot:root,rawScale:scale,rawShape:shape,rawSegments,pendingSegments,velocity,scaleSpeed};
}
export function writePhysicalPose(state,points){
 for(let i=0;i<21;i++)points[i].set(...state.shape[i].map((v,k)=>state.root[k]+v*state.scale));
 return points;
}
