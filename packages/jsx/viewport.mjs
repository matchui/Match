// Fullscreen viewers have one primary surface. Look for tools in its layout
// path, ignoring overlay siblings and ordinary forms with inline illustrations.
export function viewportIssue(screen, env = { w: 390, h: 844 }) {
  const cover = screen?.sheet;
  if (!cover?.cv && !cover?.cover) return;
  if (env?.fold) return; // a separate display region can hold the controls
  const media = [];
  const walk = (nodes, path) => {
    for (const n of nodes ?? []) {
      if (n.ht === false) continue;
      if (['slot', 'image', 'canvas', 'video', 'map', 'camera'].includes(n.t)) {
        const [w, h] = n.box ?? [n.w, n.h];
        if (n.gs?.p || path.some(p => p.gs?.p) || (w >= env.w / 2 && h >= env.h / 2)) media.push([...path, n]);
      }
      if (Array.isArray(n.c)) walk(n.c, [...path, n]);
    }
  };
  const root = { c: cover.body ?? [] };
  walk(root.c, [root]);
  if (media.length !== 1) return;
  const action = n => !!(n.a || n.action || n.c?.some?.(action));
  const tools = (cover.foot ?? []).some(action) || media[0].some((p, i, path) =>
    i + 1 < path.length && p.dir !== 'z' && p.c?.some(n => n !== path[i + 1] && action(n)));
  if (tools) return `Fullscreen viewer "${cover.id ?? '?'}" reserves content space for controls. Float them over the viewer in a dir="z" stack.`;
}
