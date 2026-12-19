import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
	isBlockedMediaHost,
	readLocalMediaAsBase64,
	validateSafeLocalPath,
	writeLocalMediaFile,
} from '../src/fs-utils.js';

const tempDirs: string[] = [];

async function makeTempDir() {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'getapi-mcp-fs-'));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		await fs.rm(dir, { recursive: true, force: true });
	}
});

describe('fs-utils safety boundaries', () => {
	it('blocks sensitive system and credential paths without blocking normal project paths', () => {
		expect(() => validateSafeLocalPath('/home/user/.ssh/id_rsa')).toThrow(/sensitive/i);
		expect(() => validateSafeLocalPath('/home/user/.aws/credentials')).toThrow(/sensitive/i);
		expect(() => validateSafeLocalPath('/etc/passwd')).toThrow(/sensitive/i);
		expect(() => validateSafeLocalPath('C:\\Windows\\System32\\config')).toThrow(/sensitive/i);
		expect(() => validateSafeLocalPath('bad\0path.png')).toThrow(/null/i);
		expect(validateSafeLocalPath('D:\\dev\\my-app\\banner.png')).toMatch(/banner\.png$/i);
	});

	it('enforces GETAPI_ALLOWED_WORKDIR sandbox when provided', async () => {
		const workdir = await makeTempDir();
		const inside = path.join(workdir, 'out.png');
		expect(validateSafeLocalPath(inside, workdir)).toBe(path.resolve(inside));
		const outside = path.join(path.dirname(workdir), 'outside.png');
		expect(() => validateSafeLocalPath(outside, workdir)).toThrow(/GETAPI_ALLOWED_WORKDIR/);
	});

	it('reads valid images/audio and writes media safely', async () => {
		const workdir = await makeTempDir();
		const imgPath = path.join(workdir, 'sub', 'sample.png');
		const saved = await writeLocalMediaFile(imgPath, Buffer.from([137, 80, 78, 71]), workdir);
		expect(saved.sizeBytes).toBe(4);

		const readBack = await readLocalMediaAsBase64(imgPath, 'image', workdir);
		expect(readBack.mimeType).toBe('image/png');
		expect(readBack.base64).toBe(Buffer.from([137, 80, 78, 71]).toString('base64'));

		const txtPath = path.join(workdir, 'notes.txt');
		await fs.writeFile(txtPath, 'hello');
		await expect(readLocalMediaAsBase64(txtPath, 'image', workdir)).rejects.toThrow(/extension/i);
		await expect(readLocalMediaAsBase64(txtPath, 'audio', workdir)).rejects.toThrow(/extension/i);
	});

	it('blocks private and loopback media download hosts', () => {
		expect(isBlockedMediaHost('localhost')).toBe(true);
		expect(isBlockedMediaHost('127.0.0.1')).toBe(true);
		expect(isBlockedMediaHost('169.254.169.254')).toBe(true);
		expect(isBlockedMediaHost('10.0.0.5')).toBe(true);
		expect(isBlockedMediaHost('192.168.1.10')).toBe(true);
		expect(isBlockedMediaHost('media.getapi.pro')).toBe(false);
	});
});
