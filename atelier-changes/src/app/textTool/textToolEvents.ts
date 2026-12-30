import { workbenchDeleteBlocked } from '../../hooks/workbenchShortcutGuard';
import type { TextToolBindings } from './textToolTypes';
import type { TextToolRuntime } from './textToolRuntime';

export function isTextEditableTarget(target: EventTarget | null) {
    const element = target as HTMLElement | null;
    return !!element && (['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName) || element.isContentEditable);
}
export function attachTextToolEvents(read: () => TextToolBindings, runtime: TextToolRuntime) {
    const move = (event: MouseEvent) => {
        if (!runtime.isActive()) return;
        if (!(event.buttons & 1)) { runtime.cancel(); return; }
        runtime.move({ x: event.clientX, y: event.clientY });
    };
    const up = (event: MouseEvent) => {
        if (event.button !== 0 || !runtime.isActive()) return;
        const canvas = read().canvasRef.current;
        runtime.finish({ x: event.clientX, y: event.clientY }, !!canvas && event.target instanceof Node && canvas.contains(event.target));
    };
    const cancel = () => runtime.cancel();
    const visibility = () => { if (document.hidden) cancel(); };
    const key = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && runtime.isActive()) { cancel(); event.preventDefault(); event.stopPropagation(); return; }
        if (event.defaultPrevented || isTextEditableTarget(event.target)) return;
        const r = read(), id = r.selectedId;
        if (!id || r.editingId || !(['Delete', 'Del', 'Backspace'].includes(event.key) || ['Delete', 'Backspace'].includes(event.code))) return;
        if (workbenchDeleteBlocked(event)) return;
        const current = runtime.guard();
        if (!current()) return;
        event.preventDefault(); event.stopPropagation();
        r.setBoxes(previous => current() ? previous.filter(box => box.id !== id) : previous);
        r.setSelectedId(previous => current() && previous === id ? null : previous);
    };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
    window.addEventListener('blur', cancel); window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true); document.addEventListener('visibilitychange', visibility);
    return () => {
        window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
        window.removeEventListener('blur', cancel); window.removeEventListener('pointercancel', cancel);
        window.removeEventListener('keydown', key, true); document.removeEventListener('visibilitychange', visibility);
    };
}
