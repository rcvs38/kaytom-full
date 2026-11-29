import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Check, Languages, LockKeyhole, Zap } from 'lucide-react'
import { LANGUAGES, setLanguage } from '../i18n'
import type { Lang } from '../lib/types'
import { cn } from '../lib/utils'

export function WelcomeScreen({ onContinue }: { onContinue: () => void }) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<Lang>(() => (i18nLanguage() as Lang) ?? 'tr')

  const choose = (lang: Lang) => {
    setSelected(lang)
    setLanguage(lang)
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-welcome px-5 py-10 animate-fade-in">
      <div className="w-full max-w-lg">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-[26px] bg-brand-gradient text-3xl font-black tracking-tight text-white shadow-soft">
            K
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">{t('welcome.title')}</h1>
          <p className="mt-3 max-w-md text-sm leading-6 text-muted">{t('welcome.subtitle')}</p>
        </div>

        <div className="rounded-3xl border border-line bg-surface p-5 shadow-card sm:p-7">
          <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-muted">
            <Languages className="h-4 w-4 text-brand" />
            {t('welcome.chooseLanguage')}
          </div>
          <div className="grid gap-3">
            {LANGUAGES.map((language) => (
              <button
                key={language.code}
                type="button"
                onClick={() => choose(language.code)}
                className={cn(
                  'flex items-center gap-4 rounded-2xl border px-4 py-3.5 text-left transition-all',
                  selected === language.code
                    ? 'border-brand bg-brand/10 shadow-soft'
                    : 'border-line hover:border-brand/50 hover:bg-hoverbg',
                )}
              >
                <span className="text-2xl">{language.flag}</span>
                <span className="flex-1">
                  <span className="block font-semibold">{language.native}</span>
                  <span className="block text-xs text-muted">{language.label}</span>
                </span>
                <span
                  className={cn(
                    'flex h-6 w-6 items-center justify-center rounded-full border',
                    selected === language.code ? 'border-brand bg-brand text-white' : 'border-line',
                  )}
                >
                  {selected === language.code && <Check className="h-4 w-4" />}
                </span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setLanguage(selected)
              onContinue()
            }}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-brand-gradient px-5 py-3.5 font-semibold text-white shadow-soft transition hover:bg-brand-hover"
          >
            {t('welcome.continue')}
            <ArrowRight className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <div className="flex items-start gap-3 rounded-2xl border border-line bg-surface/60 p-4">
            <Zap className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
            <p className="text-xs leading-5 text-muted">{t('welcome.note')}</p>
          </div>
          <div className="flex items-start gap-3 rounded-2xl border border-line bg-surface/60 p-4">
            <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
            <p className="text-xs leading-5 text-muted">{t('welcome.privacy')}</p>
          </div>
        </div>
      </div>
    </div>
  )
}

function i18nLanguage(): string {
  return document.documentElement.lang || localStorage.getItem('kaytom_language') || 'tr'
}
