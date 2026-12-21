/**
 * Planner: what a plot will do, computed before (and without) plotting.
 *
 * A plan is a preview run of the native driver (server/plan.js). It feeds
 * the UI's preview, the time estimate and plot progress. Plans are computed
 * in a worker thread, so a large drawing never stalls the server while a
 * plot is running or a pause request is waiting, and are cached, so starting
 * a plot the UI has already previewed does not plan it a second time.
 */

import crypto from "node:crypto";
import { Worker } from "node:worker_threads";
import { readConfigFile } from "./configFile.js";
import { defaultOptions, defaultParams } from "./driver/config.ts";

const OPTION_KEYS = new Set(Object.keys(defaultOptions(defaultParams())));

/** Split the config file into per-plot options and machine params, as nextdraw does. */
export function readSettings(configPath) {
  const options = {};
  const params = {};
  for (const [key, value] of Object.entries(readConfigFile(configPath))) {
    (OPTION_KEYS.has(key) ? options : params)[key] = value;
  }
  return { options, params };
}

/** Plot options for a fresh plot of everything, or of one layer. */
export function plotOptions(layer) {
  return layer != null ? { mode: "layers", layer } : { mode: "plot" };
}

const CACHE_SIZE = 6;

export class Planner {
  constructor({ configPath }) {
    this.configPath = configPath;
    this.cache = new Map(); // key -> plan, most recently used last
    this.inflight = new Map(); // key -> { promise, reject, background }
    this.worker = null;
    this.nextId = 1;
    this.waiting = new Map(); // job id -> { resolve, reject }
  }

  /**
   * Plan a fresh plot of `svg` (text) with the current config.
   *
   * `background: true` marks a plan nobody is committed to (the UI's
   * preview): asking for a different background plan abandons one still
   * being computed, so clicking through a file list does not queue up work.
   */
  plan(svg, { layer = null, background = false } = {}) {
    const settings = readSettings(this.configPath);
    const job = {
      svg,
      params: settings.params,
      options: { ...settings.options, ...plotOptions(layer) },
    };
    const key = crypto
      .createHash("sha1")
      .update(JSON.stringify([job.params, job.options]))
      .update(svg)
      .digest("hex");

    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return Promise.resolve(cached);
    }
    const running = this.inflight.get(key);
    if (running) {
      if (!background) running.background = false;
      return running.promise;
    }

    if (background) this.abandonBackground();
    const entry = { background };
    entry.promise = this.dispatch(job).then(
      (plan) => {
        this.inflight.delete(key);
        this.cache.set(key, plan);
        while (this.cache.size > CACHE_SIZE) {
          this.cache.delete(this.cache.keys().next().value);
        }
        return plan;
      },
      (err) => {
        this.inflight.delete(key);
        throw err;
      }
    );
    this.inflight.set(key, entry);
    return entry.promise;
  }

  /** Drop background plans still in progress, if nothing else is waiting. */
  abandonBackground() {
    const entries = [...this.inflight.values()];
    if (entries.length === 0 || !entries.every((e) => e.background)) return;
    this.restart(new Error("Superseded by a newer preview"));
  }

  dispatch(job) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.waiting.set(id, { resolve, reject });
      const worker = this.start();
      worker.ref();
      worker.postMessage({ id, job });
    });
  }

  start() {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./planWorker.js", import.meta.url));
    worker.on("message", ({ id, plan, error }) => {
      const waiter = this.waiting.get(id);
      this.waiting.delete(id);
      // An idle worker must not keep the process (or a test run) alive.
      if (this.waiting.size === 0) worker.unref();
      if (!waiter) return;
      if (error) waiter.reject(new Error(error));
      else waiter.resolve(plan);
    });
    worker.on("error", (err) => {
      if (this.worker === worker) this.restart(err);
    });
    worker.on("exit", () => {
      if (this.worker === worker) {
        this.restart(new Error("The planner stopped unexpectedly"));
      }
    });
    this.worker = worker;
    return worker;
  }

  /** Stop the worker and fail whatever was waiting on it. */
  restart(reason) {
    const worker = this.worker;
    this.worker = null;
    const waiting = [...this.waiting.values()];
    this.waiting.clear();
    worker?.terminate();
    for (const { reject } of waiting) reject(reason);
  }

  close() {
    this.restart(new Error("The planner was closed"));
  }
}
