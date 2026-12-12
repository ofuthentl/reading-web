export function toBase64Url(input: string): string {
  return btoa(input).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  return atob(padded);
}

let ephemeralCompareKeyPromise: Promise<CryptoKey> | null = null;

function getEphemeralCompareKey(): Promise<CryptoKey> {
  if (!ephemeralCompareKeyPromise) {
    const rawKey = new Uint8Array(32);
    crypto.getRandomValues(rawKey);
    ephemeralCompareKeyPromise = crypto.subtle.importKey(
      'raw',
      rawKey,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
  }
  return ephemeralCompareKeyPromise;
}

/**
 * So sánh hằng thời gian (constant-time) không lộ độ dài chuỗi:
 * băm 2 giá trị bằng HMAC-SHA-256 (32 byte cố định, khoá ngẫu nhiên theo isolate)
 * rồi so sánh trực tiếp bằng `crypto.subtle.timingSafeEqual`.
 */
export async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const key = await getEphemeralCompareKey();
  const [macA, macB] = await Promise.all([
    crypto.subtle.sign('HMAC', key, encoder.encode(a)),
    crypto.subtle.sign('HMAC', key, encoder.encode(b)),
  ]);
  const subtleWithTse = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (x: ArrayBufferView | ArrayBuffer, y: ArrayBufferView | ArrayBuffer) => boolean;
  };
  if (typeof subtleWithTse.timingSafeEqual === 'function') {
    return subtleWithTse.timingSafeEqual(macA, macB);
  }
  const viewA = new Uint8Array(macA);
  const viewB = new Uint8Array(macB);
  let diff = 0;
  for (let i = 0; i < viewA.length; i += 1) {
    diff |= viewA[i] ^ viewB[i];
  }
  return diff === 0;
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function computeUserAgentHash(userAgent: string): Promise<string> {
  const digest = await sha256Hex(`ua-v1:${userAgent.trim()}`);
  return digest.slice(0, 24);
}

export async function signPayload(payload: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return toBase64Url(String.fromCharCode(...new Uint8Array(sig)));
}
