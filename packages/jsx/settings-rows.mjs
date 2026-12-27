// Look for a bounded quantity drawn as glass actions in a labeled settings row.
// Standalone zoom controls, transport controls and unlabeled toolbars are distinct.
export function settingsIssue(surface) {
  const button = (n, icon) => n?.t === 'button' && n.i === icon && n.s === 'glass';
  const number = n => n?.t === 'text' && /^\d+$/.test(n.v ?? '') ||
    n?.t === 'stack' && n.c?.length === 1 && number(n.c[0]);
  function visit(node) {
    const children = node?.c;
    if (!Array.isArray(children)) return;
    if (node.t === 'row' && children[0]?.t === 'text') {
      const last = children.at(-1);
      const group = last.t === 'row' ? last.c : children.slice(1);
      if (group?.length === 3 && button(group[0], 'minus') && number(group[1]) && button(group[2], 'plus')) {
        return 'Use <Stepper> from match-jsx/components for the quantity in "' +
          (children[0].v ?? children[0].k ?? 'settings') + '". Two glass actions split a single control.';
      }
    }
    for (const child of children) {
      const issue = visit(child);
      if (issue) return issue;
    }
  }
  for (const node of [...(surface?.body ?? []), ...(surface?.foot ?? [])]) {
    const issue = visit(node);
    if (issue) return issue;
  }
}
