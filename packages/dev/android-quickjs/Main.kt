import match.MatchQuickJs
import match.MatchSession
import java.io.DataInputStream
import java.io.File
import kotlin.system.exitProcess

// What run.mjs runs, on a JVM or on Android (app_process), against whichever of the two MatchQuickJs it was compiled with:
//   contract <engine> <dir>          what MatchSession promises, asked of contract.js
//   replay   <engine> <dir> <out>    every fixture case of every bundle: what each call answers, written to <out>
//   bench    <engine> <dir> <n>      nanoseconds per operation, n samples of each app

private class Case(val name: String, val part: String, val facts: String, val config: List<Pair<String, String>>, val steps: List<Triple<String, String, String>>)
private class App(val id: String, val code: String, val cases: List<Case>)

private fun apps(dir: File) = dir.listFiles()!!.filter { it.name.endsWith(".cases") }.sortedBy { it.name }.map { f ->
    val id = f.name.removeSuffix(".cases")
    DataInputStream(f.inputStream().buffered()).use { d ->
        fun text() = ByteArray(d.readInt()).also(d::readFully).decodeToString()
        App(id, File(dir, "$id.js").readText(), List(d.readInt()) {
            Case(text(), text(), text(), List(d.readInt()) { text() to text() }, List(d.readInt()) { Triple(text(), text(), text()) })
        })
    }
}

/** A session as MVBundleView makes one, up to its first facts. */
private fun session(app: App, case: Case): MatchSession = MatchQuickJs.boot(app.code, app.id)!!.apply {
    config("host", """{"v":3,"caps":[],"ui":[],"subject":null,"data":{}}""")
    config("env", """{"w":412,"h":915,"top":24,"bottom":24,"left":0,"right":0,"scheme":"light","dynamicType":"large","locale":"en"}""")
    for ((k, v) in case.config) config(k, v)
}

private fun replay(dir: File, out: File) = out.printWriter().use { w ->
    var n = 0
    fun say(what: String, ask: () -> Any?) = w.println(what + "\t" + try { ask().toString().replace("\n", "\\n") } catch (e: Exception) { "throws: " + e.message }).also { n++ }
    for (app in apps(dir)) for (case in app.cases) session(app, case).use { s ->
        val at = app.id + "/" + case.name
        fun look(step: String) {
            say("$at $step screen") { s.screenJson(case.part) }
            say("$at $step commands") { s.commandsJson() }
            say("$at $step timer") { s.nextTimerMs() }
        }
        say("$at theme") { s.themeJson }
        s.update(case.facts)
        look("first")
        case.steps.forEachIndexed { i, (op, a, b) ->
            say("$at $i $op $a") { when (op) { "tap" -> s.tap(a, b); "event" -> s.event(a); else -> s.advance(a.toDouble()) } }
            look("$i")
        }
        if (s.nextTimerMs() >= 0) { say("$at advance") { s.advance(s.nextTimerMs()) }; look("advanced") }
    }
    println("$n answers")
}

private var sink = 0
private fun settle(s: MatchSession, part: String) { sink += s.screenJson(part).length; s.nextTimerMs(); sink += s.commandsJson().length }

private fun bench(dir: File, samples: Int) {
    val apps = apps(dir).filter { it.cases.isNotEmpty() }
    var turn = 0
    fun report(what: String, app: App, warm: Boolean, ns: List<Long>) { if (!warm && ns.isNotEmpty()) println("$what\t${app.id}\t" + ns.joinToString(" ")) }
    for (warm in listOf(true, false)) for (app in apps) {
        val n = if (warm) 3 else samples
        val first = app.cases[0]
        report("start", app, warm, List(n) {
            val t = System.nanoTime()
            val s = session(app, first)
            s.themeJson
            s.update(first.facts)
            settle(s, first.part)
            (System.nanoTime() - t).also { s.close() }
        })
        // facts that differ each time, or the screen answers what it drew before
        val cases = app.cases.take(8)
        val open = cases.map { c -> session(app, c).also { it.update(c.facts); settle(it, c.part) } }
        report("facts", app, warm, List(n) {
            turn++
            val given = cases.map { c -> c.facts.trim().let { if (it == "{}") """{"__turn":$turn}""" else """{"__turn":$turn,""" + it.drop(1) } }
            val t = System.nanoTime()
            open.forEachIndexed { i, s -> s.update(given[i]); settle(s, cases[i].part) }
            (System.nanoTime() - t) / cases.size
        })
        open.forEach { it.close() }
        val tapped = app.cases.filter { c -> c.steps.any { it.first == "tap" } }.take(8)
        report("tap", app, warm, if (tapped.isEmpty()) emptyList() else List(n) {
            var ns = 0L
            var taps = 0
            for (c in tapped) session(app, c).use { s ->
                s.update(c.facts); settle(s, c.part)
                for ((op, a, b) in c.steps) if (op == "tap") {
                    val t = System.nanoTime()
                    s.tap(a, b); settle(s, c.part)
                    ns += System.nanoTime() - t
                    taps++
                }
            }
            ns / taps
        })
    }
    // Android only: what one more session holds in the native heap
    val heap = runCatching { Class.forName("android.os.Debug").getMethod("getNativeHeapAllocatedSize") }.getOrNull() ?: return
    for (app in apps) {
        val before = heap.invoke(null) as Long
        val open = List(4) { session(app, app.cases[0]).also { s -> s.update(app.cases[0].facts); settle(s, app.cases[0].part) } }
        println("memory\t${app.id}\t" + ((heap.invoke(null) as Long) - before) / open.size)
        open.forEach { it.close() }
    }
}

private class Contract(private val ng: Boolean, private val code: String) {
    var failed = 0
    var passed = 0
    private fun same(what: String, want: Any?, got: Any?) {
        if (want == got) passed++ else { failed++; println("FAIL $what: wanted $want, got $got") }
    }
    private fun thrown(ask: () -> Any?): Exception? = try { ask(); null } catch (e: Exception) { e }
    private fun open() = MatchQuickJs.boot(code, "contract")!!
    private fun boots(js: String, id: String = "x") = MatchQuickJs.boot(js, id).let { it?.close(); it != null }
    private fun with(what: String, ask: MatchSession.() -> Unit) = try { open().use { it.ask() } } catch (e: Exception) { failed++; println("FAIL $what: $e") }
    private fun MatchSession.log() = screenJson("log")

    fun run() {
        with("strings") {
            same("emoji in the code", "🥾 山 ไทย é \u2028|", screenJson("emoji"))
            for (s in listOf("🥾👩‍👩‍👧 山", "ไทย", "é", "\"\\/\n\t\r\u0001\u007f", "", "plain", "\u2028\u2029")) {
                val json = StringBuilder("{\"text\":\"")
                for (c in s) json.append(String.format("\\u%04x", c.code))
                update(json.append("\"}").toString())
                same("escaped text", s, screenJson("echo"))
                if (s.none { it < ' ' || it == '"' || it == '\\' }) { update("{\"text\":\"$s\"}"); same("text", s, screenJson("echo")); same("length", s.length.toString(), screenJson("length")) }
                tap("emit", s)
                same("tap's arg", true, tap("arg", s))
                same("log", true, log().endsWith(s))
            }
            same("part", "part 🥾x", screenJson("🥾x"))
            same("long text", 200000 * 4, screenJson("big").length)
            if (ng) {
                same("half a pair out", "\ud83e", screenJson("surrogate"))
                update("{\"text\":\"a\\u0000b\"}")
                same("a zero", "a\u0000b", screenJson("echo"))
                tap("arg", "\udc00!"); same("half a pair in", true, log().endsWith("\udc00!"))
            }
        }
        with("answers") {
            same("theme", """{"light":{"tint":"#0a0"},"name":"ธีม 🎨"}""", themeJson)
            same("strict", "true", screenJson("strict"))
            same("true", true, tap("true", ""))
            same("1 is not true", false, tap("one", ""))
            same("undefined", false, tap("nothing", ""))
            same("unknown", false, tap("?", ""))
            same("event true", true, event("""{"answer":true}"""))
            same("event 1", false, event("""{"answer":1}"""))
            same("advance", true, advance(16.0)); same("advance", false, advance(2.5))
            same("numbers", "number16,number2.5", log())
            same("no timer", -1.0, nextTimerMs())
            tap("timer", "120"); same("timer", 120.0, nextTimerMs())
            tap("timer", "0.5"); same("timer", 0.5, nextTimerMs())
            tap("timer", "\"soon\""); same("a timer that is no number", -1.0, nextTimerMs())
            tap("emit", "a🥾"); same("commands", """[{"c":"a🥾"}]""", commandsJson()); same("once", "[]", commandsJson())
            config("env", "{}"); same("config", true, log().endsWith("env={}"))
            same("deep", "200", screenJson("deep"))
        }
        with("promises") {
            tap("then", ""); same("then", "sync,a1,b2", log()); same("a command from then", """[{"c":"later"}]""", commandsJson())
        }
        with("promises") { tap("all", ""); same("all, race, allSettled", listOf("1+2+3", "race", "rejected/fulfilled"), log().split(",").sorted()) }
        with("promises") { tap("reject", ""); same("reject", "caught in then,finally", log()) }
        with("promises") {
            event("""{"wait":true}"""); same("waiting", "", log())
            event("""{"reply":"ok 🥾"}"""); same("a reply", "reply ok 🥾", log())
        }
        with("promises") {
            same("throws after queueing", "after queueing", thrown { tap("thenThrow", "") }?.message)
            tap("true", ""); same("its callback ran", "ran", log())
        }
        with("promises") { same("an endless queue gives up", true, tap("endless", "")); same("and goes on", true, tap("true", "")) }
        if (ng) with("await") {
            tap("await", ""); same("await", "start,got 🥾,caught no,of1,of2", log()); same("its command", """[{"c":"awaited"}]""", commandsJson())
        }
        with("errors") {
            val e = thrown { screenJson("throw") }
            same("message", "screen 🥾 broke", e?.message)
            same("frames", listOf("namedFunction", "screenJson"), e?.stackTrace?.filter { it.className == "JavaScript" }?.map { it.methodName }?.take(2))
            if (ng) same("file and line", "contract.js:" + (code.lines().indexOfFirst { "broke" in it } + 1), e!!.stackTrace[0].let { it.fileName + ":" + it.lineNumber })
            same("words", "just words 🥾", thrown { screenJson("throwString") }?.message)
            if (ng) same("null", "null", thrown { screenJson("throwNull") }?.message) // takes the process down in zipline 1.20.1
            if (ng) same("an error that throws", "JavaScript error", thrown { screenJson("throwEvil") }?.message)
            same("not a string", true, thrown { screenJson("number") } != null)
            same("tap", "tap x", thrown { tap("throw", "x") }?.message)
            same("config", "config 1", thrown { config("throw", "1") }?.message)
            same("update", true, thrown { update("{") } != null)
            same("event", true, thrown { event("{") } != null)
            same("no end to it", true, thrown { screenJson("forever") } != null)
            same("still works", "part ok", screenJson("ok"))
        }
        val small = "globalThis.__matchBundle={id:'x',createSession:function(){return{screenJson:function(){return 'hi'}}}}"
        MatchQuickJs.boot(small.replace("__matchBundle", "__MATCH_BUNDLE__"), "x")!!.use { s ->
            same("the other name", "hi", s.screenJson())
            same("no event", false, s.event("{}")); same("no advance", false, s.advance(1.0)); same("no timer", -1.0, s.nextTimerMs())
            same("no commands", "[]", s.commandsJson()); same("no theme", null, s.themeJson)
            same("no tap", true, thrown { s.tap("a", "") } != null); same("no update", true, thrown { s.update("{}") } != null)
        }
        same("starts", true, boots(small))
        same("another id", false, boots(small, "y"))
        same("no bundle", false, boots("1"))
        same("empty", false, boots(""))
        same("syntax", false, boots("var = 1"))
        same("throws", false, boots("throw new Error('no')"))
        same("createSession throws", false, boots("globalThis.__matchBundle={id:'x',createSession:function(){throw 1}}"))
        same("no createSession", false, boots("globalThis.__matchBundle={id:'x'}"))
        same("an emoji id", true, boots(small.replace("'x'", "'🥾'"), "🥾"))

        val s = open(); s.close(); s.close()
        same("closed", true, thrown { s.screenJson() } != null)

        // booted deep in one thread's stack, used on another, and the other way round; zipline's measures its stack from
        // the thread it booted on
        if (ng) threads()
        repeat(300) { open().use { b -> b.tap("then", ""); b.screenJson("emoji"); thrown { b.screenJson("throw") } } }
        val depth = open().use { it.screenJson("depth") + " calls deep, " + it.screenJson("depthMap") + " through map()" }
        println("$passed passed, $failed failed; $depth")
    }

    private fun threads() {
        var other: MatchSession? = null
        fun down(n: Int): Int = if (n == 0) { other = open(); 0 } else 1 + down(n - 1)
        Thread { down(2000) }.apply { start(); join() }
        other!!.use { same("another thread", true, it.screenJson("deep") == "200" && thrown { it.screenJson("forever") } != null) }
        open().use { b ->
            var ok = false
            Thread { ok = b.screenJson("deep") == "200" && thrown { b.screenJson("forever") } != null && b.screenJson("") == "{}" }.apply { start(); join() }
            same("and back", true, ok)
        }
    }
}

fun main(args: Array<String>) {
    val (what, engine, dir) = args
    when (what) {
        "contract" -> Contract(engine == "ng", File(dir, "contract.js").readText()).let { it.run(); if (it.failed > 0) exitProcess(1) }
        "replay" -> replay(File(dir), File(args[3]))
        "bench" -> bench(File(dir), args[3].toInt())
    }
    System.out.flush()
    exitProcess(0) // app_process keeps binder threads
}
