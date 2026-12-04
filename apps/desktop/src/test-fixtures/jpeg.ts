/** Where each of a block's 64 coefficients, in zigzag order, sits in the 8 × 8 block. */
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63
];
const BASIS = Array.from({ length: 64 }, (_, index) => {
  const x = index >> 3, u = index & 7;
  return (u === 0 ? Math.SQRT1_2 : 1) * Math.cos((2 * x + 1) * u * Math.PI / 16) / 2;
});

/** Canonical Huffman codes for symbols given in groups of one code length each. */
function huffman(groups: Array<[length: number, symbols: number[]]>) {
  const counts = new Uint8Array(16), symbols: number[] = [], codes = new Map<number, [code: number, length: number]>();
  let code = 0, length = 1;
  for (const [size, group] of groups) {
    code <<= size - length; length = size;
    counts[size - 1] = group.length;
    for (const symbol of group) { codes.set(symbol, [code++, size]); symbols.push(symbol); }
  }
  return { counts, symbols, codes };
}
const DC = huffman([[3, [0, 1, 2, 3]], [5, [4, 5, 6, 7, 8, 9, 10, 11]]]);
const FREQUENT = [0x00, 0x01, 0x02, 0x11, 0x03, 0x21, 0x12, 0x04];
const AC = huffman([[4, FREQUENT], [9, [0xf0, ...Array.from({ length: 160 }, (_, index) => ((index / 10 | 0) << 4) | (index % 10 + 1)).filter(symbol => !FREQUENT.includes(symbol))]]]);

/**
 * Grey levels as a baseline JPEG, written plainly for tests. `colour` writes YCbCr with the ink tinted red, its colour at half
 * size each way with `halfChroma`; `restartInterval` puts a restart marker after every so many units. The luma is the grey.
 */
export function encodeJpeg(image: { width: number; height: number; grey: Uint8Array }, options: { colour?: boolean; halfChroma?: boolean; restartInterval?: number } = {}) {
  const { width, height, grey } = image, half = !!(options.colour && options.halfChroma);
  const quantization = [0, 1].map(table => ZIGZAG.map(position => 2 + (table + 1) * ((position >> 3) + (position & 7))));
  const sample = (plane: (x: number, y: number) => number, scale: number) => (x: number, y: number) => {
    let sum = 0;
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) sum += plane(Math.min(width - 1, x * scale + dx), Math.min(height - 1, y * scale + dy));
    return sum / scale / scale;
  };
  const luma = (x: number, y: number) => grey[y * width + x];
  const components = [{ id: 1, factor: half ? 2 : 1, table: 0, plane: sample(luma, 1) }];
  if (options.colour) {
    components.push({ id: 2, factor: 1, table: 1, plane: sample(() => 128, half ? 2 : 1) });
    components.push({ id: 3, factor: 1, table: 1, plane: sample((x, y) => 128 + Math.round((255 - luma(x, y)) * 0.4), half ? 2 : 1) });
  }

  const bytes: number[] = [];
  let bits = 0, count = 0;
  const put = (value: number, length: number) => {
    for (let index = length - 1; index >= 0; index--) {
      bits = (bits << 1) | ((value >> index) & 1);
      if (++count === 8) { bytes.push(bits); if (bits === 0xff) bytes.push(0); bits = 0; count = 0; }
    }
  };
  const flush = () => { while (count) put(1, 1); };
  const code = (table: typeof DC, symbol: number) => put(...table.codes.get(symbol)!);
  const magnitude = (value: number) => value ? Math.floor(Math.log2(Math.abs(value))) + 1 : 0;
  const previous = components.map(() => 0);
  const block = (index: number, left: number, top: number) => {
    const { plane, table } = components[index], rows = new Float64Array(64), coefficients: number[] = [];
    for (let y = 0; y < 8; y++) for (let u = 0; u < 8; u++) {
      let sum = 0;
      for (let x = 0; x < 8; x++) sum += BASIS[x * 8 + u] * (plane(left + x, top + y) - 128);
      rows[y * 8 + u] = sum;
    }
    for (let k = 0; k < 64; k++) {
      const v = ZIGZAG[k] >> 3, u = ZIGZAG[k] & 7;
      let sum = 0;
      for (let y = 0; y < 8; y++) sum += BASIS[y * 8 + v] * rows[y * 8 + u];
      coefficients.push(Math.round(sum / quantization[table][k]));
    }
    const difference = coefficients[0] - previous[index], size = magnitude(difference);
    previous[index] = coefficients[0];
    code(DC, size);
    put(difference < 0 ? difference + (1 << size) - 1 : difference, size);
    let run = 0;
    for (let k = 1; k < 64; k++) {
      const value = coefficients[k];
      if (!value) { run++; continue; }
      for (; run > 15; run -= 16) code(AC, 0xf0);
      const length = magnitude(value);
      code(AC, (run << 4) | length);
      put(value < 0 ? value + (1 << length) - 1 : value, length);
      run = 0;
    }
    if (run) code(AC, 0x00);
  };

  const unit = 8 * (half ? 2 : 1), columns = Math.ceil(width / unit), rows = Math.ceil(height / unit);
  for (let index = 0; index < columns * rows; index++) {
    if (options.restartInterval && index && index % options.restartInterval === 0) {
      flush();
      bytes.push(0xff, 0xd0 + (index / options.restartInterval - 1) % 8);
      previous.fill(0);
    }
    const column = index % columns, row = Math.floor(index / columns);
    components.forEach(({ factor }, component) => {
      for (let v = 0; v < factor; v++) for (let h = 0; h < factor; h++) block(component, (column * factor + h) * 8, (row * factor + v) * 8);
    });
  }
  flush();

  const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
  const tables = (kind: number, id: number, table: typeof DC) => [(kind << 4) | id, ...table.counts, ...table.symbols];
  const ids = components.map((_, index) => Math.min(index, 1));
  return new Uint8Array([
    0xff, 0xd8,
    ...segment(0xdb, [0, ...quantization[0], ...(options.colour ? [1, ...quantization[1]] : [])]),
    ...segment(0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, components.length,
      ...components.flatMap(({ id, factor, table }) => [id, (factor << 4) | factor, table])]),
    ...segment(0xc4, [...new Set(ids)].flatMap(id => [...tables(0, id, DC), ...tables(1, id, AC)])),
    ...(options.restartInterval ? segment(0xdd, [options.restartInterval >> 8, options.restartInterval & 255]) : []),
    ...segment(0xda, [components.length, ...components.flatMap(({ id }, index) => [id, (ids[index] << 4) | ids[index]]), 0, 63, 0]),
    ...bytes,
    0xff, 0xd9
  ]);
}
