/**
 * Simulated plotter (AXYA_DRIVER=sim): the native driver, run in real time
 * against the fake EiBotBoard the test suite uses. Nothing is connected and
 * nothing moves; plots, pauses and manual commands otherwise behave as they
 * would on hardware. For trying the UI and for development.
 *
 * AXYA_SIM_SPEED=<n> runs the simulated machine n times faster (default 1).
 */

import { realClock } from "../driver/ebb/transport.ts";
import { FakeEbbTransport, fakePortProvider } from "../../test/sim/fakeEbb.ts";
import { NativeDriver } from "./native.js";

export function createSimDriver({ configPath, planner }) {
  const speed = Math.max(Number(process.env.AXYA_SIM_SPEED) || 1, 0.01);
  const clock = {
    now: realClock.now,
    time: realClock.time,
    sleep: (ms) => realClock.sleep(ms / speed),
  };
  const fake = new FakeEbbTransport(clock, { homed: true, motors_on: true });
  // The fake keeps every command for the tests to inspect; a long simulated
  // plot would grow that list without bound.
  fake.log = { push: () => 0 };
  const driver = new NativeDriver({
    configPath,
    planner,
    clock,
    ports: fakePortProvider(fake),
  });
  driver.name = "sim";
  return driver;
}
