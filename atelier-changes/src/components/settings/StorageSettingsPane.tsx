import React from 'react';
import { AlertTriangle, ExternalLink, FolderOpen, FolderSync, Loader2, Trash2 } from 'lucide-react';
import type { HistoryItem } from '../../types';
import { SettingsPreferenceRow } from './SettingsPreferenceRow';
import { SettingsToggle } from './SettingsToggle';
import { formatBytesForStorage, useStorageSettings } from './useStorageSettings';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';
import { getWorkbenchDirectory } from '../../utils/workbenchFs';


interface StorageSettingsPaneProps {
    isDark: boolean;
    history?: HistoryItem[];
    active?: boolean;
}

export const StorageSettingsPane: React.FC<StorageSettingsPaneProps> = ({
    history = [],
    active = true,
}) => {
    useUiLanguage();
    const storage = useStorageSettings(active, history);
    const workspace = getWorkbenchDirectory();

    return (
        <div className="space-y-7">
            {workspace ? (
                <SettingsPreferenceRow
                    title={tUi("项目与素材存储")}
                    description={tUi("画布、项目快照和本地素材副本保存在工作台的应用数据目录。导出项目可生成独立备份。")}
                    action={<span className="settings-path-field">{workspace.name}</span>}
                />
            ) : (
            <SettingsPreferenceRow
                title={tUi("资源缓存目录")}
                description={tUi("按目录独立保存对话、项目与生成文件。更换后刷新界面，不复制或合并旧数据；切回原目录即可查看。")}
                action={
                    <>
                        <button type="button" className="settings-pill-btn" onClick={() => void storage.handleSelectCacheDirectory()}>
                            {storage.cacheNeedsAuth ? (
                                <>
                                    <FolderSync size={13} strokeWidth={1.75} />
                                    {tUi("重新授权")}</>
                            ) : (
                                <>
                                    <FolderOpen size={13} strokeWidth={1.75} />
                                    {storage.cacheLocationUnavailable
                                        ? tUi("连接此文件夹")
                                        : storage.cacheConfig.directoryPath
                                          ? tUi("更换位置")
                                          : tUi("选择缓存目录")}
                                </>
                            )}
                        </button>
                        {storage.cacheConfig.directoryPath ? (
                            <button
                                type="button"
                                className="settings-pill-btn"
                                onClick={() => void storage.handleOpenResourceCacheRootFolder()}
                            >
                                <ExternalLink size={13} strokeWidth={1.75} />
                                {tUi("打开文件夹")}</button>
                        ) : null}
                    </>
                }
            >
                {storage.cacheLocationUnavailable ? (
                    <div className="settings-notice is-warn">
                        <AlertTriangle size={14} className="shrink-0 mt-0.5" strokeWidth={1.75} />
                        <span>
                            {tUi("已设置的缓存位置当前不可用（")}{storage.cacheLocationUnavailable}{tUi("）。请重新连接磁盘，或连接此文件夹。原数据不会被删除。")}</span>
                    </div>
                ) : null}
                {storage.cacheNeedsAuth ? (
                    <div className="settings-notice is-warn">
                        <AlertTriangle size={14} className="shrink-0 mt-0.5" strokeWidth={1.75} />
                        <span>{tUi("页面刷新后目录访问权限已丢失，请重新授权缓存目录。")}</span>
                    </div>
                ) : null}
                <div className="settings-path-field">
                    {storage.cacheConfig.directoryPath || tUi("未选择")}
                </div>
            </SettingsPreferenceRow>
            )}

            <SettingsPreferenceRow
                title={tUi("下载目录")}
                description={tUi("顶栏下载所选素材时使用的保存位置。")}
                action={
                    <>
                        <button
                            type="button"
                            className="settings-pill-btn"
                            disabled={storage.isSelectingDirectory}
                            onClick={() => void storage.handleSelectDownloadDirectory()}
                        >
                            {storage.isSelectingDirectory ? <Loader2 size={13} className="animate-spin" /> : <FolderOpen size={13} strokeWidth={1.75} />}
                            {storage.isSelectingDirectory ? tUi("选择中...") : tUi("更改位置")}
                        </button>
                        {storage.downloadDirectory && storage.downloadDirectory !== 'Qiaodoumayi_Media' ? (
                            <button
                                type="button"
                                className="settings-pill-btn"
                                onClick={() => void storage.handleOpenFolder(storage.downloadDirectory)}
                            >
                                <ExternalLink size={13} strokeWidth={1.75} />
                                {tUi("打开文件夹")}</button>
                        ) : null}
                    </>
                }
            >
                <div className="settings-path-field">
                    {storage.downloadDirectory || tUi("未设置（使用默认目录）")}
                </div>
            </SettingsPreferenceRow>

            <SettingsPreferenceRow
                title={tUi("项目管理自动保存")}
                description={tUi("在当前资源缓存目录中自动保存项目。")}
                action={
                    <SettingsToggle
                        checked={storage.projectMgrAutosaveEnabled}
                        onChange={storage.handleToggleProjectAutosave}
                        label={tUi("项目管理自动保存")}
                    />
                }
            />

            <SettingsPreferenceRow
                title={tUi("内存管理")}
                description={
                    storage.memoryUsage
                        ? tUi("JavaScript 堆内存 {0}{1}", storage.memoryUsage.formatted, storage.systemMemoryInfo
                                  ? ` · ${storage.isNativeShell ? '系统总内存' : '系统总内存（Rust 后端可用）'} ${storage.systemMemoryInfo.total_memory_gb.toFixed(2)} GB`
                                  : '')
                        : tUi("释放 WebGL 与内存缓存。")
                }
                action={
                    <button
                        type="button"
                        className="settings-pill-btn"
                        disabled={storage.isCleaningMemory}
                        onClick={() => void storage.handleCleanupMemory()}
                    >
                        {storage.isCleaningMemory ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} strokeWidth={1.75} />}
                        {storage.isCleaningMemory ? tUi("清理中...") : tUi("清理内存")}
                    </button>
                }
            >
                {storage.memoryUsage ? (
                    <div className="settings-progress-track">
                        <div
                            className="settings-progress-fill"
                            style={{ width: `${Math.min(storage.memoryUsage.ratio * 100, 100)}%` }}
                        />
                    </div>
                ) : null}
                {storage.memoryCleanupResult ? <div className="settings-notice">{storage.memoryCleanupResult}</div> : null}
            </SettingsPreferenceRow>

            {storage.diskCacheUsage.freeBytes > 0 && <SettingsPreferenceRow title={tUi("磁盘剩余空间")} description={formatBytesForStorage(storage.diskCacheUsage.freeBytes)}>
                {storage.diskCacheUsage.lowSpace && <div className="settings-notice is-warn"><AlertTriangle size={14} /><span>{tUi("磁盘剩余空间低于 10 GB。请检查并清理不再需要的文件。")}</span></div>}
            </SettingsPreferenceRow>}

        </div>
    );
};

export default StorageSettingsPane;
