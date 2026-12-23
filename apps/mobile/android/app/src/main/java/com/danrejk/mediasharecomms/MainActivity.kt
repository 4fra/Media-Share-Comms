package com.danrejk.mediasharecomms

import android.content.Intent
import android.os.Bundle
import android.webkit.PermissionRequest
import com.getcapacitor.BridgeActivity
import com.getcapacitor.BridgeWebChromeClient
import org.json.JSONObject

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(RadioBridgePlugin::class.java)
        super.onCreate(savedInstanceState)
        configureWebView()
        handleShareIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleShareIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        val granted = DeviceHelpers.canDrawOverlays(this)
        val payload = JSONObject()
            .put("type", "overlay_permission_changed")
            .put("granted", granted)
            .toString()
        RadioBridgePlugin.emitRawEvent("radio:action", payload)
    }

    override fun onPause() {
        super.onPause()
        // Keep the main WebView alive while the Zello-style Foreground Service is running
        // so WebSocket sync, live PTT audio, and overlay event routing stay uninterrupted.
        if (RadioForegroundService.isRunning) {
            bridge?.webView?.onResume()
            bridge?.webView?.resumeTimers()
        }
    }

    override fun onStop() {
        super.onStop()
        if (RadioForegroundService.isRunning) {
            bridge?.webView?.onResume()
            bridge?.webView?.resumeTimers()
        }
    }

    private fun configureWebView() {
        val currentBridge = bridge ?: return
        val webView = currentBridge.webView ?: return
        webView.settings.apply {
            mediaPlaybackRequiresUserGesture = false
            domStorageEnabled = true
            javaScriptEnabled = true
        }
        webView.webChromeClient = object : BridgeWebChromeClient(currentBridge) {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    request.grant(request.resources)
                }
            }
        }
    }

    private fun handleShareIntent(intent: Intent?) {
        if (intent?.action != Intent.ACTION_SEND) return
        Thread {
            val shareJson = ShareIntentParser.parseSendIntent(applicationContext, intent)
            if (shareJson != null) {
                RadioBridgePlugin.emitShareIntent(shareJson)
            }
        }.start()
    }
}
