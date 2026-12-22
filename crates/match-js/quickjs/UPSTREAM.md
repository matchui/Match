# Vendored quickjs-ng

- Upstream: https://github.com/quickjs-ng/quickjs
- Version: v0.18.0 (published 2026-11-01), tarball https://api.github.com/repos/quickjs-ng/quickjs/tarball/v0.18.0
- License: MIT (see LICENSE in this directory)
- Only the core engine sources are vendored (quickjs.c, dtoa.c, libregexp.c,
  libunicode.c and their headers). quickjs-libc, qjs/qjsc and the test files
  are not: the engine here only evaluates OTA Match JSX bundles.
- Built by `crates/match-js/build.rs` for the dev tools and for apps with a Rust core, and by
  `packages/android/src/quickjs-ng/cpp/CMakeLists.txt` for Android apps.
