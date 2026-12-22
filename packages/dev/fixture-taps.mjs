// The native harness accepts pairs of strings. Keep all fixture readers compatible.
export function tapPair(tap) {
  if (typeof tap === 'string') return [tap, ''];
  const [action, arg] = Array.isArray(tap) ? tap : [tap?.action ?? tap?.a, tap?.arg ?? tap?.x];
  return [String(action ?? ''), String(arg ?? '')];
}
