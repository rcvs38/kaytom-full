export default async (page) => {
  const logs = []
  await page.evaluate(`(() => {
    window.__logs = [];
    ['log','warn','error'].forEach((lv) => {
      const orig = console[lv].bind(console);
      console[lv] = (...a) => { window.__logs.push(lv + ': ' + a.map((x)=>typeof x==='string'?x:String(x)).join(' ').slice(0,220)); orig(...a); };
    });
    return true;
  })()`)
  await page.sleep(3500)
  const out = await page.evaluate(`JSON.stringify(window.__logs.slice(-20))`)
  console.log('CONSOLE=' + out)
}
