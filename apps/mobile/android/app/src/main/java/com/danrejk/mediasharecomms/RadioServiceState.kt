package com.danrejk.mediasharecomms

import android.content.Context

enum class RadioMode(val wireName: String) {
    HUD("hud"),
    BACKGROUND("background"),
    DND("dnd"),
    OFF("off");

    companion object {
        fun fromWire(raw: String?): RadioMode =
            entries.firstOrNull { it.wireName == raw } ?: BACKGROUND
    }
}

data class RadioServiceState(
    val active: Boolean = false,
    val roomName: String = "Media Share",
    val presence: String = "online",
    val overlayEnabled: Boolean = true,
    val mode: RadioMode = RadioMode.OFF,
) {
    companion object {
        fun resolveMode(
            active: Boolean,
            presence: String,
            overlayEnabled: Boolean,
            overlayPermitted: Boolean,
        ): RadioMode {
            if (!active) return RadioMode.OFF
            if (presence == "afk") return RadioMode.DND
            return if (overlayEnabled && overlayPermitted) {
                RadioMode.HUD
            } else {
                RadioMode.BACKGROUND
            }
        }
    }
}

object OverlayBounds {
    fun clampCoordinate(value: Int, size: Int, screenSize: Int, minPadding: Int = 0): Int {
        val maxPos = (screenSize - size - minPadding).coerceAtLeast(minPadding)
        return value.coerceIn(minPadding, maxPos)
    }

    fun computeFittedSize(
        contentWidth: Int,
        contentHeight: Int,
        screenWidth: Int,
        screenHeight: Int,
        widthFraction: Float = 0.68f,
        maxHeightFraction: Float = 0.45f,
    ): Pair<Int, Int> {
        val safeW = contentWidth.coerceAtLeast(1)
        val safeH = contentHeight.coerceAtLeast(1)
        val aspect = safeW.toFloat() / safeH.toFloat()
        val maxW = (screenWidth * widthFraction).toInt().coerceAtLeast(220)
        val maxH = (screenHeight * maxHeightFraction).toInt().coerceAtLeast(140)
        var targetW = maxW
        var targetH = (targetW / aspect).toInt()
        if (targetH > maxH) {
            targetH = maxH
            targetW = (targetH * aspect).toInt()
        }
        return targetW.coerceAtLeast(180) to targetH.coerceAtLeast(100)
    }
}

object OverlayPrefs {
    private const val PREFS_NAME = "msc_overlay_prefs"
    private const val KEY_MEDIA_X = "media_x"
    private const val KEY_MEDIA_Y = "media_y"

    fun loadMediaPosition(context: Context, defaultX: Int, defaultY: Int): Pair<Int, Int> {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getInt(KEY_MEDIA_X, defaultX) to prefs.getInt(KEY_MEDIA_Y, defaultY)
    }

    fun saveMediaPosition(context: Context, x: Int, y: Int) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putInt(KEY_MEDIA_X, x)
            .putInt(KEY_MEDIA_Y, y)
            .apply()
    }
}
