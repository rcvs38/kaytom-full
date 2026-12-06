export default async (page) => {
  const r = await page.evaluate(`(async () => {
    const dbName = 'kaytom-local-media';
    const db = await new Promise((res, rej) => {
      const req = indexedDB.open(dbName);
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(new Error('open failed'));
    });
    const out = {};
    const stores = Array.from(db.objectStoreNames);
    out.stores = stores;
    for (const s of stores) {
      const keys = await new Promise((res) => {
        const t = db.transaction(s, 'readonly');
        const rq = t.objectStore(s).getAllKeys();
        rq.onsuccess = () => res(rq.result);
        rq.onerror = () => res([]);
      });
      out[s] = keys.slice(-12);
      if (s === 'transfer-chunks') out[s+'Count'] = keys.length;
      if (s === 'objects' && keys.length) {
        const last = keys[keys.length-1];
        const val = await new Promise((res) => {
          const t = db.transaction(s,'readonly');
          const rq = t.objectStore(s).get(last);
          rq.onsuccess = () => res(rq.result || null);
        });
        out.lastObject = { key: last, type: val ? val.constructor.name : null, size: val && val.size ? val.size : (val ? val.byteLength : null) };
      }
    }
    return JSON.stringify(out);
  })()`)
  console.log(r)
}
