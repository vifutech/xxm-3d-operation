# VICEM 3D Operational Hub

Trung tâm điều hành Đốc công xi măng nội bộ của **VICEM**, thiết kế theo kiến trúc **tách biệt an toàn**:

- **Frontend tĩnh (GitHub Pages)**: HTML/CSS/ES6 Modules + Three.js 3D carousel + Glassmorphism UI. **Không chứa mật khẩu thật, API key, URL Apps Script bí mật hay dữ liệu cá nhân trong repo public.**
- **Backend (`backend/Code.gs`)**: Google Apps Script Web App quản lý xác thực (SHA-256 + salt trong Script Properties), session token tạm thời qua `CacheService` (TTL tối đa `21600s` = 6 giờ), đồng bộ 2 chiều với Google Sheets, proxy Gemini API và tạo bản nháp mail chốt Ca 3.
- **Cầu nối local (`scripts/sync_bridge.py`)**: chạy trên máy trạm Windows nội bộ công ty để quét 2 thư mục Outlook Desktop (chống trùng `EntryID`) và đọc trạng thái 4 file Excel trên ổ mạng `Z:`.
- **Kho tri thức 3 tầng (`knowledge-rag/`)**: tối ưu token khi gọi Trợ lý ảo Gemini (chế độ **Gọn** và **Sâu**).

```text
[GitHub Pages Frontend]  <-- POST text/plain + token -->  [Apps Script Code.gs]
                                                               |    |    |
                                        +----------------------+    |    +------------------+
                                        v                           v                       v
                                [Google Sheets]              [Gemini API]            [Gmail Draft]
                                (công thức dấu ';')      (Script Properties)     (có bước xác nhận)
                                        ^
                                        | POST bridgeKey
                          [scripts/sync_bridge.py]
                         (Outlook Desktop + ổ Z:)
```

---

## Cấu trúc thư mục

```text
vicem-3d-operational-hub/
├── index.html                        # Khung ứng dụng, Auth Gate & các Drawer/Modal
├── config_nodes.json                 # Cấu hình động danh sách cụm trên vòng xoay 3D
├── assets/
│   ├── README_LOGO.txt               # Hướng dẫn đặt logo VICEM gốc (không tự vẽ SVG)
│   └── models-glb/
│       └── README.md                 # Hướng dẫn nạp mô hình .glb/.gltf nhẹ (có fallback kính neon)
├── styles/
│   ├── tokens.css                    # Biến giao diện Sáng / Tối & thông số kính mờ
│   └── app.css                       # Style UI, Kanban, Drawer, Assistant, Auth Gate
├── js/
│   ├── config.js                     # Hằng số ca trực, helper logo & tiện ích
│   ├── state.js                      # Store dữ liệu tập trung
│   ├── api.js                        # Client gọi Apps Script (text/plain) + chế độ Demo tách biệt
│   ├── scene3d.js                    # Vòng xoay 3D động Three.js (tối ưu FPS)
│   ├── kanban.js                     # Bảng Kanban 3 cột kéo-thả & đồng bộ 2 chiều
│   ├── assistant.js                  # Trợ lý Gemini RAG 3 tầng & xác nhận nháp mail Ca 3
│   ├── kpiModal.js                   # Checklist 13 file KPI cá nhân cuối tháng
│   └── main.js                       # Điều phối chính, Auth Gate, đồng hồ ca trực
├── backend/
│   └── Code.gs                       # Google Apps Script backend
├── scripts/
│   ├── sync_bridge.py                # Cầu nối Outlook Desktop + ổ Z:
│   ├── bridge_config.example.json    # Mẫu cấu hình (không chứa secret thật)
│   └── requirements.txt              # Thư viện Python cần thiết
├── knowledge-rag/
│   ├── tier1-snapshot/mill_snapshot.md
│   ├── tier2-incidents/incidents_compact.jsonl
│   └── tier3-deep-archive/
│       ├── manifest.json
│       ├── sample_lm53_vibration_report.md
│       └── sample_lm35_fineness_pc40_note.md
├── .gitignore
└── README.md
```

---

## 1. Đặt logo VICEM chính thức & mô hình 3D (tùy chọn)

Ứng dụng **không tự vẽ lại logo VICEM**. Chép file logo gốc nội bộ vào thư mục `assets/`:

- Ưu tiên: `assets/vicem-logo.svg`
- Dự phòng: `assets/vicem-logo.png`

Để gắn mô hình `.glb`/`.gltf` thật cho các cụm (dung lượng khuyến nghị `< 1.5 MB`, `< 15,000` triangles), đặt file vào `assets/models-glb/` theo tên khai báo trong `config_nodes.json` (ví dụ `khu-nghien.glb`). Nếu chưa có file, vòng 3D sẽ tự hiển thị khối kính neon dự phòng.

---

## 2. Thiết lập Google Sheets & Backend (`backend/Code.gs`)

### Bước 2.1 — Tạo Google Sheets mới
1. Tạo 1 file Google Sheets (ví dụ: `VICEM_3D_Operational_Hub_DB`).
2. Vào **Tệp → Cài đặt → Ngôn ngữ & vùng**, chọn **Việt Nam** để bảng tính dùng dấu chấm phẩy **`;`** làm dấu phân cách đối số trong công thức (ví dụ: `=COUNTIFS(CONG_VIEC!$B$2:$B; A2; CONG_VIEC!$E$2:$E; "done")`).
3. Lấy `SPREADSHEET_ID` từ URL bảng tính.

### Bước 2.2 — Dán `Code.gs` và cấu hình Script Properties
1. Trong bảng tính, mở **Tiện ích mở rộng → Apps Script**.
2. Dán toàn bộ nội dung file `backend/Code.gs`.
3. Vào **Cài đặt dự án (biểu tượng bánh răng) → Thuộc tính tập lệnh (Script Properties)** và thêm:
   - `SPREADSHEET_ID`: ID file Google Sheets ở trên.
   - `GEMINI_API_KEY`: API key Gemini (tùy chọn, dùng cho Trợ lý ảo).
   - `GEMINI_MODEL`: mặc định `gemini-2.5-flash`.
   - `SHIFT3_MAIL_TO` / `SHIFT3_MAIL_CC`: danh sách email mặc định khi mở xác nhận bản nháp Ca 3 (tùy chọn).
4. Trong trình soạn thảo Apps Script, chạy 1 lần hàm tạo tài khoản (đổi chuỗi mật khẩu & khóa cầu nối mạnh, chạy xong xóa giá trị tạm khỏi hàm gọi):
   ```javascript
   function _oneTimeSetup() {
     setupInitialCredentials('doccong', 'MAT_KHAU_MANH_CUA_ANH', 'KHOA_CAU_NOI_NGAU_NHIEN_DAI_32_KY_TU', 'Đốc công ca', 'foreman');
     initDatabaseSheets();
   }
   ```
   Hàm này tự sinh `AUTH_SALT`, băm `SHA-256` vào `AUTH_USERS_JSON` và `BRIDGE_API_KEY_HASH`, đồng thời tạo 6 sheet: `CAU_HINH_KHU`, `CONG_VIEC`, `TRANG_THAI_FILE_Z`, `KPI_CUOI_THANG`, `LICH_SU_MAIL_CA3`, `NHAT_KY_DONG_BO`.

### Bước 2.3 — Deploy Web App
1. Chọn **Triển khai → Triển khai mới → Ứng dụng web (Web App)**.
2. **Thực thi với tư cách**: `Tôi (Me)`.
3. **Người có quyền truy cập**: `Bất kỳ ai (Anyone)` (mọi endpoint đọc/ghi đều yêu cầu `session token` hợp lệ từ `CacheService` hoặc `bridgeKey` dạng hash).
4. Sao chép **Web App URL** (`https://script.google.com/macros/s/.../exec`).

> **Lưu ý kỹ thuật**: Frontend gọi `POST` với `Content-Type: text/plain;charset=utf-8` và `redirect: 'follow'` để tương thích CORS trên GitHub Pages. `CacheService.put()` giới hạn TTL tối đa `21600` giây (6 giờ).

---

## 3. Bật GitHub Pages cho Frontend

1. Tạo một repository trên GitHub và đẩy toàn bộ nội dung thư mục `vicem-3d-operational-hub/` (`.gitignore` đã chặn sẵn `scripts/bridge_config.json` và `.bridge_state.json`).
2. Vào **Settings → Pages → Build and deployment**:
   - Source: `Deploy from a branch`
   - Branch: `main` / `/ (root)`
3. Mở link GitHub Pages:
   - Màn hình **Đăng nhập kính mờ** hiện ra trước tiên, **không tải dữ liệu thật** khi chưa xác thực.
   - Mở mục **Cấu hình URL Backend Google Apps Script**, dán Web App URL (URL chỉ lưu cục bộ trong `localStorage` của trình duyệt).
   - Có thể bấm **Xem thử giao diện (Dữ liệu mô phỏng)** để kiểm tra vòng xoay 3D trước khi kết nối backend.

---

## 4. Thêm / bớt / đổi tên cụm 3D không cần sửa code

- **Chế độ kết nối backend**: chỉnh trực tiếp các dòng trong sheet `CAU_HINH_KHU` (cột `enabled = TRUE/FALSE`, `order`, `name`, `model_file`, `fallback_shape`).
- **Chế độ tĩnh / Demo**: chỉnh mảng `nodes` trong `config_nodes.json`.
- Vòng xoay 3D tự tính lại bán kính và khoảng cách camera theo số cụm hiện có.

---

## 5. Chạy cầu nối local (`scripts/sync_bridge.py`) trên máy công ty

1. Cài Python 3.10+ và thư viện:
   ```powershell
   pip install -r scripts/requirements.txt
   ```
2. Sao chép file cấu hình mẫu (file `bridge_config.json` đã được `.gitignore`, không bị commit):
   ```powershell
   Copy-Item scripts\bridge_config.example.json scripts\bridge_config.json
   ```
3. Chỉnh `scripts/bridge_config.json`:
   - `apps_script_url`: URL Web App đã deploy.
   - `bridge_api_key`: khớp với khóa đã truyền vào `setupInitialCredentials()`.
   - `outlook_folders`: đường dẫn 2 thư mục của 2 anh quản lý trong Outlook Desktop (ví dụ `["Inbox", "Quan ly A"]`).
   - `z_drive_files`: đường dẫn thực tế tới 4 file Excel trên ổ `Z:`:
     1. *Cửa rút silo xi măng*
     2. *Báo cáo clinker - xi măng*
     3. *Báo cáo nhanh*
     4. *Báo cáo tình hình giao hàng xi măng LCR*
4. Chạy thử kiểm tra (không đẩy API):
   ```powershell
   python scripts/sync_bridge.py --once --dry-run
   ```
5. Chạy đồng bộ 1 lượt hoặc chạy định kỳ:
   ```powershell
   # Chạy ngay 1 lần (phù hợp gắn vào Windows Task Scheduler lúc đăng nhập & mỗi 2 giờ)
   python scripts/sync_bridge.py --once

   # Hoặc giữ chạy nền theo chu kỳ interval_hours
   python scripts/sync_bridge.py --daemon
   ```

> **Windows Task Scheduler khuyến nghị**: tạo tác vụ kích hoạt *At log on* và lặp lại *Every 2 hours* gọi `pythonw.exe` với tham số `scripts\sync_bridge.py --once` (Working directory = thư mục dự án).

---

## 6. Bảo trì kho tri thức `knowledge-rag/` tiết kiệm token

- **Tầng 1 (`knowledge-rag/tier1-snapshot/mill_snapshot.md`)**: giữ dưới ~350 từ, chỉ lưu thông số tham chiếu Loesche LM 53.3+3 (PC40 / PCB40).
- **Tầng 2 (`knowledge-rag/tier2-incidents/incidents_compact.jsonl`)**: mỗi sự cố là 1 dòng JSON ngắn; chế độ **Gọn** chỉ nạp 3–5 dòng cuối.
- **Tầng 3 (`knowledge-rag/tier3-deep-archive/`)**: khai báo các biên bản sâu hoặc mô tả ảnh trend trong `manifest.json`; chế độ **Sâu** giới hạn tối đa **2 mục** được tick chọn mỗi lần hỏi.

---

## Bảo mật & Lưu ý nội bộ

- Sản phẩm nội bộ của **VICEM**.
- Tuyệt đối không commit mật khẩu, PIN, `GEMINI_API_KEY`, `bridge_config.json`, hoặc dữ liệu nhân viên thật lên repository public.
- Chức năng **KPI 13 NV cuối tháng** được tách khỏi vòng xoay 3D; repo public chỉ dùng mã ẩn danh `NV01..NV13` (đổi sang tên thật trực tiếp trên Google Sheet riêng).
