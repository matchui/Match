// JNI for match.MatchQuickJs over the vendored quickjs-ng (crates/match-js/quickjs).
//
// One Engine holds one bundle's session, with its methods looked up once at boot. A call that throws keeps its error
// here and answers a value it cannot have otherwise (null, -1, NaN, or the `failed` flag); Kotlin then reads the error and
// throws. So nothing here looks a Java class up by name, which R8 may have renamed.
//
// Strings cross as UTF-16, what both sides hold: JNI's own "UTF" functions speak a modified UTF-8 that breaks emoji.
//
// A bundle may come over the air, so what it can take is bounded: 64 MB of memory, 512 KB of JavaScript stack, and 2 s
// of processor time for one call and the promise callbacks it sets off. Processor time, not the clock: a phone that is
// busy elsewhere, or an app frozen in the middle of a call, is not the bundle's doing. A session that ran out of time
// stopped halfway through something, so it answers every later call with that error.

#include <jni.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "quickjs.h"

#define STACK_SIZE (512 * 1024)
#define MEMORY_LIMIT (64u * 1024 * 1024)
#define CALL_LIMIT_NS (2ll * 1000 * 1000 * 1000)
#define MAX_JOBS 10000
#define JNI(type, name) JNIEXPORT type JNICALL Java_match_MatchQuickJs_##name

// The order of MatchQuickJs.kt's constants.
enum { SCREEN_JSON, TAP, UPDATE, SET_CONFIG, EVENT, ADVANCE, NEXT_TIMER_MS, COMMANDS_JSON, METHODS };
static const char *const NAMES[METHODS] = {
    "screenJson", "tap", "update", "setConfig", "event", "advance", "nextTimerMs", "commandsJson",
};

typedef struct {
    JSRuntime *rt;
    JSContext *ctx;
    JSValue bundle, session, error;
    JSValue methods[METHODS]; // undefined when the session has none
    int64_t deadline;
    bool expired;
} Engine;

static Engine *engine(jlong handle) { return (Engine *)(intptr_t)handle; }

static int64_t cpu_ns(void) {
    struct timespec t;
    clock_gettime(CLOCK_THREAD_CPUTIME_ID, &t);
    return (int64_t)t.tv_sec * 1000 * 1000 * 1000 + t.tv_nsec;
}

/* quickjs asks every ten thousand steps or so, and in long regular expressions. Its error cannot be caught in JavaScript. */
static int out_of_time(JSContext *ctx, void *opaque) {
    (void)ctx;
    Engine *e = opaque;
    if (!e->expired && cpu_ns() >= e->deadline) e->expired = true;
    return e->expired;
}

/* The stack limit counts from where the thread is now: a bundle may boot on one thread, deep in a call, and run on
   another. Every way in goes through here. */
static Engine *enter(jlong handle) {
    Engine *e = engine(handle);
    JS_UpdateStackTop(e->rt);
    e->deadline = cpu_ns() + CALL_LIMIT_NS;
    return e;
}

/* Keeps what was thrown, for nativeError. */
static void keep_error(Engine *e) {
    JS_FreeValue(e->ctx, e->error);
    e->error = JS_GetException(e->ctx);
    if (e->expired && JS_IsObject(e->error)) { // "interrupted" says too little; its stack stays
        JS_DefinePropertyValueStr(e->ctx, e->error, "message", JS_NewString(e->ctx, "the bundle ran for more than 2 s"),
                                  JS_PROP_C_W_E);
    }
}

/* Promise callbacks and awaits set off by the last call. What they throw belongs to their promise, not to the call. A
   screen that never stops queueing goes on at the next call instead of hanging this one. */
static void run_jobs(Engine *e) {
    JSContext *ctx;
    for (int i = 0; i < MAX_JOBS && !e->expired; i++) {
        int r = JS_ExecutePendingJob(e->rt, &ctx);
        if (r == 0) return;
        if (r < 0 && e->expired) keep_error(e); // running out of time is the call's, whoever caused it
        else if (r < 0) JS_FreeValue(ctx, JS_GetException(ctx));
    }
}

static JSValue to_js(JNIEnv *env, JSContext *ctx, jstring s) {
    jsize n = (*env)->GetStringLength(env, s);
    if (n == 0) return JS_NewStringLen(ctx, "", 0);
    uint16_t *wide = js_malloc(ctx, (size_t)n * 2);
    if (!wide) return JS_EXCEPTION;
    (*env)->GetStringRegion(env, s, 0, n, wide);
    uint16_t bits = 0;
    for (jsize i = 0; i < n; i++) bits |= wide[i];
    JSValue v;
    if (bits < 0x80) {
        // JS_NewStringUTF16 always makes a two-byte string, which costs memory and time in everything done with it.
        char *narrow = (char *)wide;
        for (jsize i = 0; i < n; i++) narrow[i] = (char)wide[i];
        v = JS_NewStringLen(ctx, narrow, (size_t)n);
    } else {
        v = JS_NewStringUTF16(ctx, wide, (size_t)n);
    }
    js_free(ctx, wide);
    return v;
}

/* NULL with a JavaScript error pending when [v] has no string form. */
static jstring to_java(JNIEnv *env, JSContext *ctx, JSValueConst v) {
    size_t n;
    const uint16_t *s = JS_ToCStringLenUTF16(ctx, &n, v);
    if (!s) return NULL;
    jstring out = (*env)->NewString(env, s, (jsize)n);
    JS_FreeCStringUTF16(ctx, s);
    return out;
}

static bool has(Engine *e, int method) { return JS_ToBool(e->ctx, e->methods[method]) > 0; }

/* Calls a session method, then the promise callbacks it set off. Frees [args]; an exception is already kept. */
static JSValue call(Engine *e, int method, int argc, JSValue *args) {
    JSValue r = JS_EXCEPTION;
    bool ready = true;
    for (int i = 0; i < argc; i++) ready = ready && !JS_IsException(args[i]);
    if (e->expired) { // the error that is kept already says so
        for (int i = 0; i < argc; i++) JS_FreeValue(e->ctx, args[i]);
        return r;
    }
    if (ready) r = JS_Call(e->ctx, e->methods[method], e->session, argc, (JSValueConst *)args);
    if (JS_IsException(r)) keep_error(e);
    for (int i = 0; i < argc; i++) JS_FreeValue(e->ctx, args[i]);
    run_jobs(e);
    if (e->expired && !JS_IsException(r)) {
        JS_FreeValue(e->ctx, r);
        r = JS_EXCEPTION;
    }
    return r;
}

/** 0 when there is no memory for an engine. */
JNI(jlong, nativeCreate)(JNIEnv *env, jclass cls) {
    (void)env, (void)cls;
    Engine *e = calloc(1, sizeof *e);
    if (!e) return 0;
    e->rt = JS_NewRuntime();
    if (!e->rt) { free(e); return 0; }
    JS_SetMaxStackSize(e->rt, STACK_SIZE);
    JS_SetMemoryLimit(e->rt, MEMORY_LIMIT);
    JS_SetInterruptHandler(e->rt, out_of_time, e);
    e->ctx = JS_NewContext(e->rt);
    if (!e->ctx) { JS_FreeRuntime(e->rt); free(e); return 0; }
    e->bundle = e->session = e->error = JS_UNDEFINED;
    for (int i = 0; i < METHODS; i++) e->methods[i] = JS_UNDEFINED;
    return (jlong)(intptr_t)e;
}

/** Runs [code] (UTF-8) and starts its session: 1, 0 when it is not the screen [id], or -1 on an error. */
JNI(jint, nativeStart)(JNIEnv *env, jclass cls, jlong handle, jbyteArray code, jstring id) {
    (void)cls;
    Engine *e = enter(handle);
    JSContext *ctx = e->ctx;
    JSValue want = to_js(env, ctx, id), got = JS_UNDEFINED, r = JS_UNDEFINED, global = JS_UNDEFINED;
    const char *name = NULL;
    char *source = NULL;
    char file[128];
    int same = 0, ok = -1;

    if (JS_IsException(want) || !(name = JS_ToCString(ctx, want))) goto done;
    snprintf(file, sizeof file, "%s.js", name);

    jsize n = (*env)->GetArrayLength(env, code);
    source = js_malloc(ctx, (size_t)n + 1); // JS_Eval wants a zero after the end
    if (!source) goto done;
    (*env)->GetByteArrayRegion(env, code, 0, n, (jbyte *)source);
    source[n] = 0;
    // strict, as bundles have always run on Android
    r = JS_Eval(ctx, source, (size_t)n, file, JS_EVAL_TYPE_GLOBAL | JS_EVAL_FLAG_STRICT);
    if (JS_IsException(r)) goto done;
    run_jobs(e);
    if (e->expired) goto done;

    global = JS_GetGlobalObject(ctx);
    e->bundle = JS_GetPropertyStr(ctx, global, "__matchBundle");
    if (JS_IsException(e->bundle)) goto done;
    if (!JS_ToBool(ctx, e->bundle)) {
        JS_FreeValue(ctx, e->bundle);
        e->bundle = JS_GetPropertyStr(ctx, global, "__MATCH_BUNDLE__");
        if (JS_IsException(e->bundle)) goto done;
    }
    if (JS_ToBool(ctx, e->bundle)) {
        got = JS_GetPropertyStr(ctx, e->bundle, "id");
        if (JS_IsException(got)) goto done;
        same = JS_IsStrictEqual(ctx, got, want);
    }
    if (!same) { ok = 0; goto done; }

    JSValue create = JS_GetPropertyStr(ctx, e->bundle, "createSession");
    if (JS_IsException(create)) goto done;
    e->session = JS_Call(ctx, create, e->bundle, 0, NULL);
    JS_FreeValue(ctx, create);
    if (JS_IsException(e->session)) goto done;
    for (int i = 0; i < METHODS; i++) {
        e->methods[i] = JS_GetPropertyStr(ctx, e->session, NAMES[i]);
        if (JS_IsException(e->methods[i])) goto done;
    }
    run_jobs(e);
    if (!e->expired) ok = 1;

done:
    if (ok < 0 && JS_HasException(ctx)) keep_error(e); // out of time in a promise callback: kept already
    if (name) JS_FreeCString(ctx, name);
    js_free(ctx, source);
    JS_FreeValue(ctx, r);
    JS_FreeValue(ctx, got);
    JS_FreeValue(ctx, want);
    JS_FreeValue(ctx, global);
    return ok;
}

JNI(void, nativeDestroy)(JNIEnv *env, jclass cls, jlong handle) {
    (void)env, (void)cls;
    Engine *e = enter(handle);
    for (int i = 0; i < METHODS; i++) JS_FreeValue(e->ctx, e->methods[i]);
    JS_FreeValue(e->ctx, e->session);
    JS_FreeValue(e->ctx, e->bundle);
    JS_FreeValue(e->ctx, e->error);
    JS_FreeContext(e->ctx);
    JS_FreeRuntime(e->rt);
    free(e);
}

/** The kept error's message, or its JavaScript stack; null when it has none. Whatever was thrown may be no Error. */
JNI(jstring, nativeError)(JNIEnv *env, jclass cls, jlong handle, jboolean stack) {
    (void)cls;
    Engine *e = enter(handle);
    JSValue v = JS_UNDEFINED;
    if (JS_IsObject(e->error)) v = JS_GetPropertyStr(e->ctx, e->error, stack ? "stack" : "message");
    if (JS_IsUndefined(v) && !stack) v = JS_DupValue(e->ctx, e->error);
    jstring out = JS_IsUndefined(v) || JS_IsException(v) ? NULL : to_java(env, e->ctx, v);
    JS_FreeValue(e->ctx, v);
    JS_FreeValue(e->ctx, JS_GetException(e->ctx)); // a getter or toString that threw
    return out;
}

/** 1 or 0 for what the method answered (anything but `true` is 0), -1 on an error. */
static jint answer(Engine *e, JSValue r) {
    if (JS_IsException(r)) return -1;
    jint yes = JS_IsBool(r) && JS_VALUE_GET_BOOL(r);
    JS_FreeValue(e->ctx, r);
    return yes;
}

/** A method of one or two strings. An `event` the session does not have answers 0. */
JNI(jint, nativeCall)(JNIEnv *env, jclass cls, jlong handle, jint method, jstring a, jstring b) {
    (void)cls;
    Engine *e = enter(handle);
    if (method == EVENT && !has(e, method)) return 0;
    JSValue args[2] = {to_js(env, e->ctx, a), JS_UNDEFINED};
    if (b) args[1] = to_js(env, e->ctx, b);
    return answer(e, call(e, method, b ? 2 : 1, args));
}

JNI(jint, nativeAdvance)(JNIEnv *env, jclass cls, jlong handle, jdouble ms) {
    (void)env, (void)cls;
    Engine *e = enter(handle);
    if (!has(e, ADVANCE)) return 0;
    JSValue arg = JS_NewNumber(e->ctx, ms);
    return answer(e, call(e, ADVANCE, 1, &arg));
}

/** -1 for no timer or no such method, NaN on an error. */
JNI(jdouble, nativeNextTimerMs)(JNIEnv *env, jclass cls, jlong handle) {
    (void)env, (void)cls;
    Engine *e = enter(handle);
    if (!has(e, NEXT_TIMER_MS)) return -1;
    JSValue r = call(e, NEXT_TIMER_MS, 0, NULL);
    if (JS_IsException(r)) return NAN;
    double ms = -1;
    if (JS_IsNumber(r)) JS_ToFloat64(e->ctx, &ms, r);
    JS_FreeValue(e->ctx, r);
    return isnan(ms) ? -1 : ms;
}

/** What the method answers, or null on an error. No string is an error for the screen, "[]" for the commands. */
JNI(jstring, nativeString)(JNIEnv *env, jclass cls, jlong handle, jint method, jstring a) {
    (void)cls;
    Engine *e = enter(handle);
    JSContext *ctx = e->ctx;
    JSValue r = JS_UNDEFINED;
    if (method == SCREEN_JSON || has(e, method)) {
        JSValue arg = a ? to_js(env, ctx, a) : JS_UNDEFINED;
        r = call(e, method, a ? 1 : 0, &arg);
        if (JS_IsException(r)) return NULL;
    }
    jstring out;
    if (JS_IsString(r)) {
        out = to_java(env, ctx, r);
        if (!out) keep_error(e);
    } else if (method == SCREEN_JSON) {
        JS_ThrowTypeError(ctx, "screenJson did not answer a string");
        keep_error(e);
        out = NULL;
    } else {
        out = (*env)->NewStringUTF(env, "[]");
    }
    JS_FreeValue(ctx, r);
    return out;
}

/** The bundle's `theme` as JSON; null when it declares none, or on an error, which is then kept ([failed] is told). */
JNI(jstring, nativeTheme)(JNIEnv *env, jclass cls, jlong handle, jbooleanArray failed) {
    (void)cls;
    Engine *e = enter(handle);
    JSContext *ctx = e->ctx;
    jstring out = NULL;
    JSValue json = JS_UNDEFINED, theme = JS_GetPropertyStr(ctx, e->bundle, "theme");
    if (JS_IsException(theme)) goto fail;
    if (JS_ToBool(ctx, theme)) json = JS_JSONStringify(ctx, theme, JS_UNDEFINED, JS_UNDEFINED);
    if (JS_IsException(json)) goto fail;
    if (JS_IsString(json) && !(out = to_java(env, ctx, json))) goto fail;
    goto done;
fail:;
    jboolean yes = JNI_TRUE;
    keep_error(e);
    (*env)->SetBooleanArrayRegion(env, failed, 0, 1, &yes);
done:
    JS_FreeValue(ctx, json);
    JS_FreeValue(ctx, theme);
    return out;
}
