export default async (page) => {
  const r = await page.evaluate(`(async () => {
    const url = 'wss://kaytom-tomkay-relay.onrender.com';
    const ws = new WebSocket(url);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const req = (o) => new Promise((res) => {
      const id = Math.floor(Math.random() * 1e6);
      const h = (e) => { const d = JSON.parse(e.data); if (d.r === id) { ws.removeEventListener('message', h); res(d); } };
      ws.addEventListener('message', h);
      ws.send(JSON.stringify({ ...o, r: id }));
    });
    const healthBefore = await (await fetch('https://kaytom-tomkay-relay.onrender.com/health')).json();
    const lookupPhoneId = await req({ t: 'lookup', id: '+4917682235965' });
    const lookupManyPhones = await req({ t: 'lookupMany', phones: ['+4917682235965', '4917682235965', '0 176 82235965'] });
    const lookupKnownId = await req({ t: 'lookup', id: '5141c8ba84c2c80afb71495f' });
    ws.close();
    return JSON.stringify({ healthBefore: healthBefore.version, lookupPhoneId, lookupManyPhones, lookupKnownId });
  })()`)
  console.log(r)
}
