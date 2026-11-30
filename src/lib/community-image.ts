export const COMMUNITY_IMAGE_MAX_BYTES = 3_000_000;
export const COMMUNITY_IMAGE_MAX_EDGE = 1920;

export interface WebpDimensions {
  width: number;
  height: number;
}

export function inspectWebp(bytes: Uint8Array): WebpDimensions | null {
  if (
    bytes.length < 30 ||
    String.fromCharCode(...bytes.subarray(0, 4)) !== "RIFF" ||
    String.fromCharCode(...bytes.subarray(8, 12)) !== "WEBP"
  ) {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declaredSize = view.getUint32(4, true) + 8;
  if (declaredSize !== bytes.length) return null;

  let dimensions: WebpDimensions | null = null;
  let hasImageData = false;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    const data = offset + 8;
    if (data + size > bytes.length) return null;
    if (type === "EXIF" || type === "XMP " || type === "ICCP") return null;
    if (type === "ANIM" || type === "ANMF") return null;

    if (type === "VP8X" && size >= 10) {
      dimensions = {
        width: 1 + bytes[data + 4] + (bytes[data + 5] << 8) + (bytes[data + 6] << 16),
        height: 1 + bytes[data + 7] + (bytes[data + 8] << 8) + (bytes[data + 9] << 16),
      };
    } else if (type === "VP8 " && size >= 10 && bytes[data + 3] === 0x9d && bytes[data + 4] === 0x01 && bytes[data + 5] === 0x2a) {
      hasImageData = true;
      dimensions = {
        width: (bytes[data + 6] | (bytes[data + 7] << 8)) & 0x3fff,
        height: (bytes[data + 8] | (bytes[data + 9] << 8)) & 0x3fff,
      };
    } else if (type === "VP8L" && size >= 5 && bytes[data] === 0x2f) {
      hasImageData = true;
      dimensions = {
        width: 1 + bytes[data + 1] + ((bytes[data + 2] & 0x3f) << 8),
        height: 1 + (bytes[data + 2] >> 6) + (bytes[data + 3] << 2) + ((bytes[data + 4] & 0x0f) << 10),
      };
    }

    offset = data + size + (size % 2);
  }

  if (
    offset !== bytes.length ||
    !dimensions ||
    !hasImageData ||
    dimensions.width < 1 ||
    dimensions.height < 1 ||
    dimensions.width > COMMUNITY_IMAGE_MAX_EDGE ||
    dimensions.height > COMMUNITY_IMAGE_MAX_EDGE
  ) {
    return null;
  }
  return dimensions;
}
