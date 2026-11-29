# HANDOFF
Cập nhật: 2026-11-29 14:53 | Nhánh: fix/audit-wave1-2-core-and-reader | Build: 🟢 XANH (`typecheck`, Worker `tsc`, `lint` 0/0, `67/67` test pass, `build`, `bundle 54.21 kB <= 86.04 kB`)
Nhiệm vụ hiện tại: **Hoàn tất PR 1 — Dọn dẹp 36 lỗi Đợt 1 + Đợt 2 (`D-047`, từ `docs/BAO_CAO_LOI_TONG_HOP.md`)**.
Sổ khác: AGENTS.md (luật) · docs/ARCHITECTURE.md · docs/DECISIONS.md · docs/plans/audit-remediation-v5.md

## Đang làm dở
- Không còn việc làm dở trong PR 1; toàn bộ 4 commit trên nhánh `fix/audit-wave1-2-core-and-reader` đã hoàn tất và sẵn sàng mở PR vào `main`.

## Xong trong nhánh này
- **Commit 1 (`docs:`):** Lưu `docs/plans/audit-remediation-v5.md` và chốt ADR `D-047` trong `docs/DECISIONS.md`.
- **Commit 2 (`fix(worker):`):** 9 lỗi Worker (`#1, #37, #2, #35, #4, #51, #5, #7, #50`) + 7 test Worker (`tests/auditWave1Fixes.test.ts`, `tests/helpers/mockR2.ts`).
- **Commit 3 (`fix(library):`):** 10 lỗi Frontend Phân quyền, Xác thực, Trang chủ, Store, Admin & Màu sắc (`#3, #4, #13, #47, #14, #16, #17, #18, #20, #35`) + 2 test FE.
- **Commit 4 (`fix(reader):`):** 20 lỗi Trình đọc Guest/Owner, Highlights, Parsers & Mobile (`#6–#12, #24–#32, #41–#44`):
  - Canvas search `plainText` khi `justify` (`#6`), giữ tỉ lệ ảnh nhỏ/mảnh (`#28`), lề Thanh dẫn mắt nằm trong `usableW` (`#30`), giữ `suppressSaveRef` qua `rAF` (`#32`).
  - Tách `src/lib/guestChapterStreamHelpers.ts`: không gọi đúp khi `/toc` trả `initialChapterRateLimited`, chỉ prefetch khi `X-RateLimit-Remaining >= 2.0` (`#7`), tái sử dụng `inFlightChaptersRef` (`#8`), dừng bão `429` tải ảnh + nút *Tải lại ảnh bị gián đoạn* (`#24`).
  - Không ghi đè tiến độ vào chương khoá/lỗi (`#9`), `←`/`→` fallback chuyển chương ở Lật trang (`#26`), gửi `rereadCount` khi cuộn (`#44`), không kéo ngược `scrollTop` sau hydrate (`#41`), `safe-area-inset-top` trên `ReaderTopBar` (`#29`).
  - Gom inline runs & tách dấu cách `<td>`/`<th>` (`guestPackHtml`, `#27`); đồng bộ `DOM_BLOCK_BOUNDARY_TAGS` & `<br>` (`rubyText`, `domHighlights`, `#10, #42`); hỗ trợ `<w:r><w:ruby>`, footnote nhiều đoạn bỏ `mc:Fallback` & lọc ảnh `txbxContent` (`docxParser`, `docxXml`, `#11, #31, #43`); chống mobile eviction nhầm chương đang xem & thoát kẹt chương thuần ảnh hỏng (`zipMediaCache`, `#12, #25`).
  - 10 unit test mới (`tests/auditWave2ReaderFixes.test.ts`) + cập nhật `docs/ARCHITECTURE.md`.

## Bước tiếp theo
1. Đẩy nhánh `fix/audit-wave1-2-core-and-reader`, mở Pull Request vào `main` và merge khi CI xanh.
2. Sau khi merge PR 1, chạy `wrangler deploy` trong `workers/r2-storage` để kích hoạt các thay đổi Backend Worker (`#1, #2, #4, #5, #7, #35, #37, #50, #51`, `0` migration D1).
3. Triển khai PR 2 (`fix/audit-wave3-modals-admin-polish` — 15 lỗi Đợt 3 còn lại).

## Lỗi / chặn
- Không có lỗi/chặn. Giữ nguyên các tệp/thư mục untracked sẵn ở gốc repo.
