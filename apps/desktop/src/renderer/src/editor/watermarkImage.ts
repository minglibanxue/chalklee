import { CHALKLEE_WATERMARK_IMAGE_MAX_LENGTH } from "../../../shared/document/paperMarks";

/**
 * A picture made small enough to be kept with the watermark's drawing, which a page drawing's size limits: at most
 * 640 pixels across at first, as WebP with its transparency, then smaller until it fits. A watermark is faint, so a
 * smaller picture still prints well.
 */
export async function chalkLeeWatermarkImage(data: Uint8Array, mediaType: string): Promise<{ image: string; ratio: number }> {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mediaType }));
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    // A drawing without a size of its own is drawn square.
    const width = picture.naturalWidth || 300, height = picture.naturalHeight || 300;
    let side = 640, quality = .86;
    for (;;) {
      const scale = Math.min(1, side / Math.max(width, height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext("2d")?.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const image = canvas.toDataURL("image/webp", quality);
      if (image.length <= CHALKLEE_WATERMARK_IMAGE_MAX_LENGTH && /^data:image\/(?:webp|png);base64,/.test(image)) return { image, ratio: height / width };
      if (side <= 96) throw new Error("图片太复杂，换一张简单些的");
      side = Math.round(side * .8);
      quality = Math.max(.6, quality - .08);
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}
