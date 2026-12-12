# Kế hoạch triển khai: Admin Ghim Tập sách lên "Thịnh hành tuần này" (`popular_overrides` — Kiểu A)

- **Ngày lập:** 2026-12-12
- **Kiến trúc đã chọn:** Kiểu A — Ghim cố định lên đầu (Pin) bằng bảng nhẹ `popular_overrides` trên Cloudflare D1 (`0 B` R2, `$0` Free Tier, `0` CDN ngoài, entry `index-*.js <= 86.04 kB` gzip).
- **Quyền hạn:** Chỉ Admin (`owner`) thấy nút & quản lý ghim; Khách Discord (`guest`) chỉ thấy danh sách *Thịnh hành tuần này* tự nhiên đã xếp các tập ghim lên đầu (`01, 02...`), không lộ metadata ghim.

---

## Chia Phase triển khai

### Phase 1 — Backend D1 & Worker (`popular_overrides`)

**Tệp mới & sửa:**
- **Mới:** `workers/r2-storage/migrations/0021_popular_overrides.sql` (100% additive, `0 DROP TABLE`):
  ```sql
  CREATE TABLE IF NOT EXISTS popular_overrides (
    book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 1,
    expires_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_popular_overrides_order
    ON popular_overrides(sort_order ASC, updated_at DESC);
  ```
- **Mới:** `workers/r2-storage/src/popularOverridesDb.ts` (`<= 220` dòng):
  - `ensurePopularOverridesTable(db)` (tự khởi tạo an toàn bằng `WeakSet<D1Database>`).
  - `loadActivePopularOverrides(db, now)` — trả danh sách bản ghi còn hiệu lực (`expires_at IS NULL OR expires_at > now`) sắp theo `sort_order ASC, updated_at DESC`.
  - `putAdminPopularOverride(db, bookId, rawBody)` — validate `bookId`, cho phép đặt:
    - `durationDays`: `7 | 14 | 30 | null` (`null` = ghim đến khi tự bỏ),
    - `sortOrder`: số nguyên `1..10` (mặc định `1` để đẩy thẳng lên vị trí `01`, khi cùng `sort_order` thì bản ghi mới nhất đứng trước).
    - Tự dọn các bản ghi đã hết hạn (`expires_at <= now`), kiểm tra giới hạn tối đa `10` tập ghim hoạt động cùng lúc (nếu cập nhật tập đang ghim vẫn hợp lệ).
    - Trả về `{ ok: true, override, popularOverrides, weeklyPopular }`.
  - `deleteAdminPopularOverride(db, bookId)` — bỏ ghim tay tức thì, trả `{ ok: true, popularOverrides, weeklyPopular }`.
  - `cleanupPopularOverridesForBooks(db, bookIds)` — dọn sạch khi xoá sách (`booksDb.ts`).
- **Sửa:**
  - `workers/r2-storage/schema.sql`: đồng bộ bảng `popular_overrides` & index.
  - `workers/r2-storage/src/weeklyPopular.ts`: đọc `loadActivePopularOverrides(db, now)` và đưa các tập ghim còn hiệu lực (tồn tại trong `validIds`) lên đầu danh sách `01, 02...`, các vị trí còn lại tới đủ `limit = 10` tiếp tục xếp hạng tự nhiên (`tier7d → tier30d → created_at DESC`), không trùng lặp.
  - `workers/r2-storage/src/booksDb.ts`:
    - `listBooksAndProgress`: với `auth.role === 'owner'`, trả thêm `popularOverrides: Record<string, { sortOrder, expiresAt, updatedAt }>` (ẩn hoàn toàn với `guest`, `0` request phụ khi mở `BookInfoModal`).
    - `deleteSingleBook` / `bulkDeleteBooks`: gọi `cleanupPopularOverridesForBooks`.
  - `workers/r2-storage/src/adminRoutes.ts`: thêm 2 endpoint `requireOwner(auth)`:
    - `PUT /api/admin/popular-overrides/:bookId`
    - `DELETE /api/admin/popular-overrides/:bookId`

**Rủi ro & Cách hoàn tác:**
- *Rủi ro:* Chưa kịp chạy migration `0021` trên D1 trước khi deploy Worker → `ensurePopularOverridesTable` tự chạy `CREATE TABLE IF NOT EXISTS`, đồng thời `weeklyPopular.ts` bắt lỗi an toàn nếu DB tạm lỗi nên không bao giờ làm vỡ `GET /api/books`.
- *Hoàn tác:* Revert code Worker; bảng `popular_overrides` độc lập không ảnh hưởng bảng nào khác.

---

### Phase 2 — Frontend API, Store & Giao diện `BookInfoModal` (Chỉ Admin)

**Tệp mới & sửa:**
- **Mới:** `src/lib/popularOverridesApi.ts` (nạp lười qua `BookInfoModal` / `Library2DDialogsHost` — `0 B` tăng ở entry `index-*.js`):
  - `pinBookToPopularApi(bookId, options: { durationDays: 7 | 14 | 30 | null; sortOrder?: number })`
  - `unpinBookFromPopularApi(bookId)`
  - Hỗ trợ fallback Local Dev (`localStorage`) để test trực tiếp ở chế độ dev cục bộ.
  - Gọi `clearLibraryStateCache()` sau khi lưu/xoá để ETag luôn tươi mới.
- **Mới:** `src/components/BookPopularPinPanel.tsx` (`<= 170` dòng — tách riêng giữ `BookInfoModal.tsx <= 500` dòng):
  - Panel mở gọn ngay trong `BookInfoModal` khi Admin bấm nút **"Đẩy lên Thịnh hành"** (hoặc **"Đang ghim Thịnh hành"** nếu tập đang được ghim):
    - Chọn nhanh thời hạn: **`7 ngày`** | **`14 ngày`** | **`30 ngày`** | **`Không hết hạn`**
    - Chọn vị trí ưu tiên: **`#01` … `#10`** (mặc định `#01`, hoặc giữ vị trí hiện tại khi cập nhật)
    - Hiện rõ hạn còn lại (ví dụ: *"Còn 6 ngày · hết hạn 19/12/2026"*) và nút **`Bỏ ghim`** 1 chạm.
- **Sửa:**
  - `src/types.ts`: thêm `PopularOverrideInfo = { sortOrder: number; expiresAt: number | null; updatedAt: number }`.
  - `src/lib/api.ts`: nhận `popularOverrides` từ `GET /api/books` (chỉ có ở `owner`).
  - `src/hooks/useLibraryDataStore.ts`: lưu `popularOverrides` trong state (xoá khi logout / non-owner), thêm `handlePopularOverridesChanged(popularOverrides, weeklyPopular)` để cập nhật tức thì dải *Thịnh hành tuần này* trên Trang chủ mà không cần tải lại trang.
  - `src/components/AuthenticatedLibraryShell.tsx`, `src/components/Library2DDialogsHost.tsx`, `src/components/BookInfoModal.tsx`:
    - Chỉ hiển thị nút/huy hiệu **"Đẩy lên Thịnh hành"** / **"🔥 Ghim Thịnh hành"** khi `sessionRole === 'owner'`.
    - Với `guest`: ẩn hoàn toàn, không render hay tải bất kỳ UI quản trị nào.

**Rủi ro & Cách hoàn tác:**
- *Rủi ro:* `BookInfoModal.tsx` đang ~397 dòng → tách `BookPopularPinPanel.tsx` giúp cả 2 file đều dưới 450 dòng và gọn nhẹ.
- *Hoàn tác:* Gỡ `BookPopularPinPanel` & state `popularOverrides`.

---

### Phase 3 — Unit Test, Kiểm tra CI & Cập nhật Tài liệu

**Checklist kiểm thử:**
1. Thêm unit test trong `tests/popularOverrides.test.ts`:
   - Ghim tập A (`sortOrder: 1`) và tập B (`sortOrder: 2`) → `computeWeeklyPopularBookIds` đặt đúng `[A, B, ...các tập đọc tự nhiên không trùng]`.
   - Tập ghim hết hạn (`expires_at <= now`) tự động không còn ở đầu danh sách và được dọn khi có cập nhật mới.
   - Giới hạn tối đa 10 tập ghim đang hoạt động, bỏ ghim (`DELETE`) trả ngay danh sách về xếp hạng tự nhiên, xoá sách tự dọn `popular_overrides`.
   - `GET /api/books` trả `popularOverrides` cho `owner` nhưng **không** trả cho `guest`.
   - Migration `0021_popular_overrides.sql` áp dụng sạch.
2. Chạy đủ: `npm run typecheck`, Worker `npx tsc --noEmit`, `npm run lint` (0/0), `npm test`, `npm run build`, `npm run check:bundle` (`<= 86.04 kB` gzip).
3. Cập nhật `docs/DECISIONS.md` (`D-049`), `docs/ARCHITECTURE.md` và `HANDOFF.md`.
