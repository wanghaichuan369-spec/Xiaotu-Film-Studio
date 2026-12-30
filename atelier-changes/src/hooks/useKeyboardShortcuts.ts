/**
 * useKeyboardShortcuts - 键盘快捷键 Hook
 * 从 App.tsx 抽取的键盘快捷键逻辑
 */

import { useEffect, useRef } from 'react';
import { workbenchBlocked, workbenchDeleteBlocked } from './workbenchShortcutGuard';
import { useWorkbenchDeleteConfirm } from '../WorkbenchHistory';
import type { CanvasNode, Connection, NodeGroup } from '../types';
import { getNodeSizeCache } from './useEdgeSystem';
import { computeInheritedDuplicateNames } from '../utils/nodeCopyNaming';
import {
    prepareNodeForDuplicate,
    remapDuplicatedGenReferenceBindings,
} from '../utils/nodeDuplicate';
import { decideCanvasShortcutDeleteTarget } from '../app/keyboard/canvasShortcutDelete';
import { expandPileCopySelection, remapCopiedStackGroups } from '../utils/pileCascade';
import { readModZShortcut } from '../app/keyboard/keyboardEventPolicy';
import {
    getActiveVoiceNodeId,
    getVoiceStatus,
    isVoiceInputNodeType,
    shouldFinishVoiceHotkey,
    shouldStartVoiceHotkey,
    startVoiceRecording,
    stopVoiceRecording,
    VOICE_INPUT_LONG_PRESS_MS,
} from '../features/voiceInput';

interface CopiedData {
    nodes: CanvasNode[];
    connections: Connection[];
    groups?: NodeGroup[];
    timestamp: number;
}

interface UseKeyboardShortcutsParams {
    nodesRef: React.MutableRefObject<CanvasNode[]>;
    connectionsRef: React.MutableRefObject<Connection[]>;
    selectedNodeIdRef: React.MutableRefObject<string | null>;
    selectedNodeIdsRef: React.MutableRefObject<Set<string>>;
    // 【新增】选中连接线的ref
    selectedConnectionIdRef: React.MutableRefObject<string | null>;
    mousePosRef: React.MutableRefObject<{ x: number; y: number }>;
    deleteNode: (id: string) => void;
    /** 批量删除（单次 setState + 单次 blob 清理，本地缓存模式更流畅） */
    deleteNodes?: (ids: string[]) => void;
    setSelectedNodeId: (id: string | null) => void;
    setSelectedNodeIds: (ids: Set<string>) => void;
    // 【新增】选中连接线的setter
    setSelectedConnectionId: (id: string | null) => void;
    setNodes: React.Dispatch<React.SetStateAction<CanvasNode[]>>;
    setConnections: React.Dispatch<React.SetStateAction<Connection[]>>;
    setGroups?: React.Dispatch<React.SetStateAction<NodeGroup[]>>;
    onSave?: () => Promise<void>; // Ctrl+S 保存项目（以当前项目名保存到项目管理）
    /** 涂鸦工具：Ctrl+Z 撤回上一笔；返回 true 表示已消费 */
    tryConsumeUndoForDoodle?: () => boolean;
    onUndo?: () => void;
    onRedo?: () => void;
    /** 涂鸦工具激活时 V/B/E 切换子工具；返回 true 表示已消费 */
    tryConsumeDoodleSubToolKey?: (e: KeyboardEvent) => boolean;
    /** 当前选中的分组 id（含折叠叠卡） */
    selectedGroupIdRef?: React.MutableRefObject<string | null>;
    groupsRef?: React.MutableRefObject<NodeGroup[]>;
    /** Del：删除选中的折叠叠卡及其组内全部节点 */
    onDeleteCollapsedStackGroup?: (groupId: string) => void;
    onClearGroupSelection?: () => void;
    setSelectedGroupId?: React.Dispatch<React.SetStateAction<string | null>>;
}

export const useKeyboardShortcuts = ({
    nodesRef,
    connectionsRef,
    selectedNodeIdRef,
    selectedNodeIdsRef,
    // 【新增】选中连接线的ref
    selectedConnectionIdRef,
    mousePosRef,
    deleteNode,
    deleteNodes,
    setSelectedNodeId,
    setSelectedNodeIds,
    // 【新增】选中连接线的setter
    setSelectedConnectionId,
    setNodes,
    setConnections,
    setGroups,
    onSave,
    tryConsumeUndoForDoodle,
    onUndo,
    onRedo,
    tryConsumeDoodleSubToolKey,
    selectedGroupIdRef,
    groupsRef,
    onDeleteCollapsedStackGroup,
    onClearGroupSelection,
    setSelectedGroupId,
}: UseKeyboardShortcutsParams, policy: {
    enabled: boolean; canDelete: boolean; revision?: string | null;
} = { enabled: true, canDelete: true }) => {
    // 复制的节点数据
    const copiedNodesRef = useRef<CopiedData | null>(null);

    // Ctrl+S 保存项目到项目管理（以当前项目名）
    useEffect(() => {
        const handleSave = async (e: KeyboardEvent) => {
            // 仅响应 Ctrl/Cmd+S；不拦截 Ctrl+Shift+S（已取消该快捷键）
            if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 's') return;
            if (document.body.dataset.director3dControl === '1') {
                e.preventDefault();
                e.stopPropagation();
                return;
            }

            const target = e.target as HTMLElement;
            const isTextInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
            if (isTextInput) return;

            e.preventDefault();
            e.stopPropagation();

            if (onSave) {
                console.log('[Keyboard] Ctrl+S triggered, saving project...');
                await onSave();
            }
        };

        window.addEventListener('keydown', handleSave);
        return () => window.removeEventListener('keydown', handleSave);
    }, [onSave]);

    const askDelete = useWorkbenchDeleteConfirm(policy.enabled, policy.revision);
    // Respect the focused editor's history and any shortcut already consumed by a tool.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!policy.enabled || !/^[zy]$/i.test(e.key) || !(e.ctrlKey || e.metaKey) || workbenchBlocked(e)) return;
            const action = (e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'y')
                ? 'redo' : readModZShortcut(e);
            if (!action) return;
            e.preventDefault();
            e.stopPropagation();
            if (action === 'undo') {
                if (!tryConsumeUndoForDoodle?.()) onUndo?.();
            } else onRedo?.();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [policy.enabled, onRedo, onUndo, tryConsumeUndoForDoodle]);

    useEffect(() => {
        const onDelete = (e: KeyboardEvent) => {
            if (!policy.enabled || !policy.canDelete || !['Delete','Del','Backspace'].includes(e.key) ||
                workbenchDeleteBlocked(e)) return;

            const edge = selectedConnectionIdRef.current;
            const groupId = selectedGroupIdRef?.current;
            const group = groupsRef?.current.find(g => g.id === groupId);
            const primary = selectedNodeIdRef.current;
            const selected = selectedNodeIdsRef.current;
            const target = decideCanvasShortcutDeleteTarget({
                selectedConnectionId: edge,
                selectedGroupId: groupId || null,
                canDeleteCollapsedStack: Boolean(onDeleteCollapsedStackGroup && groupsRef),
                groupIsCollapsedStackCard: Boolean(group?.collapsed && group.stackMode === 'card'),
                // The primary node may still be set after extending a selection.
                selectedNodeId: selected.size > 1 ? null : primary,
                selectedNodeIdsCount: selected.size,
            });
            if (target === 'none') return;
            e.preventDefault();
            e.stopPropagation();
            if (target === 'connection') {
                setConnections(previous => previous.filter(c => c.id !== edge));
                setSelectedConnectionId(null);
                return;
            }
            const ids = target === 'collapsed-stack' ? [...(group?.nodeIds || [])]
                : target === 'primary-node' && primary ? [primary] : [...selected];
            if (!ids.length) return;
            const idSet = new Set(ids);
            const links = connectionsRef.current.filter(c => idSet.has(c.from) || idSet.has(c.to)).length;
            askDelete(ids.length, links, () => {
                // A project change or a refreshed selection invalidates the confirmation.
                if (selectedConnectionIdRef.current !== edge || selectedGroupIdRef?.current !== groupId ||
                    selectedNodeIdRef.current !== primary) return;
                if (target === 'collapsed-stack' && groupId) {
                    const stack = groupsRef?.current.find(g => g.id === groupId);
                    if (!stack?.collapsed || stack.stackMode !== 'card' ||
                        stack.nodeIds.length !== ids.length || !stack.nodeIds.every(id => idSet.has(id))) return;
                    onDeleteCollapsedStackGroup?.(groupId);
                    onClearGroupSelection?.();
                } else if (target === 'primary-node' && primary) {
                    deleteNode(primary);
                    setSelectedNodeId(null);
                } else {
                    const current = selectedNodeIdsRef.current;
                    if (current.size !== ids.length || !ids.every(id => current.has(id))) return;
                    if (deleteNodes) deleteNodes(ids);
                    else ids.forEach(deleteNode);
                    setSelectedNodeIds(new Set());
                }
            });
        };
        window.addEventListener('keydown', onDelete);
        return () => window.removeEventListener('keydown', onDelete);
    }, [policy.enabled, policy.canDelete, askDelete, deleteNode, deleteNodes, connectionsRef, selectedNodeIdRef,
        selectedNodeIdsRef, selectedConnectionIdRef, selectedGroupIdRef, groupsRef, onDeleteCollapsedStackGroup,
        onClearGroupSelection, setSelectedNodeId, setSelectedNodeIds, setSelectedConnectionId, setConnections]);

    // 语音输入：录音中再按 V 完成；空白处长按 V 开始。涂鸦工具占用 V 时不抢。
    useEffect(() => {
        let pressTimer: ReturnType<typeof setTimeout> | null = null;
        const clearPress = () => {
            if (pressTimer) {
                clearTimeout(pressTimer);
                pressTimer = null;
            }
        };
        const resolveVoiceNodeId = () => {
            const activeId = getActiveVoiceNodeId();
            if (activeId) return activeId;
            return selectedNodeIdRef.current;
        };
        const onKeyDown = (e: KeyboardEvent) => {
            const voiceNodeId = resolveVoiceNodeId();
            const voiceStatus = voiceNodeId ? getVoiceStatus(voiceNodeId) : 'idle';
            if (voiceStatus === 'recording' && shouldFinishVoiceHotkey(e)) {
                e.preventDefault();
                e.stopPropagation();
                stopVoiceRecording(voiceNodeId);
                return;
            }
            if (voiceStatus === 'processing' && shouldFinishVoiceHotkey(e)) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }

            const target = e.target as HTMLElement;
            const isTextInput =
                target.tagName === 'INPUT' ||
                target.tagName === 'TEXTAREA' ||
                target.tagName === 'SELECT' ||
                !!target.closest('dialog[open]') ||
                target.isContentEditable;
            if (isTextInput) return;
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.repeat) return;
            const raw = e.key;
            if (!raw || raw.length !== 1) return;
            const k = raw.toLowerCase();
            if (k !== 'v' && k !== 'b' && k !== 'e') return;
            if (tryConsumeDoodleSubToolKey?.(e)) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            if (k === 'v' && shouldStartVoiceHotkey(e)) {
                const selectedId = selectedNodeIdRef.current;
                const selected = selectedId
                    ? nodesRef.current.find((n) => n.id === selectedId)
                    : undefined;
                if (selected && isVoiceInputNodeType(selected.type)) {
                    clearPress();
                    pressTimer = setTimeout(() => {
                        pressTimer = null;
                        startVoiceRecording(selected.id);
                    }, VOICE_INPUT_LONG_PRESS_MS);
                }
            }
        };
        const onKeyUp = (e: KeyboardEvent) => {
            if (e.key.toLowerCase() === 'v') clearPress();
        };
        window.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('keyup', onKeyUp, true);
        return () => {
            clearPress();
            window.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('keyup', onKeyUp, true);
        };
    }, [nodesRef, selectedNodeIdRef, tryConsumeDoodleSubToolKey]);

    // Ctrl+C 复制节点
    useEffect(() => {
        const hasTextInputSelection = (target: HTMLElement): boolean => {
            if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
                const start = target.selectionStart;
                const end = target.selectionEnd;
                if (start != null && end != null && start !== end) return true;
            }
            if (target.isContentEditable) {
                const sel = window.getSelection();
                if (sel && sel.toString().trim()) return true;
            }
            return false;
        };

        const isInChatCopyZone = (target: HTMLElement): boolean =>
            !!target.closest('[data-chat-copy-zone]');

        const handleCopy = (e: KeyboardEvent) => {
            if (!((e.ctrlKey || e.metaKey) && e.key === 'c')) return;
            
            // 只要当前有选中的文本（例如对话框/面板里的文字），优先使用浏览器默认复制行为
            // 否则全局节点复制会“吃掉” Ctrl+C，导致无法复制 UI 文本
            const selection = window.getSelection();
            if (selection && selection.toString().trim()) return;

            const target = e.target as HTMLElement;
            const isTextInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;

            // Chat 面板内无选区时不触发节点复制（Mac Electron 下由 ChatPanel 处理复制）
            if (isInChatCopyZone(target)) return;
            
            // 文本输入框/可编辑区有选区时保留系统复制
            if (isTextInput) {
                if (hasTextInputSelection(target)) return;
                e.preventDefault();
                return;
            }
            
            // 获取选中的节点；选中叠卡时把隐藏成员一并复制
            const currentSelectedId = selectedNodeIdRef.current;
            const currentSelectedIds = selectedNodeIdsRef.current;
            const selectedIds = currentSelectedId 
                ? [currentSelectedId] 
                : (currentSelectedIds && currentSelectedIds.size > 0 ? Array.from(currentSelectedIds) : []);
            const copyPlan = expandPileCopySelection({
                groups: groupsRef?.current,
                selectedNodeIds: selectedIds,
                selectedGroupId: selectedGroupIdRef?.current,
            });
            
            if (copyPlan.nodeIds.length > 0) {
                e.preventDefault();
                e.stopPropagation();
                
                const selectedNodes = nodesRef.current.filter(n => copyPlan.nodeIds.includes(n.id));
                const relatedConnections = connectionsRef.current.filter(c => 
                    copyPlan.nodeIds.includes(c.from) || copyPlan.nodeIds.includes(c.to)
                );
                
                // 只保存选中节点之间的连接
                const internalConnections = relatedConnections.filter(c => 
                    copyPlan.nodeIds.includes(c.from) && copyPlan.nodeIds.includes(c.to)
                );
                
                // 复制节点时，从缓存或DOM获取实际尺寸（确保复制的是当前显示的尺寸）
                const nodesWithActualSize = selectedNodes.map((n) => {
                    let width = n.width;
                    let height = n.height;

                    const cachedSize = getNodeSizeCache(n.id);
                    if (cachedSize) {
                        width = cachedSize.width;
                        height = cachedSize.height;
                    } else {
                        const el = document.querySelector(`[data-node-id="${n.id}"]`) as HTMLElement;
                        if (el) {
                            const styleWidth = el.style.width;
                            const styleHeight = el.style.height;
                            if (styleWidth && styleHeight) {
                                width = parseInt(styleWidth) || n.width;
                                height = parseInt(styleHeight) || n.height;
                            } else {
                                const actualWidth = el.offsetWidth || n.width;
                                const actualHeight = el.offsetHeight || n.height;
                                if (actualWidth !== n.width || actualHeight !== n.height) {
                                    width = actualWidth;
                                    height = actualHeight;
                                }
                            }
                        }
                    }

                    return prepareNodeForDuplicate({ ...n, width, height }, {
                        connections: connectionsRef.current,
                        nodes: nodesRef.current,
                        sourceId: n.id,
                    });
                });
                
                copiedNodesRef.current = {
                    nodes: nodesWithActualSize,
                    connections: internalConnections.map(c => ({ ...c })),
                    groups: copyPlan.groups.map((group) => ({
                        ...group,
                        nodeIds: [...group.nodeIds],
                        stackRestoreLayout: group.stackRestoreLayout?.map((item) => ({ ...item })),
                    })),
                    timestamp: Date.now()
                };
                
                console.log(`已复制 ${selectedNodes.length} 个节点`);
            }
        };

        const pasteCopiedNodes = async (): Promise<void> => {
            const copied = copiedNodesRef.current;
            if (!copied?.nodes?.length) return;

            const { contentStore } = await import('../utils/contentStore');
            const { warmContentCacheForPaste } = await import('./useLazyContent');

            // 【与旧版一致】并行解析 content_ref 并预热全局缓存，粘贴后节点保留 content_ref，挂载时同步取到→无延迟
            const refEntries: { index: number; ref: string }[] = [];
            copied.nodes.forEach((node, i) => {
                if (
                    (node.type === 'input-image' || node.type === 'video-input') &&
                    node.content &&
                    contentStore.isContentRef(node.content)
                )
                    refEntries.push({ index: i, ref: node.content });
            });
            if (refEntries.length > 0) {
                await contentStore.init();
                const results = await Promise.all(
                    refEntries.map(async ({ ref }) => {
                        try {
                            const id = contentStore.extractId(ref);
                            const data = await contentStore.get(id);
                            return { id, data };
                        } catch (err) {
                            console.warn('Failed to resolve content_ref for paste:', err);
                            return { id: '', data: null as string | null };
                        }
                    })
                );
                results.forEach(({ id, data }) => {
                    if (id && data) warmContentCacheForPaste(id, data);
                });
            }

            // 计算粘贴位置：使用鼠标位置
            const pasteX = mousePosRef.current.x;
            const pasteY = mousePosRef.current.y;

            // 计算原节点的中心点
            const originalNodes = copied.nodes;
            if (originalNodes.length === 0) return;

            const minX = Math.min(...originalNodes.map((n) => n.x || 0));
            const minY = Math.min(...originalNodes.map((n) => n.y || 0));
            const maxX = Math.max(...originalNodes.map((n) => (n.x || 0) + (n.width || 0)));
            const maxY = Math.max(...originalNodes.map((n) => (n.y || 0) + (n.height || 0)));
            const originalCenterX = (minX + maxX) / 2;
            const originalCenterY = (minY + maxY) / 2;

            // 计算偏移量
            const offsetX = pasteX - originalCenterX;
            const offsetY = pasteY - originalCenterY;

            // 创建新节点ID映射
            const idMap = new Map<string, string>();
            const baseTime = Date.now();
            copied.nodes.forEach((node, index) => {
                const newId = `node-${baseTime}-${index}-${Math.random().toString(36).substr(2, 9)}`;
                idMap.set(node.id, newId);
            });

            const currentNodes = nodesRef.current;
            const inheritedNames = computeInheritedDuplicateNames(copied.nodes, currentNodes);

            // 创建新节点（清除生成状态 + 继承原名称并递增数字；使用已解析的 content 保证直接显示）
            const newNodesRaw = copied.nodes.map((node, index) => {
                const finalNodeName = inheritedNames[index];
                const newId = idMap.get(node.id)!;
                // 【与旧版一致】input-image/video-input 保留 content_ref；gen 节点清空成片，但保留参考条顺序字段并在下方 remap

                return prepareNodeForDuplicate({
                    ...node,
                    id: newId,
                    x: node.x + offsetX,
                    y: node.y + offsetY,
                    nodeName: finalNodeName,
                    isGenerating: false,
                    errorMsg: undefined,
                }, {
                    connections: connectionsRef.current,
                    nodes: nodesRef.current,
                    sourceId: node.id,
                });
            });
            const newNodes = remapDuplicatedGenReferenceBindings(
                newNodesRaw,
                copied.nodes,
                idMap,
            );

            // 创建新连接
            const newConnections = (copied.connections || [])
                .filter((conn) => conn && idMap.has(conn.from) && idMap.has(conn.to))
                .map((conn, index) => ({
                    ...conn,
                    id: `conn-${baseTime}-${index}-${Math.random().toString(36).substr(2, 9)}`,
                    from: idMap.get(conn.from)!,
                    to: idMap.get(conn.to)!,
                }));

            setNodes((prev) => [...prev, ...newNodes]);
            setConnections((prev) => [...prev, ...newConnections]);

            const pastedStacks = setGroups
                ? remapCopiedStackGroups(copied.groups, idMap, { x: offsetX, y: offsetY })
                : [];
            if (pastedStacks.length > 0) {
                setGroups?.((prev) => [...prev, ...pastedStacks]);
                setSelectedNodeId(null);
                setSelectedNodeIds(new Set());
                setSelectedGroupId?.(pastedStacks[0].id);
            } else if (newNodes.length === 1) {
                setSelectedNodeId(newNodes[0].id);
                setSelectedNodeIds(new Set([newNodes[0].id]));
            } else if (newNodes.length > 1) {
                setSelectedNodeId(null);
                setSelectedNodeIds(new Set(newNodes.map((n) => n.id)));
            }

            console.log(`已粘贴 ${newNodes.length} 个节点`);
        };

        const handlePasteNodes = async (e: ClipboardEvent) => {
            const target = e.target as HTMLElement;
            const isTextInput =
                target?.tagName === 'INPUT' ||
                target?.tagName === 'TEXTAREA' ||
                !!target?.isContentEditable;
            if (isTextInput) return;

            // 若剪贴板包含文件（图片/视频等），交给 usePasteHandler 走系统剪贴板逻辑
            const clipboard = e.clipboardData;
            const hasFiles = (clipboard?.files?.length || 0) > 0;
            const hasFileItems = Array.from(clipboard?.items || []).some((it) => it.kind === 'file');
            if (hasFiles || hasFileItems) return;

            // 选中图像/视频节点时，保留给图片/视频粘贴逻辑（即使本次剪贴板无文件也不抢占）
            const currentSelectedId = selectedNodeIdRef.current;
            if (currentSelectedId) {
                const targetNode = nodesRef.current.find((n) => n.id === currentSelectedId);
                if (targetNode && (targetNode.type === 'input-image' || targetNode.type === 'video-input')) {
                    return;
                }
            }

            e.preventDefault();
            e.stopPropagation();
            await pasteCopiedNodes();
        };

        // 强制粘贴节点：Ctrl+Shift+V（不与系统剪贴板图片粘贴冲突）
        const handleForcePasteNodes = async (e: KeyboardEvent) => {
            const isPasteCombo = (e.ctrlKey || e.metaKey) && e.shiftKey && e.key?.toLowerCase() === 'v';
            if (!isPasteCombo) return;

            const target = e.target as HTMLElement;
            const isTextInput =
                target?.tagName === 'INPUT' ||
                target?.tagName === 'TEXTAREA' ||
                !!target?.isContentEditable;
            if (isTextInput) return;

            const copied = copiedNodesRef.current;
            if (!copied?.nodes?.length) return;

            e.preventDefault();
            e.stopPropagation();
            await pasteCopiedNodes();
        };
        
        window.addEventListener('keydown', handleCopy);
        window.addEventListener('keydown', handleForcePasteNodes);
        // 注意：粘贴节点一定要用 paste 事件，否则 keydown preventDefault 会阻断系统剪贴板图片粘贴
        window.addEventListener('paste', handlePasteNodes);
        return () => {
            window.removeEventListener('keydown', handleCopy);
            window.removeEventListener('keydown', handleForcePasteNodes);
            window.removeEventListener('paste', handlePasteNodes);
        };
    }, [nodesRef, connectionsRef, selectedNodeIdRef, selectedNodeIdsRef, selectedGroupIdRef, groupsRef, mousePosRef, setNodes, setConnections, setGroups, setSelectedNodeId, setSelectedNodeIds, setSelectedGroupId]);

    return {
        copiedNodesRef
    };
};
