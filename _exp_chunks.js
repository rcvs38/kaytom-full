export default async (page) => {
  const r = await page.evaluate(`(async () => {
    const db = await new Promise((res, rej) => {
      const req = indexedDB.open('kaytom-local-media');
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(new Error('open failed'));
    });
    if (!db.objectStoreNames.contains('transfer-chunks')) return JSON.stringify({ store: 'missing' });
    const t = db.transaction('transfer-chunks', 'readonly');
    const keys = await new Promise((res) => {
      const rq = t.objectStore('transfer-chunks').getAllKeys();
      rq.onsuccess = () => res(rq.result);
    });
    return JSON.stringify({ count: keys.length, keys: keys.slice(-6) });
  })()`)
  console.log(r)
}
