const wsUrl=process.argv[2];
const ws=new WebSocket(wsUrl);
let id=0; const send=(m,p={})=>new Promise((res,rej)=>{const msg={id:++id,method:m,params:p}; const h=(e)=>{const d=JSON.parse(e.data); if(d.id===msg.id){ws.removeEventListener('message',h); d.error?rej(d.error):res(d.result);}}; ws.addEventListener('message',h); ws.send(JSON.stringify(msg));});
ws.addEventListener('open', async()=>{ try{ await send('Runtime.enable');
 const r=await send('Runtime.evaluate',{expression:`(()=>{const out={}; for(const k of Object.keys(localStorage)){ if(/kaytom|tomkay|user|phone|profile|auth|session/i.test(k)) out[k]=(localStorage.getItem(k)||'').slice(0,400);} out.__url=location.href; out.__title=document.title; out.__text=(document.body?.innerText||'').slice(0,500); return JSON.stringify(out); })()`,returnByValue:true});
 console.log(r.result.value); process.exit(0);}catch(e){console.error(String(e)); process.exit(1)}});
setTimeout(()=>{console.error('timeout'); process.exit(1)},15000);
