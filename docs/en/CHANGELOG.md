# Changelog

[简体中文](../zh-CN/CHANGELOG.md)

## [Unreleased]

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
