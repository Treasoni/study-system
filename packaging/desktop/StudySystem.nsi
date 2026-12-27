; Ordinary-user installation. Each distinct build lives in its own program directory.
; Neither upgrades nor uninstall touch Electron's userData directory.
Unicode true
RequestExecutionLevel user
SetCompressor /SOLID zlib
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "x64.nsh"

Name "Study System"
OutFile "StudySystem.exe"
InstallDir "$LOCALAPPDATA\Programs\Study System\${Build}"
!define UninstallKey "Software\Microsoft\Windows\CurrentVersion\Uninstall\StudySystem-${Build}"
!define AppKey "Software\StudySystem"
!define MUI_WELCOMEPAGE_TITLE "安装 Study System"
!define MUI_WELCOMEPAGE_TEXT "请先退出旧版并备份工作区。新程序安装在当前用户的独立目录中，旧程序和笔记会保留。$\r$\n$\r$\n点击「安装」继续，或点击「取消」退出。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TEXT "从开始菜单打开 Study System。首次使用时，可以先试示例知识库。"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Var checking
Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "需要 64 位 Windows。" /SD IDOK
    Abort
  ${EndIf}
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/VERIFY" $1
  ${IfNot} ${Errors}
    StrCpy $checking 1
    StrCpy $INSTDIR "$TEMP\StudySystem-${Build}"
  ${EndIf}
FunctionEnd

Section "Study System"
  SetShellVarContext current
  ; Abort before writing any file when this exact build is already present.
  IfFileExists "$INSTDIR\*.*" 0 +3
    MessageBox MB_OK|MB_ICONSTOP "此版本的安装目录已存在。请先核对已有版本。" /SD IDOK
    Abort
  ClearErrors
  SetOutPath "$INSTDIR"
  IfErrors failed
  File /r "payload\*.*"
  IfErrors failed
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  IfErrors failed
  StrCmp $checking 1 done
  WriteRegStr HKCU "${UninstallKey}" "DisplayName" "Study System (${Build})"
  WriteRegStr HKCU "${UninstallKey}" "DisplayVersion" "${Version}"
  WriteRegStr HKCU "${UninstallKey}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UninstallKey}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UninstallKey}" "NoModify" 1
  WriteRegDWORD HKCU "${UninstallKey}" "NoRepair" 1
  IfErrors failed
  CreateShortCut "$SMPROGRAMS\Study System.lnk" "$INSTDIR\Study System.exe"
  IfErrors failed
  WriteRegStr HKCU "${AppKey}" "Current" "$INSTDIR"
  IfErrors failed
  Goto done
  failed:
    MessageBox MB_OK|MB_ICONSTOP "安装未完成。请检查磁盘空间和目录权限，原有版本与笔记仍保留。" /SD IDOK
    Abort
  done:
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  ReadRegStr $0 HKCU "${AppKey}" "Current"
  StrCmp $0 $INSTDIR 0 +3
    Delete "$SMPROGRAMS\Study System.lnk"
    DeleteRegValue HKCU "${AppKey}" "Current"
  DeleteRegKey HKCU "${UninstallKey}"
  ; Generated from the exact payload. Do not recursively delete unknown files.
  !include "remove.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
