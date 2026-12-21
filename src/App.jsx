import { useReducer, useEffect, useCallback, useRef, useState } from "react";
import "./App.scss";

import { api, subscribeStatus } from "./lib/api.js";
import { PLOTTER_MODELS, PAPER_SIZES } from "./lib/models.js";
import { reducer, initialState, PERSISTED_KEYS, STORAGE_KEY } from "./state.js";

import { Preview } from "./Preview.jsx";
import { FileLibrary } from "./FileLibrary.jsx";
import { JogPad } from "./JogPad.jsx";
import { LogPanel } from "./LogPanel.jsx";
import { ConfigModal } from "./ConfigModal.jsx";
import { StatusPanel } from "./StatusPanel.jsx";
import { PlanSummary } from "./PlanSummary.jsx";
import { ManualPanel } from "./ManualPanel.jsx";
import { PlotControls } from "./PlotControls.jsx";

const ERROR_TOAST_MS = 8000;

/**
 * A note when the drawing is bigger than the paper guide. (Touching the
 * margin is not worth a warning: a page smaller than the sheet always does.)
 */
function paperNotes(plan, paperWidthMm, paperHeightMm) {
  if (!plan?.ok || !plan.bbox || !(paperWidthMm > 0 && paperHeightMm > 0)) {
    return [];
  }
  const [, , maxX, maxY] = plan.bbox;
  if (maxX > paperWidthMm + 0.5 || maxY > paperHeightMm + 0.5) {
    return ["The drawing reaches past the edge of the paper guide."];
  }
  return [];
}

function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [isDragging, setIsDragging] = useState(false);
  const prevStateRef = useRef(state.status.state);
  const logVersionRef = useRef(-1);

  const { status, config, plan } = state;
  const model = PLOTTER_MODELS[config?.model] || PLOTTER_MODELS[8];
  const plotting = status.state === "plotting";
  const paused = status.state === "paused";
  // Nothing manual while the machine is plotting or already moving.
  const machineBusy = plotting || status.busy || !state.serverConnected;

  // Tick locally so elapsed/ETA advance between SSE frames. The server sends
  // startedAt (a stable timestamp) rather than elapsed, which also lets the
  // SSE dedup suppress identical frames.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!plotting) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [plotting]);
  const elapsed = status.startedAt
    ? Math.max(0, (now - status.startedAt) / 1000)
    : 0;

  // ---- helpers ----
  const setError = useCallback(
    (err) =>
      dispatch({ type: "SET_ERROR", error: err?.message || String(err) }),
    []
  );

  const run = useCallback(
    (fn) => Promise.resolve().then(fn).catch(setError),
    [setError]
  );

  const refreshFiles = useCallback(
    () =>
      run(async () =>
        dispatch({ type: "SET_FILES", files: await api.files() })
      ),
    [run]
  );

  const refreshConfig = useCallback(
    () =>
      run(async () =>
        dispatch({ type: "SET_CONFIG", config: await api.config() })
      ),
    [run]
  );

  const refreshLogs = useCallback(
    () =>
      run(async () => dispatch({ type: "SET_LOGS", logs: await api.logs() })),
    [run]
  );

  const handlePenPosSave = useCallback(
    (key, value) =>
      run(async () => {
        await api.saveConfig({ ...state.config, [key]: value });
        await refreshConfig();
      }),
    [run, state.config, refreshConfig]
  );

  // ---- effects: persistence ----
  useEffect(
    () => {
      const toSave = {};
      for (const key of PERSISTED_KEYS) toSave[key] = state[key];
      localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
    },
    PERSISTED_KEYS.map((k) => state[k]) // eslint-disable-line react-hooks/exhaustive-deps
  );

  // ---- effects: SSE subscription ----
  useEffect(
    () =>
      subscribeStatus(
        (s) => dispatch({ type: "STATUS", status: s }),
        (connected) => dispatch({ type: "SERVER_CONNECTED", connected })
      ),
    []
  );

  // ---- effects: (re)load everything whenever the server (re)connects ----
  useEffect(() => {
    if (!state.serverConnected) return;
    refreshFiles();
    refreshConfig();
    refreshLogs();
  }, [state.serverConnected, refreshFiles, refreshConfig, refreshLogs]);

  // ---- effects: the selected file's layers ----
  useEffect(() => {
    if (!state.selectedFile || !state.serverConnected) return undefined;
    let stale = false;
    api.layers(state.selectedFile).then(
      (layers) => stale || dispatch({ type: "SET_LAYERS", layers }),
      () => {} // the plan request reports a missing file
    );
    return () => {
      stale = true;
    };
  }, [state.selectedFile, state.serverConnected]);

  // ---- effects: the plan for the selected file and layer ----
  // Refetched when the config changes (it changes the plan) and when the
  // plotter changes state (a pause or a finished plot changes the file's
  // resume point). The server caches plans, so a repeat is cheap.
  const configKey = config ? JSON.stringify(config) : null;
  useEffect(() => {
    if (!state.selectedFile || !state.serverConnected || !configKey) {
      return undefined;
    }
    const controller = new AbortController();
    dispatch({ type: "PLAN_LOADING" });
    api.plan(state.selectedFile, state.selectedLayer, controller.signal).then(
      (next) => dispatch({ type: "SET_PLAN", plan: next }),
      (err) => {
        // Aborted, or superseded on the server by the request that replaced it.
        if (controller.signal.aborted || err.status === 409) return;
        dispatch({ type: "PLAN_ERROR", error: err.message });
      }
    );
    return () => controller.abort();
  }, [
    state.selectedFile,
    state.selectedLayer,
    state.serverConnected,
    configKey,
    status.state,
  ]);

  // ---- effects: refetch logs when logVersion changes ----
  useEffect(() => {
    if (status.logVersion !== logVersionRef.current) {
      logVersionRef.current = status.logVersion;
      if (state.showLog) refreshLogs();
    }
  }, [status.logVersion, state.showLog, refreshLogs]);

  // ---- effects: request errors fade; plot errors stay in the sidebar ----
  useEffect(() => {
    if (!state.error) return undefined;
    const id = setTimeout(
      () => dispatch({ type: "CLEAR_ERROR" }),
      ERROR_TOAST_MS
    );
    return () => clearTimeout(id);
  }, [state.error]);

  // ---- effects: progress in the tab title ----
  useEffect(() => {
    const base = "Axya";
    if (plotting) document.title = `${status.progress}% · ${base}`;
    else if (paused) document.title = `Paused · ${base}`;
    else if (status.state === "error") document.title = `Error · ${base}`;
    else document.title = base;
  }, [plotting, paused, status.state, status.progress]);

  // ---- effects: state-transition notifications ----
  useEffect(() => {
    const prev = prevStateRef.current;
    const cur = status.state;
    if (prev === cur) return;
    prevStateRef.current = cur;

    if (!("Notification" in window) || Notification.permission !== "granted")
      return;

    if (prev === "plotting" && cur === "idle" && status.progress === 100) {
      new Notification("Plot complete", { body: status.currentFile || "" });
    } else if (cur === "paused") {
      new Notification("Plot paused", { body: status.currentFile || "" });
    } else if (cur === "error") {
      new Notification("Plot stopped by an error", {
        body: status.error || "",
      });
    }
  }, [status.state, status.currentFile, status.error, status.progress]);

  // ---- handlers ----
  const handleUpload = useCallback(
    (file) =>
      run(async () => {
        if (!file.name.toLowerCase().endsWith(".svg")) {
          throw new Error(`${file.name} isn’t an SVG file`);
        }
        const { name } = await api.upload(file);
        await refreshFiles();
        dispatch({ type: "SELECT_FILE", file: name });
        dispatch({ type: "TOGGLE_FILE_LIBRARY", show: false });
      }),
    [run, refreshFiles]
  );

  const handleDeleteFile = useCallback(
    (name) =>
      run(async () => {
        await api.deleteFile(name);
        if (name === state.selectedFile)
          dispatch({ type: "SELECT_FILE", file: null });
        await refreshFiles();
      }),
    [run, refreshFiles, state.selectedFile]
  );

  const handleSelectFile = useCallback((name) => {
    dispatch({ type: "SELECT_FILE", file: name });
    dispatch({ type: "TOGGLE_FILE_LIBRARY", show: false });
  }, []);

  // Ask for notification permission when a plot starts (a moment the
  // browser accepts, and the moment it becomes useful), not on page load.
  const askToNotify = () => {
    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission();
    }
  };

  const handlePlot = useCallback(() => {
    askToNotify();
    return run(() => api.plot(state.selectedFile, state.selectedLayer));
  }, [run, state.selectedFile, state.selectedLayer]);

  const handleResumeFile = useCallback(() => {
    askToNotify();
    return run(() => api.resume(state.selectedFile));
  }, [run, state.selectedFile]);

  const handleSaveConfig = useCallback(
    (draft) =>
      run(async () => {
        await api.saveConfig(draft);
        await refreshConfig();
        dispatch({ type: "TOGGLE_CONFIG", show: false });
      }),
    [run, refreshConfig]
  );

  const handleJog = useCallback((dx, dy) => run(() => api.jog(dx, dy)), [run]);
  const handlePen = useCallback((dir) => run(() => api.pen(dir)), [run]);

  // ---- drag & drop ----
  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };
  const handleDragLeave = (e) => {
    e.preventDefault();
    setIsDragging(false);
  };
  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleUpload(file);
  };

  // ---- derived ----
  const sameLayer = (a, b) => (a ?? null) === (b ?? null);
  // The running or paused plot is the one on screen.
  const activePlot =
    (plotting || paused) &&
    status.currentFile === state.selectedFile &&
    sameLayer(status.currentLayer, state.selectedLayer);
  // The file holds a resume point from an earlier session.
  const storedPause =
    !plotting &&
    !paused &&
    plan?.ok &&
    plan.pausedAtMm != null &&
    sameLayer(plan.pausedLayer, state.selectedLayer);
  const doneMm = activePlot ? status.downMm : storedPause ? plan.pausedAtMm : 0;
  const resumePercent =
    storedPause && plan.downMm > 0
      ? Math.min(99, Math.floor((100 * plan.pausedAtMm) / plan.downMm))
      : null;

  // Time left: the plan's estimate scaled by what is still to draw, or, with
  // no plan for the running file, extrapolated from the time so far.
  let remaining = null;
  if (plotting && status.phase !== "planning") {
    if (activePlot && plan?.ok && plan.downMm > 0) {
      remaining = plan.seconds * Math.max(0, 1 - status.downMm / plan.downMm);
    } else if (status.progress > 0) {
      remaining = (elapsed * (100 - status.progress)) / status.progress;
    }
  }

  const notes = paperNotes(plan, state.paperWidthMm, state.paperHeightMm);

  return (
    <main className="app">
      {state.error && (
        <div className="app__error" role="alert">
          <span>{state.error}</span>
          <button
            onClick={() => dispatch({ type: "CLEAR_ERROR" })}
            className="app__error-close"
            aria-label="Dismiss"
          >
            ×
          </button>
        </div>
      )}

      <div className="app__content">
        <aside className="app__sidebar">
          <div className="app__panels">
            <StatusPanel
              status={status}
              serverConnected={state.serverConnected}
              config={config}
              modelName={model.name}
              onCheckConnection={() => run(api.connect)}
              onConfigure={() =>
                dispatch({ type: "TOGGLE_CONFIG", show: true })
              }
            />

            <section className="panel">
              <h2 className="panel__title">File</h2>
              <button
                className="file-select"
                onClick={() =>
                  dispatch({ type: "TOGGLE_FILE_LIBRARY", show: true })
                }
              >
                <span className="file-select__name">
                  {state.selectedFile || "Choose a file…"}
                </span>
                <span className="file-select__arrow" aria-hidden="true">
                  ›
                </span>
              </button>
              {state.selectedFile && (
                <PlanSummary
                  plan={plan}
                  loading={state.planLoading}
                  error={state.planError}
                  notes={notes}
                />
              )}
            </section>

            {state.layers.some((l) => l.number != null) && (
              <section className="panel">
                <h2 className="panel__title">Layers</h2>
                <div className="layer-chips">
                  <button
                    className={`layer-chips__chip ${state.selectedLayer == null ? "layer-chips__chip--active" : ""}`}
                    onClick={() =>
                      dispatch({ type: "SELECT_LAYER", layer: null })
                    }
                    disabled={plotting}
                  >
                    All
                  </button>
                  {state.layers
                    .filter((l) => l.number != null)
                    .map((l, i) => (
                      <button
                        key={`${i}:${l.label}`}
                        className={`layer-chips__chip ${state.selectedLayer === l.number ? "layer-chips__chip--active" : ""}`}
                        onClick={() =>
                          dispatch({ type: "SELECT_LAYER", layer: l.number })
                        }
                        disabled={plotting}
                        title={l.label}
                      >
                        {l.label}
                      </button>
                    ))}
                </div>
              </section>
            )}

            <section className="panel">
              <h2 className="panel__title">Paper guide</h2>
              <div className="form-row">
                <label className="form-group">
                  <span className="form-group__label">Size</span>
                  <select
                    className="select"
                    value={state.paperSize}
                    onChange={(e) =>
                      dispatch({ type: "SET_PAPER_SIZE", size: e.target.value })
                    }
                  >
                    {Object.keys(PAPER_SIZES).map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                    <option value="Custom">Custom</option>
                  </select>
                </label>
                <label className="form-group">
                  <span className="form-group__label">Margin (in)</span>
                  <input
                    type="number"
                    className="input"
                    value={parseFloat((state.marginMm / 25.4).toFixed(3))}
                    min={0}
                    step={0.25}
                    onChange={(e) =>
                      dispatch({
                        type: "SET_MARGIN",
                        value: Math.max(0, Number(e.target.value)) * 25.4,
                      })
                    }
                  />
                </label>
              </div>
              <div className="form-row">
                <label className="form-group">
                  <span className="form-group__label">Width (in)</span>
                  <input
                    type="number"
                    className="input"
                    value={parseFloat((state.paperWidthMm / 25.4).toFixed(3))}
                    min={0.1}
                    step={0.5}
                    onChange={(e) =>
                      dispatch({
                        type: "SET_PAPER_WIDTH",
                        value: Math.max(0, Number(e.target.value)) * 25.4,
                      })
                    }
                  />
                </label>
                <label className="form-group">
                  <span className="form-group__label">Height (in)</span>
                  <input
                    type="number"
                    className="input"
                    value={parseFloat((state.paperHeightMm / 25.4).toFixed(3))}
                    min={0.1}
                    step={0.5}
                    onChange={(e) =>
                      dispatch({
                        type: "SET_PAPER_HEIGHT",
                        value: Math.max(0, Number(e.target.value)) * 25.4,
                      })
                    }
                  />
                </label>
              </div>
              <p className="panel__note">
                A guide for placing the sheet. The plot is drawn at the file’s
                own size and is not scaled to fit.
              </p>
            </section>

            <ManualPanel
              config={config}
              disabled={machineBusy}
              showLog={state.showLog}
              onSavePenPos={handlePenPosSave}
              onPen={handlePen}
              onOpenJog={() => dispatch({ type: "TOGGLE_JOG", show: true })}
              onToggleLog={() => {
                dispatch({ type: "TOGGLE_LOG", show: !state.showLog });
                if (!state.showLog) refreshLogs();
              }}
            />
          </div>

          <PlotControls
            status={status}
            serverConnected={state.serverConnected}
            selectedFile={state.selectedFile}
            selectedLayer={state.selectedLayer}
            plan={plan}
            planLoading={state.planLoading}
            elapsed={elapsed}
            remaining={remaining}
            resumePercent={resumePercent}
            onPlot={handlePlot}
            onResumeFile={handleResumeFile}
            onPause={() => run(api.pause)}
            onResume={() => run(() => api.resume())}
            onStop={() => run(api.stop)}
            onHome={() => run(api.home)}
            onDismiss={() => run(api.dismiss)}
          />
        </aside>

        <div
          className="app__main"
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <Preview
            plan={plan?.ok ? plan : null}
            loading={state.planLoading && !plan}
            hasFile={Boolean(state.selectedFile)}
            travelWidthMm={model.width}
            travelHeightMm={model.height}
            paperWidthMm={state.paperWidthMm}
            paperHeightMm={state.paperHeightMm}
            marginMm={state.marginMm}
            doneMm={doneMm}
            active={activePlot || storedPause}
            showPen={activePlot}
            isDragging={isDragging}
            onUploadClick={() =>
              dispatch({ type: "TOGGLE_FILE_LIBRARY", show: true })
            }
          />
          {state.showLog && (
            <LogPanel
              logs={state.logs}
              onClose={() => dispatch({ type: "TOGGLE_LOG", show: false })}
            />
          )}
        </div>
      </div>

      {state.showFileLibrary && (
        <FileLibrary
          files={state.files}
          selectedFile={state.selectedFile}
          busyFile={plotting || paused ? status.currentFile : null}
          onSelect={handleSelectFile}
          onUpload={handleUpload}
          onDelete={handleDeleteFile}
          onClose={() => dispatch({ type: "TOGGLE_FILE_LIBRARY", show: false })}
        />
      )}
      {state.showConfig && config && (
        <ConfigModal
          config={config}
          plotting={plotting}
          onSave={handleSaveConfig}
          onClose={() => dispatch({ type: "TOGGLE_CONFIG", show: false })}
        />
      )}
      {state.showJog && (
        <JogPad
          busy={machineBusy}
          onJog={handleJog}
          onPen={handlePen}
          onHome={() => run(api.home)}
          onClose={() => dispatch({ type: "TOGGLE_JOG", show: false })}
        />
      )}
    </main>
  );
}

export default App;
