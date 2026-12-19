import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');

describe('package, MCP Registry manifest, and docs integrity', () => {
	it('keeps package.json mcpName and server.json strictly aligned', () => {
		const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
		const manifest = JSON.parse(fs.readFileSync(path.join(root, 'server.json'), 'utf8'));

		expect(pkg.name).toBe('getapi-mcp-server');
		expect(pkg.version).toBe('0.2.0');
		expect(pkg.mcpName).toBe(manifest.name);
		expect(pkg.version).toBe(manifest.version);
		expect(manifest.description.length).toBeGreaterThanOrEqual(1);
		expect(manifest.description.length).toBeLessThanOrEqual(100);
		expect(manifest.title.length).toBeLessThanOrEqual(100);
		expect(manifest.packages[0].identifier).toBe(pkg.name);
		expect(manifest.packages[0].version).toBe(pkg.version);
		expect(manifest.packages[0].registryType).toBe('npm');
		expect(manifest.packages[0].transport.type).toBe('stdio');
	});

	it('contains zero UTM parameters, zero Unicode arrows, and neutral Chinese wording', () => {
		for (const file of ['package.json', 'server.json', 'README.md', 'README.zh-CN.md', 'CHANGELOG.md']) {
			const text = fs.readFileSync(path.join(root, file), 'utf8');
			expect(text).not.toMatch(/utm_source=/i);
			expect(text).not.toMatch(/[\u2190-\u21FF\u2794-\u27BE]/);
			expect(text).not.toMatch(/海外|国内/);
		}
	});
});
