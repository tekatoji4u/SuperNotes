# Super Notes Online

Ứng dụng ghi chú một tệp (`index.html`), ưu tiên chạy offline, đồng bộ với Supabase khi có mạng.

- Dữ liệu lưu trong trình duyệt (IndexedDB) trước, sau đó tự đẩy lên Supabase (bảng `supernotes_*`).
- Đăng nhập bằng email + mật khẩu. Chỉ email có trong bảng `supernotes_members` mới dùng được.
- Hai máy cùng sửa một ghi chú: bản sửa sau cùng được giữ, bản còn lại lưu ở `supernotes_versions` (nút "Lịch sử").
- `sw.js` giữ bản app trong máy để mở được khi mất mạng; `manifest.json` + `apple-touch-icon.png` cho "Thêm vào MH chính" trên iPhone.

Triển khai: trang tĩnh, không cần build (Vercel tự phục vụ các tệp ở thư mục gốc).

## Kiểm thử

`node tests/sync.test.js` và `node tests/kanban.test.js` (cần Playwright). Hai bài chạy app trong Chromium với một Supabase giả lập (`tests/mock.js`), không chạm vào dữ liệu thật.

## Thông báo đẩy

- Trigger trong Postgres (`supernotes_*_notify`) gọi Edge Function `supabase/functions/supernotes-push` qua `pg_net`; nhắc hạn chạy bằng `pg_cron` lúc 01:00 UTC (8 giờ sáng Việt Nam).
- Khoá VAPID riêng và mã bí mật của hook nằm trong Supabase Vault, không nằm trong repo. Khoá VAPID công khai nằm trong `index.html`.
- iPhone: chỉ nhận thông báo khi app được "Thêm vào MH chính" (iOS 16.4+) và bật trong nút Online.
- `.github/workflows/keep-supabase-awake.yml` gọi Supabase thứ Hai và thứ Năm để dự án miễn phí không bị tạm dừng.
