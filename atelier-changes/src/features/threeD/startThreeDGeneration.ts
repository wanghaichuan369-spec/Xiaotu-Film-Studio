import { generateWorkbenchThreeD } from './workbenchThreeD';
import type { Dispatch, SetStateAction } from 'react';
import { apiConfigManager } from '../../config/api.manager';
import type { ApiConfig } from '../../config/api.types';
import type { CanvasNode, Connection, HistoryItem } from '../../types';
import { planHunyuan3dFalRequest } from '../../hooks/useGeneration/hunyuan3dFalRequestAdapter';
import { planTripo3dFalRequest } from '../../hooks/useGeneration/tripo3dFalRequestAdapter';
import { createHistoryTimeFields } from '../../utils/historySort';
import { resolveModelConfigApiKey } from '../../utils/savedApiKeys';
import { isHunyuan3dFalModel } from '../../utils/hunyuan3dFal';
import { isTripo3dFalModel } from '../../utils/tripo3dFal';
import { getJimeng3DModel } from '../../utils/jimengCanvasModels';
import { JIMENG_CLI_BUILTIN_PROXY_URL } from '../../utils/jimengCliUrl';
import { buildThreeDNodeRequest } from './threeDInputs';
import {
    applyThreeDGenerationResult,
    getThreeDGenerationRunner,
    validateThreeDGeneration,
} from './threeDModel';
import { persistThreeDAssetsToOss } from './threeDOss';
import { runHunyuan3dFalGeneration } from './runHunyuan3dFal';
import { runTripo3dFalGeneration } from './runTripo3dFal';
import { runRunningHub3dGeneration } from './runRunningHub3d';
import { isRunningHubModel } from '../../utils/runningHubApi';


/** Returns an error message when generation cannot start or fails. */
export async function startThreeDGeneration(input: {
    node: CanvasNode;
    nodes: CanvasNode[];
    connections: Connection[];
    apiConfigs: ApiConfig[];
    globalApiKey: string;
    updateNode: (id: string, updates: Partial<CanvasNode>) => void;
    setHistory?: Dispatch<SetStateAction<HistoryItem[]>>;
    generateId?: () => string;
    modelLabel?: string;
    fromQueue?: boolean;
}): Promise<string | undefined> {
    const { node, updateNode, setHistory } = input;
    const request = buildThreeDNodeRequest(node, input.connections, input.nodes);
    const valid = validateThreeDGeneration(request);
    if (!valid.ok) {
        updateNode(node.id, { isGenerating: false, errorMsg: valid.message });
        return valid.message;
    }
    const modelConfig = input.apiConfigs.find((item) => item.id === request.model);
    if (request.model.startsWith('custom-workbench-') && (!modelConfig?.workbenchExtra || modelConfig.enabled === false)) {
        const message = '自定义 3D 模型已停用或删除，请重新选择。';
        updateNode(node.id, { isGenerating: false, errorMsg: message });
        return message;
    }
    if (input.fromQueue && modelConfig?.type !== '3D') {
        const message = '请从画布的 3D 模型列表选择可用模型';
        updateNode(node.id, { isGenerating: false, errorMsg: message });
        return message;
    }
    const jimeng = getJimeng3DModel(request.model);
    const apiKey = jimeng || modelConfig?.workbenchExtra ? '' : resolveModelConfigApiKey(modelConfig, input.globalApiKey);
    const historyId = input.generateId?.() || `3d-${node.id}-${Date.now()}`;
    const baseUrl = modelConfig?.workbenchExtra ? modelConfig.url : jimeng ? JIMENG_CLI_BUILTIN_PROXY_URL : apiConfigManager.getGlobalBaseUrl();
    const planned = planHunyuan3dFalRequest({
        currentModel: request.model,
        baseUrl,
        imageCount: request.imageUrls.length,
    }) || planTripo3dFalRequest({
        currentModel: request.model,
        baseUrl,
        imageCount: request.imageUrls.length,
    });
    const prompt = [request.prompt, ...request.textContents].filter(Boolean).join('\n').trim();
    const patchHistory = (patch: Partial<HistoryItem>) => {
        setHistory?.((prev) => prev.map((item) => (item.id === historyId ? { ...item, ...patch } : item)));
    };
    if (setHistory) {
        setHistory((prev) => [
            {
                id: historyId,
                type: '3d',
                url: '',
                prompt,
                ...createHistoryTimeFields(),
                status: 'generating',
                progress: 8,
                modelName: input.modelLabel || modelConfig?.provider || request.model,
                sourceNodeId: node.id,
                falModelPath: planned?.modelPath,
                apiConfig: { modelId: request.model, baseUrl, apiKey },
            },
            ...prev,
        ]);
    }
    updateNode(node.id, {
        isGenerating: true,
        errorMsg: '',
        settings: {
            ...(node.settings || {}),
            pendingThreeDRequest: request,
            threeDFalModelPath: planned?.modelPath,
            model: request.model,
            threeDOutputType: request.outputType,
            threeDMaterial: request.material,
            threeDInputImageType: request.inputImageType,
            isPano: request.inputImageType === 'pano',
        },
    });
    try {
        const onQueued = ({ requestId, modelPath }: { requestId: string; modelPath: string }) => {
            patchHistory({ remoteTaskId: requestId, falModelPath: modelPath, progress: 18 });
            updateNode(node.id, {
                settings: {
                    ...(node.settings || {}),
                    pendingThreeDRequest: request,
                    threeDFalRequestId: requestId,
                    threeDFalModelPath: modelPath,
                },
            });
        };
        const meta = modelConfig?.workbenchExtra
            ? await generateWorkbenchThreeD(modelConfig, request, historyId, remoteTaskId => patchHistory({ remoteTaskId, progress: 18 }))
            : jimeng
            ? await (await import('../../services/jimengCliGeneration')).runJimeng3D(request,
                requestId => onQueued({ requestId, modelPath: 'jimeng-cli' }))
            : isRunningHubModel(request.model)
            ? await runRunningHub3dGeneration(request, { apiKey, onQueued: ({ requestId }) => onQueued({ requestId, modelPath: 'runninghub' }) })
            : isHunyuan3dFalModel(request.model)
            ? await runHunyuan3dFalGeneration(request, { apiKey, onQueued })
            : isTripo3dFalModel(request.model)
                ? await runTripo3dFalGeneration(request, { apiKey, onQueued })
                : await (async () => {
                    const runner = getThreeDGenerationRunner();
                    if (!runner) throw new Error('3D 生成接口尚未接入。请求已写入 pendingThreeDRequest，接上 API 后会自动走这里。');
                    return runner(request);
                })();
        updateNode(node.id, {
            content: meta.rendered_image_url || meta.src_thumbnail_url || node.content,
            thumbnailUrl: meta.src_thumbnail_url || meta.rendered_image_url || node.thumbnailUrl,
            isGenerating: false,
            errorMsg: '',
            settings: applyThreeDGenerationResult(node.settings, meta),
        });
        patchHistory({
            status: 'completed',
            progress: 100,
            url: meta.source_url || '',
            originalUrl: meta.source_url || '',
            thumbnailUrl: meta.src_thumbnail_url || meta.rendered_image_url || '',
            ...(meta.source_asset_id ? { _assetId: meta.source_asset_id } : {}),
            threeDFormat: meta.source_format || 'glb',
            threeDFiles: meta.lod_assets?.map((item) => ({ format: item.format, url: item.url, fileName: item.level })),
        });
        if (modelConfig?.workbenchExtra) return undefined;
        void persistThreeDAssetsToOss(meta, `3d-${historyId}`).then((oss) => {
            if (!oss) return;
            updateNode(node.id, {
                content: oss.displayUrl || node.content,
                thumbnailUrl: oss.displayUrl || node.thumbnailUrl,
                settings: {
                    ...applyThreeDGenerationResult(node.settings, oss.meta),
                    _ossThumbnailUrl: oss.displayUrl,
                    _ossRemoteUrl: oss.remoteThumbUrl || oss.displayUrl,
                    _ossModelUrl: oss.modelUrl,
                    _ossUrlOnlyMode: true,
                },
            });
            patchHistory({
                url: oss.modelUrl || meta.source_url || '',
                originalUrl: oss.modelUrl || meta.source_url || '',
                thumbnailUrl: oss.displayUrl,
                _ossThumbnailUrl: oss.displayUrl,
                _ossRemoteUrl: oss.remoteThumbUrl || oss.displayUrl,
                ossUploaded: true,
                _globalOssUrlOnly: true,
                threeDFiles: oss.meta.lod_assets?.map((item) => ({ format: item.format, url: item.url, fileName: item.level })),
            });
        }).catch((error) => {
            console.warn('[3D][OSS] 结果转存失败，继续使用原地址显示', error);
        });
        return undefined;
    } catch (err) {
        const message = err instanceof Error ? err.message : '3D 生成失败';
        updateNode(node.id, { isGenerating: false, errorMsg: message });
        patchHistory({ status: 'failed', progress: 0, errorMsg: message });
        return message;
    }
}
