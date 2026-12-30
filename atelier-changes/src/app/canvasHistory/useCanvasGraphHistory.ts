import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { CanvasTextBox } from '../canvasDoodle';
import type { CanvasNode, Connection, NodeGroup } from '../../types';
import { pruneGroupsAfterNodeDeletion } from '../../utils/pileCascade';
import {
    CANVAS_GRAPH_HISTORY_MAX_SIZE,
    CanvasGraphHistoryStack,
    graphLengthChanged,
    isSameCanvasGraph,
    type CanvasGraphSnapshot,
} from './canvasGraphHistory';

/** 与 CanvasGraphHistoryStack 默认一致：略降深度以减长会话钉内存（见 canvasGraphHistory 注释）。 */
const MAX_HISTORY_SIZE = CANVAS_GRAPH_HISTORY_MAX_SIZE;
const DEBOUNCE_MS = 1000;

type Ports = {
    nodes: CanvasNode[];
    connections: Connection[];
    groups: NodeGroup[];
    canvasTextBoxes: CanvasTextBox[];
    setNodes: Dispatch<SetStateAction<CanvasNode[]>>;
    setConnections: Dispatch<SetStateAction<Connection[]>>;
    setGroups: Dispatch<SetStateAction<NodeGroup[]>>;
    setCanvasTextBoxes: Dispatch<SetStateAction<CanvasTextBox[]>>;
    nodesRef: MutableRefObject<CanvasNode[]>;
    connectionsRef: MutableRefObject<Connection[]>;
    groupsRef: MutableRefObject<NodeGroup[]>;
    canvasTextBoxesRef: MutableRefObject<CanvasTextBox[]>;
    enabled?: boolean;
    revision?: string | null;
};

function snap(p: Ports): CanvasGraphSnapshot {
    return { nodes: p.nodes, connections: p.connections, groups: p.groups, textBoxes: p.canvasTextBoxes };
}

/**
 * Canvas history: `{nodes, edges}` 轻量克隆快照（超大 dataURL 有引用时剥离）、
 * 默认 12 步、1s debounce；增删立即 flush；apply 锁 + next-tick 解锁。
 */
export function useCanvasGraphHistory(ports: Ports) {
    const enabled = ports.enabled !== false;
    const stackRef = useRef(new CanvasGraphHistoryStack(MAX_HISTORY_SIZE));
    const liveRef = useRef(snap(ports));
    const applyingRef = useRef(false);
    const pendingRef = useRef<CanvasGraphSnapshot | null>(null);
    const timerRef = useRef<number | null>(null);
    const portsRef = useRef(ports);
    portsRef.current = ports;
    const [, bump] = useState(0);
    const refresh = useCallback(() => bump((n) => n + 1), []);

    const cancelTimer = useCallback(() => {
        if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
        }
    }, []);

    const pushNow = useCallback((state: CanvasGraphSnapshot) => {
        if (stackRef.current.push(state)) refresh();
    }, [refresh]);

    const flush = useCallback(() => {
        cancelTimer();
        const pending = pendingRef.current;
        pendingRef.current = null;
        if (pending) pushNow(pending);
    }, [cancelTimer, pushNow]);

    const schedule = useCallback((state: CanvasGraphSnapshot) => {
        const firstPendingEdit = !pendingRef.current;
        pendingRef.current = state;
        cancelTimer();
        // The undo button must also see an edit still waiting for its debounce.
        if (firstPendingEdit) refresh();
        timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            const pending = pendingRef.current;
            pendingRef.current = null;
            if (pending) pushNow(pending);
        }, DEBOUNCE_MS);
    }, [cancelTimer, pushNow, refresh]);

    const apply = useCallback((state: CanvasGraphSnapshot | null) => {
        if (!state) return;
        applyingRef.current = true;
        cancelTimer();
        pendingRef.current = null;
        liveRef.current = state;
        const p = portsRef.current;
        p.nodesRef.current = state.nodes;
        p.connectionsRef.current = state.connections;
        p.groupsRef.current = state.groups;
        p.canvasTextBoxesRef.current = state.textBoxes;
        p.setNodes(state.nodes);
        p.setConnections(state.connections);
        p.setGroups(state.groups);
        p.setCanvasTextBoxes(state.textBoxes);
        refresh();
        window.setTimeout(() => { applyingRef.current = false; }, 0);
    }, [cancelTimer, refresh]);

    const undo = useCallback(() => {
        if (!enabled || applyingRef.current) return false;
        flush();
        const state = stackRef.current.undo();
        if (!state) return false;
        apply(state);
        return true;
    }, [apply, enabled, flush]);

    const redo = useCallback(() => {
        if (!enabled || applyingRef.current) return false;
        flush();
        const state = stackRef.current.redo();
        if (!state) return false;
        apply(state);
        return true;
    }, [apply, enabled, flush]);

    useEffect(() => {
        const next = snap(ports);
        if (!enabled) {
            cancelTimer();
            pendingRef.current = null;
            liveRef.current = next;
            return;
        }
        const prev = liveRef.current;
        // Node commands flush nodes and links synchronously, then prune their groups.
        // Normalize that intermediate render so one undo restores the whole selection.
        if (prev.nodes.length > next.nodes.length && next.groups.length) {
            const remaining = new Set(next.nodes.map(n => n.id));
            const deleted = new Set(prev.nodes.filter(n => !remaining.has(n.id)).map(n => n.id));
            next.groups = pruneGroupsAfterNodeDeletion(next.groups, deleted);
        }
        liveRef.current = next;
        if (applyingRef.current || isSameCanvasGraph(prev, next)) return;
        const immediate = graphLengthChanged(prev, next);
        if (immediate) flush();
        schedule(next);
        if (immediate) flush();
    }, [cancelTimer, enabled, flush, ports.canvasTextBoxes, ports.connections, ports.groups, ports.nodes, schedule]);

    // Project open/clear: baseline = loaded graph, not the previous document.
    useEffect(() => {
        cancelTimer();
        pendingRef.current = null;
        if (!enabled) return;
        const next = snap(portsRef.current);
        liveRef.current = next;
        stackRef.current.reset(next);
        refresh();
    }, [cancelTimer, enabled, ports.revision, refresh]);

    useEffect(() => () => {
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    }, []);

    return {
        undo,
        redo,
        flush,
        canUndo: enabled && (stackRef.current.canUndo || pendingRef.current !== null),
        canRedo: enabled && !pendingRef.current && stackRef.current.canRedo,
    };
}
