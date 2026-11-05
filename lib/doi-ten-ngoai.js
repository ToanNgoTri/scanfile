import { existsSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { docCauHinh, ghiDauVetCon, luuCauHinh } from './cau-hinh'
import { phien } from './may-scan/phien'
import { ghiNhatKy } from './nhat-ky'
import { thuMucRa } from './tai-lieu'

const cungGoc = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase()

/**
 * Thư mục con bị đổi tên BÊN NGOÀI app (Explorer, người khác trên mạng…) thì app
 * đi theo tên mới, thay vì báo "chưa có" như thể thư mục đã mất.
 *
 * Nhận ra bằng mã file của NTFS (ino + dev): đổi tên trong cùng ổ đĩa không đổi
 * mã. Mỗi lần thấy thư mục con còn đó thì ghi lại mã; lần sau tên cũ không còn
 * thì tìm trong thư mục gốc thư mục nào mang đúng mã đó.
 *
 * Trả về tên mới (và đã ghi vào cấu hình), hoặc null nếu không có gì đổi.
 */
export async function theoDoiThuMucCon(goc, con) {
  let p
  try {
    p = thuMucRa(goc, con)
  } catch {
    return null
  }
  const dv = docCauHinh().dauVetCon
  const cuaNo = dv && cungGoc(dv.goc, goc) && dv.con === con

  if (existsSync(/*turbopackIgnore: true*/ p)) {
    const st = await stat(/*turbopackIgnore: true*/ p, { bigint: true }).catch(() => null)
    if (st?.ino && (!cuaNo || dv.ino !== String(st.ino))) ghiDauVetCon({ goc, con, ino: String(st.ino), dev: String(st.dev) })
    return null
  }
  // đang quét thì đừng đổi thư mục dưới chân lượt quét
  if (!cuaNo || !dv.ino || dv.ino === '0' || phien.dang) return null

  for (const e of await readdir(goc, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory()) continue
    const st = await stat(/*turbopackIgnore: true*/ join(goc, e.name), { bigint: true }).catch(() => null)
    if (!st || String(st.ino) !== dv.ino || String(st.dev) !== dv.dev) continue
    ghiDauVetCon({ ...dv, con: e.name })
    const ch = docCauHinh()
    if (cungGoc(ch.thuMucGoc, goc) && ch.thuMucCon === con) luuCauHinh({ thuMucCon: e.name })
    ghiNhatKy(`thư mục con bị đổi tên bên ngoài: "${con}" → "${e.name}" — đi theo tên mới`)
    return e.name
  }
  return null
}
