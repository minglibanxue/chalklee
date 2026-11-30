import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defaultMarkerRules } from "../../shared/conversion/markerRules";
import { readMarkerRules, writeMarkerRules } from "./conversionRules";

let root = "";
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = ""; });

describe("the workspace's markers", () => {
  it("starts with the default markers and keeps the teacher's in the workspace", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "chalklee-rules-"));
    expect(await readMarkerRules(root)).toEqual(defaultMarkerRules());
    const saved = await writeMarkerRules(root, { version: 1, rules: [{ id: "a", kind: "analysis", prefix: "【点拨】", number: "none", suffix: "" }] });
    expect(JSON.parse(await readFile(path.join(root, ".chalklee", "conversion", "rules.json"), "utf8"))).toEqual(saved);
    expect((await readMarkerRules(root)).rules).toHaveLength(1);
  });
});
