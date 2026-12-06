export default async (page, args) => {
  const before = await page.evaluate(`localStorage.getItem('kaytom_security_prefs')`)
  console.log('BEFORE=' + before)
  const set = await page.evaluate(`(() => {
    localStorage.setItem('kaytom_security_prefs', JSON.stringify({ appLock: false, biometric: true, autoLockMinutes: 1, privacyScreen: false, e2ee: true }));
    return localStorage.getItem('kaytom_security_prefs');
  })()`)
  console.log('SET=' + set)
  await page.evaluate(`location.reload()`)
  await page.sleep(5000)
  const after = await page.evaluate(`localStorage.getItem('kaytom_security_prefs')`)
  console.log('AFTER=' + after)
}