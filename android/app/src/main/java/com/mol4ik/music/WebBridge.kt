package com.mol4ik.music

import android.content.Intent
import android.net.Uri
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * JavaScript interface exposed to the WebView as `window.Mol4ik`.
 *
 * The JS side calls `call(op, argsJson, id)`. The blocking Rust call runs on
 * an executor and the response is delivered back as
 * `window.onMol4ikResult(id, payload)`.
 */
class WebBridge(private val activity: MainActivity, private val webView: WebView) {
    private val executor = Executors.newSingleThreadExecutor()

    @JavascriptInterface
    fun call(op: String, argsJson: String, id: Int) {
        executor.execute {
            val response = try {
                NativeBridge.nativeRequest(op, argsJson)
            } catch (error: Throwable) {
                val message = error.message ?: error.javaClass.simpleName
                """{"ok":false,"error":${JSONObject.quote("Ядро недоступно: $message")}}"""
            }
            val quoted = JSONObject.quote(response)
            activity.runOnUiThread {
                webView.evaluateJavascript(
                    "window.onMol4ikResult && window.onMol4ikResult($id, $quoted)",
                    null,
                )
            }
        }
    }

    @JavascriptInterface
    fun openUrl(url: String) {
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
            activity.startActivity(intent)
        } catch (_: Throwable) {
            // No browser installed — the code is still shown and copyable.
        }
    }

    @JavascriptInterface
    fun version(): String {
        return try {
            NativeBridge.nativeVersion()
        } catch (_: Throwable) {
            """{"name":"Mol4ikMusic","version":"0.1.0"}"""
        }
    }
}
