package com.fra.mediasharecomms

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

class MediaOverlayPool(
    private val context: Context,
    private val windowManager: WindowManager,
) {
    private data class MediaEntry(
        val entryId: String,
        val slot: OverlaySlot,
        var lastAspect: Pair<Int, Int>,
        val slotIndex: Int,
        var userMoved: Boolean = false,
    )

    private val mainHandler = Handler(Looper.getMainLooper())
    private val entries = LinkedHashMap<String, MediaEntry>()

    private fun runOnMain(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) block() else mainHandler.post(block)
    }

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

    private fun dp(value: Int): Int = (value * context.resources.displayMetrics.density).toInt()

    fun show(payloadJson: String, hudScale: Float) = runOnMain {
        if (!canDraw()) return@runOnMain
        val parsed = runCatching { JSONObject(payloadJson) }.getOrNull()
        val entryId = parsed?.optString("queueEntryId").orEmpty().ifBlank { "default" }
        val entry = ensureEntry(entryId, hudScale)
        val command = JSONObject()
            .put("type", "prepare")
            .put("payload", parsed ?: JSONObject())
            .toString()
        entry.slot.dispatch("overlay:command", command)
        entry.slot.dispatch("ui:hud_scale", JSONObject().put("scale", hudScale.toDouble()).toString())
        entry.slot.webView?.onResume()
        entry.slot.webView?.visibility = View.VISIBLE
    }

    fun sendCommand(commandJson: String) = runOnMain {
        if (entries.isEmpty()) return@runOnMain
        val parsed = runCatching { JSONObject(commandJson) }.getOrNull()
        val type = parsed?.optString("type").orEmpty()
        if (type == "set_audio") {
            for (entry in entries.values) {
                entry.slot.dispatch("overlay:command", commandJson)
            }
            return@runOnMain
        }
        val targetId = when (type) {
            "start" -> parsed?.optJSONObject("payload")?.optString("queueEntryId").orEmpty()
            "live_chunk", "live_stop" -> parsed?.optString("streamId").orEmpty()
            else -> ""
        }
        val target = if (targetId.isNotBlank()) entries[targetId] else entries.values.lastOrNull()
        target?.slot?.webView?.onResume()
        target?.slot?.dispatch("overlay:command", commandJson)
    }

    fun hide(expectedQueueEntryId: String?) = runOnMain {
        if (expectedQueueEntryId.isNullOrBlank()) {
            destroyAll()
            return@runOnMain
        }
        val removed = entries.remove(expectedQueueEntryId)
        if (removed != null) {
            val stopCmd = JSONObject().put("type", "stop").toString()
            removed.slot.dispatchIfReady("overlay:command", stopCmd)
            removed.slot.destroy()
        }
        val eventJson = JSONObject()
            .put("type", "overlay_dismissed")
            .put("queueEntryId", expectedQueueEntryId)
            .toString()
        RadioBridgePlugin.emitRawEvent("radio:action", eventJson)
    }

    fun moveBy(deltaX: Float, deltaY: Float, entryId: String? = null) = runOnMain {
        val entry = if (!entryId.isNullOrBlank()) entries[entryId] else entries.values.lastOrNull()
        entry ?: return@runOnMain
        val view = entry.slot.webView ?: return@runOnMain
        val params = entry.slot.layoutParams ?: return@runOnMain
        val (screenW, screenH) = screenSize()
        val nextX = OverlayBounds.clampCoordinate(params.x + deltaX.toInt(), params.width, screenW, 8)
        val nextY = OverlayBounds.clampCoordinate(params.y + deltaY.toInt(), params.height, screenH, 24)
        params.x = nextX
        params.y = nextY
        entry.userMoved = true
        try {
            windowManager.updateViewLayout(view, params)
        } catch (err: Exception) {
            Log.e("MediaOverlayPool", "Failed to move overlay '$entryId'", err)
        }
        OverlayPrefs.saveMediaPosition(context, nextX, nextY)
    }

    fun resize(width: Int, height: Int, hudScale: Float, entryId: String? = null) = runOnMain {
        val entry = if (!entryId.isNullOrBlank()) entries[entryId] else entries.values.lastOrNull()
        entry ?: return@runOnMain
        entry.lastAspect = width.coerceAtLeast(1) to height.coerceAtLeast(1)
        val (screenW, screenH) = screenSize()
        applySize(entry, screenW, screenH, hudScale)
    }

    fun setHudScale(hudScale: Float) = runOnMain {
        val (screenW, screenH) = screenSize()
        val scaleJson = JSONObject().put("scale", hudScale.toDouble()).toString()
        for (entry in entries.values) {
            applySize(entry, screenW, screenH, hudScale)
            entry.slot.dispatchIfReady("ui:hud_scale", scaleJson)
        }
    }

    fun destroyAll() = runOnMain {
        for (entry in entries.values) {
            entry.slot.destroy()
        }
        entries.clear()
    }

    private fun ensureEntry(entryId: String, hudScale: Float): MediaEntry {
        entries[entryId]?.let { return it }

        val toEvict = evictOverflowKeys(entries.keys.toList(), MAX_MEDIA_OVERLAYS - 1)
        for (oldId in toEvict) {
            entries.remove(oldId)?.slot?.destroy()
        }

        val usedIndices = entries.values.map { it.slotIndex }.toSet()
        val slotIndex = (0 until MAX_MEDIA_OVERLAYS).firstOrNull { it !in usedIndices } ?: 0
        val (screenW, screenH) = screenSize()
        val aspect = 16 to 9
        val (fitW, fitH) = OverlayBounds.computeFittedSize(aspect.first, aspect.second, screenW, screenH, hudScale)
        val totalH = fitH + dp(32)
        val (savedX, savedY) = OverlayPrefs.loadMediaPosition(context, dp(8), dp(48))
        val existingRects = entries.values.mapNotNull { entry ->
            val p = entry.slot.layoutParams ?: return@mapNotNull null
            OverlayRect(p.x, p.y, p.width, p.height)
        }
        val (placedX, placedY) = OverlayPlacement.findNonOverlappingPosition(
            width = fitW,
            height = totalH,
            existing = existingRects,
            screenW = screenW,
            screenH = screenH,
            baseX = savedX,
            baseY = savedY,
            marginX = dp(8),
            marginTop = dp(36),
            marginBottom = dp(24),
            gapPx = dp(8),
        )
        val params = WindowManager.LayoutParams(
            fitW,
            totalH,
            overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = placedX
            y = placedY
        }

        val slot = OverlaySlot(context, windowManager, "overlay")
        val callbacks = object : OverlayHostCallbacks {
            override fun onMoveOverlayBy(deltaX: Float, deltaY: Float) = moveBy(deltaX, deltaY, entryId)
            override fun onHideOverlay(queueEntryId: String) = hide(queueEntryId.ifBlank { entryId })
            override fun onOverlayPresented(queueEntryId: String) {
                RadioBridgePlugin.emitRawEvent("overlay:presented", JSONObject().put("queueEntryId", queueEntryId).toString())
            }
            override fun onClipMuteToggle(mediaId: String) {
                RadioBridgePlugin.emitRawEvent("overlay:clip_mute_toggle", JSONObject().put("mediaId", mediaId).toString())
            }
            override fun onResizeOverlay(width: Int, height: Int) = resize(width, height, hudScale, entryId)
        }
        slot.ensureAttached(params, callbacks)
        val created = MediaEntry(entryId = entryId, slot = slot, lastAspect = aspect, slotIndex = slotIndex)
        entries[entryId] = created
        return created
    }

    private fun applySize(entry: MediaEntry, screenW: Int, screenH: Int, hudScale: Float) {
        val view = entry.slot.webView ?: return
        val params = entry.slot.layoutParams ?: return
        val (fitW, fitH) = OverlayBounds.computeFittedSize(
            entry.lastAspect.first,
            entry.lastAspect.second,
            screenW,
            screenH,
            hudScale,
        )
        params.width = fitW
        params.height = fitH + dp(32)
        val marginX = dp(8)
        val marginTop = dp(36)
        val marginBottom = dp(24)
        val gapPx = dp(8)
        if (!entry.userMoved) {
            val otherRects = entries.values
                .filter { it.entryId != entry.entryId }
                .mapNotNull { other ->
                    val p = other.slot.layoutParams ?: return@mapNotNull null
                    OverlayRect(p.x, p.y, p.width, p.height)
                }
            val currentRect = OverlayRect(params.x, params.y, params.width, params.height)
            val overlapsAny = otherRects.any { currentRect.overlapArea(it) > 0L }
            if (overlapsAny || otherRects.isNotEmpty()) {
                val (placedX, placedY) = OverlayPlacement.findNonOverlappingPosition(
                    width = params.width,
                    height = params.height,
                    existing = otherRects,
                    screenW = screenW,
                    screenH = screenH,
                    baseX = params.x,
                    baseY = params.y,
                    marginX = marginX,
                    marginTop = marginTop,
                    marginBottom = marginBottom,
                    gapPx = gapPx,
                )
                params.x = placedX
                params.y = placedY
            } else {
                params.x = OverlayBounds.clampCoordinate(params.x, params.width, screenW, marginX)
                params.y = OverlayBounds.clampCoordinate(params.y, params.height, screenH, marginTop)
            }
        } else {
            params.x = OverlayBounds.clampCoordinate(params.x, params.width, screenW, marginX)
            params.y = OverlayBounds.clampCoordinate(params.y, params.height, screenH, marginTop)
        }
        try {
            windowManager.updateViewLayout(view, params)
        } catch (err: Exception) {
            Log.e("MediaOverlayPool", "Failed to resize overlay '${entry.entryId}'", err)
        }
    }

    companion object {
        const val MAX_MEDIA_OVERLAYS = 3
        const val CASCADE_STEP_DP = 24

        fun evictOverflowKeys(keys: List<String>, maxRemaining: Int): List<String> {
            val safeMax = maxRemaining.coerceAtLeast(0)
            val overflow = keys.size - safeMax
            return if (overflow > 0) keys.take(overflow) else emptyList()
        }

        fun cascadeOffsetDp(slotIndex: Int): Int = (slotIndex.coerceAtLeast(0) % MAX_MEDIA_OVERLAYS) * CASCADE_STEP_DP
    }
}
