import type { Book } from '@/types';
import { stripDiacriticsLower } from '@/lib/authorHeuristics';

const UNCLASSIFIED_SHELF = 'kho chưa phân loại';

const ROMAN_VOLUME_MAP: Record<string, number> = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
  VII: 7,
  VIII: 8,
  IX: 9,
  X: 10,
  XI: 11,
  XII: 12,
  XIII: 13,
  XIV: 14,
  XV: 15,
  XVI: 16,
  XVII: 17,
  XVIII: 18,
  XIX: 19,
  XX: 20,
};

const ROMAN_PATTERN =
  'XX|XIX|XVIII|XVII|XVI|XV|XIV|XIII|XII|XI|IX|VIII|VII|VI|IV|III|II|X|V|I';

const PART_FALSE_POSITIVE_PREV = new Set([
  'mua',
  'thien',
  'dien',
  'be',
  'hoang',
  'thuoc',
  'duoi',
  'nha',
  'nghi',
  'toi',
  'vo',
  'chi',
  'dang',
  'mien',
  'phuong',
  'tam',
  'ky',
  'mot',
  'nua',
  'dau',
  'cuoi',
  'giua',
  'sang',
  'vao',
  'mat',
  'nang',
  'tap',
]);

const TECHNICAL_SHORT_TOKENS = new Set([
  '2d', '3d', '4d', '4k', '8k', 'a4', 'a5', 'b5', 'f1', 'mp3', 'mp4', 'ps4', 'ps5', 'pc', 'tv', 'vr', 'ai',
]);

// Ngoại truyện / Phiên ngoại / Side Story / Short Story / Extra / Special / Bonus / EX / SP / Gaiden / OVA / OAD
const EXPLICIT_SIDE_STORY_RE =
  /(?:^|[\s\-–—―−_:|：/([（［【.,])(?:ngoại\s+truyện|ngoai\s+truyen|phiên\s+ngoại|phien\s+ngoai|side\s+stor(?:y|ies)|short\s+stor(?:y|ies)|extra|special|bonus|gaiden|ova|oad|ex|sp)(?=$|[\s\-–—―−_:|：/)\]}］】.,]|\d)/iu;

// Nhãn SS độc lập (không khớp nhầm Class, Boss, Assassin, Princess, SSJ)
const SS_TOKEN_RE =
  /(?:^|[\s\-–—―−_:|：/([（［【.,])ss(?=$|[\s\-–—―−_:|：/)\]}］】.,]|\d)/iu;

const PRIMARY_VOL_NUM_RE =
  /(?:^|[\s\-–—―−_:|：/([（［【])(?:vol(?:ume)?|tập|tap|quyển|quyen|book|v|#)\.?\s*0*(\d{1,3}(?:[.,]\d+)?)(?:\s*[-–~]\s*\d{1,3})?(?=$|[\s\-–—―−_:|：/)\]}］】.,~])/giu;

const PRIMARY_VOL_ROMAN_RE = new RegExp(
  `(?:^|[\\s\\-–—―−_:|：/([（［【])(?:vol(?:ume)?|tập|tap|quyển|quyen|book)\\.?\\s*(${ROMAN_PATTERN})(?=$|[\\s\\-–—―−_:|：/)\\]}］】.,~])`,
  'giu',
);

const SECONDARY_VOL_NUM_RE =
  /(?:^|[\s\-–—―−_:|：/([（［【])(?:phần|phan|part|ep(?:isode)?)\.?\s*0*(\d{1,3}(?:[.,]\d+)?)(?:\s*[-–~]\s*\d{1,3})?(?=$|[\s\-–—―−_:|：/)\]}］】.,~])/giu;

const SECONDARY_VOL_ROMAN_RE = new RegExp(
  `(?:^|[\\s\\-–—―−_:|：/([（［【])(?:phần|phan|part)\\.?\\s*(${ROMAN_PATTERN})(?=$|[\\s\\-–—―−_:|：/)\\]}］】.,~])`,
  'giu',
);

const SIDE_STORY_NUM_RE =
  /(?:^|[\s\-–—―−_:|：/([（［【])(?:ngoại\s+truyện|ngoai\s+truyen|phiên\s+ngoại|phien\s+ngoai|side\s+stor(?:y|ies)|short\s+stor(?:y|ies)|extra|special|bonus|gaiden|ova|oad|ss|ex|sp)\.?\s*0*(\d{1,3}(?:[.,]\d+)?)(?=$|[\s\-–—―−_:|：/)\]}］】.,~])/giu;

const LEADING_VOL_BEFORE_SS_RE =
  /^0*(\d{1,3}(?:[.,]\d+)?)\s*(?:[-–—―−_:|：/(\s]*)ss(?=$|[\s\-–—―−_:|：/)\]}］】.,]|\d)/iu;

const TRAILING_BRACKET_NUM_RE =
  /(?:\(\s*0*(\d{1,3}(?:[.,]\d+)?)(?:\s*[-–~]\s*\d{1,3})?\s*\)|\[\s*0*(\d{1,3}(?:[.,]\d+)?)(?:\s*[-–~]\s*\d{1,3})?\s*\])\s*$/;

const TRAILING_DELIMITED_NUM_RE =
  /[-–—―−_:|：]\s*0*(\d{1,3}(?:[.,]\d+)?)(?:\s*[-–~]\s*\d{1,3})?(?:\s*(?:\([^)]*\)|\[[^\]]*\]))?\s*$/;

const MIDDLE_DELIMITED_NUM_RE = /[-–—―−_:|：]\s*0*(\d{1,2}(?:[.,]\d+)?)\s*[-–—―−_:|：]/;

const RELATIVE_LEADING_NUM_RE =
  /^0*(\d{1,3}(?:[.,]\d+)?)(?:\s*[-–~]\s*\d{1,3})?(?=$|[\s\-–—―−_:|：/([（［【.)\]])/;

const TRAILING_SPACE_NUM_RE =
  /\s+(0+\d{1,3}|[1-9]\d?(?:[.,]\d+)?)(?:\s*(?:\([^)]*\)|\[[^\]]*\]))?\s*$/;

const LEADING_PADDED_PREFIX_RE =
  /^(?:0+(\d{1,3})\s*[.\-_:|]\s+|\[\s*0*(\d{1,3})\s*\](?:\s*[.\-_:|])?\s+)\S/;

const STANDALONE_UPPER_ROMAN_RE = new RegExp(
  `^(?:${ROMAN_PATTERN})(?=$|[\\s\\-–—―−_:|：/([（［【])`,
);

const TRAILING_UPPER_ROMAN_RE = new RegExp(
  `(?:^|[\\s\\-–—―−_:|：])(${ROMAN_PATTERN})(?=$|\\s*[-–—―−_:|：/([（［【]|\\s*$)`,
);

const COMPACT_SUFFIX_NUM_RE = /^.+?[A-Za-zÀ-ỹ]{2,}(0+\d{1,3}|[1-9]\d?)$/;

const BRACKET_PART_RE =
  /(?:\(\s*|\[\s*|（\s*|【\s*)(?:(?:phần|phan|quyển|quyen|tập|tap)\s+)?(thượng|thuong|trung|hạ|ha)(?:\s*\)|\s*\]|\s*）|\s*】)/iu;

const AFTER_MARKER_PART_RE =
  /((?:^|[\s\-–—―−_:|：/([（［【])(?:(?:vol(?:ume)?|tập|tap|quyển|quyen|phần|phan|book|part|q|v|t)\.?\s*(?:\d+(?:[.,]\d+)?\s*)?|(?:ngoại\s+truyện|ngoai\s+truyen|phiên\s+ngoại|phien\s+ngoai|side\s+stor(?:y|ies)|short\s+stor(?:y|ies)|extra|special|bonus|ss|ex|sp|gaiden)(?:\s*\d+(?:[.,]\d+)?)?\s+)(?:[-–—―−_:|：/]\s*)?(?:(?:phần|phan|quyển|quyen)\s+)?)(thượng|thuong|trung|hạ|ha)(?=$|\s+(?:ss|ex|sp|extra|special|bonus|ngoại\s+truyện|ngoai\s+truyen)(?=$|[\s\-–—―−_:|：/)\]]|$)|\s*(?:[-–—―−_:|：/([（［【)\]]|$))/iu;

const DELIMITED_PART_RE =
  /(^|[-–—―−_:|：/]\s*)(?:(?:phần|phan|quyển|quyen|tập|tap)\s+)?(thượng|thuong|trung|hạ|ha)(?=$|\s+(?:ss|ex|sp|extra|special|bonus)(?=$|[\s\-–—―−_:|：/)\]]|$)|\s*(?:[-–—―−_:|：/([（［【)\]]|$))/iu;

const TRAILING_WORD_PART_RE = /^(.+?)\s+(thượng|thuong|trung|hạ|ha)\s*$/iu;

const UNCLASSIFIED_SERIES_CUT_RE =
  /\s*(?:[-–—―−_:|：/]\s*)?(?:(?:ngoại\s+truyện|ngoai\s+truyen|phiên\s+ngoại|phien\s+ngoai|side\s+stor(?:y|ies)|short\s+stor(?:y|ies)|extra|special|bonus|gaiden|ova|oad|ss|ex|sp)\b|(?:vol(?:ume)?|tập|tap|quyển|quyen|book|phần|phan|part)\.?[\s\d]).*$/iu;

export type BookPartOrder = 0 | 1 | 2 | 3;

export interface BookSortMeta {
  groupKey: string;
  /** 0 = chính truyện & SS gắn tập; 1 = ngoại truyện / phiên ngoại / side story / extra / special / bonus / EX / SP / Gaiden / SS lẻ */
  sideStoryTier: 0 | 1;
  /** 0 = có số tập, 1 = không có số tập */
  hasVolumeNum: 0 | 1;
  /** Số tập số học (Infinity nếu không có) */
  volumeNum: number;
  /** 0 = tập chính, 1 = SS gắn ngay sau tập của nó (VD `SS Tập 3` sau `Tập 3`) */
  isVolumeSS: 0 | 1;
  /** Chuỗi gốc đã bỏ Thượng/Trung/Hạ khi sách không có số tập (tránh lẫn arc kiểu Monogatari) */
  unnumberedBase: string;
  /** 0 = không có, 1 = Thượng, 2 = Trung, 3 = Hạ */
  partOrder: BookPartOrder;
  fullTitle: string;
  author: string;
}

export function normalizeSortKey(value: string): string {
  return value
    .normalize('NFC')
    .trim()
    .replace(/\s*[-–—―−_:|：]+\s*/g, ' ')
    .replace(/\s+/g, ' ');
}

export function compareVietnameseText(a: string, b: string): number {
  const keyA = normalizeSortKey(a);
  const keyB = normalizeSortKey(b);
  const primary = keyA.localeCompare(keyB, 'vi', { numeric: true, sensitivity: 'base' });
  if (primary !== 0) return primary;
  return keyA.localeCompare(keyB, 'vi', { numeric: true, sensitivity: 'variant' });
}

function parseNumberToken(raw: string | undefined): number | null {
  if (!raw) return null;
  const parsed = Number.parseFloat(raw.replace(',', '.'));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function matchLastNumber(input: string, regex: RegExp): number | null {
  regex.lastIndex = 0;
  let last: number | null = null;
  let match = regex.exec(input);
  while (match !== null) {
    const candidate = parseNumberToken(match[1]);
    if (candidate !== null) last = candidate;
    match = regex.exec(input);
  }
  return last;
}

function matchLastRoman(input: string, regex: RegExp): number | null {
  regex.lastIndex = 0;
  let last: number | null = null;
  let match = regex.exec(input);
  while (match !== null) {
    const num = ROMAN_VOLUME_MAP[(match[1] || '').toUpperCase()];
    if (typeof num === 'number') last = num;
    match = regex.exec(input);
  }
  return last;
}

function partTokenToOrder(token: string): BookPartOrder {
  const ascii = stripDiacriticsLower(token);
  if (ascii === 'thuong') return 1;
  if (ascii === 'trung') return 2;
  if (ascii === 'ha') return 3;
  return 0;
}

function cleanRemovedPartTitle(value: string): string {
  return value
    .replace(/\s*[-–—―−_:|：/]+\s*(?=[-–—―−_:|：/]|$)/g, ' ')
    .replace(/^[\s\-–—―−_:|：/]+|[\s\-–—―−_:|：/]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Nhận diện nhãn `Thượng` (1) → `Trung` (2) → `Hạ` (3) tránh bắt nhầm từ ghép tiếng Việt
 * như `Mùa hạ`, `Thiên hạ`, `Trung học`, `Thượng cổ`, `Tập trung học bài`.
 */
export function extractBookPartOrder(input: string): {
  partOrder: BookPartOrder;
  withoutPart: string;
} {
  const clean = input.normalize('NFC').trim();
  if (!clean) return { partOrder: 0, withoutPart: '' };

  const bracket = clean.match(BRACKET_PART_RE);
  if (bracket && bracket.index !== undefined) {
    const partOrder = partTokenToOrder(bracket[1]);
    const withoutPart = cleanRemovedPartTitle(
      `${clean.slice(0, bracket.index)} ${clean.slice(bracket.index + bracket[0].length)}`,
    );
    return { partOrder, withoutPart };
  }

  const afterMarker = clean.match(AFTER_MARKER_PART_RE);
  if (afterMarker && afterMarker.index !== undefined) {
    const partOrder = partTokenToOrder(afterMarker[2]);
    const prefix = afterMarker[1] || '';
    const withoutPart = cleanRemovedPartTitle(
      `${clean.slice(0, afterMarker.index)}${prefix} ${clean.slice(afterMarker.index + afterMarker[0].length)}`,
    );
    return { partOrder, withoutPart };
  }

  const delimited = clean.match(DELIMITED_PART_RE);
  if (delimited && delimited.index !== undefined) {
    const partOrder = partTokenToOrder(delimited[2]);
    const withoutPart = cleanRemovedPartTitle(
      `${clean.slice(0, delimited.index)} ${clean.slice(delimited.index + delimited[0].length)}`,
    );
    return { partOrder, withoutPart };
  }

  const trailing = clean.match(TRAILING_WORD_PART_RE);
  if (trailing) {
    const before = trailing[1].trim();
    const prevWord = stripDiacriticsLower(before.split(/[\s\-–—―−_:|：/]+/).pop() || '');
    if (prevWord && !PART_FALSE_POSITIVE_PREV.has(prevWord)) {
      return {
        partOrder: partTokenToOrder(trailing[2]),
        withoutPart: cleanRemovedPartTitle(before),
      };
    }
  }

  return { partOrder: 0, withoutPart: clean };
}

function stripShelfPrefixForSort(
  fullTitle: string,
  shelfName: string,
): { relative: string; matchedShelf: boolean } {
  const normTitle = fullTitle.normalize('NFC').trim();
  const normShelf = shelfName.normalize('NFC').trim();
  if (!normShelf || normShelf.toLocaleLowerCase('vi') === UNCLASSIFIED_SHELF) {
    return { relative: normTitle, matchedShelf: false };
  }
  const lowerTitle = normTitle.toLocaleLowerCase('vi');
  const lowerShelf = normShelf.toLocaleLowerCase('vi');
  if (lowerTitle.startsWith(lowerShelf) && normTitle.length > normShelf.length) {
    const after = normTitle.slice(normShelf.length);
    if (/^[\s\-–—―−_:|：/([（［【]/.test(after)) {
      const rest = after.replace(/^[\s\-–—―−_:|：/]+/, '').trim();
      if (rest) return { relative: rest, matchedShelf: true };
    }
  }
  return { relative: normTitle, matchedShelf: false };
}

function extractAttachedVolumeNumber(text: string, matchedShelf: boolean): number | null {
  const primary = matchLastNumber(text, PRIMARY_VOL_NUM_RE);
  if (primary !== null) return primary;
  const primaryRoman = matchLastRoman(text, PRIMARY_VOL_ROMAN_RE);
  if (primaryRoman !== null) return primaryRoman;
  const secondary = matchLastNumber(text, SECONDARY_VOL_NUM_RE);
  if (secondary !== null) return secondary;
  const secondaryRoman = matchLastRoman(text, SECONDARY_VOL_ROMAN_RE);
  if (secondaryRoman !== null) return secondaryRoman;
  if (matchedShelf) {
    const beforeSS = text.match(LEADING_VOL_BEFORE_SS_RE);
    if (beforeSS) return parseNumberToken(beforeSS[1]);
  }
  return null;
}

function extractFallbackVolumeNumber(text: string, matchedShelf: boolean): number | null {
  const bracket = text.match(TRAILING_BRACKET_NUM_RE);
  if (bracket) return parseNumberToken(bracket[1] ?? bracket[2]);

  if (matchedShelf) {
    const relLead = text.match(RELATIVE_LEADING_NUM_RE);
    if (relLead) return parseNumberToken(relLead[1]);
    const relRoman = text.match(STANDALONE_UPPER_ROMAN_RE);
    if (relRoman) {
      const val = ROMAN_VOLUME_MAP[relRoman[0]];
      if (typeof val === 'number') return val;
    }
  }

  const trailingDelim = text.match(TRAILING_DELIMITED_NUM_RE);
  if (trailingDelim) return parseNumberToken(trailingDelim[1]);

  const middleDelim = text.match(MIDDLE_DELIMITED_NUM_RE);
  if (middleDelim) return parseNumberToken(middleDelim[1]);

  const trailingSpace = text.match(TRAILING_SPACE_NUM_RE);
  if (trailingSpace) return parseNumberToken(trailingSpace[1]);

  const leadingPadded = text.match(LEADING_PADDED_PREFIX_RE);
  if (leadingPadded) return parseNumberToken(leadingPadded[1] ?? leadingPadded[2]);

  const trailingRoman = text.match(TRAILING_UPPER_ROMAN_RE);
  if (trailingRoman) {
    const val = ROMAN_VOLUME_MAP[trailingRoman[1]];
    if (typeof val === 'number') return val;
  }

  if (!TECHNICAL_SHORT_TOKENS.has(text.trim().toLocaleLowerCase('vi'))) {
    const compact = text.match(COMPACT_SUFFIX_NUM_RE);
    if (compact) return parseNumberToken(compact[1]);
  }

  return null;
}

function deriveUnclassifiedGroupKey(fullTitle: string, withoutPart: string): string {
  const cut = withoutPart.replace(UNCLASSIFIED_SERIES_CUT_RE, '').trim();
  const base = cleanRemovedPartTitle(cut || withoutPart || fullTitle);
  return base || fullTitle;
}

export function buildBookSortMeta(
  fullTitle: string,
  author: string,
  shelf?: string,
): BookSortMeta {
  const normTitle = fullTitle.normalize('NFC').trim();
  const normShelf = (shelf || '').normalize('NFC').trim();
  const isUnclassified = !normShelf || normShelf.toLocaleLowerCase('vi') === UNCLASSIFIED_SHELF;

  const { relative, matchedShelf } = stripShelfPrefixForSort(normTitle, normShelf);
  const { partOrder, withoutPart } = extractBookPartOrder(relative);
  const fullPart = matchedShelf ? null : extractBookPartOrder(normTitle);

  const hasExplicitSideStory = EXPLICIT_SIDE_STORY_RE.test(relative);
  const hasSS = !hasExplicitSideStory && SS_TOKEN_RE.test(relative);

  let sideStoryTier: 0 | 1 = 0;
  let isVolumeSS: 0 | 1 = 0;
  let volumeNum: number | null = null;

  if (hasExplicitSideStory) {
    sideStoryTier = 1;
    volumeNum =
      extractAttachedVolumeNumber(withoutPart, matchedShelf) ??
      matchLastNumber(withoutPart, SIDE_STORY_NUM_RE) ??
      extractFallbackVolumeNumber(withoutPart, matchedShelf);
  } else if (hasSS) {
    const attachedVol = extractAttachedVolumeNumber(withoutPart, matchedShelf);
    if (attachedVol !== null) {
      sideStoryTier = 0;
      isVolumeSS = 1;
      volumeNum = attachedVol;
    } else {
      sideStoryTier = 1;
      volumeNum =
        matchLastNumber(withoutPart, SIDE_STORY_NUM_RE) ??
        extractFallbackVolumeNumber(withoutPart, matchedShelf);
    }
  } else {
    sideStoryTier = 0;
    volumeNum =
      extractAttachedVolumeNumber(withoutPart, matchedShelf) ??
      extractFallbackVolumeNumber(withoutPart, matchedShelf);
  }

  const groupKey = isUnclassified
    ? deriveUnclassifiedGroupKey(normTitle, fullPart?.withoutPart ?? withoutPart)
    : normShelf;

  const hasVolumeNum: 0 | 1 = volumeNum !== null ? 0 : 1;

  return {
    groupKey,
    sideStoryTier,
    hasVolumeNum,
    volumeNum: volumeNum !== null ? volumeNum : Number.POSITIVE_INFINITY,
    isVolumeSS,
    unnumberedBase: hasVolumeNum === 1 ? withoutPart : '',
    partOrder,
    fullTitle: normTitle,
    author: author.normalize('NFC').trim(),
  };
}

export function compareBookSortMeta(a: BookSortMeta, b: BookSortMeta): number {
  const byGroup = compareVietnameseText(a.groupKey, b.groupKey);
  if (byGroup !== 0) return byGroup;
  if (a.sideStoryTier !== b.sideStoryTier) return a.sideStoryTier - b.sideStoryTier;
  if (a.hasVolumeNum !== b.hasVolumeNum) return a.hasVolumeNum - b.hasVolumeNum;
  if (a.volumeNum !== b.volumeNum) return a.volumeNum - b.volumeNum;
  if (a.isVolumeSS !== b.isVolumeSS) return a.isVolumeSS - b.isVolumeSS;
  if (a.hasVolumeNum === 1) {
    const byBase = compareVietnameseText(a.unnumberedBase, b.unnumberedBase);
    if (byBase !== 0) return byBase;
  }
  if (a.partOrder !== b.partOrder) return a.partOrder - b.partOrder;
  const byTitle = compareVietnameseText(a.fullTitle, b.fullTitle);
  if (byTitle !== 0) return byTitle;
  return compareVietnameseText(a.author, b.author);
}

export function sortBooksByMeta(
  books: Book[],
  resolveTitle: (book: Book) => string,
): Book[] {
  const decorated = books.map((book) => ({
    book,
    meta: buildBookSortMeta(resolveTitle(book), book.author, book.shelf),
  }));
  decorated.sort((a, b) => compareBookSortMeta(a.meta, b.meta));
  return decorated.map((item) => item.book);
}
