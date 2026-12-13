/**
 * Counts the tests a `.test.js` file defines by walking its syntax tree,
 * falling back to loading the file with a `node:test` stand-in when tests
 * live inside helper functions, branches or dynamic loops.
 */
const fs = require("node:fs");
const Module = require("node:module");
const { parse } = require("./parse.js");

const TEST_VARIANTS = new Set(["skip", "only", "todo"]);
const SKIP_KEYS = new Set(["loc", "start", "end"]);
const FN_TYPES = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const DYNAMIC_LOOPS = new Set([
  "ForStatement",
  "ForInStatement",
  "WhileStatement",
  "DoWhileStatement",
]);

/**
 * Says whether an AST node is a `test(...)` or `test.skip/only/todo(...)` call.
 *
 * @param {?Object} node An AST node.
 * @return {boolean} True when the call registers a test.
 */
function isTestCall(node) {
  if (!node || node.type !== "CallExpression") return false;
  const { callee } = node;
  if (callee.type === "Identifier") return callee.name === "test";
  return (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    callee.object.name === "test" &&
    callee.property.type === "Identifier" &&
    TEST_VARIANTS.has(callee.property.name)
  );
}

/**
 * Returns the length of a static array literal without spreads or holes.
 *
 * @param {?Object} node An AST node.
 * @return {?number} Element count, or null when dynamic.
 */
function arrayLiteralLen(node) {
  if (!node || node.type !== "ArrayExpression") return null;
  for (const el of node.elements) {
    if (!el || el.type === "SpreadElement") return null;
  }
  return node.elements.length;
}

/**
 * Collects top-level `const NAME = [...]` literal array lengths.
 *
 * @param {!Object} ast The parsed Program node.
 * @return {!Map<string, number>} Constant names mapped to their lengths.
 */
function collectConstArrays(ast) {
  const arrays = new Map();
  for (const stmt of ast.body || []) {
    if (stmt.type !== "VariableDeclaration" || stmt.kind !== "const") continue;
    for (const decl of stmt.declarations) {
      if (decl.id.type !== "Identifier") continue;
      const len = arrayLiteralLen(decl.init);
      if (len !== null) arrays.set(decl.id.name, len);
    }
  }
  return arrays;
}

/**
 * Resolves the static length of an inline array literal or top-level const.
 *
 * @param {?Object} node The expression being iterated.
 * @param {!Map<string, number>} arrays Top-level const literal lengths.
 * @return {?number} Length, or null when not statically known.
 */
function staticArrayLen(node, arrays) {
  const direct = arrayLiteralLen(node);
  if (direct !== null) return direct;
  if (node && node.type === "Identifier" && arrays.has(node.name)) {
    return arrays.get(node.name);
  }
  return null;
}

/**
 * Extracts target and callback body from a `<expr>.forEach(fn)` call.
 *
 * @param {!Object} node An AST node.
 * @return {?{target: !Object, body: !Object}} Parts when it is a `.forEach`.
 */
function forEachCall(node) {
  if (node.type !== "CallExpression") return null;
  const { callee } = node;
  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.property.type !== "Identifier" ||
    callee.property.name !== "forEach"
  ) {
    return null;
  }
  const cb = node.arguments[0];
  if (!cb || (cb.type !== "ArrowFunctionExpression" && cb.type !== "FunctionExpression")) {
    return null;
  }
  return { target: callee.object, body: cb.body };
}

/**
 * Says whether a subtree contains any `test(...)` call.
 *
 * @param {?Object} node An AST node.
 * @return {boolean} True when a test call appears anywhere inside.
 */
function hasTestCall(node) {
  if (!node || typeof node !== "object") return false;
  if (isTestCall(node)) return true;
  for (const [key, value] of Object.entries(node)) {
    if (SKIP_KEYS.has(key)) continue;
    if (Array.isArray(value) && value.some(hasTestCall)) return true;
    if (value && typeof value === "object" && value.type && hasTestCall(value)) return true;
  }
  return false;
}

/**
 * Sums test counts across child nodes, returning null when any child is
 * dynamically structured.
 *
 * @param {!Object} node Parent AST node.
 * @param {number} mult Multiplier from enclosing static array loops.
 * @param {!Map<string, number>} arrays Top-level const literal lengths.
 * @return {?number} Test count, or null when runtime counting is needed.
 */
function walkChildren(node, mult, arrays) {
  let count = 0;
  for (const [key, value] of Object.entries(node)) {
    if (SKIP_KEYS.has(key)) continue;
    const items = Array.isArray(value) ? value : [value];
    for (const child of items) {
      if (!child || typeof child !== "object" || !child.type) continue;
      const sub = walkNode(child, mult, arrays);
      if (sub === null) return null;
      count += sub;
    }
  }
  return count;
}

/**
 * Walks an AST subtree to count tests statically, returning null when a test
 * sits inside an unresolvable loop, branch or helper function.
 *
 * @param {?Object} node An AST node.
 * @param {number} mult Multiplier from enclosing static array loops.
 * @param {!Map<string, number>} arrays Top-level const literal lengths.
 * @return {?number} Test count, or null when runtime counting is needed.
 */
function walkNode(node, mult, arrays) {
  if (!node || typeof node !== "object") return 0;
  if (isTestCall(node)) return mult;
  if (node.type === "ForOfStatement") {
    const len = staticArrayLen(node.right, arrays);
    if (len !== null) return walkNode(node.body, mult * len, arrays);
    return hasTestCall(node.body) ? null : 0;
  }
  const each = forEachCall(node);
  if (each) {
    const len = staticArrayLen(each.target, arrays);
    if (len !== null) return walkNode(each.body, mult * len, arrays);
    return hasTestCall(each.body) ? null : 0;
  }
  if (FN_TYPES.has(node.type) || DYNAMIC_LOOPS.has(node.type) || node.type === "IfStatement") {
    return hasTestCall(node) ? null : 0;
  }
  return walkChildren(node, mult, arrays);
}

/**
 * Counts tests statically from a parsed AST, or returns null when the file
 * defines tests dynamically and needs runtime counting.
 *
 * @param {!Object} ast The parsed Program AST.
 * @return {?number} Static test count, or null when unresolvable.
 */
function countAstTests(ast) {
  return walkNode(ast, 1, collectConstArrays(ast));
}

/**
 * Makes a stand-in for `node:test` that counts calls and variants.
 *
 * @param {function()} onTest Called once per registered test.
 * @return {!Function} The stand-in callable proxy.
 */
function standInForTest(onTest) {
  return new Proxy(onTest, {
    get: (_target, prop) => (TEST_VARIANTS.has(prop) ? onTest : () => {}),
  });
}

/**
 * Wraps Node's module loader so one module name returns a stand-in value.
 *
 * @param {!Function} load Original `Module._load`.
 * @param {string} name Module identifier to intercept.
 * @param {*} value Replacement export.
 * @return {!Function} The wrapped loader.
 */
function loaderWith(load, name, value) {
  return function wrappedLoad(request, ...rest) {
    return request === name ? value : load.call(this, request, ...rest);
  };
}

/**
 * Counts tests by loading the file once with a stand-in `node:test` module.
 *
 * @param {string} filePath Absolute path to the test file.
 * @return {number} Number of tests registered at load time.
 */
function countRuntimeTests(filePath) {
  let count = 0;
  const standIn = standInForTest(() => {
    count++;
  });
  const resolved = require.resolve(filePath);
  const prevCache = require.cache[resolved];
  delete require.cache[resolved];
  const load = Module._load;
  Module._load = loaderWith(load, "node:test", standIn);
  try {
    require(resolved);
  } finally {
    Module._load = load;
    if (prevCache) require.cache[resolved] = prevCache;
    else delete require.cache[resolved];
  }
  return count;
}

/**
 * Counts the tests defined in one test file, using static AST inspection first
 * and falling back to runtime loading only when needed.
 *
 * @param {string} filePath Absolute path to the test file.
 * @return {number} Number of tests in the file.
 */
function countFileTests(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  const astCount = countAstTests(parse(source).ast);
  return astCount === null ? countRuntimeTests(filePath) : astCount;
}

module.exports = { countAstTests, countFileTests, countRuntimeTests };
