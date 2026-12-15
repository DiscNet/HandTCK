// Rigid-body laboratory. Hand collider poses are driven by the rendered joint positions,
// not by a screen cursor, gesture label, or the old pinch interaction.
import { LAB } from './physical-pose.js?v=4';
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
 return mass*cap(Math.max(0,closing)*.86+Math.max(0,penetration-.003)*.20/dt,0,2.1);
}
export function createPhysicalLab(T,C,scene){
 const h=LAB.cubeHalf,floorY=LAB.floorY,step=1/120,handMask=2,objectMask=1,groundMask=4;
 const mapW=LAB.mapWidth,mapD=LAB.mapDepth,halfW=mapW/2,halfD=mapD/2,top=LAB.pedestalTop,pedHalf=LAB.pedestalHalf;
 const world=new C.World({gravity:new C.Vec3(0,-9.2,0),allowSleep:false});
 world.broadphase=new C.SAPBroadphase(world);
 world.solver.iterations=18;world.solver.tolerance=.0005;
 world.defaultContactMaterial.friction=.78;world.defaultContactMaterial.restitution=.12;
 const root=new T.Group();root.visible=false;scene.add(root);
 const box=new T.Mesh(new T.BoxGeometry(h*2,h*2,h*2),new T.MeshStandardMaterial({color:0xffb35e,roughness:.36,metalness:.12}));
 box.add(new T.LineSegments(new T.EdgesGeometry(box.geometry),new T.LineBasicMaterial({color:0xffe4bb,transparent:true,opacity:.88})));
 root.add(box);
 // All visible solids use the same dimensions as their static rigid bodies.
 const staticBoxes=[];
 function solid(cx,cy,cz,hx,hy,hz,color,outline=false){
  const mesh=new T.Mesh(new T.BoxGeometry(hx*2,hy*2,hz*2),new T.MeshStandardMaterial({color,roughness:.81,metalness:.04}));
  mesh.position.set(cx,cy,cz);root.add(mesh);
  if(outline)mesh.add(new T.LineSegments(new T.EdgesGeometry(mesh.geometry),new T.LineBasicMaterial({color:0x7189a3,transparent:true,opacity:.45})));
  const b=new C.Body({mass:0,shape:new C.Box(new C.Vec3(hx,hy,hz)),collisionFilterGroup:groundMask,collisionFilterMask:objectMask});
  b.position.set(cx,cy,cz);world.addBody(b);
  staticBoxes.push({center:[cx,cy,cz],half:[hx,hy,hz]});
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
 const marker=new T.Mesh(new T.RingGeometry(.17,.24,32),new T.MeshBasicMaterial({color:0xf8bb78,transparent:true,opacity:.65,side:T.DoubleSide,depthWrite:false}));
 marker.rotation.x=-Math.PI/2;root.add(marker);
 const shadow=new T.Mesh(new T.CircleGeometry(.42,32),new T.MeshBasicMaterial({color:0x000000,transparent:true,opacity:.24,depthWrite:false}));shadow.rotation.x=-Math.PI/2;root.add(shadow);
 const body=new C.Body({mass:.48,shape:new C.Box(new C.Vec3(h,h,h)),linearDamping:.14,angularDamping:.22,collisionFilterGroup:objectMask,collisionFilterMask:groundMask});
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
  return {slot,id:null,seen:false,wasSeen:false,nodes,anchor,center:v(),q:new T.Quaternion(),width:0,contacts:[],projected,stale:false,sample:null,confirm:0,confirmSample:null,points:Array.from({length:21},v),visual:Array.from({length:21},v),delta:Array.from({length:21},v),weight:new Float32Array(21)};
 });
 let lock=null,owner=null,holdLost=0,gripAge=0,cooldown=0,acc=0,label='Cubo livre',lastVelocity=v(),anchorLast=v(),active=false,contactFlash=0,lastContactCount=0,probeTest=null;
 const probe=new T.Mesh(new T.SphereGeometry(.095,16,12),new T.MeshStandardMaterial({color:0x8de4ff,roughness:.4}));probe.visible=false;root.add(probe);
 const fromLocal=v(),toLocal=v(),normalWorld=v(),pointWorld=v(),surfaceVelocity=v(),handVelocity=v(),relativePoint=v();
 const impulseVec=new C.Vec3(),impulsePoint=new C.Vec3();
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
  owner=null;holdLost=gripAge=0;cooldown=.18;
  if(lost){body.velocity.set(0,0,0);body.angularVelocity.set(0,0,0)}
  else {const speed=lastVelocity.length();if(speed>5)lastVelocity.setLength(5);body.velocity.set(lastVelocity.x,lastVelocity.y,lastVelocity.z)}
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
 function mapJoint(p,r){
  p.x=cap(p.x,-halfW+r,halfW-r);p.z=cap(p.z,-halfD+r,halfD-r);p.y=Math.max(floorY+r,p.y);
  // The raised platform and four rail solids share exact rigid-body extents.
  for(let iter=0;iter<2;iter++)for(const b of staticBoxes){const x=p.x-b.center[0],y=p.y-b.center[1],z=p.z-b.center[2];if(Math.abs(x)>b.half[0]+r||Math.abs(y)>b.half[1]+r||Math.abs(z)>b.half[2]+r)continue;const d=sphereBoxCorrection([x,y,z],b.half,r);p.x+=d[0];p.y+=d[1];p.z+=d[2]}
  p.x=cap(p.x,-halfW+r,halfW-r);p.z=cap(p.z,-halfD+r,halfD-r);p.y=Math.max(floorY+r,p.y);return p;
 }
 function jointRadius(j,width){return cap(width*(j===0?.20:[1,5,9,13,17].includes(j)?.16:j%4===0?.11:.14),.035,.16)}
 function poseHand(hand,input){
  if(!input||input.points?.length!==21||!input.points.every(p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z))){disableHand(hand);return}
  const p=hand.points;
  const handWidth=cap(input.points[5].distanceTo(input.points[17]),.22,1.2);
  for(let i=0;i<21;i++)mapJoint(p[i].copy(input.points[i]),jointRadius(i,handWidth));
  center.copy(p[0]).add(p[5]).add(p[9]).add(p[13]).add(p[17]).multiplyScalar(.2);
  x.copy(p[17]).sub(p[5]);y.copy(p[9]).sub(p[0]);z.crossVectors(x,y);
  if(x.lengthSq()<1e-6||y.lengthSq()<1e-6||z.lengthSq()<1e-8){disableHand(hand);return}
  const width=cap(x.length(),.22,1.6);y.normalize();z.normalize();x.crossVectors(y,z).normalize();
  q.setFromRotationMatrix(mat.makeBasis(x,y,z));
  const fresh=!hand.wasSeen||hand.id!==input.id;
  if(fresh&&owner===hand)release(true);
  hand.seen=true;hand.wasSeen=true;hand.id=input.id;hand.stale=!!input.stale;hand.sample=input.sample;if(fresh){hand.confirm=0;hand.confirmSample=null}hand.center.copy(center);hand.q.copy(q);hand.width=width;
  hand.projected.visible=true;hand.projected.position.set(center.x,floorY+.016,center.z);
  for(const n of hand.nodes){
   n.p.copy(p[n.a]).lerp(p[n.b],n.t);
   const radius=cap(n.r*width,.035,.18);mapJoint(n.p,radius);
   if(Math.abs(radius-n.radius)>.008){n.radius=radius;n.shape.radius=radius;n.shape.updateBoundingSphereRadius();n.body.updateBoundingRadius();n.body.aabbNeedsUpdate=true}
   if(fresh){n.body.position.set(n.p.x,n.p.y,n.p.z);n.body.velocity.set(0,0,0);n.body.aabbNeedsUpdate=true;n.previous.copy(n.p);n.next.copy(n.p)}
   n.body.collisionFilterMask=hand===owner||hand.stale?0:objectMask;
  }
  if(fresh){hand.anchor.position.set(center.x,center.y,center.z);hand.anchor.quaternion.set(q.x,q.y,q.z,q.w)}
 }
 function moveBody(b,p,dt){
  const dx=p.x-b.position.x,dy=p.y-b.position.y,dz=p.z-b.position.z;
  const dist=Math.hypot(dx,dy,dz);
  // Bounded kinematic movement prevents teleporting colliders through the cube.
  const factor=Math.min(1/dt,9/Math.max(.0001,dist));
  b.velocity.set(dx*factor,dy*factor,dz*factor);b.aabbNeedsUpdate=true;
 }
 // Explicit contact response for tracked fingers. The dynamic cube still uses
 // Cannon for integration, gravity, floor/wall collisions and grip constraints.
 function responseFor(from,to,radius,dt){
  boxQ.set(body.quaternion.x,body.quaternion.y,body.quaternion.z,body.quaternion.w);boxInv.copy(boxQ).invert();
  fromLocal.copy(from).sub(body.position).applyQuaternion(boxInv);toLocal.copy(to).sub(body.position).applyQuaternion(boxInv);
  const c=sweptContact(fromLocal.toArray(),toLocal.toArray(),h,radius);
  if(!c)return null;
  normalWorld.set(...c.normal).applyQuaternion(boxQ);
  relativePoint.set(...c.point).applyQuaternion(boxQ);
  surfaceVelocity.set(body.angularVelocity.x,body.angularVelocity.y,body.angularVelocity.z).cross(relativePoint).add(body.velocity);
  handVelocity.copy(to).sub(from).multiplyScalar(1/dt);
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
 function moveColliders(hand,dt,contacts){
  for(const n of hand.nodes){
   n.previous.copy(n.body.position);n.next.copy(n.p).sub(n.previous);
   const distance=n.next.length(),max=8*dt;
   if(distance>max)n.next.multiplyScalar(max/distance);
   n.next.add(n.previous);
   if(!hand.stale&&hand!==owner){const c=responseFor(n.previous,n.next,n.radius,dt);if(c)contacts.push(c)}
   n.body.velocity.set((n.next.x-n.previous.x)/dt,(n.next.y-n.previous.y)/dt,(n.next.z-n.previous.z)/dt);
   n.body.position.set(n.next.x,n.next.y,n.next.z);
  }
 }
 function applyContacts(contacts){
  // Keep the strongest contact in each direction. Neighboring spheres represent
  // one finger surface, not dozens of independent forces.
  const groups=[];
  for(const c of contacts){
   const same=groups.findIndex(g=>g.normal.dot(c.normal)>.75);
   if(same<0)groups.push(c);else if(c.magnitude>groups[same].magnitude)groups[same]=c;
  }
  groups.sort((a,b)=>b.magnitude-a.magnitude);
  for(const c of groups.slice(0,3))applyResponse(c);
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
 function acquire(hand){
  owner=hand;holdLost=0;gripAge=0;lastVelocity.set(0,0,0);anchorLast.copy(hand.center);
  hand.anchor.position.set(hand.center.x,hand.center.y,hand.center.z);hand.anchor.quaternion.set(hand.q.x,hand.q.y,hand.q.z,hand.q.w);
  hand.anchor.velocity.set(0,0,0);
  inverse.copy(hand.q).invert();heldOffset.copy(body.position).sub(hand.center).applyQuaternion(inverse);
  heldRotation.copy(inverse).multiply(q.set(body.quaternion.x,body.quaternion.y,body.quaternion.z,body.quaternion.w));
  // Preserve current object pose relative to the tracked palm: no teleport or snap to a 2D target.
  lock=new C.LockConstraint(hand.anchor,body,{maxForce:65,collideConnected:false});world.addConstraint(lock);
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
    if(scan(owner,.095,expectedCenter,expectedRotation))holdLost=0;else holdLost+=dt;
    if(holdLost>.13&&gripAge>.13)release(false);
   }
  }
  if(!owner){
   let touching=false;
   for(const hand of hands)if(hand.seen&&!hand.stale){
    const grip=scan(hand,.055,body.position,body.quaternion,true);touching ||= hand.contacts.length>0;
    if(!grip){hand.confirm=0;hand.confirmSample=null}
    else if(hand.confirmSample!==hand.sample){hand.confirm++;hand.confirmSample=hand.sample}
    if(grip&&hand.confirm>=2&&cooldown===0){acquire(hand);break}
   }else{hand.confirm=0;hand.confirmSample=null}
   if(!owner)label=touching?'Contato físico':'Cubo livre';
  }
  acc=Math.min(acc+Math.min(dt,.06),step*6);
  while(acc>=step){
   const contacts=[];
   for(const hand of hands)if(hand.seen){
    moveBody(hand.anchor,hand.center,step);hand.anchor.quaternion.set(hand.q.x,hand.q.y,hand.q.z,hand.q.w);hand.anchor.angularVelocity.set(0,0,0);
    moveColliders(hand,step,contacts);
   }
   if(probeTest&&!probeTest.done){
    probeTest.time+=step;const before=probe.position.clone();
    probe.position.x=-1.05+Math.min(1,probeTest.time/.85)*1.75;
    const c=responseFor(before,probe.position,.095,step);if(c){contacts.push(c);probeTest.contacts++}
   }
   applyContacts(contacts);
   world.step(step);acc-=step;
   if(probeTest&&!probeTest.done){probeTest.maxX=Math.max(probeTest.maxX,body.position.x-probeTest.startX);if(probeTest.time>=1.15){probeTest.done=true;probe.visible=false}}
  }
  if(!owner&&contactFlash>0)label='Contato físico · '+lastContactCount;
  else if(!owner&&!hands.some(a=>a.seen&&!a.stale))label='Cubo livre · aguardando mãos';
  if(probeTest)label=probeTest.done?(probeTest.contacts&&probeTest.maxX>.055?'Teste OK · cubo deslocado':'Teste falhou · sem deslocamento'):'Testando colisão…';
  const speed=body.velocity.length();if(speed>7)body.velocity.scale(7/speed,body.velocity);
  const spin=body.angularVelocity.length();if(spin>14)body.angularVelocity.scale(14/spin,body.angularVelocity);
  if(!Number.isFinite(body.position.x+body.position.y+body.position.z)||Math.abs(body.position.x)>halfW+.65||Math.abs(body.position.z)>halfD+.65||body.position.y<floorY-1||body.position.y>5)reset();
  box.position.copy(body.position);box.quaternion.copy(body.quaternion);
  const surface=Math.abs(body.position.x)<pedHalf&&Math.abs(body.position.z)<pedHalf&&body.position.y>top?top:floorY;
  shadow.position.set(body.position.x,surface+.008,body.position.z);marker.position.set(body.position.x,surface+.013,body.position.z);
  shadow.material.opacity=cap(.25-(body.position.y-surface)*.08,.04,.24);
  box.material.color.setHex(owner?0xffd09b:contactFlash>0?0x9effca:0xffb35e);
  if(debugEnabled){let i=0;for(const hand of hands)if(hand.seen&&!hand.stale)for(const n of hand.nodes){debugMat.compose(local.set(n.body.position.x,n.body.position.y,n.body.position.z),debugQ,debugScale.setScalar(n.radius));debugMesh.setMatrixAt(i++,debugMat)}debugMesh.count=i;debugMesh.instanceMatrix.needsUpdate=true}
  return label;
 }
 // Visual contact constraints use the very same final body transform as physics.
 // Never feed the corrected render pose back into the neural tracker.
 function visualPose(slot){
  const hand=hands[slot];if(!hand?.seen)return null;
  boxQ.set(body.quaternion.x,body.quaternion.y,body.quaternion.z,body.quaternion.w);boxInv.copy(boxQ).invert();
  // Estimate each rendered joint from the actual kinematic sphere motion, including
  // the solver's velocity limit. This prevents the visible mesh outrunning its colliders.
  hand.weight.fill(0);for(const d of hand.delta)d.set(0,0,0);
  for(const n of hand.nodes){
   correction.copy(n.body.position).sub(n.p);
   const a=1-n.t,b=n.t;
   hand.delta[n.a].addScaledVector(correction,a);hand.weight[n.a]+=a;
   hand.delta[n.b].addScaledVector(correction,b);hand.weight[n.b]+=b;
  }
  for(let i=0;i<21;i++){
   const p=hand.visual[i].copy(hand.points[i]),r=jointRadius(i,hand.width);
   if(hand.weight[i]>0)p.addScaledVector(hand.delta[i],1/hand.weight[i]);
   local.copy(p).sub(body.position).applyQuaternion(boxInv);
   const delta=sphereBoxCorrection([local.x,local.y,local.z],[h,h,h],r);
   correction.set(...delta).applyQuaternion(boxQ);p.add(correction);mapJoint(p,r);
  }
  // Correct intervening phalanx samples, not just joints, so a long segment cannot
  // visibly cut through the cube between two outside landmarks.
  for(let pass=0;pass<2;pass++)for(const n of hand.nodes){
   local.copy(hand.visual[n.a]).lerp(hand.visual[n.b],n.t).sub(body.position).applyQuaternion(boxInv);
   const delta=sphereBoxCorrection([local.x,local.y,local.z],[h,h,h],n.radius);
   if(delta[0]===0&&delta[1]===0&&delta[2]===0)continue;
   correction.set(...delta).applyQuaternion(boxQ).multiplyScalar(.65);
   hand.visual[n.a].addScaledVector(correction,1-n.t);hand.visual[n.b].addScaledVector(correction,n.t);
  }
  for(let i=0;i<21;i++)mapJoint(hand.visual[i],jointRadius(i,hand.width));
  return hand.visual;
 }
 reset();return {show,reset,update,visualPose,setDebug,startCollisionTest,testing:()=>!!probeTest&&!probeTest.done};
}
