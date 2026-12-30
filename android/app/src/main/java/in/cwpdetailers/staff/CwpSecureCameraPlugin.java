package in.cwpdetailers.staff;

import android.Manifest;
import android.content.pm.PackageManager;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.UUID;

/**
 * Phase 6 — Native Secure Camera Evidence Capacitor Plugin (No Gallery Import).
 * Signs canonical evidence metadata + image SHA-256 with the Android Keystore device key.
 */
@CapacitorPlugin(name = "CwpSecureCamera")
public class CwpSecureCameraPlugin extends Plugin {

    @PluginMethod
    public void checkCameraReadiness(PluginCall call) {
        boolean hasCamera = getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY);
        boolean permGranted = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.CAMERA)
                == PackageManager.PERMISSION_GRANTED;
        JSObject ret = new JSObject();
        ret.put("hasCamera", hasCamera);
        ret.put("permissionGranted", permGranted);
        ret.put("galleryImportAllowed", false);
        ret.put("captureSource", "live_camera_android");
        call.resolve(ret);
    }

    @PluginMethod
    public void signEvidenceMetadata(PluginCall call) {
        String targetType = call.getString("targetType", "");
        String targetId = call.getString("targetId", "");
        String evidenceType = call.getString("evidenceType", "");
        String imageSha256 = call.getString("imageSha256", "");
        String clientCapturedAt = call.getString("clientCapturedAt", "");
        if (targetType.isEmpty() || targetId.isEmpty() || imageSha256.isEmpty()) {
            call.reject("targetType, targetId, and imageSha256 are required.", "INVALID_EVIDENCE_META");
            return;
        }
        String captureId = "cap_" + UUID.randomUUID().toString();
        String canonical = String.join("|", targetType, targetId, evidenceType, imageSha256, clientCapturedAt, captureId);
        try {
            String signatureBase64 = CwpDeviceSecurityPlugin.signWithDeviceKey(canonical);
            JSObject ret = new JSObject();
            ret.put("captureId", captureId);
            ret.put("canonicalPayload", canonical);
            ret.put("deviceSignatureBase64", signatureBase64);
            ret.put("evidenceSource", "live_camera_android");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Evidence signing failed: " + e.getMessage(), "SIGN_ERROR");
        }
    }

    static String sha256Hex(byte[] bytes) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] digest = md.digest(bytes);
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) sb.append(String.format("%02x", b));
        return sb.toString();
    }
}
