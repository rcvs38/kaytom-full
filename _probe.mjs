import WebSocket from "ws";
const url="wss://kaytom-tomkay-relay.onrender.com";
const ws=new WebSocket(url);
const wait=(t)=>new Promise(r=>setTimeout(r,t));
const msgs=[];
ws.on('message',d=>{ try{ msgs.push(JSON.parse(d.toString())); }catch{} });
ws.on('open', async()=>{
  // just ask lookup without auth? server may require auth; but easier: send lookup
  ws.send(JSON.stringify({t:'lookupMany', phones:['+4917682235965','+491709998877','4917682235965','491709998877'], r:1}));
  await wait(2000);
  console.log(JSON.stringify(msgs));
  ws.close();
});
setTimeout(()=>{ console.log(JSON.stringify(msgs)); process.exit(0); },4000);
