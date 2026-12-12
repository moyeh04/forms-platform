/** Turns a source file into a syntax tree with its comments. */
const acorn = require("acorn");

const MAX_CACHE_ENTRIES = 1000;
const CACHE = new Map();

const OPTIONS = {
  ecmaVersion: "latest",
  sourceType: "script",
  locations: true,
  allowHashBang: true,
  allowReturnOutsideFunction: true,
};

/**
 * Parses JavaScript as a classic script, reusing a cached tree across checks
 * within one process so each file is parsed once.
 *
 * @param {string} source The text of the file.
 * @return {{ast: !Object, comments: !Array<!Object>}} The tree, and every
 *     comment with its position.
 */
function parse(source) {
  const hit = CACHE.get(source);
  if (hit) return hit;
  const comments = [];
  const ast = acorn.parse(source, { ...OPTIONS, onComment: comments });
  const result = { ast, comments };
  if (CACHE.size >= MAX_CACHE_ENTRIES) CACHE.clear();
  CACHE.set(source, result);
  return result;
}

module.exports = { parse };
