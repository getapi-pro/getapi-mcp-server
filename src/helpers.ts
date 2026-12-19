export type VideoEngine = 'seedance' | 'dashscope' | 'minimax';

export const DEFAULT_BASE_URL = 'https://api.getapi.pro';
export const DEFAULT_CATALOG_URL = 'https://getapi.pro/api/public/catalog';

const TERMINAL_SUCCESS_STATUSES = new Set(['succeeded', 'completed', 'success']);
const TERMINAL_FAILURE_STATUSES = new Set(['failed', 'canceled', 'cancelled', 'error', 'expired']);

const NANO_BANANA_WIRE_MODELS: Record<string, string> = {
	'google/nano-banana-3': 'gemini-nano-banana-3',
	'google/nano-banana-2': 'gemini-3.1-flash-image',
};

export interface CatalogPricingTier {
	unit?: string;
	per?: number;
	rates?: Record<string, string | number>;
	conditions?: Array<{ field: string; value: string }>;
}

export interface CatalogPricing {
	unit?: string;
	per?: number;
	input?: string;
	output?: string;
	cache_read?: string;
	cache_write?: string;
	cache_write_5m?: string;
	cache_write_1h?: string;
	unit_price?: string;
	request_price?: string;
	tool_prices?: Record<string, string>;
	variants?: Array<{
		name?: string;
		match?: Record<string, string>;
		price?: string;
	}>;
	display_tiers?: CatalogPricingTier[];
	display_notes?: string[];
}

export interface CatalogModel {
	id: string;
	canonical_id?: string;
	name?: string;
	provider?: string;
	kind?: string;
	description?: string;
	status?: string;
	protocols?: string[];
	context_tokens?: number;
	max_output_tokens?: number;
	pricing?: CatalogPricing;
}

export interface OfficialPriceRef {
	model_id?: string;
	creator_slug?: string;
	display_name?: string;
	global_input_usd?: string;
	global_output_usd?: string;
	global_unit_usd?: string;
	global_unit_label?: string;
	official_pricing_usd?: CatalogPricing;
}

export interface CatalogPayload {
	models: CatalogModel[];
	official_price_refs: Record<string, OfficialPriceRef>;
}

export function normalizeBaseUrl(rawUrl?: string, defaultUrl = DEFAULT_BASE_URL): string {
	const trimmed = (rawUrl ?? '').trim();
	const candidate = trimmed === '' ? defaultUrl : trimmed;

	if (candidate.includes('..') || /%2e%2e/i.test(candidate)) {
		throw new Error('URL must not contain path traversal segments');
	}

	let parsed: URL;
	try {
		parsed = new URL(candidate);
	} catch {
		throw new Error(`Invalid URL: ${candidate}`);
	}

	if (parsed.protocol !== 'https:') {
		throw new Error('URL must use https://');
	}
	if (parsed.username !== '' || parsed.password !== '') {
		throw new Error('URL must not contain embedded credentials');
	}
	if (parsed.search !== '' || parsed.hash !== '') {
		throw new Error('URL must not contain query parameters or fragments');
	}

	const normalizedPath = parsed.pathname.replace(/\/+$/, '');
	return `${parsed.origin}${normalizedPath}`;
}

export function resolveNanoBananaWireModel(model: string): string {
	const trimmed = model.trim();
	if (Object.prototype.hasOwnProperty.call(NANO_BANANA_WIRE_MODELS, trimmed)) {
		return NANO_BANANA_WIRE_MODELS[trimmed];
	}
	return trimmed.replace(/^google\//, '');
}

export function inferVideoEngine(model: string): VideoEngine {
	const lower = model.trim().toLowerCase();
	if (lower.includes('seedance')) return 'seedance';
	if (lower.includes('minimax')) return 'minimax';
	return 'dashscope';
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function redactSecrets(message: string, secret?: string): string {
	let out = message.replace(/sk-[A-Za-z0-9_-]{12,}/g, 'sk-***REDACTED***');
	if (secret && secret.trim().length >= 8) {
		out = out.split(secret.trim()).join('***REDACTED***');
	}
	return out;
}

export function extractChatCompletionText(payload: unknown): string {
	if (!isRecord(payload) || !Array.isArray(payload.choices)) return '';
	const first = payload.choices[0];
	if (isRecord(first) && isRecord(first.message) && typeof first.message.content === 'string') {
		return first.message.content;
	}
	return '';
}

export function extractAnthropicText(payload: unknown): string {
	if (!isRecord(payload) || !Array.isArray(payload.content)) return '';
	const chunks: string[] = [];
	for (const block of payload.content) {
		if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') {
			chunks.push(block.text);
		}
	}
	return chunks.join('');
}

export function extractGeminiInlineImage(
	payload: unknown,
): { data: string; mimeType: string } | null {
	if (!isRecord(payload) || !Array.isArray(payload.candidates)) return null;
	for (const candidate of payload.candidates) {
		if (
			!isRecord(candidate) ||
			!isRecord(candidate.content) ||
			!Array.isArray(candidate.content.parts)
		) {
			continue;
		}
		for (const part of candidate.content.parts) {
			if (!isRecord(part) || !isRecord(part.inlineData)) continue;
			const data = part.inlineData.data;
			if (typeof data === 'string' && data.length > 0) {
				const mimeType =
					typeof part.inlineData.mimeType === 'string' && part.inlineData.mimeType.trim() !== ''
						? part.inlineData.mimeType.trim()
						: 'image/png';
				return { data, mimeType };
			}
		}
	}
	return null;
}

export function extractQwenImageUrl(payload: unknown): string {
	if (!isRecord(payload) || !isRecord(payload.output)) return '';
	const output = payload.output;
	if (Array.isArray(output.choices)) {
		for (const choice of output.choices) {
			if (
				!isRecord(choice) ||
				!isRecord(choice.message) ||
				!Array.isArray(choice.message.content)
			) {
				continue;
			}
			for (const item of choice.message.content) {
				if (isRecord(item) && typeof item.image === 'string' && item.image.trim() !== '') {
					return item.image.trim();
				}
			}
		}
	}
	if (Array.isArray(output.results)) {
		for (const result of output.results) {
			if (isRecord(result) && typeof result.url === 'string' && result.url.trim() !== '') {
				return result.url.trim();
			}
		}
	}
	return '';
}

export function extractTaskId(engine: VideoEngine, payload: unknown): string {
	if (!isRecord(payload)) return '';
	if (engine === 'dashscope' && isRecord(payload.output) && typeof payload.output.task_id === 'string') {
		return payload.output.task_id.trim();
	}
	if (typeof payload.task_id === 'string' && payload.task_id.trim() !== '') {
		return payload.task_id.trim();
	}
	if (typeof payload.id === 'string' && payload.id.trim() !== '') {
		return payload.id.trim();
	}
	return '';
}

export function extractTaskStatus(engine: VideoEngine, payload: unknown): string {
	if (!isRecord(payload)) return '';
	if (engine === 'dashscope') {
		const out = isRecord(payload.output) ? payload.output : payload;
		return String(out.task_status ?? out.status ?? '').trim().toLowerCase();
	}
	if (engine === 'minimax') {
		const task = isRecord(payload.task) ? payload.task : payload;
		return String(task.status ?? '').trim().toLowerCase();
	}
	return String(payload.status ?? '').trim().toLowerCase();
}

export function extractVideoUrl(payload: unknown): string {
	if (!isRecord(payload)) return '';
	const content = payload.content;
	if (isRecord(content)) {
		if (typeof content.video_url === 'string' && content.video_url.trim() !== '') {
			return content.video_url.trim();
		}
		if (typeof content.url === 'string' && content.url.trim() !== '') {
			return content.url.trim();
		}
	}
	const output = payload.output;
	if (isRecord(output)) {
		if (typeof output.video_url === 'string' && output.video_url.trim() !== '') {
			return output.video_url.trim();
		}
		if (typeof output.url === 'string' && output.url.trim() !== '') {
			return output.url.trim();
		}
	}
	const task = payload.task;
	if (isRecord(task)) {
		const tc = task.content;
		if (isRecord(tc)) {
			if (typeof tc.url === 'string' && tc.url.trim() !== '') return tc.url.trim();
			if (typeof tc.video_url === 'string' && tc.video_url.trim() !== '') return tc.video_url.trim();
		}
		if (typeof task.video_url === 'string' && task.video_url.trim() !== '') {
			return task.video_url.trim();
		}
	}
	if (typeof payload.video_url === 'string' && payload.video_url.trim() !== '') {
		return payload.video_url.trim();
	}
	return '';
}

export function isTerminalSuccess(status: string): boolean {
	return TERMINAL_SUCCESS_STATUSES.has(status.trim().toLowerCase());
}

export function isTerminalFailure(status: string): boolean {
	return TERMINAL_FAILURE_STATUSES.has(status.trim().toLowerCase());
}

export function parsePositiveUsd(raw?: string | number | null): number | null {
	if (raw === undefined || raw === null || raw === '') return null;
	const n = Number(raw);
	return Number.isFinite(n) && n > 0 ? n : null;
}

export function formatUsd(value: number): string {
	if (value === 0) return '$0';
	if (value < 0.01) return `$${Number(value.toFixed(6))}`;
	if (value < 1) return `$${Number(value.toFixed(4))}`;
	return `$${Number(value.toFixed(3))}`;
}

export function findOfficialPriceRef(
	model: CatalogModel,
	refs: Record<string, OfficialPriceRef>,
): OfficialPriceRef | undefined {
	const candidates = [model.id, model.canonical_id, model.name].filter(
		(v): v is string => typeof v === 'string' && v.trim() !== '',
	);
	for (const key of candidates) {
		if (Object.prototype.hasOwnProperty.call(refs, key)) return refs[key];
	}
	const lowered = new Set(candidates.map((c) => c.toLowerCase()));
	for (const [k, v] of Object.entries(refs)) {
		if (lowered.has(k.toLowerCase()) || (v.model_id && lowered.has(v.model_id.toLowerCase()))) {
			return v;
		}
	}
	return undefined;
}

export interface PricingComparison {
	modelId: string;
	name: string;
	provider: string;
	kind: string;
	unit: string;
	getapiUsd: Record<string, string>;
	officialUsd: Record<string, string>;
	savingsLabel: string;
	tiers: Array<{ label: string; priceUsd: string; per: number; unit: string }>;
	notes: string[];
}

function tierMatches(a: CatalogPricingTier, b: CatalogPricingTier): boolean {
	const condsA = (a.conditions ?? [])
		.map((c) => `${c.field.toLowerCase()}=${c.value.toLowerCase()}`)
		.sort()
		.join('&');
	const condsB = (b.conditions ?? [])
		.map((c) => `${c.field.toLowerCase()}=${c.value.toLowerCase()}`)
		.sort()
		.join('&');
	return condsA === condsB;
}

export function computeSavingsLabel(
	getapiPrice: number | null,
	officialPrice: number | null,
): string {
	if (getapiPrice === null || officialPrice === null || officialPrice <= 0) {
		return 'See tier details';
	}
	const diff = officialPrice - getapiPrice;
	if (diff <= 0.000001) {
		return 'Official parity';
	}
	const pct = Math.round((diff / officialPrice) * 100);
	if (pct <= 0) return 'Official parity';
	return `Save ${pct}%`;
}

export function buildPricingComparison(
	model: CatalogModel,
	refs: Record<string, OfficialPriceRef>,
): PricingComparison {
	const p = model.pricing ?? {};
	const ref = findOfficialPriceRef(model, refs);
	const op = ref?.official_pricing_usd;
	const unit = p.unit ?? 'unit';
	const getapiUsd: Record<string, string> = {};
	const officialUsd: Record<string, string> = {};

	const setIf = (obj: Record<string, string>, key: string, raw?: string | number | null) => {
		const n = parsePositiveUsd(raw);
		if (n !== null) obj[key] = formatUsd(n);
	};

	setIf(getapiUsd, 'input_per_1m', p.input);
	setIf(getapiUsd, 'output_per_1m', p.output);
	setIf(getapiUsd, 'cache_read_per_1m', p.cache_read);
	setIf(getapiUsd, 'cache_write_5m_per_1m', p.cache_write_5m ?? p.cache_write);
	setIf(getapiUsd, 'cache_write_1h_per_1m', p.cache_write_1h);
	setIf(getapiUsd, 'unit_price', p.unit_price);

	setIf(officialUsd, 'input_per_1m', op?.input ?? ref?.global_input_usd);
	setIf(officialUsd, 'output_per_1m', op?.output ?? ref?.global_output_usd);
	setIf(officialUsd, 'cache_read_per_1m', op?.cache_read);
	setIf(officialUsd, 'cache_write_5m_per_1m', op?.cache_write_5m ?? op?.cache_write);
	setIf(officialUsd, 'cache_write_1h_per_1m', op?.cache_write_1h);
	setIf(officialUsd, 'unit_price', op?.unit_price ?? ref?.global_unit_usd);

	// Honest same-tier comparison only (never mix specs across tiers)
	let savingsLabel = 'See tier details';
	const gIn = parsePositiveUsd(p.input);
	const oIn = parsePositiveUsd(op?.input ?? ref?.global_input_usd);
	const gOut = parsePositiveUsd(p.output);
	const oOut = parsePositiveUsd(op?.output ?? ref?.global_output_usd);
	if (gIn !== null && oIn !== null) {
		savingsLabel = computeSavingsLabel(gIn, oIn);
	} else if (gOut !== null && oOut !== null) {
		savingsLabel = computeSavingsLabel(gOut, oOut);
	} else if ((p.display_tiers?.length ?? 0) > 0 && (op?.display_tiers?.length ?? 0) > 0) {
		const gFirst = p.display_tiers![0];
		const match = op!.display_tiers!.find((t) => tierMatches(gFirst, t));
		if (match) {
			const gRate = parsePositiveUsd(gFirst.rates?.unit_price ?? gFirst.rates?.input);
			const oRate = parsePositiveUsd(match.rates?.unit_price ?? match.rates?.input);
			savingsLabel = computeSavingsLabel(gRate, oRate);
		}
	} else {
		const gUnit = parsePositiveUsd(p.unit_price);
		const oUnit = parsePositiveUsd(op?.unit_price ?? ref?.global_unit_usd);
		if (gUnit !== null && oUnit !== null) {
			savingsLabel = computeSavingsLabel(gUnit, oUnit);
		}
	}

	const tiers = (p.display_tiers ?? []).map((t) => {
		const label =
			(t.conditions ?? []).map((c) => `${c.field}:${c.value}`).join(', ') || 'standard';
		const rawRate = t.rates?.unit_price ?? t.rates?.input ?? '';
		const n = parsePositiveUsd(rawRate);
		return {
			label,
			priceUsd: n !== null ? formatUsd(n) : String(rawRate),
			per: t.per ?? 1,
			unit: t.unit ?? unit,
		};
	});

	return {
		modelId: model.canonical_id ?? model.id,
		name: ref?.display_name ?? model.name ?? model.id,
		provider: model.provider ?? ref?.creator_slug ?? 'unknown',
		kind: model.kind ?? 'unknown',
		unit,
		getapiUsd,
		officialUsd,
		savingsLabel,
		tiers,
		notes: p.display_notes ?? [],
	};
}
