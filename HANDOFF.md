# HANDOFF
Cập nhật: 2026-12-10 13:45 | Nhánh: fix/author-cjk-and-book-sorting | Build: 🟢 XANH (`typecheck`, Worker `tsc`, `lint` 0/0, `77/77` test pass, `build`, `bundle 54.21 kB <= 86.04 kB`)
Nhiệm vụ hiện tại: **Bỏ tên gốc Nhật/CJK khỏi trường tác giả & nâng cấp sắp xếp Ngoại truyện / SS Tập N / Thượng → Trung → Hạ**.
Sổ khác: AGENTS.md (luật) · docs/ARCHITECTURE.md · docs/DECISIONS.md

## Đang làm dở
- Không còn việc làm dở; đã hoàn tất thay đổi, unit test và kiểm tra CI xanh trên nhánh `fix/author-cjk-and-book-sorting`.

## Xong trong nhánh này
- **Lọc bỏ tên gốc Nhật/CJK ở tác giả (`authorHeuristics.ts`, `bookMetadata.ts`, `anilistDirect.ts`, `anilistProxy.ts`, `discordReleaseFormat.ts`, `shelfBatchHelpers.ts`):**
  - Thêm `stripCjkFromAuthor` trong `cleanAuthorCandidate`: tự bỏ phần chữ Nhật/Hán/Hàn trong ngoặc (`Reki Kawahara (川原礫)` → `Reki Kawahara`), phân cách `, /` (`Reki Kawahara, 川原礫` → `Reki Kawahara`), đảo ngoặc (`川原礫 (Reki Kawahara)` → `Reki Kawahara`) và loại chuỗi thuần CJK (không để lọt lên tiêu đề sách cũ trong `splitMisplacedTitleAndAuthor`).
  - Bỏ fallback `name.native` khi lấy tên tác giả từ AniList ở cả Frontend (`anilistDirect.ts`) lẫn Worker (`anilistProxy.ts`), đồng bộ lọc CJK ở thông báo Discord (`discordReleaseFormat.ts`).
- **Nâng cấp sắp xếp truyện (`src/lib/bookSorting.ts`, `bookMetadata.ts`, `shelfSummary.ts`, `ShelfFanStack.tsx`, `discordReleaseFormat.ts`):**
  - Đẩy mọi tập Ngoại truyện / Phiên ngoại / Side Story / Short Story / Extra / Special / Bonus / EX / SP / Gaiden / SS lẻ ra sau toàn bộ chính truyện trong cùng bộ.
  - Giữ `SS Tập N` / `Tập N SS` / `Vol N SS` ngay sau đúng `Tập N` (sau cả `Tập N Hạ`, trước `Tập N.5` / `Tập N+1`).
  - Sắp xếp đúng thứ tự `Thượng → Trung → Hạ` (hỗ trợ cả tập có số, tập không số nhiều arc kiểu Monogatari và Ngoại truyện, chặn bắt nhầm từ ghép tiếng Việt) cùng số tập La Mã `I..XX`; cập nhật ưu tiên chọn bìa kệ (`pickShelfCoverBook`) & quạt bìa (`ShelfFanStack`) ưu tiên chính truyện Tập 1/Thượng.
- **Unit test & tài liệu:** Bổ sung 3 bộ test mới (`tests/metadataHeuristics.test.ts` & `tests/workerCore.test.ts`, tổng `77/77` pass) và cập nhật `docs/ARCHITECTURE.md`.

## Bước tiếp theo
1. Đẩy nhánh `fix/author-cjk-and-book-sorting`, mở Pull Request vào `main` và merge khi CI xanh để deploy Frontend lên `https://ofu.lol`.
2. Sau khi merge PR, chạy `wrangler deploy` trong `workers/r2-storage` để kích hoạt cập nhật `anilistProxy.ts` và `discordReleaseFormat.ts` (`0` migration D1).

## Lỗi / chặn
- Không có lỗi/chặn. Giữ nguyên các tệp/thư mục untracked sẵn ở gốc repo.
