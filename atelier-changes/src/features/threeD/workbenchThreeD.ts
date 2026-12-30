import type { ApiConfig } from '../../config/api.types';
import type { ThreeDGenerationRequest, ThreedMeta } from './threeDModel';
import { persistExtraMedia,requestExtraMedia } from '../../utils/workbenchExtraProtocol';

export async function generateWorkbenchThreeD(config:ApiConfig, request:ThreeDGenerationRequest, id:string,
    onQueued:(id:string)=>void):Promise<ThreedMeta> {
    if (!config.workbenchExtra || config.type!=='3D') throw new Error('请在 3D 节点重新选择模型。');
    const assetId='mesh_'+id;
    const prompt=[request.prompt,...request.textContents].filter(Boolean).join('\n');
    const blob=await requestExtraMedia(config,{
        prompt, images:request.imageUrls, material:request.material, faces:request.faceCount,
    },onQueued);
    const url=await persistExtraMedia(assetId,blob);
    return {asset_source:'generated',imported_asset_kind:'object',display_name:config.provider,
        source_asset_id:assetId,source_file_name:assetId+'.glb',source_url:url,source_format:'glb',caption:prompt};
}
