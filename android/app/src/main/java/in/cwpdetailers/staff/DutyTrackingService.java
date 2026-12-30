package in.cwpdetailers.staff;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.location.Location;
import android.os.Build;
import android.os.IBinder;
import android.os.Looper;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import org.json.JSONObject;
import java.time.Instant;
import java.util.UUID;

/**
 * Phase 5 — Duty-Bound Foreground Location Service (FusedLocationProviderClient).
 *
 * Security & Privacy Invariants:
 * - Started ONLY during an active, authorized duty session (staffId + dutySessionId required).
 * - Stopped immediately on checkout, offline checkout, logout, revocation, or date rollover.
 * - Persists GPS fixes into Keystore AES-256-GCM encrypted SQLite queue (CwpEncryptedQueueDb).
 * - Always displays a clear, persistent OS notification while active (no hidden tracking).
 */
public class DutyTrackingService extends Service {
    public static final String CHANNEL_ID = "cwp_duty_tracking";
    public static final int NOTIFICATION_ID = 4105;
    public static final String ACTION_START = "in.cwpdetailers.staff.action.START_DUTY_TRACKING";
    public static final String ACTION_STOP = "in.cwpdetailers.staff.action.STOP_DUTY_TRACKING";
    public static final String EXTRA_STAFF_ID = "staff_id";
    public static final String EXTRA_DUTY_SESSION_ID = "duty_session_id";
    public static final String EXTRA_INTERVAL_SEC = "interval_sec";

    private static volatile boolean sRunning = false;
    private static volatile String sActiveStaffId = null;
    private static volatile String sActiveDutySessionId = null;

    private FusedLocationProviderClient fusedClient;
    private LocationCallback locationCallback;

    public static boolean isRunning() {
        return sRunning;
    }

    public static String getActiveStaffId() {
        return sActiveStaffId;
    }

    public static String getActiveDutySessionId() {
        return sActiveDutySessionId;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannel();
        fusedClient = LocationServices.getFusedLocationProviderClient(this);
        locationCallback = new LocationCallback() {
            @Override
            public void onLocationResult(@NonNull LocationResult result) {
                if (!sRunning || sActiveStaffId == null || sActiveDutySessionId == null) return;
                Location loc = result.getLastLocation();
                if (loc == null) return;
                persistLocation(loc);
            }
        };
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_STOP;
        if (!ACTION_START.equals(action)) {
            stopTrackingCleanly();
            return START_NOT_STICKY;
        }

        String staffId = intent.getStringExtra(EXTRA_STAFF_ID);
        String dutySessionId = intent.getStringExtra(EXTRA_DUTY_SESSION_ID);
        int intervalSec = intent.getIntExtra(EXTRA_INTERVAL_SEC, 60);
        if (staffId == null || staffId.trim().isEmpty() || dutySessionId == null || dutySessionId.trim().isEmpty()) {
            // Fail closed: never run without an explicit duty authorization context
            stopTrackingCleanly();
            return START_NOT_STICKY;
        }

        sActiveStaffId = staffId.trim();
        sActiveDutySessionId = dutySessionId.trim();
        sRunning = true;

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("CWP Staff — On Duty")
                .setContentText("Duty location tracking is active while you are checked in.")
                .setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();
        startForeground(NOTIFICATION_ID, notification);
        requestLocationUpdates(Math.max(30, Math.min(300, intervalSec)));
        return START_NOT_STICKY;
    }

    @SuppressLint("MissingPermission")
    private void requestLocationUpdates(int intervalSec) {
        try {
            long intervalMs = intervalSec * 1000L;
            LocationRequest req = new LocationRequest.Builder(Priority.PRIORITY_BALANCED_POWER_ACCURACY, intervalMs)
                    .setMinUpdateIntervalMillis(Math.max(15_000L, intervalMs / 2))
                    .setMinUpdateDistanceMeters(15f)
                    .build();
            fusedClient.removeLocationUpdates(locationCallback);
            fusedClient.requestLocationUpdates(req, locationCallback, Looper.getMainLooper());
        } catch (SecurityException ignored) {
            // Permission revoked — stop cleanly instead of looping errors
            stopTrackingCleanly();
        }
    }

    private void persistLocation(Location loc) {
        try {
            String eventId = "nat_loc_" + UUID.randomUUID().toString();
            JSONObject payload = new JSONObject();
            payload.put("clientEventId", eventId);
            payload.put("latitude", loc.getLatitude());
            payload.put("longitude", loc.getLongitude());
            payload.put("accuracyMeters", loc.hasAccuracy() ? loc.getAccuracy() : JSONObject.NULL);
            payload.put("speed", loc.hasSpeed() ? loc.getSpeed() : JSONObject.NULL);
            payload.put("heading", loc.hasBearing() ? loc.getBearing() : JSONObject.NULL);
            payload.put("sourcePlatform", "android");
            payload.put("triggerType", "heartbeat");
            payload.put("dutySessionId", sActiveDutySessionId);
            payload.put("isMockProvider", Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? loc.isMock() : loc.isFromMockProvider());
            payload.put("capturedAt", Instant.ofEpochMilli(loc.getTime()).toString());
            payload.put("deviceId", CwpDeviceSecurityPlugin.getOrCreateInstallId(this));
            CwpEncryptedQueueDb.getInstance(this).enqueue(eventId, sActiveStaffId, "location", payload.toString());
        } catch (Exception ignored) {}
    }

    private void stopTrackingCleanly() {
        sRunning = false;
        sActiveStaffId = null;
        sActiveDutySessionId = null;
        try {
            if (fusedClient != null && locationCallback != null) {
                fusedClient.removeLocationUpdates(locationCallback);
            }
        } catch (Exception ignored) {}
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        stopTrackingCleanly();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID,
                    "Duty Location Tracking",
                    NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("Shown while you are checked in on duty at CWP.");
            NotificationManager mgr = getSystemService(NotificationManager.class);
            if (mgr != null) mgr.createNotificationChannel(ch);
        }
    }
}
