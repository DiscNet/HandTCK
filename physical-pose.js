// Camera-independent interaction coordinates. Only webcam measurements enter this mapping.
export const LAB = Object.freeze({width:5.8,height:3.65,centerY:.18,floorY:-1.10,depth:2.6,palmSize:.60,mapWidth:4.55,mapDepth:3.85,cubeHalf:.18,pedestalTop:-.36,pedestalHalf:.53});
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const anchors=[0,5,9,13,17];
const valid=a=>a?.length===21&&a.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z));
function mean(points){return anchors.reduce((sum,i)=>sum.map((v,k)=>v+points[i][k]/anchors.length),[0,0,0])}
function dist(a,b){return Math.hypot(...a.map((v,i)=>v-b[i]))}
// Estimate the apparent scale using the projected metric palm, not raw palm width alone.
 // Rotation changes projected width; using corresponding 3D landmark X/Y distances
 // reduces false depth motion when a hand turns edge-on.
export function depthSignal(hand,aspect){
 const a=hand.landmarks,m=hand.worldLandmarks;
 if(!valid(a)||!valid(m)||!(aspect>0))return hand.palm;
 const size=(dist([m[0].x,m[0].y,m[0].z],[m[9].x,m[9].y,m[9].z])+dist([m[5].x,m[5].y,m[5].z],[m[17].x,m[17].y,m[17].z]))*.5;
 if(!(size>.012&&size<.25))return hand.palm;
 const ratios=[];
 for(const [i,j] of [[0,5],[0,9],[0,13],[0,17],[5,17],[5,13],[9,17]]){
  const projected=Math.hypot(m[i].x-m[j].x,m[i].y-m[j].y);
  const image=Math.hypot((a[i].x-a[j].x)*aspect,a[i].y-a[j].y);
  if(projected>size*.24&&image>.012)ratios.push(image*size/projected);
 }
 if(ratios.length<3)return hand.palm;
 ratios.sort((a,b)=>a-b);const median=ratios[ratios.length>>1];
 return clamp(median,hand.palm*.65,hand.palm*1.65);
}
// Map the camera image across the whole visible workspace at the default zoom.
// The dimensions are derived from the viewport aspect, never from the zoom level.
export function labWorkspace(viewAspect=1.6){
 const a=Number.isFinite(viewAspect)?Math.max(.25,viewAspect):1.6;
 const height=Math.max(LAB.height,4.22/a);
 return {width:height*a,height};
}
export function physicalPose(hand,reference,aspect,workspace=LAB){
 if(!hand||!valid(hand.landmarks)||![hand.palm,hand.centerU,hand.centerV,reference,aspect].every(Number.isFinite)||hand.palm<=0||aspect<=0)return null;
 const a=hand.landmarks,metric=valid(hand.worldLandmarks);
 // MediaPipe world landmarks are hand-relative estimated 3D coordinates, in meters.
 // Preserve camera X; convert down/away camera axes to up/toward-viewer world axes.
 const image=a.map(p=>[p.x*aspect,-p.y,-p.z*aspect*.72]);
 let source=metric?hand.worldLandmarks.map(p=>[p.x,-p.y,-p.z]):image;
 const span=p=>(dist(p[0],p[9])+dist(p[5],p[17]))*.5;
 let size=span(source);
 // Reject collapsed or implausible metric predictions; use normalized landmarks instead.
 if(metric&&(!(size>.012&&size<.25)||dist(source[5],source[17])<size*.18||dist(source[0],source[9])<size*.18)){source=image;size=span(source)}
 if(size<1e-5||!Number.isFinite(size))return null;
 const middle=mean(source);
 // The metric model supplies depth, while image landmarks directly constrain
 // the projected fingers. Fit their shared scale from the palm before refining.
 if(source!==image){
  const imageMiddle=mean(image);
  let dot=0,energy=0,imageEnergy=0;
  for(const i of anchors)for(let k=0;k<2;k++){
   const a=source[i][k]-middle[k],b=image[i][k]-imageMiddle[k];
   dot+=a*b;energy+=a*a;imageEnergy+=b*b;
  }
  const gain=dot/Math.max(1e-9,energy),agreement=dot/Math.sqrt(Math.max(1e-12,energy*imageEnergy));
  if(gain>.05&&gain<100&&agreement>.88){
   const refined=source.map(p=>p.slice());
   for(const base of [1,5,9,13,17])for(let i=base+1;i<=base+3;i++){
    const observed=image[i].map((v,k)=>(v-image[i-1][k])/gain);
    const bone=source[i].map((v,k)=>v-source[i-1][k]);
    const correction=[observed[0]-bone[0],observed[1]-bone[1],0];
    const limit=Math.hypot(...bone)*.35,len=Math.hypot(...correction);
    const weight=(.35+.1*(i-base-1))*Math.min(1,limit/Math.max(1e-9,len));
    refined[i]=refined[i-1].map((v,k)=>v+bone[k]+weight*correction[k]);
   }
   source=refined;
  }
 }
 const measured=Number.isFinite(hand.depthScale)&&hand.depthScale>0?hand.depthScale:depthSignal(hand,aspect);
 const apparent=Number.isFinite(measured)&&measured>0?measured:hand.palm;
 // Use the same uniform image-to-world scale on every axis. The 3D landmarks
 // supply the relative proportions; apparent palm size supplies the free scale.
 // Do not normalize each hand to a fixed world-space palm size.
 const unit=Math.min(workspace.height,workspace.width/aspect);
 const scale=apparent*unit/size;
 const depth=clamp(Math.log(apparent/Math.max(.025,reference))*3.2,-LAB.depth,LAB.depth);
 // Fixed interaction rectangle in world units, independent of the render camera and its aspect ratio.
 const u=hand.centerU,v=hand.centerV;
 const root=[(u-.5)*workspace.width,LAB.centerY+(.5-v)*workspace.height,depth];
 const points=source.map(p=>p.map((n,k)=>root[k]+(n-middle[k])*scale));
 // No floor, pedestal, or wall clamp on tracked hands. Only the dynamic objects
 // are confined to the arena. Preserve every measured joint and free translation.
 return points;
}
