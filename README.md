# Trợ lý tạo đề Toán lớp 4 — mã nguồn tích hợp V6.1.2

Gói mã nguồn gồm giao diện React/Vite, API Node/Express, ngân hàng V6 (41.868 bản ghi), thư viện 24 ma trận mẫu, bộ kiểm định chuyên môn, công cụ xuất tài liệu và bài kiểm thử hồi quy. **Không chứa** thư mục `node_modules`, bí mật môi trường, báo cáo giai đoạn, mã nguồn dự phòng cũ hoặc ảnh nhật ký AI Studio.

## Chạy từ mã nguồn

Yêu cầu Node.js >=22.12, quyền cài package npm. Giải nén vào thư mục gốc dự án, giữ đúng các thư mục và tên tệp:

```sh
npm install
npm run verify:source
npm run typecheck
npm run build
npm run dev
```

- `npm run verify:source`: tự phục hồi/xác minh ngân hàng, kiểm tra các mô-đun bắt buộc và liên kết import cục bộ. Không cần mạng.
- `npm run dev`: khởi chạy Vite cùng API ở cổng 3000; `npm start` khởi chạy bản production sau khi đã build.
- `GET /api/_health`: chỉ trả `ready` khi dữ liệu **và** toàn bộ chuỗi import động cơ V6 đều nạp được. Lỗi không bị che bằng ma trận gợi ý cũ.
- Khi đổi nguồn, dừng máy chủ cũ, chạy lại lệnh trên và tải lại trình duyệt (không xóa dữ liệu cục bộ nếu còn đề chưa đồng bộ).

## Đưa lên Google AI Studio

Không coi việc đính kèm ZIP vào cửa sổ chat là thao tác cài cả ứng dụng. Tùy các lựa chọn AI Studio cung cấp tại thời điểm triển khai, giải nén mã nguồn vào repository rồi import dự án/repository bằng chức năng Build (ví dụ Import from GitHub, nếu đang được hỗ trợ), **giữ toàn bộ `server-bank/`, `runtime-data/`, `app/`, `components/`, `lib/`, `src/` và `server/`**. Chạy `npm run verify:source` trước khi mở Preview. Mã dự án và ngân hàng V6 không được gửi đến Gemini để viết lại tùy tiện.

Chức năng tài khoản Google cần Firebase Authentication bật Google provider, Firestore/Storage và tên miền chạy ứng dụng được phép trong Authorized domains. Xem `firebase-applet-config.json`, `firestore.rules` và `firestore.indexes.json`; không thay thế cấu hình dịch vụ hiện có hoặc xóa dữ liệu đám mây khi chưa sao lưu. Các phần dùng Gemini cần `GEMINI_API_KEY` và các secret máy chủ tương ứng; đọc `.env.example` (không điền key vào mã frontend hoặc ZIP).

## Chức năng và giới hạn

- **Khách:** xác nhận chế độ khách, lập/duyệt ma trận, tạo/sửa đề, xem và xuất tài liệu bằng ngân hàng V6 không cần đăng nhập. Không lưu đề khách vào lịch sử tài khoản hoặc Firestore; bản nháp tạm và dấu băm chống trùng được lưu trên cùng thiết bị trong giới hạn thời gian. Xóa dữ liệu trình duyệt/đổi thiết bị sẽ làm mất khả năng nhận biết các câu đã dùng ở phiên trước. Một số dịch vụ AI/cộng đồng yêu cầu đăng nhập.
- **Google:** xác thực OAuth/Firebase, lưu đề cá nhân theo UID, lịch sử và đồng bộ Firestore khi kết nối và hạn mức cho phép. Nếu đám mây mất kết nối, dữ liệu cục bộ và bộ nhớ tạm được phân biệt với kết quả đã đồng bộ.
- **Chuyên môn:** ma trận phải được kiểm định theo cấu hình và được giáo viên phê duyệt trước khi sinh. Câu hỏi ưu tiên kiến thức số học trước hình học/đo lường và dữ liệu **trong từng phần trắc nghiệm, tự luận**, trừ khi đặc tả giáo viên yêu cầu khác; vị trí tính viết có thể có a/b/c/d. Bộ máy từ chối tạo nếu nguồn không đủ đáp ứng yêu cầu thay vì dùng đề mẫu cũ.
- **Trùng lặp:** loại trùng nguyên câu và nội dung giữa các đề có lịch sử khả dụng; ưu tiên thay đổi bối cảnh, khuôn, phương pháp. Không hứa loại bỏ hoàn toàn cùng một kỹ năng/họ dạng toán vì phải bảo đảm YCCĐ và khung điểm giáo viên yêu cầu.
- **Định dạng:** font giao diện có chuỗi dự phòng hỗ trợ tiếng Việt. Đề mặc định Times New Roman 13 pt; chọn 11–16 pt. Word dùng tên phông được chọn và phông thực tế phải được cài ở nơi xem/in. Không phân phối tệp font có bản quyền. PDF trực tiếp bằng Times New Roman yêu cầu giáo viên tự cung cấp font được cấp phép; có cơ chế hỏi trước khi đổi PDF sang Roboto. Hướng dẫn: `public/fonts/README.md`.

## Kiểm thử hồi quy

```sh
npm run verify:source
npm run test:stage1
npm run test:stage2
npm run test:stage3
npm run test:stage4
npm run test:stage5
node qa-v6/unified-flow.cjs
node qa-v6/guest-flow.cjs 5
```

`qa-v6/` giữ **mã kiểm thử có thể chạy lại**, không phải báo cáo giai đoạn hay nhật ký vô dụng. Các bài kiểm thử đối với Google dùng bộ giả lập danh tính/Firestore; không thay thế kiểm chứng Google Auth thật. `npm run build`, kiểm tra tràn UI bằng trình duyệt và chạy Preview thực tế cần npm packages và môi trường chạy phù hợp; chưa được xác minh chỉ bằng việc chạy các bài kiểm thử lõi.

**Giáo viên vẫn phải thẩm định đề, đáp án, hình và bản in trước khi dùng chính thức.**
