# HANDOFF
Cập nhật: 2026-12-12 18:10 | Nhánh: feat/scroll-discord-ping-and-role-access | Build: 🟢 XANH (`typecheck`, Worker `tsc`, `lint` 0/0, `79/79` test pass, `build`, `bundle 54.22 kB <= 86.04 kB`)
Nhiệm vụ hiện tại: **Sửa cuộn đầu trang khi mở bộ, Chế độ Có ping / Không ping Discord, Phân quyền Role Discord đặc biệt & Đồng bộ khoá Chương với Bộ/Tập (`D-048`)**.
Sổ khác: AGENTS.md (luật) · docs/ARCHITECTURE.md · docs/DECISIONS.md

## Đang làm dở
- Đã hoàn tất 5/5 phase trên nhánh `feat/scroll-discord-ping-and-role-access` (tách từ `origin/main`), sẵn sàng đẩy nhánh & tạo Pull Request.

## Xong trong nhánh này
- **Cuộn đầu trang an toàn vị trí đọc (`useLibraryNavigationScroll.ts`, `useLibraryViewState.ts`):** tự đưa `window.scrollTo(0, 0)` khi mở bộ truyện mới hoặc đổi tab chính và khôi phục vị trí lưới khi bấm *"Quay lại Thư viện"* (không chạm bất kỳ file nào của trình đọc & đồng bộ vị trí đọc).
- **Thông báo Discord Có ping / Không ping (`discordRelease.ts`, `UploadBatchShelfBar.tsx`, `UploadDropzone.tsx`, `ShelfDetailHeroActions.tsx`):** thêm `pingRole: boolean` ở API `POST /api/admin/discord/announce-release`, sửa dòng mô tả cũ bị lệch và thêm lựa chọn **`Có ping role` / `Không ping (im lặng)`** ở cả hộp *Tải sách* lẫn menu nút *"Thông báo Discord"* trên trang Bộ.
- **Role Discord đặc biệt (`1A`) & Đồng bộ khoá Chương với Bộ/Tập (`2A`):**
  - Migration cộng thêm `workers/r2-storage/migrations/0020_discord_roles_and_chapter_sync.sql` + `schema.sql` (`discord_roles_json`, `roles_synced_at`, `chapter_access_rules.inherit_parent DEFAULT 1`, `shelf_role_grants`, `book_role_grants`, `chapter_role_grants`).
  - Worker: `discordRoles.ts`, `accessEval.ts`, `authCrypto.ts`, `backupAccessHelpers.ts`, cập nhật `discord.ts`, `auth.ts`, `shelfAccessDb.ts`, `bookChapterAccessDb.ts`, `bookChapterAccessAdminDb.ts`, `guestAccessBatchDb.ts`, `highlightsDb.ts`, `booksDb.ts`, `adminRoutes.ts`, `backup*.ts`.
  - Frontend nạp lười (`0 B` entry): `discordRolesApi.ts`, `DiscordRoleSelector.tsx`, `BookAccessTabPanel.tsx`, cập nhật `ShelfAccessModal.tsx`, `BookAccessModal.tsx`, `BookChapterLockList.tsx`, `AdminDiscordGuestsPanel.tsx`, `AdminGuestAccessMatrixPanel.tsx`.
- **Unit test & tài liệu:** Thêm `tests/discordPingAndRoleAccess.test.ts` & `tests/libraryNavigationScroll.test.ts` (tổng `79/79` pass), ghi ADR `D-048` vào `docs/DECISIONS.md` và cập nhật `docs/ARCHITECTURE.md`.

## Bước tiếp theo
1. Đẩy nhánh `feat/scroll-discord-ping-and-role-access` và mở Pull Request vào `main` để deploy Frontend lên `https://ofu.lol`.
2. Sau khi merge PR, áp migration `0020_discord_roles_and_chapter_sync.sql` lên D1 production (`wrangler d1 migrations apply ... --remote`) và chạy `wrangler deploy` trong `workers/r2-storage`.

## Lỗi / chặn
- Không có lỗi/chặn. Giữ nguyên các tệp/thư mục untracked sẵn ở gốc repo.
