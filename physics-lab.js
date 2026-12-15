// Rigid-body laboratory. Hand collider poses are driven by the rendered joint positions,
// not by a screen cursor, gesture label, or the old pinch interaction.
import { LAB } from './physical-pose.js?v=3';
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
export function createPhysicalLab(T,C,scene){
 const h=.32,floorY=LAB.floorY,mapSize=8,step=1/90,handMask=2,objectMask=1,groundMask=4;
 const world=new C.World({gravity:new C.Vec3(0,-9.2,0),allowSleep:false});
 world.broadphase=new C.SAPBroadphase(world);
 world.solver.iterations=12;world.solver.tolerance=.001;
 world.defaultContactMaterial.friction=.78;world.defaultContactMaterial.restitution=.12;
 const root=new T.Group();root.visible=false;scene.add(root);
 const box=new T.Mesh(new T.BoxGeometry(h*2,h*2,h*2),new T.MeshStandardMaterial({color:0xffb35e,roughness:.36,metalness:.12}));
 box.add(new T.LineSegments(new T.EdgesGeometry(box.geometry),new T.LineBasicMaterial({color:0xffe4bb,transparent:true,opacity:.88})));
 root.add(box);
 const floor=new T.Mesh(new T.BoxGeometry(mapSize,.055,mapSize),new T.MeshStandardMaterial({color:0x243247,roughness:.95}));
 floor.position.set(0,floorY-.028,0);root.add(floor);
 const grid=new T.GridHelper(mapSize,16,0x7f9bbc,0x46596f);grid.position.y=floorY+.006;grid.material.transparent=true;grid.material.opacity=.42;grid.material.depthWrite=false;root.add(grid);
 const marker=new T.Mesh(new T.RingGeometry(.17,.24,32),new T.MeshBasicMaterial({color:0xf8bb78,transparent:true,opacity:.65,side:T.DoubleSide,depthWrite:false}));
 marker.rotation.x=-Math.PI/2;root.add(marker);
 const shadow=new T.Mesh(new T.CircleGeometry(.42,32),new T.MeshBasicMaterial({color:0x000000,transparent:true,opacity:.24,depthWrite:false}));shadow.rotation.x=-Math.PI/2;root.add(shadow);
 const body=new C.Body({mass:.48,shape:new C.Box(new C.Vec3(h,h,h)),linearDamping:.14,angularDamping:.22,collisionFilterGroup:objectMask,collisionFilterMask:handMask|groundMask});
 world.addBody(body);
 const ground=new C.Body({mass:0,shape:new C.Box(new C.Vec3(mapSize/2,.0275,mapSize/2)),collisionFilterGroup:groundMask,collisionFilterMask:objectMask});
 ground.position.set(0,floorY-.0275,0);world.addBody(ground);
 const v=()=>new T.Vector3(),center=v(),x=v(),y=v(),z=v(),local=v(),inverse=new T.Quaternion(),mat=new T.Matrix4(),q=new T.Quaternion(),heldOffset=v(),heldRotation=new T.Quaternion(),expectedCenter=v(),expectedRotation=new T.Quaternion(),motion=v();
 const samples=[];
 // Two spheres per phalanx approximate a capsule chain. Palm has five contact zones.
 for(let d=0;d<5;d++)for(let k=0;k<3;k++)for(const t of [.28,.78])samples.push({a:digits[d]+k,b:digits[d]+k+1,t,group:d,r:(d===0?.112:d===4?.077:.095)*(1-k*.14)});
 for(const i of [5,9,13,17])samples.push({a:0,b:i,t:.67,group:5,r:.145});
 samples.push({a:0,b:9,t:.34,group:5,r:.16});
 const hands=[0,1].map(slot=>{
  const anchor=new C.Body({mass:0,type:C.Body.KINEMATIC,collisionFilterGroup:handMask,collisionFilterMask:0});world.addBody(anchor);
  const nodes=samples.map(s=>{
   const shape=new C.Sphere(.08),b=new C.Body({mass:0,type:C.Body.KINEMATIC,shape,collisionFilterGroup:handMask,collisionFilterMask:0});
   b.position.set(0,-20,0);world.addBody(b);
   return {...s,shape,b,p:v(),radius:.08};
  });
  const projected=new T.Mesh(new T.RingGeometry(.115,.15,24),new T.MeshBasicMaterial({color:slot?0xff9459:0x80acff,transparent:true,opacity:.72,side:T.DoubleSide,depthWrite:false}));
  projected.rotation.x=-Math.PI/2;projected.visible=false;root.add(projected);
  return {slot,id:null,seen:false,wasSeen:false,nodes,anchor,center:v(),q:new T.Quaternion(),width:0,contacts:[],projected,stale:false,sample:null,confirm:0,confirmSample:null};
 });
 let lock=null,owner=null,holdLost=0,gripAge=0,cooldown=0,acc=0,label='Cubo livre',lastVelocity=v(),anchorLast=v(),active=false;
 function disableHand(hand){
  if(!hand.wasSeen&&!hand.seen)return;
  hand.seen=false;hand.wasSeen=false;hand.id=null;hand.contacts=[];hand.stale=false;hand.sample=null;hand.confirm=0;hand.confirmSample=null;hand.projected.visible=false;
  for(const n of hand.nodes){n.b.collisionFilterMask=0;n.b.velocity.set(0,0,0);n.b.position.set(0,-20,0);n.b.aabbNeedsUpdate=true}
  hand.anchor.velocity.set(0,0,0);
 }
 function release(lost=false){
  if(lock)world.removeConstraint(lock);
  lock=null;
  if(owner){for(const n of owner.nodes)n.b.collisionFilterMask=owner.seen&&!owner.stale?objectMask:0;owner.confirm=0;owner.confirmSample=null}
  owner=null;holdLost=gripAge=0;cooldown=.18;
  if(lost){body.velocity.set(0,0,0);body.angularVelocity.set(0,0,0)}
  else {const speed=lastVelocity.length();if(speed>5)lastVelocity.setLength(5);body.velocity.set(lastVelocity.x,lastVelocity.y,lastVelocity.z)}
  label='Cubo livre';
 }
 function reset(){
  if(owner)release(true);
  for(const hand of hands)disableHand(hand);
  body.position.set(0,floorY+h+.018,0);body.quaternion.set(0,0,0,1);
  body.velocity.set(0,0,0);body.angularVelocity.set(0,0,0);body.force.set(0,0,0);body.torque.set(0,0,0);body.aabbNeedsUpdate=true;body.wakeUp();
  box.position.copy(body.position);box.quaternion.copy(body.quaternion);shadow.position.set(0,floorY+.008,0);marker.position.set(0,floorY+.013,0);acc=cooldown=holdLost=gripAge=0;label='Cubo livre';lastVelocity.set(0,0,0);
 }
 function show(value){root.visible=value;if(active!==value){active=value;reset()}}
 function poseHand(hand,input){
  if(!input||input.points.length!==21){disableHand(hand);return}
  const p=input.points;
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
   const radius=cap(n.r*width,.028,.15);
   if(Math.abs(radius-n.radius)>.008){n.radius=radius;n.shape.radius=radius;n.shape.updateBoundingSphereRadius();n.b.updateBoundingRadius();n.b.aabbNeedsUpdate=true}
   if(fresh){n.b.position.set(n.p.x,n.p.y,n.p.z);n.b.velocity.set(0,0,0);n.b.aabbNeedsUpdate=true}
   n.b.collisionFilterMask=hand===owner||hand.stale?0:objectMask;
  }
  if(fresh){hand.anchor.position.set(center.x,center.y,center.z);hand.anchor.quaternion.set(q.x,q.y,q.z,q.w)}
 }
 function moveBody(b,p,dt){
  const dx=p.x-b.position.x,dy=p.y-b.position.y,dz=p.z-b.position.z;
  const dist=Math.hypot(dx,dy,dz);
  // Pose reacquisition must not launch a rigid body across the scene.
  if(dist>1.25){b.position.set(p.x,p.y,p.z);b.velocity.set(0,0,0);b.aabbNeedsUpdate=true;return}
  const factor=Math.min(1/dt,7/Math.max(.0001,dist));
  b.velocity.set(dx*factor,dy*factor,dz*factor);b.aabbNeedsUpdate=true;
 }
 function scan(hand,tolerance,position=body.position,rotation=body.quaternion){
  inverse.set(rotation.x,rotation.y,rotation.z,rotation.w).invert();
  const contacts=[];
  for(const n of hand.nodes){
   local.copy(n.p).sub(position).applyQuaternion(inverse);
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
  for(const n of hand.nodes)n.b.collisionFilterMask=0;
  body.wakeUp();label=hand.slot===0?'Segurando · esquerda':'Segurando · direita';
 }
 function update(dt,inputs){
  if(!active)return label;
  for(const hand of hands)poseHand(hand,inputs.find(a=>a.slot===hand.slot));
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
    const grip=scan(hand,.055);touching ||= hand.contacts.length>0;
    if(!grip){hand.confirm=0;hand.confirmSample=null}
    else if(hand.confirmSample!==hand.sample){hand.confirm++;hand.confirmSample=hand.sample}
    if(grip&&hand.confirm>=2&&cooldown===0){acquire(hand);break}
   }else{hand.confirm=0;hand.confirmSample=null}
   if(!owner)label=touching?'Contato físico':'Cubo livre';
  }
  acc=Math.min(acc+Math.min(dt,.06),step*6);
  while(acc>=step){
   for(const hand of hands)if(hand.seen){
    moveBody(hand.anchor,hand.center,step);hand.anchor.quaternion.set(hand.q.x,hand.q.y,hand.q.z,hand.q.w);hand.anchor.angularVelocity.set(0,0,0);
    for(const n of hand.nodes)moveBody(n.b,n.p,step);
   }
   world.step(step);acc-=step;
  }
  const speed=body.velocity.length();if(speed>7)body.velocity.scale(7/speed,body.velocity);
  const spin=body.angularVelocity.length();if(spin>14)body.angularVelocity.scale(14/spin,body.angularVelocity);
  if(!Number.isFinite(body.position.x+body.position.y+body.position.z)||Math.abs(body.position.x)>mapSize/2+.65||Math.abs(body.position.z)>mapSize/2+.65||body.position.y<-3||body.position.y>6)reset();
  box.position.copy(body.position);box.quaternion.copy(body.quaternion);
  shadow.position.set(body.position.x,floorY+.008,body.position.z);marker.position.set(body.position.x,floorY+.013,body.position.z);
  shadow.material.opacity=cap(.25-(body.position.y-floorY)*.06,.04,.24);
  box.material.color.setHex(owner?0xffd09b:0xffb35e);
  return label;
 }
 reset();return {show,reset,update};
}
