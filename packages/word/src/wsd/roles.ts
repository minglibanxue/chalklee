import { readMatrix } from "./binary";
import { readMotionPath } from "./contours";
import type { StyleReader } from "./styleReader";

/** Slide roles contain timelines. Static printing uses the shapes on
 * the canvas. Walk the nested records to locate the following resources
 * without treating motion paths or cached frames as printable artwork. */
export function readRoles(reader: StyleReader) {
  const version = reader.data.int(8), count = reader.int();
  if (!count) return;
  const high = reader.int();
  if (count < 0 || count > high + 1 || high > 65535) throw new RangeError();
  const keys = new Set<number>(), budget = { left: 200000 };
  for (let i = 0; i < count; i++) {
    const key = role(reader, version, budget);
    if (key > high || keys.has(key)) throw new RangeError();
    keys.add(key);
  }
}

export function readRoleList(reader: StyleReader) {
  const version = reader.data.int(8), budget = { left: 200000 };
  reader.take(4);
  const count = reader.word();
  for (let i = 0; i < count; i++) {
    role(reader, version, budget);
    reader.take(4);
    reader.skipString();
  }
}

function role(reader: StyleReader, version: number, budget: { left: number }) {
  const matrix = () => readMatrix(reader.data, size => reader.take(size));
  const type = reader.word();
  if (!type) throw new RangeError();
  // The original pair was stored in reverse order with a four-byte
  // index. Only its low word is used by a canvas reference.
  const early = version < 0x0106070b;
  const first = reader.word();
  const key = early ? reader.int() & 0xffff : first;
  if (!early) reader.word();
  reader.take(4);
  reader.take(reader.byte() * 2);
  const tracks = reader.word();
  if ((budget.left -= tracks) < 0) throw new RangeError();
  for (let j = 0; j < tracks; j++) {
    if (reader.word() !== 3) throw new RangeError();
    reader.take(8); // time span
    const actions = reader.word();
    if ((budget.left -= actions) < 0) throw new RangeError();
    for (let k = 0; k < actions; k++) {
      const action = reader.word();
      reader.take(early ? 8 : version < 0x0107010e ? 12 : 16);
      if (version >= 0x01070613 && version <= 0x0200002e) {
        // Intermediate revisions also serialize contour lists per keyframe.
        const frames = reader.word();
        if ((budget.left -= frames) < 0) throw new RangeError();
        for (let frame = 0; frame < frames; frame++) {
          reader.word();
          const groups = reader.word();
          if ((budget.left -= groups) < 0) throw new RangeError();
          for (let g = 0; g < groups; g++) readMotionPath(reader, budget);
        }
      }
      if (action === 1) reader.take(4);
      else if (action === 2) {
        matrix();
        reader.take(12);
        reader.take(reader.word() * 8);
      } else throw new RangeError();
    }
    reader.take(version <= 0x0106060a ? 2 : 8);
    reader.take(version < 0x0107010e ? 8 : 12);
  }
  matrix();
  return key;
}
