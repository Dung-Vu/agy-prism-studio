# ADR-007: 越南语主语言与双语收口（vi + en）

- **状态 / Status**: Accepted (Immutable)
- **守护铁律**: [`.github/ARCHITECTURE.md`](../../.github/ARCHITECTURE.md) 铁律 ③ ⑨ · **门禁**: [`i18n-and-version-sync.test.mjs`](../../test/gates/i18n-and-version-sync.test.mjs) · [`bundle-budget.test.mjs`](../../test/gates/bundle-budget.test.mjs)

## 背景 / Context
Obsidian Prism 面向越南语主力社区维护，长期同时维护 9 语种词典（`zh-CN`、`zh-TW`、`en`、`ja`、`ko`、`es`、`fr`、`de`、`tr`）及多套独立宿主词库带来了显著的多端同步漂移、审查复杂度与测试维护税；同时其余 8 语种在产品演进中已不再需要作为一等 UI 语言随主仓同步演进。

## 决策 / Decision
1. **双语契约收口（`vi + en`）**：确定越南语 `vi` 为**唯一默认且唯一可见 UI 语言选项**（[`i18n-core.js`](../../i18n-core.js) `LANG_OPTIONS = ['vi']`、[`src/config/schema.cjs`](../../src/config/schema.cjs) 与 [`config.example.json`](../../config.example.json) 默认 `'vi'`）；英文 `en` 作为源语言、运行期/服务端兜底与 `hostLocalization: 'off'` 原生宿主还原语种保留（`CANONICAL_LANG_VALUES = ['auto', 'vi', 'en']`）；
2. **彻底退役其余 8 语种**：从配置 Schema、运行时词典（[`i18n-locales.js`](../../i18n-locales.js)）、宿主/Swarm 字典（仅保留 `vi.json` / `swarm-vi.json`）、Workbench、C#/Swift 原生安装器及服务端目录全面移除 `zh-CN`、`zh-TW`、`ja`、`ko`、`es`、`fr`、`de`、`tr`，并将已删除物理文件登记至 [`src/platform/install-manifest.cjs`](../../src/platform/install-manifest.cjs) `DEFAULT_OBSOLETE_PATHS` 原子清扫；
3. **文案净洁与红线不松动**：全部 `vi` 与 `en` 词典及运行期 UI 文案严格 **0 汉字（CJK）**、**0 `yue` 独立词典/选项**、**0 禁用术语**；`Ch1 < 390,000 B`（W6 棘轮 `<= 389,200 B`）、17 条按需通道预算、`NEW_FILE_MAX_LINES/BYTES`、`LEGACY_SIZE_RATCHET` 与全仓安全/性能门禁**一律保持原阈值绝不放宽**。

## 为什么绝不能改回去 / Why Never Revert
退回多语膨胀会重新引入未审查机器翻译、跨端词典漂移与多余发布负担；在保持所有架构、安全与性能棘轮不变的前提下收口至 `vi + en`，才能把有限维护带宽聚焦在核心光学质感、宿主兼容与越南语原生体验上。
