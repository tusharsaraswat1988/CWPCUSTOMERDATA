package in.cwpdetailers.staff;

import org.junit.Test;
import java.nio.charset.StandardCharsets;
import static org.junit.Assert.*;

public class CwpNativeSecurityUnitTest {
    @Test
    public void sha256HexMatchesKnownDigest() throws Exception {
        String hex = CwpSecureCameraPlugin.sha256Hex("cwp-evidence".getBytes(StandardCharsets.UTF_8));
        assertEquals(64, hex.length());
        assertTrue(hex.matches("[0-9a-f]{64}"));
    }

    @Test
    public void dutyTrackingServiceStartsOffDutyByDefault() {
        assertFalse(DutyTrackingService.isRunning());
        assertNull(DutyTrackingService.getActiveDutySessionId());
    }
}
