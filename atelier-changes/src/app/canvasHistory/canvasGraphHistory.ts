import type { CanvasTextBox } from '../canvasDoodle';
import type { CanvasNode, Connection, NodeGroup } from '../../types';
import { isGeneratingUiOnlyNodeDiff, isProgressOnlyNodeChange } from '../../utils/nodesStructuralVersion';

/** Graph snapshot only — viewport stays out of `{nodes, edges}`. */
export type CanvasGraphSnapshot = {
    nodes: CanvasNode[];
    connections: Connection[];
    groups: NodeGroup[];
    textBoxes: CanvasTextBox[];
};

export function isIgnorableNodesChange(prev: CanvasNode[], next: CanvasNode[]): boolean {
    if (prev === next) return true;
    if (prev.length !== next.length) return false;
    for (let i = 0; i < prev.length; i++) {
        const a = prev[i], b = next[i];
        if (a === b) continue;
        if (a.id !== b.id) return false;
        if (isGeneratingUiOnlyNodeDiff(a, b) || isProgressOnlyNodeChange(a, b)) continue;
        // TextNode resolves defaults after mounting. A first hydration isn't an edit.
        if (a.type === 'text-node' && b.type === a.type &&
            a.settings?.textNodeHasImageInput === undefined && b.settings?.textNodeHasImageInput !== undefined) {
            const fields = { ...a.settings, textNodeHasImageInput:b.settings?.textNodeHasImageInput,
                textNodeChatModel:a.settings?.textNodeChatModel ?? b.settings?.textNodeChatModel,
                textNodeWebSearchEnabled:a.settings?.textNodeWebSearchEnabled ?? b.settings?.textNodeWebSearchEnabled };
            if (isGeneratingUiOnlyNodeDiff({...a,settings:fields},b)) continue;
        }
        return false;
    }
    return true;
}

function sameConnections(prev: Connection[], next: Connection[]): boolean {
    if (prev === next) return true;
    if (prev.length !== next.length) return false;
    for (let i = 0; i < prev.length; i++) {
        const a = prev[i], b = next[i];
        if (a === b) continue;
        if (a.id !== b.id || a.from !== b.from || a.to !== b.to || a.inputType !== b.inputType) return false;
        if (a.fromGroupId !== b.fromGroupId) return false;
        const left = a.fromGroupNodeIds, right = b.fromGroupNodeIds;
        if (left === right) continue;
        if (!left || !right || left.length !== right.length) return false;
        for (let j = 0; j < left.length; j++) if (left[j] !== right[j]) return false;
    }
    return true;
}

function sameGroups(prev: NodeGroup[], next: NodeGroup[]): boolean {
    if (prev === next) return true;
    if (prev.length !== next.length) return false;
    for (let i = 0; i < prev.length; i++) {
        const a = prev[i], b = next[i];
        if (a === b) continue;
        if (a.id !== b.id || a.name !== b.name || a.color !== b.color) return false;
        if (a.collapsed !== b.collapsed || a.stackMode !== b.stackMode) return false;
        if (a.collapsedX !== b.collapsedX || a.collapsedY !== b.collapsedY) return false;
        if (a.frameX !== b.frameX || a.frameY !== b.frameY || a.frameWidth !== b.frameWidth || a.frameHeight !== b.frameHeight) return false;
        if (a.nodeIds.length !== b.nodeIds.length) return false;
        for (let j = 0; j < a.nodeIds.length; j++) if (a.nodeIds[j] !== b.nodeIds[j]) return false;
    }
    return true;
}

function sameTextBoxes(prev: CanvasTextBox[], next: CanvasTextBox[]): boolean {
    if (prev === next) return true;
    if (prev.length !== next.length) return false;
    for (let i = 0; i < prev.length; i++) {
        const a = prev[i], b = next[i];
        if (a === b) continue;
        if (a.id !== b.id || a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height) return false;
        if (a.text !== b.text || a.fontSize !== b.fontSize || a.color !== b.color) return false;
        if (a.bold !== b.bold || a.italic !== b.italic || a.underline !== b.underline || a.strike !== b.strike) return false;
        if (a.align !== b.align || a.fontFamily !== b.fontFamily) return false;
    }
    return true;
}

export function isSameCanvasGraph(prev: CanvasGraphSnapshot, next: CanvasGraphSnapshot): boolean {
    return isIgnorableNodesChange(prev.nodes, next.nodes)
        && sameConnections(prev.connections, next.connections)
        && sameGroups(prev.groups, next.groups)
        && sameTextBoxes(prev.textBoxes, next.textBoxes);
}

export function graphLengthChanged(prev: CanvasGraphSnapshot, next: CanvasGraphSnapshot): boolean {
    return prev.nodes.length !== next.nodes.length
        || prev.connections.length !== next.connections.length
        || prev.groups.length !== next.groups.length
        || prev.textBoxes.length !== next.textBoxes.length;
}

/** 历史栈默认深度：20→12，长会话钉住的快照更少；仍够日常撤销。 */
export const CANVAS_GRAPH_HISTORY_MAX_SIZE = 12;

/** 超过此长度的 data: content 在「有可恢复引用」时不进历史，只留引用字段。 */
export const HISTORY_LARGE_DATA_URL_CHARS = 96 * 1024;

function isLargeDataUrl(value: unknown): value is string {
    return typeof value === 'string' && value.startsWith('data:') && value.length > HISTORY_LARGE_DATA_URL_CHARS;
}

/** 节点是否已有可从磁盘/远程恢复 content 的引用（有则历史可甩巨型 dataURL）。 */
export function nodeHasRecoverableMediaRef(node: CanvasNode): boolean {
    const settings = (node.settings || {}) as Record<string, unknown>;
    const pick = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : '');
    if (pick((node as { assetId?: string }).assetId)) return true;
    if (pick((node as { _contentAssetId?: string })._contentAssetId)) return true;
    if (pick((node as { _ossRemoteUrl?: string })._ossRemoteUrl)) return true;
    if (pick(settings._contentAssetId)) return true;
    if (pick(settings._localCacheAssetId)) return true;
    if (pick(settings._assetId)) return true;
    if (pick(settings._ossRemoteUrl)) return true;
    if (pick(settings._pendingRemoteResultUrl)) return true;
    if (pick(settings._localPreviewAssetId)) return true;
    const content = typeof node.content === 'string' ? node.content.trim() : '';
    if (content.startsWith('content_ref:')) return true;
    // 本地路径 / asset 协议：撤销后仍可按路径重挂
    if (content.startsWith('asset:') || content.startsWith('file:') || content.startsWith('local-asset:')) return true;
    if (/^[A-Za-z]:[\\/]/.test(content) || content.startsWith('/')) return true;
    return false;
}

function slimNodeContentForHistory(node: CanvasNode): CanvasNode {
    const content = node.content;
    if (!isLargeDataUrl(content) || !nodeHasRecoverableMediaRef(node)) {
        return { ...node, settings: node.settings ? { ...node.settings } : node.settings };
    }
    // 有 assetId / OSS / content_ref 等：历史只留引用，不钉住巨型 dataURL
    const next: CanvasNode = { ...node, content: undefined, settings: node.settings ? { ...node.settings } : node.settings };
    return next;
}

/** push 时轻量克隆：数组/节点结构化拷贝；超大 dataURL 在可恢复时剥离。 */
export function cloneCanvasGraphSnapshotForHistory(state: CanvasGraphSnapshot): CanvasGraphSnapshot {
    return {
        nodes: state.nodes.map(slimNodeContentForHistory),
        connections: state.connections.map((c) => ({
            ...c,
            fromGroupNodeIds: c.fromGroupNodeIds ? [...c.fromGroupNodeIds] : c.fromGroupNodeIds,
        })),
        groups: state.groups.map((g) => ({ ...g, nodeIds: [...g.nodeIds] })),
        textBoxes: state.textBoxes.map((t) => ({ ...t })),
    };
}

/** Snapshot stack: truncate redo, cap at maxSize, canUndo when index > 0. */
export class CanvasGraphHistoryStack {
    private entries: { state: CanvasGraphSnapshot; timestamp: number }[] = [];
    private index = -1;

    constructor(private readonly maxSize = CANVAS_GRAPH_HISTORY_MAX_SIZE) {}

    reset(state: CanvasGraphSnapshot): void {
        this.entries = [{ state: cloneCanvasGraphSnapshotForHistory(state), timestamp: Date.now() }];
        this.index = 0;
    }

    push(state: CanvasGraphSnapshot): boolean {
        const cloned = cloneCanvasGraphSnapshotForHistory(state);
        const current = this.entries[this.index]?.state;
        if (current && isSameCanvasGraph(current, cloned)) return false;
        this.entries = this.entries.slice(0, this.index + 1);
        this.entries.push({ state: cloned, timestamp: Date.now() });
        if (this.entries.length > this.maxSize) this.entries = this.entries.slice(-this.maxSize);
        this.index = this.entries.length - 1;
        return true;
    }

    get canUndo(): boolean { return this.index > 0; }
    get canRedo(): boolean { return this.index < this.entries.length - 1; }
    get size(): number { return this.entries.length; }
    get currentIndex(): number { return this.index; }

    undo(): CanvasGraphSnapshot | null {
        if (!this.canUndo) return null;
        this.index -= 1;
        return this.entries[this.index]?.state ?? null;
    }

    redo(): CanvasGraphSnapshot | null {
        if (!this.canRedo) return null;
        this.index += 1;
        return this.entries[this.index]?.state ?? null;
    }

    peek(): CanvasGraphSnapshot | null {
        return this.entries[this.index]?.state ?? null;
    }
}
