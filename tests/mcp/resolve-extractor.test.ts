import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DotnetAstExtractor } from "../../src/extractors/dotnet-ast-extractor.js";
import { PhpAstExtractor } from "../../src/extractors/php-ast-extractor.js";
import { TypescriptAstExtractor } from "../../src/extractors/typescript-ast-extractor.js";
import {
  detectPrimaryLanguage,
  resolveExtractor,
  scoreBoundRootSignals,
} from "../../src/mcp/resolve-extractor.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const goldenPath = join(root, "fixtures/minimal/graph.golden.json");

function tempRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function write(rel: string, base: string, body = ""): void {
  const dest = join(base, rel);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, body);
}

describe("resolveExtractor / bound-root signals", () => {
  it("package.json + .ts temp root resolves typescript-ast", () => {
    const dir = tempRoot("ncg-ts-sig-");
    write("package.json", dir, "{}");
    write("src/app.ts", dir, "export const x = 1;\n");
    expect(detectPrimaryLanguage(dir)).toBe("typescript");
    const resolved = resolveExtractor({ boundRoot: dir, env: {} });
    expect(resolved.extractor).toBeInstanceOf(TypescriptAstExtractor);
    expect(scoreBoundRootSignals(dir).typescript).toBeGreaterThan(
      scoreBoundRootSignals(dir).php,
    );
  });

  it("PHP-looking root (composer + .php) resolves PhpAstExtractor", () => {
    const dir = tempRoot("ncg-php-sig-");
    write("composer.json", dir, "{}");
    write("src/Hello.php", dir, "<?php class Hello {}\n");
    expect(detectPrimaryLanguage(dir)).toBe("php");
    const resolved = resolveExtractor({ boundRoot: dir, env: {} });
    expect(resolved.language).toBe("php");
    expect(resolved.extractor.id).toBe("php-ast");
    expect(resolved.extractor).toBeInstanceOf(PhpAstExtractor);
  });

  it("env fixture override wins even with TS signals", () => {
    const dir = tempRoot("ncg-fix-env-");
    write("package.json", dir, "{}");
    write("src/app.ts", dir, "export const x = 1;\n");
    const viaFlag = resolveExtractor({
      boundRoot: dir,
      env: { NCG_USE_FIXTURE_EXTRACTOR: "true" },
      fixtureGoldenPath: goldenPath,
    });
    expect(viaFlag.language).toBe("fixture");
    expect(viaFlag.extractor.id).toBe("fake");
    expect(viaFlag.reason).toContain("NCG_USE_FIXTURE_EXTRACTOR");

    const viaExtractor = resolveExtractor({
      boundRoot: dir,
      env: { NCG_EXTRACTOR: "fixture" },
      fixtureGoldenPath: goldenPath,
    });
    expect(viaExtractor.language).toBe("fixture");
    expect(viaExtractor.extractor.id).toBe("fake");
  });

  it("env NCG_EXTRACTOR forces each language over the checkout signals", () => {
    const tsRoot = tempRoot("ncg-force-ts-signals-");
    write("package.json", tsRoot, "{}");
    write("src/app.ts", tsRoot, "export const x = 1;\n");
    const phpRoot = tempRoot("ncg-force-php-signals-");
    write("composer.json", phpRoot, "{}");
    write("src/Hello.php", phpRoot, "<?php class Hello {}\n");
    for (const [language, boundRoot, type] of [
      ["typescript", phpRoot, TypescriptAstExtractor],
      ["php", tsRoot, PhpAstExtractor],
      ["dotnet", tsRoot, DotnetAstExtractor],
    ] as const) {
      const resolved = resolveExtractor({ boundRoot, env: { NCG_EXTRACTOR: language } });
      expect(resolved.language, language).toBe(language);
      expect(resolved.extractor, language).toBeInstanceOf(type);
      expect(resolved.reason, language).toBe(`env:NCG_EXTRACTOR=${language}`);
    }
  });

  it("empty root falls back to typescript", () => {
    const dir = tempRoot("ncg-empty-");
    const resolved = resolveExtractor({ boundRoot: dir, env: {} });
    expect(resolved.language).toBe("typescript");
    expect(resolved.reason).toBe("fallback:typescript");
    expect(resolved.extractor.id).toBe("typescript-ast");
  });

  it(".NET-looking root (csproj + .cs) resolves DotnetAstExtractor", () => {
    const dir = tempRoot("ncg-dotnet-sig-");
    write("App.csproj", dir, "<Project Sdk=\"Microsoft.NET.Sdk\" />\n");
    write("src/Hello.cs", dir, "namespace App; public class Hello {}\n");
    expect(detectPrimaryLanguage(dir)).toBe("dotnet");
    const resolved = resolveExtractor({ boundRoot: dir, env: {} });
    expect(resolved.language).toBe("dotnet");
    expect(resolved.extractor.id).toBe("dotnet-ast");
    expect(resolved.extractor).toBeInstanceOf(DotnetAstExtractor);
  });

  it("global.json and .sln count as .NET manifests", () => {
    const dir = tempRoot("ncg-dotnet-manifest-");
    write("global.json", dir, '{ "sdk": { "version": "8.0.100" } }\n');
    write("App.sln", dir, "\n");
    write("src/A.cs", dir, "namespace A; public class A {}\n");
    const scores = scoreBoundRootSignals(dir);
    expect(scores.dotnet).toBeGreaterThan(scores.typescript);
    expect(scores.dotnet).toBeGreaterThan(scores.php);
    expect(detectPrimaryLanguage(dir)).toBe("dotnet");
  });

  it("tie between php and dotnet prefers php (deterministic; typescript preferred when also tied)", () => {
    const dir = tempRoot("ncg-php-dotnet-tie-");
    write("composer.json", dir, "{}");
    write("App.csproj", dir, "<Project Sdk=\"Microsoft.NET.Sdk\" />\n");
    const scores = scoreBoundRootSignals(dir);
    expect(scores.php).toBe(scores.dotnet);
    expect(detectPrimaryLanguage(dir)).toBe("php");
  });

});
