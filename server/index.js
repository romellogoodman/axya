/**
 * axya backend — Express server over PlotterManager (server/plotter.js).
 *
 * Routes under /api:
 *   GET  /status, /events (SSE), /logs
 *   GET  /files, /files/:name, /files/:name/layers
 *   POST /upload, DELETE /files/:name
 *   GET  /plan/:name, /estimate/:name
 *   POST /plot, /pause, /resume, /stop, /home, /connect, /dismiss
 *   POST /pen/:dir, /jog
 *   GET/POST /config
 *
 * When a production build exists (dist/), it is served from the same port.
 */

import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractLayers } from "./layers.js";
import { Planner } from "./planner.js";
import { PlotterManager } from "./plotter.js";
import { readConfigFile } from "./configFile.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DB_DIR = path.join(ROOT, "db");
// AXYA_UPLOADS_DIR / AXYA_CONFIG point the server at other data (tests, the
// simulator); by default both live in db/.
const UPLOADS_DIR =
  process.env.AXYA_UPLOADS_DIR || path.join(DB_DIR, "uploads");
const CONFIG_PATH =
  process.env.AXYA_CONFIG || path.join(DB_DIR, "nextdraw.conf.py");

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const PORT = process.env.AXYA_PORT || 4000;

// AXYA_DRIVER=sim: a simulated plotter, loaded only when asked for.
const simulated = process.env.AXYA_DRIVER === "sim";
const planner = new Planner({ configPath: CONFIG_PATH });
const plotter = new PlotterManager({
  configPath: CONFIG_PATH,
  uploadsDir: UPLOADS_DIR,
  planner,
  driver: simulated
    ? (await import("./drivers/sim.js")).createSimDriver({
        configPath: CONFIG_PATH,
        planner,
      })
    : undefined,
});

const app = express();

// DNS-rebinding / CSRF guard. This server controls physical hardware and binds
// to localhost only, so every request must originate from a localhost page.
// Reject any request whose Host or Origin header is not loopback. Without this,
// a page on any site you visit could fire no-body "simple request" POSTs
// (pause/stop/home/pen) cross-origin and move the carriage or kill a plot.
const LOCALHOST_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const LOCALHOST_ORIGIN_RE =
  /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

app.use((req, res, next) => {
  const host = req.headers.host;
  if (host && !LOCALHOST_HOST_RE.test(host)) {
    return res.status(403).json({ error: "Forbidden host" });
  }
  const origin = req.headers.origin;
  if (origin && !LOCALHOST_ORIGIN_RE.test(origin)) {
    return res.status(403).json({ error: "Forbidden origin" });
  }
  next();
});

app.use(express.json());
app.use(express.text({ type: "image/svg+xml", limit: "25mb" }));

// ---- helpers ----
function uniqueUploadName(original) {
  const base = path.basename(original).replace(/[^\w.\- ]+/g, "_");
  let name = base;
  let i = 1;
  while (fs.existsSync(path.join(UPLOADS_DIR, name))) {
    const ext = path.extname(base);
    name = `${path.basename(base, ext)}-${i++}${ext}`;
  }
  return name;
}

// Lightweight SVG validation: the first XML element must be <svg>. Strips the
// optional BOM, XML prolog, DOCTYPE, and leading comments before checking.
function isSvg(text) {
  let s = text.replace(/^\uFEFF/, "").trimStart();
  // Drop prolog / doctype / comments that may precede the root element.
  let prev;
  do {
    prev = s;
    s = s
      .replace(/^<\?xml\b[^>]*\?>/i, "")
      .replace(/^<!DOCTYPE\b[^>]*>/i, "")
      .replace(/^<!--[\s\S]*?-->/, "")
      .trimStart();
  } while (s !== prev);
  return /^<svg[\s>]/i.test(s);
}

function safeUploadPath(name) {
  const p = path.join(UPLOADS_DIR, path.basename(name));
  if (!p.startsWith(UPLOADS_DIR + path.sep)) throw new Error("bad path");
  return p;
}

function listFiles() {
  return fs
    .readdirSync(UPLOADS_DIR)
    .filter((f) => f.toLowerCase().endsWith(".svg"))
    .map((f) => {
      const stat = fs.statSync(path.join(UPLOADS_DIR, f));
      return { name: f, size: stat.size, mtime: stat.mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
}

function wrap(fn) {
  return async (req, res) => {
    try {
      const result = await fn(req, res);
      if (result !== undefined && !res.headersSent) res.json(result);
    } catch (err) {
      if (res.headersSent) return;
      // A preview the UI has already moved on from is not worth a log line.
      if (/^Superseded/.test(err.message)) {
        return res.status(409).json({ error: err.message });
      }
      plotter.log(err.message, "error");
      res.status(400).json({ error: err.message });
    }
  };
}

// ---- status / events / logs ----
app.get("/api/status", (req, res) => res.json(plotter.status()));

app.get("/api/logs", (req, res) => res.json(plotter.logs));

app.get("/api/events", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  let lastSent = "";
  const send = () => {
    const status = plotter.status();
    const payload = JSON.stringify(status);
    if (payload !== lastSent) {
      lastSent = payload;
      res.write(`data: ${payload}\n\n`);
    }
  };
  send();

  plotter.on("change", send);
  const keepalive = setInterval(() => res.write(": keepalive\n\n"), 15000);

  req.on("close", () => {
    plotter.off("change", send);
    clearInterval(keepalive);
  });
});

// ---- files ----
app.get("/api/files", (req, res) => res.json(listFiles()));

app.post(
  "/api/upload",
  wrap((req) => {
    const original = req.query.name;
    if (!original || typeof req.body !== "string" || !req.body.length) {
      throw new Error("Missing file name or body");
    }
    // The body is written to disk, fed to the nextdraw CLI, and rendered as an
    // <img>. Only accept content that actually parses as XML with an <svg>
    // root element; a client-side extension check is not enough.
    if (!isSvg(req.body)) {
      throw new Error("Upload is not a valid SVG");
    }
    const name = uniqueUploadName(original);
    fs.writeFileSync(path.join(UPLOADS_DIR, name), req.body);
    plotter.log(`Uploaded ${name}`);
    return { name };
  })
);

app.get(
  "/api/files/:name",
  wrap((req, res) => {
    const p = safeUploadPath(req.params.name);
    res
      .set("Content-Security-Policy", "default-src 'none'; sandbox")
      .type("image/svg+xml")
      .send(fs.readFileSync(p, "utf8"));
  })
);

app.delete(
  "/api/files/:name",
  wrap((req) => {
    const p = safeUploadPath(req.params.name);
    if (plotter.inUse(req.params.name)) {
      throw new Error("That file is being plotted; stop the plot first");
    }
    fs.unlinkSync(p);
    plotter.log(`Deleted ${req.params.name}`);
    return { ok: true };
  })
);

app.get(
  "/api/files/:name/layers",
  wrap((req) => {
    const svg = fs.readFileSync(safeUploadPath(req.params.name), "utf8");
    return extractLayers(svg);
  })
);

// ---- plot control ----
app.post(
  "/api/plot",
  wrap((req) => {
    const { file, layer } = req.body || {};
    if (!file) throw new Error("file is required");
    if (layer != null && !Number.isInteger(Number(layer))) {
      throw new Error("layer must be an integer");
    }
    plotter.plot(file, { layer: layer != null ? Number(layer) : null });
    return plotter.status();
  })
);

app.post(
  "/api/pause",
  wrap(() => (plotter.pause(), plotter.status()))
);
// Resumes the paused plot, or `file` if it holds a resume point (after a
// server restart, a lost connection or a power cut).
app.post(
  "/api/resume",
  wrap((req) => (plotter.resume(req.body?.file || undefined), plotter.status()))
);
app.post(
  "/api/stop",
  wrap(() => (plotter.stop(), plotter.status()))
);
app.post(
  "/api/home",
  wrap(async () => (await plotter.home(), plotter.status()))
);

// Find the plotter and check its power supply; moves nothing.
app.post(
  "/api/connect",
  wrap(async () => (await plotter.checkConnection(), plotter.status()))
);
// Acknowledge an error, keeping any resume point.
app.post(
  "/api/dismiss",
  wrap(() => (plotter.clearError(), plotter.status()))
);

app.post(
  "/api/pen/:dir",
  wrap(async (req) => {
    await plotter.pen(req.params.dir);
    return { ok: true };
  })
);

app.post(
  "/api/jog",
  wrap(async (req) => {
    const { dx = 0, dy = 0 } = req.body || {};
    await plotter.jog(Number(dx), Number(dy));
    return { ok: true };
  })
);

function layerParam(req) {
  if (req.query.layer == null || req.query.layer === "") return null;
  const layer = Number(req.query.layer);
  if (!Number.isInteger(layer)) throw new Error("layer must be an integer");
  return layer;
}

// What a plot of this file would do: paths in machine coordinates (mm),
// time, distances, warnings, and the file's resume point if it has one.
app.get(
  "/api/plan/:name",
  wrap((req) =>
    plotter.plan(req.params.name, layerParam(req), { background: true })
  )
);

app.get(
  "/api/estimate/:name",
  wrap((req) => plotter.estimate(req.params.name, layerParam(req)))
);

// ---- config ----
// The config file is executed as Python by `nextdraw --config`, so both keys
// and values must be strictly validated to prevent code injection.
const CONFIG_BOOL_KEYS = new Set(["random_start", "hiding", "auto_rotate"]);
// Numeric keys with their accepted [min, max] range. The UI enforces these
// client-side only, so a crafted request could otherwise write nonsense like
// speed_pendown=-1e9 or pen_pos_up=99999 into the config the plotter runs.
const CONFIG_NUM_RANGES = {
  model: [1, 10],
  penlift: [1, 3],
  pen_pos_up: [0, 100],
  pen_pos_down: [0, 100],
  pen_rate_raise: [1, 100],
  pen_rate_lower: [1, 100],
  pen_delay_up: [-1000, 10000],
  pen_delay_down: [-1000, 10000],
  handling: [1, 4],
  speed_pendown: [1, 100],
  speed_penup: [1, 100],
  accel: [1, 100],
  reordering: [0, 4],
  copies: [0, 9999],
  page_delay: [0, 3600],
};
const CONFIG_NUM_KEYS = new Set(Object.keys(CONFIG_NUM_RANGES));

app.get(
  "/api/config",
  wrap(() => {
    // Only surface keys the UI can write back; anything else in the file
    // would be echoed back on save and rejected by POST /api/config.
    return Object.fromEntries(
      Object.entries(readConfigFile(CONFIG_PATH)).filter(
        ([key]) => CONFIG_BOOL_KEYS.has(key) || CONFIG_NUM_KEYS.has(key)
      )
    );
  })
);

app.post(
  "/api/config",
  wrap((req) => {
    const config = req.body || {};
    const lines = [];
    for (const [k, v] of Object.entries(config)) {
      if (CONFIG_BOOL_KEYS.has(k)) {
        lines.push(`${k} = ${v ? "True" : "False"}`);
      } else if (CONFIG_NUM_KEYS.has(k)) {
        const n = Number(v);
        if (!Number.isFinite(n)) throw new Error(`Invalid value for ${k}`);
        const [min, max] = CONFIG_NUM_RANGES[k];
        if (n < min || n > max) {
          throw new Error(`${k} must be between ${min} and ${max}`);
        }
        lines.push(`${k} = ${n}`);
      } else {
        throw new Error(`Unknown config key: ${k}`);
      }
    }
    fs.writeFileSync(CONFIG_PATH, lines.join("\n") + "\n");
    plotter.log("Config saved");
    return { ok: true };
  })
);

// ---- built UI ----
// `npm start` builds the UI into dist/ and serves it here, so the tool runs
// as one process on one port. `npm run dev` uses the Vite server instead.
const DIST_DIR = path.join(ROOT, "dist");
if (fs.existsSync(path.join(DIST_DIR, "index.html"))) {
  app.use(express.static(DIST_DIR));
}

const server = app.listen(PORT, "127.0.0.1", () => {
  console.log(`axya backend listening on http://127.0.0.1:${PORT}`);
});

// ---- shutdown ----
// Ctrl-C mid-plot must not leave the pen down and the motors mid-move with
// nothing listening: pause the plot (which saves a resume point), then exit.
// A second signal exits at once.
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    if (stopping) process.exit(1);
    stopping = true;
    if (plotter.state === "plotting") {
      console.log("Pausing the plot before exit (Ctrl-C again to force)…");
    }
    const clean = await plotter.shutdown();
    server.close();
    server.closeAllConnections();
    process.exit(clean ? 0 : 1);
  });
}
