import { STORAGE_KEYS } from '../config/nodeDefaults';

/** 画布底色默认值（与 localStorage 初始值一致；按明暗主题分别记忆） */
export const CANVAS_BG_COLOR_DEFAULT_LIGHT = '#dfdfdf';
/** 深色画布底 */
export const CANVAS_BG_COLOR_DEFAULT_DARK = '#0f0f0f';
/** 上一版深色默认。只迁移一次，之后用户再选回这块灰会保留。 */
export const CANVAS_BG_COLOR_LEGACY_DARK = '#09090b';
const CANVAS_BG_GRID_MIGRATION_KEY = 'qiaodoumayi_canvas_bg_grid';

export function migrateLegacyCanvasBackground(): void {
    if (typeof localStorage === 'undefined') return;
    const already =
        localStorage.getItem(CANVAS_BG_GRID_MIGRATION_KEY) === '1'
        || localStorage.getItem('qiaodoumayi_canvas_bg_tapnow_grid') === '1';
    if (already) {
        localStorage.setItem(CANVAS_BG_GRID_MIGRATION_KEY, '1');
        return;
    }
    localStorage.setItem(CANVAS_BG_GRID_MIGRATION_KEY, '1');
    try {
        const key = STORAGE_KEYS.CANVAS_BG_COLOR_DARK;
        const raw = localStorage.getItem(key);
        if (raw == null) return;
        const parsed = JSON.parse(raw) as unknown;
        if (typeof parsed === 'string' && parsed.trim().toLowerCase() === CANVAS_BG_COLOR_LEGACY_DARK) {
            localStorage.setItem(key, JSON.stringify(CANVAS_BG_COLOR_DEFAULT_DARK));
        }
    } catch {
        // 坏数据留给读取方回退到新默认值
    }
}

migrateLegacyCanvasBackground();
