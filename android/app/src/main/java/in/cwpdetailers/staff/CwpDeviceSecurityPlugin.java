package in.cwpdetailers.staff;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.UUID;

/**
 * Phase 4 — Android Keystore Device Security & BiometricPrompt Capacitor Plugin.
 * Private keys never leave Android Keystore and are never exposed to JavaScript.
 */
@CapacitorPlugin(name = "CwpDeviceSecurity")
public class CwpDeviceSecurityPlugin extends Plugin {
    static final String KEY_ALIAS = "cwp_staff_device_key_v1";
    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";
    private static final String PREFS_NAME = "cwp_device_security_prefs";
    private static final String PREF_INSTALL_ID = "installation_id";

    @PluginMethod
    public void getInstallationId(PluginCall call) {
        String id = getOrCreateInstallId(getContext());
        JSObject ret = new JSObject();
        ret.put("deviceInstallationId", id);
        ret.put("platform", "android");
        ret.put("deviceModel", Build.MANUFACTURER + " " + Build.MODEL);
        ret.put("osVersion", "Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")");
        call.resolve(ret);
    }

    @PluginMethod
    public void ensureDeviceKey(PluginCall call) {
        try {
            PublicKey pub = getOrCreatePublicKey();
            String pem = toSpkiPem(pub);
            JSObject ret = new JSObject();
            ret.put("publicKeySpki", pem);
            ret.put("keyAlgorithm", "ES256");
            ret.put("keyStorageTier", "android_keystore");
            ret.put("deviceInstallationId", getOrCreateInstallId(getContext()));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Unable to generate Android Keystore device key: " + e.getMessage(), "KEYSTORE_ERROR");
        }
    }

    @PluginMethod
    public void signChallenge(PluginCall call) {
        String challenge = call.getString("challenge");
        if (challenge == null || challenge.isEmpty()) {
            call.reject("Challenge is required", "INVALID_CHALLENGE");
            return;
        }
        try {
            String sigB64 = signWithDeviceKey(challenge);
            JSObject ret = new JSObject();
            ret.put("signatureBase64", sigB64);
            ret.put("algorithm", "SHA256withECDSA");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Challenge signing failed: " + e.getMessage(), "SIGN_ERROR");
        }
    }

    @PluginMethod
    public void authenticateBiometric(PluginCall call) {
        String title = call.getString("title", "Confirm your identity");
        String subtitle = call.getString("subtitle", "Unlock CWP Staff app");
        int authenticators = BiometricManager.Authenticators.BIOMETRIC_WEAK
                | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
        BiometricManager bm = BiometricManager.from(getContext());
        int canAuth = bm.canAuthenticate(authenticators);
        if (canAuth != BiometricManager.BIOMETRIC_SUCCESS) {
            JSObject ret = new JSObject();
            ret.put("authenticated", false);
            ret.put("available", false);
            ret.put("reason", "BIOMETRIC_UNAVAILABLE");
            call.resolve(ret);
            return;
        }

        getActivity().runOnUiThread(() -> {
            BiometricPrompt prompt = new BiometricPrompt(
                    getActivity(),
                    ContextCompat.getMainExecutor(getContext()),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                            JSObject ret = new JSObject();
                            ret.put("authenticated", true);
                            ret.put("available", true);
                            // Note: biometric unlock NEVER establishes a server identity alone.
                            ret.put("note", "local_unlock_only");
                            call.resolve(ret);
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                            JSObject ret = new JSObject();
                            ret.put("authenticated", false);
                            ret.put("available", true);
                            ret.put("errorCode", errorCode);
                            ret.put("reason", errString.toString());
                            call.resolve(ret);
                        }
                    }
            );
            BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(title)
                    .setSubtitle(subtitle)
                    .setAllowedAuthenticators(authenticators)
                    .build();
            prompt.authenticate(info);
        });
    }

    @PluginMethod
    public void getIntegrityRiskReport(PluginCall call) {
        boolean isDebuggable = (getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        boolean likelyEmulator = Build.FINGERPRINT.startsWith("generic")
                || Build.MODEL.contains("Emulator")
                || Build.MODEL.contains("Android SDK built for");
        JSObject ret = new JSObject();
        ret.put("integrityStatus", likelyEmulator ? "emulator_warning" : "unverified");
        ret.put("isDebuggable", isDebuggable);
        ret.put("likelyEmulator", likelyEmulator);
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("note", "Client risk metadata only; server independently validates device signatures.");
        call.resolve(ret);
    }

    static String getOrCreateInstallId(Context ctx) {
        String existing = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString(PREF_INSTALL_ID, null);
        if (existing != null && !existing.isEmpty()) return existing;
        String fresh = "cwp_and_" + UUID.randomUUID().toString();
        ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().putString(PREF_INSTALL_ID, fresh).apply();
        return fresh;
    }

    static PublicKey getOrCreatePublicKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        if (!ks.containsAlias(KEY_ALIAS)) {
            KeyPairGenerator kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, ANDROID_KEYSTORE);
            KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                    KEY_ALIAS,
                    KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY
            )
                    .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .build();
            kpg.initialize(spec);
            return kpg.generateKeyPair().getPublic();
        }
        return ks.getCertificate(KEY_ALIAS).getPublicKey();
    }

    static String signWithDeviceKey(String payload) throws Exception {
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        if (!ks.containsAlias(KEY_ALIAS)) {
            getOrCreatePublicKey();
            ks.load(null);
        }
        PrivateKey privateKey = (PrivateKey) ks.getKey(KEY_ALIAS, null);
        Signature sig = Signature.getInstance("SHA256withECDSA");
        sig.initSign(privateKey);
        sig.update(payload.getBytes(StandardCharsets.UTF_8));
        return Base64.encodeToString(sig.sign(), Base64.NO_WRAP);
    }

    private static String toSpkiPem(PublicKey key) {
        String b64 = Base64.encodeToString(key.getEncoded(), Base64.NO_WRAP);
        return "-----BEGIN PUBLIC KEY-----\n" + b64 + "\n-----END PUBLIC KEY-----";
    }
}
