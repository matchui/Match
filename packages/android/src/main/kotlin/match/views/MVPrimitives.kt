package match.views

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.MotionEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import match.MatchNode
import match.MatchNodeKind
import match.MatchVecPaint
import match.MatchVecPath
import match.MatchVector
import kotlin.math.max
import kotlin.math.min

// Vector images and inputs (text kinds, slider, slide to confirm). Ports of MUVector.swift /
// MUInputs.swift, drawn as compose's MatchVectorImage / MatchInputPrimitive / MatchSlideConfirm.

// MARK: - Vector: the compiled M/L/C/Z paths in their view box, scaled by fit ("cover" fills and crops).

class MVVectorView(host: MVNodeView) : View(host.context) {
    var vector: MatchVector? = null
        set(v) { if (v !== field) { field = v; parsed = v?.let(::parse) ?: emptyList(); invalidate() } }
    var cover = false
    var current = Color.BLACK
    private var parsed: List<Pair<MatchVecPath, Path>> = emptyList()
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val shaders = HashMap<Int, android.graphics.Shader?>()

    private fun parse(v: MatchVector): List<Pair<MatchVecPath, Path>> { shaders.clear(); return v.p.map { it to vecPath(it) } }

    override fun onDraw(canvas: Canvas) {
        val v = vector ?: return
        val vb = v.vb
        if (vb.size != 4 || vb[2] <= 0.0 || vb[3] <= 0.0) return
        val sx = width / vb[2].toFloat(); val sy = height / vb[3].toFloat()
        val k = if (cover) max(sx, sy) else min(sx, sy)
        val dx = (width - vb[2].toFloat() * k) / 2f - vb[0].toFloat() * k
        val dy = (height - vb[3].toFloat() * k) / 2f - vb[1].toFloat() * k
        canvas.save()
        canvas.clipRect(0, 0, width, height)
        canvas.translate(dx, dy); canvas.scale(k, k)
        for ((p, path) in parsed) {
            val a = ((p.opacity ?: 1.0).coerceIn(0.0, 1.0) * 255).toInt()
            if (p.fill != null && setPaint(p.fill, v)) {
                paint.style = Paint.Style.FILL
                paint.alpha = (paint.alpha * a) / 255
                canvas.drawPath(path, paint)
            }
            if (p.stroke != null && setPaint(p.stroke, v)) {
                paint.style = Paint.Style.STROKE
                paint.alpha = (paint.alpha * a) / 255
                paint.strokeWidth = (p.strokeWidth ?: 1.0).toFloat()
                paint.strokeMiter = (p.miterLimit ?: 4.0).toFloat()
                paint.strokeCap = when (p.lineCap) { "r" -> Paint.Cap.ROUND; "s" -> Paint.Cap.SQUARE; else -> Paint.Cap.BUTT }
                paint.strokeJoin = when (p.lineJoin) { "r" -> Paint.Join.ROUND; "b" -> Paint.Join.BEVEL; else -> Paint.Join.MITER }
                val da = p.dash?.takeIf { it.isNotEmpty() }?.map { it.toFloat() }?.toFloatArray()
                paint.pathEffect = da?.let { android.graphics.DashPathEffect(if (it.size % 2 == 0) it else it + it, 0f) }
                canvas.drawPath(path, paint)
                paint.pathEffect = null
            }
        }
        canvas.restore()
    }

    /** A colour, the current colour, or a gradient in view-box units (its first stop when it has no geometry). */
    private fun setPaint(pt: MatchVecPaint, v: MatchVector): Boolean {
        paint.shader = null
        when (pt) {
            MatchVecPaint.Current -> paint.color = current
            is MatchVecPaint.Color -> paint.color = hex(pt.hex) ?: return false
            is MatchVecPaint.Gradient -> {
                val g = v.g?.getOrNull(pt.index) ?: return false
                if (g.stops.isEmpty()) return false
                paint.color = Color.BLACK
                val sh = shaders.getOrPut(pt.index) {
                    val cs = g.stops.map { hex(it.color) ?: Color.TRANSPARENT }.toIntArray()
                    val os = g.stops.map { it.offset.toFloat() }.toFloatArray()
                    if (cs.size < 2) null
                    else if (g.kind == "radial" && g.cx != null && g.cy != null && (g.r ?: 0.0) > 0)
                        android.graphics.RadialGradient(g.cx.toFloat(), g.cy.toFloat(), g.r!!.toFloat(), cs, os, android.graphics.Shader.TileMode.CLAMP)
                    else if (g.x1 != null && g.y1 != null && g.x2 != null && g.y2 != null)
                        android.graphics.LinearGradient(g.x1.toFloat(), g.y1.toFloat(), g.x2.toFloat(), g.y2.toFloat(), cs, os, android.graphics.Shader.TileMode.CLAMP)
                    else null
                }
                if (sh != null) paint.shader = sh else paint.color = hex(g.stops[0].color) ?: return false
            }
        }
        return true
    }

    private fun hex(s: String): Int? {
        val h = s.trim().removePrefix("#")
        val v = h.toLongOrNull(16) ?: return null
        return when (h.length) {
            6 -> (0xFF000000L or v).toInt()
            8 -> Color.argb((v and 0xFF).toInt(), ((v shr 24) and 0xFF).toInt(), ((v shr 16) and 0xFF).toInt(), ((v shr 8) and 0xFF).toInt())
            else -> null
        }
    }

    private fun vecPath(p: MatchVecPath): Path {
        val path = Path()
        path.fillType = if (p.fillRule == "e") Path.FillType.EVEN_ODD else Path.FillType.WINDING
        val d = p.d
        var i = 0
        var cmd = 'M'
        val nums = FloatArray(6)
        fun num(): Float? {
            while (i < d.length && (d[i] == ' ' || d[i] == ',')) i++
            val start = i
            if (i < d.length && (d[i] == '-' || d[i] == '+')) i++
            while (i < d.length && (d[i].isDigit() || d[i] == '.' || d[i] == 'e' || (d[i] == '-' && d[i - 1] == 'e'))) i++
            return if (i > start) d.substring(start, i).toFloatOrNull() else null
        }
        while (i < d.length) {
            val c = d[i]
            when {
                c == ' ' || c == ',' -> i++
                c.isLetter() -> { cmd = c; i++; if (cmd == 'Z' || cmd == 'z') path.close() }
                else -> {
                    val need = when (cmd) { 'M', 'L' -> 2; 'C' -> 6; else -> 0 }
                    if (need == 0) { i++; continue }
                    for (n in 0 until need) nums[n] = num() ?: return path
                    when (cmd) {
                        'M' -> { path.moveTo(nums[0], nums[1]); cmd = 'L' }
                        'L' -> path.lineTo(nums[0], nums[1])
                        'C' -> path.cubicTo(nums[0], nums[1], nums[2], nums[3], nums[4], nums[5])
                    }
                }
            }
        }
        return path
    }
}

class MVVectorContent(host: MVNodeView) : MVContent(host) {
    private val view = MVVectorView(host)
    private var w: Float? = null
    private var h: Float? = null
    private var ratio: Float? = null

    init { host.addView(view) }

    override fun configure(node: MatchNode) {
        val k = node.kind as? MatchNodeKind.Image ?: return
        val i = k.v
        view.vector = i.vec?.let { ctx.vectors[it] }
        view.cover = i.fit == "cover"
        view.current = MV.inkColor(ctx.theme, i.color) ?: MV.ink(ctx.theme, node.tone) ?: MV.tone(ctx.theme, "ink") ?: Color.BLACK
        w = (i.w ?: i.size)?.let { MV.dp(it.toFloat()) }
        h = (i.h ?: i.size)?.let { MV.dp(it.toFloat()) }
        ratio = i.ratio?.takeIf { it > 0 }?.toFloat()
        view.invalidate()
    }

    // Compose: the width is w/size, else the full width; the height h/size, else the ratio, else nothing.
    override val greedyW: Boolean get() = w == null
    override fun measure(p: MVProposal): Pair<Float, Float> {
        val mw = w ?: p.w ?: 0f
        val mh = h ?: ratio?.let { mw / it } ?: 0f
        return mw to mh
    }

    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        view.layout(x.toInt(), y.toInt(), (x + w).toInt(), (y + h).toInt())
    }
}

// MARK: - Input

/** Slide to confirm: drag the knob to the end to confirm; let go early and it springs back. */
class MVSlideView(host: MVNodeView) : View(host.context) {
    var text = ""
    var rim = Color.RED
    var ink = Color.WHITE
    var dim = Color.GRAY
    var enabledState = true
    var onConfirm: () -> Unit = {}
    private var offset = 0f
    private var fired = false
    private var downX = 0f
    private var startOffset = 0f
    private var anim: android.animation.ValueAnimator? = null
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    val textPaint = android.text.TextPaint(Paint.ANTI_ALIAS_FLAG)
    private val knob get() = height - MV.dp(8f)
    private val travel get() = max(0f, width - (knob + MV.dp(8f)))

    init {
        isClickable = true
        contentDescription = ""
    }

    override fun performClick(): Boolean {
        super.performClick()
        // Accessibility: a click confirms, as compose's semantics onClick.
        if (enabledState && !fired) onConfirm()
        return true
    }

    override fun onTouchEvent(e: MotionEvent): Boolean {
        if (!enabledState) return false
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                anim?.cancel()
                val kx = offset + MV.dp(4f)
                if (e.x < kx || e.x > kx + knob) return false
                downX = e.x; startOffset = offset
                parent?.requestDisallowInterceptTouchEvent(true)
            }
            MotionEvent.ACTION_MOVE -> if (!fired) { offset = (startOffset + e.x - downX).coerceIn(0f, travel); invalidate() }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                if (e.actionMasked == MotionEvent.ACTION_UP && travel > 0 && offset >= travel * 0.92f && !fired) {
                    offset = travel
                    fired = true
                    performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS)
                    onConfirm()
                    postDelayed({ fired = false; springBack() }, 800)
                } else springBack()
            }
        }
        return true
    }

    private fun springBack() {
        anim?.cancel()
        anim = android.animation.ValueAnimator.ofFloat(offset, 0f).apply {
            duration = 350
            interpolator = android.view.animation.OvershootInterpolator(1.2f)
            addUpdateListener { offset = it.animatedValue as Float; invalidate() }
            start()
        }
    }

    override fun onDraw(canvas: Canvas) {
        val h = height.toFloat(); val r = h / 2
        paint.style = Paint.Style.FILL
        paint.color = Color.argb((0.08f * 255).toInt(), Color.red(ink), Color.green(ink), Color.blue(ink))
        canvas.drawRoundRect(0f, 0f, width.toFloat(), h, r, r, paint)
        val fraction = if (travel > 0) (offset / (travel * 0.6f)).coerceIn(0f, 1f) else 0f
        textPaint.color = Color.argb(((1f - fraction) * Color.alpha(dim)).toInt(), Color.red(dim), Color.green(dim), Color.blue(dim))
        val fm = textPaint.fontMetrics
        val tx = knob + MV.dp(16f)
        val avail = width - tx
        val shown = if (avail > 0) android.text.TextUtils.ellipsize(text, textPaint, avail, android.text.TextUtils.TruncateAt.END).toString() else ""
        canvas.drawText(shown, tx, r - (fm.ascent + fm.descent) / 2, textPaint)
        val kx = offset + MV.dp(4f); val ky = MV.dp(4f); val kr = knob / 2
        paint.color = Color.rgb(0x2A, 0x2A, 0x2A)
        canvas.drawCircle(kx + kr, ky + kr, kr, paint)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = MV.dp(1.5f)
        paint.color = Color.argb((0.55f * 255).toInt(), Color.red(rim), Color.green(rim), Color.blue(rim))
        canvas.drawCircle(kx + kr, ky + kr, kr - paint.strokeWidth / 2, paint)
        paint.style = Paint.Style.FILL
        paint.color = Color.WHITE
        val sq = knob * 0.34f
        canvas.drawRoundRect(kx + kr - sq / 2, ky + kr - sq / 2, kx + kr + sq / 2, ky + kr + sq / 2, MV.dp(4f), MV.dp(4f), paint)
    }
}

/** Controlled input: text kinds draw as an outlined field under an optional label (compose's
 *  OutlinedTextField); `slider` a SeekBar; `slide` a slide-to-confirm track. */
class MVInputContent(host: MVNodeView) : MVContent(host) {
    private var kind = "text"
    private var field: EditText? = null
    private var fieldKind: String? = null
    private var seek: android.widget.SeekBar? = null
    private var slide: MVSlideView? = null
    private var progress: android.widget.ProgressBar? = null
    private val labelView = MVTextView(host)
    private var label: CharSequence = ""
    private var hasLabel = false
    private var action: String? = null
    private var setting = false
    private var minV = 0f
    private var maxV = 100f
    private var liveSlider = false
    /** The height the screen asks for (`<Input h>`), in px: the field is then just that tall, whatever its kind. */
    private var asked: Float? = null
    private var fieldBg = android.graphics.drawable.GradientDrawable()

    override val greedyW: Boolean get() = true
    override val handlesTap: Boolean get() = true

    override fun configure(node: MatchNode) {
        val inp = (node.kind as? MatchNodeKind.Input)?.v ?: return
        kind = inp.kind ?: "text"
        action = node.tap?.action
        val off = inp.off == true || node.disabled == true
        if (kind != "slide") { slide?.let(host::removeView); slide = null }
        if (kind != "slider") { seek?.let(host::removeView); seek = null }
        if (kind != "progress") { progress?.let(host::removeView); progress = null }
        if (kind == "slide" || kind == "slider" || kind == "progress") { field?.let(host::removeView); field = null; labelView.parent?.let { host.removeView(labelView) } }
        when (kind) {
            "slide" -> {
                val v = slide ?: MVSlideView(host).also { slide = it; host.addView(it) }
                v.text = (inp.placeholder ?: inp.label)?.let { MV.cased(ctx.theme, it) } ?: ""
                v.contentDescription = v.text
                v.rim = MV.tone(ctx.theme, node.tone) ?: MV.tone(ctx.theme, "red") ?: Color.RED
                v.ink = MV.tone(ctx.theme, "ink") ?: Color.WHITE
                v.dim = MV.tone(ctx.theme, "dim") ?: Color.GRAY
                v.textPaint.textSize = MV.sp(20f)
                v.enabledState = !off
                v.alpha = if (off) 0.45f else 1f
                val value = inp.value ?: "1"
                v.onConfirm = { action?.let { ctx.onTap(it, value) } }
                v.invalidate()
                hasLabel = false
            }
            "slider" -> {
                minV = (inp.min ?: 0.0).toFloat(); maxV = (inp.max ?: 100.0).toFloat()
                liveSlider = inp.live == true
                val sb = seek ?: android.widget.SeekBar(host.context).also { sb ->
                    seek = sb; host.addView(sb)
                    sb.max = 1000
                    sb.setOnSeekBarChangeListener(object : android.widget.SeekBar.OnSeekBarChangeListener {
                        override fun onProgressChanged(s: android.widget.SeekBar, p: Int, fromUser: Boolean) {
                            if (fromUser && liveSlider) action?.let { ctx.onTap(it, (minV + (maxV - minV) * p / 1000f).toString()) }
                        }
                        override fun onStartTrackingTouch(s: android.widget.SeekBar) {}
                        override fun onStopTrackingTouch(s: android.widget.SeekBar) {
                            action?.let { ctx.onTap(it, (minV + (maxV - minV) * s.progress / 1000f).toString()) }
                        }
                    })
                }
                val cur = inp.value?.toFloatOrNull() ?: minV
                if (maxV > minV) sb.progress = (((cur - minV) / (maxV - minV)) * 1000).toInt().coerceIn(0, 1000)
                val tint = android.content.res.ColorStateList.valueOf(MV.tone(ctx.theme, node.tone) ?: ctx.theme.tint ?: MV.tone(ctx.theme, "green") ?: Color.GREEN)
                sb.progressTintList = tint; sb.thumbTintList = tint
                sb.isEnabled = !off
                hasLabel = false
            }
            "progress" -> {
                val pb = progress ?: android.widget.ProgressBar(host.context).also { pb ->
                    progress = pb; host.addView(pb)
                }
                val v = inp.value?.toFloatOrNull()
                pb.isIndeterminate = v == null
                if (v != null) { pb.max = 1000; pb.progress = (v.coerceIn(0f, 1f) * 1000f).toInt() }
                val tint = android.content.res.ColorStateList.valueOf(MV.tone(ctx.theme, node.tone) ?: ctx.theme.tint ?: MV.tone(ctx.theme, "dim") ?: Color.GRAY)
                pb.indeterminateTintList = tint; pb.progressTintList = tint
                hasLabel = false
            }
            else -> configureField(node, inp, off)
        }
    }

    private var lastFocus: Boolean? = null
    private fun keyboard(v: View) = v.context.getSystemService(android.content.Context.INPUT_METHOD_SERVICE) as? android.view.inputmethod.InputMethodManager

    private fun configureField(node: MatchNode, inp: match.MatchInput, off: Boolean) {
        val look = ctx.theme.inputLook ?: MVInputLook()
        val f = field ?: EditText(host.context).also { f ->
            field = f; host.addView(f)
            // a field that is taken away takes the keyboard with it, unless the words go on in another one
            f.setOnFocusChangeListener { _, has ->
                val root = f.rootView; val token = f.windowToken
                if (!has && token != null) root.post { if (root.findFocus() !is EditText) keyboard(root)?.hideSoftInputFromWindow(token, 0) }
            }
            f.addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun afterTextChanged(s: Editable?) { if (!setting) action?.let { ctx.onTap(it, s?.toString() ?: "") } }
            })
        }
        val multiline = kind == "multiline"
        // Once per kind: each of these swaps the field's transformation, which puts the cursor back at the
        // start, and `isSingleLine` after `inputType` would show a password in plain text.
        if (fieldKind != kind) {
            fieldKind = kind
            f.isSingleLine = !multiline
            f.inputType = when (kind) {
                "email" -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
                "password" -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                "number" -> InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
                "multiline" -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
                else -> InputType.TYPE_CLASS_TEXT
            }
        }
        f.imeOptions = if (kind == "search") EditorInfo.IME_ACTION_SEARCH else EditorInfo.IME_ACTION_DONE
        f.minLines = 1
        if (multiline) { f.maxLines = inp.max?.toInt() ?: 6; f.gravity = android.view.Gravity.TOP or android.view.Gravity.START }
        else { f.maxLines = 1; f.gravity = android.view.Gravity.CENTER_VERTICAL or android.view.Gravity.START }
        f.textSize = look.fontSize
        f.includeFontPadding = false
        if (look.lineHeight > 0 && android.os.Build.VERSION.SDK_INT >= 28) f.lineHeight = MV.sp(look.lineHeight).toInt()
        f.typeface = MV.typeface(MV.weight(look.weight), false)
        f.setTextColor(MV.color(ctx.theme, inp.color) ?: MV.tone(ctx.theme, look.ink) ?: Color.BLACK)
        f.setHintTextColor(MV.tone(ctx.theme, "dim") ?: Color.GRAY)
        f.hint = inp.placeholder?.let { MV.cased(ctx.theme, it) }
        val ph = MV.dp(look.padH); val pv = MV.dp(look.padV)
        f.setPadding(ph.toInt(), pv.toInt(), ph.toInt(), pv.toInt())
        fieldBg.cornerRadius = MV.dp((inp.radius ?: look.radius.toInt()).toFloat())
        fieldBg.setColor(MV.color(ctx.theme, inp.bg) ?: look.fill?.let { MV.tone(ctx.theme, it) ?: MV.color(ctx.theme, it) } ?: Color.TRANSPARENT)
        val border = look.border?.let { MV.tone(ctx.theme, it) ?: MV.color(ctx.theme, it) }
        if (border != null) fieldBg.setStroke(max(1, MV.dp(1f).toInt()), border) else fieldBg.setStroke(0, Color.TRANSPARENT)
        f.background = fieldBg
        // Compose's minLines = 3 field is three font sizes tall plus its padding (heightInLines), not three line heights.
        asked = node.h?.let { MV.dp(it.toFloat()) }
        f.minimumHeight = (if (asked != null) 0f else if (multiline) MV.sp(look.fontSize) * (inp.min ?: 3.0).toFloat() + 2 * pv else MV.dp(look.minHeight)).toInt()
        f.isEnabled = !off
        // Controlled: the wire value wins only when it differs from what is typed (compose's draft).
        val v = inp.value ?: ""
        if (f.text.toString() != v) {
            setting = true
            f.setText(v)
            f.setSelection(v.length)
            setting = false
        }
        // On a change only: someone who puts the keyboard away is not asked for words again by the next update.
        if (inp.focus != lastFocus) {
            lastFocus = inp.focus
            when (inp.focus) {
                true -> f.post { if (f.isAttachedToWindow && f.requestFocus()) keyboard(f)?.showSoftInput(f, 0) }
                false -> if (f.hasFocus()) f.clearFocus()
                null -> {}
            }
        }
        val l = inp.label
        hasLabel = l != null
        if (l != null) {
            label = MV.cased(ctx.theme, l)
            val tok = MV.token(ctx.theme, l.style)
            labelView.paint.textSize = MV.sp(l.size?.toFloat() ?: tok.size)
            labelView.paint.typeface = MV.typeface(if (l.weight != null) MV.weight(l.weight) else tok.weight, l.mono == true || tok.mono)
            labelView.paint.color = MV.textColor(ctx.theme, l, null)
            if (labelView.parent == null) host.addView(labelView)
        } else if (labelView.parent != null) host.removeView(labelView)
    }

    private fun labelSize(w: Float): FloatArray = MV.textSize(label, labelView.paint, w.toInt(), 0)
    private val labelGap get() = MV.dp((ctx.theme.inputLook ?: MVInputLook()).labelGap)

    private fun fieldHeight(w: Float): Float {
        val f = field ?: return 0f
        f.measure(View.MeasureSpec.makeMeasureSpec(max(1, w.toInt()), View.MeasureSpec.EXACTLY),
            asked?.let { View.MeasureSpec.makeMeasureSpec(max(1, it.toInt()), View.MeasureSpec.EXACTLY) } ?: View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED))
        return f.measuredHeight.toFloat()
    }

    override fun measure(p: MVProposal): Pair<Float, Float> {
        val w = p.w ?: MV.dp(240f)
        return when (kind) {
            "slide" -> w to MV.dp(64f)
            "slider" -> w to MV.dp(44f)
            "progress" -> MV.dp(28f) to MV.dp(28f)
            else -> w to (fieldHeight(w) + if (hasLabel) labelSize(w)[1] + labelGap else 0f)
        }
    }

    override fun layout(x: Float, y: Float, w: Float, h: Float, innerW: Float, innerH: Float) {
        when (kind) {
            "slide" -> slide?.layout(x.toInt(), y.toInt(), (x + w).toInt(), (y + h).toInt())
            "slider" -> seek?.let { sb ->
                sb.measure(View.MeasureSpec.makeMeasureSpec(w.toInt(), View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h.toInt(), View.MeasureSpec.AT_MOST))
                val top = y + (h - sb.measuredHeight) / 2
                sb.layout(x.toInt(), top.toInt(), (x + w).toInt(), (top + sb.measuredHeight).toInt())
            }
            "progress" -> progress?.let { pb ->
                val s = min(w, h).toInt().coerceAtLeast(1)
                pb.measure(View.MeasureSpec.makeMeasureSpec(s, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(s, View.MeasureSpec.EXACTLY))
                val left = x + (w - s) / 2
                val top = y + (h - s) / 2
                pb.layout(left.toInt(), top.toInt(), (left + s).toInt(), (top + s).toInt())
            }
            else -> {
                var top = y
                if (hasLabel) {
                    val ls = labelSize(w)
                    labelView.layout = MV.textLayout(label, labelView.paint, w.toInt(), 0)
                    labelView.layout(x.toInt(), top.toInt(), (x + w).toInt(), (top + ls[1]).toInt())
                    top += ls[1] + labelGap
                }
                field?.let { f ->
                    val fh = fieldHeight(w)
                    f.layout(x.toInt(), top.toInt(), (x + w).toInt(), (top + fh).toInt())
                }
            }
        }
    }
}
