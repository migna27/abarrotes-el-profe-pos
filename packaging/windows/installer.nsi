; Instalador NSIS para Windows — Abarrotes el Profe POS, Inventario y Créditos NFC
!include "MUI2.nsh"

Name "Abarrotes el Profe POS v1.0.0"
OutFile "..\..\dist\windows\AbarrotesElProfe-Setup-v1.0.0.exe"
InstallDir "$PROGRAMFILES64\AbarrotesElProfe"
InstallDirRegKey HKLM "Software\AbarrotesElProfe" "InstallDir"
RequestExecutionLevel admin
Unicode true
SetCompressor /SOLID lzma

!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Spanish"

Section "Abarrotes el Profe (Principal)" SecMain
  SetOutPath "$INSTDIR"
  File "..\..\dist\windows\AbarrotesElProfe-POS.exe"
  File "..\..\dist\windows\AbarrotesElProfe-Admin.exe"
  File "..\..\dist\windows\AbarrotesElProfe-Server.exe"

  ; Registro de desinstalador (Panel de Control / Configuración de Windows)
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKLM "Software\AbarrotesElProfe" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\AbarrotesElProfe" "DisplayName" "Abarrotes el Profe — POS NFC"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\AbarrotesElProfe" "DisplayVersion" "1.0.0"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\AbarrotesElProfe" "Publisher" "Abarrotes el Profe"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\AbarrotesElProfe" "UninstallString" '"$INSTDIR\Uninstall.exe"'

  ; Menú Inicio
  CreateDirectory "$SMPROGRAMS\Abarrotes el Profe"
  CreateShortcut "$SMPROGRAMS\Abarrotes el Profe\Terminal POS (Mostrador).lnk" "$INSTDIR\AbarrotesElProfe-POS.exe"
  CreateShortcut "$SMPROGRAMS\Abarrotes el Profe\Panel Administrativo (Gerencia).lnk" "$INSTDIR\AbarrotesElProfe-Admin.exe"
  CreateShortcut "$SMPROGRAMS\Abarrotes el Profe\Servidor LAN (Sin Ventana).lnk" "$INSTDIR\AbarrotesElProfe-Server.exe"
  CreateShortcut "$SMPROGRAMS\Abarrotes el Profe\Desinstalar.lnk" "$INSTDIR\Uninstall.exe"

  ; Accesos directos en Escritorio
  CreateShortcut "$DESKTOP\Abarrotes el Profe - Terminal POS.lnk" "$INSTDIR\AbarrotesElProfe-POS.exe"
  CreateShortcut "$DESKTOP\Abarrotes el Profe - Panel Admin.lnk" "$INSTDIR\AbarrotesElProfe-Admin.exe"
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\Abarrotes el Profe - Terminal POS.lnk"
  Delete "$DESKTOP\Abarrotes el Profe - Panel Admin.lnk"
  RMDir /r "$SMPROGRAMS\Abarrotes el Profe"

  Delete "$INSTDIR\AbarrotesElProfe-POS.exe"
  Delete "$INSTDIR\AbarrotesElProfe-Admin.exe"
  Delete "$INSTDIR\AbarrotesElProfe-Server.exe"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"

  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\AbarrotesElProfe"
  DeleteRegKey HKLM "Software\AbarrotesElProfe"
SectionEnd
