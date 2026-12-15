// Opt-in speech captions. No audio recording or transcript persistence in this app.
export function createCaptions({button,panel,caption,notice,status,canListen,Recognition=globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition}){
 let active=false,recognition=null,retryTimer=0,hideTimer=0,attempts=0,epoch=0,startedAt=0;
 const setStatus=(message)=>{status.textContent=message};
 function clearText(){clearTimeout(hideTimer);caption.textContent='';caption.hidden=true}
 function show(text){
  clearTimeout(hideTimer);caption.textContent=text;caption.hidden=!text;
  if(text)hideTimer=setTimeout(clearText,4200);
 }
 function stop(message='Legendas desativadas.'){
  active=false;epoch++;clearTimeout(retryTimer);clearText();
  const old=recognition;recognition=null;
  if(old){old.onstart=old.onresult=old.onend=old.onerror=null;try{old.abort()}catch{}}
  button.setAttribute('aria-pressed','false');setStatus(message);
 }
 function restart(token,delay){
  if(!active||token!==epoch)return;
  if(++attempts>3){stop('Reconhecimento interrompido. Toque em CC para tentar novamente.');return}
  setStatus('Reconectando reconhecimento de voz…');
  retryTimer=setTimeout(()=>begin(token),delay);
 }
 function begin(token){
  if(!active||token!==epoch)return;
  if(!canListen()){stop();return}
  let r;
  try{r=new Recognition()}catch{stop('Reconhecimento indisponível neste navegador.');return}
  recognition=r;r.lang='pt-BR';r.continuous=true;r.interimResults=true;r.maxAlternatives=1;
  let error='';
  const current=()=>active&&epoch===token&&recognition===r;
  r.onstart=()=>{if(!current())return;startedAt=Date.now();setStatus('Microfone ativo • Português (Brasil)')};
  r.onresult=(e)=>{
   if(!current())return;attempts=0;
   const parts=[];
   // Read the latest utterances, not an ever-growing history. Never append interim text twice.
   for(let i=Math.max(0,e.results.length-3);i<e.results.length;i++){
    const result=e.results[i],text=result?.[0]?.transcript?.trim();
    if(text)parts.push(text);
   }
   const words=parts.join(' ').split(/\s+/).filter(Boolean);
   show(words.slice(-24).join(' '));
  };
  r.onerror=(e)=>{
   if(!current())return;error=e.error||'unknown';
   const messages={'not-allowed':'Permissão do microfone negada.','service-not-allowed':'Serviço de voz não autorizado.','audio-capture':'Microfone indisponível.','language-not-supported':'Português não disponível neste navegador.','network':'Falha de conexão com o serviço de voz.'};
   if(error!=='no-speech'){stop(messages[error]||'Reconhecimento interrompido. Toque em CC para tentar novamente.')}
  };
  r.onend=()=>{
   if(!current())return;recognition=null;
   if(!canListen()){stop();return}
   if(startedAt&&Date.now()-startedAt>8000)attempts=0;
   restart(token,error==='no-speech'?800:350);
  };
  startedAt=0;
  try{r.start()}catch{recognition=null;stop('Não foi possível iniciar o microfone. Tente novamente.')}
 }
 function enable(){
  if(!canListen()){setStatus('Ative o modo câmera primeiro.');return}
  if(!Recognition){setStatus('Legendas indisponíveis neste navegador.');return}
  if(active)return;
  // Explicit approval before any browser speech service receives audio.
  if(!globalThis.confirm('Ativar legendas em português? O navegador pode enviar o áudio ao serviço de reconhecimento de voz. O HandTCK não grava nem salva sua fala.'))return;
  active=true;attempts=0;button.setAttribute('aria-pressed','true');setStatus('Solicitando acesso ao microfone…');begin(++epoch);
 }
 button.addEventListener('click',()=>active?stop():enable());
 function sync(visible){
  button.hidden=!visible;panel.hidden=!visible;notice.hidden=!visible;
  if(!visible&&active)stop();
  if(visible&&!Recognition){button.disabled=true;setStatus('Legendas indisponíveis neste navegador.')}
  else button.disabled=false;
 }
 return {sync,stop};
}
