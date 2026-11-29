# HANDOFF
Cập nhật: 2026-11-29 15:12 | Nhánh: fix/audit-wave3-modals-admin-polish | Build: 🟢 XANH (`typecheck`, `lint` 0/0, `67/67` test pass)
Nhiệm vụ hiện tại: **PR 2 (Đợt 3 — 15 lỗi cuối cùng theo `D-047`, `docs/plans/audit-remediation-v5.md`) — Đã xong Commit 2/3**.
Sổ khác: AGENTS.md (luật) · docs/ARCHITECTURE.md · docs/DECISIONS.md · docs/plans/audit-remediation-v5.md

## Đang làm dở
- Đang triển khai Commit 3 (`fix(system):` 4 lỗi `#38, #39, #40, #49` + unit test `tests/auditWave3ModalsAndSystem.test.ts` + cập nhật `docs/ARCHITECTURE.md`).

## Xong trong nhánh này
- **Commit 1 (`refactor(modals):` — `#15, #21, #22, #23, #48`):**
  - `ModalShell.tsx` trả focus về đúng nút ở modal cha trên đỉnh stack khi đóng modal con (`#48`); chuyển toàn bộ 8 modal còn lại sang `<ModalShell>` (`CommandPaletteModal` `z-[70]` + `onPanelKeyDown`, `UploadDropzone`, `ShelfRelationsModal`, `ReadingStatsModal`, `QuoteVaultModal`, `ReadingWrappedModal`, `AdminLibraryHealthModal`, `CacheManagerModal`, `#15, #23`).
  - `AuthenticatedLibraryShell.tsx` thêm `closeAllTransientModals()` & xoá bộ lọc xung đột khi chọn Tuyển tập từ `Ctrl+K` (`#21`); `CollectionManagerModal`, `BulkShelfModal`, `DeleteConfirmModal` ghim chân nút hành động chống cắt trên mobile (`#22`).
- **Commit 2 (`fix(admin-community):` — `#19, #33, #34, #36, #45, #46`):**
  - `HalfStarRatingControl.tsx`: chỉ gọi `onChange(nextValue)` trong `handleKeyDown` khi giá trị thay đổi để `ArrowRight`/`ArrowUp`/`End` ở 5.0★ và `Home` ở 0.5★ không gỡ nhầm đánh giá (`#19`).
  - `AdminLibraryHealthModal.tsx` & `AdminModalsHost.tsx`: đồng bộ mã kệ `"kho chưa phân loại"` khi bấm `"AniList bộ"` cho sách chưa phân loại (`#33`).
  - `AdminUsageGuestTable.tsx`: xoá ngay `loadingUserId` khi thu gọn/chuyển hàng và đối chiếu đúng `abortRef.current === controller` trong `finally` (`#34`).
  - `useCommunityReviews.ts`: kiểm tra `activeTargetRef.current !== reqKey` trong nhánh `catch` của `handleEditComment` và `handleToggleReaction` (`#36`).
  - `QuoteVaultModal.tsx`: đồng bộ số đếm tiêu đề theo danh sách đã lọc, chặn xoá đúp bằng `deletingIds` và hiển thị lỗi khi xoá thất bại (`#45`).
  - `readingStreak.ts`: `buildLocalReaderActivityFallback` tính `yearReadingSeconds` và `yearActiveDays` đúng theo năm hiện tại UTC+7 (`#46`).

## Bước tiếp theo
1. Commit 3 (`fix(system):`): vá 4 lỗi `#38, #39, #40, #49`, tạo `tests/auditWave3ModalsAndSystem.test.ts`, cập nhật `docs/ARCHITECTURE.md` & kiểm định toàn bộ (`typecheck`, Worker `tsc`, `lint`, `test`, `build`, `check:bundle`).
2. Mở Pull Request vào `main` và chạy `wrangler deploy` trong `workers/r2-storage`.

## Lỗi / chặn
- Không có lỗi/chặn. Giữ nguyên các tệp/thư mục untracked sẵn ở gốc repo.
