# Ma trận tương thích Antigravity & Quy trình dò selector

> Hạ tầng liên quan: [`src/compat/host-selectors.cjs`](../../src/compat/host-selectors.cjs) · [`scripts/probe-host-compat.mjs`](../../scripts/probe-host-compat.mjs) · [`test/host-compat-probe.test.mjs`](../../test/host-compat-probe.test.mjs)

Tài liệu này phục vụ **AGY Prism Studio** khi Antigravity cập nhật giao diện DOM/CSS/RPC, giúp khoanh vùng lỗi nhanh qua probe chỉ đọc và thu gọn các bản vá tương thích cũ sau 2 phiên bản phụ (`N-2`).

---

## 1. Lịch sử thay đổi DOM / CSS / RPC theo phiên bản Antigravity

| Phiên bản Antigravity | Thay đổi chính | Hợp đồng ảnh hưởng | Mô-đun liên quan | Chiến lược xử lý |
| --- | --- | --- | --- | --- |
| **v2.33.x** | Khung chính `.agy-shell`, thanh bên `[data-testid="sidebar-split"]`, luồng hội thoại `[data-testid="conversation-view"]`, ô nhập `[data-testid="agent-input-box"]` và cờ `--remote-debugging-port=0`. | `sidebarSplit`, `modelSelectorTrigger`, `modelSelectorPanel`, `composerFooter`, `composerEditor`, `conversationView`, `chatBackdropChain`, `mainContentBody` | `style.css`, `ui-runtime.js`, `smooth-caret.js`, `conv-aura.js` | Giữ làm chuẩn nền ở lớp `primary`. |
| **v2.34.x** | Bổ sung Radix Portal (`[data-radix-popper-content-wrapper]`), panel phụ bên phải (`overview-panel-host` / `aux-pane-split`), `autoscroll-viewport` và thẻ bước kế hoạch (`step-plan`). | `hoverCardPortal`, `autoscrollViewport`, `overviewPanelHost`, `stepPlan`, `chatBackdropChain` | `style.css`, `ui-runtime.js`, `host-workbench-enhancer.js`, `vendor/omni-viewer/omni-client.js` | Ưu tiên `data-testid` ở `primary`, giữ `.agy-*` ở `fallback`. |
| **v2.35.x** | Cập nhật nút chọn mức suy luận (Effort), trạng thái khóa mô hình và nút hỏi nhanh `/btw` (`side-question-button`). | `modelSelectorTrigger`, `composerFooter`, `sideQuestionButton`, `chatBackdropChain` | `vendor/effort-slider/slider-coexist.js`, `context-menu-btw.js`, `style.css` | Khai báo tập trung trong `host-selectors.cjs`. |
| **v2.35.2** | Gộp nhóm `Gemini Models` trong quota; chỉnh viền ô nhập ở chế độ tối. | `modelSelectorTrigger`, `composerEditor` | `usage-core.js`, `vendor/pulse-dashboard/inline-fallback.js`, `style.css` | Phân loại nhóm quota ưu tiên theo `id`/`groupId`/`name`/`label` trước khi quét mô tả. |
| **v2.36.0** (`Chrome/152`) | Cửa sổ cài đặt dựng sẵn `display:none`; hỗ trợ gắn mục điều hướng trái chuyên biệt (`[data-ag-cs-prism-nav="1"]`) và tách bộ hiệu ứng Matrix Ripple / Horizon Glow sang kênh nạp theo nhu cầu `Ch18 rippleEngine`. | `hoverCardPortal`, `stepPlan`, `chatBackdropChain` | `ui-runtime.js`, `settings-panel.js`, `ripple-core.js`, `home-ripple-host.js`, `src/runtime/ripple-worker.js`, `style.css` | `ui-runtime.js` dùng `dom-bus.replayRecords()` + `runGuardedMut` bắt sự kiện chuyển tab Settings và gắn `[data-ag-cs-prism-nav="1"]`; `Ch18 rippleEngine` nạp khi bật ripple/glow/ambient và đảm bảo `0 B` khi tắt. |
| **v2.37.0** (`Chrome/152 / Electron/44`) | Gỡ `data-testid="composer-footer"` / `"agent-input-footer"` (dùng `.agy-composer-footer` & `input-box-bottom-toolbar`); `stepPlan` chuyển sang `step-plan-chip` / `thinking-collapsible-trigger` / `tool-group-collapsible` / `worked-for-collapsible`; đổi nút `/btw` sang `side-question-toolbar-button`; thêm các hàng chỉ đọc/tổng quan (`ask-question-entry-readonly`, `overview-decorator-row`, `overview-panel-row-review-detail`, `load-older-messages-button`, `system-message-row`, `iframe[data-testid="sidecar-iframe"]`) và nhóm nút cửa sổ tự vẽ `AGY_CUSTOM_WINDOW_CONTROLS`. | `composerFooter`, `stepPlan`, `sideQuestionButton`, `overviewPanelHost` | `src/compat/host-selectors.cjs`, `src/runtime/titlebar-overlay.js`, `style.css`, `ui-runtime.js`, `host-workbench-enhancer.js`, `context-menu-btw.js` | Nâng `.agy-composer-footer`, các chip `v2.37` và `side-question-toolbar-button` lên `primary` (giữ tương thích lùi `v2.35/v2.36`); đồng bộ `data-ag-custom-win-controls="1"` và `--ag-prism-winbar-{bg,fg}` trong `titlebar-overlay.js`; bỏ quy tắc ẩn tràn lan đường ngăn quyền (chỉ ẩn `[data-ag-perm-sandbox-sep="1"]`). |
| **v2.38.0–v2.39.0** (`Chrome/152 / Electron/44`) | (1) Bổ sung biểu tượng mô hình gốc có màu `[data-testid="model-selector-icon"]`; (2) Chuyển bảng chọn mô hình & hover card sang Base UI Portal (`[data-base-ui-portal]`, `[data-hover-card-popup]`, `[data-testid="model-selector-effort-group-row"]`); (3) Thêm lớp tuyết/sương mùa đông (`holiday-snow-overlay`, `holiday-snow-ridge-hit`, `holiday-frost-overlay`); (4) Chuẩn hóa vùng nút cửa sổ tự vẽ `[data-testid="custom-window-controls"]`; (5) Ẩn `side-question-toolbar-button` theo ngữ cảnh khi nhàn rỗi. | `hoverCardPortal`, `modelSelectorTrigger`, `modelSelectorPanel`, `composerEditor`, `sideQuestionButton` | `model-glyph-crystal.js`, `style.css`, `stream-choreography.js`, `ui-runtime.js`, `src/runtime/titlebar-overlay.js`, `vendor/effort-slider/*`, `vendor/periodic-picker/*`, `src/compat/host-selectors.cjs` | Gỡ hẳn `.ag-cs-model-glyph` / `BRAND_PATHS` để bám trực tiếp `[data-testid="model-selector-icon"]` (giữ dải pha lê Orchestrator và `renderGoogleSparkOrbitSvg`); căn tuyết `translateY(4px) translateZ(0)`, nâng `holiday-frost-overlay` lên `z-index: 0` + `border-radius: inherit`, và đưa z-index input-layer/footer ra ngoài `[data-ag-cs-composer="on"]` để `composer="off"` không bị tuyết che thanh telemetry/mascot. |
| **v2.40.0–v2.41.1** (`Chrome/152 / Electron/44.9`) | (1) `v2.40.0` thêm nút cuộn lên đầu (`.agy-scroll-bottom.top-4`) dùng chung lớp với nút cuộn xuống cuối và `text-box: trim-both` dễ cắt nét dưới chữ trên thanh chọn mô hình; (2) `v2.40.1` thêm lớp phủ biểu tượng tự động hóa `[data-testid="sidecar-workspace-overlay"]` trên thanh bên; (3) `v2.41.1` đổi `aria-label` của `[data-testid="model-selector-trigger"]` thành `"Select model, current: <model>. Applies to /btw and messages sent after this turn"`, khiến nhánh fallback ARIA `button[aria-label*="/btw" i]` của `sideQuestionButton` khớp nhầm vào nút chọn mô hình (`brokenCritical=0`, `modelSelectorPanel` vẫn khớp `primary` khi mở). | `sideQuestionButton`, `modelSelectorTrigger`, `modelSelectorPanel` | `src/compat/host-selectors.cjs`, `style.css`, `host-workbench-enhancer.js`, `vendor/effort-slider/upstream-client.js`, `vendor/periodic-picker/*`, `test/host-compat-probe.test.mjs`, `docs/host-compat/matrix.md` | Loại trừ `:not([data-testid="model-selector-trigger"])` khỏi cả hai nhánh fallback ARIA của `sideQuestionButton` và bổ sung test hồi quy snapshot ngoại tuyến; phân biệt nút `.agy-scroll-bottom.top-4` (cuộn lên đầu) với cuộn xuống cuối; dùng `overflow: clip visible` + `text-box: normal` chống cắt nét dưới chữ; che nền đục `--sidebar` + `--sidebar-muted` khi hover biểu tượng tự động hóa thanh bên. |
| **v2.42.0** (`Chrome/152 / Electron/44.9`) | (1) Mở rộng các custom scheme đặc quyền của subview (`agy-mcp-app://`, `agy-browser-stream://`, `agy-favicon://`) và bổ sung bootstrap token trên URL (`csrf`, `_workstationAccessToken`, `_cloudshellAccessToken`, `#t=`/`&t=`); (2) Bổ sung API đồng bộ nền cửa sổ `electronNative.wcvBrowser.setThemeColor`; (3) Thêm các thuộc tính DOM mới (`[data-plugin-theme-wallpaper]`, `[data-testid="permissions-use-global-settings"]`, `[data-testid="side-question-tab-conversation"]`, `[data-testid="pane-titlebar-toolbar"] > div[aria-hidden="true"].right-full`, `[data-testid="project-header-machine"]`) và lớp bọc ảo hóa danh sách hội thoại thanh bên; (4) Đẩy cửa sổ N-2 qua `v2.35/v2.36`. | `composerFooter`, `stepPlan`, `sideQuestionButton`, `sidebarSplit` | `src/compat/host-selectors.cjs`, `src/cdp/transport.cjs`, `src/channels/host-guard.cjs`, `src/compiler/ch1-templates.cjs`, `src/daemon/telemetry-scope.mjs`, `sidecars/daemon/redact.mjs`, `src/runtime/titlebar-overlay.js`, `style.css`, `stream-choreography.js`, `vendor/wallpaper/wallpaper-client.js`, `installer/common/CdpClient.cs`, `installer/setup/Program.cs`, `installer/macos/Common/CdpClient.swift`, `installer/macos/Setup/main.swift` | Chặn 3 custom scheme `2.42.0` trên toàn bộ bộ lọc JS/C#/Swift; hạ các bí danh `v2.35/v2.36` (`composer-footer`/`agent-input-footer`, `step-plan`/`agent-plan-card`, `side-question-button`/`btw-button`) từ `primary` xuống `fallback` theo quy ước N-2 (vẫn giữ tương thích lùi); che dấu các bootstrap token trên cả JS/C#/Swift; đồng bộ `--background` tới `wcvBrowser.setThemeColor` có chống lặp & hoàn nguyên khi teardown; xử lý wrapper ảo hóa và gốc trượt liên dự án (`sbList`) cùng viên trượt mờ chế độ sáng, che `[data-plugin-theme-wallpaper]` và ẩn hậu tố máy `[data-testid="project-header-machine"]`. |

---

## 2. 13 hợp đồng selector tập trung (`src/compat/host-selectors.cjs`)

Mỗi điểm neo DOM dùng 3 lớp dự phòng:
1. **`primary`**: Neo theo `data-testid` / `role` / thuộc tính ngữ nghĩa (`OK`).
2. **`fallback`**: Lớp ngữ nghĩa `.agy-*` / `aria-label` (`FALLBACK_ONLY`).
3. **`structural`** (`fragile: true`): Dò cấu trúc dự phòng khẩn cấp (`FALLBACK_ONLY [FRAGILE]`).

| Contract ID | Mức độ (`tier`) | Phạm vi (`scope`) | Từ phiên bản | Mô-đun sử dụng chính |
| --- | --- | --- | --- | --- |
| `sidebarSplit` | `critical` | `shell` | `2.33.0` | `style.css`, `ui-runtime.js`, `host-workbench-enhancer.js` |
| `chatBackdropChain` | `critical` | `shell` | `2.33.0` | `style.css`, `ui-runtime.js`, `Ch18 rippleEngine` (`ripple-core.js`, `home-ripple-host.js`, `src/runtime/ripple-worker.js`), `conv-aura.js` |
| `mainContentBody` | `critical` | `shell` | `2.33.0` | `style.css`, `ui-runtime.js`, `home-studio-panel.js`, `host-workbench-enhancer.js` |
| `conversationView` | `critical` | `conversation` | `2.33.0` | `style.css`, `ui-runtime.js`, `stream-choreography.js`, `conv-aura.js`, `context-menu-btw.js` |
| `composerEditor` | `critical` | `conversation` | `2.33.0` | `style.css`, `ui-runtime.js`, `smooth-caret.js`, `vendor/prompt-suggester/suggester-client.js` |
| `modelSelectorTrigger` | `critical` | `conversation` | `2.33.0` | `ui-runtime.js`, `vendor/periodic-picker/periodic-picker.js`, `vendor/effort-slider/slider-coexist.js` |
| `overviewPanelHost` | `major` | `shell` | `2.34.0` | `style.css`, `ui-runtime.js`, `vendor/omni-viewer/omni-client.js` |
| `composerFooter` | `major` | `conversation` | `2.33.0` | `style.css`, `ui-runtime.js`, `vendor/effort-slider/slider-coexist.js` |
| `autoscrollViewport` | `major` | `conversation` | `2.34.0` | `style.css`, `ui-runtime.js`, `host-workbench-enhancer.js` |
| `modelSelectorPanel` | `optional` | `overlay` | `2.33.0` | `style.css`, `ui-runtime.js`, `vendor/periodic-picker/periodic-picker.js` |
| `hoverCardPortal` | `optional` | `overlay` | `2.34.0` | `style.css`, `ui-runtime.js` |
| `stepPlan` | `optional` | `overlay` | `2.34.0` | `style.css`, `ui-runtime.js` |
| `sideQuestionButton` | `optional` | `overlay` | `2.35.0` | `context-menu-btw.js`, `ui-runtime.js` |

> **Neo Settings left-nav**: `ui-runtime.js` + `settings-panel.js` gắn mục điều hướng chuyên biệt `[data-ag-cs-prism-nav="1"]` vào thanh trái cửa sổ Settings của Antigravity (giữ fallback bên trong **Settings → Appearance** nếu cấu trúc nav host thay đổi).

---

## 3. Quy trình dò lỗi nhanh khi Antigravity cập nhật

1. **Chạy probe chỉ đọc trên cửa sổ thật**:
   ```bash
   npm run compat:probe -- --live
   ```
   *(Hoặc kiểm tra file HTML snapshot cục bộ với `npm run compat:probe -- --snapshot <file.html>`).*
2. **Đọc trạng thái**:
   - `OK`: Mọi điểm neo chính hoạt động bình thường.
   - `FALLBACK_ONLY`: Một số neo đang rơi xuống `fallback`/`[FRAGILE]`, cần cập nhật `primary`.
   - `BROKEN_CRITICAL` (mã thoát `2`): Neo lõi bị đứt, xuất `--json` để xem `affectedModules`.
3. **Cập nhật tập trung & chạy test**:
   - Cập nhật [`src/compat/host-selectors.cjs`](../../src/compat/host-selectors.cjs), bổ sung mục mới ở bảng trên và chạy `npm run test:gates` cùng `node --test test/host-compat-probe.test.mjs`.
