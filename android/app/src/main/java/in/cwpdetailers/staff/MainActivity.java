package in.cwpdetailers.staff;

import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private boolean lastImeOpen = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CwpDeviceSecurityPlugin.class);
        registerPlugin(CwpDutyTrackingPlugin.class);
        registerPlugin(CwpSecureCameraPlugin.class);
        registerPlugin(CwpOfflineStorePlugin.class);
        registerPlugin(CwpSecureStorePlugin.class);
        super.onCreate(savedInstanceState);

        // Single authoritative Android 15/16 (targetSdk 36) edge-to-edge WindowInsets handler.
        // Uses adjustResize + Math.max(systemBars.bottom, ime.bottom) so system bars and IME
        // never double-pad or collide with Capacitor's Keyboard resize listener.
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(Color.parseColor("#0E141B"));
        getWindow().setNavigationBarColor(Color.parseColor("#0E141B"));
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView())
                .setAppearanceLightStatusBars(false);
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView())
                .setAppearanceLightNavigationBars(false);

        final View content = findViewById(android.R.id.content);
        if (content != null) {
            ViewCompat.setOnApplyWindowInsetsListener(content, (v, windowInsets) -> {
                Insets systemBars = windowInsets.getInsets(
                        WindowInsetsCompat.Type.systemBars()
                                | WindowInsetsCompat.Type.displayCutout()
                );
                Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                boolean imeVisible = windowInsets.isVisible(WindowInsetsCompat.Type.ime()) && ime.bottom > 0;
                int bottomInset = Math.max(systemBars.bottom, ime.bottom);
                v.setPadding(systemBars.left, systemBars.top, systemBars.right, bottomInset);

                if (imeVisible != lastImeOpen) {
                    lastImeOpen = imeVisible;
                    final boolean open = imeVisible;
                    v.post(() -> {
                        if (getBridge() != null && getBridge().getWebView() != null) {
                            WebView wv = getBridge().getWebView();
                            wv.evaluateJavascript(
                                    "document.documentElement.dataset.imeOpen='" + (open ? "true" : "false") + "';",
                                    null
                            );
                        }
                    });
                }
                return WindowInsetsCompat.CONSUMED;
            });
        }
    }
}
