package com.fra.mediasharecomms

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
        val (fullW, fullH) = OverlayBounds.computeFittedSize(1920, 1080, 1080, 2400, 1.0f)
        assertEquals(734, fullW)
        assertEquals(412, fullH)

        val (halfW, halfH) = OverlayBounds.computeFittedSize(1920, 1080, 1080, 2400, 0.5f)
        assertEquals(367, halfW)
        assertEquals(206, halfH)
    }

    @Test
    fun clampsHudScaleSafely() {
        assertEquals(0.5f, OverlayBounds.clampHudScale(Float.NaN))
        assertEquals(0.3f, OverlayBounds.clampHudScale(0.05f))
        assertEquals(1.1f, OverlayBounds.clampHudScale(2.5f))
    }

    @Test
    fun extractsFirstUrlFromSharedText() {
        assertEquals(
            "https://vm.tiktok.com/ZM123456/",
            ShareIntentParser.extractFirstUrl("Check this https://vm.tiktok.com/ZM123456/ cool!"),
        )
        assertNull(ShareIntentParser.extractFirstUrl("plain note without link"))
    }

    @Test
    fun managesThreeSlotMediaOverlayPoolEvictionAndCascade() {
        assertEquals(3, MediaOverlayPool.MAX_MEDIA_OVERLAYS)
        assertEquals(emptyList<String>(), MediaOverlayPool.evictOverflowKeys(listOf("a", "b"), 2))
        assertEquals(listOf("a"), MediaOverlayPool.evictOverflowKeys(listOf("a", "b", "c"), 2))
        assertEquals(listOf("a", "b"), MediaOverlayPool.evictOverflowKeys(listOf("a", "b", "c", "d"), 2))
        assertEquals(0, MediaOverlayPool.cascadeOffsetDp(0))
        assertEquals(24, MediaOverlayPool.cascadeOffsetDp(1))
        assertEquals(48, MediaOverlayPool.cascadeOffsetDp(2))
        assertEquals(0, MediaOverlayPool.cascadeOffsetDp(3))
    }

    @Test
    fun computesThumbnailSampleSizeAndUsesSilentEventsChannel() {
        assertEquals("radio_events_silent_v2", RadioNotificationBuilder.CHANNEL_EVENTS)
        assertEquals(1, NotificationThumbnailLoader.computeInSampleSize(640, 360, 720, 480))
        assertEquals(2, NotificationThumbnailLoader.computeInSampleSize(1920, 1080, 720, 480))
        assertEquals(4, NotificationThumbnailLoader.computeInSampleSize(3840, 2160, 720, 480))
    }

    @Test
    fun placesThreePortraitAndThreeLandscapeOverlaysWithoutOverlap() {
        val screenW = 1216
        val screenH = 2688
        val marginX = 24
        val marginTop = 108
        val marginBottom = 72
        val gap = 24

        val portraits = mutableListOf<OverlayRect>()
        repeat(3) {
            val (px, py) = OverlayPlacement.findNonOverlappingPosition(
                width = 340,
                height = 660,
                existing = portraits,
                screenW = screenW,
                screenH = screenH,
                baseX = marginX,
                baseY = marginTop,
                marginX = marginX,
                marginTop = marginTop,
                marginBottom = marginBottom,
                gapPx = gap,
            )
            portraits.add(OverlayRect(px, py, 340, 660))
        }
        for (i in portraits.indices) {
            val r = portraits[i]
            assertEquals(true, r.x >= marginX && r.right <= screenW - marginX)
            assertEquals(true, r.y >= marginTop && r.bottom <= screenH - marginBottom)
            for (j in i + 1 until portraits.size) {
                assertEquals(0L, r.overlapArea(portraits[j]))
            }
        }

        val landscapes = mutableListOf<OverlayRect>()
        repeat(3) {
            val (lx, ly) = OverlayPlacement.findNonOverlappingPosition(
                width = 700,
                height = 420,
                existing = landscapes,
                screenW = screenW,
                screenH = screenH,
                baseX = marginX,
                baseY = marginTop,
                marginX = marginX,
                marginTop = marginTop,
                marginBottom = marginBottom,
                gapPx = gap,
            )
            landscapes.add(OverlayRect(lx, ly, 700, 420))
        }
        for (i in landscapes.indices) {
            val r = landscapes[i]
            assertEquals(true, r.x >= marginX && r.right <= screenW - marginX)
            assertEquals(true, r.y >= marginTop && r.bottom <= screenH - marginBottom)
            for (j in i + 1 until landscapes.size) {
                assertEquals(0L, r.overlapArea(landscapes[j]))
            }
        }
    }
}
