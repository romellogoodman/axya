/**
 * Sidebar "Plotter" panel: what the machine is doing, whether it is
 * connected, and the settings a plot will run with.
 */

function stateLabel(status, serverConnected) {
  if (serverConnected === null) return "Connecting…";
  if (!serverConnected) return "Server offline";
  switch (status.state) {
    case "plotting":
      return status.phase === "planning" ? "Preparing plot" : "Plotting";
    case "paused":
      return "Paused";
    case "error":
      return "Stopped by an error";
    default:
      return status.busy ? "Working" : "Ready";
  }
}

function connectionText(status) {
  if (status.connected === false) {
    return "No plotter found. Check the USB cable and power.";
  }
  if (status.connected && status.machine) {
    const name = status.machine.nickname ? `${status.machine.nickname}, ` : "";
    return `Connected: ${name}firmware ${status.machine.firmware}`;
  }
  if (status.connected) return "Connected";
  return "Connection not checked yet";
}

export function StatusPanel({
  status,
  serverConnected,
  config,
  modelName,
  onCheckConnection,
  onConfigure,
}) {
  const kind = serverConnected ? status.state : "offline";
  const showPercent =
    serverConnected &&
    (status.state === "plotting" || status.state === "paused");
  const connection =
    status.connected === false ? "off" : status.connected ? "on" : "unknown";
  const idle = status.state !== "plotting" && !status.busy;

  return (
    <section className="panel">
      <h2 className="panel__title">Plotter</h2>
      <div className={`status-badge status-badge--${kind}`} role="status">
        <span className="status-badge__dot" />
        <span className="status-badge__label">
          {stateLabel(status, serverConnected)}
        </span>
        {showPercent && (
          <span className="status-badge__progress">{status.progress}%</span>
        )}
      </div>

      {serverConnected === false && (
        <p className="panel__note">
          The axya server isn’t responding. Start it with <code>npm start</code>
          ; this page reconnects on its own.
        </p>
      )}

      {serverConnected && status.driver === "sim" && (
        <p className="panel__note panel__note--warning">
          Simulated plotter: nothing is connected and nothing will move.
        </p>
      )}

      {serverConnected && (
        <div className={`connection connection--${connection}`}>
          <span className="connection__text">{connectionText(status)}</span>
          <button
            className="link-button"
            onClick={onCheckConnection}
            disabled={!idle}
            title="Finds the plotter and checks its power. Nothing moves."
          >
            {status.busy ? "Working…" : "Check"}
          </button>
        </div>
      )}

      {config && (
        <dl className="facts">
          <div className="facts__row">
            <dt>Model</dt>
            <dd>{modelName}</dd>
          </div>
          <div className="facts__row">
            <dt>Pen up / down</dt>
            <dd>
              {config.pen_pos_up}% / {config.pen_pos_down}%
            </dd>
          </div>
          <div className="facts__row">
            <dt>Speed</dt>
            <dd>{config.speed_pendown}%</dd>
          </div>
        </dl>
      )}
      <button className="button button--secondary" onClick={onConfigure}>
        Configure
      </button>
    </section>
  );
}
