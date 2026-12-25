#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [repoArg, modulesArg] = process.argv.slice(2);

if (!repoArg || !modulesArg) {
  console.error("Usage: node batch-a-safety-check.mjs REPO MODULES");
  process.exit(2);
}

const repo = path.resolve(repoArg);
const modules = path.resolve(modulesArg);

function inside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

if (inside(repo, modules)) {
  console.error("FAIL: audit modules must be outside repository");
  process.exit(2);
}

const { Parser } = await import(
  pathToFileURL(path.join(modules, "acorn/dist/acorn.js"))
);
const jsonc = await import(
  pathToFileURL(path.join(modules, "jsonc-parser/lib/umd/main.js"))
);
const toml = await import(
  pathToFileURL(path.join(modules, "@iarna/toml/parse-string.js"))
);

const errors = [];
const proxyCalls = [];
const d1Calls = [];
const parsedFiles = [];
const shellFiles = [];
const configFiles = [];

function fail(message) {
  errors.push(message);
}

function relative(file) {
  return path.relative(repo, file).split(path.sep).join("/");
}

function walk(dir, result = []) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);

    if ([
      ".git", "node_modules", "audit-tools", "dist", "coverage"
    ].includes(item.name)) continue;

    if (inside(modules, full)) continue;

    if (item.isDirectory()) walk(full, result);
    else if (item.isFile()) result.push(full);
  }
  return result;
}

function parse(file, source) {
  try {
    return Parser.parse(source, {
      ecmaVersion: "latest",
      sourceType: file.endsWith(".cjs") ? "script" : "module",
      allowHashBang: true,
      allowReturnOutsideFunction: file.endsWith(".cjs"),
      locations: true
    });
  } catch (error) {
    fail(`Parse failure ${relative(file)}: ${error.message}`);
    return null;
  }
}

function propertyName(node) {
  if (!node) return null;

  if (!node.computed && node.property?.type === "Identifier") {
    return node.property.name;
  }

  if (node.computed && node.property?.type === "Literal") {
    return node.property.value;
  }

  return null;
}

function calleeName(node) {
  if (node?.type === "Identifier") return node.name;
  if (node?.type === "MemberExpression") return propertyName(node);
  return null;
}

function createScope(parent, type, file) {
  return {
    parent,
    type,
    file,
    bindings: new Map()
  };
}

function declare(scope, name, kind, init, file, node) {
  if (!name) {
    fail(`${relative(file)}: unsupported destructured declaration`);
    return;
  }

  const existing = scope.bindings.get(name) ?? [];

  if (existing.length > 0) {
    fail(
      `${relative(file)}:${node?.loc?.start?.line ?? "?"}: ` +
      `duplicate declaration '${name}' in the same ${scope.type} scope`
    );
  }

  existing.push({ kind, init, node });
  scope.bindings.set(name, existing);
}

function collectBindings(ast, file) {
  const nodeScope = new WeakMap();
  const writes = new Set();
  const scopes = [];

  function addPattern(pattern, scope, kind) {
    if (!pattern) return;

    if (pattern.type === "Identifier") {
      declare(scope, pattern.name, kind, null, file, pattern);
      return;
    }

    if (pattern.type === "AssignmentPattern") {
      addPattern(pattern.left, scope, kind);
      return;
    }

    if (pattern.type === "RestElement") {
      addPattern(pattern.argument, scope, kind);
      return;
    }

    fail(
      `${relative(file)}:${pattern.loc?.start?.line ?? "?"}: ` +
      `unsupported declaration pattern '${pattern.type}'`
    );
  }

  function visit(node, scope) {
    if (!node || typeof node !== "object") return;

    if (Array.isArray(node)) {
      for (const child of node) visit(child, scope);
      return;
    }

    if (typeof node.type !== "string") return;

    let current = scope;

    if (node.type === "Program") {
      current = createScope(scope, "program", file);
      scopes.push(current);
    } else if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression"
    ) {
      if (node.type === "FunctionDeclaration" && node.id) {
        declare(scope, node.id.name, "function", null, file, node.id);
      }

      current = createScope(scope, "function", file);
      scopes.push(current);

      if (node.type === "FunctionExpression" && node.id) {
        declare(current, node.id.name, "function-name", null, file, node.id);
      }

      for (const param of node.params) {
        addPattern(param, current, "parameter");
      }
    } else if (node.type === "BlockStatement") {
      current = createScope(scope, "block", file);
      scopes.push(current);
    } else if (
      node.type === "ForStatement" ||
      node.type === "ForInStatement" ||
      node.type === "ForOfStatement"
    ) {
      current = createScope(scope, "for", file);
      scopes.push(current);
    } else if (node.type === "CatchClause") {
      current = createScope(scope, "catch", file);
      scopes.push(current);

      if (node.param) {
        addPattern(node.param, current, "catch-parameter");
      }
    }

    nodeScope.set(node, current);

    if (node.type === "VariableDeclaration") {
      for (const declaration of node.declarations) {
        if (declaration.id.type !== "Identifier") {
          addPattern(declaration.id, current, node.kind);
        } else {
          declare(
            current,
            declaration.id.name,
            node.kind,
            declaration.init,
            file,
            declaration.id
          );
        }
      }
    }

    if (
      node.type === "AssignmentExpression" &&
      node.left?.type === "Identifier"
    ) {
      writes.add(node.left.name);
    }

    if (
      node.type === "UpdateExpression" &&
      node.argument?.type === "Identifier"
    ) {
      writes.add(node.argument.name);
    }

    for (const [key, value] of Object.entries(node)) {
      if (["start", "end", "loc"].includes(key)) continue;

      if (Array.isArray(value)) {
        for (const child of value) {
          if (child && typeof child === "object") {
            visit(child, current);
          }
        }
      } else if (value && typeof value === "object") {
        visit(value, current);
      }
    }
  }

  visit(ast, null);

  return { nodeScope, writes, scopes };
}

function resolve(node, nodeScope, writes, seen = new Set()) {
  if (!node) {
    return { ok: false, reason: "missing expression" };
  }

  if (node.type === "Literal") {
    return { ok: true, value: node.value };
  }

  if (node.type === "TemplateLiteral") {
    if (node.expressions.length) {
      return { ok: false, reason: "interpolated template is dynamic" };
    }

    return {
      ok: true,
      value: node.quasis.map(q => q.value.cooked).join("")
    };
  }

  if (node.type === "ArrayExpression") {
    const values = [];

    for (const item of node.elements) {
      if (!item || item.type === "SpreadElement") {
        return {
          ok: false,
          reason: "array hole or spread unsupported"
        };
      }

      const value = resolve(item, nodeScope, writes, seen);
      if (!value.ok) return value;
      values.push(value.value);
    }

    return { ok: true, value: values };
  }

  if (node.type === "ObjectExpression") {
    const result = {};

    for (const prop of node.properties) {
      if (prop.type === "SpreadElement") {
        const spread = resolve(
          prop.argument,
          nodeScope,
          writes,
          seen
        );

        if (
          !spread.ok ||
          !spread.value ||
          typeof spread.value !== "object" ||
          Array.isArray(spread.value)
        ) {
          return {
            ok: false,
            reason: "unresolved object spread"
          };
        }

        Object.assign(result, spread.value);
        continue;
      }

      if (
        prop.type !== "Property" ||
        prop.computed ||
        prop.method
      ) {
        return {
          ok: false,
          reason: "computed or method property unsupported"
        };
      }

      const key =
        prop.key.type === "Identifier"
          ? prop.key.name
          : prop.key.value;

      const value = resolve(
        prop.value,
        nodeScope,
        writes,
        seen
      );

      if (!value.ok) return value;
      result[key] = value.value;
    }

    return { ok: true, value: result };
  }

  if (node.type === "Identifier") {
    const name = node.name;

    if (seen.has(name)) {
      return { ok: false, reason: "cyclic variable" };
    }

    if (writes.has(name)) {
      return { ok: false, reason: "reassigned variable" };
    }

    let scope = nodeScope.get(node);
    let declarations = [];

    while (scope) {
      if (scope.bindings.has(name)) {
        declarations = scope.bindings.get(name);
        break;
      }

      scope = scope.parent;
    }

    if (declarations.length !== 1) {
      return {
        ok: false,
        reason: "no unique declaration in enclosing scopes"
      };
    }

    const declaration = declarations[0];

    if (declaration.kind !== "const" || !declaration.init) {
      return {
        ok: false,
        reason: "declaration is not an initialized const"
      };
    }

    const next = new Set(seen);
    next.add(name);

    return resolve(
      declaration.init,
      nodeScope,
      writes,
      next
    );
  }

  return {
    ok: false,
    reason: `unsupported expression: ${node.type}`
  };
}

function tokenize(command) {
  if (typeof command !== "string") return null;

  const tokens = [];
  let token = "";
  let quote = null;
  let escaped = false;

  for (const char of command) {
    if (escaped) {
      token += char;
      escaped = false;
      continue;
    }

    if (char === "\\" && quote !== "'") {
      escaped = true;
      continue;
    }

    if (quote) {
      if (char === quote) quote = null;
      else token += char;
      continue;
    }

    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }

    if (/\s/.test(char)) {
      if (token) tokens.push(token);
      token = "";
      continue;
    }

    if ("();|<>`$".includes(char)) return null;

    token += char;
  }

  if (escaped || quote) return null;
  if (token) tokens.push(token);

  return tokens;
}

function isWranglerToken(token) {
  return /(^|\/)wrangler$/.test(token);
}

function containsWranglerD1(tokens) {
  return tokens.some(isWranglerToken) && tokens.includes("d1");
}

const files = walk(repo);

for (const file of files) {
  const ext = path.extname(file).toLowerCase();

  if (![".js", ".mjs", ".cjs"].includes(ext)) continue;

  const ast = parse(file, fs.readFileSync(file, "utf8"));
  if (!ast) continue;

  parsedFiles.push(relative(file));

  const { nodeScope, writes } = collectBindings(ast, file);

  function visitCalls(node) {
    if (!node || typeof node !== "object") return;

    if (Array.isArray(node)) {
      for (const child of node) visitCalls(child);
      return;
    }

    if (node.type === "CallExpression") {
      const name = calleeName(node.callee);

      if (name === "getPlatformProxy") {
        if (node.arguments.length !== 1) {
          fail(
            `${relative(file)}:${node.loc.start.line}: ` +
            "getPlatformProxy requires one options argument"
          );
        } else {
          const options = resolve(
            node.arguments[0],
            nodeScope,
            writes
          );

          if (
            !options.ok ||
            !options.value ||
            typeof options.value !== "object"
          ) {
            fail(
              `${relative(file)}:${node.loc.start.line}: ` +
              `proxy options unresolved: ${options.reason ?? "not object"}`
            );
          } else if (options.value.remoteBindings !== false) {
            fail(
              `${relative(file)}:${node.loc.start.line}: ` +
              "remoteBindings must be false"
            );
          } else {
            proxyCalls.push(relative(file));
          }
        }
      }

      if ([
        "exec",
        "execSync",
        "spawn",
        "spawnSync",
        "execFile",
        "execFileSync"
      ].includes(name)) {
        if (!node.arguments.length) {
          fail(`${relative(file)}: ${name} has no command`);
        } else {
          const command = resolve(
            node.arguments[0],
            nodeScope,
            writes
          );

          if (!command.ok || typeof command.value !== "string") {
            fail(`${relative(file)}: unresolved ${name} command`);
          } else {
            let tokens = tokenize(command.value);

            if (!tokens) {
              fail(
                `${relative(file)}: unsupported shell syntax in ${name}`
              );
            } else {
              if ([
                "spawn",
                "spawnSync",
                "execFile",
                "execFileSync"
              ].includes(name)) {
                if (!node.arguments[1]) {
                  fail(
                    `${relative(file)}: ${name} argument array missing`
                  );
                  tokens = null;
                } else {
                  const args = resolve(
                    node.arguments[1],
                    nodeScope,
                    writes
                  );

                  if (
                    !args.ok ||
                    !Array.isArray(args.value) ||
                    !args.value.every(item => typeof item === "string")
                  ) {
                    fail(
                      `${relative(file)}: unresolved ${name} argument array`
                    );
                    tokens = null;
                  } else {
                    tokens = [...tokens, ...args.value];
                  }
                }
              }

              if (tokens && containsWranglerD1(tokens)) {
                if (!tokens.includes("--local")) {
                  fail(
                    `${relative(file)}:${node.loc.start.line}: ` +
                    "Wrangler D1 invocation lacks exact --local token"
                  );
                } else {
                  d1Calls.push(relative(file));
                }
              }
            }
          }
        }
      }
    }

    for (const [key, value] of Object.entries(node)) {
      if (["start", "end", "loc"].includes(key)) continue;

      if (Array.isArray(value)) {
        for (const child of value) visitCalls(child);
      } else if (value && typeof value === "object") {
        visitCalls(value);
      }
    }
  }

  visitCalls(ast);
}

const pkg = JSON.parse(
  fs.readFileSync(path.join(repo, "package.json"), "utf8")
);
const scripts = pkg.scripts ?? {};

for (const name of Object.keys(scripts)) {
  if (/^(pre|post)(test|test:d1|validate:migrations)$/.test(name)) {
    fail(`Lifecycle hook is present: ${name}`);
  }

  const command = scripts[name];

  if (typeof command !== "string") {
    fail(`Script ${name} is not a string`);
    continue;
  }

  const tokens = tokenize(command);

  if (!tokens) {
    if (/\bwrangler\b|\bnpx\b/.test(command)) {
      fail(`Script ${name} contains unresolved shell syntax`);
    }
    continue;
  }

  if (containsWranglerD1(tokens) && !tokens.includes("--local")) {
    fail(`Script ${name} invokes Wrangler D1 without --local`);
  }
}

for (const required of ["test", "test:d1", "validate:migrations"]) {
  if (typeof scripts[required] !== "string") {
    fail(`Required script missing: ${required}`);
  }
}

for (const file of files.filter(f => /\.(sh|bash)$/i.test(f))) {
  shellFiles.push(relative(file));

  if (/\bwrangler\b/i.test(fs.readFileSync(file, "utf8"))) {
    fail(
      `${relative(file)}: shell Wrangler invocation cannot be proven safe`
    );
  }
}

for (const file of files.filter(f =>
  /^wrangler(?:\.[^/]+)?\.(json|jsonc|toml)$/i.test(path.basename(f))
)) {
  configFiles.push(relative(file));

  const source = fs.readFileSync(file, "utf8");
  let config;

  try {
    if (file.endsWith(".json")) {
      config = JSON.parse(source);
    } else if (file.endsWith(".jsonc")) {
      const diagnostics = [];

      config = jsonc.parse(source, diagnostics, {
        allowTrailingComma: true,
        disallowComments: false
      });

      if (diagnostics.length) {
        throw Error("JSONC diagnostics");
      }
    } else {
      config = toml.parse(source);
    }
  } catch (error) {
    fail(
      `${relative(file)}: config parse failure: ${error.message}`
    );
    continue;
  }

  const environments = [config, ...Object.values(config.env ?? {})];

  for (const env of environments) {
    for (const db of env.d1_databases ?? []) {
      if (
        db.database_id !==
        "00000000-0000-0000-0000-000000000001"
      ) {
        fail(`${relative(file)}: non-placeholder D1 database ID`);
      }

      if (db.remote === true) {
        fail(`${relative(file)}: remote D1 binding enabled`);
      }
    }

    if (env.account_id) {
      fail(`${relative(file)}: account_id configured`);
    }
  }
}

for (const file of files.filter(f => {
  const base = path.basename(f);

  return (
    base === ".env" ||
    base.startsWith(".env.") ||
    base.startsWith(".dev.vars")
  );
})) {
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);

  for (const line of lines) {
    const value = line.trim();

    if (!value || value.startsWith("#")) continue;

    if (
      /^(?:export\s+)?(?:CLOUDFLARE_API_TOKEN|CF_API_TOKEN|CLOUDFLARE_ACCOUNT_ID|CF_ACCOUNT_ID)\s*=\s*.+/i.test(value)
    ) {
      fail(
        `${relative(file)}: Cloudflare credential/account variable has a value`
      );
    }

    const uuidMatches =
      value.match(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/ig
      ) ?? [];

    for (const uuid of uuidMatches) {
      if (
        uuid !== "00000000-0000-0000-0000-000000000001"
      ) {
        fail(
          `${relative(file)}: non-placeholder UUID found in environment file`
        );
      }
    }
  }
}

const expected = "tests/d1/atomic-transition.test.js";

if (!parsedFiles.includes(expected)) {
  fail(`Expected D1 test was not parsed: ${expected}`);
}

if (!proxyCalls.includes(expected)) {
  fail(`No validated getPlatformProxy call in ${expected}`);
}

if (!d1Calls.includes(expected)) {
  fail(`No validated Wrangler D1 call in ${expected}`);
}

console.log("=== BATCH A SAFETY CHECK ===");
console.log(`JavaScript parsed: ${parsedFiles.length}`);
console.log(`Shell files inspected: ${shellFiles.length}`);
console.log(`Wrangler configs parsed: ${configFiles.length}`);
console.log(`getPlatformProxy calls validated: ${proxyCalls.length}`);
console.log(`Wrangler D1 calls validated: ${d1Calls.length}`);
console.log(
  "Static resolution supports literals, const identifiers, arrays and objects."
);
console.log(
  "Member access, imported values and function calls are unsupported and fail closed."
);

if (errors.length) {
  console.error("\nSAFETY CHECK FAILED:");

  for (const error of errors) {
    console.error(`- ${error}`);
  }

  process.exit(1);
}

console.log("\nSAFETY_CHECK_PASS");