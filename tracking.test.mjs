import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchTracks, recognize, gestureFeatures, widthFor, stableDepth, smoothPhysicalPose } from './tracking.js';
const open = { grip: 'open' };
const pinch = { pinch: 0.09, planarPinch: 0.06, thumbDepth: 0.08, curls: 0, extended: 3 };
const fist = { pinch: 0.52, planarPinch: 0.4, thumbDepth: 0.23, curls: 4, extended: 0, indexCurl: true };
test('A new hand requires a second pinch measurement', () => {
  const one = recognize(pinch, null, 1);
  assert.equal(one.grip, 'open');
  assert.equal(recognize(pinch, one, 34).grip, 'pinch');
});
test('Pinch hysteresis and depth separation', () => {
  const near = { ...pinch, pinch: 0.37 };
  assert.equal(recognize(near, open, 3).grip, 'open');
  assert.equal(recognize(near, { grip: 'pinch' }, 3).grip, 'pinch');
  assert.equal(recognize({ ...pinch, thumbDepth: 0.6 }, open, 3).grip, 'open');
});
test('Index finger raised releases a fist', () => {
  const closed = recognize(fist, open, 31);
  assert.equal(closed.grip, 'fist');
  assert.equal(
    recognize({ ...fist, pointing: true, extended: 1, indexCurl: false, curls: 3 }, closed, 66).grip,
    'open',
  );
});
test('Association uses velocity for a crossing and ignores detector order', () => {
  const prev = [
    { centerU: 0.47, centerV: 0.5, palm: 0.14, lastSeen: 0, vx: 0.002 },
    { centerU: 0.53, centerV: 0.5, palm: 0.14, lastSeen: 0, vx: -0.002 },
  ];
  const detections = [0.43, 0.57].map((centerU) => ({ f: { centerU, centerV: 0.5, palm: 0.14 } }));
  for (const a of [detections, [...detections].reverse()]) {
    const map = matchTracks(a, prev, 1, 50);
    assert.equal(map.get(detections[0]), prev[1]);
    assert.equal(map.get(detections[1]), prev[0]);
  }
});
test('No reuse of a distant vanished track', () => {
  const h = { centerU: 0.16, centerV: 0.5, palm: 0.11, label: 'Left', lastSeen: 1 };
  assert.equal(matchTracks([{ f: { ...h, centerU: 0.96 }, label: 'Left' }], [h], 1, 64).size, 0);
});
test('Adjusts input size under load and preserves explicit modes', () => {
  assert.equal(widthFor('auto', 96, 2, false, 480), 320);
  assert.equal(widthFor('auto', 95, 2, false, 480), 384);
  assert.equal(widthFor('auto', 40, 0, false, 384), 576);
  assert.equal(widthFor('auto', 60, 1, true, 384), 448);
  assert.equal(widthFor('auto', 22, 1, true, 480), 576);
  assert.equal(widthFor('high', 90, 2, false, 480), 640);
  assert.equal(widthFor('fast', 22, 2, false, 480), 320);
});
test('Pinch measurement is independent of scale and frame aspect ratio', () => {
  const hand = Array.from({ length: 21 }, (_, i) => ({ x: 0.018 * i, y: 0.011 * i, z: 0.001 * i }));
  const a = gestureFeatures(hand, 1),
    b = gestureFeatures(
      hand.map((p) => ({ x: p.x * 0.75, y: p.y * 1.5, z: p.z * 0.75 })),
      2,
    );
  assert.ok(Math.abs(a.pinch - b.pinch) < 1e-6);
});

test('Isolated depth spike is rejected and a persistent change is accepted', () => {
  let state = stableDepth(.15, null, 1);
  state = stableDepth(.30, state, 34);
  assert.ok(Math.abs(Math.exp(state.value)-.15)<1e-8);
  for(let i=2;i<15;i++)state=stableDepth(.30,state,1+i*33);
  assert.ok(Math.exp(state.value)>.295);
});
test('Free hand scaling and translation preserve joint proportions', () => {
  const hand=Array.from({length:21},(_,i)=>({x:(i%4)*.04,y:Math.floor(i/4)*.07,z:Math.sin(i)*.02}));
  hand[0]={x:0,y:0,z:0};hand[5]={x:-.12,y:.2,z:0};hand[9]={x:0,y:.25,z:0};hand[17]={x:.13,y:.2,z:0};
  let state=smoothPhysicalPose(hand,null,1);
  const initial=state.shape.map(p=>p.slice());
  for(let i=1;i<=25;i++){
    const k=1+i*.06;
    state=smoothPhysicalPose(hand.map(p=>({x:p.x*k+i*.04,y:p.y*k,z:p.z*k})),state,1+i*33);
  }
  assert.ok(state.shape.every((p,i)=>p.every((v,k)=>Math.abs(v-initial[i][k])<1e-7)));
});
