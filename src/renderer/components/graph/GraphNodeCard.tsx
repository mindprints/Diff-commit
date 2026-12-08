import React from 'react';
import clsx from 'clsx';
import { MoreVertical } from 'lucide-react';

interface GraphNodeCardProps {
    key?: React.Key;
    x: number;
    y: number;
    width?: number;
    className?: string;
    onMouseDown?: (e: React.MouseEvent<HTMLDivElement>) => void;
    onMouseEnter?: () => void;
    onMouseLeave?: () => void;
    onContextMenu?: (e: React.MouseEvent<HTMLDivElement>) => void;
    onDoubleClick?: () => void;
    onMenuClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
    header: React.ReactNode;
    badges?: React.ReactNode;
    body?: React.ReactNode;
    footer?: React.ReactNode;
    zIndex?: number;
}

export function GraphNodeCard({
    x,
    y,
    width = 248,
    className,
    onMouseDown,
    onMouseEnter,
    onMouseLeave,
    onContextMenu,
    onDoubleClick,
    onMenuClick,
    header,
    badges,
    body,
    footer,
    zIndex,
}: GraphNodeCardProps) {
    return (
        <div
            className={clsx('project-node group', className)}
            style={{ transform: `translate(${x}px, ${y}px)`, width: `${width}px`, zIndex }}
            onMouseDown={onMouseDown}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
            onContextMenu={onContextMenu}
            onDoubleClick={onDoubleClick}
        >
            <div className="flex items-center gap-2 mb-1.5 min-w-0">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                    {header}
                </div>
                {badges && (
                    <div className="flex items-center gap-1 flex-none">
                        {badges}
                    </div>
                )}
                {onMenuClick && (
                    <button
                        type="button"
                        className="flex-none p-0.5 text-gray-400 hover:text-gray-700 dark:hover:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10 rounded transition-colors"
                        onClick={onMenuClick}
                        onMouseDown={(e) => e.stopPropagation()}
                        title="More actions"
                        aria-label="More actions"
                    >
                        <MoreVertical className="w-3.5 h-3.5" />
                    </button>
                )}
            </div>
            {body}
            {footer}
        </div>
    );
}
