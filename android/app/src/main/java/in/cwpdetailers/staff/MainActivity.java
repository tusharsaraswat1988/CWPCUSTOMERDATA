package in.cwpdetailers.staff;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CwpDeviceSecurityPlugin.class);
        registerPlugin(CwpDutyTrackingPlugin.class);
        registerPlugin(CwpSecureCameraPlugin.class);
        registerPlugin(CwpOfflineStorePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
