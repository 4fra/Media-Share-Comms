package com.fra.mediasharecomms

import kotlin.math.max
import kotlin.math.min

data class OverlayRect(
    val x: Int,
    val y: Int,
    val width: Int,
    val height: Int,
) {
    val right: Int get() = x + width
    val bottom: Int get() = y + height

    fun overlapArea(other: OverlayRect): Long {
        val ix = min(right, other.right) - max(x, other.x)
        val iy = min(bottom, other.bottom) - max(y, other.y)
        if (ix <= 0 || iy <= 0) return 0L
        return ix.toLong() * iy.toLong()
    }

    fun overlapAreaWithGap(other: OverlayRect, gapPx: Int): Long {
        if (gapPx <= 0) return overlapArea(other)
        val expanded = OverlayRect(
            x = other.x - gapPx,
            y = other.y - gapPx,
            width = other.width + gapPx * 2,
            height = other.height + gapPx * 2,
        )
        return overlapArea(expanded)
    }
}

object OverlayPlacement {
    fun findNonOverlappingPosition(
        width: Int,
        height: Int,
        existing: List<OverlayRect>,
        screenW: Int,
        screenH: Int,
        baseX: Int,
        baseY: Int,
        marginX: Int,
        marginTop: Int,
        marginBottom: Int,
        gapPx: Int,
    ): Pair<Int, Int> {
        val maxX = max(marginX, screenW - width - marginX)
        val maxY = max(marginTop, screenH - height - marginBottom)

        fun clamp(px: Int, py: Int): Pair<Int, Int> =
            px.coerceIn(marginX, maxX) to py.coerceIn(marginTop, maxY)

        if (existing.isEmpty()) {
            return clamp(baseX, baseY)
        }

        val candidates = LinkedHashSet<Pair<Int, Int>>()
        candidates.add(clamp(baseX, baseY))

        // Prefer placing narrow/portrait overlays side-by-side to the right.
        for (r in existing) {
            candidates.add(clamp(r.right + gapPx, r.y))
        }
        // Then stack below existing overlays (ideal for wide/landscape clips).
        for (r in existing) {
            candidates.add(clamp(baseX, r.bottom + gapPx))
            candidates.add(clamp(r.x, r.bottom + gapPx))
        }
        // Try left and above existing overlays.
        for (r in existing) {
            candidates.add(clamp(r.x - width - gapPx, r.y))
            candidates.add(clamp(r.x, r.y - height - gapPx))
        }
        // Fallback grid scan across screen columns & rows.
        val stepY = max(height / 2, gapPx * 4).coerceAtLeast(16)
        val colXs = listOf(marginX, (screenW - width) / 2, maxX)
        var scanY = marginTop
        while (scanY <= maxY) {
            for (cx in colXs) {
                candidates.add(clamp(cx, scanY))
            }
            scanY += stepY
        }

        // First pass: exact non-overlapping spot including gapPx breathing room.
        for (cand in candidates) {
            val rect = OverlayRect(cand.first, cand.second, width, height)
            if (existing.all { rect.overlapAreaWithGap(it, gapPx) == 0L }) {
                return cand
            }
        }

        // Second pass: exact 0px overlap (even if tighter than gapPx).
        for (cand in candidates) {
            val rect = OverlayRect(cand.first, cand.second, width, height)
            if (existing.all { rect.overlapArea(it) == 0L }) {
                return cand
            }
        }

        // Final fallback when screen is too crowded: pick minimum total overlap area.
        return candidates.minByOrNull { cand ->
            val rect = OverlayRect(cand.first, cand.second, width, height)
            existing.sumOf { rect.overlapArea(it) }
        } ?: clamp(baseX, baseY)
    }
}
