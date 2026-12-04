import type { ChalkLeeDocument } from "./types";

/**
 * The assets a document refers to. Every reference to an asset is a field named `assetId`, so those anywhere in the
 * document count, including fields a later version added that this one does not know.
 */
export function chalkLeeReferencedAssetIds(document: ChalkLeeDocument): Set<string> {
  const ids = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!value || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
      if (key === "assetId" && typeof item === "string" && item) ids.add(item);
      else visit(item);
    }
  };
  visit(document);
  return ids;
}

/** Of `assets`, those the document refers to: what a saved file keeps. */
export function chalkLeeUsedAssets<Asset extends { id: string }>(document: ChalkLeeDocument, assets: readonly Asset[]): Asset[] {
  const used = chalkLeeReferencedAssetIds(document);
  return assets.filter(asset => used.has(asset.id));
}
