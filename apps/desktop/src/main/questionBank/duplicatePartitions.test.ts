import { expect, it } from "vitest";
import type { IndexedQuestion } from "../../shared/questionBank/search";
import { DuplicatePartitions } from "./duplicatePartitions";

const row = (duplicateBucket: number) => ({ duplicateBucket }) as IndexedQuestion;

it("keeps overlapping signatures separate across growth, deletion and reindexing", () => {
  const index = new DuplicatePartitions();
  const rows = Array.from({ length: 100 }, (_, i) => row(i * 0x100000000 + 255));
  const copy = row(rows[1].duplicateBucket!);
  index.add(rows[0]);
  index.add(rows[1]);
  expect(index.add(copy)).toBe(copy.duplicateBucket);
  for (const q of rows.slice(2)) expect(index.add(q)).toBeUndefined();
  expect(index.size).toBe(rows.length);
  for (let i = 0; i < rows.length; i += 2) expect(index.remove(rows[i])).toBe(false);
  expect([...(index.get(copy.duplicateBucket!) as Set<IndexedQuestion>)]).toEqual([rows[1], copy]);
  expect(index.remove(rows[1])).toBe(true);
  expect(index.get(copy.duplicateBucket!)).toBe(copy);
  for (let i = 2; i < rows.length; i++) expect(index.get(rows[i].duplicateBucket!)).toBe(i % 2 ? rows[i] : undefined);
  expect(index.size).toBe(50);
  index.clear();
  index.reserve(1000);
  expect(index.get(copy.duplicateBucket!)).toBeUndefined();
  expect(index.add(row(0))).toBeUndefined();
  expect(index.add(row(0))).toBe(0);
  expect(index.size).toBe(1);
});
