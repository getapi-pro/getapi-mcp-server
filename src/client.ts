import {
	DEFAULT_BASE_URL,
	DEFAULT_CATALOG_URL,
	extractAnthropicText,
	extractChatCompletionText,
	extractGeminiInlineImage,
	extractQwenImageUrl,
	extractTaskId,
	extractTaskStatus,
	extractVideoUrl,
	inferVideoEngine,
	isRecord,
	isTerminalFailure,
	isTerminalSuccess,
	normalizeBaseUrl,
	redactSecrets,
	resolveNanoBananaWireModel,
	type CatalogModel,
	type CatalogPayload,
	type VideoEngine,
} from './helpers.js';

export interface GetApiClientConfig {
	apiKey?: string;
	baseUrl?: string;
	catalogUrl?: string;
	cacheTtlMs?: number;
}

export class GetApiClient {
	private readonly apiKey: string;
	private readonly baseUrl: string;
	private readonly catalogUrl: string;
	private readonly cacheTtlMs: number;
	private catalogCache: { expiresAt: number; payload: CatalogPayload } | null = null;

	constructor(config: GetApiClientConfig = {}) {
		this.apiKey = (config.apiKey ?? process.env.GETAPI_API_KEY ?? '').trim();
		this.baseUrl = normalizeBaseUrl(
			config.baseUrl ?? process.env.GETAPI_BASE_URL,
			DEFAULT_BASE_URL,
		);
		this.catalogUrl = normalizeBaseUrl(
			config.catalogUrl ?? process.env.GETAPI_CATALOG_URL,
			DEFAULT_CATALOG_URL,
		);
		this.cacheTtlMs = config.cacheTtlMs ?? 5 * 60 * 1000;
	}

	hasApiKey(): boolean {
		return this.apiKey.length > 0;
	}

	private requireApiKey(): string {
		if (!this.apiKey) {
			throw new Error(
				'GETAPI_API_KEY is required for this tool. Create an API key at https://getapi.pro/keys and set GETAPI_API_KEY in your MCP server environment.',
			);
		}
		return this.apiKey;
	}

	private async requestJson(
		url: string,
		init: RequestInit,
		timeoutMs: number,
	): Promise<{ body: unknown; headers: Headers }> {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const res = await fetch(url, { ...init, signal: controller.signal });
			const text = await res.text();
			let parsed: unknown = {};
			if (text.trim() !== '') {
				try {
					parsed = JSON.parse(text);
				} catch {
					parsed = { raw: text.slice(0, 500) };
				}
			}
			if (!res.ok) {
				const snippet = redactSecrets(
					typeof parsed === 'string' ? parsed : JSON.stringify(parsed).slice(0, 400),
					this.apiKey,
				);
				throw new Error(`GetAPI HTTP ${res.status} on ${new URL(url).pathname}: ${snippet}`);
			}
			return { body: parsed, headers: res.headers };
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			throw new Error(redactSecrets(msg, this.apiKey));
		} finally {
			clearTimeout(timer);
		}
	}

	async getCatalog(forceRefresh = false): Promise<CatalogPayload> {
		if (!forceRefresh && this.catalogCache && this.catalogCache.expiresAt > Date.now()) {
			return this.catalogCache.payload;
		}
		const { body } = await this.requestJson(this.catalogUrl, { method: 'GET' }, 30_000);
		const data = isRecord(body) && isRecord(body.data) ? body.data : isRecord(body) ? body : {};
		const models = Array.isArray(data.models) ? (data.models as CatalogModel[]) : [];
		const official_price_refs = isRecord(data.official_price_refs)
			? (data.official_price_refs as CatalogPayload['official_price_refs'])
			: {};
		const payload: CatalogPayload = { models, official_price_refs };
		this.catalogCache = { expiresAt: Date.now() + this.cacheTtlMs, payload };
		return payload;
	}

	async chatCompletion(params: {
		model: string;
		prompt: string;
		systemPrompt?: string;
		protocol?: 'openai' | 'anthropic';
		enablePromptCache?: boolean;
		maxTokens?: number;
		temperature?: number;
	}): Promise<{
		content: string;
		model: string;
		usage: unknown;
		generationId: string;
		protocol: 'openai' | 'anthropic';
	}> {
		const apiKey = this.requireApiKey();
		const protocol =
			params.protocol ?? (params.model.toLowerCase().includes('claude') ? 'anthropic' : 'openai');
		const maxTokens = params.maxTokens ?? 1024;

		if (protocol === 'anthropic') {
			const payload: Record<string, unknown> = {
				model: params.model,
				max_tokens: maxTokens,
				messages: [{ role: 'user', content: params.prompt }],
			};
			if (params.systemPrompt && params.systemPrompt.trim() !== '') {
				payload.system = params.enablePromptCache
					? [
							{
								type: 'text',
								text: params.systemPrompt,
								cache_control: { type: 'ephemeral' },
							},
						]
					: params.systemPrompt;
			}
			const { body, headers } = await this.requestJson(
				`${this.baseUrl}/v1/messages`,
				{
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${apiKey}`,
						'anthropic-version': '2023-06-01',
					},
					body: JSON.stringify(payload),
				},
				300_000,
			);
			const obj = isRecord(body) ? body : {};
			return {
				content: extractAnthropicText(body),
				model: String(obj.model ?? params.model),
				usage: obj.usage ?? null,
				generationId: headers.get('x-getapi-generation-id') ?? '',
				protocol: 'anthropic',
			};
		}

		const messages: Array<{ role: string; content: string }> = [];
		if (params.systemPrompt && params.systemPrompt.trim() !== '') {
			messages.push({ role: 'system', content: params.systemPrompt });
		}
		messages.push({ role: 'user', content: params.prompt });

		const { body, headers } = await this.requestJson(
			`${this.baseUrl}/v1/chat/completions`,
			{
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Authorization: `Bearer ${apiKey}`,
				},
				body: JSON.stringify({
					model: params.model,
					messages,
					max_tokens: maxTokens,
					temperature: params.temperature ?? 0.7,
				}),
			},
			300_000,
		);
		const obj = isRecord(body) ? body : {};
		return {
			content: extractChatCompletionText(body),
			model: String(obj.model ?? params.model),
			usage: obj.usage ?? null,
			generationId: headers.get('x-getapi-generation-id') ?? '',
			protocol: 'openai',
		};
	}

	async generateImage(params: {
		model: string;
		prompt: string;
		imageSize?: '1K' | '2K' | '4K';
		aspectRatio?: '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
		qwenSize?: '1024*1024' | '1328*1328' | '1664*928' | '928*1664';
	}): Promise<{
		model: string;
		generationId: string;
		inlineImage?: { data: string; mimeType: string };
		imageUrl?: string;
	}> {
		const apiKey = this.requireApiKey();
		if (params.model.toLowerCase().includes('qwen')) {
			const { body, headers } = await this.requestJson(
				`${this.baseUrl}/api/v1/services/aigc/multimodal-generation/generation`,
				{
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${apiKey}`,
					},
					body: JSON.stringify({
						model: params.model,
						input: { messages: [{ role: 'user', content: [{ text: params.prompt }] }] },
						parameters: { size: params.qwenSize ?? '1024*1024', n: 1 },
					}),
				},
				300_000,
			);
			return {
				model: params.model,
				generationId: headers.get('x-getapi-generation-id') ?? '',
				imageUrl: extractQwenImageUrl(body),
			};
		}

		const wireModel = resolveNanoBananaWireModel(params.model);
		const { body, headers } = await this.requestJson(
			`${this.baseUrl}/v1beta/models/${encodeURIComponent(wireModel)}:generateContent`,
			{
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Authorization: `Bearer ${apiKey}`,
				},
				body: JSON.stringify({
					contents: [{ parts: [{ text: params.prompt }] }],
					generationConfig: {
						responseModalities: ['TEXT', 'IMAGE'],
						imageConfig: {
							imageSize: params.imageSize ?? '2K',
							aspectRatio: params.aspectRatio ?? '1:1',
						},
					},
				}),
			},
			300_000,
		);
		const image = extractGeminiInlineImage(body);
		if (!image) {
			throw new Error('GetAPI Nano Banana response did not contain inline image data');
		}
		return {
			model: params.model,
			generationId: headers.get('x-getapi-generation-id') ?? '',
			inlineImage: image,
		};
	}

	async submitVideoTask(params: {
		model: string;
		prompt: string;
		resolution?: string;
		duration?: number;
		ratio?: string;
		firstFrameImageUrl?: string;
		waitForCompletion?: boolean;
		pollIntervalSeconds?: number;
		timeoutSeconds?: number;
	}): Promise<{
		engine: VideoEngine;
		model: string;
		taskId: string;
		generationId: string;
		status: string;
		videoUrl: string;
		raw: unknown;
	}> {
		const apiKey = this.requireApiKey();
		const engine = inferVideoEngine(params.model);
		const duration = params.duration ?? 5;
		const firstFrame = (params.firstFrameImageUrl ?? '').trim();

		let endpoint = '';
		let extraHeaders: Record<string, string> = {};
		let payload: Record<string, unknown> = {};

		if (engine === 'seedance') {
			endpoint = '/api/v3/contents/generations/tasks';
			const content: Array<Record<string, unknown>> = [{ type: 'text', text: params.prompt }];
			if (firstFrame) {
				content.push({ type: 'image_url', image_url: { url: firstFrame }, role: 'first_frame' });
			}
			payload = {
				model: params.model,
				content,
				resolution: params.resolution ?? '1080p',
				duration,
			};
		} else if (engine === 'minimax') {
			endpoint = '/v2/video_generation';
			payload = {
				model: params.model,
				content: [{ type: 'text', text: params.prompt }],
				resolution: params.resolution ?? '768P',
				ratio: params.ratio ?? '16:9',
				duration,
			};
		} else {
			const hasImg = firstFrame !== '';
			endpoint = hasImg
				? '/api/v1/services/aigc/image2video/video-synthesis'
				: '/api/v1/services/aigc/video-generation/video-synthesis';
			extraHeaders = { 'X-DashScope-Async': 'enable' };
			payload = {
				model: params.model,
				input: hasImg ? { prompt: params.prompt, img_url: firstFrame } : { prompt: params.prompt },
				parameters: { duration, resolution: params.resolution ?? '1080P' },
			};
		}

		const { body, headers } = await this.requestJson(
			`${this.baseUrl}${endpoint}`,
			{
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Authorization: `Bearer ${apiKey}`,
					...extraHeaders,
				},
				body: JSON.stringify(payload),
			},
			120_000,
		);
		const taskId = extractTaskId(engine, body);
		if (!taskId) {
			throw new Error(`GetAPI ${engine} video submission did not return a task ID`);
		}
		const generationId = headers.get('x-getapi-generation-id') ?? taskId;
		let status = extractTaskStatus(engine, body) || 'queued';
		let videoUrl = extractVideoUrl(body);
		let raw: unknown = body;

		if (params.waitForCompletion) {
			const deadline = Date.now() + Math.max(10, params.timeoutSeconds ?? 300) * 1000;
			const intervalMs = Math.max(2, params.pollIntervalSeconds ?? 5) * 1000;
			while (Date.now() < deadline && !isTerminalSuccess(status) && !isTerminalFailure(status)) {
				await new Promise((r) => setTimeout(r, intervalMs));
				const polled = await this.getVideoStatus(engine, taskId);
				status = polled.status;
				videoUrl = polled.videoUrl;
				raw = polled.raw;
			}
		}

		return { engine, model: params.model, taskId, generationId, status, videoUrl, raw };
	}

	async getVideoStatus(
		engine: VideoEngine,
		taskId: string,
	): Promise<{ engine: VideoEngine; taskId: string; status: string; videoUrl: string; raw: unknown }> {
		const apiKey = this.requireApiKey();
		const path =
			engine === 'seedance'
				? `/api/v3/contents/generations/tasks/${encodeURIComponent(taskId)}`
				: engine === 'dashscope'
					? `/api/v1/tasks/${encodeURIComponent(taskId)}`
					: `/v2/query/video_generation/${encodeURIComponent(taskId)}`;
		const { body } = await this.requestJson(
			`${this.baseUrl}${path}`,
			{
				method: 'GET',
				headers: { Authorization: `Bearer ${apiKey}` },
			},
			60_000,
		);
		return {
			engine,
			taskId,
			status: extractTaskStatus(engine, body),
			videoUrl: extractVideoUrl(body),
			raw: body,
		};
	}

	async getGenerationReceipt(generationId: string): Promise<unknown> {
		const apiKey = this.requireApiKey();
		const { body } = await this.requestJson(
			`${this.baseUrl}/v1/generation?id=${encodeURIComponent(generationId)}`,
			{
				method: 'GET',
				headers: { Authorization: `Bearer ${apiKey}` },
			},
			60_000,
		);
		return body;
	}
}
