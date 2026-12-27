/** ZIP uses the reflected IEEE CRC-32. Each row advances the previous
 * row by one more zero byte, so eight input bytes can be folded at once. */
const table = new Int32Array(8 * 256);
for (let byte = 0; byte < 256; byte++) {
  let crc = byte;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  table[byte] = crc;
}
for (let i = 256; i < table.length; i++) {
  const crc = table[i - 256];
  table[i] = (crc >>> 8) ^ table[crc & 255];
}

export function zipChecksum(data: Uint8Array, previous = 0): number {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let i = 0, crc = ~previous;
  for (; i + 8 <= data.byteLength; i += 8) {
    const a = crc ^ view.getUint32(i, true), b = view.getUint32(i + 4, true);
    crc = table[7 * 256 + (a & 255)] ^ table[6 * 256 + ((a >>> 8) & 255)]
      ^ table[5 * 256 + ((a >>> 16) & 255)] ^ table[4 * 256 + (a >>> 24)]
      ^ table[3 * 256 + (b & 255)] ^ table[2 * 256 + ((b >>> 8) & 255)]
      ^ table[256 + ((b >>> 16) & 255)] ^ table[b >>> 24];
  }
  for (; i < data.byteLength; i++) crc = (crc >>> 8) ^ table[(crc ^ data[i]) & 255];
  return ~crc;
}
