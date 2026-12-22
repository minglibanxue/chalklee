import type { ChalkLeePictureAnchor } from "@chalklee/format";

/** Keep only references within the copied content. A single picture pasted elsewhere starts at its new home. */
export function remapPictureAnchors(attrs: Record<string, unknown>, ids: ReadonlyMap<string, string>, partial = false) {
  for (const key of ["pictureAnchor", "studentAnchor"]) {
    const anchor = attrs[key] as ChalkLeePictureAnchor | undefined;
    if (!anchor?.blockId) continue;
    const blockId = ids.get(anchor.blockId);
    if (blockId) attrs[key] = { ...anchor, blockId };
    else if (!partial) {
      delete attrs[key];
      if (key === "pictureAnchor") {
        delete attrs.studentAnchor;
        delete attrs.offsetYPt;
      }
    }
  }
}
