import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { chayLenh } from './may-scan/chay-lenh'
import { canNaps2 } from './may-scan/naps2'
import { ghiNhatKy } from './nhat-ky'
import { anhTrongPdf } from './pdf'

/**
 * File do máy scan / phần mềm của hãng (CaptureOnTouch…) hay ai đó chép vào thư
 * mục con — không phải app quét ra. App vẫn đọc được: tách từng trang thành ảnh
 * để đưa vào nháp, rồi gộp / tách / xoay / đổi tên như file quét bằng app.
 */
export const DUOI_NGOAI = /\.(pdf|jpe?g|png|tiff?|bmp)$/i

/**
 * Các file ngoài app trong thư mục con (và thư mục con của con, sâu 3 cấp).
 * `boQua`: tập đường dẫn tương đối (chữ thường) app đang quản lý — file đã lưu,
 * file chờ xoá — thì không tính. Trả về [{ rel, ten, thuMuc2, kichThuoc, sua }].
 */
export async function quetFileNgoai(thuMuc, boQua, thuMucAnh, tienTo = '', sau = 4) {
  if (sau <= 0) return []
  let ds
  try {
    ds = await readdir(join(/*turbopackIgnore: true*/ thuMuc, tienTo), { withFileTypes: true })
  } catch {
    return []
  }
  const ra = []
  for (const e of ds) {
    const rel = tienTo ? join(tienTo, e.name) : e.name
    if (e.isDirectory()) {
      if (!tienTo && e.name.toLowerCase() === thuMucAnh) continue
      ra.push(...(await quetFileNgoai(thuMuc, boQua, thuMucAnh, rel, sau - 1)))
      continue
    }
    if (!e.isFile() || !DUOI_NGOAI.test(e.name) || boQua.has(rel.toLowerCase())) continue
    const st = await stat(join(/*turbopackIgnore: true*/ thuMuc, rel)).catch(() => null)
    // file đang được phần mềm khác ghi dở (0 byte / vừa sửa < 2 giây) → lần sau mới tính
    if (!st || st.size === 0 || Date.now() - st.mtimeMs < 2000) continue
    ra.push({ rel, ten: basename(e.name, extname(e.name)), thuMuc2: tienTo, kichThuoc: st.size, sua: st.mtimeMs })
  }
  return ra.sort((a, b) => a.sua - b.sua)
}

/** dpi ghi trong ảnh (JFIF của JPG, pHYs của PNG); không có → null. */
export function dpiTrongAnh(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2
    while (i + 4 < buf.length && buf[i] === 0xff) {
      const m = buf[i + 1]
      const dai = buf.readUInt16BE(i + 2)
      if (m === 0xe0 && buf.toString('latin1', i + 4, i + 9) === 'JFIF\0') {
        const donVi = buf[i + 11]
        const x = buf.readUInt16BE(i + 12)
        if (x > 1 && donVi === 1) return x
        if (x > 1 && donVi === 2) return Math.round(x * 2.54)
        return null
      }
      if (m === 0xda) break
      i += 2 + dai
    }
    return null
  }
  if (buf[0] === 0x89 && buf[1] === 0x50) {
    const i = buf.indexOf('pHYs')
    if (i > 0 && buf[i + 12] === 1) return Math.round(buf.readUInt32BE(i + 4) * 0.0254) || null
  }
  return null
}

/**
 * Tách file ngoài thành ảnh từng trang: [{ buf, dpi, xoay, duoi }].
 *  - JPG / PNG: chính ảnh đó (không nén lại)
 *  - PDF mỗi trang đúng 1 ảnh JPG (app tạo, phần lớn PDF màu của máy scan): lấy nguyên byte
 *  - còn lại (PDF đen trắng CCITT/JBIG2, PDF nén lớp, PDF chữ, TIFF nhiều trang, BMP):
 *    NAPS2 (kèm Pdfium) vẽ lại thành JPG 300 dpi
 */
export async function layTrangNgoai(duong) {
  const duoi = extname(duong).toLowerCase()
  if (['.jpg', '.jpeg', '.png'].includes(duoi)) {
    const buf = await readFile(/*turbopackIgnore: true*/ duong)
    return [{ buf, dpi: dpiTrongAnh(buf) ?? 300, xoay: 0, duoi: duoi === '.png' ? '.png' : '.jpg' }]
  }
  if (duoi === '.pdf') {
    try {
      const trang = await anhTrongPdf(duong)
      if (trang.length && trang.every(Boolean)) return trang.map((t) => ({ ...t, duoi: '.jpg' }))
    } catch {
      /* PDF có mật khẩu / cấu trúc lạ → để NAPS2 thử */
    }
  }
  return veBangNaps2(duong)
}

async function veBangNaps2(duong) {
  let exe
  try {
    exe = canNaps2()
  } catch {
    throw new Error('Cần NAPS2 (có sẵn trong bản đóng gói) để đọc loại file này.')
  }
  const tam = await mkdtemp(join(tmpdir(), 'scanfile-nhap-'))
  try {
    // chép sang tên đơn giản: NAPS2 coi ";" là phân cách nhiều file và "[..]" là chọn trang
    const nguon = join(tam, 'nguon' + extname(duong).toLowerCase())
    await copyFile(duong, nguon)
    const ra = join(tam, 'ra')
    await mkdir(ra)
    const { ma, out, err } = await chayLenh(exe, ['-i', nguon, '-n', '0', '-o', join(ra, '$(nnnn).jpg'), '-f', '-v', '--jpegquality', '90'], {
      timeout: 5 * 60 * 1000,
    })
    const anh = (await readdir(ra)).filter((f) => /\.jpe?g$/i.test(f))
    anh.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    if (!anh.length) {
      ghiNhatKy('NAPS2 không đọc được file ngoài', { duong, ma }, '\n' + (out + '\n' + err).trim())
      throw new Error('Không đọc được file này (có mật khẩu hoặc bị hỏng?).')
    }
    const trang = []
    for (const f of anh) {
      const buf = await readFile(join(ra, f))
      trang.push({ buf, dpi: dpiTrongAnh(buf) ?? 300, xoay: 0, duoi: '.jpg' })
    }
    return trang
  } finally {
    await rm(tam, { recursive: true, force: true }).catch(() => {})
  }
}
