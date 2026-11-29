import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  type ImmersiveScrollTracker,
  stepImmersiveScrollTracker,
} from '../src/hooks/useReaderController';
import {
  type VerticalBounds,
  selectRulerFocusIndices,
} from '../src/hooks/useDomReadingRuler';
import { buildReaderTypographyStyle } from '../src/lib/readingEstimate';
import { DEFAULT_READER_SETTINGS } from '../src/lib/readerSettingsStorage';

describe('stepImmersiveScrollTracker (Auto-scroll & slow scroll)', () => {
  it('ẩn Header/Footer khi Tự động cuộn nhích +1px/frame tích luỹ vượt 24px', () => {
    const tracker: ImmersiveScrollTracker = { lastTop: 300, anchorTop: 300, direction: 0 };
    const actions: string[] = [];
    for (let y = 301; y <= 330; y += 1) {
      actions.push(stepImmersiveScrollTracker(tracker, y, false));
    }
    // Tại y = 325 (tích luỹ +25 > 24) phải trả 'hide'
    assert.equal(actions[23], 'none');
    assert.equal(actions[24], 'hide');
    assert.equal(tracker.anchorTop, 325);
  });

  it('hiện lại Header/Footer khi đảo chiều cuộn lên chậm vượt 18px', () => {
    const tracker: ImmersiveScrollTracker = { lastTop: 500, anchorTop: 500, direction: 1 };
    let shownAt = -1;
    for (let y = 498; y >= 470; y -= 2) {
      const action = stepImmersiveScrollTracker(tracker, y, false);
      if (action === 'show') {
        shownAt = y;
        break;
      }
    }
    assert.equal(shownAt, 480);
  });

  it('luôn hiện ở đầu trang (< 48px) và giữ im khi suppressed = true', () => {
    const tracker: ImmersiveScrollTracker = { lastTop: 200, anchorTop: 200, direction: 1 };
    assert.equal(stepImmersiveScrollTracker(tracker, 400, true), 'none');
    assert.equal(tracker.anchorTop, 400);
    assert.equal(stepImmersiveScrollTracker(tracker, 30, false), 'show');
  });
});

describe('selectRulerFocusIndices (O(log N) binary search cho chương dài)', () => {
  it('tìm chính xác các đoạn giao dải [bandTop, bandBottom] trong chương 1000 đoạn với < 30 lần đo DOM', () => {
    const blocks: VerticalBounds[] = Array.from({ length: 1000 }, (_, i) => ({
      top: i * 100,
      bottom: i * 100 + 80,
    }));
    let calls = 0;
    const indices = selectRulerFocusIndices(
      blocks.length,
      (i) => {
        calls += 1;
        return blocks[i];
      },
      50_250,
      50_510,
    );
    assert.deepEqual(indices, [502, 503, 504, 505]);
    assert.ok(calls < 30, `Kỳ vọng < 30 lần đọc getBounds nhưng đo được ${calls}`);
  });

  it('fallback chọn đúng 1 đoạn gần tâm dải nhất khi dải rơi vào khoảng trống giữa 2 đoạn', () => {
    const blocks: VerticalBounds[] = [
      { top: 0, bottom: 80 },
      { top: 500, bottom: 580 },
    ];
    assert.deepEqual(
      selectRulerFocusIndices(blocks.length, (i) => blocks[i], 150, 250),
      [0],
    );
    assert.deepEqual(
      selectRulerFocusIndices(blocks.length, (i) => blocks[i], 360, 440),
      [1],
    );
  });
});

describe('iOS WebKit GPU safety for Reading Ruler & ReaderDomScrollStage', () => {
  it('buildReaderTypographyStyle cấp --reader-ruler-dim-color cho đủ 4 theme đọc', () => {
    for (const theme of ['paper', 'sepia', 'dark', 'midnight'] as const) {
      const style = buildReaderTypographyStyle({
        ...DEFAULT_READER_SETTINGS,
        theme,
      }) as Record<string, string | number>;
      assert.match(String(style['--reader-ruler-dim-color']), /^rgba\(/);
    }
  });

  it('CSS Thanh dẫn mắt dùng đổi màu chữ thay vì opacity + transition hàng loạt và <article> bỏ fade-in', () => {
    const css = readFileSync('src/styles/reader.css', 'utf8');
    const rulerSection = css.slice(css.indexOf('.reading-content.reader-ruler-active p'));
    assert.match(rulerSection, /color:\s*var\(--reader-ruler-dim-color/);
    assert.doesNotMatch(rulerSection, /transition:\s*opacity/);

    const stageTsx = readFileSync('src/components/ReaderDomScrollStage.tsx', 'utf8');
    const articleTag = stageTsx.slice(stageTsx.indexOf('<article'), stageTsx.indexOf('<header'));
    assert.doesNotMatch(articleTag, /fade-in/);
  });
});
