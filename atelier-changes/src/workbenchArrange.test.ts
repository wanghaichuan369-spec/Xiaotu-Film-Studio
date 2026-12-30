import { describe, expect, it } from 'vitest';
import { arrangeWorkbench } from './workbenchArrange';
import { CanvasGraphHistoryStack } from './app/canvasHistory/canvasGraphHistory';
import type { CanvasNode, Connection, NodeGroup, NodeType } from './types';

function node(id:string, type:NodeType='text-node', extra:Partial<CanvasNode>={}):CanvasNode {
    return {id,type,x:-38,y:47,width:360,height:260,prompt:'样例', ...extra};
}
const link=(from:string,to:string):Connection=>({id:from+'-'+to,from,to});
const group=(id:string,nodeIds:string[],extra:Partial<NodeGroup>={}):NodeGroup=>({
    id,nodeIds,name:'保留组名',color:'#abc',createdAt:2,updatedAt:3,...extra,
});
function separated(a:CanvasNode,b:CanvasNode) {
    return a.x+a.width<=b.x || b.x+b.width<=a.x || a.y+a.height<=b.y || b.y+b.height<=a.y;
}

describe('workbench arrangement',()=>{
    it('labels file-drop nodes using their stored media type without reading the file',()=>{
        const items=arrangeWorkbench([
            node('a','input-image',{settings:{mediaType:'audio'},nodeName:'环境声'}),
            node('v','input-image',{settings:{mediaType:'video'},nodeName:'外景'}),
            node('i','input-image',{settings:{mediaType:'image'},nodeName:'参考图'}),
        ],[],[]).nodes;
        expect(items.map(n=>n.nodeName)).toEqual(['03 · 音频素材｜环境声','02 · 视频素材｜外景','01 · 图片素材｜参考图']);
    });

    it('orders sources before branches and retains titles and media fields',()=>{
        const nodes=[node('v','gen-video',{nodeName:'保留原视频名',width:540}),
            node('a','gen-music'), node('i','gen-image',{content:'asset-ref',nodeName:'Image_1'}),
            node('t','text-node',{nodeName:'开头旁白'})];
        const links=[link('t','i'),link('t','a'),link('i','v')];
        const result=arrangeWorkbench(nodes,links,[]);
        const lookup=(id:string)=>result.nodes.find(n=>n.id===id)!;
        for (const e of links) {
            expect(lookup(e.from).x+lookup(e.from).width).toBeLessThan(lookup(e.to).x);
            expect(parseInt(lookup(e.from).nodeName!)).toBeLessThan(parseInt(lookup(e.to).nodeName!));
        }
        expect(lookup('t').nodeName).toBe('01 · 文本｜开头旁白');
        expect(lookup('v').nodeName).toContain('保留原视频名');
        expect(lookup('i').content).toBe('asset-ref');
        expect(lookup('i').nodeName).toMatch(/^\d+ · 图片$/);
        expect(arrangeWorkbench(result.nodes,links,result.groups).changed).toBe(false);
    });

    it('retains independent frames and collapsed membership through layout and one undo',()=>{
        const nodes=['a','b','c','d','e','f'].map(id=>node(id));
        const groups=[group('g',['a','b'],{frameX:50,frameY:60,frameWidth:400,frameHeight:400}),
            group('h',['c','d'],{collapsed:true,stackMode:'card',collapsedX:-15,collapsedY:20,
                stackRestoreLayout:['c','d'].map(nodeId=>({nodeId,x:3,y:4,width:310,height:260}))})];
        const connections=[link('a','b'),link('b','d'),link('d','e')];
        const before={nodes,groups,connections,textBoxes:[]};
        const history=new CanvasGraphHistoryStack();
        history.reset(before);
        const result=arrangeWorkbench(nodes,connections,groups);
        for (const g of result.groups) {
            expect(g.name).toBe('保留组名');
            for (const n of result.nodes) {
                const inside=n.x>=g.frameX! && n.y>=g.frameY! &&
                    n.x+n.width<=g.frameX!+g.frameWidth! && n.y+n.height<=g.frameY!+g.frameHeight!;
                expect(inside).toBe(g.nodeIds.includes(n.id));
            }
        }
        expect(result.groups[1].collapsed).toBe(true);
        for (const slot of result.groups[1].stackRestoreLayout!) {
            expect(result.nodes.find(n=>n.id===slot.nodeId)).toMatchObject({x:slot.x,y:slot.y});
        }
        history.push({...before,nodes:result.nodes,groups:result.groups});
        expect(history.undo()).toEqual(before);
        expect(history.redo()?.connections).toEqual(connections);
        expect(arrangeWorkbench(result.nodes,connections,result.groups).changed).toBe(false);
    });

    it('handles cycles, dangling edges and mixed-sized loose media without collisions',()=>{
        const nodes=Array.from({length:78},(_,i)=>node('n'+i,i%3?'gen-video':'input-image',{
            width:180+((31*i)%520),height:95+((53*i)%480),previewType:i%3?'video':'image',
        }));
        const links=[link('n2','n1'),link('n1','n2'),link('n2','n4'),link('n4','missing')];
        const result=arrangeWorkbench(nodes,links,[group('g',['n1','n2','n7'])]);
        expect(new Set(result.nodes.map(n=>n.nodeName)).size).toBe(nodes.length);
        for (const [i,n] of result.nodes.entries()) {
            expect(result.nodes.slice(0,i).every(s=>separated(n,s))).toBe(true);
        }
        expect(arrangeWorkbench(result.nodes,links,result.groups).changed).toBe(false);
        expect(arrangeWorkbench([],[],[]).changed).toBe(false);
    });
});
