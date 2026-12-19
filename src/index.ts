#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { formatClientConfig, runDoctor } from './cli.js';
import { GetApiClient } from './client.js';
import { createGetApiMcpServer, SERVER_VERSION } from './server.js';

function printHelp() {
	process.stdout.write(
		[
			`getapi-mcp-server v${SERVER_VERSION}`,
			'',
			'Usage:',
			'  getapi-mcp-server                         Start MCP stdio server (default)',
			'  getapi-mcp-server doctor                  Check catalog, gateway, and API key health',
			'  getapi-mcp-server config [client]         Print exact setup snippet for your client',
			'    Options: --with-key  Include GETAPI_API_KEY placeholder',
			'             --global    Use global binary command instead of npx',
			'  getapi-mcp-server --version               Print version',
			'  getapi-mcp-server --help                  Show this help',
			'',
			'Docs: https://github.com/getapi-pro/getapi-mcp-server',
		].join('\n') + '\n',
	);
}

async function main() {
	const args = process.argv.slice(2);
	const first = args[0] ?? '';

	if (first === '--version' || first === '-v') {
		process.stdout.write(`${SERVER_VERSION}\n`);
		return;
	}
	if (first === '--help' || first === '-h') {
		printHelp();
		return;
	}

	if (first === 'config') {
		const clientArg = args.slice(1).find((a) => !a.startsWith('-')) ?? 'list';
		const withKey = args.includes('--with-key');
		const globalInstall = args.includes('--global');
		process.stdout.write(`${formatClientConfig(clientArg, { withKey, globalInstall })}\n`);
		return;
	}

	const client = new GetApiClient({
		apiKey: process.env.GETAPI_API_KEY,
		baseUrl: process.env.GETAPI_BASE_URL,
		catalogUrl: process.env.GETAPI_CATALOG_URL,
	});

	if (first === 'doctor') {
		const exitCode = await runDoctor(client);
		process.exitCode = exitCode;
		return;
	}

	const server = createGetApiMcpServer(client);
	const transport = new StdioServerTransport();
	await server.connect(transport);
}

main().catch((error) => {
	const message = error instanceof Error ? error.message : String(error);
	process.stderr.write(`[getapi-mcp-server] fatal: ${message}\n`);
	process.exit(1);
});
