# HANDOFF
Cập nhật: 2026-11-29 14:36 | Nhánh: fix/audit-wave1-2-core-and-reader | Build: 🟢 XANH (`typecheck`, `lint` 0/0, `57/57` test pass)
Nhiệm vụ hiện tại: **PR 1 — Dọn dẹp 36 lỗi Đợt 1 + Đợt 2 (`D-047`, từ `docs/BAO_CAO_LOI_TONG_HOP.md`)**.
Sổ khác: AGENTS.md (luật) · docs/ARCHITECTURE.md · docs/DECISIONS.md · docs/plans/audit-remediation-v5.md

## Đang làm dở
- Đã hoàn tất Commit 1 (`docs:`), Commit 2 (`fix(worker):` — 9 lỗi Worker) và Commit 3 (`fix(library):` — 10 lỗi Frontend thư viện/phân quyền/xác thực/admin/màu sắc).
- Tiếp theo: triển khai Commit 4 (`fix(reader):` — 20 lỗi Trình đọc Guest/Owner, Highlights, Parsers & Mobile + `tests/auditWave2ReaderFixes.test.ts` + cập nhật `docs/ARCHITECTURE.md` & kiểm định toàn phần).

## Xong trong nhánh này
- **Commit 1 (`docs:`):** `docs/plans/audit-remediation-v5.md` + ADR `D-047` trong `docs/DECISIONS.md`.
- **Commit 2 (`fix(worker):`):** 9 lỗi Worker (`#1, #37, #2, #35, #4, #51, #5, #7, #50`) + 7 test Worker (`tests/auditWave1Fixes.test.ts`).
- **Commit 3 (`fix(library):`):**
  - `#3` (`BookAccessModal`, `ShelfAccessModal`, `bookAccessApi`): cờ `loadFailed` khoá nút Lưu/chuyển tab + nút *Thử tải lại*.
  - `#4` (`authSession`, `AuthGate`): lưu thông báo `401` vào `sessionStorage` hiển thị trên `/locked` và `/entrance`, chấm dứt vòng lặp redirect `/entrance ↔ /`.
  - `#13, #47` (`LibraryHomeShelvesSection`): bỏ `visibleShelves` khỏi effect reset & đếm tổng cuốn khớp bộ lọc.
  - `#14` (`useLibraryDataStore`): functional updater `setBooks((prev) => ...)` cập nhật `booksRef.current` từ `prev`.
  - `#16, #17` (`AdminProtectionSyncTab`, `guestPackBatchSync`): áp `initialFocus` đúng 1 lần qua ref & đồng bộ hằng số `"Kho chưa phân loại"`.
  - `#18` (`tailwind.config.js`, `src/index.css`): đăng ký `crimson-accent` trong Tailwind và gỡ class viết tay cũ.
  - `#20` (`Library2DView`, `ShelfDetailView`, `useLibraryViewState`, `libraryFiltering`): tự lọc `selectedIds` theo tập sách đang hiển thị và tắt chọn khi đổi tab/thoát kệ.
  - `#35` (`AdminR2ReconcileCard`, `storageReconcileApi`): badge *Quét từng phần (còn trang kế)*, `"—"` cho `diffBytes: null` và chia lô dọn `<= 200` keys.

## Bước tiếp theo
1. Commit 4 (`fix(reader):`): sửa 20 lỗi Trình đọc Guest/Owner, Highlights, Parsers & Mobile (`#6–#12, #24–#32, #41–#44`), viết `tests/auditWave2ReaderFixes.test.ts`, cập nhật `docs/ARCHITECTURE.md` và chạy đủ 6 lệnh kiểm định cuối.

## Lỗi / chặn
- Không có lỗi/chặn. Giữ nguyên các tệp/thư mục untracked sẵn ở gốc repo.
