# Architecture

**axya** is a local web UI for AxiDraw and Bantam NextDraw plotters: a React frontend and a small Express backend. `npm start` builds the UI and serves it from the backend on one port (`:4000`); `npm run dev` runs the backend beside a Vite dev server (`:8080`). The backend drives the plotter through one of two **drivers**, selected with `AXYA_DRIVER`:

| Driver | What it is | Status |
|---|---|---|
| `native` (default) | axya's TypeScript port of Bantam's nextdraw driver (`server/driver/`), talking to the EiBotBoard (EBB) over USB serial directly | Matches nextdraw 1.7.5 command-for-command on every oracle case; hardware validation in progress |
| `cli` | Spawns Bantam's [`nextdraw` CLI](https://bantam.tools/nd_cli/) for every action | Fallback; removed once `native` is validated on hardware |
| `sim` | The native driver in real time against the test suite's fake EBB | Nothing connected, nothing moves; for trying the UI. The status panel says so. `AXYA_SIM_SPEED=<n>` runs it faster |

See [DRIVER_PORT.md](DRIVER_PORT.md) for why and how the driver was ported, and [prior-art/](prior-art/README.md) for the research behind it.

## Lineage

Earlier versions of axya were a browser-only WebSerial port of [saxi](https://github.com/nornagon/saxi). The second version was modeled on [@gre's penplotter-web](https://github.com/gre/penplotter-web), wrapping Bantam's `nextdraw` CLI. The native driver ports that CLI's internals to TypeScript so axya needs no Python. saxi, nextdraw 1.7.5, penplotter-web and the EBB firmware are vendored under `docs/reference-apps/`.

## Data flow

```
 SVG file
    │  drag-drop / upload
    ▼
 Browser ──POST /api/upload──▶ Express ── writes ──▶ db/uploads/<file>.svg
    │
    │  GET /api/plan/<file> ─▶ Planner (worker thread) ─▶ paths, time, warnings ─▶ canvas preview
    │
    │  POST /api/plot {file, layer?}
    ▼
 PlotterManager (server/plotter.js) ── driver.plot(file, {layer, resume}) ──▶
    native: NextDraw run in-process ──USB serial──▶ EBB
    cli:    nextdraw <file> --config … --output_file <file> …   (subprocess)
    │  progress, log lines, outcome
    ▼
 Browser ◀── SSE /api/events ── status on change ──── PlotterManager
```

### State machine

`PlotterManager` holds one of `idle | plotting | paused | error` plus `currentFile`, `currentLayer`, `progress`, `startedAt`, `connected`, `driver`, and a 200-line log ring. It emits `change` events; the SSE endpoint pushes `status()` whenever that fires. Each driver call resolves to an outcome (`complete`, `paused`, `stopped` or `error`) that drives the transition. Only one plot or manual command runs at a time.

### Plans

A **plan** is a preview run of the native driver (`server/plan.js`): no serial I/O, the same digest and motion planning as a plot. It returns the pen-down paths in plot order and machine coordinates (after layer selection, clipping to the travel area, auto-rotation, hidden-line removal and reordering), nextdraw's time and distance figures, its warnings, and the page and travel sizes. Plans are what the UI previews, where the time estimate comes from, and the denominator for progress.

`Planner` (`server/planner.js`) runs plans in a worker thread, so a large drawing never stalls the server while a plot runs or a pause request waits, and caches them by SVG text and config. Starting a plot the UI has just previewed reuses the cached plan. The UI's requests are `background`: asking for a different plan abandons one still being computed (the abandoned request gets a 409).

Planning uses the native driver whichever driver moves the machine.

### Plot, pause, resume, stop

- **Plot** always starts over. It first removes any `<nd:plotdata>` resume data from the file; nextdraw otherwise refuses to replot a paused file and exits 0 having done nothing.
- **Pause** leaves resume data in the SVG, so pause/resume survives a server restart or browser reload. `GET /api/plan` reports a file's resume point (`pausedAtMm`), and `POST /api/resume {file}` resumes any file that has one, so the UI offers Resume for it even when the server has no memory of the plot.
  - **native:** sets a flag that the run loop checks before every move.
  - **cli:** sends `SIGINT` to the `nextdraw` process group. nextdraw writes its position into the SVG's `<plotdata>` (`--output_file` points back at the same file).
  - Pressing the plotter's pause button takes the same path.
- **Resume** re-runs in `res_plot` mode, which replans the document and continues from the stored pen-down distance.
- **Stop** ends a running plot and discards the resume point.
  - **native:** a pause followed by stripping the resume data.
  - **cli:** `SIGKILL`.
  - Cancelling a paused plot also strips the data.
- **Home** is nextdraw's `walk_home` utility command. It reads the EBB step counter, so it works any time the machine is powered.
- **An error** (no plotter, USB or power lost, homing failed) leaves the state at `error` with a message until the next plot or `POST /api/dismiss`. Dismissing keeps the file's resume point; `stop` discards it.
- **Shutdown.** On `SIGINT`/`SIGTERM` the server pauses a running plot (pen up, resume point saved) and lets a manual command finish before it exits. A second signal exits at once.

### Manual commands

Pen up/down and XY jog are nextdraw utility commands: `raise_pen`, `lower_pen`, `walk_mmx` and `walk_mmy`. Under `native` each is one short serial session. Under `cli` each forks a subprocess, which takes about 1 s. One runs at a time: `status.busy` is true meanwhile, the UI disables its manual controls, and a second request is refused with "The plotter is busy".

**Check connection** (`POST /api/connect`) is the `read_name` utility command: it opens the port, reads the firmware version and the motor supply voltage, and moves nothing.

Note that nextdraw's walk commands **shift the plot origin**: the next plot starts where the carriage was jogged to, until `walk_home`.

### Progress and estimates

- **native:** progress is pen-down distance drawn, out of the plan's total (times the number of copies). `status.progress` is the whole percent; `status.downMm` is the distance along the current copy, pushed at most five times a second, which the preview uses to ink the drawn part and place the pen marker. A resumed plot starts at its pause point, not at zero. While the plan is being computed (only when it is not already cached), `status.phase` is `planning`.
- **cli:** progress is parsed from nextdraw's tqdm bar on stderr, and there is no `downMm`.

Estimates come from the plan for both drivers. Plans are of a fresh plot: resume data is removed from the text first.

### Connection detection

`connected` is `null` until the first command runs, then `true` after a successful session and `false` when no EBB is found or the USB link drops.
- **native:** status codes 101 and 104.
- **cli:** "No available nextdraw units", "Failed to connect to …" and "USB connection lost" in the output.

The sidebar shows this, with a **Check** link that runs the connection check.

### Invoking nextdraw (cli driver)

`NEXTDRAW_CMD` (default `python3 -m nextdraw`) is split on whitespace, so it spawns `python3` with `-m nextdraw` prepended to every argument list. The `nextdraw` pip package installs no standalone binary.

## The native driver (`server/driver/`)

A port of nextdraw 1.7.5's Python internals, module for module. Each file's header names its source, and [NOTICE](../NOTICE) lists provenance and licenses.

| Directory | Ports | Role |
|---|---|---|
| `config.ts`, `models.ts` | `nextdraw_conf.py`, `models.py` | Defaults, options, model and handling tables |
| `svg/` | `digest_svg.py`, ink_extensions | SVG parsing, transforms, units and layer codes |
| `digest/` | `path_objects.py`, `boundsclip.py`, `clipping.py`, Clipper 6.4.2 | Document digest, plob format, bounds clipping, hidden-line removal |
| `optimize/` | `plot_optimizations.py`, rtree, spatial grid | Path joining, supersampling, random start (CPython-exact MT19937), reordering |
| `motion/` | `motion.py`, `plan_utils.py`, `ebb_calc.py` | S-curve planning and T3/TD command generation, with firmware-exact step arithmetic |
| `ebb/` | `ebb3_serial.py`, `ebb3_motion.py` | Serial transport (serialport), framing, EBB commands |
| `machine/` | `pen_handling.py`, `serial_utils.py`, `homing.py` | Pen/servo, status byte, motors, limit-switch homing, utility commands |
| `run/` | `nextdraw.py`, `dripfeed.py`, `preview.py`, `plot_status.py` | The run loop: modes, copies, layers, pausing, resume data, preview |

Verification is described in [DRIVER_PORT.md](DRIVER_PORT.md#verification-strategy) and [test/oracle/README.md](../test/oracle/README.md). The Python driver, run against a fake EBB, is the reference, and every case must reproduce its command stream exactly.

## Files

### Backend

| File | Role |
|---|---|
| `server/index.js` | Express app: REST routes, SSE endpoint, file upload/list/delete, config read/write, serving the built UI, shutdown |
| `server/plotter.js` | `PlotterManager`: state machine, log buffer, driver selection |
| `server/planner.js`, `plan.js`, `planWorker.js` | Plans: the preview run, its worker thread, the cache |
| `server/layers.js` | Inkscape layer names from an SVG |
| `server/drivers/native.js` | Native driver adapter: one `NextDraw` run per action |
| `server/drivers/sim.js` | Simulated plotter: the native driver over the fake EBB, in real time |
| `server/drivers/cli.js` | CLI driver: `nextdraw` subprocesses, output parsing |
| `server/plotdata.js` | Read and strip `<plotdata>` resume data |
| `server/configFile.js` | Parse `db/nextdraw.conf.py` |
| `server/driver/` | The native driver (above) |
| `db/nextdraw.conf.py` | nextdraw-format config file (Python `key = value`), edited via the Configure modal |
| `db/uploads/` | Uploaded SVGs. Persist across restarts. Git-ignored. |

### Frontend

| File | Role |
|---|---|
| `src/App.jsx` | Root component: reducer wiring, SSE subscription, plan fetching, handlers, Web Notifications |
| `src/state.js` | `initialState`, `reducer`, localStorage persistence |
| `src/Preview.jsx` | Canvas preview in machine coordinates: travel area, paper guide, page, the plan's paths. A second canvas inks the drawn part incrementally as `downMm` advances. |
| `src/StatusPanel.jsx` | Plotter state, connection, key settings |
| `src/PlanSummary.jsx` | Page size, time, distances and warnings from the plan |
| `src/ManualPanel.jsx` | Pen heights, pen up/down, jog, log toggle |
| `src/PlotControls.jsx` | Plot, pause, resume, stop, progress, time left, plot errors |
| `src/ConfirmButton.jsx` | Two-click button for actions that discard progress |
| `src/FileLibrary.jsx` | File picker modal with thumbnails, upload, delete |
| `src/ConfigModal.jsx` | Schema-driven form over the nextdraw config keys |
| `src/JogPad.jsx` | Arrow-pad XY jog (buttons or arrow keys), home, pen up/down |
| `src/LogPanel.jsx` | Scrolling command log with timestamps |
| `src/Modal.jsx` | Shared modal shell |
| `src/lib/api.js` | Fetch wrappers and the `subscribeStatus` SSE helper with auto-reconnect |
| `src/lib/geometry.js` | Plan paths → one `Path2D`, running distance per path, tracing a distance range |
| `src/lib/models.js`, `format.js` | `PLOTTER_MODELS` and `PAPER_SIZES` tables; durations, distances, sizes as text |
| `src/App.scss` | All styles. BEM. |

## REST API

| Method | Path | Body / Notes |
|---|---|---|
| GET | `/api/status` | Current `PlotterManager.status()` |
| GET | `/api/events` | SSE stream of status on change |
| GET | `/api/logs` | Last 200 log lines |
| GET | `/api/files` | `[{name, size, mtime}]` |
| GET | `/api/files/:name` | Raw SVG text |
| GET | `/api/files/:name/layers` | `[{label, number}]` from Inkscape `<g>` labels |
| POST | `/api/upload` | `?name=`, body: SVG text (`image/svg+xml`) |
| DELETE | `/api/files/:name` | Refused while that file is plotting or paused |
| GET | `/api/plan/:name` | `?layer=N` → `{ok, paths, bbox, downMm, drawM, travelM, seconds, penLifts, pageWidthMm, pageHeightMm, rotated, travelWidthMm, travelHeightMm, messages, pausedAtMm, pausedLayer}`. `paths` are flat `[x0, y0, x1, y1, …]` arrays in mm. 409 if superseded by a newer request |
| POST | `/api/plot` | `{file, layer?}`; always starts from the beginning |
| POST | `/api/pause` / `/api/stop` / `/api/home` | `stop` while paused cancels and discards the resume point |
| POST | `/api/resume` | `{file?}`: the paused plot, or a file that holds a resume point |
| POST | `/api/connect` | Find the plotter, read firmware and voltage; no motion |
| POST | `/api/dismiss` | Clear an error state, keeping any resume point |
| POST | `/api/pen/:dir` | `dir` = `up` or `down` |
| POST | `/api/jog` | `{dx, dy}` in mm |
| GET | `/api/estimate/:name` | `?layer=N` → `{time, drawDistance, travelDistance, totalDistance}`, the plan's figures in nextdraw's wording |
| GET/POST | `/api/config` | Parsed/serialized `nextdraw.conf.py` |

## Config keys

Written to `db/nextdraw.conf.py`. The cli driver passes the file via `--config`; the native driver reads it and splits it into options and params exactly as nextdraw does. See the [CLI reference](https://bantam.tools/nd_cli/) for full semantics.

`model`, `penlift`, `pen_pos_up/down`, `pen_rate_raise/lower`, `pen_delay_up/down`, `handling`, `speed_pendown/penup`, `accel`, `reordering`, `random_start`, `hiding`, `auto_rotate`, `copies`, `page_delay`

In nextdraw 1.x, `handling` (1 technical drawing, 2 handwriting, 3 sketching, 4 constant speed) sets resolution and constant-speed mode. Top-level `resolution` and `const_speed` keys are overwritten by it, so axya doesn't expose them. `GET /api/config` returns only allowlisted keys, because the file is executed as Python by the cli driver.

## Preview vs. plot

The preview draws the plan, in machine coordinates with home at the top left, so it shows what the driver will do: where on the bed the drawing lands, how it is rotated by `auto_rotate`, where it is clipped by the travel area, and in what order paths are drawn. During a plot the drawn part is inked and the rest is grey.

The sidebar's paper presets (Letter, Legal, Tabloid, A4, A3, Arch A/B, Custom) and margin draw a **guide** for placing the sheet, anchored at the home corner. They do not scale or move the plot: both drivers plot the SVG at its declared physical size. Author your SVG at the final dimensions.

## Environment

| Variable | Effect |
|---|---|
| `AXYA_DRIVER` | `native` (default), `cli` or `sim` |
| `AXYA_PORT` | Backend port (default 4000) |
| `AXYA_EBB_TRACE` | File to append every serial line to (native) |
| `AXYA_UPLOADS_DIR`, `AXYA_CONFIG` | Use another uploads folder and config file than `db/` |
| `AXYA_SIM_SPEED` | Speed multiplier for the simulated plotter |
| `NEXTDRAW_CMD` | The command the cli driver runs (default `python3 -m nextdraw`) |
