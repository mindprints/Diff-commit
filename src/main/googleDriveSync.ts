import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { safeStorage, shell } from 'electron';
import Store from 'electron-store';
import * as hierarchyService from './hierarchyService';

const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
const ROOT_FOLDER_NAME = 'Diff & Commit';
const GRAPH_FILE = 'project-graph.json';
const SYNC_BASELINE_KEY = 'googleDriveSyncBaselineV2';
const NEEDS_RECONNECT_KEY = 'googleDriveNeedsReconnect';

type SyncFileKind = 'content' | 'commits' | 'metadata' | 'graph';

interface GoogleDriveTokens {
    accessToken: string;
    refreshToken: string;
    expiresAt: number;
    scope?: string;
    tokenType?: string;
}

interface GoogleDriveCredentials {
    clientId: string;
    clientSecret: string;
}

interface DriveApiFile {
    id: string;
    name: string;
    parents?: string[];
    mimeType?: string;
    modifiedTime?: string;
    md5Checksum?: string;
    trashed?: boolean;
}

interface LocalSyncFile {
    key: string;
    repoName: string;
    projectName?: string;
    kind: SyncFileKind;
    fileName: string;
    localPath: string;
    content: Buffer;
    md5: string;
    mtimeMs: number;
}

interface RemoteSyncFile {
    key: string;
    repoName: string;
    projectName?: string;
    kind: SyncFileKind;
    fileName: string;
    id: string;
    md5: string;
    modifiedTime: string | null;
    modifiedTimeMs: number;
}

interface SyncBaselineEntry {
    md5: string;
    driveFileId: string;
    syncedAt: number;
}

interface SyncBaseline {
    version: 2;
    rootFolderId: string | null;
    files: Record<string, SyncBaselineEntry>;
}

export interface GoogleDriveSyncSummary {
    uploaded: number;
    downloaded: number;
    deletedLocal: number;
    deletedRemote: number;
    conflictsResolved: number;
    localFilesChanged: boolean;
}

export interface GoogleDriveSyncStatus {
    configured: boolean;
    connected: boolean;
    needsReconnect: boolean;
    syncing: boolean;
    autoSync: boolean;
    lastSyncAt: number | null;
    lastRestoreAt: number | null;
    lastError: string | null;
    remoteModifiedTime: string | null;
    folderName: string;
    folderId: string | null;
    folderUrl: string | null;
    syncedFileCount: number;
}

export interface GoogleDriveAuthStart {
    deviceCode: string;
    userCode: string;
    verificationUrl: string;
    verificationUrlComplete?: string;
    expiresIn: number;
    interval: number;
}

interface GoogleDriveSyncCallbacks {
    onFilesUpdated?: (summary: GoogleDriveSyncSummary) => void;
    onStatusChanged?: (status: GoogleDriveSyncStatus) => void;
}

class AuthReconnectError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'AuthReconnectError';
    }
}

function encryptSecret(value: string): string {
    if (!safeStorage.isEncryptionAvailable()) return value;
    return safeStorage.encryptString(value).toString('base64');
}

function decryptSecret(value: string): string {
    if (!safeStorage.isEncryptionAvailable()) return value;
    try {
        return safeStorage.decryptString(Buffer.from(value, 'base64'));
    } catch (error) {
        throw new Error(`Decryption failed: ${(error as Error).message}`);
    }
}

function computeMd5(buffer: Buffer): string {
    return crypto.createHash('md5').update(buffer).digest('hex');
}

function sanitizeFolderName(name: string): string {
    const withoutControlChars = Array.from(name.trim())
        .map((ch) => (ch.charCodeAt(0) < 32 ? '-' : ch))
        .join('');
    return withoutControlChars.replace(/[<>:"/\\|?*]/g, '-').slice(0, 120) || 'Untitled';
}

function escapeDriveQueryValue(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function parseJsonSafe<T>(raw: string, fallback: T): T {
    try {
        return JSON.parse(raw) as T;
    } catch {
        return fallback;
    }
}

function getMimeTypeForKind(kind: SyncFileKind): string {
    return kind === 'content' ? 'text/markdown' : 'application/json';
}

function parseSyncKey(key: string): { repoName: string; projectName?: string; kind: SyncFileKind; fileName: string } | null {
    const parts = key.split('/');
    if (parts.length === 2 && parts[1] === GRAPH_FILE) {
        return { repoName: parts[0], kind: 'graph', fileName: GRAPH_FILE };
    }
    if (parts.length === 3) {
        const [repoName, projectName, fileName] = parts;
        if (fileName === 'content.md') return { repoName, projectName, kind: 'content', fileName };
        if (fileName === 'commits.json') return { repoName, projectName, kind: 'commits', fileName };
        if (fileName === 'metadata.json') return { repoName, projectName, kind: 'metadata', fileName };
    }
    return null;
}

async function parseGoogleResponse(response: Response): Promise<unknown> {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
        return response.json();
    }
    return response.text();
}

async function fetchWithRetry(url: string, init: RequestInit, retries = 3): Promise<Response> {
    let attempt = 0;
    while (true) {
        const response = await fetch(url, init);
        if ((response.status === 429 || response.status === 503 || response.status === 500) && attempt < retries) {
            const retryAfterHeader = response.headers.get('retry-after');
            const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
            const delayMs = Number.isFinite(retryAfterSec)
                ? Math.min(5000, Math.max(250, retryAfterSec * 1000))
                : 300 * Math.pow(2, attempt);
            attempt += 1;
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            continue;
        }
        return response;
    }
}

async function runWithConcurrency<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
    if (items.length === 0) return;
    let index = 0;
    const workerCount = Math.min(limit, items.length);
    const workers = Array.from({ length: workerCount }, async () => {
        while (index < items.length) {
            const currentIndex = index;
            index += 1;
            await worker(items[currentIndex]);
        }
    });
    await Promise.all(workers);
}

function mergeCommitsJson(localRaw: string, remoteRaw: string): string {
    const localParsed = parseJsonSafe<unknown>(localRaw, []);
    const remoteParsed = parseJsonSafe<unknown>(remoteRaw, []);
    const localList = Array.isArray(localParsed) ? localParsed : [];
    const remoteList = Array.isArray(remoteParsed) ? remoteParsed : [];

    const byId = new Map<string, Record<string, unknown>>();
    const anonymous: unknown[] = [];

    for (const item of [...remoteList, ...localList]) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
            const record = item as Record<string, unknown>;
            if (typeof record.id === 'string' && record.id.trim().length > 0) {
                byId.set(record.id, record);
                continue;
            }
        }
        anonymous.push(item);
    }

    const merged = Array.from(byId.values()).sort((a, b) => {
        const tsA = typeof a.timestamp === 'number' ? a.timestamp : 0;
        const tsB = typeof b.timestamp === 'number' ? b.timestamp : 0;
        if (tsA !== tsB) return tsA - tsB;
        const numA = typeof a.commitNumber === 'number' ? a.commitNumber : 0;
        const numB = typeof b.commitNumber === 'number' ? b.commitNumber : 0;
        return numA - numB;
    });

    return JSON.stringify([...merged, ...anonymous], null, 2);
}

function mergeGraphJson(localRaw: string, remoteRaw: string, localIsNewer: boolean): string {
    const localParsed = parseJsonSafe<{ nodes?: unknown[]; edges?: unknown[] }>(localRaw, {});
    const remoteParsed = parseJsonSafe<{ nodes?: unknown[]; edges?: unknown[] }>(remoteRaw, {});

    const nodeMap = new Map<string, { id: string; x: number; y: number }>();
    const orderedSources = localIsNewer ? [remoteParsed, localParsed] : [localParsed, remoteParsed];
    for (const source of orderedSources) {
        if (!Array.isArray(source?.nodes)) continue;
        for (const node of source.nodes) {
            if (
                node &&
                typeof node === 'object' &&
                typeof (node as { id?: unknown }).id === 'string' &&
                typeof (node as { x?: unknown }).x === 'number' &&
                typeof (node as { y?: unknown }).y === 'number'
            ) {
                const typed = node as { id: string; x: number; y: number };
                nodeMap.set(typed.id, { id: typed.id, x: typed.x, y: typed.y });
            }
        }
    }

    const edgeMap = new Map<string, { from: string; to: string }>();
    for (const source of orderedSources) {
        if (!Array.isArray(source?.edges)) continue;
        for (const edge of source.edges) {
            if (
                edge &&
                typeof edge === 'object' &&
                typeof (edge as { from?: unknown }).from === 'string' &&
                typeof (edge as { to?: unknown }).to === 'string'
            ) {
                const typed = edge as { from: string; to: string };
                edgeMap.set(`${typed.from}->${typed.to}`, { from: typed.from, to: typed.to });
            }
        }
    }

    return JSON.stringify(
        {
            nodes: Array.from(nodeMap.values()),
            edges: Array.from(edgeMap.values()),
        },
        null,
        2
    );
}

function mergeMetadataJson(localRaw: string, remoteRaw: string): string {
    const localParsed = parseJsonSafe<Record<string, unknown>>(localRaw, {});
    const remoteParsed = parseJsonSafe<Record<string, unknown>>(remoteRaw, {});
    const localCreated = typeof localParsed.createdAt === 'number' ? localParsed.createdAt : Infinity;
    const remoteCreated = typeof remoteParsed.createdAt === 'number' ? remoteParsed.createdAt : Infinity;
    const createdAt = Number.isFinite(Math.min(localCreated, remoteCreated))
        ? Math.min(localCreated, remoteCreated)
        : Date.now();
    const id =
        (typeof remoteParsed.id === 'string' && remoteParsed.id) ||
        (typeof localParsed.id === 'string' && localParsed.id) ||
        crypto.randomUUID();

    return JSON.stringify(
        {
            ...remoteParsed,
            ...localParsed,
            createdAt,
            id,
        },
        null,
        2
    );
}

export class GoogleDriveSyncService {
    private pendingAutoSync: NodeJS.Timeout | null = null;
    private activeSyncPromise: Promise<GoogleDriveSyncStatus> | null = null;
    private pendingResyncAfterFlight = false;
    private oauthServer: http.Server | null = null;
    private authError: string | null = null;
    private authSuccess = false;
    private lastFocusSyncAttemptAt = 0;

    constructor(
        private store: Store,
        private getReposRootPath: () => string,
        private options: {
            projectContentFile: string;
            diffCommitDir: string;
            commitsFile: string;
            metadataFile: string;
        },
        private callbacks: GoogleDriveSyncCallbacks = {}
    ) { }

    setCredentials(clientId: string, clientSecret: string): void {
        const credentials: GoogleDriveCredentials = {
            clientId: clientId.trim(),
            clientSecret: clientSecret.trim(),
        };
        if (!credentials.clientId || !credentials.clientSecret) {
            throw new Error('Google OAuth client ID and client secret are required.');
        }
        this.store.set('googleDriveOAuthClientId', encryptSecret(credentials.clientId));
        this.store.set('googleDriveOAuthClientSecret', encryptSecret(credentials.clientSecret));
    }

    async setAutoSync(enabled: boolean): Promise<GoogleDriveSyncStatus> {
        this.store.set('googleDriveAutoSyncEnabled', Boolean(enabled));
        const status = await this.getStatus();
        this.emitStatusChanged(status);
        return status;
    }

    async disconnect(): Promise<GoogleDriveSyncStatus> {
        if (this.pendingAutoSync) {
            clearTimeout(this.pendingAutoSync);
            this.pendingAutoSync = null;
        }
        this.pendingResyncAfterFlight = false;
        if (this.oauthServer) {
            this.oauthServer.close();
            this.oauthServer = null;
        }
        this.authError = null;
        this.authSuccess = false;
        this.store.delete('googleDriveTokens');
        this.store.delete('googleDriveLastError');
        this.store.delete('googleDriveRemoteModifiedTime');
        this.store.delete(NEEDS_RECONNECT_KEY);
        this.store.delete(SYNC_BASELINE_KEY);
        const status = await this.getStatus();
        this.emitStatusChanged(status);
        return status;
    }

    async getStatus(): Promise<GoogleDriveSyncStatus> {
        const tokens = this.getTokens();
        const scopeMismatch = Boolean(tokens && !this.hasRequiredScope(tokens));
        const storedNeedsReconnect = this.store.get(NEEDS_RECONNECT_KEY) === true;
        const needsReconnect = Boolean(tokens) && (storedNeedsReconnect || scopeMismatch);
        const connected = Boolean(tokens?.refreshToken) && !needsReconnect;

        const baseline = this.getBaseline();
        const folderId = baseline.rootFolderId;
        const folderUrl = folderId ? `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}` : null;

        let lastError = (this.store.get('googleDriveLastError') as string | undefined) ?? null;
        if (scopeMismatch && !lastError) {
            lastError = `Google Drive now syncs to a visible "${ROOT_FOLDER_NAME}" folder in My Drive. Please click Reconnect Google Drive to grant folder access.`;
        }

        return {
            configured: Boolean(this.getCredentials()),
            connected,
            needsReconnect,
            syncing: Boolean(this.activeSyncPromise),
            autoSync: this.isAutoSyncEnabled(),
            lastSyncAt: (this.store.get('googleDriveLastSyncAt') as number | undefined) ?? null,
            lastRestoreAt: (this.store.get('googleDriveLastRestoreAt') as number | undefined) ?? null,
            lastError,
            remoteModifiedTime: (this.store.get('googleDriveRemoteModifiedTime') as string | undefined) ?? null,
            folderName: ROOT_FOLDER_NAME,
            folderId,
            folderUrl,
            syncedFileCount: Object.keys(baseline.files).length,
        };
    }

    async startAuth(): Promise<GoogleDriveAuthStart> {
        const credentials = this.requireCredentials();

        if (this.oauthServer) {
            this.oauthServer.close();
            this.oauthServer = null;
        }

        this.authError = null;
        this.authSuccess = false;

        return new Promise<GoogleDriveAuthStart>((resolve, reject) => {
            let port = 0;
            const server = http.createServer(async (req, res) => {
                const reqUrl = new URL(req.url || '', `http://${req.headers.host || '127.0.0.1'}`);
                const code = reqUrl.searchParams.get('code');
                const error = reqUrl.searchParams.get('error');

                if (error) {
                    this.authError = `Google authorization failed: ${error}`;
                    res.writeHead(400, { 'Content-Type': 'text/html' });
                    res.end('<h1>Authorization Failed</h1><p>Google returned an error. You can close this tab now.</p>');
                    server.close();
                    this.oauthServer = null;
                    return;
                }

                if (!code) {
                    res.writeHead(400, { 'Content-Type': 'text/html' });
                    res.end('<h1>Authorization Failed</h1><p>No authorization code was received. You can close this tab now.</p>');
                    return;
                }

                try {
                    const tokenBody = new URLSearchParams({
                        code,
                        client_id: credentials.clientId,
                        client_secret: credentials.clientSecret,
                        redirect_uri: `http://127.0.0.1:${port}`,
                        grant_type: 'authorization_code',
                    });

                    const response = await fetch(TOKEN_URL, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: tokenBody,
                    });

                    const data = await parseGoogleResponse(response) as Record<string, unknown>;
                    if (!response.ok) {
                        throw new Error(`Token exchange failed: ${JSON.stringify(data)}`);
                    }

                    const previousTokens = this.getTokens();
                    const refreshToken = String(data.refresh_token || previousTokens?.refreshToken || '');
                    if (!refreshToken) {
                        throw new Error('Google did not return a refresh token. Please remove Diff & Commit from your Google Account permissions and try connecting again.');
                    }

                    this.saveTokens({
                        accessToken: String(data.access_token || ''),
                        refreshToken,
                        expiresAt: Date.now() + Math.max(0, Number(data.expires_in || 3600) - 60) * 1000,
                        scope: typeof data.scope === 'string' ? data.scope : DRIVE_FILE_SCOPE,
                        tokenType: typeof data.token_type === 'string' ? data.token_type : undefined,
                    });
                    this.store.delete('googleDriveLastError');
                    this.store.delete(NEEDS_RECONNECT_KEY);

                    this.authSuccess = true;
                    res.writeHead(200, { 'Content-Type': 'text/html' });
                    res.end('<h1>Authorization Successful!</h1><p>You have successfully connected Diff &amp; Commit to Google Drive. You can close this tab and return to the application.</p>');
                } catch (err) {
                    this.authError = (err as Error).message;
                    res.writeHead(500, { 'Content-Type': 'text/html' });
                    res.end(`<h1>Authorization Error</h1><p>${escapeHtml((err as Error).message)}</p>`);
                } finally {
                    server.close();
                    this.oauthServer = null;
                }
            });

            server.on('error', (err) => {
                reject(err);
            });

            server.listen(0, '127.0.0.1', () => {
                const address = server.address();
                const listeningPort = typeof address === 'string' ? 0 : address?.port || 0;
                if (!listeningPort) {
                    reject(new Error('Failed to obtain loopback server port.'));
                    return;
                }

                port = listeningPort;
                this.oauthServer = server;

                const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
                authUrl.searchParams.set('client_id', credentials.clientId);
                authUrl.searchParams.set('redirect_uri', `http://127.0.0.1:${port}`);
                authUrl.searchParams.set('response_type', 'code');
                authUrl.searchParams.set('scope', DRIVE_FILE_SCOPE);
                authUrl.searchParams.set('access_type', 'offline');
                authUrl.searchParams.set('prompt', 'consent');

                void shell.openExternal(authUrl.toString());

                resolve({
                    deviceCode: `loopback_${port}`,
                    userCode: 'Waiting for browser sign-in...',
                    verificationUrl: authUrl.toString(),
                    verificationUrlComplete: authUrl.toString(),
                    expiresIn: 300,
                    interval: 1,
                });
            });
        });
    }

    async pollAuth(_deviceCode: string): Promise<GoogleDriveSyncStatus | { pending: true; slowDown?: boolean }> {
        if (this.authError) {
            const err = this.authError;
            this.authError = null;
            throw new Error(err);
        }
        if (this.authSuccess) {
            this.authSuccess = false;
            const status = await this.getStatus();
            this.emitStatusChanged(status);
            return status;
        }
        return { pending: true };
    }

    scheduleAutoUpload(delayMs = 1500): void {
        if (!this.isAutoSyncEnabled() || !this.canSync()) return;

        if (this.activeSyncPromise) {
            this.pendingResyncAfterFlight = true;
            return;
        }

        if (this.pendingAutoSync) clearTimeout(this.pendingAutoSync);
        this.pendingAutoSync = setTimeout(() => {
            this.pendingAutoSync = null;
            void this.uploadSnapshot().catch((error) => {
                console.warn('[GoogleDrive] Auto sync failed:', error);
            });
        }, delayMs);
    }

    async flushPendingSync(timeoutMs = 10000): Promise<void> {
        if (!this.isAutoSyncEnabled() || !this.canSync()) return;

        const hasScheduled = Boolean(this.pendingAutoSync);
        if (this.pendingAutoSync) {
            clearTimeout(this.pendingAutoSync);
            this.pendingAutoSync = null;
        }

        if (!hasScheduled && !this.activeSyncPromise && !this.pendingResyncAfterFlight) {
            return;
        }

        const runFlush = async () => {
            if (this.activeSyncPromise) {
                await this.activeSyncPromise.catch(() => undefined);
            }
            if (hasScheduled || this.pendingResyncAfterFlight) {
                this.pendingResyncAfterFlight = false;
                await this.uploadSnapshot().catch((error) => {
                    console.warn('[GoogleDrive] Quit flush sync failed:', error);
                });
            }
        };

        await Promise.race([
            runFlush(),
            new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
        ]);
    }

    async openDriveFolder(): Promise<boolean> {
        const baseline = this.getBaseline();
        let folderId = baseline.rootFolderId;
        if (!folderId && this.canSync()) {
            const accessToken = await this.getAccessToken();
            folderId = await this.ensureRootFolder(accessToken, null);
            this.saveBaseline({ ...baseline, rootFolderId: folderId });
        }
        if (!folderId) return false;
        await shell.openExternal(`https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`);
        return true;
    }

    async syncIfStale(minIntervalMs = 30000): Promise<boolean> {
        if (!this.isAutoSyncEnabled() || !this.canSync()) return false;
        if (this.activeSyncPromise || this.pendingAutoSync) return false;
        const now = Date.now();
        if (now - this.lastFocusSyncAttemptAt < minIntervalMs) return false;
        this.lastFocusSyncAttemptAt = now;

        try {
            const { summary } = await this.runExclusiveSyncInternal(false);
            return summary.localFilesChanged;
        } catch (error) {
            console.warn('[GoogleDrive] Focus sync skipped:', error);
            return false;
        }
    }

    async restoreIfRemoteIsNewer(): Promise<boolean> {
        if (!this.isAutoSyncEnabled() || !this.canSync()) return false;
        this.lastFocusSyncAttemptAt = Date.now();
        const { summary } = await this.runExclusiveSyncInternal(false);
        return summary.localFilesChanged;
    }

    async uploadSnapshot(): Promise<GoogleDriveSyncStatus> {
        const { status } = await this.runExclusiveSyncInternal(false);
        return status;
    }

    async restoreSnapshot(): Promise<GoogleDriveSyncStatus> {
        const { status } = await this.runExclusiveSyncInternal(true);
        return status;
    }

    private async runExclusiveSyncInternal(forcePull: boolean): Promise<{
        status: GoogleDriveSyncStatus;
        summary: GoogleDriveSyncSummary;
    }> {
        if (this.activeSyncPromise) {
            if (!forcePull) {
                this.pendingResyncAfterFlight = true;
            }
            const status = await this.activeSyncPromise;
            return {
                status,
                summary: {
                    uploaded: 0,
                    downloaded: 0,
                    deletedLocal: 0,
                    deletedRemote: 0,
                    conflictsResolved: 0,
                    localFilesChanged: false,
                },
            };
        }

        let capturedSummary: GoogleDriveSyncSummary = {
            uploaded: 0,
            downloaded: 0,
            deletedLocal: 0,
            deletedRemote: 0,
            conflictsResolved: 0,
            localFilesChanged: false,
        };

        const promise = (async () => {
            try {
                const summary = await this.performSync({ forcePull });
                capturedSummary = summary;
                if (summary.localFilesChanged) {
                    this.callbacks.onFilesUpdated?.(summary);
                }
                const status = await this.getStatus();
                this.emitStatusChanged(status);
                return status;
            } finally {
                this.activeSyncPromise = null;
                if (this.pendingResyncAfterFlight && this.isAutoSyncEnabled() && this.canSync()) {
                    this.pendingResyncAfterFlight = false;
                    this.scheduleAutoUpload(500);
                }
            }
        })();

        this.activeSyncPromise = promise;
        this.emitStatusChanged(await this.getStatus());
        const status = await promise;
        return { status, summary: capturedSummary };
    }

    private async performSync({ forcePull }: { forcePull: boolean }): Promise<GoogleDriveSyncSummary> {
        const summary: GoogleDriveSyncSummary = {
            uploaded: 0,
            downloaded: 0,
            deletedLocal: 0,
            deletedRemote: 0,
            conflictsResolved: 0,
            localFilesChanged: false,
        };

        try {
            const accessToken = await this.getAccessToken();
            const baseline = this.getBaseline();
            const rootFolderId = await this.ensureRootFolder(accessToken, baseline.rootFolderId);

            if (baseline.rootFolderId && baseline.rootFolderId !== rootFolderId) {
                baseline.files = {};
            }
            baseline.rootFolderId = rootFolderId;

            const remoteTree = await this.scanRemoteTree(accessToken, rootFolderId);
            const localFiles = this.scanLocalFiles();

            if (forcePull && remoteTree.files.size === 0) {
                throw new Error(`No files were found in Google Drive folder "${ROOT_FOLDER_NAME}".`);
            }

            const folderCreationPromises = new Map<string, Promise<string>>();
            const ensureRepoFolderId = async (repoName: string): Promise<string> => {
                const existing = remoteTree.repoFolderIds.get(repoName);
                if (existing) return existing;
                const promiseKey = `repo:${repoName}`;
                const inFlight = folderCreationPromises.get(promiseKey);
                if (inFlight) return inFlight;

                const createdPromise = this.createDriveFolder(accessToken, repoName, rootFolderId).then((id) => {
                    remoteTree.repoFolderIds.set(repoName, id);
                    return id;
                });
                folderCreationPromises.set(promiseKey, createdPromise);
                return createdPromise;
            };

            const ensureProjectFolderId = async (repoName: string, projectName: string): Promise<string> => {
                const projKey = `${repoName}/${projectName}`;
                const existing = remoteTree.projectFolderIds.get(projKey);
                if (existing) return existing;
                const promiseKey = `project:${projKey}`;
                const inFlight = folderCreationPromises.get(promiseKey);
                if (inFlight) return inFlight;

                const createdPromise = (async () => {
                    const repoFolderId = await ensureRepoFolderId(repoName);
                    const id = await this.createDriveFolder(accessToken, projectName, repoFolderId);
                    remoteTree.projectFolderIds.set(projKey, id);
                    return id;
                })();
                folderCreationPromises.set(promiseKey, createdPromise);
                return createdPromise;
            };

            const nextBaselineFiles: Record<string, SyncBaselineEntry> = { ...baseline.files };
            const allKeys = new Set<string>([
                ...localFiles.keys(),
                ...remoteTree.files.keys(),
                ...Object.keys(baseline.files),
            ]);

            const keysToUpload: Array<{ key: string; local: LocalSyncFile; remoteFileId?: string }> = [];
            const keysToDownload: Array<{ key: string; remote: RemoteSyncFile }> = [];
            const keysToConflictMerge: Array<{ key: string; local: LocalSyncFile; remote: RemoteSyncFile }> = [];
            const keysToTrashRemote: Array<{ key: string; remote: RemoteSyncFile }> = [];
            const keysToDeleteLocal: Array<{ key: string; local: LocalSyncFile }> = [];

            for (const key of allKeys) {
                const local = localFiles.get(key) ?? null;
                const remote = remoteTree.files.get(key) ?? null;
                const base = baseline.files[key] ?? null;

                if (forcePull) {
                    if (remote) {
                        if (!local || local.md5 !== remote.md5) {
                            keysToDownload.push({ key, remote });
                        } else {
                            nextBaselineFiles[key] = {
                                md5: remote.md5,
                                driveFileId: remote.id,
                                syncedAt: Date.now(),
                            };
                        }
                    } else if (base && local && local.md5 === base.md5) {
                        keysToDeleteLocal.push({ key, local });
                    } else if (!local && !remote) {
                        delete nextBaselineFiles[key];
                    }
                    continue;
                }

                if (local && remote) {
                    if (local.md5 === remote.md5) {
                        nextBaselineFiles[key] = {
                            md5: local.md5,
                            driveFileId: remote.id,
                            syncedAt: Date.now(),
                        };
                    } else if (base && local.md5 === base.md5 && remote.md5 !== base.md5) {
                        keysToDownload.push({ key, remote });
                    } else if (base && remote.md5 === base.md5 && local.md5 !== base.md5) {
                        keysToUpload.push({ key, local, remoteFileId: remote.id });
                    } else {
                        keysToConflictMerge.push({ key, local, remote });
                    }
                } else if (local && !remote) {
                    if (base && local.md5 === base.md5) {
                        keysToDeleteLocal.push({ key, local });
                    } else {
                        keysToUpload.push({ key, local });
                    }
                } else if (!local && remote) {
                    if (base && remote.md5 === base.md5) {
                        keysToTrashRemote.push({ key, remote });
                    } else {
                        keysToDownload.push({ key, remote });
                    }
                } else {
                    delete nextBaselineFiles[key];
                }
            }

            // 1. Download remote additions & updates
            const touchedProjects = new Set<string>();
            await runWithConcurrency(keysToDownload, 5, async ({ key, remote }) => {
                const downloaded = await this.downloadDriveFile(accessToken, remote.id);
                this.writeLocalSyncedFile(remote, downloaded);
                if (remote.projectName) {
                    touchedProjects.add(`${remote.repoName}/${remote.projectName}`);
                }
                nextBaselineFiles[key] = {
                    md5: computeMd5(downloaded),
                    driveFileId: remote.id,
                    syncedAt: Date.now(),
                };
                summary.downloaded += 1;
                summary.localFilesChanged = true;
            });

            // 2. Resolve concurrent conflicts safely (preserve commits & backup losing content)
            const contentConflictBackupCommits = new Map<string, { content: string; timestamp: number }>();
            await runWithConcurrency(keysToConflictMerge, 4, async ({ key, local, remote }) => {
                const remoteBuffer = await this.downloadDriveFile(accessToken, remote.id);
                const localText = local.content.toString('utf-8');
                const remoteText = remoteBuffer.toString('utf-8');

                let resolvedBuffer: Buffer;
                let shouldWriteLocal = true;
                let shouldUploadRemote = true;

                if (local.kind === 'commits') {
                    resolvedBuffer = Buffer.from(mergeCommitsJson(localText, remoteText), 'utf-8');
                } else if (local.kind === 'graph') {
                    resolvedBuffer = Buffer.from(
                        mergeGraphJson(localText, remoteText, local.mtimeMs >= remote.modifiedTimeMs),
                        'utf-8'
                    );
                } else if (local.kind === 'metadata') {
                    resolvedBuffer = Buffer.from(mergeMetadataJson(localText, remoteText), 'utf-8');
                } else {
                    // Content conflict: keep newer text as current content, preserve older text as a backup commit
                    const localWins = local.mtimeMs >= remote.modifiedTimeMs;
                    const winner = localWins ? localText : remoteText;
                    const loser = localWins ? remoteText : localText;
                    resolvedBuffer = Buffer.from(winner, 'utf-8');
                    shouldWriteLocal = !localWins;
                    shouldUploadRemote = localWins;

                    if (loser.trim().length > 0 && loser !== winner && local.projectName) {
                        contentConflictBackupCommits.set(`${local.repoName}/${local.projectName}`, {
                            content: loser,
                            timestamp: Math.min(local.mtimeMs, remote.modifiedTimeMs) || Date.now(),
                        });
                    }
                }

                const resolvedMd5 = computeMd5(resolvedBuffer);
                if (shouldWriteLocal) {
                    this.writeLocalSyncedFile(remote, resolvedBuffer);
                    summary.localFilesChanged = true;
                }
                let finalDriveId = remote.id;
                if (shouldUploadRemote && resolvedMd5 !== remote.md5) {
                    finalDriveId = await this.uploadDriveFile(
                        accessToken,
                        resolvedBuffer,
                        local.fileName,
                        getMimeTypeForKind(local.kind),
                        remote.id,
                        undefined
                    );
                    summary.uploaded += 1;
                }

                nextBaselineFiles[key] = {
                    md5: resolvedMd5,
                    driveFileId: finalDriveId,
                    syncedAt: Date.now(),
                };
                summary.conflictsResolved += 1;
            });

            // Ensure downloaded projects have complete local structure (e.g. if user created content.md directly in Drive)
            for (const projectKey of touchedProjects) {
                const [repoName, projectName] = projectKey.split('/');
                this.ensureLocalProjectIntegrity(repoName, projectName);
            }

            // 3. Upload local additions & updates
            await runWithConcurrency(keysToUpload, 5, async ({ key, local, remoteFileId }) => {
                let parentFolderId: string | undefined;
                if (!remoteFileId) {
                    parentFolderId = local.projectName
                        ? await ensureProjectFolderId(local.repoName, local.projectName)
                        : await ensureRepoFolderId(local.repoName);
                }
                const uploadedId = await this.uploadDriveFile(
                    accessToken,
                    local.content,
                    local.fileName,
                    getMimeTypeForKind(local.kind),
                    remoteFileId,
                    parentFolderId
                );
                nextBaselineFiles[key] = {
                    md5: local.md5,
                    driveFileId: uploadedId,
                    syncedAt: Date.now(),
                };
                summary.uploaded += 1;
            });

            // 3b. Persist any conflict backup commits AFTER normal uploads so commits.json is patched cleanly
            for (const [projectKey, backup] of contentConflictBackupCommits.entries()) {
                const [repoName, projectName] = projectKey.split('/');
                const commitsKey = `${repoName}/${projectName}/commits.json`;
                const commitsLocalPath = this.resolveLocalPath(repoName, projectName, 'commits');
                const existingRaw = fs.existsSync(commitsLocalPath) ? fs.readFileSync(commitsLocalPath, 'utf-8') : '[]';
                const parsed = parseJsonSafe<unknown[]>(existingRaw, []);
                const commits = Array.isArray(parsed) ? [...parsed] : [];
                const backupId = `drive-conflict-${computeMd5(Buffer.from(backup.content, 'utf-8')).slice(0, 12)}`;
                const alreadySaved = commits.some(
                    (c) => c && typeof c === 'object' && (c as { id?: unknown }).id === backupId
                );
                if (!alreadySaved) {
                    const maxCommitNum = commits.reduce<number>((max, item) => {
                        const num = item && typeof item === 'object' ? (item as { commitNumber?: unknown }).commitNumber : 0;
                        return typeof num === 'number' ? Math.max(max, num) : max;
                    }, 0);
                    commits.push({
                        id: backupId,
                        commitNumber: maxCommitNum + 1,
                        content: backup.content,
                        timestamp: backup.timestamp,
                        summary: 'Conflict backup (Google Drive sync)',
                    });
                    const updatedBuf = Buffer.from(JSON.stringify(commits, null, 2), 'utf-8');
                    fs.mkdirSync(path.dirname(commitsLocalPath), { recursive: true });
                    fs.writeFileSync(commitsLocalPath, updatedBuf);
                    const existingRemoteId = nextBaselineFiles[commitsKey]?.driveFileId || remoteTree.files.get(commitsKey)?.id;
                    const parentId = existingRemoteId ? undefined : await ensureProjectFolderId(repoName, projectName);
                    const fileId = await this.uploadDriveFile(
                        accessToken,
                        updatedBuf,
                        'commits.json',
                        'application/json',
                        existingRemoteId,
                        parentId
                    );
                    nextBaselineFiles[commitsKey] = {
                        md5: computeMd5(updatedBuf),
                        driveFileId: fileId,
                        syncedAt: Date.now(),
                    };
                    summary.uploaded += 1;
                    summary.localFilesChanged = true;
                }
            }

            // 4. Trash remote files deleted locally
            const trashedRemoteKeys = new Set<string>();
            await runWithConcurrency(keysToTrashRemote, 5, async ({ key, remote }) => {
                await this.trashDriveFile(accessToken, remote.id);
                delete nextBaselineFiles[key];
                trashedRemoteKeys.add(key);
                summary.deletedRemote += 1;
            });

            if (trashedRemoteKeys.size > 0) {
                await this.cleanupEmptyRemoteFolders(accessToken, remoteTree, nextBaselineFiles);
            }

            // 5. Delete local files removed remotely
            const deletedLocalProjects = new Set<string>();
            for (const { key, local } of keysToDeleteLocal) {
                try {
                    if (fs.existsSync(local.localPath)) {
                        fs.unlinkSync(local.localPath);
                    }
                    if (local.projectName) {
                        deletedLocalProjects.add(`${local.repoName}/${local.projectName}`);
                    }
                    delete nextBaselineFiles[key];
                    summary.deletedLocal += 1;
                    summary.localFilesChanged = true;
                } catch (err) {
                    console.warn('[GoogleDrive] Failed to remove locally deleted file:', local.localPath, err);
                }
            }

            if (deletedLocalProjects.size > 0) {
                this.cleanupEmptyLocalFolders(deletedLocalProjects);
            }

            // Persist baseline & timestamps
            this.saveBaseline({
                version: 2,
                rootFolderId,
                files: nextBaselineFiles,
            });

            const now = Date.now();
            this.store.set('googleDriveLastSyncAt', now);
            if (forcePull || summary.downloaded > 0) {
                this.store.set('googleDriveLastRestoreAt', now);
            }
            const latestRemoteTime = this.computeLatestRemoteTime(remoteTree.files, summary.uploaded > 0 ? new Date(now).toISOString() : null);
            if (latestRemoteTime) {
                this.store.set('googleDriveRemoteModifiedTime', latestRemoteTime);
            }
            this.store.delete('googleDriveLastError');
            this.store.delete(NEEDS_RECONNECT_KEY);

            return summary;
        } catch (error) {
            const message = (error as Error).message || 'Google Drive sync failed.';
            this.store.set('googleDriveLastError', message);
            if (error instanceof AuthReconnectError) {
                this.store.set(NEEDS_RECONNECT_KEY, true);
            }
            this.emitStatusChanged(await this.getStatus());
            throw error;
        }
    }

    private computeLatestRemoteTime(remoteFiles: Map<string, RemoteSyncFile>, uploadedIso: string | null): string | null {
        let latestMs = uploadedIso ? Date.parse(uploadedIso) : 0;
        for (const file of remoteFiles.values()) {
            if (file.modifiedTimeMs > latestMs) {
                latestMs = file.modifiedTimeMs;
            }
        }
        return latestMs > 0 ? new Date(latestMs).toISOString() : null;
    }

    private emitStatusChanged(status: GoogleDriveSyncStatus): void {
        try {
            this.callbacks.onStatusChanged?.(status);
        } catch (error) {
            console.warn('[GoogleDrive] Status callback failed:', error);
        }
    }

    private getCredentials(): GoogleDriveCredentials | null {
        const clientId = this.store.get('googleDriveOAuthClientId') as string | undefined;
        const clientSecret = this.store.get('googleDriveOAuthClientSecret') as string | undefined;
        if (!clientId || !clientSecret) return null;
        try {
            return {
                clientId: decryptSecret(clientId),
                clientSecret: decryptSecret(clientSecret),
            };
        } catch (error) {
            console.error('[GoogleDrive] Failed to decrypt saved credentials:', error);
            return null;
        }
    }

    private requireCredentials(): GoogleDriveCredentials {
        const credentials = this.getCredentials();
        if (!credentials) {
            throw new Error('Google Drive OAuth credentials are not configured.');
        }
        return credentials;
    }

    private hasRequiredScope(tokens: GoogleDriveTokens | null): boolean {
        if (!tokens) return false;
        if (!tokens.scope) return false;
        const scopes = tokens.scope.split(/\s+/);
        return scopes.includes(DRIVE_FILE_SCOPE);
    }

    private canSync(): boolean {
        const tokens = this.getTokens();
        if (!tokens?.refreshToken) return false;
        if (this.store.get(NEEDS_RECONNECT_KEY) === true) return false;
        return this.hasRequiredScope(tokens);
    }

    private isAutoSyncEnabled(): boolean {
        return this.store.get('googleDriveAutoSyncEnabled') !== false;
    }

    private getTokens(): GoogleDriveTokens | null {
        const encrypted = this.store.get('googleDriveTokens') as string | undefined;
        if (!encrypted) return null;
        try {
            return JSON.parse(decryptSecret(encrypted)) as GoogleDriveTokens;
        } catch (error) {
            console.error('[GoogleDrive] Failed to decrypt saved tokens:', error);
            return null;
        }
    }

    private saveTokens(tokens: GoogleDriveTokens): void {
        this.store.set('googleDriveTokens', encryptSecret(JSON.stringify(tokens)));
    }

    private getBaseline(): SyncBaseline {
        const raw = this.store.get(SYNC_BASELINE_KEY) as SyncBaseline | undefined;
        if (raw && raw.version === 2 && raw.files && typeof raw.files === 'object') {
            return {
                version: 2,
                rootFolderId: typeof raw.rootFolderId === 'string' ? raw.rootFolderId : null,
                files: { ...raw.files },
            };
        }
        return { version: 2, rootFolderId: null, files: {} };
    }

    private saveBaseline(baseline: SyncBaseline): void {
        this.store.set(SYNC_BASELINE_KEY, baseline);
    }

    private async getAccessToken(): Promise<string> {
        const tokens = this.getTokens();
        if (!tokens?.refreshToken) {
            throw new AuthReconnectError('Google Drive is not connected.');
        }
        if (!this.hasRequiredScope(tokens)) {
            throw new AuthReconnectError(
                `Google Drive needs permission to access the visible "${ROOT_FOLDER_NAME}" folder. Please reconnect Google Drive.`
            );
        }
        if (tokens.accessToken && tokens.expiresAt > Date.now()) {
            return tokens.accessToken;
        }

        const credentials = this.requireCredentials();
        const body = new URLSearchParams({
            client_id: credentials.clientId,
            client_secret: credentials.clientSecret,
            refresh_token: tokens.refreshToken,
            grant_type: 'refresh_token',
        });
        const response = await fetch(TOKEN_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body,
        });
        const data = await parseGoogleResponse(response) as Record<string, unknown>;
        if (!response.ok) {
            const errorCode = typeof data?.error === 'string' ? data.error : '';
            if (errorCode === 'invalid_grant' || errorCode === 'unauthorized_client' || response.status === 401) {
                throw new AuthReconnectError(
                    'Google Drive session expired (invalid_grant). Click Reconnect Google Drive. Tip: Publish your OAuth app to Production in Google Cloud Console to prevent 7-day token expiry.'
                );
            }
            throw new Error(`Google token refresh failed: ${JSON.stringify(data)}`);
        }

        const updatedTokens: GoogleDriveTokens = {
            ...tokens,
            accessToken: String(data.access_token || ''),
            expiresAt: Date.now() + Math.max(0, Number(data.expires_in || 3600) - 60) * 1000,
            scope: typeof data.scope === 'string' ? data.scope : tokens.scope,
            tokenType: typeof data.token_type === 'string' ? data.token_type : tokens.tokenType,
        };
        this.saveTokens(updatedTokens);
        return updatedTokens.accessToken;
    }

    private async ensureRootFolder(accessToken: string, cachedFolderId: string | null): Promise<string> {
        if (cachedFolderId) {
            try {
                const checkRes = await fetchWithRetry(
                    `${DRIVE_FILES_URL}/${encodeURIComponent(cachedFolderId)}?fields=id,name,mimeType,trashed`,
                    { headers: { Authorization: `Bearer ${accessToken}` } }
                );
                if (checkRes.ok) {
                    const data = await parseGoogleResponse(checkRes) as DriveApiFile;
                    if (data?.id && !data.trashed && data.mimeType === DRIVE_FOLDER_MIME) {
                        return data.id;
                    }
                }
            } catch {
                // Fall through to folder search
            }
        }

        const params = new URLSearchParams({
            spaces: 'drive',
            fields: 'files(id,name,createdTime,trashed)',
            orderBy: 'createdTime asc',
            pageSize: '10',
            q: `mimeType='${DRIVE_FOLDER_MIME}' and name='${escapeDriveQueryValue(ROOT_FOLDER_NAME)}' and 'root' in parents and trashed=false`,
        });
        const listRes = await fetchWithRetry(`${DRIVE_FILES_URL}?${params.toString()}`, {
            headers: { Authorization: `Bearer ${accessToken}` },
        });
        const listData = await parseGoogleResponse(listRes) as { files?: DriveApiFile[] };
        if (!listRes.ok) {
            if (listRes.status === 401 || listRes.status === 403) {
                throw new AuthReconnectError(`Google Drive access denied (${listRes.status}). Please reconnect Google Drive.`);
            }
            throw new Error(`Google Drive folder lookup failed: ${JSON.stringify(listData)}`);
        }

        if (listData.files && listData.files.length > 0) {
            return listData.files[0].id;
        }

        return this.createDriveFolder(accessToken, ROOT_FOLDER_NAME, 'root');
    }

    private async createDriveFolder(accessToken: string, name: string, parentId: string): Promise<string> {
        const response = await fetchWithRetry(`${DRIVE_FILES_URL}?fields=id,name`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json; charset=UTF-8',
            },
            body: JSON.stringify({
                name,
                mimeType: DRIVE_FOLDER_MIME,
                parents: [parentId],
            }),
        });
        const data = await parseGoogleResponse(response) as DriveApiFile;
        if (!response.ok || !data?.id) {
            throw new Error(`Failed to create Google Drive folder "${name}": ${JSON.stringify(data)}`);
        }
        return data.id;
    }

    private async scanRemoteTree(accessToken: string, rootFolderId: string): Promise<{
        files: Map<string, RemoteSyncFile>;
        repoFolderIds: Map<string, string>;
        projectFolderIds: Map<string, string>;
    }> {
        const allItems: DriveApiFile[] = [];
        let pageToken: string | undefined;

        do {
            const params = new URLSearchParams({
                spaces: 'drive',
                fields: 'nextPageToken,files(id,name,parents,mimeType,modifiedTime,md5Checksum,trashed)',
                pageSize: '1000',
                q: 'trashed=false',
            });
            if (pageToken) {
                params.set('pageToken', pageToken);
            }
            const response = await fetchWithRetry(`${DRIVE_FILES_URL}?${params.toString()}`, {
                headers: { Authorization: `Bearer ${accessToken}` },
            });
            const data = await parseGoogleResponse(response) as {
                files?: DriveApiFile[];
                nextPageToken?: string;
            };
            if (!response.ok) {
                if (response.status === 401 || response.status === 403) {
                    throw new AuthReconnectError(`Google Drive access denied (${response.status}). Please reconnect Google Drive.`);
                }
                throw new Error(`Google Drive file listing failed: ${JSON.stringify(data)}`);
            }
            if (Array.isArray(data.files)) {
                allItems.push(...data.files);
            }
            pageToken = data.nextPageToken;
        } while (pageToken);

        const childrenByParent = new Map<string, DriveApiFile[]>();
        for (const item of allItems) {
            if (item.trashed || !Array.isArray(item.parents)) continue;
            for (const parentId of item.parents) {
                const list = childrenByParent.get(parentId);
                if (list) list.push(item);
                else childrenByParent.set(parentId, [item]);
            }
        }

        const files = new Map<string, RemoteSyncFile>();
        const repoFolderIds = new Map<string, string>();
        const projectFolderIds = new Map<string, string>();

        const repoChildren = childrenByParent.get(rootFolderId) ?? [];
        for (const repoEntry of repoChildren) {
            if (repoEntry.mimeType !== DRIVE_FOLDER_MIME) continue;
            const repoName = sanitizeFolderName(repoEntry.name);
            if (!repoFolderIds.has(repoName)) {
                repoFolderIds.set(repoName, repoEntry.id);
            }

            const repoItems = childrenByParent.get(repoEntry.id) ?? [];
            for (const item of repoItems) {
                if (item.mimeType === DRIVE_FOLDER_MIME) {
                    const projectName = sanitizeFolderName(item.name);
                    const projectKey = `${repoName}/${projectName}`;
                    if (!projectFolderIds.has(projectKey)) {
                        projectFolderIds.set(projectKey, item.id);
                    }

                    const projectItems = childrenByParent.get(item.id) ?? [];
                    for (const projFile of projectItems) {
                        if (projFile.mimeType === DRIVE_FOLDER_MIME) continue;
                        const parsed = parseSyncKey(`${repoName}/${projectName}/${projFile.name}`);
                        if (!parsed) continue;
                        const fileKey = `${repoName}/${projectName}/${parsed.fileName}`;
                        const modifiedTimeMs = projFile.modifiedTime ? Date.parse(projFile.modifiedTime) : 0;
                        const existing = files.get(fileKey);
                        if (!existing || modifiedTimeMs > existing.modifiedTimeMs) {
                            files.set(fileKey, {
                                key: fileKey,
                                repoName,
                                projectName,
                                kind: parsed.kind,
                                fileName: parsed.fileName,
                                id: projFile.id,
                                md5: projFile.md5Checksum || '',
                                modifiedTime: projFile.modifiedTime || null,
                                modifiedTimeMs: Number.isNaN(modifiedTimeMs) ? 0 : modifiedTimeMs,
                            });
                        }
                    }
                } else if (item.name === GRAPH_FILE) {
                    const fileKey = `${repoName}/${GRAPH_FILE}`;
                    const modifiedTimeMs = item.modifiedTime ? Date.parse(item.modifiedTime) : 0;
                    const existing = files.get(fileKey);
                    if (!existing || modifiedTimeMs > existing.modifiedTimeMs) {
                        files.set(fileKey, {
                            key: fileKey,
                            repoName,
                            kind: 'graph',
                            fileName: GRAPH_FILE,
                            id: item.id,
                            md5: item.md5Checksum || '',
                            modifiedTime: item.modifiedTime || null,
                            modifiedTimeMs: Number.isNaN(modifiedTimeMs) ? 0 : modifiedTimeMs,
                        });
                    }
                }
            }
        }

        return { files, repoFolderIds, projectFolderIds };
    }

    private scanLocalFiles(): Map<string, LocalSyncFile> {
        const result = new Map<string, LocalSyncFile>();
        const reposRootPath = this.getReposRootPath();
        if (!fs.existsSync(reposRootPath)) return result;

        for (const repoEntry of fs.readdirSync(reposRootPath, { withFileTypes: true })) {
            if (!repoEntry.isDirectory() || repoEntry.name.startsWith('.')) continue;
            const repoPath = path.join(reposRootPath, repoEntry.name);
            if (hierarchyService.getNodeType(repoPath) !== 'repository') continue;
            const repoName = sanitizeFolderName(repoEntry.name);

            const graphPath = path.join(repoPath, this.options.diffCommitDir, GRAPH_FILE);
            if (fs.existsSync(graphPath)) {
                const content = fs.readFileSync(graphPath);
                const stats = fs.statSync(graphPath);
                const key = `${repoName}/${GRAPH_FILE}`;
                result.set(key, {
                    key,
                    repoName,
                    kind: 'graph',
                    fileName: GRAPH_FILE,
                    localPath: graphPath,
                    content,
                    md5: computeMd5(content),
                    mtimeMs: stats.mtimeMs,
                });
            }

            for (const projectEntry of fs.readdirSync(repoPath, { withFileTypes: true })) {
                if (!projectEntry.isDirectory() || projectEntry.name.startsWith('.')) continue;
                const projectPath = path.join(repoPath, projectEntry.name);
                const diffCommitPath = path.join(projectPath, this.options.diffCommitDir);
                if (!fs.existsSync(diffCommitPath)) continue;

                const projectName = sanitizeFolderName(projectEntry.name);
                const candidates: Array<{ kind: SyncFileKind; fileName: string; filePath: string }> = [
                    { kind: 'content', fileName: 'content.md', filePath: path.join(projectPath, this.options.projectContentFile) },
                    { kind: 'commits', fileName: 'commits.json', filePath: path.join(diffCommitPath, this.options.commitsFile) },
                    { kind: 'metadata', fileName: 'metadata.json', filePath: path.join(diffCommitPath, this.options.metadataFile) },
                ];

                for (const candidate of candidates) {
                    if (!fs.existsSync(candidate.filePath)) continue;
                    const content = fs.readFileSync(candidate.filePath);
                    const stats = fs.statSync(candidate.filePath);
                    const key = `${repoName}/${projectName}/${candidate.fileName}`;
                    result.set(key, {
                        key,
                        repoName,
                        projectName,
                        kind: candidate.kind,
                        fileName: candidate.fileName,
                        localPath: candidate.filePath,
                        content,
                        md5: computeMd5(content),
                        mtimeMs: stats.mtimeMs,
                    });
                }
            }
        }

        return result;
    }

    private resolveLocalPath(repoName: string, projectName: string | undefined, kind: SyncFileKind): string {
        const reposRootPath = this.getReposRootPath();
        const safeRepo = sanitizeFolderName(repoName);
        const repoPath = path.join(reposRootPath, safeRepo);

        if (kind === 'graph') {
            return path.join(repoPath, this.options.diffCommitDir, GRAPH_FILE);
        }

        const safeProject = sanitizeFolderName(projectName || 'Untitled');
        const projectPath = path.join(repoPath, safeProject);
        if (kind === 'content') {
            return path.join(projectPath, this.options.projectContentFile);
        }
        if (kind === 'commits') {
            return path.join(projectPath, this.options.diffCommitDir, this.options.commitsFile);
        }
        return path.join(projectPath, this.options.diffCommitDir, this.options.metadataFile);
    }

    private writeLocalSyncedFile(remote: RemoteSyncFile, content: Buffer): void {
        const reposRootPath = this.getReposRootPath();
        const safeRepo = sanitizeFolderName(remote.repoName);
        const repoPath = path.join(reposRootPath, safeRepo);
        fs.mkdirSync(repoPath, { recursive: true });

        if (hierarchyService.getNodeType(repoPath) !== 'repository') {
            hierarchyService.writeHierarchyMeta(repoPath, {
                type: 'repository',
                createdAt: Date.now(),
                name: safeRepo,
            });
        }

        if (remote.projectName) {
            const safeProject = sanitizeFolderName(remote.projectName);
            const projectPath = path.join(repoPath, safeProject);
            const diffCommitPath = path.join(projectPath, this.options.diffCommitDir);
            fs.mkdirSync(diffCommitPath, { recursive: true });
            if (hierarchyService.getNodeType(projectPath) !== 'project') {
                hierarchyService.writeHierarchyMeta(projectPath, {
                    type: 'project',
                    createdAt: Date.now(),
                    name: safeProject,
                });
            }
        }

        const localPath = this.resolveLocalPath(remote.repoName, remote.projectName, remote.kind);
        fs.mkdirSync(path.dirname(localPath), { recursive: true });
        fs.writeFileSync(localPath, content);
    }

    private ensureLocalProjectIntegrity(repoName: string, projectName: string): void {
        const reposRootPath = this.getReposRootPath();
        const repoPath = path.join(reposRootPath, sanitizeFolderName(repoName));
        const projectPath = path.join(repoPath, sanitizeFolderName(projectName));
        const diffCommitPath = path.join(projectPath, this.options.diffCommitDir);
        fs.mkdirSync(diffCommitPath, { recursive: true });

        const contentPath = path.join(projectPath, this.options.projectContentFile);
        if (!fs.existsSync(contentPath)) {
            fs.writeFileSync(contentPath, '', 'utf-8');
        }
        const commitsPath = path.join(diffCommitPath, this.options.commitsFile);
        if (!fs.existsSync(commitsPath)) {
            fs.writeFileSync(commitsPath, '[]', 'utf-8');
        }
        const metadataPath = path.join(diffCommitPath, this.options.metadataFile);
        if (!fs.existsSync(metadataPath)) {
            fs.writeFileSync(
                metadataPath,
                JSON.stringify({ createdAt: Date.now(), id: crypto.randomUUID() }, null, 2),
                'utf-8'
            );
        }
    }

    private cleanupEmptyLocalFolders(projectKeys: Set<string>): void {
        const reposRootPath = this.getReposRootPath();
        const touchedRepos = new Set<string>();

        for (const projectKey of projectKeys) {
            const [repoName, projectName] = projectKey.split('/');
            touchedRepos.add(repoName);
            const projectPath = path.join(reposRootPath, sanitizeFolderName(repoName), sanitizeFolderName(projectName));
            if (!fs.existsSync(projectPath)) continue;

            const hasContent = fs.existsSync(path.join(projectPath, this.options.projectContentFile));
            const hasCommits = fs.existsSync(path.join(projectPath, this.options.diffCommitDir, this.options.commitsFile));
            if (!hasContent && !hasCommits) {
                try {
                    fs.rmSync(projectPath, { recursive: true, force: true });
                } catch (err) {
                    console.warn('[GoogleDrive] Failed to clean empty local project folder:', projectPath, err);
                }
            }
        }

        for (const repoName of touchedRepos) {
            if (repoName === 'Default') continue;
            const repoPath = path.join(reposRootPath, sanitizeFolderName(repoName));
            if (!fs.existsSync(repoPath)) continue;
            const hasProjects = fs
                .readdirSync(repoPath, { withFileTypes: true })
                .some((entry) => entry.isDirectory() && !entry.name.startsWith('.'));
            const hasGraph = fs.existsSync(path.join(repoPath, this.options.diffCommitDir, GRAPH_FILE));
            if (!hasProjects && !hasGraph) {
                try {
                    fs.rmSync(repoPath, { recursive: true, force: true });
                } catch (err) {
                    console.warn('[GoogleDrive] Failed to clean empty local repo folder:', repoPath, err);
                }
            }
        }
    }

    private async cleanupEmptyRemoteFolders(
        accessToken: string,
        remoteTree: {
            repoFolderIds: Map<string, string>;
            projectFolderIds: Map<string, string>;
        },
        remainingBaseline: Record<string, SyncBaselineEntry>
    ): Promise<void> {
        const remainingKeys = Object.keys(remainingBaseline);

        for (const [projectKey, folderId] of remoteTree.projectFolderIds.entries()) {
            const prefix = `${projectKey}/`;
            const hasFiles = remainingKeys.some((k) => k.startsWith(prefix));
            if (!hasFiles) {
                await this.trashDriveFile(accessToken, folderId).catch(() => undefined);
            }
        }

        for (const [repoName, folderId] of remoteTree.repoFolderIds.entries()) {
            const prefix = `${repoName}/`;
            const hasFiles = remainingKeys.some((k) => k.startsWith(prefix));
            if (!hasFiles) {
                await this.trashDriveFile(accessToken, folderId).catch(() => undefined);
            }
        }
    }

    private async downloadDriveFile(accessToken: string, fileId: string): Promise<Buffer> {
        const response = await fetchWithRetry(
            `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?alt=media`,
            { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (!response.ok) {
            const detail = await parseGoogleResponse(response);
            throw new Error(`Google Drive download failed: ${JSON.stringify(detail)}`);
        }
        const arrayBuffer = await response.arrayBuffer();
        return Buffer.from(arrayBuffer);
    }

    private async uploadDriveFile(
        accessToken: string,
        content: Buffer,
        fileName: string,
        mimeType: string,
        fileId: string | undefined,
        parentFolderId: string | undefined
    ): Promise<string> {
        const boundary = `diff_commit_${Date.now()}_${Math.random().toString(16).slice(2)}`;
        const metadata: Record<string, unknown> = {
            name: fileName,
            mimeType,
        };
        if (!fileId && parentFolderId) {
            metadata.parents = [parentFolderId];
        }

        const headerPart = Buffer.from(
            [
                `--${boundary}`,
                'Content-Type: application/json; charset=UTF-8',
                '',
                JSON.stringify(metadata),
                `--${boundary}`,
                `Content-Type: ${mimeType}; charset=UTF-8`,
                '',
                '',
            ].join('\r\n'),
            'utf-8'
        );
        const footerPart = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf-8');
        const body = Buffer.concat([headerPart, content, footerPart]);

        const url = fileId
            ? `${DRIVE_UPLOAD_URL}/${encodeURIComponent(fileId)}?uploadType=multipart&fields=id,modifiedTime,md5Checksum`
            : `${DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id,modifiedTime,md5Checksum`;

        const response = await fetchWithRetry(url, {
            method: fileId ? 'PATCH' : 'POST',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': `multipart/related; boundary=${boundary}`,
            },
            body,
        });
        const data = await parseGoogleResponse(response) as DriveApiFile;
        if (!response.ok || !data?.id) {
            throw new Error(`Google Drive upload failed for "${fileName}": ${JSON.stringify(data)}`);
        }
        return data.id;
    }

    private async trashDriveFile(accessToken: string, fileId: string): Promise<void> {
        const response = await fetchWithRetry(`${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}`, {
            method: 'PATCH',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json; charset=UTF-8',
            },
            body: JSON.stringify({ trashed: true }),
        });
        if (!response.ok && response.status !== 404) {
            const detail = await parseGoogleResponse(response);
            throw new Error(`Failed to remove file from Google Drive: ${JSON.stringify(detail)}`);
        }
    }
}
