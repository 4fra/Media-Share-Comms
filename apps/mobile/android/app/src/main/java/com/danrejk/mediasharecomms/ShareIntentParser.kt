package com.danrejk.mediasharecomms

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import org.json.JSONObject
import java.io.ByteArrayOutputStream

object ShareIntentParser {
    private const val MAX_SHARED_FILE_BYTES = 25 * 1024 * 1024 // 25 MiB cap for JS bridge transfer

    fun extractFirstUrl(rawText: String): String? {
        val trimmed = rawText.trim()
        if (trimmed.isEmpty()) return null
        val match = Regex("https?://[^\\s<>\"]+", RegexOption.IGNORE_CASE).find(trimmed)
        return match?.value
    }

    fun parseSendIntent(context: Context, intent: Intent?): JSONObject? {
        if (intent == null || intent.action != Intent.ACTION_SEND) {
            return null
        }
        val mimeType = intent.type ?: ""
        if (mimeType.startsWith("text/")) {
            val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()
            if (sharedText.isEmpty()) return null
            return JSONObject().apply {
                put("kind", "text")
                put("text", sharedText)
            }
        }

        val streamUri = resolveStreamUri(intent) ?: return null
        return readUriToJson(context, streamUri, mimeType)
    }

    @Suppress("DEPRECATION")
    private fun resolveStreamUri(intent: Intent): Uri? {
        return if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
            intent.getParcelableExtra(Intent.EXTRA_STREAM)
        }
    }

    private fun readUriToJson(context: Context, uri: Uri, fallbackMime: String): JSONObject? {
        val resolver = context.contentResolver
        val resolvedMime = resolver.getType(uri) ?: fallbackMime.ifBlank { "application/octet-stream" }
        val fileName = resolveFileName(context, uri) ?: "udostepniony-plik"

        return try {
            resolver.openInputStream(uri)?.use { input ->
                val out = ByteArrayOutputStream()
                val buf = ByteArray(16 * 1024)
                var total = 0
                while (true) {
                    val read = input.read(buf)
                    if (read <= 0) break
                    total += read
                    if (total > MAX_SHARED_FILE_BYTES) {
                        return null
                    }
                    out.write(buf, 0, read)
                }
                val encoded = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
                JSONObject().apply {
                    put("kind", "file")
                    put("name", fileName)
                    put("mimeType", resolvedMime)
                    put("base64Data", encoded)
                }
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun resolveFileName(context: Context, uri: Uri): String? {
        return try {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (idx >= 0) cursor.getString(idx) else null
                    } else {
                        null
                    }
                }
        } catch (_: Exception) {
            null
        }
    }
}
