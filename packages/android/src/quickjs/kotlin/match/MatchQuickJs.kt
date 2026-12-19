package match

import android.content.Context
import app.cash.zipline.QuickJs
import org.json.JSONObject

// Runs bundles in QuickJS. A source folder of its own because it needs a library the rest of Match does not:
//   implementation("app.cash.zipline:zipline-android:1.20.1")
// Add it beside packages/android/src/main/kotlin. An app with its own core (a Rust one) leaves it out.

class MatchQuickJs private constructor(private val js: QuickJs) : MatchSession {
    companion object {
        private fun q(s: String) = JSONObject.quote(s)

        // This QuickJS never runs the callbacks of its own promises, so bundles get one whose queue is emptied after each
        // call into them ([run]). An `await` still waits on the engine's: use `.then`, as everywhere in Match.
        private const val PROMISE = """
(function(g){
var q=[];
function P(run){var s=this;s._s=0;s._v=undefined;s._w=[];var once=false;
 function no(e){if(once)return;once=true;done(s,2,e)}
 function yes(v){if(once)return;once=true;take(s,v)}
 try{run(yes,no)}catch(e){no(e)}}
function done(p,s,v){p._s=s;p._v=v;var w=p._w;p._w=[];w.forEach(function(f){q.push(f)})}
function take(p,v){
 if(v===p)return done(p,2,new TypeError("a promise cannot wait for itself"));
 if(v&&(typeof v==="object"||typeof v==="function")){var t;
  try{t=v.then}catch(e){return done(p,2,e)}
  if(typeof t==="function"){q.push(function(){var once=false;
   try{t.call(v,function(x){if(!once){once=true;take(p,x)}},function(e){if(!once){once=true;done(p,2,e)}})}catch(e){if(!once){once=true;done(p,2,e)}}});return}}
 done(p,1,v)}
P.prototype.then=function(ok,bad){var s=this;return new P(function(yes,no){
 function go(){var f=s._s===1?ok:bad;if(typeof f!=="function")return s._s===1?yes(s._v):no(s._v);
  try{yes(f(s._v))}catch(e){no(e)}}
 if(s._s)q.push(go);else s._w.push(go)})};
P.prototype["catch"]=function(bad){return this.then(undefined,bad)};
P.prototype["finally"]=function(f){return this.then(function(v){return P.resolve(f()).then(function(){return v})},function(e){return P.resolve(f()).then(function(){throw e})})};
P.resolve=function(v){return v instanceof P?v:new P(function(yes){yes(v)})};
P.reject=function(e){return new P(function(_,no){no(e)})};
P.all=function(l){return new P(function(yes,no){l=Array.from(l);var n=l.length,o=[];if(!n)yes(o);l.forEach(function(x,i){P.resolve(x).then(function(v){o[i]=v;if(!--n)yes(o)},no)})})};
P.race=function(l){return new P(function(yes,no){Array.from(l).forEach(function(x){P.resolve(x).then(yes,no)})})};
P.allSettled=function(l){return P.all(Array.from(l).map(function(x){return P.resolve(x).then(function(v){return{status:"fulfilled",value:v}},function(e){return{status:"rejected",reason:e}})}))};
g.Promise=P;
g.__jobs=function(){for(var n=0;q.length&&n<10000;n++)q.shift()()};
})(globalThis);"""

        /** Boots [code] as screen [id]; null when it does not run or is not that screen. */
        fun boot(code: String, id: String): MatchQuickJs? {
            val js = QuickJs.create()
            return try {
                js.evaluate(PROMISE, "promise.js")
                js.evaluate(code, "$id.js")
                val ok = js.evaluate(
                    "(function(){var b=globalThis.__matchBundle||globalThis.__MATCH_BUNDLE__;" +
                        "if(!b||b.id!==${q(id)})return false;globalThis.__b=b;globalThis.__s=b.createSession();return true})()",
                    "boot.js",
                )
                if (ok == true) MatchQuickJs(js) else { js.close(); null }
            } catch (e: Exception) {
                android.util.Log.w("Match", "$id does not start", e)
                js.close()
                null
            }
        }

        /** The bundle the app ships in its assets. */
        fun open(context: Context, id: String, asset: String = "match-bundles/$id.js"): MatchQuickJs? =
            boot(context.assets.open(asset).use { it.readBytes().decodeToString() }, id)
    }

    override val themeJson: String? by lazy { js.evaluate("__b.theme ? JSON.stringify(__b.theme) : null", "theme.js") as? String }
    override fun screenJson(part: String): String = run("__s.screenJson(${q(part)})", "screen.js") as String
    /** Runs [call], then the promise callbacks it set off. */
    private fun run(call: String, name: String): Any? = js.evaluate("(function(){var r=$call;__jobs();return r})()", name)

    override fun tap(action: String, arg: String): Boolean = run("__s.tap(${q(action)},${q(arg)})", "tap.js") == true
    override fun update(factsJson: String) { run("__s.update(${q(factsJson)})", "update.js") }
    override fun config(key: String, json: String) { js.evaluate("__s.setConfig(${q(key)},${q(json)})", "config.js") }
    override fun event(json: String): Boolean = run("__s.event ? __s.event(${q(json)}) : false", "event.js") == true
    override fun advance(ms: Double): Boolean = run("__s.advance ? __s.advance($ms) : false", "advance.js") == true
    override fun nextTimerMs(): Double = (js.evaluate("__s.nextTimerMs ? __s.nextTimerMs() : -1", "timer.js") as? Number)?.toDouble() ?: -1.0
    override fun commandsJson(): String = js.evaluate("__s.commandsJson ? __s.commandsJson() : '[]'", "commands.js") as? String ?: "[]"
    override fun close() = js.close()
}
