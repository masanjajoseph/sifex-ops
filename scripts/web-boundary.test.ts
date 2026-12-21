import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import ts from "typescript";

test("Next app, proxy and startup code have no runtime dependency on the database client", () => {
  const visited = new Set<string>();
  function visit(file: string, chain: string[]) {
    if (visited.has(file)) return;
    visited.add(file);
    const code = readFileSync(file, "utf8");
    const imports = ts.preProcessFile(code, true, true).importedFiles;
    for (const { fileName: specifier } of imports) {
      const path = specifier.startsWith("@/")
        ? specifier.slice(2)
        : specifier.startsWith(".")
          ? join(dirname(file), specifier)
          : specifier;
      const target = normalize(path);
      assert.ok(
        !["lib/prisma", "lib/prisma.ts", "pg", "@prisma/adapter-pg"].includes(target),
        [...chain, file, target].join(" -> ")
      );
      if (!specifier.startsWith(".") && !specifier.startsWith("@/")) continue;
      const next = [".ts", ".tsx", "/index.ts", "/index.tsx"]
        .map((ext) => target + ext)
        .find((name) => existsSync(name));
      if (next) visit(next, [...chain, file]);
    }
  }
  visit("proxy.ts", []);
  visit("instrumentation.ts", []);
  for (const name of readdirSync("app", { recursive: true, encoding: "utf8" })) {
    if (/\.tsx?$/.test(name)) visit(join("app", name), []);
  }
});
