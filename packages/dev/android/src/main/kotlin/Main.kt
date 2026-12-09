package devhost

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.use
import com.onlytrails.ui.i18n.I18n
import com.onlytrails.ui.match.MatchDialog
import com.onlytrails.ui.match.MatchHost
import com.onlytrails.ui.match.LocalMatchClipAudit
import com.onlytrails.ui.match.MatchClipAudit
import com.onlytrails.ui.match.MatchLeadView
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import com.onlytrails.ui.match.MatchFormat
import com.onlytrails.ui.match.MatchNodes
import com.onlytrails.ui.match.MatchPalettes
import com.onlytrails.ui.match.WithMatchColors
import com.onlytrails.ui.match.generated.MScreen
import com.onlytrails.ui.nav.NavGlass
import com.onlytrails.ui.theme.DarkColors
import com.onlytrails.ui.theme.LightColors
import com.onlytrails.ui.theme.LocalOT
import com.onlytrails.ui.theme.darkOTColors
import com.onlytrails.ui.theme.lightOTColors
import com.onlytrails.ui.theme.ot
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.jetbrains.skia.EncodedImageFormat
import java.io.File

// Renders <dir>/req.json with the real Compose renderer and writes
// <dir>/out/android/<seq>-<name>.png + done.json (same protocol as the iOS host).

private const val SCALE = 2f
private const val CANVAS_PX = 12000

private val host = MatchHost(onTap = { _, _ -> }, slot = { name ->
    Box(
        // Hugs its label like the web parity slot: a filling placeholder in a row
        // squeezes its siblings to nothing (the real slot content has its own size).
        Modifier.widthIn(min = 44.dp).heightIn(min = 44.dp).border(1.dp, Color.Gray, RoundedCornerShape(12.dp)).padding(horizontal = 10.dp),
        contentAlignment = Alignment.Center,
    ) { Text("slot: $name", fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = Color.Gray) }
})

@Composable
private fun Screen(screen: MScreen, width: Int, dark: Boolean, cockpit: Boolean, big: Boolean, rtl: Boolean, audit: MatchClipAudit? = null, onHeight: (Int) -> Unit) {
    CompositionLocalProvider(
        LocalMatchClipAudit provides audit,
        LocalOT provides (if (dark) darkOTColors else lightOTColors),
        LocalDensity provides Density(SCALE, if (big) 2f else 1f),
        LocalLayoutDirection provides (if (rtl) LayoutDirection.Rtl else LayoutDirection.Ltr),
    ) {
        androidx.compose.material3.MaterialTheme(colorScheme = if (dark || cockpit) DarkColors else LightColors) {
        WithMatchColors(if (cockpit) MatchPalettes.cockpit else MatchPalettes.page()) {
            Box(
                // A dialog is a window over the screen: room for it under a short one.
                Modifier.width(width.dp).wrapContentHeight().heightIn(min = if (screen.dialog != null) 560.dp else 0.dp)
                    .background(if (cockpit) NavGlass.sheetBg.copy(alpha = 1f) else ot.appBG)
                    .onSizeChanged { onHeight(it.height) }
                    .padding(16.dp),
            ) {
                Column {
                    // The host's bar (<Screen title onBack>), drawn as the app draws it.
                    if (screen.title != null || screen.backAction != null) {
                        androidx.compose.foundation.layout.Row(
                            Modifier.padding(bottom = 8.dp),
                            verticalAlignment = androidx.compose.ui.Alignment.CenterVertically,
                        ) {
                            if (screen.backAction != null) {
                                Box(Modifier.width(48.dp).heightIn(min = 48.dp), contentAlignment = androidx.compose.ui.Alignment.Center) {
                                    androidx.compose.material3.Icon(
                                        androidx.compose.material.icons.Icons.AutoMirrored.Filled.ArrowBack, null, tint = ot.ink,
                                    )
                                }
                            }
                            screen.title?.let {
                                androidx.compose.material3.Text(
                                    MatchFormat.text(it), fontSize = 20.sp,
                                    fontWeight = androidx.compose.ui.text.font.FontWeight.Bold, color = ot.ink, maxLines = 2,
                                )
                            }
                        }
                    }
                    MatchLeadView(screen.lead, host)
                    MatchNodes(screen.peek + screen.body, host, gap = 16.dp)
                    if (screen.foot.isNotEmpty()) {
                        Box(Modifier.padding(top = 16.dp)) { MatchNodes(screen.foot, host, gap = 10.dp) }
                    }
                }
                // The app's own dialog composable (an AlertDialog over the screen).
                screen.dialog?.let { MatchDialog(it, host) }
            }
        }
        }
    }
}

private fun renderPng(screen: MScreen, width: Int, dark: Boolean, cockpit: Boolean, big: Boolean, rtl: Boolean, audit: MatchClipAudit): ByteArray {
    val wPx = (width * SCALE).toInt()
    var h = 0
    ImageComposeScene(wPx, CANVAS_PX, Density(SCALE)) { Screen(screen, width, dark, cockpit, big, rtl) { h = it } }.use { it.render() }
    // Taller than the canvas: what runs past it is squeezed to fit, which reads
    // as clipping but is the host's limit, not the screen's.
    val img = ImageComposeScene(wPx, h.coerceAtLeast(1), Density(SCALE)) { Screen(screen, width, dark, cockpit, big, rtl, audit.takeIf { h < CANVAS_PX }) {} }.use { it.render() }
    return img.encodeToData(EncodedImageFormat.PNG)!!.bytes
}

fun main(args: Array<String>) {
    val dir = File(args[args.indexOf("--dir") + 1])
    val repo = File(args[args.indexOf("--repo") + 1])
    I18n.load(File(repo, "Shared/i18n/catalog.json"))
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
        // What each screen cut off by accident (MatchClipAudit), by file.
        val issues = mutableListOf<Pair<String, List<String>>>()
        var error: String? = null
        try {
            I18n.code = r["locale"]?.jsonPrimitive?.content ?: "en"
            val width = r["width"]?.jsonPrimitive?.doubleOrNull?.toInt() ?: 390
            val dark = r["dark"]?.jsonPrimitive?.booleanOrNull ?: false
            val big = r["big"]?.jsonPrimitive?.booleanOrNull ?: false
            val rtl = r["rtl"]?.jsonPrimitive?.booleanOrNull ?: false
            val cockpit = r["colors"]?.jsonPrimitive?.content == "cockpit"
            java.util.Locale.setDefault(I18n.locale)
            for (item in r["items"]!!.jsonArray) {
                val o = item.jsonObject
                val name = o["name"]!!.jsonPrimitive.content.replace(Regex("[^A-Za-z0-9_-]"), "_")
                val screen = MScreen.parse(o["screen"] as JsonObject)
                val audit = MatchClipAudit(SCALE)
                File(out, "$seq-$name.png").writeBytes(renderPng(screen, width, dark, cockpit, big, rtl, audit))
                files += "$seq-$name.png"
                if (audit.issues.isNotEmpty()) issues += "$seq-$name.png" to audit.issues.toList()
            }
        } catch (e: Throwable) {
            error = e.toString() + "\n" + e.stackTrace.take(8).joinToString("\n")
        }
        val ms = System.currentTimeMillis() - t0
        val esc = { s: String -> kotlinx.serialization.json.JsonPrimitive(s).toString() }
        val done = "{\"seq\":$seq,\"ms\":$ms,\"files\":[" + files.joinToString(",") { esc(it) } + "]" +
            ",\"issues\":{" + issues.joinToString(",") { (f, l) -> esc(f) + ":[" + l.joinToString(",") { esc(it) } + "]" } + "}" +
            (error?.let { ",\"error\":" + esc(it) } ?: "") + "}"
        File(out, "done.json.tmp").writeText(done)
        File(out, "done.json.tmp").renameTo(File(out, "done.json"))
    }
}
