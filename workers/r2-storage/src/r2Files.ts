import { type AuthContext, HttpError, requireOwner } from './auth';
import type { Env } from './booksDb';
import { applySecurityHeaders } from './securityHeaders';

export type ParsedRangeSyntax =
  | { kind: 'valid' }
  | { kind: 'unsatisfiable' }
  | { kind: 'ignore' };

export type ParsedByteRange =
  | { kind: 'valid'; start: number; length: number }
  | { kind: 'unsatisfiable' }
  | { kind: 'ignore' };

export function validateRangeHeaderSyntax(header: string): ParsedRangeSyntax {
  const trimmed = header.trim();
  if (!trimmed.toLowerCase().startsWith('bytes=')) return { kind: 'ignore' };
  const spec = trimmed.slice('bytes='.length).trim();
  if (!spec || spec.includes(',')) return { kind: 'ignore' };
  const match = spec.match(/^(\d*)-(\d*)$/);
  if (!match) return { kind: 'ignore' };
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return { kind: 'ignore' };

  if (!rawStart) {
    const suffix = Number(rawEnd);
    return Number.isSafeInteger(suffix) && suffix > 0
      ? { kind: 'valid' }
      : { kind: 'unsatisfiable' };
  }

  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start < 0) return { kind: 'unsatisfiable' };
  if (!rawEnd) return { kind: 'valid' };

  const end = Number(rawEnd);
  if (!Number.isSafeInteger(end) || end < start) return { kind: 'unsatisfiable' };
  return { kind: 'valid' };
}

export function parseSingleByteRange(header: string, totalSize: number): ParsedByteRange {
  const syntax = validateRangeHeaderSyntax(header);
  if (syntax.kind !== 'valid') return syntax;
  if (totalSize <= 0) return { kind: 'unsatisfiable' };

  const spec = header.trim().slice('bytes='.length).trim();
  const [, rawStart, rawEnd] = spec.match(/^(\d*)-(\d*)$/)!;

  if (!rawStart) {
    const suffix = Number(rawEnd);
    const length = Math.min(suffix, totalSize);
    return { kind: 'valid', start: totalSize - length, length };
  }

  const start = Number(rawStart);
  if (start >= totalSize) return { kind: 'unsatisfiable' };
  if (!rawEnd) {
    return { kind: 'valid', start, length: totalSize - start };
  }
  const end = Number(rawEnd);
  const clampedEnd = Math.min(end, totalSize - 1);
  return { kind: 'valid', start, length: clampedEnd - start + 1 };
}

function hasExplicitR2Range(range: R2Range | undefined): range is R2Range {
  if (!range || typeof range !== 'object') return false;
  return (
    ('offset' in range && typeof range.offset === 'number') ||
    ('length' in range && typeof range.length === 'number') ||
    ('suffix' in range && typeof range.suffix === 'number')
  );
}

export function resolveReturnedR2Range(
  r2Range: R2Range | undefined,
  totalSize: number,
): { kind: 'none' } | { kind: 'valid'; start: number; length: number } | { kind: 'unsatisfiable' } {
  if (!hasExplicitR2Range(r2Range)) return { kind: 'none' };
  if (totalSize <= 0) return { kind: 'unsatisfiable' };

  if ('suffix' in r2Range && typeof r2Range.suffix === 'number') {
    if (!Number.isFinite(r2Range.suffix) || r2Range.suffix <= 0) {
      return { kind: 'unsatisfiable' };
    }
    const length = Math.min(Math.floor(r2Range.suffix), totalSize);
    return { kind: 'valid', start: totalSize - length, length };
  }

  if ('offset' in r2Range && typeof r2Range.offset === 'number') {
    const start = Math.floor(r2Range.offset);
    if (!Number.isFinite(start) || start < 0 || start >= totalSize) {
      return { kind: 'unsatisfiable' };
    }
    const maxLen = totalSize - start;
    const length =
      'length' in r2Range && typeof r2Range.length === 'number'
        ? Math.min(Math.floor(r2Range.length), maxLen)
        : maxLen;
    if (!Number.isFinite(length) || length <= 0) return { kind: 'unsatisfiable' };
    return { kind: 'valid', start, length };
  }

  if ('length' in r2Range && typeof r2Range.length === 'number') {
    const length = Math.min(Math.floor(r2Range.length), totalSize);
    if (!Number.isFinite(length) || length <= 0) return { kind: 'unsatisfiable' };
    return { kind: 'valid', start: 0, length };
  }

  return { kind: 'none' };
}

function buildBaseFileHeaders(
  obj: R2Object,
  applyCors: (headers: Headers) => void,
): Headers {
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('ETag', obj.httpEtag);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', 'private, max-age=31536000, immutable');
  applySecurityHeaders(headers);
  applyCors(headers);
  return headers;
}

function buildUnsatisfiableResponse(
  obj: R2Object,
  applyCors: (headers: Headers) => void,
): Response {
  const headers = buildBaseFileHeaders(obj, applyCors);
  headers.set('Content-Range', `bytes */${obj.size}`);
  return new Response(null, { status: 416, headers });
}

export async function streamR2FileResponse(
  request: Request,
  pathname: string,
  env: Env,
  auth: AuthContext,
  applyCors: (headers: Headers) => void,
): Promise<Response> {
  let key = '';
  try {
    key = decodeURIComponent(pathname.slice('/api/files/'.length));
  } catch {
    throw new HttpError('Đường dẫn tệp không hợp lệ.', 400);
  }
  if (!key || key.includes('..') || (!key.startsWith('books/') && !key.startsWith('covers/'))) {
    throw new HttpError('Đường dẫn tệp không hợp lệ.', 400);
  }
  // Chốt chặn cứng D-028: Khách tuyệt đối không bao giờ tải được file sách gốc (.epub/.docx)
  if (key.startsWith('books/')) {
    requireOwner(auth);
  }

  // Với HEAD chỉ đọc metadata R2 (không kéo body) để tiết kiệm băng thông (vá M-6)
  if (request.method === 'HEAD') {
    const headObj = await env.BOOKS_BUCKET.head(key);
    if (!headObj) throw new HttpError('Không tìm thấy tệp trong R2.', 404);
    const headers = buildBaseFileHeaders(headObj, applyCors);
    headers.set('Content-Length', String(headObj.size));
    return new Response(null, { status: 200, headers });
  }

  // Lỗi #40: kiểm tra cú pháp Range trước khi gọi R2 để tránh R2 ném 500 với Range sai/vượt biên
  const rangeHeader = request.headers.get('Range');
  const ifRangeHeader = request.headers.get('If-Range');
  const rangeSyntax = rangeHeader ? validateRangeHeaderSyntax(rangeHeader) : null;

  if (rangeSyntax?.kind === 'unsatisfiable' && !ifRangeHeader) {
    const headObj = await env.BOOKS_BUCKET.head(key);
    if (!headObj) throw new HttpError('Không tìm thấy tệp trong R2.', 404);
    return buildUnsatisfiableResponse(headObj, applyCors);
  }

  const useR2Range = rangeSyntax?.kind === 'valid';
  let object: R2Object | R2ObjectBody | null;
  try {
    object = await env.BOOKS_BUCKET.get(
      key,
      useR2Range
        ? { range: request.headers, onlyIf: request.headers }
        : { onlyIf: request.headers },
    );
  } catch (err) {
    if (useR2Range && rangeHeader) {
      const headObj = await env.BOOKS_BUCKET.head(key);
      if (!headObj) throw new HttpError('Không tìm thấy tệp trong R2.', 404);
      if (parseSingleByteRange(rangeHeader, headObj.size).kind === 'unsatisfiable') {
        return buildUnsatisfiableResponse(headObj, applyCors);
      }
    }
    throw err;
  }

  if (!object) throw new HttpError('Không tìm thấy tệp trong R2.', 404);

  const headers = buildBaseFileHeaders(object, applyCors);

  if (!('body' in object) || !object.body) {
    const hasPreconditionFailure =
      Boolean(request.headers.get('If-Match')) ||
      Boolean(request.headers.get('If-Unmodified-Since'));
    return new Response(null, { status: hasPreconditionFailure ? 412 : 304, headers });
  }

  if (useR2Range && rangeHeader) {
    // Đối chiếu object.range do R2 thực sự trả về:
    // - Nếu If-Range không khớp nên R2 bỏ qua Range và trả nguyên tệp -> object.range rỗng -> trả 200.
    // - Nếu range vượt biên hoặc không thỏa mãn -> trả 416 kèm Content-Range: bytes */<size>.
    const resolved = resolveReturnedR2Range(object.range, object.size);
    if (resolved.kind === 'unsatisfiable') {
      await object.body.cancel().catch(() => undefined);
      return buildUnsatisfiableResponse(object, applyCors);
    }
    if (resolved.kind === 'valid') {
      const end = resolved.start + resolved.length - 1;
      headers.set('Content-Range', `bytes ${resolved.start}-${end}/${object.size}`);
      headers.set('Content-Length', String(resolved.length));
      return new Response(object.body, { status: 206, headers });
    }
    if (!ifRangeHeader && parseSingleByteRange(rangeHeader, object.size).kind === 'unsatisfiable') {
      await object.body.cancel().catch(() => undefined);
      return buildUnsatisfiableResponse(object, applyCors);
    }
  }

  headers.set('Content-Length', String(object.size));
  return new Response(object.body, { status: 200, headers });
}
