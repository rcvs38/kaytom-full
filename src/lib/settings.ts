import type { AppSettings, Lang } from './types'

export const SETTINGS_KEY = 'kaytom_admin_settings'

export const DEFAULT_SETTINGS: AppSettings = {
  registrationEnabled: true,
  maintenanceMode: false,
  maintenanceMessage: 'KAYTOM is temporarily under maintenance. Please try again shortly.',
  defaultLanguage: 'tr',
  allowGroupCreation: true,
  maxGroupMembers: 50,
  maxFileSizeMb: 1024,
  allowedFileTypes: ['image', 'video', 'audio', 'pdf', 'doc', 'zip'],
  allowVoiceNotes: true,
  allowLocation: true,
  allowLiveLocation: true,
  allowCalls: true,
  allowGroupCalls: true,
  allowVideoCalls: true,
  maxCallMinutes: 120,
  notificationsEnabled: true,
  messageSoundDefault: true,
  requireEmailVerification: false,
  minPasswordLength: 6,
  sessionTimeoutMinutes: 0,
  autoImportContacts: true,
  allowContactSync: true,
  allowMessageDelete: true,
  maxMessageLength: 4000,
}

export const FILE_TYPE_GROUPS = [
  { id: 'image', extensions: 'jpg, jpeg, png, gif, webp, heic' },
  { id: 'video', extensions: 'mp4, mov, webm, mkv' },
  { id: 'audio', extensions: 'mp3, m4a, wav, ogg, webm' },
  { id: 'pdf', extensions: 'pdf' },
  { id: 'doc', extensions: 'doc, docx, xls, xlsx, txt' },
  { id: 'zip', extensions: 'zip, rar, 7z' },
] as const

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    const parsed = JSON.parse(raw) as Partial<AppSettings>
    const merged: AppSettings = { ...DEFAULT_SETTINGS, ...parsed }
    if (!['tr', 'de', 'en'].includes(merged.defaultLanguage)) merged.defaultLanguage = 'tr'
    if (!Array.isArray(merged.allowedFileTypes)) merged.allowedFileTypes = [...DEFAULT_SETTINGS.allowedFileTypes]
    return merged
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    /* storage unavailable */
  }
}

export function normalizeSettings(value: Partial<AppSettings> | null | undefined): AppSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_SETTINGS }
  const merged = { ...DEFAULT_SETTINGS, ...value }
  if (!['tr', 'de', 'en'].includes(merged.defaultLanguage)) merged.defaultLanguage = 'tr' as Lang
  if (!Array.isArray(merged.allowedFileTypes)) merged.allowedFileTypes = [...DEFAULT_SETTINGS.allowedFileTypes]
  return merged
}

export function fileTypeGroup(file: Pick<File, 'name' | 'type'>): string {
  const extension = file.name.split('.').pop()?.toLocaleLowerCase() ?? ''
  const mime = file.type.toLocaleLowerCase()
  if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic'].includes(extension)) return 'image'
  if (mime.startsWith('video/') || ['mp4', 'mov', 'webm', 'mkv'].includes(extension)) return 'video'
  if (mime.startsWith('audio/') || ['mp3', 'm4a', 'wav', 'ogg'].includes(extension)) return 'audio'
  if (extension === 'pdf' || mime === 'application/pdf') return 'pdf'
  if (['doc', 'docx', 'xls', 'xlsx', 'txt'].includes(extension)) return 'doc'
  if (['zip', 'rar', '7z'].includes(extension)) return 'zip'
  return 'other'
}

export function isFileTypeAllowed(file: Pick<File, 'name' | 'type'>, settings: AppSettings): boolean {
  const group = fileTypeGroup(file)
  return group !== 'other' && settings.allowedFileTypes.includes(group)
}

export function acceptAttribute(settings: AppSettings): string {
  const map: Record<string, string> = {
    image: 'image/*',
    video: 'video/*',
    audio: 'audio/*',
    pdf: '.pdf',
    doc: '.doc,.docx,.xls,.xlsx,.txt',
    zip: '.zip,.rar,.7z',
  }
  return settings.allowedFileTypes.map((type) => map[type]).filter(Boolean).join(',')
}
