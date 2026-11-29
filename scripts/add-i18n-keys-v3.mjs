import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const LOCALES = join(ROOT, 'src', 'i18n', 'locales')

const additions = {
  tr: {
    chat: {
      recordingHint: 'Basılı tutarak kayıt yapın; bırakınca gönderilir.',
    },
    translate: {
      title: 'Dil & Çeviri Ayarları',
      targetLanguage: 'Hedef dil',
      autoTranslate: 'Gelen Mesajları Otomatik Çevir',
      autoRead: 'Gelen Mesajları Otomatik Sesli Oku',
      readSpeed: 'Okuma Hızı',
      slow: 'Yavaş',
      normal: 'Normal',
      fast: 'Hızlı',
      freeNote: 'Ücretsiz çeviri · İnternet yoksa orijinal metin gösterilir',
      translating: 'Çevriliyor...',
      readAloud: 'Sesli Oku',
      stopRead: 'Durdur',
      dictate: 'Sesli Dikte & Çeviri',
      dictating: 'Dinleniyor...',
      dictateHint: 'Konuşun; yazıya dökülüp hedef dile çevrilsin.',
      dictateDone: 'Sesli dikte gönderildi.',
      dictateFailed: 'Sesli dikte başlatılamadı.',
      noSpeech: 'Konuşma algılanamadı.',
      micTitle: 'Mikrofon izni',
      micBody: 'Sesli mesaj ve sesli dikte için mikrofon erişimi gerekiyor. Devam edip açılan pencerede "İzin Ver" seçeneğini onaylayın.',
      micAllow: 'Devam Et',
      micCancel: 'Vazgeç',
      cancelRecording: 'İptal Et',
      sendRecording: 'Gönder',
    },
  },
  en: {
    chat: {
      recordingHint: 'Hold to record; release to send.',
    },
    translate: {
      title: 'Language & Translation Settings',
      targetLanguage: 'Target language',
      autoTranslate: 'Auto-Translate Incoming Messages',
      autoRead: 'Auto Read Incoming Messages Aloud',
      readSpeed: 'Reading Speed',
      slow: 'Slow',
      normal: 'Normal',
      fast: 'Fast',
      freeNote: 'Free translation · Original text is shown when offline',
      translating: 'Translating...',
      readAloud: 'Read aloud',
      stopRead: 'Stop',
      dictate: 'Voice Dictation & Translate',
      dictating: 'Listening...',
      dictateHint: 'Speak; your words will be transcribed and translated.',
      dictateDone: 'Voice dictation sent.',
      dictateFailed: 'Voice dictation could not be started.',
      noSpeech: 'No speech detected.',
      micTitle: 'Microphone permission',
      micBody: 'Voice messages and dictation need microphone access. Continue and choose "Allow" in the permission dialog.',
      micAllow: 'Continue',
      micCancel: 'Cancel',
      cancelRecording: 'Cancel',
      sendRecording: 'Send',
    },
  },
  de: {
    chat: {
      recordingHint: 'Zum Aufnehmen gedrückt halten, zum Senden loslassen.',
    },
    translate: {
      title: 'Sprach- & Übersetzungseinstellungen',
      targetLanguage: 'Zielsprache',
      autoTranslate: 'Eingehende Nachrichten automatisch übersetzen',
      autoRead: 'Eingehende Nachrichten automatisch vorlesen',
      readSpeed: 'Lesegeschwindigkeit',
      slow: 'Langsam',
      normal: 'Normal',
      fast: 'Schnell',
      freeNote: 'Kostenlose Übersetzung · Ohne Internet wird der Originaltext angezeigt',
      translating: 'Wird übersetzt...',
      readAloud: 'Vorlesen',
      stopRead: 'Stopp',
      dictate: 'Sprachdiktat & Übersetzung',
      dictating: 'Wird gehört...',
      dictateHint: 'Sprechen Sie; Ihre Worte werden erkannt und übersetzt.',
      dictateDone: 'Sprachdiktat gesendet.',
      dictateFailed: 'Sprachdiktat konnte nicht gestartet werden.',
      noSpeech: 'Keine Sprache erkannt.',
      micTitle: 'Mikrofonberechtigung',
      micBody: 'Sprachnachrichten und Diktat benötigen Mikrofonzugriff. Fahren Sie fort und wählen Sie im Dialog "Zulassen".',
      micAllow: 'Weiter',
      micCancel: 'Abbrechen',
      cancelRecording: 'Abbrechen',
      sendRecording: 'Senden',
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
