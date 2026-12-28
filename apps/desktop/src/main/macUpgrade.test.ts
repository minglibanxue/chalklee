import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it, vi } from "vitest";

const run = promisify(execFile);

// Only synthetic command-line bundles run here. A short-lived parent simulates
// the editor handing off the update and then exiting.
it.skipIf(process.platform !== "darwin" || process.getuid?.() === 0)(
  "swaps the app after exit, rolling back only if the new editor exits before acknowledging startup", async () => {
    const root = await mkdtemp(join(tmpdir(), "upgrade-"));
    try {
      const app = join(root, "ChalkLee.app");
      const helper = join(app, "Contents/MacOS/chalklee-update");
      await mkdir(join(app, "Contents/MacOS"), { recursive: true });
      await run("/usr/bin/clang", [fileURLToPath(new URL("../../resources/mac-update.c", import.meta.url)), "-o", helper]);
      await writeFile(join(app, "version"), "old");
      await writeFile(join(app, "Contents/MacOS/ChalkLee"), '#!/bin/sh\ntouch "$0.restarted"\n', { mode: 0o700 });
      for (const succeeds of [false, true]) {
        const stage = await mkdtemp(join(root, ".chalklee-update-"));
        const next = join(stage, "ChalkLee.app");
        await mkdir(join(next, "Contents/MacOS"), { recursive: true });
        await writeFile(join(next, "version"), "new");
        await writeFile(join(next, "Contents/MacOS/ChalkLee"), succeeds
          ? '#!/bin/sh\ntouch "$(dirname "$0")/../../../$CHALKLEE_UPDATE_RECEIPT/ready"\n'
          : "#!/bin/sh\nexit 1\n", { mode: 0o700 });
        await run(process.execPath, ["-e", `
          const child = require("node:child_process").spawn(process.argv[1], [require("node:path").basename(process.cwd())], {
            detached: true, stdio: ["pipe", "pipe", "ignore"]
          });
          child.stdout.once("data", data => {
            if (String(data) !== "R") process.exit(2);
            child.stdin.end("Y", () => process.exit(0));
          });
        `, helper], { cwd: stage, timeout: 5000 });
        if (succeeds) {
          await vi.waitFor(async () => expect(await access(stage).then(() => true, () => false)).toBe(false), { timeout: 3000 });
          expect(await readFile(join(app, "version"), "utf8")).toBe("new");
        } else {
          await vi.waitFor(() => access(join(app, "Contents/MacOS/ChalkLee.restarted")), { timeout: 3000 });
          expect(await readFile(join(app, "version"), "utf8")).toBe("old");
          expect(await readFile(join(next, "version"), "utf8")).toBe("new");
        }
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 15000);
