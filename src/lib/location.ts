import { Capacitor } from '@capacitor/core'
import { Geolocation } from '@capacitor/geolocation'
import type { LocationData } from './types'

export type LocationErrorCode = 'denied' | 'unavailable' | 'timeout'

export class LocationError extends Error {
  code: LocationErrorCode

  constructor(code: LocationErrorCode) {
    super(code)
    this.name = 'LocationError'
    this.code = code
  }
}

export interface PositionLike {
  lat: number
  lng: number
  accuracy?: number
  timestamp?: number
}

export interface LocationWatchHandle {
  stop: () => void
}

interface WatchOptions {
  label?: string
}

function positionFromNative(position: {
  coords: { latitude: number; longitude: number; accuracy?: number }
  timestamp?: number
}): PositionLike {
  return {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    accuracy: position.coords.accuracy,
    timestamp: position.timestamp,
  }
}

function positionFromBrowser(position: GeolocationPosition): PositionLike {
  return {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    accuracy: position.coords.accuracy,
    timestamp: position.timestamp,
  }
}

function toMapError(error: unknown): LocationError {
  if (error instanceof LocationError) return error
  const code = (error as { code?: number | string })?.code
  if (code === 1 || code === 'PERMISSION_DENIED' || error instanceof Error && /permission|denied/i.test(error.message)) {
    return new LocationError('denied')
  }
  if (code === 3 || code === 'TIMEOUT' || error instanceof Error && /timeout/i.test(error.message)) {
    return new LocationError('timeout')
  }
  return new LocationError('unavailable')
}

async function ensureNativePermission(): Promise<void> {
  try {
    const status = await Geolocation.requestPermissions()
    if (status.location !== 'granted' && status.location !== 'prompt') throw new LocationError('denied')
  } catch (error) {
    throw toMapError(error)
  }
}

export async function getCurrentPositionData(): Promise<PositionLike> {
  if (Capacitor.isNativePlatform()) {
    await ensureNativePermission()
    try {
      const position = await Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 10000,
      })
      return positionFromNative(position)
    } catch (error) {
      throw toMapError(error)
    }
  }

  if (!navigator.geolocation) throw new LocationError('unavailable')
  return new Promise<PositionLike>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve(positionFromBrowser(position)),
      (error) => reject(toMapError(error)),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    )
  })
}

export function locationFromPosition(
  position: PositionLike,
  options: { label?: string; live?: boolean; durationMinutes?: number } = {},
): LocationData {
  const now = new Date()
  const coordinates = `${position.lat.toFixed(5)}, ${position.lng.toFixed(5)}`
  const label = options.label ? `${options.label} · ${coordinates}` : coordinates
  return {
    lat: position.lat,
    lng: position.lng,
    label,
    live: Boolean(options.live),
    expiresAt: options.live
      ? new Date(now.getTime() + (options.durationMinutes ?? 60) * 60_000).toISOString()
      : undefined,
    updatedAt: now.toISOString(),
  }
}

async function describePosition(position: PositionLike, fallback: string): Promise<string> {
  const coordinates = `${position.lat.toFixed(5)}, ${position.lng.toFixed(5)}`
  const withCoordinates = fallback ? `${fallback} · ${coordinates}` : coordinates
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 4000)
  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${position.lat}&lon=${position.lng}&zoom=16&addressdetails=0`,
      { signal: controller.signal, headers: { Accept: 'application/json' } },
    )
    if (!response.ok) return withCoordinates
    const data = (await response.json()) as { display_name?: string }
    const name = data.display_name?.trim()
    return name ? `${fallback ? `${fallback} · ` : ''}${name}` : withCoordinates
  } catch {
    return withCoordinates
  } finally {
    window.clearTimeout(timeout)
  }
}

export async function getCurrentLocation(
  label: string,
  options: { live?: boolean; durationMinutes?: number } = {},
): Promise<LocationData> {
  const position = await getCurrentPositionData()
  const resolvedLabel = await describePosition(position, label)
  return locationFromPosition(position, {
    label: resolvedLabel,
    live: options.live,
    durationMinutes: options.durationMinutes,
  })
}

export async function watchLocation(
  callback: (location: LocationData) => void,
  options: WatchOptions = {},
): Promise<LocationWatchHandle> {
  if (Capacitor.isNativePlatform()) {
    await ensureNativePermission()
    try {
      const id = await Geolocation.watchPosition(
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 },
        (position) => {
          if (!position) return
          callback(locationFromPosition(positionFromNative(position), { label: options.label }))
        },
      )
      return { stop: () => void Geolocation.clearWatch({ id }) }
    } catch (error) {
      throw toMapError(error)
    }
  }

  if (!navigator.geolocation) throw new LocationError('unavailable')
  const id = navigator.geolocation.watchPosition(
    (position) => callback(locationFromPosition(positionFromBrowser(position), { label: options.label })),
    () => undefined,
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 },
  )
  return { stop: () => navigator.geolocation.clearWatch(id) }
}

export function mapUrl(location: LocationData): string {
  return `https://www.openstreetmap.org/?mlat=${location.lat}&mlon=${location.lng}#map=16/${location.lat}/${location.lng}`
}

export function embedMapUrl(location: LocationData): string {
  const delta = 0.0035
  const bbox = [
    location.lng - delta,
    location.lat - delta,
    location.lng + delta,
    location.lat + delta,
  ].join('%2C')
  return `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${location.lat}%2C${location.lng}`
}
