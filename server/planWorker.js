/**
 * Worker thread for server/planner.js: runs computePlan off the server's
 * event loop, one job at a time.
 */

import { parentPort } from "node:worker_threads";
import { computePlan } from "./plan.js";

parentPort.on("message", ({ id, job }) => {
  computePlan(job).then(
    (plan) => parentPort.postMessage({ id, plan }),
    (err) => parentPort.postMessage({ id, error: err?.message || String(err) })
  );
});
