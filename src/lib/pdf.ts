import { PDFDocument, StandardFonts, degrees as rotateDegrees, rgb, type PDFPage } from 'pdf-lib'

export interface PdfResult {
  file: File
  pageCount: number
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('read_failed'))
    reader.readAsDataURL(file)
  })
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('image_failed'))
    image.src = src
  })
}

/** pdf-lib'in standart fontları Türkçe karakterleri desteklemez; PDF notu için ASCII'ye çevirir. */
export function safePdfText(value: string): string {
  const map: Record<string, string> = {
    ı: 'i', I: 'I', İ: 'I', ş: 's', Ş: 'S', ğ: 'g', Ğ: 'G',
    ü: 'u', Ü: 'U', ö: 'o', Ö: 'O', ç: 'c', Ç: 'C', â: 'a', Â: 'A',
  }
  return Array.from(value)
    .map((character) => map[character] ?? character)
    .filter((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) <= 255)
    .join('')
}

async function imageToJpegBytes(file: File): Promise<Uint8Array> {
  const dataUrl = await readAsDataUrl(file)
  const image = await loadImage(dataUrl)
  const maxSide = 2400
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight, 1))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('canvas_failed')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const jpeg = canvas.toDataURL('image/jpeg', 0.92)
  return base64ToBytes(jpeg.slice(jpeg.indexOf(',') + 1))
}

export async function createPdfDocument(files: File[]): Promise<PDFDocument> {
  const document = await PDFDocument.create()
  for (const file of files) {
    const name = file.name.toLocaleLowerCase()
    if (file.type === 'application/pdf' || name.endsWith('.pdf')) {
      const source = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true })
      const pages = await document.copyPages(source, source.getPageIndices())
      pages.forEach((page) => document.addPage(page))
      continue
    }
    if (file.type.startsWith('image/')) {
      const image = await document.embedJpg(await imageToJpegBytes(file))
      const page = document.addPage([image.width, image.height])
      page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height })
      continue
    }
    // Diğer belgeler için dosya adını içeren bir bilgi sayfası oluşturur.
    const page = document.addPage([595, 842])
    const font = await document.embedFont(StandardFonts.Helvetica)
    page.drawText(safePdfText(file.name).slice(0, 90), { x: 40, y: 780, size: 16, font, color: rgb(0.08, 0.15, 0.25) })
    page.drawText(safePdfText('KAYTOM - PDF'), { x: 40, y: 750, size: 10, font, color: rgb(0.4, 0.45, 0.5) })
  }
  return document
}

export async function addNoteToPdf(document: PDFDocument, note: string): Promise<void> {
  const text = safePdfText(note).trim()
  if (!text) return
  const font = await document.embedFont(StandardFonts.Helvetica)
  const pages = document.getPages()
  if (pages.length === 0) return
  pages.forEach((page: PDFPage, index: number) => {
    const { width } = page.getSize()
    page.drawText(`${index + 1}. ${text}`.slice(0, 160), {
      x: 32,
      y: 28,
      size: 9,
      font,
      color: rgb(0.25, 0.3, 0.36),
      maxWidth: width - 64,
    })
  })
}

export function rotatePdfPage(document: PDFDocument, index: number, degrees: number): void {
  const page = document.getPage(index)
  const current = page.getRotation().angle
  page.setRotation(rotateDegrees((current + degrees + 360) % 360))
}

export async function pdfToFile(document: PDFDocument, name: string): Promise<PdfResult> {
  const bytes = await document.save()
  const safeBytes = new Uint8Array(bytes.byteLength)
  safeBytes.set(bytes)
  const filename = name.toLowerCase().endsWith('.pdf') ? name : `${name}.pdf`
  return {
    file: new File([safeBytes], filename, { type: 'application/pdf' }),
    pageCount: document.getPageCount(),
  }
}
