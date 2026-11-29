# HANDOFF
Cập nhật: 2026-11-29 14:29 | Nhánh: fix/audit-wave1-2-core-and-reader | Build: 🟢 XANH (`tsc`, `lint` 0/0, `55/55` test pass)
Nhiệm vụ hiện tại: **PR 1 — Dọn dẹp 36 lỗi Đợt 1 + Đợt 2 (`D-047`, từ `docs/BAO_CAO_LOI_TONG_HOP.md`)**.
Sổ khác: AGENTS.md (luật) · docs/ARCHITECTURE.md · docs/DECISIONS.md · docs/plans/audit-remediation-v5.md

## Đang làm dở
- Đã hoàn tất Commit 1 (`docs:`) và Commit 2 (`fix(worker):` — 9 lỗi Worker `#1, #37, #2, #35, #4, #51, #5, #7, #50` + 7 test Worker mới).
- Tiếp theo: triển khai Commit 3 (`fix(library):` — 10 lỗi Frontend Phân quyền, Xác thực, Trang chủ, Store, Admin & `crimson-accent` + unit test).

## Xong trong nhánh này
- **Commit 1 (`docs:`):** tạo `docs/plans/audit-remediation-v5.md` và ghi ADR `D-047` vào `docs/DECISIONS.md`.
- **Commit 2 (`fix(worker):`):**
  - `#1, #37` (`backupRoute.ts`, `shelfRelationsDb.ts`): gom multi-row `INSERT` (`< 90` params), 1 `db.batch()` nguyên tử cho `replace` (trần `500` trả `413`), xoá cạnh ngược `shelf_relations` trong `merge` và ưu tiên `created_at DESC`.
  - `#2, #35` (`storageReconcileRoute.ts`): fail-closed `503` khi `book_guest_packs` lỗi D1, trả `partialScan`/`diffBytes: null`/`missingInR2Count: null` khi quét từng phần, dọn rác xác minh trực tiếp bằng `head()` (`<= 200` keys).
  - `#4, #51` (`auth.ts`, `securityStateDb.ts`): `verifyAuth()` trả `401` khi Guest bị ban (giữ `403` khi login); Owner login ép `iat = Math.max(Date.now(), minIat + 1)` + `invalidateOwnerMinIatCache`.
  - `#5` (`bookReplaceRoute.ts`): gộp đọc `pack_key` + `UPDATE books` + `DELETE book_guest_packs` có `EXISTS` trong cùng 1 `db.batch()`.
  - `#7` (`rateLimitDb.ts`, `guestPack.ts`, `guestRoutes.ts`, `index.ts`): gắn `X-RateLimit-Remaining` (mở CORS) và trả `initialChapterRateLimited` khi `/toc?includeChapter` gặp `429`.
  - `#50` (`guestAccessBatchDb.ts`): quét gói cũ hỗ trợ tới `2.000` chương và dừng sớm khi thấy `mediaIndex`.

## Bước tiếp theo
1. Commit 3 (`fix(library):`): 10 lỗi Frontend (`#3, #4, #13, #47, #14, #16, #17, #18, #20, #35`) + test.
2. Commit 4 (`fix(reader):`): 20 lỗi Trình đọc/Highlights/Parsers/Mobile + test + cập nhật `docs/ARCHITECTURE.md` & chạy kiểm định cuối.

## Lỗi / chặn
- Không có lỗi/chặn. Giữ nguyên các tệp/thư mục untracked sẵn ở gốc repo.
