import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { loDangQuet } from './khoa'
import { laTenMacDinh } from './ma-ten'
import { layTrangNgoai, quetFileNgoai } from './nhap-ngoai'
import { anhTrongPdf, taoPdf } from './pdf'
import { chuanTenPdf, loiTen } from './ten-file'

/**
 * Bố cục một thư mục kết quả:
 *
 *   <thuMucGoc>/<thuMucCon>/
 *     scan-0001.pdf                         ← PDF đã LƯU
 *     Ho so A/Nguyen Van A/CCCD.pdf         ← PDF lưu vào "thư mục con của con"
 *     _anh-scan/   (thư mục ẩn)
 *       danh-sach.json                      ← các tài liệu: nháp + đã lưu
 *       hoan-tac.json                       ← các bản danh-sach.json trước đó (nút Hoàn tác)
 *       pdf-cu/                             ← PDF bị thay/xoá lúc Lưu, giữ để Hoàn tác bước Lưu
 *       lo-20261017-213000/0001.jpg …       ← ảnh của các trang còn NHÁP
 *
 * Quét xong chỉ tạo tài liệu NHÁP (ảnh + cách chia trang + tên + thư mục).
 * Đổi tên, chuyển trang, gộp, tách chỉ sửa danh-sach.json. Chỉ khi người dùng
 * bấm Lưu thì luuTatCa() mới kiểm hết rồi ghi PDF ra ổ đĩa — và xoá ảnh của
 * các file đã lưu (người dùng không muốn giữ ảnh cho nặng máy). Lưu vẫn là một
 * bước Hoàn tác được: ảnh lấy lại từ chính PDF (xem hoanTacLuu).
 */
export const THU_MUC_ANH = '_anh-scan'
const FILE_DS = 'danh-sach.json'
const FILE_HT = 'hoan-tac.json'
const THU_MUC_PDF_CU = 'pdf-cu'
const HT_TOI_DA = 50

export class LoiNguoiDung extends Error {
  constructor(msg, status = 400, chiTiet) {
    super(msg)
    this.status = status
    this.chiTiet = chiTiet
  }
}

/** Ghép thư mục gốc + thư mục con, chặn tên con trèo ra ngoài gốc. */
export function thuMucRa(goc, con) {
  if (!goc || !isAbsolute(goc)) throw new LoiNguoiDung('Thư mục kết quả phải là đường dẫn đầy đủ, ví dụ D:\\Scan')
  const l = loiTen(con)
  if (l) throw new LoiNguoiDung('Tên thư mục con: ' + l)
  return join(resolve(goc), con)
}

/** Đường dẫn bên trong `goc` — chặn ../ từ query string. */
export function trongThuMuc(goc, tuongDoi) {
  const p = resolve(goc, tuongDoi)
  const r = relative(goc, p)
  if (!r || r.startsWith('..') || isAbsolute(r)) throw new LoiNguoiDung('Đường dẫn không hợp lệ.')
  return p
}

// ── thư mục con của con ─────────────────────────────────────────────────────
/** "a/b\\c " → "a\\b\\c" (theo dấu phân cách của hệ). '' = ngay trong thư mục con. */
export function chuanThuMuc2(s) {
  return String(s ?? '')
    .split(/[\\/]+/)
    .map((x) => x.trim())
    .filter(Boolean)
    .join(sep)
}

export function loiThuMuc2(tm) {
  if (!tm) return ''
  for (const doan of tm.split(sep)) {
    if (doan === '.' || doan === '..') return 'Thư mục không được chứa "." hoặc "..".'
    if (doan.toLowerCase() === THU_MUC_ANH) return `"${THU_MUC_ANH}" là thư mục riêng của app.`
    const l = loiTen(doan)
    if (l) return `Thư mục "${doan}": ${l}`
  }
  return ''
}

/** Các thư mục đã có bên trong thư mục con (sâu 3 cấp) — để gợi ý. */
async function dsThuMuc2(goc, tienTo = '', sau = 3) {
  if (sau <= 0) return []
  let ds
  try {
    ds = await readdir(join(goc, tienTo), { withFileTypes: true })
  } catch {
    return []
  }
  const ra = []
  for (const e of ds) {
    if (!e.isDirectory() || (!tienTo && e.name === THU_MUC_ANH)) continue
    const rel = tienTo ? join(tienTo, e.name) : e.name
    ra.push(rel, ...(await dsThuMuc2(goc, rel, sau - 1)))
  }
  return ra
}

export async function thongTinThuMuc(goc, con) {
  const ra = { duongDan: '', tonTai: false, gocTonTai: false, thuMucCon: [], thuMuc2: [], soNhap: 0, soDaLuu: 0 }
  ra.duongDan = thuMucRa(goc, con)
  ra.gocTonTai = existsSync(goc)
  ra.tonTai = existsSync(/*turbopackIgnore: true*/ ra.duongDan)
  if (ra.gocTonTai) {
    try {
      const ds = await readdir(goc, { withFileTypes: true })
      ra.thuMucCon = ds.filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse()
    } catch {
      /* không đọc được gốc — vẫn trả phần còn lại */
    }
  }
  if (ra.tonTai) {
    const ds = await docDs(ra.duongDan)
    ra.soNhap = ds.taiLieu.filter(laNhap).length
    ra.soDaLuu = ds.taiLieu.length - ra.soNhap
    // tên tự đặt chạy nền sau lượt quét (lib/ten-tu-dong.js) -> giao diện thấy đổi thì nạp lại
    ra.soTuDong = ds.taiLieu.filter((t) => t.tenTuDong && t.tenTuDong === t.ten).length
    // để giao diện (hỏi 3 giây/lần) thấy ngay file phần mềm khác vừa quét ra
    ra.soNgoai = (await dsNgoai(ra.duongDan, ds)).length
    ra.thuMuc2 = [...new Set([...(await dsThuMuc2(ra.duongDan)), ...ds.taiLieu.map((t) => t.thuMuc2).filter(Boolean)])].sort()
  }
  return ra
}

// ── danh-sach.json ──────────────────────────────────────────────────────────
const laNhap = (t) => t.trangThai === 'nhap'

export async function docDs(thuMuc) {
  let ds
  try {
    ds = JSON.parse(await readFile(join(thuMuc, THU_MUC_ANH, FILE_DS), 'utf8'))
  } catch {
    return { dem: 0, taiLieu: [], choXoa: [], dpiLo: {}, xoayAnh: {} }
  }
  // Bản cũ (trước khi có nháp): mọi tài liệu đều đã ghi PDF ngay trong thư mục con.
  for (const t of ds.taiLieu ?? []) {
    if (!t.trangThai) {
      t.trangThai = 'da-luu'
      t.fileDaLuu = t.ten + '.pdf'
    }
    t.thuMuc2 ??= ''
  }
  return { dem: 0, taiLieu: [], choXoa: [], dpiLo: {}, xoayAnh: {}, ...ds }
}

/** Tạo _anh-scan nếu chưa có và đặt thuộc tính ẩn để khỏi lẫn với các file PDF. */
async function taoThuMucAnh(thuMuc) {
  const d = join(thuMuc, THU_MUC_ANH)
  if (existsSync(d)) return d
  await mkdir(d, { recursive: true })
  if (process.platform === 'win32') {
    try {
      spawn('attrib', ['+h', d], { windowsHide: true, stdio: 'ignore' }).on('error', () => {})
    } catch {
      /* không ẩn được thì thôi */
    }
  }
  return d
}

/** Ghi danh sách KHÔNG thêm bước Hoàn tác (tự đặt tên nền — lib/ten-tu-dong.js). */
export const ghiDsKhongHt = (thuMuc, ds) => ghiDs(thuMuc, ds)

async function ghiDs(thuMuc, ds) {
  const f = join(thuMuc, THU_MUC_ANH, FILE_DS)
  await taoThuMucAnh(thuMuc)
  await writeFile(f + '.tmp', JSON.stringify(ds, null, 2), 'utf8')
  await rename(f + '.tmp', f)
}

// ── hoàn tác / làm lại ──────────────────────────────────────────────────────
/**
 * Như Word: hoan-tac.json = { lui: [...], toi: [...] }, mỗi phần tử
 * { moTa, ds } là một bản danh-sach.json.
 *   - sửa danh sách (thao tác trên nháp, quét thêm) → cất bản TRƯỚC đó vào `lui`, xoá `toi`
 *   - Hoàn tác: lấy bản cuối của `lui` ra ghi đè, bản đang có cất sang `toi`
 *   - Làm lại: ngược lại
 * Ảnh chỉ bị xoá lúc Lưu nên mọi bản cất đều còn đủ ảnh — Lưu xong thì xoá hết.
 */
async function docHt(thuMuc) {
  try {
    const ht = JSON.parse(await readFile(join(thuMuc, THU_MUC_ANH, FILE_HT), 'utf8'))
    // bản đầu chỉ là mảng các bước lùi
    if (Array.isArray(ht)) return { lui: ht, toi: [] }
    return { lui: ht.lui ?? [], toi: ht.toi ?? [] }
  } catch {
    return { lui: [], toi: [] }
  }
}

async function ghiHt(thuMuc, ht) {
  ht.lui = ht.lui.slice(-HT_TOI_DA)
  ht.toi = ht.toi.slice(-HT_TOI_DA)
  const f = join(thuMuc, THU_MUC_ANH, FILE_HT)
  if (!ht.lui.length && !ht.toi.length) await rm(f, { force: true })
  else {
    await taoThuMucAnh(thuMuc)
    await writeFile(f + '.tmp', JSON.stringify(ht), 'utf8')
    await rename(f + '.tmp', f)
  }
  // PDF cũ chỉ giữ chừng nào còn bước Lưu (trong lịch sử) cần trả nó về
  const dungKho = new Set([...ht.lui, ...ht.toi].flatMap((b) => b.luu?.cu ?? []).map((c) => c.kho))
  const kho = join(thuMuc, THU_MUC_ANH, THU_MUC_PDF_CU)
  for (const f2 of await readdir(kho).catch(() => [])) if (!dungKho.has(f2)) await rm(join(kho, f2), { force: true })
}

/** Ghi `ds` mới, cất bản cũ (`truoc`, chuỗi JSON) để hoàn tác. Không đổi gì thì thôi. */
async function ghiDsCoHt(thuMuc, ds, truoc, moTa) {
  if (JSON.stringify(ds) === truoc) return
  const ht = await docHt(thuMuc)
  ht.lui.push({ moTa, ds: JSON.parse(truoc) })
  ht.toi = []
  await ghiHt(thuMuc, ht)
  await ghiDs(thuMuc, ds)
}

/** Số bước hoàn tác / làm lại được và tên bước kế tiếp (để hiện trên nút). */
export async function thongTinHoanTac(thuMuc) {
  const { lui, toi } = await docHt(thuMuc)
  return { so: lui.length, moTa: lui.at(-1)?.moTa ?? '', soLamLai: toi.length, moTaLamLai: toi.at(-1)?.moTa ?? '' }
}

/** Lùi (`huong` = 'lui') hoặc tới ('toi') một bước. Trả về câu báo cho người dùng. */
export async function hoanTac(thuMuc, huong = 'lui') {
  const ht = await docHt(thuMuc)
  const [tu, den] = huong === 'toi' ? [ht.toi, ht.lui] : [ht.lui, ht.toi]
  const b = tu.pop()
  if (!b) throw new LoiNguoiDung(huong === 'toi' ? 'Không còn bước nào để làm lại.' : 'Không còn bước nào để hoàn tác.')

  // Làm lại bước Lưu = Lưu lại các nháp đang có (luuTatCa tự cất bước vào `lui`)
  if (b.luuLai) {
    await ghiHt(thuMuc, ht)
    try {
      await luuTatCa(thuMuc, { lamLai: true })
    } catch (e) {
      ht.toi.push(b)
      await ghiHt(thuMuc, ht)
      throw e
    }
    return b.moTa
  }
  if (b.luu) await hoanTacLuu(thuMuc, b.luu)
  den.push({ moTa: b.moTa, ds: await docDs(thuMuc), ...(b.luu ? { luuLai: true } : {}) })
  await ghiDs(thuMuc, b.ds)
  await ghiHt(thuMuc, ht)
  return b.luu ? `${b.moTa} — PDF vừa lưu đã được gỡ, các file trở lại nháp` : b.moTa
}

/**
 * Gỡ một lần Lưu: dựng lại ảnh từ các PDF (ảnh đã bị xoá cho nhẹ máy), xoá PDF
 * mà lần Lưu đó ghi ra, trả các PDF cũ nó đã thay/xoá về chỗ. Kiểm hết trước
 * khi đụng vào ổ đĩa — PDF bị xoá/đổi tên ngoài app thì không gỡ được.
 */
async function hoanTacLuu(thuMuc, { layLai, cu }) {
  const goc = join(thuMuc, THU_MUC_ANH)
  const ghi = []
  for (const e of layLai) {
    const can = e.anh.filter((a) => !existsSync(join(goc, a)))
    if (!can.length) continue
    let anh
    try {
      anh = await anhTrongPdf(join(thuMuc, e.rel))
    } catch {
      throw new LoiNguoiDung(`Không hoàn tác được: không đọc được "${e.rel}" — file đã bị xoá, đổi tên hoặc sửa ngoài app.`, 409)
    }
    for (const a of can) {
      const buf = anh.length === e.anh.length ? anh[e.anh.indexOf(a)]?.buf : null
      if (!buf) throw new LoiNguoiDung(`Không hoàn tác được: "${e.rel}" không còn khớp với bản đã lưu (bị sửa ngoài app?).`, 409)
      ghi.push([join(goc, a), buf])
    }
  }
  for (const c of cu) {
    if (!existsSync(join(goc, THU_MUC_PDF_CU, c.kho))) throw new LoiNguoiDung(`Không hoàn tác được: mất bản cũ của "${c.rel}".`, 409)
  }

  for (const [f, buf] of ghi) {
    await mkdir(dirname(f), { recursive: true })
    await writeFile(f, buf)
  }
  for (const e of layLai.filter((e) => e.moi)) {
    await rm(join(thuMuc, e.rel), { force: true })
    await xoaThuMucRong(thuMuc, e.rel)
  }
  for (const c of cu) {
    await mkdir(dirname(join(thuMuc, c.rel)), { recursive: true })
    await rename(join(goc, THU_MUC_PDF_CU, c.kho), join(thuMuc, c.rel))
  }
}

/**
 * Ảnh + dpi của từng trang. dpi theo LÔ chứ không theo tài liệu: trang chuyển
 * từ lần quét 200dpi sang file quét 300dpi vẫn ra đúng khổ giấy.
 */
export function trangCua(thuMuc, ds, t) {
  return t.anh.map((a) => ({
    duong: join(thuMuc, THU_MUC_ANH, a),
    dpi: ds.dpiLo[a.split('/')[0]] ?? t.dpi,
    xoay: ds.xoayAnh[a] ?? 0,
  }))
}

/** Đường dẫn PDF (tương đối so với thư mục con) mà tài liệu sẽ được lưu ra. */
const fileDich = (t) => (t.thuMuc2 ? join(t.thuMuc2, t.ten + '.pdf') : t.ten + '.pdf')
const khoa = (rel) => rel.toLowerCase()

/** Tên kế tiếp chưa bị chiếm: scan-0001, scan-0002 … */
function tenMoi(thuMuc, ds, tienTo, thuMuc2) {
  const daDung = new Set(ds.taiLieu.map((t) => khoa(fileDich(t))))
  for (;;) {
    ds.dem += 1
    const ten = `${tienTo}-${String(ds.dem).padStart(4, '0')}`
    const rel = fileDich({ ten, thuMuc2 })
    if (!daDung.has(khoa(rel)) && !existsSync(join(thuMuc, rel))) return ten
  }
}

export async function danhSach(thuMuc) {
  const ds = await docDs(thuMuc)
  return ds.taiLieu.map((t) => ({
    ...t,
    mat: t.trangThai === 'da-luu' && !existsSync(join(thuMuc, t.fileDaLuu)),
    // góc xoay theo ẢNH (không theo tài liệu) nên chuyển trang sang file khác vẫn giữ chiều
    xoay: Object.fromEntries(t.anh.map((a) => [a, ds.xoayAnh[a] ?? 0])),
  }))
}

/**
 * Chia ảnh của một lần quét theo quy tắc "mỗi N trang → 1 PDF":
 *   - số ảnh chia hết cho N → từng nhóm N ảnh (quét 2 bộ hồ sơ 4 trang cùng lúc → 2 PDF)
 *   - không chia hết, quét 2 mặt và số ảnh chẵn → mỗi TỜ (mặt trước + mặt sau) 1 PDF.
 *     Trước đây tách từng ảnh nên 1 tờ 2 mặt ra 2 PDF rời — người dùng gặp, tưởng gộp hỏng.
 *   - còn lại → mỗi ảnh 1 PDF
 * `nguon` là nguồn THẬT của lượt quét (Tự động có thể đã chọn mặt kính).
 */
function coNhom(n, soTrangGop, nguon) {
  const N = Math.max(1, Math.round(Number(soTrangGop)) || 4)
  return { N, co: n % N === 0 ? N : nguon === 'duplex' && n % 2 === 0 ? 2 : 1 }
}

export function chiaTheoQuyTac(tenAnh, soTrangGop, nguon) {
  const { co } = coNhom(tenAnh.length, soTrangGop, nguon)
  const nhom = []
  for (let i = 0; i < tenAnh.length; i += co) nhom.push(tenAnh.slice(i, i + co))
  return nhom
}

/** Chia danh sách ảnh thành các nhóm (mỗi nhóm 1 PDF) theo cách gộp đang chọn. */
function chiaNhom(anh, ch, nguon) {
  if (ch.cachGop === 'gop-ca-lo') return [anh]
  if (ch.cachGop === 'tach') return anh.map((a) => [a])
  return chiaTheoQuyTac(anh, ch.soTrangGop, nguon)
}

/**
 * Chia lại một nháp theo cách gộp đang chọn — dùng cho nháp "dở dang" (lượt quét lỗi
 * giữa chừng đã tạm gộp hết vào 1 file). Nhóm đầu giữ nguyên id, tên, thư mục của
 * nháp cũ; các nhóm sau thành nháp mới đứng ngay dưới. Trả về các nháp mới.
 */
export function chiaLaiNhap(ds, thuMuc, id, ch) {
  const i = tim(ds, id)
  const tl = ds.taiLieu[i]
  const nhom = chiaNhom(tl.anh, ch, tl.doDang?.nguon ?? ch.nguon)
  delete tl.doDang
  if (nhom.length < 2) return []
  const [dau, ...sau] = nhom
  const goc = Date.now().toString(36)
  const them = sau.map((g, k) => ({
    ...tl,
    id: `${tl.id}-c${goc}${k}`,
    ten: tenMoi(thuMuc, ds, ch.tienToTen || 'scan', tl.thuMuc2),
    anh: g,
    lo: g[0].split('/')[0],
    taoLuc: new Date().toISOString(),
    fileDaLuu: null,
  }))
  tl.anh = dau
  ds.taiLieu.splice(i + 1, 0, ...them)
  return them
}

/** Câu giải thích app đã chia `n` trang thế nào và vì sao — hiện sau mỗi lượt quét + ghi nhật ký. */
export function moTaChia(n, ch) {
  if (ch.doDang && ch.cachGop !== 'tach' && ch.cachGop !== 'gop-ca-lo') {
    return `lượt lỗi dở dang: tạm giữ ${n} trang trong 1 nháp — scan tiếp xong sẽ chia lại theo quy tắc`
  }
  if (ch.cachGop === 'gop-ca-lo') return `cả ${n} trang → 1 PDF (đang chọn "Mỗi lần scan → 1 PDF")`
  if (ch.cachGop === 'tach') return `mỗi trang 1 PDF (đang chọn "Luôn mỗi ảnh 1 PDF")`
  const { N, co } = coNhom(n, ch.soTrangGop, ch.nguon)
  if (co === N) return n === N ? `đúng ${N} trang → 1 PDF` : `${n} trang = ${n / N} bộ × ${N} trang → ${n / N} PDF`
  if (co === 2) return `${n} trang không chia hết cho N = ${N} → quét 2 mặt nên mỗi tờ (2 trang) 1 PDF`
  const vi = ch.nguon === 'glass' ? 'quét mặt kính' : ch.nguon === 'feeder' ? 'quét 1 mặt' : 'số trang lẻ'
  return `${n} trang không chia hết cho N = ${N} (${vi}) → mỗi trang 1 PDF`
}

/**
 * Nhận ảnh của MỘT lần scan (đã nằm trong _anh-scan/<lo>/) và chia thành các
 * tài liệu NHÁP theo cách gộp đang chọn. Chưa ghi PDF nào.
 */
export async function nhanLoScan(thuMuc, lo, tenAnh, ch) {
  const ds = await docDs(thuMuc)
  const truoc = JSON.stringify(ds)
  // Lượt lỗi giữa chừng (ch.doDang): với quy tắc "đủ N trang thì gộp", số trang dở dang
  // chưa nói lên gì → tạm gộp 1 nháp đánh dấu doDang, scan tiếp xong mới chia lại cả file.
  // "Mỗi ảnh 1 PDF" / "Mỗi lần scan → 1 PDF" không phụ thuộc số trang → chia ngay như thường.
  const tamGop = ch.doDang && ch.cachGop !== 'tach' && ch.cachGop !== 'gop-ca-lo'
  const nhom = tamGop ? [tenAnh] : chiaNhom(tenAnh, ch, ch.nguon)

  // file mới quét lấy "thư mục con của con" chung ở trên (sai thì ngay trong thư mục con)
  const thuMuc2 = loiThuMuc2(chuanThuMuc2(ch.thuMucCap3)) ? '' : chuanThuMuc2(ch.thuMucCap3)
  const moi = nhom.map((g, k) => ({
    id: `${lo}-${k + 1}`,
    ten: tenMoi(thuMuc, ds, ch.tienToTen || 'scan', thuMuc2),
    thuMuc2,
    anh: g.map((a) => `${lo}/${a}`),
    lo,
    dpi: ch.dpi,
    taoLuc: new Date().toISOString(),
    trangThai: 'nhap',
    fileDaLuu: null,
    ...(tamGop ? { doDang: { nguon: ch.nguon } } : {}),
  }))
  ds.dpiLo[lo] = ch.dpi
  ds.taiLieu.push(...moi)
  await ghiDsCoHt(thuMuc, ds, truoc, `quét ${tenAnh.length} trang`)
  return moi
}

// ── thao tác trên NHÁP (chỉ sửa danh-sach.json) ─────────────────────────────
function tim(ds, id, { canNhap = true } = {}) {
  const i = ds.taiLieu.findIndex((t) => t.id === id)
  if (i < 0) throw new LoiNguoiDung('Không thấy tài liệu này — có thể đã bị xoá.', 404)
  if (canNhap && !laNhap(ds.taiLieu[i])) throw new LoiNguoiDung('File đã lưu. Bấm "Sửa lại" để đưa về nháp trước.')
  return i
}

/**
 * Mọi thao tác trên nháp đi qua đây: đọc danh sách → sửa → ghi lại.
 * `viec(ds)` sửa ds tại chỗ. `moTa`: tên bước, hiện trên nút Hoàn tác.
 */
export async function suaNhap(thuMuc, viec, moTa = 'sửa') {
  const ds = await docDs(thuMuc)
  const truoc = JSON.stringify(ds)
  await viec(ds)
  await ghiDsCoHt(thuMuc, ds, truoc, moTa)
}

/**
 * Đổi tên nháp. Tên đã có file khác dùng (nháp khác / file đã lưu / file sẵn trên đĩa, cùng
 * thư mục con của con) → tự thêm " 2", " 3"… như người dùng vẫn tự gõ ("DC02 HUONG 2").
 */
export function doiTen(ds, id, tenGo, thuMuc) {
  const goc = chuanTenPdf(tenGo)
  const l = loiTen(goc)
  if (l) throw new LoiNguoiDung(l)
  const t = ds.taiLieu[tim(ds, id)]
  if (goc === t.ten) return
  const khac = new Set(ds.taiLieu.filter((x) => x !== t).map((x) => khoa(x.fileDaLuu || fileDich(x))))
  const choXoa = new Set(ds.choXoa.map(khoa))
  const biChiem = (ten) => {
    const k = khoa(fileDich({ ten, thuMuc2: t.thuMuc2 }))
    if (khac.has(k)) return true
    // file trên đĩa là bản đã lưu của chính nháp này (Sửa lại) / sắp bị xoá thì không tính
    if (!thuMuc || k === khoa(t.fileDaLuu ?? '') || choXoa.has(k)) return false
    return existsSync(join(thuMuc, fileDich({ ten, thuMuc2: t.thuMuc2 })))
  }
  let ten = goc
  for (let n = 2; biChiem(ten) && n < 1000; n++) ten = `${goc} ${n}`
  t.ten = ten
}

export function doiThuMuc2(ds, id, tm) {
  const thuMuc2 = chuanThuMuc2(tm)
  const l = loiThuMuc2(thuMuc2)
  if (l) throw new LoiNguoiDung(l)
  ds.taiLieu[tim(ds, id)].thuMuc2 = thuMuc2
}

/**
 * Sửa ô "thư mục con của con" chung ở trên: mọi nháp đang theo giá trị cũ `tu`
 * đổi sang `den`. Nháp đã chọn riêng thư mục khác thì giữ nguyên.
 */
export function doiThuMuc2Chung(ds, tu, den) {
  const cu = chuanThuMuc2(tu)
  const moi = chuanThuMuc2(den)
  const l = loiThuMuc2(moi)
  if (l) throw new LoiNguoiDung(l)
  for (const t of ds.taiLieu) if (laNhap(t) && chuanThuMuc2(t.thuMuc2) === cu) t.thuMuc2 = moi
}

/**
 * Chuyển một trang (ảnh `anh`) sang tài liệu `denId` ở vị trí `viTri`.
 * denId rỗng = tách trang ra thành tài liệu nháp MỚI ngay sau tài liệu cũ.
 * Tài liệu nguồn hết trang thì bị bỏ khỏi danh sách.
 */
export function chuyenTrang(ds, thuMuc, anh, denId, viTri, ch) {
  const iNguon = ds.taiLieu.findIndex((t) => t.anh.includes(anh))
  if (iNguon < 0) throw new LoiNguoiDung('Không thấy trang này.', 404)
  const nguon = ds.taiLieu[iNguon]
  if (!laNhap(nguon)) throw new LoiNguoiDung('Trang thuộc file đã lưu. Bấm "Sửa lại" trước.')

  let dich
  if (denId) {
    dich = ds.taiLieu[tim(ds, denId)]
  } else {
    dich = {
      ...nguon,
      id: `${nguon.lo}-t${Date.now().toString(36)}`,
      ten: '',
      anh: [],
      taoLuc: new Date().toISOString(),
      fileDaLuu: null,
    }
    delete dich.doDang
    delete nguon.doDang // tự tách trang ra = tự chia rồi
    dich.ten = tenMoi(thuMuc, ds, ch.tienToTen || 'scan', nguon.thuMuc2)
    ds.taiLieu.splice(iNguon + 1, 0, dich)
  }

  const viTriCu = nguon.anh.indexOf(anh)
  nguon.anh.splice(viTriCu, 1)
  let vt = Number.isInteger(viTri) ? viTri : dich.anh.length
  vt = Math.max(0, Math.min(vt, dich.anh.length))
  dich.anh.splice(vt, 0, anh)

  if (!nguon.anh.length) {
    // chuyển nốt trang cuối = gộp hẳn vào file kia → giữ tên đã đặt
    if (denId) layTenKhiGop(dich, nguon, ch.tienToTen)
    xoaKhoiDs(ds, nguon.id)
  }
}

/**
 * Xoay các trang (ảnh) thêm `goc` độ (±90, 180). Chỉ ghi góc vào danh sách —
 * ảnh gốc không bị sửa; PDF đặt /Rotate cho trang lúc Lưu.
 */
export function xoayTrang(ds, anh, goc) {
  if (![90, -90, 180].includes(goc)) throw new LoiNguoiDung('Góc xoay không hợp lệ.')
  for (const a of anh) {
    const t = ds.taiLieu.find((x) => x.anh.includes(a))
    if (!t) throw new LoiNguoiDung('Không thấy trang này.', 404)
    if (!laNhap(t)) throw new LoiNguoiDung('Trang thuộc file đã lưu. Bấm "Sửa lại" trước.')
    ds.xoayAnh[a] = ((((ds.xoayAnh[a] ?? 0) + goc) % 360) + 360) % 360
  }
}

/** Bỏ một trang khỏi nháp. Ảnh chỉ bị xoá khỏi ổ đĩa khi bấm Lưu. */
export function boTrang(ds, anh) {
  const t = ds.taiLieu.find((x) => x.anh.includes(anh))
  if (!t) throw new LoiNguoiDung('Không thấy trang này.', 404)
  if (!laNhap(t)) throw new LoiNguoiDung('Trang thuộc file đã lưu. Bấm "Sửa lại" trước.')
  t.anh.splice(t.anh.indexOf(anh), 1)
  if (!t.anh.length) xoaKhoiDs(ds, t.id)
}

/**
 * Hai file gộp làm một (`bo` biến mất vào `giu`): file nào đã được đặt tên thật
 * thì lấy tên đó, không để tên mặc định scan-NNNN đè mất. Cả hai đều đã đặt tên → giữ tên `giu`.
 */
function layTenKhiGop(giu, bo, tienTo) {
  if (laTenMacDinh(giu.ten, tienTo) && !laTenMacDinh(bo.ten, tienTo)) giu.ten = bo.ten
}

/** Gộp tài liệu `id` vào cuối tài liệu NHÁP đứng ngay trước nó. */
export function gopVaoTruoc(ds, id, tienTo) {
  const i = tim(ds, id)
  let j = i - 1
  while (j >= 0 && !laNhap(ds.taiLieu[j])) j--
  if (j < 0) throw new LoiNguoiDung('Không có file nháp nào phía trên để gộp vào.')
  ds.taiLieu[j].anh.push(...ds.taiLieu[i].anh)
  layTenKhiGop(ds.taiLieu[j], ds.taiLieu[i], tienTo)
  xoaKhoiDs(ds, id)
}

/** Tách thành mỗi trang một tài liệu nháp; trang đầu giữ tên cũ. */
export function tachTrang(ds, thuMuc, id, tienTo) {
  const i = tim(ds, id)
  const tl = ds.taiLieu[i]
  if (tl.anh.length < 2) throw new LoiNguoiDung('File chỉ có 1 trang.')
  delete tl.doDang // người dùng đã tự chia → scan tiếp sau đó không chia lại nữa
  const [dau, ...con] = tl.anh
  const them = con.map((a, k) => ({
    ...tl,
    id: `${tl.id}-t${Date.now().toString(36)}${k}`,
    ten: tenMoi(thuMuc, ds, tienTo || 'scan', tl.thuMuc2),
    anh: [a],
    fileDaLuu: null,
  }))
  tl.anh = [dau]
  ds.taiLieu.splice(i + 1, 0, ...them)
}

/** Bỏ tài liệu; nếu nó từng được lưu thì PDF cũ sẽ bị xoá khi bấm Lưu. */
function xoaKhoiDs(ds, id) {
  const i = ds.taiLieu.findIndex((t) => t.id === id)
  const t = ds.taiLieu[i]
  if (t.fileDaLuu) ds.choXoa.push(t.fileDaLuu)
  ds.taiLieu.splice(i, 1)
}

export function xoa(ds, id) {
  tim(ds, id)
  xoaKhoiDs(ds, id)
}

/**
 * File đã lưu → về nháp để sửa. PDF cũ vẫn nằm đó cho tới lần Lưu kế.
 * Ảnh đã bị xoá sau khi lưu thì lấy lại từ chính PDF vào một lô mới.
 */
export async function suaLai(ds, thuMuc, id) {
  const t = ds.taiLieu[tim(ds, id, { canNhap: false })]
  if (!t.anh.length) {
      if (!existsSync(join(thuMuc, t.fileDaLuu))) {
      throw new LoiNguoiDung(`Không thấy "${t.fileDaLuu}" — file đã bị xoá hoặc đổi tên ngoài app.`)
    }
    // PDF do app tạo → lấy nguyên ảnh gốc; PDF bị sửa / thay ngoài app → vẽ lại từng trang
    let trang
    try {
      trang = await layTrangNgoai(join(thuMuc, t.fileDaLuu))
    } catch (e) {
      throw new LoiNguoiDung(`Không đọc được "${t.fileDaLuu}": ${e.message}`)
    }
    t.anh = await ghiTrangVaoLo(ds, thuMuc, trang, 'lo-sua')
    delete t.soTrang
  }
  t.trangThai = 'nhap'
}

/** Ghi ảnh các trang ({ buf, dpi, xoay, duoi }) vào một lô mới, trả về tên ảnh để gắn vào tài liệu. */
async function ghiTrangVaoLo(ds, thuMuc, trang, tienTo) {
  const { lo, dir } = await taoLo(thuMuc, tienTo)
  const anh = []
  for (const [k, x] of trang.entries()) {
    const a = `${String(k + 1).padStart(4, '0')}${x.duoi ?? '.jpg'}`
    await writeFile(join(/*turbopackIgnore: true*/ dir, a), x.buf)
    anh.push(`${lo}/${a}`)
    if (x.xoay) ds.xoayAnh[`${lo}/${a}`] = x.xoay
  }
  // dpi theo lô: các trang của một file gần như luôn cùng dpi
  ds.dpiLo[lo] = trang[0].dpi
  return anh
}

// ── FILE NGOÀI APP (máy scan / phần mềm của hãng) ──────────────────────────
/** Đường dẫn (chữ thường) các file app đang quản lý — không tính là file ngoài. */
const fileCuaApp = (ds) => new Set([...ds.taiLieu.map((t) => t.fileDaLuu).filter(Boolean), ...ds.choXoa].map(khoa))

/** File PDF / ảnh trong thư mục con mà app chưa quản lý (quét bằng phần mềm khác, chép vào…). */
export async function dsNgoai(thuMuc, ds) {
  if (!existsSync(thuMuc)) return []
  return quetFileNgoai(thuMuc, fileCuaApp(ds ?? (await docDs(thuMuc))), THU_MUC_ANH)
}

/**
 * Đưa file ngoài vào nháp: tách trang thành ảnh, tạo tài liệu nháp cùng tên, cùng
 * thư mục. fileDaLuu = file gốc → bấm Lưu thì PDF mới thay chỗ nó (file gốc được
 * cất vào pdf-cu, Hoàn tác bước Lưu trả lại được); xoá nháp thì file gốc bị xoá khi Lưu.
 * Ảnh (JPG/PNG…) lưu ra thành PDF cùng tên. Trả về các tài liệu mới.
 */
export async function nhapNgoai(ds, thuMuc, rels) {
  const co = new Map((await dsNgoai(thuMuc, ds)).map((f) => [khoa(f.rel), f]))
  const moi = []
  const loi = []
  for (const rel of rels) {
    const f = co.get(khoa(chuanThuMuc2(rel)))
    if (!f) {
      loi.push(`"${rel}": không còn trong thư mục (hoặc đã đưa vào rồi)`)
      continue
    }
    let trang
    try {
      trang = await layTrangNgoai(join(thuMuc, f.rel))
    } catch (e) {
      loi.push(`"${f.rel}": ${e.message}`)
      continue
    }
    const anh = await ghiTrangVaoLo(ds, thuMuc, trang, 'lo-nhap')
    const t = {
      id: `nhap-${Date.now().toString(36)}-${moi.length}`,
      ten: loiTen(chuanTenPdf(f.ten)) ? `${f.ten.replace(/[^\p{L}\p{N} _.-]+/gu, '_')}` : chuanTenPdf(f.ten),
      thuMuc2: loiThuMuc2(f.thuMuc2) ? '' : f.thuMuc2,
      anh,
      lo: anh[0].split('/')[0],
      dpi: trang[0].dpi,
      taoLuc: new Date().toISOString(),
      trangThai: 'nhap',
      fileDaLuu: f.rel,
      tuNgoai: true,
    }
    ds.taiLieu.push(t)
    moi.push(t)
  }
  if (!moi.length && loi.length) throw new LoiNguoiDung('Không đưa vào nháp được — ' + loi.join('; '))
  return { moi, loi }
}

// ── LƯU: kiểm hết rồi mới ghi PDF ───────────────────────────────────────────
/**
 * Lưu mọi tài liệu nháp thành PDF. Kiểm toàn bộ TRƯỚC khi ghi bất kỳ file nào:
 * có lỗi thì không ghi gì, trả về lỗi theo từng tài liệu để giao diện tô đỏ.
 */
export async function luuTatCa(thuMuc, { lamLai = false } = {}) {
  const ds = await docDs(thuMuc)
  const truoc = JSON.stringify(ds)
  const nhap = ds.taiLieu.filter(laNhap)
  if (!nhap.length) throw new LoiNguoiDung('Không có file nháp nào để lưu.')

  // File cũ sẽ bị thay/xoá trong lần lưu này → được phép trùng chỗ với file mới.
  const fileCu = new Set([...nhap.map((t) => t.fileDaLuu).filter(Boolean), ...ds.choXoa].map(khoa))
  const daChiem = new Map(ds.taiLieu.filter((t) => !laNhap(t)).map((t) => [khoa(t.fileDaLuu), t.ten]))
  const loi = {}
  const dich = new Map()

  for (const t of nhap) {
    const l = loiTen(t.ten) || loiThuMuc2(t.thuMuc2) || (t.anh.length ? '' : 'File không còn trang nào.')
    if (l) {
      loi[t.id] = l
      continue
    }
    const rel = fileDich(t)
    const k = khoa(rel)
    if (daChiem.has(k)) loi[t.id] = `Trùng tên với file đã lưu "${daChiem.get(k)}.pdf".`
    else if (dich.has(k)) loi[t.id] = loi[dich.get(k)] = `Hai file nháp cùng tên "${rel}".`
    else if (!fileCu.has(k) && existsSync(join(thuMuc, rel))) loi[t.id] = `Trong thư mục đã có sẵn file "${rel}".`
    dich.set(k, t.id)
  }
  if (Object.keys(loi).length) {
    throw new LoiNguoiDung(`${Object.keys(loi).length} file chưa lưu được — sửa các ô báo đỏ rồi bấm Lưu lại.`, 400, { loiTheoId: loi })
  }

  // 1. dựng PDF ra file tạm cạnh chỗ đích
  const tam = []
  for (const t of nhap) {
    const rel = fileDich(t)
    await mkdir(join(/*turbopackIgnore: true*/ thuMuc, t.thuMuc2 || '.'), { recursive: true })
    const f = join(thuMuc, rel + `.${Date.now().toString(36)}.tmp`)
    await taoPdf(trangCua(thuMuc, ds, t), f)
    tam.push([t, f, rel])
  }
  // 2. dời file cũ (đổi tên / xoá / thư mục khác) vào pdf-cu — Hoàn tác bước Lưu trả nó về
  const cu = []
  for (const rel of new Set([...nhap.map((t) => t.fileDaLuu).filter(Boolean), ...ds.choXoa])) {
    if (existsSync(join(thuMuc, rel))) {
      const kho = `${Date.now().toString(36)}-${cu.length}.pdf`
      await mkdir(join(thuMuc, THU_MUC_ANH, THU_MUC_PDF_CU), { recursive: true })
      await rename(join(thuMuc, rel), join(thuMuc, THU_MUC_ANH, THU_MUC_PDF_CU, kho))
      cu.push({ rel, kho })
    }
    await xoaThuMucRong(thuMuc, rel)
  }
  // 3. đưa file tạm vào chỗ
  const luuLuc = new Date().toISOString()
  for (const [t, f, rel] of tam) {
    await rename(f, join(thuMuc, rel))
    t.trangThai = 'da-luu'
    t.fileDaLuu = rel
    t.luuLuc = luuLuc
  }
  ds.choXoa = []
  // PDF đã ghi xong → không giữ ảnh nữa (cả file lưu từ trước, khi app còn giữ ảnh).
  // Ghi lại ảnh nào nằm trong PDF nào để Hoàn tác bước Lưu lấy ảnh ra lại được.
  const moi = new Set(nhap.map((t) => t.id))
  const layLai = []
  for (const t of ds.taiLieu) {
    if (laNhap(t) || !t.anh.length) continue
    layLai.push({ rel: t.fileDaLuu, anh: t.anh, moi: moi.has(t.id) })
    t.soTrang = t.anh.length
    t.anh = []
  }
  const ht = await docHt(thuMuc)
  ht.lui.push({ moTa: `lưu ${nhap.length} file PDF`, ds: JSON.parse(truoc), luu: { layLai, cu } })
  if (!lamLai) ht.toi = []
  await ghiHt(thuMuc, ht)
  await ghiDs(thuMuc, ds)
  await donAnhThua(thuMuc, ds, ht, layLai)
  return nhap.length
}

/** Xoá các thư mục con của con bị trống sau khi dời file đi (không đụng thư mục con chính). */
async function xoaThuMucRong(thuMuc, rel) {
  const doan = rel.split(sep).slice(0, -1)
  while (doan.length) {
    try {
      await rmdir(join(thuMuc, ...doan))
    } catch {
      return // còn file hoặc không xoá được → dừng
    }
    doan.pop()
  }
}

/**
 * Dọn ảnh khi Lưu. Giữ ảnh mà nháp hiện tại hoặc một bước trong lịch sử Hoàn tác
 * còn cần (trang đã bỏ thì Hoàn tác vẫn cần nó) — TRỪ ảnh JPG vừa nằm trong PDF
 * đã lưu (`layLai`): lấy ra lại được từ PDF nên xoá cho nhẹ máy.
 */
async function donAnhThua(thuMuc, ds, ht, layLai) {
  const dangDung = new Set(ds.taiLieu.flatMap((t) => t.anh))
  for (const a of Object.keys(ds.xoayAnh)) if (!dangDung.has(a)) delete ds.xoayAnh[a]
  const loDung = new Set([...dangDung].map((a) => a.split('/')[0]))
  for (const lo of Object.keys(ds.dpiLo)) if (!loDung.has(lo) && !loDangQuet.has(lo)) delete ds.dpiLo[lo]
  await ghiDs(thuMuc, ds)

  const dung = new Set(dangDung)
  for (const b of [...ht.lui, ...ht.toi]) for (const t of b.ds?.taiLieu ?? []) for (const a of t.anh) dung.add(a)
  for (const e of layLai) for (const a of e.anh) if (/\.jpe?g$/i.test(a) && !dangDung.has(a)) dung.delete(a)
  const goc = join(thuMuc, THU_MUC_ANH)
  for (const e of await readdir(goc, { withFileTypes: true })) {
    // lô đang quét dở (Lưu trong lúc máy đang chạy) chưa có trong danh sách — đừng xoá
    if (!e.isDirectory() || !e.name.startsWith('lo-') || loDangQuet.has(e.name)) continue
    const anh = await readdir(join(goc, e.name))
    let con = 0
    for (const a of anh) {
      if (dung.has(`${e.name}/${a}`)) con++
      else await rm(join(goc, e.name, a), { force: true })
    }
    if (!con) await rm(join(goc, e.name), { recursive: true, force: true })
  }
}

// ── lô scan ─────────────────────────────────────────────────────────────────
/** Kiểm tài liệu còn là nháp TRƯỚC khi quét "scan tiếp" — khỏi kéo giấy rồi mới báo lỗi. */
export async function kiemConNhap(thuMuc, id) {
  tim(await docDs(thuMuc), id)
}

/**
 * Scan tiếp: nối ảnh của lần quét này vào CUỐI tài liệu nháp `id`.
 * Nháp đó là nháp dở dang (lượt trước lỗi giữa chừng) và lượt này quét trọn vẹn
 * (`loi` rỗng) → chia lại cả file theo cách gộp đang chọn, trả các nháp mới ở `chia`.
 * Lượt này lại lỗi → chỉ nối, vẫn giữ dở dang chờ lượt sau.
 */
export async function noiLoVao(thuMuc, lo, tenAnh, id, dpi, { loi = '', ch = null } = {}) {
  const ds = await docDs(thuMuc)
  const truoc = JSON.stringify(ds)
  const t = ds.taiLieu[tim(ds, id)]
  t.anh.push(...tenAnh.map((a) => `${lo}/${a}`))
  ds.dpiLo[lo] = dpi
  let chia = []
  if (t.doDang && !loi && ch) chia = chiaLaiNhap(ds, thuMuc, id, ch)
  const moTa = `scan tiếp ${tenAnh.length} trang vào "${t.ten}"` + (chia.length ? ` rồi chia thành ${chia.length + 1} file` : '')
  await ghiDsCoHt(thuMuc, ds, truoc, moTa)
  return { ...t, chia }
}

/** Chuẩn bị thư mục cho một lần scan mới (hoặc lô ảnh lấy lại từ PDF), trả về tên lô + đường dẫn. */
export async function taoLo(thuMuc, tienTo = 'lo') {
  const d = new Date()
  const p = (n, k = 2) => String(n).padStart(k, '0')
  let lo = `${tienTo}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  const goc = await taoThuMucAnh(thuMuc)
  let k = 1
  while (existsSync(join(goc, lo + (k > 1 ? `-${k}` : '')))) k++
  if (k > 1) lo += `-${k}`
  const dir = join(goc, lo)
  await mkdir(dir, { recursive: true })
  return { lo, dir }
}

/** Ảnh trong thư mục lô, sắp theo số tự nhiên (2.jpg trước 10.jpg). */
export async function anhTrongLo(dir) {
  const ds = (await readdir(dir)).filter((f) => /\.(jpe?g|png)$/i.test(f))
  ds.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const ra = []
  for (const f of ds) if ((await stat(join(dir, f))).size > 0) ra.push(f)
  return ra
}
