package de.biblez.app;

import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.WebView;
import androidx.core.content.ContextCompat;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {

    /** Upper bound for the native launch screen, in case the page never reports loaded. */
    private static final long MAX_SPLASH_MS = 3000;

    private volatile boolean pageLoaded = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // The launch screen stays until the web page has loaded: it shows the same start screen
        // (tools/vite-splash.mjs), so the user sees one screen that starts to pulse, no blank web view.
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        long start = SystemClock.uptimeMillis();
        splash.setKeepOnScreenCondition(() -> !pageLoaded && SystemClock.uptimeMillis() - start < MAX_SPLASH_MS);
        super.onCreate(savedInstanceState);
        if (bridge == null) {
            pageLoaded = true;
            return;
        }
        bridge.getWebView().setBackgroundColor(ContextCompat.getColor(this, R.color.splash_background));
        bridge.addWebViewListener(
            new WebViewListener() {
                @Override
                public void onPageLoaded(WebView webView) {
                    pageLoaded = true;
                }
            }
        );
    }
}
