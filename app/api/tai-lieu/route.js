import { join } from 'node:path'
import { boc, canThuMuc, docBody, moTrongExplorer } from '@/lib/api'
import { docCauHinh } from '@/lib/cau-hinh'
import { tuanTuDs } from '@/lib/khoa'
import {
  boTrang,
  chiaLaiNhap,
  chuyenTrang,
  danhSach,
  doiTen,
  doiThuMuc2,
  doiThuMuc2Chung,
  dsNgoai,
  gopVaoTruoc,
  hoanTac,
  LoiNguoiDung,
  luuTatCa,
  nhapNgoai,
  suaLai,
  suaNhap,
  tachTrang,
  thongTinHoanTac,
  xoa,
  xoayTrang,
} from '@/lib/tai-lieu'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 900

export const GET = boc(async (req) => {
  const thuMuc = canThuMuc(new URL(req.url).searchParams.get('thuMuc'))
  return Response.json({ taiLieu: await danhSach(thuMuc), hoanTac: await thongTinHoanTac(thuMuc), ngoai: await dsNgoai(thuMuc) })
})

/**
 * Thao tác trên NHÁP — chỉ sửa danh sách, không đụng file PDF:
 *   { hanhDong: 'doi-ten', id, ten }
 *   { hanhDong: 'doi-thu-muc', id, thuMuc2 }
 *   { hanhDong: 'doi-thu-muc-chung', tu, den }   nháp đang ở thư mục `tu` → `den`
 *   { hanhDong: 'chuyen-trang', anh, denId, viTri }   denId rỗng = tách ra file mới
 *   { hanhDong: 'xoay', anh: [..] | anh, goc: 90 | -90 | 180 }
 *   { hanhDong: 'gop' | 'tach' | 'xoa' | 'sua-lai', id }
 *   { hanhDong: 'chia-lai', id }                     chia nháp theo cách gộp đang chọn (nháp dở dang)
 *   { hanhDong: 'nhap-ngoai', rels: [..] }          file PDF/ảnh của phần mềm khác → nháp (tách trang)
 *   { hanhDong: 'hoan-tac' | 'lam-lai' }               lùi / tới một bước như Word (Lưu xong thì hết)
 * Ghi ra ổ đĩa:
 *   { hanhDong: 'luu' }                                lưu mọi nháp thành PDF
 *   { hanhDong: 'mo', id }                             hiện file đã lưu trong Explorer
 */
export const POST = boc(async (req) => {
  const b = await docBody(req)
  const thuMuc = canThuMuc(b.thuMuc)
  const ch = docCauHinh()
  // hàng đợi danh sách, KHÔNG chờ máy scan: sửa nháp vừa quét ăn ngay cả khi đang quét lượt sau
  return tuanTuDs(async () => {
    let soDaLuu, hoanTacBuoc, nhap
    switch (b.hanhDong) {
      case 'doi-ten':
        await suaNhap(thuMuc, (ds) => doiTen(ds, b.id, b.ten, thuMuc), 'đổi tên')
        break
      case 'doi-thu-muc':
        await suaNhap(thuMuc, (ds) => doiThuMuc2(ds, b.id, b.thuMuc2), 'đổi thư mục')
        break
      case 'doi-thu-muc-chung':
        await suaNhap(thuMuc, (ds) => doiThuMuc2Chung(ds, b.tu, b.den), 'đổi thư mục chung')
        break
      case 'chuyen-trang':
        await suaNhap(thuMuc, (ds) => chuyenTrang(ds, thuMuc, b.anh, b.denId, b.viTri, ch), 'chuyển trang')
        break
      case 'xoay':
        await suaNhap(thuMuc, (ds) => xoayTrang(ds, [].concat(b.anh), Number(b.goc)), 'xoay trang')
        break
      case 'bo-trang':
        await suaNhap(thuMuc, (ds) => boTrang(ds, b.anh), 'bỏ trang')
        break
      case 'gop':
        await suaNhap(thuMuc, (ds) => gopVaoTruoc(ds, b.id, ch.tienToTen), 'gộp file')
        break
      case 'tach':
        await suaNhap(thuMuc, (ds) => tachTrang(ds, thuMuc, b.id, ch.tienToTen), 'tách trang')
        break
      case 'xoa':
        await suaNhap(thuMuc, (ds) => xoa(ds, b.id), 'xoá file')
        break
      case 'chia-lai':
        await suaNhap(thuMuc, (ds) => chiaLaiNhap(ds, thuMuc, b.id, ch), 'chia lại theo cách gộp')
        break
      case 'nhap-ngoai': {
        const rels = [].concat(b.rels ?? [])
        await suaNhap(thuMuc, async (ds) => (nhap = await nhapNgoai(ds, thuMuc, rels)), `đưa ${rels.length} file ngoài vào nháp`)
        nhap = { moi: nhap.moi.map((t) => t.id), loi: nhap.loi }
        break
      }
      case 'sua-lai':
        await suaNhap(thuMuc, (ds) => suaLai(ds, thuMuc, b.id), 'sửa lại')
        break
      case 'hoan-tac':
      case 'lam-lai':
        hoanTacBuoc = await hoanTac(thuMuc, b.hanhDong === 'lam-lai' ? 'toi' : 'lui')
        break
      case 'luu':
        soDaLuu = await luuTatCa(thuMuc)
        break
      case 'mo': {
        const tl = (await danhSach(thuMuc)).find((t) => t.id === b.id)
        if (!tl?.fileDaLuu) throw new LoiNguoiDung('File này chưa được lưu.', 404)
        moTrongExplorer(join(thuMuc, tl.fileDaLuu), true)
        break
      }
      default:
        throw new LoiNguoiDung('Hành động không hợp lệ.')
    }
    return Response.json({
      taiLieu: await danhSach(thuMuc),
      hoanTac: await thongTinHoanTac(thuMuc),
      ngoai: await dsNgoai(thuMuc),
      soDaLuu,
      hoanTacBuoc,
      nhap,
    })
  })
})
