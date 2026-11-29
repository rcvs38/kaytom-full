import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, FileText, Printer, RotateCcw, RotateCw, Send, Share2, StickyNote, Trash2 } from 'lucide-react'
import type { PDFDocument } from 'pdf-lib'
import { addNoteToPdf, createPdfDocument, pdfToFile, rotatePdfPage } from '../lib/pdf'
import { downloadBlob, printFile, shareFile } from '../lib/share'
import { Modal } from './Modal'
import { useToast } from './Toast'

interface Props {
  open: boolean
  files: File[]
  onClose: () => void
  onSend: (file: File, caption: string) => void
}

export function PdfEditor({ open, files, onClose, onSend }: Props) {
  const { t } = useTranslation()
  const { show } = useToast()
  const [document, setDocument] = useState<PDFDocument | null>(null)
  const [version, setVersion] = useState(0)
  const [note, setNote] = useState('')
  const [caption, setCaption] = useState('')
  const [busy, setBusy] = useState(false)

  const fileKey = useMemo(() => files.map((file) => `${file.name}:${file.size}:${file.lastModified}`).join('|'), [files])
  const baseName = files[0]?.name.replace(/\.[^.]+$/, '') || 'KAYTOM'
  const filename = `${baseName}-kaytom.pdf`

  useEffect(() => {
    let cancelled = false
    if (!open || files.length === 0) return
    setBusy(true)
    void createPdfDocument(files)
      .then((created) => {
        if (cancelled) return
        setDocument(created)
        setVersion((value) => value + 1)
      })
      .catch(() => {
        if (!cancelled) show(t('pdf.error'), 'error')
      })
      .finally(() => {
        if (!cancelled) setBusy(false)
      })
    return () => {
      cancelled = true
    }
    // fileKey dosya içeriğini temsil eder; referans değişiminde yeniden oluşturmaz.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, fileKey])

  const pageCount = document?.getPageCount() ?? 0
  const pages = Array.from({ length: pageCount }, (_, index) => index)
  const refresh = () => setVersion((value) => value + 1)

  const buildFile = async () => {
    if (!document) throw new Error('no_document')
    return pdfToFile(document, filename)
  }

  const addNote = () => {
    if (!document || !note.trim()) return
    setBusy(true)
    void addNoteToPdf(document, note)
      .then(() => {
        setCaption((previous) => (previous ? `${previous} ${note.trim()}` : note.trim()))
        setNote('')
        refresh()
        show(t('pdf.noteAdded'), 'success')
      })
      .catch(() => show(t('pdf.error'), 'error'))
      .finally(() => setBusy(false))
  }

  const action = async (kind: 'send' | 'download' | 'share' | 'print') => {
    if (!document) return
    setBusy(true)
    try {
      const result = await buildFile()
      if (kind === 'send') {
        onSend(result.file, caption)
        onClose()
      } else if (kind === 'download') {
        downloadBlob(result.file, result.file.name)
      } else if (kind === 'share') {
        await shareFile(result.file, caption || result.file.name)
      } else {
        await printFile(result.file, caption || result.file.name)
      }
    } catch {
      show(t('pdf.error'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t('pdf.title')} wide>
      <p className="mb-3 text-xs text-muted">
        {files.map((file) => file.name).join(' · ')} — {t('pdf.pageCount', { count: pageCount })}
      </p>

      {busy && !document && (
        <div className="py-10 text-center text-sm text-muted">{t('common.loading')}</div>
      )}

      {document && (
        <>
          <div className="mb-4 rounded-2xl border border-line bg-hoverbg p-2" data-version={version}>
            <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wide text-muted">{t('pdf.pages')}</p>
            <div className="max-h-48 space-y-1 overflow-y-auto">
              {pages.map((index) => {
                const angle = document.getPage(index).getRotation().angle
                return (
                  <div key={`${index}-${version}`} className="flex items-center gap-2 rounded-xl bg-surface px-2 py-1.5">
                    <FileText className="h-4 w-4 shrink-0 text-brand" />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium">
                      {t('pdf.page', { count: index + 1 })} · {angle}°
                    </span>
                    <button type="button" className="icon-btn h-8 w-8" title={t('pdf.rotateLeft')} onClick={() => { rotatePdfPage(document, index, -90); refresh() }}>
                      <RotateCcw className="h-4 w-4" />
                    </button>
                    <button type="button" className="icon-btn h-8 w-8" title={t('pdf.rotateRight')} onClick={() => { rotatePdfPage(document, index, 90); refresh() }}>
                      <RotateCw className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn h-8 w-8 text-rose-500 disabled:opacity-30"
                      title={t('pdf.removePage')}
                      disabled={pageCount <= 1}
                      onClick={() => { document.removePage(index); refresh() }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="mb-4">
            <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-muted">
              <StickyNote className="h-3.5 w-3.5" /> {t('pdf.note')}
            </label>
            <div className="flex gap-2">
              <input
                className="input flex-1"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder={t('pdf.notePlaceholder')}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    addNote()
                  }
                }}
              />
              <button type="button" className="btn-ghost border border-line" disabled={busy || !note.trim()} onClick={addNote}>
                {t('pdf.addNote')}
              </button>
            </div>
            {caption && <p className="mt-2 text-[11px] text-muted">{t('pdf.caption')}: <span className="text-ink">{caption}</span></p>}
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <button type="button" disabled={busy} onClick={() => void action('send')} className="btn-primary justify-center">
              <Send className="h-4 w-4" /> {t('pdf.send')}
            </button>
            <button type="button" disabled={busy} onClick={() => void action('download')} className="btn-ghost justify-center border border-line">
              <Download className="h-4 w-4" /> {t('media.download')}
            </button>
            <button type="button" disabled={busy} onClick={() => void action('share')} className="btn-ghost justify-center border border-line">
              <Share2 className="h-4 w-4" /> {t('media.share')}
            </button>
            <button type="button" disabled={busy} onClick={() => void action('print')} className="btn-ghost justify-center border border-line">
              <Printer className="h-4 w-4" /> {t('media.print')}
            </button>
          </div>
        </>
      )}
    </Modal>
  )
}
