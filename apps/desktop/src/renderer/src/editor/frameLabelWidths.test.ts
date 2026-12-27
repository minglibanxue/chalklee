import { expect, it } from "vitest";
import { measureFrameLabel } from "./frameLabelWidths";

const label = (width: number, log: string[]) => ({ get offsetWidth() { log.push(`read ${width}`); return width; } }) as HTMLElement;

it("reads every title that came up together before any frame takes its width", async () => {
  const log: string[] = [], tell = (width: number) => { log.push(`told ${width}`); };
  for (const width of [30, 42, 55]) measureFrameLabel(label(width, log), tell);
  const gone = measureFrameLabel(label(99, log), tell);
  gone();
  expect(log).toEqual([]);
  await Promise.resolve();
  expect(log).toEqual(["read 30", "read 42", "read 55", "told 30", "told 42", "told 55"]);
});

it("measures those that come up later on their own", async () => {
  const log: string[] = [], tell = (width: number) => { log.push(`told ${width}`); };
  measureFrameLabel(label(30, log), () => { tell(30); measureFrameLabel(label(42, log), tell); });
  await Promise.resolve(); await Promise.resolve();
  expect(log).toEqual(["read 30", "told 30", "read 42", "told 42"]);
});
