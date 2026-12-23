package com.danrejk.mediasharecomms

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RadioServiceStateTest {
    @Test
    fun resolvesAllFourRadioModes() {
        assertEquals(
            RadioMode.OFF,
            RadioServiceState.resolveMode(active = false, presence = "online", overlayEnabled = true, overlayPermitted = true),
        )
        assertEquals(
            RadioMode.DND,
            RadioServiceState.resolveMode(active = true, presence = "afk", overlayEnabled = true, overlayPermitted = true),
        )
        assertEquals(
            RadioMode.HUD,
            RadioServiceState.resolveMode(active = true, presence = "online", overlayEnabled = true, overlayPermitted = true),
        )
        assertEquals(
            RadioMode.BACKGROUND,
            RadioServiceState.resolveMode(active = true, presence = "online", overlayEnabled = false, overlayPermitted = true),
        )
        assertEquals(
            RadioMode.BACKGROUND,
            RadioServiceState.resolveMode(active = true, presence = "online", overlayEnabled = true, overlayPermitted = false),
        )
    }

    @Test
    fun clampsOverlayCoordinatesWithinScreenBounds() {
        assertEquals(8, OverlayBounds.clampCoordinate(-50, 300, 1080, 8))
        assertEquals(772, OverlayBounds.clampCoordinate(9999, 300, 1080, 8))
        assertEquals(200, OverlayBounds.clampCoordinate(200, 300, 1080, 8))
    }

    @Test
    fun computesFittedOverlaySizeForPortraitScreen() {
        val (w, h) = OverlayBounds.computeFittedSize(1920, 1080, 1080, 2400)
        assertEquals(734, w)
        assertEquals(412, h)
    }

    @Test
    fun extractsFirstUrlFromSharedText() {
        assertEquals(
            "https://vm.tiktok.com/ZM123456/",
            ShareIntentParser.extractFirstUrl("Check this https://vm.tiktok.com/ZM123456/ cool!"),
        )
        assertNull(ShareIntentParser.extractFirstUrl("plain note without link"))
    }
}
