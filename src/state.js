/**
 * App state: initial shape, reducer, localStorage persistence.
 */

import { PAPER_SIZES } from "./lib/models.js";

export const PERSISTED_KEYS = [
  "selectedFile",
  "selectedLayer",
  "paperSize",
  "paperWidthMm",
  "paperHeightMm",
  "marginMm",
];
export const STORAGE_KEY = "axya:settings";

function loadPersisted() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
  } catch {
    return {};
  }
}

export const initialState = {
  // Server connection: null until the first attempt settles
  serverConnected: null,

  // Plotter status (mirrors backend PlotterManager.status())
  status: {
    state: "idle", // idle | plotting | paused | error
    currentFile: null,
    currentLayer: null,
    progress: 0, // whole percent of pen-down distance
    downMm: 0, // pen-down distance drawn so far
    phase: null, // while plotting: "planning" | "plotting"
    busy: false, // a manual command (pen, jog, home, connect) is running
    startedAt: null,
    error: null,
    canHome: false,
    driver: null, // "native", "cli" or "sim"
    machine: null, // { firmware, nickname } (native driver)
    logVersion: 0,
    connected: null, // null=unknown, true=connected, false=no device
  },

  // File library
  files: [],
  selectedFile: null,
  selectedLayer: null,

  // Selected-file derived data (fetched on selection)
  layers: [],
  // The server's plan for the selected file and layer (GET /api/plan): what
  // a plot would draw, how long it takes, warnings, and any resume point.
  plan: null,
  planLoading: false,
  planError: null,

  // Config (nextdraw.conf.py contents)
  config: null,

  // Log buffer (from /api/logs)
  logs: [],

  // Paper size
  paperSize: "Letter",
  paperWidthMm: PAPER_SIZES.Letter.width,
  paperHeightMm: PAPER_SIZES.Letter.height,
  marginMm: 12.7, // 0.5 in

  // UI
  error: null,
  showFileLibrary: false,
  showConfig: false,
  showJog: false,
  showLog: false,

  ...loadPersisted(),
};

export function reducer(state, action) {
  switch (action.type) {
    case "SERVER_CONNECTED":
      return { ...state, serverConnected: action.connected };

    case "STATUS":
      return { ...state, status: action.status };

    case "SET_FILES":
      return { ...state, files: action.files };

    case "SELECT_FILE":
      return {
        ...state,
        selectedFile: action.file,
        selectedLayer: null,
        layers: [],
        plan: null,
        planError: null,
        planLoading: action.file != null,
      };

    case "PLAN_LOADING":
      return { ...state, planLoading: true, planError: null };
    case "SET_PLAN":
      return {
        ...state,
        plan: action.plan,
        planLoading: false,
        planError: null,
      };
    case "PLAN_ERROR":
      return {
        ...state,
        plan: null,
        planLoading: false,
        planError: action.error,
      };

    case "SET_LAYERS":
      return { ...state, layers: action.layers };

    case "SELECT_LAYER":
      return {
        ...state,
        selectedLayer: action.layer,
        plan: null,
        planError: null,
        planLoading: true,
      };

    case "SET_CONFIG":
      return { ...state, config: action.config };

    case "SET_LOGS":
      return { ...state, logs: action.logs };

    case "SET_ERROR":
      return { ...state, error: action.error };
    case "CLEAR_ERROR":
      return { ...state, error: null };

    case "SET_PAPER_SIZE": {
      const size = PAPER_SIZES[action.size];
      return {
        ...state,
        paperSize: action.size,
        ...(size
          ? { paperWidthMm: size.width, paperHeightMm: size.height }
          : {}),
      };
    }
    case "SET_PAPER_WIDTH":
      return { ...state, paperWidthMm: action.value, paperSize: "Custom" };
    case "SET_PAPER_HEIGHT":
      return { ...state, paperHeightMm: action.value, paperSize: "Custom" };
    case "SET_MARGIN":
      return { ...state, marginMm: action.value };

    case "TOGGLE_FILE_LIBRARY":
      return {
        ...state,
        showFileLibrary: action.show ?? !state.showFileLibrary,
      };
    case "TOGGLE_CONFIG":
      return { ...state, showConfig: action.show ?? !state.showConfig };
    case "TOGGLE_JOG":
      return { ...state, showJog: action.show ?? !state.showJog };
    case "TOGGLE_LOG":
      return { ...state, showLog: action.show ?? !state.showLog };

    default:
      return state;
  }
}
