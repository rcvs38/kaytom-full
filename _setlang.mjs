export default async (page, args) => {
  const lang = args[0] || 'en'
  const current = await page.evaluate(`localStorage.getItem('kaytom_language')`)
  console.log('BEFORE_LANG=' + current)
  const ok = await page.evaluate(`(async () => {
    try {
      localStorage.setItem('kaytom_language', ${JSON.stringify(lang)});
      // i18n'yi doğrudan değiştir
      const mod = await import('/assets/web-' + 'index.js').catch(()=>null).catch(()=>null);
      return 'stored:' + localStorage.getItem('kaytom_language');
    } catch(e){ return 'err:' + e.message }
  })()`)
  console.log('SET=' + ok)
  // Sayfayı yeniden yüklemeden i18n değiştirmek için React köklü değişken. Sayfayı yenile.
  await page.evaluate(`location.reload()`)
  await page.sleep(4000)
  const after = await page.evaluate(`localStorage.getItem('kaytom_language')`)
  console.log('AFTER_LANG=' + after)
}