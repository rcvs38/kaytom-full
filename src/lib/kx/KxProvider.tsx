import { useEffect, useLayoutEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useApp } from '../AppContext'
import { useToast } from '../../components/Toast'
import { registerAccountHandlers } from './accountSecurity'
import { registerDeviceHandlers, useCompanionLink } from './devices'
import { setKxApp } from './env'
import { useKxPrefs } from './prefs'
import { syncPrivacyToContacts, registerPrivacyHandlers } from './privacy'
import { startNetworkModeWatch } from './storage'
import { setStoreOwner } from './store'
import { setKxSender, setKxTomkayEnabled } from './transport'
import { registerUpdateHandlers, sweepStatuses } from './updates'

/**
 * Yeni özelliklerin (durum, kanallar, gizlilik, bağlı cihazlar, ayarlar) yaşam
 * döngüsünü yönetir: hesap bazlı depolar, paket işleyicileri, süre dolumu
 * temizliği ve görünüm ayarlarının (yazı boyutu) uygulanması.
 */
export function KxProvider({ children }: { children: ReactNode }) {
  const app = useApp()
  const { t } = useTranslation()
  const { show } = useToast()
  const prefs = useKxPrefs()
  const companion = useCompanionLink()
  const meId = app.me?.id

  useLayoutEffect(() => {
    setKxApp(app)
  })

  useLayoutEffect(() => {
    setStoreOwner(meId)
  }, [meId])

  useEffect(() => {
    setKxSender({ id: app.me?.id ?? '', name: app.me?.displayName ?? '', phone: app.me?.phone ?? '' })
  }, [app.me?.id, app.me?.displayName, app.me?.phone])

  useEffect(() => {
    setKxTomkayEnabled(!companion)
  }, [companion])

  useEffect(() => {
    if (!meId) return
    const offs = [registerUpdateHandlers(), registerPrivacyHandlers(), registerAccountHandlers(), registerDeviceHandlers()]
    startNetworkModeWatch()
    return () => offs.forEach((off) => off())
  }, [meId])

  // Süresi dolan durumları her dakika temizle.
  useEffect(() => {
    if (!meId) return
    sweepStatuses()
    const timer = window.setInterval(sweepStatuses, 60_000)
    return () => window.clearInterval(timer)
  }, [meId])

  // Gizlilik tercihleri değişince veya yeni kişi eklenince kişilere bildir.
  useEffect(() => {
    if (!meId) return
    syncPrivacyToContacts()
  }, [meId, app.contacts, prefs.privacy.lastSeen, prefs.privacy.online, prefs.privacy.photo, prefs.privacy.readReceipts])

  // Yazı boyutu: sohbet metinlerine uygulanır.
  useEffect(() => {
    const root = document.documentElement
    root.classList.remove('kx-font-sm', 'kx-font-md', 'kx-font-lg')
    root.classList.add(`kx-font-${prefs.chats.fontSize}`)
  }, [prefs.chats.fontSize])

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ type: string; detail: string }>).detail
      if (!detail) return
      show(t(`kx.account.events.${detail.type}`, { detail: String(detail.detail ?? '').split('|')[0] }))
    }
    window.addEventListener('kaytom:security-event', handler)
    return () => window.removeEventListener('kaytom:security-event', handler)
  }, [show, t])

  return <>{children}</>
}
