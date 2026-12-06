export default async (page, args) => {
  const r = await page.evaluate(`(() => {
    const pick = (el) => el ? (el.style?.background || el.getAttribute('class') || '') + ' | bg=' + getComputedStyle(el).backgroundColor : 'none';
    const body = document.body;
    const root = document.getElementById('root');
    const nav = document.querySelector('[data-testid="nav-bottom"]') || document.querySelector('nav[aria-label="main"]');
    const keyBtn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent||'').includes('1') && b.getBoundingClientRect().width > 60 && !b.textContent.includes('2'));
    const callBtn = Array.from(document.querySelectorAll('button')).find(b => (b.getAttribute('aria-label')||'').trim() === 'Ara');
    const bodyBg = getComputedStyle(body).backgroundColor;
    const rootBg = root ? getComputedStyle(root).backgroundColor : '';
    const navBg = nav ? getComputedStyle(nav).backgroundColor : '';
    const keyBg = keyBtn ? getComputedStyle(keyBtn).backgroundColor : '';
    const keyText = keyBtn ? getComputedStyle(keyBtn).color : '';
    const rootVars = {};
    for (const v of ['--panel','--surface','--ink','--muted','--line','--bubble','--hoverbg']) {
      rootVars[v] = getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    }
    return JSON.stringify({ bodyBg, rootBg, navBg, keyBg, keyText, callBtn: callBtn ? callBtn.textContent : null, rootVars });
  })()`)
  console.log('THEME=' + r)
}