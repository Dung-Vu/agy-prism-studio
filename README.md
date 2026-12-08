<div align="center">

<img src="assets/logo.svg" width="88" height="88" alt="AGY Prism Studio Logo" />

# AGY Prism Studio

**Bộ giao diện quang học, chuyển động & tiện ích cục bộ cho Antigravity (Windows & macOS)**

<p>
  <img src="https://img.shields.io/badge/Version-1.0.9--beta.2-0f172a?style=flat-square" alt="Version 1.0.9-beta.2" />
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20Universal-1e293b?style=flat-square" alt="Platform" />
  <img src="https://img.shields.io/badge/Locale-vi%20%2B%20en-0ea5e9?style=flat-square" alt="Locale vi + en" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-2563eb?style=flat-square" alt="License: GPL-3.0" /></a>
</p>

</div>

> **Lưu ý**: AGY Prism Studio là dự án độc lập, không trực thuộc và không được Google LLC bảo trợ.

---

## Tính năng chính

- **4 giao diện Sáng / Tối**: Obsidian Dark, Warm Charcoal, Daylight Crystal và Warm Alabaster, tự động theo chế độ sáng/tối của Antigravity.
- **Song ngữ Việt – Anh (`vi + en`)**: Giao diện cài đặt và bảng điều khiển AGY Prism Studio hỗ trợ tiếng Việt (mặc định) và tiếng Anh.
- **Kiến trúc 18 kênh nạp theo nhu cầu (`Ch2–Ch3`, `Ch6–Ch18`, `Ch24–Ch26`)**: Tính năng tắt tiêu tốn `0 B` (không biên dịch, không nạp, không chiếm RAM), gồm:
  - Omni File Viewer & trình duyệt cạnh (`Ch2`)
  - Chat Mode / Sidebar Studio (`Ch3`)
  - Xem Inline Diff trực tiếp trong hội thoại (`Ch6`)
  - Hình nền tĩnh / video cục bộ (`Ch7`)
  - Bảng chọn mô hình tuần hoàn 2D mặc định & chế độ phím 3D (`Ch8`)
  - Bảng điều khiển Cài đặt (`Ch9`)
  - Linh vật pixel (`Ch10`) & Gợi ý prompt (`Ch11`)
  - Bảng tổng quan Home Studio (`Ch12`), Ống ngữ cảnh 512K & Quota 5h/tuần (`Ch13`)
  - Thanh trượt mức suy luận (`Ch14`), Nâng cấp bàn làm việc & cắt thanh cuộn nổi (`Ch15`), Menu chuột phải `/btw` (`Ch16`), Phân vùng dự án 3 cấp (`Ch17`), Bộ hiệu ứng Matrix Ripple / Horizon Glow (`Ch18`)
  - Bảo vệ ngữ cảnh & Tự động thu gọn phiên (`Ch24`), Lưu nháp ô nhập cục bộ theo phiên (`Ch25`) và Tăng tốc hiệu năng Host / Giải mã ảnh bất đồng bộ không phá hủy (`Ch26`).
- **Tối ưu hiệu năng & bảo mật cục bộ**: 0 dependency npm chạy thực tế, không chỉnh sửa `app.asar` hay cơ sở dữ liệu `.db` của Antigravity, HTTP cục bộ chỉ mở trên `127.0.0.1`.

---

## Cài đặt nhanh (Windows & macOS)

### Cách 1: Trình cài đặt độc lập (`.exe` / `.dmg`)
- **Windows (`x64`)**: Build hoặc chạy `agy-prism-studio-installer.exe` (tự triển khai vào `~/.gemini/config/plugins/agy-prism-studio`, bật watcher nền và giữ cờ `--remote-debugging-port=0` cho lối tắt).
- **macOS (`Universal Apple Silicon + Intel`)**: Build hoặc mở `AGY-Prism-Studio-macOS-universal.dmg`, kéo `AGY Prism Studio.app` vào `/Applications` và mở một lần để cài plugin + LaunchAgent.

### Cách 2: Cài trực tiếp từ mã nguồn (Node.js >= 22.0.0, không cần `npm install`)

```bash
git clone https://github.com/Dung-Vu/agy-prism-studio.git
cd agy-prism-studio

# 1. Đồng bộ plugin cục bộ và khởi chạy daemon nền
npm run install:plugin

# 2. Kiểm tra trạng thái cài đặt, phiên bản, watcher & daemon (JSON)
node tools/install-plugin.cjs --status

# 3. Gỡ cài đặt (mặc định bảo toàn config/custom.css/wallpapers; thêm --purge-data để xóa sạch cấu hình & dữ liệu phụ trợ)
node tools/install-plugin.cjs --uninstall
node tools/install-plugin.cjs --uninstall --purge-data
```

> Trình cài độc lập Windows (`agy-prism-studio-installer.exe`) và macOS (`AGY Prism Studio.app/Contents/MacOS/AGY Prism Studio`) hỗ trợ các cờ tương đương: `--status`, `--uninstall`, `--purge-data`, `--silent`, `--help`.

Mở tab **AGY Prism Studio** ở thanh điều hướng trái trong **Settings** của Antigravity (hoặc **Settings → Appearance → AGY Prism Studio**, hay bấm nút bánh răng trực tiếp trên **Home Studio**) để tùy chỉnh. *(Giao diện gốc của Antigravity giữ nguyên tiếng Anh; bảng điều khiển AGY Prism Studio mặc định tiếng Việt và hỗ trợ đổi `vi / en`.)*

---

## Lệnh phát triển thường dùng

```bash
npm run test:gates             # Chạy bộ cổng kiểm tra kiến trúc, bảo mật, ngân sách & i18n
npm run version:check          # Kiểm tra đồng bộ phiên bản từ package.json
npm test                       # Chạy toàn bộ unit test & gates
npm run test:fast              # Chạy nhanh bộ gates + unit test (bỏ qua 14 suite tích hợp nặng)
npm run compat:probe -- --live # Kiểm tra tương thích DOM với cửa sổ Antigravity đang chạy
npm run inject                 # Nạp thử một lần qua CDP
npm run remove                 # Gỡ toàn bộ giao diện tùy biến và khôi phục gốc
npm run build:installer        # Build trình cài Windows (dist/agy-prism-studio-installer.exe)
npm run build:macos            # Build app & DMG Universal trên macOS
```

---

## Cấu trúc thư mục

```text
agy-prism-studio/
├── plugin.json                 # Manifest plugin Antigravity (agy-prism-studio@1.0.9-beta.2)
├── package.json                # Nguồn phiên bản duy nhất (SSOT) & npm scripts
├── config.example.json         # Cấu hình mẫu (đồng bộ 100% với src/config/schema.cjs)
├── assets/                     # Biểu tượng vector (logo.svg, brand-mark-svg.js)
├── cdp.js / inject.js / remove.js
├── style.css / ui-runtime.js / settings-panel.js / i18n-*.js
├── src/                        # Lõi phân lớp: utils / config / cdp / compat / compiler / channels / runtime / platform / security / daemon
├── sidecars/daemon/            # Daemon nền (lưu trữ hội thoại, gomemlimit, redact)
├── vendor/                     # Các mô-đun kênh tính năng nạp theo nhu cầu (18 kênh: Ch2–Ch3, Ch6–Ch18, Ch24–Ch26)
├── installer/                  # Mã nguồn trình cài & watcher native cho Windows (C#) và macOS (Swift)
├── scripts/                    # Công cụ build, đồng bộ phiên bản, chạy test & đo hiệu năng
├── tools/install-plugin.cjs    # Trình cài đặt & đồng bộ plugin bằng Node CLI
├── docs/                       # Ma trận tương thích Antigravity
└── test/                       # Bộ test theo miền & test/gates/
```

Xem thêm: [Ma trận tương thích Antigravity](./docs/host-compat/matrix.md) · [Nhật ký thay đổi](./CHANGELOG.md) · [Quy ước phát triển](./AGENTS.md)
