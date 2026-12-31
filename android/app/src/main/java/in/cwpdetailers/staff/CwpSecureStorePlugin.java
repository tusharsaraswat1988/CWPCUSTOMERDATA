package in.cwpdetailers.staff;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Android Keystore-backed encrypted session token storage (DEF-P0-02).
 *
 * Security invariants:
 * - Uses hardware-backed (where available) AES-256-GCM key in AndroidKeyStore.
 * - Never stores plaintext session tokens in SharedPreferences or localStorage.
 * - Never logs token values.
 * - Strictly scoped to the Capacitor app container; allows only fixed key names.
 */
@CapacitorPlugin(name = "CwpSecureStore")
public class CwpSecureStorePlugin extends Plugin {

    private static final String KEY_ALIAS = "cwp_staff_session_aes_key_v1";
    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String PREFS_NAME = "cwp_secure_store_v1";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int GCM_TAG_BITS = 128;

    private static boolean isAllowedKey(String key) {
        return "staff_session_token".equals(key);
    }

    private static synchronized SecretKey getOrCreateKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build();
        kg.init(spec);
        return kg.generateKey();
    }

    private SharedPreferences getPrefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void setSecret(PluginCall call) {
        String key = call.getString("key", "");
        String value = call.getString("value", "");
        if (!isAllowedKey(key)) {
            call.reject("Disallowed secure store key.", "INVALID_KEY");
            return;
        }
        if (value == null || value.isEmpty()) {
            getPrefs().edit().remove(key + "_ct").remove(key + "_iv").apply();
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("cleared", true);
            call.resolve(ret);
            return;
        }
        try {
            SecretKey secretKey = getOrCreateKey();
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, secretKey);
            byte[] iv = cipher.getIV();
            byte[] ct = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            getPrefs().edit()
                    .putString(key + "_ct", Base64.encodeToString(ct, Base64.NO_WRAP))
                    .putString(key + "_iv", Base64.encodeToString(iv, Base64.NO_WRAP))
                    .apply();
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to securely store token.", "SECURE_STORE_WRITE_ERROR");
        }
    }

    @PluginMethod
    public void getSecret(PluginCall call) {
        String key = call.getString("key", "");
        if (!isAllowedKey(key)) {
            call.reject("Disallowed secure store key.", "INVALID_KEY");
            return;
        }
        SharedPreferences prefs = getPrefs();
        String ctB64 = prefs.getString(key + "_ct", null);
        String ivB64 = prefs.getString(key + "_iv", null);
        if (ctB64 == null || ivB64 == null) {
            JSObject ret = new JSObject();
            ret.put("value", (String) null);
            call.resolve(ret);
            return;
        }
        try {
            SecretKey secretKey = getOrCreateKey();
            byte[] ct = Base64.decode(ctB64, Base64.NO_WRAP);
            byte[] iv = Base64.decode(ivB64, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, secretKey, new GCMParameterSpec(GCM_TAG_BITS, iv));
            byte[] pt = cipher.doFinal(ct);
            JSObject ret = new JSObject();
            ret.put("value", new String(pt, StandardCharsets.UTF_8));
            call.resolve(ret);
        } catch (Exception e) {
            // Key rotated or ciphertext corrupted — fail closed and clear unreadable value
            prefs.edit().remove(key + "_ct").remove(key + "_iv").apply();
            JSObject ret = new JSObject();
            ret.put("value", (String) null);
            ret.put("reset", true);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void clearSecret(PluginCall call) {
        String key = call.getString("key", "");
        if (!isAllowedKey(key)) {
            call.reject("Disallowed secure store key.", "INVALID_KEY");
            return;
        }
        getPrefs().edit().remove(key + "_ct").remove(key + "_iv").apply();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }
}
