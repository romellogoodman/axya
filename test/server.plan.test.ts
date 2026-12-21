/**
 * Planning, resume points and the machine-safety paths of PlotterManager:
 * the plan the UI previews, resuming from a file after a restart, the
 * no-motion connection check, clearing an error, and pausing on shutdown.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { VirtualClock } from "../server/driver/ebb/transport.ts";
import { NativeDriver } from "../server/drivers/native.js";
import { extractLayers } from "../server/layers.js";
import { PlotterManager } from "../server/plotter.js";
import { pausedAt } from "../server/plotdata.js";
import { fixtureUrl } from "./helpers/fixtures.ts";
import { FakeEbbTransport, fakePortProvider } from "./sim/fakeEbb.ts";

function workspace(svgNames: string[], config = "model = 8\n") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "axya-plan-"));
  const configPath = path.join(dir, "nextdraw.conf.py");
  fs.writeFileSync(configPath, config);
  const uploads = path.join(dir, "uploads");
  fs.mkdirSync(uploads);
  for (const name of svgNames) {
    fs.copyFileSync(fixtureUrl(`svg/${name}`), path.join(uploads, name));
  }
  return { configPath, uploads };
}

function manager(ws: { configPath: string; uploads: string }) {
  const clock = new VirtualClock();
  const fake = new FakeEbbTransport(clock, { homed: true, motors_on: true });
  const driver = new NativeDriver({
    configPath: ws.configPath,
    ports: fakePortProvider(fake),
    clock,
  });
  const plotter = new PlotterManager({
    configPath: ws.configPath,
    uploadsDir: ws.uploads,
    driver,
  });
  return { plotter, fake };
}

function settled(plotter: PlotterManager): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (plotter.state !== "plotting") {
        plotter.off("change", check);
        resolve();
      }
    };
    plotter.on("change", check);
    check();
  });
}

function pauseAt(plotter: PlotterManager, percent: number) {
  const onChange = () => {
    if (plotter.state === "plotting" && plotter.progress >= percent) {
      plotter.off("change", onChange);
      plotter.pause();
    }
  };
  plotter.on("change", onChange);
}

test("a plan describes what the plot will draw", async () => {
  const { plotter } = manager(workspace(["square-circle.svg"]));
  const plan = await plotter.plan("square-circle.svg");
  assert.equal(plan.ok, true);
  assert.equal(plan.paths.length, 2);
  assert.equal(plan.pageWidthMm, 100);
  assert.equal(plan.pageHeightMm, 100);
  assert.equal(plan.rotated, false);
  // A 50 mm square and a 30 mm circle: 200 + 2π·15 mm of pen-down travel.
  assert.ok(Math.abs(plan.downMm - (200 + 2 * Math.PI * 15)) < 0.5);
  assert.deepEqual(plan.bbox, [10, 10, 85, 85]);
  assert.ok(plan.seconds > 5 && plan.seconds < 15);
  assert.equal(plan.pausedAtMm, null);
  assert.deepEqual(plan.messages, []);
  // Every vertex lies inside the travel area.
  for (const p of plan.paths) {
    for (let i = 0; i < p.length; i += 2) {
      assert.ok(p[i] >= 0 && p[i] <= plan.travelWidthMm + 0.05);
      assert.ok(p[i + 1] >= 0 && p[i + 1] <= plan.travelHeightMm + 0.05);
    }
  }
  // The estimate is the same plan in nextdraw's wording.
  const est = await plotter.estimate("square-circle.svg");
  assert.match(est.drawDistance, /^0\.294 m$/);
});

test("plans are cached, and recomputed when the config changes", async () => {
  const ws = workspace(["shapes.svg"]);
  const { plotter } = manager(ws);
  const a = await plotter.planner.plan(
    fs.readFileSync(path.join(ws.uploads, "shapes.svg"), "utf8")
  );
  const b = await plotter.planner.plan(
    fs.readFileSync(path.join(ws.uploads, "shapes.svg"), "utf8")
  );
  assert.equal(a, b, "same plan object from the cache");
  fs.writeFileSync(ws.configPath, "model = 8\nspeed_pendown = 80\n");
  const c = await plotter.planner.plan(
    fs.readFileSync(path.join(ws.uploads, "shapes.svg"), "utf8")
  );
  assert.notEqual(c, a);
  assert.ok(c.seconds < a.seconds, "a faster pen shortens the plan");
});

test("a plan reports clipping, rotation and a single layer", async () => {
  const { plotter } = manager(
    workspace(["oversize.svg", "portrait.svg", "layers.svg"])
  );
  const oversize = await plotter.plan("oversize.svg");
  assert.ok(
    oversize.messages.some((m: string) => /^Warning \(bounds\)/.test(m))
  );

  const portrait = await plotter.plan("portrait.svg");
  assert.equal(portrait.rotated, true);
  assert.ok(portrait.pageWidthMm > portrait.pageHeightMm);

  const all = await plotter.plan("layers.svg");
  const two = await plotter.plan("layers.svg", 2);
  assert.ok(two.paths.length > 0 && two.paths.length < all.paths.length);
  assert.equal(two.layer, 2);
});

test("a document without dimensions plans as not plottable", async () => {
  const ws = workspace([]);
  fs.writeFileSync(
    path.join(ws.uploads, "nosize.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L9 9" stroke="black"/></svg>'
  );
  fs.writeFileSync(path.join(ws.uploads, "broken.svg"), "not an svg");
  const { plotter } = manager(ws);
  const plan = await plotter.plan("nosize.svg");
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.paths, []);
  assert.match(plan.messages.join(" "), /valid dimensions/);
  await assert.rejects(plotter.plan("broken.svg"), /can't be read as an SVG/);
});

test("progress follows the plan and a paused file resumes after a restart", async () => {
  const ws = workspace(["shapes.svg"]);
  const first = manager(ws);
  const total = (await first.plotter.plan("shapes.svg")).downMm;

  pauseAt(first.plotter, 30);
  first.plotter.plot("shapes.svg");
  assert.equal(first.plotter.status().phase, "planning");
  await settled(first.plotter);
  assert.equal(first.plotter.state, "paused");
  const pausedMm = first.plotter.status().downMm;
  assert.ok(pausedMm > 0.25 * total && pausedMm < total);

  // The plan now carries the resume point, to the same position.
  const plan = await first.plotter.plan("shapes.svg");
  assert.ok(Math.abs((plan.pausedAtMm as number) - pausedMm) < 1);
  assert.equal(plan.pausedLayer, null);
  assert.equal(plan.downMm, total, "the plan itself is of the whole file");

  // A new server process knows nothing but the file.
  const second = manager(ws);
  assert.equal(second.plotter.state, "idle");
  second.plotter.resume("shapes.svg");
  await settled(second.plotter);
  assert.equal(second.plotter.state, "idle");
  assert.equal(second.plotter.progress, 100);
  assert.equal(
    pausedAt(fs.readFileSync(path.join(ws.uploads, "shapes.svg"), "utf8")),
    null
  );
  // It drew only the rest: no move command before the pause point's worth.
  const drawn = second.fake.log.filter(
    ([, l]) => l.startsWith("T3") || l.startsWith("TD")
  ).length;
  const full = manager(workspace(["shapes.svg"]));
  full.plotter.plot("shapes.svg");
  await settled(full.plotter);
  const fullMoves = full.fake.log.filter(
    ([, l]) => l.startsWith("T3") || l.startsWith("TD")
  ).length;
  assert.ok(drawn < fullMoves, `${drawn} moves to finish vs ${fullMoves}`);
});

test("resume refuses a file with no paused plot", async () => {
  const { plotter } = manager(workspace(["shapes.svg"]));
  assert.throws(() => plotter.resume("shapes.svg"), /no paused plot/);
  assert.throws(() => plotter.resume(), /Nothing to resume/);
});

test("the connection check moves nothing", async () => {
  const { plotter, fake } = manager(workspace([]));
  await plotter.checkConnection();
  assert.equal(plotter.connected, true);
  assert.deepEqual(plotter.status().machine, {
    firmware: "3.1.7",
    nickname: null,
  });
  const sent = fake.log.map(([, l]) => l.split(",")[0].toUpperCase());
  for (const moving of ["SM", "XM", "T3", "TD", "LM", "HM", "SP", "S2", "EM"]) {
    assert.ok(!sent.includes(moving), `sent ${moving}: ${sent.join(" ")}`);
  }
});

test("manual commands report busy and do not overlap", async () => {
  const { plotter } = manager(workspace([]));
  const seen: boolean[] = [];
  plotter.on("change", () => seen.push(plotter.status().busy));
  const up = plotter.pen("up");
  assert.equal(plotter.status().busy, true);
  await assert.rejects(plotter.pen("down"), /busy/);
  await up;
  assert.equal(plotter.status().busy, false);
  assert.ok(seen.includes(true) && seen.at(-1) === false);
});

test("clearing an error keeps the resume point; a file in use is flagged", async () => {
  const ws = workspace(["shapes.svg"]);
  const { plotter } = manager(ws);
  pauseAt(plotter, 20);
  plotter.plot("shapes.svg");
  assert.equal(plotter.inUse("shapes.svg"), true);
  await settled(plotter);
  assert.equal(plotter.inUse("shapes.svg"), true, "paused counts as in use");
  assert.equal(plotter.inUse("other.svg"), false);

  plotter.setState("error", { error: "USB connection lost" });
  plotter.clearError();
  assert.equal(plotter.state, "idle");
  assert.equal(plotter.status().error, null);
  assert.ok(
    pausedAt(fs.readFileSync(path.join(ws.uploads, "shapes.svg"), "utf8")),
    "resume point survives"
  );
});

test("shutdown pauses a running plot and saves its resume point", async () => {
  const ws = workspace(["shapes.svg"]);
  const { plotter } = manager(ws);
  let stopped: Promise<boolean> | null = null;
  let asked = false; // shutdown logs, which re-enters this listener
  const onChange = () => {
    if (!asked && plotter.state === "plotting" && plotter.progress >= 25) {
      asked = true;
      stopped = plotter.shutdown();
    }
  };
  plotter.on("change", onChange);
  plotter.plot("shapes.svg");
  await settled(plotter);
  plotter.off("change", onChange);
  assert.equal(await stopped, true);
  assert.equal(plotter.state, "paused");
  assert.ok(
    pausedAt(fs.readFileSync(path.join(ws.uploads, "shapes.svg"), "utf8"))
  );
});

test("layers are found whichever way Inkscape orders the attributes", () => {
  const svg = `<svg xmlns:inkscape="x">
    <g inkscape:groupmode="layer" inkscape:label="1 black" id="a"/>
    <g inkscape:label="2 red" id="b" inkscape:groupmode="layer"/>
    <g inkscape:label='notes' inkscape:groupmode='layer'/>
    <g inkscape:label="3 not a layer"/>
    <g id="plain"/>
  </svg>`;
  assert.deepEqual(extractLayers(svg), [
    { label: "1 black", number: 1 },
    { label: "2 red", number: 2 },
    { label: "notes", number: null },
  ]);
});
