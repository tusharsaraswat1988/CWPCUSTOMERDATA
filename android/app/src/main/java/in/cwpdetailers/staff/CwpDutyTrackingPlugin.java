package in.cwpdetailers.staff;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;

/**
 * Phase 5 — Duty-Bound Native Tracking Capacitor Plugin.
 * Enforces explicit active duty authorization before starting DutyTrackingService.
 */
@CapacitorPlugin(name = "CwpDutyTracking")
public class CwpDutyTrackingPlugin extends Plugin {

    @PluginMethod
    public void getTrackingStatus(PluginCall call) {
        boolean fine = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        JSObject ret = new JSObject();
        ret.put("isRunning", DutyTrackingService.isRunning());
        ret.put("dutySessionId", DutyTrackingService.getActiveDutySessionId());
        ret.put("permissionGranted", fine || coarse);
        ret.put("fineLocationGranted", fine);
        ret.put("pendingCount", CwpEncryptedQueueDb.getInstance(getContext()).countPending(
                DutyTrackingService.getActiveStaffId(), "location"));
        call.resolve(ret);
    }

    @PluginMethod
    public void startDutyTracking(PluginCall call) {
        String staffId = call.getString("staffId");
        String dutySessionId = call.getString("dutySessionId");
        int intervalSec = call.getInt("intervalSec", 60);
        if (staffId == null || staffId.trim().isEmpty() || dutySessionId == null || dutySessionId.trim().isEmpty()) {
            call.reject("Active staffId and dutySessionId are required to start tracking.", "DUTY_AUTH_REQUIRED");
            return;
        }
        boolean hasPerm = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        if (!hasPerm) {
            call.reject("Location permission not granted.", "PERMISSION_DENIED");
            return;
        }

        Intent intent = new Intent(getContext(), DutyTrackingService.class);
        intent.setAction(DutyTrackingService.ACTION_START);
        intent.putExtra(DutyTrackingService.EXTRA_STAFF_ID, staffId.trim());
        intent.putExtra(DutyTrackingService.EXTRA_DUTY_SESSION_ID, dutySessionId.trim());
        intent.putExtra(DutyTrackingService.EXTRA_INTERVAL_SEC, Math.max(30, Math.min(300, intervalSec)));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ContextCompat.startForegroundService(getContext(), intent);
        } else {
            getContext().startService(intent);
        }

        JSObject ret = new JSObject();
        ret.put("started", true);
        ret.put("dutySessionId", dutySessionId.trim());
        call.resolve(ret);
    }

    @PluginMethod
    public void stopDutyTracking(PluginCall call) {
        Intent intent = new Intent(getContext(), DutyTrackingService.class);
        intent.setAction(DutyTrackingService.ACTION_STOP);
        getContext().startService(intent);
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void getPendingLocationPoints(PluginCall call) {
        String staffId = call.getString("staffId");
        int limit = call.getInt("limit", 50);
        if (staffId == null || staffId.trim().isEmpty()) {
            call.reject("staffId is required", "STAFF_ID_REQUIRED");
            return;
        }
        JSONArray rows = CwpEncryptedQueueDb.getInstance(getContext()).listPending(staffId.trim(), "location", limit);
        JSObject ret = new JSObject();
        ret.put("points", JSArray.from(rows));
        call.resolve(ret);
    }

    @PluginMethod
    public void ackLocationPoints(PluginCall call) {
        String staffId = call.getString("staffId");
        JSArray idsArr = call.getArray("eventIds");
        if (staffId == null || idsArr == null) {
            call.reject("staffId and eventIds are required", "INVALID_ARGS");
            return;
        }
        List<String> ids = new ArrayList<>();
        try {
            for (int i = 0; i < idsArr.length(); i++) {
                String v = idsArr.getString(i);
                if (v != null && !v.isEmpty()) ids.add(v);
            }
        } catch (Exception ignored) {}
        int deleted = CwpEncryptedQueueDb.getInstance(getContext()).acknowledge(staffId.trim(), ids);
        JSObject ret = new JSObject();
        ret.put("deletedCount", deleted);
        call.resolve(ret);
    }
}
