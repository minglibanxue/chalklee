import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { normalizePath, type Plugin } from "vite";

const path = normalizePath(createRequire(import.meta.url).resolve("jszip/dist/jszip.js"));

/** JSZip masks each element of an ordinary number array down to one byte.
 * A Uint8Array already guarantees that range. Avoid rewriting the entire
 * archive on the UI thread, leaving every ZIP and integrity check in place. */
export function browserZipSource() {
  // Match only the redundant loop in the readable browser distribution.
  // A different implementation keeps its own code unchanged.
  const mask = /for\s*\(var i = 0; i < this\.data\.length; i\+\+\)\s*\{\s*data\[i\] = data\[i\] & 0xFF;\s*\}/;
  return readFileSync(path, "utf8").replace(mask, "if (!(data instanceof Uint8Array)) { $& }");
}

export function typedZipReader(): Plugin {
  const name = "chalklee-typed-zip-reader";
  return {
    name,
    enforce: "pre",
    config: () => ({
      resolve: { alias: [{ find: /^jszip$/, replacement: path }] },
      // Development pre-bundles CommonJS dependencies before Vite's load hook.
      optimizeDeps: { esbuildOptions: { plugins: [{
        name,
        setup(build) {
          build.onLoad({ filter: /[\\/]jszip[\\/]dist[\\/]jszip\.js$/ }, args =>
            normalizePath(args.path) === path ? { contents: browserZipSource(), loader: "js" } : undefined);
        }
      }] } }
    }),
    load(id) {
      if (id === path) return browserZipSource();
    }
  };
}
