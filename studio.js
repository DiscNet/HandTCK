import { makeAnatomy } from './anatomy.js?v=3';
import { createPhysicalLab } from './physics-lab.js?v=18';
import { LAB, physicalPose, depthSignal, labWorkspace } from './physical-pose.js?v=9';
import { createCaptions } from './captions.js?v=2';
import { pose } from './poses.js?v=2';
import { matchTracks, stabilize, widthFor, recognize, gestureFeatures, stableDepth, smoothPhysicalPose, writePhysicalPose } from './tracking.js?v=5';
const $ = (id) => document.getElementById(id),
  stage = $('stage'),
  video = $('video'),
  overlay = $('overlay'),
  ctx = overlay.getContext('2d');
let T;
try {
  T = await import('https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js');
} catch (e) {
  $('fatal').hidden = false;
  $('fatal').textContent = 'Não foi possível carregar o motor 3D. Verifique sua conexão e recarregue.';
  throw e;
}
let renderer;
try {
  renderer = new T.WebGLRenderer({
    antialias: false,
    alpha: true,
    powerPreference: 'high-performance',
    depth: true,
    stencil: false,
  });
} catch (e) {
  $('fatal').hidden = false;
  $('fatal').textContent = 'Este navegador não disponibiliza WebGL 2. Experimente outro navegador.';
  throw e;
}
renderer.domElement.className = 'render';
renderer.domElement.setAttribute('aria-label', 'Modelos 3D interativos');
stage.prepend(renderer.domElement);
const mobile = matchMedia('(pointer:coarse)').matches || innerWidth < 700;
let pixelRatio = Math.min(devicePixelRatio, mobile ? 0.9 : 1.15);
renderer.setPixelRatio(pixelRatio);
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = T.SRGBColorSpace;
renderer.toneMapping = T.NoToneMapping;
const scene = new T.Scene();
const cam = new T.PerspectiveCamera(38, 1, 0.1, 100);
// Dedicated 3D map camera, with stable world-space framing even on portrait screens.
const labCam=new T.OrthographicCamera(-2,2,2,-2,.1,50);
cam.position.set(0, 0, 11);
cam.lookAt(0, 0, 0);

const grid = new T.GridHelper(28, 24, 0x7b8da7, 0x3a4352);
grid.position.y = -2.96;
grid.material.transparent = true;
grid.material.opacity = 0.16;
scene.add(grid);
const cube = new T.Group();
scene.add(cube);
const geom = new T.BoxGeometry(1.65, 1.65, 1.65);
const colors = [0xff8a48, 0xbf4718, 0xffb779, 0xc25226, 0xf97632, 0xdc5a21],
  attr = geom.getAttribute('position'),
  rgb = new Float32Array(attr.count * 3);
for (let i = 0; i < attr.count; i++) {
  const c = new T.Color(colors[Math.floor(i / 4)]);
  rgb.set([c.r, c.g, c.b], i * 3);
}
geom.setAttribute('color', new T.BufferAttribute(rgb, 3));
cube.add(new T.Mesh(geom, new T.MeshBasicMaterial({ vertexColors: true })));
const edge = new T.LineSegments(
  new T.EdgesGeometry(geom),
  new T.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 }),
);
cube.add(edge);
const halo = new T.Mesh(
  new T.RingGeometry(1.2, 1.24, 40),
  new T.MeshBasicMaterial({ color: 0x235bfa, transparent: true, opacity: 0.48, side: T.DoubleSide }),
);
halo.rotation.x = -Math.PI / 2;
halo.position.y = -2.48;
scene.add(halo);
const shadow = new T.Mesh(
  new T.CircleGeometry(1.08, 32),
  new T.MeshBasicMaterial({ color: 0x345cb1, transparent: true, opacity: 0.1, depthWrite: false }),
);
shadow.rotation.x = -Math.PI / 2;
shadow.position.y = -2.47;
scene.add(shadow);
const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z),
  Q = () => new T.Quaternion(),
  clamp = T.MathUtils.clamp;
const initialQ = Q().setFromEuler(new T.Euler(0.42, -0.62, 0.04));
let target = { p: V(), q: initialQ.clone(), s: 1 };
cube.quaternion.copy(initialQ);
const cursors = [0x235bfa, 0xff742b].map((c) => {
  const g = new T.Group();
  const ring = new T.Mesh(
    new T.RingGeometry(0.12, 0.17, 20),
    new T.MeshBasicMaterial({
      color: c,
      transparent: true,
      opacity: 0.95,
      side: T.DoubleSide,
      depthTest: false,
    }),
  );
  const dot = new T.Mesh(
    new T.CircleGeometry(0.035, 12),
    new T.MeshBasicMaterial({ color: c, depthTest: false }),
  );
  g.add(ring, dot);
  g.visible = false;
  g.renderOrder = 20;
  ring.renderOrder = 20;
  dot.renderOrder = 21;
  scene.add(g);
  return g;
});
let worker = null,
  workerReady = false,
  framePending = false,
  frameTimer = 0,
  frameDeadline = 0,
  trackInterval = 0,
  avgInference = 0,
  quality = 'auto',
  preview = true,
  visualDirty = true,
  lowWindows = 0,
  highWindows = 0,
  engineName = '';
const ui = {
  hint: $('hint'),
  hands: $('hands'),
  smooth: $('smooth'),
  fps: $('fps'),
  hz: $('hz'),
  engine: $('engine'),
};
let smoothRate = 35 - Number(ui.smooth.value) * 0.23;
ui.smooth.oninput = () => {
  smoothRate = 35 - Number(ui.smooth.value) * 0.23;
};
function setText(el, value) {
  if (el.textContent !== value) el.textContent = value;
}
function hint(value) {
  setText(ui.hint, value);
}
function setDPR(value) {
  const d = Math.max(0.5, Math.min(devicePixelRatio, value));
  if (Math.abs(d - pixelRatio) < 0.025) return;
  pixelRatio = d;
  renderer.setPixelRatio(d);
  visualDirty = true;
}
$('quality').onchange = (e) => {
  quality = e.target.value;
  lowWindows = highWindows = 0;
  setDPR(quality === 'fast' ? 0.65 : quality === 'high' ? (mobile ? 1 : 1.5) : mobile ? 0.9 : 1.15);
  trackInterval = quality === 'high' ? 30 : 0;
};
let stageCameraMode=false;
let interaction = 'follow',
  handLimit = 2,
  preferredDelegate = 'GPU',
  actualDelegate = '',
  frameCallback = 0,
  frameCost = 0,
  lastResultAt = 0,
  samplePeriod = 33;
const velocity = V(),
  previousTarget = V(),
  displayTarget = V();
let motionSession = null,
  previousSampleTime = 0, lastCaptureSample = 0;
let mode = 'move',
  stream = null,
  landmarker = null,
  running = false,
  busy = false,
  generation = 0,
  session = null,
  tracked = [],
  manual = null,
  lastVideo = -1,
  lastInference = 0,
  renderCount = 0,
  detectCount = 0,
  metricTime = performance.now(),
  lastFrame = metricTime,
  ratio = 1,
  gestureText = '';
const modeNames = { move: 'Mover', rotate: 'Girar', scale: 'Escala' },
  modeHints = {
    move: 'Faça uma pinça ou feche a mão sobre o cubo. Abra para soltar.',
    rotate: 'Segure o cubo e gire o pulso ou desloque a mão.',
    scale: 'Segure o cubo e mova a mão para cima para ampliar, ou para baixo para reduzir.',
  };
const ray = new T.Raycaster(),
  plane = new T.Plane(V(0, 0, 1), 0);
// Separate render targets for the two hands; geometry, materials and prediction are lightweight.
const followHints = {
  move: 'Mova as mãos e os dedos livremente.',
  rotate: 'Posição fixa para observar a rotação dos pulsos.',
  scale: 'Aproxime ou afaste as mãos para mudar o tamanho.',
};
let handModel = 'anatomy';
let physicalLab=null,physicsLoading=false,physicsFailed=false,physicalReference=.16,physicalCalibrated=false;
const physicalSelected=()=>interaction==='physics'&&!stageCameraMode;
let labViewZoom=1;
function updateSceneCamera(){
 const physical=physicalSelected();
 grid.visible=!physical;
 if(physical){
  // Frame the reachable work area, not the remote edges of a large empty map.
  const {width,height}=labWorkspace(cam.aspect);
  labCam.left=-width/2;labCam.right=width/2;labCam.top=height/2;labCam.bottom=-height/2;
  labCam.position.set(0,2.25,7.6);labCam.lookAt(0,.12,0);
  labCam.zoom=labViewZoom;labCam.updateMatrixWorld();labCam.updateProjectionMatrix();
 }else{cam.position.set(0,0,11);cam.lookAt(0,0,0);cam.zoom=1}
 cam.updateMatrixWorld();cam.updateProjectionMatrix();visualDirty=true;
}
function physicsState(text){setText($('physicsState'),text);if(!text.startsWith('Falha'))$('physicsState').removeAttribute('title');const held=String(text.startsWith('Segurando'));if($('physicsHud').dataset.held!==held)$('physicsHud').dataset.held=held}
async function ensurePhysics(){
 if(physicalLab||physicsLoading||physicsFailed)return;
 physicsLoading=true;physicsState('Carregando física…');
 try{const C=await import('https://cdn.jsdelivr.net/npm/cannon-es@0.20.0/dist/cannon-es.js');physicalLab=createPhysicalLab(T,C,scene);physicalLab.setDebug($('collisionDebug').checked);physicalLab.show(physicalSelected());physicsState('Cubo livre');visualDirty=true}
 catch(e){console.error('Motor físico indisponível',e);physicsFailed=true;physicsState('Falha ao carregar a física. Pressione Redefinir.')}
 finally{physicsLoading=false}
}
$('collisionTest').onclick=async()=>{
 if(!physicalSelected())return;
 if(physicsFailed){physicsFailed=false;if(physicalLab)physicalLab.reset()}
 if(!physicalLab)await ensurePhysics();
 if(!physicalLab||!physicalSelected())return;
 physicalLab.startCollisionTest();visualDirty=true;
};
$('collisionDebug').onchange=e=>{physicalLab?.setDebug(e.target.checked);visualDirty=true};
$('calibrateDepth').onclick=()=>{
 const live=tracked.filter(h=>!h.missing);
 if(!live.length){setText($('depthCalibration'),'Mostre pelo menos uma mão à câmera para calibrar.');return}
 physicalReference=clamp(live.reduce((sum,h)=>sum+(h.depthScale??h.palm),0)/live.length,.045,.50);physicalCalibrated=true;
 physicalLab?.reset();resetFollowers();updateFollowers(performance.now());
 setText($('depthCalibration'),'Plano central calibrado. Aproxime ou afaste as mãos para mudar a profundidade.');
};

function makeFollower(slot) {
  const g = new T.Group(),
    geometry = new T.BoxGeometry(1.65, 1.65, 1.65),
    palette = slot === 0 ? [0x5587ed, 0x264fa8, 0x9cc4ff, 0x3b66bd, 0x6d9bff, 0x3f6dce] : colors;
  const pos = geometry.getAttribute('position'),
    data = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const c = new T.Color(palette[Math.floor(i / 4)]);
    data.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute('color', new T.BufferAttribute(data, 3));
  g.add(
    new T.Mesh(geometry, new T.MeshBasicMaterial({ vertexColors: true })),
    new T.LineSegments(
      new T.EdgesGeometry(geometry),
      new T.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 }),
    ),
  );
  g.quaternion.copy(initialQ);
  scene.add(g);
  return {
    g,
    id: null,
    p: V(slot === 0 ? 1.25 : -1.25, 0, 0),
    q: initialQ.clone(),
    s: 1,
    baseline: 0,
    baseQ: null,
    vel: V(),
    last: 0,
    seen: false,
    alpha: 1,
    slot,
    history: [],
  };
}
const followers = [makeFollower(0), makeFollower(1)];
for (const f of followers) f.g.position.copy(f.p);
function assignFollowSlots(hands) {
  const claimed = new Set(),
    ordered = hands
      .slice()
      .sort((a, b) => Number(b.slot === 0 || b.slot === 1) - Number(a.slot === 0 || a.slot === 1));
  for (const h of ordered) {
    if ((h.slot === 0 || h.slot === 1) && !claimed.has(h.slot)) {
      claimed.add(h.slot);
    } else h.slot = null;
  }
  // Reserve existing slots, then use handedness for new tracks; position is only a fallback.
  for (const h of ordered.filter((h) => h.slot === null)) {
    const preferred = h.label === 'Left' ? 0 : h.label === 'Right' ? 1 : h.centerU < 0.5 ? 1 : 0;
    const slot = !claimed.has(preferred) ? preferred : !claimed.has(1 - preferred) ? 1 - preferred : null;
    if (slot !== null) {
      h.slot = slot;
      claimed.add(slot);
    }
  }
  return ordered;
}
function resetFollowers() {
  resetVoxels();
  for (const f of followers) {
    f.id = null;
    f.history.length = 0;
    f.last = 0;
    f.seen = false;
    f.baseline = 0;
    f.baseQ = null;
    f.vel.set(0, 0, 0);
    f.p.set(f.slot === 0 ? 1.25 : -1.25, 0, 0);
    f.q.copy(initialQ);
    f.s = 1;
    f.alpha = running ? 0 : 1;
    f.g.position.copy(f.p);
    f.g.quaternion.copy(f.q);
    f.g.scale.setScalar(f.alpha);
    f.g.visible = interaction === 'follow' && !running;
  }
  visualDirty = true;
}
function setFollowStatus(f, live) {
  const el = $(f.slot === 0 ? 'leftStatus' : 'rightStatus');
  const h = live && tracked.find((h) => h.slot === f.slot && !h.missing);
  setText(
    el,
    h
      ? h.grip === 'fist'
        ? 'Punho'
        : h.grip === 'pinch'
          ? 'Pinça'
          : h.pointing
            ? 'Indicador'
            : 'Aberta'
      : running
        ? '—'
        : '',
  );
  if (el.dataset.live !== String(live)) el.dataset.live = String(live);
}
function updateFollowers(now) {
  const visible = tracked.filter((h) => !h.missing);
  if(physicalSelected()&&visible.length&&!physicalCalibrated){
   physicalReference=clamp(visible.reduce((sum,h)=>sum+(h.depthScale??h.palm),0)/visible.length,.045,.50);physicalCalibrated=true;
   setText($('depthCalibration'),'Plano central calibrado automaticamente. Use o botão para recalibrar.');
  }
  for (const f of followers) {
    const h = tracked.find((h) => h.slot === f.slot);
    f.seen = !!h && !h.missing;

    setFollowStatus(f, f.seen);
    if(stageCameraMode)continue;
    if (interaction==='physics'||handModel !== 'cube') {
      if (f.seen) recordVoxel(h, now);
      continue;
    }
    if (!f.seen) {
      f.vel.set(0, 0, 0);
      if (!h) {
        f.id = null;
        f.history.length = 0;
        f.last = 0;
        f.baseline = 0;
        f.baseQ = null;
      }
      continue;
    }
    const fresh = f.id !== h.id || !f.last;
    const recovered = !!h.wasMissing;
    if (recovered) {
      f.vel.set(0, 0, 0);
      f.history.length = 0;
    }
    if (fresh) {
      f.history.length = 0;
      f.id = h.id;
      f.baseline = Math.max(0.025, h.palm);
      f.baseQ = h.q.clone();
      f.vel.set(0, 0, 0);
      f.last = 0;
    }
    const sizeRatio = clamp(h.palm / Math.max(0.025, f.baseline), 0.4, 2.4);
    const z = $('depth').checked && mode !== 'scale' ? clamp(Math.log(sizeRatio) * 2.1, -2, 2.1) : 0;
    const p = world(clamp(h.centerU, 0.04, 0.96), clamp(h.centerV, 0.05, 0.95), z);
    const s = mode === 'scale' ? clamp(sizeRatio, 0.5, 1.8) : 1;
    const half = 1.65 * s * 0.72,
      viewH = 2 * Math.tan(T.MathUtils.degToRad(cam.fov / 2)) * (cam.position.z - z),
      viewW = viewH * cam.aspect;
    p.x = clamp(p.x, -Math.max(0.1, viewW / 2 - half * 0.55), Math.max(0.1, viewW / 2 - half * 0.55));
    p.y = clamp(p.y, -Math.max(0.1, viewH / 2 - half * 0.55), Math.max(0.1, viewH / 2 - half * 0.55));
    if (!fresh && !recovered && f.last) {
      const dt = Math.max(0.016, (now - f.last) / 1000);
      const v = p
        .clone()
        .sub(f.p)
        .multiplyScalar(1 / dt);
      if (v.length() > 12) v.setLength(12);
      f.vel.lerp(v, 0.65);
    }
    f.p.copy(p);
    f.s = s;
    f.q.copy(mode === 'rotate' ? h.q.clone().multiply(f.baseQ.clone().invert()).multiply(initialQ) : initialQ);
    if (fresh) {
      f.g.position.copy(f.p);
      f.g.quaternion.copy(f.q);
      f.alpha = 0;
      f.g.scale.setScalar(0);
    }
    f.history.push({ t: now, p: f.p.clone(), q: f.q.clone(), s: f.s });
    while (f.history.length > 5) f.history.shift();
    f.last = now;
  }
  status(
    visible.length === 2
      ? 'Duas mãos detectadas'
      : visible.length === 1
        ? 'Uma mão detectada'
        : tracked.length
          ? 'Recuperando mãos'
          : 'Buscando mãos',
    visible.length > 0,
  );
  $('hint').hidden = stageCameraMode || (visible.length > 0&&!physicalSelected());
  hint(physicalSelected()?(visible.length?'Aproxime os dedos de lados opostos. Abra a mão para soltar.':'Mostre as mãos à câmera para interagir com o cubo.'):'Mostre as mãos à câmera para ativar os modelos.');
  visualDirty = true;
}
// Articulated voxel rigs: one instanced draw call per hand, all 21 landmarks.
const fingerChains = [
  [1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
];
const handBones = [
  [0, 1],
  ...fingerChains.flatMap((c) => [
    [c[0], c[1]],
    [c[1], c[2]],
    [c[2], c[3]],
  ]),
];
const jointIds = [2, 3, 4, 6, 7, 8, 10, 11, 12, 14, 15, 16, 18, 19, 20];
const palmCount = 6,
  blockCount = palmCount + handBones.length + jointIds.length;
// Small beveled edges preserve the block aesthetic while catching light at articulated joints.
const shape = new T.Shape();
shape.moveTo(-0.43, -0.43);
shape.lineTo(0.43, -0.43);
shape.lineTo(0.43, 0.43);
shape.lineTo(-0.43, 0.43);
shape.closePath();
const unitBlock = new T.ExtrudeGeometry(shape, {
  depth: 0.86,
  bevelEnabled: true,
  bevelThickness: 0.07,
  bevelSize: 0.07,
  bevelSegments: 1,
  steps: 1,
  curveSegments: 1,
});
unitBlock.translate(0, 0, -0.43);
unitBlock.computeVertexNormals();
const blockMat = new T.MeshLambertMaterial({ color: 0xffffff });
scene.add(new T.HemisphereLight(0xfff7f2, 0xb2b8cc, 1.45));
const handKey = new T.DirectionalLight(0xfff5e8, 2.35);
handKey.position.set(-3, 5, 8);
scene.add(handKey);
const axisY = V(0, 1, 0),
  tempA = V(),
  tempB = V(),
  tempC = V(),
  tempX = V(),
  tempY = V(),
  tempZ = V(),
  tempSize = V(),
  tempQuat = Q(),
  tempMat = new T.Matrix4(),
  basisMat = new T.Matrix4();
function makeVoxel(slot) {
  const mesh = new T.InstancedMesh(unitBlock, blockMat, blockCount);
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  const palette =
    slot === 0 ? [0x356dd8, 0x5b94fa, 0x467de4, 0x9ac2ff] : [0xd95320, 0xf47c38, 0xe96b2b, 0xffb482];
  for (let i = 0; i < blockCount; i++) {
    const color =
      i < palmCount
        ? i === 0
          ? 0
          : i === 5
            ? 2
            : 1
        : i < palmCount + handBones.length
          ? (i - palmCount) % 3 === 2
            ? 3
            : 2
          : 1;
    mesh.setColorAt(i, new T.Color(palette[color]));
  }
  mesh.instanceColor.needsUpdate = true;
  scene.add(mesh);
  return {
    slot,
    mesh,
    id: null,
    history: [],
    lastSeen: 0,
    visible: false,
    alpha: 1,
    points: Array.from({ length: 21 }, () => V()),
    goal: Array.from({ length: 21 }, () => V()),
    ready: false,
    baseline: 0,
    filter: null,
    palmWidth: 0,
  };
}
const voxelHands = [makeVoxel(0), makeVoxel(1)];
const anatomy = [0, 1].map((slot) => makeAnatomy(T, scene, slot));
const rim = new T.DirectionalLight(0xb2cbff, 2.05);
rim.position.set(2, 2, -4);
scene.add(rim);
let economize = false;
const weights = { pinch: 0, fist: 0 };
let demo = 'open',
  yaw = 0,
  pitch = 0,
  zoom = 1,
  orbit = null,
  settling = false;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
function fitDemo() {
  if (running) return;
  for (const rig of voxelHands) rig.goal = pose(T, rig.slot, weights, cam.aspect, yaw, pitch, zoom);
  settling = true;
  visualDirty = true;
}
function zoomBy(factor) {
  if(physicalSelected()){labViewZoom=clamp(labViewZoom*factor,.72,1.8);updateSceneCamera();return}
  zoom = clamp(zoom * factor, 0.62, 1.85);
  if (!running) fitDemo();
  else {
    for (const rig of voxelHands) {
      rig.history.length = 0;
      rig.filter = null;
    }
    updateFollowers(performance.now());
  }
}
$('smaller').onclick = () => zoomBy(1 / 1.16);
$('larger').onclick = () => zoomBy(1.16);
function demoPose(name) {
  demo = name;
  for (const b of document.querySelectorAll('[data-pose]'))
    b.setAttribute('aria-pressed', String(name === b.dataset.pose));
  fitDemo();
}
for (const b of document.querySelectorAll('[data-pose]')) b.onclick = () => demoPose(b.dataset.pose);
function demoView() {
  orbit = null;
  if (!running) {
    setText(ui.fps, '—');
    for (const f of followers) setFollowStatus(f, false);
  }
  const show = interaction === 'follow' && !running && handModel !== 'cube';
  $('poseBar').hidden = !show;
  $('zoomTools').hidden = stageCameraMode || (!physicalSelected()&&(interaction !== 'follow' || handModel === 'cube'));
  $('smaller').title=physicalSelected()?'Afastar câmera':'Afastar';$('larger').title=physicalSelected()?'Aproximar câmera':'Aproximar';
  $('stage').classList.toggle('is-live', running);
  $('previewHelp').hidden = !show;
  $('tracking').textContent = running
    ? gestureText
    : interaction === 'grab'
      ? 'Controle manual'
      : 'Demonstração';
  $('stage').classList.toggle('demo', show);
  $('camera').classList.toggle('demo-preview', show);
  if (!show && !running) ctx?.clearRect(0, 0, overlay.width, overlay.height);
  if (show) fitDemo();
  $('endCamera').hidden = !running || !document.body.classList.contains('focused');
}
function demoSkeleton() {
  if (!preview) return;
  const a = voxelHands.map((rig) =>
    rig.points.map((p) => {
      const { u, v } = project(p);
      return { x: u, y: v };
    }),
  );
  draw(a, [0, 1], 360, Math.round(360 / cam.aspect));
}

// One Euro filters with actual capture intervals: independent filtered velocity and position per joint.
function euroAlpha(cutoff, dt) {
  return 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
}
function filterPose(rig, pts, t) {
  if (!rig.filter || t - rig.filter.t > 350 || t <= rig.filter.t) {
    rig.filter = {
      t,
      raw: pts.map((p) => p.clone()),
      value: pts.map((p) => p.clone()),
      speed: pts.map(() => V()),
    };
    return pts;
  }
  const f = rig.filter,
    dt = clamp((t - f.t) / 1000, 0.008, 0.25),
    dAlpha = euroAlpha(4, dt);
  const smooth = Number(ui.smooth.value) / 100;
  for (let i = 0; i < 21; i++) {
    tempA
      .copy(pts[i])
      .sub(f.raw[i])
      .multiplyScalar(1 / dt);
    f.speed[i].lerp(tempA, dAlpha);
    // The wrist/palm has slightly more damping than the faster finger joints.
    const base = (i === 0 || [5, 9, 13, 17].includes(i) ? 6.5 : 8.5) - smooth * 2.5;
    const cutoff = clamp(base + f.speed[i].length() * (3.5 - smooth), 4, 48);
    f.value[i].lerp(pts[i], euroAlpha(cutoff, dt));
    f.raw[i].copy(pts[i]);
    pts[i].copy(f.value[i]);
  }
  f.t = t;
  return pts;
}
// Timestamped pose samples. Interpolate every joint in the render clock, rather than snapping at inference rate.
function samplePose(history, t, out) {
  const n = history.length;
  if (!n) return false;
  let a = history[0],
    b = a;
  if (t >= history[n - 1].t) {
    b = history[n - 1];
    a = history[Math.max(0, n - 2)];
  } else
    for (let i = 1; i < n; i++) {
      b = history[i];
      if (t <= b.t) {
        a = history[i - 1];
        break;
      }
    }
  const span = Math.max(1, b.t - a.t),
    u = a === b ? 0 : clamp((t - a.t) / span, 0, 1);
  // Integrate an exponentially decaying velocity. A delayed frame must not
  // pull fingertips backwards after the prediction window.
  const horizon = physicalSelected()?Math.min(24,span*.35):Math.min(55, span * 0.7);
  const extra = a === b ? 0 : -horizon * Math.expm1(-Math.max(0, t - b.t) / horizon);
  for (let i = 0; i < 21; i++) {
    out[i].copy(a.points[i]).lerp(b.points[i], u);
    if (extra) {
      tempA
        .copy(b.points[i])
        .sub(a.points[i])
        .multiplyScalar(extra / span);
      const limit=physicalSelected()?.075:.2;
      if (tempA.length() > limit) tempA.setLength(limit);
      out[i].add(tempA);
    }
  }
  return true;
}
function buildPose(h, rig) {
  const a = h.landmarks;
  if (!a || a.length !== 21) return null;
  const centerU = h.centerU,
    centerV = h.centerV,
    palm = Math.max(0.025, h.palm);
  if (!rig.baseline) rig.baseline = palm;
  if(physicalSelected())return physicalPose(h,physicalReference,ratio,labWorkspace(cam.aspect))?.map(p=>V(...p))??null;
  const depth=$('depth').checked && mode !== 'scale' ? clamp(Math.log(palm / rig.baseline) * 1.4, -1.4, 1.6) : 0;
  const halfHeight = Math.tan(T.MathUtils.degToRad(cam.fov / 2)) * (cam.position.z - depth);
  // Use a single camera-to-stage scale for both palm translation and local joints. Preserve proportions on narrow screens.
  const aspect = ratio,
    fit = Math.min(0.88, (0.95 * cam.aspect) / Math.max(0.1, aspect));
  const unit = 2 * halfHeight * fit;
  // In wrist mode isolate rotation from lateral translation.
  const root =
    mode === 'rotate'
      ? V((rig.slot ? -1 : 1) * unit * 0.205 * aspect, 0, depth)
      : V((clamp(centerU, 0.01, 0.99) - 0.5) * aspect * unit, (0.5 - clamp(centerV, 0.01, 0.99)) * unit, depth);
  const z0 = (a[0].z + a[5].z + a[9].z + a[13].z + a[17].z) / 5;
  const size = mode === 'scale' ? clamp(palm / rig.baseline, 0.65, 1.65) : 1;
  const localScale=size*zoom;
  return a.map((p) =>
    V(
      root.x + (p.x - centerU) * aspect * unit * localScale,
      root.y - (p.y - centerV) * unit * localScale,
      root.z - (p.z - z0) * aspect * unit * 0.72 * localScale,
    ),
  );
}
function recordVoxel(h, now) {
  const rig = voxelHands[h.slot];
  if (!rig) return;
  if (rig.id !== h.id) {
    rig.id = h.id;
    rig.lengths = null;
    rig.physicalLengths=null;
    rig.physicalFilter=null;
    rig.history.length = 0;
    rig.ready = false;
    rig.baseline = 0;
    rig.alpha = 0;
    rig.filter = null;
    rig.palmWidth = 0;
  }
  const pts = buildPose(h, rig);
  if (!pts) return;
  const t = h.captureTime || now,
    last = rig.history.at(-1);
  // Discard only near-duplicate timestamps, not movement.
  if (last && t <= last.t) return;
  if (last && (t - last.t > gracePeriod() || (h.wasMissing && !physicalSelected()))) {
    rig.history.length = 0;
    rig.filter = null;
    rig.physicalFilter=null;
    rig.lengths = null;
  }
  // Free physical proportions: temporal filtering only, without fixed bone lengths.
  if(physicalSelected()){
    rig.physicalFilter=smoothPhysicalPose(pts,rig.physicalFilter,t,Number(ui.smooth.value)/100);
    writePhysicalPose(rig.physicalFilter,pts);
  }else{stabilize(rig,pts);filterPose(rig, pts, t);}
  rig.history.push({ t, points: pts });
  while (rig.history.length > 5) rig.history.shift();
  rig.lastSeen = now;
  rig.visible = true;
}
function resetVoxels() {
  for (const rig of voxelHands) {
    rig.id = null;
    rig.history.length = 0;
    rig.ready = false;
    rig.baseline = 0;
    rig.filter = null;
    rig.physicalLengths=null;
    rig.physicalFilter=null;
    rig.palmWidth = 0;
    rig.lastSeen = 0;
    rig.visible = false;
    rig.alpha = running ? 0 : 1;
    rig.mesh.visible = false;
  }
  visualDirty = true;
}
function putBlock(rig, index, center, q, sx, sy, sz, alpha) {
  tempMat.compose(
    center,
    q,
    tempSize.set(Math.max(0.001, sx * alpha), Math.max(0.001, sy * alpha), Math.max(0.001, sz * alpha)),
  );
  rig.mesh.setMatrixAt(index, tempMat);
}
function drawVoxel(rig, alpha) {
  const p = rig.points;
  let index = 0;
  const knuckle = tempA.copy(p[5]).add(p[9]).add(p[13]).add(p[17]).multiplyScalar(0.25);
  const free=physicalSelected();
  const measuredWidth = Math.max(free?.001:.08, p[5].distanceTo(p[17])),
    length = Math.max(free?.001:.08, knuckle.distanceTo(p[0]));
  // The hand may turn edge-on; constrain dimensions to a stable palm aspect instead of collapsing.
  const targetWidth = free?measuredWidth:clamp(measuredWidth, length * 0.57, length * 1.24);
  rig.palmWidth = free?targetWidth:rig.palmWidth ? T.MathUtils.lerp(rig.palmWidth, targetWidth, 0.25) : targetWidth;
  const width = rig.palmWidth;
  tempX.copy(p[17]).sub(p[5]).normalize();
  tempY.copy(knuckle).sub(p[0]).normalize();
  tempZ.crossVectors(tempX, tempY).normalize();
  if (tempZ.lengthSq() < 0.1) {
    tempX.set(1, 0, 0);
    tempY.set(0, 1, 0);
    tempZ.set(0, 0, 1);
  } else tempX.crossVectors(tempY, tempZ).normalize();
  const normal = tempC.copy(tempZ),
    palmSide = tempX.clone(),
    palmQ = tempQuat.setFromRotationMatrix(basisMat.makeBasis(tempX, tempY, tempZ)).clone();
  // Compact lower palm, four separately aligned metacarpal plates and a wrist cuff.
  tempB.copy(p[0]).lerp(knuckle, 0.33);
  putBlock(rig, index++, tempB, palmQ, width * 0.87, length * 0.69, width * 0.32, alpha);
  for (const j of [5, 9, 13, 17]) {
    const fingerWidth = width * (j === 17 ? 0.26 : 0.32);
    tempB.copy(p[0]).lerp(p[j], 0.39);
    tempB.addScaledVector(palmSide, (j === 5 ? -0.13 : j === 9 ? -0.045 : j === 13 ? 0.045 : 0.13) * width);
    tempY.copy(p[j]).sub(tempB);
    const len = Math.max(free?.001:.05, tempY.length());
    tempY.normalize();
    tempX.crossVectors(tempY, normal).normalize();
    tempZ.crossVectors(tempX, tempY).normalize();
    if (tempX.lengthSq() < 0.1) tempQuat.copy(palmQ);
    else tempQuat.setFromRotationMatrix(basisMat.makeBasis(tempX, tempY, tempZ));
    tempB.lerp(p[j], 0.5);
    putBlock(rig, index++, tempB, tempQuat, fingerWidth, len * 1.14, width * 0.29, alpha);
  }
  tempB.copy(p[0]).lerp(knuckle, -0.055);
  putBlock(rig, index++, tempB, palmQ, width * 0.66, length * 0.23, width * 0.29, alpha);
  // A stable roll reference from the palm avoids independent blocks flipping around the finger axis.
  for (const [a, b] of handBones) {
    tempA.copy(p[b]).sub(p[a]);
    const len = Math.max(free?.001:.014, tempA.length());
    tempY.copy(tempA).normalize();
    tempX.crossVectors(tempY, normal).normalize();
    if (tempX.lengthSq() < 0.05) tempQuat.setFromUnitVectors(axisY, tempY);
    else {
      tempZ.crossVectors(tempX, tempY).normalize();
      tempQuat.setFromRotationMatrix(basisMat.makeBasis(tempX, tempY, tempZ));
    }
    tempB.copy(p[a]).lerp(p[b], 0.5);
    const segment = a === 0 ? 0 : a < 5 ? a - 1 : (a - 5) % 4;
    const taper = [1, 0.85, 0.7][Math.min(2, segment)];
    const thick = width * (a < 5 ? 0.29 : a >= 17 ? 0.22 : 0.25) * taper;
    putBlock(rig, index++, tempB, tempQuat, thick, len * 1.12, thick * 0.88, alpha);
  }
  for (const j of jointIds) {
    const stage = j < 5 ? j - 2 : (j - 6) % 4;
    const w = width * (j < 5 ? 0.23 : j >= 18 ? 0.17 : 0.2) * (stage === 2 ? 0.8 : 1);
    const prev = j - 1;
    tempY.copy(p[j]).sub(p[prev]).normalize();
    tempX.crossVectors(tempY, normal).normalize();
    if (tempX.lengthSq() < 0.05) tempQuat.copy(palmQ);
    else {
      tempZ.crossVectors(tempX, tempY).normalize();
      tempQuat.setFromRotationMatrix(basisMat.makeBasis(tempX, tempY, tempZ));
    }
    putBlock(rig, index++, p[j], tempQuat, w, w * 0.79, w * 0.84, alpha);
  }
  rig.mesh.instanceMatrix.needsUpdate = true;
}
function renderVoxels(now, dt) {
  const physical=physicalSelected();
  const enabled=(interaction==='follow'&&handModel!=='cube')||physical;
  for (const rig of voxelHands) {
    const skin = anatomy[rig.slot];
    rig.mesh.visible = skin.group.visible = false;
    if (!enabled) continue;
    const h = tracked.find((h) => h.slot === rig.slot);
    const active = running && h && !h.missing && rig.history.length && (!physicalSelected()||now-h.lastSeen<=physicalGraceMs());
    const retained = running && h && rig.history.length;
    const physicalGrace=physical&&rig.ready&&rig.lastSeen>0&&now-rig.lastSeen<=physicalGraceMs();
    if (!running) {
      if(physical){
        // A visible reference pose before camera activation; never participates in collisions.
        const demoPoints=pose(T,rig.slot,{pinch:0,fist:0},1.3,0,0,1);
        const origin=V().copy(demoPoints[0]).add(demoPoints[5]).add(demoPoints[9]).add(demoPoints[13]).add(demoPoints[17]).multiplyScalar(.2);
        const scale=LAB.palmSize/Math.max(.01,(demoPoints[0].distanceTo(demoPoints[9])+demoPoints[5].distanceTo(demoPoints[17]))*.5);
        demoPoints.forEach((p,i)=>rig.points[i].copy(p).sub(origin).multiplyScalar(scale).add(V(rig.slot?-1.13:1.13,.32,.26)));
        rig.ready=true;rig.alpha=1;continue;
      }
      const rate = !rig.ready || reduced.matches || orbit || settling ? 1 : 1 - Math.exp(-dt * 16);
      for (let j = 0; j < 21; j++) {
        rig.points[j].lerp(rig.goal[j], rate);
        if (rig.points[j].distanceToSquared(rig.goal[j]) > 1e-6) settling = true;
      }
      rig.ready = true;
      rig.alpha = 1;
    } else if (active) {
      // Reserve interpolation headroom only on slow inputs.
      const delay = physicalSelected()?clamp(samplePeriod*.08,0,12):clamp(samplePeriod * 0.16, 4, 24);
      if (samplePose(rig.history, now - delay, rig.goal)) {
        if (!rig.ready) {
          rig.goal.forEach((p, i) => rig.points[i].copy(p));
          rig.ready = true;
        } else {
          const smoothness = Number(ui.smooth.value);
          for (let i = 0; i < 21; i++) {
            const d = rig.points[i].distanceTo(rig.goal[i]);
            const baseRate = clamp(4300 / samplePeriod, 42, 110);
            const rate = clamp(baseRate + d * 65 - smoothness * 0.18, 32, 125);
            rig.points[i].lerp(rig.goal[i], 1 - Math.exp(-dt * rate));
          }
        }
      }
    }
    const desired = !running || active || retained ? 1 : 0;
    // In the lab the collision rig and skin share exact world units; never scale a hand during reacquisition.
    rig.alpha=physical?(active||physicalGrace?1:0):rig.alpha+(desired-rig.alpha)*(1-Math.exp(-dt*17));
    // The physical hand skin is drawn after the collision solver, not before it.
    if(physical)continue;
    if (rig.ready && rig.alpha > 0.018) {
      if (handModel === 'anatomy'||(physicalSelected()&&handModel==='cube')) {
        if (frameCost > 46) economize = true;
        else if (frameCost < 28) economize = false;
        skin.group.visible = true;
        skin.update(
          rig.points,
          running && (quality !== 'high' || economize),
          rig.alpha,
          rig.alpha < 0.3 || !running,
        );
      } else {
        rig.mesh.visible = true;
        drawVoxel(rig, rig.alpha);
      }
    }
  }
}
function renderPhysicalHands(){
 for(const rig of voxelHands){
  const skin=anatomy[rig.slot];skin.group.visible=false;rig.mesh.visible=false;
  if(!rig.ready||rig.alpha<.9)continue;
  const raw=rig.points;
  // Never overwrite a live tracking pose with a collision-corrected or stale one.
  try{
   if(handModel!=='voxel'){
    skin.group.visible=true;skin.update(rig.points,true,1,false,true);
   }
   // Invalid or temporarily degenerate anatomy must not hide the entire tracked hand.
   if(handModel==='voxel'||!skin.group.visible){rig.mesh.visible=true;drawVoxel(rig,1)}
  }catch(e){skin.group.visible=false;rig.mesh.visible=true;drawVoxel(rig,1)}finally{rig.points=raw}
 }
}
const followDisplay = V(),
  followQuat = Q();
function sampleCube(f, t) {
  const h = f.history;
  if (!h.length) {
    followDisplay.copy(f.p);
    followQuat.copy(f.q);
    return f.s;
  }
  let a = h[0],
    b = a;
  for (let i = 1; i < h.length; i++) {
    a = h[i - 1];
    b = h[i];
    if (t <= b.t) break;
  }
  const span = Math.max(1, b.t - a.t),
    u = a === b ? 0 : clamp((t - a.t) / span, 0, 1);
  followDisplay.copy(a.p).lerp(b.p, u);
  followQuat.copy(a.q).slerp(b.q, u);
  if (t > b.t && a !== b) {
    const extra = Math.min(75, t - b.t);
    tempA
      .copy(b.p)
      .sub(a.p)
      .multiplyScalar(extra / span);
    if (tempA.length() > 0.28) tempA.setLength(0.28);
    followDisplay.add(tempA);
  }
  return T.MathUtils.lerp(a.s, b.s, u);
}
function renderFollowers(now, dt, k) {
  const enabled = interaction === 'follow';
  settling = false;
  if (!running && enabled && handModel !== 'cube') {
    let changed = false;
    for (const name of ['pinch', 'fist']) {
      const diff = Number(name === demo) - weights[name];
      if (diff !== 0) {
        weights[name] += diff * (reduced.matches || Math.abs(diff) < 0.001 ? 1 : 1 - Math.exp(-dt * 13));
        changed = true;
      }
    }
    if (changed) fitDemo();
  }
  renderVoxels(now, dt);
  if (!running && enabled && handModel !== 'cube') demoSkeleton();
  cube.visible = halo.visible = shadow.visible = interaction==='grab';

  for (const f of followers) {
    if (!enabled || handModel !== 'cube') {
      f.g.visible = false;
      continue;
    }
    const desired = !running || f.seen ? 1 : tracked.some((h) => h.slot === f.slot && h.missing) ? 0.72 : 0;
    f.alpha += (desired - f.alpha) * (1 - Math.exp(-dt * 18));
    f.g.visible = f.alpha > 0.015;
    const size =
      running && f.seen
        ? sampleCube(f, now - clamp(samplePeriod * 0.16, 4, 24))
        : (followDisplay.copy(f.p), followQuat.copy(f.q), f.s);
    const rate =
      1 -
      Math.exp(
        -dt * clamp(28 + f.g.position.distanceTo(followDisplay) * 20 - Number(ui.smooth.value) * 0.1, 15, 48),
      );
    f.g.position.lerp(followDisplay, rate);
    f.g.quaternion.slerp(followQuat, rate);
    f.g.scale.lerp(scaleVec.setScalar(size * f.alpha), rate);
  }
}
const captions=createCaptions({button:$('captionToggle'),panel:$('liveCaptionPanel'),caption:$('liveCaption'),notice:$('captionNotice'),status:$('captionStatus'),canListen:()=>stageCameraMode&&running&&!document.hidden});
function syncInteraction() {
  captions.sync(stageCameraMode&&running);
  demoView();
  const follow = interaction === 'follow',physical=interaction==='physics';
  stage.classList.toggle('physics-view',physicalSelected());
  $('physicsHud').hidden=!physicalSelected();$('physicsSettings').hidden=!physical||stageCameraMode;
  $('depthSetting').hidden=physical;$('calibrateDepth').disabled=!running;
  $('handModel').querySelector('option[value="cube"]').disabled=physical;
  if(physical&&handModel==='cube'){handModel='anatomy';$('handModel').value='anatomy'}
  physicalLab?.show(physicalSelected());updateSceneCamera();if(physicalSelected())ensurePhysics();
  document.querySelector('.stage-tools').hidden = stageCameraMode || physical || (follow && !running);
  stage.classList.toggle('camera-view',stageCameraMode);
  $('cameraView').setAttribute('aria-pressed',String(stageCameraMode));
  $('cameraView').title=stageCameraMode?'Voltar à cena 3D':'Modo câmera';
  $('cameraView').setAttribute('aria-label',$('cameraView').title);
  $('reset').hidden=stageCameraMode;
  $('gestureReadout').hidden = !running;
  $('engine').hidden = !running;
  $('hint').hidden = stageCameraMode || (follow && !running);
  $('camState').textContent = running ? 'Ao vivo' : follow && handModel !== 'cube' ? 'Simulação' : 'Sem câmera';
  $('faceStatus').textContent = running ? $('faceStatus').textContent : 'A câmera só liga com sua permissão.';
  $('modelSetting').hidden = !follow&&!physical;
  $('guide').innerHTML = follow
    ? '<div><span class="num">01</span><div><strong>Mostre as mãos</strong>Azul identifica a esquerda e laranja, a direita.</div></div><div><span class="num">02</span><div><strong>Movimente</strong>Não é necessário fazer pinça ou fechar a mão.</div></div><div><span class="num">03</span><div><strong>Explore</strong>Gire o pulso ou altere a distância da câmera nas ferramentas.</div></div>'
    : '<div><span class="num">01</span><div><strong>Localize</strong>Alinhe o cursor da mão ao cubo.</div></div><div><span class="num">02</span><div><strong>Segure</strong>Faça uma pinça ou feche a mão.</div></div><div><span class="num">03</span><div><strong>Transforme</strong>Mova, gire ou ajuste a escala. Abra para soltar.</div></div>';
  $('gripSetting').hidden = follow||physical;
  $('sensitivitySetting').hidden = physical;
  $('handLegend').hidden = !follow && !physical && !stageCameraMode;
  if(physical){$('guide').innerHTML='<div><span class="num">01</span><div><strong>Calibre a profundidade</strong>Mostre a mão na distância em que deseja alcançar o cubo.</div></div><div><span class="num">02</span><div><strong>Toque e envolva</strong>Aproxime a palma e os dedos do cubo. Contatos em lados opostos sustentam o objeto.</div></div><div><span class="num">03</span><div><strong>Movimente e solte</strong>Abra a mão para liberar. O cubo mantém a gravidade e as colisões.</div></div>'}
  $('instructions').textContent = follow ? followHints[mode] : modeHints[mode];
  if(physical)hint(running?'O cubo começa na plataforma central. Encoste nele com os dedos.':'Demonstração das mãos. Ative a câmera para interagir.');
  else if (!running)
    hint(
      follow
        ? 'Ative a câmera para acompanhar as mãos em 3D.'
        : 'Arraste o cubo com o mouse ou toque. Ative a câmera para usar as mãos.',
    );
  visualDirty = true;
}

function world(u, v, z = 0) {
  ray.setFromCamera(new T.Vector2(u * 2 - 1, 1 - v * 2), cam);
  plane.constant = -z;
  return ray.ray.intersectPlane(plane, V()) || V();
}
function project(p) {
  const v = p.clone().project(cam);
  return { u: (v.x + 1) / 2, v: (1 - v.y) / 2 };
}
function resize() {
  const w = stage.clientWidth,
    h = stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  cam.aspect = w / h;
  updateSceneCamera();
  if (physicalSelected()){visualDirty=true;return}
  if (typeof voxelHands !== 'undefined') {
    if (running && interaction === 'follow') {
      for (const f of followers) f.history.length = 0;
      for (const rig of voxelHands) {
        rig.history.length = 0;
        rig.filter = null;
        rig.ready = false;
      }
      updateFollowers(performance.now());
    } else for (const rig of voxelHands) rig.ready = false;
  }
  fitDemo();
  visualDirty = true;
}
new ResizeObserver(resize).observe(stage);
resize();
function status(s, grab = false) {
  if (gestureText === s && $('tracking').textContent === s) return;
  gestureText = s;
  $('tracking').textContent = s;
  $('dot').className = 'dot' + (grab ? ' grab' : running ? ' live' : '');
}
function reset() {
  if(physicalSelected()){if(physicsFailed){physicsFailed=false;ensurePhysics()}physicalLab?.reset();labViewZoom=1;updateSceneCamera()}
  orbit = null;
  yaw = pitch = 0;
  zoom = 1;
  demoPose('open');
  resetFollowers();
  if (running && (interaction === 'follow'||interaction==='physics')) updateFollowers(performance.now());
  requireOpen = tracked.some((h) => h.grip !== 'open');
  velocity.set(0, 0, 0);
  motionSession = null;
  previousSampleTime = 0;
  visualDirty = true;
  session = null;
  manual = null;
  target = { p: V(), q: initialQ.clone(), s: 1 };
  tracked.forEach((h) => {
    h.pinched = false;
    h.blocked = h.grip !== 'open';
  });
}
$('reset').onclick = reset;
document.querySelectorAll('[data-mode]').forEach(
  (b) =>
    (b.onclick = () => {
      mode = b.dataset.mode;
      document
        .querySelector('.modes')
        .style.setProperty('--slot', String(['move', 'rotate', 'scale'].indexOf(mode)));
      session = null;
      manual = null;
      document.querySelectorAll('[data-mode]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      $('modeLabel').textContent = modeNames[mode];
      $('instructions').textContent = interaction === 'follow' ? followHints[mode] : modeHints[mode];
      if (interaction === 'follow' && running) {
        for (const f of followers) {
          f.last = 0;
          f.history.length = 0;
          f.vel.set(0, 0, 0);
        }
        for (const rig of voxelHands) {
          rig.history.length = 0;
          rig.filter = null;
        }
        updateFollowers(performance.now());
      }
    }),
);

// 21 measured landmarks; derived nodes are not additional AI detections.
const connections = [
 [0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],
 [9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[17,0]
];
const palmLinks=[[0,9],[0,13],[1,5],[1,9]];
const mixPoint=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:(a.z||0)+((b.z||0)-(a.z||0))*t});
function extraPoints(a){
 const dots=connections.flatMap(([j,k])=>[mixPoint(a[j],a[k],1/3),mixPoint(a[j],a[k],2/3)]);
 for(const [j,k] of palmLinks)dots.push(mixPoint(a[j],a[k],.5));
 dots.push({x:[0,5,9,13,17].reduce((sum,i)=>sum+a[i].x,0)/5,y:[0,5,9,13,17].reduce((sum,i)=>sum+a[i].y,0)/5});
 return dots;
}
function draw(sets,slots=[],vw=video.videoWidth,vh=video.videoHeight,target=overlay){
 const ctx=target.getContext('2d');
 if(!ctx||(target===overlay&&!preview)||!vw||!vh)return;
 const w=Math.min(target===overlay?420:960,vw),h=Math.round(w*vh/vw);
 if(target.width!==w||target.height!==h){target.width=w;target.height=h}
 ctx.clearRect(0,0,w,h);
 sets.forEach((a,i)=>{
  if(a.length!==21)return;
  const color=(slots[i]??i)===1?'#ff8c49':'#80b4ff';
  ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle=color;
  const lines=edges=>{ctx.beginPath();for(const [j,k] of edges){ctx.moveTo(a[j].x*w,a[j].y*h);ctx.lineTo(a[k].x*w,a[k].y*h)}ctx.stroke()};
  ctx.globalAlpha=.42;ctx.lineWidth=Math.max(.8,w/440);lines(palmLinks);
  ctx.globalAlpha=.95;ctx.lineWidth=Math.max(1.4,w/280);lines(connections);
  // Thumb web: 1 CMC, 2 MCP, 3 IP, 4 tip; index base 5.
  ctx.fillStyle=color;ctx.globalAlpha=.10;ctx.beginPath();for(const [n,j] of [0,1,5,9,13,17].entries()){const p=a[j];if(n)ctx.lineTo(p.x*w,p.y*h);else ctx.moveTo(p.x*w,p.y*h)}ctx.closePath();ctx.fill();
  const points=(pts,rad)=>{ctx.beginPath();for(const p of pts){ctx.moveTo(p.x*w+rad,p.y*h);ctx.arc(p.x*w,p.y*h,rad,0,Math.PI*2)}ctx.fill()};
  ctx.globalAlpha=.8;ctx.fillStyle=color;points(extraPoints(a),Math.max(.8,w/320));
  ctx.globalAlpha=1;ctx.fillStyle='#fff';points(a,Math.max(1.6,w/200));
 });
 ctx.globalAlpha=1;
}
const monitorTracks=new Map();
let monitorPaintAt=0,monitorDirty=false;
function updateMonitor(hands,t){
 const live=new Set();
 for(const h of hands){
  if(h.missing)continue;live.add(h.id);
  let m=monitorTracks.get(h.id);
  if(!m){m={slot:h.slot,from:h.landmarks.map(p=>({...p})),current:h.landmarks.map(p=>({...p})),to:h.landmarks.map(p=>({...p})),time:t,interval:33};monitorTracks.set(h.id,m)}
  else{m.slot=h.slot;m.from=m.current.map(p=>({...p}));m.to=h.landmarks.map(p=>({...p}));m.interval=clamp(t-m.time,12,90);m.time=t}
 }
 for(const id of monitorTracks.keys())if(!live.has(id))monitorTracks.delete(id);
 monitorDirty=true;
}
function renderMonitor(now){
 if(!running||!preview||privacyMode!=='hands')return;
 if(now-monitorPaintAt<29)return;
 if(!monitorDirty&&!monitorTracks.size)return;
 monitorPaintAt=now;monitorDirty=false;
 const sets=[],slots=[];
 for(const m of monitorTracks.values()){
  const t=clamp((now-m.time)/clamp(m.interval*.48,12,42),0,1);
  for(let i=0;i<21;i++){const p=m.current[i],a=m.from[i],b=m.to[i];p.x=a.x+(b.x-a.x)*t;p.y=a.y+(b.y-a.y)*t;p.z=a.z+(b.z-a.z)*t}
  sets.push(m.current);slots.push(m.slot);
 }
 draw(sets,slots);
}
function palmQ(a) {
  const p = (i) => V(a[i].x * ratio, -a[i].y, -a[i].z * ratio);
  let x = p(17).sub(p(5)).normalize(),
    y = p(9).sub(p(0)).normalize();
  let z = x.clone().cross(y).normalize();
  if (z.lengthSq() < 0.1) return Q();
  y = z.clone().cross(x).normalize();
  return Q().setFromRotationMatrix(new T.Matrix4().makeBasis(x, y, z));
}
/* Anatomical gesture classifier. No additional neural inference. */
function gripAnchor(a, f, kind) {
  return kind === 'fist'
    ? { u: f.centerU, v: f.centerV }
    : { u: (a[4].x + a[8].x) * 0.5, v: (a[4].y + a[8].y) * 0.5 };
}
let gestureSensitivity = 50,
  gesturePolicy = 'both',
  requireOpen = false;
function gripAllowed(g) {
  return g !== 'open' && (gesturePolicy === 'both' || gesturePolicy === g);
}
function physicalGraceMs(){return clamp(samplePeriod*2.2+55,220,500)}
function gracePeriod() {
  return Math.min(650, Math.max(physicalSelected()?physicalGraceMs():210, samplePeriod * 2.1 + 45, frameCost * 1.55));
}
function updateGestureReadout() {
  const visible = tracked.filter((h) => !h.missing).sort((a, b) => a.slot - b.slot),
    active = visible.map((h) =>
      h.grip === 'fist'
        ? 'Mão fechada'
        : h.grip === 'pinch'
          ? 'Pinça'
          : h.pointing
            ? 'Indicador'
            : 'Mão aberta',
    );
  setText(
    $('gestureReadout'),
    active.length
      ? visible.map((h, i) => (h.slot ? 'D' : 'E') + ' · ' + active[i]).join('    ')
      : tracked.length
        ? 'Recuperando mão…'
        : 'Nenhuma mão',
  );
}
function expireHands(now) {
  if (!tracked.some((h) => now - h.lastSeen > gracePeriod())) return;
  const before = tracked.length;
  tracked = tracked.filter((h) => now - h.lastSeen <= gracePeriod());
  if (tracked.length !== before) {
    if (interaction === 'follow'||interaction==='physics') updateFollowers(now);
    if (session && session.ids.some((id) => !tracked.some((h) => h.id === id))) {
      session = null;
      motionSession = null;
      velocity.set(0, 0, 0);
      requireOpen = true;
      status('Rastreamento perdido');
      hint('Mostre a mão aberta para agarrar novamente.');
    }
    setText(ui.hands, String(tracked.filter((h) => !h.missing).length));
    updateGestureReadout();
    visualDirty = true;
  }
}
function updateHands(result, captureTime) {
  const now = performance.now();
  ratio = video.videoWidth / video.videoHeight || 1;
  const entries = (result.landmarks || [])
    .map((a, i) => ({ a, i }))
    .filter(
      ({ a }) =>
        a?.length === 21 &&
        a.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)),
    );
  expireHands(now);
  const prev = tracked;
  const candidates = entries
    .map(({ a, i }) => {
      const prediction = (result.handedness || result.handednesses)?.[i]?.[0];
      const metric = result.worldLandmarks?.[i];
      return {
        a,
        i,
        f: gestureFeatures(a, ratio, metric),
        label: prediction?.categoryName || '',
        confidence: prediction?.score,
      };
    })
    .filter((c) => c.f.palm > 0.021 && c.f.palm < 1.2)
    .slice(0, handLimit);
  const assigned = matchTracks(candidates, prev, ratio, captureTime),
    used = new Set(assigned.values()),
    next = [];
  for (const c of candidates) {
    const { a, f, label } = c,
      old = assigned.get(c),
      state = recognize(f, old, captureTime, gestureSensitivity),
      grip = state.grip;
    const anchor = gripAnchor(a, f, grip),
      changed = !!old && (old.grip !== grip || old.missing);
    if (old && state.pending === 'open' && grip !== 'open') {
      anchor.u = old.u;
      anchor.v = old.v;
    }
    const alpha = Math.max(0.82, 1 - Math.exp(-samplePeriod / 34));
    const blocked = grip === 'open' ? false : old?.blocked || requireOpen;
    const pinched = gripAllowed(grip) && !blocked;
    const elapsed = old ? clamp(captureTime - old.captureTime, 12, 160) : 1;
    const speed = (key, v) =>
      !old || old.missing ? 0 : clamp(0.4 * old[key] + (0.6 * v) / elapsed, -0.003, 0.003);
    const depthFilter=stableDepth(depthSignal({landmarks:a,worldLandmarks:result.worldLandmarks?.[c.i],palm:f.palm},ratio),old?.depthFilter,captureTime);
    next.push({
      depthFilter,depthScale:depthFilter?Math.exp(depthFilter.value):f.palm,
      ...state,
      pointing: f.pointing,
      vx: speed('vx', f.centerU - old?.centerU),
      vy: speed('vy', f.centerV - old?.centerV),
      captureTime,
      landmarks: a,
      worldLandmarks:result.worldLandmarks?.[c.i],
      id: old?.id || Symbol(),
      slot: old?.slot ?? null,
      wasMissing: !!old?.missing,
      label: old?.label || label || '',
      u: old && !changed ? T.MathUtils.lerp(old.u, anchor.u, alpha) : anchor.u,
      v: old && !changed ? T.MathUtils.lerp(old.v, anchor.v, alpha) : anchor.v,
      centerU: f.centerU,
      centerV: f.centerV,
      palm: old ? T.MathUtils.lerp(old.palm, f.palm, 0.65) : f.palm,
      pinched,
      blocked,
      q: palmQ(a),
      lastSeen: now,
      missing: false,
      changed,
    });
  }
  // Keep an existing grab through short occlusions; never initiate a grab from stale landmarks.
  for (const h of prev)
    if (
      next.length < handLimit &&
      !used.has(h) &&
      (interaction === 'follow' || interaction==='physics'||session?.ids.includes(h.id)) &&
      now - h.lastSeen <= gracePeriod()
    )
      next.push({ ...h, missing: true, changed: false });
  if (requireOpen && next.some((h) => !h.missing && h.grip === 'open')) requireOpen = false;
  tracked = assignFollowSlots(next);
  if(privacyMode==='hands'&&preview)updateMonitor(tracked,now);
  if(privacyMode==='masked'&&!stageCameraMode)draw(candidates.map(e=>e.a),next.slice(0,candidates.length).map(h=>h.slot));
  setText(ui.hands, String(tracked.filter((h) => !h.missing).length));
  updateGestureReadout();
  visualDirty = true;
  if(stageCameraMode){updateFollowers(now);stageHandResult()}
  else if (interaction === 'follow'||interaction==='physics') updateFollowers(now);
  else gesture();
}
function hit(h) {
  ray.setFromCamera(new T.Vector2(h.u * 2 - 1, 1 - h.v * 2), cam);
  cube.updateMatrixWorld(true);
  const center = project(cube.position);
  return (
    ray.intersectObject(cube.children[0], false).length > 0 ||
    Math.hypot((center.u - h.u) * cam.aspect, center.v - h.v) < 0.115
  );
}
function capture(list) {
  const [a, b] = list;
  const mid = b ? { u: (a.u + b.u) / 2, v: (a.v + b.v) / 2 } : a;
  return {
    ids: list.map((h) => h.id),
    p: target.p.clone(),
    q: target.q.clone(),
    s: target.s,
    u: mid.u,
    v: mid.v,
    palm: a.palm,
    handQ: a.q.clone(),
    vec: b ? V((b.u - a.u) * cam.aspect, a.v - b.v, 0) : null,
  };
}
function gesture() {
  if (manual) return;
  if (session && session.ids.some((id) => tracked.some((h) => h.id === id && h.missing))) {
    velocity.set(0, 0, 0);
    motionSession = null;
    status('Recuperando rastreamento', true);
    hint('Mantenha a mão visível.');
    return;
  }
  const pins = tracked.filter((h) => h.pinched && !h.missing);
  if (!pins.length) {
    session = null;
    status(
      tracked.some((h) => h.blocked) || requireOpen
        ? 'Abra a mão para rearmar'
        : tracked.length
          ? 'Mão detectada'
          : 'Buscando mãos',
    );
    hint(
      tracked.some((h) => h.blocked) || requireOpen
        ? 'Abra a mão antes de agarrar novamente.'
        : tracked.length
          ? 'Alinhe o cursor ao cubo e faça uma pinça ou feche a mão.'
          : 'Mostre uma mão à câmera.',
    );
    return;
  }
  if (!session) {
    const first = pins.find(hit);
    if (!first) {
      status('Gesto fora do cubo');
      return;
    }
    session = capture(pins.length === 2 ? [first, pins.find((h) => h !== first)] : [first]);
  }
  let active = session.ids.map((id) => pins.find((h) => h.id === id));
  if (active.some((h) => !h)) {
    if (pins.length && active.some(Boolean)) {
      session = capture(pins);
      active = pins;
    } else {
      session = null;
      return;
    }
  }
  if (active.length === 1 && pins.length === 2) {
    session = capture([active[0], pins.find((h) => h !== active[0])]);
    active = session.ids.map((id) => pins.find((h) => h.id === id));
  }
  if (active.some((h) => h.changed)) {
    session = capture(active);
    velocity.set(0, 0, 0);
    motionSession = null;
  }
  const [a, b] = active,
    s = session;
  if (b) {
    const mid = { u: (a.u + b.u) / 2, v: (a.v + b.v) / 2 },
      vec = V((b.u - a.u) * cam.aspect, a.v - b.v, 0);
    const angle = Math.atan2(vec.y, vec.x) - Math.atan2(s.vec.y, s.vec.x);
    target.p.copy(s.p).add(world(mid.u, mid.v, s.p.z).sub(world(s.u, s.v, s.p.z)));
    target.s = clamp((s.s * vec.length()) / Math.max(0.04, s.vec.length()), 0.45, 2.2);
    target.q.copy(Q().setFromAxisAngle(V(0, 0, 1), angle)).multiply(s.q);
    status('Duas mãos · transformação', true);
    hint('Afaste para ampliar, gire ou desloque as duas mãos.');
  } else {
    const du = a.u - s.u,
      dv = a.v - s.v;
    if (mode === 'move') {
      const z = $('depth').checked ? clamp(s.p.z + Math.log(a.palm / s.palm) * 2.2, -2, 2.2) : s.p.z;
      target.p.copy(s.p).add(world(a.u, a.v, z).sub(world(s.u, s.v, z)));
      target.p.z = z;
    } else if (mode === 'rotate') {
      const wrist = a.q.clone().multiply(s.handQ.clone().invert());
      target.q
        .copy(Q().setFromEuler(new T.Euler(dv * 2.5, du * 3, 0)))
        .multiply(wrist)
        .multiply(s.q);
    } else target.s = clamp(s.s * Math.exp(-dv * 3), 0.45, 2.2);
    status(a.grip === 'fist' ? 'Mão fechada · cubo seguro' : 'Pinça · cubo seguro', true);
    hint(modeHints[mode]);
  }
  bound();
}
function bound() {
  const half = 1.65 * target.s * 0.87;
  const viewportHeight = 2 * Math.tan(T.MathUtils.degToRad(cam.fov / 2)) * (cam.position.z - target.p.z);
  const viewportWidth = viewportHeight * cam.aspect;
  target.p.x = clamp(
    target.p.x,
    -Math.max(0.2, viewportWidth / 2 - half * 0.65),
    Math.max(0.2, viewportWidth / 2 - half * 0.65),
  );
  target.p.y = clamp(
    target.p.y,
    -Math.min(2.5 - half * 0.5, viewportHeight / 2),
    Math.max(0.3, viewportHeight / 2 - half * 0.5),
  );
}
async function initLocalTracker(token) {
  if (landmarker) return;
  const { HandLandmarker, FilesetResolver } = await import(
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/vision_bundle.mjs'
  );
  const files = await FilesetResolver.forVisionTasks(
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm',
  );
  const config = {
    baseOptions: {
      modelAssetPath:
        'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
      delegate: preferredDelegate,
    },
    runningMode: 'VIDEO',
    numHands: handLimit,
    minHandDetectionConfidence: 0.50,
    minHandPresenceConfidence: 0.45,
    minTrackingConfidence: 0.50,
  };
  let instance;
  try {
    instance = await HandLandmarker.createFromOptions(files, config);
  } catch (e) {
    if (config.baseOptions.delegate === 'CPU') throw e;
    config.baseOptions.delegate = 'CPU';
    instance = await HandLandmarker.createFromOptions(files, config);
  }
  if (token !== generation) {
    instance.close();
    return;
  }
  landmarker = instance;
  actualDelegate = config.baseOptions.delegate;
}
function stop() {
  captions.stop();
  stageCameraMode=false;
  physicalLab?.reset();physicalCalibrated=false;physicalReference=.16;labViewZoom=1;
  setText($('depthCalibration'),'Mostre as mãos numa distância confortável para calibrar o plano central.');
  if (running) zoom = 1;
  $('endCamera').hidden = true;
  stopFace();
  requireOpen = false;
  if (frameCallback && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(frameCallback);
  frameCallback = 0;
  velocity.set(0, 0, 0);
  motionSession = null;
  previousSampleTime = lastResultAt = lastCaptureSample = 0;
  generation++;
  running = false;
  busy = false;
  clearTimeout(frameTimer);
  clearTimeout(frameDeadline);
  framePending = false;
  workerReady = false;
  if (worker) {
    worker.terminate();
    worker = null;
  }
  if (landmarker) {
    try {
      landmarker.close();
    } catch {}
    landmarker = null;
  }
  visualDirty = true;
  setText(ui.engine, 'Motor em repouso');
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  video.srcObject = null;
  tracked = [];
  monitorTracks.clear();monitorDirty=true;
  session = null;
  resetFollowers();
  followers.forEach((f) => setFollowStatus(f, false));
  updateGestureReadout();
  ctx?.clearRect(0, 0, overlay.width, overlay.height);
  cursors.forEach((c) => (c.visible = false));
  $('camera').classList.remove('active');
  $('hands').textContent = '0';
  $('hz').textContent = '—';
  $('camState').textContent = 'Desligada';
  $('startText').textContent = 'Ativar câmera';
  $('start').disabled = false;
  status('Modo manual');
  syncInteraction();
}
$('start').disabled = false;
$('startText').textContent = 'Ativar câmera';
$('start').onclick = async () => {
  if (running || busy) {
    stop();
    return;
  }
  const token = ++generation;
  busy = true;
  $('start').disabled = false;
  $('error').textContent = '';
  $('startText').textContent = 'Cancelar';
  $('camState').textContent = 'Preparando';
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('HTTPS');
    const s = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: 'user',
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 30, max: 30 },
      },
      audio: false,
    });
    if (token !== generation) {
      s.getTracks().forEach((t) => t.stop());
      return;
    }
    stream = s;
    video.srcObject = s;
    await video.play();
    if (token !== generation) return;
    $('camera').classList.add('active');
    $('camState').textContent = 'Carregando modelo…';
    await initTracker(token);
    if (token !== generation) return;
    lastVideo = -1;
    lastInference = 0;
    avgInference = 0;
    frameCost = 0;
    samplePeriod = 33;
    lowWindows = highWindows = 0;
    metricTime = performance.now();
    detectCount = renderCount = stagePaintCount = 0;
    autoInputWidth = 480;
    lastInputMode = '';
    zoom = 1;
    demoPose('open');
    running = true;
    if (quality === 'auto') setDPR(mobile ? 0.88 : 1);
    orbit = null;
    settling = false;
    syncInteraction();
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    resetFollowers();
    busy = false;
    $('start').disabled = false;
    $('startText').textContent = 'Desativar câmera';
    $('camState').textContent = 'Ativa';
    status('Buscando mãos');
    hint('Mostre as mãos à câmera.');
    scheduleFrame(token, 0);
    startFace();
    s.getVideoTracks().forEach((t) =>
      t.addEventListener('ended', () => {
        if (stream === s) {
          stop();
          $('error').textContent = 'A câmera foi desconectada.';
        }
      }),
    );
  } catch (e) {
    if (token !== generation) return;
    stop();
    $('error').textContent =
      e.name === 'NotAllowedError'
        ? 'Permissão negada. Libere a câmera nas configurações do navegador.'
        : e.name === 'NotFoundError'
          ? 'Nenhuma câmera encontrada.'
          : e.message === 'HTTPS'
            ? 'A câmera requer HTTPS ou localhost.'
            : 'Não foi possível iniciar a câmera ou o modelo. Verifique a conexão e tente novamente.';
    console.error(e);
  }
};
async function initTracker(token) {
  if (typeof Worker === 'function' && typeof createImageBitmap === 'function') {
    try {
      const w = new Worker(new URL('./tracker.worker.js?v=6', location.href));
      worker = w;
      const delegate = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(Error('Worker timeout')), 22000);
        w.onmessage = ({ data: m }) => {
          if (m.type === 'ready') {
            clearTimeout(timeout);
            resolve(m.delegate);
          } else if (m.type === 'init-error') {
            clearTimeout(timeout);
            reject(Error(m.message));
          }
        };
        w.onerror = (e) => {
          clearTimeout(timeout);
          reject(Error(e.message || 'Worker error'));
        };
        w.postMessage({ type: 'init', hands: handLimit, delegate: preferredDelegate });
      });
      if (token !== generation) {
        w.terminate();
        return;
      }
      workerReady = true;
      actualDelegate = delegate;
      engineName = 'Worker ' + delegate;
      w.onmessage = ({ data: m }) => {
        if (token !== generation || !running || worker!==w) return;
        clearTimeout(frameDeadline);
        framePending = false;
        if (m.type === 'result') {
          acceptResult(m.result, m.ms, m.timestamp);
          scheduleFrame(token, Math.max(0, trackInterval - (performance.now() - lastInference)));
        } else if (m.type === 'frame-error') recoverWorker(token, m.message);
      };
      w.onerror = (e) => recoverWorker(token, e.message);
      return;
    } catch (e) {
      if (token !== generation) return;
      console.warn('Worker indisponível:', e);
      if (worker) {
        worker.terminate();
        worker = null;
      }
      workerReady = false;
    }
  }
  if (token !== generation) return;
  await initLocalTracker(token);
  if (token !== generation) return;
  engineName = 'Local ' + actualDelegate;
  trackInterval = quality === 'high' ? 30 : 0;
}
const fallbackCanvas = document.createElement('canvas'),
  fallbackCtx = fallbackCanvas.getContext('2d', { alpha: false });
function acceptResult(result, ms, captureTime = lastInference) {
  const now = performance.now();
  if(!result||!Number.isFinite(captureTime)||(lastCaptureSample&&captureTime<=lastCaptureSample))return;
  // The first WASM invocation includes compilation and allocation. Use the next
  // result to initialize the rolling cost instead of carrying that spike for seconds.
  const coldStart = !lastResultAt;
  const dt = coldStart || !lastCaptureSample ? 33 : Math.max(1,captureTime-lastCaptureSample);
  lastCaptureSample=captureTime;
  samplePeriod = samplePeriod * 0.75 + Math.min(500, dt) * 0.25;
  frameCost = frameCost ? frameCost * 0.82 + (now - lastInference) * 0.18 : now - lastInference;
  lastResultAt = now;
  avgInference = avgInference ? avgInference * 0.82 + ms * 0.18 : ms;
  if (coldStart) {
    frameCost = avgInference = 0;
    metricTime = now;
    detectCount = renderCount = 0;
  }
  updateHands(result, captureTime);
  if (
    session &&
    session === motionSession &&
    mode === 'move' &&
    !manual &&
    previousSampleTime &&
    !tracked.some((h) => h.missing && session.ids.includes(h.id))
  ) {
    const sec = Math.max(0.016, (now - previousSampleTime) / 1000);
    const v = target.p
      .clone()
      .sub(previousTarget)
      .multiplyScalar(1 / sec);
    if (v.length() > 12) v.setLength(12);
    velocity.lerp(v, 0.65);
  } else velocity.set(0, 0, 0);
  motionSession = session;
  previousTarget.copy(target.p);
  previousSampleTime = now;
  if (!coldStart) detectCount++;
}
async function recoverWorker(token, message) {
  if (token !== generation || !running || !workerReady) return;
  console.warn('Worker interrompido', message);
  workerReady = false;
  clearTimeout(frameDeadline);
  clearTimeout(frameTimer);
  worker?.terminate();
  worker = null;
  framePending = false;
  try {
    await initLocalTracker(token);
    if (token !== generation) return;
    engineName = 'Local ' + actualDelegate;
    trackInterval = quality === 'high' ? 30 : 0;
    scheduleFrame(token, 0);
  } catch (e) {
    if (token === generation) {
      stop();
      $('error').textContent = 'Rastreamento interrompido. Reinicie a câmera.';
    }
  }
}
function scheduleFrame(token, delay) {
  clearTimeout(frameTimer);
  if(frameCallback&&video.cancelVideoFrameCallback){video.cancelVideoFrameCallback(frameCallback);frameCallback=0}
  if (!running || token !== generation) return;
  const next = () => {
    if (!running || token !== generation || framePending) return;
    if (video.requestVideoFrameCallback && (video.readyState < 2 || video.currentTime === lastVideo)) {
      frameCallback = video.requestVideoFrameCallback(() => {
        frameCallback = 0;
        captureFrame(token);
      });
    } else captureFrame(token);
  };
  if (delay > 2) frameTimer = setTimeout(next, delay - 1);
  else next();
}
// Prioritize visibility of small/partially occluded hands without permanently increasing load.
let autoInputWidth = 480,
  inputWidthChanged = 0,
  lastInputMode = '';
function trackingWidth() {
  const now = performance.now(),
    live = tracked.filter((h) => !h.missing);
  const desired = widthFor(
    quality,
    Math.max(frameCost, avgInference),
    live.length,
    live.some((h) => h.palm < 0.095),
    autoInputWidth,
  );
  const inputTarget=stageCameraMode&&quality==='auto'&&live.length&&!live.some(h=>h.palm<.095)?Math.min(desired,384):desired;
  if (lastInputMode !== quality || now - inputWidthChanged > 950) {
    if (inputTarget !== autoInputWidth || lastInputMode !== quality) {
      autoInputWidth = inputTarget;
      inputWidthChanged = now;
    }
  }
  lastInputMode = quality;
  return autoInputWidth;
}
async function captureFrame(token) {
  if (token !== generation || !running || framePending) return;
  if (video.readyState < 2 || video.currentTime === lastVideo) {
    scheduleFrame(token, 5);
    return;
  }
  const now = performance.now();
  lastInference = now;
  lastVideo = video.currentTime;
  if (workerReady && worker) {
    framePending = true;
    const w = worker;
    try {
      const maxWidth = trackingWidth();
      const width = Math.min(video.videoWidth, maxWidth),
        height = Math.max(1, Math.round((width * video.videoHeight) / video.videoWidth));
      const bitmap =
        width === video.videoWidth
          ? await createImageBitmap(video)
          : await createImageBitmap(video, {
              resizeWidth: width,
              resizeHeight: height,
              resizeQuality: quality === 'fast' ? 'low' : 'medium',
            });
      if (token !== generation || w !== worker || !running) {
        bitmap.close();
        return;
      }
      try {
        w.postMessage({ type: 'frame', frame: bitmap, timestamp: now }, [bitmap]);
      } catch (e) {
        bitmap.close();
        throw e;
      }
      frameDeadline = setTimeout(() => recoverWorker(token, 'Timeout de inferência'), 5000);
    } catch (e) {
      if (token === generation) recoverWorker(token, String(e));
    }
  } else if (landmarker) {
    try {
      const start = performance.now();
      const width = Math.min(video.videoWidth, trackingWidth()),
        height = Math.max(1, Math.round((width * video.videoHeight) / video.videoWidth));
      let source = video;
      if (fallbackCtx) {
        if (fallbackCanvas.width !== width || fallbackCanvas.height !== height) {
          fallbackCanvas.width = width;
          fallbackCanvas.height = height;
        }
        fallbackCtx.drawImage(video, 0, 0, width, height);
        source = fallbackCanvas;
      }
      const result = landmarker.detectForVideo(source, now);
      acceptResult(result, performance.now() - start);
      scheduleFrame(token, Math.max(1, trackInterval - (performance.now() - now)));
    } catch (e) {
      if (token === generation) {
        stop();
        $('error').textContent = 'Rastreamento interrompido. Reinicie a câmera.';
        console.error(e);
      }
    }
  } else scheduleFrame(token, 40);
}
$('handModel').onchange = () => {
  handModel = $('handModel').value;
  resetFollowers();
  if (running) updateFollowers(performance.now());
  syncInteraction();
};
$('interaction').onchange = () => {
  interaction = $('interaction').value;
  session = null;
  manual = null;
  motionSession = null;
  velocity.set(0, 0, 0);
  resetFollowers();
  syncInteraction();
  if (running && (interaction === 'follow'||interaction==='physics')) updateFollowers(performance.now());
};
syncInteraction();
$('handLimit').onchange = () => {
  handLimit = Number($('handLimit').value);
  if (running || busy) {
    stop();
    $('start').click();
  }
};
$('backend').onchange = () => {
  preferredDelegate = $('backend').value;
  if (running || busy) {
    stop();
    $('start').click();
  }
};
$('gestureSensitivity').oninput = (e) => {
  gestureSensitivity = Number(e.target.value);
};
$('gesturePolicy').onchange = (e) => {
  gesturePolicy = e.target.value;
  session = null;
  velocity.set(0, 0, 0);
  motionSession = null;
  tracked.forEach((h) => {
    h.pinched = false;
    h.blocked = h.grip !== 'open';
  });
};
// Camera preview is deliberately disconnected from the raw video layer.
const stageCamera=$('stageCamera'),stageSkeleton=$('stageSkeleton'),stageNotice=$('stagePrivacyNotice'),stageCtx=stageCamera.getContext('2d',{alpha:true});
let faceReady=false,lastStagePaint=0,stageHasImage=false,stagePaintCount=0,faceCaptureStarted=0,faceCost=0;
const protectedCanvas = $('protectedPreview'),
  protectedCtx = protectedCanvas.getContext('2d', { alpha: true }),
  privacySelect = $('privacyMode'),
  faceStatus = $('faceStatus');
let privacyMode = 'hands',
  faceWorker = null,
  faceTimer = 0,
  faceTimeout = 0,
  faceGeneration = 0,
  faceBusy = false,
  faceLastFrame = -1;
function clearStageImage(message='Sem confirmação facial. Exibindo apenas as mãos.'){
 stageCtx?.clearRect(0,0,stageCamera.width,stageCamera.height);stageHasImage=false;lastStagePaint=0;
 if(stageCameraMode&&privacyMode==='masked'){protectedCtx?.clearRect(0,0,protectedCanvas.width,protectedCanvas.height);ctx?.clearRect(0,0,overlay.width,overlay.height)}
 stageNotice.textContent=message;stageNotice.hidden=!stageCameraMode;
}
function stageFallback(){
 if(!stageCameraMode)return;
 const live=tracked.filter(h=>!h.missing);
 draw(live.map(h=>h.landmarks),live.map(h=>h.slot),video.videoWidth||640,video.videoHeight||480,stageSkeleton);
}
// Independent camera and hand clocks. Never wait for face detection on the hand path.
function paintStageFrame(frame){
 if(!stageCameraMode||!running)return;
 if(!stageCtx)throw Error('Canvas unavailable');
 if(stageCamera.width!==frame.width||stageCamera.height!==frame.height){stageCamera.width=frame.width;stageCamera.height=frame.height}
 stageCtx.drawImage(frame,0,0);
 if(privacyMode==='masked'&&protectedCtx){
  if(protectedCanvas.width!==frame.width||protectedCanvas.height!==frame.height){protectedCanvas.width=frame.width;protectedCanvas.height=frame.height}
  protectedCtx.drawImage(frame,0,0);
 }
 stageNotice.hidden=true;stageHasImage=true;lastStagePaint=performance.now();stagePaintCount++;
 faceMessage('Desfoque facial ativo');
}
function stageHandResult(){
 if(!stageCameraMode)return;
 stageFallback();
 if(privacyMode==='masked')draw(tracked.filter(h=>!h.missing).map(h=>h.landmarks),tracked.filter(h=>!h.missing).map(h=>h.slot));
}
function clearProtected() {
  protectedCtx?.clearRect(0, 0, protectedCanvas.width, protectedCanvas.height);
}
function stopFace() {
  faceGeneration++;
  faceReady=false;faceCost=faceCaptureStarted=0;clearStageImage('Preparando proteção facial…');
  const sk=stageSkeleton.getContext('2d');sk?.clearRect(0,0,stageSkeleton.width,stageSkeleton.height);
  clearTimeout(faceTimer);
  clearTimeout(faceTimeout);
  faceTimer = faceTimeout = 0;
  faceBusy = false;
  faceLastFrame = -1;
  faceWorker?.terminate();
  faceWorker = null;
  clearProtected();
  setText(faceStatus, 'A imagem bruta não é exibida.');
}
function faceMessage(text) {
  setText(faceStatus, text);
}
function faceFailed(token) {
  if (token !== faceGeneration) return;
  stopFace();
  faceMessage('Detector indisponível. Mostrando somente as mãos.');
  clearStageImage('Proteção facial indisponível. Somente esqueletos.');stageFallback();
}
function scheduleFace(token, delay) {
  clearTimeout(faceTimer);
  if (token === faceGeneration && running && (stageCameraMode || privacyMode === 'masked') && faceWorker)
    faceTimer = setTimeout(() => captureFace(token), delay);
}
async function captureFace(token) {
  if (token !== faceGeneration || !running || (!stageCameraMode&&privacyMode !== 'masked') || !faceWorker || faceBusy) return;
  if (video.readyState < 2 || video.currentTime === faceLastFrame) {
    scheduleFace(token, stageCameraMode?12:100);
    return;
  }
  faceLastFrame = video.currentTime;
  faceBusy = true;faceCaptureStarted=performance.now();
  const w = faceWorker;
  try {
    const width = Math.min(stageCameraMode?(frameCost>100?400:640):320, video.videoWidth),
      height = Math.max(1, Math.round((width * video.videoHeight) / video.videoWidth));
    const frame =
      width === video.videoWidth
        ? await createImageBitmap(video)
        : await createImageBitmap(video, { resizeWidth: width, resizeHeight: height, resizeQuality: 'low' });
    if (token !== faceGeneration || w !== faceWorker || !running) {
      frame.close();
      return;
    }
    try {
      w.postMessage({ type: 'frame', frame, timestamp:faceCaptureStarted }, [frame]);
    } catch (e) {
      frame.close();
      throw e;
    }
    faceTimeout = setTimeout(() => faceFailed(token), 4500);
  } catch (e) {
    faceFailed(token);
  }
}
function startFace() {
  stopFace();
  if (!running) return;
  if (!stageCameraMode && privacyMode === 'hands') {
    faceMessage('Somente articulações, sem imagem da câmera.');
    return;
  }
  if (!stageCameraMode && privacyMode === 'off') {
    faceMessage('Prévia desativada. O rastreamento continua.');
    return;
  }
  if (!protectedCtx || !stageCtx || typeof Worker !== 'function' || typeof createImageBitmap !== 'function') {
    faceMessage('Detector indisponível. Mostrando somente as mãos.');clearStageImage('Proteção facial indisponível. Somente esqueletos.');stageFallback();
    return;
  }
  const token = faceGeneration;
  faceMessage('Iniciando proteção facial…');
  try {
    const w = new Worker(new URL('./face.worker.js?v=3', location.href));
    faceWorker = w;
    faceTimeout = setTimeout(() => faceFailed(token), 25000);
    w.onerror = () => faceFailed(token);
    w.onmessage = ({ data: m }) => {
      if (token !== faceGeneration || w !== faceWorker || !running) {
        m.frame?.close();
        return;
      }
      clearTimeout(faceTimeout);
      if (m.type === 'ready') {
        faceReady=true;faceMessage('Proteção facial ativa');
        scheduleFace(token, 0);
        return;
      }
      faceBusy = false;
      if(stageCameraMode){
       const elapsed=performance.now()-faceCaptureStarted;faceCost=faceCost?faceCost*.8+elapsed*.2:elapsed;
       if(m.type==='masked'){
        try{paintStageFrame(m.frame)}catch(e){clearStageImage();stageFallback()}finally{m.frame.close()}
       }else{
        m.frame?.close();
        if(m.type==='error'){faceFailed(token);return}
        clearStageImage();stageFallback();
       }
       // Limit CPU competition with the hand engine; the camera is independent.
       const period=frameCost>110?110:frameCost>60?75:42;
       scheduleFace(token,Math.max(0,period-elapsed,faceCost*.12));return;
      }
      if (m.type === 'masked') {
        const frame = m.frame;
        try {
          if (protectedCanvas.width !== frame.width || protectedCanvas.height !== frame.height) {
            protectedCanvas.width = frame.width;
            protectedCanvas.height = frame.height;
          }
          protectedCtx.drawImage(frame, 0, 0);
          faceMessage('Rosto oculto na prévia');
        } finally {
          frame.close();
        }
      } else if (m.type === 'empty') {
        clearProtected();
        faceMessage('Sem confirmação facial. Mostrando somente as mãos.');
      } else if (m.type === 'error') {
        faceFailed(token);
        return;
      }
      // Protect hand tracking throughput: preview runs at a lower independent rate.
      const delay = frameCost > 85 ? 950 : frameCost > 46 ? 550 : 260;
      scheduleFace(token, delay);
    };
    w.postMessage({ type: 'init' });
  } catch (e) {
    faceFailed(token);
  }
}
privacySelect.onchange = () => {
  privacyMode = privacySelect.value;
  preview = privacyMode !== 'off';
  monitorTracks.clear();monitorDirty=true;
  if(running&&privacyMode==='hands')updateMonitor(tracked,performance.now());
  $('camera').classList.toggle('preview-off', !preview);
  $('camera').querySelector('.placeholder').lastChild.textContent = preview
    ? 'Câmera desativada'
    : 'Prévia oculta';
  ctx?.clearRect(0, 0, overlay.width, overlay.height);
  if(!stageCameraMode)startFace();
  else if(privacyMode!=='masked')clearProtected();
  visualDirty = true;
};
$('cameraView').onclick=()=>{
 stageCameraMode=!stageCameraMode;session=null;manual=null;motionSession=null;velocity.set(0,0,0);
 stagePaintCount=renderCount=detectCount=0;metricTime=performance.now();inputWidthChanged=0;lastInputMode='';
 syncInteraction();
 if(stageCameraMode){clearStageImage('Preparando proteção facial…');if(running){stageFallback();startFace()}else if(!busy)$('start').click()}
 else{startFace();resetFollowers();if(running&&(interaction==='follow'||interaction==='physics'))updateFollowers(performance.now())}
 visualDirty=true;
};
let currentTheme = 'dark';
try {
  currentTheme = localStorage.getItem('handtck-theme') === 'light' ? 'light' : 'dark';
} catch {}
function applyTheme() {
  document.documentElement.dataset.theme = currentTheme;
  $('themeToggle').setAttribute(
    'aria-label',
    currentTheme === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro',
  );
  document.querySelector('meta[name=theme-color]').content = currentTheme === 'dark' ? '#090909' : '#f8f8f8';
}
applyTheme();
$('themeToggle').onclick = () => {
  currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
  applyTheme();
  try {
    localStorage.setItem('handtck-theme', currentTheme);
  } catch {}
};
$('endCamera').onclick = () => {
  stop();
  focusView(false);
};
function focusView(value) {
  $('endCamera').hidden = !running || !value;
  document.body.classList.toggle('focused', value);
  for (const node of document.querySelectorAll('body>header,.intro,.side,.bottom,.stage-tools'))
    node.inert = value;
  $('expand').setAttribute('aria-pressed', String(value));
  $('expand').title = value ? 'Restaurar cena' : 'Ampliar cena';
  $('expand').setAttribute('aria-label', $('expand').title);
}
$('expand').onclick = () => focusView(!document.body.classList.contains('focused'));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') focusView(false);
});
function pointer(e) {
  const r = renderer.domElement.getBoundingClientRect();
  return { u: (e.clientX - r.left) / r.width, v: (e.clientY - r.top) / r.height };
}
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (!running && interaction === 'follow' && handModel !== 'cube' && e.button === 0) {
    orbit = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw, pitch };
    renderer.domElement.setPointerCapture(e.pointerId);
    return;
  }
  if (interaction !== 'grab' || manual || e.button !== 0) return;
  const p = pointer(e);
  if (!hit(p)) return;
  session = null;
  manual = { id: e.pointerId, ...p, p: target.p.clone(), q: target.q.clone(), s: target.s };
  renderer.domElement.setPointerCapture(e.pointerId);
  status('Controle manual', true);
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (orbit?.id === e.pointerId) {
    yaw = orbit.yaw + (e.clientX - orbit.x) * 0.011;
    pitch = clamp(orbit.pitch + (e.clientY - orbit.y) * 0.01, -1.45, 1.45);
    fitDemo();
    return;
  }
  if (manual?.id !== e.pointerId) return;
  const { u, v } = pointer(e),
    m = manual;
  if (mode === 'move') target.p.copy(m.p).add(world(u, v, m.p.z).sub(world(m.u, m.v, m.p.z)));
  else if (mode === 'rotate')
    target.q.copy(Q().setFromEuler(new T.Euler((v - m.v) * 5, (u - m.u) * 6, 0))).multiply(m.q);
  else target.s = clamp(m.s * Math.exp((m.v - v) * 4), 0.45, 2.2);
  bound();
});
function release(e) {
  if (orbit?.id === e.pointerId) {
    orbit = null;
    return;
  }
  if (manual?.id !== e.pointerId) return;
  visualDirty = true;
  manual = null;
  session = null;
  status(running ? 'Buscando mãos' : 'Modo manual');
}
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'])
  renderer.domElement.addEventListener(ev, release);
renderer.domElement.addEventListener(
  'wheel',
  (e) => {
    if(physicalSelected()){e.preventDefault();zoomBy(Math.exp(-e.deltaY*.001));return}
    if(interaction==='physics')return;
    if (interaction === 'follow') {
      if (handModel !== 'cube') {
        e.preventDefault();
        zoomBy(Math.exp(-e.deltaY * 0.001));
      }
      return;
    }
    e.preventDefault();
    target.s = clamp(target.s * Math.exp(-e.deltaY * 0.001), 0.45, 2.2);
    bound();
  },
  { passive: false },
);
const scaleVec = V(),
  cursorTarget = V();
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.075, Math.max(0.001, (now - lastFrame) / 1000));
  lastFrame = now;
  if (running && tracked.length) expireHands(now);
  if(running&&monitorTracks.size){for(const id of monitorTracks.keys())if(!tracked.some(h=>h.id===id&&!h.missing)){monitorTracks.delete(id);monitorDirty=true}}
  renderMonitor(now);
  if(stageCameraMode&&running){
   if(stageHasImage&&now-lastStagePaint>Math.max(350,Math.min(650,faceCost*3))){clearStageImage('Atualizando proteção facial…');stageFallback()}
   if(now-metricTime>=1000){const sec=(now-metricTime)/1000;setText(ui.fps,String(Math.round(stagePaintCount/sec)));setText(ui.hz,String(Math.round(detectCount/sec)));setText(ui.engine,engineName+' · '+Math.round(avgInference)+' ms mãos · '+Math.round(faceCost)+' ms rosto');metricTime=now;stagePaintCount=detectCount=renderCount=0}
   return;
  }
  const k = 1 - Math.exp(-dt * smoothRate);
  displayTarget.copy(target.p);
  if (session && session === motionSession && mode === 'move' && !manual && lastResultAt) {
    const age = Math.max(0, now - lastResultAt);
    const horizon = Math.min(90, samplePeriod * 0.6);
    const ahead = Math.min(age + Math.min(35, frameCost * 0.25), horizon) * 0.001;
    const decay = Math.max(0, 1 - Math.max(0, age - horizon) / 100);
    displayTarget.addScaledVector(velocity, ahead * decay);
    displayTarget.x = clamp(displayTarget.x, target.p.x - 0.35, target.p.x + 0.35);
    displayTarget.y = clamp(displayTarget.y, target.p.y - 0.35, target.p.y + 0.35);
    displayTarget.z = clamp(displayTarget.z, target.p.z - 0.18, target.p.z + 0.18);
  }
  const moving =
    cube.position.distanceToSquared(target.p) > 0.000002 ||
    1 - Math.abs(cube.quaternion.dot(target.q)) > 0.000001 ||
    Math.abs(cube.scale.x - target.s) > 0.001;
  if (
    (physicalSelected()&&(running||physicalLab?.testing())) || moving ||
    visualDirty ||
    manual ||
    settling ||
    (running &&
      (tracked.length ||
        session ||
        voxelHands.some((r) => r.alpha > 0.018 && r.ready) ||
        followers.some((f) => f.alpha > 0.015 && f.g.visible)))
  ) {
    renderFollowers(now, dt, k);
    if(physicalSelected()){
      if(physicalLab&&!physicsFailed){
       const inputs=running?voxelHands.flatMap(r=>{const hand=tracked.find(h=>h.slot===r.slot&&now-h.lastSeen<=physicalGraceMs());return hand&&r.id===hand.id&&r.ready&&r.alpha>.9?[{slot:r.slot,id:hand.id,points:r.points,grip:hand.grip,sample:hand.captureTime,stale:!!hand.missing||now-hand.lastSeen>Math.max(90,samplePeriod*1.35)}]:[]}):[];
       try{physicsState(physicalLab.update(dt,inputs))}
       catch(e){physicsFailed=true;console.error('Falha na simulação física',e);physicsState('Falha na simulação. Redefina a cena.');$('physicsState').title=String(e?.message||e)}
      }
      renderPhysicalHands();
    }
    cube.position.lerp(displayTarget, k);
    cube.quaternion.slerp(target.q, k);
    cube.scale.lerp(scaleVec.setScalar(target.s), k);
    halo.position.x = cube.position.x;
    halo.position.z = cube.position.z;
    halo.scale.setScalar(cube.scale.x);
    halo.material.color.setHex(session || manual ? 0xff8847 : 0x739dff);
    shadow.position.x = cube.position.x;
    shadow.position.z = cube.position.z;
    shadow.scale.setScalar(cube.scale.x);
    cursors.forEach((c, i) => {
      if (interaction !== 'grab') {
        c.visible = false;
        return;
      }
      const h = tracked.find((h) => h.slot === i);
      if (h) {
        cursorTarget.copy(world(h.u, h.v, 3));
        if (!c.visible) c.position.copy(cursorTarget);
        else c.position.lerp(cursorTarget, 1 - Math.exp(-dt * 28));
        c.scale.setScalar(h.pinched ? (h.grip === 'fist' ? 1.3 : 0.7) : 1);
      }
      c.visible = !!h && !h.missing;
    });
    renderer.render(scene,physicalSelected()?labCam:cam);
    renderCount++;
    visualDirty = false;
  }
  if (now - metricTime >= 1000) {
    const sec = (now - metricTime) / 1000,
      fps = Math.round(renderCount / sec);
    setText(ui.fps, (running && tracked.length) || moving || manual ? String(fps) : '—');
    setText(ui.hz, running ? String(Math.round(detectCount / sec)) : '—');
    if (running) {
      setText(
        ui.engine,
        engineName +
          ' · ' +
          autoInputWidth +
          ' px · ' +
          Math.round(avgInference) +
          ' ms IA · ' +
          Math.round(frameCost) +
          ' ms total',
      );
      if (quality === 'auto' && tracked.length) {
        if (fps < 43 || (frameCost > 68 && pixelRatio > 0.78)) {
          lowWindows++;
          highWindows = 0;
        } else if (fps > 55 && frameCost < 46) {
          highWindows++;
          lowWindows = 0;
        } else {
          lowWindows = highWindows = 0;
        }
        if (lowWindows >= 2) {
          setDPR(pixelRatio - 0.12);
          lowWindows = 0;
        }
        if (highWindows >= 5) {
          setDPR(Math.min(mobile ? 0.9 : 1.15, pixelRatio + 0.07));
          highWindows = 0;
        }
      }
    }
    metricTime = now;
    renderCount = detectCount = 0;
  }
}
requestAnimationFrame(loop);
window.addEventListener('pagehide', stop);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && (running || busy)) stop();
});
