# Axya

> ⚠️ **Alpha** — expect rough edges, breaking changes, and bugs. Feedback welcome.

A local web interface for AxiDraw and Bantam NextDraw pen plotters.

Axya runs a small Node server alongside a React frontend. The server drives your plotter in one of two ways:

- **Native driver** (default): a TypeScript port of Bantam's official nextdraw driver, talking to the plotter over USB directly. No Python needed, instant manual controls. It reproduces nextdraw 1.7.5's commands exactly in testing; hardware validation is in progress ([checklist](docs/HARDWARE_BRINGUP.md)).
- **CLI driver** (`AXYA_DRIVER=cli`, fallback): shells out to Bantam's [`nextdraw` CLI](https://bantam.tools/nd_cli/).

## Features

- **File library** — upload and manage SVGs, they persist on disk
- **True preview** — the driver's own plan drawn on the plotter's bed: position, rotation, clipping and path order as they will be plotted, with warnings for anything that won't plot
- **Inkscape layer mode** — plot one numbered layer at a time for multi-pen work
- **Pause / Resume** — from the UI or the plotter's pause button; survives a page reload, a server restart or a lost connection because the position is saved into the SVG
- **Safe stops** — Ctrl-C on the server pauses the plot first; ending a plot takes two clicks
- **Manual XY jog + pen up/down** — align your pen before plotting
- **Time estimate** — duration and distance as soon as a file is selected
- **Live progress + ETA** — drawn paths inked on the preview, a pen marker, percentage, time remaining and finish time
- **Web Notifications** — get pinged when a plot completes, pauses, or errors
- **Full config UI** — model, pen positions, speeds, path reordering, random start, hidden-line removal, copies
- **Command log panel** — see every `nextdraw` invocation and its output

## Prerequisites

### 1. Node.js 22.18 or newer

### 2. EBB firmware 3.0.2 or newer

The native driver, like Bantam's nextdraw, needs the plotter's EiBotBoard firmware at 3.0.2 or newer. Axya shows the firmware version in the status panel once the plotter connects.

### 3. The `nextdraw` CLI (optional, CLI driver only)

Only needed for the fallback driver (`AXYA_DRIVER=cli npm run dev`).

Axya delegates all plotter control to Bantam's CLI, installed as a Python module:

```bash
python3 -m pip install https://software-download.bantamtools.com/nd/api/nextdraw_api.zip
python3 -m nextdraw --version
```

The `nextdraw` CLI supports **both** product lines: AxiDraw models 1–7 (V2/V3, SE/A3, XLX, MiniKit, SE/A1, SE/A2, V3/B6) and Bantam NextDraw models 8–10 (8511, 1117, 2234). Full reference: [bantam.tools/nd_cli](https://bantam.tools/nd_cli/). If migrating from `axicli`, see the [migration guide](https://bantam.tools/nd_migrate/).

> The server runs `python3 -m nextdraw` by default. If nextdraw lives in a different interpreter (e.g. a virtualenv), set `NEXTDRAW_CMD`: `NEXTDRAW_CMD='/path/to/venv/bin/python -m nextdraw' npm run dev`. Set `AXYA_PORT` to move the backend off port 4000.

## Quick Start

```bash
npm install
npm start
```

This builds the UI and serves it with the backend at http://localhost:4000. Plug in your plotter, press **Check** to confirm it is found, open **Configure** to pick your model, drop an SVG onto the preview, and hit **Plot**.

For development, `npm run dev` runs the backend (port 4000) beside a Vite dev server (port 8080) with hot reload. To try the UI with no plotter, `AXYA_DRIVER=sim npm start` runs a simulated one.

## How it works

```
Browser (React) ──REST+SSE──▶ Node/Express ──native driver──USB──▶ plotter
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for details.

## Acknowledgments

- [nextdraw API](https://bantam.tools/nd_py/) by Bantam Tools / Evil Mad Scientist — the actual plotter driver
- [penplotter-web](https://github.com/gre/penplotter-web) by @gre — the CLI-wrapper architecture and several UX patterns
- [saxi](https://github.com/nornagon/saxi) by @nornagon and [alexrudd2's fork](https://github.com/alexrudd2/saxi) — the original inspiration and reference implementations

## License

GNU Affero General Public License v3.0 — see [LICENSE](LICENSE).
