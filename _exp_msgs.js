export default async (page) => {
  const r = await page.evaluate(`(() => {
    const db = JSON.parse(localStorage.getItem('kaytom_local_db_v1') || '{}');
    const msgs = (db.tables && db.tables.messages) || [];
    const recent = msgs.slice(-8).map((m) => ({
      id: m.id,
      kind: m.kind,
      from: m.sender_id,
      body: String(m.body || '').slice(0, 60),
      attUrl: m.attachment ? String(m.attachment.url || '').slice(0, 70) : null,
      attName: m.attachment ? m.attachment.name : null,
      attSize: m.attachment ? m.attachment.size : null,
      created: m.created_at,
    }));
    return JSON.stringify(recent);
  })()`)
  console.log(r)
}
