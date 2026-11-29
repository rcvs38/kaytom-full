import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const LOCALES = join(ROOT, 'src', 'i18n', 'locales')

const additions = {
  tr: {
    call: {
      addParticipant: 'Katılımcı ekle',
      addParticipantTitle: 'Aramaya kişi ekle',
      noCandidates: 'Eklenebilecek kişi kalmadı',
      participantAdded: '{{name}} aramaya eklendi.',
      addToChat: 'Seçilenleri sohbete de ekle',
      inviteFailed: 'Katılımcı eklenemedi.',
      onlyGroup: 'Katılımcı eklemek için grup araması gerekir.',
    },
    chat: {
      camera: 'Kamera',
      cameraPhoto: 'Fotoğraf çek',
      cameraVideo: 'Video çek',
      captionHint: 'Fotoğrafa açıklama ekle...',
      captionSent: 'Fotoğraf açıklamayla gönderildi.',
      pdfEdit: 'PDF olarak düzenle',
      pdfButton: 'PDF',
    },
    qr: {
      title: 'QR kod',
      subtitle: 'APK kurulumunu paylaşın veya kişi kartınızı başka telefona aktarın.',
      tabInstall: 'APK indirme',
      tabContact: 'Kişi ekleme',
      downloadUrl: 'İndirme bağlantısı',
      downloadUrlHint: 'APK dosyanızın her cihazdan erişilebilir URL adresini girin. Örnek: https://ornek.com/KAYTOM.apk',
      downloadUrlSaved: 'Bağlantı kaydedildi.',
      installQr: 'Kurulum QR kodu',
      installHint: 'Telefonunuzun kamerasıyla bu kodu okutup indirmeyi başlatın.',
      openLink: 'Bağlantıyı aç',
      copyLink: 'Bağlantıyı kopyala',
      noLink: 'Önce geçerli bir indirme bağlantısı girin.',
      myContact: 'Kişi kartım',
      contactHint: 'Bu kodu başka telefon okutursa kişilerinize eklenebilirsiniz.',
      copyContact: 'Kişi kodunu kopyala',
      scan: 'QR tara',
      scanHint: 'Kamera desteklenmiyorsa QR içeriğini aşağıya yapıştırın.',
      pastePayload: 'QR içeriği',
      importContact: 'Kişiyi ekle',
      imported: 'Kişi eklendi.',
      invalid: 'Bu QR içeriği KAYTOM kişi kodu değil.',
      scanUnavailable: 'Bu tarayıcı kamera ile QR taramayı desteklemiyor. İçeriği yapıştırın.',
      cameraDenied: 'Kamera izni verilmedi.',
      cameraStarting: 'Kamera başlatılıyor...',
      stopScan: 'Taramayı durdur',
    },
    privacy: {
      section: 'Gizlilik ve kişiler',
      blockedUsers: 'Engellenen kişiler',
      contacts: 'Kişiler',
      appUsers: 'Uygulama kullanıcıları',
      noBlocked: 'Engellenen kişi yok.',
      noContacts: 'Kişi yok.',
      block: 'Engelle',
      unblock: 'Engeli kaldır',
      delete: 'Sil',
      blocked: 'Engelli',
      blockConfirm: '{{name}} engellensin mi? Mesaj ve aramaları durdurulur.',
      unblockConfirm: '{{name}} kişisinin engeli kaldırılsın mı?',
      deleteConfirm: '{{name}} kişisi silinsin mi?',
      blockedChanged: 'Engel durumu güncellendi.',
      deleted: 'Kişi silindi.',
      cannotMessage: 'Engellenen kişiye mesaj gönderemezsiniz.',
      cannotCall: 'Engellenen kişiyle arama yapamazsınız.',
    },
    pdf: {
      title: 'PDF düzenleyici',
      pages: 'Sayfalar',
      page: 'Sayfa {{count}}',
      pageCount: '{{count}} sayfa',
      rotateLeft: 'Sola çevir',
      rotateRight: 'Sağa çevir',
      removePage: 'Sayfayı sil',
      note: 'PDF notu',
      notePlaceholder: 'Her sayfaya eklenecek not...',
      addNote: 'Not ekle',
      noteAdded: 'Not eklendi.',
      caption: 'Açıklama',
      send: 'PDF gönder',
      error: 'PDF oluşturulamadı.',
    },
    media: {
      share: 'Paylaş / uygulamayla aç',
      print: 'Yazdır',
    },
  },
  en: {
    call: {
      addParticipant: 'Add participant',
      addParticipantTitle: 'Add someone to the call',
      noCandidates: 'Nobody left to add',
      participantAdded: '{{name}} joined the call.',
      addToChat: 'Also add selected people to the chat',
      inviteFailed: 'The participant could not be added.',
      onlyGroup: 'Adding participants requires a group call.',
    },
    chat: {
      camera: 'Camera',
      cameraPhoto: 'Take photo',
      cameraVideo: 'Record video',
      captionHint: 'Add a caption...',
      captionSent: 'Photo sent with a caption.',
      pdfEdit: 'Edit as PDF',
      pdfButton: 'PDF',
    },
    qr: {
      title: 'QR code',
      subtitle: 'Share the APK installer or transfer your contact card to another phone.',
      tabInstall: 'APK download',
      tabContact: 'Add contact',
      downloadUrl: 'Download URL',
      downloadUrlHint: 'Enter a URL for your APK that every device can reach. Example: https://example.com/KAYTOM.apk',
      downloadUrlSaved: 'Link saved.',
      installQr: 'Installer QR code',
      installHint: 'Scan this code with your phone camera to start the download.',
      openLink: 'Open link',
      copyLink: 'Copy link',
      noLink: 'Enter a valid download link first.',
      myContact: 'My contact card',
      contactHint: 'When another phone scans this code, your contact can be added.',
      copyContact: 'Copy contact code',
      scan: 'Scan QR',
      scanHint: 'If the camera is not supported, paste the QR content below.',
      pastePayload: 'QR content',
      importContact: 'Add contact',
      imported: 'Contact added.',
      invalid: 'This QR content is not a KAYTOM contact code.',
      scanUnavailable: 'This browser does not support camera QR scanning. Paste the content instead.',
      cameraDenied: 'Camera permission was denied.',
      cameraStarting: 'Starting camera...',
      stopScan: 'Stop scanning',
    },
    privacy: {
      section: 'Privacy and contacts',
      blockedUsers: 'Blocked people',
      contacts: 'Contacts',
      appUsers: 'App users',
      noBlocked: 'No blocked people.',
      noContacts: 'No contacts.',
      block: 'Block',
      unblock: 'Unblock',
      delete: 'Delete',
      blocked: 'Blocked',
      blockConfirm: 'Block {{name}}? Messages and calls will be stopped.',
      unblockConfirm: 'Unblock {{name}}?',
      deleteConfirm: 'Delete the contact {{name}}?',
      blockedChanged: 'Block state updated.',
      deleted: 'Contact deleted.',
      cannotMessage: 'You cannot message a blocked person.',
      cannotCall: 'You cannot call a blocked person.',
    },
    pdf: {
      title: 'PDF editor',
      pages: 'Pages',
      page: 'Page {{count}}',
      pageCount: '{{count}} pages',
      rotateLeft: 'Rotate left',
      rotateRight: 'Rotate right',
      removePage: 'Remove page',
      note: 'PDF note',
      notePlaceholder: 'Note to add to every page...',
      addNote: 'Add note',
      noteAdded: 'Note added.',
      caption: 'Caption',
      send: 'Send PDF',
      error: 'Could not create PDF.',
    },
    media: {
      share: 'Share / open with',
      print: 'Print',
    },
  },
  de: {
    call: {
      addParticipant: 'Teilnehmer hinzufügen',
      addParticipantTitle: 'Jemanden zum Anruf hinzufügen',
      noCandidates: 'Keine weiteren Personen verfügbar',
      participantAdded: '{{name}} wurde zum Anruf hinzugefügt.',
      addToChat: 'Ausgewählte auch zum Chat hinzufügen',
      inviteFailed: 'Der Teilnehmer konnte nicht hinzugefügt werden.',
      onlyGroup: 'Teilnehmer können nur bei Gruppenanrufen hinzugefügt werden.',
    },
    chat: {
      camera: 'Kamera',
      cameraPhoto: 'Foto aufnehmen',
      cameraVideo: 'Video aufnehmen',
      captionHint: 'Bildunterschrift hinzufügen...',
      captionSent: 'Foto mit Bildunterschrift gesendet.',
      pdfEdit: 'Als PDF bearbeiten',
      pdfButton: 'PDF',
    },
    qr: {
      title: 'QR-Code',
      subtitle: 'APK-Installer teilen oder Ihre Kontaktkarte auf ein anderes Telefon übertragen.',
      tabInstall: 'APK-Download',
      tabContact: 'Kontakt hinzufügen',
      downloadUrl: 'Download-URL',
      downloadUrlHint: 'Geben Sie eine URL für Ihre APK ein, die jedes Gerät erreichen kann. Beispiel: https://beispiel.de/KAYTOM.apk',
      downloadUrlSaved: 'Link gespeichert.',
      installQr: 'Installations-QR-Code',
      installHint: 'Scannen Sie diesen Code mit der Kamera Ihres Telefons, um den Download zu starten.',
      openLink: 'Link öffnen',
      copyLink: 'Link kopieren',
      noLink: 'Geben Sie zuerst einen gültigen Download-Link ein.',
      myContact: 'Meine Kontaktkarte',
      contactHint: 'Wenn ein anderes Telefon diesen Code scannt, kann Ihr Kontakt hinzugefügt werden.',
      copyContact: 'Kontaktcode kopieren',
      scan: 'QR scannen',
      scanHint: 'Wenn die Kamera nicht unterstützt wird, fügen Sie den QR-Inhalt unten ein.',
      pastePayload: 'QR-Inhalt',
      importContact: 'Kontakt hinzufügen',
      imported: 'Kontakt hinzugefügt.',
      invalid: 'Dieser QR-Inhalt ist kein KAYTOM-Kontaktcode.',
      scanUnavailable: 'Dieser Browser unterstützt kein QR-Scannen mit der Kamera. Fügen Sie den Inhalt ein.',
      cameraDenied: 'Kameraberechtigung wurde verweigert.',
      cameraStarting: 'Kamera wird gestartet...',
      stopScan: 'Scanning beenden',
    },
    privacy: {
      section: 'Datenschutz und Kontakte',
      blockedUsers: 'Blockierte Personen',
      contacts: 'Kontakte',
      appUsers: 'App-Benutzer',
      noBlocked: 'Keine blockierten Personen.',
      noContacts: 'Keine Kontakte.',
      block: 'Blockieren',
      unblock: 'Entblocken',
      delete: 'Löschen',
      blocked: 'Blockiert',
      blockConfirm: '{{name}} blockieren? Nachrichten und Anrufe werden gestoppt.',
      unblockConfirm: 'Blockierung von {{name}} aufheben?',
      deleteConfirm: 'Kontakt {{name}} löschen?',
      blockedChanged: 'Blockierungsstatus aktualisiert.',
      deleted: 'Kontakt gelöscht.',
      cannotMessage: 'Sie können einer blockierten Person keine Nachricht senden.',
      cannotCall: 'Sie können eine blockierte Person nicht anrufen.',
    },
    pdf: {
      title: 'PDF-Editor',
      pages: 'Seiten',
      page: 'Seite {{count}}',
      pageCount: '{{count}} Seiten',
      rotateLeft: 'Nach links drehen',
      rotateRight: 'Nach rechts drehen',
      removePage: 'Seite löschen',
      note: 'PDF-Notiz',
      notePlaceholder: 'Notiz für jede Seite...',
      addNote: 'Notiz hinzufügen',
      noteAdded: 'Notiz hinzugefügt.',
      caption: 'Beschriftung',
      send: 'PDF senden',
      error: 'PDF konnte nicht erstellt werden.',
    },
    media: {
      share: 'Teilen / öffnen mit',
      print: 'Drucken',
    },
  },
}

function merge(target, source) {
  Object.entries(source).forEach(([key, value]) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      target[key] = merge(target[key] && typeof target[key] === 'object' ? target[key] : {}, value)
    } else {
      target[key] = value
    }
  })
  return target
}

function flatten(object, prefix = '') {
  return Object.entries(object).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return value && typeof value === 'object' && !Array.isArray(value) ? flatten(value, path) : [path]
  })
}

const keysByLocale = {}
for (const lang of ['tr', 'de', 'en']) {
  const path = join(LOCALES, `${lang}.json`)
  const data = JSON.parse(readFileSync(path, 'utf8'))
  // Uygulama kilidi / şifre bölümü kaldırıldı; eski anahtarları temizle.
  delete data.appLock
  merge(data, additions[lang])
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`)
  keysByLocale[lang] = flatten(data).sort()
}

const reference = keysByLocale.en.join('\n')
for (const lang of ['tr', 'de']) {
  if (keysByLocale[lang].join('\n') !== reference) {
    const missing = keysByLocale.en.filter((key) => !keysByLocale[lang].includes(key))
    const extra = keysByLocale[lang].filter((key) => !keysByLocale.en.includes(key))
    throw new Error(`Locale ${lang} differs: missing=${missing.join(',')} extra=${extra.join(',')}`)
  }
}
console.log(`Locale keys synchronized: ${keysByLocale.en.length} keys in TR/DE/EN.`)
