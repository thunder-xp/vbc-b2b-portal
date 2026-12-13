import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

type LockPackage = { version?: string };
type PackageLock = { packages: Record<string, LockPackage> };

const root = process.cwd();
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  engines: { node: string };
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};
const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")) as PackageLock;

describe("dependency security baseline", () => {
  it("pins the patched Next.js and React runtime", () => {
    expect(manifest.dependencies.next).toBe("16.5.1");
    expect(manifest.dependencies.react).toBe("19.3.1");
    expect(manifest.dependencies["react-dom"]).toBe("19.3.1");
    expect(manifest.devDependencies["eslint-config-next"]).toBe("16.5.1");
  });

  it("aligns Node LTS and the installed server dependencies", () => {
    expect(manifest.engines.node).toBe("26.x");
    expect(readFileSync(join(root, ".nvmrc"), "utf8").trim()).toMatch(/^26\.\d+\.\d+$/);
    expect(lock.packages["node_modules/@types/node"]?.version).toMatch(/^26\./);
    for (const [name, version] of Object.entries({
      next: "16.5.1",
      "@supabase/supabase-js": "2.120.0",
      "@supabase/ssr": "0.12.7",
      nodemailer: "10.6.7",
    })) {
      expect(manifest.dependencies[name]).toBe(version);
      expect(lock.packages[`node_modules/${name}`]?.version).toBe(version);
    }
  });

  it("contains one React runtime version", () => {
    const versions = Object.entries(lock.packages)
      .filter(([path]) => /node_modules\/react(?:-dom)?$/.test(path))
      .map(([, entry]) => entry.version);

    expect(new Set(versions)).toEqual(new Set(["19.3.1"]));
  });

  it("retains the audited transitive security patches", () => {
    expect(lock.packages["node_modules/next/node_modules/postcss"]?.version ?? lock.packages["node_modules/postcss"]?.version).toBe("8.5.23");
    expect(lock.packages["node_modules/sharp"]?.version).toBe("0.35.6");
    expect(lock.packages["node_modules/cross-spawn"]?.version).toBe("7.1.2");
    expect(lock.packages["node_modules/undici"]?.version).toBe("7.30.5");
    expect(lock.packages["node_modules/brace-expansion"]?.version).toBe("1.1.22");
    expect(lock.packages["node_modules/@typescript-eslint/typescript-estree/node_modules/brace-expansion"]?.version).toBe("5.1.4");
  });
});
