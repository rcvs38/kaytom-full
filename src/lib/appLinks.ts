/** KAYTOM APK indirme bağlantısının cihazda saklandığı yer. */
export const APK_DOWNLOAD_URL_KEY = 'kaytom_apk_download_url'

export function getApkDownloadUrl(): string {
  try {
    return localStorage.getItem(APK_DOWNLOAD_URL_KEY)?.trim() ?? ''
  } catch {
    return ''
  }
}

export function setApkDownloadUrl(value: string): void {
  try {
    if (value.trim()) localStorage.setItem(APK_DOWNLOAD_URL_KEY, value.trim())
    else localStorage.removeItem(APK_DOWNLOAD_URL_KEY)
  } catch {
    /* storage unavailable */
  }
}
