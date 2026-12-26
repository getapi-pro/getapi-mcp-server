# Changelog

All notable changes to `getapi-mcp-server` are documented in this file.

## [0.2.1] - 2026-12-27

### Security & Quality
- Upgraded `zod` to `^4.6.7` and `vitest` to `^5.1.2` (`npm audit`: 0 vulnerabilities across runtime and dev dependencies).
- Added end-to-end Vitest coverage for all 9 registered MCP tools (`getapi_list_models`, `getapi_compare_pricing`, `getapi_chat_completion`, `getapi_generate_image`, `getapi_generate_video`, `getapi_get_video_status`, `getapi_text_to_speech`, `getapi_transcribe_audio`, `getapi_get_generation_receipt`) and both MCP resources.
- Added weekly npm Dependabot configuration (`.github/dependabot.yml`) and M8ven publisher verification badge in README.

## [0.2.0] - 2026-12-20

### Added
- **Catalog-driven dynamic routing**: removed hardcoded model enums across image, video, audio, and chat tools. Models, wire IDs (for example `google/nano-banana-pro`), and protocols are resolved directly from live `GET /api/public/catalog` metadata (with automatic refresh when a new model is requested).
- **Standard MCP Tool Annotations**: registered all tools via `server.registerTool()` with accurate `readOnlyHint`, `destructiveHint`, `idempotentHint`, and `openWorldHint` metadata so clients can auto-approve read-only pricing, status, and receipt lookups.
- **Workload USD cost estimator**: `getapi_compare_pricing` now accepts an optional `usage` object (`input_tokens`, `output_tokens`, `cached_input_tokens`, `cache_write_tokens`, `images`, `seconds`, `characters`) and fuzzy model queries (such as `"sonnet 4.6"` or `"nano banana 3"`).
- **Full multimodal capabilities**:
  - `getapi_chat_completion`: added OpenAI `/v1/responses` protocol and multi-turn `messages` arrays.
  - `getapi_generate_image`: added local reference image editing (`reference_image_paths` / `reference_image_urls`), OpenAI `/v1/images/generations` and `/v1/images/edits` (GPT-Image), MiniMax H3 Image, and disk saving for URL-based outputs.
  - `getapi_generate_video`: added `first_frame_image_path` (local image-to-video without needing an external image host) across Seedance, DashScope (Kling/Wan/HappyWan), and MiniMax H3.
  - `getapi_text_to_speech`: new TTS tool supporting MiniMax Speech (`/v1/t2a_v2`) and Qwen/OpenAI (`/v1/audio/speech`) with optional local `.mp3`/`.wav` saving.
  - `getapi_transcribe_audio`: new ASR tool supporting `/v1/audio/transcriptions` for local audio files.
  - `getapi_get_video_status`: added optional `output_path` to download finished MP4 files safely to disk.
- **MCP Resources**: `getapi://catalog/summary` and `getapi://guides/setup`.
- **Read-only CLI helpers**:
  - `npx getapi-mcp-server doctor` for instant connectivity, latency, and API key checks without touching any files.
  - `npx getapi-mcp-server config <client>` printing exact native configuration snippets for 10 clients (`cursor`, `vscode`, `claude-code`, `codex`, `gemini-cli`, `windsurf`, `cline`, `claude-desktop`, `cherry-studio`, `opencode`).
- **Local file safety boundary**: `src/fs-utils.ts` blocks sensitive system/credential paths, enforces MIME extension and size limits, blocks private/loopback download hosts, and supports optional `GETAPI_ALLOWED_WORKDIR`.
- **Actionable errors**: 401/403 point to `doctor`, 402 points to billing, and model-not-found errors include fuzzy suggestions from the live catalog.
- **Packaging & Docs**: added bilingual `README.zh-CN.md`, one-click Cursor/VS Code install links, collapsible per-client setup blocks, multi-stage `Dockerfile`, and `.dockerignore`.

### Changed
- CI/publish workflow switched to pure npm OIDC Trusted Publishing (`publish.yml` with `node-version: "24"` and `npm install -g npm@latest`, no static `NPM_TOKEN`).

## [0.1.0] - 2026-12-19

### Added
- Initial release with 7 tools (`getapi_list_models`, `getapi_compare_pricing`, `getapi_chat_completion`, `getapi_generate_image`, `getapi_generate_video`, `getapi_get_video_status`, `getapi_get_generation_receipt`).
- Strict HTTPS URL validation and secret redaction.
- Published to npm with SLSA provenance and official MCP Registry (`io.github.getapi-pro/getapi-mcp-server`).
