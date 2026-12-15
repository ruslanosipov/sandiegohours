package com.sandiegohours.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.os.Message
import android.view.View
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var swipeRefresh: SwipeRefreshLayout
    private lateinit var progressBar: ProgressBar
    private lateinit var offlineView: LinearLayout
    private lateinit var splashOverlay: LinearLayout

    private var splashShownAtMs: Long = 0L
    private var splashDismissed = false

    @Volatile
    private var mapVisible = false

    private var pendingGeoOrigin: String? = null
    private var pendingGeoCallback: GeolocationPermissions.Callback? = null

    private val locationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        val granted = grants[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            grants[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        val origin = pendingGeoOrigin
        val callback = pendingGeoCallback
        pendingGeoOrigin = null
        pendingGeoCallback = null
        if (origin != null && callback != null) {
            callback.invoke(origin, granted, false)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        setContentView(R.layout.activity_main)

        val root = findViewById<FrameLayout>(R.id.root_container)
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        swipeRefresh = findViewById(R.id.swipe_refresh)
        webView = findViewById(R.id.web_view)
        progressBar = findViewById(R.id.progress_bar)
        offlineView = findViewById(R.id.offline_view)
        splashOverlay = findViewById(R.id.splash_overlay)
        val retryButton = findViewById<Button>(R.id.retry_button)

        splashShownAtMs = android.os.SystemClock.elapsedRealtime()
        if (savedInstanceState != null) {
            splashDismissed = true
            splashOverlay.visibility = View.GONE
        } else {
            // Safety cap so splash never lingers on flaky cellular
            splashOverlay.postDelayed({ dismissSplash() }, 2800L)
        }

        swipeRefresh.setColorSchemeColors(0xFF059669.toInt())
        swipeRefresh.setOnChildScrollUpCallback { _, _ ->
            mapVisible || webView.scrollY > 0
        }
        swipeRefresh.setOnRefreshListener {
            offlineView.visibility = View.GONE
            webView.reload()
        }

        retryButton.setOnClickListener {
            offlineView.visibility = View.GONE
            webView.loadUrl(webView.url ?: WebNavigationPolicy.HOME_URL)
        }

        configureWebView()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl(WebNavigationPolicy.HOME_URL)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            setGeolocationEnabled(true)
            cacheMode = WebSettings.LOAD_DEFAULT
            loadWithOverviewMode = true
            useWideViewPort = true
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = false
            mediaPlaybackRequiresUserGesture = false
        }

        webView.addJavascriptInterface(MapVisibilityBridge(), "AndroidBridge")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url?.toString() ?: return false
                return handleNavigation(url)
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                progressBar.visibility = View.VISIBLE
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                swipeRefresh.isRefreshing = false
                progressBar.visibility = View.GONE
                injectMapTouchGuard(view)
                dismissSplash()
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    swipeRefresh.isRefreshing = false
                    progressBar.visibility = View.GONE
                    offlineView.visibility = View.VISIBLE
                    dismissSplash()
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                progressBar.progress = newProgress
                if (newProgress >= 100) {
                    progressBar.visibility = View.GONE
                }
            }

            override fun onGeolocationPermissionsShowPrompt(
                origin: String?,
                callback: GeolocationPermissions.Callback?
            ) {
                if (origin == null || callback == null) return
                if (!WebNavigationPolicy.isTrustedGeolocationOrigin(origin)) {
                    callback.invoke(origin, false, false)
                    return
                }
                val hasFine = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.ACCESS_FINE_LOCATION
                ) == PackageManager.PERMISSION_GRANTED
                val hasCoarse = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.ACCESS_COARSE_LOCATION
                ) == PackageManager.PERMISSION_GRANTED

                if (hasFine || hasCoarse) {
                    callback.invoke(origin, true, false)
                } else {
                    pendingGeoOrigin = origin
                    pendingGeoCallback = callback
                    locationPermissionLauncher.launch(
                        arrayOf(
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION
                        )
                    )
                }
            }

            // Catch <a target="_blank"> links (Google Maps, restaurant websites, full menus)
            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                val tempWebView = WebView(this@MainActivity)
                tempWebView.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(
                        popupView: WebView?,
                        request: WebResourceRequest?
                    ): Boolean {
                        val url = request?.url?.toString()
                        if (!url.isNullOrBlank()) {
                            if (!handleNavigation(url)) {
                                webView.loadUrl(url)
                            }
                        }
                        tempWebView.destroy()
                        return true
                    }
                }
                transport.webView = tempWebView
                resultMsg.sendToTarget()
                return true
            }
        }
    }

    private fun injectMapTouchGuard(view: WebView?) {
        // Disable SwipeRefreshLayout completely while Map view is visible so it never steals touch events
        val js = """
            (function() {
              if (window.__sdhMapVisHooked) return;
              window.__sdhMapVisHooked = true;
              var style = document.createElement('style');
              style.textContent = '.leaflet-container{touch-action:none!important;overscroll-behavior:contain!important;}';
              document.head.appendChild(style);
              var last = null;
              var sync = function() {
                var el = document.querySelector('[data-testid="restaurant-map"]');
                var vis = !!(el && el.offsetParent !== null && el.getBoundingClientRect().height > 50);
                if (vis !== last) {
                  last = vis;
                  if (window.AndroidBridge) window.AndroidBridge.setMapVisible(vis);
                }
              };
              var obs = new MutationObserver(sync);
              obs.observe(document.body, { attributes: true, subtree: true, childList: true });
              document.addEventListener('click', function() { setTimeout(sync, 50); }, true);
              sync();
            })();
        """.trimIndent()
        view?.evaluateJavascript(js, null)
    }

    private fun handleNavigation(url: String): Boolean {
        return when (WebNavigationPolicy.classifyUrl(url)) {
            NavigationAction.IN_APP -> false
            NavigationAction.DIAL -> {
                launchIntent(Intent(Intent.ACTION_DIAL, Uri.parse(url)))
                true
            }
            NavigationAction.MAIL -> {
                launchIntent(Intent(Intent.ACTION_SENDTO, Uri.parse(url)))
                true
            }
            NavigationAction.EXTERNAL_MAPS -> {
                launchIntent(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                true
            }
            NavigationAction.EXTERNAL_BROWSER -> {
                launchIntent(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                true
            }
        }
    }

    private fun dismissSplash() {
        if (splashDismissed) return
        splashDismissed = true
        val elapsed = android.os.SystemClock.elapsedRealtime() - splashShownAtMs
        val delayMs = (600L - elapsed).coerceAtLeast(0L)
        splashOverlay.postDelayed({
            splashOverlay.animate()
                .alpha(0f)
                .setDuration(220L)
                .withEndAction { splashOverlay.visibility = View.GONE }
                .start()
        }, delayMs)
    }

    private fun launchIntent(intent: Intent) {
        runCatching { startActivity(intent) }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    private inner class MapVisibilityBridge {
        @JavascriptInterface
        fun setMapVisible(visible: Boolean) {
            mapVisible = visible
            runOnUiThread {
                swipeRefresh.isEnabled = !visible
            }
        }
    }
}
