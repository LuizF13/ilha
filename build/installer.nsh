; Ao desinstalar, tira a Ilha da inicialização do Windows (chave Run do usuário).
!macro customUnInstall
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "app.leve.ilha"
!macroend
