import { describe, expect, it } from 'vitest';
import { clientToGraphSpace, computeFitTransform, rectsOverlap, zoomAroundClientPoint } from './graphMath';

describe('graphMath', () => {
    it('converts client coordinates into graph world space', () => {
        const canvasRect = { left: 100, top: 50 } as DOMRect;
        const offset = { x: 40, y: -20 };
        const scale = 2;

        const point = clientToGraphSpace(260, 170, canvasRect, offset, scale);

        expect(point).toEqual({ x: 60, y: 70 });
    });

    it('detects overlapping rectangles', () => {
        expect(
            rectsOverlap(
                { x: 0, y: 0, width: 100, height: 100 },
                { x: 50, y: 20, width: 40, height: 40 }
            )
        ).toBe(true);
    });

    it('returns false when rectangles only touch edges', () => {
        expect(
            rectsOverlap(
                { x: 0, y: 0, width: 100, height: 100 },
                { x: 100, y: 0, width: 40, height: 40 }
            )
        ).toBe(false);
    });

    it('computes fit transform to keep all cards centered in viewport', () => {
        const rects = [
            { x: 0, y: 0, width: 250, height: 120 },
            { x: 1000, y: 500, width: 250, height: 120 },
        ];
        const fit = computeFitTransform(rects, 800, 600, 50, 0.25, 1.0);
        // Content spans 1250x620; available is 700x500 -> scale = 700/1250 = 0.56
        expect(fit.scale).toBeCloseTo(0.56, 2);
        expect(fit.offset.x).toBeGreaterThanOrEqual(48);
        expect(fit.offset.y).toBeGreaterThanOrEqual(48);
    });

    it('zooms around the cursor point without drifting the world anchor', () => {
        const canvasRect = { left: 50, top: 40 } as DOMRect;
        const beforeOffset = { x: 20, y: 10 };
        const beforeScale = 1;
        const clientX = 350;
        const clientY = 240;

        const worldBefore = clientToGraphSpace(clientX, clientY, canvasRect, beforeOffset, beforeScale);
        const zoomed = zoomAroundClientPoint(clientX, clientY, canvasRect, beforeOffset, beforeScale, 1.5);
        const worldAfter = clientToGraphSpace(clientX, clientY, canvasRect, zoomed.offset, zoomed.scale);

        expect(zoomed.scale).toBe(1.5);
        expect(worldAfter.x).toBeCloseTo(worldBefore.x, 4);
        expect(worldAfter.y).toBeCloseTo(worldBefore.y, 4);
    });
});
