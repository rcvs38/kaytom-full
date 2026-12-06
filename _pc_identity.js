// PC kimlik kaydını oku (phone alanı dahil)
export default async (page, args) => {
  const r = await page.evaluate(`(() => {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('kaytom_tomkay_identity')) {
        try {
          const v = JSON.parse(localStorage.getItem(k));
          out.push({ id: v.id, phone: v.phone, hasEd: Boolean(v.edPub) });
        } catch (e) { out.push({ raw: k }); }
      }
    }
    return JSON.stringify({ identities: out, ownPhone: localStorage.getItem('kaytom_own_phone_v1') || '' });
  })()`, { timeout: 8000 })
  console.log(r)
}
