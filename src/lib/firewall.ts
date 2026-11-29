/** Windows Güvenlik Duvarı kuralı için Electron köprüsü (yalnızca masaüstü). */

export interface FirewallStatus {
  supported: boolean
  enabled: boolean
  rule: string
  port: number
  state: 'enabled' | 'missing' | 'unsupported' | 'untrusted'
}

export interface FirewallResult {
  supported: boolean
  ok: boolean
  reason?: string
}

interface FirewallBridge {
  status(): Promise<FirewallStatus>
  ensure(): Promise<FirewallResult>
}

function bridge(): FirewallBridge | null {
  if (typeof window === 'undefined') return null
  const value = (window as unknown as { kaytomFirewall?: FirewallBridge }).kaytomFirewall
  return value && typeof value.status === 'function' ? value : null
}

export async function getFirewallStatus(): Promise<FirewallStatus> {
  const desktop = bridge()
  if (desktop) {
    try { return await desktop.status() } catch { /* masaüstü köprüsü kapalı */ }
  }
  return { supported: false, enabled: false, rule: '', port: 47832, state: 'unsupported' }
}

export async function ensureFirewall(): Promise<FirewallResult> {
  const desktop = bridge()
  if (!desktop) return { supported: false, ok: false, reason: 'unsupported' }
  try { return await desktop.ensure() } catch { return { supported: false, ok: false, reason: 'bridge-error' } }
}
