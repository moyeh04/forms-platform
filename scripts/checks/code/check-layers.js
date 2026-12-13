/**
 * Checks backend hexagonal architecture invariants: layer dependency rules,
 * namespace parity, pure feature rules, isolated repositories, zero raw Apps
 * Script globals in features, and zero file/feature cycles (Tarjan SCC).
 */
const path = require("node:path");
const walk = require("acorn-walk");
const { select, read } = require("../lib/files.js");
const { parse } = require("../lib/parse.js");

const GLOBAL_OBJECTS = new Set(["globalThis", "self"]);

/**
 * Returns the static property name of a member or pattern key, or null.
 * @param {!Object} node An Identifier or Literal AST node.
 * @param {boolean} computed Whether the access is computed (`[...]`).
 * @return {?string} The property name, or null if dynamic.
 */
function staticKey(node, computed) {
  if (!computed && node.type === "Identifier") return node.name;
  return computed && node.type === "Literal" && typeof node.value === "string" ? node.value : null;
}

/**
 * Emits property references read or destructured off `globalThis`/`this`/`self`.
 * @param {!Object} target A MemberExpression property or ObjectPattern node.
 * @param {?Object} source The object expression being read or destructured.
 * @param {function(string, number)} onRef Called with `(name, line)`.
 */
function emitGlobal(target, source, onRef) {
  const isGlob =
    source &&
    (source.type === "ThisExpression" ||
      (source.type === "Identifier" && GLOBAL_OBJECTS.has(source.name)));
  if (!isGlob) return;
  if (target.type === "MemberExpression") {
    const key = staticKey(target.property, target.computed);
    if (key) onRef(key, target.loc.start.line);
  } else if (target.type === "ObjectPattern") {
    for (const p of target.properties) {
      const key = p.type === "Property" ? staticKey(p.key, p.computed) : null;
      if (key) onRef(key, p.key.loc.start.line);
    }
  }
}

/**
 * Visits every non-declaration identifier reference and global property read.
 * @param {!Object} ast The acorn AST.
 * @param {function(string, number)} onRef Called with `(name, line)`.
 */
function forEachReference(ast, onRef) {
  walk.simple(ast, {
    Identifier: (node) => onRef(node.name, node.loc.start.line),
    MemberExpression: (node) => emitGlobal(node, node.object, onRef),
    VariableDeclarator: (node) => emitGlobal(node.id, node.init, onRef),
    AssignmentExpression: (node) => emitGlobal(node.left, node.right, onRef),
  });
}

/**
 * Gives the namespace a backend file defines: its name in PascalCase.
 * @param {string} file The path of the file.
 * @return {string} The namespace, such as `FormsRepository`.
 */
function namespaceOf(file) {
  return path
    .basename(file, ".js")
    .split(/[.-]/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

/**
 * Lists top-level variable identifiers declared by a parsed script.
 * @param {!Object} ast The acorn AST.
 * @return {!Array<string>} Declared top-level variable names.
 */
function topLevelVars(ast) {
  const names = [];
  for (const stmt of ast.body) {
    if (stmt.type !== "VariableDeclaration") continue;
    for (const decl of stmt.declarations) {
      if (decl.id.type === "Identifier") names.push(decl.id.name);
    }
  }
  return names;
}

/**
 * Lists the namespaces and globals each layer rule forbids, with home files.
 * @param {!Array<!Object>} rules The rules from `config.json`.
 * @param {!Array<string>} backend Every backend file of the tree.
 * @return {!Array<!Object>} Compiled rules with `files`, `forbidden`, `globals`.
 */
function compile(rules, backend) {
  return rules.map((rule) => {
    const forbidden = new Map();
    const raw = rule.mayNotUse;
    const patterns = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const deny = patterns.map((p) => new RegExp(p));
    const allow = rule.except ? new RegExp(rule.except) : null;
    for (const file of deny.length ? backend : []) {
      if (deny.some((re) => re.test(file)) && !(allow && allow.test(file))) {
        forbidden.set(namespaceOf(file), file);
      }
    }
    return {
      ...rule,
      files: new RegExp(rule.files),
      forbidden,
      globals: new Set(rule.mayNotUseGlobals || []),
    };
  });
}

/**
 * Checks the namespaces and forbidden globals one file reads.
 * @param {string} file The path of the file.
 * @param {string} source Its text.
 * @param {!Array<!Object>} rules The compiled rules.
 * @return {!Array<!Object>} One finding for each forbidden read.
 */
function checkSource(file, source, rules) {
  const apply = rules.filter((rule) => rule.files.test(file));
  if (!apply.length) return [];
  const out = [];
  forEachReference(parse(source).ast, (name, line) => {
    for (const rule of apply) {
      const home = rule.forbidden.get(name);
      if (home && home !== file) {
        out.push({ file, line, rule: "layers", message: `${name} is in ${home}; ${rule.why}` });
      }
      if (rule.globals.has(name)) {
        const message = `${name} is a raw Apps Script global; ${rule.why}`;
        out.push({ file, line, rule: "layers", message });
      }
    }
  });
  return out;
}

/**
 * Checks that a backend file declares the PascalCase namespace matching its
 * filename, unless listed in `exempt`.
 * @param {string} file The path of the file.
 * @param {!Object} ast The parsed AST.
 * @param {!Set<string>} exempt Exempt file paths.
 * @return {!Array<!Object>} Zero or one finding.
 */
function checkNamespace(file, ast, exempt) {
  if (exempt.has(file)) return [];
  const expected = namespaceOf(file);
  if (topLevelVars(ast).includes(expected)) return [];
  const message = `must declare top-level namespace ${expected} matching filename`;
  return [{ file, line: 1, rule: "layers", message }];
}

/**
 * Finds all strongly connected components of size > 1 using Tarjan's algorithm.
 *
 * @param {!Map<string, !Set<string>>} graph Directed adjacency map.
 * @return {!Array<!Array<string>>} Non-trivial SCCs, each sorted alphabetically.
 */
function findSccs(graph) {
  let nextIndex = 0;
  const stack = [];
  const onStack = new Set();
  const index = new Map();
  const low = new Map();
  const sccs = [];

  /**
   * Visits one vertex in Tarjan's depth-first search.
   * @param {string} v Vertex key.
   */
  function visit(v) {
    index.set(v, nextIndex);
    low.set(v, nextIndex++);
    stack.push(v);
    onStack.add(v);
    for (const w of graph.get(v) || []) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v), low.get(w)));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v), index.get(w)));
      }
    }
    if (low.get(v) === index.get(v)) {
      const comp = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1) sccs.push(comp.toSorted((a, b) => a.localeCompare(b)));
    }
  }

  for (const v of graph.keys()) {
    if (!index.has(v)) visit(v);
  }
  return sccs;
}

/**
 * Builds directed file and feature dependency graphs from parsed backend files.
 * @param {!Array<{file: string, ast: !Object}>} parsed Parsed backend entries.
 * @param {?RegExp} featureRe Regex capturing `<area>/<feature>` from a path.
 * @return {{fileGraph: !Map<string, !Set<string>>,
 *     featureGraph: !Map<string, !Set<string>>,
 *     featureFiles: !Map<string, !Array<string>>}} Directed graphs and index.
 */
function buildGraphs(parsed, featureRe) {
  const nsToFile = new Map();
  const fileGraph = new Map();
  for (const { file, ast } of parsed) {
    fileGraph.set(file, new Set());
    for (const name of topLevelVars(ast)) nsToFile.set(name, file);
  }
  for (const { file, ast } of parsed) {
    forEachReference(ast, (name) => {
      const target = nsToFile.get(name);
      if (target && target !== file) fileGraph.get(file).add(target);
    });
  }
  const featureGraph = new Map();
  const featureFiles = new Map();
  for (const [u, vs] of fileGraph) {
    const fu = featureRe?.exec(u)?.[1] || null;
    if (!fu) continue;
    if (!featureGraph.has(fu)) featureGraph.set(fu, new Set());
    if (!featureFiles.has(fu)) featureFiles.set(fu, []);
    featureFiles.get(fu).push(u);
    for (const v of vs) {
      const fv = featureRe?.exec(v)?.[1] || null;
      if (fv && fv !== fu) featureGraph.get(fu).add(fv);
    }
  }
  return { fileGraph, featureGraph, featureFiles };
}

/**
 * Checks namespace parity and file/feature cycles across in-memory sources.
 * @param {!Array<{file: string, source: string}>} entries File/source pairs.
 * @param {!Object} layerConfig The `layers` section of `config.json`.
 * @param {?Set<string>=} scope Optional subset of files to report for.
 * @return {!Array<!Object>} All namespace and cycle findings.
 */
function checkGraph(entries, layerConfig, scope) {
  const exempt = new Set(layerConfig.namespaceExempt || []);
  const featureRe = layerConfig.featurePattern ? new RegExp(layerConfig.featurePattern) : null;
  const parsed = entries.map(({ file, source }) => ({ file, ast: parse(source).ast }));
  const out = [];
  for (const { file, ast } of parsed) {
    if (!scope || scope.has(file)) out.push(...checkNamespace(file, ast, exempt));
  }
  const { fileGraph, featureGraph, featureFiles } = buildGraphs(parsed, featureRe);
  for (const scc of findSccs(fileGraph)) {
    if (scope && !scc.some((f) => scope.has(f))) continue;
    const message = `circular file dependency (${scc.length} files): ${scc.join(", ")}`;
    out.push({ file: scc[0], line: 1, rule: "layers", message });
  }
  for (const scc of findSccs(featureGraph)) {
    const members = scc.flatMap((feat) => featureFiles.get(feat) || []);
    if (scope && !members.some((f) => scope.has(f))) continue;
    const file = members.toSorted((a, b) => a.localeCompare(b))[0];
    const message = `circular feature dependency (${scc.length} features): ${scc.join(", ")}`;
    out.push({ file, line: 1, rule: "layers", message });
  }
  return out;
}

/**
 * Checks layers, namespace parity, GAS ports, and acyclicity of backend files.
 * @param {string} root The repository root.
 * @param {!Array<string>} files The files of the run.
 * @param {!Object} config The checks configuration.
 * @param {!Array<string>} tracked Every tracked file, for the full graph.
 * @return {!Array<!Object>} One finding for each violation.
 */
function check(root, files, config, tracked) {
  const allBackend = select(tracked || files, config.layers);
  const scoped = select(files, config.layers);
  if (!scoped.length) return [];
  const rules = compile(config.layers.rules, allBackend);
  const entries = allBackend.map((file) => ({ file, source: read(root, file) }));
  const scopeSet = new Set(scoped);
  const layerFindings = entries
    .filter((e) => scopeSet.has(e.file))
    .flatMap((e) => checkSource(e.file, e.source, rules));
  const graphFindings = checkGraph(entries, config.layers, config.run?.staged ? scopeSet : null);
  return [...layerFindings, ...graphFindings];
}

module.exports = { check, checkSource, checkGraph, compile, findSccs, namespaceOf };
