import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Book } from '../src/types';
import {
  buildShelfAuthorContext,
  cleanAuthorCandidate,
  isNonAuthorMetadataNoise,
  isReleaseMetadataNoise,
  splitNormalizedAuthors,
  stripCjkFromAuthor,
} from '../src/lib/authorHeuristics';
import {
  extractBookPartOrder,
  getBookSortTitle,
  getDisplayAuthor,
  groupBooksIntoShelves,
  sortBooksByTitle,
} from '../src/lib/bookMetadata';
import { pickShelfCoverBook } from '../src/lib/shelfSummary';
import {
  bookDuplicateKey,
  extractSeriesName,
  normalizeBookTitleDuplicateKey,
  parseFileMetadata,
} from '../src/lib/seriesShelfExtractor';
import { isVolumeOrSubtitleSegment, titleEndsWithBareVolume } from '../src/lib/shelfPlacement';
import {
  inferBatchCommonShelf,
  resolveShelfConsistentAuthor,
  resolveUploadShelfPlan,
} from '../src/lib/shelfUploadPlanner';

function makeBook(overrides: Partial<Book> & Pick<Book, 'id' | 'title'>): Book {
  return {
    author: 'Không rõ tác giả',
    shelf: 'Kho chưa phân loại',
    description: null,
    cover_color: '#4338ca',
    cover_key: null,
    file_key: `books/${overrides.id}.epub`,
    file_type: 'epub',
    file_size: 100_000,
    cover_size: 10_000,
    created_at: '2026-11-25T00:00:00.000Z',
    ...overrides,
  };
}

describe('authorHeuristics, seriesShelfExtractor, shelfPlacement & shelfUploadPlanner (D-044 / Phase 1.3)', () => {
  it('tách rạch ròi rác nhóm dịch ([Hako], Sonako, Calibre, Full) khỏi phụ đề tập hợp lệ (?!…:, chữ số)', () => {
    assert.equal(isReleaseMetadataNoise('[Hako]'), true);
    assert.equal(isReleaseMetadataNoise('Sonako'), true);
    assert.equal(isReleaseMetadataNoise('Calibre'), true);
    assert.equal(isReleaseMetadataNoise('Full'), true);

    assert.equal(isReleaseMetadataNoise('Ai Là Kẻ Phản Bội?!'), false);
    assert.equal(isNonAuthorMetadataNoise('Ai Là Kẻ Phản Bội?!'), true);
    assert.equal(isReleaseMetadataNoise('2024 Định Mệnh'), false);
    assert.equal(isNonAuthorMetadataNoise('2024 Định Mệnh'), true);

    const parsed1 = parseFileMetadata('Eighty Six - Tập 1 - Ai Là Kẻ Phản Bội?! - [Hako].epub');
    assert.equal(parsed1.title, 'Eighty Six - Tập 1 - Ai Là Kẻ Phản Bội?!');
    assert.equal(parsed1.author, 'Không rõ tác giả');
    assert.equal(parsed1.shelf, 'Eighty Six');

    const parsed2 = parseFileMetadata('Unnamed Memory - Tập 2 - Phù Thủy Trăng Xanh - Furumiya Kuji - Sonako.epub');
    assert.equal(parsed2.title, 'Unnamed Memory - Tập 2 - Phù Thủy Trăng Xanh');
    assert.equal(parsed2.author, 'Furumiya Kuji');
    assert.equal(parsed2.shelf, 'Unnamed Memory');
  });

  it('không cắt nhầm tiêu đề tiếng Anh ("Man I", "Book a", "Part a") nhưng vẫn nhận diện đúng số tập', () => {
    assert.equal(extractSeriesName('Man I Love This'), null);
    assert.equal(extractSeriesName('Book a Table'), null);
    assert.equal(extractSeriesName('Part a Story'), null);
    assert.equal(isVolumeOrSubtitleSegment('Book a'), false);
    assert.equal(isVolumeOrSubtitleSegment('Man I'), false);

    assert.equal(extractSeriesName('Unnamed Memory I'), 'Unnamed Memory');
    assert.equal(extractSeriesName('Sword Art Online - Vol. 2'), 'Sword Art Online');
    assert.equal(extractSeriesName('The Beginning - Book II'), 'The Beginning');
  });

  it('bảo toàn đồng tác giả ("A" đi cùng "A, B") và fallback kệ trống về "kho chưa phân loại"', () => {
    assert.deepEqual(splitNormalizedAuthors('Furumiya Kuji, chibi'), ['Furumiya Kuji', 'chibi']);
    assert.deepEqual(splitNormalizedAuthors('Reki Kawahara & abec'), ['Reki Kawahara', 'abec']);
    assert.deepEqual(splitNormalizedAuthors('Nguyễn A và Trần B'), ['Nguyễn A', 'Trần B']);

    const books = [
      makeBook({ id: 'b1', title: 'Unnamed Memory - Tập 1', author: 'Furumiya Kuji', shelf: 'Unnamed Memory' }),
      makeBook({ id: 'b2', title: 'Unnamed Memory - Tập 2', author: 'Furumiya Kuji, chibi', shelf: 'Unnamed Memory' }),
      makeBook({ id: 'b3', title: 'Sách Lẻ 1', author: 'Nguyễn Nhật Ánh', shelf: '' }),
      makeBook({ id: 'b4', title: 'Sách Lẻ 2', author: 'Haruki Murakami', shelf: '' }),
    ];
    const ctx = buildShelfAuthorContext(books, getDisplayAuthor, titleEndsWithBareVolume);
    assert.equal(ctx.get('b1'), 'Furumiya Kuji');
    assert.equal(ctx.get('b2'), 'Furumiya Kuji, chibi');
    // Hai sách trong kho chưa phân loại có tác giả khác nhau vẫn được giữ nguyên (không bị loại nhầm như cùng bộ)
    assert.equal(ctx.get('b3'), 'Nguyễn Nhật Ánh');
    assert.equal(ctx.get('b4'), 'Haruki Murakami');
  });

  it('chống tải trùng hoạt động theo cả duplicateKey lẫn tiêu đề chuẩn hoá NFC', () => {
    const nfd = 'Mushoku Tensei - Ta\u0323\u0302p 1'.normalize('NFD');
    const nfc = 'Mushoku Tensei - Tập 1'.normalize('NFC');
    assert.equal(normalizeBookTitleDuplicateKey(nfd), normalizeBookTitleDuplicateKey(nfc));
    assert.notEqual(
      bookDuplicateKey(nfc, 'Rifujin na Magonote'),
      bookDuplicateKey(nfc, 'Không rõ tác giả'),
    );
  });

  it('phân kệ tách bạch bộ chính vs hậu truyện (-after the end-) & kế thừa tác giả kệ đích', () => {
    const existing = [
      makeBook({
        id: 'e1',
        title: 'Unnamed Memory -after the end- - Tập 1',
        author: 'Furumiya Kuji',
        shelf: 'Unnamed Memory -after the end-',
      }),
      makeBook({
        id: 'e2',
        title: 'Mushoku Tensei - Tập 1',
        author: 'Rifujin na Magonote',
        shelf: 'Mushoku Tensei - Thất Nghiệp Chuyển Sinh',
      }),
      makeBook({
        id: 'e3',
        title: 'Mushoku Tensei - Tập 2',
        author: 'Rifujin na Magonote',
        shelf: 'Mushoku Tensei - Thất Nghiệp Chuyển Sinh',
      }),
    ];

    // Bộ chính Unnamed Memory không bị hút nhầm vào kệ hậu truyện -after the end-
    const mainPlan = resolveUploadShelfPlan(
      { title: 'Unnamed Memory - Tập 1', author: 'Không rõ tác giả' },
      existing,
    );
    assert.equal(mainPlan.shelf, 'Unnamed Memory');

    // Hậu truyện khớp chính xác kệ hậu truyện
    const sequelPlan = resolveUploadShelfPlan(
      { title: 'Unnamed Memory -after the end- - Tập 2', author: 'Không rõ tác giả' },
      existing,
    );
    assert.equal(sequelPlan.shelf, 'Unnamed Memory -after the end-');

    // Kệ đổi tên song ngữ duy nhất vẫn khớp an toàn
    const bilingualPlan = resolveUploadShelfPlan(
      { title: 'Mushoku Tensei - Tập 3', author: 'Không rõ tác giả' },
      existing,
    );
    assert.equal(bilingualPlan.shelf, 'Mushoku Tensei - Thất Nghiệp Chuyển Sinh');

    // Kế thừa tác giả thống nhất sẵn có của kệ đích
    assert.equal(
      resolveShelfConsistentAuthor('Mushoku Tensei - Thất Nghiệp Chuyển Sinh', existing),
      'Rifujin na Magonote',
    );

    // Gom lô giữ nguyên nhánh hậu truyện thay vì rút về bộ chính
    const batchCommon = inferBatchCommonShelf(
      [
        { title: 'Unnamed Memory -after the end- - Tập 1', author: 'Furumiya Kuji' },
        { title: 'Unnamed Memory -after the end- - Tập 2', author: 'Furumiya Kuji' },
        { title: 'Unnamed Memory -after the end- - Tập 3', author: 'Furumiya Kuji' },
      ],
      existing,
    );
    assert.equal(batchCommon, 'Unnamed Memory -after the end-');
  });

  it('lọc bỏ hoàn toàn tên gốc Nhật/CJK trong tên tác giả ở cả hiển thị lẫn trích xuất', () => {
    assert.equal(stripCjkFromAuthor('Reki Kawahara (川原礫)'), 'Reki Kawahara');
    assert.equal(stripCjkFromAuthor('Reki Kawahara （川原 礫）'), 'Reki Kawahara');
    assert.equal(stripCjkFromAuthor('Furumiya Kuji [古宮九時]'), 'Furumiya Kuji');
    assert.equal(stripCjkFromAuthor('川原礫 (Reki Kawahara)'), 'Reki Kawahara');
    assert.equal(stripCjkFromAuthor('Reki Kawahara (川原礫 / Kawahara Reki)'), 'Reki Kawahara');
    assert.equal(cleanAuthorCandidate('Reki Kawahara, 川原礫'), 'Reki Kawahara');
    assert.equal(cleanAuthorCandidate('Reki Kawahara / 川原礫'), 'Reki Kawahara');
    assert.equal(cleanAuthorCandidate('川原礫'), '');
    assert.equal(cleanAuthorCandidate('理不尽な孫の手'), '');

    assert.deepEqual(splitNormalizedAuthors('Reki Kawahara, 川原礫, abec'), ['Reki Kawahara', 'abec']);
    assert.deepEqual(
      splitNormalizedAuthors('Rifujin na Magonote (理不尽な孫の手) & Shirotaka (シロタカ)'),
      ['Rifujin na Magonote', 'Shirotaka'],
    );
    assert.deepEqual(splitNormalizedAuthors('川原礫'), []);

    // Sách đã lưu trong D1 có tác giả thuần Nhật không bị dính ngược lên tiêu đề sách
    const jpAuthorBook = makeBook({
      id: 'jp1',
      title: 'Unnamed Memory - Tập 1',
      author: '古宮九時',
      shelf: 'Unnamed Memory',
    });
    assert.equal(getDisplayAuthor(jpAuthorBook.author, jpAuthorBook.title), 'Không rõ tác giả');
    assert.equal(getBookSortTitle(jpAuthorBook), 'Unnamed Memory - Tập 1');

    const mixedAuthorBook = makeBook({
      id: 'jp2',
      title: 'Sword Art Online - Tập 1',
      author: 'Reki Kawahara (川原礫)',
      shelf: 'Sword Art Online',
    });
    assert.equal(getDisplayAuthor(mixedAuthorBook.author, mixedAuthorBook.title), 'Reki Kawahara');
    assert.equal(getBookSortTitle(mixedAuthorBook), 'Sword Art Online - Tập 1');
  });

  it('sắp xếp Ngoại truyện ra sau toàn bộ chính truyện, SS Tập N đứng ngay sau Tập N, Thượng → Trung → Hạ', () => {
    const shelf = 'Otonari no Tenshi';
    const rawBooks = [
      makeBook({ id: 'ng2', title: `${shelf} - Ngoại truyện 2`, shelf }),
      makeBook({ id: 'ng1', title: `${shelf} - Ngoại truyện 1`, shelf }),
      makeBook({ id: 'extra', title: `${shelf} - Extra`, shelf }),
      makeBook({ id: 'ss_solo', title: `${shelf} - SS Tuyển tập`, shelf }),
      makeBook({ id: 'v10', title: `${shelf} - Tập 10`, shelf }),
      makeBook({ id: 'v5_ha', title: `${shelf} - Tập 5 Hạ - An Bài`, shelf }),
      makeBook({ id: 'v5_thuong', title: `${shelf} - Tập 5 Thượng - Khởi Đầu`, shelf }),
      makeBook({ id: 'v5_trung', title: `${shelf} - Tập 5 Trung - Cao Trào`, shelf }),
      makeBook({ id: 'v5_ss', title: `${shelf} - SS Tập 5`, shelf }),
      makeBook({ id: 'v5_5', title: `${shelf} - Tập 5.5`, shelf }),
      makeBook({ id: 'v5_5_ss', title: `${shelf} - Tập 5.5 SS`, shelf }),
      makeBook({ id: 'v3_ss', title: `${shelf} - SS Tập 3`, shelf }),
      makeBook({ id: 'v3', title: `${shelf} - Tập 3`, shelf }),
      makeBook({ id: 'v1', title: `${shelf} - Tập 1`, shelf }),
      makeBook({ id: 'v2', title: `${shelf} - Tập 2`, shelf }),
    ];

    const sortedIds = sortBooksByTitle(rawBooks).map((b) => b.id);
    assert.deepEqual(sortedIds, [
      'v1',
      'v2',
      'v3',
      'v3_ss',
      'v5_thuong',
      'v5_trung',
      'v5_ha',
      'v5_ss',
      'v5_5',
      'v5_5_ss',
      'v10',
      'ng1',
      'ng2',
      'extra',
      'ss_solo',
    ]);
  });

  it('sắp xếp đúng Thượng → Trung → Hạ cho sách không đánh số (Monogatari), Ngoại truyện Thượng/Trung/Hạ, và tránh bắt nhầm từ ghép', () => {
    const monoBooks = [
      makeBook({ id: 'b_ha', title: 'Bakemonogatari - Hạ', shelf: 'Monogatari' }),
      makeBook({ id: 'n_ha', title: 'Nisemonogatari - Hạ', shelf: 'Monogatari' }),
      makeBook({ id: 'b_thuong', title: 'Bakemonogatari - Thượng', shelf: 'Monogatari' }),
      makeBook({ id: 'n_thuong', title: 'Nisemonogatari - Thượng', shelf: 'Monogatari' }),
      makeBook({ id: 'b_trung', title: 'Bakemonogatari - Trung', shelf: 'Monogatari' }),
      makeBook({ id: 'kizu', title: 'Kizumonogatari', shelf: 'Monogatari' }),
    ];
    assert.deepEqual(
      sortBooksByTitle(monoBooks).map((b) => b.id),
      ['b_thuong', 'b_trung', 'b_ha', 'kizu', 'n_thuong', 'n_ha'],
    );

    const sideParts = [
      makeBook({ id: 's_ha', title: 'Overlord - Ngoại truyện - Hạ', shelf: 'Overlord' }),
      makeBook({ id: 'm1', title: 'Overlord - Tập 1', shelf: 'Overlord' }),
      makeBook({ id: 's_trung', title: 'Overlord - Ngoại truyện - Trung', shelf: 'Overlord' }),
      makeBook({ id: 's_thuong', title: 'Overlord - Ngoại truyện - Thượng', shelf: 'Overlord' }),
      makeBook({ id: 'm2', title: 'Overlord - Tập 2', shelf: 'Overlord' }),
    ];
    assert.deepEqual(
      sortBooksByTitle(sideParts).map((b) => b.id),
      ['m1', 'm2', 's_thuong', 's_trung', 's_ha'],
    );

    // Tránh bắt nhầm từ ghép tiếng Việt thường
    assert.equal(extractBookPartOrder('Cô Gái Mùa Hạ').partOrder, 0);
    assert.equal(extractBookPartOrder('Học Sinh Trung Học').partOrder, 0);
    assert.equal(extractBookPartOrder('Lời Nguyền Thượng Cổ').partOrder, 0);
    assert.equal(extractBookPartOrder('Tập Trung Học Bài').partOrder, 0);
    assert.equal(extractBookPartOrder('Kẻ Địch Của Thiên Hạ').partOrder, 0);

    // Số La Mã và chọn bìa kệ ưu tiên chính truyện Tập 1 Thượng hơn SS Tập 1 / Ngoại truyện Tập 1
    const romanAndCover = [
      makeBook({ id: 'r_ix', title: 'Unnamed Memory IX', shelf: 'Unnamed Memory', cover_key: 'c/9' }),
      makeBook({ id: 'r_v', title: 'Unnamed Memory V', shelf: 'Unnamed Memory', cover_key: 'c/5' }),
      makeBook({ id: 'r_iv', title: 'Unnamed Memory IV', shelf: 'Unnamed Memory', cover_key: 'c/4' }),
      makeBook({ id: 'r_nt1', title: 'Unnamed Memory - Ngoại truyện Tập 1', shelf: 'Unnamed Memory', cover_key: 'c/nt1' }),
      makeBook({ id: 'r_ss1', title: 'Unnamed Memory - SS Tập 1', shelf: 'Unnamed Memory', cover_key: 'c/ss1' }),
      makeBook({ id: 'r_1_ha', title: 'Unnamed Memory - Tập 1 Hạ', shelf: 'Unnamed Memory', cover_key: 'c/1h' }),
      makeBook({ id: 'r_1_thuong', title: 'Unnamed Memory - Tập 1 Thượng', shelf: 'Unnamed Memory', cover_key: 'c/1t' }),
    ];
    const [umShelf] = groupBooksIntoShelves(romanAndCover);
    assert.deepEqual(
      umShelf.books.map((b) => b.id),
      ['r_1_thuong', 'r_1_ha', 'r_ss1', 'r_iv', 'r_v', 'r_ix', 'r_nt1'],
    );
    assert.equal(pickShelfCoverBook(umShelf)?.id, 'r_1_thuong');
  });
});
