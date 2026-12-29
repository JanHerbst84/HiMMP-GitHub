import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const { transformSync } = require("next/dist/build/swc");

// Bundle the existing client components without the Next router. All these
// modules are synchronous, and the output is one classic browser script.
export function buildClient(site) {
  const packageModules = {
    react: ["react", "react.production.js"],
    "react/jsx-runtime": ["react", "react-jsx-runtime.production.js"],
    "react-dom": ["react-dom", "react-dom.production.js"],
    "react-dom/client": ["react-dom", "react-dom-client.production.js"],
    scheduler: ["scheduler", "scheduler.production.js"]
  };
  const entry = "scripts/lib/offline-guide-client.tsx";
  const modules = new Map();
  const licences = new Map();

  function add(id) {
    if (modules.has(id)) return;
    let code;
    if (Object.hasOwn(packageModules, id)) {
      const [name, file] = packageModules[id];
      const root = path.dirname(require.resolve(`${name}/package.json`));
      code = readFileSync(path.join(root, "cjs", file), "utf8");
      licences.set(name, readFileSync(path.join(root, "LICENSE"), "utf8"));
    } else {
      code = transformSync(readFileSync(path.join(site, id), "utf8"), {
        jsc: {
          parser: { syntax: "typescript", tsx: id.endsWith(".tsx") },
          target: "es2020",
          transform: { react: { runtime: "automatic" } }
        },
        module: { type: "commonjs" }
      }).code;
    }

    const imports = new Map();
    modules.set(id, { code, imports });
    for (const [, specifier] of code.matchAll(/\brequire\(["']([^"']+)["']\)/g)) {
      let resolved = specifier;
      if (specifier.startsWith("@/") || specifier.startsWith(".")) {
        const stem = specifier.startsWith("@/") ? specifier.slice(2)
          : path.posix.join(path.posix.dirname(id), specifier);
        resolved = [".ts", ".tsx"].map((extension) => stem + extension)
          .find((candidate) => tryRead(path.join(site, candidate)));
        if (!resolved) throw new Error(`Unresolved offline client import: ${id}: ${specifier}`);
      } else if (!Object.hasOwn(packageModules, specifier)) {
        throw new Error(`Unsupported offline client import: ${id}: ${specifier}`);
      }
      imports.set(specifier, resolved);
      add(resolved);
    }
  }

  add(entry);
  return [
    ...[...licences].map(([name, licence]) => `/* ${name}\n${licence} */`),
    '(() => { "use strict";',
    "const modules = {",
    ...[...modules].map(([id, { code, imports }]) =>
      `${JSON.stringify(id)}: [${JSON.stringify(Object.fromEntries(imports))}, (module, exports, require) => {\n${code}\n}],`),
    "};",
    "const cache = new Map();",
    "function load(id) {",
    "  if (cache.has(id)) return cache.get(id).exports;",
    "  const [imports, factory] = modules[id];",
    "  const module = { exports: {} };",
    "  cache.set(id, module);",
    "  factory(module, module.exports, (name) => load(imports[name]));",
    "  return module.exports;",
    "}",
    `load(${JSON.stringify(entry)});`,
    "})();\n"
  ].join("\n");
}

function tryRead(file) {
  try {
    readFileSync(file);
    return true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return false;
  }
}
