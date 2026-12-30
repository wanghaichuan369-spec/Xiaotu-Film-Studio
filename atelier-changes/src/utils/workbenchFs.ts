/** Browser File System Access adapter for the desktop host's private project directory. */
type FsKind = 'file' | 'directory';
type FileInfo = { kind: FsKind; size: number; mtime: number };
type DirectoryEntry = { kind: FsKind; name: string };
type ReadOperation = 'stat' | 'list' | 'read';
type WriteOperation = 'mkdir' | 'touch' | 'write' | 'delete';

const ROOT = 'Atelier';
const CONFIG = 'qiaodoumayi_cache_directory_config';
const binaryHeaders = { 'Content-Type': 'application/octet-stream' };
const safeTypes: Record<string, string> = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
    avif: 'image/avif', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
    mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', flac: 'audio/flac', ogg: 'audio/ogg',
    'x-wav': 'audio/wav', wave: 'audio/wav', quicktime: 'video/quicktime',
    mpeg: 'audio/mpeg', 'x-m4a': 'audio/mp4', 'x-m4v': 'video/mp4',
    glb: 'model/gltf-binary', json: 'application/json', md: 'text/markdown', txt: 'text/plain',
};

function childPath(parent: string, name: string): string {
    if (!name || name === '.' || name === '..' || /[\\/\0]/.test(name)) {
        throw new TypeError('工作台文件名无效');
    }
    return parent + '/' + name;
}

function endpoint(path: string, op: ReadOperation | WriteOperation): string {
    return '/workbench/fs?op=' + op + '&path=' + encodeURIComponent(path);
}

async function checked(response: Response): Promise<Response> {
    if (response.ok) return response;
    const message = await response.json().then(data => data?.error).catch(() => '');
    const name = response.status === 404 ? 'NotFoundError'
        : response.status === 409 ? 'TypeMismatchError'
        : response.status === 403 ? 'NotAllowedError' : 'UnknownError';
    throw new DOMException(message || '工作台无法读写项目文件，请检查可用空间与文件权限。', name);
}

async function read(path: string, op: ReadOperation): Promise<Response> {
    return checked(await fetch(endpoint(path, op), { cache: 'no-store', credentials: 'same-origin' }));
}

async function write(path: string, op: WriteOperation, data?: Blob, recursive = false): Promise<void> {
    const url = endpoint(path, op) + (recursive ? '&recursive=1' : '');
    await checked(await fetch(url, {
        method: 'POST', credentials: 'same-origin', headers: binaryHeaders, body: data,
    }));
}

class Entry {
    readonly name: string;
    constructor(readonly path: string, readonly kind: FsKind) {
        this.name = path === ROOT ? '工作台' : path.slice(path.lastIndexOf('/') + 1);
    }
    async isSameEntry(other: FileSystemHandle): Promise<boolean> {
        return other instanceof Entry && this.kind === other.kind && this.path === other.path;
    }
    async queryPermission(): Promise<PermissionState> { return 'granted'; }
    async requestPermission(): Promise<PermissionState> { return 'granted'; }
}

class WorkbenchFile extends Entry {
    readonly kind = 'file' as const;
    constructor(path: string, private info?: FileInfo) { super(path, 'file'); }

    async getFile(): Promise<File> {
        const response = await read(this.path, 'read');
        const blob = await response.blob();
        const ext = this.name.split('.').pop()?.toLowerCase() || '';
        const modified = Date.parse(response.headers.get('last-modified') || '');
        return new File([blob], this.name, {
            type: safeTypes[ext] || blob.type || 'application/octet-stream',
            lastModified: this.info?.mtime ?? (Number.isFinite(modified) ? modified : Date.now()),
        });
    }

    async createWritable(options: FileSystemCreateWritableOptions = {}): Promise<FileSystemWritableFileStream> {
        let pending = options.keepExistingData ? await this.getFile() as Blob : new Blob();
        let cursor = 0;
        const path = this.path;
        function position(value: number | null | undefined): number {
            if (value == null || !Number.isSafeInteger(value) || value < 0) {
                throw new TypeError('工作台写入位置无效');
            }
            return value;
        }
        function resize(size: number) {
            if (size <= pending.size) pending = pending.slice(0, size);
            else pending = new Blob([pending, new Uint8Array(size - pending.size)]);
        }
        const stream = new WritableStream<FileSystemWriteChunkType>({
            write(chunk) {
                let data: BlobPart;
                if (typeof chunk === 'object' && !(chunk instanceof Blob) && 'type' in chunk) {
                    if (chunk.type === 'seek') {
                        cursor = position(chunk.position);
                        return;
                    }
                    if (chunk.type === 'truncate') {
                        const size = position(chunk.size);
                        resize(size);
                        cursor = Math.min(cursor, size);
                        return;
                    }
                    if (chunk.type !== 'write' || chunk.data == null) throw new TypeError('无效的写入操作');
                    if (chunk.position != null) cursor = position(chunk.position);
                    data = chunk.data;
                } else {
                    data = chunk;
                }
                const fragment = data instanceof Blob ? data : new Blob([data]);
                if (cursor > pending.size) resize(cursor);
                const end = cursor + fragment.size;
                pending = cursor === 0 && end >= pending.size ? fragment
                    : new Blob([pending.slice(0,cursor),fragment,pending.slice(end)]);
                cursor = end;
            },
            close: async () => {
                await write(path, 'write', pending);
                this.info = undefined;
                pending = new Blob();
            },
            abort: () => { pending = new Blob(); },
        });
        const enqueue = (chunk: FileSystemWriteChunkType) => {
            const writer = stream.getWriter();
            try { return writer.write(chunk); }
            finally { writer.releaseLock(); }
        };
        return Object.assign(stream, {
            write: enqueue,
            seek: (position: number) => enqueue({ type: 'seek', position }),
            truncate: (size: number) => enqueue({ type: 'truncate', size }),
        });
    }
}

class WorkbenchDirectory extends Entry {
    readonly kind = 'directory' as const;
    constructor(path: string) { super(path, 'directory'); }

    private async child(name: string, kind: FsKind, create = false): Promise<WorkbenchDirectory | WorkbenchFile> {
        const path = childPath(this.path, name);
        let info: FileInfo | undefined;
        if (create) {
            await write(path, kind === 'directory' ? 'mkdir' : 'touch');
        } else {
            info = await (await read(path, 'stat')).json() as FileInfo;
            if (info.kind !== kind) throw new DOMException('工作台文件类型不符', 'TypeMismatchError');
        }
        return kind === 'directory' ? new WorkbenchDirectory(path) : new WorkbenchFile(path, info);
    }

    async getDirectoryHandle(name: string, options: FileSystemGetDirectoryOptions = {}): Promise<FileSystemDirectoryHandle> {
        return await this.child(name, 'directory', options.create) as unknown as FileSystemDirectoryHandle;
    }
    async getFileHandle(name: string, options: FileSystemGetFileOptions = {}): Promise<FileSystemFileHandle> {
        return await this.child(name, 'file', options.create) as FileSystemFileHandle;
    }
    async removeEntry(name: string, options: FileSystemRemoveOptions = {}): Promise<void> {
        return write(childPath(this.path, name), 'delete', undefined, options.recursive);
    }
    async resolve(handle: FileSystemHandle): Promise<string[] | null> {
        if (!(handle instanceof Entry)) return null;
        if (this.path === handle.path) return [];
        return handle.path.startsWith(this.path + '/') ? handle.path.slice(this.path.length + 1).split('/') : null;
    }
    async *entries(): AsyncGenerator<[string, FileSystemHandle]> {
        const { entries }: { entries: DirectoryEntry[] } = await (await read(this.path, 'list')).json();
        for (const {name,kind} of entries) {
            const path = childPath(this.path, name);
            yield [name, kind === 'directory' ? new WorkbenchDirectory(path) : new WorkbenchFile(path)];
        }
    }
    async *keys() { for await (const [name] of this.entries()) yield name; }
    async *values() { for await (const [,handle] of this.entries()) yield handle; }
    [Symbol.asyncIterator]() { return this.entries(); }
}

let rootHandle: FileSystemDirectoryHandle | undefined;
export function getWorkbenchDirectory(): FileSystemDirectoryHandle | undefined {
    return rootHandle;
}

/** Relative URLs stay valid when the host starts a fresh loopback port. */
export function workbenchAssetUrl(fileName: string): string | null {
    if (!rootHandle || !fileName) return null;
    const parts = fileName.split('/');
    if (parts.some(p => !p || p === '.' || p === '..' || /[\\\0]/.test(p))) return null;
    return endpoint([ROOT, ...parts].join('/'), 'read');
}

/** Accept only media reads from the application's own cache, never arbitrary relative API routes. */
export function workbenchMediaKind(raw: unknown): 'image' | 'video' | 'audio' | null {
    if (typeof raw !== 'string' || !raw.includes('/workbench/fs?')) return null;
    const local = typeof window !== 'undefined' && raw.startsWith(window.location.origin + '/')
        ? raw.slice(window.location.origin.length) : raw;
    if (!/^\/workbench\/fs[?]op=(read|poster)&path=Atelier%2F/.test(local) || local.includes('#')) return null;
    const query = new URLSearchParams(local.slice(local.indexOf('?') + 1));
    if (query.getAll('op').length !== 1 || query.getAll('path').length !== 1) return null;
    const path = query.get('path') || '';
    if (!/^Atelier\/(images|thumbnails|videos|audio|local|other)\/[^/\\:\x00]+$/u.test(path)) return null;
    if (/\.(mp4|m4v|x-m4v|webm|mov|quicktime|avi|mkv|x-matroska|x-msvideo|mpeg-video)$/i.test(path)) {
        return query.get('op') === 'poster' ? 'image' : 'video';
    }
    if (query.get('op') === 'poster') return null;
    if (/\.(png|webp|jpe?g|gif|bmp|avif|heic|heif|tiff?)$/i.test(path)) return 'image';
    if (/\.(aac|m4a|x-m4a|m4b|mp3|mpeg|ogg|wav|wave|x-wav|flac|opus|aiff?|x-aiff)$/i.test(path)) return 'audio';
    return null;
}

export function workbenchPosterUrl(url: string): string {
    return workbenchMediaKind(url) === 'video' ? url.replace('?op=read&', '?op=poster&') : '';
}

export async function initializeWorkbenchFs(): Promise<void> {
    if (rootHandle) return;
    await write(ROOT, 'mkdir');
    const root = new WorkbenchDirectory(ROOT) as unknown as FileSystemDirectoryHandle;
    rootHandle = root;
    try {
        localStorage.setItem(CONFIG, JSON.stringify({enabled:true, directoryPath:root.name}));
        const { localCacheManager } = await import('../hooks/useCacheDirectory');
        await localCacheManager.setDirectoryHandle(root);
    } catch (error) {
        rootHandle = undefined;
        throw error;
    }
}
