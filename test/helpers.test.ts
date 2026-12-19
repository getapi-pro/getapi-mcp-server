import { describe, expect, it } from 'vitest';
import {
	buildPricingComparison,
	computeSavingsLabel,
	estimateWorkloadCost,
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
	normalizeBaseUrl,
	redactSecrets,
	resolveChatProtocol,
	resolveImageProtocol,
	resolveNanoBananaWireModel,
	resolveSpeechProtocol,
	suggestSimilarModels,
	type CatalogModel,
} from '../src/helpers.js';

describe('normalizeBaseUrl', () => {
	it('accepts valid https urls and trims trailing slashes', () => {
		expect(normalizeBaseUrl('https://api.getapi.pro///')).toBe('https://api.getapi.pro');
		expect(normalizeBaseUrl('')).toBe('https://api.getapi.pro');
	});

	it('rejects non-https, traversal, credentials, query, and hash', () => {
		expect(() => normalizeBaseUrl('http://api.getapi.pro')).toThrow(/https/);
		expect(() => normalizeBaseUrl('https://api.getapi.pro/../evil')).toThrow(/traversal/);
		expect(() => normalizeBaseUrl('https://api.getapi.pro/%2e%2e/evil')).toThrow(/traversal/);
		expect(() => normalizeBaseUrl('https://user:pass@api.getapi.pro')).toThrow(/credentials/);
		expect(() => normalizeBaseUrl('https://api.getapi.pro?foo=1')).toThrow(/query/);
		expect(() => normalizeBaseUrl('https://api.getapi.pro#frag')).toThrow(/query/);
	});
});

describe('catalog-driven model routing and fuzzy matching', () => {
	const catalog: CatalogModel[] = [
		{ id: 'claude-sonnet-4-6', canonical_id: 'anthropic/claude-sonnet-4-6', name: 'Claude Sonnet 4.6', kind: 'text', protocols: ['anthropic'], status: 'published' },
		{ id: 'gpt-6.3-astra', canonical_id: 'openai/gpt-6.3-astra', name: 'GPT-6.3 Astra', kind: 'text', protocols: ['openai-response', 'openai'], status: 'published' },
		{ id: 'codex-only', canonical_id: 'openai/codex-only', name: 'Codex Only', kind: 'text', protocols: ['openai-response'], status: 'published' },
		{ id: 'gemini-3-pro-image', canonical_id: 'google/nano-banana-pro', name: 'Nano Banana Pro', kind: 'image', protocols: ['gemini'], status: 'published' },
		{ id: 'gpt-image-2.6-sunburst', canonical_id: 'openai/gpt-image-2.6-sunburst', name: 'GPT Image 2.6 Sunburst', kind: 'image', protocols: ['image-generation'], status: 'published' },
		{ id: 'MiniMax/MiniMax-H3-Image', canonical_id: 'minimax/minimax-h3-image', name: 'MiniMax H3 Image', kind: 'image', protocols: ['minimax-image'], status: 'published' },
		{ id: 'qwen-image-3.0-pro', canonical_id: 'qwen/qwen-image-3.0-pro', name: 'Qwen Image 3.0 Pro', kind: 'image', protocols: ['dashscope'], status: 'published' },
		{ id: 'seedance-2.5', canonical_id: 'bytedance/seedance-2.5', name: 'Seedance 2.5', kind: 'video', protocols: ['seedance'], status: 'published' },
		{ id: 'MiniMax/MiniMax-H3', canonical_id: 'minimax/minimax-h3', name: 'MiniMax H3', kind: 'video', protocols: ['dashscope', 'minimax-video'], status: 'published' },
		{ id: 'speech-2.8-hd', canonical_id: 'minimax/speech-2.8-hd', name: 'Speech 2.8 HD', kind: 'audio', protocols: ['minimax-speech'], status: 'published' },
		{ id: 'qwen-audio-3.1-tts-flash', canonical_id: 'qwen/qwen-audio-3.1-tts-flash', name: 'Qwen Audio TTS', kind: 'audio', protocols: ['dashscope'], status: 'published' },
	];

	it('resolves exact, space/hyphen/dot normalized, bare-slug, and shortest partial queries', () => {
		const withVariants: CatalogModel[] = [
			{ id: 'kling-v4-omni', canonical_id: 'kuaishou/kling-4.0-omni', name: 'Kling 4.0 Omni', kind: 'video', protocols: ['dashscope'], status: 'published' },
			{ id: 'kling-v4', canonical_id: 'kuaishou/kling-4.0', name: 'Kling 4.0', kind: 'video', protocols: ['dashscope'], status: 'published' },
			...catalog,
		];
		expect(findCatalogModel(withVariants, 'kling 4.0')?.canonical_id).toBe('kuaishou/kling-4.0');
		expect(findCatalogModel(withVariants, 'kling 4.0 omni')?.canonical_id).toBe('kuaishou/kling-4.0-omni');
		expect(findCatalogModel(withVariants, 'anthropic/claude-sonnet-4-6')?.id).toBe('claude-sonnet-4-6');
		expect(findCatalogModel(withVariants, 'sonnet 4.6')?.canonical_id).toBe('anthropic/claude-sonnet-4-6');
		expect(findCatalogModel(withVariants, 'nano banana pro')?.id).toBe('gemini-3-pro-image');
		expect(suggestSimilarModels(withVariants, 'seedance-99', 'video', 3)).toContain('bytedance/seedance-2.5');
	});

	it('routes chat, image, video, and audio dynamically from live catalog metadata', () => {
		expect(resolveChatProtocol('anthropic/claude-sonnet-4-6', catalog[0])).toBe('anthropic');
		expect(resolveChatProtocol('openai/gpt-6.3-astra', catalog[1])).toBe('openai');
		expect(resolveChatProtocol('openai/codex-only', catalog[2])).toBe('responses');
		expect(resolveChatProtocol('openai/gpt-6.3-astra', catalog[1], 'responses')).toBe('responses');

		expect(resolveImageProtocol('google/nano-banana-pro', catalog[3])).toBe('gemini');
		expect(resolveNanoBananaWireModel('google/nano-banana-pro', catalog[3])).toBe('gemini-3-pro-image');
		expect(resolveImageProtocol('openai/gpt-image-2.6-sunburst', catalog[4])).toBe('openai-image');
		expect(resolveImageProtocol('minimax/minimax-h3-image', catalog[5])).toBe('minimax-image');
		expect(resolveImageProtocol('qwen/qwen-image-3.0-pro', catalog[6])).toBe('dashscope-image');

		expect(inferVideoEngine('bytedance/seedance-2.5', catalog[7])).toBe('seedance');
		expect(inferVideoEngine('minimax/minimax-h3', catalog[8])).toBe('minimax');
		expect(inferVideoEngine('kuaishou/kling-4.0')).toBe('dashscope');

		expect(resolveSpeechProtocol('minimax/speech-2.8-hd', catalog[9])).toBe('minimax-speech');
		expect(resolveSpeechProtocol('qwen/qwen-audio-3.1-tts-flash', catalog[10])).toBe('openai-speech');
	});

	it('redacts sk- tokens and configured API key', () => {
		const raw = 'Error calling with sk-getapi-abcdefghijklmnop123456 and secret=my-custom-secret-99';
		const out = redactSecrets(raw, 'my-custom-secret-99');
		expect(out).not.toContain('abcdefghijklmnop');
		expect(out).not.toContain('my-custom-secret-99');
		expect(out).toContain('***REDACTED***');
	});
});

describe('pricing comparison and workload estimation', () => {
	it('reports honest savings or official parity', () => {
		expect(computeSavingsLabel(0.75, 3.0)).toBe('Save 75%');
		expect(computeSavingsLabel(9.095, 9.095)).toBe('Official parity');
		expect(computeSavingsLabel(1.0, null)).toBe('See tier details');
	});

	it('compares same-tier video prices without cross-tier inflation', () => {
		const res = buildPricingComparison(
			{
				id: 'seedance-2.5',
				canonical_id: 'bytedance/seedance-2.5',
				name: 'Seedance 2.5',
				provider: 'seedance',
				kind: 'video',
				pricing: {
					unit: 'tokens',
					display_tiers: [
						{
							unit: 'token',
							per: 1000000,
							rates: { unit_price: '9.095' },
							conditions: [
								{ field: 'resolution', value: '480p' },
								{ field: 'reference_type', value: 'none' },
							],
						},
					],
				},
			},
			{
				'seedance-2.5': {
					model_id: 'seedance-2.5',
					display_name: 'Seedance 2.5',
					official_pricing_usd: {
						display_tiers: [
							{
								unit: 'token',
								per: 1000000,
								rates: { unit_price: '9.095' },
								conditions: [
									{ field: 'reference_type', value: 'none' },
									{ field: 'resolution', value: '480p' },
								],
							},
						],
					},
				},
			},
		);
		expect(res.savingsLabel).toBe('Official parity');
		expect(res.tiers).toHaveLength(1);
	});

	it('estimates token and cached workload USD costs honestly', () => {
		const est = estimateWorkloadCost(
			{
				id: 'claude-sonnet-4-6',
				pricing: { input: '0.75', output: '3.75', cache_read: '0.075' },
			},
			{
				official_pricing_usd: { input: '3.0', output: '15.0', cache_read: '0.30' },
			},
			{ cached_input_tokens: 2_000_000, output_tokens: 200_000 },
		);
		expect(est.getapi_estimated_usd).toBe('$0.9');
		expect(est.official_estimated_usd).toBe('$3.6');
		expect(est.estimated_savings_usd).toBe('$2.7');
		expect(est.breakdown).toHaveLength(2);
	});

	it('estimates per-image unit workload costs without double-counting unrelated units', () => {
		const est = estimateWorkloadCost(
			{ id: 'gemini-nano-banana-3', kind: 'image', pricing: { unit: 'image', unit_price: '0.025', per: 1 } },
			{ global_unit_usd: '0.034' },
			{ images: 10, seconds: 5, characters: 1000 },
		);
		expect(est.getapi_estimated_usd).toBe('$0.25');
		expect(est.official_estimated_usd).toBe('$0.34');
		expect(est.estimated_savings_usd).toBe('$0.09');
		expect(est.breakdown).toHaveLength(1);
		expect(est.breakdown[0].component).toBe('images');
	});
});

describe('response extractors', () => {
	it('extracts chat, responses, anthropic, images, audio, transcription, and video payloads', () => {
		expect(extractChatCompletionText({ choices: [{ message: { content: 'hi' } }] })).toBe('hi');
		expect(extractResponsesText({ output_text: 'from-responses' })).toBe('from-responses');
		expect(
			extractResponsesText({
				output: [{ content: [{ type: 'output_text', text: 'chunk1' }, { type: 'output_text', text: 'chunk2' }] }],
			}),
		).toBe('chunk1chunk2');
		expect(extractAnthropicText({ content: [{ type: 'text', text: 'hello' }] })).toBe('hello');
		expect(
			extractGeminiInlineImage({
				candidates: [{ content: { parts: [{ inlineData: { data: 'abc', mimeType: 'image/jpeg' } }] } }],
			}),
		).toEqual({ data: 'abc', mimeType: 'image/jpeg' });
		expect(extractOpenAiImageResult({ data: [{ url: 'https://example.com/img.png' }] })).toEqual({
			imageUrl: 'https://example.com/img.png',
		});
		expect(extractOpenAiImageResult({ data: [{ b64_json: 'xyz' }] })).toEqual({
			inlineImage: { data: 'xyz', mimeType: 'image/png' },
		});
		expect(
			extractQwenImageUrl({
				output: { choices: [{ message: { content: [{ image: 'https://example.com/a.png' }] } }] },
			}),
		).toBe('https://example.com/a.png');
		expect(extractMiniMaxAudio({ data: { audio: 'https://media.getapi.pro/a.mp3' } })).toEqual({
			audioUrl: 'https://media.getapi.pro/a.mp3',
		});
		expect(extractMiniMaxAudio({ data: { audio: '494433' } }).bytes?.toString('hex')).toBe('494433');
		expect(extractTranscriptionText({ text: 'transcribed line' })).toBe('transcribed line');
		expect(extractTaskId('dashscope', { output: { task_id: 't1' } })).toBe('t1');
		expect(extractTaskStatus('seedance', { status: 'SUCCEEDED' })).toBe('succeeded');
		expect(extractVideoUrl({ content: { video_url: 'https://example.com/v.mp4' } })).toBe(
			'https://example.com/v.mp4',
		);
	});
});
