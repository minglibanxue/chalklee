import { runInNewContext } from "node:vm";
import JSZip from "jszip";
import { expect, it } from "vitest";
import { browserZipSource } from "./zip-reader";

it("reads a read-only ZIP slice in the browser and rejects truncated or damaged input", async () => {
  const module = { exports: {} as typeof JSZip };
  runInNewContext(browserZipSource(), {
    module, exports: module.exports, Uint8Array, ArrayBuffer, setImmediate, setTimeout, clearTimeout
  });
  const image = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  const bytes = await new JSZip()
    .file("assets/题图.png", image, { compression: "STORE" })
    .file("document.json", '{"title":"练习"}', { compression: "DEFLATE" })
    .generateAsync({ type: "uint8array" });
  const slice = new Uint8Array(bytes.length + 16).subarray(8, -8);
  slice.set(bytes);
  const input = new Proxy(slice, {
    get(target, key) {
      const item = Reflect.get(target, key, target);
      return typeof item === "function" ? item.bind(target) : item;
    },
    set() { throw new Error("The ZIP input is read-only"); }
  });
  const browser = module.exports;
  const zip = await browser.loadAsync(input, { checkCRC32: true });
  expect(await zip.file("assets/题图.png")!.async("uint8array")).toEqual(image);
  expect(await zip.file("document.json")!.async("text")).toBe('{"title":"练习"}');
  await expect(browser.loadAsync(slice.subarray(0, -32))).rejects.toThrow();
  slice[Buffer.from(slice).indexOf(image)] ^= 1;
  await expect(browser.loadAsync(slice, { checkCRC32: true })).rejects.toThrow(/CRC32/);
});
