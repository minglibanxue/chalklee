import { readFileSync } from "node:fs";
import { parseUpdateChannel } from "./src/main/settings/updateChannel";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import { precompileBoxStyleValidator } from "./scripts/box-style-validator";
import { standaloneMcpBridge } from "./scripts/build-mcp-bridge";
import { thirdPartyLicenses } from "./scripts/third-party-licenses";
import { typedZipReader } from "./scripts/zip-reader";

const licenses = thirdPartyLicenses(resolve("out/THIRD_PARTY_LICENSES.txt"));

export default defineConfig({
  main: {
    define: {
      __UPDATE_CHANNEL__: JSON.stringify(process.env.CHALKLEE_UPDATE_CONFIG
        ? parseUpdateChannel(JSON.parse(readFileSync(process.env.CHALKLEE_UPDATE_CONFIG, "utf8"))) : null)
    },
    plugins: [externalizeDepsPlugin({ exclude: ["@chalklee/format", "@chalklee/tikz", "@chalklee/word", "mathlive"] }), precompileBoxStyleValidator(), standaloneMcpBridge(), licenses],
    build: {
      rollupOptions: {
        input: {
          index: resolve("src/main/index.ts"),
          "mcp-bridge": resolve("src/main/mcpBridge.ts"),
          "conversion-worker": resolve("src/main/conversionWorker.ts")
        },
        output: {
          // A window's preload is a module only by this extension.
          entryFileNames: chunk => chunk.name === "conversion-worker" ? "[name].mjs" : "[name].js"
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin(), licenses],
    build: {
      rollupOptions: {
        input: {
          index: resolve("src/preload/index.ts"),
          pdfExport: resolve("src/preload/pdfExport.ts"),
          remote: resolve("src/preload/remote.ts")
        },
        output: {
          format: "cjs",
          entryFileNames: "[name].cjs"
        }
      }
    }
  },
  renderer: {
    root: resolve("src/renderer"),
    server: { host: "127.0.0.1", port: 5174, strictPort: true },
    plugins: [react(), typedZipReader(), licenses],
    worker: { format: "es" },
    build: {
      // Shared with the browser editor on older classroom computers.
      target: "chrome109",
      minify: "esbuild",
      rollupOptions: {
        input: resolve("src/renderer/index.html")
      }
    }
  }
});
