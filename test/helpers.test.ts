import { describe, expect, it } from 'vitest';
import {
	buildPricingComparison,
	computeSavingsLabel,
	extractAnthropicText,
	extractChatCompletionText,
	extractGeminiInlineImage,
	extractQwenImageUrl,
	extractTaskId,
	extractTaskStatus,
	extractVideoUrl,
	inferVideoEngine,
	normalizeBaseUrl,
	redactSecrets,
	resolveNanoBananaWireModel,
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

describe('model helpers and redaction', () => {
	it('maps Nano Banana wire models and infers video engines', () => {
		expect(resolveNanoBananaWireModel('google/nano-banana-3')).toBe('gemini-nano-banana-3');
		expect(resolveNanoBananaWireModel('google/nano-banana-2')).toBe('gemini-3.1-flash-image');
		expect(inferVideoEngine('bytedance/seedance-2.5')).toBe('seedance');
		expect(inferVideoEngine('minimax/minimax-h3')).toBe('minimax');
		expect(inferVideoEngine('kuaishou/kling-4.0')).toBe('dashscope');
	});

	it('redacts sk- tokens and configured API key', () => {
		const raw = 'Error calling with sk-getapi-abcdefghijklmnop123456 and secret=my-custom-secret-99';
		const out = redactSecrets(raw, 'my-custom-secret-99');
		expect(out).not.toContain('abcdefghijklmnop');
		expect(out).not.toContain('my-custom-secret-99');
		expect(out).toContain('***REDACTED***');
	});
});

describe('pricing comparison', () => {
	it('reports honest savings or official parity', () => {
		expect(computeSavingsLabel(0.75, 3.0)).toBe('Save 75%');
		expect(computeSavingsLabel(9.095, 9.095)).toBe('Official parity');
		expect(computeSavingsLabel(1.0, null)).toBe('See tier details');
	});

	it('compares same-tier image/video prices without cross-tier inflation', () => {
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
});

describe('response extractors', () => {
	it('extracts text, image, and async video payloads', () => {
		expect(extractChatCompletionText({ choices: [{ message: { content: 'hi' } }] })).toBe('hi');
		expect(extractAnthropicText({ content: [{ type: 'text', text: 'hello' }] })).toBe('hello');
		expect(
			extractGeminiInlineImage({
				candidates: [{ content: { parts: [{ inlineData: { data: 'abc', mimeType: 'image/jpeg' } }] } }],
			}),
		).toEqual({ data: 'abc', mimeType: 'image/jpeg' });
		expect(
			extractQwenImageUrl({
				output: { choices: [{ message: { content: [{ image: 'https://example.com/a.png' }] } }] },
			}),
		).toBe('https://example.com/a.png');
		expect(extractTaskId('dashscope', { output: { task_id: 't1' } })).toBe('t1');
		expect(extractTaskStatus('seedance', { status: 'SUCCEEDED' })).toBe('succeeded');
		expect(extractVideoUrl({ content: { video_url: 'https://example.com/v.mp4' } })).toBe(
			'https://example.com/v.mp4',
		);
	});
});
