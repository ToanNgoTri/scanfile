import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ghiNhatKy } from './nhat-ky'

/**
 * Tự nhận loại giấy tờ ở trang đầu để điền sẵn tên file ("DC01 ", "HK02 "…).
 *
 * OCR (tesseract.js, chạy offline, dữ liệu tiếng Việt ở tools/tessdata/vie.traineddata)
 * đọc ~1/3 trên của trang — nơi in "Mẫu HK02 ban hành…" và tiêu đề — rồi đối chiếu
 * BANG_MA bên dưới. Không đoán được thì trả null, người dùng tự gõ / bấm phím số.
 *
 * Gotcha tesseract.js 7: vùng `rectangle` rộng ĐÚNG bằng chiều ngang ảnh thì ra chữ rác
 * (đọc lệch cả trang) → luôn để rộng W - 1.
 */

const g = globalThis
// một worker dùng chung cả server (nạp dữ liệu ~1s), tự tắt khi rảnh lâu cho nhẹ máy
g.__ocr ??= { worker: null, hang: Promise.resolve(), tat: null, daDoc: new Map() }
const ocr = g.__ocr
const RANH_TAT = 10 * 60_000
const PHAN_TREN = 0.32

export function thuMucTessdata() {
  return join(/*turbopackIgnore: true*/ process.cwd(), 'tools', 'tessdata')
}

async function layWorker() {
  if (ocr.worker) return ocr.worker
  const thuMuc = thuMucTessdata()
  if (!existsSync(join(/*turbopackIgnore: true*/ thuMuc, 'vie.traineddata'))) {
    throw new Error(`Thiếu ${join(thuMuc, 'vie.traineddata')}`)
  }
  const { createWorker } = await import('tesseract.js')
  // cacheMethod none: không ghi bản sao dữ liệu ra thư mục đang chạy
  ocr.worker = await createWorker('vie', 1, { langPath: thuMuc, gzip: false, cacheMethod: 'none' })
  return ocr.worker
}

function henTat() {
  clearTimeout(ocr.tat)
  ocr.tat = setTimeout(() => {
    const w = ocr.worker
    ocr.worker = null
    w?.terminate().catch(() => {})
  }, RANH_TAT)
  ocr.tat.unref?.()
}

/** Kích thước ảnh JPEG (đọc khung SOF) hoặc PNG (IHDR). */
function kichThuoc(b) {
  if (b[0] === 0x89 && b[1] === 0x50) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }
  for (let i = 2; i + 9 < b.length; ) {
    if (b[i] !== 0xff) return null
    const m = b[i + 1]
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) }
    i += 2 + b.readUInt16BE(i + 2)
  }
  return null
}

/** Chữ thường hoá về KHÔNG DẤU, IN HOA, gộp khoảng trắng — để so khớp bền với lỗi OCR về dấu. */
export function khongDau(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'D')
    .toUpperCase()
    .replace(/\s+/g, ' ')
}

/**
 * Nhận theo TIÊU ĐỀ — thứ tự là độ ưu tiên. So trên chữ không dấu, IN HOA, đã bỏ hết
 * khoảng trắng và dấu câu (OCR hay dính chữ: "PHIEUDEXUAT", "BAN KHAINH^AN KHAU").
 * Rút từ 1.484 file đợt 2 (2026-12) mà người dùng đã đặt tên tay. Tên mã = cách người
 * dùng vẫn đặt.
 */
export const LUAT_TIEU_DE = [
  // B3 liệt kê cả "Phiếu đề xuất phê duyệt", "Tờ khai thay đổi…" → phải đứng trước chúng
  ['B3', /THONGKETAILIEU/],
  ['CT11', /DEXUATPHEDUYET/],
  ['DC01', /THUTHAPTHONGTINDANCU/],
  ['DC02', /CHINHSUATHONGTINDANCU/],
  ['PHIEU DE XUAT', /PHIEUDEXUAT/],
  // HK02 (2007/2014) và NK5 cùng tiêu đề "Phiếu báo thay đổi hộ khẩu, nhân khẩu";
  // HK02 có mục "người viết phiếu báo" / "Kính gửi" (NK5 thường bắt được qua "Mẫu: NK5")
  ['HK02', /NGUOIVIETPHIEUBAO|PHIEUBAOTHAYDOIHOKHAU.{0,60}KINHGUI|KINHGUI.{0,60}PHIEUBAOTHAYDOIHOKHAU/],
  ['NK5', /PHIEUBAOTHAYDOIHOKHAU/],
  ['HK04', /PHIEUTHONGTINTHAYDOI/],
  ['HK01', /TUDU14TUOI|DUNGCHONGUOITUDU/],
  ['NK1', /BANKHAINHANKHAU/],
  ['NK6A', /PHIEUXACMINHHOKHAU/],
  ['TRICH LUC KHAI TU', /TRICHLUCKHAITU/],
  // trích lục khai sinh người dùng cũng đặt GKS (đa số)
  ['GKS', /GIAYKHAISINH|TRICHLUCKHAISINH|NAMHAYNU/],
  ['GCN KET HON', /CHUNGNHANKETHON/],
  ['GIAY CHUNG TU', /GIAYCHUNGTU/],
  ['GIAY XAC NHAN NHA O', /XACNHA.{0,3}NHAO/],
  // biên lai thu tiền phạt có chữ "xử phạt" → xét trước quyết định
  ['BIEN LAI', /BIENLAI/],
  // quyết định xử phạt hay trích "căn cứ biên bản vi phạm…" → xét trước biên bản
  ['QDXPHC', /QUYETDINH.{0,12}XUPHAT|XUPHATVIPHAMHANHCHINH/],
  ['BBVPHC', /BIENBANVIPHAMHANHCHINH/],
  ['BBXM', /BIENBANXACMINH/],
  ['BAN TUONG TRINH', /BANTUONGTRINH/],
  ['BAN CAM KET', /BANCAMKET/],
  ['DON BAO MAT CMND', /BAOC?O?MATCMND/],
]

/**
 * Mã in trên mẫu ("Mẫu HK02 ban hành", "Mẫu: NK5", "NK 10"…) và số hợp lệ của từng
 * loại — chặn mã rác kiểu "CC21" đọc từ chữ khác.
 */
const MA_HOP_LE = {
  HK: (n) => n >= 1 && n <= 15,
  CT: (n) => n >= 1 && n <= 15,
  DC: (n) => n === 1 || n === 2,
  CC: (n) => n === 1 || n === 2,
  NK: (n) => n >= 1 && n <= 12,
}

/**
 * Tìm mã in trên mẫu. OCR hay đọc nhầm số thành chữ (0→O/D, 1→I/l/], 5→S, 2→Z, 8→B) và
 * "HK" thành "HIK" / "HI(" → sửa lại. HK/CT/DC/CC phải đủ 2 chữ số ("HK0" là đọc cụt);
 * NK có 1–2 chữ số + có thể thêm A/B (NK6A). Trả { ma, mau } — mau: có chữ "Mẫu" đứng trước.
 */
export function timMaIn(text) {
  const t = khongDau(text).replace(/\bH[I1][K(]?\s?(?=[0-9ODQIL])/g, 'HK')
  const so = (s) => s.replace(/[OQD]/g, '0').replace(/[IL|!\]]/g, '1').replace(/S/g, '5').replace(/Z/g, '2').replace(/B/g, '8')
  const re = /(MAU\s*(?:SO\s*)?:?\s*)?\b(HK|NK|CT|DC|CC)\s?-?\s?([0-9OQDILSZB|!\]]{1,2})([AB]?)(?![A-Z0-9])/g
  let tran = null
  for (const m of t.matchAll(re)) {
    const so2 = so(m[3])
    if (!/^\d+$/.test(so2)) continue
    if (m[2] !== 'NK' && so2.length !== 2) continue
    if (!MA_HOP_LE[m[2]](Number(so2))) continue
    const ma = m[2] + so2 + (m[2] === 'NK' ? m[4] : '')
    if (m[1]) return { ma, mau: true }
    tran ??= { ma, mau: false }
  }
  return tran
}

/**
 * Từ chữ OCR ra mã (hoặc null). Ưu tiên: mã có chữ "Mẫu" đứng trước → tiêu đề → mã
 * đứng trơ (giấy đề xuất hay nhắc tên mẫu khác, vd "…kèm HK01", nên mã trơ xếp sau).
 */
export function nhanMa(text) {
  const ma = timMaIn(text)
  if (ma?.mau) return ma.ma
  const k = khongDau(text).replace(/[^A-Z0-9]/g, '')
  for (const [ten, re] of LUAT_TIEU_DE) if (re.test(k)) return ten
  return ma?.ma ?? null
}

/** OCR phần trên của ảnh `file` → { ma, giay }. Kết quả nhớ theo đường dẫn ảnh. */
export function docMaAnh(file) {
  if (ocr.daDoc.has(file)) return ocr.daDoc.get(file)
  const viec = (ocr.hang = ocr.hang.then(async () => {
    clearTimeout(ocr.tat)
    const t0 = Date.now()
    try {
      const buf = await readFile(/*turbopackIgnore: true*/ file)
      const kt = kichThuoc(buf)
      if (!kt) return { ma: null }
      const w = await layWorker()
      const { data } = await w.recognize(buf, {
        rectangle: { left: 0, top: 0, width: kt.w - 1, height: Math.round(kt.h * PHAN_TREN) },
      })
      const ma = nhanMa(data.text)
      return { ma, giay: (Date.now() - t0) / 1000 }
    } finally {
      henTat()
    }
  }))
  const kq = viec.catch(async (e) => {
    ocr.daDoc.delete(file)
    await ghiNhatKy('nhận dạng mã lỗi:', e instanceof Error ? e.message : String(e))
    return { ma: null, loi: true }
  })
  ocr.hang = kq
  ocr.daDoc.set(file, kq)
  if (ocr.daDoc.size > 2000) ocr.daDoc.delete(ocr.daDoc.keys().next().value)
  return kq
}
