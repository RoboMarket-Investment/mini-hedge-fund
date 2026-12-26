// Copies the app into the two Workers: the Python package beside the engine, the page beside the site.
import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, "..", "hedgefund");
const engine = join(here, "engine", "src", "hedgefund");
const site = join(here, "web", "public");

/** Empty a folder but keep it: a running `wrangler dev` holds the folder itself open on Windows. */
const empty = (dir) => {
  mkdirSync(dir, { recursive: true });
  for (const name of readdirSync(dir)) rmSync(join(dir, name), { recursive: true, force: true });
};

empty(engine);
for (const name of readdirSync(app)) if (name.endsWith(".py") && name !== "cli.py") cpSync(join(app, name), join(engine, name));

empty(site);
cpSync(join(app, "static"), join(site, "static"), { recursive: true });
rmSync(join(site, "static", "index.html"));
cpSync(join(app, "static", "index.html"), join(site, "index.html"));
cpSync(join(here, "web", "_headers"), join(site, "_headers"));
console.log("Built cloudflare/engine and cloudflare/web");
