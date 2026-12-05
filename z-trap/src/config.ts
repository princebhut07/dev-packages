import { ZTrapError, type ZTrapConfig } from "./types.js";

const CONFIG_FILES = [
  "z-trap.config.json",
  "z-trap.config.js",
  "z-trap.config.mjs",
  "z-trap.config.cjs",
  "z-trap.config.ts",
];

export function defineConfig(config: ZTrapConfig): ZTrapConfig {
  return config;
}

export function validateConfig(cfg: unknown): ZTrapConfig {
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) {
    throw new ZTrapError("INVALID_CONFIG", "z-trap config must be a plain object.");
  }
  const obj = cfg as Record<string, unknown>;
  if (obj.threshold !== undefined && typeof obj.threshold !== "number") {
    throw new ZTrapError("INVALID_CONFIG", 'Invalid config key "threshold": expected number.');
  }
  if (obj.scale !== undefined && !Array.isArray(obj.scale)) {
    throw new ZTrapError("INVALID_CONFIG", 'Invalid config key "scale": expected number[].');
  }
  if (obj.ignore !== undefined && !Array.isArray(obj.ignore)) {
    throw new ZTrapError("INVALID_CONFIG", 'Invalid config key "ignore": expected string[].');
  }
  return obj as ZTrapConfig;
}

export async function loadConfig(cwd: string, explicitPath?: string): Promise<ZTrapConfig> {
  const { existsSync, readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const { pathToFileURL } = await import("node:url");

  const readConfigFile = async (absPath: string): Promise<ZTrapConfig> => {
    if (absPath.endsWith(".json")) {
      return validateConfig(JSON.parse(readFileSync(absPath, "utf8")));
    }
    const mod = (await import(pathToFileURL(absPath).href)) as { default?: unknown };
    return validateConfig(mod.default ?? mod);
  };

  if (explicitPath) {
    const abs = resolve(cwd, explicitPath);
    if (!existsSync(abs)) {
      throw new ZTrapError("CONFIG_NOT_FOUND", `Config file not found: ${abs}`);
    }
    return readConfigFile(abs);
  }

  for (const name of CONFIG_FILES) {
    const abs = resolve(cwd, name);
    if (existsSync(abs)) {
      return readConfigFile(abs);
    }
  }

  const pkgPath = resolve(cwd, "package.json");
  if (existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as Record<string, unknown>;
    if (pkg["z-trap"] !== undefined) {
      return validateConfig(pkg["z-trap"]);
    }
  }

  return {};
}
