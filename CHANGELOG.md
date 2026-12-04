# Changelog — AGY Prism Studio

Mọi thay đổi quan trọng của **AGY Prism Studio** (Windows & macOS) được ghi nhận tại đây.

## [1.0.9-beta.2] - 2026-12-04

### Thay đổi chính
- **Định danh độc lập AGY Prism Studio (`agy-prism-studio`)**:
  - Chuyển đổi toàn diện sang thương hiệu **AGY Prism Studio** (`Dung-Vu/agy-prism-studio`), đồng bộ tên plugin (`~/.gemini/config/plugins/agy-prism-studio`), thư mục dữ liệu sidecar, schema xuất/nhập cấu hình (`agy-prism-studio-config-v1`), bộ cài Windows (`agy-prism-studio-installer.exe` / `agy-prism-studio-watcher.exe`) và macOS (`AGY Prism Studio.app` / `AGY-Prism-Studio-macOS-universal.dmg`).
  - Trỏ dịch vụ cập nhật tự động (`update-service.mjs`), `addon-registry.mjs` và liên kết phát hành về `Dung-Vu/agy-prism-studio`.
- **Dọn gọn kho mã nguồn cho Windows & macOS**:
  - Gỡ bỏ remote gốc, thư mục `workbench/`, bộ script chuyển đổi i18n cũ (`scripts/i18n/`), tài liệu tiếng Trung và các file boilerplate/workflow không liên quan.
  - Giữ gọn 2 workflow CI/CD (`ci.yml` và `release.yml`) cho Windows + macOS, gỡ bước SignPath.
- **Song ngữ `vi + en` & 17 kênh nạp theo nhu cầu**:
  - Duy trì tiếng Việt (`vi`) làm ngôn ngữ hiển thị chính cùng tiếng Anh (`en`) dự phòng, loại bỏ 8 ngôn ngữ không sử dụng.
  - Giữ trọn 17 kênh tính năng nạp theo nhu cầu (`Ch2–Ch17`) cùng bộ cổng kiểm tra kiến trúc, bảo mật, ngân sách và hiệu năng.
