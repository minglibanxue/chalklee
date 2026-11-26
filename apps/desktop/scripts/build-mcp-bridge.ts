import { build } from "esbuild";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { recordBundledLicenseModules } from "./third-party-licenses";

/** The installed bridge is a physical file that does not use the ASAR filesystem. */
export function standaloneMcpBridge(): Plugin {
  let output = "";
  return {
    name: "chalklee-standalone-mcp-bridge",
    apply: "build",
    configResolved(config) {
      output = resolve(config.root, config.build.outDir, "..", "mcp-bridge.mjs");
    },
    async generateBundle() {
      const result = await build({
        entryPoints: [resolve("src/main/mcpBridge.ts")],
        outfile: output,
        bundle: true,
        platform: "node",
        format: "esm",
        target: "node22",
        banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
        legalComments: "inline",
        metafile: true,
        logLevel: "info"
      });
      recordBundledLicenseModules(Object.keys(result.metafile.inputs).map(id => resolve(id)));
    }
  };
}
