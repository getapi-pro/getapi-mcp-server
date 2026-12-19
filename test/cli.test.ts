import { describe, expect, it } from 'vitest';
import { formatClientConfig, SUPPORTED_CLIENTS } from '../src/cli.js';

describe('formatClientConfig', () => {
	it('covers all 10 supported clients cleanly', () => {
		expect(SUPPORTED_CLIENTS).toHaveLength(10);
		for (const client of SUPPORTED_CLIENTS) {
			const text = formatClientConfig(client);
			expect(text.length).toBeGreaterThan(40);
			expect(text).not.toMatch(/utm_source=/i);
		}
	});

	it('renders native OpenCode, Codex TOML, VS Code, and Cherry Studio formats', () => {
		const opencode = formatClientConfig('opencode', { withKey: true });
		expect(opencode).toContain('"type": "local"');
		expect(opencode).toContain('"command": [');
		expect(opencode).toContain('{env:GETAPI_API_KEY}');

		const codex = formatClientConfig('codex', { withKey: true });
		expect(codex).toContain('codex mcp add getapi --env GETAPI_API_KEY=');
		expect(codex).toContain('[mcp_servers.getapi]');

		const vscode = formatClientConfig('vscode', { withKey: true });
		expect(vscode).toContain('"servers"');
		expect(vscode).toContain('${input:getapi_api_key}');

		const cherry = formatClientConfig('cherry-studio');
		expect(cherry).toContain('Type: STDIO');
		expect(cherry).toContain('Command: npx');
	});

	it('supports --global and rejects unknown client names', () => {
		const globalCursor = formatClientConfig('cursor', { globalInstall: true });
		expect(globalCursor).toContain('"command": "getapi-mcp-server"');
		expect(() => formatClientConfig('unknown-app')).toThrow(/Unknown client/i);
	});
});
