package com.danrejk.mediasharecomms

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayUpdateManagerTest {
    @Test
    fun buildPlayStoreUrlFormatsPackageId() {
        assertEquals(
            "https://play.google.com/store/apps/details?id=com.danrejk.mediasharecomms",
            PlayUpdateManager.buildPlayStoreUrl("com.danrejk.mediasharecomms"),
        )
    }

    @Test
    fun playUpdateStatusSerializesExpectedFields() {
        val notPublished = PlayUpdateStatus(
            playStoreUrl = "https://play.google.com/store/apps/details?id=com.danrejk.mediasharecomms",
        ).toMap()

        assertEquals("play_store", notPublished["channel"])
        assertEquals("not_published", notPublished["status"])
        assertFalse(notPublished["updateAvailable"] as Boolean)
        assertNull(notPublished["availableVersionCode"])
        assertEquals(
            "https://play.google.com/store/apps/details?id=com.danrejk.mediasharecomms",
            notPublished["playStoreUrl"],
        )

        val available = PlayUpdateStatus(
            status = "available",
            updateAvailable = true,
            availableVersionCode = 42,
            playStoreUrl = "https://play.google.com/store/apps/details?id=com.danrejk.mediasharecomms",
        ).toMap()

        assertEquals("available", available["status"])
        assertTrue(available["updateAvailable"] as Boolean)
        assertEquals(42, available["availableVersionCode"])
    }
}
