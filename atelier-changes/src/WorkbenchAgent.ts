import { useLayoutEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { flushSync } from 'react-dom';
import type { CanvasNode, Connection, ViewState } from './types';
import type { GenerationDocumentSession } from './app/generation/generationDocumentSession';
import { resolveCanvasAgentCollisionAwarePosition } from './utils/canvasAgentAutoLayout';
import { workbenchBlocked } from './hooks/workbenchShortcutGuard';

type Ports = {
    document: GenerationDocumentSession;
    projectId: string | null;
    ready: boolean;
    editable: boolean;
    area: {current: HTMLElement | null};
    view: {current: ViewState};
    nodes: CanvasNode[];
    connections: Connection[];
    history: { canUndo: boolean; canRedo: boolean; undo(): boolean; redo(): boolean; flush(): void };
    addNode(type: string, x: number, y: number): string;
    setNodes: Dispatch<SetStateAction<CanvasNode[]>>;
    setConnections: Dispatch<SetStateAction<Connection[]>>;
    clearConnection(): void;
    deleteNodes(ids: string[]): boolean;
    generateId(): string;
    fit(nodes: CanvasNode[]): void;
};

const nodeTypes = {text:'text-node', image:'gen-image', video:'gen-video', audio:'gen-music'} as const;
type Kind = keyof typeof nodeTypes;
const kinds = new Map(Object.entries(nodeTypes).map(([kind, value]) => [value as string, kind as Kind]));
const allowed = new Map<string, string[]>([
    ['snapshot', []], ['create', ['kind','title','text','x','y']], ['update', ['id','title','text','x','y']],
    ['connect', ['from','to']], ['disconnect', ['id']], ['delete', ['id']], ['fit', []], ['undo', []], ['redo', []],
]);

type Command = Record<string, unknown> & {op:string};
function parseCommand(value: unknown): Command {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw Error('画布命令无效。');
    const cmd: Record<string, unknown> = Object.create(null);
    for (const [name, item] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
        if (!('value' in item)) throw Error('请传入普通画布参数。');
        cmd[name] = item.value;
    }
    const props = typeof cmd.op === 'string' && allowed.get(cmd.op);
    if (!props || Object.keys(cmd).some(name => name !== 'op' && name !== 'expectedProjectId' && !props.includes(name)))
        throw Error('不支持该画布操作或属性。');
    for (const key of ['x','y']) if (key in cmd && (typeof cmd[key] !== 'number' ||
        !Number.isFinite(cmd[key]) || Math.abs(cmd[key]) > 100_000)) throw Error('节点位置超出画布范围。');
    for (const key of ['id','from','to']) if (props.includes(key) && (
        typeof cmd[key] !== 'string' || !cmd[key].trim() || cmd[key].length > 160)) throw Error('需要有效的画布编号。');
    for (const key of ['title','text']) if (key in cmd) {
        const text = cmd[key];
        if (typeof text !== 'string' || text.length > (key === 'title' ? 120 : 8000) ||
            /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) throw Error('节点文字格式无效或过长。');
        if (key === 'title' && (!text.trim() || /[\r\n]/.test(text))) throw Error('请输入单行标题。');
    }
    return cmd as Command;
}

function publicText(value: unknown, limit: number): string {
    if (typeof value !== 'string') return '';
    // Only display text is projected. Redact accidentally pasted credentials, media URLs and paths too.
    const text = value.slice(0, Math.max(limit + 512, 2048));
    if (/(?:\b(?:sk|rk|pk)-[a-z0-9_-]{8,}|(?:api[_ -]?key|authorization|bearer|access[_ -]?token|secret[_ -]?key|password|密钥)["'\s:=：]+|-----BEGIN [^-\n]*PRIVATE KEY)/i.test(text))
        return '[已隐藏敏感内容]';
    return text.replace(/(?:\b(?:https?|file|blob|data|asset|local-asset):|\/workbench\/fs\?|\/(?:Users|Volumes|private|home|mnt|tmp|media)\/|[a-z]:[\\/]|\\\\)[^\s]*/gi, '[已隐藏地址]').slice(0, limit);
}

function snapshot(p: Ports, projectId: string) {
    return {
        projectId,
        nodes:p.nodes.map(n => {
            const kind = kinds.get(n.type) ?? 'other';
            const body = kind === 'text' ? n.settings?.text ?? n.prompt ?? n.content : kind === 'other' ? '' : n.prompt;
            return {id:n.id, kind, title:kind === 'other' ? '其他节点' : publicText(n.nodeName, 160),
                text:publicText(body, 2000), x:n.x, y:n.y};
        }),
        links:p.connections.map(({id,from,to}) => ({id,from,to})),
        canUndo:p.history.canUndo, canRedo:p.history.canRedo,
    };
}

function editable(p: Ports, id: unknown): CanvasNode {
    const node = typeof id === 'string' && p.nodes.find(n => n.id === id);
    if (!node) throw Error('当前画布没有这个节点。');
    if (!kinds.has(node.type) || node.teaching || node.isGenerating || node.isMasking ||
        node.settings?.locked || node.settings?.isLocked)
        throw Error('仅能编辑可用的普通文本、图片、视频或音频节点。');
    return node;
}

function changeNode(n: CanvasNode, cmd: Command): CanvasNode {
    const out = {...n};
    if (typeof cmd.title === 'string') out.nodeName = cmd.title.trim();
    if (typeof cmd.x === 'number') out.x = cmd.x;
    if (typeof cmd.y === 'number') out.y = cmd.y;
    if (typeof cmd.text === 'string') {
        out.prompt = cmd.text;
        if (n.type === 'text-node') {
            out.content = cmd.text;
            out.settings = {...n.settings, text:cmd.text, textNodeComposerOpen:false, textNodeUserFormatted:true};
        }
    }
    return out;
}

function ordinaryLink(p: Ports, edge: Connection) {
    if (edge.fromGroupId || edge.fromGroupNodeIds?.length || (edge.inputType && edge.inputType !== 'default'))
        throw Error('请在画布中手动处理分组或专用连线。');
    editable(p, edge.from);
    editable(p, edge.to);
}

function connect(p: Ports, cmd: Command) {
    const from = editable(p, cmd.from).id;
    const to = editable(p, cmd.to).id;
    if (from === to) throw Error('节点不能连接自身。');
    const outgoing = new Map<string,string[]>();
    for (const edge of p.connections) {
        if (edge.from === from && edge.to === to) throw Error('这两个节点已经连接。');
        const neighbors = outgoing.get(edge.from) ?? [];
        neighbors.push(edge.to);
        outgoing.set(edge.from, neighbors);
    }
    const todo = [to], seen = new Set<string>();
    while (todo.length) {
        const id = todo.pop()!;
        if (id === from) throw Error('这条连线会形成循环。');
        if (seen.has(id)) continue;
        seen.add(id);
        for (const target of outgoing.get(id) ?? []) todo.push(target);
    }
    const id = p.generateId();
    p.setConnections(previous => [...previous, {id,from,to}]);
    return {ok:true, id};
}

function mutate(p: Ports, cmd: Command) {
    switch (cmd.op) {
        case 'create': {
            if (typeof cmd.kind !== 'string' || !Object.hasOwn(nodeTypes, cmd.kind)) throw Error('不支持该节点类型。');
            const area = p.area.current!, view = p.view.current;
            const center = resolveCanvasAgentCollisionAwarePosition({
                preferred:{x:(area.clientWidth/2-view.x)/view.zoom-180, y:((area.clientHeight-60)/2-view.y)/view.zoom-152},
                nodeWidth:430, nodeHeight:365, nodes:p.nodes,
            });
            const id = p.addNode(nodeTypes[cmd.kind as Kind], center.x, center.y);
            if (!id) throw Error('未能创建节点。');
            p.setNodes(previous => previous.map(n => n.id === id ? changeNode(n, cmd) : n));
            return {id};
        }
        case 'update': {
            const {id} = editable(p,cmd.id);
            if (!['title','text','x','y'].some(k => k in cmd)) throw Error('请指定需要修改的节点属性。');
            p.setNodes(previous => previous.map(n => n.id === id ? changeNode(n,cmd) : n));
            break;
        }
        case 'connect': return connect(p,cmd);
        case 'disconnect': {
            const edge = p.connections.find(link => link.id === cmd.id);
            if (!edge) throw Error('当前画布没有这条连线。');
            ordinaryLink(p, edge);
            p.setConnections(previous => previous.filter(link => link.id !== edge.id));
            p.clearConnection();
            break;
        }
        case 'delete': {
            const {id} = editable(p,cmd.id);
            for (const edge of p.connections) {
                if (edge.from === id || edge.to === id || edge.fromGroupNodeIds?.includes(id)) ordinaryLink(p,edge);
            }
            if (!p.deleteNodes([id])) throw Error('未能删除指定节点。');
            p.clearConnection();
            break;
        }
        case 'fit': p.fit(p.nodes); break;
        case 'undo': if (!p.history.undo()) throw Error('当前没有可撤销的操作。'); break;
        case 'redo': if (!p.history.redo()) throw Error('当前没有可重做的操作。'); break;
        default: throw Error('不支持该画布操作。');
    }
    return {ok:true};
}

export function createWorkbenchAgent(read: () => Ports) {
    const unnamed = new WeakMap<object, string>();
    let busy = false;
    return async (input: unknown) => {
        const cmd = parseCommand(input);
        const p = read(), lease = p.document.lease();
        if (!p.ready || !lease.isCurrent() || lease.projectId !== p.projectId ||
            document.documentElement.dataset.studioView !== 'canvas' || !p.area.current?.isConnected)
            throw Error('请先打开画布，等待当前工程加载完成。');
        if (!p.projectId && !unnamed.has(lease.token)) unnamed.set(lease.token, 'draft-' + p.generateId());
        const projectId = p.projectId || unnamed.get(lease.token)!;
        if ((cmd.op !== 'snapshot' || cmd.expectedProjectId != null) && cmd.expectedProjectId !== projectId)
            throw Error('工程已变化，请重新查看当前画布后再操作。');
        if (busy) throw Error('上一条画布操作尚未完成。');
        if (cmd.op === 'snapshot') return snapshot(p, projectId);
        if (!p.editable || workbenchBlocked() || document.activeElement?.closest(
            'input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=searchbox],[role=combobox]'))
            throw Error('请先结束编辑或关闭弹窗，再操作画布。');
        busy = true;
        try {
            // Commit the prior pending drag/edit separately. React's synchronous commit
            // updates both the live graph and its existing undo stack, without a shadow copy.
            flushSync(() => p.history.flush());
            if (!lease.isCurrent()) throw Error('当前工程已切换。');
            const answer = flushSync(() => mutate(read(), cmd));
            if (cmd.op !== 'fit' && cmd.op !== 'undo' && cmd.op !== 'redo') flushSync(() => read().history.flush());
            await new Promise<void>(resolve => window.setTimeout(resolve,0));
            if (!lease.isCurrent()) throw Error('操作期间工程发生变化，请重新查看画布。');
            return answer;
        } finally {
            busy = false;
        }
    };
}

export function useWorkbenchAgent(ports: Ports) {
    const latest = useRef(ports);
    useLayoutEffect(() => { latest.current = ports; });
    useLayoutEffect(() => {
        if (window !== window.top || location.protocol !== 'http:' || location.hostname !== '127.0.0.1' ||
            '__TAURI_INTERNALS__' in window) return;
        const bridge = window as Window & {studioCanvasControl?: ReturnType<typeof createWorkbenchAgent>};
        const control = createWorkbenchAgent(() => latest.current);
        bridge.studioCanvasControl = control;
        return () => { if (bridge.studioCanvasControl === control) delete bridge.studioCanvasControl; };
    }, []);
}
