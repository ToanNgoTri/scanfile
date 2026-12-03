/** @type {import('next').NextConfig} */
const nextConfig = {
  // Gom mọi thứ cần thiết vào .next/standalone để đóng gói mang sang máy khác
  // mà không phải npm install. Xem scripts/dong-goi.mjs
  output: 'standalone',

  // pdf-lib chạy ở server (ghép ảnh thành PDF), tesseract.js (OCR, có worker_threads
  // + wasm nạp bằng đường dẫn động) — không bundle.
  serverExternalPackages: ['pdf-lib', 'tesseract.js'],

  // Đường dẫn file ở lib/ đều động (thư mục người dùng chọn) nên bộ dò phụ
  // thuộc dễ gom nhầm cả project. tools/ (NAPS2, Node ~100 MB) và gói cũ thì
  // tuyệt đối không được lọt vào — dong-goi.mjs tự copy NAPS2 vào đúng chỗ.
  // Đừng thêm ./.next/** vào đây: nó loại luôn chunk server, gói chạy báo
  // "Cannot find module '../chunks/ssr/[turbopack]_runtime.js'".
  outputFileTracingExcludes: {
    // dot*/ + mọi PDF: hồ sơ quét thật người dùng chép vào project để xem (dot 2 = 1,4 GB,
    // từng lọt vào standalone 2026-12-02) — app không có PDF nào cần mang theo
    '/*': ['./tools/**', './dist-offline/**', './dot*/**', '**/*.[pP][dD][fF]'],
  },

  // giờ build, hiện ở góc màn hình — biết máy khách đang chạy bản nào
  env: {
    NEXT_PUBLIC_BAN: new Date().toLocaleString('vi-VN', { hour12: false, timeZone: 'Asia/Ho_Chi_Minh' }).replace(/:\d\d(?= )/, ''),
  },
}

export default nextConfig
