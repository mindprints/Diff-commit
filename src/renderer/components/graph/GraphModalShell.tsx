import React from 'react';
import '../ProjectNodeModal.css';

interface GraphModalShellProps {
    toolbar: React.ReactNode;
    subBar?: React.ReactNode;
    inspector?: React.ReactNode;
    footerToast?: React.ReactNode;
    children: React.ReactNode;
}

export function GraphModalShell({
    toolbar,
    subBar,
    inspector,
    footerToast,
    children,
}: GraphModalShellProps) {
    return (
        <div className="project-node-modal">
            <header className="flex-none flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-white dark:bg-slate-900 border-b border-gray-200 dark:border-slate-800 z-30 shadow-sm">
                {toolbar}
            </header>
            {subBar && (
                <div className="flex-none bg-gray-50/90 dark:bg-slate-900/80 border-b border-gray-200 dark:border-slate-800 z-20">
                    {subBar}
                </div>
            )}
            <div className="flex-1 flex min-h-0 relative overflow-hidden">
                <div className="flex-1 flex flex-col min-w-0 relative overflow-hidden">
                    {children}
                    {footerToast && (
                        <div className="pointer-events-none absolute left-4 bottom-4 z-40">
                            {footerToast}
                        </div>
                    )}
                </div>
                {inspector && (
                    <aside className="w-[360px] max-w-[42vw] flex-none bg-white dark:bg-slate-900 border-l border-gray-200 dark:border-slate-800 flex flex-col min-h-0 z-20 shadow-lg">
                        {inspector}
                    </aside>
                )}
            </div>
        </div>
    );
}
