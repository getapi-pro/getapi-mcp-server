import os from 'node:os';
import path from 'node:path';
import type { GetApiClient } from './client.js';

export const SUPPORTED_CLIENTS = [
	'cursor',
	'vscode',
	'claude-code',
	'codex',
	'gemini-cli',
	'windsurf',
	'cline',
	'claude-desktop',
	'cherry-studio',
	'opencode',
] as const;

export type SupportedClient = (typeof SUPPORTED_CLIENTS)[number];

export interface ClientConfigOptions {
	platform?: NodeJS.Platform;
	globalInstall?: boolean;
	withKey?: boolean;
}

function getCommandSpec(options: ClientConfigOptions) {
	const isWin = (options.platform ?? process.platform) === 'win32';
	if (options.globalInstall) {
		return { command: 'getapi-mcp-server', args: [] as string[], winNote: '' };
	}
	return {
		command: 'npx',
		args: ['-y', 'getapi-mcp-server'],
		winNote: isWin
			? 'Windows tip: if a desktop client cannot find npx, use "command": "cmd", "args": ["/c", "npx", "-y", "getapi-mcp-server"], or run "npm i -g getapi-mcp-server" and pass --global.'
			: '',
	};
}

function getEnvBlock(withKey?: boolean): Record<string, string> | undefined {
	return withKey ? { GETAPI_API_KEY: 'sk-getapi-your-key' } : undefined;
}

function getClaudeDesktopPath(platform: NodeJS.Platform): string {
	if (platform === 'win32') {
		return path.win32.join('%APPDATA%', 'Claude', 'claude_desktop_config.json');
	}
	if (platform === 'darwin') {
		return '~/Library/Application Support/Claude/claude_desktop_config.json';
	}
	return '~/.config/Claude/claude_desktop_config.json';
}

function getClinePath(platform: NodeJS.Platform): string {
	if (platform === 'win32') {
		return path.win32.join(
			'%APPDATA%',
			'Code',
			'User',
			'globalStorage',
			'saoudrizwan.claude-dev',
			'settings',
			'cline_mcp_settings.json',
		);
	}
	if (platform === 'darwin') {
		return '~/Library/Application Support/Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json';
	}
	return '~/.config/Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json';
}

export function formatClientConfig(rawClient: string, options: ClientConfigOptions = {}): string {
	const key = rawClient.trim().toLowerCase();
	if (!key || key === 'list') {
		return [
			'Supported clients:',
			`  ${SUPPORTED_CLIENTS.join(', ')}`,
			'',
			'Usage:',
			'  npx getapi-mcp-server config <client> [--with-key] [--global]',
			'Examples:',
			'  npx getapi-mcp-server config cursor',
			'  npx getapi-mcp-server config claude-code --with-key',
			'  npx getapi-mcp-server config opencode --with-key',
		].join('\n');
	}

	const platform = options.platform ?? process.platform;
	const { command, args, winNote } = getCommandSpec(options);
	const env = getEnvBlock(options.withKey);
	const entry = {
		command,
		...(args.length > 0 ? { args } : {}),
		...(env ? { env } : {}),
	};

	const lines: string[] = [];

	switch (key) {
		case 'cursor': {
			lines.push('# Cursor — ~/.cursor/mcp.json (or project .cursor/mcp.json)');
			lines.push(JSON.stringify({ mcpServers: { getapi: entry } }, null, 2));
			break;
		}
		case 'vscode': {
			const vsEntry = {
				type: 'stdio',
				command,
				...(args.length > 0 ? { args } : {}),
				...(options.withKey
					? { env: { GETAPI_API_KEY: '${input:getapi_api_key}' } }
					: {}),
			};
			lines.push('# VS Code / GitHub Copilot — .vscode/mcp.json');
			lines.push(JSON.stringify({ servers: { getapi: vsEntry } }, null, 2));
			break;
		}
		case 'claude-code': {
			const envFlag = options.withKey ? ' -e GETAPI_API_KEY=sk-getapi-your-key' : '';
			const tail = args.length > 0 ? `${command} ${args.join(' ')}` : command;
			lines.push('# Claude Code — run in terminal');
			lines.push(`claude mcp add getapi${envFlag} -- ${tail}`);
			break;
		}
		case 'codex': {
			const envFlag = options.withKey ? ' --env GETAPI_API_KEY=sk-getapi-your-key' : '';
			const tail = args.length > 0 ? `${command} ${args.join(' ')}` : command;
			lines.push('# OpenAI Codex CLI — run in terminal');
			lines.push(`codex mcp add getapi${envFlag} -- ${tail}`);
			lines.push('');
			lines.push('# Or add directly to ~/.codex/config.toml:');
			lines.push('[mcp_servers.getapi]');
			lines.push(`command = ${JSON.stringify(command)}`);
			if (args.length > 0) {
				lines.push(`args = [${args.map((a) => JSON.stringify(a)).join(', ')}]`);
			}
			if (options.withKey) {
				lines.push('[mcp_servers.getapi.env]');
				lines.push('GETAPI_API_KEY = "sk-getapi-your-key"');
			}
			break;
		}
		case 'gemini-cli': {
			const envFlag = options.withKey ? ' -e GETAPI_API_KEY=sk-getapi-your-key' : '';
			const tail = args.length > 0 ? `${command} ${args.join(' ')}` : command;
			lines.push('# Gemini CLI — run in terminal');
			lines.push(`gemini mcp add getapi${envFlag} -- ${tail}`);
			lines.push('');
			lines.push('# Or add to ~/.gemini/settings.json:');
			lines.push(JSON.stringify({ mcpServers: { getapi: entry } }, null, 2));
			break;
		}
		case 'windsurf': {
			lines.push('# Windsurf — ~/.codeium/windsurf/mcp_config.json');
			lines.push(JSON.stringify({ mcpServers: { getapi: entry } }, null, 2));
			break;
		}
		case 'cline': {
			lines.push(`# Cline / Roo Code — ${getClinePath(platform)}`);
			lines.push(JSON.stringify({ mcpServers: { getapi: entry } }, null, 2));
			break;
		}
		case 'claude-desktop': {
			lines.push(`# Claude Desktop — ${getClaudeDesktopPath(platform)}`);
			lines.push(JSON.stringify({ mcpServers: { getapi: entry } }, null, 2));
			break;
		}
		case 'cherry-studio': {
			lines.push('# Cherry Studio — Settings > MCP Servers > Add Server');
			lines.push('Name: getapi');
			lines.push('Type: STDIO');
			lines.push(`Command: ${command}`);
			lines.push(`Arguments: ${args.length > 0 ? args.join(' ') : '(leave empty)'}`);
			lines.push(
				options.withKey
					? 'Environment Variables: GETAPI_API_KEY=sk-getapi-your-key'
					: 'Environment Variables: (optional — add GETAPI_API_KEY later for image/video/audio tools)',
			);
			break;
		}
		case 'opencode': {
			const ocEntry = {
				type: 'local',
				command: [command, ...args],
				...(options.withKey ? { environment: { GETAPI_API_KEY: '{env:GETAPI_API_KEY}' } } : {}),
			};
			lines.push('# OpenCode — opencode.json (or ~/.config/opencode/opencode.json)');
			lines.push(JSON.stringify({ $schema: 'https://opencode.ai/config.json', mcp: { servers: { getapi: ocEntry } } }, null, 2));
			break;
		}
		default:
			throw new Error(
				`Unknown client "${rawClient}". Supported clients: ${SUPPORTED_CLIENTS.join(', ')}`,
			);
	}

	if (!options.withKey) {
		lines.push('');
		lines.push('# Zero-key mode works immediately for pricing and model discovery.');
		lines.push('# Re-run with --with-key once you create a key at https://getapi.pro/keys');
	}
	if (winNote && key !== 'claude-code' && key !== 'codex' && key !== 'gemini-cli') {
		lines.push('');
		lines.push(`# ${winNote}`);
	}
	return lines.join('\n');
}

export async function runDoctor(client: GetApiClient): Promise<number> {
	const health = await client.checkHealth();
	const lines: string[] = [
		'GetAPI MCP Server Doctor',
		`  Node.js: ${process.version} (${os.platform()}/${os.arch()})`,
		`  Catalog endpoint: ${health.catalogUrl}`,
		health.catalogOk
			? `  Catalog status: OK (${health.publishedModels} published models, ${health.catalogLatencyMs} ms)`
			: `  Catalog status: FAILED (${health.catalogError ?? 'unknown error'})`,
		`  API gateway: ${health.baseUrl}`,
		`  GETAPI_API_KEY: ${health.hasApiKey ? 'configured (value hidden)' : 'not set (zero-key catalog/pricing mode)'}`,
	];

	if (health.hasApiKey) {
		lines.push(
			health.authOk
				? `  Gateway auth check (/v1/models): OK (${health.authModels ?? 0} accessible models, ${health.authLatencyMs} ms)`
				: `  Gateway auth check (/v1/models): FAILED (${health.authError ?? 'unknown error'})`,
		);
	} else {
		lines.push('  Tip: Add GETAPI_API_KEY from https://getapi.pro/keys to enable chat, image, video, audio, and receipt tools.');
	}

	const workdir = (process.env.GETAPI_ALLOWED_WORKDIR ?? '').trim();
	lines.push(
		`  GETAPI_ALLOWED_WORKDIR: ${workdir ? path.resolve(workdir) : 'not set (system/credential dirs still blocked)'}`,
	);

	process.stdout.write(`${lines.join('\n')}\n`);
	return health.catalogOk && (!health.hasApiKey || health.authOk) ? 0 : 1;
}
