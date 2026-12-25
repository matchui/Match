package match

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log

/** Keeps the app alive while [MatchAudio] plays, and shows its notification. The app declares it (docs/AUDIO.md). */
class MatchAudioService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private var front = false
    private var waiting = false
    private var shown: List<Any?>? = null
    /** Paused for long: the system may have the memory back; the notification stays, and can be swiped away. */
    private val rest = Runnable {
        waiting = false
        front = false
        leave(keepNotification = true)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        starting = false
        running = this
        // Asked for with startForegroundService, it must come to the front whatever happened since.
        toFront()
        val action = intent?.action
        if (action != null) MatchAudio.remote(action)
        if (running != null) update()
        return START_NOT_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (!MatchAudio.busy) MatchAudio.stop()
    }

    override fun onDestroy() {
        main.removeCallbacks(rest)
        if (running === this) running = null
        super.onDestroy()
    }

    private fun toFront() {
        runCatching { startForeground(ID, notification(this)) }.onSuccess { front = true }.onFailure { Log.w("Match", "audio: the service could not start", it) }
    }

    private fun update() {
        if (MatchAudio.item == null) return leave(keepNotification = false)
        if (MatchAudio.busy) {
            main.removeCallbacks(rest)
            waiting = false
            if (!front) toFront()
        } else if (!waiting) {
            waiting = true
            main.postDelayed(rest, REST_MS)
        }
        val now = listOf(MatchAudio.item, MatchAudio.playing, MatchAudio.tracks, MatchAudio.artwork)
        if (front && now != shown) { shown = now; notify(this) }
    }

    private fun leave(keepNotification: Boolean) {
        front = false
        main.removeCallbacks(rest)
        if (running === this) running = null
        stopForeground(if (keepNotification) STOP_FOREGROUND_DETACH else STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    companion object {
        private const val ID = 0x4d41
        private const val CHANNEL = "match.audio"
        private const val REST_MS = 10 * 60_000L
        private var running: MatchAudioService? = null
        /** Asked for and not there yet. */
        private var starting = false

        /** Something changed: starts the service when it plays, and tells it otherwise. */
        internal fun follow(context: Context) {
            running?.let { return it.update() }
            if (MatchAudio.item == null) return context.getSystemService(NotificationManager::class.java).cancel(ID)
            if (!MatchAudio.busy || starting) return
            val intent = Intent(context, MatchAudioService::class.java)
            // Android 12 refuses a start from the background, unless the person touched the notification or a headset.
            runCatching { if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent) }
                .onSuccess { if (it == null) Log.e("Match", "audio: MatchAudioService is not in the manifest") else starting = true }
                .onFailure { Log.w("Match", "audio: plays without its service", it) }
        }

        private fun notify(context: Context) {
            context.getSystemService(NotificationManager::class.java).notify(ID, notification(context))
        }

        private fun ask(context: Context, action: String): PendingIntent {
            val intent = Intent(context, MatchAudioService::class.java).setAction(action)
            return if (Build.VERSION.SDK_INT >= 26) PendingIntent.getForegroundService(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
            else PendingIntent.getService(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
        }

        private fun notification(context: Context): Notification {
            val look = MatchAudio.look
            val item = MatchAudio.item
            val b = if (Build.VERSION.SDK_INT >= 26) {
                context.getSystemService(NotificationManager::class.java)
                    .createNotificationChannel(NotificationChannel(CHANNEL, look.channel, NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
                Notification.Builder(context, CHANNEL)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(context).setPriority(Notification.PRIORITY_LOW)
            }
            // A notification without one stops the app.
            b.setSmallIcon(intArrayOf(look.icon, context.applicationInfo.icon, android.R.drawable.ic_media_play).first { it != 0 })
                .setContentTitle(item?.title.orEmpty()).setContentText(item?.artist.orEmpty())
                .setVisibility(Notification.VISIBILITY_PUBLIC).setCategory(Notification.CATEGORY_TRANSPORT)
                .setShowWhen(false).setOnlyAlertOnce(true).setOngoing(MatchAudio.playing)
                .setContentIntent(MatchAudio.openApp()).setDeleteIntent(ask(context, "stop"))
            MatchAudio.artwork?.let { b.setLargeIcon(it) }
            fun button(action: String, icon: Int, label: String) =
                b.addAction(Notification.Action.Builder(Icon.createWithResource("android", icon), label, ask(context, action)).build())
            val queue = MatchAudio.tracks
            if (queue) button("previous", android.R.drawable.ic_media_previous, look.previous) else button("back", android.R.drawable.ic_media_rew, look.back)
            if (MatchAudio.playing) button("toggle", android.R.drawable.ic_media_pause, look.pause) else button("toggle", android.R.drawable.ic_media_play, look.play)
            if (queue) button("next", android.R.drawable.ic_media_next, look.next) else button("forward", android.R.drawable.ic_media_ff, look.forward)
            b.setStyle(Notification.MediaStyle().setMediaSession(MatchAudio.session?.sessionToken).setShowActionsInCompactView(0, 1, 2))
            return b.build()
        }
    }
}
