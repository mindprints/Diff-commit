export interface GraphPoint {
    x: number;
    y: number;
}

export interface GraphRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

export function clientToGraphSpace(
    clientX: number,
    clientY: number,
    canvasRect: DOMRect,
    offset: GraphPoint,
    scale: number
): GraphPoint {
    return {
        x: (clientX - canvasRect.left - offset.x) / scale,
        y: (clientY - canvasRect.top - offset.y) / scale,
    };
}

export function rectsOverlap(a: GraphRect, b: GraphRect): boolean {
    return (
        a.x < b.x + b.width &&
        a.x + a.width > b.x &&
        a.y < b.y + b.height &&
        a.y + a.height > b.y
    );
}

export function computeFitTransform(
    rects: GraphRect[],
    viewportWidth: number,
    viewportHeight: number,
    padding = 48,
    minScale = 0.25,
    maxScale = 1.25
): { offset: GraphPoint; scale: number } {
    if (rects.length === 0 || viewportWidth <= 0 || viewportHeight <= 0) {
        return { offset: { x: 0, y: 0 }, scale: 1 };
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const r of rects) {
        minX = Math.min(minX, r.x);
        minY = Math.min(minY, r.y);
        maxX = Math.max(maxX, r.x + r.width);
        maxY = Math.max(maxY, r.y + r.height);
    }

    const contentWidth = Math.max(1, maxX - minX);
    const contentHeight = Math.max(1, maxY - minY);
    const availableWidth = Math.max(100, viewportWidth - padding * 2);
    const availableHeight = Math.max(100, viewportHeight - padding * 2);

    const rawScale = Math.min(availableWidth / contentWidth, availableHeight / contentHeight);
    const scale = Math.min(maxScale, Math.max(minScale, rawScale));

    const offsetX = Math.round((viewportWidth - contentWidth * scale) / 2 - minX * scale);
    const offsetY = Math.round((viewportHeight - contentHeight * scale) / 2 - minY * scale);

    return {
        offset: { x: offsetX, y: offsetY },
        scale,
    };
}

export function zoomAroundClientPoint(
    clientX: number,
    clientY: number,
    canvasRect: DOMRect,
    currentOffset: GraphPoint,
    currentScale: number,
    nextScale: number
): { offset: GraphPoint; scale: number } {
    const clampedScale = Math.min(2.5, Math.max(0.2, nextScale));
    const worldBefore = clientToGraphSpace(clientX, clientY, canvasRect, currentOffset, currentScale);
    const nextOffsetX = clientX - canvasRect.left - worldBefore.x * clampedScale;
    const nextOffsetY = clientY - canvasRect.top - worldBefore.y * clampedScale;

    return {
        scale: clampedScale,
        offset: { x: nextOffsetX, y: nextOffsetY },
    };
}
