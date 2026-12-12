import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://ofu.lol/',
});

const g = globalThis as Record<string, unknown>;
g.React = React;
g.window = dom.window;
g.document = dom.window.document;
g.HTMLElement = dom.window.HTMLElement;
g.localStorage = dom.window.localStorage;

const { useLibraryNavigationScroll } = await import('../src/hooks/useLibraryNavigationScroll');

describe('useLibraryNavigationScroll — Cuộn đầu trang khi mở bộ & khôi phục lưới khi quay lại', () => {
  it('đưa window về top=0 khi mở bộ truyện, đổi bộ, đổi tab và khôi phục vị trí lưới khi quay lại', () => {
    let currentScrollY = 0;
    const scrollCalls: number[] = [];
    Object.defineProperty(dom.window, 'scrollY', {
      configurable: true,
      get: () => currentScrollY,
    });
    dom.window.scrollTo = ((arg: ScrollToOptions | number, y?: number) => {
      const nextTop = typeof arg === 'number' ? (y ?? 0) : (arg?.top ?? 0);
      currentScrollY = nextTop;
      scrollCalls.push(nextTop);
    }) as typeof dom.window.scrollTo;
    dom.window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      cb(16);
      return 1;
    }) as typeof dom.window.requestAnimationFrame;
    dom.window.cancelAnimationFrame = (() => undefined) as typeof dom.window.cancelAnimationFrame;

    let api!: ReturnType<typeof useLibraryNavigationScroll>;
    function Harness() {
      api = useLibraryNavigationScroll({ onClearSelectionState: () => undefined });
      return null;
    }

    const host = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    flushSync(() => root.render(React.createElement(Harness)));

    // Chuyển sang Tab Thư viện -> cuộn về 0
    currentScrollY = 900;
    flushSync(() => api.setActiveTab('library'));
    assert.equal(api.activeTab, 'library');
    assert.equal(currentScrollY, 0);

    // Kéo xuống dưới trên lưới Thư viện rồi bấm vào bộ "trick or delete" -> phải về đầu trang (0)
    currentScrollY = 2400;
    flushSync(() => api.openLibraryShelf('trick or delete'));
    assert.equal(api.openedLibraryShelfKey, 'trick or delete');
    assert.equal(currentScrollY, 0);

    // Kéo xuống phần "Cùng gu đọc" trong trang bộ rồi bấm mở bộ khác -> lại về đầu trang (0)
    currentScrollY = 1850;
    flushSync(() => api.openLibraryShelf('mushoku tensei'));
    assert.equal(api.openedLibraryShelfKey, 'mushoku tensei');
    assert.equal(currentScrollY, 0);

    // Đổi tên bộ đang mở (setOpenedLibraryShelfKey trực tiếp, không qua openLibraryShelf) -> KHÔNG nhảy cuộn
    currentScrollY = 640;
    const callsBeforeRename = scrollCalls.length;
    flushSync(() => api.setOpenedLibraryShelfKey('mushoku tensei renamed'));
    assert.equal(scrollCalls.length, callsBeforeRename);
    assert.equal(currentScrollY, 640);

    // Bấm "Quay lại Thư viện" -> khôi phục đúng vị trí lưới 2400 trước đó
    flushSync(() => api.closeLibraryShelf());
    assert.equal(api.openedLibraryShelfKey, null);
    assert.equal(currentScrollY, 2400);

    // Đổi sang Tab Trang chủ -> về đầu trang (0)
    flushSync(() => api.setActiveTab('home'));
    assert.equal(api.activeTab, 'home');
    assert.equal(currentScrollY, 0);

    flushSync(() => root.unmount());
    host.remove();
  });
});
