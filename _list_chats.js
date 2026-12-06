// Sohbet listesi + kendi kayıtları
export default async (page, args) => {
  const r = await page.evaluate(`(() => {
    const out = { ownPhone: (localStorage.getItem('kaytom_own_phone_v1')||''), deviceId: (localStorage.getItem('kaytom_device_id_v1') || localStorage.getItem('kaytom_device_id') || '') };
    const chats = [];
    document.querySelectorAll('*').forEach((el) => {
      const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
      if (txt && txt.length < 60 && !el.querySelector('*') && /Sevda|Ramazan|cvs|Bağlandı|Bağlan|çevrimiçi|online/i.test(txt)) {
        const r2 = el.getBoundingClientRect();
        if (r2.width > 50) { chats.push({ txt, x: Math.round(r2.x), y: Math.round(r2.y), w: Math.round(r2.width), h: Math.round(r2.height) }); }
      }
    });
    out.chats = chats.slice(0, 40);
    // tüm görünür metinler kısa
    out.text = (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 800);
    return JSON.stringify(out);
  })()`, { timeout: 8000 })
  console.log(r)
}
