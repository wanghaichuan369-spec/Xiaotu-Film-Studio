/**
 * 3D 节点数据模型、谓词、LOD 与生成请求。
 * 交互语义对齐 qiaodoumayi 60_3D节点与全屏预览；API 通过 registerThreeDGenerationRunner 后接。
 */

import {
    HUNYUAN_3D_PRO_FAL_MODEL_ID,
    HUNYUAN_3D_RAPID_FAL_MODEL_ID,
    HUNYUAN_3D_SMART_TOPOLOGY_FAL_MODEL_ID,
    isHunyuan3dFalGenerateModel,
    isHunyuan3dFalModel,
    isHunyuan3dFalTopologyModel,
} from '../../utils/hunyuan3dFal';
import { isTripo3dFalModel, TRIPO_H3_FAL_MODEL_ID, TRIPO_H3_MULTIVIEW_MAX } from '../../utils/tripo3dFal';
import { isAbotWorldModel } from '../../utils/abotWorldFal';
import { getJimeng3DModel } from '../../utils/jimengCanvasModels';
import { isRunningHubModel } from '../../utils/runningHubApi';

export const GEN_3D_TYPE = 'gen-3d';
export const THREE_D_STUDIO_TYPE = 'three-d-studio';

export const DEFAULT_3D_MODEL = HUNYUAN_3D_PRO_FAL_MODEL_ID;
export const TRIPO_H3_MODEL = TRIPO_H3_FAL_MODEL_ID;
export const WORLDLABS_MARBLE_1_1 = 'worldlabs_marble_1_1';
export const WORLDLABS_MARBLE_1_1_PLUS = 'worldlabs_marble_1_1_plus';

export const WORLDLABS_MODELS = new Set([WORLDLABS_MARBLE_1_1, WORLDLABS_MARBLE_1_1_PLUS]);
export const TRIPO_H3_MODELS = new Set([
    'tripo_image_to_model_h3',
    'tripo_text_to_model_h3',
    TRIPO_H3_MODEL,
]);
export const HUNYUAN_3D_FAL_MODELS = new Set([
    HUNYUAN_3D_PRO_FAL_MODEL_ID,
    HUNYUAN_3D_RAPID_FAL_MODEL_ID,
    HUNYUAN_3D_SMART_TOPOLOGY_FAL_MODEL_ID,
]);

export const MODEL_OUTPUT = {
    WORLD: { outputType: 'world', representation: 'gaussianSplat' },
    ASSET: { outputType: 'asset', representation: 'mesh' },
} as const;

export const THREE_D_MODELS = [
    {
        id: HUNYUAN_3D_PRO_FAL_MODEL_ID,
        label: 'Hunyuan 3D Pro - Fal',
        description: '文生/图生网格，支持 PBR 与多视角',
        duration: '~3 min',
    },
    {
        id: HUNYUAN_3D_RAPID_FAL_MODEL_ID,
        label: 'Hunyuan 3D Rapid - Fal',
        description: '更快的文生/图生网格',
        duration: '~1 min',
    },
    {
        id: HUNYUAN_3D_SMART_TOPOLOGY_FAL_MODEL_ID,
        label: 'Hunyuan 3D Topology - Fal',
        description: '优化当前模型拓扑',
        duration: '~1 min',
    },
    {
        id: TRIPO_H3_MODEL,
        label: 'Tripo H3.1 - Fal',
        description: '文生/图生/多视角网格，支持 PBR',
        duration: '~3 min',
    },
    {
        id: WORLDLABS_MARBLE_1_1,
        label: 'WorldLabs Marble 1.1',
        description: '生成可漫游的 3D 世界（高斯泼溅）',
        duration: '~3 min',
    },
    {
        id: WORLDLABS_MARBLE_1_1_PLUS,
        label: 'WorldLabs Marble 1.1+',
        description: '更高清的 3D 世界',
        duration: '~3 min',
    },
] as const;

export const THREE_D_MATERIALS = [
    { id: 'geometry', label: '几何', hint: '只输出网格' },
    { id: 'texture', label: '纹理', hint: '加上表面颜色' },
    { id: 'pbr', label: 'PBR', hint: '加上材质贴图，支持真实光照' },
] as const;

export const THREE_D_INPUT_IMAGE_TYPES = [
    { id: 'flat', label: '平面' },
    { id: 'pano', label: '全景' },
] as const;

export const MATERIAL_TOOLTIP =
    '几何只输出网格。纹理加上表面颜色。PBR 加上材质贴图，支持真实光照。';

export const DEFAULT_3D_NODE_SIZE = { width: 375, height: 250 };
export const STUDIO_COVER_SIZE = { width: 300, height: 300 };

export type ThreeDOutputType = 'asset' | 'world';
export type ThreeDMaterial = 'geometry' | 'texture' | 'pbr';
export type ThreeDInputImageType = 'flat' | 'pano';
export type ThreeDNodeRole = 'resource' | 'source-asset' | string;
export type ThreeDSourceKind = 'panorama' | 'world-object' | 'world-scene';
export type ThreeDResourceKind = 'object' | 'scene';

export interface LodAsset {
    format: string;
    level: string;
    url: string;
}

export interface ThreedMeta {
    asset_source?: 'generated' | 'imported';
    caption?: string;
    collider_mesh_url?: string | null;
    display_name?: string;
    imported_asset_kind?: 'object' | 'scene';
    pano_url?: string | null;
    metric_scale_factor?: number;
    source_file_name?: string;
    source_format?: string;
    source_url?: string;
    /** Stable local model identity; resolve only when opening or exporting the full model. */
    source_asset_id?: string;
    rendered_image_url?: string;
    src_thumbnail_url?: string;
    lod_assets?: LodAsset[];
    extensions?: {
        worldlabs?: {
            world_id?: string;
            world_marble_url?: string;
            ground_plane_offset?: number;
        };
    };
}

export type ThreeDGenerationRequest = {
    nodeId: string;
    model: string;
    outputType: ThreeDOutputType;
    representation: 'mesh' | 'gaussianSplat';
    prompt: string;
    material: ThreeDMaterial;
    faceCount?: number;
    inputImageType: ThreeDInputImageType;
    imageUrls: string[];
    textContents: string[];
    sourceFileUrl?: string;
    sourceAssetId?: string;
    jimengQuality?: string;
    jimengMode?: 'image_to_3d' | 'add_texture';
    jimengSmoothness?: 'smooth' | 'micro';
    jimengViewSlots?: string[];
    createdAt: number;
};

export type ThreeDGenerationRunner = (request: ThreeDGenerationRequest) => Promise<ThreedMeta>;

let generationRunner: ThreeDGenerationRunner | null = null;

/** 接 API 时调用一次。未注册时生成按钮只写入 pendingThreeDRequest。 */
export function registerThreeDGenerationRunner(runner: ThreeDGenerationRunner | null) {
    generationRunner = runner;
}

export function getThreeDGenerationRunner() {
    return generationRunner;
}

export function modelOutput(model: string) {
    return isWorldLabs(model) ? MODEL_OUTPUT.WORLD : MODEL_OUTPUT.ASSET;
}

export function defaultOutputType(model: string): ThreeDOutputType {
    return modelOutput(model).outputType;
}

export function isTripoH3(model: string) {
    return isTripo3dFalModel(model) || TRIPO_H3_MODELS.has(model);
}

export function isWorldLabs(model: string) {
    return WORLDLABS_MODELS.has(model);
}

export function showsThreeDMaterial(model: string) {
    return !!getJimeng3DModel(model) || isTripoH3(model) || isHunyuan3dFalGenerateModel(model);
}

export function showsThreeDInputImageType(model: string) {
    return isWorldLabs(model);
}

export const HUNYUAN_3D_GENERATE_FAMILY_LABEL = 'Hunyuan 3D - Fal';
export const HUNYUAN_3D_GENERATE_VARIANTS = [
    { id: HUNYUAN_3D_PRO_FAL_MODEL_ID, label: 'Pro', hint: '文生/图生，支持多视角' },
    { id: HUNYUAN_3D_RAPID_FAL_MODEL_ID, label: 'Rapid', hint: '更快的文生/图生' },
] as const;

export function showsHunyuan3dGenerateVariant(model: string) {
    return isHunyuan3dFalGenerateModel(model);
}

function isThreeDCatalogVisible(
    itemId: string,
    current: string,
    configs: Array<{ id?: string }>,
    isModelHidden?: (modelId: string) => boolean,
): boolean {
    if (itemId === current) return true;
    const listed = configs.some((config) => config.id === itemId);
    if (!listed || !isModelHidden) return true;
    return !isModelHidden(itemId);
}

export function listHunyuan3dGenerateVariants(params: {
    currentModel?: string | null;
    apiConfigs?: Array<{ id?: string; type?: string }>;
    isModelHidden?: (modelId: string) => boolean;
}): Array<{ id: string; label: string; hint: string }> {
    const current = String(params.currentModel || '').trim();
    const configs = (params.apiConfigs || []).filter((item) => item?.type === '3D' && String(item.id || '').trim());
    return HUNYUAN_3D_GENERATE_VARIANTS.filter((item) =>
        isThreeDCatalogVisible(item.id, current, configs, params.isModelHidden),
    ).map((item) => ({ id: item.id, label: item.label, hint: item.hint }));
}

export function normalizeThreeDModel(model?: string | null): string {
    if (!model) return DEFAULT_3D_MODEL;
    if (model.startsWith('custom-workbench-3d-')) return model;
    if (getJimeng3DModel(model)) return model;
    if (isRunningHubModel(model)) return model;
    if (isHunyuan3dFalModel(model)) return model;
    if (isTripoH3(model)) return TRIPO_H3_MODEL;
    if (isWorldLabs(model)) return model;
    return DEFAULT_3D_MODEL;
}

export function listThreeDPickerModels(params: {
    apiConfigs?: Array<{ id?: string; type?: string; provider?: string; enabled?: boolean }>;
    currentModel?: string | null;
    isModelHidden?: (modelId: string) => boolean;
}): Array<{ id: string; label: string; description?: string }> {
    const current = String(params.currentModel || '').trim();
    const configs = (params.apiConfigs || []).filter((item) => item?.type === '3D' && String(item.id || '').trim());
    const catalogIds = new Set<string>(THREE_D_MODELS.map((item) => item.id));
    const catalog: Array<{ id: string; label: string; description?: string }> = [];
    let hunyuanGenerateListed = false;
    for (const item of THREE_D_MODELS) {
        if (isHunyuan3dFalGenerateModel(item.id)) {
            if (hunyuanGenerateListed) continue;
            hunyuanGenerateListed = true;
            const visibleMembers = listHunyuan3dGenerateVariants({
                currentModel: current,
                apiConfigs: configs,
                isModelHidden: params.isModelHidden,
            });
            if (visibleMembers.length === 0) continue;
            const selected =
                visibleMembers.some((member) => member.id === current) ? current : visibleMembers[0].id;
            catalog.push({
                id: selected,
                label: HUNYUAN_3D_GENERATE_FAMILY_LABEL,
                description: '文生/图生网格，Pro 支持多视角',
            });
            continue;
        }
        if (isWorldLabs(item.id) && item.id !== current) continue;
        if (!isThreeDCatalogVisible(item.id, current, configs, params.isModelHidden)) continue;
        catalog.push({ id: item.id, label: item.label, description: item.description });
    }
    const extras = configs
        .filter((config) => {
            const id = String(config.id || '').trim();
            if (!id || catalogIds.has(id) || isAbotWorldModel(id) || config.enabled === false) return false;
            if (id === current || !params.isModelHidden) return true;
            return !params.isModelHidden(id);
        })
        .map((config) => ({
            id: String(config.id || '').trim(),
            label: String(config.provider || config.id || '').trim() || String(config.id),
        }));
    return [...catalog, ...extras];
}

export function detectFormat(url: string): string {
    const clean = url.split('?')[0].split('#')[0].toLowerCase();
    const ext = clean.split('.').pop() ?? '';
    if (ext === 'glb' || ext === 'gltf') return 'glb';
    if (ext === 'obj') return 'obj';
    if (ext === 'fbx') return 'fbx';
    if (ext === 'spz') return 'spz';
    return ext;
}

function isKnownMeshFormat(format?: string | null): format is 'glb' | 'gltf' {
    return format === 'glb' || format === 'gltf';
}

export const lodUrlByLevel = (meta?: ThreedMeta | null, level = '100k') =>
    meta?.lod_assets?.find((item) => item.level === level)?.url;

export const spzUrlByLevel = (meta?: ThreedMeta | null, level = '100k') =>
    meta?.lod_assets?.find((item) => item.format === 'spz' && item.level === level)?.url;

export function anySpzUrl(meta?: ThreedMeta | null): string | undefined {
    return (
        spzUrlByLevel(meta, 'full_res') ??
        spzUrlByLevel(meta, '100k') ??
        meta?.lod_assets?.find((item) => item.format === 'spz')?.url
    );
}

export function glbUrl(meta?: ThreedMeta | null): string | undefined {
    const lodGlb = meta?.lod_assets?.find((item) => isKnownMeshFormat(item.format))?.url;
    if (lodGlb) return lodGlb;
    const url = meta?.source_url;
    if (!url) return undefined;
    const declared = meta?.source_format;
    if (isKnownMeshFormat(declared)) return url;
    const detected = detectFormat(url);
    if (isKnownMeshFormat(detected)) return url;
    if (declared === 'obj' || declared === 'spz' || detected === 'obj' || detected === 'spz') return undefined;
    // Fal CDN 常无后缀：生成结果已标明网格时仍用于预览
    if (declared && declared !== 'obj' && declared !== 'spz') return url;
    return undefined;
}

export const hasLodAssets = (meta?: ThreedMeta | null) => !!meta?.lod_assets && meta.lod_assets.length > 0;
export const isImported = (meta?: ThreedMeta | null) => meta?.asset_source === 'imported' && !!(meta.source_url || meta.source_asset_id);
export const isImportedObject = (meta?: ThreedMeta | null) => isImported(meta) && meta?.imported_asset_kind === 'object';
export const isGeneratedObject = (meta?: ThreedMeta | null) =>
    meta?.asset_source === 'generated' && meta.imported_asset_kind === 'object' && !!(meta.source_url || meta.source_asset_id);
export const isObjectAsset = (meta?: ThreedMeta | null) => isImportedObject(meta) || isGeneratedObject(meta);
export const hasRenderableAsset = (meta?: ThreedMeta | null) => hasLodAssets(meta) || isImported(meta) || isGeneratedObject(meta);
export const isPanorama = (meta?: ThreedMeta | null) => !!meta?.pano_url && !hasRenderableAsset(meta);

export function hasOwn3DContent(meta?: ThreedMeta | null): boolean {
    if (!meta) return false;
    return !!(
        hasRenderableAsset(meta) ||
        meta.source_url ||
        meta.pano_url ||
        meta.collider_mesh_url ||
        meta.rendered_image_url ||
        meta.src_thumbnail_url ||
        meta.extensions?.worldlabs?.world_id ||
        meta.extensions?.worldlabs?.world_marble_url
    );
}

export function resolveKind({
    outputType,
    threedMeta,
}: {
    outputType?: string;
    threedMeta?: ThreedMeta | null;
}): ThreeDResourceKind {
    if (outputType === 'asset') return 'object';
    if (outputType === 'world') return 'scene';
    return isObjectAsset(threedMeta) ? 'object' : 'scene';
}

export function toSourceKind(meta?: ThreedMeta | null, outputType?: string): ThreeDSourceKind {
    if (!meta) return outputType === 'asset' ? 'world-object' : 'world-scene';
    if (isPanorama(meta)) return 'panorama';
    return resolveKind({ outputType, threedMeta: meta }) === 'object' ? 'world-object' : 'world-scene';
}

export function resolvePreviewAsset(meta?: ThreedMeta | null) {
    if (!meta) return null;
    const mesh = glbUrl(meta);
    if (mesh) return { kind: 'glb' as const, url: mesh };
    const format = meta.source_url ? (meta.source_format ?? detectFormat(meta.source_url)) : undefined;

    const lods = meta.lod_assets?.filter((item) => item.format === 'spz') ?? [];
    const low = lods.find((item) => item.level === '100k')?.url ?? lods.find((item) => item.level !== 'full_res')?.url;
    const full = lods.find((item) => item.level === 'full_res')?.url;
    const base = format === 'spz' ? meta.source_url : undefined;
    const url = low ?? base ?? full ?? lods[0]?.url;
    if (!url) return null;
    const fullRes = full ?? base;
    return {
        kind: 'spz' as const,
        previewUrl: url,
        ...(fullRes && fullRes !== url ? { fullResUrl: fullRes } : {}),
    };
}

export function readThreeDSettings(settings?: Record<string, unknown> | null) {
    const model = normalizeThreeDModel(typeof settings?.model === 'string' ? settings.model : undefined);
    const outputType =
        settings?.threeDOutputType === 'asset' || settings?.threeDOutputType === 'world'
            ? settings.threeDOutputType
            : defaultOutputType(model);
    const jimeng = getJimeng3DModel(model);
    const quality = String(settings?.jimeng3DQuality || '');
    const jimengQuality = jimeng?.qualities.includes(quality) ? quality : 'medium';
    const jimengAddTexture = Boolean((jimeng as { addTexture?: boolean } | undefined)?.addTexture);
    const jimengMode: 'image_to_3d' | 'add_texture' | undefined = jimengAddTexture && settings?.jimeng3DMode === 'add_texture' ? 'add_texture' : (jimengAddTexture ? 'image_to_3d' : undefined);
    const smoothnessValues = (jimeng as { smoothness?: string[] } | undefined)?.smoothness;
    const rawSmoothness = String(settings?.jimeng3DSmoothness || '');
    const jimengSmoothness: 'smooth' | 'micro' | undefined = smoothnessValues?.includes(rawSmoothness)
        ? (rawSmoothness as 'smooth' | 'micro')
        : (smoothnessValues?.length ? (smoothnessValues[0] as 'smooth' | 'micro') : undefined);
    const jimengViewSlots = Array.isArray(settings?.jimeng3DViewSlots)
        ? settings.jimeng3DViewSlots.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        : undefined;
    const addTextureTextures = (jimeng as { addTextureTextures?: string[] } | undefined)?.addTextureTextures;
    const allowPbr = !jimeng ? true : jimengMode === 'add_texture'
        ? Boolean(addTextureTextures?.includes('detailed'))
        : jimeng.textures.includes('detailed');
    const material: ThreeDMaterial =
        jimeng && jimengMode === 'add_texture' && settings?.threeDMaterial === 'geometry' ? 'texture' :
        jimeng && !allowPbr && settings?.threeDMaterial === 'pbr' ? 'texture' :
        settings?.threeDMaterial === 'geometry' ||
        settings?.threeDMaterial === 'texture' ||
        settings?.threeDMaterial === 'pbr'
            ? settings.threeDMaterial
            : 'texture';
    const sourceKind: ThreeDSourceKind | undefined =
        settings?.threeDSourceKind === 'panorama' || settings?.threeDSourceKind === 'world-object' || settings?.threeDSourceKind === 'world-scene'
            ? settings.threeDSourceKind : undefined;
    const inputImageType: ThreeDInputImageType =
        settings?.threeDInputImageType === 'pano' || settings?.isPano === true ? 'pano' : 'flat';
    const faceCount = typeof settings?.threeDFaceCount === 'number' ? settings.threeDFaceCount : undefined;
    const meta = isThreedMeta(settings?.threedMeta) ? settings.threedMeta : undefined;
    const pendingRequest = isPendingRequest(settings?.pendingThreeDRequest)
        ? settings.pendingThreeDRequest
        : undefined;
    return {
        model,
        outputType,
        material,
        faceCount,
        inputImageType,
        nodeRole: typeof settings?.threeDNodeRole === 'string' ? settings.threeDNodeRole : 'resource',
        meta,
        sourceNodeId: typeof settings?.threeDSourceNodeId === 'string' ? settings.threeDSourceNodeId : undefined,
        sourceKind,
        sourceSnapshot: isThreedMeta(settings?.threeDSourceSnapshot) ? settings.threeDSourceSnapshot : undefined,
        pendingRequest,
        ...(jimeng ? { jimengQuality } : {}),
        ...(jimengMode ? { jimengMode } : {}),
        ...(jimengSmoothness ? { jimengSmoothness } : {}),
        ...(jimengViewSlots?.length ? { jimengViewSlots } : {}),
    };
}

export function isThreedMeta(value: unknown): value is ThreedMeta {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isPendingRequest(value: unknown): value is ThreeDGenerationRequest {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const item = value as ThreeDGenerationRequest;
    return typeof item.nodeId === 'string' && typeof item.model === 'string';
}

export function nodeSurfacePreview(meta?: ThreedMeta | null, outputType?: ThreeDOutputType) {
    const hasContent = hasOwn3DContent(meta);
    const kind = resolveKind({ outputType, threedMeta: meta });
    const isObject = kind === 'object';
    return {
        hasContent,
        isObject,
        renderedImageUrl: meta?.rendered_image_url || meta?.src_thumbnail_url || '',
        thumbnailUrl: meta?.src_thumbnail_url || meta?.rendered_image_url || '',
    };
}

export function buildThreeDGenerationRequest(input: {
    nodeId: string;
    prompt?: string;
    settings?: Record<string, unknown> | null;
    imageUrls?: string[];
    textContents?: string[];
}): ThreeDGenerationRequest {
    const threeD = readThreeDSettings(input.settings);
    const model = threeD.model;
    const output = modelOutput(model);
    return {
        nodeId: input.nodeId,
        model,
        outputType: output.outputType,
        representation: output.representation,
        prompt: input.prompt?.trim() || '',
        material: threeD.material,
        ...(threeD.faceCount !== undefined ? { faceCount: threeD.faceCount } : {}),
        inputImageType: threeD.inputImageType,
        imageUrls: (input.imageUrls || []).filter((url) => typeof url === 'string' && url.trim().length > 0),
        textContents: (input.textContents || []).filter((text) => typeof text === 'string' && text.trim().length > 0),
        sourceFileUrl: threeD.meta?.source_url,
        ...(threeD.meta?.source_asset_id ? { sourceAssetId: threeD.meta.source_asset_id } : {}),
        ...(threeD.jimengQuality ? { jimengQuality: threeD.jimengQuality } : {}),
        ...(threeD.jimengMode ? { jimengMode: threeD.jimengMode } : {}),
        ...(threeD.jimengSmoothness ? { jimengSmoothness: threeD.jimengSmoothness } : {}),
        ...(threeD.jimengViewSlots?.length ? { jimengViewSlots: threeD.jimengViewSlots } : {}),
        createdAt: Date.now(),
    };
}

export function validateThreeDGeneration(request: ThreeDGenerationRequest): { ok: true } | { ok: false; message: string } {
    const hasPrompt = request.prompt.length > 0 || request.textContents.some((text) => text.trim().length > 0);
    const imageCount = request.imageUrls.length;
    const jimeng = getJimeng3DModel(request.model);
    if (jimeng) {
        if (request.jimengMode === 'add_texture') {
            if (!request.sourceFileUrl && !request.sourceAssetId) {
                return { ok: false, message: '添加纹理请先生成一个 3D GLB 模型' };
            }
            if (imageCount !== 1) return { ok: false, message: '添加纹理需要连接 1 张参考图' };
            if (hasPrompt) return { ok: false, message: '添加纹理不支持输入提示词，请清空文字' };
        } else {
            if (imageCount > jimeng.maxImages) return { ok: false, message: `此模型最多支持 ${jimeng.maxImages} 张参考图` };
            if (imageCount && hasPrompt) return { ok: false, message: '即梦图生 3D 不支持同时输入文字，请清空提示词并断开文字节点' };
            if (!imageCount && !jimeng.maxChars) return { ok: false, message: 'Seed3D 3.0 请连接 1～6 张参考图（正、背、左、右、顶、底）' };
            if ([request.prompt, ...request.textContents].filter(Boolean).join('\n').length > jimeng.maxChars) {
                return { ok: false, message: `此模型最多支持 ${jimeng.maxChars} 字提示词` };
            }
        }
    }
    if (isHunyuan3dFalTopologyModel(request.model)) {
        if (!request.sourceFileUrl) {
            return { ok: false, message: '请先用 Pro / Rapid 生成一个 3D 模型，再优化拓扑' };
        }
        return { ok: true };
    }
    if (isHunyuan3dFalGenerateModel(request.model) || isTripoH3(request.model)) {
        if (!hasPrompt && imageCount === 0) {
            return { ok: false, message: isTripoH3(request.model) ? '请先写提示词，或连入 1～4 张参考图' : '请先写提示词，或连入 1 张参考图' };
        }
        if (isTripoH3(request.model) && imageCount > TRIPO_H3_MULTIVIEW_MAX) {
            return { ok: false, message: 'Tripo H3.1 最多连入 4 张参考图（前/左/后/右）' };
        }
        return { ok: true };
    }
    if (!hasPrompt && imageCount === 0) {
        return { ok: false, message: '请先写提示词，或连入参考图' };
    }
    return { ok: true };
}

export function applyThreeDGenerationResult(
    settings: Record<string, unknown> | undefined,
    meta: ThreedMeta,
): Record<string, unknown> {
    const current = readThreeDSettings(settings);
    const outputType = current.outputType;
    const preview = nodeSurfacePreview(meta, outputType);
    return {
        ...(settings || {}),
        model: current.model,
        threeDOutputType: outputType,
        threeDMaterial: current.material,
        threeDInputImageType: current.inputImageType,
        isPano: current.inputImageType === 'pano',
        threeDNodeRole: current.nodeRole || 'resource',
        threedMeta: meta,
        pendingThreeDRequest: undefined,
        previewUrl: preview.renderedImageUrl || preview.thumbnailUrl || undefined,
    };
}

export function defaultThreeDNodeSettings(): Record<string, unknown> {
    return {
        model: DEFAULT_3D_MODEL,
        threeDOutputType: defaultOutputType(DEFAULT_3D_MODEL),
        threeDMaterial: 'texture',
        threeDInputImageType: 'flat',
        isPano: false,
        threeDNodeRole: 'resource',
    };
}

export function defaultThreeDStudioSettings(source: {
    sourceNodeId: string;
    sourceKind: ThreeDSourceKind;
    sourceSnapshot?: ThreedMeta;
    title?: string;
}): Record<string, unknown> {
    return {
        threeDNodeRole: 'source-asset',
        threeDSourceNodeId: source.sourceNodeId,
        threeDSourceKind: source.sourceKind,
        threeDSourceSnapshot: source.sourceSnapshot,
        threedMeta: source.sourceSnapshot,
        threeDOutputType: source.sourceKind === 'world-object' ? 'asset' : 'world',
    };
}
