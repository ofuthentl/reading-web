# HANDOFF
Cập nhật: 2026-12-12 19:55 | Nhánh: feat/scroll-discord-ping-and-role-access | Build: 🟢 XANH (`typecheck`, Worker `tsc`, `lint` 0/0, `84/84` test pass, `build`, `bundle 54.23 kB <= 86.04 kB`)
Nhiệm vụ hiện tại: **Hoàn tất nhánh `feat/scroll-discord-ping-and-role-access`: Cuộn đầu trang + Ping Discord + Role Discord đặc biệt & Đồng bộ khoá Chương (`D-048`) + Admin Ghim "Thịnh hành tuần này" (`D-049`)**.
Sổ khác: AGENTS.md (luật) · docs/ARCHITECTURE.md · docs/DECISIONS.md

## Đang làm dở
- Toàn bộ hạng mục trên nhánh `feat/scroll-discord-ping-and-role-access` (tách từ `origin/main`) đã hoàn tất & qua sạch mọi cổng kiểm tra CI, sẵn sàng đẩy nhánh & tạo Pull Request.

## Xong trong nhánh này
- **Cuộn đầu trang an toàn vị trí đọc (`useLibraryNavigationScroll.ts`, `useLibraryViewState.ts`):** tự đưa `window.scrollTo(0, 0)` khi mở bộ truyện mới hoặc đổi tab chính và khôi phục vị trí lưới khi bấm *"Quay lại Thư viện"* (không chạm bất kỳ file nào của trình đọc & đồng bộ vị trí đọc).
- **Thông báo Discord Có ping / Không ping (`discordRelease.ts`, `UploadBatchShelfBar.tsx`, `UploadDropzone.tsx`, `ShelfDetailHeroActions.tsx`):** thêm `pingRole: boolean` ở API `POST /api/admin/discord/announce-release`, thêm lựa chọn **`Có ping role` / `Không ping (im lặng)`** ở cả hộp *Tải sách* lẫn menu nút *"Thông báo Discord"* trên trang Bộ.
- **Role Discord đặc biệt (`1A`) & Đồng bộ khoá Chương với Bộ/Tập (`2A`, `D-048`):**
  - Migration cộng thêm `workers/r2-storage/migrations/0020_discord_roles_and_chapter_sync.sql` + `schema.sql` (`discord_roles_json`, `roles_synced_at`, `chapter_access_rules.inherit_parent DEFAULT 1`, `shelf_role_grants`, `book_role_grants`, `chapter_role_grants`).
  - Worker & Frontend nạp lười đầy đủ (`discordRoles.ts`, `accessEval.ts`, `DiscordRoleSelector.tsx`, `BookAccessTabPanel.tsx`, cập nhật 3 tầng Bộ/Tập/Chương và Ma trận quyền).
- **Admin Ghim tập sách lên mục "Thịnh hành tuần này" (`popular_overrides` — Kiểu A, `D-049`):**
  - Migration cộng thêm `workers/r2-storage/migrations/0021_popular_overrides.sql` + `schema.sql` (`0 B` R2), module Worker `popularOverridesDb.ts`, cập nhật `weeklyPopular.ts`, `booksDb.ts` (`popularOverrides` chỉ trả cho `owner`), `adminRoutes.ts` (`PUT/DELETE /api/admin/popular-overrides/:bookId`).
  - Frontend chỉ Admin (`popularOverridesApi.ts`, `BookPopularPinPanel.tsx`, `BookInfoModal.tsx`, `useLibraryDataStore.ts`, `Library2DDialogsHost.tsx`, `AuthenticatedLibraryShell.tsx`): nút **"Đẩy lên Thịnh hành"** / huy hiệu **"Ghim #0X"**, chọn hạn `7/14/30 ngày` hoặc không hết hạn, vị trí `#01..#10`, bỏ ghim tay bất kỳ lúc nào và cập nhật dải *Thịnh hành* tức thì.
- **Unit test & tài liệu:** Thêm `tests/libraryNavigationScroll.test.ts`, `tests/discordPingAndRoleAccess.test.ts`, `tests/popularOverrides.test.ts` (tổng `84/84` pass), ghi ADR `D-048` & `D-049` vào `docs/DECISIONS.md` và cập nhật `docs/ARCHITECTURE.md`.

## Bước tiếp theo
1. Đẩy nhánh `feat/scroll-discord-ping-and-role-access` và mở Pull Request vào `main` để deploy Frontend lên `https://ofu.lol`.
2. Sau khi merge PR, áp 2 migration `0020_discord_roles_and_chapter_sync.sql` và `0021_popular_overrides.sql` lên D1 production (`wrangler d1 migrations apply ... --remote`) rồi chạy `wrangler deploy` trong `workers/r2-storage`.

## Lỗi / chặn
- Không có lỗi/chặn. Giữ nguyên các tệp/thư mục untracked sẵn ở gốc repo.
