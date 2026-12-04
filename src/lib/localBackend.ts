/**
 * KAYTOM yerel backend (Local Backend).
 *
 * Supabase istemcisinin kullandığı API yüzeyini (auth / from / channel / storage)
 * birebir taklit eder; böylece uygulamanın geri kalanı tek bir kod yoluyla çalışır.
 * Tüm veriler cihazın kendi hafızasında saklanır:
 *   - tablo verileri  -> localStorage (kaytom_local_db_v1)
 *   - oturum/şifreler -> localStorage (kaytom_local_session_v1 / kaytom_local_auth_v1)
 *   - ses/dosya blobs -> IndexedDB (kaytom-local-media), fallback: localStorage
 * Harici ağ isteği yapılmaz. Sunucu anahtarı gerekmez.
 */

import { getOwnPhone } from './ownPhone'
import { dialCodeFromPhone, phoneDigits, toE164 } from './phone'

type Row = Record<string, any>
type TableName =
  | 'profiles'
  | 'conversations'
  | 'conversation_members'
  | 'messages'
  | 'message_receipts'
  | 'typing'
  | 'contacts'
  | 'blocked_users'
  | 'app_settings'
  | 'call_signals'

const TABLES: TableName[] = [
  'profiles',
  'conversations',
  'conversation_members',
  'messages',
  'message_receipts',
  'typing',
  'contacts',
  'blocked_users',
  'app_settings',
  'call_signals',
]

const DB_KEY = 'kaytom_local_db_v1'
const SESSION_KEY = 'kaytom_local_session_v1'
const AUTH_KEY = 'kaytom_local_auth_v1'
const REMEMBER_KEY = 'kaytom_local_remember_v1'
const MEDIA_FALLBACK_KEY = 'kaytom_local_media_fallback_v1'
const OWNER_BOOTSTRAP_KEY = 'kaytom_local_owner_bootstrap_v1'
const OWNER_ID_KEY = 'kaytom_local_owner_id_v1'
export const OWNER_EMAIL = 'user@kaytom.local'
const OWNER_PASSWORD = 'kaytom-local'

interface Credential {
  password: string
  userId: string
}

interface LocalUser {
  id: string
  email: string
  user_metadata: Record<string, any>
}

interface LocalSession {
  access_token: string
  user: LocalUser
}

interface LocalDb {
  version: number
  tables: Record<string, Row[]>
}

function emptyTables(): Record<string, Row[]> {
  const result: Record<string, Row[]> = {}
  TABLES.forEach((name) => {
    result[name] = []
  })
  return result
}

function loadDb(): LocalDb {
  try {
    const raw = localStorage.getItem(DB_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as LocalDb
      if (parsed && parsed.tables && typeof parsed.tables === 'object') {
        const tables = emptyTables()
        TABLES.forEach((name) => {
          if (Array.isArray(parsed.tables[name])) tables[name] = parsed.tables[name]
        })
        return { version: 1, tables }
      }
    }
  } catch {
    /* bozuk kayıt sıfırlanır */
  }
  return { version: 1, tables: emptyTables() }
}

const db: LocalDb = loadDb()

function persistDb(): void {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(db))
  } catch {
    /* kota doluysa bellekteki veri korunur */
  }
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* yoksay */
  }
}

function makeId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  return `${prefix}_${random}`
}

function credentials(): Record<string, Credential> {
  return readJson<Record<string, Credential>>(AUTH_KEY, {})
}

let rememberSession = readJson<boolean>(REMEMBER_KEY, true)
let memorySession: LocalSession | null = null

function session(): LocalSession | null {
  return rememberSession ? readJson<LocalSession | null>(SESSION_KEY, null) : memorySession
}

function setSession(value: LocalSession | null): void {
  memorySession = value
  if (!value) {
    try {
      localStorage.removeItem(SESSION_KEY)
    } catch {
      /* yoksay */
    }
    return
  }
  if (rememberSession) writeJson(SESSION_KEY, value)
}

/** "Beni hatırla" kapalıyken oturum yalnızca açık uygulama boyunca tutulur. */
export function setRememberSession(enabled: boolean): void {
  rememberSession = enabled
  writeJson(REMEMBER_KEY, enabled)
  if (!enabled) {
    try {
      localStorage.removeItem(SESSION_KEY)
    } catch {
      /* yoksay */
    }
  } else if (memorySession) {
    writeJson(SESSION_KEY, memorySession)
  }
}

const authListeners = new Set<(event: string, session: LocalSession | null) => void>()

function emitAuth(event: string, value: LocalSession | null): void {
  authListeners.forEach((listener) => listener(event, value))
}

function profileForUser(user: LocalUser): Row {
  const meta = user.user_metadata ?? {}
  return {
    id: user.id,
    email: user.email,
    display_name: String(meta.display_name ?? user.email.split('@')[0] ?? 'KAYTOM'),
    avatar_url: '',
    about: '',
    phone: String(meta.phone ?? ''),
    is_online: true,
    last_seen: new Date().toISOString(),
    role: db.tables.profiles.length === 0 ? 'admin' : 'user',
    banned: false,
    public_key: null,
  }
}

/** Aynı telefon/e-posta kimliği her cihazda aynı kullanıcı kimliğini üretir. */
function makeUserId(email: string): string {
  const value = email.trim().toLocaleLowerCase()
  let first = 0x811c9dc5 >>> 0
  let second = 0x01000193 >>> 0
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    first = Math.imul(first ^ code, 0x01000193) >>> 0
    second = Math.imul(second ^ (code + index), 0x85ebca6b) >>> 0
  }
  return `user_${first.toString(16).padStart(8, '0')}${second.toString(16).padStart(8, '0')}`
}

function createUser(email: string, password: string, meta: Record<string, any>): LocalUser {
  const normalized = email.trim().toLocaleLowerCase()
  const id = makeUserId(normalized)
  const user: LocalUser = { id, email: normalized, user_metadata: { ...meta } }
  const all = credentials()
  all[normalized] = { password, userId: id }
  writeJson(AUTH_KEY, all)
  if (!db.tables.profiles.some((row) => String(row.id) === id)) {
    db.tables.profiles.push(profileForUser(user))
  }
  persistDb()
  return user
}

function openSession(user: LocalUser): LocalSession {
  const value: LocalSession = { access_token: makeId('local_token'), user }
  setSession(value)
  emitAuth('SIGNED_IN', value)
  return value
}

/** İlk açılışta cihaz sahibini sessizce oluşturur ve giriş yapar. */
export function ensureLocalOwner(): LocalSession | null {
  const existing = session()
  if (existing) return existing
  // Çıkış yapıldıysa giriş ekranı korunur; kullanıcı tekrar giriş yapabilir.
  if (readJson<boolean>(OWNER_BOOTSTRAP_KEY, false)) return null

  if (db.tables.profiles.length === 0 && Object.keys(credentials()).length === 0) {
    const user = createUser(OWNER_EMAIL, OWNER_PASSWORD, { display_name: 'KAYTOM' })
    const profile = db.tables.profiles.find((row) => String(row.id) === user.id)
    if (profile) {
      profile.role = 'admin'
      profile.banned = false
      persistDb()
    }
    writeJson(OWNER_ID_KEY, user.id)
    writeJson(OWNER_BOOTSTRAP_KEY, true)
    return openSession(user)
  }

  // Eski kurulumlar: ilk profili cihaz sahibi olarak işaretle, otomatik giriş yapma.
  const first = db.tables.profiles[0]
  if (first) {
    first.role = 'admin'
    first.banned = false
    persistDb()
    writeJson(OWNER_ID_KEY, String(first.id))
  }
  writeJson(OWNER_BOOTSTRAP_KEY, true)
  return null
}

/** Cihaz sahibi yöneticinin rolünün/yasaklılığının değiştirilmesini engeller. */
export function isLocalOwner(userId?: string | null): boolean {
  return Boolean(userId && readJson<string>(OWNER_ID_KEY, '') === String(userId))
}

function digitsOnly(value: string): string {
  const digits = value.replace(/\D/g, '')
  return digits.startsWith('00') ? digits.slice(2) : digits
}

/**
 * Yerel modda bir rehber kişisini gerçek KAYTOM profiline dönüştürür.
 * Telefon numarası varsa kimlik numaradan türetilir; böylece aynı kişi
 * farklı girişlerde tekrar oluşturulmaz.
 */
export function ensureLocalContactUser(input: { name: string; phone?: string; email?: string }): string {
  const rawPhone = String(input.phone ?? '').trim()
  const phone = digitsOnly(rawPhone)
  const normalizedPhone = phone.length >= 7
    ? toE164(rawPhone, dialCodeFromPhone(getOwnPhone()) || dialCodeFromPhone(rawPhone))
    : ''
  const identityPhone = phoneDigits(normalizedPhone) || phone
  const email = phone.length >= 7
    ? `${identityPhone}@phone.kaytom.local`
    : String(input.email ?? '').trim().toLocaleLowerCase() ||
      `${String(input.name ?? '').trim().toLocaleLowerCase().replace(/[^a-z0-9çğıöşü]+/gi, '.').replace(/^\.+|\.+$/g, '') || 'kisi'}.${makeId('c').slice(-6)}@contact.kaytom.local`

  const all = credentials()
  const existing = all[email]
  if (existing?.userId) return existing.userId

  const user = createUser(email, makeId('pw'), {
    display_name: String(input.name ?? '').trim() || 'KAYTOM',
    phone: normalizedPhone,
  })
  const profile = db.tables.profiles.find((row) => String(row.id) === user.id)
  if (profile) {
    profile.role = 'user'
    profile.banned = false
    persistDb()
  }
  return user.id
}

/* -------------------------------------------------------------------------- */
/* Sorgu oluşturucu — Supabase query builder'ının kullandığı alt küme          */
/* -------------------------------------------------------------------------- */

type Filter =
  | { column: string; op: 'eq' | 'in'; value: any }
  | { column: string; op: 'or-ilike'; value: Array<{ column: string; value: string }> }
type Operation = 'select' | 'insert' | 'upsert' | 'update' | 'delete'

class LocalQuery {
  private filters: Filter[] = []
  private ordering: { column: string; ascending: boolean } | null = null
  private limitCount: number | null = null
  private returning = false
  private selectColumns = '*'
  private resultMode: 'list' | 'single' | 'maybe' = 'list'

  constructor(
    private readonly table: TableName,
    private readonly operation: Operation,
    private readonly payload?: any,
    private readonly options?: any,
  ) {}

  select(columns = '*'): this {
    this.returning = true
    this.selectColumns = columns
    return this
  }

  eq(column: string, value: any): this {
    this.filters.push({ column, op: 'eq', value })
    return this
  }

  in(column: string, values: any[]): this {
    this.filters.push({ column, op: 'in', value: values })
    return this
  }

  /** Supabase `.or('display_name.ilike.%x%,email.ilike.%x%')` karşılığı. */
  or(expression: string): this {
    const parts = String(expression)
      .split(',')
      .map((part) => {
        const match = part.trim().match(/^([a-z_]+)\.ilike\.%(.*)%$/i)
        return match ? { column: match[1], value: match[2].toLocaleLowerCase() } : null
      })
      .filter((part): part is { column: string; value: string } => Boolean(part))
    if (parts.length > 0) this.filters.push({ column: '', op: 'or-ilike', value: parts })
    return this
  }

  order(column: string, options?: { ascending?: boolean }): this {
    this.ordering = { column, ascending: options?.ascending !== false }
    return this
  }

  limit(count: number): this {
    this.limitCount = count
    return this
  }

  single(): this {
    this.resultMode = 'single'
    this.returning = true
    return this
  }

  maybeSingle(): this {
    this.resultMode = 'maybe'
    this.returning = true
    return this
  }

  then<TResult1 = any, TResult2 = never>(
    onfulfilled?: ((value: any) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected)
  }

  private matches(row: Row): boolean {
    return this.filters.every((filter) => {
      if (filter.op === 'or-ilike') {
        return filter.value.some((part) =>
          String(row[part.column] ?? '').toLocaleLowerCase().includes(part.value),
        )
      }
      const current = row[filter.column]
      if (filter.op === 'eq') {
        if (typeof current === 'boolean' || typeof filter.value === 'boolean') {
          return Boolean(current) === Boolean(filter.value)
        }
        return String(current ?? '') === String(filter.value ?? '')
      }
      const values = Array.isArray(filter.value) ? filter.value.map((item) => String(item)) : []
      return values.includes(String(current ?? ''))
    })
  }

  private sort(rows: Row[]): Row[] {
    if (!this.ordering) return rows
    const { column, ascending } = this.ordering
    return [...rows].sort((a, b) => {
      const left = String(a[column] ?? '')
      const right = String(b[column] ?? '')
      const result = left.localeCompare(right)
      return ascending ? result : -result
    })
  }

  private finish(rows: Row[]): any {
    const sorted = this.sort(rows)
    const limited = this.limitCount === null ? sorted : sorted.slice(0, this.limitCount)
    if (this.resultMode === 'single') {
      return {
        data: limited[0] ?? null,
        error: limited[0] ? null : { message: 'No rows returned' },
        count: limited.length,
      }
    }
    if (this.resultMode === 'maybe') {
      return { data: limited[0] ?? null, error: null, count: limited.length }
    }
    return { data: limited, error: null, count: limited.length }
  }

  private async execute(): Promise<any> {
    const rows = db.tables[this.table] ?? []

    if (this.operation === 'select') {
      const expanded = rows
        .filter((row) => this.matches(row))
        .map((row) => expandRelations(row, this.selectColumns))
      return this.finish(expanded)
    }

    if (this.operation === 'insert') {
      const items = Array.isArray(this.payload) ? this.payload : [this.payload]
      const inserted: Row[] = []
      items.forEach((item: any) => {
        const row: Row = { ...item }
        if (!row.id) row.id = makeId('row')
        if (!row.created_at) row.created_at = new Date().toISOString()
        rows.push(row)
        inserted.push(row)
      })
      persistDb()
      inserted.forEach((row) =>
        broadcastChange({ schema: 'public', table: this.table, eventType: 'INSERT', new: row }),
      )
      return this.returning
        ? this.finish(inserted.map((row) => expandRelations(row, this.selectColumns)))
        : { data: null, error: null, count: inserted.length }
    }

    if (this.operation === 'upsert') {
      const items = Array.isArray(this.payload) ? this.payload : [this.payload]
      const naturalConflicts: Partial<Record<TableName, string[]>> = {
        message_receipts: ['message_id', 'user_id'],
        typing: ['conversation_id', 'user_id'],
        blocked_users: ['user_id', 'blocked_id'],
        conversation_members: ['conversation_id', 'user_id'],
      }
      const conflict = String(this.options?.onConflict ?? (naturalConflicts[this.table] ?? ['id']).join(','))
        .split(',')
        .map((item) => item.trim())
      const upserted: Row[] = []
      items.forEach((item: any) => {
        const existing = rows.find((row) =>
          conflict.every((column) => String(row[column] ?? '') === String(item[column] ?? '')),
        )
        if (existing) Object.assign(existing, item)
        else {
          const row = { ...item }
          if (!row.id) row.id = makeId('row')
          rows.push(row)
          upserted.push(row)
        }
        if (existing) upserted.push(existing)
      })
      persistDb()
      return this.returning
        ? this.finish(upserted.map((row) => expandRelations(row, this.selectColumns)))
        : { data: null, error: null, count: upserted.length }
    }

    if (this.operation === 'update') {
      const changed: Row[] = []
      rows.forEach((row) => {
        if (this.matches(row)) {
          Object.assign(row, this.payload ?? {})
          changed.push(row)
        }
      })
      persistDb()
      return this.returning
        ? this.finish(changed.map((row) => expandRelations(row, this.selectColumns)))
        : { data: null, error: null, count: changed.length }
    }

    const remaining: Row[] = []
    const removed: Row[] = []
    rows.forEach((row) => {
      if (this.matches(row)) removed.push(row)
      else remaining.push(row)
    })
    db.tables[this.table] = remaining
    persistDb()
    return this.returning
      ? this.finish(removed.map((row) => expandRelations(row, this.selectColumns)))
      : { data: null, error: null, count: removed.length }
  }
}

/** `select('conversation_id, ..., conversations(*)')` gibi gömülü ilişkileri çözer. */
function expandRelations(row: Row, columns: string): Row {
  const result = { ...row }
  const selection = String(columns)
  if (selection.includes('conversations(')) {
    result.conversations =
      (db.tables.conversations ?? []).find((item) => String(item.id) === String(row.conversation_id)) ?? null
  }
  if (selection.includes('profiles(')) {
    result.profiles =
      (db.tables.profiles ?? []).find((item) => String(item.id) === String(row.user_id)) ?? null
  }
  return result
}

/* -------------------------------------------------------------------------- */
/* Realtime — aynı cihazdaki sekmeler/pencereler arasında olay taşıma          */
/* -------------------------------------------------------------------------- */

type RealtimeFilter = {
  event?: string
  schema?: string
  table?: string
  filter?: string
}

type RealtimeChange = {
  schema: string
  table: string
  eventType: string
  new: Row
  eventId?: string
}

type RealtimeSubscription = {
  channel: LocalRealtimeChannel
  filter: RealtimeFilter
  callback: (event: { new: Row }) => void
}

const REALTIME_BUS = 'kaytom_local_realtime'
const REALTIME_KEY = 'kaytom_local_realtime_v1'
const realtimeSubscriptions: RealtimeSubscription[] = []
const seenEventIds = new Set<string>()

let realtimeBus: BroadcastChannel | null = null
try {
  realtimeBus = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(REALTIME_BUS) : null
} catch {
  realtimeBus = null
}

function broadcastChange(change: RealtimeChange): void {
  const message: RealtimeChange = { ...change, eventId: makeId('evt') }
  try {
    realtimeBus?.postMessage(message)
  } catch {
    /* kanal kapalıysa storage fallback devreye girer */
  }
  try {
    writeJson(REALTIME_KEY, message)
  } catch {
    /* yoksay */
  }
}

function dispatchChange(change: RealtimeChange): void {
  if (change.eventId) {
    if (seenEventIds.has(change.eventId)) return
    seenEventIds.add(change.eventId)
    if (seenEventIds.size > 500) seenEventIds.clear()
  }
  realtimeSubscriptions.slice().forEach(({ filter, callback }) => {
    if (filter.table && filter.table !== change.table) return
    if (filter.schema && filter.schema !== change.schema) return
    if (filter.event && filter.event !== '*' && filter.event !== change.eventType) return
    if (filter.filter) {
      const match = /^\s*([\w.]+)\s*=\s*eq\.(.+?)\s*$/i.exec(filter.filter)
      if (match && String(change.new?.[match[1]] ?? '') !== match[2]) return
    }
    callback({ new: change.new })
  })
}

class LocalRealtimeChannel {
  private subscriptions: Array<{ filter: RealtimeFilter; callback: (event: { new: Row }) => void }> = []
  private subscribed = false

  private readonly onMessage = (event: MessageEvent): void => {
    if (event.data) dispatchChange(event.data as RealtimeChange)
  }

  private readonly onStorage = (event: StorageEvent): void => {
    if (event.key !== REALTIME_KEY || !event.newValue) return
    try {
      dispatchChange(JSON.parse(event.newValue) as RealtimeChange)
    } catch {
      /* bozuk olay */
    }
  }

  on(type: string, filter: RealtimeFilter, callback: (event: { new: Row }) => void): this {
    if (type === 'postgres_changes') this.subscriptions.push({ filter, callback })
    return this
  }

  subscribe(callback?: (status: string) => void): this {
    if (!this.subscribed) {
      this.subscribed = true
      this.subscriptions.forEach(({ filter, callback: cb }) =>
        realtimeSubscriptions.push({ channel: this, filter, callback: cb }),
      )
      realtimeBus?.addEventListener('message', this.onMessage)
      if (typeof window !== 'undefined') window.addEventListener('storage', this.onStorage)
    }
    try {
      callback?.('SUBSCRIBED')
    } catch {
      /* yoksay */
    }
    return this
  }

  unsubscribe(): Promise<string> {
    for (let index = realtimeSubscriptions.length - 1; index >= 0; index -= 1) {
      if (realtimeSubscriptions[index].channel === this) realtimeSubscriptions.splice(index, 1)
    }
    realtimeBus?.removeEventListener('message', this.onMessage)
    if (typeof window !== 'undefined') window.removeEventListener('storage', this.onStorage)
    this.subscribed = false
    return Promise.resolve('ok')
  }
}

/* -------------------------------------------------------------------------- */
/* Storage (IndexedDB; yoksa localStorage fallback)                            */
/* -------------------------------------------------------------------------- */

const MEDIA_DB = 'kaytom-local-media'
const MEDIA_STORE = 'objects'
/** Parçalı dosya aktarımı: gelen her parça ayrı satır olarak diske (IndexedDB) yazılır. */
const CHUNK_STORE = 'transfer-chunks'
const objectUrls: Record<string, string> = {}
let mediaDbPromise: Promise<IDBDatabase> | null = null

function openMediaDb(): Promise<IDBDatabase> {
  if (mediaDbPromise) return mediaDbPromise
  mediaDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'))
      return
    }
    const request = indexedDB.open(MEDIA_DB, 2)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(MEDIA_STORE)) {
        request.result.createObjectStore(MEDIA_STORE)
      }
      if (!request.result.objectStoreNames.contains(CHUNK_STORE)) {
        request.result.createObjectStore(CHUNK_STORE)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'))
  }).catch((error) => {
    mediaDbPromise = null
    throw error
  })
  return mediaDbPromise
}

function mediaFallback(): Record<string, string> {
  return readJson<Record<string, string>>(MEDIA_FALLBACK_KEY, {})
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'))
    reader.readAsDataURL(blob)
  })
}

async function storeMedia(path: string, blob: Blob): Promise<string> {
  try {
    const database = await openMediaDb()
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(MEDIA_STORE, 'readwrite')
      transaction.objectStore(MEDIA_STORE).put(blob, path)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB write failed'))
    })
  } catch {
    /* IndexedDB yoksa aşağıdaki kalıcı fallback kullanılır */
  }
  // Avatarlar ve küçük medya yeniden açılışta da <img src> ile çalışmalı.
  // Bu yüzden veri URL'si her zaman kalıcı fallback'e de yazılır (kota doluysa atlanır).
  try {
    const fallback = mediaFallback()
    fallback[path] = await blobToDataUrl(blob)
    writeJson(MEDIA_FALLBACK_KEY, fallback)
  } catch {
    /* kota doluysa IndexedDB kopyası yeterli */
  }
  const url = URL.createObjectURL(blob)
  objectUrls[path] = url
  return url
}

/** Yerel medya deposundan bir dosyayı (IndexedDB, kalıcı yedek ve blob URL) siler. */
export async function deleteLocalMedia(path: string): Promise<void> {
  if (!path) return
  const cached = objectUrls[path]
  if (cached) {
    try {
      URL.revokeObjectURL(cached)
    } catch {
      /* yoksay */
    }
    delete objectUrls[path]
  }
  try {
    const database = await openMediaDb()
    await new Promise<void>((resolve) => {
      const transaction = database.transaction(MEDIA_STORE, 'readwrite')
      transaction.objectStore(MEDIA_STORE).delete(path)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => resolve()
    })
  } catch {
    /* IndexedDB yoksa yalnızca yedekten silinir */
  }
  try {
    const fallback = mediaFallback()
    if (path in fallback) {
      delete fallback[path]
      writeJson(MEDIA_FALLBACK_KEY, fallback)
    }
  } catch {
    /* yoksay */
  }
}

/**
 * Karşı cihazdan parça parça gelen dosyayı yerel medya deposuna yazar.
 * Mesaj kaydında dosya yolunun (`path`) tutulması yeterlidir; `readMedia`
 * görüntüleme anında kalıcı blob URL'sini üretir.
 */
export async function storeIncomingMedia(path: string, blob: Blob): Promise<string> {
  await storeMedia(path, blob)
  return path
}

/** Parçalı aktarım: gelen tek bir parçayı (base64) doğrudan IndexedDB'ye yazar. */
export async function storeTransferChunk(transferId: string, index: number, base64Value: string): Promise<void> {
  if (!base64Value || !indexedDB) return
  const bytes = base64ToBytesSafe(base64Value)
  const database = await openMediaDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(CHUNK_STORE, 'readwrite')
    transaction.objectStore(CHUNK_STORE).put(bytes, `${transferId}:${index}`)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB chunk write failed'))
  })
}

function base64ToBytesSafe(value: string): Uint8Array {
  try {
    const binary = atob(value)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch {
    return new Uint8Array(0)
  }
}

/** Tüm parçaları sırayla okuyup birleştirilmiş Uint8Array üretir (yalnızca tamamlama anında). */
export async function readAllTransferChunks(transferId: string, total: number): Promise<Array<Uint8Array>> {
  const parts: Array<Uint8Array> = []
  if (!indexedDB) return parts
  const database = await openMediaDb()
  for (let index = 0; index < total; index += 1) {
    const value = await new Promise<Uint8Array | undefined>((resolve, reject) => {
      const request = database.transaction(CHUNK_STORE, 'readonly').objectStore(CHUNK_STORE).get(`${transferId}:${index}`)
      request.onsuccess = () => {
        const result = request.result
        resolve(result instanceof Uint8Array ? result : result instanceof ArrayBuffer ? new Uint8Array(result) : undefined)
      }
      request.onerror = () => reject(request.error ?? new Error('IndexedDB chunk read failed'))
    })
    if (!value) return []
    parts.push(value)
  }
  return parts
}

/** Aktarım tamamlandıktan / iptal edildikten sonra parça satırlarını temizler. */
export async function deleteTransferChunks(transferId: string): Promise<void> {
  if (!indexedDB) return
  try {
    const database = await openMediaDb()
    const keys: string[] = []
    await new Promise<void>((resolve) => {
      const request = database.transaction(CHUNK_STORE, 'readonly').objectStore(CHUNK_STORE).openCursor()
      request.onsuccess = () => {
        const cursor = request.result
        if (cursor) {
          if (String(cursor.key).startsWith(`${transferId}:`)) keys.push(String(cursor.key))
          cursor.continue()
        } else {
          resolve()
        }
      }
      request.onerror = () => resolve()
    })
    const transaction = database.transaction(CHUNK_STORE, 'readwrite')
    keys.forEach((key) => transaction.objectStore(CHUNK_STORE).delete(key))
    await new Promise<void>((resolve) => {
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => resolve()
    })
  } catch {
    /* temizlik isteğe bağlıdır */
  }
}

async function readMedia(path: string): Promise<string> {
  if (objectUrls[path]) return objectUrls[path]
  try {
    const database = await openMediaDb()
    const blob = await new Promise<Blob | undefined>((resolve, reject) => {
      const request = database.transaction(MEDIA_STORE, 'readonly').objectStore(MEDIA_STORE).get(path)
      request.onsuccess = () => resolve(request.result as Blob | undefined)
      request.onerror = () => reject(request.error ?? new Error('IndexedDB read failed'))
    })
    if (blob) {
      const url = URL.createObjectURL(blob)
      objectUrls[path] = url
      return url
    }
  } catch {
    /* fallback aşağıda */
  }
  return mediaFallback()[path] ?? ''
}

class LocalStorageBucket {
  async upload(path: string, file: Blob | File, _options?: any): Promise<{ data: any; error: any }> {
    try {
      await storeMedia(path, file)
      return { data: { path }, error: null }
    } catch (error) {
      return { data: null, error: { message: error instanceof Error ? error.message : 'upload_failed' } }
    }
  }

  getPublicUrl(path: string): { data: { publicUrl: string } } {
    return { data: { publicUrl: mediaFallback()[path] ?? objectUrls[path] ?? '' } }
  }

  async createSignedUrl(path: string, _expires: number): Promise<{ data: { signedUrl: string } | null; error: any }> {
    const url = await readMedia(path)
    return url
      ? { data: { signedUrl: url }, error: null }
      : { data: null, error: { message: 'media_not_found' } }
  }
}

/* -------------------------------------------------------------------------- */
/* İstemci                                                                     */
/* -------------------------------------------------------------------------- */

export const localClient = {
  auth: {
    async getSession(): Promise<{ data: { session: LocalSession | null }; error: null }> {
      return { data: { session: session() }, error: null }
    },

    async signInWithPassword({ email, password }: { email: string; password: string }): Promise<any> {
      const normalized = email.trim().toLocaleLowerCase()
      const all = credentials()
      let stored = all[normalized]

      // Tek tıkla giriş için yerel kimlik otomatik oluşturulur.
      if (!stored && normalized.endsWith('@kaytom.local')) {
        const user = createUser(normalized, password, { display_name: 'KAYTOM' })
        const value = openSession(user)
        return { data: { user, session: value }, error: null }
      }

      if (!stored || stored.password !== password) {
        return { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } }
      }
      const user: LocalUser = {
        id: stored.userId,
        email: normalized,
        user_metadata: (db.tables.profiles ?? []).find((row) => String(row.id) === stored!.userId) ?? {},
      }
      const value = openSession(user)
      return { data: { user, session: value }, error: null }
    },

    async signUp({ email, password, options }: any): Promise<any> {
      const normalized = String(email ?? '').trim().toLocaleLowerCase()
      if (!normalized || !password) {
        return { data: { user: null, session: null }, error: { message: 'E-posta ve şifre gerekli' } }
      }
      const all = credentials()
      if (all[normalized]) {
        return { data: { user: null, session: null }, error: { message: 'User already registered' } }
      }
      const metadata = { ...(options?.data ?? {}) }
      if (metadata.phone) metadata.phone = toE164(String(metadata.phone))
      const user = createUser(normalized, password, metadata)
      const value = openSession(user)
      return { data: { user, session: value }, error: null }
    },

    async signOut(): Promise<{ error: null }> {
      setSession(null)
      emitAuth('SIGNED_OUT', null)
      return { error: null }
    },

    onAuthStateChange(callback: (event: string, session: LocalSession | null) => void): {
      data: { subscription: { unsubscribe: () => void } }
    } {
      authListeners.add(callback)
      return {
        data: {
          subscription: {
            unsubscribe: () => {
              authListeners.delete(callback)
            },
          },
        },
      }
    },

    async updateUser({ data }: any): Promise<any> {
      const current = session()
      if (!current) return { data: { user: null }, error: { message: 'Not authenticated' } }
      current.user.user_metadata = { ...current.user.user_metadata, ...(data ?? {}) }
      setSession(current)
      const profile = (db.tables.profiles ?? []).find((row) => String(row.id) === current.user.id)
      if (profile && data?.display_name) profile.display_name = String(data.display_name)
      if (profile && data?.phone) profile.phone = String(data.phone)
      persistDb()
      return { data: { user: current.user }, error: null }
    },

    async resetPasswordForEmail(_email: string): Promise<any> {
      // Yerel modda e-posta gönderilmez; işlem sessizce başarılı sayılır.
      return { data: {}, error: null }
    },
  },

  from(table: TableName) {
    return {
      select(columns = '*'): LocalQuery {
        return new LocalQuery(table, 'select').select(columns)
      },
      insert(payload: any): LocalQuery {
        return new LocalQuery(table, 'insert', payload)
      },
      upsert(payload: any, options?: any): LocalQuery {
        return new LocalQuery(table, 'upsert', payload, options)
      },
      update(payload: any): LocalQuery {
        return new LocalQuery(table, 'update', payload)
      },
      delete(): LocalQuery {
        return new LocalQuery(table, 'delete')
      },
    }
  },

  channel(_name: string): LocalRealtimeChannel {
    return new LocalRealtimeChannel()
  },

  storage: {
    from(_bucket: string): LocalStorageBucket {
      return new LocalStorageBucket()
    },
  },
}

/** Gerçek Supabase istemcisi de bu yapıya cast edilerek aynı kod yolunda kullanılır. */
export type KaytomClient = typeof localClient

export function clearLocalBackendData(): void {
  memorySession = null
  ;[DB_KEY, SESSION_KEY, AUTH_KEY, REMEMBER_KEY, MEDIA_FALLBACK_KEY, OWNER_BOOTSTRAP_KEY, OWNER_ID_KEY].forEach((key) => {
    try {
      localStorage.removeItem(key)
    } catch {
      /* yoksay */
    }
  })
}
