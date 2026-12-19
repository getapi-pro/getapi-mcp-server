import fs from 'node:fs/promises';
import path from 'node:path';

export type MediaKind = 'image' | 'audio';

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

const IMAGE_MIME_BY_EXT: Record<string, string> = {
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.gif': 'image/gif',
};

const AUDIO_MIME_BY_EXT: Record<string, string> = {
	'.mp3': 'audio/mpeg',
	'.wav': 'audio/wav',
	'.m4a': 'audio/mp4',
	'.ogg': 'audio/ogg',
	'.flac': 'audio/flac',
	'.webm': 'audio/webm',
};

const SENSITIVE_DIR_SEGMENTS = new Set(['.ssh', '.aws', '.gnupg', '.kube']);

export function getAllowedWorkdir(explicit?: string): string | undefined {
	const raw = (explicit ?? process.env.GETAPI_ALLOWED_WORKDIR ?? '').trim();
	if (!raw) return undefined;
	return path.resolve(raw);
}

function isSensitiveSystemPath(rawPath: string, resolvedPath: string): boolean {
	const rawNorm = rawPath.trim().replace(/\\/g, '/').toLowerCase();
	const resNorm = resolvedPath.replace(/\\/g, '/').toLowerCase();
	const posixSensitive = /^\/(etc|proc|sys|dev|boot|root)(\/|$)/;
	const winSensitive = /^[a-z]:\/(windows|program files|program files \(x86\)|programdata)(\/|$)/;
	if (posixSensitive.test(rawNorm) || posixSensitive.test(resNorm)) {
		return true;
	}
	if (winSensitive.test(rawNorm) || winSensitive.test(resNorm)) {
		return true;
	}
	const segments = resNorm.split('/').filter(Boolean);
	for (const seg of segments) {
		if (SENSITIVE_DIR_SEGMENTS.has(seg)) return true;
	}
	return false;
}

export function validateSafeLocalPath(rawPath: string, allowedWorkdir?: string): string {
	const trimmed = rawPath.trim();
	if (!trimmed) {
		throw new Error('File path must not be empty');
	}
	if (trimmed.includes('\0')) {
		throw new Error('File path must not contain null bytes');
	}
	const resolved = path.resolve(trimmed);
	if (isSensitiveSystemPath(trimmed, resolved)) {
		throw new Error('Refusing to access sensitive system or credential directory');
	}
	const boundary = getAllowedWorkdir(allowedWorkdir);
	if (boundary) {
		const rel = path.relative(boundary, resolved);
		if (rel.startsWith('..') || path.isAbsolute(rel)) {
			throw new Error(
				`File path "${resolved}" is outside GETAPI_ALLOWED_WORKDIR ("${boundary}")`,
			);
		}
	}
	return resolved;
}

export async function readLocalMediaAsBase64(
	rawPath: string,
	kind: MediaKind,
	allowedWorkdir?: string,
): Promise<{
	bytes: Buffer;
	base64: string;
	mimeType: string;
	fileName: string;
	resolvedPath: string;
}> {
	const resolvedPath = validateSafeLocalPath(rawPath, allowedWorkdir);
	const ext = path.extname(resolvedPath).toLowerCase();
	const mimeMap = kind === 'image' ? IMAGE_MIME_BY_EXT : AUDIO_MIME_BY_EXT;
	const mimeType = mimeMap[ext];
	if (!mimeType) {
		const allowed = Object.keys(mimeMap).join(', ');
		throw new Error(`Unsupported ${kind} file extension "${ext || '(none)'}". Allowed: ${allowed}`);
	}

	const stat = await fs.stat(resolvedPath);
	if (!stat.isFile()) {
		throw new Error(`Path is not a regular file: "${resolvedPath}"`);
	}
	const maxBytes = kind === 'image' ? MAX_IMAGE_BYTES : MAX_AUDIO_BYTES;
	if (stat.size <= 0) {
		throw new Error(`File is empty: "${resolvedPath}"`);
	}
	if (stat.size > maxBytes) {
		const limitMb = Math.round(maxBytes / (1024 * 1024));
		throw new Error(
			`${kind === 'image' ? 'Image' : 'Audio'} file exceeds maximum size of ${limitMb} MB`,
		);
	}

	const bytes = await fs.readFile(resolvedPath);
	return {
		bytes,
		base64: bytes.toString('base64'),
		mimeType,
		fileName: path.basename(resolvedPath),
		resolvedPath,
	};
}

export async function writeLocalMediaFile(
	rawPath: string,
	bytes: Uint8Array,
	allowedWorkdir?: string,
): Promise<{ resolvedPath: string; sizeBytes: number }> {
	const resolvedPath = validateSafeLocalPath(rawPath, allowedWorkdir);
	await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
	await fs.writeFile(resolvedPath, bytes);
	return { resolvedPath, sizeBytes: bytes.byteLength };
}

export function isBlockedMediaHost(hostname: string): boolean {
	const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
	if (!host) return true;
	if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
	if (host === '::1' || host === '0.0.0.0' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
		return true;
	}
	const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
	if (ipv4Match) {
		const a = Number(ipv4Match[1]);
		const b = Number(ipv4Match[2]);
		if (a === 10 || a === 127 || a === 0) return true;
		if (a === 169 && b === 254) return true;
		if (a === 172 && b >= 16 && b <= 31) return true;
		if (a === 192 && b === 168) return true;
	}
	return false;
}
