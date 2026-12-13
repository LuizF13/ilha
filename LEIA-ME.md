# Ilha: ilha dinâmica para o Windows 11

Uma pílula preta no topo da tela, no estilo do iPhone. App oficial do Leve.

- **Música:** mostra a capa e o nome da música que está tocando (Spotify, YouTube no navegador e qualquer player que apareça no controle de mídia do Windows). Passe o mouse para abrir o cartão com barra de progresso e os botões voltar faixa, -10 s, tocar/pausar, +10 s e próxima.
- **Som de qualquer app:** além dos players, mostra qualquer app que esteja fazendo som (Discord, WhatsApp, jogos, navegador...) com o ícone do próprio programa e barrinhas que seguem o volume real. No cartão: nível do som, silenciar só aquele app e abrir o app.
- **Vários players:** troca sozinha para o que começou a tocar por último. Dá para escolher um na própria ilha ou fixar um nas configurações.
- **Timer e cronômetro:** o tempo aparece na pílula enquanto conta; quando o timer acaba, a ilha mostra um aviso, manda uma notificação e toca um toque suave (o único som da Ilha, que dá para desligar em "Som do timer").
- **Prateleira:** arraste um ou vários arquivos para a ilha. Ela guarda só um atalho (não copia), com miniatura das imagens. Clique para abrir, arraste de volta para uma pasta, Discord ou WhatsApp Web (ou "Arrastar tudo" de uma vez). No botão ⋯ ou com o botão direito: abrir, mostrar na pasta, copiar o caminho, compactar em .zip (na mesma pasta) e tirar da prateleira. Nada vai para a internet.
- **Posição:** esquerda, centro ou direita, grudada no topo (como um notch) ou flutuando. Arraste a ilha para qualquer lado: ela é atraída para os três lugares como um ímã; perto do topo nasce uma ponte de água que puxa e gruda a ilha, e puxando para baixo a ponte estica, afina e se rompe. Também dá para grudar e soltar pelo botão de ímã no cartão ou nas configurações.
- **Demonstração:** nas configurações, "Ver demonstração" mostra tudo sozinha (abre, fecha, cantos, grudar e soltar).
- **Não fica por cima dos apps:** reserva a faixa do topo da tela (as janelas maximizadas descem e começam logo abaixo da ilha) e some sozinha em jogos e vídeos em tela cheia.
- **Prioridade:** quando várias coisas tocam juntas, aparece o Spotify; depois o YouTube (vídeo no navegador), outros players e, por último, o som de apps.
- **Tema e efeitos:** cor da ilha (azul, roxo, verde, laranja, rosa, branco ou arco-íris), uma luz que passeia por dentro da ilha quando algo está ativo (com opção de brilho por fora, seguindo o contorno) e, se quiser, as cores da capa da música. Ao arrastar, a ilha balança como água. A abertura usa o "AI Loader" (Uiverse.io, andrew-manzyk, licença MIT).
- **Timer pelo teclado:** clique no tempo e digite (5, 1:30, 90s, 25m, 1h30).
- **Notas e Sistema:** notas rápidas salvas no PC; processador, memória, disco e bateria.
- **Enviar pelo Wi-Fi:** "Celular" mostra um QR code (dá para ampliar): a página aberta no celular fica ligada ao PC; "Mandar para o celular" faz o arquivo chegar na hora (com aviso e download automático, que dá para desligar), e o celular também manda arquivos para o PC, sem instalar nada; "Ilhas por perto" manda a prateleira para outro PC com a Ilha na mesma rede (quem recebe sempre aceita antes). O que chega vai para Downloads\Ilha. Nada passa pela internet. Na primeira vez o Windows pergunta se a Ilha pode usar a rede: marque "Redes privadas" e permita.
- **Configurações:** tamanho, posição e distância do topo, mostrar segundos, abrir ao passar o mouse, botões da janela (macOS ou Windows), player fixo e abrir junto com o Windows. Abra pelo ícone da Ilha perto do relógio do Windows ou pela engrenagem no cartão.

Sobre curtir/salvar: o controle de mídia do Windows não tem essa função. O botão de abrir no cartão da música traz o player para a frente, e lá você curte.

## Comandos do dia a dia

Abrir o app em modo de teste:

```powershell
npm start
```

Gerar o instalador (sai em `dist\Ilha-Setup-<versão>.exe`):

```powershell
npm run dist
```

Regerar ícones e logo (só se mudar a lista em `scripts/build-icons.js`):

```powershell
npm run icons
```

## Atualização automática

O app instalado procura versão nova no GitHub Releases (github.com/LuizF13/ilha) quando abre e a cada 4 horas, baixa em segundo plano e instala quando a Ilha reinicia (ou pelo botão nas configurações).

### Configuração (uma vez só)

1. Crie um repositório **público** chamado `ilha` no GitHub (público porque os apps baixam a atualização de lá sem senha).
2. Envie o código:

```powershell
git remote add origin https://github.com/LuizF13/ilha.git
```

```powershell
git push -u origin main
```

### Para lançar uma versão nova

```powershell
npm version patch
```

```powershell
git push --follow-tags
```

O GitHub monta o instalador sozinho (`.github/workflows/release.yml`) e publica o Release.

## Como funciona por dentro

- `src/desk.cs`: tela cheia (jogo/vídeo) e a faixa reservada no topo da tela.
- `src/share.js`: envio de arquivos pela rede local (QR para o celular e entre Ilhas).
- `src/audio.cs`: leitura das sessões de áudio do Windows (quem está fazendo som, nível e silenciar por app), compilada pelo PowerShell da ponte.
- `src/media.ps1`: um PowerShell escondido que fica aberto lendo o controle de mídia do Windows (`GlobalSystemMediaTransportControlsSessionManager`) e conversa com o app por linhas JSON. Fecha sozinho junto com o app.
- `src/main.js`: janela transparente da ilha, do tamanho da faixa de cima da tela e de forma fixa (o app confere onde está o mouse e só aceita clique em cima da ilha; no resto, o clique atravessa), bandeja, configurações, prateleira e atualização. Abrir o Ilha.exe de novo não cria outra ilha: só mostra as configurações.
- `renderer/island.*`: a ilha. `renderer/settings.*`: a janela de configurações.

## Testar sem fazer barulho

Para testar a parte de "som de qualquer app" sem tocar nada no computador, abra o modo de teste com apps de mentira:

```powershell
$env:ILHA_FAKE_AUDIO=1; npm start
```

## Observações

- Sem certificado de assinatura, o Windows SmartScreen mostra "O Windows protegeu o computador" na primeira instalação: clique em "Mais informações" → "Executar assim mesmo".
- Ícones: Solar (480 Design), licença CC BY 4.0. Marcas dos players: Simple Icons, CC0. Fonte Geist, licença SIL OFL.
