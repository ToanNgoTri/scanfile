import { readFile, writeFile, rename } from 'node:fs/promises'
import { degrees, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'

/**
 * Ghép các trang ({ duong, dpi } — ảnh JPG/PNG) thành PDF, mỗi ảnh một trang
 * đúng khổ thật: kích thước trang = số pixel × 72 / dpi, nên A4 quét 300dpi
 * ra đúng A4.
 */
export async function pdfBytes(trang) {
  const pdf = await PDFDocument.create()
  for (const { duong, dpi = 300, xoay = 0 } of trang) {
    const buf = await readFile(/*turbopackIgnore: true*/ duong)
    const laPng = buf[0] === 0x89 && buf[1] === 0x50
    const anh = laPng ? await pdf.embedPng(buf) : await pdf.embedJpg(buf)
    const w = (anh.width * 72) / dpi
    const h = (anh.height * 72) / dpi
    const p = pdf.addPage([w, h])
    p.drawImage(anh, { x: 0, y: 0, width: w, height: h })
    // /Rotate: trình xem PDF nào cũng hiểu, ảnh gốc không phải nén lại → không mờ thêm
    if (xoay) p.setRotation(degrees(xoay))
  }
  return pdf.save()
}

/**
 * Lấy lại ảnh JPG gốc của từng trang trong PDF do pdfBytes() tạo (embedJpg giữ
 * nguyên byte JPG, không nén lại) — để Hoàn tác bước Lưu / Sửa lại file đã lưu
 * dù ảnh đã bị xoá. Mỗi trang → { buf, dpi, xoay }; trang không phải JPG (PNG
 * của máy giả lập) → null.
 */
export async function anhTrongPdf(duong) {
  const pdf = await PDFDocument.load(await readFile(/*turbopackIgnore: true*/ duong))
  const DCT = PDFName.of('DCTDecode')
  return pdf.getPages().map((p) => {
    const xo = p.node.Resources()?.lookup(PDFName.of('XObject'), PDFDict)
    // trang ghép từ nhiều ảnh (PDF nén lớp của phần mềm hãng…) → không lấy được 1 ảnh gốc
    const soAnh = [...(xo?.entries() ?? [])].filter(([, ref]) => {
      const s = pdf.context.lookup(ref)
      return s?.dict?.get(PDFName.of('Subtype')) === PDFName.of('Image')
    }).length
    if (soAnh !== 1) return null
    for (const [, ref] of xo?.entries() ?? []) {
      const s = pdf.context.lookup(ref)
      if (!(s instanceof PDFRawStream) || s.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue
      const f = s.dict.get(PDFName.of('Filter'))
      if (f !== DCT && !(f instanceof PDFArray && f.size() === 1 && f.get(0) === DCT)) continue
      // pdfBytes đặt trang = số pixel × 72 / dpi → tính ngược ra dpi
      const rong = s.dict.get(PDFName.of('Width'))?.asNumber?.() ?? 0
      const dpi = rong ? Math.round((rong * 72) / p.getSize().width) : 300
      return { buf: Buffer.from(s.contents), dpi, xoay: ((p.getRotation().angle % 360) + 360) % 360 }
    }
    return null
  })
}

/** Ghi ra file tạm rồi rename để không bao giờ để lại PDF ghi dở. */
export async function taoPdf(trang, fileRa) {
  const tam = fileRa + '.dang-ghi'
  await writeFile(tam, await pdfBytes(trang))
  await rename(tam, fileRa)
}
