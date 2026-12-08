import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import {
    ArrowLeft,
    Check,
    ChevronDown,
    Edit3,
    ExternalLink,
    Pin,
    PinOff,
    Plus,
    RotateCcw,
    Star,
    Trash2,
    X,
} from 'lucide-react';
import { AIPrompt } from '../types';
import { Model } from '../constants/models';
import { Button } from './Button';
import { GraphModalShell } from './graph/GraphModalShell';
import { GraphCanvas } from './graph/GraphCanvas';
import { GraphContextMenu } from './graph/GraphContextMenu';
import { GraphNodeCard } from './graph/GraphNodeCard';
import { GraphSearchControl } from './graph/GraphSearchControl';
import { GraphZoomControls } from './graph/GraphZoomControls';
import { clientToGraphSpace, computeFitTransform, zoomAroundClientPoint } from './graph/graphMath';

interface PromptGraphModalProps {
    isOpen: boolean;
    onClose: () => void;
    prompts: AIPrompt[];
    onCreatePrompt: (data: Omit<AIPrompt, 'id' | 'isBuiltIn' | 'order'>) => Promise<void>;
    onUpdatePrompt: (id: string, updates: Partial<AIPrompt>) => Promise<void>;
    onDeletePrompt: (id: string) => Promise<void>;
    onResetBuiltIn: (id: string) => Promise<void>;
    defaultPromptId: string;
    onSetDefault: (id: string) => void;
    onEditInEditor?: (prompt: AIPrompt) => void;
    selectedModel?: Model;
    selectedImageModel?: Model | null;
}

interface PromptNodeState {
    id: string;
    x: number;
    y: number;
}

interface PromptFormState {
    name: string;
    systemInstruction: string;
    promptTask: string;
    color: string;
    isImageMode: boolean;
}

type PromptFilter = 'all' | 'pinned' | 'builtin' | 'custom' | 'repo-intel';

const LAYOUT_KEY = 'diff-commit-prompt-graph-layout-v2';
const LEGACY_LAYOUT_KEY = 'diff-commit-prompt-graph-layout-v1';
const NODE_WIDTH = 260;
const NODE_HEIGHT = 124;
const NODE_GAP_X = 24;
const NODE_GAP_Y = 24;
const GRID_ORIGIN_X = 48;
const GRID_ORIGIN_Y = 48;
const DRAG_THRESHOLD_PX = 4;

const EMPTY_FORM: PromptFormState = {
    name: '',
    systemInstruction: '',
    promptTask: '',
    color: 'bg-indigo-400',
    isImageMode: false,
};

const COLORS = [
    { value: 'bg-green-400', label: 'Green' },
    { value: 'bg-blue-400', label: 'Blue' },
    { value: 'bg-purple-400', label: 'Purple' },
    { value: 'bg-amber-400', label: 'Amber' },
    { value: 'bg-rose-400', label: 'Rose' },
    { value: 'bg-cyan-400', label: 'Cyan' },
    { value: 'bg-indigo-400', label: 'Indigo' },
    { value: 'bg-pink-400', label: 'Pink' },
];

const FILTER_OPTIONS: Array<{ id: PromptFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'pinned', label: 'Pinned' },
    { id: 'builtin', label: 'Built-in' },
    { id: 'custom', label: 'Custom' },
    { id: 'repo-intel', label: 'Repo Intel' },
];

function isRepoIntelPrompt(prompt: AIPrompt): boolean {
    return prompt.id.startsWith('repo-intel:');
}

function layoutNodes(promptIds: string[], startIndex = 0, totalCount = promptIds.length + startIndex): PromptNodeState[] {
    if (promptIds.length === 0) return [];
    const cols = Math.max(1, Math.min(5, Math.ceil(Math.sqrt(Math.max(1, totalCount)))));
    return promptIds.map((id, index) => {
        const absoluteIndex = startIndex + index;
        const col = absoluteIndex % cols;
        const row = Math.floor(absoluteIndex / cols);
        return {
            id,
            x: GRID_ORIGIN_X + col * (NODE_WIDTH + NODE_GAP_X),
            y: GRID_ORIGIN_Y + row * (NODE_HEIGHT + NODE_GAP_Y),
        };
    });
}

function loadLayout(): PromptNodeState[] {
    try {
        const raw = localStorage.getItem(LAYOUT_KEY) || localStorage.getItem(LEGACY_LAYOUT_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
            .filter((n: unknown): n is PromptNodeState => {
                const node = n as PromptNodeState;
                return typeof node?.id === 'string' && typeof node.x === 'number' && typeof node.y === 'number';
            })
            .map((n) => ({ id: n.id, x: n.x, y: n.y }));
    } catch {
        return [];
    }
}

function saveLayout(nodes: PromptNodeState[]): void {
    try {
        localStorage.setItem(LAYOUT_KEY, JSON.stringify(nodes));
    } catch {
        // Ignore localStorage write errors
    }
}

function modelBadge(prompt: AIPrompt, selectedModel?: Model, selectedImageModel?: Model | null): string {
    if (prompt.isImageMode) {
        return selectedImageModel?.name || 'No image model';
    }
    return selectedModel?.name || 'No text model';
}

export function PromptGraphModal({
    isOpen,
    onClose,
    prompts,
    onCreatePrompt,
    onUpdatePrompt,
    onDeletePrompt,
    onResetBuiltIn,
    defaultPromptId,
    onSetDefault,
    onEditInEditor,
    selectedModel,
    selectedImageModel,
}: PromptGraphModalProps) {
    const [nodes, setNodes] = useState<PromptNodeState[]>([]);
    const [offset, setOffset] = useState({ x: 0, y: 0 });
    const [scale, setScale] = useState(1);
    const [searchTerm, setSearchTerm] = useState('');
    const [activeFilter, setActiveFilter] = useState<PromptFilter>('all');

    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [draggingNode, setDraggingNode] = useState<string | null>(null);
    const [draggingCanvas, setDraggingCanvas] = useState(false);
    const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
    const [pinBarHighlighted, setPinBarHighlighted] = useState(false);

    const [contextMenu, setContextMenu] = useState<{ x: number; y: number; id: string } | null>(null);
    const [sortMenuOpen, setSortMenuOpen] = useState(false);

    // Unified right-hand drawer mode: null (view selected) | 'create' | 'edit'
    const [formMode, setFormMode] = useState<'create' | 'edit' | null>(null);
    const [formState, setFormState] = useState<PromptFormState>(EMPTY_FORM);
    const [formError, setFormError] = useState<string | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const [confirmAction, setConfirmAction] = useState<'delete' | 'reset' | null>(null);

    const [toast, setToast] = useState<{ text: string; tone?: 'info' | 'error' } | null>(null);

    const canvasRef = useRef<HTMLDivElement>(null);
    const sortMenuRef = useRef<HTMLDivElement>(null);
    const pinBarRef = useRef<HTMLDivElement>(null);
    const initializedOpenRef = useRef(false);
    const pendingDragRef = useRef<{
        nodeId: string;
        startClientX: number;
        startClientY: number;
        offsetX: number;
        offsetY: number;
        hasMoved: boolean;
    } | null>(null);

    const showToast = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
        setToast({ text, tone });
    }, []);

    useEffect(() => {
        if (!toast) return;
        const timer = setTimeout(() => setToast(null), 3000);
        return () => clearTimeout(timer);
    }, [toast]);

    const promptsById = useMemo(() => {
        const map = new Map<string, AIPrompt>();
        for (const prompt of prompts) {
            map.set(prompt.id, prompt);
        }
        return map;
    }, [prompts]);

    const pinnedPrompts = useMemo(() => prompts.filter((p) => p.pinned && !isRepoIntelPrompt(p)), [prompts]);

    const filteredPromptIds = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        return new Set(
            prompts
                .filter((p) => {
                    if (activeFilter === 'pinned' && !p.pinned) return false;
                    if (activeFilter === 'builtin' && (!p.isBuiltIn || isRepoIntelPrompt(p))) return false;
                    if (activeFilter === 'custom' && (p.isBuiltIn || isRepoIntelPrompt(p))) return false;
                    if (activeFilter === 'repo-intel' && !isRepoIntelPrompt(p)) return false;

                    if (!q) return true;
                    return (
                        p.name.toLowerCase().includes(q) ||
                        p.promptTask.toLowerCase().includes(q) ||
                        p.systemInstruction.toLowerCase().includes(q)
                    );
                })
                .map((p) => p.id)
        );
    }, [prompts, searchTerm, activeFilter]);

    const fitNodesToView = useCallback((targetNodes: PromptNodeState[]) => {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect || targetNodes.length === 0) {
            setOffset({ x: 0, y: 0 });
            setScale(1);
            return;
        }
        const rects = targetNodes.map((n) => ({
            x: n.x,
            y: n.y,
            width: NODE_WIDTH,
            height: NODE_HEIGHT,
        }));
        const next = computeFitTransform(rects, rect.width, rect.height, 48, 0.35, 1.0);
        setOffset(next.offset);
        setScale(next.scale);
    }, []);

    // Initialize once when modal opens (do NOT reset camera/selection on prompt edits!)
    useEffect(() => {
        if (!isOpen) {
            initializedOpenRef.current = false;
            return;
        }
        if (initializedOpenRef.current) return;
        initializedOpenRef.current = true;

        const saved = loadLayout();
        const known = new Set(saved.map((n) => n.id));
        const valid = saved.filter((n) => promptsById.has(n.id));
        const missing = prompts.filter((p) => !known.has(p.id)).map((p) => p.id);
        const merged = [...valid, ...layoutNodes(missing, valid.length, prompts.length)];
        setNodes(merged);
        setSelectedId(null);
        setFormMode(null);
        setFormState(EMPTY_FORM);
        setFormError(null);
        setConfirmAction(null);
        setContextMenu(null);

        requestAnimationFrame(() => {
            fitNodesToView(merged);
        });
    }, [isOpen, prompts, promptsById, fitNodesToView]);

    // Incrementally sync prompt additions/deletions WITHOUT resetting camera pan/zoom or selection
    useEffect(() => {
        if (!isOpen || !initializedOpenRef.current) return;
        setNodes((prev) => {
            const kept = prev.filter((n) => promptsById.has(n.id));
            const keptIds = new Set(kept.map((n) => n.id));
            const added = prompts.filter((p) => !keptIds.has(p.id)).map((p) => p.id);
            if (kept.length === prev.length && added.length === 0) return prev;
            return [...kept, ...layoutNodes(added, kept.length, kept.length + added.length)];
        });
        setSelectedId((prev) => (prev && promptsById.has(prev) ? prev : null));
    }, [isOpen, prompts, promptsById]);

    // Debounced layout save
    useEffect(() => {
        if (!isOpen || !initializedOpenRef.current) return;
        const timeout = setTimeout(() => saveLayout(nodes), 300);
        return () => clearTimeout(timeout);
    }, [isOpen, nodes]);

    // Wheel pan & cursor-centered Ctrl/Cmd+Wheel zoom
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || !isOpen) return;

        const handleWheel = (e: WheelEvent) => {
            e.preventDefault();
            if (e.ctrlKey || e.metaKey) {
                const rect = canvas.getBoundingClientRect();
                const zoomFactor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
                setScale((prevScale) => {
                    const nextScale = prevScale * zoomFactor;
                    setOffset((prevOffset) =>
                        zoomAroundClientPoint(e.clientX, e.clientY, rect, prevOffset, prevScale, nextScale).offset
                    );
                    return Math.min(2.5, Math.max(0.2, nextScale));
                });
            } else {
                setOffset((prev) => ({ x: prev.x - e.deltaX, y: prev.y - e.deltaY }));
            }
        };

        canvas.addEventListener('wheel', handleWheel, { passive: false });
        return () => canvas.removeEventListener('wheel', handleWheel);
    }, [isOpen]);

    // Close sort dropdown on outside click
    useEffect(() => {
        if (!sortMenuOpen) return;
        const handlePointerDown = (event: MouseEvent) => {
            if (!sortMenuRef.current?.contains(event.target as Node)) {
                setSortMenuOpen(false);
            }
        };
        window.addEventListener('mousedown', handlePointerDown);
        return () => window.removeEventListener('mousedown', handlePointerDown);
    }, [sortMenuOpen]);

    // Escape key hierarchy: menu -> form -> selection -> close modal
    useEffect(() => {
        if (!isOpen) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            if (contextMenu) {
                setContextMenu(null);
                return;
            }
            if (sortMenuOpen) {
                setSortMenuOpen(false);
                return;
            }
            if (formMode) {
                setFormMode(null);
                setFormError(null);
                return;
            }
            if (confirmAction) {
                setConfirmAction(null);
                return;
            }
            if (selectedId) {
                setSelectedId(null);
                return;
            }
            onClose();
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isOpen, contextMenu, sortMenuOpen, formMode, confirmAction, selectedId, onClose]);

    const isOverPinBar = useCallback((clientX: number, clientY: number): boolean => {
        const el = pinBarRef.current;
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
    }, []);

    const handleSetDefault = useCallback((prompt: AIPrompt) => {
        if (isRepoIntelPrompt(prompt)) return;
        onSetDefault(prompt.id);
        showToast(`Default prompt set to "${prompt.name}"`);
    }, [onSetDefault, showToast]);

    const handleTogglePin = useCallback(async (prompt: AIPrompt) => {
        if (isRepoIntelPrompt(prompt)) return;
        const nextPinned = !prompt.pinned;
        await onUpdatePrompt(prompt.id, { pinned: nextPinned });
        showToast(nextPinned ? `Pinned "${prompt.name}" to quick dropdown` : `Unpinned "${prompt.name}"`);
    }, [onUpdatePrompt, showToast]);

    const openCreateForm = useCallback(() => {
        setSelectedId(null);
        setFormMode('create');
        setFormState(EMPTY_FORM);
        setFormError(null);
        setConfirmAction(null);
        setContextMenu(null);
    }, []);

    const openEditForm = useCallback((prompt: AIPrompt) => {
        setSelectedId(prompt.id);
        setFormMode('edit');
        setFormState({
            name: prompt.name,
            systemInstruction: prompt.systemInstruction,
            promptTask: prompt.promptTask,
            color: prompt.color || 'bg-indigo-400',
            isImageMode: Boolean(prompt.isImageMode),
        });
        setFormError(null);
        setConfirmAction(null);
        setContextMenu(null);
    }, []);

    const handleEditInMainEditor = useCallback((prompt: AIPrompt) => {
        if (onEditInEditor) {
            onEditInEditor(prompt);
            onClose();
        }
    }, [onEditInEditor, onClose]);

    const handleMouseDown = useCallback((e: React.MouseEvent, nodeId: string | null) => {
        if (e.button !== 0) return;
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;
        setContextMenu(null);

        if (nodeId) {
            e.stopPropagation();
            const prompt = promptsById.get(nodeId);
            if (e.detail >= 2 && prompt) {
                pendingDragRef.current = null;
                setDraggingNode(null);
                if (!isRepoIntelPrompt(prompt)) {
                    handleSetDefault(prompt);
                } else {
                    openEditForm(prompt);
                }
                return;
            }

            const node = nodes.find((n) => n.id === nodeId);
            if (!node) return;
            const worldPoint = clientToGraphSpace(e.clientX, e.clientY, rect, offset, scale);
            setSelectedId(nodeId);
            setFormMode(null);
            setConfirmAction(null);

            pendingDragRef.current = {
                nodeId,
                startClientX: e.clientX,
                startClientY: e.clientY,
                offsetX: worldPoint.x - node.x,
                offsetY: worldPoint.y - node.y,
                hasMoved: false,
            };
            return;
        }

        setSelectedId(null);
        setFormMode(null);
        setConfirmAction(null);
        setDraggingNode(null);
        pendingDragRef.current = null;
        setDraggingCanvas(true);
        setDragStart({ x: e.clientX - offset.x, y: e.clientY - offset.y });
    }, [nodes, offset, scale, promptsById, handleSetDefault, openEditForm]);

    const handleMouseMove = useCallback((e: React.MouseEvent) => {
        const pending = pendingDragRef.current;
        if (pending) {
            const dist = Math.hypot(e.clientX - pending.startClientX, e.clientY - pending.startClientY);
            if (!pending.hasMoved && dist >= DRAG_THRESHOLD_PX) {
                pending.hasMoved = true;
                setDraggingNode(pending.nodeId);
            }
            if (pending.hasMoved) {
                const rect = canvasRef.current?.getBoundingClientRect();
                if (!rect) return;
                const worldPoint = clientToGraphSpace(e.clientX, e.clientY, rect, offset, scale);
                setNodes((prev) =>
                    prev.map((n) =>
                        n.id === pending.nodeId
                            ? { ...n, x: worldPoint.x - pending.offsetX, y: worldPoint.y - pending.offsetY }
                            : n
                    )
                );
                const draggedPrompt = promptsById.get(pending.nodeId);
                setPinBarHighlighted(
                    Boolean(draggedPrompt && !isRepoIntelPrompt(draggedPrompt) && isOverPinBar(e.clientX, e.clientY))
                );
            }
            return;
        }

        if (draggingCanvas) {
            setOffset({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
        }
    }, [dragStart, draggingCanvas, offset, scale, promptsById, isOverPinBar]);

    const handleMouseUp = useCallback(async (e: React.MouseEvent) => {
        const pending = pendingDragRef.current;
        pendingDragRef.current = null;

        if (pending?.hasMoved) {
            const prompt = promptsById.get(pending.nodeId);
            if (prompt && !isRepoIntelPrompt(prompt) && isOverPinBar(e.clientX, e.clientY)) {
                await handleTogglePin(prompt);
            }
        }

        setDraggingNode(null);
        setDraggingCanvas(false);
        setPinBarHighlighted(false);
    }, [promptsById, isOverPinBar, handleTogglePin]);

    const handleFormSubmit = useCallback(async (e: React.FormEvent) => {
        e.preventDefault();
        const name = formState.name.trim();
        const systemInstruction = formState.systemInstruction.trim();
        const promptTask = formState.promptTask.trim();
        if (!name || !systemInstruction || !promptTask) {
            setFormError('Name, System Instruction, and Task are all required.');
            return;
        }

        setIsSaving(true);
        setFormError(null);
        try {
            if (formMode === 'create') {
                await onCreatePrompt({
                    name,
                    systemInstruction,
                    promptTask,
                    color: formState.color,
                    isImageMode: formState.isImageMode,
                });
                setFormMode(null);
                setFormState(EMPTY_FORM);
                showToast(`Created prompt "${name}"`);
            } else if (formMode === 'edit' && selectedId) {
                const target = promptsById.get(selectedId);
                const repoIntel = target ? isRepoIntelPrompt(target) : false;
                await onUpdatePrompt(
                    selectedId,
                    repoIntel
                        ? { systemInstruction, promptTask }
                        : {
                            name,
                            systemInstruction,
                            promptTask,
                            color: formState.color,
                            isImageMode: formState.isImageMode,
                        }
                );
                setFormMode(null);
                showToast(`Saved changes to "${name}"`);
            }
        } catch (err) {
            setFormError(err instanceof Error ? err.message : 'Failed to save prompt.');
        } finally {
            setIsSaving(false);
        }
    }, [formMode, formState, selectedId, promptsById, onCreatePrompt, onUpdatePrompt, showToast]);

    const handleConfirmDelete = useCallback(async (prompt: AIPrompt) => {
        if (prompt.isBuiltIn) return;
        await onDeletePrompt(prompt.id);
        setConfirmAction(null);
        if (selectedId === prompt.id) setSelectedId(null);
        showToast(`Deleted prompt "${prompt.name}"`);
    }, [onDeletePrompt, selectedId, showToast]);

    const handleConfirmReset = useCallback(async (prompt: AIPrompt) => {
        if (!prompt.isBuiltIn) return;
        await onResetBuiltIn(prompt.id);
        setConfirmAction(null);
        showToast(`Reset "${prompt.name}" to default`);
    }, [onResetBuiltIn, showToast]);

    const relayoutNodes = useCallback((sortBy: 'name' | 'type' | 'pinned' | 'order') => {
        const sortedPrompts = [...prompts].sort((a, b) => {
            if (sortBy === 'name') return a.name.localeCompare(b.name);
            if (sortBy === 'order') return (a.order || 0) - (b.order || 0);
            if (sortBy === 'pinned') {
                const diff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
                return diff !== 0 ? diff : a.name.localeCompare(b.name);
            }
            const typeRank = (p: AIPrompt) => (isRepoIntelPrompt(p) ? 0 : p.isBuiltIn ? 1 : 2);
            const rankDelta = typeRank(a) - typeRank(b);
            return rankDelta !== 0 ? rankDelta : a.name.localeCompare(b.name);
        });

        const laidOut = layoutNodes(sortedPrompts.map((p) => p.id), 0, sortedPrompts.length);
        setNodes(laidOut);
        setSortMenuOpen(false);
        requestAnimationFrame(() => fitNodesToView(laidOut));
    }, [prompts, fitNodesToView]);

    const renderedNodes = useMemo(() => {
        return nodes
            .filter((n) => filteredPromptIds.has(n.id) && promptsById.has(n.id))
            .sort((a, b) => {
                if (draggingNode === a.id) return 1;
                if (draggingNode === b.id) return -1;
                if (selectedId === a.id) return 1;
                if (selectedId === b.id) return -1;
                return 0;
            });
    }, [nodes, filteredPromptIds, promptsById, draggingNode, selectedId]);

    const selectedPrompt = selectedId ? promptsById.get(selectedId) ?? null : null;

    const handleZoomBy = useCallback((factor: number) => {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) {
            setScale((prev) => Math.min(2.5, Math.max(0.2, prev * factor)));
            return;
        }
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        setScale((prevScale) => {
            const nextScale = prevScale * factor;
            setOffset((prevOffset) => zoomAroundClientPoint(cx, cy, rect, prevOffset, prevScale, nextScale).offset);
            return Math.min(2.5, Math.max(0.2, nextScale));
        });
    }, []);

    if (!isOpen) return null;

    const editingRepoIntel = formMode === 'edit' && selectedPrompt ? isRepoIntelPrompt(selectedPrompt) : false;

    const inspectorContent = formMode ? (
        <div className="flex flex-col h-full">
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-gray-900 dark:text-slate-100">
                    {formMode === 'create' ? 'New Prompt' : `Edit "${selectedPrompt?.name || 'Prompt'}"`}
                </h3>
                <button
                    type="button"
                    onClick={() => { setFormMode(null); setFormError(null); }}
                    className="p-1 rounded-md text-gray-400 hover:text-gray-600 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800"
                    aria-label="Close prompt form"
                >
                    <X className="w-4 h-4" />
                </button>
            </div>
            <form onSubmit={handleFormSubmit} className="flex-1 overflow-y-auto p-4 space-y-4">
                <div className="space-y-1.5">
                    <label className="text-xs font-medium text-gray-600 dark:text-slate-400">Prompt Name</label>
                    <input
                        autoFocus
                        value={formState.name}
                        disabled={editingRepoIntel}
                        onChange={(e) => { setFormState((prev) => ({ ...prev, name: e.target.value })); setFormError(null); }}
                        placeholder="e.g., Executive Summary"
                        className="w-full px-3 py-2 text-sm rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800 text-gray-900 dark:text-slate-100 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                </div>

                {!editingRepoIntel && (
                    <div className="space-y-2">
                        <label className="text-xs font-medium text-gray-600 dark:text-slate-400 block">Badge Color & Mode</label>
                        <div className="flex flex-wrap items-center gap-2">
                            {COLORS.map((c) => (
                                <button
                                    key={c.value}
                                    type="button"
                                    onClick={() => setFormState((prev) => ({ ...prev, color: c.value }))}
                                    className={clsx(
                                        'w-5 h-5 rounded-full transition-transform',
                                        c.value,
                                        formState.color === c.value && 'ring-2 ring-indigo-500 ring-offset-2 dark:ring-offset-slate-900 scale-110'
                                    )}
                                    title={c.label}
                                    aria-label={c.label}
                                />
                            ))}
                        </div>
                        <label className="inline-flex items-center gap-2 text-xs text-gray-600 dark:text-slate-300 pt-1 select-none">
                            <input
                                type="checkbox"
                                checked={formState.isImageMode}
                                onChange={(e) => setFormState((prev) => ({ ...prev, isImageMode: e.target.checked }))}
                                className="rounded border-gray-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
                            />
                            Image generation prompt
                        </label>
                    </div>
                )}

                <div className="space-y-1.5">
                    <label className="text-xs font-medium text-gray-600 dark:text-slate-400">System Instruction</label>
                    <textarea
                        value={formState.systemInstruction}
                        onChange={(e) => { setFormState((prev) => ({ ...prev, systemInstruction: e.target.value })); setFormError(null); }}
                        placeholder="Describe the AI's role and rules..."
                        rows={5}
                        className="w-full px-3 py-2 text-xs leading-relaxed rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800 text-gray-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-y"
                    />
                </div>

                <div className="space-y-1.5">
                    <label className="text-xs font-medium text-gray-600 dark:text-slate-400">Task Instruction</label>
                    <textarea
                        value={formState.promptTask}
                        onChange={(e) => { setFormState((prev) => ({ ...prev, promptTask: e.target.value })); setFormError(null); }}
                        placeholder="What should the AI do to the text?"
                        rows={5}
                        className="w-full px-3 py-2 text-xs leading-relaxed rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800 text-gray-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-y"
                    />
                </div>

                {formError && (
                    <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg px-3 py-2">
                        {formError}
                    </p>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                    <Button type="button" variant="ghost" size="sm" onClick={() => setFormMode(null)}>
                        Cancel
                    </Button>
                    <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        isLoading={isSaving}
                        disabled={!formState.name.trim() || !formState.systemInstruction.trim() || !formState.promptTask.trim()}
                        icon={<Check className="w-3.5 h-3.5" />}
                    >
                        {formMode === 'create' ? 'Create Prompt' : 'Save Changes'}
                    </Button>
                </div>
            </form>
        </div>
    ) : selectedPrompt ? (() => {
        const isRepoIntel = isRepoIntelPrompt(selectedPrompt);
        const isDefault = selectedPrompt.id === defaultPromptId && !isRepoIntel;
        const badge = modelBadge(selectedPrompt, selectedModel, selectedImageModel);

        return (
            <div className="flex flex-col h-full">
                <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-gray-200 dark:border-slate-800">
                    <div className="flex items-center gap-2 min-w-0">
                        <span className={clsx('w-2.5 h-2.5 rounded-full flex-none', selectedPrompt.color || 'bg-gray-400')} />
                        <h3 className="text-sm font-semibold text-gray-900 dark:text-slate-100 truncate" title={selectedPrompt.name}>
                            {selectedPrompt.name}
                        </h3>
                    </div>
                    <button
                        type="button"
                        onClick={() => { setSelectedId(null); setConfirmAction(null); }}
                        className="p-1 rounded-md text-gray-400 hover:text-gray-600 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800"
                        aria-label="Close inspector"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className={clsx(
                            'px-2 py-0.5 rounded-full font-medium',
                            isRepoIntel
                                ? 'bg-yellow-100 dark:bg-yellow-900/40 text-yellow-800 dark:text-yellow-300'
                                : selectedPrompt.isBuiltIn
                                    ? 'bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300'
                                    : 'bg-teal-100 dark:bg-teal-900/40 text-teal-700 dark:text-teal-300'
                        )}>
                            {isRepoIntel ? 'Repo Intel' : selectedPrompt.isBuiltIn ? 'Built-in' : 'Custom'}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-300">
                            {selectedPrompt.isImageMode ? 'Image mode' : 'Text mode'}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-300 truncate max-w-[180px]" title={badge}>
                            {badge}
                        </span>
                    </div>

                    {/* Primary Actions */}
                    <div className="flex flex-wrap gap-2">
                        {!isRepoIntel && (
                            <Button
                                variant={isDefault ? 'outline' : 'primary'}
                                size="sm"
                                className="flex-1"
                                disabled={isDefault}
                                onClick={() => handleSetDefault(selectedPrompt)}
                                icon={<Star className={clsx('w-3.5 h-3.5', isDefault && 'fill-amber-400 text-amber-500')} />}
                            >
                                {isDefault ? 'Default Prompt' : 'Set as Default'}
                            </Button>
                        )}
                        {!isRepoIntel && (
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => void handleTogglePin(selectedPrompt)}
                                icon={selectedPrompt.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                            >
                                {selectedPrompt.pinned ? 'Unpin' : 'Pin'}
                            </Button>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openEditForm(selectedPrompt)}
                            icon={<Edit3 className="w-3.5 h-3.5" />}
                        >
                            Edit Here
                        </Button>
                        {onEditInEditor && (
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleEditInMainEditor(selectedPrompt)}
                                icon={<ExternalLink className="w-3.5 h-3.5" />}
                            >
                                Open in Main Editor
                            </Button>
                        )}
                    </div>

                    {/* Reset / Delete with inline confirmation */}
                    <div className="flex items-center justify-end gap-2 pt-1 border-t border-gray-100 dark:border-slate-800">
                        {selectedPrompt.isBuiltIn ? (
                            confirmAction === 'reset' ? (
                                <div className="flex items-center gap-1.5">
                                    <Button variant="ghost" size="sm" onClick={() => setConfirmAction(null)}>Cancel</Button>
                                    <Button variant="primary" size="sm" onClick={() => void handleConfirmReset(selectedPrompt)}>
                                        Confirm Reset
                                    </Button>
                                </div>
                            ) : (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setConfirmAction('reset')}
                                    icon={<RotateCcw className="w-3.5 h-3.5" />}
                                >
                                    Reset to Default
                                </Button>
                            )
                        ) : confirmAction === 'delete' ? (
                            <div className="flex items-center gap-1.5">
                                <Button variant="ghost" size="sm" onClick={() => setConfirmAction(null)}>Cancel</Button>
                                <Button variant="danger" size="sm" onClick={() => void handleConfirmDelete(selectedPrompt)}>
                                    Confirm Delete
                                </Button>
                            </div>
                        ) : (
                            <Button
                                variant="ghost"
                                size="sm"
                                className="text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20"
                                onClick={() => setConfirmAction('delete')}
                                icon={<Trash2 className="w-3.5 h-3.5" />}
                            >
                                Delete Prompt
                            </Button>
                        )}
                    </div>

                    {/* Full System & Task Preview */}
                    <div className="space-y-3">
                        <div className="space-y-1">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-slate-500">
                                System Instruction
                            </div>
                            <div className="rounded-lg border border-gray-200 dark:border-slate-700/80 bg-gray-50 dark:bg-slate-950/60 p-3 text-xs leading-relaxed text-gray-700 dark:text-slate-300 whitespace-pre-wrap break-words max-h-48 overflow-y-auto">
                                {selectedPrompt.systemInstruction || '(None)'}
                            </div>
                        </div>

                        <div className="space-y-1">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-slate-500">
                                Task Instruction
                            </div>
                            <div className="rounded-lg border border-gray-200 dark:border-slate-700/80 bg-gray-50 dark:bg-slate-950/60 p-3 text-xs leading-relaxed text-gray-700 dark:text-slate-300 whitespace-pre-wrap break-words max-h-56 overflow-y-auto">
                                {selectedPrompt.promptTask || '(None)'}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        );
    })() : null;

    return (
        <GraphModalShell
            toolbar={
                <>
                    <div className="flex items-center gap-3 min-w-0">
                        <button
                            type="button"
                            className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-50 dark:bg-slate-800 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors border border-gray-200 dark:border-slate-700 font-medium text-xs text-gray-700 dark:text-slate-200"
                            onClick={onClose}
                        >
                            <ArrowLeft className="w-3.5 h-3.5" />
                            Return to Editor
                        </button>
                        <div className="flex items-center gap-2 min-w-0">
                            <h2 className="text-sm font-semibold text-gray-900 dark:text-slate-100 truncate">
                                Prompts Graph
                            </h2>
                            <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-400 font-medium">
                                {searchTerm.trim() || activeFilter !== 'all'
                                    ? `${renderedNodes.length} of ${prompts.length}`
                                    : `${prompts.length}`}
                            </span>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <GraphSearchControl
                            value={searchTerm}
                            onChange={setSearchTerm}
                            placeholder="Search prompts..."
                            inputClassName="w-44 sm:w-52 text-xs"
                        />
                        <Button
                            variant="primary"
                            size="sm"
                            onClick={openCreateForm}
                            icon={<Plus className="w-3.5 h-3.5" />}
                        >
                            New Prompt
                        </Button>

                        <div className="relative" ref={sortMenuRef}>
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setSortMenuOpen((prev) => !prev)}
                                icon={<ChevronDown className={clsx('w-3.5 h-3.5 transition-transform', sortMenuOpen && 'rotate-180')} />}
                            >
                                Arrange
                            </Button>
                            {sortMenuOpen && (
                                <div className="absolute right-0 top-10 z-[120] w-44 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg p-1">
                                    <button
                                        type="button"
                                        className="w-full text-left px-3 py-2 text-xs rounded-md text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800"
                                        onClick={() => relayoutNodes('name')}
                                    >
                                        Arrange by Name
                                    </button>
                                    <button
                                        type="button"
                                        className="w-full text-left px-3 py-2 text-xs rounded-md text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800"
                                        onClick={() => relayoutNodes('type')}
                                    >
                                        Arrange by Type
                                    </button>
                                    <button
                                        type="button"
                                        className="w-full text-left px-3 py-2 text-xs rounded-md text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800"
                                        onClick={() => relayoutNodes('pinned')}
                                    >
                                        Arrange by Pinned
                                    </button>
                                    <button
                                        type="button"
                                        className="w-full text-left px-3 py-2 text-xs rounded-md text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800"
                                        onClick={() => relayoutNodes('order')}
                                    >
                                        Arrange by Order
                                    </button>
                                    <div className="my-1 h-px bg-gray-200 dark:bg-slate-700" />
                                    <button
                                        type="button"
                                        className="w-full text-left px-3 py-2 text-xs rounded-md text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800"
                                        onClick={() => {
                                            fitNodesToView(renderedNodes);
                                            setSortMenuOpen(false);
                                        }}
                                    >
                                        Fit Visible Cards
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                </>
            }
            subBar={
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                    {/* Filter Pills */}
                    <div className="flex items-center gap-1 flex-wrap">
                        {FILTER_OPTIONS.map((opt) => (
                            <button
                                key={opt.id}
                                type="button"
                                onClick={() => setActiveFilter(opt.id)}
                                className={clsx(
                                    'px-2.5 py-1 rounded-full text-xs font-medium transition-colors border',
                                    activeFilter === opt.id
                                        ? 'bg-indigo-50 dark:bg-indigo-900/40 border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-200'
                                        : 'bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-300 hover:border-gray-300 dark:hover:border-slate-600'
                                )}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>

                    {/* Docked Pinned Prompts Drop Bar (replaces floating Pin Zone) */}
                    <div
                        ref={pinBarRef}
                        className={clsx(
                            'flex items-center gap-1.5 px-3 py-1 rounded-lg border border-dashed transition-all min-h-[30px] max-w-full overflow-x-auto',
                            pinBarHighlighted
                                ? 'border-amber-500 bg-amber-100/90 dark:bg-amber-900/50 ring-2 ring-amber-400 scale-[1.02]'
                                : 'border-gray-300 dark:border-slate-700 bg-white/80 dark:bg-slate-800/70'
                        )}
                    >
                        <Pin className={clsx('w-3.5 h-3.5 flex-none', pinBarHighlighted ? 'text-amber-600' : 'text-amber-500')} />
                        <span className="text-[11px] font-medium text-gray-500 dark:text-slate-400 flex-none">
                            Pinned:
                        </span>
                        {pinnedPrompts.length === 0 ? (
                            <span className="text-[11px] text-gray-400 dark:text-slate-500 italic whitespace-nowrap">
                                Drag a prompt here or click Pin in inspector
                            </span>
                        ) : (
                            pinnedPrompts.map((p) => (
                                <span
                                    key={p.id}
                                    className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-[11px] text-amber-800 dark:text-amber-200 whitespace-nowrap"
                                >
                                    <button
                                        type="button"
                                        onClick={() => { setSelectedId(p.id); setFormMode(null); }}
                                        className="inline-flex items-center gap-1 hover:underline"
                                    >
                                        <span className={clsx('w-1.5 h-1.5 rounded-full', p.color || 'bg-gray-400')} />
                                        {p.name}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => void handleTogglePin(p)}
                                        className="p-0.5 rounded-full hover:bg-amber-200 dark:hover:bg-amber-800/60"
                                        title={`Unpin ${p.name}`}
                                        aria-label={`Unpin ${p.name}`}
                                    >
                                        <X className="w-2.5 h-2.5" />
                                    </button>
                                </span>
                            ))
                        )}
                    </div>
                </div>
            }
            inspector={inspectorContent}
            footerToast={
                toast ? (
                    <div
                        className={clsx(
                            'px-3 py-2 rounded-lg shadow-lg border text-xs font-medium backdrop-blur-sm',
                            toast.tone === 'error'
                                ? 'bg-red-50 dark:bg-red-950/90 border-red-200 dark:border-red-800 text-red-700 dark:text-red-200'
                                : 'bg-slate-900/90 dark:bg-slate-800/95 border-slate-700 text-white'
                        )}
                    >
                        {toast.text}
                    </div>
                ) : null
            }
        >
            <GraphCanvas
                canvasRef={canvasRef}
                offset={offset}
                scale={scale}
                onMouseDown={(e) => handleMouseDown(e, null)}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
            >
                {renderedNodes.map((node) => {
                    const prompt = promptsById.get(node.id);
                    if (!prompt) return null;
                    const isRepoIntel = isRepoIntelPrompt(prompt);
                    const isDefault = prompt.id === defaultPromptId && !isRepoIntel;
                    const isPinned = Boolean(prompt.pinned) && !isRepoIntel;
                    const isSelected = selectedId === node.id;
                    const isDragging = draggingNode === node.id;
                    const badge = modelBadge(prompt, selectedModel, selectedImageModel);
                    const taskSnippet = (prompt.promptTask || '').trim().replace(/\s+/g, ' ').slice(0, 96);
                    const zIndex = isDragging ? 90 : isSelected ? 60 : isPinned ? 40 : 20;

                    return (
                        <GraphNodeCard
                            key={node.id}
                            x={node.x}
                            y={node.y}
                            width={NODE_WIDTH}
                            zIndex={zIndex}
                            className={clsx(
                                isRepoIntel
                                    ? 'repo-intel-node'
                                    : prompt.isBuiltIn
                                        ? 'border-violet-200/90 dark:border-violet-800/70 bg-violet-50/40 dark:bg-violet-950/25'
                                        : 'border-teal-200/90 dark:border-teal-800/70 bg-teal-50/40 dark:bg-teal-950/25',
                                isSelected && 'selected',
                                isPinned && !isSelected && 'ring-1 ring-amber-400/70 dark:ring-amber-600/70',
                                isDragging && 'opacity-80 shadow-xl'
                            )}
                            onMouseDown={(e) => handleMouseDown(e, node.id)}
                            onContextMenu={(e) => {
                                e.preventDefault();
                                setSelectedId(node.id);
                                setContextMenu({ x: e.clientX, y: e.clientY, id: node.id });
                            }}
                            onMenuClick={(e) => {
                                e.stopPropagation();
                                setSelectedId(node.id);
                                setContextMenu({ x: e.clientX, y: e.clientY, id: node.id });
                            }}
                            header={
                                <>
                                    <span className={clsx('w-2.5 h-2.5 rounded-full flex-none', prompt.color || 'bg-gray-400')} />
                                    <div className="project-node-title text-gray-900 dark:text-slate-100" title={prompt.name}>
                                        {prompt.name}
                                    </div>
                                </>
                            }
                            badges={
                                <>
                                    {isPinned && (
                                        <span title="Pinned to dropdown">
                                            <Pin className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                                        </span>
                                    )}
                                    {isDefault && (
                                        <span title="Default prompt">
                                            <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400" />
                                        </span>
                                    )}
                                </>
                            }
                            body={
                                <p className="text-xs text-gray-500 dark:text-slate-400 line-clamp-2 min-h-[2rem] leading-snug mb-2">
                                    {taskSnippet || 'No task description'}
                                </p>
                            }
                            footer={
                                <div className="flex items-center justify-between gap-2 text-[11px] text-gray-400 dark:text-slate-500 pt-1.5 border-t border-black/5 dark:border-white/10">
                                    <span className="flex-none font-medium">
                                        {isRepoIntel ? 'Repo Intel' : prompt.isBuiltIn ? 'Built-in' : 'Custom'}
                                    </span>
                                    <span className="truncate" title={badge}>
                                        {prompt.isImageMode ? 'Image · ' : ''}{badge}
                                    </span>
                                </div>
                            }
                        />
                    );
                })}
            </GraphCanvas>

            {renderedNodes.length === 0 && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="text-center px-6 py-4 rounded-xl bg-white/90 dark:bg-slate-900/90 border border-gray-200 dark:border-slate-800 shadow-sm">
                        <p className="text-sm font-medium text-gray-700 dark:text-slate-200">
                            No prompts match this filter
                        </p>
                        <p className="text-xs text-gray-400 dark:text-slate-500 mt-1">
                            Try switching filters or click &quot;New Prompt&quot; to create one.
                        </p>
                    </div>
                </div>
            )}

            <GraphZoomControls
                scale={scale}
                onZoomIn={() => handleZoomBy(1.2)}
                onZoomOut={() => handleZoomBy(1 / 1.2)}
                onFitView={() => fitNodesToView(renderedNodes)}
                onResetZoom={() => {
                    setScale(1);
                    setOffset({ x: 0, y: 0 });
                }}
            />

            {contextMenu && (() => {
                const prompt = promptsById.get(contextMenu.id);
                if (!prompt) return null;
                const repoIntel = isRepoIntelPrompt(prompt);
                return (
                    <GraphContextMenu
                        x={contextMenu.x}
                        y={contextMenu.y}
                        onClose={() => setContextMenu(null)}
                        items={[
                            ...(!repoIntel ? [
                                {
                                    key: 'default',
                                    label: 'Set as Default',
                                    icon: <Star className="w-3.5 h-3.5" />,
                                    tone: 'warning' as const,
                                    onClick: () => {
                                        handleSetDefault(prompt);
                                        setContextMenu(null);
                                    },
                                },
                                {
                                    key: 'pin',
                                    label: prompt.pinned ? 'Unpin from Dropdown' : 'Pin to Dropdown',
                                    icon: prompt.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />,
                                    onClick: async () => {
                                        await handleTogglePin(prompt);
                                        setContextMenu(null);
                                    },
                                },
                            ] : []),
                            {
                                key: 'edit-inline',
                                label: 'Edit Here',
                                icon: <Edit3 className="w-3.5 h-3.5" />,
                                dividerBefore: !repoIntel,
                                onClick: () => openEditForm(prompt),
                            },
                            ...(onEditInEditor ? [{
                                key: 'edit-editor',
                                label: 'Open in Main Editor',
                                icon: <ExternalLink className="w-3.5 h-3.5" />,
                                onClick: () => {
                                    setContextMenu(null);
                                    handleEditInMainEditor(prompt);
                                },
                            }] : []),
                            prompt.isBuiltIn
                                ? {
                                    key: 'reset',
                                    label: repoIntel ? 'Reset Repo Intel Prompt' : 'Reset to Default',
                                    icon: <RotateCcw className="w-3.5 h-3.5" />,
                                    dividerBefore: true,
                                    onClick: () => {
                                        setContextMenu(null);
                                        setSelectedId(prompt.id);
                                        setFormMode(null);
                                        setConfirmAction('reset');
                                    },
                                }
                                : {
                                    key: 'delete',
                                    label: 'Delete Prompt',
                                    icon: <Trash2 className="w-3.5 h-3.5" />,
                                    tone: 'danger' as const,
                                    dividerBefore: true,
                                    onClick: () => {
                                        setContextMenu(null);
                                        setSelectedId(prompt.id);
                                        setFormMode(null);
                                        setConfirmAction('delete');
                                    },
                                },
                        ]}
                    />
                );
            })()}
        </GraphModalShell>
    );
}
