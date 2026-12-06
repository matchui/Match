//! Compiles the vendored quickjs-ng core (see quickjs/UPSTREAM.md) plus the
//! small shim that keeps JSValue inside C. No quickjs-libc: the engine here
//! only evaluates OTA Match JSX bundles, there is no std/os module surface.

fn main() {
    let mut b = cc::Build::new();
    b.include("quickjs")
        .include(".")
        .files([
            "quickjs/quickjs.c",
            "quickjs/dtoa.c",
            "quickjs/libregexp.c",
            "quickjs/libunicode.c",
            "qjs_shim.c",
        ])
        .define("_GNU_SOURCE", None)
        .warnings(false)
        .opt_level(2);
    if b.get_compiler().is_like_msvc() {
        b.define("WIN32_LEAN_AND_MEAN", None);
    }
    b.compile("matchjs-qjs");
    println!("cargo:rerun-if-changed=qjs_shim.c");
    println!("cargo:rerun-if-changed=quickjs/quickjs.c");
}
