# GetAPI MCP Server

Official Model Context Protocol (MCP) server for [GetAPI](https://getapi.pro) — a unified AI gateway providing native OpenAI/Anthropic/Gemini protocols, transparent USD metering, prompt caching, Nano Banana & Qwen image generation, and Seedance/Kling/Wan/MiniMax async video workflows.

- **Catalog & Pricing (no API key required):** Query live published models and compare GetAPI USD rates against official vendor list prices directly from your AI coding assistant.
- **Inference Tools (API key required):** Call chat/messages models, generate images (returned inline as MCP image blocks or saved to disk), submit and poll async video tasks, and audit per-call USD receipts via `/v1/generation`.

## Quick Setup

### Claude Code

Catalog and pricing tools only (zero config):

```bash
claude mcp add getapi -- npx -y getapi-mcp-server
```

With full inference tools (requires an API key from [getapi.pro/keys](https://getapi.pro/keys)):

```bash
claude mcp add getapi -e GETAPI_API_KEY=sk-getapi-your-key -- npx -y getapi-mcp-server
```

### Cursor / Windsurf / Claude Desktop (`mcp.json`)

```json
{
  "mcpServers": {
    "getapi": {
      "command": "npx",
      "args": ["-y", "getapi-mcp-server"],
      "env": {
        "GETAPI_API_KEY": "sk-getapi-your-key"
      }
    }
  }
}
```

Omit `"env"` if you only want to browse the live catalog and compare USD pricing.

### VS Code (`settings.json` or `.vscode/mcp.json`)

```json
{
  "servers": {
    "getapi": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "getapi-mcp-server"],
      "env": {
        "GETAPI_API_KEY": "${input:getapi_api_key}"
      }
    }
  }
}
```

## Available Tools

| Tool | Auth | Description |
| :--- | :--- | :--- |
| `getapi_list_models` | Public (no key) | List live published models with USD rates, protocols, and context limits. Filter by `kind`, `provider`, or `query`. |
| `getapi_compare_pricing` | Public (no key) | Compare GetAPI USD rates vs official vendor list pricing, including prompt cache read/write and resolution tiers. |
| `getapi_chat_completion` | `GETAPI_API_KEY` | Call text models via `/v1/chat/completions` or native Anthropic `/v1/messages` (with optional `cache_control: ephemeral`). |
| `getapi_generate_image` | `GETAPI_API_KEY` | Generate images with `google/nano-banana-3`/`2` (inline MCP image + optional `output_path`) or `qwen/qwen-image-3.0-pro`/`3.0` (image URL). |
| `getapi_generate_video` | `GETAPI_API_KEY` | Submit async video jobs for Seedance, Kling, Wan, or MiniMax H3. Returns `taskId` immediately by default (optional polling). |
| `getapi_get_video_status` | `GETAPI_API_KEY` | Query async video task status and retrieve the finished `videoUrl`. |
| `getapi_get_generation_receipt` | `GETAPI_API_KEY` | Verify exact USD charge, token counts, and prompt cache hits for a `generationId` via `/v1/generation`. |

## Environment Variables

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `GETAPI_API_KEY` | Only for inference tools | — | API key from [getapi.pro/keys](https://getapi.pro/keys). |
| `GETAPI_BASE_URL` | No | `https://api.getapi.pro` | Gateway HTTPS endpoint (validated against path traversal, query strings, and embedded credentials). |
| `GETAPI_CATALOG_URL` | No | `https://getapi.pro/api/public/catalog` | Public catalog HTTPS endpoint used by pricing tools (5-minute in-memory cache). |

## Security

- Strict HTTPS URL validation rejects `http://`, embedded credentials, query/fragment injection, and `..` / `%2e%2e` traversal segments.
- Error responses redact `sk-*` tokens and the configured `GETAPI_API_KEY`.
- Zero runtime dependencies beyond `@modelcontextprotocol/sdk` and `zod`.

## Links

- Documentation: https://getapi.pro/docs/quickstart
- Model Catalog: https://getapi.pro/models
- Pricing: https://getapi.pro/pricing
- API Keys: https://getapi.pro/keys
- Issues: https://github.com/getapi-pro/getapi-mcp-server/issues

## License

MIT
