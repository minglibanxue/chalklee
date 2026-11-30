import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { normalizeMarkerRules, type MarkerRuleSet } from "../../shared/conversion/markerRules";
import { workspaceStorageDirectory } from "./storage";

/** The markers conversions by rules follow in this workspace. */
async function rulesPath(root: string, create = false): Promise<string> {
  return path.join(await workspaceStorageDirectory(root, ["conversion"], create), "rules.json");
}

/** The workspace's markers; the starting ones until the teacher saves their own. */
export async function readMarkerRules(root: string): Promise<MarkerRuleSet> {
  try { return normalizeMarkerRules(JSON.parse(await readFile(await rulesPath(root), "utf8"))); }
  catch { return normalizeMarkerRules(undefined); }
}

export async function writeMarkerRules(root: string, raw: unknown): Promise<MarkerRuleSet> {
  const set = normalizeMarkerRules(raw);
  const file = await rulesPath(root, true), temporary = `${file}.${randomUUID()}.next`;
  try {
    await writeFile(temporary, `${JSON.stringify(set, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  return set;
}
