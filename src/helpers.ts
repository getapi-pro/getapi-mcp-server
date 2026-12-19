export type VideoEngine = 'seedance' | 'dashscope' | 'minimax';
export type ChatProtocol = 'openai' | 'responses' | 'anthropic';
export type ImageProtocol = 'gemini' | 'openai-image' | 'minimax-image' | 'dashscope-image';
export type AudioProtocol = 'minimax-speech' | 'openai-speech';

export const DEFAULT_BASE_URL = 'https://api.getapi.pro';
export const DEFAULT_CATALOG_URL = 'https://getapi.pro/api/public/catalog';

const TERMINAL_SUCCESS_STATUSES = new Set(['succeeded', 'completed', 'success']);
const TERMINAL_FAILURE_STATUSES = new Set(['failed', 'canceled', 'cancelled', 'error', 'expired']);

const NANO_BANANA_WIRE_MODELS: Record<string, string> = {
	'google/nano-banana-3': 'gemini-nano-banana-3',
	'google/nano-banana-2': 'gemini-3.1-flash-image',
	'google/nano-banana-2.1': 'gemini-nano-banana-2.1',
	'google/nano-banana-pro': 'gemini-3-pro-image',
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

export interface WorkloadUsageInput {
	input_tokens?: number;
	output_tokens?: number;
	cached_input_tokens?: number;
	cache_write_tokens?: number;
	images?: number;
	seconds?: number;
	characters?: number;
}

export interface CostEstimateResult {
	getapi_estimated_usd: string | null;
	official_estimated_usd: string | null;
	estimated_savings_usd: string | null;
	breakdown: Array<{ component: string; quantity: number; getapi_usd?: string; official_usd?: string }>;
	note: string;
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

function normalizeMatchToken(raw: string): string {
	return raw.trim().toLowerCase().replace(/[\s_.]+/g, '-');
}

export function findCatalogModel(models: CatalogModel[], query: string): CatalogModel | undefined {
	const needle = query.trim().toLowerCase();
	if (!needle) return undefined;
	const normNeedle = normalizeMatchToken(needle);

	const published = models.filter((m) => !m.status || m.status === 'published');
	const exact = published.find(
		(m) =>
			(m.canonical_id ?? '').toLowerCase() === needle ||
			m.id.toLowerCase() === needle ||
			(m.name ?? '').toLowerCase() === needle,
	);
	if (exact) return exact;

	const normExact = published.find((m) => {
		const canonical = m.canonical_id ?? '';
		const slug = canonical.includes('/') ? canonical.split('/').pop() ?? '' : canonical;
		return (
			normalizeMatchToken(canonical) === normNeedle ||
			normalizeMatchToken(slug) === normNeedle ||
			normalizeMatchToken(m.id) === normNeedle ||
			normalizeMatchToken(m.name ?? '') === normNeedle
		);
	});
	if (normExact) return normExact;

	const partials = published.filter((m) => {
		const hay = `${m.canonical_id ?? ''} ${m.id} ${m.name ?? ''}`.toLowerCase();
		const normHay = normalizeMatchToken(hay);
		return hay.includes(needle) || normHay.includes(normNeedle);
	});
	if (partials.length === 0) return undefined;
	partials.sort((a, b) => (a.canonical_id ?? a.id).length - (b.canonical_id ?? b.id).length);
	return partials[0];
}

export function suggestSimilarModels(
	models: CatalogModel[],
	query: string,
	kind?: string,
	limit = 3,
): string[] {
	const normQuery = normalizeMatchToken(query);
	if (!normQuery) return [];
	const queryTokens = normQuery.split(/[-/]+/).filter((t) => t.length >= 2);
	const kindFilter = (kind ?? '').trim().toLowerCase();

	const scored: Array<{ id: string; score: number }> = [];
	for (const m of models) {
		if (m.status && m.status !== 'published') continue;
		if (kindFilter && (m.kind ?? '').toLowerCase() !== kindFilter) continue;
		const canonical = m.canonical_id ?? m.id;
		const normHay = normalizeMatchToken(`${canonical} ${m.id} ${m.name ?? ''}`);
		let score = 0;
		if (normHay.includes(normQuery)) score += 10;
		for (const tok of queryTokens) {
			if (normHay.includes(tok)) score += 3;
		}
		if (score > 0) {
			scored.push({ id: canonical, score });
		}
	}
	scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
	return scored.slice(0, limit).map((s) => s.id);
}

export function resolveChatProtocol(
	model: string,
	catalogEntry?: CatalogModel,
	explicit?: ChatProtocol,
): ChatProtocol {
	if (explicit) return explicit;
	const protos = (catalogEntry?.protocols ?? []).map((p) => p.toLowerCase());
	if (protos.includes('anthropic')) return 'anthropic';
	if (protos.includes('openai-response') && !protos.includes('openai')) return 'responses';
	if (protos.includes('openai')) return 'openai';
	const lower = model.trim().toLowerCase();
	if (lower.includes('claude')) return 'anthropic';
	return 'openai';
}

export function resolveImageProtocol(
	model: string,
	catalogEntry?: CatalogModel,
): ImageProtocol {
	const protos = (catalogEntry?.protocols ?? []).map((p) => p.toLowerCase());
	if (protos.includes('gemini')) return 'gemini';
	if (protos.includes('minimax-image')) return 'minimax-image';
	if (protos.includes('dashscope')) return 'dashscope-image';
	if (protos.includes('image-generation')) return 'openai-image';

	const lower = model.trim().toLowerCase();
	if (lower.includes('qwen')) return 'dashscope-image';
	if (lower.includes('minimax')) return 'minimax-image';
	if (lower.includes('gpt-image') || lower.includes('grok-imagine')) return 'openai-image';
	return 'gemini';
}

export function resolveNanoBananaWireModel(model: string, catalogEntry?: CatalogModel): string {
	if (catalogEntry?.id && catalogEntry.id.trim() !== '') {
		return catalogEntry.id.trim();
	}
	const trimmed = model.trim();
	if (Object.prototype.hasOwnProperty.call(NANO_BANANA_WIRE_MODELS, trimmed)) {
		return NANO_BANANA_WIRE_MODELS[trimmed];
	}
	return trimmed.replace(/^google\//, '');
}

export function inferVideoEngine(model: string, catalogEntry?: CatalogModel): VideoEngine {
	const protos = (catalogEntry?.protocols ?? []).map((p) => p.toLowerCase());
	if (protos.includes('seedance')) return 'seedance';
	if (protos.includes('minimax-video')) return 'minimax';
	if (protos.includes('dashscope')) return 'dashscope';

	const lower = model.trim().toLowerCase();
	if (lower.includes('seedance')) return 'seedance';
	if (lower.includes('minimax')) return 'minimax';
	return 'dashscope';
}

export function resolveSpeechProtocol(
	model: string,
	catalogEntry?: CatalogModel,
): AudioProtocol {
	const protos = (catalogEntry?.protocols ?? []).map((p) => p.toLowerCase());
	if (protos.includes('minimax-speech')) return 'minimax-speech';
	if (protos.includes('openai-speech') || protos.includes('audio-speech') || protos.includes('dashscope')) {
		return 'openai-speech';
	}
	const lower = model.trim().toLowerCase();
	if (lower.includes('minimax') || lower.includes('speech-2')) return 'minimax-speech';
	return 'openai-speech';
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

export function extractResponsesText(payload: unknown): string {
	if (!isRecord(payload)) return '';
	if (typeof payload.output_text === 'string' && payload.output_text.length > 0) {
		return payload.output_text;
	}
	if (!Array.isArray(payload.output)) return '';
	const chunks: string[] = [];
	for (const item of payload.output) {
		if (!isRecord(item) || !Array.isArray(item.content)) continue;
		for (const block of item.content) {
			if (isRecord(block) && typeof block.text === 'string') {
				chunks.push(block.text);
			}
		}
	}
	return chunks.join('');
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

export function extractOpenAiImageResult(payload: unknown): {
	inlineImage?: { data: string; mimeType: string };
	imageUrl?: string;
} {
	if (!isRecord(payload) || !Array.isArray(payload.data) || payload.data.length === 0) {
		return {};
	}
	const first = payload.data[0];
	if (!isRecord(first)) return {};
	if (typeof first.b64_json === 'string' && first.b64_json.trim() !== '') {
		return { inlineImage: { data: first.b64_json.trim(), mimeType: 'image/png' } };
	}
	if (typeof first.url === 'string' && first.url.trim() !== '') {
		return { imageUrl: first.url.trim() };
	}
	return {};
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

export function extractMiniMaxAudio(payload: unknown): {
	audioUrl?: string;
	bytes?: Buffer;
} {
	if (!isRecord(payload) || !isRecord(payload.data)) return {};
	const audio = payload.data.audio;
	if (typeof audio !== 'string' || audio.trim() === '') return {};
	const trimmed = audio.trim();
	if (/^https:\/\//i.test(trimmed)) {
		return { audioUrl: trimmed };
	}
	if (/^[0-9a-fA-F]+$/.test(trimmed) && trimmed.length % 2 === 0) {
		return { bytes: Buffer.from(trimmed, 'hex') };
	}
	return {};
}

export function extractTranscriptionText(payload: unknown): string {
	if (!isRecord(payload)) return '';
	if (typeof payload.text === 'string') return payload.text;
	return extractChatCompletionText(payload);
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
	protocols: string[];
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
		protocols: model.protocols ?? [],
		unit,
		getapiUsd,
		officialUsd,
		savingsLabel,
		tiers,
		notes: p.display_notes ?? [],
	};
}

function resolveUnitRate(pricing?: CatalogPricing): { price: number; per: number } | null {
	if (!pricing) return null;
	const direct = parsePositiveUsd(pricing.unit_price);
	if (direct !== null) {
		return { price: direct, per: pricing.per && pricing.per > 0 ? pricing.per : 1 };
	}
	const firstTier = pricing.display_tiers?.[0];
	const tierPrice = parsePositiveUsd(firstTier?.rates?.unit_price ?? firstTier?.rates?.input);
	if (tierPrice !== null) {
		return { price: tierPrice, per: firstTier?.per && firstTier.per > 0 ? firstTier.per : 1 };
	}
	return null;
}

export function estimateWorkloadCost(
	model: CatalogModel,
	officialRef: OfficialPriceRef | undefined,
	usage: WorkloadUsageInput,
): CostEstimateResult {
	const p = model.pricing ?? {};
	const op = officialRef?.official_pricing_usd;
	const breakdown: CostEstimateResult['breakdown'] = [];
	let gTotal = 0;
	let oTotal = 0;
	let hasG = false;
	let hasO = false;

	const addComponent = (
		component: string,
		quantity: number | undefined,
		gRate: number | null,
		oRate: number | null,
		divisor: number,
	) => {
		if (!quantity || quantity <= 0) return;
		const gCost = gRate !== null ? (quantity * gRate) / divisor : null;
		const oCost = oRate !== null ? (quantity * oRate) / divisor : null;
		if (gCost === null && oCost === null) return;
		if (gCost !== null) {
			gTotal += gCost;
			hasG = true;
		}
		if (oCost !== null) {
			oTotal += oCost;
			hasO = true;
		}
		breakdown.push({
			component,
			quantity,
			...(gCost !== null ? { getapi_usd: formatUsd(gCost) } : {}),
			...(oCost !== null ? { official_usd: formatUsd(oCost) } : {}),
		});
	};

	addComponent(
		'input_tokens',
		usage.input_tokens,
		parsePositiveUsd(p.input),
		parsePositiveUsd(op?.input ?? officialRef?.global_input_usd),
		1_000_000,
	);
	addComponent(
		'output_tokens',
		usage.output_tokens,
		parsePositiveUsd(p.output),
		parsePositiveUsd(op?.output ?? officialRef?.global_output_usd),
		1_000_000,
	);
	addComponent(
		'cached_input_tokens',
		usage.cached_input_tokens,
		parsePositiveUsd(p.cache_read),
		parsePositiveUsd(op?.cache_read),
		1_000_000,
	);
	addComponent(
		'cache_write_tokens',
		usage.cache_write_tokens,
		parsePositiveUsd(p.cache_write_5m ?? p.cache_write),
		parsePositiveUsd(op?.cache_write_5m ?? op?.cache_write),
		1_000_000,
	);

	const kindLower = (model.kind ?? '').toLowerCase();
	const unitLower = (p.unit ?? '').toLowerCase();
	const gUnit = resolveUnitRate(p);
	const oUnitDirect = resolveUnitRate(op);
	const oUnitFallback = parsePositiveUsd(officialRef?.global_unit_usd);
	const oUnit = oUnitDirect ?? (oUnitFallback !== null ? { price: oUnitFallback, per: gUnit?.per ?? 1 } : null);

	const acceptsImages = kindLower === 'image' || unitLower.includes('image');
	const acceptsSeconds =
		unitLower.includes('sec') ||
		(unitLower === '' && kindLower === 'video') ||
		(kindLower === 'audio' && unitLower.includes('sec'));
	const acceptsCharacters =
		unitLower.includes('char') || (kindLower === 'audio' && !unitLower.includes('sec') && !unitLower.includes('token'));

	if (acceptsImages && usage.images && usage.images > 0) {
		addComponent(
			'images',
			usage.images,
			gUnit ? gUnit.price / gUnit.per : null,
			oUnit ? oUnit.price / oUnit.per : null,
			1,
		);
	}
	if (acceptsSeconds && usage.seconds && usage.seconds > 0) {
		addComponent(
			'seconds',
			usage.seconds,
			gUnit ? gUnit.price / gUnit.per : null,
			oUnit ? oUnit.price / oUnit.per : null,
			1,
		);
	}
	if (acceptsCharacters && usage.characters && usage.characters > 0) {
		addComponent(
			'characters',
			usage.characters,
			gUnit ? gUnit.price : null,
			oUnit ? oUnit.price : null,
			gUnit?.per ?? oUnit?.per ?? 1,
		);
	}

	const savings = hasG && hasO && oTotal > gTotal ? oTotal - gTotal : null;
	return {
		getapi_estimated_usd: hasG ? formatUsd(gTotal) : null,
		official_estimated_usd: hasO ? formatUsd(oTotal) : null,
		estimated_savings_usd: savings !== null ? formatUsd(savings) : null,
		breakdown,
		note: 'Estimate based on live standard 1x catalog rates; verify settled charges via getapi_get_generation_receipt.',
	};
}
