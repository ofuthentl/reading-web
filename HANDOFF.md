# HANDOFF
Cập nhật: 2026-11-29 15:19 | Nhánh: fix/audit-wave3-modals-admin-polish | Build: 🟢 XANH (`typecheck`, Worker `tsc`, `lint` 0/0, `74/74` test pass, `build`, `bundle 54.21 kB <= 86.04 kB`)
Nhiệm vụ hiện tại: **Hoàn tất PR 2 (Đợt 3 — 15 lỗi cuối cùng, chốt trọn 51/51 lỗi theo `D-047`, `docs/plans/audit-remediation-v5.md`)**.
Sổ khác: AGENTS.md (luật) · docs/ARCHITECTURE.md · docs/DECISIONS.md · docs/plans/audit-remediation-v5.md

## Đang làm dở
- Không còn việc làm dở; toàn bộ 3 commit trên nhánh `fix/audit-wave3-modals-admin-polish` đã hoàn tất và sẵn sàng mở Pull Request vào `main`.

## Xong trong nhánh này
- **Commit 1 (`refactor(modals):` — `#15, #21, #22, #23, #48`):**
  - `ModalShell.tsx` khôi phục focus về đúng nút modal cha trên đỉnh stack (`#48`) + hỗ trợ `onPanelKeyDown`/`onCopy`/`onContextMenu`; chuyển toàn bộ 8 hộp thoại còn lại (`CommandPaletteModal` `z-[70]`, `UploadDropzone`, `ShelfRelationsModal`, `ReadingStatsModal`, `QuoteVaultModal` `z-[66]`, `ReadingWrappedModal` `z-[68]`, `AdminLibraryHealthModal`, `CacheManagerModal`) sang `<ModalShell>` đạt 100% (21/21) modal chuẩn hoá (`#15, #23`).
  - `AuthenticatedLibraryShell.tsx` thêm `closeAllTransientModals()` & xoá bộ lọc xung đột khi chọn Tuyển tập từ `Ctrl+K` (`#21`); `CollectionManagerModal`, `BulkShelfModal`, `DeleteConfirmModal` ghim chân nút hành động chống cắt trên mobile (`#22`).
- **Commit 2 (`fix(admin-community):` — `#19, #33, #34, #36, #45, #46`):**
  - Chặn `ArrowRight`/`ArrowUp`/`End` ở 5.0★ và `Home` ở 0.5★ gỡ nhầm đánh giá (`HalfStarRatingControl`, `#19`); đồng bộ `"kho chưa phân loại"` cho `"AniList bộ"` (`AdminLibraryHealthModal`, `AdminModalsHost`, `#33`); sửa kẹt nút `"Làm mới"` khi thu gọn hàng khách (`AdminUsageGuestTable`, `#34`); chặn lỗi cũ rò sang bộ truyện mới (`useCommunityReviews`, `#36`); đồng bộ số đếm lọc + `deletingIds` + báo lỗi xoá (`QuoteVaultModal`, `#45`); lọc `yearReadingSeconds`/`yearActiveDays` đúng năm hiện tại UTC+7 (`readingStreak`, `#46`).
- **Commit 3 (`fix(system):` — `#38, #39, #40, #49` + tests + docs):**
  - `public/sw.js`: `cache: 'no-cache'` cho `index.html`, chỉ timeout `1.5s` khi có `cached`, chuyển `STATIC_ROOT_FILES` sang `StaleWhileRevalidate` (`#38`).
  - `workers/r2-storage/src/rateLimitDb.ts` & `index.ts`: hoãn cảnh báo `login_ip_locked` ở lượt chạm ngưỡng tới khi xác thực thất bại (`#39`).
  - `workers/r2-storage/src/r2Files.ts`: validate `Range` trước R2, đối chiếu `object.range` trả `200` khi `If-Range` lệch và `416` chuẩn khi vượt biên (`#40`).
  - `src/styles/{cursors,reader,bookshelf}.css`: dùng `var(--cursor-*, ...)` giữ nguyên con trỏ Hatsune Miku tĩnh trên ảnh sách & gáy sách 2D (`#49`).
  - Bổ sung 7 unit test hồi quy (`tests/auditWave3ModalsAndSystem.test.ts`, tổng `74/74` pass) và cập nhật `docs/ARCHITECTURE.md`.

## Bước tiếp theo
1. Đẩy nhánh `fix/audit-wave3-modals-admin-polish`, mở Pull Request vào `main` và merge khi CI xanh để deploy Frontend lên `https://ofu.lol`.
2. Sau khi merge PR 2, chạy `wrangler deploy` trong `workers/r2-storage` để kích hoạt các bản vá Worker (`#39, #40`, `0` migration D1).

## Lỗi / chặn
- Không có lỗi/chặn. Giữ nguyên các tệp/thư mục untracked sẵn ở gốc repo.
