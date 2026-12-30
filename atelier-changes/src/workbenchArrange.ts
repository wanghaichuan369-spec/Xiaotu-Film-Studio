import type { CanvasNode, Connection, NodeGroup } from './types';
import { arrangeNodesFlow } from './utils/canvasAlignment';
import { getNodeTypeName } from './utils/nodeTypeNames';

export const ARRANGE_CANVAS_EVENT = 'workbench-arrange-canvas';

type Size = {width:number; height:number};
const gapX = 128;
const gapY = 118;
const types: Record<string,string> = {
    'text-node':'文本','novel-input':'小说','script-parse':'剧本','storyboard-node':'分镜',
    'gen-image':'图片','video-input':'视频素材','gen-video':'视频','gen-music':'音频',
    'gen-speech':'配音','video-timeline':'时间线','gen-3d':'3D 模型','local-save':'输出',
};
const mediaOrder = ['文本','小说','剧本','分镜','图片素材','图片','视频素材','视频','音频素材','音频','配音','时间线','输出'];

function category(n: CanvasNode): string {
    if (n.type === 'input-image' || n.type === 'preview') {
        const media = n.settings?.mediaType ?? n.previewType;
        if (media === 'audio') return '音频素材';
        if (media === 'video' || n.videoFileName || n.videoMeta) return '视频素材';
        return n.type === 'input-image' ? '图片素材' : '预览';
    }
    return types[n.type] || getNodeTypeName(n.type);
}

function label(n:CanvasNode, order:number): string {
    const type = category(n);
    const old = (n.nodeName || '').trim();
    const defaultName = getNodeTypeName(n.type);
    const prefix = /^\d{2,} · ([^｜\n]{1,16})(?:｜(.*))?$/s.exec(old);
    const original = prefix && (prefix[1] === type || mediaOrder.includes(prefix[1])) ? prefix[2] || '' : old;
    const base = original.replace(/[_\s-]*\d+$/,'').trim();
    const generic = !original || [defaultName,type,'节点','上传素材'].includes(base) ||
        (n.type === 'gen-image' && ['生成图片','绘画'].includes(base)) ||
        (n.type === 'gen-video' && base === '生成视频');
    return String(order).padStart(2,'0') + ' · ' + type + (generic ? '' : '｜' + original);
}

function bounds(nodes: CanvasNode[]) {
    let x=Infinity, y=Infinity, right=-Infinity, bottom=-Infinity;
    for (const n of nodes) {
        x=Math.min(x,n.x); y=Math.min(y,n.y);
        right=Math.max(right,n.x+n.width); bottom=Math.max(bottom,n.y+n.height);
    }
    return {x,y,width:right-x,height:bottom-y};
}

// Connected branches use the canvas's own topology layout (including cycle handling).
// Independent media use a row-major grid beneath the flow, sized for this collection.
function arrangeCards(cards: CanvasNode[], links: Connection[]): CanvasNode[] {
    const ordered = [...cards].sort((a,b) => {
        const rank = (n:CanvasNode) => {
            const i=mediaOrder.indexOf(category(n));
            return i<0 ? mediaOrder.length : i;
        };
        return rank(a)-rank(b);
    }).map((n,i) => ({...n,x:i,y:0}));
    const connected = new Set(links.flatMap(c => [c.from,c.to]));
    // Within each connected band the upstream cards are in earlier columns.
    const flow = arrangeNodesFlow(ordered.filter(n=>connected.has(n.id)), connected, links, {x:0,y:0}, gapX, gapY)
        .sort((a,b)=>a.x-b.x || a.y-b.y);
    const loose = ordered.filter(n=>!connected.has(n.id));
    if (!loose.length) return flow;
    const columns = Math.ceil(Math.sqrt(loose.length * 1.35));
    const widths = Array<number>(columns).fill(0);
    loose.forEach((n,i)=>{widths[i%columns]=Math.max(widths[i%columns],n.width);});
    let y=flow.length ? bounds(flow).height+gapY+30 : 0;
    for (let i=0; i<loose.length; i+=columns) {
        let x=0,height=0;
        for (let j=0; j<columns && i+j<loose.length; j++) {
            const node=loose[i+j];
            node.x=x; node.y=y;
            x+=widths[j]+gapX; height=Math.max(height,node.height);
        }
        y+=height+gapY;
    }
    return [...flow,...loose];
}

// A connected group is packed once as a single outer rectangle; its own internal
// topology is resolved separately. Shared members stay in all their original groups.
export function arrangeWorkbench(nodes: CanvasNode[], links: Connection[], groups: NodeGroup[],
    measure: (id:string) => Size | null = ()=>null) {
    if (!nodes.length) return {nodes,groups,changed:false};
    const parent = new Map(nodes.map(n => [n.id,n.id]));
    function root(id:string):string {
        while (id !== parent.get(id)) {
            const next = parent.get(id)!;
            parent.set(id,parent.get(next)!);
            id=next;
        }
        return id;
    }
    const groupHeads=new Map<string,string>();
    for (const group of groups) {
        const members=group.nodeIds.filter(id=>parent.has(id));
        if (!members.length) continue;
        const head=root(members[0]);
        groupHeads.set(group.id,head);
        for (const member of members) parent.set(root(member),head);
    }
    const sizing = (n:CanvasNode):CanvasNode => {
        const cache = measure(n.id);
        return {...n,width:Math.ceil(Math.max(n.width || 260,cache?.width || 0,150)),
            height:Math.ceil(Math.max(n.height || 200,cache?.height || 0,96))};
    };
    const units = new Map<string,{members:CanvasNode[]; edges:Connection[]; ownGroup:boolean}>();
    for (const n of nodes) {
        const id=root(n.id);
        const unit=units.get(id) || {members:[],edges:[],ownGroup:false};
        unit.members.push(sizing(n)); units.set(id,unit);
    }
    for (const head of groupHeads.values()) units.get(root(head))!.ownGroup=true;
    const external: Connection[]=[];
    for (const link of links) {
        const source=(link.fromGroupId && groupHeads.get(link.fromGroupId)) || link.from;
        if (!parent.has(source) || !parent.has(link.to) || source===link.to) continue;
        const from=root(source), to=root(link.to);
        if (from===to) units.get(from)!.edges.push({...link,from:source});
        else external.push({...link,from,to});
    }
    const representatives: CanvasNode[]=[];
    for (const [id,unit] of units) {
        unit.members=arrangeCards(unit.members,unit.edges);
        const box=bounds(unit.members);
        const inset=unit.ownGroup ? 46 : 0;
        representatives.push({...unit.members[0],id,width:box.width+2*inset,height:box.height+2*inset});
    }
    const layout=arrangeCards(representatives,external);
    const positioned=new Map<string,CanvasNode>();
    let index=0;
    for (const box of layout) {
        const unit=units.get(box.id)!;
        const inset=unit.ownGroup ? 46 : 0;
        for (const local of unit.members) {
            positioned.set(local.id,{...local, x:box.x+inset+local.x, y:box.y+inset+local.y,
                nodeName:label(local,++index)});
        }
    }
    let changed=false;
    const arranged=nodes.map(n=>{
        const {x,y,nodeName}=positioned.get(n.id)!;
        if (n.x===x && n.y===y && n.nodeName===nodeName) return n;
        changed=true;
        return {...n,x,y,nodeName};
    });
    const updated=groups.map(group=>{
        const members=group.nodeIds.map(id=>positioned.get(id)).filter((n): n is CanvasNode=>!!n);
        if (!members.length) return group;
        const box=bounds(members);
        const frame={frameX:box.x-32,frameY:box.y-46,frameWidth:box.width+64,frameHeight:box.height+78};
        const center=group.collapsed ? {collapsedX:box.x+box.width/2,collapsedY:box.y+box.height/2} : {};
        const geometry={...frame,...center};
        let dirty=Object.entries(geometry).some(([key,value])=>group[key as keyof NodeGroup]!==value);
        const stackRestoreLayout=group.stackRestoreLayout?.map(slot=>{
            const target=positioned.get(slot.nodeId);
            if (!target || (slot.x===target.x && slot.y===target.y)) return slot;
            dirty=true;return {...slot,x:target.x,y:target.y};
        });
        if (!dirty) return group;
        changed=true;
        return {...group,...geometry,...(stackRestoreLayout?{stackRestoreLayout}:{}), updatedAt:Date.now()};
    });
    return {nodes:arranged, groups:updated, changed};
}
