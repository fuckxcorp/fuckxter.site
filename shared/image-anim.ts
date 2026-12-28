function matchAscii(bytes: Uint8Array, offset: number, text: string): boolean {
  if (offset < 0 || offset + text.length > bytes.byteLength) return false;
  for (let i = 0; i < text.length; i++) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * 透過二進位魔數與分塊標頭精準識別動圖（不依賴副檔名）：
 * 支援 GIF（含偽裝成 .jpg/.png 的 GIF）、APNG（PNG 含 acTL）、
 * 動態 WebP（VP8X 動畫位或 ANIM 塊）、動態 AVIF（avis 品牌）。
 */
export function isAnimatedImageBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;

  // 1. GIF87a / GIF89a（哪怕副檔名被改成 .jpg 或 .png）
  if (matchAscii(bytes, 0, "GIF87a") || matchAscii(bytes, 0, "GIF89a")) {
    return true;
  }

  // 2. APNG：PNG 魔數 + 第一個 IDAT 前出現 acTL 動畫控制塊
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    let offset = 8;
    while (offset + 12 <= bytes.byteLength) {
      const length =
        ((bytes[offset] << 24) |
          (bytes[offset + 1] << 16) |
          (bytes[offset + 2] << 8) |
          bytes[offset + 3]) >>>
        0;
      if (matchAscii(bytes, offset + 4, "acTL")) return true;
      if (matchAscii(bytes, offset + 4, "IDAT")) return false;
      const next = offset + 12 + length;
      if (next <= offset || next > bytes.byteLength) break;
      offset = next;
    }
    return false;
  }

  // 3. 動態 WebP：RIFF....WEBP + VP8X animation flag (bit 1) 或 ANIM 塊
  if (matchAscii(bytes, 0, "RIFF") && matchAscii(bytes, 8, "WEBP")) {
    if (matchAscii(bytes, 12, "VP8X") && bytes.byteLength > 20) {
      if ((bytes[20] & 0x02) !== 0) return true;
    }
    let offset = 12;
    while (offset + 8 <= bytes.byteLength) {
      if (matchAscii(bytes, offset, "ANIM")) return true;
      const chunkLen =
        (bytes[offset + 4] |
          (bytes[offset + 5] << 8) |
          (bytes[offset + 6] << 16) |
          (bytes[offset + 7] << 24)) >>>
        0;
      const step = 8 + chunkLen + (chunkLen & 1);
      if (step <= 8) break;
      offset += step;
    }
    return false;
  }

  // 4. 動態 AVIF：ftyp box 包含 avis 品牌
  if (matchAscii(bytes, 4, "ftyp")) {
    const boxSize = Math.min(
      bytes.byteLength,
      ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0,
    );
    const limit = Math.min(boxSize, 128);
    for (let pos = 8; pos + 4 <= limit; pos += 4) {
      if (matchAscii(bytes, pos, "avis")) return true;
    }
  }

  return false;
}
