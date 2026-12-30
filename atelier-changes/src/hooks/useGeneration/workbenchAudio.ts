import type { Dispatch, SetStateAction } from 'react';
import type { ApiConfig } from '../../config/api.types';
import type { CanvasNode, Connection, HistoryItem } from '../../types';
import type { GenerationNodeWrites } from '../../app/generation/generationNodeWriteTypes';
import { setGenerationNodeVisual } from '../../app/generation/generationCanvasEffects';
import { createHistoryTimeFields } from '../../utils/historySort';
import { buildGenMusicAudioStripSuccessUpdate, buildGenSpeechAudioStripSuccessUpdate } from '../../utils/inputImageAudioStrip';
import { resolveGenNodeTextFromUpstream, mergeGenNodePromptWithUpstream } from '../../utils/genNodeUpstreamText';
import { requestExtraMedia, persistExtraMedia } from '../../utils/workbenchExtraProtocol';

type Params = {
    node: CanvasNode;
    config?: ApiConfig;
    nodes: CanvasNode[];
    connections: Connection[];
    getLive: () => CanvasNode | undefined;
    writes: GenerationNodeWrites;
    setHistory: Dispatch<SetStateAction<HistoryItem[]>>;
    id: string;
};

export async function generateWorkbenchAudio({node,config,nodes,connections,getLive,writes,setHistory,id}:Params) {
    const {updateNode}=writes;
    const music=node.type==='gen-music';
    const settings=node.settings||{};
    const upstream=resolveGenNodeTextFromUpstream({nodeId:node.id,nodes,connections});
    const prompt=mergeGenNodePromptWithUpstream(node.prompt||'',upstream,!!upstream).trim() ||
        String(settings.instrumentalDescription || settings.lyrics || '').trim();
    const connected = connections.filter(c=>c.to===node.id).map(c=>nodes.find(n=>n.id===c.from));
    const source=connected.find(n=>n && (n.type==='gen-speech' || n.type==='gen-music' || n.settings?.mediaType==='audio'));
    const audio=String(source?.settings?.audioUrl || source?.content || '').trim();
    const duration=Number(settings.workbenchDuration || settings.musicLengthSec || settings.audioDuration || 0);
    const patchHistory=(patch:Partial<HistoryItem>)=>setHistory(rows=>rows.map(row=>row.id===id?{...row,...patch}:row));
    setHistory(rows=>[{id,type:'audio',url:'',prompt,...createHistoryTimeFields(),status:'generating',progress:5,
        modelName:config?.provider||'自定义音频',sourceNodeId:node.id},...rows]);
    try {
        if (!config?.workbenchExtra || config.type!==(music?'Music':'Speech')) throw new Error('自定义音频模型已移除，请在模型菜单重新选择。');
        if (!prompt && !(audio && config.workbenchExtra.body.includes('"$audio"'))) throw new Error('请填写提示词或连接文字节点。');
        const blob=await requestExtraMedia(config,{
            prompt,audio,voice:String(settings.workbenchVoice||'').trim()||undefined,
            speed:Number(settings.speechSpeed)||1,duration:duration>0?duration:undefined,
            lyrics:String(settings.lyrics||''),instrumental:!!settings.isInstrumental,
        },task=>patchHistory({remoteTaskId:task,progress:22}),writes.isCurrent);
        const assetId=(music?'music_':'speech_')+id;
        const url=await persistExtraMedia(assetId,blob);
        const latest=getLive()||node;
        const result={isGenerating:false as const,content:url,errorMsg:undefined,settings:{
            ...latest.settings,audioUrl:url,_audioAssetId:assetId,_assetId:assetId,_localCacheAssetId:assetId,
            isGenerating:false,progress:100,progressMessage:undefined,error:null,
        }};
        updateNode(node.id,music?buildGenMusicAudioStripSuccessUpdate(latest,result):buildGenSpeechAudioStripSuccessUpdate(latest,result));
        patchHistory({status:'completed',url,audioUrl:url,_audioAssetId:assetId,_assetId:assetId,progress:100});
    } catch (error) {
        const message=error instanceof Error?error.message:'音频生成失败。';
        updateNode(node.id,{isGenerating:false,errorMsg:message,settings:{...(getLive()?.settings||settings),isGenerating:false,progressMessage:undefined,error:message}});
        patchHistory({status:'failed',progress:0,errorMsg:message});
    } finally {
        setGenerationNodeVisual(updateNode,node.id,false);
    }
}
