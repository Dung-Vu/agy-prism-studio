# AGENTS.md — Quy Ước Phát Triển AGY Prism Studio

Tài liệu này quy định các nguyên tắc kỹ thuật cốt lõi khi phát triển, sửa lỗi và bảo trì **AGY Prism Studio** (`agy-prism-studio`, hỗ trợ **Windows** và **macOS**).

---

## 1. Quy tắc kiến trúc & mô-đun

- **0 dependency chạy thực tế**: Chỉ dùng API tích hợp sẵn của Node.js >= 22 (`node:*`), không thêm `dependencies` vào `package.json`.
- **Phân lớp một chiều, 0 vòng phụ thuộc**:
  - `src/{utils,config,cdp,compat,compiler,channels,platform}/` dùng `.cjs`.
  - `src/daemon/` và `src/security/` dùng `.mjs`.
  - `src/runtime/` dùng `.js` (mô-đun trình duyệt thuần, không import API Node hay `sidecars/`).
  - Không dùng `require('*.mjs')` đồng bộ từ `.cjs`, không dùng prototype mixin (`Object.assign(*.prototype, ...)`).
  - File mới tạo giữ gọn `<= 800` dòng và `<= 40 KB`; không làm phình các file cũ trong `LEGACY_SIZE_RATCHET`.
- **Đăng ký kênh tập trung**: Mọi kênh nạp theo nhu cầu (`18` kênh: `Ch2–Ch3`, `Ch6–Ch18`, `Ch24–Ch26`, bao gồm `Ch18 rippleEngine`, `Ch24 contextGuard`, `Ch25 composerDrafts` và `Ch26 hostPerf`) khai báo duy nhất tại [`src/channels/registry.cjs`](./src/channels/registry.cjs) và hàm dọn dẹp tại [`src/channels/channel-teardowns.cjs`](./src/channels/channel-teardowns.cjs). Khi tắt phải đảm bảo `0 B` nạp vào trang.
- **Ngân sách bundle**: `Ch1` (`auto` / `vi` / `en`) `< 310,000 B`, `configRefresh < 4,096 B` (kể cả khi tắt đồng thời các kênh), từng kênh không vượt `budgetBytes`.
- **Đồng bộ cấu hình & manifest**: Mọi khóa cấu hình khai báo tại [`src/config/schema.cjs`](./src/config/schema.cjs) và đồng bộ 100% với [`config.example.json`](./config.example.json), C# (`installer/common/CdpClient.cs`, `RuntimeChannels.cs`) và Swift (`installer/macos/Common/CdpClient.swift`, `RuntimeChannels.swift` — gồm `Ch18 rippleEngine` và `Ch26 hostPerf`); danh sách bảo toàn và `PURGE_DATA_FILES` đồng bộ giữa [`src/platform/install-manifest.cjs`](./src/platform/install-manifest.cjs) với `installer/common/InstallManifest.cs` và `installer/macos/Common/InstallManifest.swift`.

---

## 2. Quy tắc bảo mật & an toàn với Antigravity

- **Chỉ dùng CDP trong danh sách trắng**: `Page.*`, `Runtime.*`, `Target.*`, `Browser.close` (riêng `scripts/probe-host-compat.mjs` chỉ dùng `Runtime.evaluate` chỉ đọc để dò selector DOM).
- **Không chạm vào `app.asar` và cơ sở dữ liệu `.db` / `state.vscdb`** của Antigravity.
- **0 `innerHTML` / `outerHTML` / `insertAdjacentHTML`** ở mã chạy thực tế.
- **CSS sạch**: 0 `:has(`, 100% ASCII trong `style.css`.
- **0 mẫu lệnh kích hoạt cảnh báo AV**: Không dùng PowerShell ẩn (`-WindowStyle Hidden`, `-EncodedCommand`), `Add-Type`, WMI, `WScript.Shell`, `taskkill` hay `node -e` phá hủy trong mã nguồn phát hành.
- **Chỉ mở HTTP nội bộ `127.0.0.1` / `localhost`**.
- **Bảo vệ dữ liệu người dùng**: Mọi thao tác cài đặt/cập nhật đi qua [`src/platform/install-manifest.cjs`](./src/platform/install-manifest.cjs), bảo toàn tuyệt đối `config.json`, `project-partitions.json`, `custom.css`, `wallpapers/`, `backups/`.

---

## 3. Ngôn ngữ & trải nghiệm giao diện

- **Song ngữ `vi + en`**: Tiếng Việt (`vi`) là ngôn ngữ hiển thị mặc định, đồng thời hiển thị cả hai lựa chọn Tiếng Việt (`vi`) và Tiếng Anh (`en`) trong menu chọn ngôn ngữ; tiếng Anh (`en`) là ngôn ngữ nguồn và khôi phục gốc.
- **0 ký tự CJK** trong toàn bộ mã nguồn, từ điển và test (`Law 9c`).
- **Trải nghiệm mượt (không tối ưu kiểu cắt giảm chất lượng)**: Giữ nguyên hiệu ứng kính mờ (`backdrop-filter`) và animation GPU mượt ở chế độ mặc định (`balanced`/`quality`); không lạm dụng `content-visibility: auto` làm gãy thanh mã `position: sticky`.

---

## 4. Đồng bộ phiên bản, tương thích & kiểm thử

- **Phiên bản duy nhất (SSOT)**: Lấy từ `package.json#version`. Khi đổi phiên bản, chạy:
  ```bash
  node scripts/bump-version.mjs <version>
  npm run version:check
  ```
- **Kiểm tra tương thích Antigravity**: Trước khi sửa selector giao diện, chạy `npm run compat:probe -- --live` và gom selector về [`src/compat/host-selectors.cjs`](./src/compat/host-selectors.cjs). Xem thêm [`docs/host-compat/matrix.md`](./docs/host-compat/matrix.md).
- **Quy tắc vệ sinh & đặt tên test**:
  - Mã nguồn dùng UTF-8 không BOM và xuống dòng LF (`\n`).
  - File test mới đặt tên theo miền chức năng (không dùng tiền tố `v10x-*` / `issueXX-*`).
- **Lệnh kiểm chứng bắt buộc trước khi commit**:
  ```bash
  npm run test:gates
  npm run version:check
  node scripts/run-tests.mjs --all
  ```
