; Fresh install: remove previous user data before copying the new app (Windows).
; Electron also purges on first launch via install-identity.json — this covers reinstall of the same build.
; Start Menu "Uninstall …" shortcut is what Windows Search shows beside the app (same pattern as Docker Desktop).

!macro customInstall
  ${if} $installMode == "all"
    StrCpy $0 "/allusers"
  ${else}
    StrCpy $0 "/currentuser"
  ${endIf}

  FindFirst $1 $2 "$SMPROGRAMS\Uninstall LIMSPLUS Connect*.lnk"
  uninstall_shortcut_install_loop:
    StrCmp $2 "" uninstall_shortcut_install_done
    Delete "$SMPROGRAMS\$2"
    FindNext $1 $2
    Goto uninstall_shortcut_install_loop
  uninstall_shortcut_install_done:
    FindClose $1

  CreateShortCut "$SMPROGRAMS\Uninstall ${SHORTCUT_NAME}.lnk" "$INSTDIR\${UNINSTALL_FILENAME}" "$0" "$INSTDIR\uninstallerIcon.ico" 0 "" "" "Uninstall ${PRODUCT_NAME}"
  ClearErrors
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'

  SetShellVarContext current
  RMDir /r "$APPDATA\${PRODUCT_NAME}"
  RMDir /r "$LOCALAPPDATA\${PRODUCT_NAME}"
  RMDir /r "$APPDATA\limsplus-connect"
  RMDir /r "$LOCALAPPDATA\limsplus-connect"
  RMDir /r "$APPDATA\LimsPlus Connect"
  RMDir /r "$LOCALAPPDATA\LimsPlus Connect"
  RMDir /r "$APPDATA\LIMSPLUS Connect"
  RMDir /r "$LOCALAPPDATA\LIMSPLUS Connect"
!macroend

!macro customUnInstall
  FindFirst $1 $2 "$SMPROGRAMS\Uninstall LIMSPLUS Connect*.lnk"
  uninstall_shortcut_remove_loop:
    StrCmp $2 "" uninstall_shortcut_remove_done
    Delete "$SMPROGRAMS\$2"
    FindNext $1 $2
    Goto uninstall_shortcut_remove_loop
  uninstall_shortcut_remove_done:
    FindClose $1
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'

  SetShellVarContext current
  RMDir /r "$APPDATA\${PRODUCT_NAME}"
  RMDir /r "$LOCALAPPDATA\${PRODUCT_NAME}"
  RMDir /r "$APPDATA\limsplus-connect"
  RMDir /r "$LOCALAPPDATA\limsplus-connect"
  RMDir /r "$APPDATA\LimsPlus Connect"
  RMDir /r "$LOCALAPPDATA\LimsPlus Connect"
  RMDir /r "$APPDATA\LIMSPLUS Connect"
  RMDir /r "$LOCALAPPDATA\LIMSPLUS Connect"
!macroend
