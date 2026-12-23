package com.danrejk.mediasharecomms

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class RadioNotificationActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            RadioNotificationBuilder.ACTION_TOGGLE_OVERLAY -> {
                RadioBridgePlugin.emitRadioAction("toggle_overlay")
            }
            RadioNotificationBuilder.ACTION_TOGGLE_DND -> {
                RadioBridgePlugin.emitRadioAction("toggle_dnd")
            }
            RadioNotificationBuilder.ACTION_POWER_OFF -> {
                RadioBridgePlugin.emitRadioAction("power_off")
                RadioForegroundService.stop(context)
            }
        }
    }
}
