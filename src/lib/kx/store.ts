import { useSyncExternalStore } from 'react'

/**
 * Yeni özellikler (durum, kanallar, ayarlar, bağlı cihazlar...) için küçük kalıcı
 * depo. Her hesap kendi anahtarını kullanır; oturum açan kullanıcı değişince
 * tüm depolar o hesabın verisini yeniden yükler.
 */
let owner = 'anon'
const registry = new Set<PersistedStore<any>>()

export function setStoreOwner(id: string | null | undefined): void {
  const next = id || 'anon'
  if (next === owner) return
  owner = next
  registry.forEach((store) => store.reload())
}

export function getStoreOwner(): string {
  return owner
}

/** Hesap silindiğinde bu özelliklere ait tüm kalıcı verileri siler. */
export function wipeAllStores(): void {
  try {
    const keys: string[] = []
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index)
      if (key && key.startsWith('kaytom_kx_')) keys.push(key)
    }
    keys.forEach((key) => localStorage.removeItem(key))
  } catch {
    /* depolama kullanılamıyor */
  }
  registry.forEach((store) => store.reload())
}

export class PersistedStore<T> {
  private value: T
  private readonly listeners = new Set<() => void>()

  constructor(
    readonly name: string,
    private readonly initial: () => T,
    private readonly normalize?: (raw: any) => T,
  ) {
    this.value = this.load()
    registry.add(this)
  }

  private key(): string {
    return `kaytom_kx_${this.name}:${owner}`
  }

  private load(): T {
    try {
      const raw = localStorage.getItem(this.key())
      if (!raw) return this.initial()
      const parsed = JSON.parse(raw)
      return this.normalize ? this.normalize(parsed) : (parsed as T)
    } catch {
      return this.initial()
    }
  }

  private emit(): void {
    this.listeners.forEach((listener) => listener())
  }

  reload(): void {
    this.value = this.load()
    this.emit()
  }

  readonly get = (): T => this.value

  set(next: T | ((previous: T) => T)): T {
    const resolved = typeof next === 'function' ? (next as (previous: T) => T)(this.value) : next
    this.value = resolved
    try {
      localStorage.setItem(this.key(), JSON.stringify(resolved))
    } catch {
      /* kota dolu: bellekteki değer korunur */
    }
    this.emit()
    return resolved
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  use(): T {
    return useSyncExternalStore(this.subscribe, this.get, this.get)
  }
}
