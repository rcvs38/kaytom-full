/**
 * Android sistem geri tuşu (hardwareBackButton) istifleme yardımcıları.
 *
 * Ekran içi katmanlar (medya önizleme, modal, arama çubuğu...) geri tuşuna
 * tıklayınca kapanmayı istiyorsa çağrı sırasını tutar: en içteki katman
 * `true` dönene kadar dışarıya sızabilir. Her bileşen yalnızca TEK kayıt
 * tutar (`key`); yeniden render'da eski kapalı kapanış güncellenir, böylece
 * bayat katmanlar kuyrukta birikip geri tuşunu yanlış sahiplenemez.
 */

type BackHandler = () => boolean

interface BackEntry {
  key: string | symbol
  handler: BackHandler
}

const stack: BackEntry[] = []

export type BackHandlerKey = string | symbol

/**
 * Geri tuşu dinleyicisi kaydeder (aynı key varsa en yeni kapanışı kullanır).
 * Dönen fonksiyon kaydı kaldırır.
 */
export function registerBackHandler(key: BackHandlerKey, handler: BackHandler): () => void {
  const existing = stack.find((entry) => entry.key === key)
  if (existing) {
    existing.handler = handler
  } else {
    stack.push({ key, handler })
  }
  return () => {
    const index = stack.findIndex((entry) => entry.key === key)
    if (index >= 0) stack.splice(index, 1)
  }
}

/** En içteki sahiplenen katmanı çalıştırır; sahiplenilmediyse `false` döner. */
export function runBackHandlers(): boolean {
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    try {
      if (stack[index].handler()) return true
    } catch {
      /* bozuk katman atlanır */
    }
  }
  return false
}

/**
 * Tanılama (yalnızca hata ayıklama): geri tuşu olaylarını ve sonucu gezdirilebilir
 * yapar. Uygulama davranışını değiştirmez.
 */
if (typeof window !== 'undefined') {
  try {
    if (!(window as unknown as Record<string, unknown>).__kaytomBack) {
      ;(window as unknown as Record<string, unknown>).__kaytomBack = {
        fires: 0,
        handled: [] as Array<{ at: number; handledBy: string }>,
      }
    }
  } catch {
    /* window yok */
  }
}
