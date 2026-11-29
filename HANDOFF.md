# HANDOFF
Cập nhật: 2026-11-29 15:10 | Nhánh: fix/audit-wave3-modals-admin-polish | Build: 🟢 XANH (`typecheck`, `lint` 0/0, `67/67` test pass)
Nhiệm vụ hiện tại: **PR 2 (Đợt 3 — 15 lỗi cuối cùng theo `D-047`, `docs/plans/audit-remediation-v5.md`) — Đã xong Commit 1/3**.
Sổ khác: AGENTS.md (luật) · docs/ARCHITECTURE.md · docs/DECISIONS.md · docs/plans/audit-remediation-v5.md

## Đang làm dở
- Đang triển khai tiếp Commit 2 (`fix(admin-community):` 6 lỗi `#19, #33, #34, #36, #45, #46`) và Commit 3 (`fix(system):` 4 lỗi `#38, #39, #40, #49` + unit test + `docs/ARCHITECTURE.md`).

## Xong trong nhánh này
- **Commit 1 (`refactor(modals):` — `#15, #21, #22, #23, #48`):**
  - `ModalShell.tsx`: khôi phục tiêu điểm bàn phím về đúng nút ở modal cha trên đỉnh stack khi đóng modal con (`#48`), bổ sung prop `onPanelKeyDown`, `onCopy`, `onContextMenu`.
  - Chuyển toàn bộ 8 hộp thoại còn lại sang bọc bằng `<ModalShell>` (`CommandPaletteModal` `z-[70]` + `onPanelKeyDown` chống liệt phím khi bấm vùng trống, `UploadDropzone` `closeDisabled={uploading}`, `ShelfRelationsModal`, `ReadingStatsModal`, `QuoteVaultModal` `z-[66]`, `ReadingWrappedModal` `z-[68]`, `AdminLibraryHealthModal`, `CacheManagerModal`) — đạt 100% modal toàn thư viện dùng `ModalShell` (`#15, #23`).
  - `AuthenticatedLibraryShell.tsx`: thêm `closeAllTransientModals()` đóng mọi hộp thoại phụ trước khi mở Trình đọc / Tải sách / Thống kê từ `Ctrl+K`; chọn Tuyển tập từ `Ctrl+K` tự xoá các bộ lọc xung đột (`#21`).
  - `CollectionManagerModal.tsx`, `BulkShelfModal.tsx`, `DeleteConfirmModal.tsx`: chuẩn hoá khung `flex max-h-[85dvh] flex-col` với thân `min-h-0 flex-1 overflow-y-auto` và chân nút hành động `shrink-0` ghim đáy chống cắt nút trên mobile (`#22`).

## Bước tiếp theo
1. Commit 2 (`fix(admin-community):`): vá 6 lỗi `#19, #33, #34, #36, #45, #46`.
2. Commit 3 (`fix(system):`): vá 4 lỗi `#38, #39, #40, #49`, thêm `tests/auditWave3ModalsAndSystem.test.ts`, cập nhật `docs/ARCHITECTURE.md`, chạy đủ kiểm định + `check:bundle`.
3. Mở Pull Request vào `main` và chạy `wrangler deploy` trong `workers/r2-storage`.

## Lỗi / chặn
- Không có lỗi/chặn. Giữ nguyên các tệp/thư mục untracked sẵn ở gốc repo.
