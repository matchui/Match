import { fixedGlassScheme } from '../jsx/runtime/glass-theme.mjs';
export function glassIssue(screen) {
  const expected = fixedGlassScheme(screen);
  if (!expected || screen.scheme === expected) return;
  return `[glass-theme] Fixed ${screen.bg} background needs <Screen scheme="${expected}">. Found ${screen.scheme ?? 'no explicit scheme'}.`;
}
