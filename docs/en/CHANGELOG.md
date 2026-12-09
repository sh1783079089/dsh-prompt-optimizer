# Changelog

[简体中文](../zh-CN/CHANGELOG.md)

## [Unreleased]

## [0.2.5] - 2026-12-09

### Fixed

- Fixed `Config.dict` runtime Schemastery nodes for `@deepseek-ai/dsh-settings` (`union` nodes now expose `list` of `const` nodes with `meta.volatile: true`, and all nodes implement `toJSON()`), resolving the DSH Desktop `settingsAndReference` startup RPC failure.

## [0.2.4] - 2026-12-09

### Fixed

- Avoid reading `ctx.webServer` outside `ctx.inject(['webServer'], ...)` so Cordis v4 strict property guards never throw `cannot get property "webServer" without inject`.

## [0.2.3] - 2026-12-09

### Added

- Added `composer.tools` (`optimize-tool`) entry for the DSH Go `+` drawer alongside `composer.actions`.
- Upgraded `Config` schema with Schemastery `union`/`const` dropdown options and numeric bounds for the DSH Go native plugin settings page.
- Improved DSH Go View v2 layout with `accent: "app"` and `collapsible` sections for the original draft and change notes.

### Fixed

- Removed top-level `export const inject = { optional: ['webServer'] }` which broke installation/loading under Cordis v4; both `webServer` and `dshGo` are now injected dynamically inside `apply`.

## [0.2.2] - 2026-12-09

### Added

- Added DSH Go native UI support: declared the `dshGo` manifest in `package.json` (`composer.actions` shortcut and `optimizer` bottom-sheet panel) and implemented `src/dsh-go.js` sharing the host optimization core and summary cache.
- Tapping the composer action with a non-empty draft starts optimizing immediately as the sheet opens; an empty draft opens the View v2 form (with View v1 fallback). Kept **Insert into composer** in results with a note that current DSH Go does not support in-place replacement (prefer **Copy**).
- Made `webServer` an optional host dependency and added bilingual descriptions to `Config` fields for native plugin settings pages.

## [0.2.1] - 2026-11-30

### Added

- Added a Simplified Chinese detail page in the DSH Plugin Manager.
- Added GitHub Actions checks for syntax, the optimization endpoint, and npm packaging. Tagged releases are submitted to npm for maintainer approval.

### Changed

- Explicit changes in the current draft and clarification answers take priority over earlier decisions. AI summaries distinguish requirements the user confirmed from suggestions made by the assistant.
- Context compression prioritizes the latest user message. When space allows, AI summaries are accompanied by an excerpt from that message.

### Fixed

- Filter out host-injected messages using DSH message sources. Long individual messages remain intact when the full filtered history fits the budget, and that history skips summarization.
- Show an error when the model asks more questions during direct optimization or returns a result with required fields missing.
