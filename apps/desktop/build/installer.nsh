; NovaFetch Windows NSIS Installer Customization
; 1. Registers Native Messaging Host across Chrome, Edge, Brave, Vivaldi, Chromium & Opera
; 2. Registers magnet: protocol handler in HKCU
; 3. Shows a Finish-screen option (checked by default) to open the "Add NovaFetch to Chrome" tab
; 4. Launches NovaFetch directly onto the "Add to Chrome" tab on first install

!macro customInstall
  ; Register Chrome/Edge/Brave/Opera/Vivaldi Native Messaging Host silently (pass trailing \. to prevent backslash quote escaping on drive roots)
  nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\resources\register-native-host.ps1" -InstDir "$INSTDIR\." -LocalAppData "$LOCALAPPDATA"'

  ; Register magnet: protocol in HKCU so NovaFetch handles magnet links out of the box
  WriteRegStr HKCU "Software\Classes\magnet" "" "URL:Magnet Protocol"
  WriteRegStr HKCU "Software\Classes\magnet" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\magnet\DefaultIcon" "" "$INSTDIR\NovaFetch.exe,0"
  WriteRegStr HKCU "Software\Classes\magnet\shell\open\command" "" '"$INSTDIR\NovaFetch.exe" "%1"'
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Google\Chrome\NativeMessagingHosts\com.novafetch.native_host"
  DeleteRegKey HKCU "Software\Microsoft\Edge\NativeMessagingHosts\com.novafetch.native_host"
  DeleteRegKey HKCU "Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.novafetch.native_host"
  DeleteRegKey HKCU "Software\Vivaldi\NativeMessagingHosts\com.novafetch.native_host"
  DeleteRegKey HKCU "Software\Chromium\NativeMessagingHosts\com.novafetch.native_host"
  DeleteRegKey HKCU "Software\Opera Software\Opera Stable\NativeMessagingHosts\com.novafetch.native_host"

  ; Remove magnet: protocol handler on uninstall only if it still points to NovaFetch
  ReadRegStr $0 HKCU "Software\Classes\magnet\shell\open\command" ""
  ${If} $0 == '"$INSTDIR\NovaFetch.exe" "%1"'
    DeleteRegKey HKCU "Software\Classes\magnet"
  ${EndIf}
!macroend

!macro customFinishPage
  Function StartNovaFetchAfterInstall
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 "--show-add-to-chrome"
    ${endif}
    ; Launch NovaFetch.exe directly (not .lnk) so command-line arguments like --show-add-to-chrome are preserved
    ${StdUtils.ExecShellAsUser} $0 "$INSTDIR\NovaFetch.exe" "open" "$1"
  FunctionEnd

  Function OpenAddToChromeTabAfterInstall
    ; Launch as non-elevated user so Chrome is never opened as Administrator
    ${StdUtils.ExecShellAsUser} $0 "powershell.exe" "open" '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\resources\register-native-host.ps1" -InstDir "$INSTDIR\." -LocalAppData "$LOCALAPPDATA" -OpenChromeTab'
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_TEXT "Launch NovaFetch"
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartNovaFetchAfterInstall"

  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Add NovaFetch extension to Chrome (opens Chrome setup tab)"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION "OpenAddToChromeTabAfterInstall"

  !insertmacro MUI_PAGE_FINISH
!macroend
