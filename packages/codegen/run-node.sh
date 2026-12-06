#!/bin/sh
# Run Node from a build step (the Bazel genrule in OnlyTrails/BUILD.bazel).
# Bazel actions get a minimal PATH, so look where run-i18n.sh looks: PATH,
# the newest nvm install, Homebrew; ONLYTRAILS_NODE overrides.
set -eu
node="${ONLYTRAILS_NODE:-}"
if [ -z "$node" ]; then node="$(command -v node 2>/dev/null || true)"; fi
home="${HOME:-$(eval echo "~$(id -un)")}"
if [ -z "$node" ] && [ -d "$home/.nvm/versions/node" ]; then
  node="$(ls -d "$home"/.nvm/versions/node/v*/bin/node 2>/dev/null | sort -V | tail -1)"
fi
for candidate in /opt/homebrew/bin/node /usr/local/bin/node; do
  if [ -z "$node" ] && [ -x "$candidate" ]; then node="$candidate"; fi
done
[ -n "$node" ] || { echo "run-node: Node 20+ not found (PATH, ~/.nvm, Homebrew). Set ONLYTRAILS_NODE." >&2; exit 1; }
exec "$node" "$@"
