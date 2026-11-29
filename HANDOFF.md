# HANDOFF
Cập nhật: 2026-11-29 13:06 | Nhánh: fix/ios-reader-crash-autoscroll | Build: 🟢 XANH (`typecheck`, `lint` 0 lỗi/0 cảnh báo, `48/48` test, `build` `54.12 kB`, `check:bundle`)
Nhiệm vụ hiện tại: **Vá lỗi trắng nửa dưới + sập tab trên iOS Chrome (`WKWebView` OOM) và lỗi Tự động cuộn không ẩn thanh Header/Footer — Đã hoàn tất kiểm thử & sẵn sàng tạo PR vào `main`**.
Sổ khác: AGENTS.md (luật) · docs/ARCHITECTURE.md · docs/DECISIONS.md

## Đang làm dở
- Chưa có phần dở; chỉ cần mở Pull Request từ `fix/ios-reader-crash-autoscroll` vào `main` và merge khi CI xanh để deploy lên `https://ofu.lol` (không sửa Cloudflare Worker).

## Xong trong nhánh này
- **Chống sập tab & trắng trang trên iOS `WKWebView` (`src/components/ReaderDomScrollStage.tsx`, `src/styles/reader.css`, `src/lib/readingEstimate.ts`, `src/hooks/useDomReadingRuler.ts`, `src/lib/parsers.ts`, `src/components/ReaderView.tsx`):**
  - Bỏ animation `fade-in` (`opacity + transform`) khỏi thẻ `<article>` bọc toàn bộ chương dài để không cấp phát GPU backing layer khổng lồ trên iOS.
  - Chuyển Thanh dẫn mắt khối chữ sang đổi màu `--reader-ruler-dim-color` theo 4 theme đọc (0 `opacity < 1`, 0 `transition: opacity` trên hàng trăm thẻ `<p>`).
  - Cache danh sách khối cấp cao nhất và dùng tìm nhị phân `O(log N)` (`selectRulerFocusIndices`) + chỉ ghi delta `classList` trong `useDomReadingRuler`.
  - Gắn `img.decoding = 'async'` cho ảnh EPUB nạp lười và tắt prefetch ảnh chương kế tiếp sau `150ms` trên thiết bị di động hạn chế RAM (`isConstrainedMobileDevice()`).
- **Tự động cuộn & hiệu năng cuộn (`src/hooks/useReaderController.ts`, `src/hooks/useReaderChapterProgress.ts`, `src/components/ReaderScrollEnhancements.tsx`, `src/components/ReaderView.tsx`, `src/components/GuestCanvasReader.tsx`):**
  - Sửa `updateImmersiveOnScroll` bằng `stepImmersiveScrollTracker` tích luỹ quãng cuộn theo điểm neo `anchorTop` → Tự động cuộn (`+1–2 px/frame`) và vuốt chậm đều tự ẩn Header/Footer sau `> 24px` và hiện lại khi cuộn ngược `> 18px`.
  - Hạ thanh `ReaderAutoScrollBar` sát mép dưới (`bottom-4`, `opacity-80`) khi `immersiveHidden` bật và dùng `commitScrollRatio` (ngưỡng `0.002`) để cắt re-render React 60Hz khi cuộn.
- **Kiểm thử & Kế hoạch (`tests/readerImmersiveAndRuler.test.ts`, `docs/plans/ios-reader-crash-and-autoscroll.md`, `docs/ARCHITECTURE.md`):**
  - Bổ sung 7 unit test hồi quy mới (`48/48` pass).

## Bước tiếp theo
1. Mở Pull Request trên GitHub từ `fix/ios-reader-crash-autoscroll` vào `main`, chờ CI xanh và merge để tự deploy Frontend lên `https://ofu.lol`.
2. Kiểm tra lại trực tiếp trên iPhone (đóng/mở lại chương dài + bật Tự động cuộn).

## Lỗi / chặn
- Không có lỗi/chặn. Giữ nguyên các tệp/thư mục chưa theo dõi sẵn ở thư mục gốc (`Gemini_Generated_Image_*.png`, `IMG_4018.JPG`, `Loi/`, `hatsune-miku_.../`).
