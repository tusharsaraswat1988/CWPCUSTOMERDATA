package in.cwpdetailers.staff;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.List;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Phase 7 — Keystore AES-256-GCM Encrypted Native Offline Queue (SQLite).
 * Strictly staff-scoped; prevents cross-staff access to queued records.
 */
public class CwpEncryptedQueueDb extends SQLiteOpenHelper {
    private static final String DB_NAME = "cwp_staff_offline_queue.db";
    private static final int DB_VERSION = 1;
    private static final String TABLE_QUEUE = "offline_queue";
    private static final String AES_ALIAS = "cwp_staff_offline_aes_v1";
    private static CwpEncryptedQueueDb instance;

    public static synchronized CwpEncryptedQueueDb getInstance(Context ctx) {
        if (instance == null) {
            instance = new CwpEncryptedQueueDb(ctx.getApplicationContext());
        }
        return instance;
    }

    private CwpEncryptedQueueDb(Context context) {
        super(context, DB_NAME, null, DB_VERSION);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL(
                "CREATE TABLE IF NOT EXISTS " + TABLE_QUEUE + " (" +
                        "event_id TEXT PRIMARY KEY," +
                        "staff_id TEXT NOT NULL," +
                        "queue_type TEXT NOT NULL," +
                        "payload_enc TEXT NOT NULL," +
                        "created_at INTEGER NOT NULL," +
                        "attempts INTEGER NOT NULL DEFAULT 0," +
                        "status TEXT NOT NULL DEFAULT 'pending'" +
                        ")"
        );
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_oq_staff_type ON " + TABLE_QUEUE + " (staff_id, queue_type, created_at)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        // Additive future migrations only — never silently drop unsynchronized staff work!
    }

    public boolean enqueue(String eventId, String staffId, String queueType, String jsonPayload) {
        if (eventId == null || staffId == null || queueType == null || jsonPayload == null) return false;
        try {
            String encrypted = encrypt(jsonPayload);
            ContentValues cv = new ContentValues();
            cv.put("event_id", eventId);
            cv.put("staff_id", staffId);
            cv.put("queue_type", queueType);
            cv.put("payload_enc", encrypted);
            cv.put("created_at", System.currentTimeMillis());
            cv.put("status", "pending");
            getWritableDatabase().insertWithOnConflict(TABLE_QUEUE, null, cv, SQLiteDatabase.CONFLICT_IGNORE);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public JSONArray listPending(String staffId, String queueType, int limit) {
        JSONArray arr = new JSONArray();
        if (staffId == null || staffId.isEmpty()) return arr;
        String sql = queueType != null && !queueType.isEmpty()
                ? "SELECT event_id, queue_type, payload_enc, created_at, attempts FROM " + TABLE_QUEUE + " WHERE staff_id = ? AND queue_type = ? ORDER BY created_at ASC LIMIT ?"
                : "SELECT event_id, queue_type, payload_enc, created_at, attempts FROM " + TABLE_QUEUE + " WHERE staff_id = ? ORDER BY created_at ASC LIMIT ?";
        String[] args = queueType != null && !queueType.isEmpty()
                ? new String[]{staffId, queueType, String.valueOf(Math.max(1, Math.min(200, limit)))}
                : new String[]{staffId, String.valueOf(Math.max(1, Math.min(200, limit)))};
        try (Cursor c = getReadableDatabase().rawQuery(sql, args)) {
            while (c.moveToNext()) {
                try {
                    JSONObject obj = new JSONObject();
                    obj.put("eventId", c.getString(0));
                    obj.put("queueType", c.getString(1));
                    obj.put("payload", new JSONObject(decrypt(c.getString(2))));
                    obj.put("createdAt", c.getLong(3));
                    obj.put("attempts", c.getInt(4));
                    arr.put(obj);
                } catch (Exception ignored) {}
            }
        }
        return arr;
    }

    public int acknowledge(String staffId, List<String> eventIds) {
        if (staffId == null || eventIds == null || eventIds.isEmpty()) return 0;
        SQLiteDatabase db = getWritableDatabase();
        int deleted = 0;
        db.beginTransaction();
        try {
            for (String id : eventIds) {
                deleted += db.delete(TABLE_QUEUE, "staff_id = ? AND event_id = ?", new String[]{staffId, id});
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return deleted;
    }

    public int countPending(String staffId, String queueType) {
        if (staffId == null || staffId.isEmpty()) return 0;
        String sql = queueType != null && !queueType.isEmpty()
                ? "SELECT COUNT(*) FROM " + TABLE_QUEUE + " WHERE staff_id = ? AND queue_type = ?"
                : "SELECT COUNT(*) FROM " + TABLE_QUEUE + " WHERE staff_id = ?";
        String[] args = queueType != null && !queueType.isEmpty()
                ? new String[]{staffId, queueType}
                : new String[]{staffId};
        try (Cursor c = getReadableDatabase().rawQuery(sql, args)) {
            return c.moveToFirst() ? c.getInt(0) : 0;
        }
    }

    private SecretKey getOrCreateAesKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias(AES_ALIAS)) {
            KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                    AES_ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
            )
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build();
            kg.init(spec);
            return kg.generateKey();
        }
        return (SecretKey) ks.getKey(AES_ALIAS, null);
    }

    private String encrypt(String plaintext) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateAesKey());
        byte[] iv = cipher.getIV();
        byte[] ct = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
        byte[] combined = new byte[iv.length + ct.length];
        System.arraycopy(iv, 0, combined, 0, iv.length);
        System.arraycopy(ct, 0, combined, iv.length, ct.length);
        return Base64.encodeToString(combined, Base64.NO_WRAP);
    }

    private String decrypt(String encoded) throws Exception {
        byte[] combined = Base64.decode(encoded, Base64.NO_WRAP);
        byte[] iv = new byte[12];
        byte[] ct = new byte[combined.length - 12];
        System.arraycopy(combined, 0, iv, 0, 12);
        System.arraycopy(combined, 12, ct, 0, ct.length);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateAesKey(), new GCMParameterSpec(128, iv));
        return new String(cipher.doFinal(ct), StandardCharsets.UTF_8);
    }
}
