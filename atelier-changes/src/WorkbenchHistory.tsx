import { createContext, useContext, useEffect, useRef } from 'react';
import { Redo2, Undo2 } from 'lucide-react';
import { workbenchBlocked } from './hooks/workbenchShortcutGuard';

type HistoryControls = {
    enabled: boolean;
    canUndo: boolean;
    canRedo: boolean;
    undo: () => void;
    redo: () => void;
};

export const WorkbenchHistory = createContext<HistoryControls | null>(null);

export function WorkbenchHistoryButtons() {
    const graph = useContext(WorkbenchHistory);
    if (!graph) return null;
    const mac = /Mac/.test(navigator.platform);
    const mod = mac ? '⌘' : 'Ctrl+';
    return <>
        {(['undo','redo'] as const).map(kind => {
            const undo = kind === 'undo';
            const Icon = undo ? Undo2 : Redo2;
            const label = undo ? '撤销' : '重做';
            const disabled = !graph.enabled || !(undo ? graph.canUndo : graph.canRedo);
            return <button key={kind} type="button" data-wb-history={kind} disabled={disabled}
                title={label + '  ' + mod + (undo ? 'Z' : mac ? '⇧Z' : 'Shift+Z / Ctrl+Y')}
                aria-label={label} aria-keyshortcuts={(mac ? 'Meta+' : 'Control+') + (undo ? 'Z' : 'Shift+Z')}
                style={disabled ? {opacity:.35,cursor:'default'} : undefined}
                onMouseDown={event => event.stopPropagation()}
                onClick={event => {
                    event.stopPropagation();
                    if (!disabled && !workbenchBlocked()) graph[kind]();
                }}><Icon size={16}/></button>;
        })}
    </>;
}

/** Confirmation is scoped to the active document. Closing the dialog never submits on its own. */
export function useWorkbenchDeleteConfirm(enabled: boolean, revision?: string | null) {
    const active = useRef<HTMLDialogElement | null>(null);
    useEffect(() => () => {
        active.current?.close();
        active.current?.remove();
        active.current = null;
    }, [enabled, revision]);

    return (count: number, links: number, confirm: () => void) => {
        if (!enabled || active.current) return;
        if (count < 2) { confirm(); return; }
        const dialog = document.createElement('dialog');
        dialog.className = 'wb-files';
        dialog.dataset.wbDelete = '';
        dialog.setAttribute('aria-label', '确认删除所选节点');
        dialog.style.width = 'min(380px, 84vw)';
        const heading = document.createElement('strong');
        heading.textContent = '删除选中的 ' + count + ' 个节点？';
        const detail = document.createElement('p');
        detail.textContent = (links ? '同时移除 ' + links + ' 条关联连线。' : '') + '可以通过撤销恢复。';
        const bar = document.createElement('div');
        Object.assign(bar.style, {display:'flex', justifyContent:'flex-end', gap:'10px', marginBottom:'0'});
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.textContent = '取消';
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.dataset.wbConfirmDelete = '';
        remove.textContent = '确认删除';
        Object.assign(remove.style, {color:'#1c1320', background:'#ffa08a'});
        bar.append(cancel, remove);
        dialog.append(heading, detail, bar);
        const dismiss = () => {
            dialog.close();
            dialog.remove();
            active.current = null;
        };
        cancel.onclick = dismiss;
        remove.onclick = () => {
            if (active.current !== dialog) return;
            dismiss();
            if (!workbenchBlocked()) confirm();
        };
        dialog.oncancel = event => { event.preventDefault(); dismiss(); };
        dialog.onkeydown = event => {
            event.stopPropagation();
            if (event.repeat || ['Backspace','Delete','Del'].includes(event.key)) event.preventDefault();
        };
        active.current = dialog;
        document.body.append(dialog);
        dialog.showModal();
        cancel.focus();
    };
}
