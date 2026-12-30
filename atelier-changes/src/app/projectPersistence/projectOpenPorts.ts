import { getProjectPayload, getProjectAutosavePatch, isProjectFilesystemAvailable } from '../../utils/projectStore';
import { hydrateProjectData, containsBase64Media } from '../../utils/blobSerialization';
import { sanitizeCanvasNodeOnLoad } from '../../utils/globalOssMaterial';
import { loadProjectAssetManifest, inferManifestFromPayload, hydrateProjectCanonicalAssetsToAssetStore,
    realignGenNodesAfterProjectOpen, normalizeGenNodeDisplayNames, resyncInputImageDisplayAfterProjectOpen,
    inputImageNodesNeedDisplayResync, resyncCanvasLightShellPreviewAfterProjectOpen, canvasLightShellPreviewNeedsResync,
} from '../../utils/projectAssetManifest';
import { reviveProjectNodesMediaAfterOpen, projectNodesNeedMediaReviveAfterOpen,
    clearProjectMediaResolveCaches, clearProjectOpenBlobDisplayCaches } from '../../utils/projectLocalAssetResolve';
import { hydrateLocalRefAssetsBeforeOpen, applyStableLocalPreviewHints, remapLocalRefAssetsToCurrentCache,
    isLocalRefProjectPayload } from '../../utils/projectLocalRefPersist';
import { stripEphemeralGenerationStateFromNodes } from '../../utils/projectOpenGenerationReconcile';
import { migrateCanvasNodesOnProjectOpen } from '../../utils/editImageHistoryLocalCache';
import { clearOssUrlPriorityQueue } from '../../utils/ossUrlPriorityQueue';
import { resolveProjectAssetRefs } from './resolveProjectAssetRefs';
import { waitForPaintOrTimeout } from '../../utils/yieldToMain';

/** Existing resource algorithms behind a testable IO boundary; no new storage format. */
export const projectOpenPorts = {
    getProjectPayload, getProjectAutosavePatch, isProjectFilesystemAvailable, containsBase64Media, hydrateProjectData,
    sanitizeCanvasNodeOnLoad, loadProjectAssetManifest, inferManifestFromPayload,
    hydrateProjectCanonicalAssetsToAssetStore, realignGenNodesAfterProjectOpen, normalizeGenNodeDisplayNames,
    resyncInputImageDisplayAfterProjectOpen, inputImageNodesNeedDisplayResync,
    resyncCanvasLightShellPreviewAfterProjectOpen, canvasLightShellPreviewNeedsResync,
    reviveProjectNodesMediaAfterOpen, projectNodesNeedMediaReviveAfterOpen, clearProjectMediaResolveCaches,
    clearProjectOpenBlobDisplayCaches, hydrateLocalRefAssetsBeforeOpen, applyStableLocalPreviewHints,
    remapLocalRefAssetsToCurrentCache, isLocalRefProjectPayload, stripEphemeralGenerationStateFromNodes,
    migrateCanvasNodesOnProjectOpen, clearOssUrlPriorityQueue, resolveProjectAssetRefs,
    loadOssTools: async () => {
        const { mergeOssGenVideoPostersFromHistory, backfillOssInputImageVideoPostersAfterProjectOpen } = await import('../../utils/globalOssMaterial');
        return { mergeOssGenVideoPostersFromHistory, backfillOssInputImageVideoPostersAfterProjectOpen };
    },
    frame: waitForPaintOrTimeout,
    delay: (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms)),
    warn: (message: string, error: unknown) => console.warn(message, error),
};
export type ProjectOpenPorts = typeof projectOpenPorts;
