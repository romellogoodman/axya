/**
 * NativeDriver: drives the plotter with axya's TypeScript port of the
 * nextdraw driver (server/driver/), talking to the EiBotBoard over USB
 * serial directly. Every action is one NextDraw run, exactly as one nextdraw
 * CLI invocation would be; see docs/DRIVER_PORT.md.
 */

import fs from "node:fs";
import { serialPortProvider } from "../driver/ebb/serialPort.ts";
import { NextDraw } from "../driver/run/nextdraw.ts";
import { Planner, readSettings } from "../planner.js";
import { plannableText, stripPlotDataFile } from "../plotdata.js";
import { tracingProvider } from "./trace.js";

/** nextdraw status codes (NextDraw.pause_check / serial_connect / homing). */
const STATUS_ERRORS = {
  101: {
    error: "No plotter connected. Check the USB cable and the power supply.",
    connected: false,
  },
  104: {
    error:
      "USB connection to the plotter was lost. Reconnect it; the plot can be resumed.",
    connected: false,
  },
  105: {
    error:
      "The plotter lost power. Restore power; the plot can be resumed after homing.",
  },
  106: {
    error:
      "Automatic homing failed: the limit switch was not found. Check that the carriage moves freely.",
  },
};

export class NativeDriver {
  name = "native";

  constructor({
    configPath,
    ports = serialPortProvider,
    clock,
    planner = null,
  }) {
    this.configPath = configPath;
    this.planner = planner ?? new Planner({ configPath });
    this.ports = process.env.AXYA_EBB_TRACE
      ? tracingProvider(ports, process.env.AXYA_EBB_TRACE)
      : ports;
    this.clock = clock; // undefined: real time
    this.pauseFlag = false;
    this.stopFlag = false;
  }

  async run({ svg, options, hooks, onMove }) {
    const settings = readSettings(this.configPath);
    const messages = [];
    const nd = new NextDraw({
      svg,
      params: settings.params,
      options: { ...settings.options, ...options },
      ports: this.ports,
      clock: this.clock,
      message: (text) => {
        messages.push(text);
        for (const line of text.split(/\r\n|\r|\n/)) {
          if (line.trim()) hooks.log(line, "stdout");
        }
      },
      pauseRequested: () => this.pauseFlag,
      onMove,
    });
    try {
      const result = await nd.run();
      if (nd.machine.version) {
        hooks.machine?.({
          firmware: nd.machine.version,
          nickname: nd.machine.name || null,
        });
      }
      return { nd, result, text: messages.join("\n") };
    } finally {
      if (nd.machine.port !== null) await nd.machine.disconnect();
    }
  }

  outcome(statusCode, text) {
    if (STATUS_ERRORS[statusCode])
      return { kind: "error", ...STATUS_ERRORS[statusCode] };
    if ([1, 102, 103].includes(statusCode))
      return { kind: "paused", connected: true };
    // nextdraw returns 0 having plotted nothing when the motor supply is off.
    if (/low voltage detected/i.test(text)) {
      return {
        kind: "error",
        error: "Low voltage: is the plotter's power supply on?",
      };
    }
    return { kind: "complete", connected: true };
  }

  async plot(filePath, { layer = null, resume = false }, hooks) {
    const mode = resume ? "res_plot" : layer != null ? "layers" : "plot";
    const plotOptions = layer != null ? { mode, layer } : { mode };
    const svg = fs.readFileSync(filePath, "utf8");
    this.pauseFlag = false;
    this.stopFlag = false;

    // Progress is pen-down distance drawn, out of the plan's total. The plan
    // is of the whole document, so a resumed plot starts where it left off.
    hooks.phase?.("planning");
    const plan = await this.planner.plan(plannableText(svg), { layer });
    if (this.stopFlag) {
      this.stopFlag = false;
      this.pauseFlag = false;
      return { kind: "stopped" };
    }
    const copies = resume
      ? 1
      : Math.max(1, readSettings(this.configPath).options.copies ?? 1);
    const totalInch = plan.downInch * copies;

    hooks.phase?.("plotting");
    hooks.log(`native: ${mode} ${filePath}`, "cmd");
    const { result, text } = await this.run({
      svg,
      options: plotOptions,
      hooks,
      onMove: (run) => {
        const s = run.plot_status.stats;
        const done = s.down_travel_tot + s.down_travel_inch;
        hooks.progress(
          totalInch > 0 ? Math.min(1, done / totalInch) : 0,
          s.down_travel_inch * 25.4
        );
      },
    });
    if (result.output_svg) fs.writeFileSync(filePath, result.output_svg);
    if (this.stopFlag) {
      stripPlotDataFile(filePath); // stop discards the resume point
      this.stopFlag = false;
      this.pauseFlag = false;
      return { kind: "stopped" };
    }
    this.pauseFlag = false;
    return this.outcome(result.status_code, text);
  }

  requestPause() {
    this.pauseFlag = true;
  }

  /** Stop is a pause whose resume data is then discarded. */
  requestStop() {
    this.stopFlag = true;
    this.pauseFlag = true;
  }

  /** utility_cmd: raise_pen, lower_pen, walk_mmx, walk_mmy, walk_home, ... */
  async utility(cmd, { dist } = {}, hooks) {
    const options = { mode: "utility", utility_cmd: cmd };
    if (dist != null) options.dist = String(dist);
    hooks.log(`native: utility ${cmd}${dist != null ? ` ${dist}` : ""}`, "cmd");
    const { result, text } = await this.run({ options, hooks });
    return this.outcome(result.status_code, text);
  }
}
