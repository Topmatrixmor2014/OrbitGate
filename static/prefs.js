/* Display preference store for the OrbitGate dashboard.
 *
 * Persisted under `orbitgate.prefs.` in localStorage, disjoint from the API key
 * keys in `session.js`. DOM-free and defensive when storage is blocked.
 */

export const PREFS_NAMESPACE = "orbitgate.prefs.";
export const COLUMNS = ["status", "amount", "asset", "webhook", "memo", "created", "id"];
export const ALWAYS_VISIBLE = ["status", "id"];

const PAGE_SIZES = [10, 25, 50, 100];
const REFRESH_INTERVALS = [10, 30, 60, 300];
const THEMES = ["system", "light", "dark"];

function defaultColumns() {
  const cols = {};
  COLUMNS.forEach((key) => {
    cols[key] = true;
  });
  return cols;
}

function defaults() {
  return {
    pageSize: 25,
    autoRefresh: false,
    refreshIntervalSec: 30,
    theme: "system",
    timezone: "local",
    idleMinutes: 30,
    columns: defaultColumns(),
  };
}

function normalize(raw) {
  const d = defaults();
  const src = raw && typeof raw === "object" ? raw : {};
  const pageSize = Number(src.pageSize);
  const refreshIntervalSec = Number(src.refreshIntervalSec);
  const idleMinutes = Number(src.idleMinutes);
  const columns = {};
  const srcCols = src.columns && typeof src.columns === "object" ? src.columns : {};
  COLUMNS.forEach((key) => {
    if (ALWAYS_VISIBLE.indexOf(key) >= 0) {
      columns[key] = true;
    } else {
      columns[key] = srcCols[key] === undefined ? true : !!srcCols[key];
    }
  });
  return {
    pageSize: PAGE_SIZES.indexOf(pageSize) >= 0 ? pageSize : d.pageSize,
    autoRefresh: !!src.autoRefresh,
    refreshIntervalSec: REFRESH_INTERVALS.indexOf(refreshIntervalSec) >= 0
      ? refreshIntervalSec
      : d.refreshIntervalSec,
    theme: THEMES.indexOf(src.theme) >= 0 ? src.theme : d.theme,
    timezone: src.timezone === "utc" ? "utc" : "local",
    idleMinutes: Number.isFinite(idleMinutes) && idleMinutes > 0 ? idleMinutes : d.idleMinutes,
    columns,
  };
}

function safeGet(area, key) {
  try {
    return area && typeof area.getItem === "function" ? area.getItem(PREFS_NAMESPACE + key) : null;
  } catch (e) {
    return null;
  }
}

function safeSet(area, key, value) {
  try {
    if (area && typeof area.setItem === "function") area.setItem(PREFS_NAMESPACE + key, value);
  } catch (e) {
    /* ignore blocked storage */
  }
}

function safeRemove(area, key) {
  try {
    if (area && typeof area.removeItem === "function") area.removeItem(PREFS_NAMESPACE + key);
  } catch (e) {
    /* ignore blocked storage */
  }
}

export function createPrefsStore(opts = {}) {
  const local = opts.local || null;

  function load() {
    if (!local) return defaults();
    let columns = null;
    const rawCols = safeGet(local, "columns");
    if (rawCols) {
      try {
        columns = JSON.parse(rawCols);
      } catch (e) {
        columns = null;
      }
    }
    return normalize({
      pageSize: safeGet(local, "pageSize"),
      autoRefresh: safeGet(local, "autoRefresh") === "1",
      refreshIntervalSec: safeGet(local, "refreshIntervalSec"),
      theme: safeGet(local, "theme"),
      timezone: safeGet(local, "timezone"),
      idleMinutes: safeGet(local, "idleMinutes"),
      columns,
    });
  }

  let current = load();

  function persist(next) {
    if (!local) return;
    safeSet(local, "pageSize", String(next.pageSize));
    safeSet(local, "autoRefresh", next.autoRefresh ? "1" : "0");
    safeSet(local, "refreshIntervalSec", String(next.refreshIntervalSec));
    safeSet(local, "theme", next.theme);
    safeSet(local, "timezone", next.timezone);
    safeSet(local, "idleMinutes", String(next.idleMinutes));
    safeSet(local, "columns", JSON.stringify(next.columns));
  }

  return {
    get() {
      return current;
    },
    update(patch) {
      current = normalize(Object.assign({}, current, patch || {}));
      persist(current);
      return current;
    },
    reset() {
      ["pageSize", "autoRefresh", "refreshIntervalSec", "theme", "timezone", "idleMinutes", "columns"]
        .forEach((k) => safeRemove(local, k));
      current = defaults();
      return current;
    },
  };
}
