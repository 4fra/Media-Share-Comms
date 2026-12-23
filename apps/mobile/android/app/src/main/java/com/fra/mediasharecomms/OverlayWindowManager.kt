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

    private var hudScale: Float = OverlayPrefs.loadHudScale(context)
    private var lastMediaAspect: Pair<Int, Int> = 16 to 9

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

    private fun chatHeightPx(): Int = dp((340 * hudScale).toInt().coerceIn(140, 460))
    private fun toastHeightPx(): Int = dp((180 * hudScale).toInt().coerceIn(90, 260))

    fun setHudScale(scale: Float) = runOnMain {
        val clamped = OverlayBounds.clampHudScale(scale)
        hudScale = clamped
        OverlayPrefs.saveHudScale(context, clamped)

        val (screenW, screenH) = screenSize()
        if (mediaSlot.isAttached()) {
            applyMediaSize(lastMediaAspect.first, lastMediaAspect.second, screenW, screenH)
        }
        updateSlotHeight(chatSlot, chatHeightPx(), "chat")
        updateSlotHeight(toastSlot, toastHeightPx(), "toast")

        val payload = JSONObject().put("scale", clamped.toDouble()).toString()
        mediaSlot.dispatchIfReady("ui:hud_scale", payload)
        chatSlot.dispatchIfReady("ui:hud_scale", payload)
        toastSlot.dispatchIfReady("ui:hud_scale", payload)
        subscribeSlot.dispatchIfReady("ui:hud_scale", payload)
    }

    fun showMediaOverlay(payloadJson: String) = runOnMain {
        if (!canDraw()) return@runOnMain
        ensureMediaSlot()
        val command = JSONObject()
            .put("type", "prepare")
            .put("payload", JSONObject(payloadJson))
            .toString()
        mediaSlot.dispatch("overlay:command", command)
        mediaSlot.dispatch("ui:hud_scale", JSONObject().put("scale", hudScale.toDouble()).toString())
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
        lastMediaAspect = width.coerceAtLeast(1) to height.coerceAtLeast(1)
        val (screenW, screenH) = screenSize()
        applyMediaSize(lastMediaAspect.first, lastMediaAspect.second, screenW, screenH)
    }

    private fun applyMediaSize(width: Int, height: Int, screenW: Int, screenH: Int) {
        val view = mediaSlot.webView ?: return
        val params = mediaSlot.layoutParams ?: return
        val (fitW, fitH) = OverlayBounds.computeFittedSize(width, height, screenW, screenH, hudScale)
        params.width = fitW
        params.height = fitH + dp(32)
        params.x = OverlayBounds.clampCoordinate(params.x, params.width, screenW, 8)
        params.y = OverlayBounds.clampCoordinate(params.y, params.height, screenH, 24)
        try {
            windowManager.updateViewLayout(view, params)
        } catch (err: Exception) {
            Log.e("OverlayWindowManager", "Failed to resize media overlay layout", err)
        }
    }

    private fun updateSlotHeight(slot: OverlaySlot, heightPx: Int, label: String) {
        val view = slot.webView ?: return
        val params = slot.layoutParams ?: return
        params.height = heightPx
        try {
            windowManager.updateViewLayout(view, params)
        } catch (err: Exception) {
            Log.e("OverlayWindowManager", "Failed to scale $label overlay layout", err)
        }
    }

    fun pushChatOverlay(payloadJson: String) = runOnMain {
        if (!canDraw()) return@runOnMain
        chatSlot.ensureAttached(clickThroughParams(WindowManager.LayoutParams.MATCH_PARENT, chatHeightPx(), Gravity.TOP or Gravity.END, 0, dp(52)))
        chatSlot.dispatch("ui:hud_scale", JSONObject().put("scale", hudScale.toDouble()).toString())
        chatSlot.dispatch("chat_overlay:message", payloadJson)
    }

    fun pushChatLiveVoice(payloadJson: String) = runOnMain {
        if (!canDraw()) return@runOnMain
        chatSlot.ensureAttached(clickThroughParams(WindowManager.LayoutParams.MATCH_PARENT, chatHeightPx(), Gravity.TOP or Gravity.END, 0, dp(52)))
        chatSlot.dispatch("ui:hud_scale", JSONObject().put("scale", hudScale.toDouble()).toString())
        chatSlot.dispatch("chat_overlay:live_voice", payloadJson)
    }

    fun hideChatOverlay() = runOnMain {
        chatSlot.dispatchIfReady("chat_overlay:clear", "{}")
        chatSlot.destroy()
    }

    fun pushToastOverlay(payloadJson: String) = runOnMain {
        if (!canDraw()) return@runOnMain
        toastSlot.ensureAttached(clickThroughParams(WindowManager.LayoutParams.MATCH_PARENT, toastHeightPx(), Gravity.TOP or Gravity.CENTER_HORIZONTAL, 0, dp(32)))
        toastSlot.dispatch("ui:hud_scale", JSONObject().put("scale", hudScale.toDouble()).toString())
        toastSlot.dispatch("toast_overlay:push", payloadJson)
    }

    fun hideToastOverlay() = runOnMain {
        toastSlot.dispatchIfReady("toast_overlay:clear", "{}")
        toastSlot.destroy()
    }

    fun pushSubscribeOverlay(payloadJson: String) = runOnMain {
        if (!canDraw()) return@runOnMain
        subscribeSlot.ensureAttached(clickThroughParams(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT, Gravity.TOP or Gravity.START, 0, 0))
        subscribeSlot.dispatch("ui:hud_scale", JSONObject().put("scale", hudScale.toDouble()).toString())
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
        val (fitW, fitH) = OverlayBounds.computeFittedSize(
            lastMediaAspect.first,
            lastMediaAspect.second,
            screenW,
            screenH,
            hudScale,
        )
        val totalH = fitH + dp(32)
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
