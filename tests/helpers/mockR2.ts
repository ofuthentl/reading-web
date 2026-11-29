import type { Env } from '../../workers/r2-storage/src/booksDb';

export interface MockR2Entry {
  key: string;
  size: number;
  uploaded: Date;
  bytes?: Uint8Array;
}

export function createMockR2Bucket(initial: MockR2Entry[] = [], pageSize = 1000) {
  const store = new Map<string, MockR2Entry>();
  for (const item of initial) store.set(item.key, item);
  let headCalls = 0;
  let listCalls = 0;

  return {
    store,
    get headCalls() {
      return headCalls;
    },
    get listCalls() {
      return listCalls;
    },
    async put(key: string, body: ReadableStream | ArrayBuffer | Uint8Array | string) {
      let bytes: Uint8Array;
      if (typeof body === 'string') bytes = new TextEncoder().encode(body);
      else if (body instanceof Uint8Array) bytes = body;
      else if (body instanceof ArrayBuffer) bytes = new Uint8Array(body);
      else bytes = new Uint8Array(await new Response(body).arrayBuffer());
      store.set(key, { key, size: bytes.byteLength, uploaded: new Date(), bytes });
      return { key, size: bytes.byteLength };
    },
    async get(key: string, opts?: { range?: { offset: number; length: number } }) {
      const item = store.get(key);
      if (!item) return null;
      const raw = item.bytes ?? new Uint8Array(item.size);
      const slice = opts?.range
        ? raw.subarray(opts.range.offset, opts.range.offset + opts.range.length)
        : raw;
      return {
        key: item.key,
        size: slice.byteLength,
        body: new Blob([slice]).stream(),
        async arrayBuffer() {
          return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
        },
      };
    },
    async head(key: string) {
      headCalls += 1;
      const item = store.get(key);
      return item ? { key: item.key, size: item.size, uploaded: item.uploaded } : null;
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) store.delete(k);
    },
    async list(options?: { limit?: number; cursor?: string }) {
      listCalls += 1;
      const all = Array.from(store.values()).sort((a, b) => a.key.localeCompare(b.key));
      const start = options?.cursor ? Number(options.cursor) || 0 : 0;
      const limit = Math.min(pageSize, options?.limit ?? pageSize);
      const slice = all.slice(start, start + limit);
      const nextIdx = start + slice.length;
      const truncated = nextIdx < all.length;
      return {
        objects: slice.map((it) => ({ key: it.key, size: it.size, uploaded: it.uploaded })),
        truncated,
        ...(truncated ? { cursor: String(nextIdx) } : {}),
      };
    },
  };
}

export function makeWorkerEnv(db: unknown, r2: unknown, overrides: Partial<Env> = {}): Env {
  return {
    DB: db,
    BOOKS_BUCKET: r2,
    APP_ORIGINS: 'https://ofu.lol',
    ACCESS_PASSCODE: 'owner-secret-2026',
    AUTH_SECRET: 'hmac-secret-2026',
    ...overrides,
  } as unknown as Env;
}

export async function gzipStringToBytes(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
