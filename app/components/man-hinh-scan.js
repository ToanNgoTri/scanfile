'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { dsMaNhanh, dsNguoi, ghepMaNhanh, MA_GOI_Y, MA_NHANH_MAC_DINH, NHOM_PHIM, phimCua } from '@/lib/ma-ten'
import { chuanThuMuc2, CO_ANH, DongDaLuu, TheNhap } from './the-tai-lieu'
import XemAnh from './xem-anh'
import { moTaLoiMay } from '@/lib/loi-may'

const HT_TRONG = { so: 0, moTa: '', soLamLai: 0, moTaLamLai: '' }

/**
 * Tab / Shift+Tab đi vòng: ô "thư mục con của con" → nút Bắt đầu scan (Enter là quét)
 * → ô TÊN của từng file nháp → nút Lưu → lại ô con của con. Chưa có nháp thì chỉ
 * nhảy ô con của con → Bắt đầu scan, còn lại Tab như thường. Khỏi Tab qua hàng chục nút ▲◀▶▼ của từng trang;
 * ô tên được bôi đen sẵn để gõ đè, rời ô = tên được lưu như khi bấm Enter.
 * Lưu xong (không còn gì được chọn) Tab về ô con của con.
 * Đang ở các ô cấu hình khác hoặc đang xem ảnh to thì Tab chạy như thường.
 */
function diOTen(e) {
  const cap3 = document.querySelector('input[data-o-cap3]')
  const nutScan = document.querySelector('button[data-nut-scan]:not(:disabled)')
  const nutLuu = document.querySelector('button[data-nut-luu]:not(:disabled)')
  const ten = [...document.querySelectorAll('input[data-o-ten]')]
  const el = document.activeElement
  if (!ten.length) {
    // chưa có nháp (hoặc vừa Lưu xong): chưa chọn gì → ô con của con; ô con của con → Bắt đầu scan
    if (e.shiftKey) return
    const o = !el || el === document.body ? cap3 : el === cap3 ? nutScan : null
    if (!o) return
    e.preventDefault()
    o.focus({ preventScroll: true })
    if (o.tagName === 'INPUT') o.select()
    o.scrollIntoView({ block: 'center', behavior: 'smooth' })
    return
  }
  const ds = [cap3, nutScan, ...ten, nutLuu].filter(Boolean)
  if (el?.closest?.('[role="dialog"]')) return
  const the = el?.closest?.('[data-nhap]')
  const trong = !el || el === document.body
  if (!trong && !the && !ds.includes(el)) return
  e.preventDefault()
  let i = ds.indexOf(el)
  if (i < 0 && the) i = ds.indexOf(the.querySelector('input[data-o-ten]'))
  const k = i < 0 ? (e.shiftKey ? ds.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + ds.length) % ds.length
  const o = ds[k]
  o.focus({ preventScroll: true })
  if (o.tagName === 'INPUT') o.select()
  o.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

async function goiApi(url, opts = {}) {
  const r = await fetch(url, {
    ...opts,
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) {
    const e = new Error(j.loi || `Lỗi ${r.status}`)
    e.chiTiet = j
    throw e
  }
  return j
}

/**
 * Nhóm tạm các trang của lượt đang quét theo cách gộp đang chọn, để gõ tên trước:
 * [{ dau, so, du }] — trang đầu (từ 0), số trang, đã đủ trang chưa. Lượt xong mới
 * biết tổng số trang nên cách chia thật có thể khác (xem ganTenTam).
 */
function nhomTam(n, ch) {
  if (!n) return []
  if (ch?.cachGop === 'gop-ca-lo') return [{ dau: 0, so: n, du: false }]
  const N = ch?.cachGop === 'tach' ? 1 : Math.max(1, Math.round(Number(ch?.soTrangGop)) || 4)
  const ra = []
  for (let dau = 0; dau < n; dau += N) ra.push({ dau, so: Math.min(N, n - dau), du: n - dau >= N })
  return ra
}

const ngu = (ms) => new Promise((r) => setTimeout(r, ms))

/** Chế độ liên tục: cảm biến báo trống quá lâu thế này thì vẫn quét thử (cảm biến có lúc sai). */
const CHO_TOI_DA = 30_000

const DRIVER = [
  ['twain', 'TWAIN (khuyên dùng cho DR-F120)'],
  ['wia', 'WIA (Windows)'],
  ['gia-lap', 'Giả lập — thử khi chưa cắm máy'],
]

export default function ManHinhScan() {
  const [ch, setCh] = useState(null)
  const [tt, setTt] = useState(null)
  const [may, setMay] = useState({ dang: true, thietBi: [] })
  const [taiLieu, setTaiLieu] = useState([])
  // { so, moTa }: số bước hoàn tác được + tên bước gần nhất
  const [hoanTac, setHoanTac] = useState(HT_TRONG)
  // file PDF / ảnh do máy scan hay phần mềm của hãng tạo trong thư mục con — chưa vào nháp
  const [ngoai, setNgoai] = useState([])
  const [dangNhap, setDangNhap] = useState(null) // rel đang đưa vào nháp, '*' = tất cả
  const [moi, setMoi] = useState(() => new Set())
  const [dangScan, setDangScan] = useState(false)
  const [lienTuc, setLienTuc] = useState(false)
  const [trangThai, setTrangThai] = useState('')
  const [thongBao, setThongBao] = useState(null)
  const [xem, setXem] = useState(null) // { id, k } — tra tài liệu mới nhất mỗi lần vẽ
  const [dangDung, setDangDung] = useState(false)
  const [dangScanVao, setDangScanVao] = useState(null)
  const [hopThoai, setHopThoai] = useState('')
  // lượt đang quét: các trang máy vừa kéo xong (hiện ngay, chưa chia file) + số tờ đã quét
  const [xemTruoc, setXemTruoc] = useState([])
  // đang xem to 1 trang của lượt ĐANG QUÉT: chỉ số trang (id ảnh đổi khi NAPS2 xuất xong)
  const [xemQuet, setXemQuet] = useState(null)
  const [soTrangQuet, setSoTrangQuet] = useState(0)
  const daiXemRef = useRef(null)
  // tên gõ sẵn cho từng nhóm trang của lượt đang quét (theo thứ tự nhóm) — gán vào nháp khi lượt xong
  const [tenTam, setTenTam] = useState([])
  const tenTamRef = useRef([])
  const datTenTam = (g, v) => {
    const ds = [...tenTamRef.current]
    ds[g] = v
    tenTamRef.current = ds
    setTenTam(ds)
  }
  const daDungRef = useRef(false)
  const [doiTenTm, setDoiTenTm] = useState(null)
  // tên thư mục con đang gõ khi trong thư mục có nháp: nháp đi theo tên mới (đổi tên trên ổ đĩa)
  const [conGo, setConGo] = useState(null)
  const [loiCon, setLoiCon] = useState('')
  // "thư mục con của con" chung đã áp dụng lần cuối: nháp đang ở thư mục này là nháp
  // "theo ô trên" — sửa ô trên thì chúng đổi theo ngay (live); nháp đã chọn riêng thì giữ
  const [capCu, setCapCu] = useState(null)
  const [loiCap, setLoiCap] = useState('')
  const dangDoiConRef = useRef(false)
  const [cuonXuong, setCuonXuong] = useState(false)
  const [loiLuu, setLoiLuu] = useState({})
  // cỡ thumbnail: tiện riêng từng người xem → localStorage (lỗi thì dùng mặc định)
  const [coAnh, setCoAnhState] = useState(() => {
    try {
      return localStorage.getItem('scanfile-co-anh') || 'vua'
    } catch {
      return 'vua'
    }
  })
  const setCoAnh = (v) => {
    setCoAnhState(v)
    try {
      localStorage.setItem('scanfile-co-anh', v)
    } catch {
      /* trình duyệt chặn lưu — chỉ mất phần nhớ */
    }
  }
  const [dangLuu, setDangLuu] = useState(false)
  const dangLuuRef = useRef(false)

  const lienTucRef = useRef(false)
  const dangScanRef = useRef(false)
  // bấm "Quét ngay" lúc đang chờ cảm biến báo có giấy
  const quetNgayRef = useRef(false)
  const daXongRef = useRef(false)
  const [dangXong, setDangXong] = useState(false)
  const [dangChoGiay, setDangChoGiay] = useState(false)
  const daNapRef = useRef(false)
  const lamMoiRef = useRef(false)
  const [dangLamMoi, setDangLamMoi] = useState(false)

  // ── nạp cấu hình ────────────────────────────────────────────────────────
  useEffect(() => {
    goiApi('/api/cau-hinh')
      .then(setCh)
      .catch((e) => setThongBao({ loi: true, text: e.message }))
  }, [])

  // ── lưu cấu hình (trễ 400ms sau lần sửa cuối) ───────────────────────────
  useEffect(() => {
    if (!ch) return
    if (!daNapRef.current) {
      daNapRef.current = true
      return
    }
    const t = setTimeout(() => goiApi('/api/cau-hinh', { method: 'PUT', body: ch }).catch(() => {}), 400)
    return () => clearTimeout(t)
  }, [ch])

  const napTaiLieu = useCallback(async (thuMuc) => {
    if (!thuMuc) {
      setHoanTac(HT_TRONG)
      setNgoai([])
      return setTaiLieu([])
    }
    try {
      const r = await goiApi(`/api/tai-lieu?thuMuc=${encodeURIComponent(thuMuc)}`)
      setTaiLieu(r.taiLieu)
      setNgoai(r.ngoai ?? [])
      setHoanTac(r.hoanTac ?? HT_TRONG)
    } catch {
      setTaiLieu([])
      setNgoai([])
      setHoanTac(HT_TRONG)
    }
  }, [])

  const napThuMuc = useCallback(
    async (goc, con) => {
      try {
        const r = await goiApi(`/api/thu-muc?goc=${encodeURIComponent(goc)}&con=${encodeURIComponent(con)}`)
        if (r.doiTenNgoai) {
          // ai đó đổi tên thư mục con trong Explorer → server đã ghi tên mới vào cấu hình, ở đây đổi theo
          setCh((c) => (c && c.thuMucCon === r.doiTenNgoai.tu ? { ...c, thuMucCon: r.doiTenNgoai.den } : c))
          setThongBao({ text: `Thư mục con vừa được đổi tên bên ngoài: "${r.doiTenNgoai.tu}" → "${r.doiTenNgoai.den}". App đã đổi theo.` })
        }
        setTt(r)
        await napTaiLieu(r.tonTai ? r.duongDan : '')
      } catch (e) {
        setTt({ loi: e.message })
        setTaiLieu([])
      }
    },
    [napTaiLieu],
  )

  // ── thư mục ra đổi → kiểm đã có chưa, nạp danh sách PDF ─────────────────
  const goc = ch?.thuMucGoc
  const con = ch?.thuMucCon
  useEffect(() => {
    if (goc === undefined) return
    const t = setTimeout(() => napThuMuc(goc, con), 300)
    return () => clearTimeout(t)
  }, [goc, con, napThuMuc])

  // ── danh sách máy scan theo driver ──────────────────────────────────────
  const driver = ch?.driver
  const napMay = useCallback(async (d) => {
    setMay((m) => ({ ...m, dang: true }))
    try {
      setMay({ dang: false, ...(await goiApi(`/api/may-scan?driver=${d}`)) })
    } catch (e) {
      setMay({ dang: false, thietBi: [], loi: e.message })
    }
  }, [])
  useEffect(() => {
    if (!driver) return
    const t = setTimeout(() => napMay(driver), 0)
    return () => clearTimeout(t)
  }, [driver, napMay])

  const sua = (k) => (e) => {
    const v = e.target.type === 'number' ? Number(e.target.value) : e.target.value
    setCh((c) => ({ ...c, [k]: v }))
  }

  // ── scan ────────────────────────────────────────────────────────────────
  async function scanMotLan(noiVao, lyDo) {
    if (dangDoiConRef.current) throw new Error('Đang đổi tên thư mục con — bấm quét lại sau giây lát.')
    // lưu ngay, không chờ debounce: server scan theo cấu hình đã lưu
    await goiApi('/api/cau-hinh', { method: 'PUT', body: ch })
    setTrangThai('Đang quét… (máy đang kéo giấy)')
    tenTamRef.current = []
    setTenTam([])
    const r = await goiApi('/api/scan', { method: 'POST', body: { noiVao, lyDo } })
    const ghiChuTen = !noiVao && r.moi?.length ? await ganTenTam(r) : ''
    if (r.daDung) {
      setThongBao({
        text:
          'Đã dừng scan. Lượt đang quét dở không giữ trang nào — đặt lại giấy rồi quét lại.\n' +
          'Lượt quét ngay sau khi dừng có thể chậm khoảng 1 phút vì máy cần khởi động lại.',
      })
      return r
    }
    if (r.soTrang && r.loi) {
      // lỗi giữa chừng: server đã giữ các trang quét được thành nháp → hiện ra, báo lỗi, dừng
      setMoi(new Set(r.noiVao ? [r.noiVao.id] : r.moi.map((t) => t.id)))
      await napThuMuc(ch.thuMucGoc, ch.thuMucCon)
      const ten = r.noiVao?.ten ?? r.moi[0]?.ten
      // "mỗi ảnh 1 PDF" / "mỗi lần scan 1 PDF": server đã chia như thường → quét tiếp lượt mới là xong.
      // Quy tắc N trang: tạm gộp 1 nháp dở dang → scan tiếp vào đó, xong sẽ tự chia lại.
      const daChia = !r.noiVao && !r.moi.some((t) => t.doDang)
      throw new Error(
        `${r.loi}\n\n` +
          (daChia
            ? `Đã giữ ${r.soTrang} trang quét được trước khi lỗi thành ${r.moi.length} file nháp (viền xanh), chia như thường. ` +
              'Không cần quét lại từ đầu: xử lý máy xong, đặt các tờ CHƯA quét vào rồi bấm Bắt đầu scan.'
            : `Đã tạm giữ ${r.soTrang} trang quét được trước khi lỗi trong file nháp "${ten}" (viền xanh). ` +
              'Không cần quét lại từ đầu: xử lý máy xong, đặt các tờ CHƯA quét vào rồi bấm "📠 Scan tiếp vào file này" ở file đó — ' +
              'quét xong app tự chia cả file theo cách gộp. Không quét tiếp thì bấm "✂ Chia theo cách gộp".') +
          ghiChuTen,
      )
    }
    if (r.soTrang && r.noiVao) {
      const chia = r.noiVao.chia ?? []
      setMoi(new Set([r.noiVao.id, ...chia.map((t) => t.id)]))
      await napThuMuc(ch.thuMucGoc, ch.thuMucCon)
      setThongBao({
        text: chia.length
          ? `Đã scan tiếp ${r.soTrang} trang vào "${r.noiVao.ten}" rồi chia cả file theo cách gộp → ${chia.length + 1} file nháp.`
          : `Đã scan tiếp ${r.soTrang} trang vào cuối "${r.noiVao.ten}".`,
      })
    } else if (r.soTrang) {
      setMoi(new Set(r.moi.map((t) => t.id)))
      await napThuMuc(ch.thuMucGoc, ch.thuMucCon)
      const kieu = r.moi.length === 1 && r.soTrang > 1 ? 'gộp thành 1 file nháp' : `${r.moi.length} file nháp`
      setThongBao({
        text: `Đã quét ${r.soTrang} trang → ${kieu}${r.cachChia ? ` (${r.cachChia})` : ''}. Sửa xong bấm Lưu để ghi PDF.${ghiChuTen}`,
      })
    }
    return r
  }

  /**
   * Gán tên đã gõ trong lúc quét vào các nháp vừa tạo. Ghép theo TRANG ĐẦU của nhóm:
   * cách chia thật (lúc lượt xong mới biết đủ số trang) có thể khác nhóm tạm —
   * vd 6 trang với N = 4 thành 3 file 2 trang — thì tên nào không khớp trang đầu được báo lại.
   */
  async function ganTenTam(r) {
    const ten = tenTamRef.current
    tenTamRef.current = []
    setTenTam([])
    if (!ten.some((t) => t?.trim())) return ''
    const theoTrangDau = new Map()
    let vt = 0
    for (const t of r.moi) {
      theoTrangDau.set(vt, t)
      vt += t.anh.length
    }
    const nhom = nhomTam(r.soTrang, ch)
    const sot = []
    let kq = null
    for (const [g, t] of ten.entries()) {
      const go = t?.trim()
      if (!go) continue
      const tl = nhom[g] && theoTrangDau.get(nhom[g].dau)
      if (!tl) {
        sot.push(`"${go}"`)
        continue
      }
      try {
        kq = await goiApi('/api/tai-lieu', { method: 'POST', body: { thuMuc: r.thuMuc, hanhDong: 'doi-ten', id: tl.id, ten: go } })
      } catch (e) {
        sot.push(`"${go}" (${e.message})`)
      }
    }
    if (kq) {
      setTaiLieu(kq.taiLieu)
      setNgoai(kq.ngoai ?? [])
      setHoanTac(kq.hoanTac ?? HT_TRONG)
    }
    return sot.length ? `\nChưa gán được tên ${sot.join(', ')} — cách chia file khác lúc đang quét, đặt lại ở file nháp bên dưới.` : ''
  }

  /**
   * true = có giấy, null = máy không báo được (cứ quét), false = trống.
   * Ở chế độ liên tục thì chờ tới khi có giấy; người dùng tắt liên tục giữa chừng → false.
   */
  async function choGiay() {
    // Cảm biến DR-F120 đôi khi báo "trống" dù đã đặt giấy (người dùng gặp thật) →
    // không tin tuyệt đối: có nút "Quét ngay", và chờ quá CHO_TOI_DA vẫn quét thử.
    const batDau = Date.now()
    quetNgayRef.current = false
    for (;;) {
      if (!lienTucRef.current) return 'dung'
      if (quetNgayRef.current) return 'ngay'
      let g = null
      try {
        g = (await goiApi('/api/giay')).coGiay
      } catch {
        return 'thu'
      }
      if (g === true) return 'co'
      if (g === null) return 'thu' // cảm biến không đọc được → cứ quét
      const con = Math.ceil((CHO_TOI_DA - (Date.now() - batDau)) / 1000)
      if (con <= 0) return 'thu'
      setDangChoGiay(true)
      setTrangThai(`Đang chờ đặt giấy… (cảm biến báo khay trống — tự quét thử sau ${con} giây)`)
      await ngu(800)
    }
  }

  /** noiVao = id file nháp → "scan tiếp": quét MỘT lượt, nối trang vào cuối file đó. */
  async function batDauScan(noiVao) {
    if (dangScanRef.current) return
    if (typeof noiVao !== 'string') noiVao = null
    daDungRef.current = false
    daXongRef.current = false
    lamMoiRef.current = false
    setDangScanVao(noiVao)
    dangScanRef.current = true
    setDangScan(true)
    setThongBao(null)
    // Cảm biến báo CÓ giấy mà quét ra 0 trang → cảm biến của máy này không đáng
    // tin (đã gặp ở máy khác: luôn báo có giấy, vòng liên tục quét mãi). Khi đó bỏ
    // cảm biến, chờ giữa các lần thử và ghi rõ là đang chờ giấy.
    let camBienSai = false
    try {
      do {
        // Quét một lần / scan tiếp: người dùng bấm là quét luôn, KHÔNG hỏi cảm biến —
        // cảm biến báo sai "trống" thì máy không chạy (đã gặp). Chỉ chế độ liên tục
        // mới chờ cảm biến, để khỏi quét thử liên miên khi khay trống.
        let giay = 'mot-lan'
        // mặt kính chỉ có một tờ: quét liên tục sẽ ra mãi cùng một tờ
        if (ch.nguon === 'glass') lienTucRef.current = false
        if (lienTucRef.current && !noiVao) {
          giay = camBienSai ? 'thu' : await choGiay()
          setDangChoGiay(false)
          if (giay === 'dung') break
        }
        const r = await scanMotLan(noiVao, giay)
        if (r.daDung || daDungRef.current || daXongRef.current) break
        if (!r.soTrang && lienTucRef.current && !noiVao) {
          if (giay === 'co' && !camBienSai) {
            camBienSai = true
            setThongBao({
              text: 'Máy này không báo đúng cảm biến khay giấy — khi khay trống, app sẽ thử quét lại mỗi 5 giây. Bấm ✓ Xong để thôi.',
            })
          }
          for (let s = 5; s > 0 && lienTucRef.current; s--) {
            setTrangThai(`Khay trống — chờ đặt giấy (thử lại sau ${s} giây)…`)
            await ngu(1000)
          }
          continue
        }
        if (!r.soTrang && (noiVao || !lienTucRef.current)) {
          setThongBao({
            loi: true,
            text:
              ch.nguon === 'duplex' || ch.nguon === 'feeder'
                ? 'Không quét được trang nào — khay nạp đang trống? Giấy đặt trên mặt kính thì chọn Nguồn giấy: "Mặt kính" hoặc "Tự động".'
                : 'Không quét được trang nào — khay giấy đang trống?',
          })
        }
      } while (lienTucRef.current && !noiVao)
    } catch (e) {
      setThongBao({ loi: true, text: e.message })
      lienTucRef.current = false
      setLienTuc(false)
    } finally {
      dangScanRef.current = false
      setDangScan(false)
      setDangScanVao(null)
      setDangChoGiay(false)
      setDangXong(false)
      setDangDung(false)
      setHopThoai('')
      setTrangThai('')
      // Làm mới giữa lúc quét: thay câu "Đã dừng scan…" bằng thông báo làm mới
      if (lamMoiRef.current) setThongBao({ text: 'Đã làm mới — sẵn sàng cho đợt scan khác.' })
    }
  }

  /** Dừng ngay: tắt liên tục + giết tiến trình quét ở server. */
  /**
   * Xong: tắt liên tục, kết thúc lượt đang quét nhưng GIỮ các trang đã quét
   * (server đóng hộp thoại "thêm giấy?" của driver; quá 15 giây thì ngắt và nhặt
   * trang từ recovery của NAPS2). Lượt đang chạy trả kết quả về như thường.
   */
  async function xongScan() {
    daXongRef.current = true
    batTatLienTuc(false)
    quetNgayRef.current = false
    setDangXong(true)
    setTrangThai('Đang kết thúc — giữ các trang đã quét…')
    try {
      await goiApi('/api/scan', { method: 'PUT' })
    } catch {
      /* đang chờ giấy, không có lượt nào chạy — vòng lặp tự thoát */
    }
  }

  async function dungScan() {
    daDungRef.current = true
    batTatLienTuc(false)
    setDangDung(true)
    setTrangThai('Đang dừng…')
    try {
      await goiApi('/api/scan', { method: 'DELETE' })
    } catch {
      /* server không có lượt nào đang chạy (đang chờ giấy) — vòng lặp tự thoát */
    }
  }

  // Trong lúc quét: hỏi server mỗi giây xem driver có đang hiện hộp thoại lỗi không,
  // và máy đã kéo xong những trang nào (hiện ngay, không chờ quét hết khay)
  useEffect(() => {
    if (!dangScan) return
    const t = setInterval(() => {
      goiApi('/api/scan')
        .then((r) => {
          setHopThoai(r.hopThoai || '')
          setSoTrangQuet(r.dang ? r.soTrang || 0 : 0)
          const ds = r.dang ? (r.xemTruoc ?? []) : []
          setXemTruoc((cu) => (cu.join('|') === ds.join('|') ? cu : ds))
        })
        .catch(() => {})
    }, 1000)
    return () => {
      clearInterval(t)
      setXemTruoc([])
      setSoTrangQuet(0)
      setXemQuet(null) // quét xong: ảnh đã thành nháp, xem to bằng Ctrl+Space như thường
    }
  }, [dangScan])
  // trang mới nhất luôn trong tầm mắt
  useEffect(() => {
    const el = daiXemRef.current
    // đang gõ tên ở một nhóm thì đừng kéo dải ảnh đi chỗ khác
    if (!el || el.contains(document.activeElement)) return
    const dai = el.querySelectorAll('[data-dai-trang]')
    const cuoi = dai[dai.length - 1]
    if (cuoi) cuoi.scrollLeft = cuoi.scrollWidth
  }, [xemTruoc])

  // Thư mục con bị đổi tên / tạo / xoá bên ngoài app (Explorer, người khác qua mạng):
  // quay lại cửa sổ app thì nạp lại hẳn; ngoài ra cứ 3 giây hỏi nhẹ, có đổi mới nạp lại.
  const kiemNgoaiRef = useRef(null)
  useEffect(() => {
    kiemNgoaiRef.current = async (hetCa) => {
      if (!ch || dangScanRef.current || dangLuuRef.current || dangDoiConRef.current || conGo !== null) return
      if (typeof document !== 'undefined' && document.hidden) return
      const [g0, c0] = [ch.thuMucGoc, ch.thuMucCon]
      if (hetCa) return napThuMuc(g0, c0)
      try {
        const r = await goiApi(`/api/thu-muc?goc=${encodeURIComponent(g0)}&con=${encodeURIComponent(c0)}`)
        const doi =
          r.doiTenNgoai || !tt || r.tonTai !== tt.tonTai || r.soDaLuu !== tt.soDaLuu || r.soNhap !== tt.soNhap || r.soNgoai !== tt.soNgoai || r.soTuDong !== tt.soTuDong
        if (doi) await napThuMuc(g0, c0)
        else if (JSON.stringify(r) !== JSON.stringify(tt)) setTt(r)
      } catch {
        /* server bận / mất kết nối chốc lát — lần sau hỏi lại */
      }
    }
  })
  useEffect(() => {
    const chay = (hetCa) => kiemNgoaiRef.current?.(hetCa)
    const t = setInterval(() => chay(false), 3000)
    const khiVe = () => chay(true)
    const khiHien = () => !document.hidden && chay(true)
    window.addEventListener('focus', khiVe)
    document.addEventListener('visibilitychange', khiHien)
    return () => {
      clearInterval(t)
      window.removeEventListener('focus', khiVe)
      document.removeEventListener('visibilitychange', khiHien)
    }
  }, [])

  /**
   * Làm mới: xong mọi việc rồi thì về trạng thái ban đầu để làm đợt khác —
   * huỷ lượt quét còn treo, thư mục con về mặc định, xoá thông báo / đánh dấu.
   */
  async function lamMoi() {
    if (dangLamMoi) return
    const canhBao = []
    if (dangScan) canhBao.push('Đang có lượt quét — sẽ bị HUỶ, không giữ trang nào của lượt đó.')
    const soNhap = taiLieu.filter((t) => t.trangThai === 'nhap').length
    if (soNhap) canhBao.push(`Còn ${soNhap} file nháp chưa lưu — vẫn nằm trong thư mục "${con}", chọn lại thư mục đó là thấy.`)
    if (canhBao.length && !confirm(`${canhBao.join('\n')}\n\nVẫn làm mới?`)) return
    setDangLamMoi(true)
    lamMoiRef.current = true
    daDungRef.current = true
    batTatLienTuc(false)
    try {
      const r = await goiApi('/api/lam-moi', { method: 'POST' })
      daNapRef.current = false // cấu hình vừa lưu ở server — không PUT lại
      setCh(r.ch)
      setMoi(new Set())
      setLoiLuu({})
      setXem(null)
      setDoiTenTm(null)
      setHopThoai('')
      setTrangThai('')
      setThongBao({ text: 'Đã làm mới — sẵn sàng cho đợt scan khác.' })
    } catch (e) {
      setThongBao({ loi: true, text: e.message })
    } finally {
      setDangLamMoi(false)
    }
  }

  /**
   * Thư mục con đang có nháp mà gõ tên khác → ĐỔI TÊN thư mục trên ổ đĩa để nháp
   * đi theo (chưa có nháp thì gõ tên = chuyển sang thư mục khác như cũ).
   * Tên trùng một thư mục đã có → chuyển sang thư mục đó, nháp ở lại thư mục cũ.
   */
  async function apDungCon(go) {
    const tenMoi = go.trim()
    // gõ tiếp trong lúc đang đổi thì giữ chữ đang gõ
    const xong = () => setConGo((g) => (g === go ? null : g))
    if (tenMoi === con) {
      setLoiCon('')
      return xong()
    }
    if (!tenMoi) return setLoiCon('Tên thư mục con không được để trống.')
    if (dangDoiConRef.current) return
    const daCo = (tt?.thuMucCon ?? []).find((t) => t.toLowerCase() === tenMoi.toLowerCase())
    if (daCo && daCo.toLowerCase() !== con.toLowerCase()) {
      setLoiCon('')
      setCh((c) => ({ ...c, thuMucCon: daCo }))
      setThongBao({ text: `Đã có thư mục "${daCo}" — chuyển sang thư mục đó. File nháp vẫn nằm trong "${con}".` })
      return xong()
    }
    dangDoiConRef.current = true
    try {
      await goiApi('/api/thu-muc', { method: 'POST', body: { goc, con, hanhDong: 'doi-ten', tenMoi } })
      setLoiCon('')
      setCh((c) => ({ ...c, thuMucCon: tenMoi }))
      xong()
      await napThuMuc(goc, tenMoi)
    } catch (e) {
      setLoiCon(e.message)
    } finally {
      dangDoiConRef.current = false
    }
  }

  function batTatLienTuc(b) {
    lienTucRef.current = b
    setLienTuc(b)
  }

  // ── thao tác thư mục ────────────────────────────────────────────────────
  async function moThuMuc() {
    try {
      await goiApi('/api/thu-muc', { method: 'POST', body: { goc, con, hanhDong: 'mo' } })
      await napThuMuc(goc, con)
    } catch (e) {
      setThongBao({ loi: true, text: e.message })
    }
  }

  async function luuDoiTenThuMuc() {
    const tenMoi = doiTenTm?.trim()
    if (!tenMoi || tenMoi === con) return setDoiTenTm(null)
    try {
      await goiApi('/api/thu-muc', { method: 'POST', body: { goc, con, hanhDong: 'doi-ten', tenMoi } })
      setDoiTenTm(null)
      setCh((c) => ({ ...c, thuMucCon: tenMoi }))
      setThongBao({ text: `Đã đổi tên thư mục thành "${tenMoi}".` })
    } catch (e) {
      setThongBao({ loi: true, text: e.message })
    }
  }

  // ── thao tác trên nháp (chỉ sửa danh sách) và Lưu (ghi PDF) ────────────
  /** Trả về chuỗi lỗi hoặc null. imLoi: để thẻ tự hiện lỗi dưới ô thay vì báo chung. */
  async function thaoTac(body, { imLoi = false } = {}) {
    try {
      const r = await goiApi('/api/tai-lieu', { method: 'POST', body: { thuMuc: tt.duongDan, ...body } })
      setTaiLieu(r.taiLieu)
      setNgoai(r.ngoai ?? [])
      setHoanTac(r.hoanTac ?? HT_TRONG)
      if (body.id) setLoiLuu(({ [body.id]: _, ...con }) => con)
      if (body.hanhDong === 'sua-lai') setThongBao({ text: 'Đã đưa về nháp — sửa xong bấm Lưu.' })
      if (body.hanhDong === 'hoan-tac' || body.hanhDong === 'lam-lai') {
        setLoiLuu({})
        setThongBao({ text: `${body.hanhDong === 'hoan-tac' ? 'Đã hoàn tác' : 'Đã làm lại'}: ${r.hoanTacBuoc}.` })
        // bước Lưu ghi/gỡ PDF trên ổ đĩa → số file, thư mục con của con đổi theo
        if (/^lưu /.test(r.hoanTacBuoc)) await napThuMuc(goc, con)
      }
      return null
    } catch (e) {
      if (!imLoi) setThongBao({ loi: true, text: e.message })
      return e.message
    }
  }

  /** Đưa file của phần mềm khác vào nháp (tách trang) — rel = một file, không truyền = tất cả. */
  async function nhapNgoai(rel) {
    if (dangNhap) return
    const rels = rel ? [rel] : ngoai.map((f) => f.rel)
    setDangNhap(rel ?? '*')
    try {
      const r = await goiApi('/api/tai-lieu', { method: 'POST', body: { thuMuc: tt.duongDan, hanhDong: 'nhap-ngoai', rels } })
      setTaiLieu(r.taiLieu)
      setNgoai(r.ngoai ?? [])
      setHoanTac(r.hoanTac ?? HT_TRONG)
      setMoi(new Set(r.nhap?.moi ?? []))
      const so = r.nhap?.moi?.length ?? 0
      setThongBao({
        loi: !!r.nhap?.loi?.length,
        text:
          `Đã đưa ${so} file vào nháp (viền xanh) — gộp, tách, xoay, đổi tên như file quét bằng app. ` +
          'Bấm Lưu thì PDF mới thay chỗ file gốc (Hoàn tác được).' +
          (r.nhap?.loi?.length ? `\nKhông đưa vào được: ${r.nhap.loi.join('; ')}` : ''),
      })
    } catch (e) {
      setThongBao({ loi: true, text: e.message })
    } finally {
      setDangNhap(null)
    }
  }

  async function luu() {
    if (dangLuuRef.current) return
    dangLuuRef.current = true
    setDangLuu(true)
    try {
      const r = await goiApi('/api/tai-lieu', { method: 'POST', body: { thuMuc: tt.duongDan, hanhDong: 'luu' } })
      setTaiLieu(r.taiLieu)
      setNgoai(r.ngoai ?? [])
      setHoanTac(r.hoanTac ?? HT_TRONG)
      setLoiLuu({})
      setMoi(new Set())
      setThongBao({ text: `Đã lưu ${r.soDaLuu} file PDF.` })
      await napThuMuc(goc, con)
    } catch (e) {
      setThongBao({ loi: true, text: e.message })
      setLoiLuu(e.chiTiet?.loiTheoId ?? {})
    } finally {
      dangLuuRef.current = false
      setDangLuu(false)
    }
  }
  const luuRef = useRef(luu)
  useEffect(() => {
    luuRef.current = luu
  })

  /** huong: 'hoan-tac' (lùi 1 bước) | 'lam-lai' (tới 1 bước) — như Word */
  const dangHoanTacRef = useRef(false)
  async function lamHoanTac(huong = 'hoan-tac') {
    if (dangHoanTacRef.current || dangLuuRef.current) return
    if (!(huong === 'lam-lai' ? hoanTac.soLamLai : hoanTac.so)) return
    dangHoanTacRef.current = true
    try {
      await thaoTac({ hanhDong: huong })
    } finally {
      dangHoanTacRef.current = false
    }
  }
  const hoanTacRef = useRef(lamHoanTac)
  useEffect(() => {
    hoanTacRef.current = lamHoanTac
  })
  const coHoanTac = hoanTac.so > 0 || hoanTac.soLamLai > 0
  const nutHoanTac = (
    <div className="flex items-center gap-1">
      <button
        className="rounded-lg border border-neutral-700 px-3 py-2 text-sm text-neutral-200 hover:bg-neutral-800 disabled:opacity-40"
        onClick={() => lamHoanTac('hoan-tac')}
        disabled={!hoanTac.so || dangLuu}
        title={hoanTac.so ? `Hoàn tác: ${hoanTac.moTa} (Ctrl+Z) — lùi được ${hoanTac.so} bước` : 'Không còn bước nào để hoàn tác'}
      >
        ↶ Hoàn tác
      </button>
      <button
        className="rounded-lg border border-neutral-700 px-3 py-2 text-sm text-neutral-200 hover:bg-neutral-800 disabled:opacity-40"
        onClick={() => lamHoanTac('lam-lai')}
        disabled={!hoanTac.soLamLai || dangLuu}
        title={
          hoanTac.soLamLai ? `Làm lại: ${hoanTac.moTaLamLai} (Ctrl+Y) — tới được ${hoanTac.soLamLai} bước` : 'Không có bước nào để làm lại'
        }
      >
        ↷ Làm lại
      </button>
    </div>
  )

  // gõ tên thư mục con khi có nháp: ngừng gõ chốc lát thì đổi tên thư mục trên ổ đĩa.
  // Đang quét thì chờ quét xong — đổi tên giữa chừng là ảnh ghi vào thư mục không còn.
  const apDungConRef = useRef(null)
  useEffect(() => {
    apDungConRef.current = apDungCon
  })
  useEffect(() => {
    if (conGo === null || dangScan) return
    const t = setTimeout(() => apDungConRef.current(conGo), 800)
    return () => clearTimeout(t)
  }, [conGo, dangScan, con])

  // nút mũi tên lên đầu trang: hiện khi đã cuộn xuống
  useEffect(() => {
    const xem = () => setCuonXuong(window.scrollY > 400)
    xem()
    window.addEventListener('scroll', xem, { passive: true })
    return () => window.removeEventListener('scroll', xem)
  }, [])
  // Ctrl+S = Lưu · Ctrl+Z = Hoàn tác · Ctrl+Y / Ctrl+Shift+Z = Làm lại · Tab = ô tên file kế tiếp
  // (trừ lúc đang gõ trong ô — ở đó các phím này là của ô)
  useEffect(() => {
    const phim = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        document.activeElement?.blur?.()
        // chờ ô đang gõ lưu tên xong rồi mới Lưu
        setTimeout(() => luuRef.current(), 150)
      } else if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        diOTen(e)
      } else if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase())) {
        const el = document.activeElement
        if (el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable)) return
        e.preventDefault()
        hoanTacRef.current(e.key.toLowerCase() === 'y' || e.shiftKey ? 'lam-lai' : 'hoan-tac')
      }
    }
    window.addEventListener('keydown', phim)
    return () => window.removeEventListener('keydown', phim)
  }, [])

  // mở bằng Ctrl+Space từ ô tên → đóng thì con trỏ về lại ô đó (nếu file còn)
  const traVeRef = useRef(null)
  const dongXem = useCallback(() => {
    setXem(null)
    const o = traVeRef.current
    traVeRef.current = null
    if (o?.isConnected) setTimeout(() => (o.focus({ preventScroll: true }), o.select()), 0)
  }, [])
  const xoayTrongXem = useCallback((anh, goc) => thaoTacRef.current({ hanhDong: 'xoay', anh, goc }), [])
  const thaoTacRef = useRef(null)
  useEffect(() => {
    thaoTacRef.current = thaoTac
  })

  if (ch && capCu === null) setCapCu(chuanThuMuc2(ch.thuMucCap3))
  const capGo = chuanThuMuc2(ch?.thuMucCap3)
  const coThuMuc = !!tt?.tonTai
  // ngừng gõ ô trên chốc lát → ghi vào nháp (giao diện đã đổi theo từ lúc gõ)
  useEffect(() => {
    if (capCu === null || capGo === capCu) return
    const t = setTimeout(async () => {
      const l = coThuMuc ? await thaoTacRef.current({ hanhDong: 'doi-thu-muc-chung', tu: capCu, den: capGo }, { imLoi: true }) : null
      setLoiCap(l ?? '')
      if (!l) setCapCu(capGo)
    }, 600)
    return () => clearTimeout(t)
  }, [capGo, capCu, coThuMuc])

  if (!ch) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-neutral-500">
        {thongBao?.text ?? 'Đang tải…'}
      </div>
    )
  }

  // Nháp theo thứ tự quét (cũ ở trên, mới ở dưới) để "đưa trang lên file trên /
  // xuống file dưới" đúng nghĩa. Đã lưu thì mới nhất lên đầu.
  const nhap = taiLieu.filter((t) => t.trangThai === 'nhap')
  const daLuu = taiLieu.filter((t) => t.trangThai !== 'nhap').reverse()
  const trangNhap = nhap.reduce((s, t) => s + t.anh.length, 0)
  const trung = timTrung(taiLieu)
  const tlXem = xem && taiLieu.find((t) => t.id === xem.id)
  const maNhanh = dsMaNhanh(ch?.maNhanh)
  // tên người đã gặp trong thư mục, file mới nhất trước — gợi ý khi gõ "<mã> " ở file khác
  const nguoi = dsNguoi([...taiLieu].reverse().map((t) => t.ten), maNhanh)
  const goiYThuMuc = [...new Set([...(tt?.thuMuc2 ?? []), ...taiLieu.map((t) => t.thuMuc2).filter(Boolean)])].sort()
  const o ='rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm outline-none focus:border-sky-500'

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 pb-28 pt-6">
      <header className="flex items-baseline justify-between">
        <h1 className="text-xl font-semibold tracking-tight">
          scanFile <span className="ml-2 text-sm font-normal text-neutral-500">Canon imageFORMULA DR-F120</span>
          <span className="ml-2 text-xs font-normal text-neutral-600" title="Thời điểm đóng gói bản đang chạy">
            bản {process.env.NEXT_PUBLIC_BAN}
          </span>
        </h1>
        <div className="flex items-center gap-3">
          {may.naps2 === null && ch.driver !== 'gia-lap' && (
            <span className="text-xs text-amber-400">Chưa có NAPS2 — xem HUONG-DAN.md</span>
          )}
          <button
            className="rounded-md border border-neutral-700 px-3 py-1.5 text-sm hover:bg-neutral-800 disabled:opacity-50"
            onClick={lamMoi}
            disabled={dangLamMoi || dangLuu}
            title="Xong việc: huỷ lượt quét còn treo, thư mục con về mặc định, xoá thông báo — để làm đợt scan khác"
          >
            {dangLamMoi ? 'Đang làm mới…' : '⟲ Làm mới'}
          </button>
        </div>
      </header>

      {/* ── nơi lưu ───────────────────────────────────────────────────── */}
      <section className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4">
        <label className="block">
          <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-neutral-400">
            Thư mục kết quả scan
          </span>
          <div className="flex gap-2">
            <input className={`${o} flex-1 font-mono`} value={ch.thuMucGoc} onChange={sua('thuMucGoc')} spellCheck={false} />
          </div>
        </label>

        <div>
          <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-neutral-400">
            Thư mục con (bên trong thư mục trên)
          </span>
          {doiTenTm === null ? (
            <div className="flex flex-wrap items-center gap-2">
              <input
                className={`${o} min-w-64 flex-1 font-mono`}
                value={conGo ?? ch.thuMucCon}
                onChange={(e) => {
                  if (conGo === null && !taiLieu.some((t) => t.trangThai === 'nhap')) return sua('thuMucCon')(e)
                  setConGo(e.target.value)
                }}
                onBlur={() => conGo !== null && !dangScan && apDungCon(conGo)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                  if (e.key === 'Escape') {
                    setConGo(null)
                    setLoiCon('')
                  }
                }}
                title="Đang có file nháp: gõ tên mới là đổi tên thư mục, nháp đi theo"
                list="ds-thu-muc-con"
                spellCheck={false}
              />
              <datalist id="ds-thu-muc-con">
                {(tt?.thuMucCon ?? []).map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              {tt?.tonTai && (
                <button
                  className="rounded-md border border-neutral-700 px-3 py-2 text-sm hover:bg-neutral-800"
                  onClick={() => setDoiTenTm(ch.thuMucCon)}
                  disabled={dangScan}
                  title="Đổi tên thư mục này trên ổ đĩa"
                >
                  Đổi tên thư mục
                </button>
              )}
              <button className="rounded-md border border-neutral-700 px-3 py-2 text-sm hover:bg-neutral-800" onClick={moThuMuc}>
                Mở thư mục
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <input
                autoFocus
                className={`${o} min-w-64 flex-1 border-sky-600 font-mono`}
                value={doiTenTm}
                onChange={(e) => setDoiTenTm(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') luuDoiTenThuMuc()
                  if (e.key === 'Escape') setDoiTenTm(null)
                }}
              />
              <button className="rounded-md bg-sky-600 px-3 py-2 text-sm font-medium text-white hover:bg-sky-500" onClick={luuDoiTenThuMuc}>
                Lưu tên mới
              </button>
              <button className="rounded-md px-3 py-2 text-sm text-neutral-400 hover:bg-neutral-800" onClick={() => setDoiTenTm(null)}>
                Huỷ
              </button>
            </div>
          )}
          <p className="mt-2 text-xs">
            {loiCon ? (
              <span className="text-red-400">{loiCon}</span>
            ) : conGo !== null && conGo.trim() !== con ? (
              <span className="text-sky-300">
                {dangScan ? 'Quét xong sẽ đổi tên thư mục' : 'Sắp đổi tên thư mục'} &quot;{con}&quot; → &quot;{conGo.trim()}&quot; — file nháp đi theo
              </span>
            ) : tt?.loi ? (
              <span className="text-red-400">{tt.loi}</span>
            ) : tt ? (
              <>
                <span className="font-mono text-neutral-300">{tt.duongDan}</span>
                {tt.tonTai ? (
                  <span className="ml-2 rounded bg-emerald-950 px-1.5 py-0.5 text-emerald-300">
                    đã có · dùng tiếp ({tt.soDaLuu} PDF{tt.soNhap ? `, ${tt.soNhap} nháp` : ''})
                  </span>
                ) : (
                  <span className="ml-2 rounded bg-sky-950 px-1.5 py-0.5 text-sky-300">chưa có · tự tạo khi scan</span>
                )}
              </>
            ) : null}
          </p>
        </div>

        <label className="block">
          <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-neutral-400">
            Thư mục con của con{' '}
            <span className="normal-case text-neutral-500">
              — gõ là các file nháp ở dưới đổi theo ngay, file quét sau cũng vào đây; muốn khác thì chọn riêng từng file ở dưới
            </span>
          </span>
          <input
            data-o-cap3
            className={`${o} w-full font-mono`}
            value={ch.thuMucCap3 ?? ''}
            onChange={sua('thuMucCap3')}
            onKeyDown={(e) => {
              // Enter: quét luôn vào thư mục vừa gõ
              if (e.key !== 'Enter' || dangScan || tt?.loi) return
              e.preventDefault()
              e.currentTarget.blur()
              batDauScan()
            }}
            list="ds-thu-muc-2"
            placeholder="để trống = lưu ngay trong thư mục con; nhiều cấp thì ngăn bằng \  ví dụ  Ho so A\Nguyen Van A"
            spellCheck={false}
          />
          {loiCap && <span className="mt-1 block text-xs text-red-400">{loiCap}</span>}
          {/* gợi ý dùng chung cho ô này và ô thư mục con của con trong từng file nháp */}
          <datalist id="ds-thu-muc-2">
            {goiYThuMuc.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </label>
      </section>

      {/* ── máy scan ──────────────────────────────────────────────────── */}
      <section className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Truong nhan="Kết nối">
            <select className={o} value={ch.driver} onChange={sua('driver')} disabled={dangScan}>
              {DRIVER.map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          </Truong>
          <Truong nhan="Máy scan">
            <div className="flex gap-2">
              <select className={`${o} min-w-0 flex-1`} value={ch.thietBi} onChange={sua('thietBi')} disabled={dangScan}>
                <option value="">{may.dang ? 'Đang tìm máy…' : '(máy mặc định / máy đầu tiên)'}</option>
                {may.thietBi.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.ten}
                  </option>
                ))}
              </select>
              <button
                className="rounded-md border border-neutral-700 px-2 text-sm hover:bg-neutral-800"
                onClick={() => napMay(ch.driver)}
                title="Tìm lại máy scan"
              >
                ↻
              </button>
            </div>
            {may.loi && <span className="mt-1 block text-xs text-red-400">{may.loi}</span>}
            {!may.dang && may.goiY && <span className="mt-1 block text-xs text-amber-400">{may.goiY}</span>}
          </Truong>
          <Truong nhan="Nguồn giấy">
            <select className={o} value={ch.nguon} onChange={sua('nguon')} disabled={dangScan}>
              <option value="tu-dong">Tự động (khay nạp 2 mặt, khay trống → mặt kính)</option>
              <option value="duplex">Khay nạp — 2 mặt</option>
              <option value="feeder">Khay nạp — 1 mặt</option>
              <option value="glass">Mặt kính (đặt giấy dưới nắp)</option>
            </select>
          </Truong>
          <Truong nhan="Độ phân giải">
            <select className={o} value={ch.dpi} onChange={sua('dpi')} disabled={dangScan}>
              {[150, 200, 300, 400, 600].map((d) => (
                <option key={d} value={d}>
                  {d} dpi
                </option>
              ))}
            </select>
          </Truong>
          <Truong nhan="Màu">
            <select className={o} value={ch.mau} onChange={sua('mau')} disabled={dangScan}>
              <option value="color">Màu</option>
              <option value="gray">Xám</option>
              <option value="bw">Đen trắng</option>
            </select>
          </Truong>
          <Truong nhan="Khổ giấy">
            <select className={o} value={ch.khoGiay ?? 'a4'} onChange={sua('khoGiay')} disabled={dangScan}>
              <option value="a4">A4 — có lề dư, không mất mép (khuyên dùng)</option>
              <option value="a4-khit">A4 khít (210×297 mm — tờ lệch dễ mất góc dưới)</option>
              <option value="letter">Letter (216×279 mm — cắt mép dưới tờ A4)</option>
              <option value="legal">Legal (216×356 mm)</option>
            </select>
          </Truong>
          <Truong nhan="Gộp PDF">
            <div className="flex items-center gap-2">
              <select className={`${o} min-w-0 flex-1`} value={ch.cachGop} onChange={sua('cachGop')} disabled={dangScan}>
                <option value="quy-tac">Mỗi N trang → 1 PDF</option>
                <option value="gop-ca-lo">Mỗi lần scan → 1 PDF</option>
                <option value="tach">Luôn mỗi ảnh 1 PDF</option>
              </select>
              {ch.cachGop === 'quy-tac' && (
                <input
                  type="number"
                  min={2}
                  max={50}
                  className={`${o} w-16 shrink-0 text-center`}
                  value={ch.soTrangGop}
                  onChange={sua('soTrangGop')}
                  disabled={dangScan}
                  title={
                    'N = số trang của 1 bộ hồ sơ. Quét ra 4, 8, 12… trang (chia hết cho N) → mỗi N trang 1 PDF; ' +
                    'không chia hết thì quét 2 mặt: mỗi tờ (trước + sau) 1 PDF, quét 1 mặt: mỗi trang 1 PDF'
                  }
                />
              )}
            </div>
          </Truong>
          <BangMaNhanh giaTri={ch.maNhanh ?? ''} onDoi={(s) => setCh((c) => ({ ...c, maNhanh: s }))} />
          <Truong nhan="Tự nhận mã giấy tờ">
            <select className={o} value={ch.nhanDang ?? 'bat'} onChange={sua('nhanDang')}>
              <option value="bat">Bật — đọc mã / tiêu đề đầu trang 1, điền sẵn tên</option>
              <option value="tat">Tắt</option>
            </select>
          </Truong>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-4">
          {!dangScan ? (
            <button
              data-nut-scan
              className="rounded-lg bg-sky-600 px-6 py-3 text-base font-semibold text-white shadow outline-none hover:bg-sky-500 focus-visible:ring-4 focus-visible:ring-sky-300 disabled:opacity-50"
              onClick={batDauScan}
              disabled={!!tt?.loi}
            >
              ▶ Bắt đầu scan
            </button>
          ) : (
            <>
              <button
                className="rounded-lg bg-emerald-600 px-6 py-3 text-base font-semibold text-white shadow hover:bg-emerald-500 disabled:opacity-60"
                onClick={xongScan}
                disabled={dangDung || dangXong}
                title="Hết giấy / không quét nữa: kết thúc ngay và GIỮ các trang đã quét"
              >
                {dangXong ? 'Đang kết thúc…' : '✓ Xong'}
              </button>
              <button
                className="rounded-lg border border-red-700/70 px-4 py-3 text-sm font-medium text-red-300 hover:bg-red-950/60 disabled:opacity-60"
                onClick={dungScan}
                disabled={dangDung || dangXong}
                title="Huỷ ngay, KHÔNG giữ trang nào của lượt đang quét"
              >
                {dangDung ? 'Đang huỷ…' : '✕ Huỷ lượt này'}
              </button>
              {dangChoGiay && (
                <button
                  className="rounded-lg bg-sky-600 px-5 py-3 text-base font-semibold text-white shadow hover:bg-sky-500"
                  onClick={() => (quetNgayRef.current = true)}
                  title="Cảm biến khay giấy có lúc báo sai — đã đặt giấy thì bấm để quét luôn"
                >
                  ▶ Quét ngay
                </button>
              )}
            </>
          )}
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={lienTuc && ch.nguon !== 'glass'}
              disabled={ch.nguon === 'glass'}
              onChange={(e) => batTatLienTuc(e.target.checked)}
              className="size-4 accent-sky-500"
            />
            Scan liên tục — đặt giấy là tự quét tiếp
            {ch.nguon === 'glass' && <span className="text-xs text-neutral-500">(chỉ dùng với khay nạp)</span>}
          </label>
          {trangThai && (
            <span className="flex items-center gap-2 text-sm text-sky-300">
              <span className="size-2 animate-pulse rounded-full bg-sky-400" />
              {trangThai}
            </span>
          )}
        </div>

        {dangScan && (xemTruoc.length > 0 || soTrangQuet > 0) && (
          <div className="mt-3 rounded-md border border-sky-800/60 bg-sky-950/30 p-2">
            <div className="mb-1.5 text-xs text-sky-300">
              Lượt đang quét — máy đã kéo xong <b>{Math.max(soTrangQuet, xemTruoc.length)}</b> trang
              {xemTruoc.length < soTrangQuet && ' (ảnh đang được ghi ra…)'}.{' '}
              {dangScanVao
                ? 'Quét xong sẽ nối vào cuối file nháp.'
                : 'Gõ tên ngay ở ô trên mỗi nhóm — quét xong lượt này tên tự gán vào file nháp.'}
            </div>
            {xemTruoc.length > 0 && (
              // mỗi nhóm (= một file nháp sắp có) một hàng, xếp dọc như danh sách nháp khi quét xong
              <div ref={daiXemRef} className="space-y-2">
                {nhomTam(xemTruoc.length, ch).map(({ dau, so, du }, g) => (
                  // nhóm theo chỉ số (không theo id ảnh): NAPS2 xuất xong thì id đổi, ô tên vẫn giữ
                  <div key={g} className="flex flex-col gap-1.5 rounded-md border border-neutral-700 bg-neutral-900/70 p-1.5">
                    <div data-dai-trang className="flex gap-1.5 overflow-x-auto pb-1">
                      {xemTruoc.slice(dau, dau + so).map((id, i) => (
                        <button
                          key={id}
                          type="button"
                          className="relative block shrink-0"
                          onClick={() => setXemQuet(dau + i)}
                          title={`Trang ${dau + i + 1} — bấm để xem to`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={`/api/scan?anh=${encodeURIComponent(id)}`}
                            alt={`Trang ${dau + i + 1}`}
                            className="h-40 w-auto rounded border border-neutral-700 bg-white object-contain hover:border-sky-500"
                          />
                          <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 text-xs text-white">{dau + i + 1}</span>
                        </button>
                      ))}
                    </div>
                    {!dangScanVao && (
                      <input
                        data-ten-tam={g}
                        className="w-full min-w-40 rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-sm outline-none focus:border-sky-500"
                        value={tenTam[g] ?? ''}
                        onChange={(e) => datTenTam(g, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter') return
                          e.preventDefault()
                          const ke = document.querySelector(`input[data-ten-tam="${g + 1}"]`)
                          if (ke) ke.focus()
                          else e.currentTarget.blur()
                        }}
                        placeholder={`Tên file ${g + 1}${du ? '' : ' (đang chờ thêm trang)'}`}
                        title="Gõ tên ngay trong lúc máy quét — quét xong lượt này, tên tự gán vào file nháp. Enter: sang ô kế."
                        spellCheck={false}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {dangScan && hopThoai && (
          <div className="mt-3 rounded-md border border-amber-600/60 bg-amber-950/50 px-3 py-2 text-sm text-amber-200">
            <b>⚠ Máy scan báo:</b> {moTaLoiMay(hopThoai)}
            <div className="mt-1 text-xs text-amber-300/80">
              Kiểm máy (kẹt giấy, giấy chồng…), rồi bấm nút trong hộp thoại của Canon trên màn hình — hoặc bấm{' '}
              <b>✓ Xong</b> để kết thúc và giữ các trang đã quét.
            </div>
          </div>
        )}

        {thongBao && (
          <p
            className={`mt-3 whitespace-pre-wrap rounded-md px-3 py-2 text-sm ${
              thongBao.loi ? 'bg-red-950/60 text-red-300' : 'bg-emerald-950/60 text-emerald-300'
            }`}
          >
            {thongBao.text}
          </p>
        )}
      </section>

      {/* ── file của máy scan / phần mềm hãng: chưa vào nháp ─────────────── */}
      {ngoai.length > 0 && (
        <section className="rounded-xl border border-amber-700/50 bg-amber-950/20 p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-amber-200">
              File từ máy scan / phần mềm khác — {ngoai.length} file chưa đưa vào nháp
            </h2>
            {ngoai.length > 1 && (
              <button
                className="rounded-md bg-amber-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-500 disabled:opacity-50"
                onClick={() => nhapNgoai()}
                disabled={!!dangNhap}
              >
                {dangNhap === '*' ? 'Đang tách trang…' : `Đưa tất cả vào nháp (${ngoai.length})`}
              </button>
            )}
          </div>
          <p className="mb-2 text-xs text-neutral-400">
            App tự thấy file PDF / ảnh mới trong thư mục con (kể cả thư mục con của con). Đưa vào nháp là tách thành từng trang để
            gộp, tách, xoay, đổi tên — file gốc giữ nguyên cho tới khi bấm Lưu.
          </p>
          <div className="space-y-1">
            {ngoai.map((f) => (
              <div key={f.rel} className="flex flex-wrap items-center gap-2 rounded-md bg-neutral-900/70 px-3 py-1.5 text-sm">
                <span className="min-w-0 flex-1 truncate font-mono text-neutral-200" title={f.rel}>
                  {f.rel}
                </span>
                <span className="text-xs text-neutral-500">
                  {(f.kichThuoc / 1024 / 1024).toFixed(1)} MB · {new Date(f.sua).toLocaleString('vi-VN')}
                </span>
                <a
                  className="rounded px-2 py-1 text-xs text-neutral-300 hover:bg-neutral-800"
                  href={`/api/tep?thuMuc=${encodeURIComponent(tt.duongDan)}&ngoai=${encodeURIComponent(f.rel)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Xem
                </a>
                <button
                  className="rounded-md border border-amber-700 px-2.5 py-1 text-xs text-amber-200 hover:bg-amber-900/40 disabled:opacity-50"
                  onClick={() => nhapNgoai(f.rel)}
                  disabled={!!dangNhap}
                >
                  {dangNhap === f.rel ? 'Đang tách trang…' : 'Đưa vào nháp'}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── nháp: sửa thoải mái, chưa ghi file nào ─────────────────────── */}
      <section>
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-medium text-neutral-300">
              {nhap.length ? `Nháp — ${nhap.length} file · ${trangNhap} trang, chưa lưu` : 'Không có file nháp nào.'}
            </h2>
            {coHoanTac && nutHoanTac}
          </div>
          {nhap.length > 0 && (
            <div className="flex items-center gap-1 text-xs text-neutral-400">
              Cỡ ảnh
              {Object.keys(CO_ANH).map((c) => (
                <button
                  key={c}
                  onClick={() => setCoAnh(c)}
                  className={`rounded px-2 py-1 ${coAnh === c ? 'bg-sky-700 text-white' : 'hover:bg-neutral-800'}`}
                >
                  {{ nho: 'Nhỏ', vua: 'Vừa', lon: 'Lớn' }[c]}
                </button>
              ))}
            </div>
          )}
        </div>
        {nhap.length > 0 && (
          <p className="mb-3 text-xs text-neutral-500">
            Rê chuột vào trang để chuyển: ▲ lên file trên · ◀ ▶ đổi chỗ · ▼ xuống file dưới · ✂ tách ra file mới — hoặc kéo-thả
            trang sang file khác. <b className="text-neutral-300">Tab</b> / <b className="text-neutral-300">Shift+Tab</b>: sang ô
            tên của file dưới / trên (hết file thì tới nút Lưu, Enter là lưu). Trong ô tên:{' '}
            <b className="text-neutral-300">Alt+↑ ↓</b> gộp với file trên / dưới (bấm chiều ngược lại ngay sau đó là tách lại),{' '}
            <b className="text-neutral-300">Alt+← →</b> xoay cả file, <b className="text-neutral-300">Alt+Enter</b> xem to,{' '}
            <b className="text-neutral-300">Alt+Delete</b> xoá file (giữ Ctrl thay Alt cũng được)
            trái / phải. Chưa có gì được ghi ra ổ đĩa cho tới khi bấm <b className="text-neutral-300">Lưu thành PDF</b>.
          </p>
        )}
        <div className="space-y-3">
          {nhap.map((tl, i) => (
            <TheNhap
              key={tl.id}
              tl={tl}
              thuMuc={tt.duongDan}
              tenCon={conGo?.trim() || ch.thuMucCon}
              idTren={nhap[i - 1]?.id}
              idDuoi={nhap[i + 1]?.id}
              laMoi={moi.has(tl.id)}
              tuDongChon={tl.id === nhap.find((t) => moi.has(t.id))?.id}
              loi={loiLuu[tl.id] || trung[tl.id]}
              goiYThuMuc={goiYThuMuc}
              tm2TheoTren={capCu !== null && chuanThuMuc2(tl.thuMuc2) === capCu ? capGo : null}
              tm2Tren={capGo}
              coAnh={coAnh}
              maNhanh={maNhanh}
              tienTo={ch.tienToTen}
              nguoi={nguoi}
              nhanDang={ch.nhanDang !== 'tat'}
              onThaoTac={thaoTac}
              onXemAnh={(k, traVe) => {
                traVeRef.current = traVe ?? null
                setXem({ id: tl.id, k })
              }}
              buocCuoi={hoanTac.moTa}
              dangScan={dangScan}
              dangScanVao={dangScanVao === tl.id}
              onScanTiep={batDauScan}
            />
          ))}
        </div>
      </section>

      {/* ── đã lưu ────────────────────────────────────────────────────── */}
      {daLuu.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-medium text-neutral-400">Đã lưu — {daLuu.length} file PDF (mới nhất ở trên)</h2>
          <div className="space-y-1.5">
            {daLuu.map((tl) => (
              <DongDaLuu key={tl.id} tl={tl} thuMuc={tt.duongDan} tenCon={conGo?.trim() || ch.thuMucCon} onThaoTac={thaoTac} />
            ))}
          </div>
        </section>
      )}

      {/* ── thanh Lưu ─────────────────────────────────────────────────── */}
      {(nhap.length > 0 || coHoanTac) && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-neutral-800 bg-neutral-950/95 backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
            <span className="text-sm text-neutral-300">
              {nhap.length > 0 ? `${nhap.length} file nháp · ${trangNhap} trang chưa lưu` : 'Không còn file nháp'}
              {Object.keys(trung).length > 0 && <span className="ml-2 text-red-400">· có tên trùng</span>}
            </span>
            <div className="flex items-center gap-2">
              {nutHoanTac}
              {nhap.length > 0 && (
                <button
                  data-nut-luu
                  className="rounded-lg bg-emerald-600 px-5 py-2.5 font-semibold text-white shadow outline-none hover:bg-emerald-500 focus-visible:ring-4 focus-visible:ring-emerald-300 disabled:opacity-50"
                  onClick={() => {
                    document.activeElement?.blur?.()
                    setTimeout(luu, 150)
                  }}
                  disabled={dangLuu}
                  title="Ctrl+S"
                >
                  {dangLuu ? 'Đang lưu…' : `💾 Lưu thành PDF (${nhap.length})`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {cuonXuong && (
        <button
          className={`fixed right-4 z-40 flex size-11 items-center justify-center rounded-full border border-neutral-700 bg-neutral-900/90 text-xl text-neutral-200 shadow-lg backdrop-blur hover:bg-neutral-800 ${
            nhap.length > 0 || coHoanTac ? 'bottom-20' : 'bottom-6'
          }`}
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          title="Lên đầu trang"
          aria-label="Lên đầu trang"
        >
          ↑
        </button>
      )}

      {/* xem to trang của lượt đang quét — trang mới quét xong nối thêm vào ngay (← → đi tới) */}
      {xemQuet !== null && dangScan && xemTruoc.length > 0 && (
        <XemAnh
          thuMuc={tt?.duongDan ?? ''}
          tl={{ ten: 'Lượt đang quét', anh: xemTruoc, xoay: {} }}
          batDau={Math.min(xemQuet, xemTruoc.length - 1)}
          onDong={() => setXemQuet(null)}
          layUrl={(id) => `/api/scan?anh=${encodeURIComponent(id)}`}
        />
      )}

      {tlXem && (
        <XemAnh
          thuMuc={tt.duongDan}
          tl={tlXem}
          batDau={xem.k}
          onDong={dongXem}
          onXoay={tlXem.trangThai === 'nhap' ? xoayTrongXem : undefined}
        />
      )}
    </div>
  )
}

/**
 * Báo trùng ngay khi gõ (server vẫn kiểm lại lúc Lưu): hai file cùng đường dẫn
 * đích, không phân biệt hoa thường như Windows.
 */
function timTrung(ds) {
  const theoKhoa = new Map()
  for (const t of ds) {
    const rel = t.trangThai === 'nhap' ? (t.thuMuc2 ? `${t.thuMuc2}\\${t.ten}.pdf` : `${t.ten}.pdf`) : t.fileDaLuu
    const k = rel.replace(/\//g, '\\').toLowerCase()
    theoKhoa.set(k, [...(theoKhoa.get(k) ?? []), t])
  }
  const ra = {}
  for (const nhom of theoKhoa.values()) {
    if (nhom.length < 2) continue
    for (const t of nhom) if (t.trangThai === 'nhap') ra[t.id] = `Trùng tên với "${nhom.find((x) => x !== t).ten}.pdf" trong cùng thư mục.`
  }
  return ra
}

/**
 * Bảng chỉnh phím số → mã giấy tờ (ô tên file: bấm phím ra "<mã> "). Mỗi phím 1 ô,
 * để trống = phím đó gõ số như thường. Lưu thành chuỗi "DC01, HK02, …" trong cấu hình.
 * Nhóm 10 mã mỗi hàng: 1…0, Shift+1…0, Alt+1…0 — nhóm sau chỉ hiện khi đã có mã
 * hoặc người dùng bấm "+ Thêm 10 mã".
 */
function BangMaNhanh({ giaTri, onDoi }) {
  const ds = dsMaNhanh(giaTri, { tho: true })
  const nhomCoMa = NHOM_PHIM.reduce((n, _, g) => (ds.slice(g * 10, g * 10 + 10).some((m) => m.trim()) ? g + 1 : n), 1)
  const [moThem, setMoThem] = useState(1)
  const soNhom = Math.max(nhomCoMa, moThem)
  const doi = (i, v) => {
    const moi = [...ds]
    moi[i] = v.toUpperCase().replace(/,/g, ' ')
    onDoi(ghepMaNhanh(moi))
  }
  const dem = new Map()
  for (const m of ds) if (m.trim()) dem.set(m.trim(), (dem.get(m.trim()) ?? 0) + 1)
  const macDinh = ghepMaNhanh(dsMaNhanh(MA_NHANH_MAC_DINH))
  return (
    <div className="sm:col-span-2 lg:col-span-3">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-xs font-medium uppercase tracking-wide text-neutral-400">Mã nhanh — phím số trong ô tên file</span>
        <button
          type="button"
          className="rounded px-2 py-0.5 text-xs text-sky-400 hover:bg-neutral-800 disabled:opacity-40"
          disabled={ghepMaNhanh(ds) === macDinh}
          onClick={() => onDoi(macDinh)}
          title={`Mặc định: ${macDinh}`}
        >
          ↺ Khôi phục mặc định
        </button>
      </div>
      {NHOM_PHIM.slice(0, soNhom).map((nh, g) => (
      <div key={g} className={g ? 'mt-2' : ''}>
      {g > 0 && <div className="mb-1 text-[11px] text-neutral-500">Giữ <kbd className="rounded bg-neutral-800 px-1 font-mono text-neutral-300">{nh.ten.slice(0, -1)}</kbd> + phím số (hàng số trên bàn phím)</div>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {ds.slice(g * 10, g * 10 + 10).map((m, j) => {
          const i = g * 10 + j
          const trung = m.trim() && dem.get(m.trim()) > 1
          return (
            <label
              key={i}
              className={`flex items-center rounded-md border bg-neutral-950 focus-within:border-sky-500 ${
                trung ? 'border-amber-600/70' : 'border-neutral-700'
              }`}
              title={trung ? 'Mã này đã gán cho phím khác' : `Phím ${phimCua(i)} trong ô tên → "${m || '…'} "`}
            >
              <kbd className="ml-1.5 flex h-6 min-w-6 shrink-0 items-center justify-center whitespace-nowrap rounded bg-neutral-800 px-1 font-mono text-xs text-neutral-200">
                {phimCua(i, { ngan: true })}
              </kbd>
              <span className="px-1 text-neutral-600">→</span>
              <input
                className="min-w-0 flex-1 bg-transparent py-1.5 pr-2 font-mono text-sm uppercase outline-none placeholder:normal-case placeholder:text-neutral-600"
                value={m}
                onChange={(e) => doi(i, e.target.value)}
                placeholder="(trống)"
                list="ds-ma-goi-y"
                spellCheck={false}
                autoComplete="off"
              />
            </label>
          )
        })}
      </div>
      </div>
      ))}
      {soNhom < NHOM_PHIM.length && (
        <button
          type="button"
          className="mt-2 rounded px-2 py-1 text-xs text-sky-400 hover:bg-neutral-800"
          onClick={() => setMoThem(soNhom + 1)}
        >
          + Thêm 10 mã ({NHOM_PHIM[soNhom].ten}1…0)
        </button>
      )}
      <datalist id="ds-ma-goi-y">
        {MA_GOI_Y.filter((x) => !ds.some((m) => m.trim() === x)).map((x) => (
          <option key={x} value={x} />
        ))}
      </datalist>
      <p className="mt-1 text-xs text-neutral-500">
        Ô tên còn tên mặc định (hoặc đang bôi cả ô) mà bấm phím số (hoặc Shift / Alt + số) → ra mã kèm dấu cách, gõ tiếp tên người. Để trống = phím đó gõ như thường.
      </p>
    </div>
  )
}

function Truong({ nhan, children }) {
  return (
    <label className="flex flex-col">
      <span className="mb-1 text-xs font-medium uppercase tracking-wide text-neutral-400">{nhan}</span>
      {children}
    </label>
  )
}
