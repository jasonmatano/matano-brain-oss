// The workspace's time zone. "Today", a day's notes, the Work log, the recap and every time shown on the board follow
// it. An owner sets it in the workspace's settings; a workspace that never set one runs on UTC.

export const DEFAULT_ZONE = "UTC";

/** Whether this is a time zone name the runtime knows, such as America/New_York. An offset like +05:00 is not. */
export function isZone(z) {
  if (typeof z !== "string" || !/^[A-Za-z][A-Za-z0-9_+\-/]{1,63}$/.test(z)) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: z }); return true; } catch { return false; }
}

/** The workspace's zone, or UTC when none is set or the stored one is not a zone. */
export async function zoneOf(db) {
  const r = await db.first("SELECT value_json FROM settings WHERE tenant_id = ?1 AND key = 'timezone'");
  let z = null;
  try { z = r && JSON.parse(r.value_json); } catch { /* not a zone, so the default */ }
  return isZone(z) ? z : DEFAULT_ZONE;
}

// Making a formatter is the slow part, so one is kept per zone.
const formats = new Map();
function format(zone) {
  let f = formats.get(zone);
  if (!f) formats.set(zone, (f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })));
  return f;
}
function clock(ms, zone) {
  const o = {};
  for (const p of format(zone).formatToParts(new Date(ms))) o[p.type] = p.value;
  return o;
}

/** The day (YYYY-MM-DD) it is in a zone at a moment. */
export function dayIn(zone, ms = Date.now()) {
  const p = clock(ms, zone);
  return `${p.year}-${p.month}-${p.day}`;
}

// How far a zone's clocks are ahead of UTC at a moment, in milliseconds.
function offset(ms, zone) {
  const p = clock(ms, zone), whole = Math.floor(ms / 1000) * 1000;
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - whole;
}

/**
 * The moment a day begins in a zone. Usually midnight; where clocks go forward at midnight it is 1 AM, and where they
 * go back over midnight it is the first of the two. The offsets a day either side cover a change on the day itself.
 */
export function startOfDay(zone, day) {
  const [y, m, d] = day.split("-").map(Number);
  const want = Date.UTC(y, m - 1, d);
  const tries = [want - offset(want - 86400000, zone), want - offset(want + 86400000, zone)].sort((a, b) => a - b);
  return tries.find((t) => dayIn(zone, t) === day && dayIn(zone, t - 1000) !== day) ?? tries[1];
}

/** The moment a zone's clocks read a day at hh:mm. A time the clocks skip moves forward with them. */
export function timeIn(zone, day, hh = 0, mm = 0) {
  const [y, m, d] = day.split("-").map(Number);
  const want = Date.UTC(y, m - 1, d, hh, mm);
  return want - offset(want - offset(want, zone), zone);
}
