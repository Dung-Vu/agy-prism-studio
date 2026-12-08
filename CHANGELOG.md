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
- **Song ngữ `vi + en` & 18 kênh nạp theo nhu cầu (`Ch2–Ch3`, `Ch6–Ch18`, `Ch24–Ch26`)**:
  - Duy trì tiếng Việt (`vi`) làm ngôn ngữ hiển thị mặc định cùng tiếng Anh (`en`) dự phòng, loại bỏ 8 ngôn ngữ không sử dụng.
  - Tách **Matrix Ripple / Horizon Glow Engine** sang kênh nạp theo nhu cầu **`Ch18 rippleEngine`** (giảm ~81 KB cho `Ch1` xuống ~292 KB), nạp trễ sân khấu Mascot Casting Stage khỏi `Ch9` và rút gọn `configRefresh` dưới `4 KB`.
  - **Đồng bộ tinh hoa lõi (Gói A)**:
    - Gia cố tính bền vững cho daemon & bộ lưu trữ hội thoại (`archive-process-gate`, `archive-storage-probe`, `brain-archive`, `os-memory-probe`), khóa tiến trình liên quy trình (`process-file-lock.cjs`), ghi tệp nguyên tử (`fs-atomic.cjs`), thăm dò cổng CDP an toàn (`cdp-port-probe.cjs`) và nén deflate/base91 (`pack-deflate-b91.cjs`).
    - Chuẩn hóa bộ phân giải ngữ cảnh & đo lường (`context-resolver.mjs`), nâng cấp đồng bộ model cho Effort Slider (`model-sync-helper.js`, `orch-crystal-panel.js`), bỏ tầng dịch dự phòng dư thừa và đồng bộ ma trận tương thích selector Antigravity.
  - **Mở rộng 3 kênh mới & nâng cấp `Ch15` (Gói B)**:
    - **`Ch24 contextGuard`** (mặc định `off`, `0 B` khi tắt): Theo dõi dung lượng ngữ cảnh, bảo vệ cuộn hội thoại dài, thẻ `#context-card` và đếm ngược 8 giây có thể hủy/hoãn 2 phút trước khi tự động thu gọn (`compactThreshold`: `off | 75 | 80 | 85 | 90`).
    - **`Ch25 composerDrafts`** (mặc định `off`, `0 B` khi tắt): Lưu nháp ô nhập cục bộ theo phiên (`agy-prism-studio-drafts.json`, phân lập đa khung, phòng vệ ghi nguyên tử `0o600`, tự động dọn sạch tệp khi tắt hoặc chạy `--purge-data`) qua RPC binding `__agPrismComposerDraftsRpc`.
    - **`Ch26 hostPerf`** (mặc định `on`, đồng bộ 3 nền tảng JS / C# / Swift `RuntimeChannels`): Cô lập bố cục ngoài khung nhìn an toàn (`contain: layout style`, 0 `content-visibility: auto`, giữ nguyên `backdrop-filter` và hoạt ảnh GPU), giải mã ảnh bất đồng bộ không phá hủy (`decoding="async"`) và tạm dừng canvas trang trí ẩn.
    - **Nâng cấp `Ch15 workbenchEnhancer`**: Bổ sung cắt thanh cuộn nổi (`overlay-scrollbar-clip.js`), tái lập chỉ mục quy tắc CSS `:where(.group)` (`host-style-index.js`) và chuyển động thanh bên FLIP WAAPI mượt (`sidebar-motion.js`).
  - Gia cố bảo mật, hiệu năng, UX & tương thích macOS (Waves 1–3): tab điều hướng trái chuyên biệt **AGY Prism Studio** trong Settings, lối tắt bánh răng trên Home Studio, khóa cổng daemon `--port` an toàn, `--purge-data` theo manifest, sửa rò rỉ API key khi đổi origin và dọn nóng nút thắt reflow/observer.
