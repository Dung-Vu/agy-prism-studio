# Changelog — AGY Prism Studio

Mọi thay đổi quan trọng của **AGY Prism Studio** (Windows & macOS) được ghi nhận tại đây.

## [1.0.9-beta.2] - 2026-12-07

### Thay đổi chính
- **Định danh độc lập AGY Prism Studio (`agy-prism-studio`)**:
  - Chuyển đổi toàn diện sang thương hiệu **AGY Prism Studio** (`Dung-Vu/agy-prism-studio`), đồng bộ tên plugin (`~/.gemini/config/plugins/agy-prism-studio`), thư mục dữ liệu sidecar, schema xuất/nhập cấu hình (`agy-prism-studio-config-v1`), bộ cài Windows (`agy-prism-studio-installer.exe` / `agy-prism-studio-watcher.exe`) và macOS (`AGY Prism Studio.app` / `AGY-Prism-Studio-macOS-universal.dmg`).
- **Dọn gọn kho mã nguồn & cắt bỏ vĩnh viễn kênh dư thừa (Windows & macOS)**:
  - Gỡ bỏ vĩnh viễn **Host Localization (`Ch4/Ch4.5`)**, **Thought Translator (`Ch5`)**, đồng bộ Git & tự động cập nhật trực tuyến (`autoUpdate`/`updateChannel`, `update-service.mjs`, `repo-update-coordinator.mjs`), tùy chỉnh font ghi đè (`chatFont`/`codeFont`, `font-customizer.js` — dùng font gốc của Antigravity), kho Add-on thử nghiệm (`addon-registry.mjs`), lớp tương thích cũ (`daemon-compat-props.mjs`), script `.bat` cũ (`scripts/win/`), khối giới thiệu/Credits cũ, thư mục `workbench/`, bộ script chuyển đổi i18n cũ (`scripts/i18n/`) và các tài liệu/workflow không liên quan.
  - Tách bộ lưu trữ cấu hình AI độc lập có phòng vệ SSRF (`AiProfileStore`) cho Prompt Suggester (`Ch11`).
  - Giữ gọn 2 workflow CI/CD (`ci.yml` và `release.yml`) cho Windows + macOS, khóa sạch 0 ký tự CJK toàn repo (`Law 9c`) và 0 khóa i18n dư thừa.
- **Song ngữ `vi + en` & 15 kênh nạp theo nhu cầu (`Ch2–Ch3`, `Ch6–Ch18`)**:
  - Duy trì tiếng Việt (`vi`) làm ngôn ngữ hiển thị mặc định cùng tiếng Anh (`en`) dự phòng, loại bỏ 8 ngôn ngữ không sử dụng.
  - Tách **Matrix Ripple / Horizon Glow Engine** sang kênh nạp theo nhu cầu **`Ch18 rippleEngine`** (giảm ~81 KB cho `Ch1` xuống ~296 KB), nạp trễ sân khấu Mascot Casting Stage khỏi `Ch9` và rút gọn `configRefresh` xuống ~3.5 KB (`< 4 KB`).
  - Gia cố bảo mật, hiệu năng, UX & tương thích macOS (Waves 1–3): tab điều hướng trái chuyên biệt **AGY Prism Studio** trong Settings, lối tắt bánh răng trên Home Studio, khóa cổng daemon `--port` an toàn, `--purge-data` theo manifest, sửa rò rỉ API key khi đổi origin và dọn nóng nút thắt reflow/observer.
