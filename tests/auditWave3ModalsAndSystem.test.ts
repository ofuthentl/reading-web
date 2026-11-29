import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { ReadingProgress } from '../src/types';
import { createMockD1Database } from './helpers/mockD1';
import { createMockR2Bucket, makeWorkerEnv } from './helpers/mockR2';

const WORKER_SCHEMA_SQL = readFileSync(
  resolve(process.cwd(), 'workers', 'r2-storage', 'schema.sql'),
  'utf8',
);

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://ofu.lol/',
});

const g = globalThis as Record<string, unknown>;
g.React = React;
g.window = dom.window;
g.document = dom.window.document;
g.HTMLElement = dom.window.HTMLElement;
g.Element = dom.window.Element;
g.Node = dom.window.Node;
g.KeyboardEvent = dom.window.KeyboardEvent;
g.localStorage = dom.window.localStorage;

const { HalfStarRatingControl } = await import('../src/components/HalfStarRatingControl');
const { buildLocalReaderActivityFallback } = await import('../src/lib/readingStreak');
const {
  parseSingleByteRange,
  resolveReturnedR2Range,
  streamR2FileResponse,
  validateRangeHeaderSyntax,
} = await import('../workers/r2-storage/src/r2Files');
const { clearLoginFailures, consumeLoginAttempt } = await import(
  '../workers/r2-storage/src/rateLimitDb'
);
const { default: worker } = await import('../workers/r2-storage/src/index');

describe('Audit Wave 3 — HalfStarRatingControl keyboard boundaries (#19)', () => {
  function mountRating(value: number | null) {
    const host = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(host);
    const changes: number[] = [];
    const root = createRoot(host);
    flushSync(() => {
      root.render(
        React.createElement(HalfStarRatingControl, {
          value,
          onChange: (next: number) => changes.push(next),
        }),
      );
    });
    const slider = host.querySelector<HTMLElement>('[role="slider"]');
    assert.ok(slider, 'slider element must render');
    const press = (key: string) => {
      flushSync(() => {
        slider.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      });
    };
    const cleanup = () => {
      flushSync(() => root.unmount());
      host.remove();
    };
    return { changes, press, cleanup };
  }

  it('bấm ArrowRight/ArrowUp/End ở 5.0★ và Home ở 0.5★ không gửi trùng giá trị làm gỡ đánh giá', () => {
    const atMax = mountRating(5);
    try {
      atMax.press('ArrowRight');
      atMax.press('ArrowUp');
      atMax.press('End');
      assert.deepEqual(atMax.changes, [], 'không được gọi onChange khi đã ở biên 5.0★');

      atMax.press('ArrowLeft');
      assert.deepEqual(atMax.changes, [4.5]);
      atMax.press('Backspace');
      assert.deepEqual(atMax.changes, [4.5, 5], 'phím Backspace chủ động vẫn cho phép gỡ đánh giá');
    } finally {
      atMax.cleanup();
    }

    const atMin = mountRating(0.5);
    try {
      atMin.press('Home');
      assert.deepEqual(atMin.changes, [], 'bấm Home ở 0.5★ không được gửi trùng 0.5 làm gỡ đánh giá');

      atMin.press('ArrowRight');
      assert.deepEqual(atMin.changes, [1]);
      atMin.press('ArrowLeft');
      assert.deepEqual(atMin.changes, [1, 0.5], 'ArrowLeft ở 0.5★ vẫn cho phép hạ về 0★');
    } finally {
      atMin.cleanup();
    }

    const atEmpty = mountRating(null);
    try {
      atEmpty.press('Home');
      atEmpty.press('End');
      atEmpty.press('ArrowRight');
      assert.deepEqual(atEmpty.changes, [0.5, 5, 0.5]);
    } finally {
      atEmpty.cleanup();
    }
  });
});

describe('Audit Wave 3 — readingStreak buildLocalReaderActivityFallback (#46)', () => {
  it('lọc yearReadingSeconds và yearActiveDays đúng năm hiện tại UTC+7, không cộng ngày năm ngoái', () => {
    dom.window.localStorage.setItem(
      'ofu-local-daily-reading-v1',
      JSON.stringify({
        '2026-12-28': 1800,
        '2026-12-31': 1200,
        '2027-01-02': 600,
        '2027-01-05': 900,
      }),
    );

    const progress: Record<string, ReadingProgress> = {
      'b-old': {
        bookId: 'b-old',
        percent: 50,
        chapterIndex: 2,
        scrollRatio: 0.4,
        readingSeconds: 2000,
        updatedAt: Date.parse('2026-12-20T04:00:00Z'), // 2026-12-20 11:00 UTC+7
      },
      'b-new': {
        bookId: 'b-new',
        percent: 25,
        chapterIndex: 1,
        scrollRatio: 0.2,
        readingSeconds: 500,
        updatedAt: Date.parse('2027-01-06T04:00:00Z'), // 2027-01-06 11:00 UTC+7
      },
    };

    try {
      // Mốc 2027-01-10 12:00 UTC+7
      const report = buildLocalReaderActivityFallback(progress, Date.parse('2027-01-10T05:00:00Z'));
      assert.equal(report.readingSeconds90d, 4500);
      assert.equal(report.activeDays90d, 6);
      assert.equal(report.yearReadingSeconds, 1500);
      assert.equal(report.yearActiveDays, 3);
      assert.equal(report.monthReadingSeconds, 1500);
      assert.equal(report.monthActiveDays, 3);
    } finally {
      dom.window.localStorage.removeItem('ofu-local-daily-reading-v1');
    }
  });
});

describe('Audit Wave 3 — r2Files Range validation, 416 & If-Range mismatch (#40)', () => {
  const payload = new Uint8Array(100);
  for (let i = 0; i < 100; i += 1) payload[i] = i;
  const ETAG = '"etag-v1"';

  function createRangeAwareR2() {
    let getCalls = 0;
    let lastGetOpts: Record<string, unknown> | undefined;
    const baseMeta = {
      key: 'books/test.epub',
      size: payload.byteLength,
      httpEtag: ETAG,
      uploaded: new Date('2026-11-29T00:00:00Z'),
      writeHttpMetadata(headers: Headers) {
        headers.set('Content-Type', 'application/epub+zip');
      },
    };

    const bucket = {
      get getCalls() {
        return getCalls;
      },
      get lastGetOpts() {
        return lastGetOpts;
      },
      async head(key: string) {
        if (key !== baseMeta.key) return null;
        return baseMeta;
      },
      async get(key: string, opts?: { range?: Headers; onlyIf?: Headers }) {
        getCalls += 1;
        lastGetOpts = opts;
        if (key !== baseMeta.key) return null;

        const rangeHeader = opts?.range?.get('Range');
        const ifRange = opts?.range?.get('If-Range');
        if (rangeHeader) {
          if (ifRange && ifRange !== ETAG) {
            // If-Range không khớp -> R2 trả nguyên tệp không gắn object.range
            return {
              ...baseMeta,
              range: undefined,
              body: new Blob([payload]).stream(),
            };
          }
          const parsed = parseSingleByteRange(rangeHeader, payload.byteLength);
          if (parsed.kind === 'unsatisfiable') {
            throw new Error('The requested range is not satisfiable (10039)');
          }
          if (parsed.kind === 'valid') {
            const slice = payload.subarray(parsed.start, parsed.start + parsed.length);
            return {
              ...baseMeta,
              range: { offset: parsed.start, length: parsed.length },
              body: new Blob([slice]).stream(),
            };
          }
        }

        return {
          ...baseMeta,
          range: undefined,
          body: new Blob([payload]).stream(),
        };
      },
    };
    return bucket;
  }

  const ownerAuth = {
    role: 'owner' as const,
    userId: 'owner',
    expiresAt: Date.now() + 60_000,
    tokenSignature: 'sig',
  };

  it('validateRangeHeaderSyntax, parseSingleByteRange & resolveReturnedR2Range xử lý chuẩn biên', () => {
    assert.deepEqual(validateRangeHeaderSyntax('bytes=0-9'), { kind: 'valid' });
    assert.deepEqual(validateRangeHeaderSyntax('bytes=20-10'), { kind: 'unsatisfiable' });
    assert.deepEqual(validateRangeHeaderSyntax('bytes=-0'), { kind: 'unsatisfiable' });
    assert.deepEqual(validateRangeHeaderSyntax('bytes=0-5, 10-15'), { kind: 'ignore' });
    assert.deepEqual(validateRangeHeaderSyntax('items=0-5'), { kind: 'ignore' });
    assert.deepEqual(parseSingleByteRange('bytes=500-600', 100), { kind: 'unsatisfiable' });
    assert.deepEqual(parseSingleByteRange('bytes=-15', 100), { kind: 'valid', start: 85, length: 15 });
    assert.deepEqual(resolveReturnedR2Range(undefined, 100), { kind: 'none' });
    assert.deepEqual(resolveReturnedR2Range({ suffix: 10 }, 100), { kind: 'valid', start: 90, length: 10 });
  });

  it('trả 416 kèm Content-Range chuẩn khi Range lỗi/vượt biên và trả 200 khi If-Range không khớp', async () => {
    const r2 = createRangeAwareR2();
    const env = makeWorkerEnv(null, r2);
    const noopCors = () => undefined;

    // 1. Cú pháp unsatisfiable (end < start): chặn trước khi gọi R2.get -> 416
    const resReversed = await streamR2FileResponse(
      new Request('https://api.ofu.lol/api/files/books/test.epub', {
        headers: { Range: 'bytes=50-10' },
      }),
      '/api/files/books/test.epub',
      env,
      ownerAuth,
      noopCors,
    );
    assert.equal(resReversed.status, 416);
    assert.equal(resReversed.headers.get('Content-Range'), 'bytes */100');
    assert.equal(r2.getCalls, 0, 'không được gọi BOOKS_BUCKET.get với Range end < start');

    // 2. Range vượt biên (500-600 trên tệp 100 byte) khiến R2 ném lỗi -> trả 416 sạch thay vì 500
    const resOob = await streamR2FileResponse(
      new Request('https://api.ofu.lol/api/files/books/test.epub', {
        headers: { Range: 'bytes=500-600' },
      }),
      '/api/files/books/test.epub',
      env,
      ownerAuth,
      noopCors,
    );
    assert.equal(resOob.status, 416);
    assert.equal(resOob.headers.get('Content-Range'), 'bytes */100');

    // 3. If-Range không khớp -> R2 trả nguyên tệp (object.range undefined) -> phải trả 200 đủ 100 byte
    const resMismatch = await streamR2FileResponse(
      new Request('https://api.ofu.lol/api/files/books/test.epub', {
        headers: { Range: 'bytes=10-19', 'If-Range': '"stale-etag"' },
      }),
      '/api/files/books/test.epub',
      env,
      ownerAuth,
      noopCors,
    );
    assert.equal(resMismatch.status, 200);
    assert.equal(resMismatch.headers.get('Content-Length'), '100');
    assert.equal(resMismatch.headers.get('Content-Range'), null);
    assert.equal((await resMismatch.arrayBuffer()).byteLength, 100);

    // 4. Range hợp lệ + If-Range khớp -> trả 206 đúng 10 byte
    const resPartial = await streamR2FileResponse(
      new Request('https://api.ofu.lol/api/files/books/test.epub', {
        headers: { Range: 'bytes=10-19', 'If-Range': ETAG },
      }),
      '/api/files/books/test.epub',
      env,
      ownerAuth,
      noopCors,
    );
    assert.equal(resPartial.status, 206);
    assert.equal(resPartial.headers.get('Content-Range'), 'bytes 10-19/100');
    assert.equal(resPartial.headers.get('Content-Length'), '10');
    assert.deepEqual(Array.from(new Uint8Array(await resPartial.arrayBuffer())), [
      10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
    ]);

    // 5. Range sai cú pháp -> bỏ qua không truyền range xuống R2, trả 200 nguyên tệp
    const resMalformed = await streamR2FileResponse(
      new Request('https://api.ofu.lol/api/files/books/test.epub', {
        headers: { Range: 'bytes=abc-def' },
      }),
      '/api/files/books/test.epub',
      env,
      ownerAuth,
      noopCors,
    );
    assert.equal(resMalformed.status, 200);
    assert.equal(r2.lastGetOpts?.range, undefined);
  });
});

describe('Audit Wave 3 — rateLimitDb login_ip_locked deferred alert (#39)', () => {
  it('không gọi onIpLocked ở lượt chạm ngưỡng trước khi xác thực thất bại; lần 5 nhập đúng không bắn webhook', async () => {
    const mockDb = createMockD1Database(WORKER_SCHEMA_SQL);
    const db = mockDb as unknown as D1Database;
    const originalFetch = globalThis.fetch;

    try {
      // A. Kiểm tra trực tiếp consumeLoginAttempt
      const immediateAlerts: unknown[] = [];
      for (let i = 0; i < 4; i += 1) {
        const res = await consumeLoginAttempt(db, '198.51.100.10', (info) =>
          immediateAlerts.push(info),
        );
        assert.equal(res.pendingLockAlert, null);
      }
      assert.equal(immediateAlerts.length, 0);

      // Lượt thứ 5 chạm ngưỡng khoá: KHÔNG gọi onIpLocked ngay, mà trả pendingLockAlert
      const fifth = await consumeLoginAttempt(db, '198.51.100.10', (info) =>
        immediateAlerts.push(info),
      );
      assert.equal(immediateAlerts.length, 0, 'lượt thứ 5 không được bắn onIpLocked trước khi kiểm tra passcode');
      assert.ok(fifth.pendingLockAlert && fifth.pendingLockAlert.failCount === 5);

      // Lượt thứ 6 khi IP đã bị khoá sẵn -> gọi onIpLocked ngay và ném 429
      await assert.rejects(
        () => consumeLoginAttempt(db, '198.51.100.10', (info) => immediateAlerts.push(info)),
        (err: { status?: number }) => err?.status === 429,
      );
      assert.equal(immediateAlerts.length, 1);
      await clearLoginFailures(db, '198.51.100.10');

      // B. Kiểm tra end-to-end qua POST /api/auth/login với webhook Discord giả lập
      const webhookCalls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.includes('discord.com/api/webhooks/')) {
          webhookCalls.push(String(init?.body ?? ''));
          return new Response(null, { status: 204 });
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      const env = makeWorkerEnv(mockDb, createMockR2Bucket(), {
        DISCORD_ADMIN_ALERT_WEBHOOK_URL: 'https://discord.com/api/webhooks/123456/secret-token',
      });
      const pendingTasks: Promise<unknown>[] = [];
      const ctx = {
        waitUntil(promise: Promise<unknown>) {
          pendingTasks.push(promise);
        },
        passThroughOnException() {},
      } as unknown as ExecutionContext;

      const sendLogin = (ip: string, passcode: string) =>
        worker.fetch(
          new Request('https://api.ofu.lol/api/auth/login', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'CF-Connecting-IP': ip,
              Origin: 'https://ofu.lol',
            },
            body: JSON.stringify({ passcode }),
          }),
          env,
          ctx,
        );

      // IP A: sai 4 lần, lần thứ 5 nhập ĐÚNG -> đăng nhập 200, KHÔNG bắn webhook báo giả
      for (let i = 0; i < 4; i += 1) {
        const r = await sendLogin('198.51.100.21', 'wrong-pass');
        assert.equal(r.status, 401);
      }
      const okFifth = await sendLogin('198.51.100.21', 'owner-secret-2026');
      assert.equal(okFifth.status, 200);
      await Promise.allSettled(pendingTasks);
      assert.equal(webhookCalls.length, 0, 'lần thứ 5 nhập đúng mật khẩu tuyệt đối không bắn cảnh báo giả');

      // IP B: sai đủ 5 lần -> lần thứ 5 thất bại 401 VÀ bắn đúng 1 webhook login_ip_locked
      for (let i = 0; i < 5; i += 1) {
        const r = await sendLogin('198.51.100.22', 'wrong-pass');
        assert.equal(r.status, 401);
      }
      await Promise.allSettled(pendingTasks);
      assert.equal(webhookCalls.length, 1, 'lần thứ 5 nhập sai phải bắn cảnh báo khoá IP');
      assert.ok(webhookCalls[0].includes('Khóa tạm IP') || webhookCalls[0].includes('login') || webhookCalls[0].includes('5'));
    } finally {
      globalThis.fetch = originalFetch;
      mockDb.close();
    }
  });
});

describe('Audit Wave 3 — Service Worker (#38) & Miku CSS cursors (#49)', () => {
  it('public/sw.js dùng no-cache cho index.html, không abort khi chưa có cache và StaleWhileRevalidate cho tệp gốc', () => {
    const sw = readFileSync(resolve(process.cwd(), 'public', 'sw.js'), 'utf8');
    assert.ok(sw.includes("fetch(req, { cache: 'no-cache' })"));
    assert.ok(sw.includes('const cached = await caches.match(indexKey);'));
    assert.ok(sw.includes('if (!cached)'));
    assert.ok(sw.includes('event.waitUntil(networkUpdate)'));
  });

  it('reader.css và bookshelf.css dùng biến --cursor-* để không đè con trỏ Miku tĩnh (#49)', () => {
    const readerCss = readFileSync(resolve(process.cwd(), 'src', 'styles', 'reader.css'), 'utf8');
    const bookshelfCss = readFileSync(resolve(process.cwd(), 'src', 'styles', 'bookshelf.css'), 'utf8');
    const cursorsCss = readFileSync(resolve(process.cwd(), 'src', 'styles', 'cursors.css'), 'utf8');
    assert.ok(!readerCss.includes('cursor: zoom-in;'));
    assert.ok(!readerCss.includes('cursor: pointer;'));
    assert.ok(!bookshelfCss.includes('cursor: pointer;'));
    assert.ok(readerCss.includes('var(--cursor-precision, zoom-in)'));
    assert.ok(bookshelfCss.includes('var(--cursor-pointer, pointer)'));
    assert.ok(cursorsCss.includes('.book-slot'));
    assert.ok(cursorsCss.includes('.reading-content svg image'));
  });
});
