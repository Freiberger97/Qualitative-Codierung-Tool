package io.github.freiberger97.qualicode;

import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {

    /** Endet die WebView schneller wieder als nach dieser Zeit, hilft ein Neuaufbau nicht. */
    private static final long RETRY_AFTER_MS = 10_000;

    private static long lastGone = -RETRY_AFTER_MS;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        bridgeBuilder.addWebViewListener(
            new WebViewListener() {
                @Override
                public boolean onRenderProcessGone(WebView webView, RenderProcessGoneDetail detail) {
                    return rebuildWebView();
                }
            }
        );
        super.onCreate(savedInstanceState);
        // Bis die Oberfläche gezeichnet ist, zeigt die WebView sonst Weiß – im Dunkelmodus ein greller Blitz.
        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().setBackgroundColor(ContextCompat.getColor(this, R.color.app_background));
        }
    }

    /**
     * Android beendet den Anzeigeprozess der WebView, wenn der Speicher knapp wird. Ohne Behandlung beendet
     * es damit die ganze App. Die Projekte liegen im Speicher der App: Oberfläche neu aufbauen genügt.
     * Endet sie gleich noch einmal, übernimmt wieder das Standardverhalten – sonst entstünde eine Endlosschleife.
     */
    private boolean rebuildWebView() {
        long now = SystemClock.elapsedRealtime();
        boolean again = now - lastGone < RETRY_AFTER_MS;
        lastGone = now;
        if (again) return false;
        recreate();
        return true;
    }
}
