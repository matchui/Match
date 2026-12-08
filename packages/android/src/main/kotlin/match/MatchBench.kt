package match

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.use
import java.io.File
import kotlin.math.max
import kotlin.math.min

// Real Jetpack Compose headless benchmark (ImageComposeScene 390x844 @2x, Skia draw included).
// Compares Match Compose renderer across 8 real MatchApps screens vs Native Hand-Written Compose.

private fun percentile(sorted: List<Double>, p: Double): Double {
    if (sorted.isEmpty()) return 0.0
    val idx = min(sorted.size - 1, max(0, ((sorted.size - 1) * p).toInt()))
    return sorted[idx]
}

private fun countNodes(nodes: List<MatchNode>): Int {
    var total = 0
    for (n in nodes) {
        total += 1
        when (val k = n.kind) {
            is MatchNodeKind.Stack -> total += countNodes(k.v.children.orEmpty())
            is MatchNodeKind.Row -> total += countNodes(k.v.children.orEmpty())
            is MatchNodeKind.ListNode -> total += countNodes(k.v.children.orEmpty())
            is MatchNodeKind.Button -> total += countNodes(k.v.children.orEmpty())
            is MatchNodeKind.Chart -> total += countNodes(k.v.children.orEmpty())
            else -> Unit
        }
    }
    return total
}

private fun screenNodeCount(s: MatchScreen): Int =
    countNodes(s.peek) + countNodes(s.body) + countNodes(s.foot) + countNodes(s.head)

// MARK: - Native Hand-Written Jetpack Compose Reference (18-row Telegram-like chat list, ~180 composables)

@Immutable
private data class NativeChatRow(
    val id: Int,
    val initials: String,
    val hue: Float,
    val name: String,
    val time: String,
    val preview: String,
    val unread: Int,
)

@Composable
private fun NativeComposeChatListScreen(rows: List<NativeChatRow>) {
    LazyColumn(
        modifier = Modifier.fillMaxSize().background(Color(0xFF0B0C10)),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "header") {
            Row(
                modifier = Modifier.fillMaxWidth().padding(bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("Chats", fontSize = 28.sp, fontWeight = FontWeight.Bold, color = Color.White)
                Icon(Icons.Filled.Edit, null, tint = Color(0xFF0A84FF), modifier = Modifier.size(20.dp))
            }
        }
        items(rows, key = { it.id }) { row ->
            Column {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(
                        modifier = Modifier.size(48.dp).background(Color.hsv(row.hue, 0.58f, 0.52f), CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(row.initials, color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    }
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(row.name, color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(row.time, color = Color(0xFF98989F), fontSize = 12.sp)
                        }
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text(row.preview, color = Color(0xFF98989F), fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                            if (row.unread > 0) {
                                Box(
                                    modifier = Modifier.background(Color(0xFF0A84FF), RoundedCornerShape(999.dp)).padding(horizontal = 7.dp, vertical = 2.dp),
                                ) {
                                    Text("${row.unread}", color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                        }
                    }
                }
                HorizontalDivider(color = Color.White.copy(alpha = 0.1f))
            }
        }
    }
}

private fun makeNativeRows(offset: Int = 0): List<NativeChatRow> = (0 until 18).map { i ->
    val k = i + offset
    NativeChatRow(
        id = i,
        initials = listOf("AN", "MK", "JL", "SR", "DP", "TC")[k % 6],
        hue = ((k * 47) % 360).toFloat(),
        name = listOf("Anna Lin", "Marcus K.", "Design Team", "Sarah Reed", "David Park", "Trail Club")[k % 6] + " ${i + 1}",
        time = "${9 + (k % 12)}:${10 + (k * 3) % 49}",
        preview = "Sounds good — let's sync right after lunch and ship the build.",
        unread = if (k % 3 == 0) (k % 5) + 1 else 0,
    )
}

fun main(args: Array<String>) {
    val dumpDir = File(args.getOrNull(0) ?: error("Usage: MatchBench <dumpDir>"))
    val apps = listOf("news", "podcasts", "luma", "telegram", "wise", "flighty", "demo", "showcase")
    val wPx = 780
    val hPx = 1688
    val density = Density(2f)

    // Warm up Compose + Skia JIT once
    run {
        val rows = makeNativeRows(0)
        repeat(6) {
            ImageComposeScene(wPx, hPx, density) { NativeComposeChatListScreen(rows) }.use { it.render() }
        }
    }

    println("app,nodes,decode_p50_us,mount_p50_ms,mount_p95_ms,switch_p50_ms,switch_p95_ms")

    for (app in apps) {
        val fileA = File(dumpDir, "${app}_A.json")
        val fileB = File(dumpDir, "${app}_B.json")
        if (!fileA.exists()) continue
        val rawA = fileA.readText()
        val rawB = if (fileB.exists()) fileB.readText() else rawA

        // Warmup decode
        repeat(8) { MatchWireDecoder.decodeScreen(rawA) }
        val decodeSamples = ArrayList<Double>(40)
        repeat(40) {
            val t0 = System.nanoTime()
            MatchWireDecoder.decodeScreen(rawA)
            decodeSamples.add((System.nanoTime() - t0) / 1_000.0)
        }
        decodeSamples.sort()

        val screenA = MatchWireDecoder.decodeScreen(rawA)
        val screenB = MatchWireDecoder.decodeScreen(rawB)
        val nodeCount = screenNodeCount(screenA)

        // Warmup mount
        repeat(3) {
            ImageComposeScene(wPx, hPx, density) { MatchScreenView(screenA) }.use { it.render() }
        }
        val mountSamples = ArrayList<Double>(15)
        repeat(15) {
            val t0 = System.nanoTime()
            ImageComposeScene(wPx, hPx, density) { MatchScreenView(screenA) }.use { it.render() }
            mountSamples.add((System.nanoTime() - t0) / 1_000_000.0)
        }
        mountSamples.sort()

        // Incremental switch (live scene recomposition + render)
        val switchSamples = ArrayList<Double>(20)
        var current by mutableStateOf(screenA)
        ImageComposeScene(wPx, hPx, density) { MatchScreenView(current) }.use { scene ->
            scene.render()
            repeat(4) { i ->
                current = if (i % 2 == 0) screenB else screenA
                scene.render()
            }
            repeat(20) { i ->
                val next = if (i % 2 == 0) screenB else screenA
                val t0 = System.nanoTime()
                current = next
                scene.render()
                switchSamples.add((System.nanoTime() - t0) / 1_000_000.0)
            }
        }
        switchSamples.sort()

        println(
            String.format(
                "%s,%d,%.1f,%.2f,%.2f,%.2f,%.2f",
                app, nodeCount,
                percentile(decodeSamples, 0.50),
                percentile(mountSamples, 0.50),
                percentile(mountSamples, 0.95),
                percentile(switchSamples, 0.50),
                percentile(switchSamples, 0.95),
            )
        )
    }

    // Native Hand-Written Jetpack Compose Reference (18-row chat list)
    val rowsA = makeNativeRows(0)
    val rowsB = makeNativeRows(3)
    val nativeMount = ArrayList<Double>(15)
    repeat(15) {
        val t0 = System.nanoTime()
        ImageComposeScene(wPx, hPx, density) { NativeComposeChatListScreen(rowsA) }.use { it.render() }
        nativeMount.add((System.nanoTime() - t0) / 1_000_000.0)
    }
    nativeMount.sort()

    val nativeSwitch = ArrayList<Double>(20)
    var curRows by mutableStateOf(rowsA)
    ImageComposeScene(wPx, hPx, density) { NativeComposeChatListScreen(curRows) }.use { scene ->
        scene.render()
        repeat(20) { i ->
            val next = if (i % 2 == 0) rowsB else rowsA
            val t0 = System.nanoTime()
            curRows = next
            scene.render()
            nativeSwitch.add((System.nanoTime() - t0) / 1_000_000.0)
        }
    }
    nativeSwitch.sort()

    println(
        String.format(
            "NATIVE_COMPOSE_CHATLIST,180,0.0,%.2f,%.2f,%.2f,%.2f",
            percentile(nativeMount, 0.50),
            percentile(nativeMount, 0.95),
            percentile(nativeSwitch, 0.50),
            percentile(nativeSwitch, 0.95),
        )
    )
}
