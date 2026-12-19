import fs from 'node:fs/promises';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { GetApiClient } from './client.js';
import { buildPricingComparison } from './helpers.js';

export const SERVER_VERSION = '0.1.0';

function asJsonText(data: unknown) {
	return {
		content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
	};
}

function asError(error: unknown) {
	return {
		isError: true as const,
		content: [
			{
				type: 'text' as const,
				text: error instanceof Error ? error.message : String(error),
			},
		],
	};
}

export function createGetApiMcpServer(client: GetApiClient): McpServer {
	const server = new McpServer({
		name: 'getapi-mcp-server',
		version: SERVER_VERSION,
	});

	server.tool(
		'getapi_list_models',
		'List live published models on GetAPI with USD pricing, protocols, and context limits. Works without an API key.',
		{
			kind: z
				.enum(['text', 'image', 'video', 'audio', 'all'])
				.optional()
				.describe('Filter by model modality (default: all)'),
			provider: z
				.string()
				.optional()
				.describe('Filter by provider/vendor substring (e.g. anthropic, openai, gemini, seedance)'),
			query: z
				.string()
				.optional()
				.describe('Filter by model ID or display name substring'),
			limit: z
				.number()
				.int()
				.min(1)
				.max(100)
				.optional()
				.describe('Maximum number of models to return (default: 25)'),
		},
		async (args) => {
			try {
				const catalog = await client.getCatalog();
				const kindFilter = (args.kind ?? 'all').toLowerCase();
				const providerFilter = (args.provider ?? '').trim().toLowerCase();
				const queryFilter = (args.query ?? '').trim().toLowerCase();
				const limit = args.limit ?? 25;

				const matched = catalog.models.filter((m) => {
					if (m.status && m.status !== 'published') return false;
					if (kindFilter !== 'all' && (m.kind ?? '').toLowerCase() !== kindFilter) return false;
					if (providerFilter) {
						const p = `${m.provider ?? ''} ${m.canonical_id ?? ''}`.toLowerCase();
						if (!p.includes(providerFilter)) return false;
					}
					if (queryFilter) {
						const q = `${m.id} ${m.canonical_id ?? ''} ${m.name ?? ''}`.toLowerCase();
						if (!q.includes(queryFilter)) return false;
					}
					return true;
				});

				const items = matched.slice(0, limit).map((m) => {
					const summary = buildPricingComparison(m, catalog.official_price_refs);
					return {
						id: summary.modelId,
						name: summary.name,
						provider: summary.provider,
						kind: summary.kind,
						protocols: m.protocols ?? [],
						context_tokens: m.context_tokens ?? 0,
						max_output_tokens: m.max_output_tokens ?? 0,
						getapi_usd: summary.getapiUsd,
						savings_vs_official: summary.savingsLabel,
					};
				});

				return asJsonText({
					total_matched: matched.length,
					returned: items.length,
					api_base_url: 'https://api.getapi.pro',
					models_url: 'https://getapi.pro/models',
					models: items,
				});
			} catch (error) {
				return asError(error);
			}
		},
	);

	server.tool(
		'getapi_compare_pricing',
		'Compare GetAPI live USD rates against official vendor list pricing, including prompt cache read/write tiers and resolution tiers. Works without an API key.',
		{
			model_ids: z
				.array(z.string())
				.min(1)
				.max(15)
				.describe('Canonical or raw model IDs (e.g. ["anthropic/claude-sonnet-4-6", "google/nano-banana-3"])'),
		},
		async (args) => {
			try {
				const catalog = await client.getCatalog();
				const results = args.model_ids.map((rawId) => {
					const needle = rawId.trim().toLowerCase();
					const found = catalog.models.find(
						(m) =>
							m.id.toLowerCase() === needle ||
							(m.canonical_id ?? '').toLowerCase() === needle ||
							(m.name ?? '').toLowerCase() === needle ||
							m.id.toLowerCase().includes(needle) ||
							(m.canonical_id ?? '').toLowerCase().includes(needle),
					);
					if (!found) {
						return { query: rawId, found: false };
					}
					return {
						query: rawId,
						found: true,
						...buildPricingComparison(found, catalog.official_price_refs),
					};
				});
				return asJsonText({
					pricing_url: 'https://getapi.pro/pricing',
					results,
				});
			} catch (error) {
				return asError(error);
			}
		},
	);

	server.tool(
		'getapi_chat_completion',
		'Call a text model through GetAPI using OpenAI Chat Completions or native Anthropic Messages (with optional prompt caching). Requires GETAPI_API_KEY.',
		{
			model: z
				.string()
				.default('openai/gpt-6.3-astra')
				.describe('Model ID from getapi_list_models (e.g. openai/gpt-6.3-astra, anthropic/claude-sonnet-4-6)'),
			prompt: z.string().min(1).describe('User prompt text'),
			system_prompt: z.string().optional().describe('Optional system prompt'),
			protocol: z
				.enum(['openai', 'anthropic'])
				.optional()
				.describe('Override protocol (auto-selects anthropic for Claude models)'),
			enable_prompt_cache: z
				.boolean()
				.optional()
				.describe('Attach cache_control ephemeral on Anthropic system prompts'),
			max_tokens: z.number().int().min(1).max(16384).optional().describe('Maximum output tokens (default: 1024)'),
			temperature: z.number().min(0).max(2).optional().describe('Sampling temperature for OpenAI protocol'),
		},
		async (args) => {
			try {
				const result = await client.chatCompletion({
					model: args.model,
					prompt: args.prompt,
					systemPrompt: args.system_prompt,
					protocol: args.protocol,
					enablePromptCache: args.enable_prompt_cache,
					maxTokens: args.max_tokens,
					temperature: args.temperature,
				});
				return asJsonText(result);
			} catch (error) {
				return asError(error);
			}
		},
	);

	server.tool(
		'getapi_generate_image',
		'Generate an image using Google Nano Banana (returns MCP image content + optional save) or Qwen Image (returns image URL). Requires GETAPI_API_KEY.',
		{
			model: z
				.enum([
					'google/nano-banana-3',
					'google/nano-banana-2',
					'qwen/qwen-image-3.0-pro',
					'qwen/qwen-image-3.0',
				])
				.default('google/nano-banana-3'),
			prompt: z.string().min(1).describe('Image generation prompt'),
			image_size: z
				.enum(['1K', '2K', '4K'])
				.optional()
				.describe('Resolution tier for Nano Banana (default: 2K)'),
			aspect_ratio: z
				.enum(['1:1', '16:9', '9:16', '4:3', '3:4'])
				.optional()
				.describe('Aspect ratio for Nano Banana (default: 1:1)'),
			qwen_size: z
				.enum(['1024*1024', '1328*1328', '1664*928', '928*1664'])
				.optional()
				.describe('Size for Qwen Image models'),
			output_path: z
				.string()
				.optional()
				.describe('Optional local file path to save generated Nano Banana image bytes'),
		},
		async (args) => {
			try {
				const res = await client.generateImage({
					model: args.model,
					prompt: args.prompt,
					imageSize: args.image_size,
					aspectRatio: args.aspect_ratio,
					qwenSize: args.qwen_size,
				});
				if (res.inlineImage) {
					let savedPath: string | undefined;
					if (args.output_path && args.output_path.trim() !== '') {
						const resolved = path.resolve(args.output_path.trim());
						await fs.mkdir(path.dirname(resolved), { recursive: true });
						await fs.writeFile(resolved, Buffer.from(res.inlineImage.data, 'base64'));
						savedPath = resolved;
					}
					return {
						content: [
							{
								type: 'image' as const,
								data: res.inlineImage.data,
								mimeType: res.inlineImage.mimeType,
							},
							{
								type: 'text' as const,
								text: JSON.stringify(
									{
										model: res.model,
										mimeType: res.inlineImage.mimeType,
										generationId: res.generationId,
										savedPath,
									},
									null,
									2,
								),
							},
						],
					};
				}
				return asJsonText({
					model: res.model,
					imageUrl: res.imageUrl ?? '',
					generationId: res.generationId,
				});
			} catch (error) {
				return asError(error);
			}
		},
	);

	server.tool(
		'getapi_generate_video',
		'Submit an async AI video generation task (Seedance, Kling, Wan, or MiniMax H3). Returns taskId immediately by default; poll later with getapi_get_video_status. Requires GETAPI_API_KEY.',
		{
			model: z
				.enum([
					'bytedance/seedance-2.5',
					'bytedance/seedance-2.5-flash',
					'bytedance/seedance-2.0',
					'kuaishou/kling-4.0',
					'kuaishou/kling-4.0-omni',
					'alibaba/wan-3.0',
					'alibaba/wan-3.0-prime',
					'minimax/minimax-h3',
				])
				.default('bytedance/seedance-2.5'),
			prompt: z.string().min(1).describe('Video generation prompt'),
			resolution: z.string().optional().describe('e.g. 480p/720p/1080p for Seedance, 1080P for Kling/Wan, 768P/2K for MiniMax'),
			duration: z.number().int().min(4).max(12).optional().describe('Video length in seconds (default: 5)'),
			ratio: z.string().optional().describe('Aspect ratio for MiniMax H3 (default: 16:9)'),
			first_frame_image_url: z.string().optional().describe('Optional HTTPS image URL or data URI for image-to-video'),
			wait_for_completion: z.boolean().optional().describe('Optionally poll until complete (default: false)'),
			poll_interval_seconds: z.number().int().min(2).max(60).optional(),
			timeout_seconds: z.number().int().min(10).max(900).optional(),
		},
		async (args) => {
			try {
				const res = await client.submitVideoTask({
					model: args.model,
					prompt: args.prompt,
					resolution: args.resolution,
					duration: args.duration,
					ratio: args.ratio,
					firstFrameImageUrl: args.first_frame_image_url,
					waitForCompletion: args.wait_for_completion ?? false,
					pollIntervalSeconds: args.poll_interval_seconds,
					timeoutSeconds: args.timeout_seconds,
				});
				return asJsonText(res);
			} catch (error) {
				return asError(error);
			}
		},
	);

	server.tool(
		'getapi_get_video_status',
		'Check status and final video URL of an async GetAPI video task. Requires GETAPI_API_KEY.',
		{
			engine: z.enum(['seedance', 'dashscope', 'minimax']).describe('Video engine returned by getapi_generate_video'),
			task_id: z.string().min(1).describe('Task ID returned by getapi_generate_video'),
		},
		async (args) => {
			try {
				const res = await client.getVideoStatus(args.engine, args.task_id);
				return asJsonText(res);
			} catch (error) {
				return asError(error);
			}
		},
	);

	server.tool(
		'getapi_get_generation_receipt',
		'Audit exact USD cost, token counts, and prompt cache hits for a GetAPI generation ID via /v1/generation. Requires GETAPI_API_KEY.',
		{
			generation_id: z
				.string()
				.min(1)
				.describe('Unique generation ID from x-getapi-generation-id response header'),
		},
		async (args) => {
			try {
				const res = await client.getGenerationReceipt(args.generation_id);
				return asJsonText(res);
			} catch (error) {
				return asError(error);
			}
		},
	);

	return server;
}
