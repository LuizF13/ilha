; Ao desinstalar, tira a Ilha da inicialização do Windows (chave Run do usuário).
!macro customUnInstall
  ; Só ao desinstalar de verdade. Numa atualização o instalador roda o desinstalador antigo (--updated)
  ; e não pode apagar a escolha da pessoa.
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "app.leve.ilha"
  ${endIf}
!macroend
