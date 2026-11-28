# Super Notes Online

Ứng dụng ghi chú một tệp (`index.html`), ưu tiên chạy offline, đồng bộ với Supabase khi có mạng.

- Dữ liệu lưu trong trình duyệt (IndexedDB) trước, sau đó tự đẩy lên Supabase (bảng `supernotes_*`).
- Đăng nhập bằng email + mật khẩu. Chỉ email có trong bảng `supernotes_members` mới dùng được.
- Hai máy cùng sửa một ghi chú: bản sửa sau cùng được giữ, bản còn lại lưu ở `supernotes_versions` (nút "Lịch sử").
- `sw.js` giữ bản app trong máy để mở được khi mất mạng; `manifest.json` + `apple-touch-icon.png` cho "Thêm vào MH chính" trên iPhone.

Triển khai: trang tĩnh, không cần build (Vercel tự phục vụ các tệp ở thư mục gốc).

## Kiểm thử

`node tests/sync.test.js` và `node tests/kanban.test.js` (cần Playwright). Hai bài chạy app trong Chromium với một Supabase giả lập (`tests/mock.js`), không chạm vào dữ liệu thật.
