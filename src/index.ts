#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { GetApiClient } from './client.js';
import { createGetApiMcpServer } from './server.js';

async function main() {
	const client = new GetApiClient({
		apiKey: process.env.GETAPI_API_KEY,
		baseUrl: process.env.GETAPI_BASE_URL,
		catalogUrl: process.env.GETAPI_CATALOG_URL,
	});
	const server = createGetApiMcpServer(client);
	const transport = new StdioServerTransport();
	await server.connect(transport);
}

main().catch((error) => {
	const message = error instanceof Error ? error.message : String(error);
	process.stderr.write(`[getapi-mcp-server] fatal: ${message}\n`);
	process.exit(1);
});
