Unicode true
!ifndef VER
!define VER "0.3.4"
!endif
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
Name "nodeshift.pw"
OutFile "..\release\nodeshift.pw-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\nodeshift.pw"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "nodeshift.pw   /   Supported by nodeshift.space"
VIProductVersion "${VER}.0"
VIAddVersionKey /LANG=1049 "ProductName" "nodeshift.pw"
VIAddVersionKey /LANG=1049 "ProductVersion" "${VER}"
VIAddVersionKey /LANG=1049 "FileVersion" "${VER}"
VIAddVersionKey /LANG=1049 "FileDescription" "Установка nodeshift.pw"
VIAddVersionKey /LANG=1049 "LegalCopyright" "NodeShift"
!define MUI_ICON "..\src-tauri\icons\icon.ico"
!define MUI_UNICON "..\src-tauri\icons\icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "Музыкальный плеер для Windows x64 установится для текущего пользователя. Ярлык появится в меню «Пуск». Для запуска нужен Microsoft Edge WebView2.$\r$\n$\r$\nЕсли плеер открыт, завершите его через меню в трее перед обновлением."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\nodeshift.pw.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Открыть nodeshift.pw"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\nodeshift.pw"
Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Нужна 64-разрядная версия Windows." /SD IDOK
    Abort
  ${EndIf}
FunctionEnd
Section
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File "..\release\nodeshift.pw.exe"
  File "..\release\nodeshift-server.exe"
  File "..\release\Inter-license.txt"
  File "..\release\Unbounded-license.txt"
  File "..\README.md"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\nodeshift.pw.lnk" "$INSTDIR\nodeshift.pw.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "nodeshift.pw"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VER}"
  WriteRegStr HKCU "${KEY}" "Publisher" "NodeShift"
  WriteRegStr HKCU "${KEY}" "URLInfoAbout" "https://nodeshift.pw/"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\nodeshift.pw.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
SectionEnd
Section "Uninstall"
  SetShellVarContext current
  ClearErrors
  Delete "$INSTDIR\nodeshift.pw.exe"
  IfErrors 0 +3
    MessageBox MB_ICONSTOP "Закройте nodeshift.pw через меню в трее и повторите удаление." /SD IDOK
    Abort
  Delete "$INSTDIR\nodeshift-server.exe"
  Delete "$INSTDIR\Inter-license.txt"
  Delete "$INSTDIR\Unbounded-license.txt"
  Delete "$INSTDIR\README.md"
  Delete "$SMPROGRAMS\nodeshift.pw.lnk"
  DeleteRegKey HKCU "${KEY}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd