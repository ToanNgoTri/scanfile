/**
 * Đặt tên file nhanh theo MÃ giấy tờ (DC01, HK02, GKS…) — dùng ở cả trình duyệt lẫn server,
 * nên không import gì của Node.
 *
 * Tên file người dùng đặt có dạng "<mã> <tên người>[ <số>]", vd "DC01 ANH", "DC02 HUONG 2".
 */

/** Mặc định: 10 mã hay gặp nhất đợt quét 2026-12 (dot 2), phím 1 2 … 9 0. */
export const MA_NHANH_MAC_DINH = 'DC01, HK02, DC02, GKS, PHIEU DE XUAT, HK01, CC02, HK04, NK10, NK1'

/**
 * "DC01, HK02, …" → đúng 10 ô theo phím 1…9 rồi 0. Ô để trống giữ chỗ ('') để phím sau
 * không bị dồn lên: "DC01, , DC02" = phím 1 DC01, phím 2 trống, phím 3 DC02.
 */
export function dsMaNhanh(s, { tho = false } = {}) {
  const ra = String(s ?? '')
    .split(',')
    // tho: cho bảng đang gõ — giữ khoảng trắng cuối, không thì gõ "PHIEU DE" mất dấu cách vừa gõ
    .map((x) => (tho ? x.trimStart() : x.trim().replace(/\s+/g, ' ')))
    .slice(0, 10)
  while (ra.length < 10) ra.push('')
  return ra
}

/** Ngược lại dsMaNhanh: 10 ô → chuỗi lưu cấu hình (dấu phẩy trong mã đổi thành khoảng trắng). */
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

/** Phím số → vị trí trong danh sách: 1…9 → 0…8, 0 → 9. */
export const viTriPhim = (k) => (k === '0' ? 9 : /^[1-9]$/.test(k) ? Number(k) - 1 : -1)
export const phimCua = (i) => (i === 9 ? '0' : String(i + 1))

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
