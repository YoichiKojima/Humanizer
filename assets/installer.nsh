; Included by electron-builder (assets/ is buildResources). The finish page's "Run Humanizer":
; the installer hides itself first and then starts the app. By default it stays on screen, looking
; frozen, until Windows has started the app (a new exe's first start is slow: it's scanned first).
!macro customFinishPage
  Function StartApp
    HideWindow
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !insertmacro MUI_PAGE_FINISH
!macroend
