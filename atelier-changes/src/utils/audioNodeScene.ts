import type { CanvasNode } from '../types';
import { GEMINI_WEB_MUSIC_MODEL } from '../config/geminiWebMusic';
import type { ApiConfig } from '../config/api.types';
import { sharedEndpointId } from '../config/endpointConnections';
import { getRunningHubModel } from '../config/runningHubModels';
import { getRunwareModel } from '../config/runwareModels';
import { DEFAULT_SUNO_MODEL_ID, DELETED_MODEL_IDS, SUNO_VERSIONS, isSeedAudioModel, normalizeSunoModelId } from '../config/api.constants';
import {
    formatMinimaxSpeechModelDisplayName,
    formatMinimaxSpeechModelDisplayNameShort,
    isMinimaxMusicModel,
    isVoiceCloneSupportedModel,
    normalizeMinimaxSpeechModelId,
} from './minimaxSpeech';
import {
    SEED_AUDIO_FAL_MODEL_ID,
    formatSeedAudioFalDisplayName,
    formatSeedAudioFalDisplayNameShort,
    isSeedAudioFalModel,
    normalizeSeedAudioFalNodeSettings,
} from './seedAudioFal';
import {
    formatSeedAudio15FalDisplayName,
    formatSeedAudio15FalDisplayNameShort,
    isSeedAudio15FalModel,
    normalizeSeedAudio15FalNodeSettings,
} from './seedAudio15Fal';
import {
    formatSeedAudioVtFalDisplayName,
    formatSeedAudioVtFalDisplayNameShort,
    isSeedAudioVideoTranslationFalModel,
    normalizeSeedAudioVtFalNodeSettings,
} from './seedAudioVideoTranslationFal';
import {
    formatSeedAudioSoonDisplayName,
    formatSeedAudioSoonDisplayNameShort,
    isSeedAudioSoonModel,
    normalizeSeedAudioSoonNodeSettings,
} from './seedAudioSoon';
import {
    formatGrokVoiceFalDisplayName,
    formatGrokVoiceFalDisplayNameShort,
    isGrokVoiceFalModel,
    normalizeGrokVoiceFalNodeSettings,
} from './grokVoiceFal';
import {
    formatQwenAudio3TtsFalDisplayName,
    formatQwenAudio3TtsFalDisplayNameShort,
    isQwenAudio3TtsFalModel,
    normalizeQwenAudio3TtsFalNodeSettings,
} from './qwenAudio3TtsFal';
import {
    formatHeygenVoiceFalDisplayName,
    formatHeygenVoiceFalDisplayNameShort,
    isHeygenVoiceFalModel,
    normalizeHeygenVoiceFalNodeSettings,
} from './heygenVoiceFal';
import {
    formatGemini31FlashTtsFalDisplayName,
    formatGemini31FlashTtsFalDisplayNameShort,
    isGemini31FlashTtsFalModel,
    normalizeGemini31FlashTtsFalNodeSettings,
} from './gemini31FlashTtsFal';
import {
    formatGemini38FlashTtsFalDisplayName,
    formatGemini38FlashTtsFalDisplayNameShort,
    isGemini38FlashTtsFalModel,
    normalizeGemini38FlashTtsFalNodeSettings,
} from './gemini38FlashTtsFal';
import {
    ELEVENLABS_MUSIC_FAL_LENGTH_MAX_SEC,
    formatElevenlabsMusicFalDisplayName,
    formatElevenlabsMusicFalDisplayNameShort,
    isElevenlabsMusicFalModel,
} from './elevenlabsMusicFal';
import {
    formatMinimaxMusicFalDisplayName,
    formatMinimaxMusicFalDisplayNameShort,
    isMinimaxMusicFalModel,
} from './minimaxMusicFal';
import {
    formatMinimaxSpeechFalDisplayName,
    formatMinimaxSpeechFalDisplayNameShort,
    isMinimaxSpeechFalTtsModel,
    isMinimaxSpeechFalCloneSupported,
    isMinimaxSpeechFalModel,
    normalizeMinimaxSpeechFalNodeSettings,
} from './minimaxSpeechFal';
import { getLastUsedModel } from './modelSettingsMemory';
import { getJimengCliAudioModel, isJimengCliAudioModel, isJimengCliMusicModel } from './jimengCliAudio';

export type AudioScene = 'speech' | 'music' | 'sfx';
export type AudioNodeType = 'gen-music' | 'gen-speech';

export const AUDIO_NODE_TYPES = new Set<string>(['gen-music', 'gen-speech']);

export const AUDIO_SCENE_OPTIONS: Array<{
    id: AudioScene;
    label: string;
    desc: string;
    nodeType: AudioNodeType;
}> = [
    { id: 'speech', label: '语音', desc: '将文本转换为角色配音', nodeType: 'gen-speech' },
    { id: 'music', label: '音乐', desc: '根据提示词创作歌曲与纯音乐', nodeType: 'gen-music' },
    { id: 'sfx', label: '音效', desc: '生成音效、环境声与氛围音频', nodeType: 'gen-speech' },
];

const DEFAULT_MUSIC_MODEL = DEFAULT_SUNO_MODEL_ID;
const DEFAULT_SPEECH_MODEL = 'speech-2.6-hd';
const DEFAULT_SFX_MODEL = SEED_AUDIO_FAL_MODEL_ID;

export function isAudioCanvasNodeType(type: string | undefined): type is AudioNodeType {
    return type === 'gen-music' || type === 'gen-speech';
}

export function isSunoMusicModel(modelId: string | undefined): boolean {
    const id = String(modelId || '').trim().toLowerCase();
    if (!id) return false;
    if (SUNO_VERSIONS.some((v) => v.value === id)) return true;
    return id.startsWith('suno-') || id.includes('chirp');
}

export function resolveCanvasMusicModelId(modelId: string | undefined): string {
    const id = String(modelId || '').trim();
    if (id.startsWith('custom-workbench-music-')) return id;
    if (isElevenlabsMusicFalModel(id) || isMinimaxMusicFalModel(id) || isJimengCliMusicModel(id) || getRunningHubModel(id)?.type === 'Music' || getRunwareModel(id)?.type === 'Music') return id;
    if (id === GEMINI_WEB_MUSIC_MODEL) return id;
    return normalizeSunoModelId(id);
}

export function getAudioScene(node: {
    type?: string;
    settings?: Record<string, unknown>;
}): AudioScene {
    const saved = String(node.settings?.audioScene || '').trim();
    if (saved === 'speech' || saved === 'music' || saved === 'sfx') {
        if (saved === 'music' && node.type === 'gen-speech' && !isSunoMusicModel(String(node.settings?.model || ''))) {
            return isSeedAudioModel(String(node.settings?.model || '')) ? 'sfx' : 'speech';
        }
        if (saved === 'speech' && node.type === 'gen-music') return 'music';
        if (saved === 'sfx' && node.type === 'gen-music') return 'music';
        return saved;
    }
    if (node.type === 'gen-music') return 'music';
    if (isSeedAudioModel(String(node.settings?.model || ''))) return 'sfx';
    return 'speech';
}

export function getAudioNodeTypeForScene(scene: AudioScene): AudioNodeType {
    return scene === 'music' ? 'gen-music' : 'gen-speech';
}

export function getAudioSceneForModel(modelId: string | undefined): AudioScene {
    if (modelId?.startsWith('custom-workbench-music-')) return 'music';
    if (modelId?.startsWith('custom-workbench-sfx-')) return 'sfx';
    if (modelId === GEMINI_WEB_MUSIC_MODEL) return 'music';
    const rwAudio = getRunwareModel(modelId);
    if (rwAudio?.type === 'Music') return 'music';
    if (rwAudio?.type === 'Speech') return 'speech';
    const rhAudio = getRunningHubModel(modelId);
    if (rhAudio?.type === 'Music') return 'music';
    if (rhAudio?.type === 'Speech') return 'speech';
    if (isJimengCliAudioModel(modelId)) return isJimengCliMusicModel(modelId) ? 'music' : 'speech';
    if (isSunoMusicModel(modelId) || isMinimaxMusicModel(String(modelId || '')) || isElevenlabsMusicFalModel(modelId) || isMinimaxMusicFalModel(modelId)) return 'music';
    if (isSeedAudioModel(String(modelId || ''))) return 'sfx';
    return 'speech';
}

export function getDefaultModelForAudioScene(scene: AudioScene): string {
    if (scene === 'music') return resolveCanvasMusicModelId(getLastUsedModel('gen-music') || DEFAULT_MUSIC_MODEL);
    if (scene === 'sfx') {
        const last = getLastUsedModel('gen-speech');
        return last && (isSeedAudioModel(last) || last.startsWith('custom-workbench-sfx-')) ? last : DEFAULT_SFX_MODEL;
    }
    const last = getLastUsedModel('gen-speech');
    if (last?.startsWith('custom-workbench-speech-')) return last;
    if (last && !isSeedAudioModel(last) && !isMinimaxMusicModel(last)) {
        return isGrokVoiceFalModel(last) || isQwenAudio3TtsFalModel(last)
            || isHeygenVoiceFalModel(last)
            || isGemini31FlashTtsFalModel(last)
            || isGemini38FlashTtsFalModel(last)
            || isMinimaxSpeechFalModel(last)
            || isSeedAudioVideoTranslationFalModel(last)
            || isSeedAudio15FalModel(last)
            || isSeedAudioSoonModel(last)
            ? last
            : normalizeMinimaxSpeechModelId(last);
    }
    return DEFAULT_SPEECH_MODEL;
}

export type AudioModelOption = {
    id: string;
    label: string;
    shortLabel: string;
    scene: AudioScene;
    nodeType: AudioNodeType;
    logoKind: 'music' | 'image';
    cloneSupported?: boolean;
    isSeedAudio?: boolean;
};

export function listAudioModelsForCanvas(apiConfigs: readonly ApiConfig[]): AudioModelOption[] {
    const music: AudioModelOption[] = SUNO_VERSIONS.map((v) => ({
        id: v.value,
        label: `Suno ${v.label}`,
        shortLabel: v.label,
        scene: 'music',
        nodeType: 'gen-music',
        logoKind: 'music',
    }));

    music.push({ id: GEMINI_WEB_MUSIC_MODEL, label: 'Gemini 音乐', shortLabel: 'Gemini 音乐', scene: 'music', nodeType: 'gen-music', logoKind: 'music' });
    const seenMusic = new Set(music.map((item) => item.id));
    const seenSpeech = new Set<string>();
    const speech: AudioModelOption[] = [];
    const sfx: AudioModelOption[] = [];

    for (const config of apiConfigs) {
        if (DELETED_MODEL_IDS.includes(config.id)) continue;
        if (config.workbenchExtra) {
            const scene = config.workbenchExtra.scene;
            if (config.enabled === false || scene === '3d') continue;
            const list = scene === 'music' ? music : scene === 'sfx' ? sfx : speech;
            list.push({ id:config.id, label:config.provider, shortLabel:config.provider,
                scene, nodeType:getAudioNodeTypeForScene(scene), logoKind:'music' });
            continue;
        }
        const rwAudio = getRunwareModel(config.id);
        if (rwAudio && (rwAudio.type === 'Music' || rwAudio.type === 'Speech') && config.id.startsWith('runware:')) {
            const isMusic = rwAudio.type === 'Music';
            const seen = isMusic ? seenMusic : seenSpeech;
            if (seen.has(config.id)) continue;
            seen.add(config.id);
            (isMusic ? music : speech).push({ id: config.id, label: `${rwAudio.label} · Runware`, shortLabel: rwAudio.label,
                scene: isMusic ? 'music' : 'speech', nodeType: isMusic ? 'gen-music' : 'gen-speech', logoKind: 'music' });
            continue;
        }
        const rhAudio = getRunningHubModel(config.id);
        if (rhAudio && (rhAudio.type === 'Music' || rhAudio.type === 'Speech')) {
            const isMusic = rhAudio.type === 'Music';
            const seen = isMusic ? seenMusic : seenSpeech;
            if (seen.has(config.id)) continue;
            seen.add(config.id);
            (isMusic ? music : speech).push({ id: config.id, label: `${rhAudio.label} · RH`, shortLabel: rhAudio.label,
                scene: isMusic ? 'music' : 'speech', nodeType: isMusic ? 'gen-music' : 'gen-speech', logoKind: 'music' });
            continue;
        }
        const cliAudio = getJimengCliAudioModel(config.id);
        if (cliAudio) {
            const seen = cliAudio.type === 'Music' ? seenMusic : seenSpeech;
            if (seen.has(config.id)) continue;
            seen.add(config.id);
            (cliAudio.type === 'Music' ? music : speech).push({
                id: config.id,
                label: cliAudio.provider,
                shortLabel: cliAudio.shortLabel,
                scene: cliAudio.type === 'Music' ? 'music' : 'speech',
                nodeType: cliAudio.type === 'Music' ? 'gen-music' : 'gen-speech',
                logoKind: 'music',
            });
            continue;
        }
        if (config.type === 'Music' && (isElevenlabsMusicFalModel(config.id) || isMinimaxMusicFalModel(config.id))) {
            if (seenMusic.has(config.id)) continue;
            seenMusic.add(config.id);
            music.push({
                id: config.id,
                label: isMinimaxMusicFalModel(config.id)
                    ? formatMinimaxMusicFalDisplayName(config.id)
                    : formatElevenlabsMusicFalDisplayName(config.id),
                shortLabel: isMinimaxMusicFalModel(config.id)
                    ? formatMinimaxMusicFalDisplayNameShort(config.id)
                    : formatElevenlabsMusicFalDisplayNameShort(config.id),
                scene: 'music',
                nodeType: 'gen-music',
                logoKind: 'music',
            });
            continue;
        }
        if (config.type !== 'Speech') continue;
        if (isMinimaxMusicModel(config.id)) continue;
        if (isSeedAudioModel(config.id)) {
            if (seenSpeech.has(config.id)) continue;
            seenSpeech.add(config.id);
            sfx.push({
                id: config.id,
                label: formatSeedAudioFalDisplayName(config.id),
                shortLabel: formatSeedAudioFalDisplayNameShort(config.id),
                scene: 'sfx',
                nodeType: 'gen-speech',
                logoKind: 'music',
                isSeedAudio: true,
            });
            continue;
        }
        if (isSeedAudio15FalModel(config.id)) {
            if (seenSpeech.has(config.id)) continue;
            seenSpeech.add(config.id);
            speech.push({
                id: config.id,
                label: formatSeedAudio15FalDisplayName(config.id),
                shortLabel: formatSeedAudio15FalDisplayNameShort(config.id),
                scene: 'speech',
                nodeType: 'gen-speech',
                logoKind: 'music',
            });
            continue;
        }
        if (isSeedAudioSoonModel(config.id)) {
            if (seenSpeech.has(config.id)) continue;
            seenSpeech.add(config.id);
            speech.push({
                id: config.id,
                label: formatSeedAudioSoonDisplayName(config.id),
                shortLabel: formatSeedAudioSoonDisplayNameShort(config.id),
                scene: 'speech',
                nodeType: 'gen-speech',
                logoKind: 'music',
            });
            continue;
        }
        if (isSeedAudioVideoTranslationFalModel(config.id)) {
            if (seenSpeech.has(config.id)) continue;
            seenSpeech.add(config.id);
            speech.push({
                id: config.id,
                label: formatSeedAudioVtFalDisplayName(config.id),
                shortLabel: formatSeedAudioVtFalDisplayNameShort(config.id),
                scene: 'speech',
                nodeType: 'gen-speech',
                logoKind: 'music',
            });
            continue;
        }
        if (isGrokVoiceFalModel(config.id)) {
            if (seenSpeech.has(config.id)) continue;
            seenSpeech.add(config.id);
            speech.push({
                id: config.id,
                label: formatGrokVoiceFalDisplayName(config.id),
                shortLabel: formatGrokVoiceFalDisplayNameShort(config.id),
                scene: 'speech',
                nodeType: 'gen-speech',
                logoKind: 'image',
            });
            continue;
        }
        if (isQwenAudio3TtsFalModel(config.id)) {
            if (seenSpeech.has(config.id)) continue;
            seenSpeech.add(config.id);
            speech.push({
                id: config.id,
                label: formatQwenAudio3TtsFalDisplayName(config.id),
                shortLabel: formatQwenAudio3TtsFalDisplayNameShort(config.id),
                scene: 'speech',
                nodeType: 'gen-speech',
                logoKind: 'image',
            });
            continue;
        }
        if (isHeygenVoiceFalModel(config.id)) {
            if (seenSpeech.has(config.id)) continue;
            seenSpeech.add(config.id);
            speech.push({
                id: config.id,
                label: formatHeygenVoiceFalDisplayName(config.id),
                shortLabel: formatHeygenVoiceFalDisplayNameShort(config.id),
                scene: 'speech',
                nodeType: 'gen-speech',
                logoKind: 'image',
            });
            continue;
        }
        if (isGemini31FlashTtsFalModel(config.id)) {
            if (seenSpeech.has(config.id)) continue;
            seenSpeech.add(config.id);
            speech.push({
                id: config.id,
                label: formatGemini31FlashTtsFalDisplayName(config.id),
                shortLabel: formatGemini31FlashTtsFalDisplayNameShort(config.id),
                scene: 'speech',
                nodeType: 'gen-speech',
                logoKind: 'image',
            });
            continue;
        }
        if (isGemini38FlashTtsFalModel(config.id)) {
            if (seenSpeech.has(config.id)) continue;
            seenSpeech.add(config.id);
            speech.push({
                id: config.id,
                label: formatGemini38FlashTtsFalDisplayName(config.id),
                shortLabel: formatGemini38FlashTtsFalDisplayNameShort(config.id),
                scene: 'speech',
                nodeType: 'gen-speech',
                logoKind: 'image',
            });
            continue;
        }
        if (isMinimaxSpeechFalModel(config.id)) {
            if (seenSpeech.has(config.id)) continue;
            const isComfly = sharedEndpointId(config.url) === 'comfly';
            if (isComfly && !isMinimaxSpeechFalTtsModel(config.id)) continue;
            seenSpeech.add(config.id);
            speech.push({
                id: config.id,
                label: formatMinimaxSpeechFalDisplayName(config.id),
                shortLabel: formatMinimaxSpeechFalDisplayNameShort(config.id),
                scene: 'speech',
                nodeType: 'gen-speech',
                logoKind: 'image',
                cloneSupported: !isComfly && isMinimaxSpeechFalCloneSupported(config.id),
            });
            continue;
        }
        const id = normalizeMinimaxSpeechModelId(config.id);
        if (seenSpeech.has(id)) continue;
        seenSpeech.add(id);
        speech.push({
            id,
            label: formatMinimaxSpeechModelDisplayName(id),
            shortLabel: formatMinimaxSpeechModelDisplayNameShort(id),
            scene: 'speech',
            nodeType: 'gen-speech',
            logoKind: 'image',
            cloneSupported: isVoiceCloneSupportedModel(id) && sharedEndpointId(config.url) !== 'comfly',
        });
    }

    return [...music, ...speech, ...sfx];
}

/** 列表里没有时仍能显示当前已选模型。 */
export function resolveAudioModelOption(
    modelId: string | undefined,
    models: readonly AudioModelOption[],
): AudioModelOption | undefined {
    const id = String(modelId || '').trim();
    if (!id) return undefined;
    const listed = models.find((item) => item.id === id);
    if (listed) return listed;
    const rwAudio = id.startsWith('runware:') ? getRunwareModel(id) : undefined;
    if (rwAudio?.type === 'Music' || rwAudio?.type === 'Speech') {
        const isMusic = rwAudio.type === 'Music';
        return { id, label: `${rwAudio.label} · Runware`, shortLabel: rwAudio.label, scene: isMusic ? 'music' : 'speech',
            nodeType: isMusic ? 'gen-music' : 'gen-speech', logoKind: 'music' };
    }
    const rhAudio = getRunningHubModel(id);
    if (rhAudio?.type === 'Music' || rhAudio?.type === 'Speech') {
        const isMusic = rhAudio.type === 'Music';
        return { id, label: `${rhAudio.label} · RH`, shortLabel: rhAudio.label, scene: isMusic ? 'music' : 'speech',
            nodeType: isMusic ? 'gen-music' : 'gen-speech', logoKind: 'music' };
    }
    const cliAudio = getJimengCliAudioModel(id);
    if (cliAudio) {
        const music = cliAudio.type === 'Music';
        return { id, label: cliAudio.provider, shortLabel: cliAudio.shortLabel, scene: music ? 'music' : 'speech',
            nodeType: music ? 'gen-music' : 'gen-speech', logoKind: 'music' };
    }
    if (isGrokVoiceFalModel(id)) {
        return {
            id,
            label: formatGrokVoiceFalDisplayName(id),
            shortLabel: formatGrokVoiceFalDisplayNameShort(id),
            scene: 'speech',
            nodeType: 'gen-speech',
            logoKind: 'image',
        };
    }
    if (isQwenAudio3TtsFalModel(id)) {
        return {
            id,
            label: formatQwenAudio3TtsFalDisplayName(id),
            shortLabel: formatQwenAudio3TtsFalDisplayNameShort(id),
            scene: 'speech',
            nodeType: 'gen-speech',
            logoKind: 'image',
        };
    }
    if (isHeygenVoiceFalModel(id)) {
        return {
            id,
            label: formatHeygenVoiceFalDisplayName(id),
            shortLabel: formatHeygenVoiceFalDisplayNameShort(id),
            scene: 'speech',
            nodeType: 'gen-speech',
            logoKind: 'image',
        };
    }
    if (isGemini31FlashTtsFalModel(id)) {
        return {
            id,
            label: formatGemini31FlashTtsFalDisplayName(id),
            shortLabel: formatGemini31FlashTtsFalDisplayNameShort(id),
            scene: 'speech',
            nodeType: 'gen-speech',
            logoKind: 'image',
        };
    }
    if (isGemini38FlashTtsFalModel(id)) {
        return {
            id,
            label: formatGemini38FlashTtsFalDisplayName(id),
            shortLabel: formatGemini38FlashTtsFalDisplayNameShort(id),
            scene: 'speech',
            nodeType: 'gen-speech',
            logoKind: 'image',
        };
    }
    if (isMinimaxSpeechFalModel(id)) {
        return {
            id,
            label: formatMinimaxSpeechFalDisplayName(id),
            shortLabel: formatMinimaxSpeechFalDisplayNameShort(id),
            scene: 'speech',
            nodeType: 'gen-speech',
            logoKind: 'image',
            cloneSupported: isMinimaxSpeechFalCloneSupported(id),
        };
    }
    if (isElevenlabsMusicFalModel(id)) {
        return {
            id,
            label: formatElevenlabsMusicFalDisplayName(id),
            shortLabel: formatElevenlabsMusicFalDisplayNameShort(id),
            scene: 'music',
            nodeType: 'gen-music',
            logoKind: 'music',
        };
    }
    if (isMinimaxMusicFalModel(id)) {
        return {
            id,
            label: formatMinimaxMusicFalDisplayName(id),
            shortLabel: formatMinimaxMusicFalDisplayNameShort(id),
            scene: 'music',
            nodeType: 'gen-music',
            logoKind: 'music',
        };
    }
    if (isSeedAudio15FalModel(id)) {
        return {
            id,
            label: formatSeedAudio15FalDisplayName(id),
            shortLabel: formatSeedAudio15FalDisplayNameShort(id),
            scene: 'speech',
            nodeType: 'gen-speech',
            logoKind: 'music',
        };
    }
    if (isSeedAudioSoonModel(id)) {
        return {
            id,
            label: formatSeedAudioSoonDisplayName(id),
            shortLabel: formatSeedAudioSoonDisplayNameShort(id),
            scene: 'speech',
            nodeType: 'gen-speech',
            logoKind: 'music',
        };
    }
    if (isSeedAudioVideoTranslationFalModel(id)) {
        return {
            id,
            label: formatSeedAudioVtFalDisplayName(id),
            shortLabel: formatSeedAudioVtFalDisplayNameShort(id),
            scene: 'speech',
            nodeType: 'gen-speech',
            logoKind: 'music',
        };
    }
    if (isSeedAudioFalModel(id)) {
        return {
            id,
            label: formatSeedAudioFalDisplayName(id),
            shortLabel: formatSeedAudioFalDisplayNameShort(id),
            scene: 'sfx',
            nodeType: 'gen-speech',
            logoKind: 'music',
            isSeedAudio: true,
        };
    }
    return undefined;
}

function pickModelForScene(
    scene: AudioScene,
    settings: Record<string, unknown> | undefined,
    models: readonly AudioModelOption[],
): string {
    const rememberedKey =
        scene === 'music' ? 'audioLastMusicModel' : scene === 'sfx' ? 'audioLastSfxModel' : 'audioLastSpeechModel';
    const remembered = String(settings?.[rememberedKey] || '').trim();
    if (remembered && models.some((m) => m.id === remembered && m.scene === scene)) {
        return remembered;
    }
    const fallback = getDefaultModelForAudioScene(scene);
    if (models.some((m) => m.id === fallback && m.scene === scene)) return fallback;
    return models.find((m) => m.scene === scene)?.id || fallback;
}

function seedAudioDefaults(settings: Record<string, unknown>): Record<string, unknown> {
    return {
        speechTaskMode: 'tts',
        seedAudioFormat: settings.seedAudioFormat ?? 'wav',
        seedAudioSampleRate: settings.seedAudioSampleRate ?? 24000,
        seedAudioSpeechRate: settings.seedAudioSpeechRate ?? 0,
        seedAudioLoudnessRate: settings.seedAudioLoudnessRate ?? 0,
        seedAudioPitchRate: settings.seedAudioPitchRate ?? 0,
    };
}

function speechVoiceDefaults(settings: Record<string, unknown>): Record<string, unknown> {
    return {
        voiceId: settings.voiceId || 'male-qn-qingse',
        speechTaskMode: settings.speechTaskMode === 'voice-clone' || settings.speechTaskMode === 'voice-design'
            ? settings.speechTaskMode
            : 'tts',
        speechSpeed: settings.speechSpeed ?? 1,
        speechVol: settings.speechVol ?? 1,
        speechPitch: settings.speechPitch ?? 0,
    };
}

/** 切换场景时保留成片与提示词，只改类型 / 模型 / 场景专用默认项。 */
export function buildAudioSceneSwitchPatch(
    node: Pick<CanvasNode, 'type' | 'settings'>,
    nextScene: AudioScene,
    apiConfigs: readonly ApiConfig[],
    preferredModelId?: string,
): Partial<CanvasNode> {
    const models = listAudioModelsForCanvas(apiConfigs);
    const settings = { ...(node.settings || {}) } as Record<string, unknown>;
    const currentScene = getAudioScene(node);
    const currentModel = String(settings.model || '');
    if (currentScene === 'music' && currentModel) settings.audioLastMusicModel = currentModel;
    if (currentScene === 'speech' && currentModel) settings.audioLastSpeechModel = currentModel;
    if (currentScene === 'sfx' && currentModel) settings.audioLastSfxModel = currentModel;

    const nextType = getAudioNodeTypeForScene(nextScene);
    const nextModel = preferredModelId && models.some((m) => m.id === preferredModelId && m.scene === nextScene)
        ? preferredModelId
        : pickModelForScene(nextScene, settings, models);

    const composerOpen = Boolean(settings.musicComposerOpen || settings.speechComposerOpen || settings.speechPromptOpen);
    settings.audioScene = nextScene;
    settings.model = nextModel;
    settings.musicComposerOpen = nextScene === 'music' ? composerOpen : false;
    settings.speechComposerOpen = nextScene !== 'music' ? composerOpen : false;
    settings.speechPromptOpen = nextScene !== 'music' ? composerOpen : false;

    if (nextModel.startsWith('custom-workbench-')) {
        settings.speechTaskMode = 'tts';
        settings.workbenchVoice = undefined;
        settings.workbenchDuration = undefined;
        if (nextScene === 'music') settings.mode = 'inspiration';
    } else if (isJimengCliAudioModel(nextModel)) {
        if (nextScene === 'speech' && settings.jimengCliVoiceModel && settings.jimengCliVoiceModel !== nextModel) {
            settings.jimengCliVoiceId = undefined;
            settings.jimengCliVoiceName = undefined;
            settings.jimengCliVoiceModel = undefined;
        }
        if (nextScene !== 'music') settings.speechTaskMode = 'tts';
        else if (getMusicLyricMode(settings) === 'custom') Object.assign(settings, buildMusicLyricModeSettingsPatch('auto'));
    } else if (isSeedAudio15FalModel(nextModel)) {
        normalizeSeedAudio15FalNodeSettings(settings);
    } else if (isSeedAudioSoonModel(nextModel)) {
        normalizeSeedAudioSoonNodeSettings(settings);
    } else if (isSeedAudioVideoTranslationFalModel(nextModel)) {
        normalizeSeedAudioVtFalNodeSettings(settings);
    } else if (isGrokVoiceFalModel(nextModel)) {
        Object.assign(settings, { speechTaskMode: 'tts' });
        normalizeGrokVoiceFalNodeSettings(settings);
    } else if (isQwenAudio3TtsFalModel(nextModel)) {
        Object.assign(settings, { speechTaskMode: 'tts' });
        normalizeQwenAudio3TtsFalNodeSettings(settings);
    } else if (isHeygenVoiceFalModel(nextModel)) {
        Object.assign(settings, { speechTaskMode: 'tts' });
        normalizeHeygenVoiceFalNodeSettings(settings);
    } else if (isGemini31FlashTtsFalModel(nextModel)) {
        Object.assign(settings, { speechTaskMode: 'tts' });
        normalizeGemini31FlashTtsFalNodeSettings(settings);
    } else if (isGemini38FlashTtsFalModel(nextModel)) {
        Object.assign(settings, { speechTaskMode: 'tts' });
        normalizeGemini38FlashTtsFalNodeSettings(settings);
    } else if (isMinimaxSpeechFalModel(nextModel)) {
        Object.assign(settings, speechVoiceDefaults(settings));
        normalizeMinimaxSpeechFalNodeSettings(settings);
    } else if (isSeedAudioFalModel(nextModel)) {
        Object.assign(settings, seedAudioDefaults(settings));
        normalizeSeedAudioFalNodeSettings(settings);
    } else if (isElevenlabsMusicFalModel(nextModel)) {
        if (getMusicLyricMode(settings) === 'custom') {
            Object.assign(settings, buildMusicLyricModeSettingsPatch('auto'));
        }
        const length = readMusicLengthSec(settings, ELEVENLABS_MUSIC_FAL_LENGTH_MAX_SEC);
        if (length != null) settings.musicLengthSec = length;
    } else if (nextScene === 'sfx') {
        Object.assign(settings, seedAudioDefaults(settings));
    } else if (nextScene === 'speech') {
        if (isGrokVoiceFalModel(currentModel) || isQwenAudio3TtsFalModel(currentModel)
            || isHeygenVoiceFalModel(currentModel)
            || isGemini31FlashTtsFalModel(currentModel)
            || isGemini38FlashTtsFalModel(currentModel)
            || isMinimaxSpeechFalModel(currentModel)) {
            settings.voiceId = 'male-qn-qingse';
        }
        if (settings.speechTaskMode === 'voice-design') settings.speechTaskMode = 'tts';
        Object.assign(settings, speechVoiceDefaults(settings));
    } else if (!settings.mode) {
        settings.mode = 'inspiration';
    }

    const patch: Partial<CanvasNode> = { settings };
    if (node.type !== nextType) patch.type = nextType;
    return patch;
}

export function buildAudioModelSelectPatch(
    node: Pick<CanvasNode, 'type' | 'settings'>,
    modelId: string,
    apiConfigs: readonly ApiConfig[],
): Partial<CanvasNode> {
    const scene = getAudioSceneForModel(modelId);
    return buildAudioSceneSwitchPatch(node, scene, apiConfigs, modelId);
}

/** qiaodomayi 歌词模式：自动 / 自定义 / 纯音乐，底层仍映射现有 Suno mode + isInstrumental。 */
export type MusicLyricMode = 'auto' | 'custom' | 'instrumental';

export const MUSIC_LYRIC_MODE_OPTIONS: Array<{
    id: MusicLyricMode;
    label: string;
    desc: string;
}> = [
    { id: 'auto', label: '自动', desc: '用描述生成歌曲，歌词由模型填写' },
    { id: 'custom', label: '自定义', desc: '手动填写歌词与风格' },
    { id: 'instrumental', label: '纯音乐', desc: '不填歌词，只生成伴奏' },
];

export function getMusicLyricMode(settings: Record<string, unknown> | undefined): MusicLyricMode {
    if (Boolean(settings?.isInstrumental)) return 'instrumental';
    const mode = String(settings?.mode || '');
    if (mode === 'custom' || mode === 'extend') return 'custom';
    return 'auto';
}

export function buildMusicLyricModeSettingsPatch(
    lyricMode: MusicLyricMode,
): Record<string, unknown> {
    if (lyricMode === 'auto') {
        return { mode: 'inspiration', isInstrumental: false };
    }
    if (lyricMode === 'instrumental') {
        return { mode: 'custom', isInstrumental: true };
    }
    return { mode: 'custom', isInstrumental: false, musicCustomInputKind: 'lyrics' };
}

/** Suno V5.5 自定义时长：自动 / 30s / 60s + 自定义，上限 300s。与播放时长 settings.duration 分开。 */
export const MUSIC_LENGTH_PRESETS_SEC = [30, 60] as const;
export const MUSIC_LENGTH_MAX_SEC = 300;

export function readMusicLengthSec(
    settings: Record<string, unknown> | undefined,
    maxSec: number = MUSIC_LENGTH_MAX_SEC,
): number | undefined {
    const cap = Number.isFinite(maxSec) && maxSec > 0 ? maxSec : MUSIC_LENGTH_MAX_SEC;
    const raw = settings?.musicLengthSec;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
        return Math.min(cap, Math.round(raw));
    }
    if (typeof raw === 'string' && raw.trim()) {
        const n = Number.parseInt(raw, 10);
        if (Number.isFinite(n) && n > 0) return Math.min(cap, n);
    }
    return undefined;
}

export function formatMusicLengthLabel(sec: number | undefined): string {
    return typeof sec === 'number' && sec > 0 ? `${sec}s` : '自动';
}
