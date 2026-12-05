import type { ReqRaceConfig } from "./types.js";

const CONFIG_FILES = [
  "req-race.config.json",
  "req-race.config.js",
  "req-race.config.mjs",
  "req-race.config.cjs",
];

export function defineConfig(config: ReqRaceConfig): ReqRaceConfig {
  return config;
}

export async function loadConfig(cwd: string, explicitPath?: string): Promise<ReqRaceConfig> {
  const { existsSync, readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const { pathToFileURL } = await import("node:url");

  const readCfg = async (absPath: string): Promise<ReqRaceConfig> => {
    if (absPath.endsWith(".json")) {
      return JSON.parse(readFileSync(absPath, "utf8")) as ReqRaceConfig;
    }
    const mod = (await import(pathToFileURL(absPath).href)) as { default?: ReqRaceConfig };
    return mod.default ?? (mod as unknown as ReqRaceConfig);
  };

  if (explicitPath) {
    const abs = resolve(cwd, explicitPath);
    return readCfg(abs);
  }
  for (const name of CONFIG_FILES) {
    const abs = resolve(cwd, name);
    if (existsSync(abs)) return readCfg(abs);
  }
  const pkgPath = resolve(cwd, "package.json");
  if (existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as Record<string, unknown>;
    if (pkg["req-race"]) return pkg["req-race"] as ReqRaceConfig;
  }
  return {};
}
