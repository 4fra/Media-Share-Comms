package com.danrejk.mediasharecomms

import android.content.Context
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.DisplayMetrics
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import org.json.JSONObject

class OverlayWindowManager(private val context: Context) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager

    private val mediaSlot = OverlaySlot(context, windowManager, "overlay")
    private val chatSlot = OverlaySlot(context, windowManager, "chat-overlay")
    private val toastSlot = OverlaySlot(context, windowManager, "toast-overlay")
    private val subscribeSlot = OverlaySlot(context, windowManager, "subscribe-overlay")
    private var subscribeCleanupRunnable: Runnable? = null

    private fun canDraw(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)

    private fun screenSize(): Pair<Int, Int> {
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        windowManager.defaultDisplay.getRealMetrics(metrics)
        return metrics.widthPixels to metrics.heightPixels
    }

    private fun overlayType(): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

    fun showMediaOverlay(payloadJson: String) = runOnMain {
        if (!canDraw()) return@runOnMain
        ensureMediaSlot()
        val command = JSONObject()
            .put("type", "prepare")
            .put("payload", JSONObject(payloadJson))
            .toString()
        mediaSlot.dispatch("overlay:command", command)
        mediaSlot.webView?.visibility = View.VISIBLE
    }

    fun sendMediaCommand(commandJson: String) = runOnMain {
        if (mediaSlot.isAttached()) {
            mediaSlot.dispatch("overlay:command", commandJson)
        }
    }

    fun hideMediaOverlay(expectedQueueEntryId: String?) = runOnMain {
        if (mediaSlot.isAttached()) {
            val stopCmd = JSONObject().put("type", "stop").toString()
            mediaSlot.dispatchIfReady("overlay:command", stopCmd)
            mediaSlot.webView?.visibility = View.GONE
        }
        if (!expectedQueueEntryId.isNullOrBlank()) {
            val eventJson = JSONObject()
                .put("type", "overlay_dismissed")
                .put("queueEntryId", expectedQueueEntryId)
                .toString()
            RadioBridgePlugin.emitRawEvent("radio:action", eventJson)
        }
    }

    fun moveMediaBy(deltaX: Float, deltaY: Float) = runOnMain {
        val view = mediaSlot.webView ?: return@runOnMain
        val params = mediaSlot.layoutParams ?: return@runOnMain
        val (screenW, screenH) = screenSize()
        val nextX = OverlayBounds.clampCoordinate(params.x + deltaX.toInt(), params.width, screenW, 8)
        val nextY = OverlayBounds.clampCoordinate(params.y + deltaY.toInt(), params.height, screenH, 24)
        params.x = nextX
        params.y = nextY
        try {
            windowManager.updateViewLayout(view, params)
        } catch (err: Exception) {
            Log.e("OverlayWindowManager", "Failed to update media overlay layout", err)
        }
        OverlayPrefs.saveMediaPosition(context, nextX, nextY)
    }

    fun resizeMediaOverlay(width: Int, height: Int) = runOnMain {
        val view = mediaSlot.webView ?: return@runOnMain
        val params = mediaSlot.layoutParams ?: return@runOnMain
        val (screenW, screenH) = screenSize()
        val (fitW, fitH) = OverlayBounds.computeFittedSize(width, height, screenW, screenH)
        params.width = fitW
        params.height = fitH + dp(36)
        params.x = OverlayBounds.clampCoordinate(params.x, params.width, screenW, 8)
        params.y = OverlayBounds.clampCoordinate(params.y, params.height, screenH, 24)
        try {
            windowManager.updateViewLayout(view, params)
        } catch (err: Exception) {
            Log.e("OverlayWindowManager", "Failed to resize media overlay layout", err)
        }
    }

    fun pushChatOverlay(payloadJson: String) = runOnMain {
        if (!canDraw()) return@runOnMain
        chatSlot.ensureAttached(clickThroughParams(WindowManager.LayoutParams.MATCH_PARENT, dp(340), Gravity.TOP or Gravity.END, 0, dp(52)))
        chatSlot.dispatch("chat_overlay:message", payloadJson)
    }

    fun pushChatLiveVoice(payloadJson: String) = runOnMain {
        if (!canDraw()) return@runOnMain
        chatSlot.ensureAttached(clickThroughParams(WindowManager.LayoutParams.MATCH_PARENT, dp(340), Gravity.TOP or Gravity.END, 0, dp(52)))
        chatSlot.dispatch("chat_overlay:live_voice", payloadJson)
    }

    fun hideChatOverlay() = runOnMain {
        chatSlot.dispatchIfReady("chat_overlay:clear", "{}")
        chatSlot.destroy()
    }

    fun pushToastOverlay(payloadJson: String) = runOnMain {
        if (!canDraw()) return@runOnMain
        toastSlot.ensureAttached(clickThroughParams(WindowManager.LayoutParams.MATCH_PARENT, dp(180), Gravity.TOP or Gravity.CENTER_HORIZONTAL, 0, dp(32)))
        toastSlot.dispatch("toast_overlay:push", payloadJson)
    }

    fun hideToastOverlay() = runOnMain {
        toastSlot.dispatchIfReady("toast_overlay:clear", "{}")
        toastSlot.destroy()
    }

    fun pushSubscribeOverlay(payloadJson: String) = runOnMain {
        if (!canDraw()) return@runOnMain
        subscribeSlot.ensureAttached(clickThroughParams(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT, Gravity.TOP or Gravity.START, 0, 0))
        subscribeSlot.dispatch("subscribe_overlay:trigger", payloadJson)
        subscribeCleanupRunnable?.let { mainHandler.removeCallbacks(it) }
        val cleanup = Runnable { hideSubscribeOverlay() }
        subscribeCleanupRunnable = cleanup
        mainHandler.postDelayed(cleanup, 5300L)
    }

    fun hideSubscribeOverlay() = runOnMain {
        subscribeCleanupRunnable?.let { mainHandler.removeCallbacks(it) }
        subscribeCleanupRunnable = null
        subscribeSlot.dispatchIfReady("subscribe_overlay:clear", "{}")
        subscribeSlot.destroy()
    }

    fun destroyAll() = runOnMain {
        subscribeCleanupRunnable?.let { mainHandler.removeCallbacks(it) }
        subscribeCleanupRunnable = null
        mediaSlot.destroy()
        chatSlot.destroy()
        toastSlot.destroy()
        subscribeSlot.destroy()
    }

    private fun ensureMediaSlot() {
        if (mediaSlot.isAttached()) return
        val (screenW, screenH) = screenSize()
        val (fitW, fitH) = OverlayBounds.computeFittedSize(16, 9, screenW, screenH)
        val totalH = fitH + dp(36)
        val (savedX, savedY) = OverlayPrefs.loadMediaPosition(context, dp(16), dp(96))
        val params = WindowManager.LayoutParams(
            fitW,
            totalH,
            overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = OverlayBounds.clampCoordinate(savedX, fitW, screenW, 8)
            y = OverlayBounds.clampCoordinate(savedY, totalH, screenH, 24)
        }
        val callbacks = object : OverlayHostCallbacks {
            override fun onMoveOverlayBy(deltaX: Float, deltaY: Float) = moveMediaBy(deltaX, deltaY)
            override fun onHideOverlay(queueEntryId: String) = hideMediaOverlay(queueEntryId)
            override fun onOverlayPresented(queueEntryId: String) {
                RadioBridgePlugin.emitRawEvent("overlay:presented", JSONObject().put("queueEntryId", queueEntryId).toString())
            }
            override fun onClipMuteToggle(mediaId: String) {
                RadioBridgePlugin.emitRawEvent("overlay:clip_mute_toggle", JSONObject().put("mediaId", mediaId).toString())
            }
            override fun onResizeOverlay(width: Int, height: Int) = resizeMediaOverlay(width, height)
        }
        mediaSlot.ensureAttached(params, callbacks)
    }

    private fun clickThroughParams(w: Int, h: Int, gravity: Int, x: Int, y: Int): WindowManager.LayoutParams =
        WindowManager.LayoutParams(
            w,
            h,
            overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            this.gravity = gravity
            this.x = x
            this.y = y
        }

    private fun dp(value: Int): Int = (value * context.resources.displayMetrics.density).toInt()

    private fun runOnMain(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) block() else mainHandler.post(block)
    }
}
