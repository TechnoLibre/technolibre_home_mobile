package ca.erplibre.home;

import static org.junit.Assert.assertEquals;

import com.getcapacitor.PermissionState;

import org.junit.Test;

public class QrScanPluginTest {

    @Test
    public void firstRequestRefusedOrDismissedAsksAgain() {
        assertEquals("CAMERA_DENIED",
                QrScanPlugin.refusalCode(PermissionState.PROMPT, PermissionState.DENIED));
        assertEquals("CAMERA_DENIED",
                QrScanPlugin.refusalCode(PermissionState.PROMPT, PermissionState.PROMPT_WITH_RATIONALE));
    }

    @Test
    public void refusalWithRationaleAsksAgain() {
        assertEquals("CAMERA_DENIED",
                QrScanPlugin.refusalCode(PermissionState.PROMPT_WITH_RATIONALE,
                        PermissionState.PROMPT_WITH_RATIONALE));
    }

    @Test
    public void laterRefusalWithoutRationaleIsBlocked() {
        assertEquals("CAMERA_BLOCKED",
                QrScanPlugin.refusalCode(PermissionState.PROMPT_WITH_RATIONALE, PermissionState.DENIED));
        assertEquals("CAMERA_BLOCKED",
                QrScanPlugin.refusalCode(PermissionState.DENIED, PermissionState.DENIED));
    }
}
