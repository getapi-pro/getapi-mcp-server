import { isBlockedMediaHost } from './fs-utils.js';
import {
	DEFAULT_BASE_URL,
	DEFAULT_CATALOG_URL,
	extractAnthropicText,
	extractChatCompletionText,
	extractGeminiInlineImage,
	extractMiniMaxAudio,
	extractOpenAiImageResult,
	extractQwenImageUrl,
	extractResponsesText,
	extractTaskId,
	extractTaskStatus,
	extractTranscriptionText,
	extractVideoUrl,
	findCatalogModel,
	inferVideoEngine,
	isRecord,
	isTerminalFailure,
	isTerminalSuccess,
	normalizeBaseUrl,
	redactSecrets,
	resolveChatProtocol,
	resolveImageProtocol,
	resolveNanoBananaWireModel,
	resolveSpeechProtocol,
	suggestSimilarModels,
	type AudioProtocol,
	type CatalogModel,
	type CatalogPayload,
	type ChatProtocol,
	type ImageProtocol,
	type VideoEngine,
} from './helpers.js';

export interface GetApiClientConfig {
	apiKey?: string;
	baseUrl?: string;
	catalogUrl?: string;
	cacheTtlMs?: number;
}

export interface ChatMessageInput {
	role: 'user' | 'assistant';
	content: string;
}

export interface ReferenceImageInput {
	base64: string;
	mimeType: string;
	fileName?: string;
}

export class GetApiClient {
	private readonly apiKey: string;
	private readonly baseUrl: string;
	private readonly catalogUrl: string;
	private readonly cacheTtlMs: number;
	private catalogCache: { fetchedAt: number; expiresAt: number; payload: CatalogPayload } | null =
		null;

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

	getBaseUrl(): string {
		return this.baseUrl;
	}

	getCatalogUrl(): string {
		return this.catalogUrl;
	}

	hasApiKey(): boolean {
		return this.apiKey.length > 0;
	}

	private requireApiKey(): string {
		if (!this.apiKey) {
			throw new Error(
				'GETAPI_API_KEY is required for this tool. Create a key at https://getapi.pro/keys, add it to your MCP config, and run "npx getapi-mcp-server doctor" to verify. Catalog and pricing tools already work without a key.',
			);
		}
		return this.apiKey;
	}

	private formatHttpError(status: number, pathname: string, snippet: string, modelHint?: string, kindHint?: string): string {
		const parts = [`GetAPI HTTP ${status} on ${pathname}: ${snippet}`];
		if (status === 401 || status === 403) {
			parts.push('Hint: Check GETAPI_API_KEY at https://getapi.pro/keys and run "npx getapi-mcp-server doctor".');
		} else if (status === 402) {
			parts.push('Hint: Insufficient USD balance. Check or top up at https://getapi.pro/billing.');
		} else if (
			modelHint &&
			(status === 404 || /model[_\s-]*(not[_\s-]*found|unavailable|unknown)/i.test(snippet)) &&
			this.catalogCache
		) {
			const suggestions = suggestSimilarModels(this.catalogCache.payload.models, modelHint, kindHint, 3);
			if (suggestions.length > 0) {
				parts.push(`Did you mean: ${suggestions.join(', ')}?`);
			}
		}
		return parts.join(' ');
	}

	private async requestJson(
		url: string,
		init: RequestInit,
		timeoutMs: number,
		context?: { modelHint?: string; kindHint?: string },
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
				throw new Error(
					this.formatHttpError(res.status, new URL(url).pathname, snippet, context?.modelHint, context?.kindHint),
				);
			}
			return { body: parsed, headers: res.headers };
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			throw new Error(redactSecrets(msg, this.apiKey));
		} finally {
			clearTimeout(timer);
		}
	}

	private async requestBinary(
		url: string,
		init: RequestInit,
		timeoutMs: number,
		maxBytes: number,
		context?: { modelHint?: string; kindHint?: string },
	): Promise<{ bytes: Buffer; contentType: string; headers: Headers }> {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const res = await fetch(url, { ...init, signal: controller.signal });
			if (!res.ok) {
				const errText = await res.text().catch(() => '');
				const snippet = redactSecrets(errText.slice(0, 400), this.apiKey);
				throw new Error(
					this.formatHttpError(res.status, new URL(url).pathname, snippet, context?.modelHint, context?.kindHint),
				);
			}
			const contentLength = Number(res.headers.get('content-length') ?? '0');
			if (Number.isFinite(contentLength) && contentLength > maxBytes) {
				throw new Error(`Response body exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB)`);
			}
			const arrayBuf = await res.arrayBuffer();
			if (arrayBuf.byteLength > maxBytes) {
				throw new Error(`Response body exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB)`);
			}
			return {
				bytes: Buffer.from(arrayBuf),
				contentType: res.headers.get('content-type') ?? 'application/octet-stream',
				headers: res.headers,
			};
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
		const now = Date.now();
		this.catalogCache = { fetchedAt: now, expiresAt: now + this.cacheTtlMs, payload };
		return payload;
	}

	async resolveCatalogEntry(modelQuery: string): Promise<CatalogModel | undefined> {
		try {
			const cat = await this.getCatalog(false);
			const hit = findCatalogModel(cat.models, modelQuery);
			if (hit) return hit;
			// Refresh once if cache is older than 30s so newly launched models resolve right away.
			if (this.catalogCache && Date.now() - this.catalogCache.fetchedAt > 30_000) {
				const fresh = await this.getCatalog(true);
				return findCatalogModel(fresh.models, modelQuery);
			}
			return undefined;
		} catch {
			return undefined;
		}
	}

	async downloadMediaUrl(
		rawUrl: string,
		maxBytes = 250 * 1024 * 1024,
	): Promise<{ bytes: Buffer; contentType: string }> {
		let parsed: URL;
		try {
			parsed = new URL(rawUrl.trim());
		} catch {
			throw new Error(`Invalid media URL: ${rawUrl}`);
		}
		if (parsed.protocol !== 'https:') {
			throw new Error('Media download URL must use https://');
		}
		if (parsed.username !== '' || parsed.password !== '') {
			throw new Error('Media download URL must not contain embedded credentials');
		}
		if (isBlockedMediaHost(parsed.hostname)) {
			throw new Error(`Refusing to download media from private or local host "${parsed.hostname}"`);
		}
		const { bytes, contentType } = await this.requestBinary(
			parsed.toString(),
			{ method: 'GET' },
			300_000,
			maxBytes,
		);
		return { bytes, contentType };
	}

	async chatCompletion(params: {
		model: string;
		prompt?: string;
		messages?: ChatMessageInput[];
		systemPrompt?: string;
		protocol?: ChatProtocol;
		enablePromptCache?: boolean;
		maxTokens?: number;
		temperature?: number;
	}): Promise<{
		content: string;
		model: string;
		usage: unknown;
		generationId: string;
		protocol: ChatProtocol;
	}> {
		const apiKey = this.requireApiKey();
		const turns: ChatMessageInput[] = [];
		if (params.messages && params.messages.length > 0) {
			turns.push(...params.messages);
		} else if (params.prompt && params.prompt.trim() !== '') {
			turns.push({ role: 'user', content: params.prompt });
		} else {
			throw new Error('Provide either prompt or a non-empty messages array');
		}

		const catalogEntry = await this.resolveCatalogEntry(params.model);
		const targetModel = catalogEntry?.canonical_id ?? params.model;
		const protocol = resolveChatProtocol(targetModel, catalogEntry, params.protocol);
		const maxTokens = params.maxTokens ?? 1024;
		const errCtx = { modelHint: params.model, kindHint: 'text' };

		if (protocol === 'anthropic') {
			const payload: Record<string, unknown> = {
				model: targetModel,
				max_tokens: maxTokens,
				messages: turns.map((m) => ({ role: m.role, content: m.content })),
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
				errCtx,
			);
			const obj = isRecord(body) ? body : {};
			return {
				content: extractAnthropicText(body),
				model: String(obj.model ?? targetModel),
				usage: obj.usage ?? null,
				generationId: headers.get('x-getapi-generation-id') ?? '',
				protocol: 'anthropic',
			};
		}

		if (protocol === 'responses') {
			const payload: Record<string, unknown> = {
				model: targetModel,
				input:
					turns.length === 1 && turns[0].role === 'user'
						? turns[0].content
						: turns.map((m) => ({ role: m.role, content: m.content })),
				max_output_tokens: maxTokens,
			};
			if (params.systemPrompt && params.systemPrompt.trim() !== '') {
				payload.instructions = params.systemPrompt;
			}
			const { body, headers } = await this.requestJson(
				`${this.baseUrl}/v1/responses`,
				{
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${apiKey}`,
					},
					body: JSON.stringify(payload),
				},
				300_000,
				errCtx,
			);
			const obj = isRecord(body) ? body : {};
			return {
				content: extractResponsesText(body),
				model: String(obj.model ?? targetModel),
				usage: obj.usage ?? null,
				generationId: headers.get('x-getapi-generation-id') ?? '',
				protocol: 'responses',
			};
		}

		const messages: Array<{ role: string; content: string }> = [];
		if (params.systemPrompt && params.systemPrompt.trim() !== '') {
			messages.push({ role: 'system', content: params.systemPrompt });
		}
		for (const turn of turns) {
			messages.push({ role: turn.role, content: turn.content });
		}

		const { body, headers } = await this.requestJson(
			`${this.baseUrl}/v1/chat/completions`,
			{
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Authorization: `Bearer ${apiKey}`,
				},
				body: JSON.stringify({
					model: targetModel,
					messages,
					max_tokens: maxTokens,
					temperature: params.temperature ?? 0.7,
				}),
			},
			300_000,
			errCtx,
		);
		const obj = isRecord(body) ? body : {};
		return {
			content: extractChatCompletionText(body),
			model: String(obj.model ?? targetModel),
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
		qwenSize?: string;
		openaiSize?: string;
		referenceImages?: ReferenceImageInput[];
		referenceImageUrls?: string[];
	}): Promise<{
		model: string;
		protocol: ImageProtocol;
		generationId: string;
		inlineImage?: { data: string; mimeType: string };
		imageUrl?: string;
	}> {
		const apiKey = this.requireApiKey();
		const catalogEntry = await this.resolveCatalogEntry(params.model);
		const targetModel = catalogEntry?.canonical_id ?? params.model;
		const protocol = resolveImageProtocol(targetModel, catalogEntry);
		const refs = params.referenceImages ?? [];
		const refUrls = (params.referenceImageUrls ?? []).map((u) => u.trim()).filter(Boolean);
		const errCtx = { modelHint: params.model, kindHint: 'image' };

		if (protocol === 'dashscope-image') {
			const content: Array<Record<string, unknown>> = [];
			for (const url of refUrls) {
				content.push({ image: url });
			}
			for (const ref of refs) {
				content.push({ image: `data:${ref.mimeType};base64,${ref.base64}` });
			}
			content.push({ text: params.prompt });

			const { body, headers } = await this.requestJson(
				`${this.baseUrl}/api/v1/services/aigc/multimodal-generation/generation`,
				{
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${apiKey}`,
					},
					body: JSON.stringify({
						model: targetModel,
						input: { messages: [{ role: 'user', content }] },
						parameters: { size: params.qwenSize ?? '1024*1024', n: 1 },
					}),
				},
				300_000,
				errCtx,
			);
			return {
				model: targetModel,
				protocol,
				generationId: headers.get('x-getapi-generation-id') ?? '',
				imageUrl: extractQwenImageUrl(body),
			};
		}

		if (protocol === 'minimax-image') {
			const hasRefs = refs.length > 0 || refUrls.length > 0;
			const endpoint = hasRefs ? '/v1/images/edits' : '/v1/images/generations';
			const payload: Record<string, unknown> = {
				model: targetModel,
				prompt: params.prompt,
				area: params.imageSize ?? '1K',
				aspect_ratio: params.aspectRatio ?? '1:1',
				n: 1,
				response_format: 'url',
			};
			if (hasRefs) {
				const images = [
					...refUrls.map((url) => ({ image_url: url })),
					...refs.map((ref) => ({ image_url: `data:${ref.mimeType};base64,${ref.base64}` })),
				];
				payload.images = images;
			}
			const { body, headers } = await this.requestJson(
				`${this.baseUrl}${endpoint}`,
				{
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${apiKey}`,
					},
					body: JSON.stringify(payload),
				},
				300_000,
				errCtx,
			);
			const extracted = extractOpenAiImageResult(body);
			return {
				model: targetModel,
				protocol,
				generationId: headers.get('x-getapi-generation-id') ?? '',
				...extracted,
			};
		}

		if (protocol === 'openai-image') {
			if (refs.length > 0) {
				const form = new FormData();
				form.append('model', targetModel);
				form.append('prompt', params.prompt);
				if (params.openaiSize) {
					form.append('size', params.openaiSize);
				}
				for (let i = 0; i < refs.length; i++) {
					const ref = refs[i];
					const bytes = Buffer.from(ref.base64, 'base64');
					const blob = new Blob([new Uint8Array(bytes)], { type: ref.mimeType });
					form.append(refs.length === 1 ? 'image' : 'image[]', blob, ref.fileName ?? `ref-${i + 1}.png`);
				}
				const { body, headers } = await this.requestJson(
					`${this.baseUrl}/v1/images/edits`,
					{
						method: 'POST',
						headers: { Authorization: `Bearer ${apiKey}` },
						body: form,
					},
					300_000,
					errCtx,
				);
				const extracted = extractOpenAiImageResult(body);
				return {
					model: targetModel,
					protocol,
					generationId: headers.get('x-getapi-generation-id') ?? '',
					...extracted,
				};
			}

			const payload: Record<string, unknown> = {
				model: targetModel,
				prompt: params.prompt,
				n: 1,
			};
			if (params.openaiSize) {
				payload.size = params.openaiSize;
			}
			const { body, headers } = await this.requestJson(
				`${this.baseUrl}/v1/images/generations`,
				{
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${apiKey}`,
					},
					body: JSON.stringify(payload),
				},
				300_000,
				errCtx,
			);
			const extracted = extractOpenAiImageResult(body);
			return {
				model: targetModel,
				protocol,
				generationId: headers.get('x-getapi-generation-id') ?? '',
				...extracted,
			};
		}

		// Gemini / Nano Banana native generateContent
		const wireModel = resolveNanoBananaWireModel(targetModel, catalogEntry);
		const parts: Array<Record<string, unknown>> = [{ text: params.prompt }];
		for (const ref of refs) {
			parts.push({ inlineData: { mimeType: ref.mimeType, data: ref.base64 } });
		}
		const { body, headers } = await this.requestJson(
			`${this.baseUrl}/v1beta/models/${encodeURIComponent(wireModel)}:generateContent`,
			{
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Authorization: `Bearer ${apiKey}`,
				},
				body: JSON.stringify({
					contents: [{ parts }],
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
			errCtx,
		);
		const image = extractGeminiInlineImage(body);
		if (!image) {
			throw new Error('GetAPI Nano Banana response did not contain inline image data');
		}
		return {
			model: targetModel,
			protocol,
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
		const catalogEntry = await this.resolveCatalogEntry(params.model);
		const targetModel = catalogEntry?.canonical_id ?? params.model;
		const engine = inferVideoEngine(targetModel, catalogEntry);
		const isH3Max = /-h3-max$/i.test(targetModel);
		const duration = params.duration ?? (isH3Max ? 5 : 5);
		const firstFrame = (params.firstFrameImageUrl ?? '').trim();
		const errCtx = { modelHint: params.model, kindHint: 'video' };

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
				model: targetModel,
				content,
				resolution: params.resolution ?? '1080p',
				duration,
			};
		} else if (engine === 'minimax') {
			endpoint = '/v2/video_generation';
			const content: Array<Record<string, unknown>> = [{ type: 'text', text: params.prompt }];
			if (firstFrame) {
				content.push({ type: 'image_url', image_url: { url: firstFrame }, role: 'first_frame' });
			}
			payload = {
				model: targetModel,
				content,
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
				model: targetModel,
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
			errCtx,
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

		return { engine, model: targetModel, taskId, generationId, status, videoUrl, raw };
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

	async textToSpeech(params: {
		model: string;
		text: string;
		voice?: string;
		format?: 'mp3' | 'wav';
		speed?: number;
	}): Promise<{
		model: string;
		protocol: AudioProtocol;
		generationId: string;
		format: 'mp3' | 'wav';
		audioUrl?: string;
		bytes?: Buffer;
	}> {
		const apiKey = this.requireApiKey();
		const catalogEntry = await this.resolveCatalogEntry(params.model);
		const targetModel = catalogEntry?.canonical_id ?? params.model;
		const protocol = resolveSpeechProtocol(targetModel, catalogEntry);
		const format = params.format ?? 'mp3';
		const errCtx = { modelHint: params.model, kindHint: 'audio' };

		if (protocol === 'minimax-speech') {
			const voiceSetting: Record<string, unknown> = {
				voice_id: params.voice ?? 'male-qn-qingse',
			};
			if (params.speed !== undefined) {
				voiceSetting.speed = params.speed;
			}
			const { body, headers } = await this.requestJson(
				`${this.baseUrl}/v1/t2a_v2`,
				{
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${apiKey}`,
					},
					body: JSON.stringify({
						model: targetModel,
						text: params.text,
						stream: false,
						voice_setting: voiceSetting,
						audio_setting: { format, sample_rate: 32000 },
						output_format: 'url',
					}),
				},
				180_000,
				errCtx,
			);
			const extracted = extractMiniMaxAudio(body);
			if (!extracted.audioUrl && !extracted.bytes) {
				throw new Error('GetAPI MiniMax Speech response did not contain audio URL or data');
			}
			return {
				model: targetModel,
				protocol,
				generationId: headers.get('x-getapi-generation-id') ?? '',
				format,
				...extracted,
			};
		}

		const payload: Record<string, unknown> = {
			model: targetModel,
			input: params.text,
			voice: params.voice ?? 'Cherry',
			response_format: format,
		};
		if (params.speed !== undefined) {
			payload.speed = params.speed;
		}
		const { bytes, headers } = await this.requestBinary(
			`${this.baseUrl}/v1/audio/speech`,
			{
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Authorization: `Bearer ${apiKey}`,
				},
				body: JSON.stringify(payload),
			},
			180_000,
			50 * 1024 * 1024,
			errCtx,
		);
		return {
			model: targetModel,
			protocol,
			generationId: headers.get('x-getapi-generation-id') ?? '',
			format,
			bytes,
		};
	}

	async transcribeAudio(params: {
		model: string;
		audioBytes: Buffer;
		mimeType: string;
		fileName: string;
		language?: string;
		prompt?: string;
	}): Promise<{
		model: string;
		text: string;
		generationId: string;
		raw: unknown;
	}> {
		const apiKey = this.requireApiKey();
		const catalogEntry = await this.resolveCatalogEntry(params.model);
		const targetModel = catalogEntry?.canonical_id ?? params.model;
		const form = new FormData();
		form.append('model', targetModel);
		form.append('file', new Blob([new Uint8Array(params.audioBytes)], { type: params.mimeType }), params.fileName);
		if (params.language && params.language.trim() !== '') {
			form.append('language', params.language.trim());
		}
		if (params.prompt && params.prompt.trim() !== '') {
			form.append('prompt', params.prompt.trim());
		}

		const { body, headers } = await this.requestJson(
			`${this.baseUrl}/v1/audio/transcriptions`,
			{
				method: 'POST',
				headers: { Authorization: `Bearer ${apiKey}` },
				body: form,
			},
			180_000,
			{ modelHint: params.model, kindHint: 'audio' },
		);
		return {
			model: targetModel,
			text: extractTranscriptionText(body),
			generationId: headers.get('x-getapi-generation-id') ?? '',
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

	async checkHealth(): Promise<{
		catalogUrl: string;
		catalogOk: boolean;
		catalogLatencyMs: number;
		publishedModels: number;
		catalogError?: string;
		baseUrl: string;
		hasApiKey: boolean;
		authOk: boolean;
		authLatencyMs: number;
		authModels?: number;
		authError?: string;
	}> {
		const result = {
			catalogUrl: this.catalogUrl,
			catalogOk: false,
			catalogLatencyMs: 0,
			publishedModels: 0,
			baseUrl: this.baseUrl,
			hasApiKey: this.hasApiKey(),
			authOk: false,
			authLatencyMs: 0,
		} as {
			catalogUrl: string;
			catalogOk: boolean;
			catalogLatencyMs: number;
			publishedModels: number;
			catalogError?: string;
			baseUrl: string;
			hasApiKey: boolean;
			authOk: boolean;
			authLatencyMs: number;
			authModels?: number;
			authError?: string;
		};

		const catStart = Date.now();
		try {
			const cat = await this.getCatalog(true);
			result.catalogOk = true;
			result.catalogLatencyMs = Date.now() - catStart;
			result.publishedModels = cat.models.filter((m) => !m.status || m.status === 'published').length;
		} catch (error) {
			result.catalogLatencyMs = Date.now() - catStart;
			result.catalogError = error instanceof Error ? error.message : String(error);
		}

		if (this.hasApiKey()) {
			const authStart = Date.now();
			try {
				const { body } = await this.requestJson(
					`${this.baseUrl}/v1/models`,
					{ method: 'GET', headers: { Authorization: `Bearer ${this.apiKey}` } },
					20_000,
				);
				const list = isRecord(body) && Array.isArray(body.data) ? body.data : [];
				result.authOk = true;
				result.authLatencyMs = Date.now() - authStart;
				result.authModels = list.length;
			} catch (error) {
				result.authLatencyMs = Date.now() - authStart;
				result.authError = error instanceof Error ? error.message : String(error);
			}
		}

		return result;
	}
}
