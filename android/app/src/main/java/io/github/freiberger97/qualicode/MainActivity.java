package io.github.freiberger97.qualicode;

import android.os.Bundle;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Bis die Oberfläche gezeichnet ist, zeigt die WebView sonst Weiß – im Dunkelmodus ein greller Blitz.
        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().setBackgroundColor(ContextCompat.getColor(this, R.color.app_background));
        }
    }
}
