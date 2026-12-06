import fs from 'fs';
const wsUrl=process.argv[2];
const out=process.argv[3];
const ws=new WebSocket(wsUrl);
let id=0; const send=(m,p={})=>new Promise((res,rej)=>{const msg={id:++id,method:m,params:p}; const h=(e)=>{const d=JSON.parse(e.data); if(d.id===msg.id){ws.removeEventListener('message',h); d.error?rej(d.error):res(d.result);}}; ws.addEventListener('message',h); ws.send(JSON.stringify(msg));});
const events=[];
ws.addEventListener('message',(e)=>{ try{ const d=JSON.parse(e.data); if(d.method==='Network.webSocketFrameReceived'||d.method==='Network.webSocketFrameSent'){ events.push({ts:Date.now(), m:d.method, url:d.params?.response?.url||'', payload:d.params?.response?.payloadData||''}); } if(d.method==='Runtime.consoleAPICalled'){ events.push({ts:Date.now(), m:'console', type:d.params.type, args:(d.params.args||[]).map(a=>a.value||a.description||'').join(' ')}); } }catch{} });
ws.addEventListener('open', async()=>{ 
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.enable');
  // also capture kaytom tomkay diagnostic custom events via Runtime
  await send('Runtime.evaluate',{expression:`(()=>{
    window.__cdpDiag=window.__cdpDiag||[];
    window.addEventListener('kaytom:tomkay-diagnostic', (e)=>{ try{ window.__cdpDiag.push({ts:Date.now(), d:e.detail}); }catch{} });
    window.addEventListener('kaytom:message-sent', (e)=>{ try{ window.__cdpDiag.push({ts:Date.now(), d:{kind:'message-sent', ...e.detail}}); }catch{} });
    window.addEventListener('kaytom:message-delivered', (e)=>{ try{ window.__cdpDiag.push({ts:Date.now(), d:{kind:'message-delivered', ...e.detail}}); }catch{} });
    return 'ok';
  })()`,returnByValue:true});
  fs.writeFileSync(out, JSON.stringify({started:Date.now(), events:[]}));
  setInterval(()=>{
    fs.writeFileSync(out, JSON.stringify({started:Date.now(), events: events.slice(-500)}));
  }, 1000);
  console.log('listening');
});
setTimeout(()=>{ console.log('timeout'); process.exit(0); }, 600000);
