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
