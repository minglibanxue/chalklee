; A registered, same-directory upgrade can replace the payload directly. Running
; the old uninstaller with --updated would move every file to the system temp
; directory, including files that do not belong to the application.

; An external AI app runs the standalone bridge under the same executable.
; Never kill a process. Only a same-directory upgrade can leave a bridge
; running: it renames the old images and can roll back a sharing violation.
!macro detectRunningApp
  StrCpy $runningApp "unknown"
  ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $0
  ${nsProcess::Unload}
  ${If} $0 == 603
    StrCpy $runningApp "idle"
  ${ElseIf} $0 == 0
    System::Call 'kernel32::GetCurrentProcessId() i.r1'
    nsExec::Exec /TIMEOUT=8000 '"$SYSDIR\cscript.exe" //B //NoLogo //E:JScript "$PLUGINSDIR\windows-processes.js" "$appExe" "$upgradeDir\old\${APP_EXECUTABLE_FILENAME}" $1'
    Pop $0
    ${If} $0 == 10
      StrCpy $runningApp "idle"
    ${ElseIf} $0 == 11
    ${AndIf} ${FileExists} "$INSTDIR\resources\mcp-bridge.mjs"
      StrCpy $runningApp "bridge"
      ; If the AI client omitted ELECTRON_RUN_AS_NODE, the same arguments
      ; can open an editor. The standalone script never needs app.asar.
      System::Call 'kernel32::CreateFileW(w "$INSTDIR\resources\app.asar", i 0x80000000, i 0, p 0, i 3, i 0, p 0) p.r1'
      ${If} $1 == -1
        StrCpy $runningApp "unknown"
      ${Else}
        System::Call 'kernel32::CloseHandle(p r1)'
      ${EndIf}
    ${ElseIf} $0 == 12
      StrCpy $runningApp "desktop"
    ${Else}
      ; The last process may have exited while the script was starting.
      ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $0
      ${nsProcess::Unload}
      ${If} $0 == 603
        StrCpy $runningApp "idle"
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ClearErrors
!macroend

; Only an explicit in-app restart may reopen the editor. Call this before
; replacement starts or after a complete rollback, never from keepBackup.
!macro finishFailedUpdate CODE REASON
  ${If} $updateFrom != ""
    ${StdUtils.ExecShellAsUser} $0 "$appExe" "open" "--chalklee-update-failed=${REASON}"
    ${If} $0 == "error"
      MessageBox MB_ICONSTOP|MB_OK "更新未完成，已保留原版本。请重新打开 ChalkLee。"
    ${EndIf}
  ${EndIf}
  SetErrorLevel ${CODE}
  Quit
!macroend

!macroundef uninstallOldVersion
!macro uninstallOldVersion ROOT_KEY
  !if "${ROOT_KEY}" == "SHELL_CONTEXT"
    ReadRegStr $R0 ${ROOT_KEY} "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $R0 == $INSTDIR
    ${AndIf} ${FileExists} "$appExe"
    ${AndIf} ${FileExists} "$INSTDIR\resources\app.asar"
      StrCpy $upgradeDir "in-place"
    ${EndIf}
    ${If} $updateFrom != ""
    ${AndIf} $upgradeDir != "in-place"
      MessageBox MB_ICONSTOP|MB_OK "安装目录已变化，已停止更新。请检查原安装目录。"
      SetErrorLevel 1
      Quit
    ${EndIf}

    ; Extract once, before the rollback-sensitive part of the install.
    !ifdef NSIS_WIN32_MAKENSIS
      File "/oname=$PLUGINSDIR\windows-processes.js" "${PROJECT_DIR}\resources\windows-processes.js"
    !else
      File "/oname=$PLUGINSDIR\windows-processes.js" "${PROJECT_DIR}/resources/windows-processes.js"
    !endif
    checkRunning:
      !insertmacro detectRunningApp
      StrCmp $runningApp "idle" checkDone
      ${If} $runningApp == "bridge"
        ${If} $upgradeDir == "in-place"
          ; A machine-wide install may also have to uninstall a per-user copy.
          StrCmp $installMode "all" 0 checkDone
          ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
          StrCmp $0 "" checkDone
        ${EndIf}
        StrCpy $0 "请先退出已连接 ChalkLee 的 AI 应用，再点“重试”。"
      ${ElseIf} $runningApp == "desktop"
        StrCpy $0 "请保存文档并退出 ChalkLee，再点“重试”。$\r$\n如果已关闭窗口，请在右下角托盘中右键点击 ChalkLee，选择“退出 ChalkLee”。"
      ${Else}
        StrCpy $0 "无法确认 ChalkLee 是否已退出。请保存文档，退出 ChalkLee 和已连接的 AI 应用，再点“重试”。"
      ${EndIf}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$0" /SD IDCANCEL IDRETRY checkRunning
      !insertmacro finishFailedUpdate 1 busy
    checkDone:
  !endif
  ${If} "${ROOT_KEY}" == "SHELL_CONTEXT"
  ${AndIf} $upgradeDir == "in-place"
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
  !if "${NAME}" == "${APP_EXECUTABLE_FILENAME}"
    ; During extraction a bridge could have launched the desktop again.
    ; Check after removing the entry point, before changing any other file.
    !insertmacro detectRunningApp
    ${If} $runningApp != "idle"
    ${AndIf} $runningApp != "bridge"
      Goto rollbackUpgrade
    ${EndIf}
  !endif
!macroend

!macroundef installApplicationFiles
!macro installApplicationFiles
  ${If} $upgradeDir != ""
    ClearErrors
    GetTempFileName $upgradeDir "$INSTDIR"
    IfErrors cannotStage
    Delete "$upgradeDir"
    StrCpy $upgradeDir "$upgradeDir.chalklee-update"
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

    Goto replacePayload
    retryUpgrade:
    !insertmacro detectRunningApp
    ${If} $runningApp != "idle"
    ${AndIf} $runningApp != "bridge"
      Goto upgradeBlocked
    ${EndIf}
    replacePayload:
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
    ; Windows can keep an old image mapped until the external client exits.
    ; Mark only committed upgrades for cleanup on a later launch. Failed
    ; rollbacks must remain intact even if some files are still in use.
    ${If} $installMode == "all"
      RMDir /r /REBOOTOK "$upgradeDir"
    ${Else}
      RMDir /r "$upgradeDir"
      IfFileExists "$upgradeDir\old\*.*" 0 +2
      CreateDirectory "$upgradeDir\installed"
    ${EndIf}
    ClearErrors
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
    !insertmacro finishFailedUpdate 2 storage

  incompletePayload:
    MessageBox MB_ICONSTOP|MB_OK "新版文件解压不完整，旧版未改动。请检查磁盘空间或重新下载安装包。$\r$\n$upgradeFile" /SD IDOK
    RMDir /r "$upgradeDir"
    !insertmacro finishFailedUpdate 2 storage

  rollbackUpgrade:
    Call RestoreUpgradeFiles
    IfErrors keepBackup
  upgradeBlocked:
    ${If} $runningApp == "bridge"
      StrCpy $0 "请退出已连接 ChalkLee 的 AI 应用后重试。"
    ${ElseIf} $runningApp != "idle"
      StrCpy $0 "请保存文档，退出 ChalkLee 和已连接的 AI 应用后重试。"
    ${Else}
      StrCpy $0 "请关闭占用该文件的程序，确认有写入权限后重试。"
    ${EndIf}
    MessageBox MB_ICONEXCLAMATION|MB_RETRYCANCEL "无法替换以下文件，已恢复旧版。$\r$\n$INSTDIR\$upgradeFile$\r$\n$0" /SD IDCANCEL IDRETRY retryUpgrade
    RMDir /r "$upgradeDir"
    !insertmacro finishFailedUpdate 2 busy

  keepBackup:
    StrCpy $0 "更新未完成，部分旧文件未能恢复。请保留以下备份并联系支持。$\r$\n$upgradeDir\old"
    ${If} $updateFrom != ""
      MessageBox MB_ICONSTOP|MB_OK "$0"
    ${Else}
      MessageBox MB_ICONSTOP|MB_OK "$0" /SD IDOK
    ${EndIf}
    SetErrorLevel 2
    Quit

  filesInstalled:
!macroend
