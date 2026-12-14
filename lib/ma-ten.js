/**
 * Đặt tên file nhanh theo MÃ giấy tờ (DC01, HK02, GKS…) — dùng ở cả trình duyệt lẫn server,
 * nên không import gì của Node.
 *
 * Tên file người dùng đặt có dạng "<mã> <tên người>[ <số>]", vd "DC01 ANH", "DC02 HUONG 2".
 */

/** Mặc định: 10 mã hay gặp nhất đợt quét 2026-12 (dot 2), phím 1 2 … 9 0. */
export const MA_NHANH_MAC_DINH = 'DC01, HK02, DC02, GKS, PHIEU DE XUAT, HK01, CC02, HK04, NK10, NK1'

/**
 * Nhóm phím, mỗi nhóm 10 mã theo hàng số 1…9, 0: không giữ gì / giữ Shift / giữ Alt
 * → tối đa 30 mã (người dùng 2026-12-13 muốn nhiều hơn 10). Vị trí i: nhóm = i / 10.
 */
export const NHOM_PHIM = [
  { ten: '', ngan: '' },
  { ten: 'Shift+', ngan: '⇧' },
  { ten: 'Alt+', ngan: 'Alt ' },
]
export const SO_MA_NHANH = NHOM_PHIM.length * 10

/**
 * "DC01, HK02, …" → đúng SO_MA_NHANH ô theo phím 1…9, 0, Shift+1…0, Alt+1…0. Ô để trống
 * giữ chỗ ('') để phím sau không bị dồn lên: "DC01, , DC02" = phím 1 DC01, phím 2 trống, phím 3 DC02.
 */
export function dsMaNhanh(s, { tho = false } = {}) {
  const ra = String(s ?? '')
    .split(',')
    // tho: cho bảng đang gõ — giữ khoảng trắng cuối, không thì gõ "PHIEU DE" mất dấu cách vừa gõ
    .map((x) => (tho ? x.trimStart() : x.trim().replace(/\s+/g, ' ')))
    .slice(0, SO_MA_NHANH)
  while (ra.length < SO_MA_NHANH) ra.push('')
  return ra
}

/** Ngược lại dsMaNhanh: các ô → chuỗi lưu cấu hình (dấu phẩy trong mã đổi thành khoảng trắng). */
export function ghepMaNhanh(ds) {
  const ra = ds.map((x) => String(x ?? '').replace(/,/g, ' '))
  while (ra.length && !ra[ra.length - 1].trim()) ra.pop()
  return ra.join(', ')
}

/** Gợi ý khi chỉnh bảng mã nhanh: các tên hay gặp ở đợt 2 + tên app tự nhận dạng được (lib/nhan-dang.js). */
export const MA_GOI_Y = [
  'DC01', 'DC02', 'CC01', 'CC02', 'HK01', 'HK02', 'HK03', 'HK04', 'HK07', 'CT01', 'CT10', 'CT11',
  'NK1', 'NK5', 'NK6A', 'NK10', 'GKS', 'CMND', 'B3', 'PHIEU DE XUAT', 'BANG KE', 'BIEN LAI',
  'GCN KET HON', 'GIAY XAC NHAN NHA O', 'GIAY CHUNG TU', 'TRICH LUC KHAI TU', 'QDXPHC', 'BBVPHC', 'BBXM',
  'BAN TUONG TRINH', 'BAN CAM KET', 'DON BAO MAT CMND',
]

/**
 * Sự kiện phím → vị trí trong danh sách (-1 nếu không phải phím mã): 1…9 → 0…8, 0 → 9;
 * giữ Shift cộng 10, giữ Alt cộng 20. Đọc theo e.code (Shift+1 ra key "!") — hàng số
 * trên bàn phím; bàn phím số bên phải chỉ dùng cho nhóm không giữ gì (Alt+số bên phải là
 * cách gõ ký tự Alt-code của Windows, Shift+số bên phải thành phím di chuyển).
 */
export function viTriPhim(e) {
  if (e.ctrlKey || e.metaKey || (e.shiftKey && e.altKey)) return -1
  const m = /^Digit(\d)$/.exec(e.code ?? '') ?? (!e.shiftKey && !e.altKey && /^Numpad(\d)$/.exec(e.code ?? ''))
  const so = m ? m[1] : !e.shiftKey && !e.altKey && /^\d$/.test(e.key ?? '') ? e.key : null
  if (so === null) return -1
  const nhom = e.altKey ? 2 : e.shiftKey ? 1 : 0
  return nhom * 10 + (so === '0' ? 9 : Number(so) - 1)
}
/** Vị trí → tên phím: "1", "0", "Shift+3", "Alt+0" (ngan: "⇧3", "Alt 0"). */
export function phimCua(i, { ngan = false } = {}) {
  const n = NHOM_PHIM[Math.floor(i / 10)] ?? NHOM_PHIM[0]
  const so = i % 10 === 9 ? '0' : String((i % 10) + 1)
  return (ngan ? n.ngan : n.ten) + so
}

/** Tên app tự đặt (scan-0001…), tức người dùng chưa sửa. */
export function laTenMacDinh(ten, tienTo) {
  const t = String(tienTo || 'scan').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^${t}-\\d{4,}$`, 'i').test(String(ten ?? ''))
}

/** Tách "DC02 HUONG 2" theo danh sách mã → { ma: 'DC02', nguoi: 'HUONG' }. Không khớp mã nào → null. */
export function tachTen(ten, dsMa) {
  const t = String(ten ?? '').trim().replace(/\s+/g, ' ')
  const T = t.toUpperCase()
  // mã dài trước: "NK10" phải thắng "NK1"
  const ma = dsMa.filter(Boolean).sort((a, b) => b.length - a.length).find((m) => T === m.toUpperCase() || T.startsWith(m.toUpperCase() + ' '))
  if (!ma) return null
  const nguoi = t.slice(ma.length).trim().replace(/ \d+$/, '').trim()
  return { ma: t.slice(0, ma.length), nguoi }
}

/**
 * Tên người đã gặp trong các file của thư mục (mới dùng trước) — để gợi ý khi gõ
 * "DC01 " ở file sau. Mã nhận theo danh sách mã nhanh + dạng chung CHỮ+SỐ (CT01, NK6A…).
 */
export function dsNguoi(dsTen, dsMa) {
  const ra = []
  for (const ten of dsTen) {
    const r = tachTen(ten, dsMa) ?? tachTen(ten, [String(ten).match(/^[A-Za-z]{1,4}\d{1,2}[A-Za-z]?(?= )/)?.[0]].filter(Boolean))
    const n = r?.nguoi
    if (n && !/^\d+$/.test(n) && !ra.some((x) => x.toUpperCase() === n.toUpperCase())) ra.push(n)
  }
  return ra
}
