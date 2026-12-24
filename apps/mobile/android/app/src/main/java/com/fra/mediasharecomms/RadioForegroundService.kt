package com.fra.mediasharecomms

import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import org.json.JSONObject

class RadioForegroundService : Service() {
    private var wifiLock: WifiManager.WifiLock? = null
    private var screenReceiver: BroadcastReceiver? = null

    override fun onCreate() {
        super.onCreate()
        isRunning = true
        instance = this
        overlays = OverlayWindowManager(applicationContext)
        acquireLocks()
        registerScreenReceiver()
        emitScreenState()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }

        val state = RadioServiceState(
            active = true,
            roomName = intent?.getStringExtra(EXTRA_ROOM_NAME) ?: currentState.roomName,
            presence = intent?.getStringExtra(EXTRA_PRESENCE) ?: currentState.presence,
            overlayEnabled = intent?.getBooleanExtra(EXTRA_OVERLAY_ENABLED, currentState.overlayEnabled)
                ?: currentState.overlayEnabled,
            mode = RadioMode.fromWire(intent?.getStringExtra(EXTRA_MODE) ?: currentState.mode.wireName),
        )
        currentState = state

        val notification = RadioNotificationBuilder.buildForegroundNotification(this, state)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                RadioNotificationBuilder.FOREGROUND_NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK or
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING,
            )
        } else {
            startForeground(RadioNotificationBuilder.FOREGROUND_NOTIFICATION_ID, notification)
        }

        if (state.mode != RadioMode.HUD) {
            overlays?.hideMediaOverlay(null)
            overlays?.hideChatOverlay()
            overlays?.hideToastOverlay()
            overlays?.hideSubscribeOverlay()
        }

        return START_STICKY
    }

    override fun onDestroy() {
        isRunning = false
        currentState = RadioServiceState(active = false, mode = RadioMode.OFF)
        unregisterScreenReceiver()
        overlays?.destroyAll()
        overlays = null
        releaseLocks()
        instance = null
        super.onDestroy()
    }

    private fun registerScreenReceiver() {
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_USER_PRESENT)
        }
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                emitScreenState()
            }
        }
        screenReceiver = receiver
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                registerReceiver(receiver, filter)
            }
        }
    }

    private fun unregisterScreenReceiver() {
        val receiver = screenReceiver ?: return
        screenReceiver = null
        runCatching { unregisterReceiver(receiver) }
    }

    private fun emitScreenState() {
        val interactive = DeviceHelpers.isScreenUnlockedAndInteractive(applicationContext)
        val payload = JSONObject()
            .put("type", "screen_state_changed")
            .put("interactive", interactive)
            .toString()
        RadioBridgePlugin.emitRawEvent("radio:action", payload)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun acquireLocks() {
        runCatching {
            val wifiManager = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                WifiManager.WIFI_MODE_FULL_LOW_LATENCY
            } else {
                @Suppress("DEPRECATION")
                WifiManager.WIFI_MODE_FULL_HIGH_PERF
            }
            wifiLock = wifiManager.createWifiLock(mode, "msc:radio-wifi-lock").apply {
                setReferenceCounted(false)
                acquire()
            }
        }
        // Intentionally avoid holding a permanent USAGE_VOICE_COMMUNICATION AudioFocus lock
        // while idle — on Snapdragon/Android devices it blocks WebView getUserMedia() capture.
    }

    private fun releaseLocks() {
        runCatching {
            if (wifiLock?.isHeld == true) wifiLock?.release()
        }
        wifiLock = null
    }

    companion object {
        const val ACTION_UPDATE = "com.fra.mediasharecomms.SERVICE_UPDATE"
        const val ACTION_STOP = "com.fra.mediasharecomms.SERVICE_STOP"
        const val EXTRA_ROOM_NAME = "roomName"
        const val EXTRA_PRESENCE = "presence"
        const val EXTRA_OVERLAY_ENABLED = "overlayEnabled"
        const val EXTRA_MODE = "mode"

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        var currentState: RadioServiceState = RadioServiceState()
            private set

        @Volatile
        private var instance: RadioForegroundService? = null

        @Volatile
        var overlays: OverlayWindowManager? = null
            private set

        fun startOrUpdate(context: Context, state: RadioServiceState) {
            currentState = state
            val intent = Intent(context, RadioForegroundService::class.java).apply {
                action = ACTION_UPDATE
                putExtra(EXTRA_ROOM_NAME, state.roomName)
                putExtra(EXTRA_PRESENCE, state.presence)
                putExtra(EXTRA_OVERLAY_ENABLED, state.overlayEnabled)
                putExtra(EXTRA_MODE, state.mode.wireName)
            }
            if (isRunning) {
                val notification = RadioNotificationBuilder.buildForegroundNotification(context, state)
                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                nm.notify(RadioNotificationBuilder.FOREGROUND_NOTIFICATION_ID, notification)
                if (state.mode != RadioMode.HUD) {
                    overlays?.hideMediaOverlay(null)
                    overlays?.hideChatOverlay()
                    overlays?.hideToastOverlay()
                    overlays?.hideSubscribeOverlay()
                }
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            overlays?.destroyAll()
            context.stopService(Intent(context, RadioForegroundService::class.java))
        }
    }
}
