# Kế hoạch vá lỗi sập tab iOS (`WKWebView` OOM) & Tự động cuộn không ẩn thanh công cụ

## 1. Bối cảnh & Bằng chứng lỗi
Từ 2 video và 2 ảnh chụp màn hình trên Chrome iOS (`WKWebView`) trong thư mục `Loi/`:
1. **Video 1 (`1795931439884...mp4`):**
   - Bật **Tự động cuộn** (`3/10` → `5/10`), cuộn liên tục hàng trăm pixel nhưng thanh Header và Footer không tự ẩn (`Immersive Mode` không kích hoạt) do `updateImmersiveOnScroll` ghi đè `lastScrollTopRef` mỗi frame (`+1–2 px/frame <= 24px`).
   - Thanh điều khiển `Tốc độ 5/10` nổi cao đè lên văn bản khi cuộn; đồng thời `setChapterScrollRatio` chạy 60 lần/giây + `useDomReadingRuler` quét `querySelectorAll` & `getBoundingClientRect()` toàn bộ ~500–800 thẻ `<p>` mỗi frame gây khựng nhẹ.
2. **Video 2 (`1795931439893...mp4`):**
   - Đọc chương dài (`CHƯƠNG 1`, `~1g 15p` đọc), bấm `←` về Trang chủ rồi bấm mở lại ngay lập tức → nửa dưới văn bản trắng trơn (mất GPU tile `TileGrid`) → `0.25s` sau iOS Jetsam bắn hạ tiến trình `WKWebView WebContent` (`"Không thể mở trang này"`).
   - Nguyên nhân cộng hưởng:
     - `<article className="fade-in">` chạy `animation: opacity + transform` trên toàn bộ chương cao hàng chục nghìn px (`×3 DPR`).
     - Thanh dẫn mắt (`readingRuler`) đặt `opacity: 0.32; transition: opacity 160ms` đồng loạt trên hàng trăm `<p>` → bùng nổ GPU compositing layer (`CALayer`/`IOSurface`).
     - Prefetch ảnh chương kế tiếp chạy ngay sau `150ms` trên iOS cùng vòng 4 `rAF` khôi phục `scrollTop`.

## 2. Các phase triển khai

### Phase 1 — Chống sập tab & trắng trang trên iOS `WKWebView`
- **`src/components/ReaderDomScrollStage.tsx`:** Bỏ `fade-in` (`opacity + transform`) khỏi thẻ `<article>` bọc toàn bộ chương dài.
- **`src/lib/readingEstimate.ts` & `src/styles/reader.css`:**
  - Thêm biến CSS `--reader-ruler-dim-color` theo 4 theme đọc (`paper`, `sepia`, `dark`, `midnight`) trong `buildReaderTypographyStyle`.
  - Chuyển Thanh dẫn mắt cho khối chữ (`p, blockquote, li, h1..h4, table`) sang đổi màu `color: var(--reader-ruler-dim-color)` (không dùng `opacity < 1` + `transition: opacity`) để triệt tiêu **0 GPU compositing layer** trên hàng trăm `<p>` mà vẫn giữ nguyên 100% hiệu ứng thị giác trên cả Cuộn dọc lẫn Lật trang.
- **`src/hooks/useDomReadingRuler.ts`:**
  - Cache danh sách `blocks` cấp cao nhất 1 lần theo chương/nội dung thay vì `querySelectorAll` + `.closest()` mỗi frame.
  - Dùng tìm kiếm nhị phân `O(log N)` theo `getBoundingClientRect()` chỉ đọc vùng quanh dải `[bandTop, bandBottom]` và chỉ cập nhật `classList` cho tập delta `prevFocused` → giảm từ ~800 lần đọc/ghi DOM xuống ~15 lần đọc / 0–4 lần ghi mỗi frame.
- **`src/lib/parsers.ts` & `src/components/ReaderView.tsx`:**
  - Gắn `img.decoding = 'async'` cho ảnh EPUB nạp lười.
  - Tắt prefetch ảnh chương kế tiếp ngay sau `150ms` trên thiết bị di động hạn chế RAM (`isConstrainedMobileDevice()`), giữ nguyên tải theo yêu cầu khi sang chương.

### Phase 2 — Sửa Tự động cuộn ẩn Header/Footer & giảm re-render 60Hz khi cuộn
- **`src/hooks/useReaderController.ts`:**
  - Tách hàm thuần `stepImmersiveScrollTracker` theo dõi điểm neo tích luỹ (`anchorTop`, `lastTop`, `direction`) chỉ reset khi đảo chiều hoặc sau khi kích hoạt `hide`/`show` → Tự động cuộn (`+1–2 px/frame`) và vuốt chậm đều tự ẩn Header/Footer sau khi cuộn qua `> 24px` (và hiện lại khi cuộn ngược `> 18px` hoặc ở đầu chương `< 48px`).
- **`src/components/ReaderScrollEnhancements.tsx` & `src/components/ReaderView.tsx` & `src/components/GuestCanvasReader.tsx`:**
  - Hạ thanh mini `ReaderAutoScrollBar` sát mép dưới (`bottom-4`) và giảm độ nổi nhẹ khi `immersiveHidden` đang bật để đỡ che văn bản.
  - Chỉ commit `setChapterScrollRatio` khi lệch `>= 0.002` (hoặc chạm `0`/`1`) trong khi vẫn giữ `chapterScrollRatioRef` & `queueProgressSave` chính xác tức thì, và đổi `handleContentSelectionEnd` đọc từ `chapterScrollRatioRef` → cắt re-render React từ 60 lần/giây xuống ~0.3 lần/giây.

### Phase 3 — Kiểm thử & Tài liệu
- Thêm unit test `tests/readerImmersiveAndRuler.test.ts` kiểm thử `stepImmersiveScrollTracker` (tự cuộn `+1px/frame`, đảo chiều, `suppressed`, đầu trang), `buildReaderTypographyStyle` (`--reader-ruler-dim-color` cho 4 theme) và tìm kiếm nhị phân dải Thanh dẫn mắt.
- Chạy `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run check:bundle`.
- Cập nhật `HANDOFF.md` và `docs/ARCHITECTURE.md` trong cùng commit.

## 3. Rủi ro & Cách hoàn tác
- **Rủi ro thấp:**
  - Đổi Thanh dẫn mắt từ `opacity` sang `color`: các liên kết chú thích (`sup a[href]`) bên trong đoạn mờ cần tuân theo màu mờ khi không focus và trả về màu đỏ thẫm khi focus → đã kiểm soát bằng quy tắc CSS cụ thể trong `reader.css`.
  - Tìm kiếm nhị phân trong `useDomReadingRuler`: an toàn tuyệt đối cho luồng đọc dọc 1 cột (chỉ chạy khi `!isPaginated`), kèm kiểm tra ranh giới để luôn tìm đúng khối gần nhất kể cả khi 2 đoạn cách xa nhau qua ảnh/hr.
  - Throttle `setChapterScrollRatio` ngưỡng `0.002` (0.2% chương): không ảnh hưởng `%` cuốn làm tròn nguyên hay vị trí lưu tiến độ D1 (vì `queueProgressSave` vẫn nhận `ratio` thô chính xác).
- **Cách hoàn tác:** `git revert` commit trên nhánh `fix/ios-reader-crash-autoscroll` hoặc bỏ PR trước khi merge vào `main`.

## 4. Checklist kiểm thử
- [x] `npm run typecheck` sạch lỗi
- [x] `npm run lint` sạch lỗi (0 lỗi, 0 cảnh báo, mọi file `<= 500` dòng)
- [x] `npm test` toàn bộ `48/48` test xanh (gồm `tests/readerImmersiveAndRuler.test.ts`)
- [x] `npm run build` & `npm run check:bundle` xanh (`index-*.js = 54.12 kB` gzip `<= 86.04 kB`)
- [x] Xác minh tự động: tự cuộn `+1px/frame` ẩn Header/Footer sau 25px, cuộn ngược 19px hiện lại; `.reading-content.reader-ruler-active p` không còn `opacity` / `transition: opacity`; `<article>` không còn `fade-in`.
