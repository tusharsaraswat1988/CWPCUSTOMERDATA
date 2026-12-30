package in.cwpdetailers.staff;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * Phase 7 — Encrypted Offline Queue Capacitor Plugin.
 * Single authoritative native persistence interface for attendance, jobs, media, and location events.
 */
@CapacitorPlugin(name = "CwpOfflineStore")
public class CwpOfflineStorePlugin extends Plugin {

    @PluginMethod
    public void enqueue(PluginCall call) {
        String eventId = call.getString("eventId");
        String staffId = call.getString("staffId");
        String queueType = call.getString("queueType", "mutation");
        JSObject payload = call.getObject("payload", new JSObject());
        if (eventId == null || staffId == null) {
            call.reject("eventId and staffId are required", "INVALID_ARGS");
            return;
        }
        boolean ok = CwpEncryptedQueueDb.getInstance(getContext()).enqueue(eventId, staffId, queueType, payload.toString());
        JSObject ret = new JSObject();
        ret.put("enqueued", ok);
        ret.put("eventId", eventId);
        call.resolve(ret);
    }

    @PluginMethod
    public void listPending(PluginCall call) {
        String staffId = call.getString("staffId");
        String queueType = call.getString("queueType");
        int limit = call.getInt("limit", 50);
        if (staffId == null || staffId.isEmpty()) {
            call.reject("staffId is required", "STAFF_ID_REQUIRED");
            return;
        }
        JSONArray rows = CwpEncryptedQueueDb.getInstance(getContext()).listPending(staffId, queueType, limit);
        JSObject ret = new JSObject();
        ret.put("items", JSArray.from(rows));
        call.resolve(ret);
    }

    @PluginMethod
    public void acknowledge(PluginCall call) {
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
        int deleted = CwpEncryptedQueueDb.getInstance(getContext()).acknowledge(staffId, ids);
        JSObject ret = new JSObject();
        ret.put("deletedCount", deleted);
        call.resolve(ret);
    }

    @PluginMethod
    public void getStorageStats(PluginCall call) {
        String staffId = call.getString("staffId", "");
        CwpEncryptedQueueDb db = CwpEncryptedQueueDb.getInstance(getContext());
        JSObject ret = new JSObject();
        ret.put("totalPending", db.countPending(staffId, null));
        ret.put("locationPending", db.countPending(staffId, "location"));
        ret.put("mutationPending", db.countPending(staffId, "mutation"));
        ret.put("encrypted", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void scheduleBackgroundSync(PluginCall call) {
        String staffId = call.getString("staffId", "");
        String apiBaseUrl = call.getString("apiBaseUrl", "");
        if (staffId.isEmpty() || !apiBaseUrl.startsWith("https://")) {
            call.reject("staffId and https apiBaseUrl are required", "INVALID_SYNC_CONFIG");
            return;
        }
        Data input = new Data.Builder()
                .putString(CwpSyncWorker.KEY_STAFF_ID, staffId)
                .putString(CwpSyncWorker.KEY_API_BASE_URL, apiBaseUrl)
                .build();
        Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build();
        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(CwpSyncWorker.class)
                .setConstraints(constraints)
                .setInputData(input)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build();
        WorkManager.getInstance(getContext()).enqueueUniqueWork(
                "cwp_sync_" + staffId,
                ExistingWorkPolicy.KEEP,
                req
        );
        JSObject ret = new JSObject();
        ret.put("scheduled", true);
        call.resolve(ret);
    }
}
