import { useSyncExternalStore } from 'react';

export const UI_LANGUAGE_KEY = 'qiaodoumayi_ui_language';
export const UI_LANGUAGES = [
    { id: 'zh-CN', name: '中文', locale: 'zh-CN' },
    { id: 'en', name: 'English', locale: 'en-US' },
    { id: 'ja', name: '日本語', locale: 'ja-JP' },
    { id: 'ko', name: '한국어', locale: 'ko-KR' },
] as const;
export type UiLanguage = typeof UI_LANGUAGES[number]['id'];
type Catalog = Record<string, readonly string[]>;

let language: UiLanguage = 'zh-CN';
let catalog: Catalog = {};
let catalogPromise: Promise<void> | undefined;
let requestId = 0;
let templates: Array<{ source: string; prefix: string; pattern: RegExp; indices: number[] }> = [];
const renderedMessages = new Map<string, string>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

export const isUiLanguage = (value: unknown): value is UiLanguage => UI_LANGUAGES.some(item => item.id === value);
export const getUiLanguage = () => language;
export const useUiLanguage = () => useSyncExternalStore(subscribe, getUiLanguage, getUiLanguage);
export const getUiLocale = () => UI_LANGUAGES.find(item => item.id === language)!.locale;

function readLanguage(): UiLanguage {
    const desktop=(window as Window & {__studioLang?:string}).__studioLang;
    if(desktop==='zh'||desktop==='en')return desktop==='en'?'en':'zh-CN';
    try {
        const saved = localStorage.getItem(UI_LANGUAGE_KEY);
        return isUiLanguage(saved) ? saved : 'zh-CN';
    } catch { return 'zh-CN'; }
}

async function applyLanguage(next: UiLanguage): Promise<boolean> {
    const request = ++requestId;
    if (next !== 'zh-CN') {
        catalogPromise ??= import('./messages.json').then(module => {
            catalog = module.default;
            templates = Object.keys(catalog).filter(key => /\{\d+\}/.test(key) && /[\u3400-\u9fff]/.test(key))
                // Complete notifications must match before broad labels such as “下载{0}”.
                .sort((a, b) => b.replace(/\{\d+\}/g, '').length - a.replace(/\{\d+\}/g, '').length).map(source => {
                const indices: number[] = [];
                const parts = source.split(/(\{\d+\})/).map(part => {
                    if (/^\{\d+\}$/.test(part)) { indices.push(Number(part.slice(1, -1))); return '([\\s\\S]*?)'; }
                    return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                });
                return { source, prefix: source.split(/\{\d+\}/)[0], pattern: new RegExp(`^${parts.join('')}$`), indices };
            });
        }).catch(error => {
            catalogPromise = undefined;
            throw error;
        });
        try { await catalogPromise; }
        catch (error) { if (request !== requestId) return false; throw error; }
    }
    if (request !== requestId) return false;
    language = next;
    renderedMessages.clear();
    if (typeof document !== 'undefined') document.documentElement.lang = next;
    listeners.forEach(listener => listener());
    return true;
}

export async function setUiLanguage(next: UiLanguage): Promise<void> {
    if (!isUiLanguage(next)) return;
    if (await applyLanguage(next)) {
        try { localStorage.setItem(UI_LANGUAGE_KEY, next); } catch { /* Still applies in this session. */ }
    }
}

/** Call after the existing disk/localStorage hydration and before mounting React. */
export async function initializeUiLanguage(): Promise<void> {
    try { await applyLanguage(readLanguage()); }
    catch { await applyLanguage('zh-CN'); }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('studio-language', event=>{
        const lang=(event as CustomEvent<string>).detail;
        if(lang==='zh'||lang==='en')void setUiLanguage(lang==='en'?'en':'zh-CN').catch(()=>{});
    });
    window.addEventListener('storage', event => {
        if (event.key === UI_LANGUAGE_KEY || event.key === null) void initializeUiLanguage().catch(() => {});
    });
}

/** Only pass interface copy here. User text, prompts, names and protocol values stay untouched. */
export function tUi<T>(source: T, ...values: unknown[]): T {
    if (typeof source !== 'string') return source;
    const key = source.trim();
    const index = language === 'en' ? 0 : language === 'ja' ? 1 : 2;
    let translated = language === 'zh-CN' ? undefined : catalog[key]?.[index];
    // Existing status stores keep their original message. Resolve known UI templates at display time.
    if (!translated && language !== 'zh-CN' && !values.length && /[\u3400-\u9fff]/.test(key)) {
        translated = renderedMessages.get(key);
        if (translated === undefined) {
            for (const template of templates) {
                if (!key.startsWith(template.prefix)) continue;
                const match = template.pattern.exec(key);
                if (!match) continue;
                const parameters: string[] = [];
                template.indices.forEach((parameter, i) => { parameters[parameter] = match[i + 1]; });
                translated = catalog[template.source]?.[index]?.replace(/\{(\d+)\}/g, (part, i: string) => parameters[Number(i)] ?? part);
                break;
            }
            if (renderedMessages.size >= 256) renderedMessages.delete(renderedMessages.keys().next().value!);
            renderedMessages.set(key, translated || key);
        }
    }
    const text = translated ? source.replace(key, () => translated) : source;
    return (values.length ? text.replace(/\{(\d+)\}/g, (match, i: string) => Number(i) < values.length ? String(values[Number(i)]) : match) : text) as T;
}
