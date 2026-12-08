import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import {
    ArrowLeft,
    ArrowRightLeft,
    Brain,
    Check,
    ChevronDown,
    Edit2,
    ExternalLink,
    FileText,
    FolderGit2,
    GitMerge,
    Plus,
    Trash2,
    X,
} from 'lucide-react';
import { Button } from './Button';
import { GraphModalShell } from './graph/GraphModalShell';
import { GraphCanvas } from './graph/GraphCanvas';
import { GraphContextMenu } from './graph/GraphContextMenu';
import { GraphNodeCard } from './graph/GraphNodeCard';
import { GraphSearchControl } from './graph/GraphSearchControl';
import { GraphZoomControls } from './graph/GraphZoomControls';
import { clientToGraphSpace, computeFitTransform, zoomAroundClientPoint } from './graph/graphMath';
import { Project, RepositoryInfo } from '../types';
import * as projectStorage from '../services/projectStorage';
import { loadGraphData, saveGraphData } from '../services/graphService';

interface UniversalGraphModalProps {
    isOpen: boolean;
    onClose: () => void;
    projects: Project[];
    repositoryPath: string | null;
    currentProjectId?: string | null;
    onOpenProject: (projectId: string) => Promise<void>;
    onCreateProject: (name: string, content: string, open?: boolean) => Promise<Project>;
    onRenameProject: (projectId: string, newName: string) => Promise<Project | null>;
    onSwitchRepository: (repoPath: string) => Promise<void>;
    onMoveProject: (projectId: string, targetRepoPath: string) => Promise<boolean>;
    onDeleteProject: (projectId: string) => Promise<void>;
    onOpenRepoIntel: () => void;
}

interface ProjectNodeState {
    id: string;
    x: number;
    y: number;
}

interface StoredEdge {
    from: string;
    to: string;
}

const NODE_WIDTH = 248;
const NODE_HEIGHT = 112;
const NODE_GAP_X = 24;
const NODE_GAP_Y = 24;
const GRID_ORIGIN_X = 48;
const GRID_ORIGIN_Y = 48;
const DRAG_THRESHOLD_PX = 4;

function computeGridLayout(projectIds: string[], startIndex = 0, totalCount = projectIds.length + startIndex): ProjectNodeState[] {
    if (projectIds.length === 0) return [];
    const cols = Math.max(1, Math.min(6, Math.ceil(Math.sqrt(Math.max(1, totalCount)))));
    return projectIds.map((id, idx) => {
        const absolute = startIndex + idx;
        const col = absolute % cols;
        const row = Math.floor(absolute / cols);
        return {
            id,
            x: GRID_ORIGIN_X + col * (NODE_WIDTH + NODE_GAP_X),
            y: GRID_ORIGIN_Y + row * (NODE_HEIGHT + NODE_GAP_Y),
        };
    });
}

function countWords(text: string): number {
    const trimmed = text.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
}

export function UniversalGraphModal({
    isOpen,
    onClose,
    projects,
    repositoryPath,
    currentProjectId,
    onOpenProject,
    onCreateProject,
    onRenameProject,
    onSwitchRepository,
    onMoveProject,
    onDeleteProject,
    onOpenRepoIntel,
}: UniversalGraphModalProps) {
    const [nodes, setNodes] = useState<ProjectNodeState[]>([]);
    const [edges, setEdges] = useState<StoredEdge[]>([]);
    const [offset, setOffset] = useState({ x: 0, y: 0 });
    const [scale, setScale] = useState(1);
    const [searchTerm, setSearchTerm] = useState('');

    const [repositories, setRepositories] = useState<RepositoryInfo[]>([]);
    const [highlightRepoPath, setHighlightRepoPath] = useState<string | null>(null);

    const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
    const [mergeMode, setMergeMode] = useState(false);
    const [mergeSelectedIds, setMergeSelectedIds] = useState<string[]>([]);
    const [isMerging, setIsMerging] = useState(false);

    const [draggingId, setDraggingId] = useState<string | null>(null);
    const [draggingCanvas, setDraggingCanvas] = useState(false);
    const [dragStart, setDragStart] = useState({ x: 0, y: 0 });

    const [sortMenuOpen, setSortMenuOpen] = useState(false);
    const [contextMenu, setContextMenu] = useState<{ x: number; y: number; projectId: string } | null>(null);

    // Inline create form state (in inspector drawer)
    const [isCreating, setIsCreating] = useState(false);
    const [newProjectName, setNewProjectName] = useState('');
    const [newProjectContent, setNewProjectContent] = useState('');
    const [openAfterCreate, setOpenAfterCreate] = useState(true);
    const [createError, setCreateError] = useState<string | null>(null);
    const [isSubmittingCreate, setIsSubmittingCreate] = useState(false);

    // Inline rename / move / delete state (in inspector drawer)
    const [isRenaming, setIsRenaming] = useState(false);
    const [renameDraft, setRenameDraft] = useState('');
    const [renameError, setRenameError] = useState<string | null>(null);
    const [moveTargetRepoPath, setMoveTargetRepoPath] = useState('');
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

    const [toast, setToast] = useState<{ text: string; tone?: 'info' | 'error' } | null>(null);

    const canvasRef = useRef<HTMLDivElement>(null);
    const sortMenuRef = useRef<HTMLDivElement>(null);
    const repoPillRefs = useRef<Record<string, HTMLButtonElement | null>>({});
    const loadedRepoRef = useRef<string | null>(null);
    const layoutDirtyRef = useRef(false);
    const pendingDragRef = useRef<{
        projectId: string;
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
        const timer = setTimeout(() => setToast(null), 3200);
        return () => clearTimeout(timer);
    }, [toast]);

    const projectById = useMemo(() => {
        const map = new Map<string, Project>();
        projects.forEach((p) => map.set(p.id, p));
        return map;
    }, [projects]);

    const filteredProjectIds = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        if (!q) return new Set(projects.map((p) => p.id));
        return new Set(
            projects
                .filter((p) =>
                    p.name.toLowerCase().includes(q) ||
                    (p.content ?? '').toLowerCase().includes(q)
                )
                .map((p) => p.id)
        );
    }, [projects, searchTerm]);

    const refreshRepositories = useCallback(async () => {
        try {
            const list = await projectStorage.listRepositories();
            setRepositories(list);
        } catch {
            setRepositories([]);
        }
    }, []);

    useEffect(() => {
        if (!isOpen) return;
        void refreshRepositories();
    }, [isOpen, repositoryPath, projects.length, refreshRepositories]);

    const fitNodesToView = useCallback((targetNodes: ProjectNodeState[]) => {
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

    // Load per-repo graph layout from project-graph.json (synced via Google Drive!) when opening or switching repos
    useEffect(() => {
        if (!isOpen) {
            loadedRepoRef.current = null;
            layoutDirtyRef.current = false;
            return;
        }

        const repoKey = repositoryPath || '__default__';
        if (loadedRepoRef.current === repoKey) return;

        let cancelled = false;
        loadedRepoRef.current = repoKey;
        layoutDirtyRef.current = false;

        const hydrateRepoLayout = async () => {
            let storedNodes: ProjectNodeState[] = [];
            let storedEdges: StoredEdge[] = [];
            if (repositoryPath) {
                try {
                    const data = await loadGraphData(repositoryPath);
                    storedNodes = Array.isArray(data?.nodes) ? data.nodes : [];
                    storedEdges = Array.isArray(data?.edges) ? data.edges : [];
                } catch (err) {
                    console.warn('[ProjectsGraph] Failed to load project-graph.json:', err);
                }
            }
            if (cancelled) return;

            const savedById = new Map(storedNodes.map((n) => [n.id, n]));
            const sortedProjects = [...projects].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
            const existing: ProjectNodeState[] = [];
            const missingIds: string[] = [];

            for (const project of sortedProjects) {
                const saved = savedById.get(project.id);
                if (saved) {
                    existing.push({ id: project.id, x: saved.x, y: saved.y });
                } else {
                    missingIds.push(project.id);
                }
            }

            const placedMissing = computeGridLayout(missingIds, existing.length, sortedProjects.length);
            const merged = [...existing, ...placedMissing];
            setNodes(merged);
            setEdges(storedEdges);
            setSelectedProjectId(null);
            setIsCreating(false);
            setIsRenaming(false);
            setConfirmDeleteId(null);
            setMergeSelectedIds([]);
            setMergeMode(false);
            setContextMenu(null);

            requestAnimationFrame(() => {
                if (!cancelled) {
                    fitNodesToView(merged);
                }
            });
        };

        void hydrateRepoLayout();
        return () => {
            cancelled = true;
        };
    }, [isOpen, repositoryPath, projects, fitNodesToView]);

    // Incrementally sync project list additions/deletions WITHOUT resetting camera pan/zoom
    useEffect(() => {
        if (!isOpen) return;
        const repoKey = repositoryPath || '__default__';
        if (loadedRepoRef.current !== repoKey) return;

        setNodes((prev) => {
            const validIds = new Set(projects.map((p) => p.id));
            const kept = prev.filter((n) => validIds.has(n.id));
            const keptIds = new Set(kept.map((n) => n.id));
            const addedIds = projects.filter((p) => !keptIds.has(p.id)).map((p) => p.id);
            if (kept.length === prev.length && addedIds.length === 0) return prev;
            const placed = computeGridLayout(addedIds, kept.length, kept.length + addedIds.length);
            return [...kept, ...placed];
        });

        setMergeSelectedIds((prev) => prev.filter((id) => projectById.has(id)));
        setSelectedProjectId((prev) => (prev && projectById.has(prev) ? prev : null));
    }, [isOpen, projects, projectById, repositoryPath]);

    // Persist node positions to project-graph.json (which syncs via Google Drive) ONLY when user moves/sorts nodes
    useEffect(() => {
        if (!isOpen || !repositoryPath || !layoutDirtyRef.current) return;
        const timer = setTimeout(() => {
            layoutDirtyRef.current = false;
            void saveGraphData(repositoryPath, { nodes, edges }).catch((err) => {
                console.warn('[ProjectsGraph] Failed to save project-graph.json:', err);
            });
        }, 400);
        return () => clearTimeout(timer);
    }, [isOpen, repositoryPath, nodes, edges]);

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

    // Escape key hierarchy: menu -> inline form -> selection -> modal close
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
            if (isRenaming) {
                setIsRenaming(false);
                setRenameError(null);
                return;
            }
            if (isCreating) {
                setIsCreating(false);
                setCreateError(null);
                return;
            }
            if (mergeMode) {
                setMergeMode(false);
                setMergeSelectedIds([]);
                return;
            }
            if (selectedProjectId) {
                setSelectedProjectId(null);
                setConfirmDeleteId(null);
                return;
            }
            onClose();
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isOpen, contextMenu, sortMenuOpen, isRenaming, isCreating, mergeMode, selectedProjectId, onClose]);

    const otherRepositories = useMemo(
        () => repositories.filter((repo) => repo.path !== repositoryPath),
        [repositories, repositoryPath]
    );

    useEffect(() => {
        if (otherRepositories.length === 0) {
            setMoveTargetRepoPath('');
        } else if (!otherRepositories.some((r) => r.path === moveTargetRepoPath)) {
            setMoveTargetRepoPath(otherRepositories[0].path);
        }
    }, [otherRepositories, moveTargetRepoPath]);

    const getHoveredRepoPill = useCallback((clientX: number, clientY: number): RepositoryInfo | null => {
        for (const repo of repositories) {
            const el = repoPillRefs.current[repo.path];
            if (!el) continue;
            const r = el.getBoundingClientRect();
            if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
                return repo;
            }
        }
        return null;
    }, [repositories]);

    const toggleMergeSelection = useCallback((projectId: string) => {
        setMergeSelectedIds((prev) =>
            prev.includes(projectId) ? prev.filter((id) => id !== projectId) : [...prev, projectId]
        );
    }, []);

    const handleMouseDown = useCallback((e: React.MouseEvent, projectId: string | null) => {
        if (e.button !== 0) return;
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;
        setContextMenu(null);

        if (projectId) {
            e.stopPropagation();
            if (e.detail >= 2 && !mergeMode) {
                pendingDragRef.current = null;
                setDraggingId(null);
                void onOpenProject(projectId);
                return;
            }

            if (mergeMode || e.ctrlKey || e.metaKey) {
                toggleMergeSelection(projectId);
                setSelectedProjectId(projectId);
                setIsCreating(false);
                setIsRenaming(false);
                setConfirmDeleteId(null);
                return;
            }

            const node = nodes.find((n) => n.id === projectId);
            if (!node) return;
            const world = clientToGraphSpace(e.clientX, e.clientY, rect, offset, scale);
            setSelectedProjectId(projectId);
            setIsCreating(false);
            setIsRenaming(false);
            setConfirmDeleteId(null);

            pendingDragRef.current = {
                projectId,
                startClientX: e.clientX,
                startClientY: e.clientY,
                offsetX: world.x - node.x,
                offsetY: world.y - node.y,
                hasMoved: false,
            };
            return;
        }

        setSelectedProjectId(null);
        setIsRenaming(false);
        setConfirmDeleteId(null);
        setDraggingId(null);
        pendingDragRef.current = null;
        setDraggingCanvas(true);
        setDragStart({ x: e.clientX - offset.x, y: e.clientY - offset.y });
    }, [mergeMode, nodes, offset, scale, onOpenProject, toggleMergeSelection]);

    const handleMouseMove = useCallback((e: React.MouseEvent) => {
        const pending = pendingDragRef.current;
        if (pending) {
            const dist = Math.hypot(e.clientX - pending.startClientX, e.clientY - pending.startClientY);
            if (!pending.hasMoved && dist >= DRAG_THRESHOLD_PX) {
                pending.hasMoved = true;
                setDraggingId(pending.projectId);
            }
            if (pending.hasMoved) {
                const rect = canvasRef.current?.getBoundingClientRect();
                if (!rect) return;
                const world = clientToGraphSpace(e.clientX, e.clientY, rect, offset, scale);
                layoutDirtyRef.current = true;
                setNodes((prev) =>
                    prev.map((n) =>
                        n.id === pending.projectId
                            ? { ...n, x: world.x - pending.offsetX, y: world.y - pending.offsetY }
                            : n
                    )
                );
                const dropRepo = getHoveredRepoPill(e.clientX, e.clientY);
                setHighlightRepoPath(dropRepo && dropRepo.path !== repositoryPath ? dropRepo.path : null);
            }
            return;
        }

        if (draggingCanvas) {
            setOffset({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
        }
    }, [draggingCanvas, dragStart, offset, scale, getHoveredRepoPill, repositoryPath]);

    const handleMouseUp = useCallback(async (e: React.MouseEvent) => {
        const pending = pendingDragRef.current;
        pendingDragRef.current = null;

        if (pending?.hasMoved) {
            const dropRepo = getHoveredRepoPill(e.clientX, e.clientY);
            if (dropRepo && dropRepo.path !== repositoryPath) {
                const projectName = projectById.get(pending.projectId)?.name || 'Project';
                try {
                    const moved = await onMoveProject(pending.projectId, dropRepo.path);
                    if (moved) {
                        showToast(`Moved "${projectName}" to ${dropRepo.name}`);
                        void refreshRepositories();
                    }
                } catch (err) {
                    showToast(err instanceof Error ? err.message : 'Failed to move project', 'error');
                }
            }
        }

        setDraggingId(null);
        setDraggingCanvas(false);
        setHighlightRepoPath(null);
    }, [getHoveredRepoPill, repositoryPath, projectById, onMoveProject, showToast, refreshRepositories]);

    const relayoutNodes = useCallback((sortBy: 'name' | 'date') => {
        const sorted = [...projects].sort((a, b) =>
            sortBy === 'date' ? (b.updatedAt || 0) - (a.updatedAt || 0) : a.name.localeCompare(b.name)
        );
        const nextNodes = computeGridLayout(sorted.map((p) => p.id), 0, sorted.length);
        layoutDirtyRef.current = true;
        setNodes(nextNodes);
        setSortMenuOpen(false);
        requestAnimationFrame(() => fitNodesToView(nextNodes));
    }, [projects, fitNodesToView]);

    const handleCreateSubmit = useCallback(async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = newProjectName.trim();
        if (!trimmed) {
            setCreateError('Please enter a project name.');
            return;
        }
        setIsSubmittingCreate(true);
        setCreateError(null);
        try {
            const created = await onCreateProject(trimmed, newProjectContent, openAfterCreate);
            setIsCreating(false);
            setNewProjectName('');
            setNewProjectContent('');
            void refreshRepositories();
            if (openAfterCreate) {
                await onOpenProject(created.id);
            } else {
                setSelectedProjectId(created.id);
                showToast(`Created project "${created.name}"`);
            }
        } catch (err) {
            setCreateError(err instanceof Error ? err.message : 'Failed to create project');
        } finally {
            setIsSubmittingCreate(false);
        }
    }, [newProjectName, newProjectContent, openAfterCreate, onCreateProject, onOpenProject, refreshRepositories, showToast]);

    const handleRenameSubmit = useCallback(async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedProjectId) return;
        const trimmed = renameDraft.trim();
        if (!trimmed) {
            setRenameError('Project name cannot be empty.');
            return;
        }
        setRenameError(null);
        try {
            const updated = await onRenameProject(selectedProjectId, trimmed);
            if (updated) {
                setSelectedProjectId(updated.id);
                setIsRenaming(false);
                showToast(`Renamed to "${updated.name}"`);
            }
        } catch (err) {
            setRenameError(err instanceof Error ? err.message : 'Failed to rename project');
        }
    }, [selectedProjectId, renameDraft, onRenameProject, showToast]);

    const handleInspectorMove = useCallback(async () => {
        if (!selectedProjectId || !moveTargetRepoPath) return;
        const project = projectById.get(selectedProjectId);
        const targetRepo = repositories.find((r) => r.path === moveTargetRepoPath);
        if (!project || !targetRepo) return;
        const moved = await onMoveProject(selectedProjectId, moveTargetRepoPath);
        if (moved) {
            setSelectedProjectId(null);
            showToast(`Moved "${project.name}" to ${targetRepo.name}`);
            void refreshRepositories();
        }
    }, [selectedProjectId, moveTargetRepoPath, projectById, repositories, onMoveProject, showToast, refreshRepositories]);

    const handleConfirmDelete = useCallback(async (projectId: string) => {
        const name = projectById.get(projectId)?.name || 'Project';
        await onDeleteProject(projectId);
        setConfirmDeleteId(null);
        if (selectedProjectId === projectId) {
            setSelectedProjectId(null);
        }
        showToast(`Deleted "${name}"`);
        void refreshRepositories();
    }, [projectById, onDeleteProject, selectedProjectId, showToast, refreshRepositories]);

    const handleMergeSelected = useCallback(async () => {
        const selectedProjects = mergeSelectedIds
            .map((id) => projectById.get(id))
            .filter((p): p is Project => Boolean(p));

        if (selectedProjects.length < 2) {
            showToast('Select at least 2 projects to merge.', 'error');
            return;
        }

        const mergedContent = selectedProjects
            .map((project) => `--- Content from ${project.name} ---\n\n${project.content || ''}`)
            .join('\n\n')
            .trim();
        const mergedName = `Merged ${selectedProjects.map((p) => p.name).join(' + ')}`.slice(0, 80);

        setIsMerging(true);
        try {
            const mergedProject = await onCreateProject(mergedName, mergedContent, false);
            setMergeSelectedIds([]);
            setMergeMode(false);
            await onOpenProject(mergedProject.id);
        } catch (err) {
            showToast(err instanceof Error ? err.message : 'Failed to create merged project.', 'error');
        } finally {
            setIsMerging(false);
        }
    }, [mergeSelectedIds, projectById, onCreateProject, onOpenProject, showToast]);

    const renderedNodes = useMemo(() => {
        return nodes
            .filter((n) => filteredProjectIds.has(n.id))
            .sort((a, b) => {
                if (draggingId === a.id) return 1;
                if (draggingId === b.id) return -1;
                if (selectedProjectId === a.id) return 1;
                if (selectedProjectId === b.id) return -1;
                return 0;
            });
    }, [nodes, filteredProjectIds, draggingId, selectedProjectId]);

    const selectedProject = selectedProjectId ? projectById.get(selectedProjectId) ?? null : null;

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

    const inspectorContent = isCreating ? (
        <div className="flex flex-col h-full">
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-gray-900 dark:text-slate-100">New Project</h3>
                <button
                    type="button"
                    onClick={() => { setIsCreating(false); setCreateError(null); }}
                    className="p-1 rounded-md text-gray-400 hover:text-gray-600 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800"
                    aria-label="Close create project panel"
                >
                    <X className="w-4 h-4" />
                </button>
            </div>
            <form onSubmit={handleCreateSubmit} className="flex-1 overflow-y-auto p-4 space-y-4">
                <div className="space-y-1.5">
                    <label className="text-xs font-medium text-gray-600 dark:text-slate-400">Project Name</label>
                    <input
                        autoFocus
                        value={newProjectName}
                        onChange={(e) => { setNewProjectName(e.target.value); setCreateError(null); }}
                        placeholder="e.g., Chapter 3 Draft"
                        className="w-full px-3 py-2 text-sm rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800 text-gray-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                </div>
                <div className="space-y-1.5">
                    <label className="text-xs font-medium text-gray-600 dark:text-slate-400">Initial Content (optional)</label>
                    <textarea
                        value={newProjectContent}
                        onChange={(e) => setNewProjectContent(e.target.value)}
                        placeholder="Start typing or leave blank..."
                        rows={6}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800 text-gray-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-y"
                    />
                </div>
                <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-slate-300 select-none">
                    <input
                        type="checkbox"
                        checked={openAfterCreate}
                        onChange={(e) => setOpenAfterCreate(e.target.checked)}
                        className="rounded border-gray-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
                    />
                    Open in editor immediately
                </label>
                {createError && (
                    <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg px-3 py-2">
                        {createError}
                    </p>
                )}
                <div className="flex items-center justify-end gap-2 pt-2">
                    <Button type="button" variant="ghost" size="sm" onClick={() => setIsCreating(false)}>
                        Cancel
                    </Button>
                    <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        isLoading={isSubmittingCreate}
                        disabled={!newProjectName.trim()}
                        icon={<Check className="w-3.5 h-3.5" />}
                    >
                        Create Project
                    </Button>
                </div>
            </form>
        </div>
    ) : selectedProject ? (
        <div className="flex flex-col h-full">
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-gray-200 dark:border-slate-800">
                <div className="flex items-center gap-2 min-w-0">
                    <FileText className="w-4 h-4 text-emerald-500 flex-none" />
                    <h3 className="text-sm font-semibold text-gray-900 dark:text-slate-100 truncate" title={selectedProject.name}>
                        {selectedProject.name}
                    </h3>
                </div>
                <button
                    type="button"
                    onClick={() => { setSelectedProjectId(null); setIsRenaming(false); setConfirmDeleteId(null); }}
                    className="p-1 rounded-md text-gray-400 hover:text-gray-600 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800"
                    aria-label="Close inspector"
                >
                    <X className="w-4 h-4" />
                </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
                <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-slate-400">
                    <span className="px-2 py-0.5 rounded-full bg-gray-100 dark:bg-slate-800">
                        Updated {new Date(selectedProject.updatedAt || Date.now()).toLocaleDateString()}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-gray-100 dark:bg-slate-800">
                        {countWords(selectedProject.content || '')} words
                    </span>
                    {selectedProject.id === currentProjectId && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 font-medium">
                            Active in Editor
                        </span>
                    )}
                </div>

                {/* Primary Actions */}
                <div className="flex flex-wrap gap-2">
                    <Button
                        variant="primary"
                        size="sm"
                        className="flex-1"
                        onClick={() => void onOpenProject(selectedProject.id)}
                        icon={<ExternalLink className="w-3.5 h-3.5" />}
                    >
                        Open in Editor
                    </Button>
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                            setIsRenaming(true);
                            setRenameDraft(selectedProject.name);
                            setRenameError(null);
                        }}
                        icon={<Edit2 className="w-3.5 h-3.5" />}
                    >
                        Rename
                    </Button>
                </div>

                {isRenaming && (
                    <form onSubmit={handleRenameSubmit} className="space-y-2 p-3 rounded-lg bg-gray-50 dark:bg-slate-800/70 border border-gray-200 dark:border-slate-700">
                        <label className="text-xs font-medium text-gray-600 dark:text-slate-300">New Name</label>
                        <input
                            autoFocus
                            value={renameDraft}
                            onChange={(e) => { setRenameDraft(e.target.value); setRenameError(null); }}
                            className="w-full px-2.5 py-1.5 text-sm rounded-md border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-gray-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                        {renameError && <p className="text-xs text-red-500">{renameError}</p>}
                        <div className="flex justify-end gap-2">
                            <Button type="button" variant="ghost" size="sm" onClick={() => setIsRenaming(false)}>
                                Cancel
                            </Button>
                            <Button type="submit" variant="primary" size="sm" disabled={!renameDraft.trim()}>
                                Save
                            </Button>
                        </div>
                    </form>
                )}

                {/* Move to another repository */}
                {otherRepositories.length > 0 && (
                    <div className="space-y-1.5 p-3 rounded-lg bg-gray-50 dark:bg-slate-800/60 border border-gray-200 dark:border-slate-700/70">
                        <label className="text-xs font-medium text-gray-600 dark:text-slate-300 flex items-center gap-1.5">
                            <ArrowRightLeft className="w-3.5 h-3.5 text-indigo-500" />
                            Move to Repository
                        </label>
                        <div className="flex gap-2">
                            <select
                                value={moveTargetRepoPath}
                                onChange={(e) => setMoveTargetRepoPath(e.target.value)}
                                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-md border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-800 dark:text-slate-200"
                            >
                                {otherRepositories.map((repo) => (
                                    <option key={repo.path} value={repo.path}>
                                        {repo.name}
                                    </option>
                                ))}
                            </select>
                            <Button variant="outline" size="sm" onClick={handleInspectorMove} disabled={!moveTargetRepoPath}>
                                Move
                            </Button>
                        </div>
                    </div>
                )}

                {/* Merge & Delete actions */}
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-gray-100 dark:border-slate-800">
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                            setMergeMode(true);
                            toggleMergeSelection(selectedProject.id);
                        }}
                        icon={<GitMerge className="w-3.5 h-3.5" />}
                    >
                        {mergeSelectedIds.includes(selectedProject.id) ? 'Remove from Merge' : 'Select for Merge'}
                    </Button>

                    {confirmDeleteId === selectedProject.id ? (
                        <div className="flex items-center gap-1.5">
                            <Button variant="ghost" size="sm" onClick={() => setConfirmDeleteId(null)}>
                                Cancel
                            </Button>
                            <Button
                                variant="danger"
                                size="sm"
                                onClick={() => void handleConfirmDelete(selectedProject.id)}
                            >
                                Confirm Delete
                            </Button>
                        </div>
                    ) : (
                        <Button
                            variant="ghost"
                            size="sm"
                            className="text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20"
                            onClick={() => setConfirmDeleteId(selectedProject.id)}
                            icon={<Trash2 className="w-3.5 h-3.5" />}
                        >
                            Delete
                        </Button>
                    )}
                </div>

                {/* Content Preview */}
                <div className="space-y-1.5">
                    <div className="text-xs font-semibold uppercase tracking-wider text-gray-400 dark:text-slate-500">
                        Content Preview
                    </div>
                    <div className="rounded-lg border border-gray-200 dark:border-slate-700/80 bg-gray-50 dark:bg-slate-950/60 p-3 text-xs leading-relaxed text-gray-700 dark:text-slate-300 whitespace-pre-wrap break-words max-h-[360px] overflow-y-auto">
                        {selectedProject.content?.trim() ? selectedProject.content : '(Empty project)'}
                    </div>
                </div>
            </div>
        </div>
    ) : null;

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
                                Projects Graph
                            </h2>
                            <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-400 font-medium">
                                {searchTerm.trim()
                                    ? `${renderedNodes.length} of ${projects.length}`
                                    : `${projects.length}`}
                            </span>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <GraphSearchControl
                            value={searchTerm}
                            onChange={setSearchTerm}
                            placeholder="Search projects..."
                            inputClassName="w-44 sm:w-52 text-xs"
                        />
                        <Button
                            variant="primary"
                            size="sm"
                            onClick={() => {
                                setIsCreating(true);
                                setSelectedProjectId(null);
                                setCreateError(null);
                            }}
                            icon={<Plus className="w-3.5 h-3.5" />}
                            disabled={!repositoryPath}
                        >
                            New Project
                        </Button>
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={onOpenRepoIntel}
                            icon={<Brain className="w-3.5 h-3.5" />}
                        >
                            Repo Intel
                        </Button>
                        <Button
                            variant={mergeMode ? 'primary' : 'outline'}
                            size="sm"
                            onClick={() => {
                                if (mergeMode && mergeSelectedIds.length === 0) {
                                    setMergeMode(false);
                                } else if (!mergeMode) {
                                    setMergeMode(true);
                                } else {
                                    setMergeMode(false);
                                    setMergeSelectedIds([]);
                                }
                            }}
                            icon={<GitMerge className="w-3.5 h-3.5" />}
                            title="Select 2 or more projects to combine into a new project"
                        >
                            {mergeMode || mergeSelectedIds.length > 0
                                ? `Merge Mode (${mergeSelectedIds.length})`
                                : 'Merge'}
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
                                <div className="absolute right-0 top-10 z-[120] w-48 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg p-1">
                                    <button
                                        type="button"
                                        className="w-full text-left px-3 py-2 text-xs rounded-md text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800"
                                        onClick={() => relayoutNodes('date')}
                                    >
                                        Arrange by Recently Updated
                                    </button>
                                    <button
                                        type="button"
                                        className="w-full text-left px-3 py-2 text-xs rounded-md text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800"
                                        onClick={() => relayoutNodes('name')}
                                    >
                                        Arrange by Name (A–Z)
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
                <div className="flex flex-col">
                    {/* Scrollable All-Repositories Bar (click to switch, drag project card onto pill to move) */}
                    <div className="flex items-center gap-2 px-4 py-2 overflow-x-auto">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-slate-500 flex-none">
                            Repositories
                        </span>
                        <div className="flex items-center gap-1.5 flex-1 min-w-0">
                            {repositories.map((repo) => {
                                const isActive = repo.path === repositoryPath;
                                const isDropTarget = highlightRepoPath === repo.path;
                                return (
                                    <button
                                        key={repo.path}
                                        ref={(el) => { repoPillRefs.current[repo.path] = el; }}
                                        type="button"
                                        onClick={() => {
                                            if (!isActive) {
                                                void onSwitchRepository(repo.path);
                                            }
                                        }}
                                        className={clsx(
                                            'flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border whitespace-nowrap transition-all flex-none',
                                            isDropTarget
                                                ? 'border-indigo-500 bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-200 ring-2 ring-indigo-400 scale-105'
                                                : isActive
                                                    ? 'border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-200'
                                                    : 'border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-600 dark:text-slate-300 hover:border-gray-300 dark:hover:border-slate-600'
                                        )}
                                        title={isActive ? `Current repository (${repo.path})` : `Click to switch, or drag a project here to move it into ${repo.name}`}
                                    >
                                        <FolderGit2 className="w-3.5 h-3.5 opacity-75" />
                                        <span>{repo.name}</span>
                                        <span className="text-[10px] opacity-65">({repo.projectCount})</span>
                                    </button>
                                );
                            })}
                        </div>
                        <span className="hidden lg:inline text-[11px] text-gray-400 dark:text-slate-500 flex-none">
                            Drag a project onto a repository to move it
                        </span>
                    </div>

                    {/* Merge Selection Action Bar */}
                    {(mergeMode || mergeSelectedIds.length > 0) && (
                        <div className="flex items-center justify-between gap-3 px-4 py-2 bg-violet-50 dark:bg-violet-950/40 border-t border-violet-200 dark:border-violet-800/60 text-xs">
                            <span className="text-violet-800 dark:text-violet-200 font-medium">
                                Click projects to select for merging ({mergeSelectedIds.length} selected).
                            </span>
                            <div className="flex items-center gap-2">
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => {
                                        setMergeMode(false);
                                        setMergeSelectedIds([]);
                                    }}
                                >
                                    Cancel
                                </Button>
                                <Button
                                    variant="primary"
                                    size="sm"
                                    isLoading={isMerging}
                                    disabled={mergeSelectedIds.length < 2}
                                    onClick={handleMergeSelected}
                                    icon={<GitMerge className="w-3.5 h-3.5" />}
                                >
                                    Merge {mergeSelectedIds.length} Projects
                                </Button>
                            </div>
                        </div>
                    )}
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
                    const project = projectById.get(node.id);
                    if (!project) return null;
                    const isCurrent = project.id === currentProjectId;
                    const isSelected = selectedProjectId === project.id;
                    const isMergeSelected = mergeSelectedIds.includes(project.id);
                    const isDragging = draggingId === project.id;
                    const excerpt = (project.content || '').trim().replace(/\s+/g, ' ').slice(0, 90);
                    const zIndex = isDragging ? 90 : isSelected ? 60 : isMergeSelected ? 50 : 20;

                    return (
                        <GraphNodeCard
                            key={node.id}
                            x={node.x}
                            y={node.y}
                            width={NODE_WIDTH}
                            zIndex={zIndex}
                            className={clsx(
                                'bg-white dark:bg-slate-800/95 border-emerald-200/90 dark:border-emerald-800/70',
                                isSelected && 'selected',
                                isMergeSelected && 'ring-2 ring-violet-500 border-violet-500 dark:border-violet-400',
                                isCurrent && !isSelected && !isMergeSelected && 'border-emerald-400 dark:border-emerald-500',
                                isDragging && 'opacity-80 shadow-xl'
                            )}
                            onMouseDown={(e) => handleMouseDown(e, project.id)}
                            onContextMenu={(e) => {
                                e.preventDefault();
                                setSelectedProjectId(project.id);
                                setContextMenu({ x: e.clientX, y: e.clientY, projectId: project.id });
                            }}
                            onMenuClick={(e) => {
                                e.stopPropagation();
                                setSelectedProjectId(project.id);
                                setContextMenu({ x: e.clientX, y: e.clientY, projectId: project.id });
                            }}
                            header={
                                <>
                                    <FileText className="w-4 h-4 text-emerald-500 flex-none" />
                                    <div className="project-node-title text-gray-900 dark:text-slate-100" title={project.name}>
                                        {project.name}
                                    </div>
                                </>
                            }
                            badges={
                                <>
                                    {isMergeSelected && (
                                        <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-violet-600 text-white">
                                            <Check className="w-2.5 h-2.5" />
                                        </span>
                                    )}
                                    {isCurrent && (
                                        <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300">
                                            Active
                                        </span>
                                    )}
                                </>
                            }
                            body={
                                <p className="text-xs text-gray-500 dark:text-slate-400 line-clamp-2 min-h-[2rem] leading-snug mb-2">
                                    {excerpt || 'Empty project'}
                                </p>
                            }
                            footer={
                                <div className="flex items-center justify-between text-[11px] text-gray-400 dark:text-slate-500 pt-1.5 border-t border-gray-100 dark:border-slate-700/60">
                                    <span>{new Date(project.updatedAt || Date.now()).toLocaleDateString()}</span>
                                    <span>{countWords(project.content || '')} words</span>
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
                            {searchTerm.trim() ? 'No matching projects' : 'No projects in this repository yet'}
                        </p>
                        <p className="text-xs text-gray-400 dark:text-slate-500 mt-1">
                            {searchTerm.trim() ? 'Try clearing your search filter.' : 'Click "New Project" to create one.'}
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
                const project = projectById.get(contextMenu.projectId);
                if (!project) return null;
                const isInMerge = mergeSelectedIds.includes(project.id);
                return (
                    <GraphContextMenu
                        x={contextMenu.x}
                        y={contextMenu.y}
                        onClose={() => setContextMenu(null)}
                        items={[
                            {
                                key: 'open',
                                label: 'Open in Editor',
                                icon: <ExternalLink className="w-3.5 h-3.5" />,
                                onClick: () => {
                                    setContextMenu(null);
                                    void onOpenProject(project.id);
                                },
                            },
                            {
                                key: 'rename',
                                label: 'Rename',
                                icon: <Edit2 className="w-3.5 h-3.5" />,
                                onClick: () => {
                                    setContextMenu(null);
                                    setSelectedProjectId(project.id);
                                    setIsCreating(false);
                                    setIsRenaming(true);
                                    setRenameDraft(project.name);
                                    setRenameError(null);
                                },
                            },
                            {
                                key: 'merge',
                                label: isInMerge ? 'Remove from Merge' : 'Select for Merge',
                                icon: <GitMerge className="w-3.5 h-3.5" />,
                                onClick: () => {
                                    setContextMenu(null);
                                    setMergeMode(true);
                                    toggleMergeSelection(project.id);
                                },
                            },
                            {
                                key: 'delete',
                                label: 'Delete Project',
                                icon: <Trash2 className="w-3.5 h-3.5" />,
                                tone: 'danger',
                                dividerBefore: true,
                                onClick: () => {
                                    setContextMenu(null);
                                    setSelectedProjectId(project.id);
                                    setConfirmDeleteId(project.id);
                                },
                            },
                        ]}
                    />
                );
            })()}
        </GraphModalShell>
    );
}
