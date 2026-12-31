<div align="center">
  <img src="./assets/logo.svg" width="56" height="56" alt="GetAPI Logo" />
  <h1>GetAPI MCP Server</h1>
  <p>面向所有兼容 Model Context Protocol（MCP）客户端的官方统一接入服务。</p>
  <p>
    <a href="./README.md">English</a> · <strong>简体中文</strong>
  </p>
  <p>
    <a href="https://github.com/getapi-pro/getapi-mcp-server/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/getapi-pro/getapi-mcp-server/ci.yml?style=flat-square&label=CI" alt="CI" /></a>
    <a href="https://www.npmjs.com/package/getapi-mcp-server"><img src="https://img.shields.io/npm/v/getapi-mcp-server?style=flat-square&color=0d9488" alt="npm version" /></a>
    <a href="https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.getapi-pro/getapi-mcp-server"><img src="https://img.shields.io/badge/MCP_Registry-active-0f766e?style=flat-square" alt="MCP Registry" /></a>
    <a href="https://glama.ai/mcp/servers/getapi-pro/getapi-mcp-server"><img src="https://glama.ai/mcp/servers/getapi-pro/getapi-mcp-server/badges/score.svg" alt="Glama 质量评分" height="20" /></a>
    <a href="https://m8ven.ai/mcp/getapi-pro-getapi-mcp-server-up269j?s=readme"><img src="https://m8ven.ai/badge/mcp/getapi-pro-getapi-mcp-server-up269j?v=b0ae7361b22892b6fe9ed05d5992d8be" alt="M8ven 评分" height="20" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-334155?style=flat-square" alt="MIT License" /></a>
  </p>
  <p>
    <a href="https://cursor.com/install-mcp?name=getapi&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsImdldGFwaS1tY3Atc2VydmVyIl19"><img src="https://img.shields.io/badge/Cursor-一键添加_MCP-111827?style=for-the-badge&logo=cursor&logoColor=white" alt="在 Cursor 中安装" /></a>&nbsp;&nbsp;<a href="https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22getapi%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22getapi-mcp-server%22%5D%7D"><img src="https://img.shields.io/badge/VS_Code-一键添加_MCP-007ACC?style=for-the-badge&logo=visualstudiocode&logoColor=white" alt="在 VS Code 中安装" /></a>
  </p>
  <p>
    <a href="#快速接入">快速接入</a> · <a href="#常见使用示例">使用示例</a> · <a href="#工具与权限参考">工具参考</a> · <a href="#安全与隐私说明">安全说明</a>
  </p>
</div>

---

## 核心能力

本服务支持 Cursor、VS Code、Claude Code、OpenAI Codex CLI、Gemini CLI、Windsurf、Cline / Roo Code、Claude Desktop、Cherry Studio、OpenCode 等所有标准 MCP 客户端，模型目录与路由协议实时同步自 [GetAPI 公开目录](https://getapi.pro/api/public/catalog)（5 分钟缓存并支持自动刷新），新增模型无需升级本包。

| 能力 | 说明 |
| :--- | :--- |
| **实时报价与估算** | 无需 API Key 即可查询全量已发布模型的美元单价、官方价对照、缓存档位及工作负载预估成本。 |
| **多协议文本推理** | 统一支持 OpenAI `/v1/chat/completions`、OpenAI `/v1/responses` 与 Anthropic `/v1/messages`（含多轮对话与 Prompt Caching）。 |
| **多模态生成转写** | 覆盖 Nano Banana（含本地参考图编辑）、GPT-Image、MiniMax H3 Image、Qwen Image、Seedance / Kling / Wan / HappyWan / MiniMax 异步视频，以及 TTS 与 ASR。 |
| **账单回执与分级** | 支持通过 `/v1/generation` 核对单笔请求的实际美元结算与缓存命中；所有只读工具均标注 `readOnlyHint: true`。 |

---

## 快速接入

> [!TIP]
> **支持无密钥模式快速体验。** 未配置 `GETAPI_API_KEY` 时，模型检索与美元价格估算工具立即可用；如需调用推理、多模态生成或账单查询工具，请在 [getapi.pro/keys](https://getapi.pro/keys) 创建密钥后填入环境变量。

### 1. 配置客户端

#### 编辑器一键安装

点击页面顶部的 **Cursor** 或 **VS Code** 按钮，浏览器将唤起对应客户端并显示标准安装确认对话框。

#### 终端工具单行命令

```bash
# Claude Code（如需启用全部工具，请在 "--" 前添加 -e GETAPI_API_KEY=<YOUR_KEY>）
claude mcp add getapi -- npx -y getapi-mcp-server

# OpenAI Codex CLI（如需启用全部工具，请在 "--" 前添加 --env GETAPI_API_KEY=<YOUR_KEY>）
codex mcp add getapi -- npx -y getapi-mcp-server

# Gemini CLI（如需启用全部工具，请在 "--" 前添加 -e GETAPI_API_KEY=<YOUR_KEY>）
gemini mcp add getapi -- npx -y getapi-mcp-server
```

#### 配置文件与桌面客户端

请展开对应客户端的配置说明，将配置合并至指定文件（无密钥试用时可省略环境变量项）。

<details>
<summary><strong>Cursor</strong> · <code>~/.cursor/mcp.json</code> 或项目根目录 <code>.cursor/mcp.json</code></summary>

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
</details>

<details>
<summary><strong>VS Code / GitHub Copilot</strong> · <code>.vscode/mcp.json</code></summary>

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
</details>

<details>
<summary><strong>Windsurf</strong> · <code>~/.codeium/windsurf/mcp_config.json</code></summary>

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
</details>

<details>
<summary><strong>Cline / Roo Code</strong> · <code>cline_mcp_settings.json</code></summary>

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
</details>

<details>
<summary><strong>Claude Desktop</strong> · Windows: <code>%APPDATA%\Claude\claude_desktop_config.json</code> ｜ macOS: <code>~/Library/Application Support/Claude/claude_desktop_config.json</code></summary>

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
</details>

<details>
<summary><strong>Cherry Studio</strong> · 设置 / MCP 服务器 / 添加服务器</summary>

| 字段 | 填写内容 |
| :--- | :--- |
| 名称 | `getapi` |
| 类型 | `STDIO` |
| 命令 | `npx` |
| 参数 | `-y getapi-mcp-server` |
| 环境变量 | `GETAPI_API_KEY=sk-getapi-your-key`（可选） |
</details>

<details>
<summary><strong>OpenCode</strong> · <code>opencode.json</code> 或 <code>~/.config/opencode/opencode.json</code></summary>

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "getapi": {
        "type": "local",
        "command": ["npx", "-y", "getapi-mcp-server"],
        "environment": {
          "GETAPI_API_KEY": "{env:GETAPI_API_KEY}"
        }
      }
    }
  }
}
```
</details>

<details>
<summary><strong>OpenAI Codex CLI（TOML）</strong> · <code>~/.codex/config.toml</code></summary>

```toml
[mcp_servers.getapi]
command = "npx"
args = ["-y", "getapi-mcp-server"]

[mcp_servers.getapi.env]
GETAPI_API_KEY = "sk-getapi-your-key"
```
</details>

如需按当前操作系统自动生成对应客户端的配置片段（只读输出，不修改任何本地文件），可执行：

```bash
npx getapi-mcp-server config <client> --with-key
```

> [!NOTE]
> **启动性能与 Windows 环境说明**
> - 执行 `npm install -g getapi-mcp-server` 全局安装后，可在 `config` 命令中附加 `--global` 参数，以本地二进制命令替代 `npx`，显著缩短客户端冷启动耗时。
> - 若 Windows 桌面客户端提示无法定位 `npx`，请将启动参数调整为 `"command": "cmd", "args": ["/c", "npx", "-y", "getapi-mcp-server"]`。

### 2. 验证连接

在客户端对话窗口中输入以下查询：

```text
请查询 GetAPI 上 Claude Sonnet 4.6 与 Nano Banana 3 的当前美元单价。
```

若返回实时美元报价，即表示服务已正常连接。如需排查网络连通性、Node.js 版本或密钥鉴权状态，请在终端执行：

```bash
npx getapi-mcp-server doctor
```

---

## 常见使用示例

完成配置后，可直接在客户端对话中使用自然语言发起调用，无需记忆工具名称或请求参数。

| 场景 | 对话示例 | 返回结果 |
| :--- | :--- | :--- |
| **报价与估算** | 估算在 GetAPI 使用 sonnet 4.6 处理 200 万缓存读入 Token 与 20 万输出 Token 的费用。 | 实时美元单价、官方价对照及分项成本估算 |
| **生图与编辑** | 使用 nano banana 3 基于 `./draft.png` 生成 16:9 产品横幅，并保存至 `./banner.png`。 | 对话内嵌图像预览、本地文件及 `generationId` |
| **图生视频** | 使用 seedance 2.5 将 `./banner.png` 生成 5 秒动态视频。 | 立即返回异步 `taskId`，随后可查询进度并下载 MP4 |
| **语音与转写** | 使用 minimax speech 将指定文案合成为中文音频并保存至 `./intro.mp3`。 | 本地音频文件及 `generationId` |
| **账单核验** | 查询 `gen_xxx` 对应的 GetAPI 实际结算美元金额与缓存命中详情。 | 来自 `/v1/generation` 的精确计费明细 |

---

## 工具与权限参考

所有只读工具均已声明 `readOnlyHint: true`，兼容该标准的客户端可在免重复弹窗的情况下自动执行查询类调用。

| 工具名称 | 鉴权要求 | 性质 | 功能说明 |
| :--- | :--- | :---: | :--- |
| `getapi_list_models` | 无需密钥 | 只读 | 查询已发布的实时模型清单、美元单价、路由协议与上下文窗口。 |
| `getapi_compare_pricing` | 无需密钥 | 只读 | 对照 GetAPI 与官方美元刊例价，支持模糊名称匹配与 `usage` 工作负载估算。 |
| `getapi_chat_completion` | `GETAPI_API_KEY` | 调用 | 统一调用 `/v1/chat/completions`、`/v1/responses` 或 `/v1/messages`，支持多轮 `messages` 与 Anthropic 提示词缓存。 |
| `getapi_generate_image` | `GETAPI_API_KEY` | 调用 | 支持 Nano Banana（含本地参考图编辑）、GPT-Image（`/v1/images/*`）、MiniMax H3 Image 与 Qwen Image，可选保存至本地。 |
| `getapi_generate_video` | `GETAPI_API_KEY` | 调用 | 提交 Seedance、Kling、Wan、HappyWan 与 MiniMax H3 异步视频任务，支持传入本地首帧路径 `first_frame_image_path`。 |
| `getapi_get_video_status` | `GETAPI_API_KEY` | 只读 | 查询异步视频任务状态与成片链接；传入 `output_path` 可下载完成的 MP4 文件。 |
| `getapi_text_to_speech` | `GETAPI_API_KEY` | 调用 | 调用 MiniMax `/v1/t2a_v2` 或 Qwen/OpenAI `/v1/audio/speech` 合成语音，可选保存为 `.mp3` 或 `.wav`。 |
| `getapi_transcribe_audio` | `GETAPI_API_KEY` | 调用 | 读取本地音频文件（上限 25 MB）并调用 `/v1/audio/transcriptions` 输出转写文本。 |
| `getapi_get_generation_receipt` | `GETAPI_API_KEY` | 只读 | 调用 `/v1/generation` 核对单笔请求的实际结算美元金额、Token 用量与缓存命中记录。 |

**MCP 资源**（按需读取，不占用常规对话上下文）：

- `getapi://catalog/summary`：当前在售模型的分模态数量统计与示例 ID。
- `getapi://guides/setup`：环境变量说明与诊断命令速查。

---

## 只读诊断命令

以下子命令均为只读操作，不会修改任何本地配置文件：

```bash
npx getapi-mcp-server doctor                      # 检查 Node.js 版本、目录与网关延迟及 API Key 鉴权状态
npx getapi-mcp-server config list                 # 列出全部 10 款支持客户端
npx getapi-mcp-server config <client>             # 输出对应操作系统的标准配置片段（默认无密钥模式）
npx getapi-mcp-server config <client> --with-key  # 包含 GETAPI_API_KEY 配置占位符
npx getapi-mcp-server config <client> --global    # 输出全局安装版本的启动命令
```

---

## 环境变量

| 变量名 | 必填 | 默认值 | 说明 |
| :--- | :---: | :--- | :--- |
| `GETAPI_API_KEY` | 仅调用推理与账单工具 | — | 在 [getapi.pro/keys](https://getapi.pro/keys) 创建的 API Key。 |
| `GETAPI_BASE_URL` | 否 | `https://api.getapi.pro` | 网关 HTTPS 基础地址。 |
| `GETAPI_CATALOG_URL` | 否 | `https://getapi.pro/api/public/catalog` | 公开模型目录 HTTPS 地址（5 分钟缓存）。 |
| `GETAPI_ALLOWED_WORKDIR` | 否 | — | 可选的本地目录边界，用于限制所有媒体文件的读写范围。 |

---

## 在线试测与质量评分（Glama）

本服务已收录于 [Glama MCP Servers](https://glama.ai/mcp/servers/getapi-pro/getapi-mcp-server)，安装前即可在线：

- 浏览全部 9 个工具的完整 Schema 并查看实时质量评分（**TDQS Grade A**）
- 使用 [MCP Inspector](https://glama.ai/mcp/inspector) 在线试测工具调用

[![getapi-mcp-server MCP server](https://glama.ai/mcp/servers/getapi-pro/getapi-mcp-server/badge)](https://glama.ai/mcp/servers/getapi-pro/getapi-mcp-server)

---

## 安全与隐私说明

- **零遥测采集**：不包含任何统计埋点、使用分析或异常上报逻辑。
- **可核验供应链**：通过 GitHub Actions **npm OIDC Trusted Publishing** 无密钥自动构建发布，附带 SLSA Provenance 签名证明。
- **严格网络校验**：强制 HTTPS，拒绝内嵌凭证、查询与锚点注入、路径穿越，以及媒体下载阶段的内网与回环地址。
- **本地文件沙箱**：默认拦截敏感系统与凭证目录（`.ssh`、`.aws`、`.gnupg`、`/etc`、`C:\Windows` 等），校验媒体扩展名与体积上限（图片 `20 MB`、音频 `25 MB`、视频下载 `250 MB`），并支持通过 `GETAPI_ALLOWED_WORKDIR` 限定工作目录。
- **敏感信息脱敏**：所有异常输出自动屏蔽 `sk-*` 模式密钥及当前配置的 `GETAPI_API_KEY`。
- **精简运行时依赖**：生产环境仅依赖 `@modelcontextprotocol/sdk` 与 `zod`。

---

## 相关链接

- [MCP Server 接入指南](https://getapi.pro/zh-cn/docs/mcp)
- [快速入门与接入文档](https://getapi.pro/docs/quickstart)
- [实时模型目录](https://getapi.pro/models)
- [公开美元价格表](https://getapi.pro/pricing)
- [API Key 管理](https://getapi.pro/keys)
- [更新日志](./CHANGELOG.md)
- [官方 Agent Skills（`getapi-pro/skills`）](https://github.com/getapi-pro/skills) | [Skill 中心](https://getapi.pro/skills)
- [缓存验真 CLI（`llm-cache-audit`）](https://github.com/getapi-pro/llm-cache-audit)
- [n8n 官方节点](https://github.com/getapi-pro/n8n-nodes-getapi) | [ComfyUI 节点](https://github.com/getapi-pro/getapi-comfyui-nodes)
- [问题反馈](https://github.com/getapi-pro/getapi-mcp-server/issues)
- [X（`@getapi_pro`）](https://x.com/getapi_pro)
- [Telegram（`@getapipro`）](https://t.me/getapipro)

## 许可协议

MIT
