; Compile with makensis and run on Windows. All files live under the private
; plug-in directory. No installed application or registry entries are needed.
Unicode true
RequestExecutionLevel user
SilentInstall silent
Name "ChalkLee upgrade test"
!ifndef TEST_OUTPUT
  !define TEST_OUTPUT "${__FILEDIR__}\..\..\..\dist\windows-upgrade-test.exe"
!endif
OutFile "${TEST_OUTPUT}"
!include LogicLib.nsh
!include FileFunc.nsh
!include "..\resources\installer.nsh"
!define APP_EXECUTABLE_FILENAME "ChalkLee.exe"
!insertmacro customHeader

!macro writeText path text
  FileOpen $8 "${path}" w
  FileWrite $8 "${text}"
  FileClose $8
  IfErrors failed
!macroend

!macro expectText path text
  FileOpen $8 "${path}" r
  FileRead $8 $9
  FileClose $8
  IfErrors failed
  StrCmp $9 "${text}" 0 failed
!macroend

Section
  InitPluginsDir
  StrCpy $INSTDIR "$PLUGINSDIR\教学 资料\ChalkLee"
  StrCpy $upgradeDir "$INSTDIR\staging"
  CreateDirectory "$INSTDIR\resources"
  CreateDirectory "$upgradeDir\new\resources"
  !insertmacro writeText "$INSTDIR\ChalkLee.exe" "before"
  !insertmacro writeText "$INSTDIR\resources\app.asar" "old"
  !insertmacro writeText "$INSTDIR\resources\lesson.chalklee" "keep"
  !insertmacro writeText "$upgradeDir\new\ChalkLee.exe" "after"
  !insertmacro writeText "$upgradeDir\new\resources\app.asar" "new"
  !insertmacro writeText "$upgradeDir\new\extra.dll" "added"

  StrCpy $upgradeFile "resources\app.asar"
  StrCpy $upgradeSize 4
  Call CheckUpgradeFile
  IfErrors 0 failed
  StrCpy $upgradeSize 3
  Call CheckUpgradeFile
  IfErrors failed

  ; A late sharing violation must restore the executable and remove new files.
  FileOpen $7 "$INSTDIR\resources\app.asar" r
  IfErrors failed
  Push ""
  StrCpy $upgradeFile "ChalkLee.exe"
  Call ReplaceUpgradeFile
  IfErrors failed
  StrCpy $upgradeFile "extra.dll"
  Call ReplaceUpgradeFile
  IfErrors failed
  StrCpy $upgradeFile "resources\app.asar"
  Call ReplaceUpgradeFile
  IfErrors 0 failed
  FileClose $7
  Call RestoreUpgradeFiles
  IfErrors failed
  IfFileExists "$INSTDIR\extra.dll" failed
  !insertmacro expectText "$INSTDIR\ChalkLee.exe" "before"
  !insertmacro expectText "$INSTDIR\resources\app.asar" "old"
  !insertmacro expectText "$upgradeDir\new\extra.dll" "added"

  ; Retry after releasing the lock, leaving an unrelated document in place.
  Push ""
  StrCpy $upgradeFile "resources\app.asar"
  Call ReplaceUpgradeFile
  IfErrors failed
  !insertmacro expectText "$INSTDIR\resources\app.asar" "new"
  !insertmacro expectText "$INSTDIR\resources\lesson.chalklee" "keep"

  ; If even the backup cannot be moved, report incomplete recovery and keep it.
  FileOpen $7 "$upgradeDir\old\resources\app.asar" r
  IfErrors failed
  Call RestoreUpgradeFiles
  IfErrors 0 failed
  FileClose $7
  !insertmacro expectText "$upgradeDir\old\resources\app.asar" "old"
  !insertmacro expectText "$upgradeDir\new\resources\app.asar" "new"
  SetErrorLevel 0
  Quit
  failed:
    SetErrorLevel 1
SectionEnd
