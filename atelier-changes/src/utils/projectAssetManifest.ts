import { workbenchMediaKind } from './workbenchFs';
/**
 * 项目管理素材清单：语义化 assetKey（非 asset_0）、字段与节点绑定，打开后恢复灯箱原图映射。
 */

import { saveProjectAsset, saveProjectAssetBlob, getProjectAssetBlob } from './projectStore';
import { assetStore } from './assetStore';
import { contentStore } from './contentStore';
import { registerDisplayUrlAssetId, isTrustedSessionBlobUrl } from './helpers';
import type { CanvasNode } from '../types';
import { isGlobalOssUploadEnabled, isOssPublicHttpUrl } from './globalOssMaterial';
import { sha256Blob } from './projectAssetHash';
import { isCanvasLocalCacheMode, isTauriAssetProtocolUrl, isTauriAssetUrlUnderCurrentCacheRoot } from './canvasStorageMode';
import {
  resolveCanvasNodeThumbAssetId,
  resolveCanvasNodeThumbAssetIds,
  isGenNodeFullResolutionThumbUrl,
} from './canvasNodeThumbUrl';

/** payload 中过大 base64 的占位引用，实际文件在 project management/{id}/assets/ */
export const PROJECT_ASSET_REF = '__projectAsset' as const;

export type ProjectAssetRole =
  | 'content'
  | 'full'
  | 'thumb'
  | 'previewMj'
  | 'mj'
  | 'selectedPreview'
  | 'mask'
  | 'other';

export type ProjectAssetManifestEntry = {
  assetKey: string;
  nodeId: string;
  /** 如 content、settings.generatedImages[0].fullUrl */
  field: string;
  role: ProjectAssetRole;
  index?: number;
};

export type ProjectAssetManifest = {
  version: 1;
  projectId: string;
  updatedAt: number;
  entries: ProjectAssetManifestEntry[];
  /** 绘画/视频节点：灯箱与下载用的主原图 assetKey */
  canonicalFullByNode: Record<string, string>;
};

const MANIFEST_FILENAME = 'assets-manifest.json';

export function sanitizeProjectAssetKeyPart(id: string): string {
  return String(id || 'unknown')
    .replace(/[^\w.-]+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 72);
}

/** 生成唯一语义化文件名（不含扩展名） */
export function buildSemanticProjectAssetKey(
  nodeId: string,
  role: ProjectAssetRole,
  index?: number,
  used?: Set<string>
): string {
  const base =
    index !== undefined && index >= 0
      ? `${sanitizeProjectAssetKeyPart(nodeId)}_${role}_${index}`
      : `${sanitizeProjectAssetKeyPart(nodeId)}_${role}`;
  if (!used) return base;
  let key = base;
  let n = 2;
  while (used.has(key)) {
    key = `${base}_dup${n}`;
    n += 1;
  }
  used.add(key);
  return key;
}

export function projectScopedAssetId(projectId: string, assetKey: string): string {
  return `pm_${projectId}_${assetKey}`;
}

/** 解析 `pm_{projectId}_{assetKey}`，用于从项目素材目录恢复缩略图 */
export function parseProjectScopedAssetId(scopedId: string): { projectId: string; assetKey: string } | null {
  const t = String(scopedId || '').trim();
  if (!t.startsWith('pm_')) return null;
  const m = t.match(/^pm_(project_(?:teaching_)?\d+_[a-z0-9]+)_(.+)$/i);
  if (!m) return null;
  return { projectId: m[1], assetKey: m[2] };
}

function isBase64Media(s: unknown): s is string {
  return (
    typeof s === 'string' &&
    (s.startsWith('data:image/') || s.startsWith('data:video/') || s.startsWith('data:audio/'))
  );
}

export function isProjectAssetRef(v: unknown): v is { __projectAsset: true; key: string } {
  return (
    typeof v === 'object' &&
    v !== null &&
    (v as Record<string, unknown>).__projectAsset === true &&
    typeof (v as Record<string, unknown>).key === 'string'
  );
}

/** 字段路径 → 角色 + 数组下标 */
export function inferAssetRoleFromFieldPath(fieldPath: string): { role: ProjectAssetRole; index?: number } {
  if (fieldPath === 'content') return { role: 'content' };
  if (fieldPath === 'maskContent') return { role: 'mask' };
  if (fieldPath === 'selectedPreviewImage') return { role: 'selectedPreview' };
  const fullM = fieldPath.match(/generatedImages\[(\d+)\]\.fullUrl$/);
  if (fullM) return { role: 'full', index: parseInt(fullM[1], 10) };
  const thumbM = fieldPath.match(/generatedImages\[(\d+)\]\.thumbUrl$/);
  if (thumbM) return { role: 'thumb', index: parseInt(thumbM[1], 10) };
  const urlM = fieldPath.match(/generatedImages\[(\d+)\]\.url$/);
  if (urlM) return { role: 'full', index: parseInt(urlM[1], 10) };
  const pm = fieldPath.match(/^previewMjImages\[(\d+)\]$/);
  if (pm) return { role: 'previewMj', index: parseInt(pm[1], 10) };
  const mj = fieldPath.match(/^mjImages\[(\d+)\]$/);
  if (mj) return { role: 'mj', index: parseInt(mj[1], 10) };
  const batch = fieldPath.match(/^batchImages\[(\d+)\]$/);
  if (batch) return { role: 'previewMj', index: parseInt(batch[1], 10) };
  return { role: 'other' };
}

type ExtractTarget = {
  parent: Record<string, unknown> | unknown[];
  key: string | number;
  value: string;
  nodeId: string;
  fieldPath: string;
};

function collectOversizedFromNode(node: CanvasNode, maxLen: number, out: ExtractTarget[]): void {
  const nodeId = node.id;
  const isInputImageNode = node.type === 'input-image';
  const inputImageMediaType = (node.settings as Record<string, unknown> | undefined)?.mediaType as
    | string
    | undefined;
  const extractInputImageContent =
    isInputImageNode && inputImageMediaType !== 'video' && inputImageMediaType !== 'audio';

  const visit = (obj: unknown, parent: Record<string, unknown> | unknown[], key: string | number, fieldPath: string) => {
    const minLen =
      extractInputImageContent && fieldPath === 'content' ? 0 : maxLen;
    if (isBase64Media(obj) && obj.length > minLen) {
      out.push({ parent, key, value: obj, nodeId, fieldPath });
      return;
    }
    if (Array.isArray(obj)) {
      obj.forEach((item, i) => visit(item, obj, i, `${fieldPath}[${i}]`));
      return;
    }
    if (obj !== null && typeof obj === 'object' && !isProjectAssetRef(obj)) {
      for (const k of Object.keys(obj as Record<string, unknown>)) {
        const childPath = fieldPath ? `${fieldPath}.${k}` : k;
        visit((obj as Record<string, unknown>)[k], obj as Record<string, unknown>, k, childPath);
      }
    }
  };

  const settings = (node.settings || {}) as Record<string, unknown>;
  const genImages = settings.generatedImages as Array<Record<string, unknown>> | undefined;
  const idx = Math.max(0, Number(settings.selectedMjImageIndex ?? 0));
  const selectedFull =
    Array.isArray(genImages) && genImages[idx]
      ? (typeof genImages[idx].fullUrl === 'string'
          ? genImages[idx].fullUrl
          : typeof genImages[idx].url === 'string'
            ? genImages[idx].url
            : '')
      : '';
  const contentStr = typeof node.content === 'string' ? node.content : '';
  if (contentStr && (!selectedFull || contentStr !== selectedFull)) {
    visit(node.content, node as unknown as Record<string, unknown>, 'content', 'content');
  }
  if (node.maskContent) visit(node.maskContent, node as unknown as Record<string, unknown>, 'maskContent', 'maskContent');
  if (Array.isArray(node.previewMjImages)) {
    const pmArr = node.previewMjImages;
    pmArr.forEach((u, i) => {
      if (typeof u === 'string') visit(u, pmArr, i, `previewMjImages[${i}]`);
    });
  }
  if (typeof node.selectedPreviewImage === 'string') {
    const selContent = typeof node.content === 'string' ? node.content : '';
    if (!selContent || node.selectedPreviewImage !== selContent) {
      visit(node.selectedPreviewImage, node as unknown as Record<string, unknown>, 'selectedPreviewImage', 'selectedPreviewImage');
    }
  }
  if (node.type === 'image-wash' && settings.washOriginalUrl) {
    visit(settings.washOriginalUrl, settings, 'washOriginalUrl', 'settings.washOriginalUrl');
  }
  if (node.type === 'image-upscale' && settings.upscaleOriginalUrl) {
    visit(settings.upscaleOriginalUrl, settings, 'upscaleOriginalUrl', 'settings.upscaleOriginalUrl');
  }
  if (Array.isArray(settings.mjImages)) {
    const mjArr = settings.mjImages as string[];
    mjArr.forEach((u, i) => {
      if (typeof u === 'string') visit(u, mjArr, i, `settings.mjImages[${i}]`);
    });
  }
  if (Array.isArray(settings.batchImages)) {
    const batchArr = settings.batchImages as string[];
    batchArr.forEach((u, i) => {
      if (typeof u === 'string') visit(u, batchArr, i, `settings.batchImages[${i}]`);
    });
  }
  if (Array.isArray(settings.generatedImages)) {
    (settings.generatedImages as Array<Record<string, unknown>>).forEach((img, i) => {
      if (img && typeof img === 'object') {
        const full = typeof img.fullUrl === 'string' ? img.fullUrl : typeof img.url === 'string' ? img.url : '';
        if (typeof img.fullUrl === 'string') visit(img.fullUrl, img, 'fullUrl', `settings.generatedImages[${i}].fullUrl`);
        if (typeof img.url === 'string' && img.url !== full) visit(img.url, img, 'url', `settings.generatedImages[${i}].url`);
        if (typeof img.thumbUrl === 'string' && img.thumbUrl !== full) {
          visit(img.thumbUrl, img, 'thumbUrl', `settings.generatedImages[${i}].thumbUrl`);
        }
      }
    });
  }
}

/** 遍历 payload 中非节点部分的大块 base64（兜底） */
function collectOversizedFromRest(
  payload: Record<string, unknown>,
  maxLen: number,
  out: ExtractTarget[]
): void {
  const skip = new Set(['nodes']);
  const walk = (obj: unknown, parent: Record<string, unknown> | unknown[], key: string | number, path: string) => {
    if (isBase64Media(obj) && obj.length > maxLen) {
      out.push({
        parent,
        key,
        value: obj,
        nodeId: 'global',
        fieldPath: path || String(key),
      });
      return;
    }
    if (Array.isArray(obj)) {
      obj.forEach((item, i) => walk(item, obj, i, `${path}[${i}]`));
      return;
    }
    if (obj !== null && typeof obj === 'object' && !isProjectAssetRef(obj)) {
      for (const k of Object.keys(obj as Record<string, unknown>)) {
        walk((obj as Record<string, unknown>)[k], obj as Record<string, unknown>, k, path ? `${path}.${k}` : k);
      }
    }
  };
  for (const k of Object.keys(payload)) {
    if (skip.has(k)) continue;
    walk(payload[k], payload, k, k);
  }
}

/**
 * 将过大 base64 提取到 project assets，使用语义化 key，并生成 manifest。
 */
export async function extractOversizedMediaWithManifest(
  payload: { nodes?: CanvasNode[]; [key: string]: unknown },
  projectId: string,
  maxLen: number,
  onProgress?: (message: string) => void
): Promise<ProjectAssetManifest> {
  if (isGlobalOssUploadEnabled()) {
    onProgress?.('全局 OSS 模式：素材以远程 HTTPS 链接写入，跳过本地 assets 落盘');
    return {
      version: 1,
      projectId,
      updatedAt: Date.now(),
      entries: [],
      canonicalFullByNode: {},
    };
  }

  const targets: ExtractTarget[] = [];
  for (const node of payload.nodes || []) {
    collectOversizedFromNode(node, maxLen, targets);
  }
  collectOversizedFromRest(payload as Record<string, unknown>, maxLen, targets);

  const usedKeys = new Set<string>();
  const entries: ProjectAssetManifestEntry[] = [];
  const canonicalFullByNode: Record<string, string> = {};
  /** 相同图片内容复用同一 assetKey，避免重复写盘 */
  const contentHashToKey = new Map<string, string>();

  if (targets.length > 0) {
    onProgress?.(`正在保存 ${targets.length} 个素材到本地（语义化命名）...`);
  }

  for (const t of targets) {
    const { role, index } = inferAssetRoleFromFieldPath(t.fieldPath);
    const blob = await dataUrlToBlob(t.value);
    const hash = await sha256Blob(blob);
    let assetKey = contentHashToKey.get(hash);
    if (!assetKey) {
      assetKey = buildSemanticProjectAssetKey(t.nodeId, role, index, usedKeys);
      await saveProjectAssetBlob(projectId, assetKey, blob);
      contentHashToKey.set(hash, assetKey);
    }
    (t.parent as Record<string | number, unknown>)[t.key] = { [PROJECT_ASSET_REF]: true, key: assetKey };
    entries.push({
      assetKey,
      nodeId: t.nodeId,
      field: t.fieldPath,
      role,
      index,
    });
  }

  for (const node of payload.nodes || []) {
    if (node.type !== 'gen-image' && node.type !== 'gen-video' && node.type !== 'input-image') continue;
    const nodeEntries = entries.filter((e) => e.nodeId === node.id);
    const settings = (node.settings || {}) as Record<string, unknown>;
    const idx = Math.max(0, Number(settings.selectedMjImageIndex ?? 0));
    const fullEntry =
      nodeEntries.find((e) => e.role === 'full' && e.index === idx) ||
      nodeEntries.find((e) => e.role === 'full') ||
      nodeEntries.find((e) => e.role === 'content') ||
      nodeEntries.find((e) => e.role === 'previewMj' && e.index === idx);
    if (fullEntry) canonicalFullByNode[node.id] = fullEntry.assetKey;
  }

  const manifest: ProjectAssetManifest = {
    version: 1,
    projectId,
    updatedAt: Date.now(),
    entries,
    canonicalFullByNode,
  };

  await saveProjectAssetManifest(projectId, manifest);
  return manifest;
}

export async function saveProjectAssetManifest(projectId: string, manifest: ProjectAssetManifest): Promise<void> {
  await writeManifestJson(projectId, manifest);
}

async function writeManifestJson(projectId: string, manifest: ProjectAssetManifest): Promise<void> {
  const { localCacheManager } = await import('../hooks/useCacheDirectory');
  const { mkdir } = await import('@tauri-apps/plugin-fs');
  const { invoke } = await import('@tauri-apps/api/core');
  const json = JSON.stringify(manifest, null, 2);

  if (localCacheManager.getDirectoryPathTauri()) {
    const base = localCacheManager.getDirectoryPathTauri();
    if (!base) return;
    const dir = `${base.replace(/[/\\]+$/, '')}/project management/${projectId}/assets`;
    await mkdir(dir, { recursive: true });
    await invoke('write_text_file_atomic', { path: `${dir}/${MANIFEST_FILENAME}`, body: json });
    return;
  }

  const handle = localCacheManager.getDirectoryHandle();
  if (!handle) return;
  try {
    const pm = await handle.getDirectoryHandle('project management', { create: true });
    const proj = await pm.getDirectoryHandle(projectId, { create: true });
    const assets = await proj.getDirectoryHandle('assets', { create: true });
    const fh = await assets.getFileHandle(MANIFEST_FILENAME, { create: true });
    const w = await fh.createWritable();
    await w.write(json);
    await w.close();
  } catch (e) {
    console.warn('[projectAssetManifest] write manifest failed:', e);
  }
}

export async function loadProjectAssetManifest(projectId: string): Promise<ProjectAssetManifest | null> {
  const raw = await readManifestJson(projectId);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ProjectAssetManifest;
    if (parsed?.version === 1 && Array.isArray(parsed.entries)) {
      return {
        ...parsed,
        projectId: parsed.projectId || projectId,
        canonicalFullByNode: parsed.canonicalFullByNode || {},
      };
    }
  } catch {
    /* ignore */
  }
  return null;
}

async function readManifestJson(projectId: string): Promise<string | null> {
  const { localCacheManager } = await import('../hooks/useCacheDirectory');
  const { readTextFile } = await import('@tauri-apps/plugin-fs');
  if (localCacheManager.getDirectoryPathTauri()) {
    const base = localCacheManager.getDirectoryPathTauri();
    if (!base) return null;
    const path = `${base.replace(/[/\\]+$/, '')}/project management/${projectId}/assets/${MANIFEST_FILENAME}`;
    try {
      return await readTextFile(path);
    } catch {
      return null;
    }
  }

  const handle = localCacheManager.getDirectoryHandle();
  if (!handle) return null;
  try {
    const pm = await handle.getDirectoryHandle('project management', { create: false });
    const proj = await pm.getDirectoryHandle(projectId, { create: false });
    const assets = await proj.getDirectoryHandle('assets', { create: false });
    const fh = await assets.getFileHandle(MANIFEST_FILENAME, { create: false });
    return await (await fh.getFile()).text();
  } catch {
    return null;
  }
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** 从节点树收集 __projectAsset 引用（须在 resolveProjectAssetRefs 之前调用） */
function collectProjectAssetRefsFromNode(node: CanvasNode, out: ProjectAssetManifestEntry[]): void {
  const nodeId = node.id;
  const visit = (obj: unknown, fieldPath: string) => {
    if (isProjectAssetRef(obj)) {
      const { role, index } = inferAssetRoleFromFieldPath(fieldPath);
      out.push({ assetKey: obj.key, nodeId, field: fieldPath, role, index });
      return;
    }
    if (Array.isArray(obj)) {
      obj.forEach((item, i) => visit(item, `${fieldPath}[${i}]`));
      return;
    }
    if (obj !== null && typeof obj === 'object') {
      for (const k of Object.keys(obj as Record<string, unknown>)) {
        const childPath = fieldPath ? `${fieldPath}.${k}` : k;
        visit((obj as Record<string, unknown>)[k], childPath);
      }
    }
  };

  visit(node.content, 'content');
  if (node.maskContent) visit(node.maskContent, 'maskContent');
  if (Array.isArray(node.previewMjImages)) {
    node.previewMjImages.forEach((_, i) => visit(node.previewMjImages![i], `previewMjImages[${i}]`));
  }
  if (node.selectedPreviewImage !== undefined && node.selectedPreviewImage !== null) {
    visit(node.selectedPreviewImage, 'selectedPreviewImage');
  }
  const settings = (node.settings || {}) as Record<string, unknown>;
  if (node.type === 'image-wash' && settings.washOriginalUrl) {
    visit(settings.washOriginalUrl, 'settings.washOriginalUrl');
  }
  if (node.type === 'image-upscale' && settings.upscaleOriginalUrl) {
    visit(settings.upscaleOriginalUrl, 'settings.upscaleOriginalUrl');
  }
  if (Array.isArray(settings.mjImages)) {
    (settings.mjImages as unknown[]).forEach((_, i) => visit((settings.mjImages as unknown[])[i], `settings.mjImages[${i}]`));
  }
  if (Array.isArray(settings.batchImages)) {
    (settings.batchImages as unknown[]).forEach((_, i) => visit((settings.batchImages as unknown[])[i], `settings.batchImages[${i}]`));
  }
  if (Array.isArray(settings.generatedImages)) {
    (settings.generatedImages as unknown[]).forEach((img, i) => {
      if (img && typeof img === 'object') {
        const g = img as Record<string, unknown>;
        if ('fullUrl' in g) visit(g.fullUrl, `settings.generatedImages[${i}].fullUrl`);
        if ('thumbUrl' in g) visit(g.thumbUrl, `settings.generatedImages[${i}].thumbUrl`);
        if ('url' in g) visit(g.url, `settings.generatedImages[${i}].url`);
      }
    });
  }
  const mats = settings.seedanceMaterials as unknown[] | undefined;
  if (Array.isArray(mats)) {
    mats.forEach((m, i) => {
      if (m && typeof m === 'object') visit((m as Record<string, unknown>).url, `settings.seedanceMaterials[${i}].url`);
    });
  }
}

/**
 * 旧项目兼容：无 assets-manifest.json 时，从 payload 内 __projectAsset 占位推断清单。
 * 仅对「曾拆出过素材文件」的工程有效；纯内嵌 base64/blob 的旧 JSON 无法推断，需重新保存一次。
 */
export function inferManifestFromPayload(
  payload: { nodes?: CanvasNode[] },
  projectId: string
): ProjectAssetManifest | null {
  const entries: ProjectAssetManifestEntry[] = [];
  for (const node of payload.nodes || []) {
    collectProjectAssetRefsFromNode(node, entries);
  }
  if (entries.length === 0) return null;

  const used = new Set<string>();
  const deduped = entries.filter((e) => {
    const k = `${e.nodeId}\0${e.assetKey}\0${e.field}`;
    if (used.has(k)) return false;
    used.add(k);
    return true;
  });

  const canonicalFullByNode: Record<string, string> = {};
  for (const node of payload.nodes || []) {
    if (
      node.type !== 'input-image' &&
      node.type !== 'gen-image' &&
      node.type !== 'gen-video' &&
      node.type !== 'preview'
    ) {
      continue;
    }
    const nodeEntries = deduped.filter((e) => e.nodeId === node.id);
    const pick =
      nodeEntries.find((e) => e.role === 'content') ||
      nodeEntries.find((e) => e.role === 'full') ||
      nodeEntries[0];
    if (pick) canonicalFullByNode[node.id] = pick.assetKey;
  }

  return {
    version: 1,
    projectId,
    updatedAt: Date.now(),
    entries: deduped,
    canonicalFullByNode,
  };
}

/**
 * 打开后是否仍需同步图片输入节点预览（content_ref / 空 content / 缺项目原图映射时）
 */
export function inputImageNodesNeedDisplayResync(
  nodes: CanvasNode[],
  manifest: ProjectAssetManifest
): boolean {
  return nodes.some((node) => {
    if (node.type !== 'input-image') return false;
    const settings = (node.settings || {}) as Record<string, unknown>;
    const mediaType = settings.mediaType as string | undefined;
    if (mediaType === 'video' || mediaType === 'audio') return false;
    const content = typeof node.content === 'string' ? node.content.trim() : '';
    // 全局 OSS URL 项目：content 已是 HTTPS，无需再从项目素材目录重建预览
    if (content.startsWith('http') && settings._ossUrlOnlyMode) return false;
    if (!content || contentStore.isContentRef(content)) return true;
    // 项目文件中的 blob: URL 只在保存它的应用会话有效；重新打开时必须从项目素材重建。
    // 即使 manifest key 已对齐，也不能把上个会话的 blob 误判为可展示内容。
    if (content.startsWith('blob:')) return true;
    if (!content.startsWith('http')) return true;
    const fullKey = manifest.canonicalFullByNode[node.id];
    if (fullKey && settings._projectFullAssetKey !== fullKey) return true;
    return false;
  });
}

/**
 * 项目管理打开后：图片输入节点画布预览须与项目内原图一致。
 * - content_ref：旧 thumbnailStore 预览可能错位，按 pm_ 原图重建预览并清懒加载缓存
 * - 直接 blob：用项目原图 blob 覆盖，避免残留其它节点的错误 blob
 */
export async function resyncInputImageDisplayAfterProjectOpen(
  nodes: CanvasNode[],
  manifest: ProjectAssetManifest,
  projectId: string
): Promise<CanvasNode[]> {
  const { contentStore } = await import('./contentStore');
  const { thumbnailStore } = await import('./thumbnailStore');
  const { invalidateLazyContentCacheForRef } = await import('../hooks/useLazyContent');

  await assetStore.init();
  await contentStore.init();

  return Promise.all(
    nodes.map(async (node) => {
      if (node.type !== 'input-image') return node;

      const settings = { ...(node.settings || {}) } as Record<string, unknown>;
      const mediaType = settings.mediaType as string | undefined;
      if (mediaType === 'video' || mediaType === 'audio') return node;

      const nodeEntries = manifest.entries.filter((e) => e.nodeId === node.id);
      let fullKey = manifest.canonicalFullByNode[node.id];
      if (!fullKey) {
        fullKey =
          nodeEntries.find((e) => e.role === 'content')?.assetKey ||
          nodeEntries.find((e) => e.role === 'full')?.assetKey ||
          '';
      }
      if (!fullKey) return node;

      const pmId = projectScopedAssetId(projectId, fullKey);
      let fullBlob: Blob | null = null;
      try {
        fullBlob = await assetStore.getAssetBlob(pmId);
      } catch {
        /* ignore */
      }
      if (!fullBlob) {
        fullBlob = await getProjectAssetBlob(projectId, fullKey);
        if (fullBlob) {
          try {
            await assetStore.saveBlobAsset(pmId, fullBlob, '', undefined, { silent: true });
          } catch {
            /* ignore */
          }
        }
      }
      // 不再走 getProjectAsset→data URL→blob（堆膨胀）；仅二进制 Blob 路径
      if (!fullBlob || !fullBlob.type.startsWith('image/')) return node;

      settings._projectId = projectId;
      settings._projectFullAssetKey = fullKey;
      settings._contentAssetId = pmId;
      settings._localCacheAssetId = pmId;

      const content = typeof node.content === 'string' ? node.content.trim() : '';
      const fullBlobUrl = URL.createObjectURL(fullBlob);
      registerDisplayUrlAssetId(fullBlobUrl, pmId);
      settings._canvasDisplayPreviewUrl = await resolveCanvasLightShellPreviewUrlForNode(
        node,
        pmId,
        fullBlobUrl,
      );
      // 旧项目重新打开时，settings._blobUrl 可能是上次会话的 blob: 已失效；
      // 用刚创建的 fullBlobUrl 覆盖，确保下游 API（参考图）/编辑面板拿到的是「活的」原图，
      // 不会触发 "Blob URL 已失效或无法访问"。
      settings._blobUrl = fullBlobUrl;

      if (contentStore.isContentRef(content)) {
        invalidateLazyContentCacheForRef(content);
        const contentId = contentStore.extractId(content);
        await thumbnailStore.delete(contentId);
        try {
          const dataUrl = await blobToDataUrl(fullBlob);
          await thumbnailStore.storeWithThumbnails(contentId, dataUrl);
        } catch (e) {
          console.warn('[projectAssetManifest] 重建图片输入预览失败:', contentId, e);
        }
        // 画布展示改用项目原图 blob，避免 content_ref 仍走旧预览缓存而和灯箱原图不一致
        return {
          ...node,
          content: fullBlobUrl,
          settings: {
            ...settings,
            mediaRevision: (Number(settings.mediaRevision) || 0) + 1,
          },
          _contentAssetId: pmId,
        };
      }

      return {
        ...node,
        content: fullBlobUrl,
        settings: {
          ...settings,
          mediaRevision: (Number(settings.mediaRevision) || 0) + 1,
        },
        _contentAssetId: pmId,
      };
    })
  );
}

const CANVAS_LIGHT_SHELL_NODE_TYPES = new Set(['input-image', 'gen-image', 'gen-video']);

function isStalePersistedSessionBlob(url: string): boolean {
  const u = String(url || '').trim();
  return u.startsWith('blob:') && isCanvasLocalCacheMode() && !isTrustedSessionBlobUrl(u);
}

function isTrustedCanvasPreviewUrl(url: string): boolean {
  const u = String(url || '').trim();
  if (!u || contentStore.isContentRef(u)) return false;
  if (workbenchMediaKind(u) === 'image' || u.startsWith('data:image')) return true;
  if (isTauriAssetProtocolUrl(u)) return isTauriAssetUrlUnderCurrentCacheRoot(u);
  if (/^https?:\/\//i.test(u)) return true;
  if (u.startsWith('blob:')) return isTrustedSessionBlobUrl(u);
  return false;
}

function isValidLightShellPreviewUrl(node: CanvasNode, url: string): boolean {
  const u = String(url || '').trim();
  if (!u || contentStore.isContentRef(u)) return false;
  if (node.type === 'gen-image' || node.type === 'gen-video') {
    if (isGenNodeFullResolutionThumbUrl(node, u)) return false;
    if (workbenchMediaKind(u) === 'image' || u.startsWith('data:image')) return true;
    if (isTauriAssetProtocolUrl(u)) {
      return isTauriAssetUrlUnderCurrentCacheRoot(u);
    }
    if (/^https?:\/\//i.test(u) && /\/thumbnails\//i.test(u)) return true;
    if (u.startsWith('blob:') && isTrustedSessionBlobUrl(u)) return true;
    return false;
  }
  return isTrustedCanvasPreviewUrl(u);
}

async function createGenNodeLightShellPreviewFromContent(node: CanvasNode): Promise<string> {
  if (node.type !== 'gen-image' && node.type !== 'gen-video') return '';
  const content = typeof node.content === 'string' ? node.content.trim() : '';
  if (!content || contentStore.isContentRef(content)) return '';
  if (!content.startsWith('blob:') && !content.startsWith('data:image')) return '';
  try {
    const { createThumbnailForAi } = await import('./helpers');
    const { url } = await createThumbnailForAi(content, 256);
    if (url && !isGenNodeFullResolutionThumbUrl(node, url)) return url;
  } catch {
    /* ignore */
  }
  return '';
}

async function resolveCanvasLightShellPreviewUrlForNode(
  node: CanvasNode,
  primaryAssetId: string,
  fallbackDisplayUrl?: string,
): Promise<string> {
  const fallback = String(fallbackDisplayUrl || '').trim();
  const { readLocalPreviewThumbnailAsUrl, resolveLocalCachedDisplayUrls } = await import(
    './historyLocalAssetResolve'
  );

  const tryAssetIds = [
    primaryAssetId,
    ...resolveCanvasNodeThumbAssetIds(node, fallback),
  ].filter((id, index, all) => {
    const trimmed = String(id || '').trim();
    return trimmed && all.indexOf(trimmed) === index;
  });

  for (const assetId of tryAssetIds) {
    try {
      const preview = await readLocalPreviewThumbnailAsUrl(assetId);
      if (preview && isValidLightShellPreviewUrl(node, preview)) return preview;
    } catch {
      /* ignore */
    }
    try {
      let previewPriority = 0;
      try {
        const { localThumbResolvePriority, localThumbPriorityScore } = await import(
          '../hooks/useCanvasNodeThumbSrc'
        );
        previewPriority = localThumbPriorityScore(localThumbResolvePriority(node));
      } catch { /* ignore */ }
      const resolved = await resolveLocalCachedDisplayUrls(assetId, {
        fallbackCreateThumbMax: 256,
        priority: previewPriority,
      });
      const displayUrl = resolved?.displayUrl?.trim();
      const originalUrl = resolved?.originalUrl?.trim();
      if (
        displayUrl &&
        !contentStore.isContentRef(displayUrl) &&
        displayUrl !== originalUrl &&
        isValidLightShellPreviewUrl(node, displayUrl)
      ) {
        if (displayUrl.startsWith('blob:')) registerDisplayUrlAssetId(displayUrl, assetId);
        return displayUrl;
      }
    } catch {
      /* ignore */
    }
  }

  if (fallback && isValidLightShellPreviewUrl(node, fallback)) return fallback;

  const fromContent = await createGenNodeLightShellPreviewFromContent(node);
  if (fromContent) return fromContent;

  return '';
}

/**
 * 打开后是否需重建轻壳 `_canvasDisplayPreviewUrl`（旧 JSON 里残留的失效 blob:）
 */
export function canvasLightShellPreviewNeedsResync(nodes: CanvasNode[]): boolean {
  if (!isCanvasLocalCacheMode()) return false;
  return nodes.some((node) => {
    if (!CANVAS_LIGHT_SHELL_NODE_TYPES.has(node.type)) return false;
    const settings = (node.settings || {}) as Record<string, unknown>;
    if (node.type === 'input-image') {
      const mediaType = settings.mediaType as string | undefined;
      if (mediaType === 'video' || mediaType === 'audio') return false;
    }
    const preview =
      typeof settings._canvasDisplayPreviewUrl === 'string'
        ? settings._canvasDisplayPreviewUrl.trim()
        : '';
    if (isStalePersistedSessionBlob(preview)) return true;
    if (preview && !isTrustedCanvasPreviewUrl(preview)) return true;
    if (
      (node.type === 'gen-image' || node.type === 'gen-video') &&
      preview &&
      isGenNodeFullResolutionThumbUrl(node, preview)
    ) {
      return true;
    }
    if ((node.type === 'gen-image' || node.type === 'gen-video') && !preview) {
      const content = typeof node.content === 'string' ? node.content.trim() : '';
      const gi = settings.generatedImages as Array<{ thumbUrl?: string; fullUrl?: string; url?: string }> | undefined;
      const hasMedia =
        Boolean(content && !contentStore.isContentRef(content)) ||
        Boolean(Array.isArray(gi) && gi.some((g) => g?.fullUrl || g?.url || g?.thumbUrl));
      const hasPreviewHint =
        Boolean(typeof settings._localPreviewAssetId === 'string' && settings._localPreviewAssetId.trim()) ||
        Boolean(typeof settings._localCacheAssetId === 'string' && settings._localCacheAssetId.trim()) ||
        Boolean(typeof settings._assetId === 'string' && settings._assetId.trim()) ||
        Boolean(typeof settings._contentAssetId === 'string' && settings._contentAssetId.trim());
      if (hasMedia || hasPreviewHint) return true;
    }
    return false;
  });
}

/**
 * 项目管理打开后：为图片输入 / 绘画 / 视频节点重建轻壳缩略图 `_canvasDisplayPreviewUrl`。
 * 旧项目 JSON 持久化的 blob: 仅在上次会话有效；此处从本地 preview WebP / assetId 解析可展示 URL。
 */
export async function resyncCanvasLightShellPreviewAfterProjectOpen(
  nodes: CanvasNode[],
  projectId: string,
): Promise<CanvasNode[]> {
  if (!isCanvasLocalCacheMode()) return nodes;

  // 视口内先 enqueue preview（单并发队列按 priority / 先到先得）
  let ordered = nodes;
  try {
    const { localThumbResolvePriority, compareLocalThumbResolvePriority } = await import(
      '../hooks/useCanvasNodeThumbSrc'
    );
    ordered = [...nodes].sort((a, b) =>
      compareLocalThumbResolvePriority(localThumbResolvePriority(a), localThumbResolvePriority(b)),
    );
  } catch {
    ordered = nodes;
  }

  const results = await Promise.all(
    ordered.map(async (node) => {
      if (!CANVAS_LIGHT_SHELL_NODE_TYPES.has(node.type)) return node;

      const settings = { ...(node.settings || {}) } as Record<string, unknown>;
      if (node.type === 'input-image') {
        const mediaType = settings.mediaType as string | undefined;
        if (mediaType === 'video' || mediaType === 'audio') return node;
      }

      const previewRaw =
        typeof settings._canvasDisplayPreviewUrl === 'string'
          ? settings._canvasDisplayPreviewUrl.trim()
          : '';
      const content = typeof node.content === 'string' ? node.content.trim() : '';
      if (
        previewRaw &&
        isValidLightShellPreviewUrl(node, previewRaw) &&
        !isStalePersistedSessionBlob(previewRaw)
      ) {
        return node;
      }
      if (previewRaw && isGenNodeFullResolutionThumbUrl(node, previewRaw)) {
        delete settings._canvasDisplayPreviewUrl;
      }

      const primaryAssetId =
        (typeof settings._localPreviewAssetId === 'string' ? settings._localPreviewAssetId.trim() : '') ||
        resolveCanvasNodeThumbAssetId(node, typeof node.content === 'string' ? node.content : undefined) ||
        (typeof settings._contentAssetId === 'string' ? settings._contentAssetId.trim() : '') ||
        (typeof settings._localCacheAssetId === 'string' ? settings._localCacheAssetId.trim() : '') ||
        (typeof settings._projectFullAssetKey === 'string' && settings._projectFullAssetKey
          ? projectScopedAssetId(String(settings._projectId || projectId), String(settings._projectFullAssetKey))
          : '') ||
        node.id;

      const fallback = '';

      const nextPreview = await resolveCanvasLightShellPreviewUrlForNode(
        node,
        primaryAssetId,
        fallback,
      );
      const trimmedPreview = String(nextPreview || '').trim();

      if (!trimmedPreview || contentStore.isContentRef(trimmedPreview)) {
        if (isStalePersistedSessionBlob(previewRaw)) {
          const { _canvasDisplayPreviewUrl: _removed, ...restSettings } = settings;
          return { ...node, settings: restSettings };
        }
        return node;
      }

      if (trimmedPreview.startsWith('blob:')) {
        registerDisplayUrlAssetId(trimmedPreview, primaryAssetId);
      }

      const mediaRevisionBump =
        node.type === 'input-image'
          ? { mediaRevision: (Number(settings.mediaRevision) || 0) + 1 }
          : {};

      return {
        ...node,
        settings: {
          ...settings,
          _canvasDisplayPreviewUrl: trimmedPreview,
          ...mediaRevisionBump,
        },
      };
    }),
  );
  // 按原 nodes 顺序回写，避免调用方依赖下标
  const byId = new Map(results.map((n) => [n.id, n]));
  return nodes.map((n) => byId.get(n.id) || n);
}

/** 将项目原图写入 assetStore，供 getFullBlobForDisplayUrl(pm_...) 使用 */
export async function hydrateProjectCanonicalAssetsToAssetStore(
  projectId: string,
  manifest: ProjectAssetManifest
): Promise<void> {
  await assetStore.init();
  const keys = new Set<string>();
  for (const e of manifest.entries) {
    if (e.role === 'full' || e.role === 'content') keys.add(e.assetKey);
  }
  Object.values(manifest.canonicalFullByNode || {}).forEach((k) => keys.add(k));

  const keyList = Array.from(keys);
  if (keyList.length === 0) return;

  // 【优化】限流并发：每次最多 6 个，避免瞬间并发大量 IPC 读盘打爆 Tauri 队列
  const CONCURRENCY = 6;
  for (let i = 0; i < keyList.length; i += CONCURRENCY) {
    const batch = keyList.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (assetKey) => {
        const blob = await getProjectAssetBlob(projectId, assetKey);
        if (!blob) return;
        try {
          const scopedId = projectScopedAssetId(projectId, assetKey);
          await assetStore.saveBlobAsset(scopedId, blob, '', undefined, { silent: true });
        } catch (e) {
          console.warn('[projectAssetManifest] hydrate asset failed:', assetKey, e);
        }
      })
    );
    // 每批让出主线程
    if (i + CONCURRENCY < keyList.length) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }
  }
}

const GEN_TYPES = new Set(['gen-image', 'gen-video', 'preview', 'input-image']);

/**
 * 打开项目后：登记预览 blob→原图映射，写入 _contentAssetId / _projectFullAssetKey，并按选中张对齐 content。
 */
/**
 * 打开项目后：将误用提示词/JSON 作为标题的绘画·视频节点，恢复为「生成图片」「生成图片_1」等标准序号名。
 */
export function normalizeGenNodeDisplayNames(nodes: CanvasNode[]): CanvasNode[] {
  const reserved = { 'gen-image': new Set<string>(), 'gen-video': new Set<string>() };

  for (const node of nodes) {
    if (node.type !== 'gen-image' && node.type !== 'gen-video') continue;
    const name = (node.nodeName || '').trim();
    if (name && isStandardGenNodeDisplayName(node.type, name) && !shouldResetGenNodeDisplayName(node)) {
      reserved[node.type].add(name);
    }
  }

  return nodes.map((node) => {
    if (node.type !== 'gen-image' && node.type !== 'gen-video') return node;
    const name = (node.nodeName || '').trim();
    if (name && !shouldResetGenNodeDisplayName(node)) return node;

    const base = node.type === 'gen-video' ? '生成视频' : '生成图片';
    const pool = reserved[node.type];
    let index = 0;
    let candidate = base;
    while (pool.has(candidate)) {
      index += 1;
      candidate = `${base}_${index}`;
    }
    pool.add(candidate);
    return { ...node, nodeName: candidate };
  });
}

/** @deprecated 使用 normalizeGenNodeDisplayNames */
export function improveGenericGenNodeDisplayNames(nodes: CanvasNode[]): CanvasNode[] {
  return normalizeGenNodeDisplayNames(nodes);
}

function isStandardGenNodeDisplayName(type: string, name: string): boolean {
  const base = type === 'gen-video' ? '生成视频' : '生成图片';
  return name === base || new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}_(\\d+)$`).test(name);
}

function shouldResetGenNodeDisplayName(node: CanvasNode): boolean {
  const name = (node.nodeName || '').trim();
  if (!name) return true;
  // Preserve intentionally numbered canvas titles, including longer original names.
  if (/^\d{2,} · (图片|视频)(?:｜|$)/.test(name)) return false;
  if (isStandardGenNodeDisplayName(node.type, name)) return false;

  const prompt = (node.prompt || '').trim().replace(/\s+/g, ' ');
  if (prompt) {
    if (name === prompt) return true;
    if (prompt.startsWith(name) && name.length >= 6) return true;
    if (name.startsWith(prompt.slice(0, Math.min(prompt.length, 12)))) return true;
  }

  if (/^[\s{["'`]/.test(name)) return true;
  if (/[{}\[\]]/.test(name)) return true;
  if (name.length > 20) return true;
  return false;
}

export function realignGenNodesAfterProjectOpen(nodes: CanvasNode[], manifest: ProjectAssetManifest | null, projectId: string): CanvasNode[] {
  if (!manifest) return nodes;

  // 一次分桶，保留清单顺序及同节点条目的原有优先级，避免每个节点扫描整份清单。
  const entriesByNode = new Map<string, ProjectAssetManifestEntry[]>();
  for (const entry of manifest.entries) {
    const nodeId = entry.nodeId;
    const entries = entriesByNode.get(nodeId);
    if (entries) entries.push(entry);
    else entriesByNode.set(nodeId, [entry]);
  }

  return nodes.map((node) => {
    if (!GEN_TYPES.has(node.type)) return node;

    const settings = { ...(node.settings || {}) } as Record<string, unknown>;
    const idx = Math.max(0, Number(settings.selectedMjImageIndex ?? 0));
    const previewRaw =
      typeof settings._canvasDisplayPreviewUrl === 'string'
        ? settings._canvasDisplayPreviewUrl.trim()
        : '';
    if (previewRaw && isStalePersistedSessionBlob(previewRaw)) {
      delete settings._canvasDisplayPreviewUrl;
    } else if (
      (node.type === 'gen-image' || node.type === 'gen-video') &&
      previewRaw &&
      isGenNodeFullResolutionThumbUrl(node, previewRaw)
    ) {
      delete settings._canvasDisplayPreviewUrl;
    }
    const nodeEntries = entriesByNode.get(node.id) ?? [];

    let fullKey = manifest.canonicalFullByNode[node.id];
    if (!fullKey) {
      const pick =
        nodeEntries.find((e) => e.role === 'full' && e.index === idx) ||
        nodeEntries.find((e) => e.role === 'content') ||
        nodeEntries.find((e) => e.role === 'full');
      fullKey = pick?.assetKey || '';
    }

    const thumbEntry =
      nodeEntries.find((e) => e.role === 'thumb' && e.index === idx) ||
      nodeEntries.find((e) => e.role === 'previewMj' && e.index === idx) ||
      nodeEntries.find((e) => e.role === 'thumb');

    if (fullKey) {
      settings._projectFullAssetKey = fullKey;
      settings._projectId = projectId;
      settings._contentAssetId = projectScopedAssetId(projectId, fullKey);
    }

    const content = typeof node.content === 'string' ? node.content.trim() : '';
    if (content.startsWith('blob:') && fullKey) {
      registerDisplayUrlAssetId(content, projectScopedAssetId(projectId, fullKey));
    }

    const genImages = settings.generatedImages as Array<Record<string, unknown>> | undefined;
    if (Array.isArray(genImages) && genImages.length > 0) {
      const projectAssetIds: string[] = [];
      const projectAssetKeys: string[] = [];
      genImages.forEach((g, i) => {
        const fk = nodeEntries.find((e) => e.role === 'full' && e.index === i)?.assetKey;
        if (fk) {
          g.assetId = projectScopedAssetId(projectId, fk);
          projectAssetIds[i] = g.assetId as string;
          projectAssetKeys[i] = fk;
        }
      });
      if (projectAssetIds.some(Boolean)) {
        settings._mjAssetIds = projectAssetIds;
        settings._projectAssetKeys = projectAssetKeys;
      }
    }

    let nextContent = node.content;
    if (node.type === 'gen-image' || node.type === 'gen-video') {
      const thumbUrl = thumbEntry ? findBlobUrlForManifestEntry(node, thumbEntry) : undefined;
      const fullUrl = fullKey ? findBlobUrlForManifestEntry(node, { assetKey: fullKey, field: '', role: 'full' }) : undefined;
      const genArr = settings.generatedImages as Array<Record<string, unknown>> | undefined;
      const gi = Array.isArray(genArr) ? genArr[idx] : undefined;
      const ossThumb =
        typeof gi?.thumbUrl === 'string' && isOssPublicHttpUrl(gi.thumbUrl) ? gi.thumbUrl : '';
      const ossFull =
        typeof gi?.fullUrl === 'string' && isOssPublicHttpUrl(gi.fullUrl)
          ? gi.fullUrl
          : typeof gi?.url === 'string' && isOssPublicHttpUrl(gi.url)
            ? gi.url
            : '';
      const displayUrl = thumbUrl || fullUrl || ossThumb || ossFull;
      if (displayUrl && typeof displayUrl === 'string') {
        nextContent = displayUrl;
      }
      if (ossFull) {
        settings._ossRemoteUrl = ossFull;
        settings._ossThumbnailUrl = ossThumb || ossFull;
        settings._ossUrlOnlyMode = true;
      }
    }

    const pmAssetId = fullKey ? projectScopedAssetId(projectId, fullKey) : undefined;

    return {
      ...node,
      content: nextContent,
      settings,
      ...(pmAssetId ? { _contentAssetId: pmAssetId } : {}),
    };
  });
}

/** 在已 resolve 的节点树中，根据 manifest 条目找到对应字段当前的 blob/data URL */
function findBlobUrlForManifestEntry(
  node: CanvasNode,
  entry: Pick<ProjectAssetManifestEntry, 'assetKey' | 'role' | 'index' | 'field'>
): string | undefined {
  const { role, index } = entry;
  if (role === 'content' && typeof node.content === 'string' && node.content.startsWith('blob:')) {
    return node.content;
  }
  const settings = (node.settings || {}) as Record<string, unknown>;
    if (role === 'thumb' && Array.isArray(settings.generatedImages) && index !== undefined) {
    const g = (settings.generatedImages as Array<Record<string, unknown>>)[index];
    const u = g?.thumbUrl;
    if (
      typeof u === 'string' &&
      (u.startsWith('blob:') || u.startsWith('data:') || isOssPublicHttpUrl(u))
    ) {
      return u;
    }
  }
  if (role === 'full' && Array.isArray(settings.generatedImages) && index !== undefined) {
    const g = (settings.generatedImages as Array<Record<string, unknown>>)[index];
    const u = g?.fullUrl || g?.url;
    if (
      typeof u === 'string' &&
      (u.startsWith('blob:') || u.startsWith('data:') || isOssPublicHttpUrl(u))
    ) {
      return u;
    }
  }
  if (role === 'previewMj' && Array.isArray(node.previewMjImages) && index !== undefined) {
    const u = node.previewMjImages[index];
    if (typeof u === 'string' && u.startsWith('blob:')) return u;
  }
  if (role === 'full' || role === 'content') {
    if (Array.isArray(settings.generatedImages)) {
      const i = index ?? 0;
      const g = (settings.generatedImages as Array<Record<string, unknown>>)[i];
      const u = g?.fullUrl || g?.url;
      if (
        typeof u === 'string' &&
        (u.startsWith('blob:') || u.startsWith('data:') || isOssPublicHttpUrl(u))
      ) {
        return u;
      }
    }
  }
  const stOss =
    typeof settings._ossRemoteUrl === 'string' ? settings._ossRemoteUrl.trim() : '';
  if (stOss && isOssPublicHttpUrl(stOss)) return stOss;
  return undefined;
}
