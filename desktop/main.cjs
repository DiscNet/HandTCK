const {app,BrowserWindow,dialog,session,shell,Menu}=require('electron');
const path=require('node:path');
const {serve}=require('./server.cjs');
let win,server,origin;
const grants=new Set();
const pending=new Map();
const smoke=process.argv.includes('--smoke-test');
function isLocal(url){try{return new URL(url).origin===origin;}catch{return false;}}
function trusted(contents,url){return !!win && !win.isDestroyed() && contents===win.webContents && isLocal(contents.getURL()) && isLocal(url);}
function installPermissions(s){
  s.setPermissionCheckHandler((contents,permission,requestingOrigin,details)=>{
    if(!trusted(contents,requestingOrigin))return false;
    if(permission==='fullscreen')return true;
    if(permission!=='media')return false;
    const type=details?.mediaType;
    return type==='video'||type==='audio'?grants.has(type):grants.has('video')&&grants.has('audio');
  });
  async function ask(type){
    if(grants.has(type))return true;
    if(pending.has(type))return pending.get(type);
    const promise=dialog.showMessageBox(win,{type:'question',title:'Permissão do HandTCK',message:type==='video'?'Permitir acesso à câmera?':'Permitir acesso ao microfone?',detail:'A autorização vale para esta sessão. O acesso pode ser interrompido na interface.',buttons:['Não permitir','Permitir'],defaultId:0,cancelId:0}).then(r=>{if(r.response===1)grants.add(type);return r.response===1;}).finally(()=>pending.delete(type));
    pending.set(type,promise);return promise;
  }
  s.setPermissionRequestHandler((contents,permission,callback,details)=>{
    if(!trusted(contents,details.requestingUrl||contents.getURL())||details.isMainFrame===false){callback(false);return;}
    if(permission==='fullscreen'){callback(true);return;}
    if(permission!=='media'){callback(false);return;}
    const types=details.mediaTypes;
    if(!types?.length||types.some(t=>t!=='video'&&t!=='audio')){callback(false);return;}
    (async()=>{for(const type of types)if(!await ask(type))return false;return true;})().then(callback,()=>callback(false));
  });
}
function openWindow(){
  win=new BrowserWindow({title:'HandTCK — Motion Lab',width:1280,height:820,minWidth:760,minHeight:550,backgroundColor:'#10141d',show:false,autoHideMenuBar:true,webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true,backgroundThrottling:true}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',(e,url)=>{
    if(isLocal(url))return;
    e.preventDefault();
    if(url==='https://github.com/DiscNet/HandTCK')void shell.openExternal(url);
  });
  win.webContents.on('will-redirect',(e,url)=>{if(!isLocal(url))e.preventDefault();});
  win.once('ready-to-show',()=>{if(!smoke)win.show();});
  win.on('closed',()=>{win=null;grants.clear();});
  return win.loadURL(origin+'/');
}
async function boot(){
  const local=await serve(path.join(__dirname,'web'),smoke?0:49382);
  server=local.server;origin=local.origin;
  installPermissions(session.defaultSession);
  Menu.setApplicationMenu(null);
  await openWindow();
  if(smoke){
    const valid=await win.webContents.executeJavaScript("document.title.includes('HandTCK') && !!document.querySelector('#start')");
    if(!valid)throw Error('HandTCK UI not loaded');
    console.log('Desktop smoke test: OK');app.exit(0);
  }
}
if(!app.requestSingleInstanceLock())app.quit();
else {
  app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.focus();}});
  app.whenReady().then(boot).catch(e=>{console.error(e);if(!smoke)dialog.showErrorBox('HandTCK','Não foi possível iniciar o aplicativo. '+e.message);app.exit(1);});
  app.on('window-all-closed',()=>app.quit());
  app.on('before-quit',()=>{server?.close();});
}
