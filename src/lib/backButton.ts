/**
 * Android sistem geri tuşu (hardwareBackButton) istifleme yardımcıları.
 *
 * Ekran içi katmanlar (medya önizleme, modal, arama çubuğu...) geri tuşuna
 * tıklayınca kapanmayı istiyorsa çağrı sırasını tutar: en içteki katman
 * `true` dönene kadar dışarıya sızabilir; hiçbir katman sahiplenmezse üst
 * seviye (App) kendi gezinme adımlarını uygular.
 */

type BackHandler = () => boolean

const stack: BackHandler[] = []

/** Geri tuşu dinleyicisi kaydeder; dönen fonksiyon kaydı kaldırır. */
export function registerBackHandler(handler: BackHandler): () => void {
  stack.push(handler)
  return () => {
    const index = stack.indexOf(handler)
    if (index >= 0) stack.splice(index, 1)
  }
}

/** En içteki sahiplenen katmanı çalıştırır; sahiplenilmediyse `false` döner. */
export function runBackHandlers(): boolean {
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    try {
      if (stack[index]()) return true
    } catch {
      /* bozuk katman atlanır */
    }
  }
  return false
}
