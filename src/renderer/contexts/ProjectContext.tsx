import React, { createContext, useContext, useState, ReactNode, useCallback, useMemo, useEffect, useRef } from 'react';
import { useProjects } from '../hooks/useProjects';
import { useCommitHistory } from '../hooks/useCommitHistory';
import { useEditor } from './EditorContext';
import { useUI } from './UIContext';
import { Project, TextCommit, ViewMode } from '../types';
import {
    getDraftSnapshot,
    getDraftSnapshotKey,
    removeDraftSnapshot,
    upsertDraftSnapshot,
    type DraftSnapshot,
} from '../services/draftRecovery';

interface ProjectContextType {
    // useProjects
    projects: Project[];
    currentProject: Project | null;
    loadProject: (id: string) => Promise<Project | null>;
    saveCurrentProject: (content: string) => Promise<void>;
    createNewProject: (name: string, content: string, open?: boolean) => Promise<Project>;
    handleLoadProject: (id: string) => Promise<Project | null | undefined>;
    handleCreateProject: (name: string) => Promise<Project>;
    deleteProject: (id: string) => Promise<void>;
    renameProject: (id: string, newName: string) => Promise<Project | null>;
    moveProjectToRepository: (id: string, targetRepoPath: string) => Promise<Project | null>;
    openRepository: () => Promise<void>;
    loadRepositoryByPath: (repoPath: string) => Promise<{ path: string; projects: Project[] } | null>;
    createRepository: () => Promise<void>;
    repositoryPath: string | null;
    getRepoHandle: () => FileSystemDirectoryHandle | null;
    refreshProjects: () => Promise<void>;

    // useCommitHistory
    commits: TextCommit[];
    setCommits: React.Dispatch<React.SetStateAction<TextCommit[]>>;
    handleCommit: (summary?: string) => Promise<string | undefined>;
    handleAccept: () => void;
    handleCommitClick: (e?: React.MouseEvent) => Promise<void>;
    handleDeleteCommit: (id: string) => Promise<void>;
    handleClearAllCommits: () => Promise<void>;
    handleClearAll: () => void;
    handleExportCommits: () => void;
    handleImportCommits: (content: string) => void;
    handleFileOpen: (content: string) => void;
    handleNewProject: () => void;

    // Additional state
    hasUnsavedChanges: boolean;
    setHasUnsavedChanges: (has: boolean) => void;
    hasUnpersistedChanges: boolean;
    recoveredDraftUpdatedAt: number | null;
    restoreRecoveredDraft: () => void;
    discardRecoveredDraft: () => void;

    // Derived handlers
    handleRestoreCommit: (commit: TextCommit) => void;
    handleCompareCommit: (commit: TextCommit) => void;
}

const ProjectContext = createContext<ProjectContextType | undefined>(undefined);

export function ProjectProvider({ children }: { children: ReactNode }) {
    const { setOriginalText, setPreviewText, setModifiedText, resetDiffState, setMode, originalText, previewText, performDiff } = useEditor();
    const { setShowProjectsPanel, setErrorMessage, isShiftHeld, setShowRepoPicker } = useUI();
    const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
    const [recoveredDraftSnapshot, setRecoveredDraftSnapshot] = useState<DraftSnapshot | null>(null);
    const lastLoadedProjectIdRef = useRef<string | null>(null);

    const {
        projects,
        currentProject,
        loadProject,
        saveCurrentProject,
        createNewProject,
        deleteProject,
        renameProject,
        moveProjectToRepository,
        openRepository,
        loadRepositoryByPath,
        createRepository,
        repositoryPath,
        getRepoHandle,
        refreshProjects
    } = useProjects();

    const getCommitText = useCallback(() => {
        // Always commit the preview text (what user sees in the editor)
        // In DIFF mode, previewText still contains the editor content
        return previewText;
    }, [previewText]);

    const onAfterCommit = useCallback(async (committedText: string) => {
        setOriginalText(committedText);
        setPreviewText(committedText);
        setModifiedText('');
        resetDiffState();

        if (currentProject) {
            await saveCurrentProject(committedText);
        }
    }, [resetDiffState, currentProject, saveCurrentProject, setOriginalText, setPreviewText, setModifiedText]);

    const currentDraftSnapshotKey = useMemo(() => getDraftSnapshotKey(currentProject), [currentProject]);
    const hasUnpersistedChanges = useMemo(() => {
        if (!currentProject) return false;
        return previewText !== currentProject.content;
    }, [currentProject, previewText]);

    const browserLoadCommits = useMemo(() => {
        if (!currentProject?.name) return undefined;
        return async () => {
            const handle = getRepoHandle();
            if (handle && currentProject.name) {
                const { loadProjectCommits } = await import('../services/browserFileSystem');
                return loadProjectCommits(handle, currentProject.name);
            }
            return [];
        };
    }, [currentProject?.name, getRepoHandle]);

    const browserSaveCommits = useMemo(() => {
        if (!currentProject?.name) return undefined;
        return async (commits: TextCommit[]) => {
            const handle = getRepoHandle();
            if (handle && currentProject.name) {
                const { saveProjectCommits } = await import('../services/browserFileSystem');
                return saveProjectCommits(handle, currentProject.name, commits);
            }
            return false;
        };
    }, [currentProject?.name, getRepoHandle]);

    useEffect(() => {
        if (!currentProject) return;
        if (lastLoadedProjectIdRef.current === currentProject.id) return;

        if (!previewText && !originalText) {
            const contentToLoad = currentProject.content || '';
            setOriginalText(contentToLoad);
            setPreviewText(contentToLoad);
            setModifiedText('');
            resetDiffState();
            lastLoadedProjectIdRef.current = currentProject.id;
        }
    }, [currentProject, originalText, previewText, resetDiffState, setModifiedText, setOriginalText, setPreviewText]);

    useEffect(() => {
        if (!currentProject || !currentDraftSnapshotKey) {
            setRecoveredDraftSnapshot(null);
            return;
        }
        const snapshot = getDraftSnapshot(currentDraftSnapshotKey);
        if (snapshot && snapshot.content !== currentProject.content) {
            setRecoveredDraftSnapshot(snapshot);
            return;
        }
        setRecoveredDraftSnapshot(null);
    }, [currentProject, currentDraftSnapshotKey]);

    useEffect(() => {
        if (!currentProject || !currentDraftSnapshotKey) return;
        if (!hasUnpersistedChanges) {
            removeDraftSnapshot(currentDraftSnapshotKey);
            return;
        }
        upsertDraftSnapshot({
            key: currentDraftSnapshotKey,
            content: previewText,
            updatedAt: Date.now(),
            projectId: currentProject.id,
            projectPath: currentProject.path,
            repositoryPath: currentProject.repositoryPath,
            projectName: currentProject.name,
        });
    }, [currentProject, currentDraftSnapshotKey, hasUnpersistedChanges, previewText]);

    const {
        commits,
        setCommits,
        handleCommit,
        handleDeleteCommit,
        handleClearAllCommits,
        saveCommits,
    } = useCommitHistory({
        getCommitText,
        onAfterCommit,
        currentProjectPath: currentProject?.path,
        currentProjectName: currentProject?.name,
        browserLoadCommits,
        browserSaveCommits,
    });

    const handleRestoreCommit = useCallback((commit: TextCommit) => {
        setOriginalText(commit.content);
        setPreviewText(commit.content);
        setModifiedText('');
        resetDiffState();
    }, [setOriginalText, setPreviewText, setModifiedText, resetDiffState]);

    const handleAccept = useCallback(() => {
        setOriginalText(previewText);
        setModifiedText('');
        resetDiffState();
    }, [previewText, setOriginalText, setModifiedText, resetDiffState]);

    const handleCommitClick = useCallback(async (e?: React.MouseEvent) => {
        // Check shiftKey directly from event for reliable first-click detection
        const shiftPressed = e?.shiftKey ?? isShiftHeld;
        if (shiftPressed) {
            await handleCommit();
            setHasUnsavedChanges(false);
        } else {
            handleAccept();
        }
    }, [isShiftHeld, handleCommit, handleAccept, setHasUnsavedChanges]);

    // Track unsaved changes: set hasUnsavedChanges when previewText differs from last commit
    useEffect(() => {
        const lastCommit = commits[commits.length - 1];
        const baseContent = lastCommit?.content || originalText;
        const hasChanges = previewText.trim() !== '' && previewText !== baseContent;
        setHasUnsavedChanges(hasChanges);
    }, [previewText, commits, originalText, setHasUnsavedChanges]);

    const handleLoadProject = useCallback(async (id: string) => {
        // Auto-save current project before switching
        if (currentProject) {
            // Persist current state
            try {
                await saveCurrentProject(previewText);
            } catch (e) {
                console.error('Failed to auto-save before switch:', e);
                setErrorMessage("Auto-save failed — changes may be lost. Aborting switch.");
                return; // Abort switch to prevent data loss
            }
        }

        const project = await loadProject(id);
        if (project) {
            let contentToLoad = project.content || '';

            // If draft content is empty, try to load the latest commit
            if (!contentToLoad.trim()) {
                let projectCommits: TextCommit[] = [];
                if (window.electron?.loadProjectCommits && project.path) {
                    try {
                        projectCommits = await window.electron.loadProjectCommits(project.path);
                    } catch (e) {
                        console.warn('Failed to load commits for initial content:', e);
                    }
                } else if (browserLoadCommits) {
                    try {
                        projectCommits = await browserLoadCommits();
                    } catch (e) {
                        console.warn('Failed to load commits from browser FS:', e);
                    }
                }

                if (projectCommits.length > 0) {
                    contentToLoad = projectCommits[projectCommits.length - 1].content;
                }
            }

            setOriginalText(contentToLoad);
            setPreviewText(contentToLoad);
            setModifiedText('');
            resetDiffState();
        }
        return project;
    }, [loadProject, getRepoHandle, setOriginalText, setPreviewText, setModifiedText, resetDiffState, currentProject, saveCurrentProject, previewText]);

    const handleCreateProject = useCallback(async (name: string) => {
        // Auto-save current project before creating new one
        if (currentProject) {
            try {
                await saveCurrentProject(previewText);
            } catch (e) {
                console.error('Failed to auto-save before create:', e);
            }
        }

        const newProject = await createNewProject(name, '');
        setOriginalText('');
        setPreviewText('');
        setModifiedText('');
        resetDiffState();
        return newProject;
    }, [createNewProject, setOriginalText, setPreviewText, setModifiedText, resetDiffState, currentProject, saveCurrentProject, previewText]);

    const handleClearAll = useCallback(() => {
        setOriginalText('');
        setPreviewText('');
        setModifiedText('');
        resetDiffState();
        setMode(ViewMode.INPUT);
    }, [setOriginalText, setPreviewText, setModifiedText, resetDiffState, setMode]);

    const handleExportCommits = useCallback(() => {
        if (commits.length === 0) return;
        const blob = new Blob([JSON.stringify(commits, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${currentProject?.name || 'project'}-commits.json`;
        a.click();
        URL.revokeObjectURL(url);
    }, [commits, currentProject]);

    const handleImportCommits = useCallback(async (content: string) => {
        try {
            const imported = JSON.parse(content);
            if (!Array.isArray(imported)) {
                setErrorMessage('Failed to import commits: Invalid format (not an array)');
                return;
            }

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const isValidCommit = (obj: any): obj is TextCommit => {
                return (
                    obj &&
                    typeof obj.id === 'string' &&
                    typeof obj.commitNumber === 'number' &&
                    typeof obj.content === 'string' &&
                    typeof obj.timestamp === 'number'
                );
            };

            if (imported.every(isValidCommit)) {
                // Deduplicate by ID to avoid re-importing the same commits
                const existingIds = new Set(commits.map(c => c.id));
                const newUniqueCommits = imported.filter(c => !existingIds.has(c.id));

                if (newUniqueCommits.length === 0) {
                    setShowProjectsPanel(false);
                    return;
                }

                const updatedCommits = [...commits, ...newUniqueCommits];

                // Attempt persistence first
                const success = await saveCommits(updatedCommits);

                if (success) {
                    setCommits(updatedCommits);
                    setShowProjectsPanel(false); // Close panel on success
                } else {
                    setErrorMessage('Failed to save imported commits to disk');
                }
            } else {
                setErrorMessage('Failed to import commits: Invalid format');
            }
        } catch (e) {
            setErrorMessage('Failed to import commits: Invalid JSON');
        }
    }, [commits, setCommits, saveCommits, setErrorMessage, setShowProjectsPanel]);

    const handleFileOpen = useCallback((content: string) => {
        setOriginalText(content);
        setPreviewText(content);
        setModifiedText('');
        resetDiffState();
    }, [setOriginalText, setPreviewText, setModifiedText, resetDiffState]);

    const handleNewProject = useCallback(() => {
        setShowProjectsPanel(true);
    }, [setShowProjectsPanel]);

    const handleOpenRepository = useCallback(async () => {
        if (window.electron?.listRepositories) {
            setShowRepoPicker(true);
            return;
        }
        await openRepository();
    }, [openRepository, setShowRepoPicker]);

    const handleCompareCommit = useCallback((commit: TextCommit) => {
        setOriginalText(commit.content);
        setModifiedText(originalText);
        performDiff(commit.content, originalText);
        setMode(ViewMode.DIFF);
    }, [setOriginalText, setModifiedText, originalText, performDiff, setMode]);

    const restoreRecoveredDraft = useCallback(() => {
        if (!recoveredDraftSnapshot) return;
        setPreviewText(recoveredDraftSnapshot.content);
        setOriginalText(recoveredDraftSnapshot.content);
        setModifiedText('');
        resetDiffState();
        setRecoveredDraftSnapshot(null);
    }, [recoveredDraftSnapshot, resetDiffState, setModifiedText, setOriginalText, setPreviewText]);

    const discardRecoveredDraft = useCallback(() => {
        if (!recoveredDraftSnapshot) return;
        removeDraftSnapshot(recoveredDraftSnapshot.key);
        setRecoveredDraftSnapshot(null);
    }, [recoveredDraftSnapshot]);

    useEffect(() => {
        if (!window.electron?.onDiscardDraftBeforeClose || !currentDraftSnapshotKey) return;
        return window.electron.onDiscardDraftBeforeClose(() => {
            removeDraftSnapshot(currentDraftSnapshotKey);
            setRecoveredDraftSnapshot(null);
        });
    }, [currentDraftSnapshotKey]);

    useEffect(() => {
        if (!window.electron?.googleDrive?.onFilesUpdated) return;
        return window.electron.googleDrive.onFilesUpdated(async () => {
            try {
                await refreshProjects();
                if (!currentProject?.path) return;

                if (window.electron?.loadProjectCommits) {
                    try {
                        const freshCommits = await window.electron.loadProjectCommits(currentProject.path);
                        setCommits(freshCommits);
                    } catch (err) {
                        console.warn('[GoogleDrive] Failed to refresh commits after sync:', err);
                    }
                }

                if (!hasUnpersistedChanges && window.electron?.loadProjectContent) {
                    const freshContent = await window.electron.loadProjectContent(currentProject.path);
                    if (freshContent !== currentProject.content) {
                        await loadProject(currentProject.id);
                        setOriginalText(freshContent);
                        setPreviewText(freshContent);
                        setModifiedText('');
                        resetDiffState();
                    }
                }
            } catch (err) {
                console.warn('[GoogleDrive] Failed to refresh workspace after sync:', err);
            }
        });
    }, [
        refreshProjects,
        currentProject,
        hasUnpersistedChanges,
        loadProject,
        setCommits,
        setOriginalText,
        setPreviewText,
        setModifiedText,
        resetDiffState,
    ]);

    const contextValue = useMemo(() => ({
        projects, currentProject, loadProject, saveCurrentProject, createNewProject,
        handleLoadProject, handleCreateProject,
        handleAccept, handleCommitClick,
        deleteProject, renameProject,
        moveProjectToRepository,
        openRepository: handleOpenRepository,
        loadRepositoryByPath,
        createRepository, repositoryPath, getRepoHandle, refreshProjects,
        commits, setCommits, handleCommit, handleDeleteCommit, handleClearAllCommits,
        handleClearAll, handleExportCommits, handleImportCommits, handleFileOpen, handleNewProject,
        hasUnsavedChanges, setHasUnsavedChanges,
        hasUnpersistedChanges,
        recoveredDraftUpdatedAt: recoveredDraftSnapshot?.updatedAt ?? null,
        restoreRecoveredDraft,
        discardRecoveredDraft,
        handleRestoreCommit, handleCompareCommit
    }), [
        projects, currentProject, loadProject, saveCurrentProject, createNewProject,
        handleLoadProject, handleCreateProject, handleAccept, handleCommitClick,
        deleteProject, renameProject, moveProjectToRepository, handleOpenRepository, loadRepositoryByPath, createRepository, repositoryPath,
        getRepoHandle, refreshProjects, commits, setCommits, handleCommit, handleDeleteCommit,
        handleClearAllCommits, handleClearAll, handleExportCommits, handleImportCommits,
        handleFileOpen, handleNewProject, hasUnsavedChanges, setHasUnsavedChanges, hasUnpersistedChanges,
        recoveredDraftSnapshot?.updatedAt, restoreRecoveredDraft, discardRecoveredDraft,
        handleRestoreCommit, handleCompareCommit
    ]);

    return (
        <ProjectContext.Provider value={contextValue}>
            {children}
        </ProjectContext.Provider>
    );
}

export function useProject() {
    const context = useContext(ProjectContext);
    if (context === undefined) {
        throw new Error('useProject must be used within a ProjectProvider');
    }
    return context;
}
