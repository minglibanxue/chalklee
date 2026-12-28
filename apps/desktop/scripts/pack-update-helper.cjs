const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const path = require("node:path");

module.exports = async function packUpdateHelper(context) {
  const config = process.env.CHALKLEE_UPDATE_CONFIG;
  if (context.electronPlatformName !== "darwin" || !config || JSON.parse(readFileSync(config, "utf8")).macRestart !== true) return;
  const helper = path.join(context.appOutDir, "ChalkLee.app/Contents/MacOS/chalklee-update");
  execFileSync("/usr/bin/clang", [
    "-arch", "arm64", "-arch", "x86_64", "-mmacosx-version-min=13.0", "-Os", "-Wall", "-Werror",
    path.resolve(__dirname, "../resources/mac-update.c"), "-o", helper
  ]);
  execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", helper]);
};
