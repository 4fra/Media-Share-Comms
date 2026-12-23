package com.danrejk.mediasharecomms

import android.content.Context
import android.view.WindowManager
import android.webkit.WebView

class OverlaySlot(
    private val context: Context,
    private val windowManager: WindowManager,
    private val windowParam: String,
) {
    var webView: WebView? = null
        private set
    var layoutParams: WindowManager.LayoutParams? = null
        private set

    private var ready = false
    private val pending = mutableListOf<Pair<String, String>>()

    fun isAttached(): Boolean = webView != null

    fun ensureAttached(
        params: WindowManager.LayoutParams,
        hostCallbacks: OverlayHostCallbacks? = null,
    ): WebView {
        webView?.let { return it }
        val wv = OverlayWebViewFactory.create(context, windowParam, hostCallbacks) { readyView ->
            ready = true
            val queued = pending.toList()
            pending.clear()
            for ((channel, payload) in queued) {
                OverlayWebViewFactory.dispatchEvent(readyView, channel, payload)
            }
        }
        layoutParams = params
        webView = wv
        runCatching { windowManager.addView(wv, params) }
        return wv
    }

    fun dispatch(channel: String, payloadJson: String) {
        val current = webView
        if (current != null && ready) {
            OverlayWebViewFactory.dispatchEvent(current, channel, payloadJson)
        } else {
            pending.add(channel to payloadJson)
        }
    }

    fun dispatchIfReady(channel: String, payloadJson: String) {
        if (webView != null && ready) {
            OverlayWebViewFactory.dispatchEvent(webView, channel, payloadJson)
        }
    }

    fun destroy() {
        val view = webView ?: return
        runCatching { windowManager.removeView(view) }
        runCatching {
            view.stopLoading()
            view.destroy()
        }
        webView = null
        layoutParams = null
        ready = false
        pending.clear()
    }
}
