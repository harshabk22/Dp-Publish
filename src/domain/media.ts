export type SupportedImageMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic';

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1']);

/**
 * Verifies real image format via binary magic bytes rather than trusting client MIME headers.
 */
export function detectImageMimeFromBytes(buffer: Buffer | Uint8Array | null | undefined): SupportedImageMime | null {
  if (!buffer || buffer.length < 6) return null;
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);

  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    b.length >= 8 &&
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47 &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    b.length >= 12 &&
    b.subarray(0, 4).toString('ascii') === 'RIFF' &&
    b.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (
    b.length >= 12 &&
    b.subarray(4, 8).toString('ascii') === 'ftyp' &&
    HEIC_BRANDS.has(b.subarray(8, 12).toString('ascii').toLowerCase())
  ) {
    return 'image/heic';
  }
  return null;
}

export function mimeToExtension(mimeType: string): 'jpg' | 'png' | 'webp' | 'heic' {
  const lower = String(mimeType || '').toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('heic') || lower.includes('heif')) return 'heic';
  return 'jpg';
}

export function extensionToMime(ext: string): SupportedImageMime {
  const clean = String(ext || '').toLowerCase();
  if (clean === '.png' || clean === 'png') return 'image/png';
  if (clean === '.webp' || clean === 'webp') return 'image/webp';
  if (clean === '.heic' || clean === '.heif' || clean === 'heic' || clean === 'heif') return 'image/heic';
  return 'image/jpeg';
}
