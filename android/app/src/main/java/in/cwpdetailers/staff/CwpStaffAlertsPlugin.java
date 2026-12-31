package in.cwpdetailers.staff;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.media.AudioAttributes;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.Settings;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Native Android Staff Alerts, Sound, Vibration, Notification Channels, and
 * Permission Recovery Helper.
 *
 * Channels:
 * - cwp_booking_alerts: IMPORTANCE_HIGH, bundled cwp_booking_alert.wav, urgent vibration
 * - cwp_general_updates: IMPORTANCE_DEFAULT, quiet standard notification
 */
@CapacitorPlugin(name = "CwpStaffAlerts")
public class CwpStaffAlertsPlugin extends Plugin {
    public static final String CHANNEL_BOOKING_ALERTS = "cwp_booking_alerts_v2";
    private static final String LEGACY_CHANNEL_BOOKING_ALERTS = "cwp_booking_alerts";
    public static final String CHANNEL_GENERAL_UPDATES = "cwp_general_updates";
    private static final int BOOKING_NOTIF_BASE_ID = 4200;
    private static final long[] URGENT_VIBRATION_PATTERN = new long[]{0, 260, 110, 260, 110, 380};

    private static Ringtone activeRingtone;

    public static void ensureNotificationChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context == null) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        // Remove superseded v1 channel so APK upgrades immediately adopt the bundled WAV alert sound.
        try {
            if (nm.getNotificationChannel(LEGACY_CHANNEL_BOOKING_ALERTS) != null) {
                nm.deleteNotificationChannel(LEGACY_CHANNEL_BOOKING_ALERTS);
            }
        } catch (Exception ignored) {
        }

        Uri alertSound = getBookingAlertSoundUri(context);
        AudioAttributes audioAttrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();

        if (nm.getNotificationChannel(CHANNEL_BOOKING_ALERTS) == null) {
            NotificationChannel booking = new NotificationChannel(
                    CHANNEL_BOOKING_ALERTS,
                    "New Job Alerts",
                    NotificationManager.IMPORTANCE_HIGH
            );
            booking.setDescription("Urgent sound and vibration when a new CWP job is assigned");
            booking.enableVibration(true);
            booking.setVibrationPattern(URGENT_VIBRATION_PATTERN);
            booking.setSound(alertSound, audioAttrs);
            booking.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(booking);
        }

        if (nm.getNotificationChannel(CHANNEL_GENERAL_UPDATES) == null) {
            NotificationChannel general = new NotificationChannel(
                    CHANNEL_GENERAL_UPDATES,
                    "Work Updates",
                    NotificationManager.IMPORTANCE_DEFAULT
            );
            general.setDescription("Regular schedule, sync, and attendance updates");
            general.enableVibration(false);
            nm.createNotificationChannel(general);
        }
    }

    private static Uri getBookingAlertSoundUri(Context context) {
        int resId = context.getResources().getIdentifier("cwp_booking_alert", "raw", context.getPackageName());
        if (resId != 0) {
            return Uri.parse("android.resource://" + context.getPackageName() + "/" + resId);
        }
        return RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
    }

    private Vibrator getVibrator() {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager vm = (VibratorManager) ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            return vm != null ? vm.getDefaultVibrator() : null;
        }
        return (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
    }

    private void playUrgentVibration() {
        try {
            Vibrator v = getVibrator();
            if (v == null || !v.hasVibrator()) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                v.vibrate(VibrationEffect.createWaveform(URGENT_VIBRATION_PATTERN, -1));
            } else {
                v.vibrate(URGENT_VIBRATION_PATTERN, -1);
            }
        } catch (Exception ignored) {
        }
    }

    private void playUrgentSound() {
        try {
            stopActiveSound();
            Uri uri = getBookingAlertSoundUri(getContext());
            if (uri == null) return;
            Ringtone r = RingtoneManager.getRingtone(getContext(), uri);
            if (r != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    r.setAudioAttributes(new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build());
                }
                activeRingtone = r;
                r.play();
            }
        } catch (Exception ignored) {
        }
    }

    private void stopActiveSound() {
        try {
            if (activeRingtone != null && activeRingtone.isPlaying()) {
                activeRingtone.stop();
            }
        } catch (Exception ignored) {
        } finally {
            activeRingtone = null;
        }
        try {
            Vibrator v = getVibrator();
            if (v != null) v.cancel();
        } catch (Exception ignored) {
        }
    }

    @PluginMethod
    public void getAlertStatus(PluginCall call) {
        Context ctx = getContext();
        ensureNotificationChannels(ctx);
        boolean notifEnabled = NotificationManagerCompat.from(ctx).areNotificationsEnabled();
        boolean postNotifGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                || ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;

        int bookingImportance = -1;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            NotificationChannel ch = nm != null ? nm.getNotificationChannel(CHANNEL_BOOKING_ALERTS) : null;
            if (ch != null) bookingImportance = ch.getImportance();
        }

        boolean fineLoc = ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean coarseLoc = ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean gpsEnabled = false;
        try {
            LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
            if (lm != null) {
                gpsEnabled = lm.isProviderEnabled(LocationManager.GPS_PROVIDER)
                        || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
            }
        } catch (Exception ignored) {
        }

        JSObject ret = new JSObject();
        ret.put("notificationsEnabled", notifEnabled);
        ret.put("postNotificationsGranted", postNotifGranted);
        ret.put("bookingChannelImportance", bookingImportance);
        ret.put("bookingChannelReady", notifEnabled && postNotifGranted && (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || bookingImportance >= NotificationManager.IMPORTANCE_HIGH));
        ret.put("locationGranted", fineLoc || coarseLoc);
        ret.put("fineLocationGranted", fineLoc);
        ret.put("gpsEnabled", gpsEnabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void triggerBookingAlert(PluginCall call) {
        Context ctx = getContext();
        ensureNotificationChannels(ctx);

        String title = call.getString("title", "Naya kaam aaya hai!");
        String body = call.getString("body", "App kholkar kaam accept karein.");
        String jobId = call.getString("jobId", "");
        boolean soundEnabled = call.getBoolean("soundEnabled", true);
        boolean postSystemNotification = call.getBoolean("postSystemNotification", true);

        if (soundEnabled) {
            playUrgentSound();
        }
        playUrgentVibration();

        if (postSystemNotification && NotificationManagerCompat.from(ctx).areNotificationsEnabled()) {
            try {
                Intent launchIntent = new Intent(ctx, MainActivity.class);
                launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                if (!jobId.isEmpty()) {
                    launchIntent.putExtra("jobId", jobId);
                }
                int flags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    flags |= PendingIntent.FLAG_IMMUTABLE;
                }
                PendingIntent pi = PendingIntent.getActivity(ctx, BOOKING_NOTIF_BASE_ID, launchIntent, flags);

                NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, CHANNEL_BOOKING_ALERTS)
                        .setSmallIcon(ctx.getApplicationInfo().icon)
                        .setContentTitle(title)
                        .setContentText(body)
                        .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                        .setPriority(NotificationCompat.PRIORITY_MAX)
                        .setCategory(NotificationCompat.CATEGORY_CALL)
                        .setAutoCancel(false)
                        .setOngoing(false)
                        .setContentIntent(pi)
                        .setVibrate(URGENT_VIBRATION_PATTERN);

                if (soundEnabled) {
                    builder.setSound(getBookingAlertSoundUri(ctx));
                }

                int notifId = BOOKING_NOTIF_BASE_ID + Math.abs(jobId.hashCode() % 500);
                NotificationManagerCompat.from(ctx).notify(notifId, builder.build());
            } catch (Exception ignored) {
            }
        }

        JSObject ret = new JSObject();
        ret.put("triggered", true);
        ret.put("soundEnabled", soundEnabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopBookingAlert(PluginCall call) {
        stopActiveSound();
        String jobId = call.getString("jobId", "");
        try {
            NotificationManagerCompat nm = NotificationManagerCompat.from(getContext());
            if (jobId != null && !jobId.isEmpty()) {
                nm.cancel(BOOKING_NOTIF_BASE_ID + Math.abs(jobId.hashCode() % 500));
            }
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void testAlert(PluginCall call) {
        ensureNotificationChannels(getContext());
        playUrgentSound();
        playUrgentVibration();
        JSObject ret = new JSObject();
        ret.put("played", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.fromParts("package", getContext().getPackageName(), null));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open app settings.");
        }
    }

    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open location settings.");
        }
    }

    @PluginMethod
    public void requestLocationPermission(PluginCall call) {
        if (getActivity() == null) {
            call.reject("Activity unavailable");
            return;
        }
        ActivityCompat.requestPermissions(
                getActivity(),
                new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION},
                1042
        );
        JSObject ret = new JSObject();
        ret.put("requested", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && getActivity() != null) {
            ActivityCompat.requestPermissions(
                    getActivity(),
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    1043
            );
        }
        JSObject ret = new JSObject();
        ret.put("requested", true);
        call.resolve(ret);
    }
}
