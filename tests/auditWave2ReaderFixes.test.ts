import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import JSZip from 'jszip';
import { JSDOM } from 'jsdom';
import type { Book, Chapter, GuestBlock, GuestTocItem, ReaderSettings } from '../src/types';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://ofu.lol/',
});

const g = globalThis as Record<string, unknown>;
dom.window.HTMLCanvasElement.prototype.getContext = (() => null) as unknown as typeof dom.window.HTMLCanvasElement.prototype.getContext;
g.window = dom.window;
g.document = dom.window.document;
g.DOMParser = dom.window.DOMParser;
g.Node = dom.window.Node;
g.NodeFilter = dom.window.NodeFilter;
g.Element = dom.window.Element;
g.HTMLElement = dom.window.HTMLElement;

const { computeChapterCanvasLayout } = await import('../src/lib/guestCanvasLayout');
const { PAGINATED_CANVAS_PAD_X, paintGuestPaginatedCanvas } = await import(
  '../src/lib/guestCanvasPages'
);
const { findCanvasItemIndexForQuery } = await import('../src/lib/readerSearchJump');
const {
  extractRangeTextExcludingRuby,
  extractTextExcludingRubyAnnotations,
} = await import('../src/lib/rubyText');
const { applyChapterDomHighlights } = await import('../src/lib/domHighlights');
const { parseDocxZip } = await import('../src/lib/docxParser');
const { findImageRelIds, parseDocxNoteMap } = await import('../src/lib/docxXml');
const { convertChapterToGuestBlocks } = await import('../src/lib/guestPackHtml');
const { LAZY_MEDIA_PLACEHOLDER_SRC, createLazyZipMediaController } = await import(
  '../src/lib/zipMediaCache'
);
const {
  GUEST_PREFETCH_MIN_REMAINING_TOKENS,
  runGuestMediaFetchQueue,
  shouldPrefetchNextGuestChapter,
} = await import('../src/lib/guestChapterStreamHelpers');

const BASE_SETTINGS: ReaderSettings = {
  theme: 'paper',
  font: 'serif',
  fontWeight: 'normal',
  fontSizePx: 18,
  lineHeight: 1.7,
  width: 'medium',
  textAlign: 'justify',
  paragraphIndent: true,
  paragraphSpacing: 'normal',
  layoutMode: 'scroll',
  sideTapNavigation: true,
  readingRuler: false,
  eyeBreakMinutes: 0,
  nightDimPercent: 0,
};

const DUMMY_BOOK: Book = {
  id: 'book-docx-test-1',
  title: 'DOCX Test',
  author: 'Tester',
  shelf: 'Test',
  file_type: 'docx',
  file_size: 1024,
  file_key: 'books/test.docx',
  cover_key: null,
  created_at: 1,
};

describe('Audit Wave 2 — Canvas Search Justify (#6), Image Aspect (#28) & Paginated Ruler (#30)', () => {
  it('tìm kiếm cụm từ có dấu cách trên Canvas căn đều (textAlign: justify) nhảy chính xác (#6)', () => {
    const blocks: GuestBlock[] = [
      {
        kind: 'p',
        spans: [
          {
            t: 'Trong tòa tháp ánh sáng mùa đông, Kirito và Asuna bước đi chậm rãi dọc theo hành lang dài bất tận phía trước.',
          },
        ],
      },
    ];
    const layout = computeChapterCanvasLayout({
      chapterTitle: 'Chương 1',
      chapterIndex: 0,
      totalChapters: 3,
      blocks,
      settings: BASE_SETTINGS,
      containerWidth: 360,
      imageSizes: new Map(),
    });

    const textLines = layout.items.filter(
      (it): it is Extract<typeof it, { kind: 'text-line' }> => it.kind === 'text-line',
    );
    assert.ok(textLines.length >= 2, 'Đoạn văn dài phải ngắt ít nhất 2 dòng để kích hoạt justify');
    // Kiểm chứng justifyLineFragments đã tách khoảng trắng thành toạ độ x trong fragments, còn plainText giữ đủ dấu cách
    const joinedJustifiedFragments = textLines[0].fragments.map((f) => f.text).join('');
    assert.equal(joinedJustifiedFragments.includes(' '), false);
    assert.ok(textLines[0].plainText?.includes(' '), 'Dòng justify phải lưu plainText giữ nguyên dấu cách');

    const hitIdx = findCanvasItemIndexForQuery(layout.items, 'Kirito và Asuna', 0);
    assert.ok(hitIdx >= 0, 'Phải tìm thấy cụm từ có dấu cách trên Canvas căn đều');
    assert.equal(layout.items[hitIdx].kind, 'text-line');
  });

  it('giữ đúng tỉ lệ ảnh nhỏ và thanh kẻ phân cảnh mảnh thay vì ép 120x90 (#28)', () => {
    const blocks: GuestBlock[] = [
      { kind: 'img', mediaIndex: 0, alt: 'icon' },
      { kind: 'img', mediaIndex: 1, alt: 'divider' },
      { kind: 'img', mediaIndex: 2, alt: 'large' },
    ];
    const imageSizes = new Map<number, { width: number; height: number }>([
      [0, { width: 48, height: 48 }],
      [1, { width: 400, height: 24 }],
      [2, { width: 1600, height: 1200 }],
    ]);
    const layout = computeChapterCanvasLayout({
      chapterTitle: 'Minh họa',
      chapterIndex: 0,
      totalChapters: 1,
      blocks,
      settings: BASE_SETTINGS,
      containerWidth: 600,
      imageSizes,
    });
    const imgs = layout.items.filter(
      (it): it is Extract<typeof it, { kind: 'image' }> => it.kind === 'image',
    );
    assert.equal(imgs.length, 3);
    assert.equal(imgs[0].drawWidth, 48);
    assert.equal(imgs[0].drawHeight, 48);
    assert.equal(imgs[1].drawWidth, 400);
    assert.equal(imgs[1].drawHeight, 24);
    assert.equal(imgs[2].drawWidth, 600);
    assert.equal(imgs[2].drawHeight, 450);
  });

  it('bật/tắt Thanh dẫn mắt ở Lật trang giữ cố định bề rộng canvas không tràn lề (#30)', () => {
    const fakeCanvas = {
      width: 0,
      height: 0,
      style: { width: '', height: '' },
      getContext: () => null,
    } as unknown as HTMLCanvasElement;

    paintGuestPaginatedCanvas({
      canvas: fakeCanvas,
      leftPage: null,
      rightPage: null,
      columnWidth: 320,
      columnGap: 0,
      pageHeight: 500,
      columns: 1,
      theme: 'paper',
      font: 'serif',
      watermarkLabel: 'Guest',
      bitmaps: new Map(),
      focusedTarget: null,
      padX: PAGINATED_CANVAS_PAD_X,
    });
    const widthOff = fakeCanvas.style.width;

    paintGuestPaginatedCanvas({
      canvas: fakeCanvas,
      leftPage: null,
      rightPage: null,
      columnWidth: 320,
      columnGap: 0,
      pageHeight: 500,
      columns: 1,
      theme: 'paper',
      font: 'serif',
      watermarkLabel: 'Guest',
      bitmaps: new Map(),
      focusedTarget: { col: 0, blockIndex: 1 },
      padX: PAGINATED_CANVAS_PAD_X,
    });
    const widthOn = fakeCanvas.style.width;

    assert.equal(widthOff, `${320 + PAGINATED_CANVAS_PAD_X * 2}px`);
    assert.equal(widthOn, widthOff);
  });
});

describe('Audit Wave 2 — Ruby/Block Spacing (#42) & Cross-Line/Paragraph Highlights (#10)', () => {
  it('chèn dấu cách qua <br> và ranh giới khối khi trích chữ thuần không gồm <rt>/<rp> (#42)', () => {
    const host = document.createElement('div');
    host.innerHTML =
      '<p>Đoạn một</p><p>Đoạn hai<br/>Dòng ba <ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby></p>';
    const text = extractTextExcludingRubyAnnotations(host).replace(/\s+/g, ' ').trim();
    assert.equal(text, 'Đoạn một Đoạn hai Dòng ba 漢字');
  });

  it('bôi đen vắt qua <br> và vắt qua 2 đoạn <p> đều tô sáng <mark> thành công (#10)', () => {
    const container = document.createElement('div');
    container.innerHTML =
      '<div class="reading-content"><p id="p1">Dòng thơ đầu<br/>Dòng thơ hai</p><p id="p2">Đoạn tiếp theo</p></div>';
    document.body.appendChild(container);
    try {
      const p1 = container.querySelector('#p1')!;
      const p2 = container.querySelector('#p2')!;

      // Trường hợp 1: chọn vắt qua <br>
      const rangeBr = document.createRange();
      rangeBr.setStart(p1.firstChild!, 0);
      rangeBr.setEnd(p1.lastChild!, (p1.lastChild!.nodeValue || '').length);
      const quoteBr = extractRangeTextExcludingRuby(rangeBr).replace(/\s+/g, ' ').trim();
      assert.equal(quoteBr, 'Dòng thơ đầu Dòng thơ hai');

      applyChapterDomHighlights(container, [
        {
          id: 'hl-br',
          bookId: 'b1',
          chapterId: 'ch1',
          chapterIndex: 0,
          chapterTitle: 'Ch1',
          quoteText: quoteBr,
          note: '',
          color: 'amber',
          locator: { blockIndex: 0, scrollRatio: 0 },
          createdAt: 1,
          updatedAt: 1,
        },
      ]);
      const brMarks = container.querySelectorAll('mark[data-hl-id="hl-br"]');
      assert.equal(brMarks.length, 2, 'Cả 2 dòng hai bên thẻ <br> phải được bọc <mark>');

      // Trường hợp 2: chọn vắt qua 2 thẻ <p>
      const rangePara = document.createRange();
      rangePara.setStart(p1.lastChild!, 0);
      rangePara.setEnd(p2.firstChild!, (p2.firstChild!.nodeValue || '').length);
      const quotePara = extractRangeTextExcludingRuby(rangePara).replace(/\s+/g, ' ').trim();
      assert.equal(quotePara, 'Dòng thơ hai Đoạn tiếp theo');

      applyChapterDomHighlights(container, [
        {
          id: 'hl-para',
          bookId: 'b1',
          chapterId: 'ch1',
          chapterIndex: 0,
          chapterTitle: 'Ch1',
          quoteText: quotePara,
          note: '',
          color: 'sky',
          locator: { blockIndex: 0, scrollRatio: 0 },
          createdAt: 1,
          updatedAt: 1,
        },
      ]);
      const paraMarks = container.querySelectorAll('mark[data-hl-id="hl-para"]');
      assert.equal(paraMarks.length, 2, 'Cả 2 đoạn <p> phải được bọc <mark>');
    } finally {
      container.remove();
    }
  });
});

describe('Audit Wave 2 — DOCX Ruby (#11), Multi-Paragraph Footnotes (#31) & TextBox Images (#43)', () => {
  it('giữ nguyên <w:r><w:ruby> và không lặp ảnh trong <w:txbxContent> (#11, #43)', async () => {
    const zip = new JSZip();
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
  <w:body>
    <w:p>
      <w:r><w:t>Thế giới </w:t></w:r>
      <w:r>
        <w:ruby>
          <w:rt><w:r><w:t>いせかい</w:t></w:r></w:rt>
          <w:rubyBase><w:r><w:t>異世界</w:t></w:r></w:rubyBase>
        </w:ruby>
      </w:r>
    </w:p>
    <w:p>
      <w:r>
        <w:drawing>
          <a:blip r:embed="rIdOuter"/>
          <w:txbxContent>
            <w:p>
              <w:r><w:t>Chú thích hộp</w:t></w:r>
              <w:r><w:drawing><a:blip r:embed="rIdInner"/></w:drawing></w:r>
            </w:p>
          </w:txbxContent>
        </w:drawing>
      </w:r>
    </w:p>
  </w:body>
</w:document>`;
    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdOuter" Target="media/outer.png"/>
  <Relationship Id="rIdInner" Target="media/inner.png"/>
</Relationships>`;

    const parsedDoc = new DOMParser().parseFromString(docXml, 'application/xml');
    const outerDrawing = Array.from(parsedDoc.getElementsByTagName('*')).find(
      (el) => el.localName === 'drawing',
    )!;
    assert.deepEqual(findImageRelIds(outerDrawing), ['rIdOuter']);

    zip.file('word/document.xml', docXml);
    zip.file('word/_rels/document.xml.rels', relsXml);
    zip.file('word/media/outer.png', new Uint8Array([137, 80, 78, 71]));
    zip.file('word/media/inner.png', new Uint8Array([137, 80, 78, 71]));

    const parsed = await parseDocxZip(zip, DUMMY_BOOK, { skipMediaBlobs: true });
    try {
      const ch = parsed.chapters[0];
      assert.ok(ch.content.includes('異世界'), 'Chữ gốc Kanji trong <w:r><w:ruby> phải được giữ');
      assert.ok(
        ch.content_html?.includes('<ruby>異世界<rp>(</rp><rt>いせかい</rt><rp>)</rp></ruby>'),
        'HTML phải xuất đủ thẻ <ruby> kèm <rt>',
      );
      const imgCount = (ch.content_html?.match(/<img\b/g) || []).length;
      assert.equal(imgCount, 2, 'Ảnh ngoài (1) + ảnh trong TextBox (1) = đúng 2 ảnh, không lặp');
    } finally {
      parsed.dispose();
    }
  });

  it('parseDocxNoteMap nối các đoạn <w:p> bằng \\n và bỏ qua <mc:Fallback> (#31)', () => {
    const notesXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
  <w:footnote w:type="separator" w:id="0"><w:p><w:r><w:t>---</w:t></w:r></w:p></w:footnote>
  <w:footnote w:id="1">
    <w:p><w:r><w:t>Đoạn chú thích 1.</w:t></w:r></w:p>
    <w:p>
      <mc:AlternateContent>
        <mc:Choice><w:r><w:t>Đoạn chú thích 2.</w:t></w:r></mc:Choice>
        <mc:Fallback><w:r><w:t>BẢN LẶP FALLBACK</w:t></w:r></mc:Fallback>
      </mc:AlternateContent>
    </w:p>
  </w:footnote>
</w:footnotes>`;
    const map = parseDocxNoteMap(notesXml, 'footnote');
    assert.equal(map.get('1'), 'Đoạn chú thích 1.\nĐoạn chú thích 2.');
    assert.equal(map.has('0'), false);
  });
});

describe('Audit Wave 2 — GuestPack HTML (#27), ZipMediaCache (#12, #25) & Guest Stream (#7, #24)', () => {
  it('gom các node inline liên tiếp trong container hỗn hợp và chèn dấu cách trong <td> (#27)', () => {
    const chapter: Chapter = {
      id: 'ch-mixed',
      book_id: 'b1',
      title: 'Chương thử',
      chapter_number: 1,
      content: '',
      content_html: `
        <div>Xin chào <em>thế giới</em>!<p>Đoạn kế tiếp</p></div>
        <table><tr><td><p>Name</p><p>HP: 100</p></td><td>MP<br/>50</td></tr></table>
      `,
    };
    const blocks = convertChapterToGuestBlocks(chapter, new Map(), new Map(), []);
    const texts = blocks.map((b) =>
      b.kind === 'p' ? b.spans.map((s) => s.t).join('') : '',
    );
    assert.deepEqual(texts, ['Xin chào thế giới!', 'Đoạn kế tiếp', 'Name HP: 100', 'MP 50']);
    const firstP = blocks[0];
    assert.equal(firstP.kind, 'p');
    if (firstP.kind === 'p') {
      assert.equal(firstP.spans.some((s) => s.t === 'thế giới' && s.i === 1), true);
    }
  });

  it('zipMediaCache không thu hồi nhầm ObjectURL chương đang xem khi job cũ xong trễ (#12) và thoát kẹt chương thuần ảnh hỏng (#25)', async () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    let urlSeq = 0;
    const revoked: string[] = [];
    URL.createObjectURL = () => `blob:test/${++urlSeq}`;
    URL.revokeObjectURL = (u: string) => {
      revoked.push(u);
    };

    try {
      let releaseSlowImg!: () => void;
      const slowGate = new Promise<void>((resolve) => {
        releaseSlowImg = resolve;
      });
      const fakeZip = {
        file: (path: string) => {
          if (path === 'img/ch0.jpg') {
            return {
              async: async () => {
                await slowGate;
                return new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
              },
            };
          }
          if (path === 'img/ch4.jpg') {
            return {
              async: async () => new Blob([new Uint8Array([4, 5, 6])], { type: 'image/jpeg' }),
            };
          }
          return null;
        },
      } as unknown as JSZip;

      const mkCh = (idx: number, imgPath?: string): Chapter => ({
        id: `ch-${idx}`,
        book_id: 'b1',
        title: `Ch ${idx}`,
        chapter_number: idx + 1,
        content: '',
        content_html: imgPath
          ? `<p><img src="${LAZY_MEDIA_PLACEHOLDER_SRC}" data-zip-path="${imgPath}" /></p>`
          : '<p>Text</p>',
      });

      const chapters: Chapter[] = [
        mkCh(0, 'img/ch0.jpg'),
        mkCh(1),
        mkCh(2),
        mkCh(3),
        mkCh(4, 'img/ch4.jpg'),
        {
          id: 'ch-broken',
          book_id: 'b1',
          title: 'Broken',
          chapter_number: 6,
          content: '',
          content_html: `<img src="${LAZY_MEDIA_PLACEHOLDER_SRC}" data-zip-path="img/missing.jpg" />`,
        },
      ];

      const ctrl = createLazyZipMediaController(fakeZip, undefined, { forceMobileMode: true });
      try {
        // Bắt đầu nạp ch0 (chậm), nhưng người dùng nhảy nhanh sang ch4 (xong trước)
        const p0 = ctrl.ensureChapterMedia(chapters, 0);
        const ch4 = await ctrl.ensureChapterMedia(chapters, 4);
        assert.ok(ch4?.content_html?.includes('blob:test/1'));

        // Job chậm của ch0 hoàn thành sau -> không được thu hồi ObjectURL của ch4 (chương đang xem!)
        releaseSlowImg();
        await p0;
        assert.equal(revoked.includes('blob:test/1'), false, 'Không được thu hồi ObjectURL chương đang xem (ch4)');
        assert.ok(chapters[4].content_html?.includes('blob:test/1'));
        assert.equal(revoked.includes('blob:test/2'), true, 'Ảnh chương xa (ch0) đã kết thúc phải được thu hồi');

        // Lỗi #25: chương thuần ảnh hỏng toàn bộ phải xuất placeholder sạch không còn data-zip-path=
        const brokenHydrated = await ctrl.ensureChapterMedia(chapters, 5);
        assert.ok(brokenHydrated?.content_html);
        assert.equal(brokenHydrated!.content_html!.includes('data-zip-path='), false);
        assert.equal(brokenHydrated!.content_html!.includes(LAZY_MEDIA_PLACEHOLDER_SRC), false);
      } finally {
        ctrl.dispose();
      }
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('prefetch chặn khi X-RateLimit-Remaining < 2.0 (#7) và hàng đợi ảnh dừng ngay bão 429 (#24)', async () => {
    const toc: GuestTocItem[] = [
      { id: 'c0', title: 'Ch 1', chapterNumber: 1 },
      { id: 'c1', title: 'Ch 2', chapterNumber: 2 },
    ];
    const baseInput = {
      chapterIndex: 0,
      scrollRatio: 0.85,
      tocChapters: toc,
      isCurrentChapterLocked: false,
      isLoadingCurrentChapter: false,
      hasCurrentChapterError: false,
      hasCurrentChapterData: true,
      isNextChapterCached: false,
      nowMs: 100_000,
      rateLimitCooldownUntilMs: 0,
      alreadyAttemptedForTarget: false,
    };
    assert.equal(
      shouldPrefetchNextGuestChapter({ ...baseInput, remainingRateLimitTokens: 1.5 }),
      null,
    );
    assert.equal(
      shouldPrefetchNextGuestChapter({
        ...baseInput,
        remainingRateLimitTokens: GUEST_PREFETCH_MIN_REMAINING_TOKENS,
      }),
      1,
    );
    assert.equal(
      shouldPrefetchNextGuestChapter({ ...baseInput, isNextChapterInFlight: true }),
      null,
    );

    // Kiểm chứng hàng đợi tải ảnh dừng ngay khi nhận 429 (không gửi đủ 10 request)
    const fetched: number[] = [];
    const bitmaps = new Map<number, { width: number; height: number; close: () => void }>();
    let rateLimitedCalled = 0;
    const controller = new AbortController();

    const outcome = await runGuestMediaFetchQueue({
      neededIndices: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      concurrency: 3,
      signal: controller.signal,
      isDisposed: () => false,
      hasBitmap: (idx) => bitmaps.has(idx),
      fetchBitmap: async (idx, sig) => {
        fetched.push(idx);
        if (idx === 1) {
          const err = new Error('Quá nhanh') as Error & { status?: number };
          err.status = 429;
          throw err;
        }
        await new Promise((r) => setTimeout(r, 15));
        if (sig.aborted) throw new Error('Aborted');
        return { width: 100, height: 100, close: () => undefined };
      },
      onBitmapLoaded: (idx, bmp) => {
        bitmaps.set(idx, bmp);
      },
      onRateLimited: () => {
        rateLimitedCalled += 1;
      },
      isAuthError: () => false,
      onAuthError: () => undefined,
    });

    assert.equal(rateLimitedCalled, 1);
    assert.ok(fetched.length <= 3, `Phải dừng ngay khi gặp 429, thực tế gọi ${fetched.length} ảnh`);
    assert.ok(outcome.failedIndices.includes(1));
    assert.ok(outcome.failedIndices.includes(9));
    assert.equal(outcome.rateLimitedMessage, 'Quá nhanh');
  });
});
