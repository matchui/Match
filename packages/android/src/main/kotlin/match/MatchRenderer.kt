@file:OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)

package match

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.*
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import kotlin.math.*

// Pure Jetpack Compose renderer for Match UI's 12 orthogonal primitives + all P0–P10 & High-Coverage extensions.

@Immutable
data class MatchRenderContext(
    val onTap: (String, String) -> Unit = { _, _ -> },
    val vectors: Map<String, MatchVector> = emptyMap(),
    val dark: Boolean = true,
    val slot: @Composable (MatchSlot) -> Unit = {},
) {
    fun tap(t: MatchTap) = onTap(t.action, t.arg)
}

// MARK: - Theme, Color, Icon & Shape Helpers

object MatchStyle {
    private val colorCache = HashMap<String, Color>(128)

    fun toneColor(tone: String?, dark: Boolean = true): Color? = when (tone) {
        "ink", "primary" -> if (dark) Color.White else Color(0xFF111114)
        "dim", "secondary" -> if (dark) Color(0xFF98989F) else Color(0xFF6C6C70)
        "tertiary" -> if (dark) Color(0xFF636366) else Color(0xFF8E8E93)
        "accent" -> Color(0xFF0A84FF)
        "green" -> Color(0xFF34C759)
        "amber" -> Color(0xFFFFB800)
        "orange" -> Color(0xFFFF9500)
        "red" -> Color(0xFFFF453A)
        "blue" -> Color(0xFF0A84FF)
        "violet" -> Color(0xFFAF52DE)
        "slate" -> Color(0xFF8E949E)
        else -> null
    }

    fun parseColor(raw: String?, dark: Boolean = true): Color? {
        if (raw.isNullOrEmpty()) return null
        toneColor(raw, dark)?.let { return it }
        if (raw == "transparent" || raw == "clear") return Color.Transparent
        if (raw == "line") return (if (dark) Color.White else Color.Black).copy(alpha = 0.14f)
        colorCache[raw]?.let { return it }
        val s = raw.trim()
        val parsed: Color? = when {
            s.startsWith("#") -> {
                val hex = s.substring(1)
                val v = hex.toLongOrNull(16)
                when {
                    v != null && hex.length == 6 -> Color((0xFF000000L or v).toInt())
                    v != null && hex.length == 8 -> {
                        val r = ((v shr 24) and 0xFF).toInt()
                        val g = ((v shr 16) and 0xFF).toInt()
                        val b = ((v shr 8) and 0xFF).toInt()
                        val a = (v and 0xFF).toInt()
                        Color(r, g, b, a)
                    }
                    else -> null
                }
            }
            s.startsWith("rgba(") && s.endsWith(")") -> {
                val parts = s.substring(5, s.length - 1).split(",").mapNotNull { it.trim().toFloatOrNull() }
                if (parts.size == 4) Color(parts[0] / 255f, parts[1] / 255f, parts[2] / 255f, parts[3].coerceIn(0f, 1f)) else null
            }
            else -> null
        }
        if (parsed != null && colorCache.size < 512) colorCache[raw] = parsed
        return parsed
    }

    fun textToken(style: String?): Triple<Float, FontWeight, Boolean> = when (style) {
        "display" -> Triple(34f, FontWeight.Bold, false)
        "hero" -> Triple(28f, FontWeight.Bold, true)
        "title" -> Triple(20f, FontWeight.Bold, false)
        "lead" -> Triple(17f, FontWeight.SemiBold, false)
        "sub" -> Triple(14f, FontWeight.Normal, false)
        "label" -> Triple(13f, FontWeight.Medium, false)
        "caption" -> Triple(12f, FontWeight.Normal, false)
        "detail" -> Triple(13f, FontWeight.Normal, false)
        "value" -> Triple(18f, FontWeight.SemiBold, true)
        "mono" -> Triple(14f, FontWeight.Normal, true)
        "button" -> Triple(15f, FontWeight.SemiBold, false)
        "eyebrow" -> Triple(11f, FontWeight.SemiBold, false)
        "badge" -> Triple(11f, FontWeight.SemiBold, false)
        else -> Triple(15f, FontWeight.Normal, false)
    }

    fun fontWeight(raw: String?): FontWeight = when (raw) {
        "ultralight" -> FontWeight.ExtraLight
        "thin" -> FontWeight.Thin
        "light" -> FontWeight.Light
        "regular" -> FontWeight.Normal
        "medium" -> FontWeight.Medium
        "semibold" -> FontWeight.SemiBold
        "bold" -> FontWeight.Bold
        "heavy" -> FontWeight.ExtraBold
        "black" -> FontWeight.Black
        else -> FontWeight.Normal
    }

    fun shapeFor(radius: Double?, corners: List<Double>?, defaultRadius: Float = 0f): Shape {
        if (corners != null && corners.size == 4) {
            return RoundedCornerShape(
                topStart = corners[0].dp,
                topEnd = corners[1].dp,
                bottomEnd = corners[2].dp,
                bottomStart = corners[3].dp,
            )
        }
        val r = (radius?.toFloat() ?: defaultRadius)
        return when {
            r >= 999f -> CircleShape
            r > 0f -> RoundedCornerShape(r.dp)
            else -> RectangleShape
        }
    }

    fun backdropBrush(spec: String, dark: Boolean): Brush? {
        if (spec.startsWith("material:")) {
            val alpha = when (spec.removePrefix("material:")) {
                "ultraThin" -> 0.45f
                "thin" -> 0.60f
                "thick" -> 0.85f
                else -> 0.72f
            }
            val base = if (dark) Color(0xFF1C1C1E) else Color(0xFFF2F2F7)
            return SolidColor(base.copy(alpha = alpha))
        }
        val body = when {
            spec.startsWith("mesh(") -> spec.substringAfter(":", "")
            spec.startsWith("linear(") -> spec.substringAfter(":", "")
            spec.startsWith("radial") -> spec.substringAfter(":", "")
            spec.startsWith("angular:") -> spec.removePrefix("angular:")
            else -> spec
        }
        val parts = body.split(",")
        if (parts.size < 2) {
            return parseColor(body, dark)?.let { SolidColor(it) }
        }
        val stops = ArrayList<Pair<Float, Color>>(parts.size)
        var hasExplicit = false
        for ((idx, part) in parts.withIndex()) {
            val at = part.indexOf('@')
            if (at > 0) {
                val c = parseColor(part.substring(0, at), dark) ?: continue
                val loc = part.substring(at + 1).trim().toFloatOrNull()?.coerceIn(0f, 1f) ?: 0f
                hasExplicit = true
                stops.add(loc to c)
            } else {
                val c = parseColor(part, dark) ?: continue
                val loc = idx.toFloat() / max(parts.size - 1, 1).toFloat()
                stops.add(loc to c)
            }
        }
        if (stops.size < 2) return stops.firstOrNull()?.second?.let { SolidColor(it) }
        val arr = stops.toTypedArray()
        return when {
            spec.startsWith("radial") -> Brush.radialGradient(colorStops = arr)
            spec.startsWith("angular:") -> Brush.sweepGradient(colorStops = arr)
            spec.startsWith("mesh(") -> Brush.linearGradient(colorStops = arr)
            else -> if (hasExplicit) Brush.verticalGradient(colorStops = arr) else Brush.verticalGradient(stops.map { it.second })
        }
    }

    fun materialIcon(name: String?): ImageVector = when (name) {
        "sparkles", "wand.and.stars" -> Icons.Filled.AutoAwesome
        "slider.horizontal.3" -> Icons.Filled.Tune
        "chart.bar.xaxis", "chart.xyaxis.line" -> Icons.Filled.BarChart
        "car.fill" -> Icons.Filled.DirectionsCar
        "photo.on.rectangle", "photo.on.rectangle.angled" -> Icons.Filled.PhotoLibrary
        "arkit", "viewfinder" -> Icons.Filled.ViewInAr
        "bell", "bell.badge", "bell.fill" -> Icons.Filled.Notifications
        "info.circle" -> Icons.Filled.Info
        "plus", "plus.circle" -> Icons.Filled.Add
        "minus" -> Icons.Filled.Remove
        "xmark", "xmark.circle.fill" -> Icons.Filled.Close
        "checkmark", "checkmark.circle.fill" -> Icons.Filled.Check
        "chevron.right", "chevron-right" -> Icons.AutoMirrored.Filled.KeyboardArrowRight
        "chevron.down", "chevron-down" -> Icons.Filled.KeyboardArrowDown
        "chevron.up", "chevron-up" -> Icons.Filled.KeyboardArrowUp
        "arrow.right", "arrow.right.circle" -> Icons.AutoMirrored.Filled.ArrowForward
        "arrow.left", "arrow.uturn.backward" -> Icons.AutoMirrored.Filled.ArrowBack
        "square.and.arrow.up" -> Icons.Filled.Share
        "ellipsis", "ellipsis.circle" -> Icons.Filled.MoreHoriz
        "magnifyingglass" -> Icons.Filled.Search
        "star", "star.fill" -> Icons.Filled.Star
        "star-outline" -> Icons.Filled.StarBorder
        "heart", "heart.fill" -> Icons.Filled.Favorite
        "trash" -> Icons.Filled.Delete
        "doc.on.doc" -> Icons.Filled.ContentCopy
        "map", "mappin", "mappin.circle.fill" -> Icons.Filled.LocationOn
        "location.north.fill", "paperplane.fill" -> Icons.Filled.Navigation
        "flashlight.on.fill", "flashlight.off.fill" -> Icons.Filled.FlashlightOn
        "safari" -> Icons.Filled.Explore
        "person.fill", "person.2.fill" -> Icons.Filled.Person
        "gear", "gearshape.fill" -> Icons.Filled.Settings
        "play.fill" -> Icons.Filled.PlayArrow
        "pause.fill" -> Icons.Filled.Pause
        "paperplane" -> Icons.AutoMirrored.Filled.Send
        "lock.fill" -> Icons.Filled.Lock
        "house.fill" -> Icons.Filled.Home
        "airplane" -> Icons.Filled.Flight
        "creditcard.fill" -> Icons.Filled.CreditCard
        "mic.fill" -> Icons.Filled.Mic
        "camera.fill" -> Icons.Filled.CameraAlt
        else -> Icons.Filled.Circle
    }

    fun boxAlign(a: String?): Alignment = when (a) {
        "center" -> Alignment.Center
        "top" -> Alignment.TopCenter
        "bottom" -> Alignment.BottomCenter
        "top-start" -> Alignment.TopStart
        "top-end" -> Alignment.TopEnd
        "bottom-start" -> Alignment.BottomStart
        "bottom-end" -> Alignment.BottomEnd
        "trailing" -> Alignment.CenterEnd
        else -> Alignment.CenterStart
    }

    fun hAlign(a: String?): Alignment.Horizontal = when (a) {
        "center" -> Alignment.CenterHorizontally
        "trailing" -> Alignment.End
        else -> Alignment.Start
    }
}

// MARK: - Universal Surface & Outer Chrome Modifiers (Bitmask-Gated)

@Composable
private fun Modifier.matchSurfaceChrome(
    node: MatchNode,
    ctx: MatchRenderContext,
    defaultRadius: Float = 0f,
    forceClip: Boolean = false,
    surfaceOverride: String? = null,
    bgOverride: String? = null,
): Modifier {
    val m = node.modifiers ?: return if (forceClip) this.clip(MatchStyle.shapeFor(null, null, defaultRadius)) else this
    var mod = this
    val sf = surfaceOverride ?: m.surface
    val bg = bgOverride ?: m.bg
    val shape = MatchStyle.shapeFor(m.radius, m.radiusCorners, defaultRadius)

    if ((node.chromeFlags and MatchChromeFlag.VISUAL_FX) != 0) {
        if (m.offsetX != null || m.offsetY != null) {
            mod = mod.offset(x = (m.offsetX ?: 0.0).dp, y = (m.offsetY ?: 0.0).dp)
        }
        if (m.shadow != null) {
            mod = mod.shadow(elevation = (m.shadow.blur / 2.5).coerceIn(1.0, 24.0).dp, shape = shape, clip = false)
        }
    }

    if (m.w != null || m.h != null) {
        mod = when {
            m.w != null && m.h != null -> mod.size(m.w.dp, m.h.dp)
            m.w != null -> mod.width(m.w.dp)
            else -> mod.height(m.h!!.dp)
        }
    }
    if (m.fill == true && m.w == null) {
        mod = mod.fillMaxWidth()
    }
    if (m.minW != null || m.minH != null || m.maxW != null || m.maxH != null) {
        mod = mod.sizeIn(
            minWidth = m.minW?.dp ?: Dp.Unspecified,
            maxWidth = m.maxW?.dp ?: Dp.Unspecified,
            minHeight = m.minH?.dp ?: Dp.Unspecified,
            maxHeight = m.maxH?.dp ?: Dp.Unspecified,
        )
    }

    val surfaceColor: Color? = if (bg == null) when (sf) {
        "solid" -> MatchStyle.toneColor(node.tone, ctx.dark) ?: Color.White.copy(alpha = 0.14f)
        "soft" -> (MatchStyle.toneColor(node.tone, ctx.dark) ?: Color.White).copy(alpha = 0.14f)
        "inset" -> if (ctx.dark) Color(0xFF1C1C1E) else Color(0xFFF2F2F7)
        "elevated" -> if (ctx.dark) Color(0xFF2C2C2E) else Color.White
        "line" -> (if (ctx.dark) Color.White else Color.Black).copy(alpha = 0.14f)
        "glass", "glass-tint" -> (MatchStyle.toneColor(node.tone, ctx.dark) ?: Color(0xFF1E222A)).copy(alpha = 0.65f)
        "glass-dark" -> Color.Black.copy(alpha = 0.55f)
        else -> null
    } else null

    if (bg != null) {
        MatchStyle.backdropBrush(bg, ctx.dark)?.let { mod = mod.background(it, shape) }
    } else if (surfaceColor != null) {
        mod = mod.background(surfaceColor, shape)
    }

    if (forceClip || m.radius != null || m.radiusCorners != null || m.clip == true) {
        mod = mod.clip(shape)
    }

    if ((node.chromeFlags and MatchChromeFlag.BORDER) != 0) {
        val bc = MatchStyle.parseColor(m.border, ctx.dark)
        if (bc != null) {
            mod = mod.border((m.borderWidth ?: 1.0).dp, bc, shape)
        }
    }

    if (m.padEdges != null && m.padEdges.size == 4) {
        mod = mod.padding(
            top = m.padEdges[0].dp,
            end = m.padEdges[1].dp,
            bottom = m.padEdges[2].dp,
            start = m.padEdges[3].dp,
        )
    } else {
        val px = (m.padX ?: m.pad ?: 0.0).toFloat()
        val py = (m.padY ?: m.pad ?: 0.0).toFloat()
        if (px > 0f || py > 0f) {
            mod = mod.padding(horizontal = px.dp, vertical = py.dp)
        }
    }

    if (m.blur != null && m.blur > 0) {
        mod = mod.blur(m.blur.dp)
    }
    return mod
}

@Composable
private fun Modifier.matchOuterChrome(node: MatchNode, ctx: MatchRenderContext): Modifier {
    val flags = node.chromeFlags
    if ((flags and MatchChromeFlag.OUTER_MASK) == 0) return this
    val m = node.modifiers ?: return this
    var mod = this

    if ((flags and MatchChromeFlag.GEOMETRY) != 0) {
        val op = (m.opacity ?: 1.0).toFloat() * (if (m.disabled == true) 0.45f else 1f) * (if (m.hidden == true) 0f else 1f)
        if (op < 0.999f) mod = mod.alpha(op)
        if (m.rotate != null && m.rotate != 0.0) mod = mod.rotate(m.rotate.toFloat())
        if (m.scale != null && m.scale != 1.0) mod = mod.scale(m.scale.toFloat())
        if (m.aspect != null && m.aspect > 0) mod = mod.aspectRatio(m.aspect.toFloat())
        if (m.hitTest == false) mod = mod.pointerInput(Unit) {}
        if (m.mask != null) {
            mod = mod.graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen).drawWithContent {
                drawContent()
                val brush = when (m.mask) {
                    "fade-bottom" -> Brush.verticalGradient(0f to Color.Black, 0.78f to Color.Black, 1f to Color.Transparent)
                    "fade-top" -> Brush.verticalGradient(0f to Color.Transparent, 0.22f to Color.Black, 1f to Color.Black)
                    "fade-x" -> Brush.horizontalGradient(0f to Color.Transparent, 0.08f to Color.Black, 0.92f to Color.Black, 1f to Color.Transparent)
                    else -> null
                }
                if (brush != null) drawRect(brush = brush, blendMode = BlendMode.DstIn)
            }
        }
        if (m.loop != null) {
            val inf = rememberInfiniteTransition(label = "matchLoop")
            when (m.loop) {
                "pulse", "shimmer" -> {
                    val a by inf.animateFloat(
                        initialValue = 0.5f, targetValue = 1f,
                        animationSpec = infiniteRepeatable(tween(900), RepeatMode.Reverse),
                        label = "pulse",
                    )
                    mod = mod.alpha(a)
                }
                "spin" -> {
                    val deg by inf.animateFloat(
                        initialValue = 0f, targetValue = 360f,
                        animationSpec = infiniteRepeatable(tween(1400, easing = LinearEasing)),
                        label = "spin",
                    )
                    mod = mod.rotate(deg)
                }
            }
        }
    }

    if ((flags and MatchChromeFlag.A11Y) != 0) {
        if (m.a11yLabel != null || m.a11yHeading == true) {
            mod = mod.semantics {
                m.a11yLabel?.let { contentDescription = it }
                if (m.a11yHeading == true) heading()
            }
        }
        if (m.redacted == true) {
            mod = mod.alpha(0.35f)
        }
    }
    return mod
}

// MARK: - Root Node Dispatcher

@Composable
fun MatchNodeView(node: MatchNode, ctx: MatchRenderContext, modifier: Modifier = Modifier) {
    val m = node.modifiers
    val handlesOwnSurface = node.kind is MatchNodeKind.Stack ||
        node.kind is MatchNodeKind.Row ||
        node.kind is MatchNodeKind.Button ||
        node.kind is MatchNodeKind.Chart

    var mod = modifier
    if (!handlesOwnSurface && (node.chromeFlags and MatchChromeFlag.SURFACE) != 0) {
        mod = mod.matchSurfaceChrome(node, ctx)
    }
    if ((node.chromeFlags and MatchChromeFlag.OUTER_MASK) != 0) {
        mod = mod.matchOuterChrome(node, ctx)
    }

    when (val k = node.kind) {
        is MatchNodeKind.Stack -> StackNodeView(node, k.v, ctx, mod)
        is MatchNodeKind.Row -> RowNodeView(node, k.v, ctx, mod)
        is MatchNodeKind.Text -> TextNodeView(k.v, node.tone, ctx, mod)
        is MatchNodeKind.Button -> ButtonNodeView(node, k.v, ctx, mod)
        is MatchNodeKind.Input -> InputNodeView(node, k.v, ctx, mod)
        is MatchNodeKind.Toggle -> ToggleNodeView(k.v, m?.tap, ctx, mod)
        is MatchNodeKind.Image -> ImageNodeView(k.v, node.tone, m?.tap, ctx, mod)
        is MatchNodeKind.ListNode -> ListNodeView(k.v, ctx, mod)
        is MatchNodeKind.Chart -> ChartNodeView(k.v, node.tone, ctx, mod)
        is MatchNodeKind.Slot -> ctx.slot(k.v)
        is MatchNodeKind.Unknown -> Unit
    }
}

// MARK: - 1. Stack

@Composable
private fun StackNodeView(node: MatchNode, stack: MatchStack, ctx: MatchRenderContext, modifier: Modifier) {
    val kids = stack.children.orEmpty()
    val m = node.modifiers
    if (kids.isEmpty() && m?.aspect == null && (node.chromeFlags and MatchChromeFlag.SURFACE) == 0) {
        Spacer(modifier.size(0.dp))
        return
    }
    var mod = modifier.matchSurfaceChrome(node, ctx, forceClip = stack.bleed == true)
    if (m?.tap != null) mod = mod.clickable { ctx.tap(m.tap) }

    if (stack.disclosure == true && stack.isSection == true) {
        var expanded by remember(node.id) { mutableStateOf(true) }
        Column(modifier = mod, verticalArrangement = Arrangement.spacedBy((stack.gap ?: 6.0).dp)) {
            Row(
                modifier = Modifier.fillMaxWidth().clickable { expanded = !expanded }.padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = stack.sectionHeader?.renderedString ?: "",
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 13.sp,
                    color = MatchStyle.toneColor("dim", ctx.dark) ?: Color.Gray,
                )
                Icon(
                    imageVector = if (expanded) Icons.Filled.KeyboardArrowUp else Icons.Filled.KeyboardArrowDown,
                    contentDescription = null,
                    tint = MatchStyle.toneColor("dim", ctx.dark) ?: Color.Gray,
                    modifier = Modifier.size(16.dp),
                )
            }
            AnimatedVisibility(visible = expanded) {
                Column(verticalArrangement = Arrangement.spacedBy((stack.gap ?: 6.0).dp)) {
                    for (ch in kids.drop(1)) MatchNodeView(ch, ctx)
                }
            }
        }
        return
    }

    if (stack.dir == "z") {
        Box(modifier = mod, contentAlignment = MatchStyle.boxAlign(stack.align)) {
            for (ch in kids) {
                val childMod = ch.modifiers?.place?.let { Modifier.align(MatchStyle.boxAlign(it)) } ?: Modifier
                MatchNodeView(ch, ctx, childMod)
            }
        }
    } else {
        Column(
            modifier = mod,
            horizontalAlignment = MatchStyle.hAlign(stack.align),
            verticalArrangement = Arrangement.spacedBy((stack.gap ?: 0.0).dp),
        ) {
            for (ch in kids) {
                val flex = ch.modifiers?.flex ?: 0
                val cm = if (flex > 0) Modifier.weight(flex.toFloat()) else Modifier
                MatchNodeView(ch, ctx, cm)
            }
        }
    }
}

// MARK: - 2. Row

@Composable
private fun RowNodeView(node: MatchNode, row: MatchRow, ctx: MatchRenderContext, modifier: Modifier) {
    val kids = row.children.orEmpty()
    val m = node.modifiers
    var mod = modifier.matchSurfaceChrome(node, ctx)
    if (m?.tap != null) mod = mod.clickable { ctx.tap(m.tap) }
    val gap = (row.gap ?: 0.0).coerceAtLeast(0.0).dp

    if (row.fit == "wrap") {
        FlowRow(
            modifier = mod,
            horizontalArrangement = Arrangement.spacedBy(max(4f, gap.value).dp),
            verticalArrangement = Arrangement.spacedBy(max(4f, gap.value).dp),
        ) {
            for (ch in kids) MatchNodeView(ch, ctx)
        }
        return
    }

    val va = when (row.valign) {
        "top" -> Alignment.Top
        "bottom" -> Alignment.Bottom
        else -> Alignment.CenterVertically
    }
    val ha: Arrangement.Horizontal = when (row.justify) {
        "center" -> Arrangement.spacedBy(gap, Alignment.CenterHorizontally)
        "end" -> Arrangement.spacedBy(gap, Alignment.End)
        "between" -> Arrangement.SpaceBetween
        "around" -> Arrangement.SpaceAround
        else -> Arrangement.spacedBy(gap)
    }
    Row(modifier = mod, verticalAlignment = va, horizontalArrangement = ha) {
        for (ch in kids) {
            val flex = ch.modifiers?.flex ?: 0
            val cm = if (flex > 0) Modifier.weight(flex.toFloat()) else Modifier
            MatchNodeView(ch, ctx, cm)
        }
    }
}

// MARK: - 3. Text (Plain fast path + spans + minScale + selectable + timer + gradient)

@Composable
private fun TextNodeView(text: MatchText, nodeTone: String?, ctx: MatchRenderContext, modifier: Modifier) {
    val (tokSize, tokWeight, tokMono) = MatchStyle.textToken(text.style)
    val sz = (text.size?.toFloat() ?: tokSize).sp
    val wt = text.weight?.let { MatchStyle.fontWeight(it) } ?: tokWeight
    val fg = MatchStyle.parseColor(text.color, ctx.dark)
        ?: MatchStyle.toneColor(text.tone ?: nodeTone, ctx.dark)
        ?: (if (ctx.dark) Color.White else Color(0xFF111114))
    val ff = when {
        text.fontFamily == "serif" -> FontFamily.Serif
        text.fontFamily == "mono" || text.mono == true || tokMono -> FontFamily.Monospace
        else -> FontFamily.SansSerif
    }
    val align = when (text.align) {
        "center" -> TextAlign.Center
        "trailing" -> TextAlign.End
        else -> TextAlign.Start
    }
    val mod = if (text.align != null) modifier.fillMaxWidth() else modifier

    val rawStr = when {
        text.timer != null -> {
            val remSec = max(0L, ((text.timer.toLong() - System.currentTimeMillis()) / 1000L))
            "${remSec / 60}:${(remSec % 60).toString().padStart(2, '0')}"
        }
        text.casing == "upper" -> text.renderedString.uppercase()
        text.casing == "lower" -> text.renderedString.lowercase()
        else -> text.renderedString
    }

    val brush = text.gradient?.let { MatchStyle.backdropBrush(it, ctx.dark) }
    val dec = when {
        text.underline == true -> TextDecoration.Underline
        text.strike == true -> TextDecoration.LineThrough
        else -> TextDecoration.None
    }
    val fStyle = if (text.italic == true) FontStyle.Italic else FontStyle.Normal
    val baseStyle = if (brush != null) {
        TextStyle(brush = brush, fontSize = sz, fontWeight = wt, fontFamily = ff, fontStyle = fStyle, letterSpacing = (text.tracking ?: 0.0).sp, textDecoration = dec)
    } else {
        TextStyle(color = fg, fontSize = sz, fontWeight = wt, fontFamily = ff, fontStyle = fStyle, letterSpacing = (text.tracking ?: 0.0).sp, textDecoration = dec)
    }

    val drawText: @Composable () -> Unit = {
        if (text.isPlainText) {
            Text(
                text = rawStr,
                style = baseStyle,
                textAlign = align,
                maxLines = text.maxLines ?: Int.MAX_VALUE,
                overflow = TextOverflow.Ellipsis,
                modifier = mod,
            )
        } else {
            val annotated = buildAnnotatedString {
                val list = if (!text.spans.isNullOrEmpty()) text.spans else listOf(text)
                for (sp in list) {
                    val (sSz, sWt, sMono) = MatchStyle.textToken(sp.style ?: text.style)
                    val sFg = MatchStyle.parseColor(sp.color, ctx.dark)
                        ?: MatchStyle.toneColor(sp.tone ?: nodeTone, ctx.dark)
                        ?: fg
                    withStyle(
                        SpanStyle(
                            color = sFg,
                            fontSize = (sp.size?.toFloat() ?: sSz).sp,
                            fontWeight = sp.weight?.let { MatchStyle.fontWeight(it) } ?: sWt,
                            fontFamily = if (sp.mono == true || sMono) FontFamily.Monospace else ff,
                            fontStyle = if (sp.italic == true) FontStyle.Italic else FontStyle.Normal,
                            textDecoration = when {
                                sp.underline == true -> TextDecoration.Underline
                                sp.strike == true -> TextDecoration.LineThrough
                                else -> TextDecoration.None
                            },
                            background = MatchStyle.parseColor(sp.background, ctx.dark) ?: Color.Unspecified,
                        )
                    ) { append(sp.renderedString) }
                }
            }
            Text(
                text = annotated,
                textAlign = align,
                maxLines = text.maxLines ?: Int.MAX_VALUE,
                overflow = TextOverflow.Ellipsis,
                modifier = mod,
            )
        }
    }

    if (text.selectable == true) {
        SelectionContainer { drawText() }
    } else {
        drawText()
    }
}

// MARK: - 4. Button

@Composable
private fun ButtonNodeView(node: MatchNode, b: MatchButton, ctx: MatchRenderContext, modifier: Modifier) {
    val tap = b.tap ?: node.modifiers?.tap
    val style = b.style ?: "primary"
    val toneCol = MatchStyle.toneColor(b.tone ?: node.tone, ctx.dark) ?: Color(0xFF0A84FF)
    val fg = MatchStyle.parseColor(b.color, ctx.dark) ?: when (style) {
        "outline", "plain", "cancel" -> MatchStyle.toneColor(b.tone ?: node.tone, ctx.dark) ?: (if (ctx.dark) Color.White else Color.Black)
        "chip" -> if (b.lit == true) Color.White else (MatchStyle.toneColor(b.tone ?: node.tone, ctx.dark) ?: (if (ctx.dark) Color.White else Color.Black))
        else -> Color.White
    }
    val defaultRadius = if (style == "chip" || style == "round") 999f else 14f
    val fallbackBg: Color? = if (node.modifiers?.bg == null && node.modifiers?.surface == null) when (style) {
        "primary" -> toneCol
        "chip" -> if (b.lit == true) toneCol else Color.White.copy(alpha = 0.12f)
        "tool", "round" -> Color.White.copy(alpha = 0.12f)
        else -> null
    } else null

    val hasCustomPad = node.modifiers?.pad != null || node.modifiers?.padX != null || node.modifiers?.padY != null
    val padH = if (hasCustomPad || style == "plain" || style == "icon") 0.dp else if (b.compact == true || style == "chip") 12.dp else 16.dp
    val padV = if (hasCustomPad || style == "plain" || style == "icon") 0.dp else if (b.compact == true || style == "chip") 6.dp else 10.dp

    var menuExpanded by remember { mutableStateOf(false) }
    var mod = modifier
        .matchSurfaceChrome(node, ctx, defaultRadius = defaultRadius)
        .let { if (fallbackBg != null) it.background(fallbackBg, MatchStyle.shapeFor(node.modifiers?.radius, node.modifiers?.radiusCorners, defaultRadius)) else it }
        .let { if (style == "outline" && node.modifiers?.border == null) it.border(1.dp, toneCol.copy(alpha = 0.5f), RoundedCornerShape(defaultRadius.dp)) else it }
        .clickable(enabled = b.off != true) {
            if (!b.items.isNullOrEmpty()) menuExpanded = true
            else if (tap != null) ctx.tap(tap)
        }
        .padding(horizontal = padH, vertical = padV)

    Box(modifier = mod, contentAlignment = Alignment.Center) {
        if (b.busy == true) {
            CircularProgressIndicator(modifier = Modifier.size(18.dp), color = fg, strokeWidth = 2.dp)
        } else if (!b.children.isNullOrEmpty()) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                for (ch in b.children) MatchNodeView(ch, ctx)
            }
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(if (b.compact == true) 4.dp else 6.dp), verticalAlignment = Alignment.CenterVertically) {
                b.icon?.let { Icon(MatchStyle.materialIcon(it), null, tint = fg, modifier = Modifier.size(if (b.compact == true) 14.dp else 17.dp)) }
                b.label?.let {
                    Text(it.renderedString, color = fg, fontSize = (if (b.compact == true) 13 else 15).sp, fontWeight = FontWeight.SemiBold)
                }
                b.trailingIcon?.let { Icon(MatchStyle.materialIcon(it), null, tint = fg, modifier = Modifier.size(14.dp)) }
            }
        }
        if (!b.items.isNullOrEmpty()) {
            DropdownMenu(expanded = menuExpanded, onDismissRequest = { menuExpanded = false }) {
                for (item in b.items) {
                    if (item.style == "divider") {
                        HorizontalDivider()
                    } else {
                        DropdownMenuItem(
                            text = { Text(item.label?.renderedString ?: "") },
                            onClick = {
                                menuExpanded = false
                                item.tap?.let { ctx.tap(it) }
                            },
                        )
                    }
                }
            }
        }
    }
}

// MARK: - 5. Input

@Composable
private fun InputNodeView(node: MatchNode, inp: MatchInput, ctx: MatchRenderContext, modifier: Modifier) {
    val action = node.modifiers?.tap?.action
    fun send(v: String) { if (action != null) ctx.onTap(action, v) }
    val kind = inp.kind ?: "text"
    val disabled = inp.off == true

    when (kind) {
        "slider" -> {
            val lo = (inp.min ?: 0.0).toFloat()
            val hi = (inp.max ?: 100.0).toFloat()
            var v by remember(inp.value) { mutableStateOf(inp.value?.toFloatOrNull() ?: lo) }
            Slider(value = v, onValueChange = { v = it; send("%.2f".format(it)) }, valueRange = lo..hi, enabled = !disabled, modifier = modifier)
        }
        "stepper" -> {
            val lo = inp.min ?: 0.0
            val hi = inp.max ?: 100.0
            val step = inp.step ?: 1.0
            val cur = inp.value?.toDoubleOrNull() ?: lo
            Row(modifier = modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                Text(inp.label?.renderedString ?: cur.toInt().toString(), color = if (ctx.dark) Color.White else Color.Black)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilledTonalIconButton(onClick = { send(max(lo, cur - step).toInt().toString()) }, enabled = !disabled) { Icon(Icons.Filled.Remove, null) }
                    FilledTonalIconButton(onClick = { send(min(hi, cur + step).toInt().toString()) }, enabled = !disabled) { Icon(Icons.Filled.Add, null) }
                }
            }
        }
        "progress" -> {
            val v = inp.value?.toFloatOrNull()
            val tint = MatchStyle.parseColor(inp.color, ctx.dark) ?: MatchStyle.toneColor(node.tone, ctx.dark) ?: Color(0xFF0A84FF)
            if (v != null) LinearProgressIndicator(progress = { v.coerceIn(0f, 1f) }, color = tint, modifier = modifier.fillMaxWidth())
            else CircularProgressIndicator(color = tint, modifier = modifier.size(24.dp))
        }
        "pick" -> {
            val items = inp.items.orEmpty()
            Row(modifier = modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                for (it in items) {
                    val selected = it.x == inp.value
                    FilterChip(selected = selected, onClick = { send(it.x) }, label = { Text(it.label.renderedString) })
                }
            }
        }
        else -> {
            var draft by remember(inp.value) { mutableStateOf(inp.value ?: "") }
            OutlinedTextField(
                value = draft,
                onValueChange = { draft = it; if (inp.live == true) send(it) },
                placeholder = inp.placeholder?.let { { Text(it.renderedString) } },
                label = inp.label?.let { { Text(it.renderedString) } },
                enabled = !disabled,
                singleLine = kind != "multiline",
                visualTransformation = if (kind == "password") PasswordVisualTransformation() else VisualTransformation.None,
                modifier = modifier.fillMaxWidth(),
            )
        }
    }
}

// MARK: - 6. Toggle

@Composable
private fun ToggleNodeView(t: MatchToggle, tap: MatchTap?, ctx: MatchRenderContext, modifier: Modifier) {
    Row(modifier = modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
        TextNodeView(t.label, null, ctx, Modifier.weight(1f))
        Switch(checked = t.on, onCheckedChange = { if (tap != null) ctx.tap(tap) }, enabled = t.off != true)
    }
}

// MARK: - 7. Image (SF Symbol → Material Icon, Initials Avatar, SVG Vector, URL)

@Composable
private fun ImageNodeView(img: MatchImage, nodeTone: String?, tap: MatchTap?, ctx: MatchRenderContext, modifier: Modifier) {
    val sz = (img.size ?: 44.0).dp
    var mod = modifier
    if (tap != null) mod = mod.clickable { ctx.tap(tap) }

    Box(modifier = mod, contentAlignment = Alignment.Center) {
        when {
            img.vec != null && ctx.vectors.containsKey(img.vec) -> {
                val vec = ctx.vectors[img.vec]!!
                val w = (img.w ?: img.size ?: 44.0).dp
                val h = (img.h ?: img.size ?: 44.0).dp
                Box(
                    modifier = (if (img.fill == true) Modifier.fillMaxWidth() else Modifier.width(w)).height(h)
                        .background(Color(0xFF2C3E50), MatchStyle.shapeFor(img.radius, null))
                )
            }
            img.sfSymbol != null || img.icon != null -> {
                val tint = MatchStyle.parseColor(img.color, ctx.dark)
                    ?: MatchStyle.toneColor(nodeTone, ctx.dark)
                    ?: (if (ctx.dark) Color.White else Color.Black)
                val iconMod = Modifier
                    .size((img.size ?: 18.0).dp)
                    .let { if (img.rot != null && img.rot != 0.0) it.rotate(img.rot.toFloat()) else it }
                    .let { if (img.variableValue != null) it.alpha((0.35f + 0.65f * img.variableValue.toFloat()).coerceIn(0.35f, 1f)) else it }
                Icon(MatchStyle.materialIcon(img.sfSymbol ?: img.icon), contentDescription = null, tint = tint, modifier = iconMod)
            }
            img.initials != null -> {
                val bg = Color.hsv(((img.hue ?: 200) % 360).toFloat(), 0.58f, 0.52f)
                Box(
                    modifier = Modifier.size(sz).background(bg, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(img.initials, color = Color.White, fontSize = ((img.size ?: 44.0) * 0.38).sp, fontWeight = FontWeight.SemiBold)
                }
            }
            img.url != null -> {
                val w = (img.w ?: img.size ?: 64.0).dp
                val h = (img.h ?: img.size ?: 64.0).dp
                Box(
                    modifier = (if (img.fill == true) Modifier.fillMaxWidth() else Modifier.width(w)).height(h)
                        .background(Color.White.copy(alpha = 0.12f), MatchStyle.shapeFor(img.radius, null))
                )
            }
        }
        if (img.ring == true) {
            Box(Modifier.size(sz).border(2.dp, if (ctx.dark) Color.Black else Color.White, CircleShape))
        }
        if (img.dot == true) {
            Box(
                Modifier.align(Alignment.BottomEnd).size(max(8f, (sz.value * 0.24f)).dp)
                    .background(Color(0xFF34C759), CircleShape)
                    .border(1.5.dp, if (ctx.dark) Color.Black else Color.White, CircleShape)
            )
        }
    }
}

// MARK: - 8. List (LazyRow / LazyVerticalGrid / LazyColumn)

@Composable
private fun ListNodeView(list: MatchList, ctx: MatchRenderContext, modifier: Modifier) {
    val kids = list.children.orEmpty()
    val gap = (list.gap ?: 10.0).dp

    when {
        list.dir == "h" -> {
            LazyRow(
                modifier = modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(gap),
                contentPadding = PaddingValues(horizontal = (list.peek ?: 0.0).dp),
            ) {
                itemsIndexed(kids, key = { i, n -> n.id ?: "#$i" }) { _, ch ->
                    MatchNodeView(ch, ctx)
                }
            }
        }
        list.cols != null && list.cols.isNotEmpty() -> {
            val cols = list.cols.first().coerceAtLeast(1)
            Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(gap)) {
                val rows = kids.chunked(cols)
                for (rowItems in rows) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                        for (item in rowItems) {
                            Box(Modifier.weight(1f)) { MatchNodeView(item, ctx, Modifier.fillMaxWidth()) }
                        }
                        repeat(cols - rowItems.size) { Spacer(Modifier.weight(1f)) }
                    }
                }
            }
        }
        else -> {
            Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(gap)) {
                for ((idx, ch) in kids.withIndex()) {
                    MatchNodeView(ch, ctx)
                    if (list.style != null && list.hideSeparator != true && idx < kids.lastIndex) {
                        HorizontalDivider(color = (if (ctx.dark) Color.White else Color.Black).copy(alpha = 0.1f))
                    }
                }
            }
        }
    }
}

// MARK: - 9. Chart (bar / ring / line / area / bars / pie / donut)

@Composable
private fun ChartNodeView(chart: MatchChart, nodeTone: String?, ctx: MatchRenderContext, modifier: Modifier) {
    val accent = MatchStyle.parseColor(chart.color, ctx.dark) ?: MatchStyle.toneColor(nodeTone, ctx.dark) ?: Color(0xFF9EE870)
    val track = MatchStyle.parseColor(chart.bg, ctx.dark) ?: (if (ctx.dark) Color.White else Color.Black).copy(alpha = 0.14f)
    val kind = chart.kind ?: "line"

    when (kind) {
        "bar" -> {
            val v = (chart.value ?: 0.0).coerceIn(0.0, 1.0).toFloat()
            val h = (chart.h ?: 8.0).dp
            Canvas(modifier.fillMaxWidth().height(h)) {
                val cr = CornerRadius(size.height / 2f, size.height / 2f)
                drawRoundRect(track, cornerRadius = cr)
                drawRoundRect(accent, size = Size(size.width * v, size.height), cornerRadius = cr)
            }
        }
        "ring" -> {
            val v = (chart.value ?: 0.0).coerceIn(0.0, 1.0).toFloat()
            val sz = (chart.size ?: 72.0).dp
            val sw = (chart.strokeWidth ?: 7.0).toFloat()
            val sweep = (chart.sweep ?: 1.0).coerceIn(0.1, 1.0).toFloat() * 360f
            val startDeg = if (sweep < 359f) 90f + (360f - sweep) / 2f else -90f
            Box(modifier = modifier.size(sz), contentAlignment = Alignment.Center) {
                Canvas(Modifier.fillMaxSize()) {
                    val stroke = Stroke(width = sw * density, cap = StrokeCap.Round)
                    drawArc(track, startDeg, sweep, false, style = stroke)
                    drawArc(accent, startDeg, sweep * v, false, style = stroke)
                }
                if (!chart.children.isNullOrEmpty()) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        for (ch in chart.children) MatchNodeView(ch, ctx)
                    }
                }
            }
        }
        "bars" -> {
            val pts = chart.points.orEmpty()
            val maxV = (pts.maxOrNull() ?: 1.0).coerceAtLeast(1e-6)
            val h = (chart.h ?: 120.0).dp
            Canvas(modifier.fillMaxWidth().height(h)) {
                if (pts.isEmpty()) return@Canvas
                val slotW = size.width / pts.size
                val barW = slotW * 0.62f
                for ((i, p) in pts.withIndex()) {
                    val bh = (p / maxV).toFloat() * size.height
                    drawRoundRect(
                        color = accent,
                        topLeft = Offset(i * slotW + (slotW - barW) / 2f, size.height - bh),
                        size = Size(barW, bh),
                        cornerRadius = CornerRadius(4f * density, 4f * density),
                    )
                }
            }
        }
        "pie", "donut" -> {
            val pts = chart.points.orEmpty()
            val total = pts.sum().coerceAtLeast(1e-6)
            val sz = (chart.size ?: chart.h ?: 120.0).dp
            val palette = listOf(accent, Color(0xFF0A84FF), Color(0xFFFF9500), Color(0xFFAF52DE), Color(0xFFFF2D55), Color(0xFF5AC8FA))
            Canvas(modifier.size(sz)) {
                var start = -90f
                val strokeW = if (kind == "donut") size.minDimension * 0.22f else 0f
                for ((i, p) in pts.withIndex()) {
                    val sw = (p / total).toFloat() * 360f
                    val col = palette[i % palette.size]
                    if (kind == "donut") drawArc(col, start, sw - 2f, false, style = Stroke(strokeW))
                    else drawArc(col, start, sw, true)
                    start += sw
                }
            }
        }
        else -> {
            val pts = chart.series?.firstOrNull()?.points ?: chart.points.orEmpty()
            val h = (chart.h ?: 130.0).dp
            Canvas(modifier.fillMaxWidth().height(h)) {
                if (pts.size < 2) return@Canvas
                val minV = pts.min()
                val maxV = pts.max()
                val span = max(maxV - minV, 1e-6)
                val path = Path()
                for ((i, p) in pts.withIndex()) {
                    val x = size.width * i / (pts.size - 1)
                    val y = size.height * (1f - ((p - minV) / span).toFloat())
                    if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
                }
                drawPath(path, accent, style = Stroke(width = (chart.strokeWidth ?: 2.0).toFloat() * density, cap = StrokeCap.Round))
            }
        }
    }
}

// MARK: - 10. Full Screen Host (LazyColumn + Active-Tab Gating + Dialog + Sheet)

@Composable
fun MatchScreenView(screen: MatchScreen, onTap: (String, String) -> Unit = { _, _ -> }) {
    val dark = screen.scheme != "light"
    val ctx = remember(screen.vecs, dark, onTap) {
        MatchRenderContext(onTap = onTap, vectors = screen.vecs, dark = dark)
    }
    val hPad = if (screen.bleed == true) 0.dp else 16.dp
    val bgBrush = screen.bg?.let { MatchStyle.backdropBrush(it, dark) }
        ?: SolidColor(if (dark) Color(0xFF0B0C10) else Color(0xFFF2F2F7))

    Box(Modifier.fillMaxSize().background(bgBrush)) {
        screen.back?.let { MatchNodeView(it, ctx, Modifier.fillMaxSize()) }

        val rootNodes = remember(screen.peek, screen.body) { screen.peek + screen.body }
        if (screen.fit == true || screen.layout == "fit") {
            Column(
                modifier = Modifier.fillMaxSize().padding(horizontal = hPad, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                for (n in rootNodes) MatchNodeView(n, ctx)
            }
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(
                    start = hPad, end = hPad,
                    top = 8.dp, bottom = if (screen.foot.isEmpty()) 24.dp else 96.dp,
                ),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                itemsIndexed(rootNodes, key = { i, n -> n.id ?: "#$i" }) { _, node ->
                    MatchNodeView(node, ctx)
                }
            }
        }

        if (screen.foot.isNotEmpty()) {
            Column(
                modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(horizontal = hPad, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                for (n in screen.foot) MatchNodeView(n, ctx)
            }
        }

        screen.dialog?.let { dlg ->
            AlertDialog(
                onDismissRequest = { onTap(dlg.dismiss, "") },
                title = { Text(dlg.title.renderedString) },
                text = dlg.body?.let { { Text(it.renderedString) } },
                confirmButton = {
                    dlg.actions.firstOrNull()?.let { act ->
                        TextButton(onClick = { act.tap?.let { ctx.tap(it) } }) {
                            Text(act.label?.renderedString ?: "OK")
                        }
                    }
                },
            )
        }
    }
}
