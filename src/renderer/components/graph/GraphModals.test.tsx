/**
 * @vitest-environment jsdom
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UniversalGraphModal } from '../UniversalGraphModal';
import { PromptGraphModal } from '../PromptGraphModal';
import type { AIPrompt, Project, RepositoryInfo } from '../../types';
import * as projectStorage from '../../services/projectStorage';
import * as graphService from '../../services/graphService';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
}

function findButtonByText(container: HTMLElement, text: string | RegExp): HTMLButtonElement {
    const buttons = Array.from(container.querySelectorAll('button'));
    const match = buttons.find((btn) => {
        const content = (btn.textContent || '').trim();
        return typeof text === 'string' ? content === text : text.test(content);
    });
    if (!match) {
        throw new Error(`Button matching ${String(text)} not found`);
    }
    return match;
}

describe('Unified Graph Modals', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        vi.clearAllMocks();
        localStorage.clear();
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => {
            root.unmount();
        });
        container.remove();
        vi.restoreAllMocks();
    });

    describe('UniversalGraphModal (Projects Graph)', () => {
        const repos: RepositoryInfo[] = [
            { name: 'Default', path: '/repos/Default', projectCount: 2 },
            { name: 'Novel', path: '/repos/Novel', projectCount: 1 },
            { name: 'Essays', path: '/repos/Essays', projectCount: 3 },
            { name: 'Research', path: '/repos/Research', projectCount: 4 },
            { name: 'Archive', path: '/repos/Archive', projectCount: 5 },
        ];

        const projects: Project[] = [
            {
                id: 'p1',
                name: 'Alpha Draft',
                content: 'First chapter body text',
                createdAt: 1700000000000,
                updatedAt: 1700000002000,
                repositoryPath: '/repos/Default',
            },
            {
                id: 'p2',
                name: 'Beta Notes',
                content: 'Second document text',
                createdAt: 1700000000000,
                updatedAt: 1700000001000,
                repositoryPath: '/repos/Default',
            },
        ];

        it('renders all 5 repositories (no 3-repo cap), loads project-graph.json, and creates a project inline', async () => {
            vi.spyOn(projectStorage, 'listRepositories').mockResolvedValue(repos);
            const loadGraphSpy = vi.spyOn(graphService, 'loadGraphData').mockResolvedValue({ nodes: [], edges: [] });
            const onCreateProject = vi.fn(async (name: string, content: string) => ({
                id: 'p3',
                name,
                content,
                createdAt: Date.now(),
                updatedAt: Date.now(),
                repositoryPath: '/repos/Default',
            }));
            const onOpenProject = vi.fn(async () => undefined);

            await act(async () => {
                root.render(
                    <UniversalGraphModal
                        isOpen={true}
                        onClose={vi.fn()}
                        projects={projects}
                        repositoryPath="/repos/Default"
                        currentProjectId="p1"
                        onOpenProject={onOpenProject}
                        onCreateProject={onCreateProject}
                        onRenameProject={vi.fn(async () => null)}
                        onSwitchRepository={vi.fn(async () => undefined)}
                        onMoveProject={vi.fn(async () => true)}
                        onDeleteProject={vi.fn(async () => undefined)}
                        onOpenRepoIntel={vi.fn()}
                    />
                );
            });

            expect(container.textContent).toContain('Archive');
            expect(container.textContent).toContain('Research');
            expect(loadGraphSpy).toHaveBeenCalledWith('/repos/Default');

            await act(async () => {
                findButtonByText(container, /New Project/i).click();
            });

            const nameInput = container.querySelector('input[placeholder*="Chapter 3 Draft"]') as HTMLInputElement;
            expect(nameInput).not.toBeNull();

            await act(async () => {
                setInputValue(nameInput, 'Gamma Outline');
            });

            await act(async () => {
                findButtonByText(container, /Create Project/i).click();
            });

            expect(onCreateProject).toHaveBeenCalledWith('Gamma Outline', '', true);
            expect(onOpenProject).toHaveBeenCalledWith('p3');
        });

        it('opens inspector on card selection, supports inline rename, and closes on Escape', async () => {
            vi.spyOn(projectStorage, 'listRepositories').mockResolvedValue(repos);
            vi.spyOn(graphService, 'loadGraphData').mockResolvedValue({ nodes: [], edges: [] });
            const onRenameProject = vi.fn(async (_id: string, newName: string) => ({
                ...projects[0],
                name: newName,
            }));
            const onClose = vi.fn();

            await act(async () => {
                root.render(
                    <UniversalGraphModal
                        isOpen={true}
                        onClose={onClose}
                        projects={projects}
                        repositoryPath="/repos/Default"
                        currentProjectId="p1"
                        onOpenProject={vi.fn(async () => undefined)}
                        onCreateProject={vi.fn(async () => projects[0])}
                        onRenameProject={onRenameProject}
                        onSwitchRepository={vi.fn(async () => undefined)}
                        onMoveProject={vi.fn(async () => true)}
                        onDeleteProject={vi.fn(async () => undefined)}
                        onOpenRepoIntel={vi.fn()}
                    />
                );
            });

            const cardTitle = Array.from(container.querySelectorAll('.project-node-title')).find(
                (el) => el.textContent === 'Alpha Draft'
            ) as HTMLElement;
            expect(cardTitle).toBeDefined();

            await act(async () => {
                cardTitle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 100, clientY: 100 }));
            });

            expect(container.textContent).toContain('First chapter body text');

            await act(async () => {
                findButtonByText(container, 'Rename').click();
            });

            const renameInput = Array.from(container.querySelectorAll('input')).find(
                (i) => i.value === 'Alpha Draft'
            ) as HTMLInputElement;
            expect(renameInput).toBeDefined();

            await act(async () => {
                setInputValue(renameInput, 'Alpha Revised');
            });
            await act(async () => {
                findButtonByText(container, 'Save').click();
            });

            expect(onRenameProject).toHaveBeenCalledWith('p1', 'Alpha Revised');

            // First Escape clears inspector selection, second Escape closes modal
            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
            });
            expect(onClose).not.toHaveBeenCalled();

            await act(async () => {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
            });
            expect(onClose).toHaveBeenCalledTimes(1);
        });
    });

    describe('PromptGraphModal (Prompts Graph)', () => {
        const prompts: AIPrompt[] = [
            {
                id: 'polish',
                name: 'Polish Prose',
                systemInstruction: 'You are an editor.',
                promptTask: 'Polish clarity and flow.',
                color: 'bg-blue-400',
                isBuiltIn: true,
                pinned: true,
                order: 1,
            },
            {
                id: 'custom-1',
                name: 'Tweet Thread',
                systemInstruction: 'You write concise threads.',
                promptTask: 'Convert text into 5 tweets.',
                color: 'bg-teal-400',
                isBuiltIn: false,
                pinned: false,
                order: 2,
            },
        ];

        it('creates a new prompt inline via the New Prompt button and filters by category', async () => {
            const onCreatePrompt = vi.fn(async () => undefined);

            await act(async () => {
                root.render(
                    <PromptGraphModal
                        isOpen={true}
                        onClose={vi.fn()}
                        prompts={prompts}
                        onCreatePrompt={onCreatePrompt}
                        onUpdatePrompt={vi.fn(async () => undefined)}
                        onDeletePrompt={vi.fn(async () => undefined)}
                        onResetBuiltIn={vi.fn(async () => undefined)}
                        defaultPromptId="polish"
                        onSetDefault={vi.fn()}
                    />
                );
            });

            // Filter by Custom leaves only 1 node card rendered on canvas
            await act(async () => {
                findButtonByText(container, 'Custom').click();
            });
            expect(container.querySelectorAll('.project-node').length).toBe(1);
            expect(container.querySelector('.project-node-title')?.textContent).toBe('Tweet Thread');

            // Open New Prompt form
            await act(async () => {
                findButtonByText(container, /New Prompt/i).click();
            });

            const nameInput = container.querySelector('input[placeholder*="Executive Summary"]') as HTMLInputElement;
            const sysArea = container.querySelector('textarea[placeholder*="AI\'s role"]') as HTMLTextAreaElement;
            const taskArea = container.querySelector('textarea[placeholder*="What should the AI do"]') as HTMLTextAreaElement;

            await act(async () => {
                setInputValue(nameInput, 'TLDR');
                setInputValue(sysArea, 'Be concise.');
                setInputValue(taskArea, 'Summarize in 3 bullets.');
            });

            await act(async () => {
                findButtonByText(container, /Create Prompt/i).click();
            });

            expect(onCreatePrompt).toHaveBeenCalledWith(
                expect.objectContaining({
                    name: 'TLDR',
                    systemInstruction: 'Be concise.',
                    promptTask: 'Summarize in 3 bullets.',
                })
            );
        });

        it('edits a prompt inline inside the inspector without closing the modal', async () => {
            const onUpdatePrompt = vi.fn(async () => undefined);
            const onClose = vi.fn();

            await act(async () => {
                root.render(
                    <PromptGraphModal
                        isOpen={true}
                        onClose={onClose}
                        prompts={prompts}
                        onCreatePrompt={vi.fn(async () => undefined)}
                        onUpdatePrompt={onUpdatePrompt}
                        onDeletePrompt={vi.fn(async () => undefined)}
                        onResetBuiltIn={vi.fn(async () => undefined)}
                        defaultPromptId="polish"
                        onSetDefault={vi.fn()}
                    />
                );
            });

            const cardTitle = Array.from(container.querySelectorAll('.project-node-title')).find(
                (el) => el.textContent === 'Tweet Thread'
            ) as HTMLElement;
            await act(async () => {
                cardTitle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 120, clientY: 120 }));
            });

            expect(container.textContent).toContain('You write concise threads.');

            await act(async () => {
                findButtonByText(container, /Edit Here/i).click();
            });

            const taskArea = Array.from(container.querySelectorAll('textarea')).find(
                (t) => t.value === 'Convert text into 5 tweets.'
            ) as HTMLTextAreaElement;
            expect(taskArea).toBeDefined();

            await act(async () => {
                setInputValue(taskArea, 'Convert text into 3 crisp tweets.');
            });
            await act(async () => {
                findButtonByText(container, /Save Changes/i).click();
            });

            expect(onUpdatePrompt).toHaveBeenCalledWith(
                'custom-1',
                expect.objectContaining({
                    promptTask: 'Convert text into 3 crisp tweets.',
                })
            );
            expect(onClose).not.toHaveBeenCalled();
        });
    });
});
