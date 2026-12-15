// Rigid-body laboratory. Hand collider poses are driven by the rendered joint positions,
// not by a screen cursor, gesture label, or the old pinch interaction.
import { LAB } from './physical-pose.js?v=9';
const cap=(x,a,b)=>Math.max(a,Math.min(b,x));
const digits=[1,5,9,13,17];
export function contactOnBox(x,y,z,h,r,tolerance){
 const q=[x,y,z],closest=q.map(v=>cap(v,-h,h)),delta=q.map((v,i)=>v-closest[i]);
 const distance=Math.hypot(...delta);
 if(distance>r+tolerance)return null;
 let normal,depth;
 if(distance>1e-6){normal=delta.map(v=>v/distance);depth=distance-r}
 else {
  let axis=0;for(let i=1;i<3;i++)if(Math.abs(q[i])>Math.abs(q[axis]))axis=i;
  const inside=h-Math.abs(q[axis]);
  if(inside>r+tolerance)return null;
  normal=[0,0,0];normal[axis]=q[axis]<0?-1:1;closest[axis]=normal[axis]*h;depth=-inside-r;
 }
 return {normal,point:closest,depth};
}
export function opposingContacts(contacts,h){
 for(let i=0;i<contacts.length;i++)for(let j=i+1;j<contacts.length;j++){
  const a=contacts[i],b=contacts[j];
  if(a.group===b.group)continue;
  // At least one finger or thumb must be involved; never grasp from palm alone.
  const d=a.normal.reduce((sum,v,k)=>sum+v*b.normal[k],0);
  const separation=Math.hypot(...a.point.map((v,k)=>v-b.point[k]));
  if(d<-.48&&separation>h*.95)return true;
 }
 return false;
}
// Minimum displacement of a sphere out of a solid axis-aligned box.
export function sphereBoxCorrection(p,half,r){
 const closest=p.map((v,i)=>cap(v,-half[i],half[i])),delta=p.map((v,i)=>v-closest[i]),d=Math.hypot(...delta);
 if(d>=r)return [0,0,0];
 if(d>1e-7)return delta.map(v=>v*(r-d)/d);
 let axis=0;for(let i=1;i<3;i++)if(half[i]-Math.abs(p[i])<half[axis]-Math.abs(p[axis]))axis=i;
 const out=[0,0,0];out[axis]=(p[axis]<0?-1:1)*(half[axis]-Math.abs(p[axis])+r);return out;
}
// Continuous sphere contact in the cube's local coordinates. Sample at less
// than half a sphere radius, with a cheap swept-AABB rejection.
export function sweptContact(from,to,h,r){
 for(let k=0;k<3;k++)if(Math.min(from[k],to[k])>h+r||Math.max(from[k],to[k])<-h-r)return null;
 const distance=Math.hypot(...to.map((v,i)=>v-from[i]));
 const steps=Math.max(1,Math.ceil(distance/Math.max(.008,r*.4)));
 let best=null;
 for(let i=0;i<=steps;i++){
  const t=i/steps,p=from.map((v,k)=>v+(to[k]-v)*t);
  const closest=p.map(v=>cap(v,-h,h)),delta=p.map((v,k)=>v-closest[k]),d=Math.hypot(...delta);
  if(d>r)continue;
  let normal,penetration;
  if(d>1e-7){normal=delta.map(v=>v/d);penetration=r-d}
  else{let k=0;for(let j=1;j<3;j++)if(Math.abs(p[j])>Math.abs(p[k]))k=j;
   normal=[0,0,0];normal[k]=p[k]<0?-1:1;closest[k]=normal[k]*h;penetration=r+h-Math.abs(p[k]);}
  if(!best)best={normal,point:closest,penetration,t};
  else if(best.normal.reduce((sum,v,k)=>sum+v*normal[k],0)>.5&&penetration>best.penetration)best={normal,point:closest,penetration,t};
 }
 return best;
}
// Impulse magnitude for inward relative speed and residual overlap. Independent
// of hand gesture classification; bounded to avoid explosive kinematic forces.
export function contactImpulse(closing,penetration,mass,dt){
 if(![closing,penetration,mass,dt].every(Number.isFinite)||dt<=0||mass<=0)return 0;
 // A bounded velocity servo, not a new full-strength impulse at every tick.
 const bias=cap((penetration-.006)*3,0,.12);
 return mass*cap((Math.max(0,closing)+bias)*.6,0,18*dt);
}
// A small 3D grasp-assist envelope: never grab a distant object or an open hand.
export function graspIntent(p,reported){
 const dist=(i,j)=>p[i].distanceTo(p[j]);
 const size=Math.max(.015,(dist(0,9)+dist(5,17))*.5);
 const pinch=dist(4,8)/size;
 let curled=0;
 for(const i of [5,9,13,17]){
  const reach=dist(i,i+3)/Math.max(.001,dist(i,i+1)+dist(i+1,i+2)+dist(i+2,i+3));
  if(reach<.79)curled++;
 }
 return {pinch,curled,kind:pinch<.48||reported==='pinch'&&pinch<.68?'pinch':curled>=2||reported==='fist'&&curled>=1?'fist':'open'};
}
export function createPhysicalLab(T,C,scene){
 const h=LAB.cubeHalf,floorY=LAB.floorY,step=1/120,handMask=2,objectMask=1,groundMask=4;
 const mapW=LAB.mapWidth,mapD=LAB.mapDepth,halfW=mapW/2,halfD=mapD/2,top=LAB.pedestalTop,pedHalf=LAB.pedestalHalf;
 const world=new C.World({gravity:new C.Vec3(0,-9.2,0),allowSleep:true});
 world.broadphase=new C.SAPBroadphase(world);
 world.solver.iterations=18;world.solver.tolerance=.0005;
 world.defaultContactMaterial.friction=.52;world.defaultContactMaterial.restitution=0;
 world.defaultContactMaterial.contactEquationStiffness=1e7;world.defaultContactMaterial.contactEquationRelaxation=4;
 const root=new T.Group();root.visible=false;scene.add(root);
 const box=new T.Mesh(new T.BoxGeometry(h*2,h*2,h*2),new T.MeshStandardMaterial({color:0xffb35e,roughness:.36,metalness:.12}));
 box.add(new T.LineSegments(new T.EdgesGeometry(box.geometry),new T.LineBasicMaterial({color:0xffe4bb,transparent:true,opacity:.88})));
 root.add(box);
 // All visible solids use the same dimensions as their static rigid bodies.
  function solid(cx,cy,cz,hx,hy,hz,color,outline=false){
  const mesh=new T.Mesh(new T.BoxGeometry(hx*2,hy*2,hz*2),new T.MeshStandardMaterial({color,roughness:.81,metalness:.04}));
  mesh.position.set(cx,cy,cz);root.add(mesh);
  if(outline)mesh.add(new T.LineSegments(new T.EdgesGeometry(mesh.geometry),new T.LineBasicMaterial({color:0x7189a3,transparent:true,opacity:.45})));
  const b=new C.Body({mass:0,shape:new C.Box(new C.Vec3(hx,hy,hz)),collisionFilterGroup:groundMask,collisionFilterMask:objectMask});
  b.position.set(cx,cy,cz);world.addBody(b);
  return mesh;
 }
 solid(0,floorY-.065,0,halfW,.065,halfD,0x28354a,true);
 const pedestal=solid(0,(top+floorY)/2,0,pedHalf,(top-floorY)/2,pedHalf,0x42536c,true);
 // Low visible rails plus tall, invisible boundary colliders keep the object in reach.
 for(const x of [-halfW,halfW])solid(x,floorY+.12,0,.055,.12,halfD,0x43546c);
 for(const z of [-halfD,halfD])solid(0,floorY+.12,z,halfW,.12,.055,0x43546c);
 function boundary(x,y,z,hx,hy,hz){
  const b=new C.Body({mass:0,shape:new C.Box(new C.Vec3(hx,hy,hz)),collisionFilterGroup:groundMask,collisionFilterMask:objectMask});
  b.position.set(x,y,z);world.addBody(b);
 }
 for(const x of [-halfW-.08,halfW+.08])boundary(x,floorY+1.9,0,.08,2,halfD+.16);
 for(const z of [-halfD-.08,halfD+.08])boundary(0,floorY+1.9,z,halfW+.16,2,.08);
 const grid=new T.GridHelper(mapW,14,0x8299b4,0x53657a);grid.scale.z=mapD/mapW;grid.position.y=floorY+.008;grid.material.transparent=true;grid.material.opacity=.30;grid.material.depthWrite=false;root.add(grid);
 const pedestalGrid=new T.GridHelper(pedHalf*2,4,0x8b9fb6,0x60738e);pedestalGrid.position.y=top+.006;pedestalGrid.material.transparent=true;pedestalGrid.material.opacity=.4;root.add(pedestalGrid);
 const marker=new T.Mesh(new T.RingGeometry(h*.68,h*.96,32),new T.MeshBasicMaterial({color:0xf8bb78,transparent:true,opacity:.65,side:T.DoubleSide,depthWrite:false}));
 marker.rotation.x=-Math.PI/2;root.add(marker);
 const shadow=new T.Mesh(new T.CircleGeometry(h*1.68,32),new T.MeshBasicMaterial({color:0x000000,transparent:true,opacity:.24,depthWrite:false}));shadow.rotation.x=-Math.PI/2;root.add(shadow);
 const body=new C.Body({mass:1.2,shape:new C.Box(new C.Vec3(h,h,h)),linearDamping:.48,angularDamping:.75,allowSleep:true,sleepSpeedLimit:.08,sleepTimeLimit:.6,collisionFilterGroup:objectMask,collisionFilterMask:groundMask});
 world.addBody(body);
 
 const v=()=>new T.Vector3(),center=v(),x=v(),y=v(),z=v(),local=v(),inverse=new T.Quaternion(),mat=new T.Matrix4(),q=new T.Quaternion(),heldOffset=v(),heldRotation=new T.Quaternion(),expectedCenter=v(),expectedRotation=new T.Quaternion(),motion=v(),correction=v(),boxQ=new T.Quaternion(),boxInv=new T.Quaternion();
 const samples=[];
 // Two spheres per phalanx approximate a capsule chain. Palm has five contact zones.
 for(let d=0;d<5;d++){
  for(let k=0;k<3;k++)for(const t of [.18,.54,.89])samples.push({a:digits[d]+k,b:digits[d]+k+1,t,group:d,r:(d===0?.17:d===4?.12:.145)*(1-k*.13)});
  samples.push({a:digits[d]+3,b:digits[d]+3,t:0,group:d,r:d===0?.12:.10});
 }
 for(const i of [5,9,13,17])samples.push({a:0,b:i,t:.67,group:5,r:.22});
 samples.push({a:0,b:9,t:.34,group:5,r:.24},{a:5,b:17,t:.5,group:5,r:.20});
 const debugMesh=new T.InstancedMesh(new T.SphereGeometry(1,8,6),new T.MeshBasicMaterial({color:0x95dbff,wireframe:true,transparent:true,opacity:.55,depthWrite:false}),samples.length*2);
 debugMesh.frustumCulled=false;debugMesh.visible=false;debugMesh.count=0;root.add(debugMesh);
 const debugScale=v(),debugMat=new T.Matrix4(),debugQ=new T.Quaternion();let debugEnabled=false;
 const hands=[0,1].map(slot=>{
  const anchor=new C.Body({mass:0,type:C.Body.KINEMATIC,collisionFilterGroup:handMask,collisionFilterMask:0});world.addBody(anchor);
  const nodes=samples.map(s=>{
   const shape=new C.Sphere(.08),b=new C.Body({mass:0,type:C.Body.KINEMATIC,shape,collisionFilterGroup:handMask,collisionFilterMask:0});
   // Sensor spheres are updated explicitly, not stepped again by Cannon.
   b.position.set(0,-20,0);
   // Preserve sample.b as the end-joint index; the Cannon sensor has its own field.
   return {...s,shape,body:b,p:v(),radius:.08,previous:v(),next:v()};
  });
  const projected=new T.Mesh(new T.RingGeometry(.115,.15,24),new T.MeshBasicMaterial({color:slot?0xff9459:0x80acff,transparent:true,opacity:.72,side:T.DoubleSide,depthWrite:false}));
  projected.rotation.x=-Math.PI/2;projected.visible=false;root.add(projected);
  return {slot,id:null,seen:false,wasSeen:false,nodes,anchor,center:v(),q:new T.Quaternion(),width:0,contacts:[],projected,stale:false,sample:null,confirm:0,confirmSample:null,points:Array.from({length:21},v)};
 });
 let lock=null,owner=null,holdLost=0,gripAge=0,cooldown=0,acc=0,label='Cubo livre',lastVelocity=v(),anchorLast=v(),active=false,contactFlash=0,lastContactCount=0,probeTest=null;
 const probe=new T.Mesh(new T.SphereGeometry(.095,16,12),new T.MeshStandardMaterial({color:0x8de4ff,roughness:.4}));probe.visible=false;root.add(probe);
 const fromLocal=v(),toLocal=v(),normalWorld=v(),pointWorld=v(),surfaceVelocity=v(),handVelocity=v(),relativePoint=v();
 const impulseVec=new C.Vec3(),impulsePoint=new C.Vec3();
 const gripA=v(),gripB=v(),gripQ=new T.Quaternion(),gripTarget=new T.Quaternion();
 let heldKind='contact',heldPinch=0;
 function disableHand(hand){
  if(!hand.wasSeen&&!hand.seen)return;
  hand.seen=false;hand.wasSeen=false;hand.id=null;hand.contacts=[];hand.stale=false;hand.sample=null;hand.confirm=0;hand.confirmSample=null;hand.projected.visible=false;
  for(const n of hand.nodes){n.body.collisionFilterMask=0;n.body.velocity.set(0,0,0);n.body.position.set(0,-20,0);n.body.aabbNeedsUpdate=true}
  hand.anchor.velocity.set(0,0,0);
 }
 function release(lost=false){
  if(lock)world.removeConstraint(lock);
  lock=null;
  if(owner){for(const n of owner.nodes)n.body.collisionFilterMask=owner.seen&&!owner.stale?objectMask:0;owner.confirm=0;owner.confirmSample=null}
  owner=null;heldKind='contact';holdLost=gripAge=0;cooldown=.24;
  if(lost){body.velocity.set(0,0,0);body.angularVelocity.set(0,0,0)}
  else {const speed=body.velocity.length();if(speed>1.6)body.velocity.scale(1.6/speed,body.velocity);const spin=body.angularVelocity.length();if(spin>3)body.angularVelocity.scale(3/spin,body.angularVelocity)}
  label='Cubo livre';
 }
 function reset(){
  if(owner)release(true);
  probeTest=null;probe.visible=false;contactFlash=lastContactCount=0;
  for(const hand of hands)disableHand(hand);
  body.position.set(0,top+h+.012,0);body.quaternion.set(0,0,0,1);
  body.velocity.set(0,0,0);body.angularVelocity.set(0,0,0);body.force.set(0,0,0);body.torque.set(0,0,0);body.aabbNeedsUpdate=true;body.wakeUp();
  box.position.copy(body.position);box.quaternion.copy(body.quaternion);shadow.position.set(0,top+.008,0);marker.position.set(0,top+.013,0);acc=cooldown=holdLost=gripAge=0;label='Cubo livre';lastVelocity.set(0,0,0);
 }
 function show(value){root.visible=value;if(active!==value){active=value;reset()}}
 function setDebug(value){debugEnabled=!!value;debugMesh.visible=debugEnabled;debugMesh.count=0}
 function poseHand(hand,input){
  if(!input||input.points?.length!==21||!input.points.every(p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z))){disableHand(hand);return}
  const p=hand.points;
  // Kinematic hands follow the tracker without static-map constraints.
  for(let i=0;i<21;i++)p[i].copy(input.points[i]);
  center.copy(p[0]).add(p[5]).add(p[9]).add(p[13]).add(p[17]).multiplyScalar(.2);
  x.copy(p[17]).sub(p[5]);y.copy(p[9]).sub(p[0]);z.crossVectors(x,y);
  if(x.lengthSq()<1e-6||y.lengthSq()<1e-6||z.lengthSq()<1e-8){disableHand(hand);return}
  const width=x.length();y.normalize();z.normalize();x.crossVectors(y,z).normalize();
  q.setFromRotationMatrix(mat.makeBasis(x,y,z));
  const fresh=!hand.wasSeen||hand.id!==input.id;
  if(fresh&&owner===hand)release(true);
  hand.intent=graspIntent(p,input.grip);hand.seen=true;hand.wasSeen=true;hand.id=input.id;hand.stale=!!input.stale;hand.sample=input.sample;if(fresh){hand.confirm=0;hand.confirmSample=null}hand.center.copy(center);hand.q.copy(q);hand.width=width;
  hand.projected.visible=Math.abs(center.x)<=halfW&&Math.abs(center.z)<=halfD;hand.projected.position.set(center.x,floorY+.016,center.z);
  for(const n of hand.nodes){
   n.p.copy(p[n.a]).lerp(p[n.b],n.t);
   const radius=Math.max(.001,n.r*width);
   if(Math.abs(radius-n.radius)>Math.max(.0001,radius*.01)){n.radius=radius;n.shape.radius=radius;n.shape.updateBoundingSphereRadius();n.body.updateBoundingRadius();n.body.aabbNeedsUpdate=true}
   if(fresh){n.body.position.set(n.p.x,n.p.y,n.p.z);n.body.velocity.set(0,0,0);n.body.aabbNeedsUpdate=true;n.previous.copy(n.p);n.next.copy(n.p)}
   n.body.collisionFilterMask=hand===owner||hand.stale?0:objectMask;
  }
  if(fresh){hand.anchor.position.set(center.x,center.y,center.z);hand.anchor.quaternion.set(q.x,q.y,q.z,q.w)}
 }
 function moveBody(b,p,dt){
  const dx=p.x-b.position.x,dy=p.y-b.position.y,dz=p.z-b.position.z;
  const dist=Math.hypot(dx,dy,dz);
  // Bounded kinematic movement prevents teleporting colliders through the cube.
  const factor=Math.min(1/dt,3.6/Math.max(.0001,dist));
  b.velocity.set(dx*factor,dy*factor,dz*factor);b.aabbNeedsUpdate=true;
 }
 // Explicit contact response for tracked fingers. The dynamic cube still uses
 // Cannon for integration, gravity, floor/wall collisions and grip constraints.
 // Resting objects should slide rather than launch off a finger contact.
 function supported(){
  boxQ.set(body.quaternion.x,body.quaternion.y,body.quaternion.z,body.quaternion.w);
  const extent=h*(Math.abs(local.set(1,0,0).applyQuaternion(boxQ).y)+Math.abs(local.set(0,1,0).applyQuaternion(boxQ).y)+Math.abs(local.set(0,0,1).applyQuaternion(boxQ).y));
  const onPedestal=Math.abs(body.position.x)<pedHalf+h*.75&&Math.abs(body.position.z)<pedHalf+h*.75&&body.position.y>=top;
  const surface=onPedestal?top:floorY;
  return body.position.y-extent<=surface+.035&&Math.abs(body.velocity.y)<.45;
 }
 function responseFor(from,to,radius,dt){
  boxQ.set(body.quaternion.x,body.quaternion.y,body.quaternion.z,body.quaternion.w);boxInv.copy(boxQ).invert();
  fromLocal.copy(from).sub(body.position).applyQuaternion(boxInv);toLocal.copy(to).sub(body.position).applyQuaternion(boxInv);
  const c=sweptContact(fromLocal.toArray(),toLocal.toArray(),h,radius);
  if(!c)return null;
  normalWorld.set(...c.normal).applyQuaternion(boxQ);
  relativePoint.set(...c.point).applyQuaternion(boxQ);
  surfaceVelocity.set(body.angularVelocity.x,body.angularVelocity.y,body.angularVelocity.z).cross(relativePoint).add(body.velocity);
  handVelocity.copy(to).sub(from).multiplyScalar(1/dt);
  // Limit the velocity inferred from noisy webcam frames, not hand movement.
  if(handVelocity.length()>2.4)handVelocity.setLength(2.4);
  if(!owner&&supported()){
   if(normalWorld.y<0){normalWorld.y=0;if(normalWorld.lengthSq()<.04)return null;normalWorld.normalize()}
   if(Math.abs(normalWorld.y)<.35)relativePoint.y*=.15;
  }
  const closing=surfaceVelocity.sub(handVelocity).dot(normalWorld);
  const magnitude=contactImpulse(closing,c.penetration,body.mass,dt);
  return {normal:normalWorld.clone(),point:relativePoint.clone(),magnitude,penetration:c.penetration};
 }
 function applyResponse(c){
  if(!c||c.magnitude<=1e-6)return false;
  impulseVec.set(-c.normal.x*c.magnitude,-c.normal.y*c.magnitude,-c.normal.z*c.magnitude);
  impulsePoint.set(c.point.x,c.point.y,c.point.z);
  body.wakeUp();body.applyImpulse(impulseVec,impulsePoint);
  return true;
 }
 function moveColliders(hand,dt,contacts,remaining){
  for(const n of hand.nodes){
   n.previous.copy(n.body.position);
   // Reach the actual tracked position within this frame; swept contacts prevent tunneling.
   n.next.copy(n.previous).lerp(n.p,1/remaining);
   if(!hand.stale&&hand!==owner&&!(hand.confirm>0&&cooldown===0)){const c=responseFor(n.previous,n.next,n.radius,dt);if(c)contacts.push(c)}
   n.body.velocity.set((n.next.x-n.previous.x)/dt,(n.next.y-n.previous.y)/dt,(n.next.z-n.previous.z)/dt);
   n.body.position.set(n.next.x,n.next.y,n.next.z);
  }
 }
 function applyContacts(contacts,dt){
  // Keep the strongest contact in each direction. Neighboring spheres represent
  // one finger surface, not dozens of independent forces.
  const groups=[];
  for(const c of contacts){
   const same=groups.findIndex(g=>g.normal.dot(c.normal)>.75);
   if(same<0)groups.push(c);else if(c.magnitude>groups[same].magnitude)groups[same]=c;
  }
  groups.sort((a,b)=>b.magnitude-a.magnitude);
  // One shared force budget for all fingers combined, not per collider.
  let budget=body.mass*18*dt;
  for(const c of groups.slice(0,3)){c.magnitude=Math.min(c.magnitude,budget);if(applyResponse(c))budget-=c.magnitude;if(budget<=1e-6)break}
  if(contacts.length){contactFlash=.18;lastContactCount=contacts.length}
 }
 function startCollisionTest(){
  reset();probeTest={time:0,startX:body.position.x,maxX:0,contacts:0,done:false};probe.position.set(-1.05,top+h+.035,0);probe.visible=true;
 }
 function scan(hand,tolerance,position=body.position,rotation=body.quaternion,actual=false){
  inverse.set(rotation.x,rotation.y,rotation.z,rotation.w).invert();
  const contacts=[];
  for(const n of hand.nodes){
   local.copy(actual?n.body.position:n.p).sub(position).applyQuaternion(inverse);
   const c=contactOnBox(local.x,local.y,local.z,h,n.radius,tolerance);
   if(c)contacts.push({...c,group:n.group});
  }
  hand.contacts=contacts;return opposingContacts(contacts,h)
 }
 function assistedGrip(hand,tolerance,position=body.position,rotation=body.quaternion){
  const intent=hand.intent;
  if(!intent||intent.kind==='open')return false;
  inverse.set(rotation.x,rotation.y,rotation.z,rotation.w).invert();
  const distanceToBox=(p)=>{
   local.copy(p).sub(position).applyQuaternion(inverse);
   return Math.hypot(Math.max(0,Math.abs(local.x)-h),Math.max(0,Math.abs(local.y)-h),Math.max(0,Math.abs(local.z)-h));
  };
  if(intent.kind==='pinch'){
   const a=hand.points[4],b=hand.points[8];
   // Thumb/index and their connecting span must actually approach the cube.
   const nearA=distanceToBox(a),nearB=distanceToBox(b);
   gripA.copy(a).lerp(b,.5);
   return nearA<=tolerance&&nearB<=tolerance&&distanceToBox(gripA)<=tolerance*.7;
  }
  let near=0;
  for(const i of [4,8,12,16,20])if(distanceToBox(hand.points[i])<=tolerance)near++;
  return near>=2&&distanceToBox(hand.center)<=tolerance+hand.width*.65;
 }
 function acquire(hand,kind){
  owner=hand;heldKind=kind;heldPinch=hand.intent.pinch;holdLost=0;gripAge=0;lastVelocity.set(0,0,0);anchorLast.copy(hand.center);
  hand.anchor.position.set(hand.center.x,hand.center.y,hand.center.z);hand.anchor.quaternion.set(hand.q.x,hand.q.y,hand.q.z,hand.q.w);
  hand.anchor.velocity.set(0,0,0);
  body.velocity.set(0,0,0);body.angularVelocity.set(0,0,0);
  inverse.copy(hand.q).invert();heldOffset.copy(body.position).sub(hand.center).applyQuaternion(inverse);
  heldRotation.copy(inverse).multiply(q.set(body.quaternion.x,body.quaternion.y,body.quaternion.z,body.quaternion.w));
  // Preserve current object pose relative to the tracked palm: no teleport or snap to a 2D target.
  lock=new C.LockConstraint(hand.anchor,body,{maxForce:48,collideConnected:false});world.addConstraint(lock);
  for(const n of hand.nodes)n.body.collisionFilterMask=0;
  body.wakeUp();label=hand.slot===0?'Segurando · esquerda':'Segurando · direita';
 }
 function update(dt,inputs){
  if(!active)return label;
  if(probeTest?.done&&inputs.some(a=>!a.stale))probeTest=null;
  contactFlash=Math.max(0,contactFlash-dt);if(!contactFlash)lastContactCount=0;
  for(const hand of hands)poseHand(hand,probeTest&&!probeTest.done?null:inputs.find(a=>a.slot===hand.slot));
  cooldown=Math.max(0,cooldown-dt);
  if(owner){
   if(!owner.seen){release(true)}
   else if(owner.stale){lastVelocity.set(0,0,0);anchorLast.copy(owner.center)}
   else{
    gripAge+=dt;
    lastVelocity.lerp(motion.copy(owner.center).sub(anchorLast).multiplyScalar(1/Math.max(.008,dt)),.5);anchorLast.copy(owner.center);
    // Check continuing finger opposition relative to the constraint's intended pose,
    // not a lagging dynamic body. This distinguishes an opening hand from rapid transport.
    expectedCenter.copy(heldOffset).applyQuaternion(owner.q).add(owner.center);
    expectedRotation.copy(owner.q).multiply(heldRotation);
    const intent=owner.intent;
    const opening=heldKind==='pinch'?intent.pinch>Math.max(.75,heldPinch+.27):heldKind==='fist'?intent.curled===0&&intent.kind==='open':intent.kind==='open'&&!scan(owner,.12,expectedCenter,expectedRotation);
    // Once secured, temporary landmark separation no longer breaks the grip.
    if(opening)holdLost+=dt;else holdLost=0;
    if(holdLost>.15&&gripAge>.15)release(false);
   }
  }
  if(!owner){
   let touching=false;
   for(const hand of hands)if(hand.seen&&!hand.stale){
    const opposed=scan(hand,.075,body.position,body.quaternion,false);
    const assisted=assistedGrip(hand,cap(hand.width*.24,.065,.125));
    const grip=assisted||(opposed&&(hand.intent.kind!=='open'||hand.intent.curled>=1));
    touching ||= hand.contacts.length>0||assisted;
    if(!grip){hand.confirm=0;hand.confirmSample=null}
    else if(hand.confirmSample!==hand.sample){hand.confirm++;hand.confirmSample=hand.sample}
    if(grip&&hand.confirm>=2&&cooldown===0){acquire(hand,hand.intent.kind==='open'?'contact':hand.intent.kind);break}
    if(grip&&cooldown===0)label='Preparando pegada';
   }else{hand.confirm=0;hand.confirmSample=null}
   if(!owner)label=hands.some(a=>a.confirm>0)&&cooldown===0?'Feche os dedos · pegada próxima':touching?'Contato físico':'Cubo livre';
  }
  acc=Math.min(acc+Math.min(dt,.06),step*6);
  while(acc>=step){
   const contacts=[];
   for(const hand of hands)if(hand.seen){
    if(hand.stale){hand.anchor.velocity.set(0,0,0);hand.anchor.angularVelocity.set(0,0,0)}
    else{
     moveBody(hand.anchor,hand.center,step);
     gripQ.set(hand.anchor.quaternion.x,hand.anchor.quaternion.y,hand.anchor.quaternion.z,hand.anchor.quaternion.w);
     gripTarget.copy(hand.q);gripQ.rotateTowards(gripTarget,step*7);
     hand.anchor.quaternion.set(gripQ.x,gripQ.y,gripQ.z,gripQ.w);hand.anchor.angularVelocity.set(0,0,0);
    }
    moveColliders(hand,step,contacts,Math.max(1,Math.floor((acc+1e-9)/step)));
   }
   if(probeTest&&!probeTest.done){
    probeTest.time+=step;const before=probe.position.clone();
    probe.position.x=-1.05+Math.min(1,probeTest.time/.85)*1.75;
    const c=responseFor(before,probe.position,.095,step);if(c){contacts.push(c);probeTest.contacts++}
   }
   applyContacts(contacts,step);
   world.step(step);acc-=step;
   // Keep normal falling under gravity. Bound horizontal contact speed and
   // upward launch independently instead of slowing every falling object.
   const speed=Math.hypot(body.velocity.x,body.velocity.z),limit=owner?3:1.8;
   if(speed>limit){body.velocity.x*=limit/speed;body.velocity.z*=limit/speed}
   body.velocity.y=cap(body.velocity.y,-5,owner?3:.7);
   const spin=body.angularVelocity.length(),spinLimit=owner?5:3;
   if(spin>spinLimit)body.angularVelocity.scale(spinLimit/spin,body.angularVelocity);
   if(probeTest&&!probeTest.done){probeTest.maxX=Math.max(probeTest.maxX,body.position.x-probeTest.startX);if(probeTest.time>=1.15){probeTest.done=true;probe.visible=false}}
  }
  if(!owner&&contactFlash>0&&!hands.some(a=>a.confirm>0))label='Contato físico · '+lastContactCount;
  else if(!owner&&!hands.some(a=>a.seen&&!a.stale))label='Cubo livre · aguardando mãos';
  if(probeTest)label=probeTest.done?(probeTest.contacts&&probeTest.maxX>.055?'Teste OK · cubo deslocado':'Teste falhou · sem deslocamento'):'Testando colisão…';

  if(!Number.isFinite(body.position.x+body.position.y+body.position.z)||Math.abs(body.position.x)>halfW+.65||Math.abs(body.position.z)>halfD+.65||body.position.y<floorY-1||body.position.y>5)reset();
  box.position.copy(body.position);box.quaternion.copy(body.quaternion);
  const surface=Math.abs(body.position.x)<pedHalf&&Math.abs(body.position.z)<pedHalf&&body.position.y>top?top:floorY;
  shadow.position.set(body.position.x,surface+.008,body.position.z);marker.position.set(body.position.x,surface+.013,body.position.z);
  shadow.material.opacity=cap(.25-(body.position.y-surface)*.08,.04,.24);
  box.material.color.setHex(owner?0xffd09b:hands.some(a=>a.confirm>0)?0x9de8ff:contactFlash>0?0x9effca:0xffb35e);
  if(debugEnabled){let i=0;for(const hand of hands)if(hand.seen&&!hand.stale)for(const n of hand.nodes){debugMat.compose(local.set(n.body.position.x,n.body.position.y,n.body.position.z),debugQ,debugScale.setScalar(n.radius));debugMesh.setMatrixAt(i++,debugMat)}debugMesh.count=i;debugMesh.instanceMatrix.needsUpdate=true}
  return label;
 }
 // The hand is a kinematic controller, not a dynamic body. Render its tracked
 // articulation directly, without pushing it back to the platform or cube surface.
 function visualPose(slot){
  const hand=hands[slot];return hand?.seen?hand.points:null;
 }
 reset();return {show,reset,update,visualPose,setDebug,startCollisionTest,testing:()=>!!probeTest&&!probeTest.done};
}
