import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

function readPkgVersion(): string {
  try {
    const pkg = JSON.parse(
      readFileSync(fileURLToPath(new URL("./package.json", import.meta.url)), "utf8"),
    );
    return typeof pkg.version === "string" ? pkg.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function readGitHash(): string {
  if (process.env.LLMV_BUILD_HASH?.trim()) {
    return process.env.LLMV_BUILD_HASH.trim();
  }
  try {
    return execSync("git rev-parse --short=7 HEAD", { encoding: "utf8" }).trim() || "dev";
  } catch {
    return "dev";
  }
}

const webVersion = readPkgVersion();
const webBuildHash = readGitHash();
const buildTimeOverride = process.env.LLMV_BUILD_TIME?.trim();
const overrideTimestamp = buildTimeOverride
  ? /^\d+$/.test(buildTimeOverride)
    ? Number(buildTimeOverride)
    : /(?:Z|[+-]\d{2}:\d{2})$/i.test(buildTimeOverride)
      ? Date.parse(buildTimeOverride)
      : NaN
  : NaN;
const webBuildTime = Number.isSafeInteger(overrideTimestamp) && overrideTimestamp > 0
  ? overrideTimestamp
  : Date.now();

// Build standalone React 19 UI reusing root protocol transfer services and types via "@" alias.
export default defineConfig({
  base: "./",
  plugins: [react()],
  define: {
    __WEB_VERSION__: JSON.stringify(webVersion),
    __WEB_BUILD_HASH__: JSON.stringify(webBuildHash),
    __WEB_BUILD_TIME__: JSON.stringify(webBuildTime),
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("../../src", import.meta.url)),
    },
  },
  server: {
    proxy: {
      "/_admin": "http://127.0.0.1:9090",
    },
  },
  build: {
    target: "es2022",
  },
});
