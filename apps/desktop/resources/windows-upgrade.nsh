; A registered, same-directory upgrade can replace the payload directly. Running
; the old uninstaller with --updated would move every file to the system temp
; directory, including files that do not belong to the application.

!macroundef uninstallOldVersion
!macro uninstallOldVersion ROOT_KEY
  ReadRegStr $R0 ${ROOT_KEY} "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} "${ROOT_KEY}" == "SHELL_CONTEXT"
  ${AndIf} $R0 == $INSTDIR
  ${AndIf} ${FileExists} "$appExe"
  ${AndIf} ${FileExists} "$INSTDIR\resources\app.asar"
    StrCpy $upgradeDir "in-place"
    StrCpy $R0 0
    ClearErrors
  ${Else}
    Push "${ROOT_KEY}"
    Call uninstallOldVersion
  ${EndIf}
!macroend

; Keep the standard extractor for new installs. On upgrade extract once, beside
; the existing files, so backup and replacement use same-volume renames.
!macroundef decompress
!macro decompress
  ${If} $upgradeDir == ""
    !insertmacro extractUsing7za "$PLUGINSDIR\app-$packageArch.7z"
  ${Else}
    Nsis7z::Extract "$PLUGINSDIR\app-$packageArch.7z"
  ${EndIf}
!macroend

!macro checkFile NAME SIZE
  StrCpy $upgradeFile "${NAME}"
  StrCpy $upgradeSize "${SIZE}"
  Call CheckUpgradeFile
  IfErrors incompletePayload
!macroend

!macro replaceFile NAME SIZE
  StrCpy $upgradeFile "${NAME}"
  Call ReplaceUpgradeFile
  IfErrors rollbackUpgrade
!macroend

!macroundef installApplicationFiles
!macro installApplicationFiles
  ${If} $upgradeDir != ""
    ClearErrors
    GetTempFileName $upgradeDir "$INSTDIR"
    IfErrors cannotStage
    Delete "$upgradeDir"
    System::Call 'kernel32::CreateDirectoryW(w "$upgradeDir", p 0) i.r0'
    StrCmp $0 0 cannotStage
    SetOutPath "$upgradeDir\new"
    IfErrors cannotStage
  ${EndIf}

  !insertmacro extractEmbeddedAppPackage
  File "/oname=${UNINSTALL_FILENAME}" "${UNINSTALLER_OUT_FILE}"

  ${If} $upgradeDir != ""
    SetOutPath "$INSTDIR"
    !tempfile payload
    !system 'node "${PROJECT_DIR}/scripts/windows-payload.mjs" "${APP_64}" "${payload}"' = 0
    !define payloadAction checkFile
    !include /CHARSET=UTF8 "${payload}"

    retryUpgrade:
    Push ""
    !define /redef payloadAction replaceFile
    !include /CHARSET=UTF8 "${payload}"
    !undef payloadAction
    !delfile "${payload}"
    !insertmacro replaceFile "${UNINSTALL_FILENAME}" -1

    ; Publish the new executable last. Until then the old one is in the backup.
    StrCpy $upgradeFile "${APP_EXECUTABLE_FILENAME}"
    ClearErrors
    Rename "$upgradeDir\new\$upgradeFile" "$INSTDIR\$upgradeFile"
    IfErrors rollbackUpgrade
    discardBackup:
      Pop $0
      StrCmp $0 "" 0 discardBackup
    RMDir /r "$upgradeDir"
  ${EndIf}

  ; Retain the installer cache used by electron-builder.
  ${If} $installMode == "all"
    SetShellVarContext current
  ${EndIf}
  !insertmacro copyFile "$EXEPATH" "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  ${If} $installMode == "all"
    SetShellVarContext all
  ${EndIf}
  Goto filesInstalled

  cannotStage:
    MessageBox MB_ICONSTOP|MB_OK "无法在安装目录中创建临时文件，请检查写入权限和剩余空间。$\r$\n$INSTDIR" /SD IDOK
    SetErrorLevel 2
    Quit

  incompletePayload:
    MessageBox MB_ICONSTOP|MB_OK "新版文件解压不完整，旧版未改动。请检查磁盘空间或重新下载安装包。$\r$\n$upgradeFile" /SD IDOK
    Goto cancelUpgrade

  rollbackUpgrade:
    Call RestoreUpgradeFiles
    IfErrors keepBackup
    MessageBox MB_ICONEXCLAMATION|MB_RETRYCANCEL "无法替换以下文件，已恢复旧版。$\r$\n$INSTDIR\$upgradeFile$\r$\n请关闭占用该文件的程序，确认有写入权限后重试。" /SD IDCANCEL IDRETRY retryUpgrade
  cancelUpgrade:
    RMDir /r "$upgradeDir"
    SetErrorLevel 2
    Quit

  keepBackup:
    MessageBox MB_ICONSTOP|MB_OK "更新未完成，部分旧文件未能恢复。请保留以下备份并联系支持。$\r$\n$upgradeDir\old" /SD IDOK
    SetErrorLevel 2
    Quit

  filesInstalled:
!macroend
