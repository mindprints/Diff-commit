import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeStorage, shell } from 'electron';
import Store from 'electron-store';
import { GoogleDriveSyncService } from './googleDriveSync';
import * as hierarchyService from './hierarchyService';

vi.mock('electron', () => {
    return {
        safeStorage: {
            isEncryptionAvailable: () => true,
            encryptString: (str: string) => Buffer.from(`mock_enc:${str}`),
            decryptString: (buf: Buffer) => buf.toString().replace('mock_enc:', ''),
        },
        shell: {
            openExternal: vi.fn(),
        },
    };
});

vi.mock('electron-store', () => {
    return {
        default: class MockStore {
            private data = new Map<string, unknown>();
            get(key: string) {
                return this.data.get(key);
            }
            set(key: string, value: unknown) {
                this.data.set(key, value);
            }
            delete(key: string) {
                this.data.delete(key);
            }
        },
    };
});

interface MockDriveItem {
    id: string;
    name: string;
    mimeType: string;
    parents: string[];
    content?: Buffer;
    md5Checksum?: string;
    modifiedTime: string;
    createdTime: string;
    trashed: boolean;
}

class InMemoryGoogleDrive {
    private items = new Map<string, MockDriveItem>();
    private nextId = 1;
    public uploadCount = 0;
    public downloadCount = 0;
    public trashCount = 0;

    private md5(buf: Buffer): string {
        return crypto.createHash('md5').update(buf).digest('hex');
    }

    private parseMultipart(body: Buffer, contentType: string): { metadata: Record<string, unknown>; payload: Buffer } {
        const match = contentType.match(/boundary=([^\s;]+)/i);
        if (!match) throw new Error('Missing multipart boundary');
        const boundary = `--${match[1]}`;
        const raw = body.toString('utf-8');
        const parts = raw.split(boundary).slice(1, -1);
        const metaPart = parts[0].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '');
        const filePart = parts[1].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '');
        return {
            metadata: JSON.parse(metaPart) as Record<string, unknown>,
            payload: Buffer.from(filePart, 'utf-8'),
        };
    }

    getItems(): MockDriveItem[] {
        return Array.from(this.items.values());
    }

    findFileByPath(segments: string[]): MockDriveItem | null {
        let parentId = 'root';
        let current: MockDriveItem | null = null;
        for (const segment of segments) {
            current =
                Array.from(this.items.values()).find(
                    (item) => !item.trashed && item.name === segment && item.parents.includes(parentId)
                ) || null;
            if (!current) return null;
            parentId = current.id;
        }
        return current;
    }

    createFetchMock() {
        return async (urlInput: string | URL | Request, init?: RequestInit): Promise<Response> => {
            const url = new URL(String(urlInput));
            const method = (init?.method || 'GET').toUpperCase();

            // Drive metadata / list / folder create / download / trash
            if (url.origin === 'https://www.googleapis.com' && url.pathname.startsWith('/drive/v3/files')) {
                const restPath = url.pathname.slice('/drive/v3/files'.length);

                // GET /drive/v3/files (list)
                if (!restPath && method === 'GET') {
                    const q = url.searchParams.get('q') || '';
                    let matched = Array.from(this.items.values()).filter((item) => !item.trashed);
                    const nameMatch = q.match(/name='([^']+)'/);
                    if (nameMatch) {
                        matched = matched.filter((item) => item.name === nameMatch[1]);
                    }
                    if (q.includes("mimeType='application/vnd.google-apps.folder'")) {
                        matched = matched.filter((item) => item.mimeType === 'application/vnd.google-apps.folder');
                    }
                    if (q.includes("'root' in parents")) {
                        matched = matched.filter((item) => item.parents.includes('root'));
                    }
                    return new Response(
                        JSON.stringify({
                            files: matched.map((item) => ({
                                id: item.id,
                                name: item.name,
                                parents: item.parents,
                                mimeType: item.mimeType,
                                modifiedTime: item.modifiedTime,
                                createdTime: item.createdTime,
                                md5Checksum: item.md5Checksum,
                                trashed: item.trashed,
                            })),
                        }),
                        { status: 200, headers: { 'content-type': 'application/json' } }
                    );
                }

                // POST /drive/v3/files (create folder)
                if (!restPath && method === 'POST') {
                    const body = JSON.parse(String(init?.body || '{}')) as {
                        name: string;
                        mimeType: string;
                        parents?: string[];
                    };
                    const id = `drive_${this.nextId++}`;
                    const now = new Date().toISOString();
                    const item: MockDriveItem = {
                        id,
                        name: body.name,
                        mimeType: body.mimeType,
                        parents: body.parents || ['root'],
                        modifiedTime: now,
                        createdTime: now,
                        trashed: false,
                    };
                    this.items.set(id, item);
                    return new Response(JSON.stringify({ id: item.id, name: item.name }), {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                    });
                }

                // Operations on specific fileId
                const fileId = decodeURIComponent(restPath.replace(/^\//, ''));
                const existing = this.items.get(fileId);
                if (!existing) {
                    return new Response(JSON.stringify({ error: { code: 404, message: 'Not found' } }), {
                        status: 404,
                        headers: { 'content-type': 'application/json' },
                    });
                }

                if (method === 'GET' && url.searchParams.get('alt') === 'media') {
                    this.downloadCount += 1;
                    return new Response(existing.content || Buffer.alloc(0), {
                        status: 200,
                        headers: { 'content-type': existing.mimeType },
                    });
                }

                if (method === 'GET') {
                    return new Response(
                        JSON.stringify({
                            id: existing.id,
                            name: existing.name,
                            mimeType: existing.mimeType,
                            trashed: existing.trashed,
                            modifiedTime: existing.modifiedTime,
                            md5Checksum: existing.md5Checksum,
                        }),
                        { status: 200, headers: { 'content-type': 'application/json' } }
                    );
                }

                if (method === 'PATCH') {
                    const body = JSON.parse(String(init?.body || '{}')) as { trashed?: boolean };
                    if (body.trashed) {
                        existing.trashed = true;
                        this.trashCount += 1;
                    }
                    return new Response(JSON.stringify({ id: existing.id, trashed: existing.trashed }), {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                    });
                }
            }

            // Multipart uploads (POST create / PATCH update)
            if (url.origin === 'https://www.googleapis.com' && url.pathname.startsWith('/upload/drive/v3/files')) {
                const restPath = url.pathname.slice('/upload/drive/v3/files'.length);
                const headers = init?.headers as Record<string, string> | undefined;
                const contentType = headers?.['Content-Type'] || headers?.['content-type'] || '';
                const bodyBuf = Buffer.isBuffer(init?.body) ? init.body : Buffer.from(String(init?.body || ''), 'utf-8');
                const { metadata, payload } = this.parseMultipart(bodyBuf, contentType);
                const now = new Date().toISOString();
                this.uploadCount += 1;

                if (method === 'POST') {
                    const id = `drive_${this.nextId++}`;
                    const item: MockDriveItem = {
                        id,
                        name: String(metadata.name),
                        mimeType: String(metadata.mimeType || 'application/octet-stream'),
                        parents: Array.isArray(metadata.parents) ? (metadata.parents as string[]) : ['root'],
                        content: payload,
                        md5Checksum: this.md5(payload),
                        modifiedTime: now,
                        createdTime: now,
                        trashed: false,
                    };
                    this.items.set(id, item);
                    return new Response(
                        JSON.stringify({ id: item.id, modifiedTime: item.modifiedTime, md5Checksum: item.md5Checksum }),
                        { status: 200, headers: { 'content-type': 'application/json' } }
                    );
                }

                if (method === 'PATCH') {
                    const fileId = decodeURIComponent(restPath.replace(/^\//, ''));
                    const existing = this.items.get(fileId);
                    if (!existing) {
                        return new Response(JSON.stringify({ error: 'Not found' }), {
                            status: 404,
                            headers: { 'content-type': 'application/json' },
                        });
                    }
                    existing.content = payload;
                    existing.md5Checksum = this.md5(payload);
                    existing.modifiedTime = now;
                    return new Response(
                        JSON.stringify({ id: existing.id, modifiedTime: existing.modifiedTime, md5Checksum: existing.md5Checksum }),
                        { status: 200, headers: { 'content-type': 'application/json' } }
                    );
                }
            }

            throw new Error(`Unexpected fetch URL in mock Drive test: ${method} ${url.toString()}`);
        };
    }
}

const SYNC_OPTIONS = {
    projectContentFile: 'content.md',
    diffCommitDir: '.diff-commit',
    commitsFile: 'commits.json',
    metadataFile: 'metadata.json',
};

function createLocalProject(
    reposRoot: string,
    repoName: string,
    projectName: string,
    content: string,
    commits: unknown[] = [],
    metadata: Record<string, unknown> = { createdAt: 1700000000000, id: `uuid-${projectName}` },
    mtimeMs?: number
): string {
    const repoPath = path.join(reposRoot, repoName);
    const projectPath = path.join(repoPath, projectName);
    const diffDir = path.join(projectPath, '.diff-commit');
    fs.mkdirSync(diffDir, { recursive: true });
    hierarchyService.writeHierarchyMeta(repoPath, {
        type: 'repository',
        createdAt: 1700000000000,
        name: repoName,
    });
    hierarchyService.writeHierarchyMeta(projectPath, {
        type: 'project',
        createdAt: 1700000000000,
        name: projectName,
    });
    const contentPath = path.join(projectPath, 'content.md');
    fs.writeFileSync(contentPath, content, 'utf-8');
    fs.writeFileSync(path.join(diffDir, 'commits.json'), JSON.stringify(commits, null, 2), 'utf-8');
    fs.writeFileSync(path.join(diffDir, 'metadata.json'), JSON.stringify(metadata, null, 2), 'utf-8');
    if (mtimeMs) {
        const dt = new Date(mtimeMs);
        fs.utimesSync(contentPath, dt, dt);
    }
    return projectPath;
}

function seedConnectedService(
    store: Store,
    reposRoot: string,
    callbacks?: { onFilesUpdated?: (summary: unknown) => void; onStatusChanged?: (status: unknown) => void }
): GoogleDriveSyncService {
    const service = new GoogleDriveSyncService(store, () => reposRoot, SYNC_OPTIONS, callbacks);
    service.setCredentials('client-id', 'client-secret');
    (service as unknown as { saveTokens: (t: unknown) => void }).saveTokens({
        accessToken: 'valid-access-token',
        refreshToken: 'valid-refresh-token',
        expiresAt: Date.now() + 3600_000,
        scope: 'https://www.googleapis.com/auth/drive.file',
        tokenType: 'Bearer',
    });
    return service;
}

describe('GoogleDriveSyncService', () => {
    const tempDirs: string[] = [];

    function makeTempDir(prefix: string): string {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
        tempDirs.push(dir);
        return dir;
    }

    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        for (const dir of tempDirs.splice(0, tempDirs.length)) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    describe('Credentials & Auth Lifecycle', () => {
        it('encrypts and stores client credentials successfully', () => {
            const store = new Store();
            const service = new GoogleDriveSyncService(store, () => path.join('C:', 'repos'), SYNC_OPTIONS);
            service.setCredentials('my-client-id', 'my-client-secret');

            const storedId = store.get('googleDriveOAuthClientId') as string;
            const storedSecret = store.get('googleDriveOAuthClientSecret') as string;
            expect(Buffer.from(storedId, 'base64').toString()).toContain('mock_enc:my-client-id');
            expect(Buffer.from(storedSecret, 'base64').toString()).toContain('mock_enc:my-client-secret');
        });

        it('handles decryption failure by returning null and logging error', () => {
            const store = new Store();
            const service = new GoogleDriveSyncService(store, () => path.join('C:', 'repos'), SYNC_OPTIONS);
            service.setCredentials('my-client-id', 'my-client-secret');

            const spyDecrypt = vi.spyOn(safeStorage, 'decryptString').mockImplementation(() => {
                throw new Error('DPAPI decryption error');
            });
            const spyConsole = vi.spyOn(console, 'error').mockImplementation(() => {});

            expect((service as unknown as { getCredentials: () => unknown }).getCredentials()).toBeNull();
            expect(spyConsole).toHaveBeenCalledWith(
                '[GoogleDrive] Failed to decrypt saved credentials:',
                expect.any(Error)
            );

            spyDecrypt.mockRestore();
            spyConsole.mockRestore();
        });

        it('requests drive.file scope via loopback OAuth and exchanges code for tokens', async () => {
            const store = new Store();
            const service = new GoogleDriveSyncService(store, () => path.join('C:', 'repos'), SYNC_OPTIONS);
            service.setCredentials('my-client-id', 'my-client-secret');

            const mockTokenResponse = {
                access_token: 'access_12345',
                refresh_token: 'refresh_67890',
                expires_in: 3600,
                scope: 'https://www.googleapis.com/auth/drive.file',
                token_type: 'Bearer',
            };
            const originalFetch = global.fetch;
            const fetchSpy = vi.spyOn(global, 'fetch').mockImplementation((url, init) => {
                if (String(url) === 'https://oauth2.googleapis.com/token') {
                    return Promise.resolve(
                        new Response(JSON.stringify(mockTokenResponse), {
                            status: 200,
                            headers: { 'content-type': 'application/json' },
                        })
                    );
                }
                return originalFetch(url, init);
            });

            const authStart = await service.startAuth();
            expect(authStart.deviceCode).toContain('loopback_');
            expect(shell.openExternal).toHaveBeenCalledTimes(1);
            const openedUrl = vi.mocked(shell.openExternal).mock.calls[0][0];
            expect(openedUrl).toContain('scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fdrive.file');

            const port = authStart.deviceCode.split('_')[1];
            expect(await service.pollAuth(authStart.deviceCode)).toEqual({ pending: true });

            const callbackResponse = await fetch(`http://127.0.0.1:${port}/?code=google_auth_code_999`);
            expect(callbackResponse.status).toBe(200);
            expect(await callbackResponse.text()).toContain('Authorization Successful!');

            const pollResult = await service.pollAuth(authStart.deviceCode);
            expect('connected' in pollResult && pollResult.connected).toBe(true);
            expect('needsReconnect' in pollResult && pollResult.needsReconnect).toBe(false);

            fetchSpy.mockRestore();
        });

        it('handles authorization error redirected from Google', async () => {
            const store = new Store();
            const service = new GoogleDriveSyncService(store, () => path.join('C:', 'repos'), SYNC_OPTIONS);
            service.setCredentials('my-client-id', 'my-client-secret');

            const authStart = await service.startAuth();
            const port = authStart.deviceCode.split('_')[1];

            const callbackResponse = await fetch(`http://127.0.0.1:${port}/?error=access_denied`);
            expect(callbackResponse.status).toBe(400);
            await expect(service.pollAuth(authStart.deviceCode)).rejects.toThrow(
                'Google authorization failed: access_denied'
            );
        });

        it('flags legacy drive.appdata tokens as needsReconnect', async () => {
            const store = new Store();
            const service = new GoogleDriveSyncService(store, () => path.join('C:', 'repos'), SYNC_OPTIONS);
            service.setCredentials('id', 'secret');
            (service as unknown as { saveTokens: (t: unknown) => void }).saveTokens({
                accessToken: 'old',
                refreshToken: 'old-refresh',
                expiresAt: Date.now() + 3600_000,
                scope: 'https://www.googleapis.com/auth/drive.appdata',
            });

            const status = await service.getStatus();
            expect(status.connected).toBe(false);
            expect(status.needsReconnect).toBe(true);
            expect(status.lastError).toContain('Diff & Commit');
        });

        it('marks needsReconnect when token refresh fails with invalid_grant and supports disconnect', async () => {
            const store = new Store();
            const reposRoot = makeTempDir('diff-commit-invalid-grant-');
            const service = new GoogleDriveSyncService(store, () => reposRoot, SYNC_OPTIONS);
            service.setCredentials('id', 'secret');
            (service as unknown as { saveTokens: (t: unknown) => void }).saveTokens({
                accessToken: 'expired',
                refreshToken: 'dead-refresh',
                expiresAt: Date.now() - 10_000,
                scope: 'https://www.googleapis.com/auth/drive.file',
            });

            vi.spyOn(global, 'fetch').mockResolvedValue(
                new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Bad Request' }), {
                    status: 400,
                    headers: { 'content-type': 'application/json' },
                })
            );

            await expect(service.uploadSnapshot()).rejects.toThrow(/invalid_grant/i);

            const afterErr = await service.getStatus();
            expect(afterErr.connected).toBe(false);
            expect(afterErr.needsReconnect).toBe(true);
            expect(afterErr.lastError).toContain('invalid_grant');

            const afterDisconnect = await service.disconnect();
            expect(afterDisconnect.connected).toBe(false);
            expect(afterDisconnect.needsReconnect).toBe(false);
            expect(afterDisconnect.lastError).toBeNull();
        });
    });

    describe('Multi-Device Folder Sync (My Drive/Diff & Commit)', () => {
        it('uploads repos, projects, commits, and project-graph.json to visible Drive folders and skips redundant uploads', async () => {
            const drive = new InMemoryGoogleDrive();
            vi.spyOn(global, 'fetch').mockImplementation(drive.createFetchMock() as typeof fetch);

            const reposA = makeTempDir('diff-commit-device-a-');
            createLocalProject(
                reposA,
                'Default',
                'Chapter One',
                '# Hello World',
                [{ id: 'c1', commitNumber: 1, content: '# Hello World', timestamp: 1700000001000 }]
            );
            const graphDir = path.join(reposA, 'Default', '.diff-commit');
            fs.mkdirSync(graphDir, { recursive: true });
            fs.writeFileSync(
                path.join(graphDir, 'project-graph.json'),
                JSON.stringify({ nodes: [{ id: 'uuid-Chapter One', x: 100, y: 200 }], edges: [] }, null, 2),
                'utf-8'
            );

            const storeA = new Store();
            const deviceA = seedConnectedService(storeA, reposA);

            const status1 = await deviceA.uploadSnapshot();
            expect(status1.connected).toBe(true);
            expect(status1.folderName).toBe('Diff & Commit');
            expect(status1.folderUrl).toContain('https://drive.google.com/drive/folders/');
            expect(status1.syncedFileCount).toBe(4);
            expect(drive.uploadCount).toBe(4);

            // Verify visible Drive paths
            expect(drive.findFileByPath(['Diff & Commit', 'Default', 'Chapter One', 'content.md'])?.content?.toString('utf-8')).toBe('# Hello World');
            expect(drive.findFileByPath(['Diff & Commit', 'Default', 'project-graph.json'])).not.toBeNull();

            // Second sync with no changes should upload 0 files
            const uploadsBefore = drive.uploadCount;
            await deviceA.uploadSnapshot();
            expect(drive.uploadCount).toBe(uploadsBefore);
        });

        it('restores all projects on a fresh second device even when Default/.hierarchy-meta.json was just created', async () => {
            const drive = new InMemoryGoogleDrive();
            vi.spyOn(global, 'fetch').mockImplementation(drive.createFetchMock() as typeof fetch);

            // Device A pushes a project + graph
            const reposA = makeTempDir('diff-commit-a-');
            createLocalProject(
                reposA,
                'Default',
                'Notes',
                'Synced from laptop',
                [{ id: 'c1', commitNumber: 1, content: 'Synced from laptop', timestamp: 1700000001000 }]
            );
            fs.mkdirSync(path.join(reposA, 'Default', '.diff-commit'), { recursive: true });
            fs.writeFileSync(
                path.join(reposA, 'Default', '.diff-commit', 'project-graph.json'),
                JSON.stringify({ nodes: [{ id: 'uuid-Notes', x: 42, y: 84 }], edges: [] }),
                'utf-8'
            );

            const deviceA = seedConnectedService(new Store(), reposA);
            await deviceA.uploadSnapshot();

            // Device B is brand new: AppFolderInitializer just created Default/.hierarchy-meta.json with mtime = NOW!
            const reposB = makeTempDir('diff-commit-b-');
            const defaultRepoB = path.join(reposB, 'Default');
            fs.mkdirSync(defaultRepoB, { recursive: true });
            hierarchyService.writeHierarchyMeta(defaultRepoB, {
                type: 'repository',
                createdAt: Date.now(),
                name: 'Default',
            });

            const onFilesUpdated = vi.fn();
            const deviceB = seedConnectedService(new Store(), reposB, { onFilesUpdated });
            const restored = await deviceB.restoreIfRemoteIsNewer();

            expect(restored).toBe(true);
            expect(onFilesUpdated).toHaveBeenCalledTimes(1);
            expect(fs.readFileSync(path.join(reposB, 'Default', 'Notes', 'content.md'), 'utf-8')).toBe('Synced from laptop');
            expect(JSON.parse(fs.readFileSync(path.join(reposB, 'Default', '.diff-commit', 'project-graph.json'), 'utf-8'))).toEqual({
                nodes: [{ id: 'uuid-Notes', x: 42, y: 84 }],
                edges: [],
            });
            expect(hierarchyService.getNodeType(path.join(reposB, 'Default', 'Notes'))).toBe('project');
        });

        it('two-way merges edits made to different projects on two devices without overwriting either', async () => {
            const drive = new InMemoryGoogleDrive();
            vi.spyOn(global, 'fetch').mockImplementation(drive.createFetchMock() as typeof fetch);

            const reposA = makeTempDir('diff-commit-merge-a-');
            const reposB = makeTempDir('diff-commit-merge-b-');
            createLocalProject(reposA, 'Default', 'Project 1', 'v1');
            createLocalProject(reposA, 'Default', 'Project 2', 'v1');

            const deviceA = seedConnectedService(new Store(), reposA);
            const deviceB = seedConnectedService(new Store(), reposB);

            await deviceA.uploadSnapshot();
            await deviceB.restoreIfRemoteIsNewer();

            // Device A edits Project 1, Device B edits Project 2 concurrently
            fs.writeFileSync(path.join(reposA, 'Default', 'Project 1', 'content.md'), 'A edited Project 1', 'utf-8');
            fs.writeFileSync(path.join(reposB, 'Default', 'Project 2', 'content.md'), 'B edited Project 2', 'utf-8');

            await deviceA.uploadSnapshot();
            await deviceB.uploadSnapshot();
            await deviceA.uploadSnapshot();

            expect(fs.readFileSync(path.join(reposA, 'Default', 'Project 1', 'content.md'), 'utf-8')).toBe('A edited Project 1');
            expect(fs.readFileSync(path.join(reposA, 'Default', 'Project 2', 'content.md'), 'utf-8')).toBe('B edited Project 2');
            expect(fs.readFileSync(path.join(reposB, 'Default', 'Project 1', 'content.md'), 'utf-8')).toBe('A edited Project 1');
            expect(fs.readFileSync(path.join(reposB, 'Default', 'Project 2', 'content.md'), 'utf-8')).toBe('B edited Project 2');
        });

        it('resolves concurrent edits to the same project without losing text or commits', async () => {
            const drive = new InMemoryGoogleDrive();
            vi.spyOn(global, 'fetch').mockImplementation(drive.createFetchMock() as typeof fetch);

            const reposA = makeTempDir('diff-commit-conflict-a-');
            const reposB = makeTempDir('diff-commit-conflict-b-');
            createLocalProject(
                reposA,
                'Default',
                'Shared Doc',
                'Base text',
                [{ id: 'c0', commitNumber: 1, content: 'Base text', timestamp: 1700000000000 }]
            );

            const deviceA = seedConnectedService(new Store(), reposA);
            const deviceB = seedConnectedService(new Store(), reposB);
            await deviceA.uploadSnapshot();
            await deviceB.restoreIfRemoteIsNewer();

            // Device A edits and syncs first
            fs.writeFileSync(path.join(reposA, 'Default', 'Shared Doc', 'content.md'), 'Version from Device A', 'utf-8');
            fs.writeFileSync(
                path.join(reposA, 'Default', 'Shared Doc', '.diff-commit', 'commits.json'),
                JSON.stringify([
                    { id: 'c0', commitNumber: 1, content: 'Base text', timestamp: 1700000000000 },
                    { id: 'cA', commitNumber: 2, content: 'Version from Device A', timestamp: 1700000001000 },
                ]),
                'utf-8'
            );
            await deviceA.uploadSnapshot();

            // Device B edits the same file offline with a newer mtime and its own commit
            const docPathB = path.join(reposB, 'Default', 'Shared Doc', 'content.md');
            fs.writeFileSync(docPathB, 'Newer Version from Device B', 'utf-8');
            const futureTime = new Date(Date.now() + 60_000);
            fs.utimesSync(docPathB, futureTime, futureTime);
            fs.writeFileSync(
                path.join(reposB, 'Default', 'Shared Doc', '.diff-commit', 'commits.json'),
                JSON.stringify([
                    { id: 'c0', commitNumber: 1, content: 'Base text', timestamp: 1700000000000 },
                    { id: 'cB', commitNumber: 2, content: 'Newer Version from Device B', timestamp: 1700000002000 },
                ]),
                'utf-8'
            );

            await deviceB.uploadSnapshot();

            // Device B's newer text wins as current content, AND Device A's text + both commits are preserved!
            expect(fs.readFileSync(docPathB, 'utf-8')).toBe('Newer Version from Device B');
            const mergedCommits = JSON.parse(
                fs.readFileSync(path.join(reposB, 'Default', 'Shared Doc', '.diff-commit', 'commits.json'), 'utf-8')
            ) as Array<{ id: string; content: string; summary?: string }>;

            expect(mergedCommits.some((c) => c.id === 'cA')).toBe(true);
            expect(mergedCommits.some((c) => c.id === 'cB')).toBe(true);
            expect(mergedCommits.some((c) => c.content === 'Version from Device A' && c.summary?.includes('Conflict backup'))).toBe(true);
        });

        it('propagates project deletion across devices and flushes scheduled saves on quit', async () => {
            const drive = new InMemoryGoogleDrive();
            vi.spyOn(global, 'fetch').mockImplementation(drive.createFetchMock() as typeof fetch);

            const reposA = makeTempDir('diff-commit-del-a-');
            const reposB = makeTempDir('diff-commit-del-b-');
            createLocalProject(reposA, 'Default', 'Keep Me', 'stay');
            createLocalProject(reposA, 'Default', 'Delete Me', 'bye');

            const deviceA = seedConnectedService(new Store(), reposA);
            const deviceB = seedConnectedService(new Store(), reposB);

            await deviceA.uploadSnapshot();
            await deviceB.restoreIfRemoteIsNewer();
            expect(fs.existsSync(path.join(reposB, 'Default', 'Delete Me', 'content.md'))).toBe(true);

            // Delete project on Device A, schedule debounced upload (30s), then flush on quit immediately
            fs.rmSync(path.join(reposA, 'Default', 'Delete Me'), { recursive: true, force: true });
            deviceA.scheduleAutoUpload(30_000);
            await deviceA.flushPendingSync(5_000);

            expect(drive.findFileByPath(['Diff & Commit', 'Default', 'Delete Me', 'content.md'])).toBeNull();

            // Device B syncs and removes the deleted project locally while keeping 'Keep Me'
            await deviceB.uploadSnapshot();
            expect(fs.existsSync(path.join(reposB, 'Default', 'Delete Me'))).toBe(false);
            expect(fs.readFileSync(path.join(reposB, 'Default', 'Keep Me', 'content.md'), 'utf-8')).toBe('stay');
        });
    });
});
