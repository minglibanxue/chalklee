/** A preview may only need the images referenced by the first pages. */
export type WordAssetUrls = readonly string[] | ((index: number) => string | undefined);

export function assetUrl(urls: WordAssetUrls, index: number) {
  return typeof urls === "function" ? urls(index) : urls[index];
}
