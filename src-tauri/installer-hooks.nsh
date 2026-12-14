; The app was renamed from "Office Shout" to "Shout". An installer under the new name does not see the
; old copy, so it is removed here. Sign-in and settings stay: they are stored under the identifier
; (com.office.shout), which did not change. (The MSI needs none of this: it keeps the old upgrade code.)
!ifndef OLDNAME
  !define OLDNAME "Office Shout"
  !define OLDMANUFACTURER "office"
!endif
!define OLDUNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${OLDNAME}"

!macro NSIS_HOOK_PREINSTALL
  ; The old copy runs from its own folder, so the installer's own check does not close it.
  ReadRegStr $R9 HKCU "${OLDUNINSTKEY}" "UninstallString"
  ${If} $R9 != ""
    nsExec::Exec 'taskkill /F /IM "${MAINBINARYNAME}.exe"'
    Pop $R9
    Sleep 1000
  ${EndIf}
!macroend

; After the new files are in place, so that a failed install leaves the old copy working.
!macro NSIS_HOOK_POSTINSTALL
  ReadRegStr $R9 HKCU "${OLDUNINSTKEY}" "UninstallString"
  ${If} $R9 != ""
    ReadRegStr $R9 HKCU "${OLDUNINSTKEY}" "InstallLocation"
    ; stored with quotes around it
    StrCpy $R9 $R9 "" 1
    StrCpy $R9 $R9 -1
    ${If} $R9 != ""
    ${AndIf} $R9 != $INSTDIR
      Delete "$R9\${MAINBINARYNAME}.exe"
      Delete "$R9\uninstall.exe"
      RMDir "$R9"
    ${EndIf}

    ; An automatic update makes no shortcuts of its own.
    CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    ${If} ${FileExists} "$DESKTOP\${OLDNAME}.lnk"
      CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
    ${EndIf}

    Delete "$SMPROGRAMS\${OLDNAME}.lnk"
    Delete "$DESKTOP\${OLDNAME}.lnk"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${OLDNAME}"
    DeleteRegKey HKCU "Software\${OLDMANUFACTURER}\${OLDNAME}"
    DeleteRegKey /ifempty HKCU "Software\${OLDMANUFACTURER}"
    DeleteRegKey HKCU "${OLDUNINSTKEY}"
  ${EndIf}
!macroend
