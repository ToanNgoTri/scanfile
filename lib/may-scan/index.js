import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { ghiNhatKy } from '../nhat-ky'
import { chayLenh } from './chay-lenh'
import { DPI_GIA_LAP, scanGiaLap } from './gia-lap'
import { batDauPhien, donWiaTreo, ketThucPhien, kiemDaDung, LoiDaDung, LoiKhoaMay, phien } from './phien'
import { anhRecoveryDangQuet, dsThietBiNaps2, nhatTuRecovery, scanNaps2 } from './naps2'
import { timNaps2 } from './tim-naps2'
import { goiTroGiup, timTroGiup } from './tro-giup'
import { coGiayWia, dsThietBiWia, scanWia } from './wia'

/**
 * Khay có giấy chưa — để scan liên tục chỉ bắt đầu quét khi đã đặt giấy,
 * thay vì quét thử rồi vướng hộp thoại "No page" của driver.
 * null = không biết (máy không báo qua WIA) → client cứ quét như cũ.
 */
export async function coGiay(ch) {
  if (ch.driver === 'gia-lap') return true
  if (process.platform !== 'win32') return null
  let g
  try {
    g = await coGiayWia()
  } catch (e) {
    g = null
    ghiNhatKy('cảm biến giấy lỗi:', e instanceof Error ? e.message : String(e))
  }
  // hỏi mỗi giây nên chỉ ghi khi đổi, không thì nhật ký đầy rác
  if (globalThis.__giayCu !== g) ghiNhatKy('cảm biến giấy:', g === null ? 'không đọc được' : g ? 'CÓ giấy' : 'khay trống')
  globalThis.__giayCu = g
  return g
}

export const DRIVER = ['twain', 'wia', 'gia-lap']

export function trangThai() {
  return { naps2: timNaps2(), laWindows: process.platform === 'win32' }
}

/**
 * Danh sách máy trống thì xem Windows có thấy máy Canon (VID 1083) trên USB
 * không: thấy mà Status khác OK = cắm rồi nhưng chưa cài driver — lỗi hay gặp
 * nhất khi mang gói sang máy mới.
 */
export async function goiYKhiTrong() {
  if (process.platform !== 'win32') return ''
  try {
    let ds
    if (timTroGiup()) {
      ds = (await goiTroGiup(['usb-canon'], { timeout: 30000 })).thietBi ?? []
    } else {
      const { out } = await chayLenh(
        'powershell.exe',
        [
          '-NoProfile', '-NonInteractive', '-Command',
          "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-PnpDevice -PresentOnly | Where-Object { $_.InstanceId -like 'USB\\VID_1083*' } | Select-Object Status,FriendlyName | ConvertTo-Json -Compress",
        ],
        { timeout: 30000 },
      )
      ds = out.trim() ? [].concat(JSON.parse(out)).map((d) => ({ status: d.Status, ten: d.FriendlyName })) : []
    }
    if (!ds.length) return 'Windows không thấy máy scan Canon nào trên USB — kiểm cáp và bật nguồn máy.'
    // có một máy chạy được là đủ (máy cũ đã rút có khi còn sót trong danh sách)
    if (ds.some((d) => d.status === 'OK')) return ''
    const ten = ds[0].ten?.replace(/\s+/g, ' ').trim() || 'máy Canon'
    return `Windows thấy "${ten}" trên USB nhưng CHƯA CÓ DRIVER cho máy này. ` +
      `Cài "ISIS/TWAIN Driver" của Canon cho ${ten.replace(/^canon\s*/i, '')}, rút ra cắm lại cáp, rồi bấm ↻ và chọn đúng máy.`
  } catch {
    return ''
  }
}

export async function dsThietBi(driver) {
  if (driver === 'gia-lap') return [{ id: 'gia-lap', ten: 'Máy scan giả lập (để thử)' }]
  // WIA thử đường PowerShell trước (không cần NAPS2), NAPS2 làm dự phòng
  if (driver === 'wia' && !timNaps2()) return dsThietBiWia()
  return dsThietBiNaps2(driver)
}

/**
 * Nguồn giấy thật cho lượt này. 'tu-dong': khay nạp có giấy → quét 2 mặt qua
 * khay nạp; cảm biến báo khay TRỐNG → giấy đang nằm trên mặt kính, quét mặt kính.
 * Cảm biến không đọc được → khay nạp như cũ. Scan liên tục luôn dùng khay nạp
 * (nó chờ giấy ở khay; quét mặt kính mãi sẽ ra cùng một tờ).
 */
async function chonNguon(ch, lienTuc) {
  if (ch.nguon !== 'tu-dong') return ch.nguon
  if (lienTuc || ch.driver === 'gia-lap') return 'duplex'
  const nguon = (await coGiay(ch)) === false ? 'glass' : 'duplex'
  ghiNhatKy('nguồn tự động:', nguon === 'glass' ? 'khay nạp trống → quét mặt kính' : 'quét khay nạp')
  return nguon
}

/**
 * Quét MỘT lần vào `dir`. Trả về { dpi, hetGiay, log, nguon } — dpi thật của ảnh
 * (giả lập dùng dpi riêng) để PDF ra đúng khổ giấy; nguon thật (Tự động đã chọn
 * khay nạp hay mặt kính) để chia PDF theo tờ.
 */
export async function scan(dir, chGoc, { lienTuc = false } = {}) {
  batDauPhien()
  phien.dir = dir
  phien.dungNaps2 = chGoc.driver === 'twain' || (chGoc.driver === 'wia' && !!timNaps2())
  try {
    const ch = { ...chGoc, nguon: await chonNguon(chGoc, lienTuc) }
    if (ch.driver === 'gia-lap') {
      await scanGiaLap(dir)
      kiemDaDung()
      return { dpi: DPI_GIA_LAP, hetGiay: false, log: '', nguon: ch.nguon }
    }
    if (ch.driver === 'wia' && !timNaps2()) {
      const r = await scanWia(dir, ch)
      kiemDaDung()
      return { dpi: ch.dpi, hetGiay: r.hetGiay, log: '', nguon: ch.nguon }
    }
    let r
    try {
      r = await scanNaps2(dir, ch)
    } catch (e) {
      if (!(e instanceof LoiKhoaMay)) throw e
      // máy bị wiawow64 của lượt cũ giữ: dọn hết rồi thử lại đúng 1 lần
      await donWiaTreo(null)
      phien.biKhoa = false
      phien.hopThoai = ''
      r = await scanNaps2(dir, ch)
    }
    // Máy tắt / rút cáp: NAPS2 trả "0 page(s) scanned" y như khay trống, có khi
    // không kèm hộp thoại lỗi nào (đã gặp). Cắm máy khác chưa có driver (gặp: DR-C240)
    // cũng vậy. Ra 0 trang thì xem trên USB có máy Canon nào chạy được không.
    if (r.hetGiay) {
      const goiY = await goiYKhiTrong()
      if (goiY) {
        ghiNhatKy('0 trang —', goiY)
        throw new Error(goiY)
      }
    }
    return { dpi: ch.dpi, hetGiay: r.hetGiay, log: r.log, nguon: ch.nguon }
  } catch (e) {
    // bị giết giữa chừng thì lỗi gốc (WIA trả về lạ, NAPS2 mã lạ…) vô nghĩa — báo là đã dừng
    if (phien.daDung) {
      ghiNhatKy('người dùng bấm Dừng scan')
      throw new LoiDaDung()
    }
    ghiNhatKy('lỗi quét:', e instanceof Error ? e.message : String(e))
    // Lỗi giữa chừng (kẹt giấy, treo…): giữ các trang đã quét được để người dùng
    // chỉ quét tiếp các tờ còn lại. NAPS2 không kịp xuất thì nhặt từ recovery.
    if (chGoc.driver === 'twain' || (chGoc.driver === 'wia' && timNaps2())) {
      try {
        const coAnh = (await readdir(dir)).some((f) => /\.(jpe?g|png)$/i.test(f))
        if (!coAnh) await nhatTuRecovery(dir, phien.batDau)
      } catch (e2) {
        ghiNhatKy('không nhặt được trang từ recovery:', e2 instanceof Error ? e2.message : String(e2))
      }
    }
    throw e
  } finally {
    // lượt nào cũng dọn wiawow64 nó sinh ra — lượt bình thường thì không còn gì để dọn
    if (chGoc.driver !== 'gia-lap') {
      const n = await donWiaTreo(phien.batDau)
      if (n) ghiNhatKy(`đã dọn ${n} tiến trình wiawow64 sót lại`)
    }
    ketThucPhien()
  }
}

/**
 * Các trang của lượt đang quét, để giao diện hiện ngay khi máy kéo xong từng tờ
 * (không phải chờ hết khay). Ảnh đã nằm trong thư mục lô (giả lập, WIA, NAPS2
 * vừa xuất xong) thì lấy ở đó; NAPS2 đang chạy thì lấy từ thư mục recovery.
 * Mỗi phần tử { id, duong } — id ổn định để trình duyệt khỏi tải lại ảnh cũ.
 */
export async function anhXemTruoc() {
  if (!phien.dang || !phien.dir) return []
  const dir = phien.dir
  const trongLo = []
  for (const f of await readdir(dir).catch(() => [])) {
    if (!/\.(jpe?g|png)$/i.test(f)) continue
    const s = await stat(join(dir, f)).catch(() => null)
    if (s?.size > 0 && Date.now() - s.mtimeMs > 400) trongLo.push(f)
  }
  if (trongLo.length || !phien.dungNaps2) {
    trongLo.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    return trongLo.map((f) => ({ id: `l:${phien.batDau}/${f}`, duong: join(dir, f) }))
  }
  return anhRecoveryDangQuet(phien.batDau)
}
