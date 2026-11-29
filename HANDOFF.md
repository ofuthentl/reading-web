# HANDOFF
Cập nhật: 2026-11-29 14:20 | Nhánh: fix/audit-wave1-2-core-and-reader | Build: 🟢 baseline (`48/48` test pass)
Nhiệm vụ hiện tại: **PR 1 — Dọn dẹp 36 lỗi Đợt 1 + Đợt 2 (`D-047`, từ `docs/BAO_CAO_LOI_TONG_HOP.md`)**.
Sổ khác: AGENTS.md (luật) · docs/ARCHITECTURE.md · docs/DECISIONS.md · docs/plans/audit-remediation-v5.md

## Đang làm dở
- Đã hoàn tất Commit 1 (`docs:`): tạo kế hoạch `docs/plans/audit-remediation-v5.md` và chốt ADR `D-047` vào `docs/DECISIONS.md`.
- Chuẩn bị triển khai Commit 2 (`fix(worker):` — 9 lỗi Backend Worker `#1, #37, #2, #35, #4, #51, #5, #7, #50` + unit test Worker).

## Xong trong nhánh này
- Đồng bộ `main` mới nhất (đã gồm PR #40 `fix/ios-reader-crash-autoscroll`) và tách nhánh `fix/audit-wave1-2-core-and-reader`.
- Chốt kế hoạch 2 PR & 4 quyết định `D-047` (`QĐ-1`, `QĐ-2 = 2A`, `QĐ-3 = 3A`, `QĐ-4 = 4A`).

## Bước tiếp theo
1. Commit 2 (`fix(worker):`): sửa 9 lỗi Backend Worker (`backupRoute`, `shelfRelationsDb`, `storageReconcileRoute`, `auth`, `securityStateDb`, `bookReplaceRoute`, `rateLimitDb`, `guestPack`, `index`, `guestAccessBatchDb`) + test Worker.
2. Commit 3 (`fix(library):`): sửa 10 lỗi Frontend Phân quyền, Xác thực, Trang chủ, Store, Admin & `crimson-accent` + test.
3. Commit 4 (`fix(reader):`): sửa 20 lỗi Trình đọc Guest/Owner, Highlights, Parsers & Mobile + test + cập nhật `docs/ARCHITECTURE.md` & kiểm định toàn phần.

## Lỗi / chặn
- Không có lỗi/chặn. Giữ nguyên các tệp/thư mục chưa theo dõi sẵn ở thư mục gốc (`Gemini_Generated_Image_*.png`, `IMG_4018.JPG`, `Loi/`, `hatsune-miku_.../`, `docs/BAO_CAO_LOI_TONG_HOP.md`).
