export default async (page, args) => {
  const out = args[0] || 'evidence_phone_chat.png'
  await page.shot(out)
  console.log('SHOT=' + out)
}
