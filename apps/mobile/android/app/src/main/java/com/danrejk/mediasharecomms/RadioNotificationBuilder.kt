package com.danrejk.mediasharecomms

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat

object RadioNotificationBuilder {
    const val CHANNEL_FOREGROUND = "radio_foreground"
    const val CHANNEL_EVENTS = "radio_events"
    const val FOREGROUND_NOTIFICATION_ID = 4101

    const val ACTION_TOGGLE_OVERLAY = "com.danrejk.mediasharecomms.ACTION_TOGGLE_OVERLAY"
    const val ACTION_TOGGLE_DND = "com.danrejk.mediasharecomms.ACTION_TOGGLE_DND"
    const val ACTION_POWER_OFF = "com.danrejk.mediasharecomms.ACTION_POWER_OFF"

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val fgChannel = NotificationChannel(
            CHANNEL_FOREGROUND,
            "Radio aktywne (Zello)",
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "Stałe powiadomienie utrzymujące łączność głosową i nakładki w tle."
            setShowBadge(false)
            enableVibration(false)
            setSound(null, null)
        }

        val eventsChannel = NotificationChannel(
            CHANNEL_EVENTS,
            "Wiadomości i media",
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = "Powiadomienia o czacie, klipach i sygnałach w trybie tła."
            setShowBadge(true)
        }

        nm.createNotificationChannel(fgChannel)
        nm.createNotificationChannel(eventsChannel)
    }

    fun buildForegroundNotification(
        context: Context,
        state: RadioServiceState,
    ): Notification {
        ensureChannels(context)

        val openAppIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPi = PendingIntent.getActivity(
            context,
            0,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val statusText = when (state.mode) {
            RadioMode.HUD -> "HUD AKTYWNY · nakładki nad apkami"
            RadioMode.BACKGROUND -> "TŁO (ZELLO) · powiadomienia + audio PTT"
            RadioMode.DND -> "DND · cisza na kanale"
            RadioMode.OFF -> "Radio wyłączone"
        }

        val hudLabel = if (state.overlayEnabled && state.mode != RadioMode.DND) {
            "HUD OFF"
        } else {
            "HUD ON"
        }
        val dndLabel = if (state.presence == "afk") "DND OFF" else "DND"

        return NotificationCompat.Builder(context, CHANNEL_FOREGROUND)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Media Share Comms · #${state.roomName}")
            .setContentText(statusText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(contentPi)
            .addAction(0, hudLabel, actionPendingIntent(context, 1, ACTION_TOGGLE_OVERLAY))
            .addAction(0, dndLabel, actionPendingIntent(context, 2, ACTION_TOGGLE_DND))
            .addAction(0, "Wyłącz", actionPendingIntent(context, 3, ACTION_POWER_OFF))
            .build()
    }

    fun postEventNotification(
        context: Context,
        id: String,
        title: String,
        body: String,
        silent: Boolean,
    ) {
        ensureChannels(context)
        val openAppIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPi = PendingIntent.getActivity(
            context,
            id.hashCode(),
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val notification = NotificationCompat.Builder(context, CHANNEL_EVENTS)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setSilent(silent)
            .setContentIntent(contentPi)
            .build()

        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(id.hashCode(), notification)
    }

    private fun actionPendingIntent(
        context: Context,
        requestCode: Int,
        action: String,
    ): PendingIntent {
        val intent = Intent(context, RadioNotificationActionReceiver::class.java).apply {
            this.action = action
        }
        return PendingIntent.getBroadcast(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}
