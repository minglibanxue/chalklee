import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { INSTALLER_SUFFIXES, parseUpdateChannel, verifyFeed } from "../src/main/settings/updateChannel";
import { version } from "../package.json";

async function main() {
  const [directory, privateKeyPath] = process.argv.slice(2);
  const config = process.env.CHALKLEE_UPDATE_CONFIG;
  if (!directory || !privateKeyPath || !config) throw new Error("请指定更新源配置、发布目录和签名私钥文件。");
  const channel = parseUpdateChannel(JSON.parse(await readFile(config, "utf8")));
  const key = createPrivateKey(await readFile(privateKeyPath));
  if (createPublicKey(key).export({ type: "spki", format: "der" }).toString("base64") !== channel.publicKey) {
    throw new Error("私钥与应用内的更新公钥不匹配。");
  }
  const notes = await readFile(join(directory, `release-notes-v${version}.md`), "utf8");
  const files = [];
  for (const suffix of INSTALLER_SUFFIXES) {
    const name = `ChalkLee-${version}-${suffix}`;
    const hash = createHash("sha256");
    let size = 0;
    for await (const chunk of createReadStream(join(directory, name))) {
      hash.update(chunk);
      size += chunk.length;
    }
    files.push({ name, size, sha256: hash.digest("hex") });
  }
  const payload = JSON.stringify({ product: "com.chalklee.desktop", version, publishedAt: new Date().toISOString(), notes, files });
  const signature = sign(null, Buffer.from(payload), key).toString("base64");
  const envelope = Buffer.from(JSON.stringify({ payload, signature }) + "\n");
  for (const [platform, arch] of [["darwin", "arm64"], ["darwin", "x64"], ["win32", "x64"]] as const) {
    verifyFeed(envelope, channel, platform, arch);
  }
  await writeFile(join(directory, "latest.json"), envelope, { flag: "wx" });
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
