const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

/** URL 安全的短 ID（去掉了易混淆字符） */
export function makeSlug(len = 10): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return out;
}
