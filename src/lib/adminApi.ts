/**
 * Uygulama Sahibi (yönetici) REST API istemcisi.
 * Sunucudaki `/api/admin/*` uçlarına ADMIN_KEY (PIN) doğrulamalı erişim sağlar.
 * PIN kalıcı olarak localStorage'da tutulur; /api/admin/change-pin ile güncellenebilir.
 */
import { updateApiBase } from './appUpdate'
import { getOwnPhone } from './ownPhone'
import { phoneDigits, toE164 } from './phone'

export const ADMIN_PIN_KEY = 'kaytom_admin_pin_v1'
/** Uygulama Sahibi varsayılan numarası (sunucudaki OWNER_PHONE ile aynı olmalı). */
export const APP_OWNER_PHONE = '+4917682235965'

export type LicenseMode = 'free' | 'trial' | 'full'

export interface LicenseConfig {
  mode: LicenseMode
  storeId: string
  productId: string
  checkoutUrl: string
  trialDays: number
  trialStartsAt: number
  updatedAt: number
}

export interface SystemSummary {
  ok: boolean
  version: string
  uptimeSec: number
  serverStatus: string
  totalUsers: number
  registeredPhones: number
  onlineUsers: number
  onlineClients: number
  devices: { phone: number; pc: number; unknown: number; [k: string]: number }
  connectedDevices: number
  queued: number
  vipCount: number
  license: LicenseConfig
  ownerPhone: string
  memoryMb: number
  now: string
  adminKeySource?: 'database' | 'env' | 'default'
}

function readPin(): string {
  try {
    return localStorage.getItem(ADMIN_PIN_KEY) ?? ''
  } catch {
    return ''
  }
}

/** Girilen/önceden kaydedilmiş PIN'i kaydeder (gönderilen tüm isteklerde kullanılır). */
export function setStoredAdminPin(pin: string): void {
  try {
    localStorage.setItem(ADMIN_PIN_KEY, pin)
  } catch {
    /* storage yok */
  }
}

export function getStoredAdminPin(): string {
  return readPin()
}

export function clearStoredAdminPin(): void {
  try {
    localStorage.removeItem(ADMIN_PIN_KEY)
  } catch {
    /* storage yok */
  }
}

/** Cihaz sahibi numarasının Uygulama Sahibi numarası olup olmadığı.
 *  `+4917682235965`, `017682235965`, `17682235965` ve `4917682235965` dahil tüm
 *  ulusal/uluslararası yazımlar E.164 (+49...) biçimine normalize edilip karşılaştırılır. */
export function isAppOwnerPhone(phone: string | undefined): boolean {
  if (!phone) return false
  try {
    const digits = phoneDigits(toE164(phone, '+49'))
    return Boolean(digits && digits.length >= 11 && digits === phoneDigits(APP_OWNER_PHONE))
  } catch {
    return false
  }
}

/** Mevcut oturumdaki sahibin (getOwnPhone veya girilen) owner olup olmadığı. */
export function isAppOwnerInSession(): boolean {
  return isAppOwnerPhone(getOwnPhone())
}

class AdminClient {
  private base: string
  constructor() {
    this.base = updateApiBase()
  }

  private authHeaders(): Record<string, string> {
    const pin = readPin()
    return pin ? { Authorization: `Bearer ${pin}` } : {}
  }

  private async request<T>(path: string, init?: RequestInit): Promise<{ status: number; data: T | null }> {
    try {
      const res = await fetch(`${this.base}${path}`, {
        ...init,
        headers: { 'Content-Type': 'application/json', ...this.authHeaders(), ...(init?.headers ?? {}) },
        credentials: 'omit',
        cache: 'no-store',
      })
      let data: T | null = null
      try {
        data = (await res.json()) as T
      } catch {
        data = null
      }
      return { status: res.status, data }
    } catch {
      return { status: 0, data: null }
    }
  }

  // Okuma / sistem
  summary(): Promise<{ status: number; data: SystemSummary | null }> {
    return this.request<SystemSummary>('/api/admin/summary')
  }
  vip(): Promise<{ status: number; data: { ok: boolean; vip: string[]; count: number; owner: string } | null }> {
    return this.request('/api/admin/vip')
  }
  banned(): Promise<{ status: number; data: { ok: boolean; banned: string[]; count: number } | null }> {
    return this.request('/api/admin/banned')
  }

  // VIP / ücretsiz liste
  vipAdd(phone: string): Promise<{ status: number; data: { ok: boolean; count: number } | null }> {
    return this.request('/api/admin/vip/add', { method: 'POST', body: JSON.stringify({ phone }) })
  }
  vipRemove(phone: string): Promise<{ status: number; data: { ok: boolean; count: number } | null }> {
    return this.request('/api/admin/vip/remove', { method: 'POST', body: JSON.stringify({ phone }) })
  }

  // Lisans
  setLicense(patch: Partial<LicenseConfig>): Promise<{ status: number; data: { ok: boolean; license: LicenseConfig } | null }> {
    return this.request('/api/admin/license', { method: 'POST', body: JSON.stringify(patch) })
  }
  license(): Promise<{ status: number; data: { ok: boolean; license: LicenseConfig } | null }> {
    return this.request('/api/admin/license')
  }

  // PIN değiştir
  changePin(currentPin: string, newPin: string): Promise<{ status: number; data: { ok: boolean; changed?: boolean } | null }> {
    return this.request('/api/admin/change-pin', { method: 'POST', body: JSON.stringify({ currentPin, newPin }) })
  }

  // Kullanıcı engelle
  ban(phone: string, reason?: string): Promise<{ status: number; data: { ok: boolean } | null }> {
    return this.request('/api/admin/ban', { method: 'POST', body: JSON.stringify({ phone, reason }) })
  }
  unban(phone: string): Promise<{ status: number; data: { ok: boolean } | null }> {
    return this.request('/api/admin/unban', { method: 'POST', body: JSON.stringify({ phone }) })
  }

  // Genel duyuru
  broadcast(message: string, kind: 'announcement' | 'maintenance'): Promise<{ status: number; data: { ok: boolean; pushed?: number } | null }> {
    return this.request('/api/admin/broadcast', { method: 'POST', body: JSON.stringify({ message, kind }) })
  }
  clearBroadcast(): Promise<{ status: number; data: { ok: boolean } | null }> {
    return this.request('/api/admin/broadcast', { method: 'DELETE' })
  }
}

let client: AdminClient | null = null
/** PIN kaydedildikten sonra client'ın base URL'i sunucuya işaret eder. */
export function adminClient(): AdminClient {
  client ??= new AdminClient()
  return client
}