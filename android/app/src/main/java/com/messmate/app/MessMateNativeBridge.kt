package com.messmate.app

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.SystemClock
import android.provider.MediaStore
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URI
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * Native Android bridge fulfilling the `window.MessMateNative` contract in `public/app.js`.
 */
class MessMateNativeBridge(
    private val activity: AppCompatActivity,
    private val webView: WebView,
    private val serverUrl: String
) : SensorEventListener {

    private val prefs = activity.getSharedPreferences("messmate_native", Context.MODE_PRIVATE)
    private val sensorManager = activity.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private val rotationSensor: Sensor? = sensorManager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)
    private val accelSensor: Sensor? = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
    private val executor = Executors.newSingleThreadExecutor()

    private val rotationMatrix = FloatArray(9)
    private val orientationAngles = FloatArray(3)

    @Volatile
    private var lastPitchDeg: Double = -1.0

    @Volatile
    private var lastDispatchMs: Long = 0L

    @Volatile
    private var hostResumed: Boolean = false

    @Volatile
    private var sensorsActiveForScreen: Boolean = false

    fun onHostResume() {
        hostResumed = true
        if (sensorsActiveForScreen) {
            startSensors()
        }
    }

    fun onHostPause() {
        hostResumed = false
        stopSensors()
    }

    fun startSensors() {
        val sensor = rotationSensor ?: accelSensor ?: return
        sensorManager.registerListener(this, sensor, SensorManager.SENSOR_DELAY_UI)
    }

    fun stopSensors() {
        sensorManager.unregisterListener(this)
    }

    fun shutdown() {
        hostResumed = false
        sensorsActiveForScreen = false
        stopSensors()
        executor.shutdownNow()
    }

    @JavascriptInterface
    fun setSensorsActive(active: Boolean) {
        sensorsActiveForScreen = active
        runOnLiveUi {
            if (active && hostResumed) {
                startSensors()
            } else {
                stopSensors()
            }
        }
    }

    override fun onSensorChanged(event: SensorEvent) {
        val pitchDeg: Double = when (event.sensor.type) {
            Sensor.TYPE_ROTATION_VECTOR -> {
                SensorManager.getRotationMatrixFromVector(rotationMatrix, event.values)
                SensorManager.getOrientation(rotationMatrix, orientationAngles)
                // orientationAngles[1] is pitch in radians: 0 when horizontal, ~PI/2 when upright
                abs(Math.toDegrees(orientationAngles[1].toDouble())).coerceIn(0.0, 90.0)
            }
            Sensor.TYPE_ACCELEROMETER -> {
                val ax = event.values[0].toDouble()
                val ay = event.values[1].toDouble()
                val az = event.values[2].toDouble()
                abs(Math.toDegrees(atan2(abs(ay), sqrt(ax * ax + az * az)))).coerceIn(0.0, 90.0)
            }
            else -> return
        }

        val rounded = pitchDeg.roundToInt().toDouble()
        lastPitchDeg = rounded

        val now = SystemClock.elapsedRealtime()
        if (now - lastDispatchMs < 120L) return
        lastDispatchMs = now

        val valid = rounded in 35.0..60.0
        val badge = "${rounded.toInt()}° ANGLE"
        val warning = pitchGuidance(rounded)

        val js = "window.onNativePitchUpdate && window.onNativePitchUpdate(" +
            "${rounded.toInt()}, $valid, ${JSONObject.quote(badge)}, ${JSONObject.quote(warning)});"
        webView.post {
            if (!activity.isFinishing && !activity.isDestroyed) {
                webView.evaluateJavascript(js, null)
            }
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit

    private fun pitchGuidance(pitch: Double): String {
        return when {
            pitch < 0.0 -> "Initializing tilt sensor"
            pitch in 35.0..60.0 -> "Good camera angle"
            pitch < 35.0 -> "Tilt phone down a little"
            else -> "Hold phone flatter above plate"
        }
    }

    @JavascriptInterface
    fun isNativeAndroid(): Boolean = true

    @JavascriptInterface
    fun setAuthToken(token: String?) {
        prefs.edit().putString(KEY_AUTH_TOKEN, token ?: "").apply()
    }

    @JavascriptInterface
    fun clearAuthToken() {
        prefs.edit()
            .remove(KEY_AUTH_TOKEN)
            .remove(KEY_VESSEL_ID)
            .remove(KEY_MEAL_SLOT)
            .remove(KEY_DINING_CONTEXT)
            .apply()
    }

    @JavascriptInterface
    fun setActiveVesselId(vesselId: String?) {
        prefs.edit().putString(KEY_VESSEL_ID, vesselId ?: "").apply()
    }

    @JavascriptInterface
    fun setSelectedMealSlot(slotName: String?) {
        prefs.edit().putString(KEY_MEAL_SLOT, slotName ?: "").apply()
    }

    @JavascriptInterface
    fun setDiningContext(context: String?) {
        prefs.edit().putString(KEY_DINING_CONTEXT, context ?: "").apply()
    }

    @JavascriptInterface
    fun getPitchAngle(): Double = lastPitchDeg

    @JavascriptInterface
    fun getPitchBadge(): String? {
        val p = lastPitchDeg
        return if (p >= 0.0) "${p.toInt()}° ANGLE" else null
    }

    @JavascriptInterface
    fun getPitchWarning(): String? {
        val p = lastPitchDeg
        return if (p >= 0.0) pitchGuidance(p) else null
    }

    @JavascriptInterface
    fun isPitchValid(): Boolean {
        val p = lastPitchDeg
        return p in 35.0..60.0
    }

    private fun isSameOriginUri(baseUri: URI, targetUri: URI): Boolean {
        val baseScheme = baseUri.scheme?.lowercase(Locale.US) ?: return false
        val targetScheme = targetUri.scheme?.lowercase(Locale.US) ?: return false
        val baseHost = baseUri.host ?: return false
        val targetHost = targetUri.host ?: return false
        val basePort = if (baseUri.port != -1) baseUri.port else if (baseScheme == "https") 443 else 80
        val targetPort = if (targetUri.port != -1) targetUri.port else if (targetScheme == "https") 443 else 80
        return baseScheme == targetScheme &&
            baseHost.equals(targetHost, ignoreCase = true) &&
            basePort == targetPort
    }

    private fun runOnLiveUi(block: () -> Unit) {
        if (activity.isFinishing || activity.isDestroyed) return
        activity.runOnUiThread {
            if (!activity.isFinishing && !activity.isDestroyed) {
                block()
            }
        }
    }

    private fun runBackgroundTask(block: () -> Unit) {
        if (executor.isShutdown) return
        try {
            executor.execute(block)
        } catch (_: RejectedExecutionException) {
            // Activity shutting down cleanly
        }
    }

    @JavascriptInterface
    fun downloadPdf(pdfPath: String?, filename: String?) {
        val safePath = pdfPath?.trim().orEmpty()
        if (safePath.isEmpty()) return
        val safeName = sanitizeFilename(filename, "messmate_a4_calibration_target.pdf")

        runBackgroundTask {
            var conn: HttpURLConnection? = null
            try {
                val baseUri = URI(serverUrl)
                val targetUri = baseUri.resolve(safePath)
                if (!isSameOriginUri(baseUri, targetUri)) {
                    throw SecurityException("Off-origin PDF URL blocked")
                }

                val targetUrl = targetUri.toURL()
                conn = (targetUrl.openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    instanceFollowRedirects = false
                    connectTimeout = 10_000
                    readTimeout = 20_000
                    val token = prefs.getString(KEY_AUTH_TOKEN, "").orEmpty()
                    if (token.isNotBlank()) {
                        setRequestProperty("Authorization", "Bearer $token")
                    }
                }

                val code = conn.responseCode
                if (code !in 200..299) {
                    throw IllegalStateException("HTTP $code")
                }

                val bytes = conn.inputStream.use { it.readBytes() }
                val viewUri = savePdfToDownloadsAndCache(safeName, bytes)
                runOnLiveUi {
                    Toast.makeText(activity, "Saved $safeName", Toast.LENGTH_SHORT).show()
                    openFileIntent(viewUri, "application/pdf", "Open Calibration PDF")
                }
            } catch (e: Exception) {
                runOnLiveUi {
                    Toast.makeText(
                        activity,
                        "PDF download failed: ${e.message ?: "unknown error"}",
                        Toast.LENGTH_LONG
                    ).show()
                }
            } finally {
                conn?.disconnect()
            }
        }
    }

    @JavascriptInterface
    fun exportJsonFile(filename: String?, jsonStr: String?) {
        val safeName = sanitizeFilename(filename, "messmate_export.json")
        val content = jsonStr ?: "{}"
        runBackgroundTask {
            try {
                val exportDir = File(activity.cacheDir, "exports").apply { mkdirs() }
                val outFile = File(exportDir, safeName)
                outFile.writeText(content, Charsets.UTF_8)
                val uri = FileProvider.getUriForFile(
                    activity,
                    "${activity.packageName}.fileprovider",
                    outFile
                )
                runOnLiveUi {
                    val shareIntent = Intent(Intent.ACTION_SEND).apply {
                        type = "application/json"
                        putExtra(Intent.EXTRA_STREAM, uri)
                        putExtra(Intent.EXTRA_SUBJECT, safeName)
                        clipData = ClipData.newRawUri(safeName, uri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    activity.startActivity(Intent.createChooser(shareIntent, "Export MessMate Data"))
                }
            } catch (e: Exception) {
                runOnLiveUi {
                    Toast.makeText(
                        activity,
                        "Export failed: ${e.message ?: "unknown error"}",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
        }
    }

    private fun savePdfToDownloadsAndCache(safeName: String, bytes: ByteArray): Uri {
        // Also persist to MediaStore/Downloads when permitted so user can print at 100% scale anytime.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            runCatching {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                    put(MediaStore.Downloads.MIME_TYPE, "application/pdf")
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val resolver = activity.contentResolver
                val itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                if (itemUri != null) {
                    resolver.openOutputStream(itemUri)?.use { it.write(bytes) }
                    values.clear()
                    values.put(MediaStore.Downloads.IS_PENDING, 0)
                    resolver.update(itemUri, values, null, null)
                }
            }
        } else {
            runCatching {
                @Suppress("DEPRECATION")
                val downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                downloadsDir.mkdirs()
                FileOutputStream(File(downloadsDir, safeName)).use { it.write(bytes) }
            }
        }

        val exportDir = File(activity.cacheDir, "exports").apply { mkdirs() }
        val cacheFile = File(exportDir, safeName)
        cacheFile.writeBytes(bytes)
        return FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", cacheFile)
    }

    private fun openFileIntent(uri: Uri, mimeType: String, chooserTitle: String) {
        val viewIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, mimeType)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        try {
            if (viewIntent.resolveActivity(activity.packageManager) != null) {
                activity.startActivity(Intent.createChooser(viewIntent, chooserTitle))
                return
            }
        } catch (_: ActivityNotFoundException) {
            // Fall through to share chooser
        }
        val shareIntent = Intent(Intent.ACTION_SEND).apply {
            type = mimeType
            putExtra(Intent.EXTRA_STREAM, uri)
            clipData = ClipData.newRawUri(chooserTitle, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        activity.startActivity(Intent.createChooser(shareIntent, chooserTitle))
    }

    private fun sanitizeFilename(raw: String?, fallback: String): String {
        val base = raw?.let { File(it).name }
            ?.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            ?.trimStart('.')
        return if (base.isNullOrBlank() || base == "." || base == "..") fallback else base
    }

    companion object {
        private const val KEY_AUTH_TOKEN = "auth_token"
        private const val KEY_VESSEL_ID = "active_vessel_id"
        private const val KEY_MEAL_SLOT = "selected_meal_slot"
        private const val KEY_DINING_CONTEXT = "dining_context"
    }
}
