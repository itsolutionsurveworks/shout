; Two older kinds of copy are cleared away here. Sign-in and settings stay through both: they are
; stored under the identifier (com.office.shout), which did not change.
;
; 1. "Office Shout", the app's earlier name. An installer under the new name does not see it.
; 2. An MSI copy, installed for the whole PC. Only an administrator can remove it. Tauri's installer
;    asks for that before this point (for a copy named "Shout"); here we check whether it worked.
;    If it did not, and the MSI copy is the only one, nothing is installed and the old copy reopens.
;    Otherwise there would be two copies, or none running.
!ifndef OLDNAME
  !define OLDNAME "Office Shout"
  !define OLDMANUFACTURER "office"
!endif
!define OLDUNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${OLDNAME}"
!define MSIKEYS "SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"
; The first version that asks before installing. Older ones install on their own, so reopening one
; would ask for the password again at once, over and over.
!define ASKSFIRST "0.1.19"

Var RemovedOldMsi

; Sets $R8 to the product code of an "Office Shout" MSI, or to "" if there is none.
Function FindOldNameMsi
  StrCpy $R7 0
  oldmsi_loop:
    EnumRegKey $R8 HKLM "${MSIKEYS}" $R7
    StrCmp $R8 "" oldmsi_done
    IntOp $R7 $R7 + 1
    ReadRegStr $R9 HKLM "${MSIKEYS}\$R8" "DisplayName"
    StrCmp $R9 "${OLDNAME}" 0 oldmsi_loop
    ReadRegDWORD $R9 HKLM "${MSIKEYS}\$R8" "WindowsInstaller"
    StrCmp $R9 "1" oldmsi_done oldmsi_loop
  oldmsi_done:
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  Call FindOldNameMsi
  ${If} $R8 != ""
    ExecWait 'msiexec.exe /x $R8' $R9
    Call FindOldNameMsi
    ${If} $R8 == ""
      StrCpy $RemovedOldMsi 1
    ${EndIf}
  ${EndIf}

  ; The uninstall key of an MSI copy that is still there, under either name, or "".
  Call FindWixInstall
  ${If} $R6 == ""
    Call FindOldNameMsi
    ${If} $R8 != ""
      StrCpy $R6 "${MSIKEYS}\$R8"
    ${EndIf}
  ${EndIf}

  ; With an exe copy already here, carry on: that one must keep updating.
  ${If} $R6 != ""
  ${AndIfNot} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    ReadRegStr $R5 HKLM "$R6" "DisplayVersion"
    MessageBox MB_ICONEXCLAMATION "Shout was not updated.$\n$\nAn administrator password is needed one time, to remove the old copy. Shout will ask again." /SD IDOK
    nsis_tauri_utils::SemverCompare "$R5" "${ASKSFIRST}"
    Pop $R9
    ${If} $R9 <> -1
      ${If} ${FileExists} "$PROGRAMFILES64\${PRODUCTNAME}\${MAINBINARYNAME}.exe"
        Exec '"$PROGRAMFILES64\${PRODUCTNAME}\${MAINBINARYNAME}.exe"'
      ${ElseIf} ${FileExists} "$PROGRAMFILES64\${OLDNAME}\${MAINBINARYNAME}.exe"
        Exec '"$PROGRAMFILES64\${OLDNAME}\${MAINBINARYNAME}.exe"'
      ${EndIf}
    ${EndIf}
    Quit
  ${EndIf}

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
    DeleteRegKey HKCU "Software\${OLDMANUFACTURER}\${OLDNAME}"
    DeleteRegKey /ifempty HKCU "Software\${OLDMANUFACTURER}"
    DeleteRegKey HKCU "${OLDUNINSTKEY}"
  ${EndIf}

  ; Its shortcuts went with the "Office Shout" MSI, so make ours.
  ${If} $RemovedOldMsi = 1
    CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
  ${EndIf}

  ; A leftover startup entry would open the old copy first, and only one copy can run.
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${OLDNAME}"
!macroend
