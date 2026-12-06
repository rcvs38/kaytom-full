(async()=>{
  // PC side: ensure tomkay online and resolve phone
  const own = localStorage.getItem('kaytom_own_phone_v1')||'';
  const db = JSON.parse(localStorage.getItem('kaytom_local_db_v1')||'{}');
  const me = (db.tables?.profiles||[]).find(p=>p.phone===own) || (db.tables?.profiles||[])[0] || null;
  const diag=[];
  const on=(e)=>diag.push(e.detail);
  window.addEventListener('kaytom:tomkay-diagnostic', on);
  await new Promise(r=>setTimeout(r,1000));
  return JSON.stringify({own, meId:me?.id, mePhone:me?.phone, body:(document.body.innerText||'').slice(0,250), diag:diag.slice(-10)});
})()
