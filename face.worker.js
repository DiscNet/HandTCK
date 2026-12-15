/* Local face anonymization. Only composited images leave this worker. */
const ROOT='https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21';
let detector=null,native=false,canvas=null,ctx=null;
self.onmessage=async({data:m})=>{
 if(m.type==='init'){
  try{
   if(typeof OffscreenCanvas==='undefined')throw Error('OffscreenCanvas unavailable');
   canvas=new OffscreenCanvas(1,1);ctx=canvas.getContext('2d',{alpha:false});
   if(!ctx)throw Error('Canvas unavailable');
   if(typeof self.FaceDetector==='function'){
    try{detector=new self.FaceDetector({fastMode:true,maxDetectedFaces:8});native=true}catch{}
   }
   if(!detector){const {FaceDetector,FilesetResolver}=await import(ROOT+'/vision_bundle.mjs');
    const files=await FilesetResolver.forVisionTasks(ROOT+'/wasm');
    detector=await FaceDetector.createFromOptions(files,{baseOptions:{modelAssetPath:'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',delegate:'CPU'},runningMode:'IMAGE',minDetectionConfidence:.35,minSuppressionThreshold:.3});
   }
   self.postMessage({type:'ready'});
  }catch(e){self.postMessage({type:'error',message:String(e)})}
 }else if(m.type==='frame'){
  const frame=m.frame;
  try{
   if(!detector)throw Error('Face detector unavailable');
   const result=native?await detector.detect(frame):detector.detect(frame).detections;
   const w=frame.width,h=frame.height;
   const boxes=(result||[]).map(d=>{const b=d.boundingBox;return b&&{x:b.originX??b.x,y:b.originY??b.y,w:b.width,h:b.height}}).filter(b=>b&&[b.x,b.y,b.w,b.h].every(Number.isFinite)&&b.w>0&&b.h>0);
   // Never display an unprocessed frame or a frame without a valid face detection.
   if(!boxes.length||boxes.length!==(result||[]).length){self.postMessage({type:'empty',timestamp:m.timestamp});return}
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}ctx.drawImage(frame,0,0,w,h);
   // Cover generously beyond the face box, including hairline, jaw and ears.
   for(const b of boxes){
    const compact=m.compact===true;
    const side=compact?.13:.55,top=compact?.19:.65,lower=compact?.13:.45;
    const x=Math.max(0,Math.floor(b.x-b.w*side)),y=Math.max(0,Math.floor(b.y-b.h*top));
    const right=Math.min(w,Math.ceil(b.x+b.w*(1+side))),bottom=Math.min(h,Math.ceil(b.y+b.h*(1+lower)));
    if(right<=x||bottom<=y){self.postMessage({type:'empty',timestamp:m.timestamp});return}
    ctx.fillStyle='#11151d';ctx.fillRect(x,y,right-x,bottom-y);
    if(!compact){ctx.strokeStyle='#91b3f8';ctx.lineWidth=1;ctx.strokeRect(x+.5,y+.5,Math.max(0,right-x-1),Math.max(0,bottom-y-1));}
   }
   const safe=canvas.transferToImageBitmap();self.postMessage({type:'masked',frame:safe,count:boxes.length,timestamp:m.timestamp},[safe]);
  }catch(e){self.postMessage({type:'error',message:String(e)})}
  finally{frame.close()}
 }
};
