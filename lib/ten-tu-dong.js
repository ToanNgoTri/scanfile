import { join } from 'node:path'
import { docCauHinh } from './cau-hinh'
import { tuanTuDs } from './khoa'
import { laTenMacDinh } from './ma-ten'
import { docMaAnh } from './nhan-dang'
import { ghiNhatKy } from './nhat-ky'
import { THU_MUC_ANH, docDs, doiTen, ghiDsKhongHt } from './tai-lieu'

/**
 * Quét xong → tự ĐẶT TÊN nháp theo mã đọc được ở trang đầu ("DC01", "HK02"…), chạy nền
 * sau khi route scan đã trả kết quả (OCR ~1,3 giây/trang, không bắt lượt quét chờ).
 *
 * Trước đây (2026-12-02) mã chỉ là GỢI Ý: hiện nút 🔍 và điền vào ô tên khi con trỏ vào
 * ô đó → không vào từng ô thì tên vẫn "scan-0001" (người dùng 2026-12-13: "không nhận
 * biết được mẫu gì, muốn scan xong có sẵn DC01…").
 *
 * Chỉ đổi nháp còn TÊN MẶC ĐỊNH, trang đầu không đổi, chưa xoay (người dùng đã tự đặt /
 * sửa trong lúc chờ thì thôi). Trùng tên → doiTen tự thêm " 2". Đánh dấu `tenTuDong`
 * = tên đã đặt: giao diện coi như tên mặc định — vào ô là có sẵn "DC01 " để gõ tiếp tên
 * người, phím số vẫn thay mã được.
 * Ghi KHÔNG thêm bước Hoàn tác (Hoàn tác "quét" vẫn về đúng trước lúc quét).
 */
export function datTenTuDong(thuMuc, ids) {
  if (!ids?.length) return
  const ch = docCauHinh()
  if (ch.nhanDang === 'tat') return
  const tienTo = ch.tienToTen || 'scan'
  ;(async () => {
    let dat = 0
    for (const id of ids) {
      const ds = await docDs(thuMuc)
      const t = ds.taiLieu.find((x) => x.id === id)
      const anh = t?.anh?.[0]
      if (!anh || !laTenMacDinh(t.ten, tienTo)) continue
      const { ma } = await docMaAnh(join(thuMuc, THU_MUC_ANH, anh))
      if (!ma) continue
      const xong = await tuanTuDs(async () => {
        const ds2 = await docDs(thuMuc)
        const t2 = ds2.taiLieu.find((x) => x.id === id)
        if (!t2 || t2.trangThai !== 'nhap' || t2.anh[0] !== anh || !laTenMacDinh(t2.ten, tienTo)) return false
        if (ds2.xoayAnh?.[anh]) return false
        doiTen(ds2, id, ma, thuMuc)
        t2.tenTuDong = t2.ten
        await ghiDsKhongHt(thuMuc, ds2)
        return true
      })
      if (xong) dat++
    }
    if (dat) ghiNhatKy(`tự đặt tên theo mã đọc được: ${dat}/${ids.length} file`)
  })().catch((e) => ghiNhatKy('tự đặt tên lỗi:', e instanceof Error ? e.message : String(e)))
}
