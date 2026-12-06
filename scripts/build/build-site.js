#!/usr/bin/env node
/**
 * Package public files into `_site/`: copy static images, bundle and minify
 * each page's CSS and JavaScript with esbuild, inline `APP_CONFIG` from
 * `API_URL`, and stamp every bundle and image link with its fingerprint.
 * The package also carries its own version (`version.json` and
 * `APP_CONFIG.VERSION`), so an open page detects a newer publish: see
 * `siteVersion` below and `web/js/app/fresh.js`.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const { bundlePageAssets, renderPage } = require("./bundle-page.js");
const { PAGES, FOLDERS, sourceOf } = require("./site-map.js");

const ROOT = path.resolve(__dirname, "..", "..");
const STATIC_DIR = "assets/img/";
const ASSETS_DIR = "assets";

/** How many hex digits of a hash make a fingerprint. */
const FINGERPRINT_DIGITS = 12;

/**
 * The address of an Apps Script web app; its one group is the id of the
 * deployment.
 */
const API_URL_PATTERN = /^https:\/\/script\.google\.com\/macros\/s\/([A-Za-z0-9_-]+)\/exec$/;

/**
 * A short fingerprint of some content.
 *
 * @param {...(string|!Buffer)} parts The content.
 * @return {string} The fingerprint, in hex.
 */
function fingerprint(...parts) {
  const hash = crypto.createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest("hex").slice(0, FINGERPRINT_DIGITS);
}

/**
 * Lists every file under a folder of the package.
 *
 * @param {string} output The package folder.
 * @param {string} dir The folder inside it.
 * @return {!Array<string>} Sorted paths from the package, with forward
 *     slashes.
 */
function filesUnder(output, dir) {
  return fs
    .readdirSync(path.join(output, dir), {
      recursive: true,
      withFileTypes: true,
    })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(output, path.join(entry.parentPath || entry.path, entry.name))
        .split(path.sep)
        .join("/"),
    )
    .toSorted();
}

/**
 * The version of the site: a fingerprint of everything a visitor can load
 * (the source pages, static images, minified bundles, and the API URL).
 * It changes when any visitor-facing asset or the API URL changes, and
 * stays the same for a push that touches only the backend or docs.
 *
 * @param {string} output The package folder with static images and bundles.
 * @param {string} url The API URL.
 * @return {string} The version.
 */
function siteVersion(output, url) {
  const parts = [url];
  for (const page of PAGES) {
    parts.push(page, fs.readFileSync(path.join(ROOT, sourceOf(page))));
  }
  for (const file of filesUnder(output, ASSETS_DIR)) {
    parts.push(file, fs.readFileSync(path.join(output, file)));
  }
  return fingerprint(...parts);
}

/**
 * Reads and checks the API URL.
 *
 * @param {!Object<string, string>} env The environment of the build.
 * @return {string} The URL.
 * @throws {Error} When it is not an Apps Script web app URL, or not the
 *     deployment the build names.
 */
function apiUrl(env) {
  const value = (env.API_URL || "").trim();
  const match = API_URL_PATTERN.exec(value);
  if (!match) {
    throw new Error("API_URL must be set to the Apps Script HTTPS web app URL ending in /exec.");
  }
  if (env.APPS_SCRIPT_DEPLOYMENT_ID && match[1] !== env.APPS_SCRIPT_DEPLOYMENT_ID) {
    throw new Error("API_URL and APPS_SCRIPT_DEPLOYMENT_ID must refer to the same deployment.");
  }
  return value;
}

/**
 * Copies static image assets (`web/img/`) into the package folder.
 *
 * @param {string} output The package folder.
 */
function copyStaticImages(output) {
  const images = FOLDERS.find((entry) => entry.published === STATIC_DIR);
  fs.cpSync(path.join(ROOT, images.source), path.join(output, images.published), {
    recursive: true,
  });
}

/**
 * Packages the site: static images, per-page minified CSS/JS bundles,
 * stamped HTML with inline `APP_CONFIG`, and `version.json`.
 *
 * @param {!Object<string, string>} env The environment of the build.
 * @param {string} output The package folder, emptied first.
 * @return {string} The package folder.
 */
function buildSite(env = process.env, output = path.join(ROOT, "_site")) {
  // Validate before creating any publishable artifact.
  const url = apiUrl(env);
  // Replace the generated output, including stale assets.
  fs.rmSync(output, { recursive: true, force: true });
  fs.mkdirSync(output, { recursive: true });
  copyStaticImages(output);
  const bundled = PAGES.map((page) => bundlePageAssets(page, { output, hash: fingerprint }));
  // The version is computed from source pages, images, bundles, and API_URL
  // before injecting VERSION into the built HTML pages.
  const version = siteVersion(output, url);
  const config = { API_URL: url, VERSION: version };
  for (const entry of bundled) {
    const html = renderPage(entry, { output, config, hash: fingerprint });
    fs.writeFileSync(path.join(output, entry.page), html);
  }
  // An open page asks for this file to learn that a newer site is published.
  fs.writeFileSync(path.join(output, "version.json"), JSON.stringify({ version }) + "\n");
  fs.writeFileSync(path.join(output, ".nojekyll"), "");
  return output;
}

if (require.main === module) {
  try {
    buildSite();
    console.log("Site packaged with per-page bundles and configured API_URL.");
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}

module.exports = { apiUrl, buildSite, fingerprint, siteVersion };
