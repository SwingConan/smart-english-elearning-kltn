# Smart English E-Learning — Hệ thống Quản lý & Luyện thi TOEIC Toàn diện (KLTN)

[![CI](https://github.com/SwingConan/smart-english-elearning-kltn/actions/workflows/ci.yml/badge.svg)](https://github.com/SwingConan/smart-english-elearning-kltn/actions/workflows/ci.yml)

Nền tảng Web đào tạo, kiểm tra đánh giá năng lực và quản trị vận hành trung tâm tiếng Anh TOEIC theo kiến trúc **Modular Monolith** (TypeScript Monorepo gồm React SPA + NestJS API + PostgreSQL).

- **Website triển khai thực tế**: https://smartenglishcenter.site
- **Nhóm phát triển**: Lê Hữu Lợi (`SwingConan`) · Bùi Quang Diễn (`NeiD1324`)

---

## 1. Điểm nhấn công nghệ & Tính năng cốt lõi

### Công nghệ nổi bật ứng dụng trong hệ thống
1. **Google Gemini AI kết hợp Rule Engine (`Placement Diagnostic & Recommendation`)**
   - Kết nối trực tiếp **Google Generative Language REST API v1beta** qua Adapter thuần Node.js (`fetch`, `AbortController` timeout 4,5s, `SHA-256`, cache 10 phút, giới hạn ngân sách ngày, khóa tên miền chống SSRF).
   - Ẩn danh dữ liệu đầu vào (chống Prompt Injection), ép đầu ra theo JSON Schema cố định (`ADVICE_RESPONSE_SCHEMA`), hậu kiểm chống AI bịa điểm hay gợi ý sai lớp, và tự động chuyển về bộ quy tắc dự phòng (*Safe Fallback*) khi mất kết nối.
2. **Thu âm trực tiếp trên trình duyệt (`Web Audio API` — 16-bit PCM `.wav`)**
   - Tận dụng `navigator.mediaDevices.getUserMedia` và `AudioContext` thu giọng nói bài thi Nói (Speaking) không cần cài đặt plugin ngoài, tự đóng gói chuẩn RIFF/WAVE `.wav` gửi lên máy chủ.
   - Cơ chế biên lai khóa thời gian thi (`/begin` receipt) ngăn thí sinh tải lại trang để gian lận thêm lượt ghi âm.
3. **Trao đổi trực tuyến thời gian thực (`Server-Sent Events - SSE` + `RxJS Subject`)**
   - Kênh chat lớp học tích hợp trực tiếp trong từng lớp (`/classroom/:classId?tab=chat`) gồm **Thảo luận chung cả lớp** (Giảng viên ghim thông báo/gỡ vi phạm) và **Nhắn riêng 1:1 Học viên ↔ Giảng viên** được lọc quyền riêng tư ngay trên luồng sự kiện.
   - Tối ưu đẩy tin tức thì qua Nginx với `X-Accel-Buffering: no`, nhịp giữ kết nối `heartbeat` 20s, hỗ trợ đính kèm/dán ảnh `Ctrl+V` (kiểm tra chữ ký nhị phân *Magic Bytes*, giới hạn 5 MB), thu hồi lưu vết trong 10 phút và bộ lọc chống spam tự động.
4. **Thanh toán học phí tự động (`VietQR` + `SePay Webhook`)**
   - Sinh mã QR động điền sẵn số tiền & mã định danh giao dịch kèm cơ chế giữ chỗ lớp 15 phút.
   - Tiếp nhận Webhook từ SePay, xác thực chữ ký **HMAC-SHA256** trên `rawBody`, đối soát giao dịch trong PostgreSQL Transaction và tự động kích hoạt ghi danh lớp học (`ACTIVE`), kèm hàng đợi xử lý ngoại lệ cho Thu ngân.

---

## 2. Các phân hệ nghiệp vụ đã hoàn thiện

| Phân hệ | Chức năng chính |
|---|---|
| **Xác thực & Phân quyền động** | Đăng ký/đăng nhập, quên mật khẩu SMTP, băm mật khẩu **Argon2id**, phiên làm việc lưu PostgreSQL qua cookie `HttpOnly`, phân quyền RBAC + Dynamic Scoped Grants (`permission_grants`) kiểm soát theo phạm vi Khóa/Lớp/Giảng viên và thời hạn hiệu lực. |
| **Kiểm tra đầu vào 2 & 4 kỹ năng** | Đề thi Nghe–Đọc (200 câu) và 4 kỹ năng Nghe–Nói–Đọc–Viết; tự động chấm Nghe–Đọc, Giảng viên chấm Rubric Nói–Viết độc lập; chẩn đoán 16 mảng kiến thức TOEIC, tư vấn Gemini AI và đối chiếu ghép lớp tự động theo tiêu chí `CRITERIA`. |
| **Luyện đề TOEIC L&R** | Chế độ thi thật phát âm thanh 1 lần và chế độ tự luyện; tách riêng màn hình **Hướng dẫn làm bài (Directions)** cho Listening Part 1–4 khỏi câu hỏi đầu tiên của nhóm; xem lại đáp án và giải thích chi tiết. |
| **Không gian Lớp học LMS** | Quản lý chủ đề (`Section`), hoạt động học tập (`Activity`), điểm danh theo buổi/mã, Quiz luyện tập/thường kỳ/giữa kỳ/cuối kỳ, nộp & chấm bài tập, sổ điểm tổng hợp xuất CSV, theo dõi tiến độ và **Chat trực tuyến SSE**. |
| **Quản lý Học vụ chuyên trách** | Tách biệt rõ 2 vai trò điều hướng & quyền hạn: **Quản lý Đào tạo** (chương trình, TKB, phòng học, phân công GV, thanh tra ca dạy, duyệt Meet/đổi lịch, tư vấn 1:1) và **Quản lý Học vụ Học viên** (xét duyệt đầu vào, tiêu chí ghép lớp, chứng chỉ hoàn thành, thư viện kiến thức, phiếu chuyển CSKH). |
| **Tư vấn 1:1 & Thanh tra giảng dạy** | Đặt lịch tư vấn học thuật theo khung rảnh của Giảng viên, kiểm tra trùng tài nguyên Meet và luồng phê duyệt độc lập; phân công Thanh tra ca dạy, ghi nhận báo cáo thực dạy và đối soát giờ giảng. |
| **Chứng chỉ & Hỗ trợ học viên** | Thiết lập chính sách điều kiện hoàn thành theo khóa/lớp, xét duyệt & cấp chứng chỉ có mã tra cứu công khai; tiếp nhận phiếu hỗ trợ CSKH đính kèm tệp và chuyển sự cố kỹ thuật cho Quản trị hệ thống. |
| **Báo cáo & Thư viện kiến thức** | Thống kê trực quan bằng **ECharts** theo vai trò (Đào tạo, Học vụ, Tài chính Thu ngân, CSKH, Hệ thống) và kho bài viết ôn tập TOEIC gắn nhãn liên kết thẳng từ kết quả thi đầu vào. |

---

## 3. Công nghệ & Phiên bản nền tảng

- **Runtime & Package Manager**: Node.js `22.22.3` (`>=22.22.3 <23`), npm `12.0.2` (npm workspaces monorepo)
- **Frontend (`apps/web`)**: React `19.3.0`, TypeScript `5.9.0`, Vite `7.3.6`, React Router `8.4.0`, Tailwind CSS `4.0.0`, ECharts `6.1.0`, Lucide Icons
- **Backend (`apps/api`)**: NestJS `11.2.5` (Express adapter), Prisma ORM `7.10.0` (`@prisma/adapter-pg`), RxJS `7.8.2`, Swagger UI, Nodemailer `10.2.1`
- **Database & Security**: PostgreSQL `14`, Argon2id (`argon2 0.44.0`), `express-session` + `connect-pg-simple`, `@nestjs/throttler`, HTTPS Nginx Reverse Proxy (VPS Ubuntu)

> **Lưu ý về npm**: Nên sử dụng đúng phiên bản `npm 12.0.2` (phiên bản `npm 10.x` có thể gặp lỗi phân giải dependency tree với đồ thị gói của dự án).

---

## 4. Cấu trúc thư mục dự án

```text
.
├── apps/
│   ├── web/                       # Frontend SPA (React 19 + TypeScript + Vite + Tailwind v4)
│   │   └── src/
│   │       ├── features/          # Logic & UI component theo từng miền nghiệp vụ
│   │       ├── pages/             # Các trang định tuyến chính
│   │       └── layouts/           # Bố cục theo vai trò người dùng
│   └── api/                       # Backend API (NestJS 11 + Prisma ORM)
│       ├── prisma/                # Lược đồ lõi schema.prisma, migrations và seed scripts
│       └── src/
│           ├── infrastructure/    # PrismaService, Session PostgreSQL, Email SMTP
│           └── modules/           # Các module nghiệp vụ (Controller - Service - DTO)
├── docs/                          # Tài liệu thiết kế, quy ước mã nguồn & sơ đồ UML
├── scripts/                       # Tiện ích kiểm tra chất lượng, vận hành VPS & launcher
├── .github/workflows/ci.yml       # Pipeline CI kiểm tra tự động khi mở PR / push main
├── package.json
└── README.md
```

---

## 5. Hướng dẫn cài đặt và chạy trên máy cá nhân (Local Development)

### Bước 1: Kiểm tra phiên bản công cụ & cài đặt thư viện
```bash
node --version   # Khuyến nghị v22.22.3
npm --version    # Khuyến nghị 12.0.2
npm install      # Dùng `npm ci` nếu cài đặt sạch theo lockfile
```

### Bước 2: Cấu hình biến môi trường
Tạo tệp `.env` cho API từ tệp mẫu an toàn (tệp `.env` bị ignore bởi Git, không commit lên repo):
```powershell
Copy-Item apps/api/.env.example apps/api/.env
```
Cập nhật `DATABASE_URL`, `SHADOW_DATABASE_URL`, `SESSION_SECRET` và `SEED_DEFAULT_PASSWORD` trong `apps/api/.env`. *(Tùy chọn cấu hình `GEMINI_API_KEY` nếu muốn bật phân tích Gemini AI trực tiếp, nếu không hệ thống tự chạy ở chế độ Rule Engine an toàn).*

### Bước 3: Khởi tạo Database & dữ liệu mẫu phát triển
```bash
npm run prisma:generate
npm run prisma:validate
npm run prisma:migrate
npm run prisma:seed
```

### Bước 4: Khởi chạy máy chủ phát triển
```bash
# Chạy đồng thời cả API và Web
npm run dev

# Hoặc chạy từng phần độc lập
npm run dev:api
npm run dev:web
```
Địa chỉ mặc định khi chạy local:
- **Web App**: `http://localhost:5173` (Vite tự proxy `/api` sang NestJS)
- **Backend API**: `http://localhost:3000/api`
- **Swagger API Docs**: `http://localhost:3000/docs`
- **Health Check**: `http://localhost:3000/api/health`

---

## 6. Kiểm thử & Kiểm tra chất lượng mã nguồn

Chạy từ thư mục gốc của repository:

```bash
npm run check:skeleton
npm run lint
npm run typecheck
npm run test
npm run test:e2e --workspace=@smart-elearning/api
npm run build
```

---

## 7. Bảo mật & Quy ước làm việc nhóm trên Git

- **Xác thực & Phân quyền**: Mọi luồng nghiệp vụ đều kiểm tra phiên `user_sessions` và quyền thực thi trực tiếp tại Backend/PostgreSQL; route guard ở Frontend chỉ phục vụ trải nghiệm người dùng.
- **Bảo vệ dữ liệu**: Tuyệt đối không commit tệp `.env`, khóa bí mật API, mật khẩu, dữ liệu dump hay chứng chỉ cá nhân lên repository.
- **Quy trình Git**: Nhánh `main` được bảo vệ bởi Branch Protection và CI bắt buộc (`quality`). Mọi thay đổi đều thực hiện trên nhánh tính năng (`feature/...`, `docs/...`), chạy kiểm tra sạch lỗi, mở Pull Request và chỉ gộp sau khi CI xanh + có duyệt chéo.
