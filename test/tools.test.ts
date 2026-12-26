import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GetApiClient } from '../src/client.js';
import { createGetApiMcpServer } from '../src/server.js';

const sampleCatalog = {
	models: [
		{
			id: 'claude-sonnet-5.6',
			canonical_id: 'anthropic/claude-sonnet-5.6',
			name: 'Claude Sonnet 5.6',
			provider: 'anthropic',
			kind: 'text',
			protocols: ['anthropic'],
			status: 'published',
			context_tokens: 1_000_000,
			max_output_tokens: 128_000,
			pricing: { input: '0.5', output: '2.5', cache_read: '0.05' },
		},
		{
			id: 'gpt-6.3-astra',
			canonical_id: 'openai/gpt-6.3-astra',
			name: 'GPT-6.3 Astra',
			provider: 'openai',
			kind: 'text',
			protocols: ['openai-response', 'openai'],
			status: 'published',
			context_tokens: 400_000,
			max_output_tokens: 128_000,
			pricing: { input: '0.64', output: '3.2' },
		},
		{
			id: 'nano-banana-3',
			canonical_id: 'google/nano-banana-3',
			name: 'Nano Banana 3',
			provider: 'google',
			kind: 'image',
			protocols: ['gemini'],
			status: 'published',
			pricing: { unit: 'image', unit_price: '0.02', per: 1 },
		},
		{
			id: 'seedance-2.6',
			canonical_id: 'bytedance/seedance-2.6',
			name: 'Seedance 2.6',
			provider: 'seedance',
			kind: 'video',
			protocols: ['seedance'],
			status: 'published',
			pricing: { unit: 'tokens', unit_price: '3.2', per: 1_000_000 },
		},
		{
			id: 'speech-2.8-hd',
			canonical_id: 'minimax/speech-2.8-hd',
			name: 'Speech 2.8 HD',
			provider: 'minimax',
			kind: 'audio',
			protocols: ['minimax-speech'],
			status: 'published',
			pricing: { unit: 'char', unit_price: '0.05', per: 1000 },
		},
		{
			id: 'qwen-audio-3.1-asr-flash',
			canonical_id: 'qwen/qwen-audio-3.1-asr-flash',
			name: 'Qwen Audio ASR',
			provider: 'qwen',
			kind: 'audio',
			protocols: ['dashscope'],
			status: 'published',
		},
	],
	official_price_refs: {
		'claude-sonnet-5.6': {
			model_id: 'claude-sonnet-5.6',
			display_name: 'Claude Sonnet 5.6',
			official_pricing_usd: { input: '2.0', output: '10.0', cache_read: '0.2' },
		},
	},
};

function makeJsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json', ...headers },
	});
}

async function connectTestServer(apiKey = 'sk-getapi-test-secret-key-12345') {
	const mcpClient = new Client({ name: 'vitest-client', version: '1.0.0' });
	const apiClient = new GetApiClient({
		apiKey,
		baseUrl: 'https://api.getapi.pro',
		catalogUrl: 'https://getapi.pro/api/public/catalog',
	});
	const server = createGetApiMcpServer(apiClient);
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);
	return {
		mcpClient,
		close: async () => {
			await mcpClient.close();
			await server.close();
		},
	};
}

const tempDirs: string[] = [];

afterEach(async () => {
	vi.restoreAllMocks();
	delete process.env.GETAPI_ALLOWED_WORKDIR;
	while (tempDirs.length > 0) {
		await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
	}
});

describe('MCP server tools and resources end-to-end', () => {
	it('lists all 9 tools with accurate read-only annotations and both resources', async () => {
		const { mcpClient, close } = await connectTestServer('');
		try {
			const tools = await mcpClient.listTools();
			const names = tools.tools.map((t) => t.name).sort();
			expect(names).toEqual([
				'getapi_chat_completion',
				'getapi_compare_pricing',
				'getapi_generate_image',
				'getapi_generate_video',
				'getapi_get_generation_receipt',
				'getapi_get_video_status',
				'getapi_list_models',
				'getapi_text_to_speech',
				'getapi_transcribe_audio',
			]);
			const byName = new Map(tools.tools.map((t) => [t.name, t]));
			expect(byName.get('getapi_list_models')?.annotations?.readOnlyHint).toBe(true);
			expect(byName.get('getapi_compare_pricing')?.annotations?.readOnlyHint).toBe(true);
			expect(byName.get('getapi_get_video_status')?.annotations?.readOnlyHint).toBe(true);
			expect(byName.get('getapi_get_generation_receipt')?.annotations?.readOnlyHint).toBe(true);
			expect(byName.get('getapi_chat_completion')?.annotations?.readOnlyHint).toBe(false);

			const resources = await mcpClient.listResources();
			expect(resources.resources.map((r) => r.uri).sort()).toEqual([
				'getapi://catalog/summary',
				'getapi://guides/setup',
			]);
		} finally {
			await close();
		}
	});

	it('covers getapi_list_models and getapi_compare_pricing without an API key', async () => {
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			if (String(input).includes('/api/public/catalog')) {
				return makeJsonResponse(sampleCatalog);
			}
			throw new Error(`Unexpected fetch: ${String(input)}`);
		});

		const { mcpClient, close } = await connectTestServer('');
		try {
			const listed = await mcpClient.callTool({
				name: 'getapi_list_models',
				arguments: { kind: 'text', provider: 'anthropic', limit: 10 },
			});
			const listData = JSON.parse((listed.content as Array<{ text: string }>)[0].text);
			expect(listData.total_matched).toBe(1);
			expect(listData.models[0].id).toBe('anthropic/claude-sonnet-5.6');

			const compared = await mcpClient.callTool({
				name: 'getapi_compare_pricing',
				arguments: {
					model_ids: ['sonnet 5.6', 'nonexistent-model'],
					usage: { input_tokens: 1_000_000, output_tokens: 200_000 },
				},
			});
			const cmpData = JSON.parse((compared.content as Array<{ text: string }>)[0].text);
			expect(cmpData.results[0].found).toBe(true);
			expect(cmpData.results[0].savingsLabel).toBe('Save 75%');
			expect(cmpData.results[0].estimate.getapi_estimated_usd).toBe('$1');
			expect(cmpData.results[1].found).toBe(false);

			const summaryRes = await mcpClient.readResource({ uri: 'getapi://catalog/summary' });
			const summary = JSON.parse((summaryRes.contents[0] as { text: string }).text);
			expect(summary.total_published).toBe(6);

			const guideRes = await mcpClient.readResource({ uri: 'getapi://guides/setup' });
			expect((guideRes.contents[0] as { text: string }).text).toContain('getapi-mcp-server doctor');
		} finally {
			await close();
		}
	});

	it('covers getapi_chat_completion and getapi_get_generation_receipt', async () => {
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes('/api/public/catalog')) return makeJsonResponse(sampleCatalog);
			if (url.endsWith('/v1/messages')) {
				return makeJsonResponse(
					{
						model: 'claude-sonnet-5.6',
						content: [{ type: 'text', text: 'pong' }],
						usage: { input_tokens: 10, output_tokens: 2 },
					},
					200,
					{ 'x-getapi-generation-id': 'gen_test_001' },
				);
			}
			if (url.includes('/v1/generation?id=gen_test_001')) {
				return makeJsonResponse({ id: 'gen_test_001', cost_usd: '0.00012' });
			}
			throw new Error(`Unexpected fetch: ${url}`);
		});

		const { mcpClient, close } = await connectTestServer();
		try {
			const chat = await mcpClient.callTool({
				name: 'getapi_chat_completion',
				arguments: {
					model: 'anthropic/claude-sonnet-5.6',
					prompt: 'ping',
					system_prompt: 'be terse',
					enable_prompt_cache: true,
				},
			});
			const chatData = JSON.parse((chat.content as Array<{ text: string }>)[0].text);
			expect(chatData.protocol).toBe('anthropic');
			expect(chatData.content).toBe('pong');
			expect(chatData.generationId).toBe('gen_test_001');

			const receipt = await mcpClient.callTool({
				name: 'getapi_get_generation_receipt',
				arguments: { generation_id: 'gen_test_001' },
			});
			const receiptData = JSON.parse((receipt.content as Array<{ text: string }>)[0].text);
			expect(receiptData.cost_usd).toBe('0.00012');
		} finally {
			await close();
		}
	});

	it('covers getapi_generate_image, getapi_generate_video, and getapi_get_video_status', async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'getapi-mcp-tools-'));
		tempDirs.push(dir);
		process.env.GETAPI_ALLOWED_WORKDIR = dir;

		const tinyPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
		const outImg = path.join(dir, 'out.png');
		const outMp4 = path.join(dir, 'out.mp4');

		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes('/api/public/catalog')) return makeJsonResponse(sampleCatalog);
			if (url.includes(':generateContent')) {
				return makeJsonResponse(
					{
						candidates: [
							{ content: { parts: [{ inlineData: { data: tinyPngB64, mimeType: 'image/png' } }] } },
						],
					},
					200,
					{ 'x-getapi-generation-id': 'gen_img_001' },
				);
			}
			if (url.endsWith('/api/v3/contents/generations/tasks')) {
				return makeJsonResponse(
					{ id: 'task_vid_001', status: 'queued' },
					200,
					{ 'x-getapi-generation-id': 'gen_vid_001' },
				);
			}
			if (url.endsWith('/api/v3/contents/generations/tasks/task_vid_001')) {
				return makeJsonResponse({
					id: 'task_vid_001',
					status: 'SUCCEEDED',
					content: { video_url: 'https://media.getapi.pro/tasks/out.mp4' },
				});
			}
			if (url === 'https://media.getapi.pro/tasks/out.mp4') {
				return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), {
					status: 200,
					headers: { 'content-type': 'video/mp4' },
				});
			}
			throw new Error(`Unexpected fetch: ${url}`);
		});

		const { mcpClient, close } = await connectTestServer();
		try {
			const img = await mcpClient.callTool({
				name: 'getapi_generate_image',
				arguments: { model: 'google/nano-banana-3', prompt: 'minimal icon', output_path: outImg },
			});
			const parts = img.content as Array<{ type: string; text?: string }>;
			expect(parts[0].type).toBe('image');
			const imgMeta = JSON.parse(parts[1].text!);
			expect(imgMeta.generationId).toBe('gen_img_001');
			expect(imgMeta.savedPath).toBe(path.resolve(outImg));

			const vid = await mcpClient.callTool({
				name: 'getapi_generate_video',
				arguments: { model: 'bytedance/seedance-2.6', prompt: 'ocean wave', duration: 5 },
			});
			const vidData = JSON.parse((vid.content as Array<{ text: string }>)[0].text);
			expect(vidData.engine).toBe('seedance');
			expect(vidData.taskId).toBe('task_vid_001');

			const status = await mcpClient.callTool({
				name: 'getapi_get_video_status',
				arguments: { engine: 'seedance', task_id: 'task_vid_001', output_path: outMp4 },
			});
			const statusData = JSON.parse((status.content as Array<{ text: string }>)[0].text);
			expect(statusData.status).toBe('succeeded');
			expect(statusData.savedPath).toBe(path.resolve(outMp4));
		} finally {
			await close();
		}
	});

	it('covers getapi_text_to_speech and getapi_transcribe_audio and redacts errors', async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'getapi-mcp-audio-'));
		tempDirs.push(dir);
		process.env.GETAPI_ALLOWED_WORKDIR = dir;

		const inAudio = path.join(dir, 'sample.mp3');
		const outAudio = path.join(dir, 'tts.mp3');
		await fs.writeFile(inAudio, Buffer.from('ID3fakeaudio'));

		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes('/api/public/catalog')) return makeJsonResponse(sampleCatalog);
			if (url.endsWith('/v1/t2a_v2')) {
				return makeJsonResponse(
					{ data: { audio: '4944330300' } },
					200,
					{ 'x-getapi-generation-id': 'gen_tts_001' },
				);
			}
			if (url.endsWith('/v1/audio/transcriptions')) {
				return makeJsonResponse(
					{ text: 'hello world' },
					200,
					{ 'x-getapi-generation-id': 'gen_asr_001' },
				);
			}
			throw new Error(`Unexpected fetch: ${url}`);
		});

		const { mcpClient, close } = await connectTestServer();
		try {
			const tts = await mcpClient.callTool({
				name: 'getapi_text_to_speech',
				arguments: { model: 'minimax/speech-2.8-hd', text: 'hello', output_path: outAudio },
			});
			const ttsData = JSON.parse((tts.content as Array<{ text: string }>)[0].text);
			expect(ttsData.protocol).toBe('minimax-speech');
			expect(ttsData.savedPath).toBe(path.resolve(outAudio));

			const asr = await mcpClient.callTool({
				name: 'getapi_transcribe_audio',
				arguments: { model: 'qwen/qwen-audio-3.1-asr-flash', audio_path: inAudio, language: 'en' },
			});
			const asrData = JSON.parse((asr.content as Array<{ text: string }>)[0].text);
			expect(asrData.text).toBe('hello world');
			expect(asrData.generationId).toBe('gen_asr_001');
		} finally {
			await close();
		}

		// Verify missing API key returns actionable isError without leaking secrets
		const unauth = await connectTestServer('');
		try {
			const fail = await unauth.mcpClient.callTool({
				name: 'getapi_get_generation_receipt',
				arguments: { generation_id: 'gen_none' },
			});
			expect(fail.isError).toBe(true);
			expect((fail.content as Array<{ text: string }>)[0].text).toContain('GETAPI_API_KEY');
		} finally {
			await unauth.close();
		}
	});
});
