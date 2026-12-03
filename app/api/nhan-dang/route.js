import { join } from 'node:path'
import { boc, canThuMuc } from '@/lib/api'
import { docCauHinh } from '@/lib/cau-hinh'
import { docMaAnh } from '@/lib/nhan-dang'
import { THU_MUC_ANH, trongThuMuc } from '@/lib/tai-lieu'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * ?thuMuc=…&anh=lo-x/0001.jpg → { ma } : mã giấy tờ app tự đọc được ở đầu trang
 * (vd "HK02"), null nếu không đoán được. Xem lib/nhan-dang.js.
 */
export const GET = boc(async (req) => {
  const q = new URL(req.url).searchParams
  if (docCauHinh().nhanDang === 'tat') return Response.json({ ma: null })
  const thuMuc = canThuMuc(q.get('thuMuc'))
  const file = trongThuMuc(join(thuMuc, THU_MUC_ANH), q.get('anh') ?? '')
  return Response.json(await docMaAnh(file))
})
