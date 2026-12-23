package com.danrejk.mediasharecomms

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import org.json.JSONObject

data class PlayUpdateStatus(
    val channel: String = "play_store",
    val status: String = "not_published",
    val updateAvailable: Boolean = false,
    val availableVersionCode: Int? = null,
    val playStoreUrl: String,
) {
    fun toMap(): Map<String, Any?> = mapOf(
        "channel" to channel,
        "status" to status,
        "updateAvailable" to updateAvailable,
        "availableVersionCode" to availableVersionCode,
        "playStoreUrl" to playStoreUrl,
    )

    fun toJson(): JSONObject = JSONObject().apply {
        for ((key, value) in toMap()) {
            put(key, value ?: JSONObject.NULL)
        }
    }
}

object PlayUpdateManager {
    fun buildPlayStoreUrl(packageName: String): String =
        "https://play.google.com/store/apps/details?id=$packageName"

    fun checkForUpdate(context: Context): PlayUpdateStatus {
        // TODO(play-store): Wire com.google.android.play:app-update-ktx once published.
        // Replace this stub with AppUpdateManagerFactory.create(context).appUpdateInfo
        // and map UpdateAvailability.UPDATE_AVAILABLE to status = "available".
        return PlayUpdateStatus(
            status = "not_published",
            updateAvailable = false,
            playStoreUrl = buildPlayStoreUrl(context.packageName),
        )
    }

    fun startUpdate(activity: Activity?, immediate: Boolean): JSONObject {
        // TODO(play-store): Launch Play Core Immediate or Flexible update flow via
        // AppUpdateManager.startUpdateFlowForResult(...) once Play Store listing is live.
        return JSONObject()
            .put("started", false)
            .put("reason", "not_published")
            .put("immediate", immediate)
            .put("hasActivity", activity != null)
    }

    fun openPlayStoreListing(context: Context): Boolean {
        val packageName = context.packageName
        val marketIntent = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$packageName")).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return try {
            context.startActivity(marketIntent)
            true
        } catch (_: Exception) {
            try {
                val webIntent = Intent(Intent.ACTION_VIEW, Uri.parse(buildPlayStoreUrl(packageName))).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(webIntent)
                true
            } catch (_: Exception) {
                false
            }
        }
    }
}
