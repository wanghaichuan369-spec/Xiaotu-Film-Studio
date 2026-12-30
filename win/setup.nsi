Unicode true
ManifestDPIAware true
RequestExecutionLevel user
!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!include "LogicLib.nsh"
!define REMOVE_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\XiXiaoTuStudioShare"
Name "洗小土影视工作台 2.7"
OutFile "XiXiaoTu-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\XiXiaoTuStudio"
SetCompressor zlib
SetOverwrite on
SetDatablockOptimize on
ShowInstDetails show
ShowUninstDetails show
VIProductVersion "2.7.0.31"
VIAddVersionKey /LANG=2052 "ProductName" "洗小土影视工作台"
VIAddVersionKey /LANG=2052 "ProductVersion" "2.7.0"
VIAddVersionKey /LANG=2052 "FileDescription" "洗小土影视工作台安装程序"
VIAddVersionKey /LANG=2052 "FileVersion" "2.7.0.31"
VIAddVersionKey /LANG=2052 "LegalCopyright" "洗小土影视工作台"
!define MUI_ICON "studio.ico"
!define MUI_UNICON "studio.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "安装洗小土影视工作台"
!define MUI_WELCOMEPAGE_TEXT "将本地素材、音效、学习、分镜、画布、拉片、Atelier 和互动影游安装到当前 Windows 用户账户。进入「画布」后可切换本地画布、LibTV、NeoWoW、即梦、TapNow、Higgsfield、WorkRally 和 MOKE AIGC。$\r$\n$\r$\n首次打开后，从首页设置选择语言和外观。在「本地素材」中可添加单个文件，或授权自动检索指定文件夹。可随时暂停或移除授权，原文件保留在原处。$\r$\n$\r$\n更新前请保存工程并退出已运行的洗小土影视工作台。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\洗小土影视工作台.exe"
!define MUI_FINISHPAGE_RUN_TEXT "打开洗小土影视工作台"
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\使用说明.txt"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "查看使用说明与授权范围"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
    ${IfNot} ${RunningX64}
    ${OrIfNot} ${AtLeastWin10}
        MessageBox MB_OK|MB_ICONEXCLAMATION "需要 64 位 Windows 10 或更新版本。"
        Abort
    ${EndIf}
FunctionEnd

Section "洗小土影视工作台"
    SetShellVarContext current
    ReadRegStr $R0 HKCU "${REMOVE_KEY}" "DisplayVersion"
    ReadRegStr $R1 HKCU "${REMOVE_KEY}" "InstallLocation"
    IfFileExists "$INSTDIR\工作台.exe" +2
    StrCpy $R0 ""
    SetOutPath "$INSTDIR"
    File /r "release/*"
    ${If} $R1 == $INSTDIR
    ${If} $R0 == "2.2.0"
    ${OrIf} $R0 == "2.3.0"
        InitPluginsDir
        File /oname=$PLUGINSDIR\remove_old_assets.py "remove_old_assets.py"
        File /oname=$PLUGINSDIR\obsolete.json "obsolete.json"
        nsExec::ExecToLog '"$INSTDIR\runtime\python.exe" -I -B "$PLUGINSDIR\remove_old_assets.py" "$INSTDIR" "$R0" "$SMPROGRAMS" "$DESKTOP"'
        Pop $R0
    ${EndIf}
    ${EndIf}
    WriteUninstaller "$INSTDIR\卸载洗小土影视工作台.exe"
    IfFileExists "$SMPROGRAMS\洗小土影视工作台.lnk" +2
    CreateShortcut "$SMPROGRAMS\洗小土影视工作台.lnk" "$INSTDIR\洗小土影视工作台.exe"
    IfFileExists "$DESKTOP\洗小土影视工作台.lnk" +2
    CreateShortcut "$DESKTOP\洗小土影视工作台.lnk" "$INSTDIR\洗小土影视工作台.exe"
    WriteRegStr HKCU "${REMOVE_KEY}" "DisplayName" "洗小土影视工作台"
    WriteRegStr HKCU "${REMOVE_KEY}" "DisplayVersion" "2.7.0"
    WriteRegStr HKCU "${REMOVE_KEY}" "DisplayIcon" "$INSTDIR\洗小土影视工作台.exe"
    WriteRegStr HKCU "${REMOVE_KEY}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${REMOVE_KEY}" "UninstallString" '"$INSTDIR\卸载洗小土影视工作台.exe"'
    WriteRegStr HKCU "${REMOVE_KEY}" "QuietUninstallString" '"$INSTDIR\卸载洗小土影视工作台.exe" /S'
    WriteRegDWORD HKCU "${REMOVE_KEY}" "NoModify" 1
    WriteRegDWORD HKCU "${REMOVE_KEY}" "NoRepair" 1
    WriteRegDWORD HKCU "${REMOVE_KEY}" "EstimatedSize" ${APP_KB}
    WriteRegStr HKCU "Software\Classes\XiXiaoTuStudioShare.Project" "" "洗小土影视工作台工程"
    WriteRegStr HKCU "Software\Classes\XiXiaoTuStudioShare.Project\DefaultIcon" "" '"$INSTDIR\洗小土影视工作台.exe",0'
    WriteRegStr HKCU "Software\Classes\XiXiaoTuStudioShare.Project\shell\open\command" "" '"$INSTDIR\洗小土影视工作台.exe" "%1"'
    WriteRegStr HKCU "Software\Classes\.jingxu\OpenWithProgids" "XiXiaoTuStudioShare.Project" ""
    WriteRegStr HKCU "Software\Classes\.suncanvas\OpenWithProgids" "XiXiaoTuStudioShare.Project" ""
    ReadRegStr $0 HKCR ".jingxu" ""
    StrCmp $0 "" 0 +2
    WriteRegStr HKCU "Software\Classes\.jingxu" "" "XiXiaoTuStudioShare.Project"
    ReadRegStr $0 HKCR ".suncanvas" ""
    StrCmp $0 "" 0 +2
    WriteRegStr HKCU "Software\Classes\.suncanvas" "" "XiXiaoTuStudioShare.Project"
    ; Refresh cached application and shortcut icons without deleting custom shortcuts.
    System::Call 'shell32::SHChangeNotify(i 0x00002000, i 0x0005, w "$INSTDIR\洗小土影视工作台.exe", p 0)'
    System::Call 'shell32::SHChangeNotify(i 0x00002000, i 0x0005, w "$SMPROGRAMS\洗小土影视工作台.lnk", p 0)'
    System::Call 'shell32::SHChangeNotify(i 0x00002000, i 0x0005, w "$DESKTOP\洗小土影视工作台.lnk", p 0)'
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd

Section "Uninstall"
    SetShellVarContext current
    InitPluginsDir
    File /oname=$PLUGINSDIR\remove_old_assets.py "remove_old_assets.py"
    nsExec::ExecToLog '"$INSTDIR\runtime\python.exe" -I -B "$PLUGINSDIR\remove_old_assets.py" "$INSTDIR" "uninstall" "$SMPROGRAMS" "$DESKTOP"'
    Pop $R0
    DeleteRegKey HKCU "${REMOVE_KEY}"
    DeleteRegKey HKCU "Software\Classes\XiXiaoTuStudioShare.Project"
    DeleteRegValue HKCU "Software\Classes\.jingxu\OpenWithProgids" "XiXiaoTuStudioShare.Project"
    DeleteRegValue HKCU "Software\Classes\.suncanvas\OpenWithProgids" "XiXiaoTuStudioShare.Project"
    ReadRegStr $0 HKCU "Software\Classes\.jingxu" ""
    StrCmp $0 "XiXiaoTuStudioShare.Project" 0 +2
    DeleteRegValue HKCU "Software\Classes\.jingxu" ""
    ReadRegStr $0 HKCU "Software\Classes\.suncanvas" ""
    StrCmp $0 "XiXiaoTuStudioShare.Project" 0 +2
    DeleteRegValue HKCU "Software\Classes\.suncanvas" ""
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
    !include "installed-files.nsh"
    Delete "$INSTDIR\卸载洗小土影视工作台.exe"
    RMDir "$INSTDIR"
SectionEnd
