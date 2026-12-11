// App-version ranges for OTA targeting (`requires.app` in a Match bundle).
//
// This file is the source of the rules. The same logic lives in
// `packages/server/index.js` (CommonJS) and in the Swift and Kotlin bundle
// stores; all of them are tested against `test/version-range.vectors.json`.
//
// Version: dot-separated segments. A segment is a number when it is 1 to 9
//   ASCII digits; anything else (empty, letters, a sign, 10+ digits) counts as
//   0. Only the first 4 segments are compared, missing ones are 0, so
//   `1.25` == `1.25.0` == `1.25.0.0`. Surrounding whitespace is ignored.
// Range: comparators separated by whitespace; all of them must hold.
//   Comparator: an optional operator (`>=`, `>`, `<=`, `<`, `=`; none means
//   `=`) directly followed by a version. Inside a range the version is strict:
//   1 to 4 segments, each 1 to 9 digits.
//   An empty (or all-whitespace) range and `*` match every version.
//   Anything else is malformed, and a malformed range matches NOTHING.

const SEGMENT = /^[0-9]{1,9}$/;
const OPERATORS = ['>=', '<=', '>', '<', '='];

/** `"1.25"` -> `[1, 25, 0, 0]`. Total: never throws, never yields NaN. */
export function parseVersion(version) {
  const parts = String(version ?? '').trim().split('.');
  const out = [0, 0, 0, 0];
  for (let i = 0; i < 4 && i < parts.length; i++) {
    if (SEGMENT.test(parts[i])) out[i] = Number(parts[i]);
  }
  return out;
}

/** -1, 0 or 1. Accepts version strings or parsed versions. */
export function compareVersions(a, b) {
  const left = Array.isArray(a) ? a : parseVersion(a);
  const right = Array.isArray(b) ? b : parseVersion(b);
  for (let i = 0; i < 4; i++) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

/** A version as a range may spell it: 1 to 4 segments of 1 to 9 digits. */
function strictVersion(text) {
  const parts = text.split('.');
  if (parts.length < 1 || parts.length > 4) return null;
  if (!parts.every((p) => SEGMENT.test(p))) return null;
  return parseVersion(text);
}

/**
 * The comparators of a range (`[]` matches everything), or `null` when the
 * range is malformed.
 */
export function parseRange(range) {
  if (typeof range !== 'string') return null;
  const text = range.trim();
  if (text === '' || text === '*') return [];
  const out = [];
  for (const token of text.split(/\s+/)) {
    const op = OPERATORS.find((o) => token.startsWith(o)) ?? '';
    const version = strictVersion(token.slice(op.length));
    if (!version) return null;
    out.push({ op: op || '=', version });
  }
  return out;
}

export function validRange(range) {
  return parseRange(range) !== null;
}

/** True when `version` meets every comparator of `range`; false for a malformed range. */
export function satisfies(version, range) {
  const comparators = parseRange(range);
  if (!comparators) return false;
  const v = parseVersion(version);
  return comparators.every(({ op, version: want }) => {
    const c = compareVersions(v, want);
    switch (op) {
      case '>=': return c >= 0;
      case '>': return c > 0;
      case '<=': return c <= 0;
      case '<': return c < 0;
      default: return c === 0;
    }
  });
}
