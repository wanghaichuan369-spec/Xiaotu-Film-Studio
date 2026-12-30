import { getSettingsOpen, getStorageManageOpen } from '../utils/settingsStorageModalStore';

const editor = [
    'input', 'textarea', 'select', '[contenteditable]:not([contenteditable=false])', '[role=textbox]',
    '[role=searchbox]', '[role=combobox]', '[role=spinbutton]', '[role=menu]', '[role=listbox]',
    '.ProseMirror', '.monaco-editor', '.cm-editor', '.studio-sidebar-slot', '[data-chat-sidebar]',
].join(',');

const overlays = [
    'dialog[open]', '[aria-modal=true]', '[role=dialog]', '[role=alertdialog]', '[data-workbench-create]',
    '[data-free-split-modal]', '[data-grid-split-modal]', '.canvas-command-menu', '[role=menu]',
].join(',');

function ownsInput(target: EventTarget | null | undefined): boolean {
    const element = target as HTMLElement | null;
    return Boolean(element?.isContentEditable || element?.closest?.(editor));
}

/** The page may retain its graph selection while focus belongs to an editor, IME or modal. */
export function workbenchBlocked(event?: KeyboardEvent): boolean {
    if (event && (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 ||
        event.altKey || ownsInput(event.target) || ownsInput(event.composedPath?.()[0]))) return true;
    if (typeof document === 'undefined') return false;
    const view = document.documentElement?.dataset?.studioView;
    if (document.hidden || (view && view !== 'canvas') || getSettingsOpen() || getStorageManageOpen() ||
        document.body?.dataset?.director3dControl === '1' ||
        document.body?.matches?.('.canvas-interacting, .canvas-node-dragging, .canvas-box-select-group-dragging')) return true;
    if (event && ownsInput(document.activeElement)) return true;
    return Array.from(document.querySelectorAll?.(overlays) || []).some(el =>
        !el.closest('[hidden],[aria-hidden=true]') && el.getClientRects().length > 0);
}

export function workbenchDeleteBlocked(event: KeyboardEvent): boolean {
    return event.ctrlKey || event.metaKey || event.shiftKey || workbenchBlocked(event) ||
        (typeof window !== 'undefined' && window.getSelection?.()?.isCollapsed === false);
}
