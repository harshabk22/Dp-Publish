package com.messmate.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var errorOverlay: LinearLayout
    private lateinit var errorDetailsView: TextView
    private lateinit var bridge: MessMateNativeBridge

    private val serverUri: Uri by lazy { Uri.parse(BuildConfig.SERVER_URL) }

    private var mainFrameLoadFailed = false
    private var pendingWebPermissionRequest: PermissionRequest? = null
    private var pendingFileChooserTitle: String? = null
    private var cameraPermissionAskedForChooser = false
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraPhotoUri: Uri? = null
    private var pendingCameraPhotoFile: File? = null
    private var backCallback: OnBackPressedCallback? = null

    private val cameraPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            val request = pendingWebPermissionRequest
            pendingWebPermissionRequest = null
            if (request != null) {
                if (granted) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                } else {
                    request.deny()
                }
                return@registerForActivityResult
            }

            val chooserTitle = pendingFileChooserTitle
            pendingFileChooserTitle = null
            if (chooserTitle != null && filePathCallback != null) {
                if (!launchFileChooserInternal(chooserTitle, includeCamera = granted)) {
                    val cb = filePathCallback
                    filePathCallback = null
                    cb?.onReceiveValue(null)
                }
            }
        }

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val callback = filePathCallback
            filePathCallback = null
            val cameraFile = pendingCameraPhotoFile
            val cameraUri = pendingCameraPhotoUri
            pendingCameraPhotoFile = null
            pendingCameraPhotoUri = null

            if (callback == null) {
                cameraFile?.delete()
                return@registerForActivityResult
            }

            if (result.resultCode != Activity.RESULT_OK) {
                cameraFile?.delete()
                callback.onReceiveValue(null)
                return@registerForActivityResult
            }

            val data = result.data
            val clipCount = data?.clipData?.itemCount ?: 0
            val uris: Array<Uri>? = when {
                clipCount > 0 -> Array(clipCount) { i -> data!!.clipData!!.getItemAt(i).uri }
                data?.data != null -> arrayOf(data.data!!)
                cameraUri != null && cameraFile != null && cameraFile.exists() && cameraFile.length() > 0L -> arrayOf(cameraUri)
                else -> null
            }
            if (uris == null || (cameraUri != null && uris.none { it == cameraUri })) {
                cameraFile?.delete()
            }
            callback.onReceiveValue(uris)
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        )
        super.onCreate(savedInstanceState)

        val rootContainer = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#F2F2F7"))
        }

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            WindowInsetsCompat.CONSUMED
        }

        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        errorOverlay = buildErrorOverlay()
        rootContainer.addView(webView)
        rootContainer.addView(errorOverlay)
        setContentView(rootContainer)

        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        configureWebView()
        setupBackNavigation()

        val restored = savedInstanceState?.let { webView.restoreState(it) }
        if (restored == null) {
            webView.loadUrl(BuildConfig.SERVER_URL)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = true
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            userAgentString = "$userAgentString MessMateAndroid/2.0"
        }

        bridge = MessMateNativeBridge(this, webView, BuildConfig.SERVER_URL)
        webView.addJavascriptInterface(bridge, "MessMateNative")

        webView.setDownloadListener { url, _, contentDisposition, mimeType, _ ->
            val parsed = runCatching { Uri.parse(url) }.getOrNull()
            if (url.startsWith("http", ignoreCase = true) && isTrustedOrigin(parsed)) {
                val filename = URLUtil.guessFileName(url, contentDisposition, mimeType)
                bridge.downloadPdf(url, filename)
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val targetUri = request.url
                if (isTrustedOrigin(targetUri)) {
                    return false
                }
                val scheme = targetUri.scheme?.lowercase(Locale.US)
                if ((request.isForMainFrame || request.hasGesture()) && (scheme == "http" || scheme == "https")) {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, targetUri))
                    } catch (_: ActivityNotFoundException) {
                        // Ignore when no browser handler exists
                    }
                }
                return true
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                mainFrameLoadFailed = false
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                if (!mainFrameLoadFailed && url != null && url.startsWith("http")) {
                    errorOverlay.visibility = View.GONE
                }
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError
            ) {
                super.onReceivedError(view, request, error)
                if (request.isForMainFrame) {
                    mainFrameLoadFailed = true
                    showConnectionError("${error.description} (${BuildConfig.SERVER_URL})")
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    if (!isTrustedOrigin(request.origin)) {
                        request.deny()
                        return@runOnUiThread
                    }
                    val wantsVideo = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                    if (!wantsVideo) {
                        request.deny()
                        return@runOnUiThread
                    }
                    if (hasCameraPermission()) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                    } else {
                        pendingWebPermissionRequest?.deny()
                        pendingWebPermissionRequest = request
                        cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                    }
                }
            }

            override fun onPermissionRequestCanceled(request: PermissionRequest) {
                runOnUiThread {
                    if (pendingWebPermissionRequest === request) {
                        pendingWebPermissionRequest = null
                    }
                }
            }

            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                pendingCameraPhotoFile?.delete()
                pendingCameraPhotoFile = null
                pendingCameraPhotoUri = null
                this@MainActivity.filePathCallback = filePathCallback

                val title = fileChooserParams.title?.toString()?.takeIf { it.isNotBlank() }
                    ?: "Select or Capture Meal Photo"

                if (hasCameraPermission() || cameraPermissionAskedForChooser) {
                    val launched = launchFileChooserInternal(title, includeCamera = hasCameraPermission())
                    if (!launched) {
                        this@MainActivity.filePathCallback = null
                    }
                    return launched
                }

                cameraPermissionAskedForChooser = true
                pendingFileChooserTitle = title
                return try {
                    cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                    true
                } catch (_: Exception) {
                    pendingFileChooserTitle = null
                    this@MainActivity.filePathCallback = null
                    false
                }
            }
        }
    }

    private fun launchFileChooserInternal(title: String, includeCamera: Boolean): Boolean {
        val galleryIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "image/*"
        }

        val chooserIntent = Intent(Intent.ACTION_CHOOSER).apply {
            putExtra(Intent.EXTRA_INTENT, galleryIntent)
            putExtra(Intent.EXTRA_TITLE, title)
        }

        if (includeCamera) {
            createCameraCaptureIntent()?.let { captureIntent ->
                chooserIntent.putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(captureIntent))
            }
        }

        return try {
            fileChooserLauncher.launch(chooserIntent)
            true
        } catch (_: Exception) {
            pendingCameraPhotoFile?.delete()
            pendingCameraPhotoFile = null
            pendingCameraPhotoUri = null
            false
        }
    }

    private fun createCameraCaptureIntent(): Intent? {
        return try {
            val captureDir = File(cacheDir, "camera").apply { mkdirs() }
            val stamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date())
            val photoFile = File.createTempFile("MEAL_${stamp}_", ".jpg", captureDir)
            val photoUri = FileProvider.getUriForFile(this, "${packageName}.fileprovider", photoFile)
            pendingCameraPhotoFile = photoFile
            pendingCameraPhotoUri = photoUri
            Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                putExtra(MediaStore.EXTRA_OUTPUT, photoUri)
                clipData = ClipData.newRawUri("meal_capture", photoUri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            }
        } catch (_: Exception) {
            pendingCameraPhotoFile?.delete()
            pendingCameraPhotoFile = null
            pendingCameraPhotoUri = null
            null
        }
    }

    private fun hasCameraPermission(): Boolean {
        return ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun effectivePort(uri: Uri): Int {
        if (uri.port != -1) return uri.port
        return when (uri.scheme?.lowercase(Locale.US)) {
            "https" -> 443
            "http" -> 80
            else -> -1
        }
    }

    private fun isTrustedOrigin(uri: Uri?): Boolean {
        if (uri == null) return false
        val scheme = uri.scheme?.lowercase(Locale.US) ?: return false
        val expectedScheme = serverUri.scheme?.lowercase(Locale.US) ?: return false
        val host = uri.host ?: return false
        val expectedHost = serverUri.host ?: return false
        val port = effectivePort(uri)
        val expectedPort = effectivePort(serverUri)
        if (scheme == expectedScheme && host.equals(expectedHost, ignoreCase = true) && port == expectedPort) {
            return true
        }
        val isLoopback = host.equals("localhost", ignoreCase = true) || host.equals("127.0.0.1", ignoreCase = true)
        return BuildConfig.DEBUG && isLoopback && scheme == "http" && port == expectedPort
    }

    private fun buildErrorOverlay(): LinearLayout {
        val density = resources.displayMetrics.density
        val pad = (24 * density).toInt()

        errorDetailsView = TextView(this).apply {
            textSize = 14f
            setTextColor(Color.parseColor("#636366"))
            gravity = Gravity.CENTER
        }

        val titleView = TextView(this).apply {
            text = "Cannot Reach MessMate Server"
            textSize = 20f
            setTextColor(Color.parseColor("#1C1C1E"))
            gravity = Gravity.CENTER
        }

        val isLocalServer = serverUri.host.equals("localhost", ignoreCase = true) ||
            serverUri.host.equals("127.0.0.1", ignoreCase = true)
        val tipView = TextView(this).apply {
            text = if (isLocalServer) {
                "For USB debugging, make sure `npm run dev` is running on your Mac and `adb reverse tcp:3000 tcp:3000` is active."
            } else {
                "Check your internet connection and verify the MessMate cloud server is reachable, then tap Retry Connection."
            }
            textSize = 13f
            setTextColor(Color.parseColor("#636366"))
            gravity = Gravity.CENTER
            setPadding(0, (12 * density).toInt(), 0, (20 * density).toInt())
        }

        val retryButton = Button(this).apply {
            text = "Retry Connection"
            setBackgroundColor(Color.parseColor("#006948"))
            setTextColor(Color.WHITE)
            setOnClickListener {
                mainFrameLoadFailed = false
                errorOverlay.visibility = View.GONE
                webView.loadUrl(BuildConfig.SERVER_URL)
            }
        }

        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#F2F2F7"))
            setPadding(pad, pad, pad, pad)
            visibility = View.GONE
            addView(titleView)
            addView(errorDetailsView)
            addView(tipView)
            addView(retryButton)
        }
    }

    private fun showConnectionError(details: String) {
        errorDetailsView.text = details
        errorOverlay.visibility = View.VISIBLE
    }

    private fun setupBackNavigation() {
        val callback = object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "window.MessMateHandleBack ? window.MessMateHandleBack() : 'exit';"
                ) { outcome ->
                    if (isFinishing || isDestroyed) return@evaluateJavascript
                    if (outcome == "\"handled\"") {
                        return@evaluateJavascript
                    }
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        }
        backCallback = callback
        onBackPressedDispatcher.addCallback(this, callback)
    }

    override fun onResume() {
        super.onResume()
        backCallback?.isEnabled = true
        webView.onResume()
        bridge.onHostResume()
    }

    override fun onPause() {
        bridge.onHostPause()
        webView.onPause()
        super.onPause()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onDestroy() {
        pendingWebPermissionRequest?.deny()
        pendingWebPermissionRequest = null
        pendingFileChooserTitle = null
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        pendingCameraPhotoFile?.delete()
        pendingCameraPhotoFile = null
        pendingCameraPhotoUri = null
        bridge.shutdown()
        webView.destroy()
        super.onDestroy()
    }
}
