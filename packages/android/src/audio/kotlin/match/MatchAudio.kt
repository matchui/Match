package match

import android.app.Activity
import android.app.Application
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.MediaPlayer
import android.media.PlaybackParams
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import kotlin.concurrent.thread
import kotlin.math.abs

// One audio player for the whole app behind the audio.* verbs (docs/AUDIO.md). A source folder of its own, because it
// asks for a service and permissions an app without audio does not want; it needs no library. The counterpart of
// MatchAudio.swift. Main thread only.

/** What makes the sound. [MatchMediaPlayer] is the platform's; an app that already ships ExoPlayer can bring that instead. */
interface MatchAudioEngine {
    interface Listener {
        /** It can play; [duration] in seconds, 0 when it has none. */
        fun ready(duration: Double)
        fun stalled()
        fun moving()
        /** A seek arrived. */
        fun sought()
        fun ended()
        fun failed(message: String)
    }

    /** Drops what was open and opens [uri] (https, a file, or `file:///android_asset/…`) at [at] seconds. The listener
     *  of an earlier one is never called again. */
    fun open(uri: Uri, at: Double, play: Boolean, rate: Double, listener: Listener)
    /** Also before it is ready, and after its end. */
    fun play(rate: Double)
    fun pause()
    fun seek(to: Double)
    fun rate(rate: Double)
    fun stop()
    /** Seconds; null while it does not know. */
    val position: Double?
}

/** What the notification says and shows. */
class MatchAudioLook(
    /** A white silhouette; 0: the app's icon. */
    val icon: Int = 0,
    val channel: String = "Playback",
    val play: String = "Play",
    val pause: String = "Pause",
    val back: String = "Back",
    val forward: String = "Forward",
    val previous: String = "Previous",
    val next: String = "Next",
)

object MatchAudio {
    /** After every change, and every ten seconds while it plays: where an app keeps the place and counts listening. */
    var onChange: () -> Unit = {}
    /** The file an item was downloaded to, if it was: played instead of its address. */
    var localFile: (MatchAudioItem) -> File? = { null }

    val item: MatchAudioItem? get() = m.item
    val phase: MatchAudioPhase get() = m.phase
    val playing: Boolean get() = m.playing
    val duration: Double get() = m.duration
    val rate: Double get() = m.rate
    val position: Double get() = m.position(now())

    internal var look = MatchAudioLook(); private set
    internal var session: MediaSession? = null; private set
    internal var artwork: Bitmap? = null; private set
    /** Next and previous on the lock screen, as music has; spoken word skips inside the recording. */
    internal val tracks: Boolean get() = !speech && m.queue.size > 1
    /** Playing, or going on by itself in a moment: the service must stay in front. */
    internal val busy: Boolean get() = m.playing || m.held

    private val m = MatchAudioMachine()
    private val main = Handler(Looper.getMainLooper())
    private lateinit var app: Context
    private lateinit var engine: MatchAudioEngine
    private var back = 15.0
    private var forward = 30.0
    private var speech = true

    /** Which state a screen has seen; starts at the time, so one from an earlier run is never taken for the present. */
    private var rev = System.currentTimeMillis()
    private val watching = ArrayList<CompletableDeferred<Unit>>()
    private var toldAt = 0.0
    private var artworkOf = ""

    private const val TELL_MS = 10_000.0
    /** A watcher of a closed screen is let go after this. */
    private const val WATCH_MS = 120_000L

    private fun now() = SystemClock.elapsedRealtime().toDouble()

    /**
     * Once, in Application.onCreate. [back] and [forward]: the lock screen's skips, in seconds. [speech]: spoken
     * word: the lock screen skips inside the recording, and another app's short sound pauses it; false: music, with next
     * and previous. The app's manifest needs what docs/AUDIO.md lists.
     */
    fun install(
        context: Context, back: Int = 15, forward: Int = 30, speech: Boolean = true, look: MatchAudioLook = MatchAudioLook(),
        engine: MatchAudioEngine? = null,
    ) {
        if (session != null) return
        app = context.applicationContext
        this.back = back.toDouble()
        this.forward = forward.toDouble()
        this.speech = speech
        this.look = look
        this.engine = engine ?: MatchMediaPlayer(app, attributes())
        (app as? Application)?.registerActivityLifecycleCallbacks(Back)
        session = MediaSession(app, "MatchAudio").apply { setCallback(Remote(), main) }

        MatchVerbs.registerRequest("audio.load") { c ->
            val items = items(c.str("items"))
            require(items.isNotEmpty() && items.all { it.id.isNotEmpty() && MatchAudioMachine.playable(it.url) }) { "audio: https or app: addresses only" }
            load(items, c.str("index").toIntOrNull() ?: 0, c.str("pos").toDoubleOrNull(), c.str("play") == "true")
            true
        }
        MatchVerbs.registerRequest("audio.watch") { c ->
            if (c.str("after").toDoubleOrNull() == rev.toDouble()) {
                val change = CompletableDeferred<Unit>()
                watching += change
                withTimeoutOrNull(WATCH_MS) { change.await() }
                watching -= change
            }
            JSONObject().put("rev", rev).also { d -> for ((k, v) in m.wire(now())) d.put(k, if (v is Map<*, *>) JSONObject(v) else v ?: JSONObject.NULL) }
        }
        MatchVerbs.register("audio.play") { play() }
        MatchVerbs.register("audio.pause") { pause() }
        MatchVerbs.register("audio.toggle") { toggle() }
        MatchVerbs.register("audio.stop") { stop() }
        MatchVerbs.register("audio.seek") { c -> c.str("to").toDoubleOrNull()?.let { seek(it) } }
        MatchVerbs.register("audio.skip") { c -> c.str("by").toDoubleOrNull()?.let { skip(it) } }
        MatchVerbs.register("audio.next") { next() }
        MatchVerbs.register("audio.prev") { previous() }
        MatchVerbs.register("audio.rate") { c -> c.str("rate").toDoubleOrNull()?.let { setRate(it) } }
        MatchVerbs.register("audio.sleep") { c -> sleep(c.str("minutes").toDoubleOrNull() ?: 0.0, c.str("atEnd") == "true") }
    }

    // --- for the app's own code, as the verbs do it

    fun load(items: List<MatchAudioItem>, index: Int = 0, from: Double? = null, play: Boolean = true) = did(m.load(items, index, from, play, now()))
    fun play() = did(m.play(now()))
    fun pause() = did(m.pause(now()))
    fun toggle() = did(m.toggle(now()))
    fun stop() = did(m.stop(now()))
    fun seek(to: Double) = did(m.seek(to, now()))
    fun skip(by: Double) = did(m.skip(by, now()))
    fun next() = did(m.next(now()))
    fun previous() = did(m.previous(now()))
    fun setRate(to: Double) = did(m.setRate(to, now()))
    fun sleep(minutes: Double, atEnd: Boolean = false) { m.sleep(minutes, atEnd, now()); did(emptyList()) }
    /** Quiet while the app says something itself (a word read aloud), then [release]. */
    fun hold() = did(m.interrupted(now()))
    fun release() = did(m.uninterrupted(true, now()))

    // --- what the machine asks of the platform

    private fun did(does: List<MatchAudioDo>) {
        val starts = does.any { it is MatchAudioDo.Play || (it is MatchAudioDo.Open && it.play) }
        val may = !starts || focus()
        for (d in does) when (d) {
            is MatchAudioDo.Open -> open(d, d.play && may)
            is MatchAudioDo.Play -> if (may) engine.play(d.rate)
            MatchAudioDo.Pause -> engine.pause()
            is MatchAudioDo.Seek -> engine.seek(d.at)
            is MatchAudioDo.Rate -> engine.rate(d.rate)
            MatchAudioDo.Stop -> engine.stop()
        }
        if (!may) m.pause(now()) // a phone call has the sound
        if (!m.playing && !m.held) unfocus()
        noisy(m.playing)
        tell()
        main.removeCallbacks(tick)
        if (m.playing || m.sleepAt != null) main.postDelayed(tick, 1000)
    }

    private fun open(d: MatchAudioDo.Open, play: Boolean) {
        val uri = runCatching { source(d.item) }.getOrNull()
        if (uri == null) {
            engine.stop()
            m.failed("no such file: ${d.item.url}", now())
            return
        }
        engine.open(uri, d.at, play, d.rate, object : MatchAudioEngine.Listener {
            override fun ready(duration: Double) { m.ready(duration, now()); did(emptyList()) }
            override fun stalled() { m.stalled(now()); did(emptyList()) }
            override fun moving() { m.moving(engine.position, now()); did(emptyList()) }
            override fun sought() { engine.position?.let { m.sync(it, now()) }; did(emptyList()) }
            override fun ended() = did(m.ended(now()))
            override fun failed(message: String) {
                Log.w("Match", "audio: $message")
                engine.stop()
                m.failed(message, now())
                did(emptyList())
            }
        })
    }

    /** `app:` is a file under the app's files folder, else one of its assets. */
    private fun source(item: MatchAudioItem): Uri? {
        localFile(item)?.takeIf { it.isFile }?.let { return Uri.fromFile(it) }
        if (!item.url.startsWith("app:")) return Uri.parse(item.url)
        val path = item.url.substring(4)
        val root = app.filesDir.canonicalFile
        val file = File(root, path).canonicalFile
        if (file.path.startsWith(root.path + File.separator) && file.isFile) return Uri.fromFile(file)
        app.assets.openFd(path).close() // throws when there is none
        return Uri.fromFile(File("/android_asset/$path"))
    }

    private val tick = object : Runnable {
        override fun run() {
            val t = now()
            val does = m.tick(t)
            if (does.isNotEmpty()) return did(does)
            val real = if (m.playing && m.phase == MatchAudioPhase.Ready) engine.position else null
            if (real != null) {
                val off = abs(real - m.position(t))
                m.sync(real, t)
                if (off > 0.5 || t - toldAt >= TELL_MS) tell()
            }
            if (m.playing || m.sleepAt != null) main.postDelayed(this, 1000)
        }
    }

    /** A screen's clock may stand still while the phone sleeps, and with it the position it works out: it is told at once. */
    private object Back : Application.ActivityLifecycleCallbacks {
        override fun onActivityResumed(activity: Activity) { if (m.phase != MatchAudioPhase.Idle) tell() }
        override fun onActivityCreated(activity: Activity, state: Bundle?) {}
        override fun onActivityStarted(activity: Activity) {}
        override fun onActivityPaused(activity: Activity) {}
        override fun onActivityStopped(activity: Activity) {}
        override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) {}
        override fun onActivityDestroyed(activity: Activity) {}
    }

    private fun tell() {
        rev++
        toldAt = now()
        watching.toList().forEach { it.complete(Unit) }
        lockScreen()
        onChange()
    }

    private fun items(json: String): List<MatchAudioItem> {
        val a = JSONArray(json)
        return (0 until a.length()).map { i ->
            val o = a.getJSONObject(i)
            fun s(k: String) = if (o.isNull(k)) "" else o.optString(k)
            MatchAudioItem(s("id"), s("url"), s("title"), s("artist"), s("album"), s("artwork"), o.optDouble("duration", 0.0).let { if (it.isFinite()) it else 0.0 })
        }
    }

    // --- sharing the phone's sound

    private fun attributes(): AudioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(if (speech) AudioAttributes.CONTENT_TYPE_SPEECH else AudioAttributes.CONTENT_TYPE_MUSIC).build()

    private val sound get() = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var focused = false
    private var focusRequest: AudioFocusRequest? = null
    private val focusChange = AudioManager.OnAudioFocusChangeListener { change ->
        when (change) {
            AudioManager.AUDIOFOCUS_GAIN -> { focused = true; did(m.uninterrupted(true, now())) }
            AudioManager.AUDIOFOCUS_LOSS -> { focused = false; did(m.pause(now())) }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> { focused = false; did(m.interrupted(now())) }
        }
    }

    private fun focus(): Boolean {
        if (focused) return true
        val got = if (Build.VERSION.SDK_INT >= 26) {
            val r = focusRequest ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(attributes())
                .setWillPauseWhenDucked(speech).setOnAudioFocusChangeListener(focusChange, main).build().also { focusRequest = it }
            sound.requestAudioFocus(r)
        } else {
            @Suppress("DEPRECATION")
            sound.requestAudioFocus(focusChange, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
        }
        focused = got == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        return focused
    }

    private fun unfocus() {
        if (!focused) return
        focused = false
        if (Build.VERSION.SDK_INT >= 26) focusRequest?.let { sound.abandonAudioFocusRequest(it) }
        else @Suppress("DEPRECATION") sound.abandonAudioFocus(focusChange)
    }

    private var listening = false
    private val unplugged = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) = did(m.unplugged(now()))
    }

    private fun noisy(on: Boolean) {
        if (on == listening) return
        listening = on
        if (on) app.registerReceiver(unplugged, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)) else app.unregisterReceiver(unplugged)
    }

    // --- the lock screen, the notification, headsets, a car

    private class Remote : MediaSession.Callback() {
        override fun onPlay() = MatchAudio.play()
        override fun onPause() = MatchAudio.pause()
        override fun onStop() = MatchAudio.stop()
        override fun onSeekTo(pos: Long) = MatchAudio.seek(pos / 1000.0)
        override fun onSkipToNext() = MatchAudio.next()
        override fun onSkipToPrevious() = MatchAudio.previous()
        override fun onRewind() = MatchAudio.skip(-back)
        override fun onFastForward() = MatchAudio.skip(forward)
        override fun onSetPlaybackSpeed(speed: Float) = MatchAudio.setRate(speed.toDouble())
        override fun onCustomAction(action: String, extras: Bundle?) = remote(action)
    }

    /** What a button of the notification asks for. */
    internal fun remote(action: String) {
        when (action) {
            "toggle" -> toggle()
            "back" -> skip(-back)
            "forward" -> skip(forward)
            "previous" -> previous()
            "next" -> next()
            "stop" -> stop()
        }
    }

    private var shown: Triple<MatchAudioItem?, Double, Bitmap?>? = null

    private fun lockScreen() {
        val s = session ?: return
        val item = m.item
        s.isActive = item != null
        val state = when (m.phase) {
            MatchAudioPhase.Idle -> PlaybackState.STATE_NONE
            MatchAudioPhase.Error -> PlaybackState.STATE_ERROR
            MatchAudioPhase.Ended -> PlaybackState.STATE_STOPPED
            MatchAudioPhase.Loading, MatchAudioPhase.Buffering -> if (m.playing) PlaybackState.STATE_BUFFERING else PlaybackState.STATE_PAUSED
            MatchAudioPhase.Ready -> if (m.playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED
        }
        var can = PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_STOP or
            PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_REWIND or PlaybackState.ACTION_FAST_FORWARD
        if (Build.VERSION.SDK_INT >= 31) can = can or PlaybackState.ACTION_SET_PLAYBACK_SPEED
        // Android 13 draws its buttons from these: next and previous take the places the skips would have.
        if (tracks) can = can or PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS
        s.setPlaybackState(
            PlaybackState.Builder().setActions(can)
                .setState(state, (position * 1000).toLong(), if (state == PlaybackState.STATE_PLAYING) m.rate.toFloat() else 0f)
                .addCustomAction("back", look.back, android.R.drawable.ic_media_rew)
                .addCustomAction("forward", look.forward, android.R.drawable.ic_media_ff)
                .apply { m.error?.let { setErrorMessage(it) } }
                .build(),
        )
        picture(item?.artwork.orEmpty())
        val shows = Triple(item, m.duration, artwork)
        if (shows != shown) { shown = shows; s.setMetadata(item?.let {
            MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, it.title).putString(MediaMetadata.METADATA_KEY_ARTIST, it.artist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, it.album).putLong(MediaMetadata.METADATA_KEY_DURATION, if (m.duration > 0) (m.duration * 1000).toLong() else -1)
                .apply { artwork?.let { b -> putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, b) } }.build()
        }) }
        MatchAudioService.follow(app)
    }

    private fun picture(url: String) {
        if (url == artworkOf) return
        artworkOf = url
        artwork = null
        if (!url.startsWith("https://")) return
        thread(name = "match-audio-art") {
            val b = runCatching { fetchPicture(url) }.getOrNull() ?: return@thread
            main.post { if (artworkOf == url) { artwork = b; lockScreen() } }
        }
    }

    private fun fetchPicture(url: String): Bitmap? {
        val c = URL(url).openConnection() as HttpsURLConnection
        c.connectTimeout = 10_000
        c.readTimeout = 10_000
        try {
            val out = ByteArrayOutputStream()
            c.inputStream.use { input ->
                val buffer = ByteArray(16 * 1024)
                while (true) {
                    val n = input.read(buffer)
                    if (n < 0) break
                    out.write(buffer, 0, n)
                    if (out.size() > 8 shl 20) return null
                }
            }
            val bytes = out.toByteArray()
            val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, o)
            o.inSampleSize = 1
            while (maxOf(o.outWidth, o.outHeight) / o.inSampleSize > 640) o.inSampleSize *= 2
            o.inJustDecodeBounds = false
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, o)
        } finally {
            c.disconnect()
        }
    }

    internal fun openApp(): PendingIntent? = app.packageManager.getLaunchIntentForPackage(app.packageName)
        ?.let { PendingIntent.getActivity(app, 0, it, PendingIntent.FLAG_IMMUTABLE) }
}

/** The platform's MediaPlayer. It refuses most calls until it is prepared, so what is wanted is kept and done then. */
class MatchMediaPlayer(private val context: Context, private val attributes: AudioAttributes) : MatchAudioEngine {
    private var player: MediaPlayer? = null
    private var prepared = false
    private var wantPlay = false
    private var wantAt = 0.0
    private var wantRate = 1.0
    private var sped = false

    /** MediaPlayer keeps the phone awake only while it plays: between two items, and while one loads, this does. */
    private val awake by lazy {
        (context.getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "match:audio")
            .apply { setReferenceCounted(false) }
    }
    private fun awake(on: Boolean) {
        runCatching { if (on) awake.acquire(LOAD_MS) else if (awake.isHeld) awake.release() } // no WAKE_LOCK permission: said in open
    }

    override fun open(uri: Uri, at: Double, play: Boolean, rate: Double, listener: MatchAudioEngine.Listener) {
        awake(play)
        drop()
        wantPlay = play
        wantAt = at
        wantRate = rate
        sped = false
        val p = MediaPlayer()
        player = p
        p.setAudioAttributes(attributes)
        // Needs the WAKE_LOCK permission; without it the phone may sleep in the middle.
        runCatching { p.setWakeMode(context, PowerManager.PARTIAL_WAKE_LOCK) }.onFailure { Log.w("Match", "audio: no WAKE_LOCK permission") }
        p.setOnPreparedListener {
            if (p !== player) return@setOnPreparedListener
            prepared = true
            if (wantAt > 0) seek(wantAt)
            if (wantPlay) go()
            awake(false)
            listener.ready(maxOf(0, p.duration) / 1000.0)
        }
        p.setOnInfoListener { _, what, _ ->
            if (p === player) when (what) {
                MediaPlayer.MEDIA_INFO_BUFFERING_START -> listener.stalled()
                MediaPlayer.MEDIA_INFO_BUFFERING_END -> listener.moving()
            }
            true
        }
        p.setOnSeekCompleteListener { if (p === player) listener.sought() }
        p.setOnCompletionListener { if (p === player) { wantPlay = false; awake(true); listener.ended(); if (p === player) awake(false) } }
        p.setOnErrorListener { _, what, extra ->
            if (p === player) listener.failed("MediaPlayer $what/$extra")
            true
        }
        try {
            val path = uri.path.orEmpty()
            if (uri.scheme == "file" && path.startsWith("/android_asset/")) {
                context.assets.openFd(path.removePrefix("/android_asset/")).use { p.setDataSource(it.fileDescriptor, it.startOffset, it.length) }
            } else {
                p.setDataSource(context, uri)
            }
            p.prepareAsync()
        } catch (e: Exception) {
            // Not from inside open: the caller is still in the middle of its own change.
            Handler(Looper.getMainLooper()).post { if (p === player) listener.failed(e.message ?: e.toString()) }
        }
    }

    private fun go() {
        val p = player ?: return
        p.start()
        rate(wantRate)
    }

    override fun play(rate: Double) {
        wantPlay = true
        wantRate = rate
        if (prepared) runCatching { go() } else if (player != null) awake(true)
    }

    override fun pause() {
        wantPlay = false
        awake(false)
        if (prepared) runCatching { player?.run { if (isPlaying) pause() } }
    }

    override fun seek(to: Double) {
        wantAt = to
        if (!prepared) return
        val ms = (to * 1000).toLong()
        runCatching { if (Build.VERSION.SDK_INT >= 26) player?.seekTo(ms, MediaPlayer.SEEK_CLOSEST) else player?.seekTo(ms.toInt()) }
    }

    override fun rate(rate: Double) {
        wantRate = rate
        // A speed given to a paused player starts it; one that was always 1 is best left alone.
        if (!prepared || !wantPlay || (rate == 1.0 && !sped)) return
        sped = true
        runCatching { player?.playbackParams = PlaybackParams().setSpeed(rate.toFloat()).setPitch(1f) }
    }

    override fun stop() {
        drop()
        awake(false)
    }

    private fun drop() {
        player?.let { p -> runCatching { p.reset() }; p.release() }
        player = null
        prepared = false
    }

    override val position: Double? get() = if (prepared) runCatching { player?.let { it.currentPosition / 1000.0 } }.getOrNull() else null

    private companion object { const val LOAD_MS = 60_000L }
}
