# HANDOFF
Cập nhật: 2026-12-12 20:25 | Nhánh: feat/scroll-discord-ping-and-role-access | Build: 🟢 XANH (`typecheck`, Worker `tsc`, `lint` 0/0, `test` pass, `build`, `bundle <= 86.04 kB`)
Nhiệm vụ hiện tại: **Hoàn tất nhánh `feat/scroll-discord-ping-and-role-access` (đã đồng bộ `origin/main`): Cuộn đầu trang + Ping Discord + Role Discord đặc biệt & Đồng bộ khoá Chương (`D-048`) + Admin Ghim "Thịnh hành tuần này" (`D-049`)**.
Sổ khác: AGENTS.md (luật) · docs/ARCHITECTURE.md · docs/DECISIONS.md

## Đang làm dở
- Đã giải quyết xung đột `HANDOFF.md` với `origin/main` (gộp sẵn bản sửa CJK & sắp xếp Ngoại truyện/Thượng-Trung-Hạ từ PR #43), sẵn sàng merge PR vào `main`.

## Xong trong nhánh này
- **Cuộn đầu trang an toàn vị trí đọc (`useLibraryNavigationScroll.ts`, `useLibraryViewState.ts`):** tự đưa `window.scrollTo(0, 0)` khi mở bộ truyện mới hoặc đổi tab chính và khôi phục vị trí lưới khi bấm *"Quay lại Thư viện"* (không chạm trình đọc & đồng bộ vị trí đọc).
- **Thông báo Discord Có ping / Không ping (`discordRelease.ts`, `UploadBatchShelfBar.tsx`, `UploadDropzone.tsx`, `ShelfDetailHeroActions.tsx`):** thêm `pingRole: boolean` ở API `POST /api/admin/discord/announce-release`, chọn **`Có ping role` / `Không ping (im lặng)`** ở cả hộp *Tải sách* lẫn menu nút *"Thông báo Discord"*.
- **Role Discord đặc biệt (`1A`) & Đồng bộ khoá Chương với Bộ/Tập (`2A`, `D-048`):** migration `0020_discord_roles_and_chapter_sync.sql`, Worker & Frontend nạp lười đầy đủ (`discordRoles.ts`, `accessEval.ts`, `DiscordRoleSelector.tsx`, `BookAccessTabPanel.tsx`).
- **Admin Ghim tập sách lên "Thịnh hành tuần này" (`popular_overrides` — Kiểu A, `D-049`):** migration `0021_popular_overrides.sql` (`0 B` R2), `popularOverridesDb.ts`, `weeklyPopular.ts`, `booksDb.ts` (`popularOverrides` chỉ trả cho `owner`), `adminRoutes.ts` (`PUT/DELETE /api/admin/popular-overrides/:bookId`), `popularOverridesApi.ts`, `BookPopularPinPanel.tsx` & `BookInfoModal.tsx`.
- **Unit test & tài liệu:** Thêm `tests/libraryNavigationScroll.test.ts`, `tests/discordPingAndRoleAccess.test.ts`, `tests/popularOverrides.test.ts`, ghi ADR `D-048` & `D-049` vào `docs/DECISIONS.md` và cập nhật `docs/ARCHITECTURE.md`.

## Bước tiếp theo
1. Merge PR `feat/scroll-discord-ping-and-role-access` vào `main` trên GitHub để Vercel tự deploy Frontend lên `https://ofu.lol`.
2. Kiểm tra trực tiếp trên `https://ofu.lol` (D1 `library-db` migration `0020`/`0021` & Cloudflare Worker `arcane-library-api` đã được áp và deploy sẵn).

## Lỗi / chặn
- Không có lỗi/chặn. Giữ nguyên các tệp/thư mục untracked sẵn ở gốc repo.
