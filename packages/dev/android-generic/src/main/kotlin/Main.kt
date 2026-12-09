package devhost

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.use
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import match.MatchNodeView
import match.MatchRenderContext
import match.MatchScreen
import match.MatchStyle
import match.MatchWireDecoder
import org.jetbrains.skia.EncodedImageFormat
import java.io.File

// Renders <dir>/req.json with Match's own Compose renderer (MatchNodeView) and writes
// <dir>/out/android/<seq>-<name>.png + done.json: the protocol of dev/android's host, for apps with no renderer of their own.

private const val SCALE = 2f
private const val CANVAS_PX = 12000

@Composable
private fun Screen(screen: MatchScreen, width: Int, darkReq: Boolean, big: Boolean, rtl: Boolean, onHeight: (Int) -> Unit) {
    val dark = when (screen.scheme) { "light" -> false; "dark" -> true; else -> darkReq }
    val ctx = MatchRenderContext(vectors = screen.vecs, dark = dark)
    val ink = if (dark) Color.White else Color(0xFF111111)
    val bg = screen.bg?.let { MatchStyle.backdropBrush(it, dark) }
    CompositionLocalProvider(
        LocalDensity provides Density(SCALE, if (big) 2f else 1f),
        LocalLayoutDirection provides (if (rtl) LayoutDirection.Rtl else LayoutDirection.Ltr),
    ) {
        MaterialTheme(colorScheme = if (dark) darkColorScheme() else lightColorScheme()) {
            Box(
                Modifier.width(width.dp).wrapContentHeight().heightIn(min = if (screen.dialog != null) 560.dp else 0.dp)
                    .let { m -> if (bg != null) m.background(bg) else m.background(if (dark) Color(0xFF0B0C10) else Color(0xFFF2F2F7)) }
                    .onSizeChanged { onHeight(it.height) }
                    .padding(16.dp),
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    // The host's bar (<Screen title onBack>), drawn as a plain app bar would.
                    if (screen.title != null || screen.backAction != null) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (screen.backAction != null) Icon(Icons.AutoMirrored.Filled.ArrowBack, null, tint = ink, modifier = Modifier.padding(end = 12.dp))
                            screen.title?.let { Text(it.renderedString, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = ink, maxLines = 2) }
                        }
                    }
                    screen.lead?.let { MatchNodeView(it, ctx) }
                    for (n in screen.head + screen.peek + screen.body) MatchNodeView(n, ctx)
                    for (n in screen.foot) MatchNodeView(n, ctx)
                }
                screen.dialog?.let { dlg ->
                    AlertDialog(
                        onDismissRequest = {},
                        title = { Text(dlg.title.renderedString) },
                        text = dlg.body?.let { { Text(it.renderedString) } },
                        confirmButton = { dlg.actions.firstOrNull()?.let { a -> TextButton(onClick = {}) { Text(a.label?.renderedString ?: "OK") } } },
                    )
                }
            }
        }
    }
}

private fun renderPng(screen: MatchScreen, width: Int, dark: Boolean, big: Boolean, rtl: Boolean): ByteArray {
    val wPx = (width * SCALE).toInt()
    var h = 0
    ImageComposeScene(wPx, CANVAS_PX, Density(SCALE)) { Screen(screen, width, dark, big, rtl) { h = it } }.use { it.render() }
    val img = ImageComposeScene(wPx, h.coerceAtLeast(1), Density(SCALE)) { Screen(screen, width, dark, big, rtl) {} }.use { it.render() }
    return img.encodeToData(EncodedImageFormat.PNG)!!.bytes
}

fun main(args: Array<String>) {
    val dir = File(args[args.indexOf("--dir") + 1])
    File(dir, "android.pid").writeText(ProcessHandle.current().pid().toString())
    val out = File(dir, "out/android").apply { mkdirs() }
    var last = -1
    var lastUse = System.currentTimeMillis()
    while (true) {
        val req = File(dir, "req.json")
        val r = runCatching { Json.parseToJsonElement(req.readText()).jsonObject }.getOrNull()
        val seq = r?.get("seq")?.jsonPrimitive?.intOrNull
        if (r == null || seq == null || seq == last) {
            if (System.currentTimeMillis() - lastUse > 7_200_000) return
            Thread.sleep(25); continue
        }
        last = seq; lastUse = System.currentTimeMillis()
        val t0 = System.currentTimeMillis()
        val files = mutableListOf<String>()
        var error: String? = null
        try {
            val width = r["width"]?.jsonPrimitive?.doubleOrNull?.toInt() ?: 390
            val dark = r["dark"]?.jsonPrimitive?.booleanOrNull ?: false
            val big = r["big"]?.jsonPrimitive?.booleanOrNull ?: false
            val rtl = r["rtl"]?.jsonPrimitive?.booleanOrNull ?: false
            for (item in r["items"]!!.jsonArray) {
                val o = item.jsonObject
                val name = o["name"]!!.jsonPrimitive.content.replace(Regex("[^A-Za-z0-9_-]"), "_")
                val screen = MatchWireDecoder.decodeScreen(o["screen"].toString())
                File(out, "$seq-$name.png").writeBytes(renderPng(screen, width, dark, big, rtl))
                files += "$seq-$name.png"
            }
        } catch (e: Throwable) {
            error = e.toString() + "\n" + e.stackTrace.take(8).joinToString("\n")
        }
        val ms = System.currentTimeMillis() - t0
        val esc = { s: String -> kotlinx.serialization.json.JsonPrimitive(s).toString() }
        val done = "{\"seq\":$seq,\"ms\":$ms,\"files\":[" + files.joinToString(",") { esc(it) } + "],\"issues\":{}" +
            (error?.let { ",\"error\":" + esc(it) } ?: "") + "}"
        File(out, "done.json.tmp").writeText(done)
        File(out, "done.json.tmp").renameTo(File(out, "done.json"))
    }
}
