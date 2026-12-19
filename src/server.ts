import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { GetApiClient, type ReferenceImageInput } from './client.js';
import { readLocalMediaAsBase64, writeLocalMediaFile } from './fs-utils.js';
import {
	buildPricingComparison,
	estimateWorkloadCost,
	findCatalogModel,
	findOfficialPriceRef,
	isTerminalSuccess,
	suggestSimilarModels,
} from './helpers.js';

export const SERVER_VERSION = '0.2.0';

const READ_ONLY_ANNOTATIONS = {
	readOnlyHint: true,
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: true,
};

const BILLABLE_ANNOTATIONS = {
	readOnlyHint: false,
	destructiveHint: false,
	idempotentHint: false,
	openWorldHint: true,
};

const TRANSCRIBE_ANNOTATIONS = {
	readOnlyHint: false,
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: true,
};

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

	server.registerTool(
		'getapi_list_models',
		{
			title: 'List Live GetAPI Models',
			description:
				'List live published models on GetAPI with USD pricing, native protocols, and context limits. Works without an API key.',
			annotations: READ_ONLY_ANNOTATIONS,
			inputSchema: {
				kind: z
					.enum(['text', 'image', 'video', 'audio', 'all'])
					.optional()
					.describe('Filter by modality (default: all)'),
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
						protocols: summary.protocols,
						context_tokens: m.context_tokens ?? 0,
						max_output_tokens: m.max_output_tokens ?? 0,
						getapi_usd: summary.getapiUsd,
						savings_vs_official: summary.savingsLabel,
					};
				});

				return asJsonText({
					total_matched: matched.length,
					returned: items.length,
					api_base_url: client.getBaseUrl(),
					models_url: 'https://getapi.pro/models',
					models: items,
				});
			} catch (error) {
				return asError(error);
			}
		},
	);

	server.registerTool(
		'getapi_compare_pricing',
		{
			title: 'Compare Live USD Pricing & Estimate Cost',
			description:
				'Compare GetAPI live USD rates against official vendor list pricing (including prompt cache and resolution tiers), and optionally estimate total USD cost for a planned workload. Works without an API key.',
			annotations: READ_ONLY_ANNOTATIONS,
			inputSchema: {
				model_ids: z
					.array(z.string())
					.min(1)
					.max(15)
					.describe('Model IDs or names (e.g. ["sonnet 4.6", "nano banana 3", "seedance 2.5"])'),
				usage: z
					.object({
						input_tokens: z.number().nonnegative().optional(),
						output_tokens: z.number().nonnegative().optional(),
						cached_input_tokens: z.number().nonnegative().optional(),
						cache_write_tokens: z.number().nonnegative().optional(),
						images: z.number().nonnegative().optional(),
						seconds: z.number().nonnegative().optional(),
						characters: z.number().nonnegative().optional(),
					})
					.optional()
					.describe('Optional workload volume to estimate USD cost across matched models'),
			},
		},
		async (args) => {
			try {
				const catalog = await client.getCatalog();
				const results = args.model_ids.map((rawId) => {
					const found = findCatalogModel(catalog.models, rawId);
					if (!found) {
						return {
							query: rawId,
							found: false,
							suggestions: suggestSimilarModels(catalog.models, rawId, undefined, 3),
						};
					}
					const comparison = buildPricingComparison(found, catalog.official_price_refs);
					const ref = findOfficialPriceRef(found, catalog.official_price_refs);
					const estimate = args.usage
						? estimateWorkloadCost(found, ref, args.usage)
						: undefined;
					return {
						query: rawId,
						found: true,
						...comparison,
						...(estimate ? { estimate } : {}),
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

	server.registerTool(
		'getapi_chat_completion',
		{
			title: 'Call Text & Coding Models',
			description:
				'Call any published GetAPI text model via OpenAI Chat Completions (/v1/chat/completions), OpenAI Responses (/v1/responses), or native Anthropic Messages (/v1/messages with optional prompt caching). Supports single prompt or multi-turn messages. Requires GETAPI_API_KEY.',
			annotations: BILLABLE_ANNOTATIONS,
			inputSchema: {
				model: z
					.string()
					.default('openai/gpt-6.3-astra')
					.describe('Any live model ID or name from getapi_list_models'),
				prompt: z.string().min(1).optional().describe('Single user prompt text'),
				messages: z
					.array(
						z.object({
							role: z.enum(['user', 'assistant']),
							content: z.string().min(1),
						}),
					)
					.min(1)
					.optional()
					.describe('Optional multi-turn conversation messages (overrides prompt if provided)'),
				system_prompt: z.string().optional().describe('Optional system prompt or instructions'),
				protocol: z
					.enum(['openai', 'responses', 'anthropic'])
					.optional()
					.describe('Optional protocol override (auto-selected from live catalog)'),
				enable_prompt_cache: z
					.boolean()
					.optional()
					.describe('Attach cache_control ephemeral on Anthropic system prompts'),
				max_tokens: z
					.number()
					.int()
					.min(1)
					.max(32768)
					.optional()
					.describe('Maximum output tokens (default: 1024)'),
				temperature: z
					.number()
					.min(0)
					.max(2)
					.optional()
					.describe('Sampling temperature for OpenAI chat completions'),
			},
		},
		async (args) => {
			try {
				const result = await client.chatCompletion({
					model: args.model,
					prompt: args.prompt,
					messages: args.messages,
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

	server.registerTool(
		'getapi_generate_image',
		{
			title: 'Generate or Edit Images',
			description:
				'Generate or edit images using any published GetAPI image model (Nano Banana, GPT-Image, MiniMax H3 Image, Qwen Image). Supports local reference images and optional saving to disk. Automatically routes via live catalog protocols. Requires GETAPI_API_KEY.',
			annotations: BILLABLE_ANNOTATIONS,
			inputSchema: {
				model: z
					.string()
					.default('google/nano-banana-3')
					.describe('Any live image model ID or name (e.g. google/nano-banana-3, openai/gpt-image-2.6-sunburst, qwen/qwen-image-3.0-pro)'),
				prompt: z.string().min(1).describe('Image generation or editing prompt'),
				image_size: z
					.enum(['1K', '2K', '4K'])
					.optional()
					.describe('Resolution tier for Nano Banana / MiniMax H3 Image (default: 2K for Nano Banana, 1K for MiniMax)'),
				aspect_ratio: z
					.enum(['1:1', '16:9', '9:16', '4:3', '3:4'])
					.optional()
					.describe('Aspect ratio for Nano Banana / MiniMax H3 Image (default: 1:1)'),
				qwen_size: z
					.string()
					.optional()
					.describe('Size for Qwen Image models (e.g. 1024*1024, 1664*928)'),
				openai_size: z
					.string()
					.optional()
					.describe('Size for OpenAI GPT-Image models (e.g. 1024x1024, 1536x1024)'),
				reference_image_paths: z
					.array(z.string())
					.max(5)
					.optional()
					.describe('Optional local reference image paths for image-to-image editing'),
				reference_image_urls: z
					.array(z.string())
					.max(5)
					.optional()
					.describe('Optional HTTPS reference image URLs for editing (Qwen / MiniMax)'),
				output_path: z
					.string()
					.optional()
					.describe('Optional local file path to save the generated image'),
			},
		},
		async (args) => {
			try {
				const referenceImages: ReferenceImageInput[] = [];
				for (const imgPath of args.reference_image_paths ?? []) {
					const local = await readLocalMediaAsBase64(imgPath, 'image');
					referenceImages.push({
						base64: local.base64,
						mimeType: local.mimeType,
						fileName: local.fileName,
					});
				}

				const res = await client.generateImage({
					model: args.model,
					prompt: args.prompt,
					imageSize: args.image_size,
					aspectRatio: args.aspect_ratio,
					qwenSize: args.qwen_size,
					openaiSize: args.openai_size,
					referenceImages,
					referenceImageUrls: args.reference_image_urls,
				});

				if (res.inlineImage) {
					let savedPath: string | undefined;
					let sizeBytes: number | undefined;
					if (args.output_path && args.output_path.trim() !== '') {
						const saved = await writeLocalMediaFile(
							args.output_path,
							Buffer.from(res.inlineImage.data, 'base64'),
						);
						savedPath = saved.resolvedPath;
						sizeBytes = saved.sizeBytes;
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
										protocol: res.protocol,
										mimeType: res.inlineImage.mimeType,
										generationId: res.generationId,
										savedPath,
										sizeBytes,
									},
									null,
									2,
								),
							},
						],
					};
				}

				let savedPath: string | undefined;
				let sizeBytes: number | undefined;
				if (args.output_path && args.output_path.trim() !== '' && res.imageUrl) {
					const downloaded = await client.downloadMediaUrl(res.imageUrl, 50 * 1024 * 1024);
					const saved = await writeLocalMediaFile(args.output_path, downloaded.bytes);
					savedPath = saved.resolvedPath;
					sizeBytes = saved.sizeBytes;
				}
				return asJsonText({
					model: res.model,
					protocol: res.protocol,
					imageUrl: res.imageUrl ?? '',
					generationId: res.generationId,
					savedPath,
					sizeBytes,
				});
			} catch (error) {
				return asError(error);
			}
		},
	);

	server.registerTool(
		'getapi_generate_video',
		{
			title: 'Generate Async AI Video',
			description:
				'Submit an async video generation task for any live GetAPI video model (Seedance, Kling, Wan, HappyWan, MiniMax H3). Supports text-to-video and image-to-video via local file path or HTTPS URL. Returns taskId immediately by default so clients never time out. Requires GETAPI_API_KEY.',
			annotations: BILLABLE_ANNOTATIONS,
			inputSchema: {
				model: z
					.string()
					.default('bytedance/seedance-2.5')
					.describe('Any live video model ID or name (e.g. bytedance/seedance-2.5, kuaishou/kling-4.0, minimax/minimax-h3)'),
				prompt: z.string().min(1).describe('Video generation prompt'),
				resolution: z
					.string()
					.optional()
					.describe('e.g. 480p/720p/1080p for Seedance, 1080P for Kling/Wan, 768P/2K for MiniMax'),
				duration: z
					.number()
					.int()
					.min(4)
					.max(15)
					.optional()
					.describe('Video length in seconds (default: 5)'),
				ratio: z.string().optional().describe('Aspect ratio for MiniMax H3 (default: 16:9)'),
				first_frame_image_path: z
					.string()
					.optional()
					.describe('Optional local image path to use as the opening frame for image-to-video'),
				first_frame_image_url: z
					.string()
					.optional()
					.describe('Optional HTTPS image URL or data URI for image-to-video'),
				wait_for_completion: z
					.boolean()
					.optional()
					.describe('Optionally poll until complete (default: false)'),
				poll_interval_seconds: z.number().int().min(2).max(60).optional(),
				timeout_seconds: z.number().int().min(10).max(900).optional(),
			},
		},
		async (args) => {
			try {
				let firstFrame = args.first_frame_image_url;
				if (args.first_frame_image_path && args.first_frame_image_path.trim() !== '') {
					const local = await readLocalMediaAsBase64(args.first_frame_image_path, 'image');
					firstFrame = `data:${local.mimeType};base64,${local.base64}`;
				}

				const res = await client.submitVideoTask({
					model: args.model,
					prompt: args.prompt,
					resolution: args.resolution,
					duration: args.duration,
					ratio: args.ratio,
					firstFrameImageUrl: firstFrame,
					waitForCompletion: args.wait_for_completion ?? false,
					pollIntervalSeconds: args.poll_interval_seconds,
					timeoutSeconds: args.timeout_seconds,
				});
				return asJsonText({
					...res,
					next_step: res.videoUrl
						? 'Video is ready. Download from videoUrl or pass output_path to getapi_get_video_status.'
						: `Call getapi_get_video_status with engine="${res.engine}" and task_id="${res.taskId}" to check progress and download the finished MP4.`,
				});
			} catch (error) {
				return asError(error);
			}
		},
	);

	server.registerTool(
		'getapi_text_to_speech',
		{
			title: 'Synthesize Speech (TTS)',
			description:
				'Convert text to natural speech using any live GetAPI audio TTS model (MiniMax Speech 2.8, Qwen Audio TTS). Returns an audio URL or saves directly to a local MP3/WAV file. Requires GETAPI_API_KEY.',
			annotations: BILLABLE_ANNOTATIONS,
			inputSchema: {
				text: z.string().min(1).describe('Text to convert into spoken audio'),
				model: z
					.string()
					.default('minimax/speech-2.8-hd')
					.describe('Any live TTS model ID or name (e.g. minimax/speech-2.8-hd, qwen/qwen-audio-3.1-tts-flash)'),
				voice: z
					.string()
					.optional()
					.describe('Optional voice ID (defaults to male-qn-qingse for MiniMax or Cherry for Qwen)'),
				format: z.enum(['mp3', 'wav']).optional().describe('Output audio format (default: mp3)'),
				speed: z.number().min(0.5).max(2).optional().describe('Optional playback speed multiplier'),
				output_path: z
					.string()
					.optional()
					.describe('Optional local file path to save the generated audio (.mp3 or .wav)'),
			},
		},
		async (args) => {
			try {
				const res = await client.textToSpeech({
					model: args.model,
					text: args.text,
					voice: args.voice,
					format: args.format,
					speed: args.speed,
				});

				let savedPath: string | undefined;
				let sizeBytes: number | undefined;
				if (args.output_path && args.output_path.trim() !== '') {
					if (res.bytes) {
						const saved = await writeLocalMediaFile(args.output_path, res.bytes);
						savedPath = saved.resolvedPath;
						sizeBytes = saved.sizeBytes;
					} else if (res.audioUrl) {
						const downloaded = await client.downloadMediaUrl(res.audioUrl, 50 * 1024 * 1024);
						const saved = await writeLocalMediaFile(args.output_path, downloaded.bytes);
						savedPath = saved.resolvedPath;
						sizeBytes = saved.sizeBytes;
					}
				} else if (res.bytes) {
					sizeBytes = res.bytes.byteLength;
				}

				return asJsonText({
					model: res.model,
					protocol: res.protocol,
					format: res.format,
					generationId: res.generationId,
					audioUrl: res.audioUrl ?? '',
					savedPath,
					sizeBytes,
					...(res.bytes && !savedPath
						? { note: 'Pass output_path to save the returned audio bytes to a local file.' }
						: {}),
				});
			} catch (error) {
				return asError(error);
			}
		},
	);

	server.registerTool(
		'getapi_transcribe_audio',
		{
			title: 'Transcribe Audio to Text (ASR)',
			description:
				'Transcribe a local audio file (.mp3, .wav, .m4a, .ogg, .flac, .webm) to text using any live GetAPI ASR model (e.g. qwen/qwen-audio-3.1-asr-flash). Requires GETAPI_API_KEY.',
			annotations: TRANSCRIBE_ANNOTATIONS,
			inputSchema: {
				audio_path: z.string().min(1).describe('Local path to the audio file (max 25 MB)'),
				model: z
					.string()
					.default('qwen/qwen-audio-3.1-asr-flash')
					.describe('Any live ASR model ID or name'),
				language: z.string().optional().describe('Optional ISO language code (e.g. zh, en, ja)'),
				prompt: z.string().optional().describe('Optional vocabulary or context hint'),
			},
		},
		async (args) => {
			try {
				const local = await readLocalMediaAsBase64(args.audio_path, 'audio');
				const res = await client.transcribeAudio({
					model: args.model,
					audioBytes: local.bytes,
					mimeType: local.mimeType,
					fileName: local.fileName,
					language: args.language,
					prompt: args.prompt,
				});
				return asJsonText({
					model: res.model,
					text: res.text,
					generationId: res.generationId,
					sourcePath: local.resolvedPath,
				});
			} catch (error) {
				return asError(error);
			}
		},
	);

	server.registerTool(
		'getapi_get_video_status',
		{
			title: 'Check Video Status & Download MP4',
			description:
				'Check status and retrieve the final video URL of an async GetAPI video task. Optionally downloads the finished MP4 to output_path. Requires GETAPI_API_KEY.',
			annotations: READ_ONLY_ANNOTATIONS,
			inputSchema: {
				engine: z
					.enum(['seedance', 'dashscope', 'minimax'])
					.describe('Video engine returned by getapi_generate_video'),
				task_id: z.string().min(1).describe('Task ID returned by getapi_generate_video'),
				output_path: z
					.string()
					.optional()
					.describe('Optional local file path to download the finished MP4 when ready'),
			},
		},
		async (args) => {
			try {
				const res = await client.getVideoStatus(args.engine, args.task_id);
				let savedPath: string | undefined;
				let sizeBytes: number | undefined;
				if (
					args.output_path &&
					args.output_path.trim() !== '' &&
					isTerminalSuccess(res.status) &&
					res.videoUrl
				) {
					const downloaded = await client.downloadMediaUrl(res.videoUrl, 250 * 1024 * 1024);
					const saved = await writeLocalMediaFile(args.output_path, downloaded.bytes);
					savedPath = saved.resolvedPath;
					sizeBytes = saved.sizeBytes;
				}
				return asJsonText({
					...res,
					savedPath,
					sizeBytes,
				});
			} catch (error) {
				return asError(error);
			}
		},
	);

	server.registerTool(
		'getapi_get_generation_receipt',
		{
			title: 'Audit USD Generation Receipt',
			description:
				'Audit exact settled USD cost, token counts, and prompt cache hits for a GetAPI generationId via /v1/generation. Requires GETAPI_API_KEY.',
			annotations: READ_ONLY_ANNOTATIONS,
			inputSchema: {
				generation_id: z
					.string()
					.min(1)
					.describe('Unique generation ID from x-getapi-generation-id response header'),
			},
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

	server.registerResource(
		'catalog-summary',
		'getapi://catalog/summary',
		{
			title: 'GetAPI Live Catalog Summary',
			description: 'Summary of currently published models grouped by modality from live GetAPI catalog.',
			mimeType: 'application/json',
		},
		async (uri) => {
			const catalog = await client.getCatalog();
			const published = catalog.models.filter((m) => !m.status || m.status === 'published');
			const byKind: Record<string, string[]> = {};
			for (const m of published) {
				const kind = (m.kind ?? 'other').toLowerCase();
				if (!byKind[kind]) byKind[kind] = [];
				byKind[kind].push(m.canonical_id ?? m.id);
			}
			const counts: Record<string, number> = {};
			const samples: Record<string, string[]> = {};
			for (const [k, list] of Object.entries(byKind)) {
				counts[k] = list.length;
				samples[k] = list.slice(0, 8);
			}
			return {
				contents: [
					{
						uri: uri.href,
						mimeType: 'application/json',
						text: JSON.stringify(
							{
								total_published: published.length,
								counts_by_modality: counts,
								sample_models: samples,
								models_url: 'https://getapi.pro/models',
								pricing_url: 'https://getapi.pro/pricing',
							},
							null,
							2,
						),
					},
				],
			};
		},
	);

	server.registerResource(
		'setup-guide',
		'getapi://guides/setup',
		{
			title: 'GetAPI MCP Setup Guide',
			description: 'Environment variables, zero-key vs keyed tools, and CLI doctor/config commands.',
			mimeType: 'text/markdown',
		},
		async (uri) => {
			const text = [
				'# GetAPI MCP Server Setup Guide',
				'',
				'- Zero-key tools (work immediately): `getapi_list_models`, `getapi_compare_pricing`.',
				'- Keyed tools (require `GETAPI_API_KEY` from https://getapi.pro/keys): chat, image generation/editing, async video, TTS, ASR, and `/v1/generation` receipt auditing.',
				'- Optional environment variables:',
				'  - `GETAPI_BASE_URL` (default: `https://api.getapi.pro`)',
				'  - `GETAPI_CATALOG_URL` (default: `https://getapi.pro/api/public/catalog`)',
				'  - `GETAPI_ALLOWED_WORKDIR` (optional local directory sandbox for file reads/writes)',
				'- CLI helpers:',
				'  - `npx getapi-mcp-server doctor` — check connectivity, latency, and API key auth',
				'  - `npx getapi-mcp-server config <client>` — print exact config for cursor, vscode, claude-code, codex, gemini-cli, windsurf, cline, claude-desktop, cherry-studio, opencode',
			].join('\n');
			return {
				contents: [{ uri: uri.href, mimeType: 'text/markdown', text }],
			};
		},
	);

	return server;
}
