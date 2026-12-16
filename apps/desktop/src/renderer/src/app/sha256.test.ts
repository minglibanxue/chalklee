import { createHash, randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import { sha256, sha256Subtle } from "./sha256";

const hex = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString("hex");

it("hashes exactly like the platform's SHA-256, at every padding boundary and for large documents", async () => {
  const sizes = [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 1000, 65_537, 3 * 1024 * 1024 + 7];
  for (const size of sizes) {
    const data = randomBytes(size);
    expect(hex(sha256(data)), `size ${size}`).toBe(createHash("sha256").update(data).digest("hex"));
  }
  const text = new TextEncoder().encode(JSON.stringify({ 题目: "分式方程", n: 3 }));
  const view = new Uint8Array([9, 9, ...text, 9]).subarray(2, 2 + text.length);
  expect(hex(await sha256Subtle.digest("SHA-256", view))).toBe(createHash("sha256").update(text).digest("hex"));
  expect(hex(await sha256Subtle.digest({ name: "SHA-256" }, text.buffer))).toBe(createHash("sha256").update(text).digest("hex"));
  await expect(sha256Subtle.digest("SHA-1", text)).rejects.toThrow();
});
