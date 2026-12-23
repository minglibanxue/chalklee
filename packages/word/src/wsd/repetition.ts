import type { Binary } from "./binary";
import type { Matrix } from "./drawing";

/** The group rectangle spans the whole array. Its children describe
 * just one tile, in the coordinate system of the original rectangle. */
export function readRepetition(data: Binary, p: number, frame: [number, number], border: boolean) {
  const [x, y] = frame;
  const explicitOrigin = data.int(8) >= 0x01070511;
  const dx = x - (explicitOrigin ? data.int(p) : 0), dy = y - (explicitOrigin ? data.int(p + 4) : 0);
  const size = p + (explicitOrigin ? 8 : 0);
  const stepX = data.int(size) + data.signedWord(size + 8);
  const stepY = data.int(size + 4) + data.signedWord(size + 10);
  const cols = data.word(size + 12), rows = data.word(size + 14);
  const outline = border && cols > 2 && rows > 2;
  const count = outline ? 2 * (cols + rows - 2) : cols * rows;
  if (!cols || !rows || count > 5000) throw new RangeError();
  return { dx, dy, stepX, stepY, cols, rows, outline, count, id: "repeat" + p };
}

export function repeatInk(tile: ReturnType<typeof readRepetition>, [a,b,c,d]: Matrix, content: string) {
  const { dx, dy, stepX, stepY, cols, rows, outline, id } = tile;
  const svg = [`<defs><g id="${id}">${content}</g></defs>`];
  for (let r = 0; r < rows; r++) {
    const edge = outline && r > 0 && r < rows - 1;
    for (let col = 0; col < cols; col += edge ? cols - 1 : 1) {
      const x = dx + col * stepX, y = dy + r * stepY;
      // The children already include the full group transform. Apply
      // only the linear part of that transform to each displacement.
      const tx = a * x + c * y, ty = b * x + d * y;
      if (Math.abs(tx) > 1e7 || Math.abs(ty) > 1e7) throw new RangeError();
      svg.push(`<use href="#${id}" x="${tx}" y="${ty}"/>`);
    }
  }
  return svg.join("");
}
