import React from 'react';
import { Maximize2, Minus, Plus, RotateCcw } from 'lucide-react';

interface GraphZoomControlsProps {
    scale: number;
    onZoomIn: () => void;
    onZoomOut: () => void;
    onFitView: () => void;
    onResetZoom: () => void;
}

export function GraphZoomControls({
    scale,
    onZoomIn,
    onZoomOut,
    onFitView,
    onResetZoom,
}: GraphZoomControlsProps) {
    const pct = Math.round(scale * 100);
    return (
        <div
            className="absolute right-4 bottom-4 z-30 flex items-center gap-1 rounded-lg bg-white/95 dark:bg-slate-900/95 border border-gray-200 dark:border-slate-700 shadow-md px-1.5 py-1 backdrop-blur-sm select-none"
            onMouseDown={(e) => e.stopPropagation()}
        >
            <button
                type="button"
                onClick={onZoomOut}
                className="p-1.5 rounded-md text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
                title="Zoom out"
                aria-label="Zoom out"
            >
                <Minus className="w-3.5 h-3.5" />
            </button>
            <button
                type="button"
                onClick={onResetZoom}
                className="px-2 py-1 text-xs font-mono font-medium text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-md min-w-[3.2rem] text-center transition-colors"
                title="Reset zoom to 100%"
            >
                {pct}%
            </button>
            <button
                type="button"
                onClick={onZoomIn}
                className="p-1.5 rounded-md text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
                title="Zoom in"
                aria-label="Zoom in"
            >
                <Plus className="w-3.5 h-3.5" />
            </button>
            <div className="w-px h-4 bg-gray-200 dark:bg-slate-700 mx-0.5" />
            <button
                type="button"
                onClick={onFitView}
                className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-md transition-colors"
                title="Fit all visible cards in view"
            >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Fit</span>
            </button>
            <button
                type="button"
                onClick={onResetZoom}
                className="p-1.5 rounded-md text-gray-500 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
                title="Reset pan & zoom"
                aria-label="Reset pan and zoom"
            >
                <RotateCcw className="w-3.5 h-3.5" />
            </button>
        </div>
    );
}
