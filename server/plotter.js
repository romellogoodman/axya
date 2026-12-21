/**
 * PlotterManager: the plotter's state machine (idle | plotting | paused |
 * error), log buffer and change events, over a pluggable driver:
 *
 *   drivers/native.js  axya's TypeScript port of the nextdraw driver
 *   drivers/cli.js     Bantam's `nextdraw` CLI as a subprocess (transitional)
 *
 * AXYA_DRIVER=native|cli selects one (default: native; cli remains as a
 * fallback until hardware bring-up is complete, see docs/DRIVER_PORT.md).
 */

import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { CliDriver } from "./drivers/cli.js";
import { NativeDriver } from "./drivers/native.js";
import { Planner } from "./planner.js";
import { pausedAt, plannableText, stripPlotDataFile } from "./plotdata.js";
import { formatFixed } from "./driver/pyfmt.ts";
import { formatHms } from "./driver/run/status.ts";

/** At most one status push per interval for position-only progress. */
const PROGRESS_EMIT_MS = 200;

export function createDriver(name, opts) {
  if (name === "native") return new NativeDriver(opts);
  if (name === "cli") return new CliDriver(opts);
  throw new Error(`Unknown AXYA_DRIVER "${name}" (expected native or cli)`);
}

export class PlotterManager extends EventEmitter {
  /**
   * @param {object} opts
   * @param {string} opts.configPath
   * @param {string} opts.uploadsDir
   * @param {any} [opts.driver] default: chosen by AXYA_DRIVER
   * @param {any} [opts.planner] default: the driver's, or a new one
   */
  constructor({ configPath, uploadsDir, driver, planner }) {
    super();
    this.configPath = configPath;
    this.uploadsDir = uploadsDir;
    // Planning is the native driver's preview run whichever driver moves the
    // machine; a driver passed in brings its own planner.
    this.planner = planner ?? driver?.planner ?? new Planner({ configPath });
    this.driver =
      driver ??
      createDriver(process.env.AXYA_DRIVER || "native", {
        configPath,
        planner: this.planner,
      });

    this.state = "idle";
    this.currentFile = null;
    this.currentLayer = null;
    this.progress = 0; // whole percent of pen-down distance drawn
    this.downMm = 0; // pen-down distance drawn in the current copy
    this.phase = null; // while plotting: "planning" | "plotting"
    this.lastProgressEmit = 0;
    this.startedAt = null;
    this.error = null;
    this.canHome = false;
    this.connected = null; // null=unknown, true=connected, false=no device
    this.busy = false; // a manual command is running
    this.machine = null; // { firmware, nickname } from the last native session

    this.logs = [];
    this.logVersion = 0;
    this.hooks = {
      log: (line, level) => this.log(line, level),
      machine: (info) => {
        this.machine = info;
        this.emit("change");
      },
      phase: (phase) => {
        this.phase = phase;
        this.emit("change");
      },
      // `fraction` of the pen-down distance drawn (a whole percent from the
      // cli driver); `downMm` is where the pen is along the current copy.
      progress: (fraction, downMm) => {
        const pct =
          downMm === undefined
            ? fraction
            : Math.min(99, Math.floor(100 * fraction));
        if (downMm !== undefined) this.downMm = Math.round(downMm * 10) / 10;
        const now = Date.now();
        if (
          pct !== this.progress ||
          now - this.lastProgressEmit >= PROGRESS_EMIT_MS
        ) {
          this.progress = pct;
          this.lastProgressEmit = now;
          this.emit("change");
        }
      },
    };
    this.log(`Driver: ${this.driver.name}`);
  }

  status() {
    return {
      state: this.state,
      driver: this.driver.name,
      currentFile: this.currentFile,
      currentLayer: this.currentLayer,
      progress: this.progress,
      downMm: this.downMm,
      phase: this.state === "plotting" ? this.phase : null,
      busy: this.busy,
      startedAt: this.startedAt,
      error: this.error,
      canHome: this.canHome,
      logVersion: this.logVersion,
      connected: this.connected,
      machine: this.machine,
    };
  }

  log(line, level = "info") {
    this.logs.push({ t: Date.now(), level, line });
    if (this.logs.length > 200) this.logs.shift();
    this.logVersion++;
    this.emit("change");
  }

  setState(state, extra = {}) {
    this.state = state;
    Object.assign(this, extra);
    this.emit("change");
  }

  filePath(filename) {
    const p = path.join(this.uploadsDir, path.basename(filename));
    if (!fs.existsSync(p)) throw new Error(`File not found: ${filename}`);
    return p;
  }

  /** Start a plot, or resume a paused one. Resolves when it is under way. */
  plot(filename, { layer = null, resume = false } = {}) {
    if (this.state === "plotting" || this.busy)
      throw new Error("The plotter is busy");
    const filePath = this.filePath(filename);
    // Plot always starts over: nextdraw refuses (silently) to replot a file
    // that still holds resume data from an earlier pause.
    if (!resume) stripPlotDataFile(filePath);

    this.currentFile = filename;
    this.currentLayer = layer;
    this.setState("plotting", {
      progress: 0,
      downMm: 0,
      // The native driver plans first and reports when it starts moving;
      // the cli driver reports no phases.
      phase: this.driver.name === "cli" ? "plotting" : "planning",
      startedAt: Date.now(),
      error: null,
      canHome: false,
    });
    this.driver
      .plot(filePath, { layer, resume }, this.hooks)
      .then((outcome) => this.finishPlot(outcome, filename))
      .catch((err) => {
        this.log(err.message, "error");
        this.setState("error", { error: err.message, canHome: true });
      });
  }

  finishPlot(outcome, filename) {
    if (outcome.connected !== undefined) this.connected = outcome.connected;
    switch (outcome.kind) {
      case "complete":
        this.setState("idle", { progress: 100 });
        this.emit("complete", { file: filename });
        break;
      case "paused":
        this.setState("paused", { canHome: true });
        break;
      case "stopped":
        this.setState("idle", { progress: 0, downMm: 0, canHome: true });
        break;
      default:
        this.log(outcome.error, "error");
        this.setState("error", { error: outcome.error, canHome: true });
    }
  }

  pause() {
    if (this.state !== "plotting") throw new Error("Not plotting");
    this.driver.requestPause();
  }

  /**
   * Resume the paused plot, or any file that holds a resume point: that is
   * saved in the SVG, so it outlasts a server restart or a lost connection.
   */
  resume(filename = this.currentFile) {
    if (this.state === "plotting" || this.busy)
      throw new Error("The plotter is busy");
    if (!filename) throw new Error("Nothing to resume");
    const paused = pausedAt(fs.readFileSync(this.filePath(filename), "utf8"));
    if (!paused) throw new Error(`${filename} has no paused plot to resume`);
    this.plot(filename, { layer: paused.layer, resume: true });
  }

  /** Stop a running plot, or cancel a paused one (discarding its resume point). */
  stop() {
    if (this.state === "plotting") {
      this.driver.requestStop();
      return;
    }
    if (this.currentFile) {
      try {
        stripPlotDataFile(this.filePath(this.currentFile));
      } catch {
        // file deleted meanwhile; nothing to clear
      }
    }
    this.setState("idle", {
      currentFile: null,
      currentLayer: null,
      progress: 0,
      downMm: 0,
      error: null,
    });
  }

  /** Acknowledge an error. Unlike stop, this keeps any resume point. */
  clearError() {
    if (this.state !== "error") return;
    this.setState("idle", { error: null, progress: 0, downMm: 0 });
  }

  /** True while `filename` is being plotted or is the paused plot. */
  inUse(filename) {
    return (
      (this.state === "plotting" || this.state === "paused") &&
      this.currentFile === path.basename(filename)
    );
  }

  async manual(cmd, opts = {}) {
    if (this.state === "plotting" || this.busy)
      throw new Error("The plotter is busy");
    this.busy = true;
    this.emit("change");
    try {
      const outcome = await this.driver.utility(cmd, opts, this.hooks);
      if (outcome.connected !== undefined) this.connected = outcome.connected;
      if (outcome.kind === "error") throw new Error(outcome.error);
    } finally {
      this.busy = false;
      this.emit("change");
    }
  }

  /**
   * Find the plotter and check its power, without moving anything:
   * read_name connects, reads the firmware version and the motor supply.
   */
  checkConnection() {
    return this.manual("read_name");
  }

  /** Return the carriage to the origin (walk_home reads the EBB step counter). */
  home() {
    return this.manual("walk_home");
  }

  pen(direction) {
    if (direction !== "up" && direction !== "down") {
      throw new Error(`Invalid pen direction: ${direction}`);
    }
    return this.manual(direction === "up" ? "raise_pen" : "lower_pen");
  }

  async jog(dx, dy) {
    // dx/dy are mm. Reject non-finite or absurd values so "Infinity"/1e9
    // can't drive the carriage off its travel area.
    const MAX_JOG_MM = 1000;
    for (const d of [dx, dy]) {
      if (!Number.isFinite(d) || Math.abs(d) > MAX_JOG_MM) {
        throw new Error(`Jog distance out of range (±${MAX_JOG_MM} mm)`);
      }
    }
    if (dx) await this.manual("walk_mmx", { dist: dx });
    if (dy) await this.manual("walk_mmy", { dist: dy });
  }

  /**
   * What plotting `filename` from the start would do: paths, time, distance
   * and warnings (see server/plan.js), plus the file's resume point if it
   * has one. Safe at any time, including during a plot.
   *
   * @param {string} filename
   * @param {number | null} [layer]
   */
  async plan(filename, layer = null, { background = false } = {}) {
    const text = fs.readFileSync(this.filePath(filename), "utf8");
    const paused = pausedAt(text);
    let plan;
    try {
      plan = await this.planner.plan(plannableText(text), {
        layer,
        background,
      });
    } catch (err) {
      if (/^Superseded/.test(err.message)) throw err;
      throw new Error(
        `${path.basename(filename)} can't be read as an SVG (${err.message})`,
        { cause: err }
      );
    }
    return {
      ...plan,
      file: path.basename(filename),
      layer,
      pausedAtMm: paused ? Math.round(paused.mm * 10) / 10 : null,
      pausedLayer: paused ? paused.layer : null,
    };
  }

  /**
   * Time and distance estimate, in nextdraw's own wording.
   *
   * @param {string} filename
   * @param {number | null} [layer]
   */
  async estimate(filename, layer = null) {
    const plan = await this.plan(filename, layer);
    return {
      time: formatHms(plan.seconds),
      drawDistance: `${formatFixed(plan.drawM, 3)} m`,
      travelDistance: `${formatFixed(plan.travelM, 3)} m`,
      totalDistance: `${formatFixed(plan.drawM + plan.travelM, 3)} m`,
    };
  }

  /**
   * Bring the machine to rest before the server exits: a running plot is
   * paused (pen up, resume point saved in its file) and a manual command is
   * allowed to finish. Resolves false if that takes longer than `timeoutMs`.
   */
  async shutdown(timeoutMs = 20000) {
    if (this.state === "plotting") {
      this.log("Server stopping: pausing the plot");
      this.driver.requestPause();
    }
    const deadline = Date.now() + timeoutMs;
    while (this.state === "plotting" || this.busy) {
      if (Date.now() > deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    this.planner.close();
    return true;
  }
}
