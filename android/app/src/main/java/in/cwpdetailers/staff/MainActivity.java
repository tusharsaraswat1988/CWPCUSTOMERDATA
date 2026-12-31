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
        registerPlugin(CwpStaffAlertsPlugin.class);
        super.onCreate(savedInstanceState);
        CwpStaffAlertsPlugin.ensureNotificationChannels(this);

        // Single authoritative Android 8–16 edge-to-edge WindowInsets handler.
        // Paired with windowSoftInputMode="adjustNothing" so system bars and IME
        // NEVER double-resize or create a blank white gap above the numeric keyboard.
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
                                    "document.documentElement.dataset.imeOpen='" + (open ? "true" : "false") + "';window.dispatchEvent(new Event('resize'));",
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
