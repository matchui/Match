// Thin C shim over vendored quickjs-ng for Match JSX OTA bundles.
// Keeps every JSValue inside C, so the Rust FFI boundary is plain pointers,
// sizes and malloc'ed strings — no JSValue layout or inline-function ABI.
//
// Guards for what is, ultimately, code that arrived over the air:
//   - 32 MB memory limit, 256 KB stack limit per runtime
//   - an interrupt handler with a 250 ms wall-clock deadline per call,
//     so a `while(true){}` in a hostile or broken bundle cannot hang SOS.
//
// Performance:
//   - Session methods (`update`, `tap`, `screenJson`, `commandsJson`,
//     `setConfig`, `clearCommands`, `event`, `restore`, `stateJson`) are
//     resolved once at boot and cached on `Qjs`, eliminating per-call atom
//     hashing and property lookups.
//   - All string inputs take explicit `(ptr, len)` pairs (no `strlen` or
//     NUL-terminated `CString` copies on the Rust side), and string outputs
//     return their byte length alongside the buffer.

#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "quickjs/quickjs.h"

#define QJS_MEMORY_LIMIT (32u * 1024u * 1024u)
#define QJS_STACK_LIMIT (256u * 1024u)
#define QJS_DEADLINE_NS (250ull * 1000ull * 1000ull)

enum {
    QJS_M_UPDATE = 0,
    QJS_M_TAP = 1,
    QJS_M_SCREEN_JSON = 2,
    QJS_M_COMMANDS_JSON = 3,
    QJS_M_SET_CONFIG = 4,
    QJS_M_CLEAR_COMMANDS = 5,
    QJS_M_EVENT = 6,
    QJS_M_RESTORE = 7,
    QJS_M_STATE_JSON = 8,
    QJS_M_COUNT = 9
};

static const char *const METHOD_NAMES[QJS_M_COUNT] = {
    "update",
    "tap",
    "screenJson",
    "commandsJson",
    "setConfig",
    "clearCommands",
    "event",
    "restore",
    "stateJson",
};

typedef struct Qjs {
    JSRuntime *rt;
    JSContext *ctx;
    JSValue session; /* valid only while ctx lives */
    JSValue methods[QJS_M_COUNT]; /* JS_UNDEFINED when absent */
    uint64_t deadline_ns;
    uint32_t interrupt_ticks;
    int faulted;
} Qjs;

static uint64_t now_ns(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000ull * 1000ull * 1000ull + (uint64_t)ts.tv_nsec;
}

static int on_interrupt(JSContext *ctx, void *opaque) {
    (void)ctx;
    Qjs *q = (Qjs *)opaque;
    /* Decimate clock_gettime syscalls: QuickJS fires this every ~10k bytecode
       ops, so checking every 16th tick keeps the 250 ms deadline sharp while
       avoiding syscall overhead on short renders. */
    if ((++q->interrupt_ticks & 15u) != 0u) return 0;
    return now_ns() >= q->deadline_ns ? 1 : 0;
}

static void arm_deadline(Qjs *q) {
    q->interrupt_ticks = 0;
    q->deadline_ns = now_ns() + QJS_DEADLINE_NS;
}

static int call_cached(Qjs *q, int method_id, JSValueConst *argv, int argc, JSValue *out) {
    if (method_id < 0 || method_id >= QJS_M_COUNT) return 1;
    JSValue fn = q->methods[method_id];
    if (JS_IsUndefined(fn)) return 1;
    arm_deadline(q);
    *out = JS_Call(q->ctx, fn, q->session, argc, argv);
    /* Run the promise jobs the call queued (a request's `.then` after its `@reply`), as
       JavaScriptCore does when a call returns; a job that throws is dropped, not a fault. */
    for (int jobs = 0; jobs < 1000; jobs++) {
        JSContext *jctx;
        int r = JS_ExecutePendingJob(JS_GetRuntime(q->ctx), &jctx);
        if (r == 0) break;
        if (r < 0) {
            JSValue e = JS_GetException(jctx);
            JS_FreeValue(jctx, e);
        }
    }
    return 0;
}

/* result == -1 fault or missing, 0 ok; *boolean_out set when ok, *missing set to 1 when absent. */
int qjs_call_bool_id(
    Qjs *q,
    int method_id,
    const char *a1,
    size_t a1_len,
    const char *a2,
    size_t a2_len,
    int nargs,
    int *boolean_out,
    int *missing
) {
    *missing = 0;
    if (q->faulted) return -1;
    if (method_id < 0 || method_id >= QJS_M_COUNT || JS_IsUndefined(q->methods[method_id])) {
        *missing = 1;
        return -1;
    }
    JSValue args[2];
    if (nargs > 0) args[0] = JS_NewStringLen(q->ctx, a1 ? a1 : "", a1_len);
    if (nargs > 1) args[1] = JS_NewStringLen(q->ctx, a2 ? a2 : "", a2_len);
    JSValue r;
    if (call_cached(q, method_id, args, nargs, &r) != 0) {
        for (int i = 0; i < nargs; i++) JS_FreeValue(q->ctx, args[i]);
        *missing = 1;
        return -1;
    }
    for (int i = 0; i < nargs; i++) JS_FreeValue(q->ctx, args[i]);
    if (JS_IsException(r)) {
        JSValue e = JS_GetException(q->ctx);
        JS_FreeValue(q->ctx, e);
        q->faulted = 1;
        return -1;
    }
    int tag = JS_VALUE_GET_TAG(r);
    if (tag == JS_TAG_BOOL) {
        *boolean_out = JS_VALUE_GET_BOOL(r);
    } else if (tag == JS_TAG_INT) {
        *boolean_out = JS_VALUE_GET_INT(r) != 0;
    } else {
        JS_FreeValue(q->ctx, r);
        q->faulted = 1;
        return -1;
    }
    JS_FreeValue(q->ctx, r);
    return 0;
}

/* malloc'ed UTF-8 copy of the string result, or NULL. *len_out receives the
   byte length; *missing is set to 1 when the method does not exist (not a fault). */
char *qjs_call_string_id(
    Qjs *q,
    int method_id,
    const char *a1,
    size_t a1_len,
    int nargs,
    size_t *len_out,
    int *missing
) {
    *missing = 0;
    *len_out = 0;
    if (q->faulted) return NULL;
    if (method_id < 0 || method_id >= QJS_M_COUNT || JS_IsUndefined(q->methods[method_id])) {
        *missing = 1;
        return NULL;
    }
    JSValue args[1];
    if (nargs > 0) args[0] = JS_NewStringLen(q->ctx, a1 ? a1 : "", a1_len);
    JSValue r;
    if (call_cached(q, method_id, args, nargs, &r) != 0) {
        if (nargs > 0) JS_FreeValue(q->ctx, args[0]);
        *missing = 1;
        return NULL;
    }
    if (nargs > 0) JS_FreeValue(q->ctx, args[0]);
    if (JS_IsException(r)) {
        JSValue e = JS_GetException(q->ctx);
        JS_FreeValue(q->ctx, e);
        q->faulted = 1;
        return NULL;
    }
    if (!JS_IsString(r)) {
        JS_FreeValue(q->ctx, r);
        q->faulted = 1;
        return NULL;
    }
    size_t len = 0;
    const char *s = JS_ToCStringLen2(q->ctx, &len, r, 0);
    JS_FreeValue(q->ctx, r);
    if (!s) {
        q->faulted = 1;
        return NULL;
    }
    char *out = (char *)malloc(len + 1);
    if (out) {
        memcpy(out, s, len);
        out[len] = 0;
        *len_out = len;
    }
    JS_FreeCString(q->ctx, s);
    return out;
}

int qjs_has_method_id(Qjs *q, int method_id) {
    if (q->faulted || method_id < 0 || method_id >= QJS_M_COUNT) return 0;
    return !JS_IsUndefined(q->methods[method_id]);
}

void qjs_free_string(char *s) { free(s); }

int qjs_faulted(Qjs *q) { return q->faulted; }

Qjs *qjs_boot(const char *code, size_t code_len, const char *expected_id, size_t expected_id_len) {
    Qjs *q = (Qjs *)calloc(1, sizeof(Qjs));
    if (!q) return NULL;
    q->rt = JS_NewRuntime();
    if (!q->rt) { free(q); return NULL; }
    JS_SetMemoryLimit(q->rt, QJS_MEMORY_LIMIT);
    JS_SetMaxStackSize(q->rt, QJS_STACK_LIMIT);
    JS_SetInterruptHandler(q->rt, on_interrupt, q);
    q->ctx = JS_NewContext(q->rt);
    if (!q->ctx) goto fail_rt;
    for (int i = 0; i < QJS_M_COUNT; i++) q->methods[i] = JS_UNDEFINED;

    arm_deadline(q);
    JSValue ev = JS_Eval(q->ctx, code, code_len, "match-bundle", JS_EVAL_TYPE_GLOBAL);
    if (JS_IsException(ev)) {
        JSValue e = JS_GetException(q->ctx);
        JS_FreeValue(q->ctx, e);
        goto fail_ctx;
    }
    JS_FreeValue(q->ctx, ev);

    JSValue bundle;
    {
        JSValue global = JS_GetGlobalObject(q->ctx);
        bundle = JS_GetPropertyStr(q->ctx, global, "__matchBundle");
        JS_FreeValue(q->ctx, global);
        if (!JS_IsObject(bundle)) goto fail_bundle;

        /* id must match the screen the host asked for. */
        JSValue idv = JS_GetPropertyStr(q->ctx, bundle, "id");
        int id_ok = 0;
        if (JS_IsString(idv)) {
            size_t ids_len = 0;
            const char *ids = JS_ToCStringLen2(q->ctx, &ids_len, idv, 0);
            if (ids) {
                id_ok = (ids_len == expected_id_len) && (memcmp(ids, expected_id, expected_id_len) == 0);
                JS_FreeCString(q->ctx, ids);
            }
        }
        JS_FreeValue(q->ctx, idv);
        if (!id_ok) goto fail_bundle;

        JSValue create = JS_GetPropertyStr(q->ctx, bundle, "createSession");
        if (!JS_IsFunction(q->ctx, create)) {
            JS_FreeValue(q->ctx, create);
            goto fail_bundle;
        }
        arm_deadline(q);
        q->session = JS_Call(q->ctx, create, bundle, 0, NULL);
        JS_FreeValue(q->ctx, create);
        JS_FreeValue(q->ctx, bundle);
        if (JS_IsException(q->session) || !JS_IsObject(q->session)) {
            if (JS_IsException(q->session)) {
                JSValue e = JS_GetException(q->ctx);
                JS_FreeValue(q->ctx, e);
            }
            goto fail_ctx;
        }
    }

    /* Cache callable session methods once so hot calls skip property lookup. */
    for (int i = 0; i < QJS_M_COUNT; i++) {
        JSValue fn = JS_GetPropertyStr(q->ctx, q->session, METHOD_NAMES[i]);
        if (JS_IsFunction(q->ctx, fn)) {
            q->methods[i] = fn;
        } else {
            JS_FreeValue(q->ctx, fn);
            q->methods[i] = JS_UNDEFINED;
        }
    }

    /* Smoke render: a bundle whose first screenJson faults or returns junk
       is not booted at all — the fallback chain moves on without it. */
    {
        size_t len = 0;
        int missing = 0;
        char *sj = qjs_call_string_id(q, QJS_M_SCREEN_JSON, "", 0, 1, &len, &missing);
        if (!sj) goto fail_session;
        free(sj);
    }
    return q;

fail_session:
    for (int i = 0; i < QJS_M_COUNT; i++) JS_FreeValue(q->ctx, q->methods[i]);
    JS_FreeValue(q->ctx, q->session);
    goto fail_ctx;
fail_bundle:
    JS_FreeValue(q->ctx, bundle);
fail_ctx:
    JS_FreeContext(q->ctx);
fail_rt:
    JS_FreeRuntime(q->rt);
    free(q);
    return NULL;
}

void qjs_destroy(Qjs *q) {
    if (!q) return;
    for (int i = 0; i < QJS_M_COUNT; i++) JS_FreeValue(q->ctx, q->methods[i]);
    JS_FreeValue(q->ctx, q->session);
    JS_FreeContext(q->ctx);
    JS_FreeRuntime(q->rt);
    free(q);
}
