/* Local, fail-closed facial compositing. Raw frames are never returned. */
const ROOT='https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21';
let detector=null,canvas=null,ctx=null,input=null,inputCtx=null,tiny=null,tinyCtx=null,previous=[];
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
function validFace(d,w,h){
 const b=d.boundingBox;if(!b)return null;
 const x=b.originX??b.x,y=b.originY??b.y,bw=b.width,bh=b.height;
 if(![x,y,bw,bh].every(Number.isFinite)||bw<12||bh<12||bw/bh<.48||bw/bh>1.65)return null;
 const score=d.categories?.[0]?.score;if(Number.isFinite(score)&&score<.60)return null;
 const k=d.keypoints;
 // BlazeFace: eyes, nose, mouth, ears. Reject implausible arrangements rather than censoring hands.
 if(k?.length<4||!k)return null;
 {
  const [e1,e2,n,m]=k.map(p=>({x:p.x*w,y:p.y*h}));
  if(![e1,e2,n,m].every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)))return null;
  const ex=(e1.x+e2.x)/2,ey=(e1.y+e2.y)/2;
  const dx=e2.x-e1.x,dy=e2.y-e1.y,eye=Math.hypot(dx,dy);
  if(eye<bw*.15||eye>bw*.85)return null;
  const downX=-dy/eye,downY=dx/eye;
  const mouth=(m.x-ex)*downX+(m.y-ey)*downY,nose=(n.x-ex)*downX+(n.y-ey)*downY;
  if(Math.abs(mouth)<bh*.12||Math.abs(mouth)>bh*.85||nose*mouth<0||Math.abs(nose)>Math.abs(mouth)*1.2)return null;
  if([e1,e2,n,m].some(p=>p.x<x-bw*.13||p.x>x+bw*1.13||p.y<y-bh*.13||p.y>y+bh*1.13))return null;
 }
 const left=clamp(x/w,0,1),top=clamp(y/h,0,1),right=clamp((x+bw)/w,0,1),bottom=clamp((y+bh)/h,0,1);
 if(right-left<.025||bottom-top<.025)return null;
 return {x:left,y:top,w:right-left,h:bottom-top};
}
function near(a,b){return Math.hypot(a.x+a.w/2-b.x-b.w/2,a.y+a.h/2-b.y-b.h/2)<Math.max(.035,Math.min(a.w,b.w)*.55)&&a.w/b.w>.55&&a.w/b.w<1.8&&a.h/b.h>.55&&a.h/b.h<1.8}
function blurFace(frame,b,w,h){
 // Strong local low-pass: downsample the face region, then reconstruct with interpolation.
 // No raw face pixels are copied back into this region, even without Canvas filter support.
 const x=Math.max(0,Math.floor((b.x-b.w*.035)*w)),y=Math.max(0,Math.floor((b.y-b.h*.055)*h));
 const right=Math.min(w,Math.ceil((b.x+b.w*1.035)*w)),bottom=Math.min(h,Math.ceil((b.y+b.h*1.035)*h));
 const rw=right-x,rh=bottom-y;if(rw<1||rh<1)throw Error('Invalid face region');
 const tw=5,th=clamp(Math.round(5*rh/rw),3,7);
 if(tiny.width!==tw||tiny.height!==th){tiny.width=tw;tiny.height=th}
 tinyCtx.imageSmoothingEnabled=true;tinyCtx.imageSmoothingQuality='high';
 tinyCtx.drawImage(frame,x,y,rw,rh,0,0,tw,th);
 ctx.save();ctx.beginPath();ctx.rect(x,y,rw,rh);ctx.clip();
 ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
 // Extend the blurred patch at its edges so a filter never reveals original pixels.
 ctx.fillStyle='#151922';ctx.fillRect(x,y,rw,rh);
 ctx.drawImage(tiny,x,y,rw,rh);
 if('filter' in ctx){ctx.filter='blur('+Math.max(4,Math.round(Math.min(rw,rh)*.12))+'px)';ctx.drawImage(tiny,x-rw*.3,y-rh*.3,rw*1.6,rh*1.6)}
 ctx.restore();
}
self.onmessage=async({data:m})=>{
 if(m.type==='init'){
  try{
   canvas=new OffscreenCanvas(1,1);ctx=canvas.getContext('2d',{alpha:false});
   input=new OffscreenCanvas(1,1);inputCtx=input.getContext('2d',{alpha:false});
   tiny=new OffscreenCanvas(5,5);tinyCtx=tiny.getContext('2d',{alpha:false});
   if(!ctx||!inputCtx||!tinyCtx)throw Error('Canvas unavailable');
   // Prefer BlazeFace's confidence and six facial keypoints over opaque native boxes.
   const {FaceDetector,FilesetResolver}=await import(ROOT+'/vision_bundle.mjs');
   const files=await FilesetResolver.forVisionTasks(ROOT+'/wasm');
   detector=await FaceDetector.createFromOptions(files,{baseOptions:{modelAssetPath:'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',delegate:'CPU'},runningMode:'IMAGE',minDetectionConfidence:.60,minSuppressionThreshold:.35});
   self.postMessage({type:'ready'});
  }catch(e){self.postMessage({type:'error',message:String(e)})}
 }else if(m.type==='frame'){
  const frame=m.frame;let small;
  try{
   if(!detector)throw Error('Face detector unavailable');
   const w=frame.width,h=frame.height,iw=Math.min(w,256),ih=Math.max(1,Math.round(h*iw/w));
   if(input.width!==iw||input.height!==ih){input.width=iw;input.height=ih}
   inputCtx.drawImage(frame,0,0,iw,ih);small=input.transferToImageBitmap();
   const result=detector.detect(small).detections||[];
   const boxes=result.map(d=>validFace(d,iw,ih));
   // Do not publish any image when the facial result is uncertain.
   const confirmed=boxes.length>0&&boxes.every(b=>b&&previous.some(p=>near(p,b)))&&previous.every(p=>boxes.some(b=>b&&near(p,b)));
   previous=boxes.every(Boolean)?boxes:[];
   if(!confirmed){self.postMessage({type:'empty',timestamp:m.timestamp});return}
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
   ctx.drawImage(frame,0,0,w,h);
   for(const b of boxes)blurFace(frame,b,w,h);
   const safe=canvas.transferToImageBitmap();
   self.postMessage({type:'masked',frame:safe,count:boxes.length,timestamp:m.timestamp},[safe]);
  }catch(e){previous=[];self.postMessage({type:'error',message:String(e)})}
  finally{small?.close();frame.close()}
 }
};
