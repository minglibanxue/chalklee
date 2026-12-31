; Declares the installer and uninstaller DPI-aware. Without it Windows draws them at 100% and stretches the result on
; scaled displays, which blurs the text and controls on every page.
ManifestDPIAware true

; Keep Windows version detection accurate on Windows 10 and later.
ManifestSupportedOS all

!include "WinVer.nsh"

; Check before the installer wizard and the default architecture checks.
!macro preInit
  !ifndef BUILD_UNINSTALLER
    ${IfNot} ${AtLeastWin10}
      MessageBox MB_OK|MB_ICONSTOP "当前 Windows 版本不受支持。ChalkLee 需要 Windows 10 或更高版本（64 位）。" /SD IDOK
      SetErrorLevel 1
      Quit
    ${EndIf}
  !endif
!macroend

!ifndef BUILD_UNINSTALLER
  !macro customInit
    Var /GLOBAL updateFrom
    ${StdUtils.GetParameter} $updateFrom "chalklee-update" ""
    ${If} $updateFrom != ""
      ; An update must never fall through to a fresh install or migration if
      ; registration changed while the editor was saving and shutting down.
      ReadRegStr $1 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${IfNot} ${Silent}
      ${OrIf} $installMode != "CurrentUser"
      ${OrIf} $updateFrom != $INSTDIR
      ${OrIf} $1 != ""
        MessageBox MB_ICONSTOP|MB_OK "安装位置已变化，无法更新。请重新打开 ChalkLee。"
        SetErrorLevel 1
        Quit
      ${EndIf}
    ${EndIf}
  !macroend

  ; The elevated installer skips this hook at run time. Check from the shared
  ; uninstallOldVersion macro below, once the replacement mode is known.
  !macro customCheckAppRunning
    Var /GLOBAL runningApp
    !include "windows-upgrade.nsh"
  !macroend

  !macro customHeader
    Var upgradeDir
    Var upgradeFile
    Var upgradeSize

    Function CheckUpgradeFile
      ClearErrors
      FileOpen $0 "$upgradeDir\new\$upgradeFile" r
      IfErrors failed
      FileSeek $0 0 END $1
      FileClose $0
      IfErrors failed
      StrCmp $upgradeSize $1 done
      failed:
        SetErrors
      done:
    FunctionEnd

    ; The stack records just the files we actually changed, in reverse order.
    Function ReplaceUpgradeFile
      ; Do not follow an existing directory junction out of the install tree.
      ${GetParent} "$INSTDIR\$upgradeFile" $0
      StrCpy $1 $0
      parent:
        StrCmp $1 "$INSTDIR" ready
        StrCmp $1 "" failed
        System::Call 'kernel32::GetFileAttributesW(w r1) i.r2'
        ${If} $2 != -1
          IntOp $2 $2 & 0x400
          StrCmp $2 0 +2
          Goto failed
        ${EndIf}
        ${GetParent} "$1" $1
        Goto parent

      ready:
        ClearErrors
        CreateDirectory "$0"
        IfErrors failed
        ${If} ${FileExists} "$INSTDIR\$upgradeFile"
          System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\$upgradeFile") i.r2'
          IntOp $2 $2 & 0x410
          StrCmp $2 0 +2
          Goto failed
          ${GetParent} "$upgradeDir\old\$upgradeFile" $0
          ClearErrors
          CreateDirectory "$0"
          IfErrors failed
          Rename "$INSTDIR\$upgradeFile" "$upgradeDir\old\$upgradeFile"
          IfErrors failed
        ${EndIf}
        Push "$upgradeFile"
        ClearErrors
        StrCmp $upgradeFile "${APP_EXECUTABLE_FILENAME}" done
        Rename "$upgradeDir\new\$upgradeFile" "$INSTDIR\$upgradeFile"
        Return
      failed:
        SetErrors
      done:
    FunctionEnd

    Function RestoreUpgradeFiles
      StrCpy $1 0
      nextFile:
        Pop $0
        StrCmp $0 "" finished
        ClearErrors
        ${IfNot} ${FileExists} "$upgradeDir\new\$0"
          Rename "$INSTDIR\$0" "$upgradeDir\new\$0"
          IfErrors restoreFailed
        ${EndIf}
        ${If} ${FileExists} "$upgradeDir\old\$0"
          Rename "$upgradeDir\old\$0" "$INSTDIR\$0"
          IfErrors restoreFailed
        ${EndIf}
        Goto nextFile
      restoreFailed:
        StrCpy $1 1
        Goto nextFile
      finished:
        ClearErrors
        StrCmp $1 0 +2
        SetErrors
    FunctionEnd
  !macroend
!endif
