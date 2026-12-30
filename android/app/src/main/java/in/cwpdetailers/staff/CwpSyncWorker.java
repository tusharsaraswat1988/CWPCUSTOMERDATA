package in.cwpdetailers.staff;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * Phase 7 — WorkManager Background Sync Worker with Exponential Backoff.
 * Drains encrypted native queue (CwpEncryptedQueueDb) even when React WebView is closed.
 * Never deletes unacknowledged records; only removes server-confirmed event IDs.
 */
public class CwpSyncWorker extends Worker {
    public static final String KEY_STAFF_ID = "staff_id";
    public static final String KEY_API_BASE_URL = "api_base_url";
    public static final String KEY_AUTH_TOKEN = "auth_token";

    public CwpSyncWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        String staffId = getInputData().getString(KEY_STAFF_ID);
        String apiBaseUrl = getInputData().getString(KEY_API_BASE_URL);
        if (staffId == null || staffId.isEmpty() || apiBaseUrl == null || apiBaseUrl.isEmpty()) {
            return Result.success();
        }
        // Fail closed for unencrypted HTTP targets
        if (!apiBaseUrl.startsWith("https://")) {
            return Result.failure();
        }

        CwpEncryptedQueueDb db = CwpEncryptedQueueDb.getInstance(getApplicationContext());
        JSONArray locations = db.listPending(staffId, "location", 50);
        if (locations.length() == 0) {
            return Result.success();
        }

        try {
            JSONArray batch = new JSONArray();
            for (int i = 0; i < locations.length(); i++) {
                JSONObject row = locations.getJSONObject(i);
                batch.put(row.getJSONObject("payload"));
            }
            JSONObject body = new JSONObject();
            body.put("locations", batch);

            URL url = new URL(apiBaseUrl.replaceAll("/+$", "") + "/api/v1/tracking/me/locations/batch");
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(15_000);
            conn.setReadTimeout(20_000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("X-CWP-Portal", "staff");
            conn.setRequestProperty("X-CWP-Platform", "android");

            try (OutputStream os = conn.getOutputStream()) {
                os.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }

            int code = conn.getResponseCode();
            if (code == 401 || code == 403) {
                // Auth expired/revoked — preserve queued work securely for re-auth
                return Result.failure();
            }
            if (code >= 500 || code == 429) {
                return Result.retry();
            }
            if (code >= 200 && code < 300) {
                java.io.InputStream is = conn.getInputStream();
                byte[] respBytes = is.readAllBytes();
                JSONObject respJson = new JSONObject(new String(respBytes, StandardCharsets.UTF_8));
                JSONObject dataObj = respJson.optJSONObject("data");
                JSONArray results = dataObj != null ? dataObj.optJSONArray("results") : respJson.optJSONArray("results");
                List<String> ackIds = new ArrayList<>();
                if (results != null) {
                    for (int i = 0; i < results.length(); i++) {
                        JSONObject r = results.getJSONObject(i);
                        String st = r.optString("status", "");
                        if ("recorded".equals(st) || "duplicate".equals(st) || "rejected".equals(st)) {
                            String eid = r.optString("clientEventId", "");
                            if (!eid.isEmpty()) ackIds.add(eid);
                        }
                    }
                }
                if (!ackIds.isEmpty()) {
                    db.acknowledge(staffId, ackIds);
                }
            }
            return Result.success();
        } catch (Exception e) {
            return Result.retry();
        }
    }
}
