# Kế hoạch triển khai — Dọn dẹp 51 lỗi tồn đọng hậu v5 (`D-047`)

> **Nguồn rà soát:** `docs/BAO_CAO_LOI_TONG_HOP.md` (51 lỗi đã xác minh trực tiếp trên mã nguồn).  
> **Ràng buộc bất biến (`AGENTS.md`):** mọi tệp `<= 500` dòng hiệu dụng (ESLint `max-lines`), `dist/assets/index-*.js <= 86.04 kB` gzip (`D-013`), `0` CDN ngoài, `$0` Cloudflare Free Tier, `0` migration D1 mới, bảo toàn 100% lớp chống crawl `D-028` và phân quyền 3 tầng `D-030` / `D-042`.

---

## 1. Chiến lược chia 2 Pull Request & Các quyết định đã chốt (`D-047`)

1. **QĐ-1 — Chiến lược 2 PR độc lập:**
   - **PR 1 (`fix/audit-wave1-2-core-and-reader`) — Gộp Đợt 1 + Đợt 2 (36 lỗi):** Toàn bộ lỗi Khẩn cấp & Mức Cao về dữ liệu/bảo mật/Worker, lỗi Frontend Thư viện/Phân quyền/Xác thực/Store/Admin/Màu sắc và toàn bộ nhóm lỗi Trình đọc Guest/Owner, Highlights, Parsers & Mobile (`#1–#14, #16–#18, #20, #24–#32, #35, #37, #41–#44, #47, #50, #51`).
   - **PR 2 (`fix/audit-wave3-modals-admin-polish`) — Đợt 3 (15 lỗi):** Thống nhất `ModalShell` cho các hộp thoại còn lại & `Ctrl+K`, quản trị, cộng đồng, Service Worker, login alert, HTTP Range và CSS con trỏ (`#15, #19, #21, #22, #23, #33, #34, #36, #38, #39, #40, #45, #46, #48, #49`).
2. **QĐ-2 = `2A` (Lỗi #1 — Khôi phục sao lưu `replace` nguyên tử):**
   - Gom multi-row `INSERT` (luôn `< 90` tham số/lệnh SQLite D1) cho `custom_collections`, `shelf_access_rules`, `book_access_rules`, `chapter_access_rules`.
   - Áp trần an toàn `MAX_ATOMIC_REPLACE_STATEMENTS = 500`; nếu vượt trần trả `413` trước khi chạy bất kỳ `DELETE` nào.
   - Chế độ `replace` thực thi toàn bộ `DELETE` + `INSERT` trong **đúng 1 lệnh `await db.batch(statements)` duy nhất** để SQLite bảo đảm All-or-Nothing. Chế độ `merge` giữ nguyên `executeStatementsInBatches` (40 lệnh/lô).
3. **QĐ-3 = `3A` (Lỗi #4 — Tài khoản Discord bị Ban trả `401`):**
   - `authenticateRequest()` trả **`401 Unauthorized`** khi `row?.is_banned === 1` kèm thông báo *"Tài khoản Discord của bạn đã bị ngưng quyền truy cập thư viện."* (giữ nguyên `403` riêng ở `POST /api/auth/login`).
   - Frontend `authSession.ts` tự xoá token, lưu thông báo ngắn trong `sessionStorage` (tự xoá sau khi đọc) để `AuthGate.tsx` hiện rõ trên `/locked` và `/entrance`, chấm dứt vòng lặp redirect `/entrance ↔ /`; `useGuestChapterStream.ts` đi vào nhánh `isAuthError` thoát trình đọc thay vì báo nhầm `"Chương bị khóa"`.
4. **QĐ-4 = `4A` (Lỗi #7 & #8 — Bảo toàn `D-028`, bỏ nuốt `429` và khử huỷ prefetch trùng):**
   - Giữ nguyên `trackStrikes: true` trên Worker (không mở cờ `?prefetch=1` tắt strike để bảo toàn `D-028`).
   - Trả thêm `initialChapterRateLimited: { retryAfterSec, message }` trong JSON phản hồi `/toc?includeChapter` thay vì âm thầm nuốt `429`.
   - Gắn header `X-RateLimit-Remaining` (mở trong `Access-Control-Expose-Headers`) để Client chỉ kích hoạt prefetch 78% khi `remainingTokens >= 2.0`.
   - Tái sử dụng promise đang tải bằng `inFlightChaptersRef` thay vì `abort()` chính gói prefetch của chương kế.

---

## 2. Cấu trúc 4 Commit của PR 1 (`fix/audit-wave1-2-core-and-reader`)

### Commit 1 (`docs:`): Lưu kế hoạch & chốt ADR `D-047`
- Tạo `docs/plans/audit-remediation-v5.md`.
- Bổ sung `D-047` vào `docs/DECISIONS.md`.
- Cập nhật `HANDOFF.md`.

### Commit 2 (`fix(worker):`): 9 lỗi Backend Worker (`#1, #37, #2, #35, #4, #51, #5, #7, #50`) + Unit Test
- **`backupRoute.ts` & `shelfRelationsDb.ts` (`#1`, `#37`):** Multi-row `INSERT` (`< 90` params), 1 `db.batch(statements)` nguyên tử cho `replace` với trần `500` (`413`), xoá cạnh ngược `shelf_relations` trong `merge` và ưu tiên `created_at DESC` khi còn cạnh ngược tồn dư.
- **`storageReconcileRoute.ts` (`#2`, `#35`):** Fail-closed `503` khi truy vấn `book_guest_packs` lỗi (chỉ coi rỗng nếu đúng `no such table: book_guest_packs`); gắn `partialScan: true`, `diffBytes: null`, `missingOnR2Count: null` khi quét từng phần (`truncated || cursor`); cleanup xác minh trực tiếp từng key mục tiêu (`<= 200`) bằng `d1.referencedKeys` + `BOOKS_BUCKET.head(key)` + tuổi `> 24h` thay vì giới hạn cứng 15 trang.
- **`auth.ts` & `securityStateDb.ts` (`#4`, `#51`):** Trả `401` khi `is_banned === 1`; khi cấp token Owner mới ép `iat = Math.max(Date.now(), minIat + 1)` và bảo đảm `invalidateOwnerMinIatCache()` ngay khi nâng `owner_min_iat`.
- **`bookReplaceRoute.ts` (`#5`):** Gộp kiểm tra/đọc `stalePackKey` + `DELETE FROM book_guest_packs` có điều kiện vào cùng 1 `env.DB.batch([...])` với `UPDATE books SET file_key = ...`; bỏ `try/catch` nuốt lỗi xoá gói cũ và xoá cả `oldFileKey` + `stalePackKey` trên R2 sau khi D1 commit thành công.
- **`rateLimitDb.ts`, `guestPack.ts`, `index.ts` (`#7`):** `consumeGuestRateToken` trả `{ remainingTokens }`, gắn header `X-RateLimit-Remaining` trên `/toc`, `/chapters/:idx`, `/media/:idx` + mở trong `Access-Control-Expose-Headers`, và trả `initialChapterRateLimited` khi `/toc?includeChapter` gặp `429`.
- **`guestAccessBatchDb.ts` (`#50`):** Gỡ giới hạn cứng `250` chương ở `scanMediaUnlockedLegacy`, nâng trần lên `2.000` chương và dừng sớm ngay khi tìm thấy chương mở đầu tiên chứa `mediaIndex`.

### Commit 3 (`fix(library):`): 10 lỗi Frontend Phân quyền, Xác thực, Trang chủ, Store, Admin & Màu sắc (`#3, #4, #13, #47, #14, #16, #17, #18, #20, #35`) + Unit Test
- **`BookAccessModal.tsx`, `ShelfAccessModal.tsx` (`#3`):** Thêm cờ `loadFailed`; khoá nút Lưu và mọi công tắc chỉnh sửa khi tải thất bại, kèm nút **"Thử tải lại"**.
- **`authSession.ts`, `AuthGate.tsx`, `useGuestChapterStream.ts` (`#4`):** Xoá token + chuyển thông báo ngưng quyền qua `sessionStorage` hiển thị trên `/locked` và `/entrance`; nhánh `isAuthError` thoát trình đọc sạch.
- **`LibraryHomeShelvesSection.tsx` (`#13`, `#47`):** Bỏ `visibleShelves` khỏi dependency reset `visibleShelfLimit` (chỉ reset theo chữ ký tập kệ/bộ lọc); chân trang đếm tổng số cuốn khớp bộ lọc hiện tại.
- **`useLibraryDataStore.ts` (`#14`):** Chuyển toàn bộ mutation sách sang functional updater `setBooks((prev) => ...)` cập nhật `booksRef.current` từ `prev`.
- **`AdminProtectionSyncTab.tsx` (`#16`, `#17`):** Dùng `appliedInitialFocusKeyRef` chỉ áp `initialFocus` 1 lần/lần mở tab, gỡ riêng `bookId` vừa đồng bộ khỏi `selectedIds`; dùng chung hằng số `"kho chưa phân loại"` giữa `<select>` và bộ lọc.
- **`tailwind.config.js`, `src/index.css` (`#18`):** Khai báo `'crimson-accent': 'rgb(var(--color-crimson) / <alpha-value>)'` trong Tailwind và gỡ 2 class viết tay cũ.
- **`Library2DView.tsx`, `ShelfDetailView.tsx`, `useLibraryViewState.ts` (`#20`):** Khoanh vùng `selectedIds` theo tập sách đang hiển thị; tự tắt `selectionMode` và xoá `selectedIds` khi chuyển tab hoặc thoát chi tiết bộ.
- **`AdminR2ReconcileCard.tsx` (`#35`):** Khi `report.partialScan === true` (`diffBytes === null`), hiện badge *"Quét từng phần (còn trang kế)"*, hiện `"—"` cho chênh lệch dung lượng và không hiện nhãn sai *"Đủ tệp D1 trên R2"*.

### Commit 4 (`fix(reader):`): 20 lỗi Frontend Trình đọc, Highlights, Parsers & Mobile (`#6–#12, #24–#32, #41–#44`) + Unit Test + Tài liệu
- **`guestCanvasMetrics.ts`, `guestCanvasLayout.ts`, `readerSearchJump.ts` (`#6`, `#28`):** Lưu `plainText` gốc đủ dấu cách trước `justifyLineFragments()` để tìm chữ có dấu cách nhảy chính xác; giữ đúng tỉ lệ ảnh nhỏ/mảnh thay vì ép độc lập `120×90`.
- **`useGuestChapterStream.ts` (+ tách `src/lib/guestChapterStreamHelpers.ts` nếu cần `<= 500` dòng), `useBookReader.ts`, `guestCrypto.ts` (`#7`, `#8`, `#24`):** Đọc `initialChapterRateLimited` và `X-RateLimit-Remaining` (chỉ prefetch khi `>= 2.0`); tái sử dụng `inFlightChaptersRef` thay vì huỷ prefetch chương đích; dừng bão `429` khi tải ảnh minh họa + hiện nút **"Tải lại ảnh bị gián đoạn"**.
- **`useReaderChapterProgress.ts`, `GuestCanvasReader.tsx`, `ReaderView.tsx` (`#9`, `#26`, `#41`, `#44`):** Không ghi đè tiến độ D1 khi chương khoá/lỗi; phím `ArrowLeft`/`ArrowRight` fallback chuyển chương ở chế độ Lật trang khi gặp chương khoá/lỗi; truyền đủ `rereadCount` khi lưu tiến độ lúc cuộn; không kéo ngược về `scrollRatio = 0` khi người dùng đã cuộn `scrollTop > 24` trước khi ảnh hydrate xong.
- **`guestPackHtml.ts` (`#27`):** Gom các node inline liên tiếp trong container hỗn hợp thành 1 đoạn `p` duy nhất trước khi xả khi gặp thẻ block; chèn phân tách khoảng trắng/xuống dòng cho block/`<br>` trong `<td>`/`<th>`.
- **`guestCanvasPages.ts`, `GuestCanvasPaginatedView.tsx` (`#30`):** Đặt lề chỉ thị Thanh dẫn mắt vào trong `containerWidth` thay vì cộng thêm `+20px` gây tràn/giật ngang trên điện thoại.
- **`useGuestCanvasViewport.ts` (`#32`):** Giữ `suppressScrollRef.current = true` qua khung `requestAnimationFrame` kế tiếp khi khôi phục `scrollTop`.
- **`rubyText.ts`, `domHighlights.ts`, `parsers.ts` (`#10`, `#42`):** Đồng bộ chèn dấu cách qua `<br>` và `BLOCK_BOUNDARY_TAGS` ở `extractRangeTextExcludingRuby` & `extractTextExcludingRubyAnnotations` khớp `buildNormalizedTextMap`.
- **`docxParser.ts`, `docxXml.ts` (`#11`, `#31`, `#43`):** Hỗ trợ `case 'ruby':` trong `walkRunChild`; nối từng `<w:p>` (bỏ `mc:Fallback`) bằng `\n` trong `parseDocxNoteMap`; loại trừ ảnh nằm trong `txbxContent` khỏi `findImageRelIds` cấp `drawing`/`pict`.
- **`zipMediaCache.ts` (`#12`, `#25`):** Theo dõi `latestActiveChapterIndex` chống job giải nén cũ thu hồi nhầm ObjectURL chương hiện hành trên mobile; khi chương thuần ảnh hỏng toàn bộ, xuất placeholder sạch không chứa `data-zip-path=` để tránh kẹt hydrate vĩnh viễn.
- **`ReaderTopBar.tsx` (`#29`):** Bổ sung `pt-[env(safe-area-inset-top,0px)]` trên `<header>` cho PWA iPhone.

---

## 3. Rủi ro & Cách hoàn tác
- **Rủi ro chính:**
  - *Worker D1 batch (`#1`, `#5`):* Giới hạn số tham số SQLite (`< 100`/lệnh) và tổng kích thước batch → kiểm soát nghiêm `< 90` tham số/lệnh + trần `500` lệnh + unit test giả lập D1 kiểm chứng số lần gọi `batch()`.
  - *Auth `401` (`#4`):* Phải phân biệt rõ `401` tại `authenticateRequest()` với `403` tại `POST /api/auth/login` để tránh màn hình đăng nhập nhầm lẫn; giữ cơ chế chỉ đọc 1 lần thông báo từ `sessionStorage`.
  - *Giới hạn `500` dòng ESLint:* Tách helper thuần (`src/lib/guestChapterStreamHelpers.ts`, hoặc tách helper cho modal/parser nếu sát trần) thay vì nhồi dồn.
  - *Ngân sách entry bundle (`<= 86.04 kB` gzip):* Kiểm tra `npm run check:bundle` ở bước cuối, tránh kéo code nạp lười vào entry.
- **Cách hoàn tác:** Mỗi đợt sửa nằm trong 1 commit độc lập trên nhánh `fix/audit-wave1-2-core-and-reader` (0 migration D1, 0 đổi schema R2), có thể `git revert <commit>` từng phần hoặc đóng PR không ảnh hưởng `main`.

---

## 4. Checklist kiểm thử (bắt buộc xanh trước khi kết thúc PR 1)
- [x] `npm run typecheck` — 0 lỗi
- [x] `Set-Location workers/r2-storage; npx tsc --noEmit; Set-Location ../..` — 0 lỗi
- [x] `npm run lint` — 0 lỗi, 0 cảnh báo, mọi file `<= 500` dòng
- [x] `npm test` — toàn bộ 48 test cũ + 2 bộ test hồi quy mới (`tests/auditWave1Fixes.test.ts` & `tests/auditWave2ReaderFixes.test.ts`) đều pass (**67/67**)
- [x] `npm run build` — thành công
- [x] `npm run check:bundle` — `dist/assets/index-*.js = 54.21 kB <= 86.04 kB` gzip
- [x] Đã cập nhật `docs/ARCHITECTURE.md` (thêm `src/lib/guestChapterStreamHelpers.ts`, header CORS `X-RateLimit-Remaining`, tóm tắt PR 1) và `HANDOFF.md` (< 60 dòng, không ghi hash commit) trong cùng commit cuối.
