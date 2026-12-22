package match.apksim

import android.app.Activity
import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.util.Base64
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.graphics.PathParser
import kotlinx.serialization.json.*
import match.*
import match.views.*
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.Locale
import java.util.concurrent.Callable
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import java.util.zip.CRC32
import java.util.zip.Deflater

private const val SCALE = 2
private fun px(dp: Int) = dp * SCALE

private class Look(
    val light: Map<String, String>,
    val dark: Map<String, String>,
    val text: JsonObject,
    val art: Map<String, MatchVector>,
)

private object Audit {
    val keys = sortedSetOf<String>()
    val icons = sortedSetOf<String>()
    fun take(view: View): List<String> {
        val out = ArrayList<String>()
        if (keys.isNotEmpty()) out += "missingKeys(" + keys.joinToString(",") + ")"
        if (icons.isNotEmpty()) out += "missingIcons(" + icons.joinToString(",") + ")"
        fun walk(v: View) {
            if (v is MVFragmentView) out += v.clipAudit()
            else if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        walk(view)
        keys.clear()
        icons.clear()
        return out
    }
}

private class SlotView(context: Context, name: String, boxed: Boolean, ink: Int) : View(context) {
    private val words = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.MONOSPACE
        textSize = px(12).toFloat()
        color = ink
        textAlign = Paint.Align.CENTER
    }
    private val dash = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = px(1).toFloat()
        color = ink
        pathEffect = DashPathEffect(floatArrayOf(8f, 8f), 0f)
    }
    private val label = "slot: $name"

    init {
        layoutParams = ViewGroup.LayoutParams(
            if (boxed) ViewGroup.LayoutParams.MATCH_PARENT else maxOf(px(44), words.measureText(label).toInt() + px(20)),
            ViewGroup.LayoutParams.MATCH_PARENT,
        )
    }

    override fun onMeasure(w: Int, h: Int) {
        val own = (parent?.parent as? MVNodeView)?.node?.w?.let { px(it.toInt()) }
        setMeasuredDimension(
            own ?: getDefaultSize(0, w),
            if (MeasureSpec.getMode(h) == MeasureSpec.EXACTLY) MeasureSpec.getSize(h) else px(44),
        )
    }

    override fun onDraw(c: Canvas) {
        c.clipRect(0, 0, width, height)
        c.drawRoundRect(1f, 1f, width - 1f, height - 1f, px(12).toFloat(), px(12).toFloat(), dash)
        c.drawText(label, width / 2f, height / 2f - (words.ascent() + words.descent()) / 2f, words)
    }
}

private class ScreenView(context: Context, screen: MatchScreen, theme: MVTheme, dark: Boolean) : FrameLayout(context) {
    private val covered = screen.sheet != null || screen.dialog != null
    private val page = column(px(16), px(16))
    private val sheet = screen.sheet.takeIf { screen.dialog == null }
    private val cover = sheet?.cover == true
    private val card = column(if (sheet?.bleed == true) 0 else px(16), if (sheet?.bleed == true) 0 else px(20))

    private fun column(h: Int, v: Int) = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(h, v, h, v)
        clipChildren = false
        clipToPadding = false
    }

    private fun LinearLayout.row(v: View) = addView(
        v,
        LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            if (childCount > 0) topMargin = px(14)
        },
    )

    init {
        val ink = MV.color(theme, "ink") ?: if (dark) Color.WHITE else Color.BLACK
        val dim = MV.color(theme, "dim") ?: Color.GRAY
        MV.resources = context.resources
        fun fragment(nodes: List<MatchNode>, gap: Float = 14f) = MVFragmentView(context, theme).apply {
            spacing = gap
            slot = { s, _ -> SlotView(context, s.name, (s.box?.getOrNull(0) ?: 0.0).toDouble() > 0, dim) }
            set(nodes, screen.vecs ?: emptyMap())
        }
        fun label(words: String, size: Float, bold: Boolean, center: Boolean = false, color: Int = ink) = TextView(context).apply {
            text = words
            setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
            setTextColor(color)
            typeface = Typeface.create(Typeface.DEFAULT, if (bold) 700 else 400, false)
            gravity = if (center) Gravity.CENTER else Gravity.START
        }
        clipChildren = false
        setBackgroundColor(MV.color(theme, "background") ?: MV.color(theme, "bg") ?: if (dark) Color.BLACK else Color.WHITE)
        screen.bg?.let { spec ->
            val backdrop = MV.backdrop(theme, spec)
            if (backdrop != null) {
                background = GradientDrawable(
                    when (backdrop.kind) {
                        MVBackdrop.VERTICAL -> GradientDrawable.Orientation.TOP_BOTTOM
                        MVBackdrop.HORIZONTAL -> GradientDrawable.Orientation.LEFT_RIGHT
                        else -> GradientDrawable.Orientation.TL_BR
                    },
                    backdrop.colors,
                )
            } else {
                MV.color(theme, spec)?.let(::setBackgroundColor)
            }
        }
        if (screen.title != null || screen.backAction != null) {
            page.row(label((if (screen.backAction != null) "←  " else "") + (screen.title?.let(MVFormat::text) ?: ""), 20f, true))
        }
        val nodes = screen.head + listOfNotNull(screen.lead) + screen.peek + screen.body
        if (nodes.isNotEmpty()) page.row(fragment(nodes))
        if (screen.foot.isNotEmpty()) page.row(fragment(screen.foot, 10f))
        addView(page, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
        if (covered) {
            addView(View(context).apply { setBackgroundColor(Color.argb(115, 0, 0, 0)) }, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
            card.background = GradientDrawable().apply {
                setColor(sheet?.bg?.let { MV.color(theme, it) } ?: MV.color(theme, "raised") ?: Color.WHITE)
                cornerRadius = if (cover) 0f else px(sheet?.cornerRadius?.toInt() ?: 24).toFloat()
            }
            screen.dialog?.let { d ->
                card.row(label(MVFormat.text(d.title), 17f, true, true))
                d.body?.let { card.row(label(MVFormat.text(it), 13f, false, true)) }
                for (a in d.actions) {
                    card.row(label(a.label?.let(MVFormat::text) ?: "", 17f, a.style == "cancel", true, MV.tone(theme, if (a.tone == "red") "red" else "blue") ?: ink))
                }
            } ?: screen.sheet?.let { s ->
                s.title?.let { card.row(label(MVFormat.text(it), 17f, true, true)) }
                card.row(fragment(s.body))
                if (s.foot.isNotEmpty()) card.row(fragment(s.foot, 10f))
            }
            addView(
                card,
                LayoutParams(LayoutParams.MATCH_PARENT, if (cover) LayoutParams.MATCH_PARENT else LayoutParams.WRAP_CONTENT, Gravity.BOTTOM).apply {
                    if (!cover) setMargins(px(8), 0, px(8), px(8))
                },
            )
        }
    }

    private fun tall(v: View, w: Int): Int {
        v.measure(w, MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED))
        return v.measuredHeight
    }

    fun layOut(width: Int, minHeight: Int) {
        val w = MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY)
        measure(w, MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED))
        val h = maxOf(page.measuredHeight, if (cover) tall(card, w) else if (covered) card.measuredHeight + px(60) else 0, minHeight).coerceAtMost(px(8000))
        measure(w, MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY))
        layout(0, 0, width, h)
    }
}

private fun fastPng(pixels: IntArray, w: Int, h: Int): ByteArray {
    val line = w * 3
    val raw = ByteArray((line + 1) * h)
    var at = 0
    for (y in 0 until h) {
        raw[at++] = 2
        val row = y * w
        for (x in 0 until w) {
            val p = pixels[row + x]
            val up = if (y > 0) pixels[row - w + x] else 0
            raw[at++] = ((p shr 16 and 255) - (up shr 16 and 255)).toByte()
            raw[at++] = ((p shr 8 and 255) - (up shr 8 and 255)).toByte()
            raw[at++] = ((p and 255) - (up and 255)).toByte()
        }
    }
    val packer = Deflater(Deflater.BEST_SPEED)
    packer.setInput(raw)
    packer.finish()
    val body = ByteArrayOutputStream(raw.size / 16 + 1024)
    val buf = ByteArray(1 shl 16)
    while (!packer.finished()) body.write(buf, 0, packer.deflate(buf))
    packer.end()
    val bytes = ByteArrayOutputStream(body.size() + 64)
    val out = DataOutputStream(bytes)
    out.write(byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A))
    fun chunk(type: String, data: ByteArray) {
        val name = type.toByteArray()
        out.writeInt(data.size)
        out.write(name)
        out.write(data)
        out.writeInt(CRC32().apply { update(name); update(data) }.value.toInt())
    }
    chunk("IHDR", ByteArrayOutputStream().also { DataOutputStream(it).apply { writeInt(w); writeInt(h); write(byteArrayOf(8, 2, 0, 0, 0)) } }.toByteArray())
    chunk("IDAT", body.toByteArray())
    chunk("IEND", ByteArray(0))
    return bytes.toByteArray()
}

class MatchHostActivity : Activity() {
    private lateinit var container: FrameLayout
    private var server: ServerSocket? = null
    private val encoders = Executors.newFixedThreadPool(2) { Thread(it).apply { isDaemon = true } }
    private val lastActiveMs = AtomicLong(System.currentTimeMillis())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        container = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        val status = TextView(this).apply {
            text = "Match Host (apksim) ready"
            setTextColor(Color.LTGRAY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            gravity = Gravity.CENTER
        }
        container.addView(status, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(container)
        startHttpServer()
    }

    override fun onDestroy() {
        runCatching { server?.close() }
        super.onDestroy()
    }

    private fun configuredContext(dark: Boolean, big: Boolean, rtl: Boolean, localeTag: String): Context {
        val cfg = Configuration(resources.configuration)
        cfg.fontScale = if (big) 2f else 1f
        cfg.uiMode = (cfg.uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or
            (if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO)
        val loc = Locale.forLanguageTag(localeTag)
        cfg.setLocale(loc)
        cfg.setLayoutDirection(if (rtl) Locale("ar") else loc)
        return createConfigurationContext(cfg)
    }

    private fun buildTheme(look: Look?, colors: Map<String, String>, dark: Boolean): MVTheme {
        val theme = MVTheme.bundle(colors, dark)
        val art = HashMap<String, Path?>()
        if (look != null) {
            val c = (if (dark) look.dark else look.light).mapValues { Color.parseColor(it.value) }
            val white = Color.WHITE
            val inverse = c["inverse-ink"] ?: white
            theme.tones = buildMap {
                putAll(c)
                for ((name, from) in listOf("background" to "bg", "primary" to "ink", "secondary" to "dim", "accent" to "green", "greenInk" to "green-ink", "orange" to "orange-text")) {
                    c[from]?.let { if (name == "orange" || name !in c) put(name, it) }
                }
            }
            theme.fills = buildMap {
                for ((name, ink) in listOf("green" to (c["green-ink"] ?: white), "red" to white, "orange" to white, "amber" to inverse, "blue" to inverse, "ink" to inverse, "violet" to inverse, "slate" to inverse)) {
                    c[name]?.let { put(name, it to ink) }
                }
                this["green"]?.let { put("", it) }
            }
            theme.tint = c["green"]
            theme.applyStandardLooks()
            val weights = mapOf(400 to "regular", 500 to "medium", 600 to "semibold", 700 to "bold", 800 to "heavy")
            theme.textStyles = theme.textStyles + look.text.mapValues { (_, v) ->
                val s = v.jsonObject
                fun flag(k: String) = s[k]?.jsonPrimitive?.booleanOrNull == true
                MVTextStyle(s["size"]!!.jsonPrimitive.float, weights[s["weight"]!!.jsonPrimitive.int] ?: "regular", flag("mono"), flag("caps"), s["color"]?.jsonPrimitive?.contentOrNull, flag("digits"))
            }
        }
        theme.icon = { name ->
            art.getOrPut(name) { look?.art?.get(name)?.let(::drawing) } ?: MVIcons.path(name) ?: run { Audit.icons += name; null }
        }
        theme.imageLoader = { _, _ -> }
        return theme
    }

    private fun drawing(v: MatchVector): Path {
        val out = Path()
        for (p in v.p) {
            val shape = PathParser.createPathFromPathData(p.d) ?: continue
            if (p.fill != null) {
                out.addPath(shape)
                if (p.fillRule == "e") out.fillType = Path.FillType.EVEN_ODD
            }
            if (p.stroke != null) {
                out.addPath(Path().also { line ->
                    Paint().apply {
                        style = Paint.Style.STROKE
                        strokeWidth = (p.strokeWidth ?: 1.0).toFloat()
                        strokeCap = when (p.lineCap) { "r" -> Paint.Cap.ROUND; "s" -> Paint.Cap.SQUARE; else -> Paint.Cap.BUTT }
                        strokeJoin = when (p.lineJoin) { "r" -> Paint.Join.ROUND; "b" -> Paint.Join.BEVEL; else -> Paint.Join.MITER }
                    }.getFillPath(shape, line)
                })
            }
        }
        out.transform(Matrix().apply { setTranslate(-v.vb[0].toFloat(), -v.vb[1].toFloat()); postScale(24f / v.vb[2].toFloat(), 24f / v.vb[3].toFloat()) })
        return out
    }

    private fun installWords(strings: Map<String, String>, tag: String) {
        val locale = Locale.forLanguageTag(tag)
        Locale.setDefault(locale)
        val units = listOf("", "unit.km", "unit.mi", "unit.m", "unit.ft", "unit.kmh", "unit.mph", "unit.per_km", "unit.per_mi", "unit.percent")
        MVFormat.install(MVLocale(
            tr = { key, args ->
                val words = strings[key] ?: key.also { if (strings.isNotEmpty()) Audit.keys += key }
                if (args.isEmpty()) words else runCatching { String.format(locale, words.replace(Regex("%(\\d+\\$)?@"), "%$1s"), *args) }.getOrDefault(words)
            },
            hasKey = { it in strings },
            locale = { locale },
            formatTime = { ms -> java.time.format.DateTimeFormatter.ofLocalizedTime(java.time.format.FormatStyle.SHORT).withLocale(locale).format(java.time.Instant.ofEpochMilli(ms).atZone(java.time.ZoneId.systemDefault())) },
            unitKey = { units.getOrNull(it)?.takeIf { key -> key in strings } },
            isPercentUnit = { it == 9 },
        ))
    }

    private fun handleRender(r: JsonObject, mountLive: Boolean): String {
        val t0 = System.currentTimeMillis()
        fun flag(k: String) = r[k]?.jsonPrimitive?.booleanOrNull == true
        fun mapStrings(o: JsonElement?) = (o as? JsonObject)?.mapValues { it.value.jsonPrimitive.content } ?: emptyMap()
        val look = (r["theme"] as? JsonObject)?.let { t ->
            val art = t["art"]?.let { MatchWireDecoder.decodeScreen("{\"v\":1,\"body\":[],\"vecs\":$it}").vecs } ?: emptyMap()
            Look(mapStrings(t["light"]), mapStrings(t["dark"]), t["text"]!!.jsonObject, mapStrings(t["icons"]).mapNotNull { (name, sf) -> if (sf.startsWith("asset:")) art[sf.removePrefix("asset:")]?.let { name to it } else null }.toMap())
        }
        val own = r["colors"] as? JsonObject
        fun colors(dark: Boolean) = mapStrings(own?.get(if (dark) "dark" else "light") ?: own?.get("light"))
        val width = r["width"]?.jsonPrimitive?.doubleOrNull?.toInt() ?: 390
        val minHeight = maxOf(120, r["minHeight"]?.jsonPrimitive?.doubleOrNull?.toInt() ?: 0)
        val big = flag("big")
        val rtl = flag("rtl")
        val localeTag = r["locale"]?.jsonPrimitive?.contentOrNull ?: "en"

        class Item(val name: String, val screen: MatchScreen, val dark: Boolean)
        val items = r["items"]!!.jsonArray.map { one ->
            val screen = MatchWireDecoder.decodeScreen(one.jsonObject["screen"].toString())
            val name = one.jsonObject["name"]!!.jsonPrimitive.content.replace(Regex("[^A-Za-z0-9_-]"), "_")
            val dark = when (screen.scheme) { "dark" -> true; "light" -> false; else -> r["dark"]?.jsonPrimitive?.booleanOrNull ?: true }
            Item(name, screen, dark)
        }

        val resultRef = AtomicReference<Result<JsonObject>>()
        val latch = CountDownLatch(1)
        runOnUiThread {
            resultRef.set(runCatching {
                installWords(mapStrings(r["strings"]), localeTag)
                val themes = HashMap<Pair<Boolean, String?>, MVTheme>()
                val ctxCache = HashMap<Boolean, Context>()
                val pending = ArrayList<Pair<Int, java.util.concurrent.Future<ByteArray>>>()
                val outItems = arrayOfNulls<JsonObject>(items.size)
                val issuesByIdx = arrayOfNulls<List<String>>(items.size)
                val dimsByIdx = arrayOfNulls<Pair<Int, Int>>(items.size)

                for ((idx, item) in items.withIndex()) {
                    val ctx = ctxCache.getOrPut(item.dark) { configuredContext(item.dark, big, rtl, localeTag) }
                    MV.invalidateMetrics()
                    val t = themes.getOrPut(item.dark to item.screen.tint) {
                        buildTheme(look, colors(item.dark), item.dark).also { th -> item.screen.tint?.let { MV.color(th, it) }?.let(th::wearTint) }
                    }
                    val view = ScreenView(ctx, item.screen, t, item.dark)
                    view.layoutDirection = if (rtl) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR
                    if (mountLive && idx == items.lastIndex) {
                        container.removeAllViews()
                        val scroll = ScrollView(ctx).apply { isFillViewport = true }
                        scroll.addView(view, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
                        container.addView(scroll, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                        issuesByIdx[idx] = emptyList()
                        dimsByIdx[idx] = px(width) to px(minHeight)
                    } else {
                        view.layOut(px(width), px(minHeight))
                        issuesByIdx[idx] = Audit.take(view)
                        val w = view.width
                        val h = view.height
                        dimsByIdx[idx] = w to h
                        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                        view.draw(Canvas(bmp))
                        val pixels = IntArray(w * h)
                        bmp.getPixels(pixels, 0, w, 0, 0, w, h)
                        bmp.recycle()
                        pending += idx to encoders.submit(Callable { fastPng(pixels, w, h) })
                    }
                }
                val encoded = HashMap<Int, String>()
                for ((idx, fut) in pending) {
                    encoded[idx] = Base64.encodeToString(fut.get(), Base64.NO_WRAP)
                }
                for (idx in items.indices) {
                    val (w, h) = dimsByIdx[idx]!!
                    outItems[idx] = buildJsonObject {
                        put("name", items[idx].name)
                        put("width", w)
                        put("height", h)
                        put("issues", JsonArray(issuesByIdx[idx].orEmpty().map(::JsonPrimitive)))
                        encoded[idx]?.let { put("pngBase64", it) }
                    }
                }
                buildJsonObject {
                    put("ok", true)
                    put("ms", System.currentTimeMillis() - t0)
                    put("items", JsonArray(outItems.map { it!! }))
                }
            })
            latch.countDown()
        }
        latch.await()
        val res = resultRef.get()
        return res.getOrElse { err ->
            buildJsonObject {
                put("ok", false)
                put("error", err.toString() + "\n" + err.stackTrace.take(8).joinToString("\n"))
            }
        }.toString()
    }

    private fun startHttpServer() {
        val port = System.getProperty("match.port")?.toIntOrNull() ?: 4597
        val idleMs = System.getProperty("match.idleMs")?.toLongOrNull() ?: 0L
        if (idleMs > 0L) {
            Thread({
                while (true) {
                    Thread.sleep(10_000)
                    if (System.currentTimeMillis() - lastActiveMs.get() > idleMs) {
                        runCatching { server?.close() }
                        Runtime.getRuntime().halt(0)
                    }
                }
            }, "match-idle-watch").apply { isDaemon = true }.start()
        }
        Thread({
            try {
                val ss = ServerSocket(port, 16, InetAddress.getByName("127.0.0.1"))
                server = ss
                android.util.Log.i("MatchHost", "LISTEN 127.0.0.1:$port")
                while (!ss.isClosed) {
                    val sock = try { ss.accept() } catch (_: Exception) { break }
                    Thread({ handleClient(sock) }, "match-http-req").apply { isDaemon = true }.start()
                }
            } catch (e: Exception) {
                android.util.Log.e("MatchHost", "HTTP server failed", e)
            }
        }, "match-http-accept").apply { isDaemon = true }.start()
    }

    private fun handleClient(sock: Socket) {
        lastActiveMs.set(System.currentTimeMillis())
        sock.use { s ->
            val inp = BufferedInputStream(s.getInputStream())
            fun readLine(): String? {
                val baos = ByteArrayOutputStream()
                while (true) {
                    val b = inp.read()
                    if (b == -1) return if (baos.size() == 0) null else baos.toString("UTF-8")
                    if (b == '\n'.code) break
                    if (b != '\r'.code) baos.write(b)
                }
                return baos.toString("UTF-8")
            }
            val reqLine = readLine() ?: return
            val parts = reqLine.split(' ')
            val method = parts.getOrNull(0) ?: return
            val path = parts.getOrNull(1) ?: "/"
            var contentLength = 0
            while (true) {
                val line = readLine() ?: break
                if (line.isEmpty()) break
                val colon = line.indexOf(':')
                if (colon > 0 && line.substring(0, colon).trim().equals("content-length", ignoreCase = true)) {
                    contentLength = line.substring(colon + 1).trim().toIntOrNull() ?: 0
                }
            }
            val bodyBytes = ByteArray(contentLength)
            var off = 0
            while (off < contentLength) {
                val n = inp.read(bodyBytes, off, contentLength - off)
                if (n <= 0) break
                off += n
            }
            val (status, respJson) = try {
                when {
                    method == "GET" && path == "/health" -> "200 OK" to """{"ok":true}"""
                    method == "POST" && path == "/quit" -> {
                        Thread({ Thread.sleep(50); runCatching { server?.close() }; Runtime.getRuntime().halt(0) }, "match-quit").start()
                        "200 OK" to """{"ok":true}"""
                    }
                    method == "POST" && path == "/render" -> {
                        val req = Json.parseToJsonElement(String(bodyBytes, Charsets.UTF_8)).jsonObject
                        "200 OK" to handleRender(req, mountLive = false)
                    }
                    method == "POST" && path == "/show" -> {
                        val req = Json.parseToJsonElement(String(bodyBytes, Charsets.UTF_8)).jsonObject
                        "200 OK" to handleRender(req, mountLive = true)
                    }
                    else -> "404 Not Found" to """{"ok":false,"error":"not found"}"""
                }
            } catch (e: Exception) {
                "500 Internal Server Error" to buildJsonObject {
                    put("ok", false)
                    put("error", e.toString())
                }.toString()
            }
            val respBytes = respJson.toByteArray(Charsets.UTF_8)
            val out = s.getOutputStream()
            out.write(("HTTP/1.1 $status\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${respBytes.size}\r\nConnection: close\r\n\r\n").toByteArray(Charsets.US_ASCII))
            out.write(respBytes)
            out.flush()
        }
    }
}
