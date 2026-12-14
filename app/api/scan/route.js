import { mkdir, readFile, rm } from 'node:fs/promises'
import { boc } from '@/lib/api'
import { docCauHinh } from '@/lib/cau-hinh'
import { loDangQuet, tuanTu, tuanTuDs } from '@/lib/khoa'
import { anhXemTruoc, scan } from '@/lib/may-scan'
import { dungPhien, LoiDaDung, phien, xongPhien } from '@/lib/may-scan/phien'
import { ghiNhatKy } from '@/lib/nhat-ky'
import { datTenTuDong } from '@/lib/ten-tu-dong'
import { anhTrongLo, kiemConNhap, moTaChia, nhanLoScan, noiLoVao, taoLo, thuMucRa } from '@/lib/tai-lieu'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 900

/**
 * Quét một lần với cấu hình đã lưu (client PUT /api/cau-hinh trước khi gọi).
 *   body {}                 → ảnh chia thành file nháp mới theo cách gộp
 *   body { noiVao: id }     → "scan tiếp": nối ảnh vào cuối file nháp đó
 * Không có trang nào → soTrang: 0 (khay trống). Bị dừng → daDung: true.
 * Lỗi giữa chừng mà đã quét được vài trang → vẫn tạo nháp từ các trang đó và
 * trả kèm `loi` (không phải quét lại từ đầu).
 */
export const POST = boc(async (req) => {
  const body = await req.json().catch(() => ({}))
  return tuanTu(async () => {
    const ch = docCauHinh()
    const thuMuc = thuMucRa(ch.thuMucGoc, ch.thuMucCon)
    // chỉ giữ khoá danh sách lúc đọc/ghi — trong lúc máy kéo giấy, người dùng vẫn sửa
    // được các file nháp vừa quét (tên, thư mục con của con…) và thấy ăn ngay
    const { lo, dir } = await tuanTuDs(async () => {
      if (body.noiVao) await kiemConNhap(thuMuc, body.noiVao)
      await mkdir(thuMuc, { recursive: true })
      const r = await taoLo(thuMuc)
      loDangQuet.add(r.lo)
      return r
    })
    try {
      // lyDo: 'mot-lan' bấm quét · 'co' cảm biến báo có giấy · 'thu' chờ lâu / cảm biến
      // không đọc được · 'ngay' bấm Quét ngay — để nhật ký đo được cảm biến sai bao nhiêu
      ghiNhatKy('yêu cầu quét:', body.lyDo ?? 'mot-lan', body.noiVao ? `(scan tiếp vào ${body.noiVao})` : '')
      let kq
      let loi = ''
      try {
        kq = await scan(dir, ch, { lienTuc: ['co', 'thu', 'ngay'].includes(body.lyDo) })
      } catch (e) {
        const daQuet = e instanceof LoiDaDung ? [] : await anhTrongLo(dir).catch(() => [])
        if (!daQuet.length) {
          await rm(dir, { recursive: true, force: true })
          if (e instanceof LoiDaDung) return Response.json({ thuMuc, soTrang: 0, daDung: true, moi: [] })
          throw e
        }
        loi = e instanceof Error ? e.message : String(e)
        kq = { dpi: ch.dpi, hetGiay: false, log: '' }
        ghiNhatKy(`lỗi giữa chừng — giữ ${daQuet.length} trang đã quét`)
      }

      const anh = await anhTrongLo(dir)
      ghiNhatKy(`kết quả: ${anh.length} trang`)
      if (anh.length && ['thu', 'ngay'].includes(body.lyDo)) {
        ghiNhatKy('⚠ cảm biến báo khay trống nhưng thực tế CÓ giấy — cảm biến máy này báo sai')
      }
      if (!anh.length) {
        await rm(dir, { recursive: true, force: true })
        return Response.json({ thuMuc, soTrang: 0, hetGiay: kq.hetGiay, log: kq.log, moi: [] })
      }
      if (body.noiVao) {
        // nháp dở dang + lượt này trọn vẹn → noiLoVao chia lại cả file theo cách gộp
        const t = await tuanTuDs(() => noiLoVao(thuMuc, lo, anh, body.noiVao, kq.dpi, { loi, ch }))
        if (t.chia.length) ghiNhatKy(`scan tiếp xong — chia lại nháp dở dang thành ${t.chia.length + 1} file`)
        datTenTuDong(thuMuc, [body.noiVao, ...t.chia.map((x) => x.id)])
        return Response.json({ thuMuc, soTrang: anh.length, moi: t.chia, noiVao: t, log: kq.log, loi })
      }
      // lượt lỗi dở dang (doDang): "mỗi ảnh 1 PDF" thì chia luôn; quy tắc N trang thì tạm
      // gộp 1 nháp, scan tiếp các tờ còn lại vào đó xong mới chia lại — xem nhanLoScan
      const chChia = { ...ch, doDang: !!loi, dpi: kq.dpi, nguon: kq.nguon ?? ch.nguon }
      const cachChia = moTaChia(anh.length, chChia)
      ghiNhatKy('chia PDF:', cachChia, { cachGop: ch.cachGop, soTrangGop: ch.soTrangGop, nguon: chChia.nguon })
      const moi = await tuanTuDs(() => nhanLoScan(thuMuc, lo, anh, chChia))
      // đọc mã trang đầu rồi đặt tên "DC01", "HK02"… — chạy nền, không bắt chờ
      datTenTuDong(thuMuc, moi.map((x) => x.id))
      return Response.json({ thuMuc, soTrang: anh.length, moi, log: kq.log, loi, cachChia })
    } finally {
      loDangQuet.delete(lo)
    }
  })
})

/**
 * Trạng thái lượt quét đang chạy: { dang, hopThoai, soTrang, xemTruoc } —
 * hopThoai = lỗi driver đang hiện; soTrang = số tờ máy đã kéo xong;
 * xemTruoc = id các trang đã quét được (xem theo thời gian thực).
 * ?anh=<id> → ảnh của trang đó.
 */
export const GET = boc(async (req) => {
  const id = new URL(req.url).searchParams.get('anh')
  const xem = await anhXemTruoc()
  if (id) {
    // chỉ trả file nằm trong danh sách xem trước của lượt này — không mở đường đọc file tuỳ ý
    const a = xem.find((x) => x.id === id)
    const buf = a && (await readFile(/*turbopackIgnore: true*/ a.duong).catch(() => null))
    if (!buf) return new Response('Không thấy ảnh', { status: 404 })
    return new Response(buf, {
      headers: { 'Content-Type': /\.png$/i.test(a.duong) ? 'image/png' : 'image/jpeg', 'Cache-Control': 'private, max-age=3600' },
    })
  }
  return Response.json({
    dang: phien.dang,
    hopThoai: phien.hopThoai,
    giay: phien.dang ? Date.now() - phien.batDau : 0,
    soTrang: Math.max(phien.soTrang ?? 0, xem.length),
    xemTruoc: xem.map((x) => x.id),
  })
})

/** Dừng lượt quét đang chạy ngay lập tức — HUỶ, không giữ trang nào. */
export const DELETE = boc(async () => Response.json({ daDung: dungPhien() }))

/** "Xong": kết thúc lượt quét nhưng GIỮ các trang đã quét (xem xongPhien). */
export const PUT = boc(async () => {
  ghiNhatKy('người dùng bấm Xong')
  return Response.json({ xong: await xongPhien() })
})
