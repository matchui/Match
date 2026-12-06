// What the real renderer needs from an Android Context, for the JVM: the
// catalog templates (NativeStrings reads the same ones from resources), the
// build flag and the mono font. Everything else is the app's own code.
package com.onlytrails

object BuildConfig { const val DEBUG = true }
