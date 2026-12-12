# Kế hoạch triển khai: Sửa cuộn đầu trang khi mở bộ, Chế độ Ping thông báo Discord, Phân quyền Role đặc biệt & Đồng bộ khoá Chương với Bộ/Tập

- **Nhánh:** `feat/scroll-discord-ping-and-role-access` (tạo từ `origin/main` `f5f8d9d`)
- **Ngày lập:** 2026-12-12
- **Quyết định đã chốt cùng người dùng:** `QĐ-1 = 1A`, `QĐ-2 = 2A`, `QĐ-3 = 3A`, `QĐ-4 = origin/main` (sẽ ghi ADR `D-048` vào `docs/DECISIONS.md` sau khi hoàn tất).
- **Ràng buộc bất biến:** `0` CDN ngoài, `0 B` tốn thêm trên R2 (`9.0 GiB`), `$0` Cloudflare Free Tier, entry `index-*.js <= 86.04 kB` gzip (`D-013`), mọi tệp `<= 500` dòng (`AGENTS.md` §5), không sửa logic đồng bộ vị trí đọc trong trình đọc (`ReaderView` / `GuestCanvasReader` / `useReaderChapterProgress`).

---

## Tổng quan 4 mục tiêu

1. **Sửa lỗi không cuộn về đầu trang khi bấm vào bộ truyện** (như video `Ofu's Library - Brave 2026-12-12 17-27-16.mp4`), đồng thời **không đụng bất kỳ dòng nào** của cơ chế đồng bộ vị trí đọc trong trình đọc.
2. **Thông báo Discord có 2 chế độ rõ ràng: `Có ping role` và `Không ping (im lặng)`**, sửa câu mô tả cũ bị lệch trong hộp *Tải sách* và cho chọn chế độ ở cả *Tải sách* lẫn nút *"Thông báo Discord"* trên trang chi tiết Bộ.
3. **Thêm chế độ `Khoá · Mở cho Role đặc biệt`** dựa trên Role thật của Server Discord (`DISCORD_GUILD_ID` + `DISCORD_BOT_TOKEN` + `interaction.member.roles`) ở cả 3 tầng **Bộ / Tập / Chương**, hỗ trợ chọn nhiều Role và kết hợp ngoại lệ cá nhân.
4. **Đồng bộ quyền khoá Chương với Bộ / Tập:** mặc định chương bị khoá **tự động mở** cho thành viên hoặc Role đã được cấp quyền vào Bộ/Tập khoá (không cần cấp quyền lần 2 trong từng chương), kèm công tắc tắt kế thừa (`inherit_parent = 0`) nếu Admin muốn khoá 1 chương chặt hơn cả Bộ.

---

## Chia Phase triển khai

### Phase 1 — Sửa lỗi cuộn đầu trang khi mở bộ truyện & chuyển tab (An toàn tuyệt đối vị trí đọc)

**Tệp sửa:**
- `src/hooks/useLibraryViewState.ts`

**Thay đổi chi tiết:**
- Thêm `catalogScrollYRef` và `pendingScrollActionRef` (`'top' | 'restore-catalog' | null`) trong `useLibraryViewState`:
  - Khi gọi `openLibraryShelf(shelfKey)`: nếu đang ở lưới Thư viện (`openedLibraryShelfKey === null`), lưu `window.scrollY` vào `catalogScrollYRef`; đặt `pendingScrollActionRef.current = 'top'`.
  - Khi gọi `closeLibraryShelf()`: nếu `catalogScrollYRef.current > 0`, đặt `pendingScrollActionRef.current = 'restore-catalog'`.
  - Khi gọi `setActiveTab(tab)` chuyển tab hoặc thoát bộ về tab `Thư viện`: xoá `catalogScrollYRef = 0`, đặt `pendingScrollActionRef.current = 'top'`.
  - Khi gọi `syncRenamedShelf(...)`: **không** thay đổi vị trí cuộn.
  - Dùng `useLayoutEffect` theo `[activeTab, openedLibraryShelfKey]` để cuộn `window.scrollTo({ top: 0, left: 0, behavior: 'auto' })` ngay sau khi DOM cập nhật (tương thích `startViewTransition`), và dùng `requestAnimationFrame` để khôi phục `catalogScrollYRef` khi quay lại lưới Thư viện.
- **Bảo toàn đồng bộ vị trí đọc:** không chạm `ReaderView.tsx`, `GuestCanvasReader.tsx`, `ActiveReaderHost.tsx`, `useBookReader.ts`, `useReaderChapterProgress.ts`, `useGuestCanvasViewport.ts`. Do `useLibraryViewState` không unmount khi mở/đóng trình đọc, đóng sách không kích hoạt hiệu ứng cuộn nào.

**Rủi ro & Cách hoàn tác:**
- *Rủi ro:* `startViewTransition` chụp khung cũ/mới có thể giật nếu cuộn sai thời điểm → đặt cuộn trong `useLayoutEffect` (chạy đồng bộ sau commit React).
- *Hoàn tác:* Gỡ 2 `ref` và `useLayoutEffect` trong `useLibraryViewState.ts`.

---

### Phase 2 — Chế độ Thông báo Discord: Có Ping Role & Không Ping (Im lặng) (`QĐ-3 = 3A`)

**Tệp sửa:**
- `workers/r2-storage/src/discordRelease.ts`
- `src/lib/apiAdminMutations.ts`
- `src/lib/uploadBatchHelpers.ts`
- `src/components/UploadBatchShelfBar.tsx`
- `src/components/UploadDropzone.tsx`
- `src/components/ShelfDetailHeroActions.tsx`
- `src/components/ShelfDetailHero.tsx`
- `src/components/ShelfDetailView.tsx`
- `src/components/LibraryCatalogView.tsx`

**Thay đổi chi tiết:**
- **Worker (`POST /api/admin/discord/announce-release`):**
  - Nhận thêm `pingRole?: boolean` (mặc định `true` nếu không truyền để tương thích ngược).
  - Nếu `pingRole === false`: truyền `mentionRoleIds = []` → không đính `content: "<@&...>"`, giữ `allowed_mentions: { parse: [] }` (0 ping thật).
  - Nếu `pingRole !== false`: truyền `mentionRoleIds = resolveReleaseRoleIds(env)`.
  - Trả thêm `pingEnabled: boolean`, `pingedRoles: number` và cập nhật `message` phản ánh đúng thực tế (có ping role / im lặng không ping / chưa cấu hình `DISCORD_RELEASE_ROLE_ID`).
- **Frontend:**
  - Trong `UploadDiscordReleaseToggle` (`UploadBatchShelfBar.tsx`) + `UploadDropzone.tsx`:
    - Sửa bỏ dòng mô tả cũ `"thông báo im lặng (0 ping)"`.
    - Khi tick bật thông báo, hiển thị 2 nút chọn chế độ: **`Có ping role`** | **`Không ping (im lặng)`** (lưu lựa chọn gần nhất trong `localStorage` nhẹ) và áp dụng cho cả nút gửi thủ công khi lô bị dừng giữa chừng.
  - Trong `ShelfDetailHeroActions.tsx` + `LibraryCatalogView.tsx`:
    - Bấm nút **"Thông báo Discord"** mở menu chọn 2 mục: **`Gửi có ping role`** và **`Gửi không ping (im lặng)`** (đóng khi click ra ngoài hoặc nhấn `Esc`).

**Rủi ro & Cách hoàn tác:**
- *Rủi ro:* `LibraryCatalogView.tsx` hiện sát giới hạn 500 dòng → giữ phần menu chọn chế độ nằm gọn trong `ShelfDetailHeroActions.tsx` và tinh gọn lại nếu vượt 500 dòng.
- *Hoàn tác:* Bỏ tham số `pingRole` và quay lại 1 nút bấm cũ.

---

### Phase 3 — Backend D1 + Cloudflare Worker: Role đặc biệt (`1A`) & Đồng bộ khoá Chương với Bộ/Tập (`2A`)

**Migration D1 mới (100% additive, 0 `DROP TABLE`):**
- `workers/r2-storage/migrations/0020_discord_roles_and_chapter_sync.sql`:
  - `ALTER TABLE discord_access ADD COLUMN discord_roles_json TEXT;`
  - `ALTER TABLE discord_access ADD COLUMN roles_synced_at INTEGER NOT NULL DEFAULT 0;`
  - `ALTER TABLE chapter_access_rules ADD COLUMN inherit_parent INTEGER NOT NULL DEFAULT 1;`
  - `CREATE TABLE IF NOT EXISTS shelf_role_grants (shelf_key TEXT NOT NULL, role_id TEXT NOT NULL, role_name TEXT, created_at INTEGER NOT NULL, PRIMARY KEY (shelf_key, role_id));` + index `idx_shelf_role_grants_role(role_id)`
  - `CREATE TABLE IF NOT EXISTS book_role_grants (book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, role_id TEXT NOT NULL, role_name TEXT, created_at INTEGER NOT NULL, PRIMARY KEY (book_id, role_id));` + index `idx_book_role_grants_role(role_id)`
  - `CREATE TABLE IF NOT EXISTS chapter_role_grants (book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, chapter_key TEXT NOT NULL, role_id TEXT NOT NULL, role_name TEXT, created_at INTEGER NOT NULL, PRIMARY KEY (book_id, chapter_key, role_id));` + index `idx_chapter_role_grants_role(role_id)`
- Tự nâng cấp an toàn bằng `ensureDiscordAccessTable`, `ensureShelfAccessTables`, `ensureBookChapterAccessTables` để chạy mượt ngay cả trước khi chạy `wrangler d1 migrations apply`.
- Giữ nguyên cột `access_mode = 'restricted'` trong `shelf_access_rules` / `book_access_rules` (không cần tạo lại bảng SQLite để sửa ràng buộc `CHECK`), kết hợp bảng `*_role_grants` và `*_guest_grants`.

**Tệp mới & sửa phía Worker:**
- **Mới:** `workers/r2-storage/src/discordRoles.ts` (`<= 300` dòng):
  - `parseDiscordRolesJson`, `sanitizeRoleGrantList`
  - `fetchGuildRolesForAdmin(env, forceRefresh)` — gọi `GET /guilds/{DISCORD_GUILD_ID}/roles`, cache RAM isolate 5 phút, lọc `@everyone`, sắp theo `position DESC`, có fallback graceful khi chưa đặt `DISCORD_BOT_TOKEN`.
  - `syncDiscordMemberRolesIfStale(env, discordUserId, currentRolesJson, rolesSyncedAt, options)` — TTL 10 phút, timeout `2.5s`: `200` cập nhật Role mới vào D1, `404` (rời server) xoá sạch Role về `[]`, lỗi mạng/timeout giữ nguyên Role đã cache để không gián đoạn đọc.
- **Sửa:**
  - `workers/r2-storage/src/discord.ts`: đọc `interaction.member.roles` và lưu `discord_roles_json`, `roles_synced_at` ngay khi thành viên bấm `🔔 Nhận chìa khoá` hoặc `/key` (**0 subrequest thêm**).
  - `workers/r2-storage/src/auth.ts`: thêm `discordRoles?: string[]` và `rolesSyncedAt?: number` vào `AuthContext` (đọc ngay trong `SELECT` sẵn có của `verifyAuth()`, 0 query D1 thêm), tự thêm cột `discord_roles_json` / `roles_synced_at` trong `ensureDiscordAccessTable`.
  - `workers/r2-storage/src/shelfAccessDb.ts`: hỗ trợ `allowedRoles` (`shelf_role_grants`), kiểm tra quyền Bộ = `userGrant OR roleGrant`, trả thêm `allowedRoleCount` trong `ownerShelfAccess` và `allowedRoles` trong `getAdminShelfAccessOverview`, tự sao chép/dọn `shelf_role_grants` khi đổi tên kệ.
  - `workers/r2-storage/src/bookChapterAccessDb.ts` & `workers/r2-storage/src/bookChapterAccessAdminDb.ts`:
    - Hỗ trợ `book_role_grants`, `chapter_role_grants` và `inherit_parent` (`1` mặc định).
    - Kiểm tra quyền Tập = `public` | (`restricted` → `bookUserGrant OR bookRoleGrant`) | (`inherit` → quyền Bộ).
    - Kiểm tra quyền Chương khoá = `chapterUserGrant OR chapterRoleGrant OR (inherit_parent === 1 && parentExplicitGrant)` — trong đó `parentExplicitGrant` là `true` nếu Tập đang `restricted` và khách có quyền Tập, HOẶC Tập đang `inherit`/`public` và Bộ đang `restricted` và khách có quyền Bộ (cả cá nhân lẫn Role).
  - `workers/r2-storage/src/guestAccessBatchDb.ts`: nạp thêm `shelf_role_grants`, `book_role_grants`, `chapter_role_grants`, `inherit_parent` ngay trong cùng 1 lượt `db.batch(...)` và áp dụng đúng công thức quyền Chương đồng bộ với Bộ/Tập.
  - `workers/r2-storage/src/booksDb.ts`: gọi `syncDiscordMemberRolesIfStale` cho phiên `guest` trước khi đánh giá `guest_locked`.
  - `workers/r2-storage/src/adminRoutes.ts`: thêm `GET /api/admin/discord-roles` và `POST /api/admin/discord-guests/:userId/sync-roles`.
  - `workers/r2-storage/src/shelfMutationsDb.ts`, `workers/r2-storage/src/discordAccessMatrixDb.ts`, `workers/r2-storage/src/backupExport.ts`, `workers/r2-storage/src/backupRoute.ts`: đồng bộ dọn kệ mồ côi, ma trận quyền và sao lưu/khôi phục JSON Owner (tương thích ngược file backup cũ).

**Rủi ro & Cách hoàn tác:**
- *Rủi ro 1:* Bot Discord thiếu quyền hoặc chưa cấu hình `DISCORD_BOT_TOKEN` → luôn xử lý graceful fallback (trả `configured: false` + cho nhập tay Role ID; không bao giờ ném lỗi 500 làm hỏng modal).
- *Rủi ro 2:* Rò rỉ quyền khi Tập đặt `public` đọc thử + Bộ `public` + Chương khoá → kiểm tra chặt điều kiện `parentExplicitGrant` chỉ đúng khi cấp Bộ (hoặc Tập) thực sự đang ở trạng thái `restricted` và khách có grant tường minh (cá nhân hoặc Role).
- *Hoàn tác:* Chạy `git revert`; các bảng/cột cộng thêm trên D1 không ảnh hưởng phiên bản Worker cũ.

---

### Phase 4 — Giao diện Frontend: Role đặc biệt & Đồng bộ khoá Chương (`1A` + `2A`)

**Tệp mới (nạp lười trong chunk modal phân quyền — `0 B` tăng ở entry `index-*.js`):**
- `src/lib/discordRolesApi.ts`: `fetchAdminDiscordRoles(refresh?)`, `syncAdminGuestRoles(userId)`.
- `src/components/DiscordRoleSelector.tsx`: chọn 1 hoặc nhiều Role thật từ Server Discord (chấm màu thật, tìm kiếm nhanh, tải lại Role, nhập tay Role ID + tên gợi nhớ).

**Tệp sửa:**
- `src/types.ts`: thêm `DiscordGuildRole`, `AccessGrantRole`; mở rộng `ShelfAccessSummary` (`allowedRoleCount?`), `ShelfAccessRuleDetail` (`allowedRoles?`), `BookAccessSummary` (`allowedRoleCount?`).
- `src/lib/shelfAccessApi.ts`, `src/lib/bookAccessApi.ts`, `src/lib/discordPresetsApi.ts`: hỗ trợ `allowedRoles`, `inheritParent`, `discordRoles`.
- `src/components/ShelfAccessModal.tsx`:
  - 3 thẻ chế độ: **`Mọi thành viên Discord`** | **`Khoá · Mở cho Role đặc biệt`** | **`Khoá · Chỉ thành viên chọn`**.
  - Ở chế độ Role đặc biệt: hiển thị `DiscordRoleSelector` + mục mở rộng tuỳ chọn *"Thêm thành viên ngoại lệ"* (dùng lại `ShelfAccessMemberList`).
- `src/components/BookAccessModal.tsx`:
  - 4 thẻ chế độ ở tab Tập: **`Theo bộ (Mặc định)`** | **`Mở công khai đọc thử`** | **`Khoá · Mở cho Role đặc biệt`** | **`Khoá riêng tập này`**.
  - Tab *"Khoá từng Chương"* truyền `discordRoles`, trạng thái `shelfRestricted` và đồng bộ `inheritParent` + `allowedRoles`.
- `src/components/BookChapterLockList.tsx`:
  - Bổ sung công tắc rõ ràng **"Tự đồng bộ quyền từ Bộ / Tập"** (mặc định **BẬT** cho mọi chương khoá, kèm nút bật/tắt nhanh và chú thích minh bạch).
  - Trong khung mở rộng từng chương khoá: cho phép chọn thêm **Role đặc biệt** (chip Role Discord) song song **Thành viên cụ thể**, cập nhật nút *"Áp dụng cho mọi chương đang khoá"* sao chép cả Role + Thành viên + chế độ đồng bộ.
- `src/components/ShelfDetailHeroActions.tsx`, `src/components/ShelfCoverCard.tsx`, `src/components/BookCard.tsx`: hiển thị nhãn gọn đẹp khi bộ/tập mở theo Role (ví dụ `2 role`, `1 role · 3 người`).
- `src/components/AdminDiscordGuestsPanel.tsx`, `src/components/AdminGuestAccessMatrixPanel.tsx`: hiển thị Role hiện tại của thành viên & nút *"Đồng bộ Role"* 1 chạm.

**Rủi ro & Cách hoàn tác:**
- *Rủi ro:* `BookAccessModal.tsx` đang ở 507 dòng (sát trần 500) → tách helper/sub-component gọn để mọi tệp đều `<= 500` dòng và không tăng entry bundle.
- *Hoàn tác:* Revert các component giao diện, giữ nguyên luồng cũ.

---

### Phase 5 — Unit Test, Kiểm thử & Cập nhật tài liệu

**Checklist kiểm thử bắt buộc trước khi xem là xong (`AGENTS.md` §7):**
1. **Kiểm tra tĩnh & Build:**
   - `npm run typecheck`
   - `npx tsc --noEmit` trong `workers/r2-storage`
   - `npm run lint` (0 lỗi, 0 cảnh báo, mọi file `<= 500` dòng)
   - `npm test` (bổ sung unit test cho: `announceDiscordReleases` với `pingRole: true/false`, đánh giá quyền Role đặc biệt ở cả 3 tầng Bộ/Tập/Chương, đồng bộ khoá Chương với Bộ/Tập ở cả 4 kịch bản `inherit_parent = 1/0`, tập `public` đọc thử + bộ `restricted`)
   - `npm run build` & `npm run check:bundle` (`index-*.js <= 86.04 kB` gzip)
2. **Kiểm thử thao tác thực tế:**
   - Kéo xuống cuối danh sách Tab `Thư viện` → bấm mở 1 bộ truyện → trang mở ngay từ đầu (Hero), bấm *"Quay lại Thư viện"* trở lại đúng vị trí lưới; bấm bộ ở *Cùng gu đọc* / *Cùng vũ trụ* → cuộn về đầu trang; đổi Tab `Trang chủ` ↔ `Thư viện` → về đầu trang.
   - Mở 1 cuốn sách có tiến độ cũ (chương giữa, cuộn giữa trang) → xác nhận vị trí đọc khôi phục chính xác, đóng sách không bị mất tiến độ.
   - Mở hộp *Tải sách* & trang Bộ → xác nhận chọn được `Có ping role` / `Không ping (im lặng)`, payload gửi lên Worker đúng `pingRole`.
   - Mở `ShelfAccessModal` & `BookAccessModal` → chọn chế độ *Role đặc biệt*, bật/tắt đồng bộ chương với Bộ/Tập, kiểm tra lưu & tải lại.
3. **Tài liệu:**
   - Ghi ADR `D-048` vào `docs/DECISIONS.md`.
   - Cập nhật `docs/ARCHITECTURE.md` (module mới, API mới, bảng/cột D1 mới).
   - Cập nhật `HANDOFF.md` ngay trong commit cuối.
