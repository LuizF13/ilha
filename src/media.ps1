# Ponte de mídia da Ilha.
# Lê o controle de mídia do Windows (o mesmo das teclas de volume/mídia) e manda o estado
# como uma linha JSON por mudança. Recebe comandos, um por linha, pela entrada padrão:
#   play <id> | pause <id> | toggle <id> | next <id> | prev <id> | seek <id> <segundos>
#   mute <pid,pid,...> 1|0   (silencia ou reativa só aquele app)
#   bar <hwnd> <altura> <esq> <dir> | bar off   (reserva ou libera a faixa do topo da tela)
#   own <hwnd>   (a janela da própria ilha, para não contar como "app em tela cheia")
# Avisa também quando o app da frente entra ou sai de tela cheia (jogo, vídeo): {"type":"fs"}.
# <id> é o SourceAppUserModelId da sessão (ex.: Spotify.exe, chrome, MSEdge).
# Também manda, ~9 vezes por segundo, quais apps estão emitindo som e o nível (sessões de áudio).
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]

$asTaskOp = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1

$asStreamForRead = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [Type[]]@([Windows.Storage.Streams.IInputStream]))

function Await($op, [Type]$type, [int]$ms = 3000) {
  $task = $asTaskOp.MakeGenericMethod($type).Invoke($null, @($op))
  if (-not $task.Wait($ms)) { throw 'tempo esgotado' }
  return $task.Result
}

$out = [Console]::Out
function Emit($obj) { $out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 5)); $out.Flush() }

$manager = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])

# Cache das informações da faixa por sessão, para só ler a capa quando a música muda.
$meta = @{}
$epoch = [DateTimeOffset]::FromUnixTimeMilliseconds(0)

function Read-Thumb($ref) {
  if ($null -eq $ref) { return $null }
  try {
    $stream = Await ($ref.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    # O PowerShell não enxerga o tipo do fluxo; a conversão por reflexão resolve.
    $net = $asStreamForRead.Invoke($null, @($stream))
    $ms = New-Object System.IO.MemoryStream
    $net.CopyTo($ms)
    $net.Dispose()
    if ($ms.Length -eq 0 -or $ms.Length -gt 4MB) { return $null }
    return [Convert]::ToBase64String($ms.ToArray())
  } catch { return $null }
}

function Find-Session($id) {
  foreach ($s in $manager.GetSessions()) { if ($s.SourceAppUserModelId -eq $id) { return $s } }
  return $null
}

function Snapshot {
  $list = @()
  $current = $null
  try { $c = $manager.GetCurrentSession(); if ($c) { $current = $c.SourceAppUserModelId } } catch {}
  foreach ($s in $manager.GetSessions()) {
    $id = $s.SourceAppUserModelId
    try {
      $pb = $s.GetPlaybackInfo()
      $tl = $s.GetTimelineProperties()
      # A faixa é relida a cada volta (é barato); a capa só quando título/artista mudam.
      $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]) 1500
      $key = "$($p.Title)|$($p.Artist)|$($p.AlbumTitle)"
      $m = $meta[$id]
      if ($null -eq $m -or $m.key -ne $key -or ($null -eq $m.thumb -and $null -ne $p.Thumbnail -and $m.tries -lt 3)) {
        $tries = 0; if ($m -and $m.key -eq $key) { $tries = $m.tries + 1 }
        $m = @{ key = $key; title = $p.Title; artist = $p.Artist; album = $p.AlbumTitle; thumb = (Read-Thumb $p.Thumbnail); tries = $tries; rev = [Guid]::NewGuid().ToString('N').Substring(0, 8) }
        $meta[$id] = $m
      }
      $ctl = $pb.Controls
      $list += [ordered]@{
        id       = $id
        title    = $m.title
        artist   = $m.artist
        album    = $m.album
        art      = $m.rev
        status   = [int]$pb.PlaybackStatus   # 0 fechado, 1 aberto, 2 mudando, 3 parado, 4 tocando, 5 pausado
        position = [math]::Round($tl.Position.TotalSeconds, 2)
        duration = [math]::Round(($tl.EndTime - $tl.StartTime).TotalSeconds, 2)
        updated  = [int64]($tl.LastUpdatedTime - $epoch).TotalMilliseconds
        canPlay  = $ctl.IsPlayEnabled; canPause = $ctl.IsPauseEnabled
        canNext  = $ctl.IsNextEnabled; canPrev = $ctl.IsPreviousEnabled
        canSeek  = $ctl.IsPlaybackPositionEnabled
      }
    } catch {}
  }
  return @{ sessions = $list; current = $current }
}

# ---------- Som de qualquer app (sessões de áudio do Windows) ----------
$audioOk = $false
try {
  Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'audio.cs')))
  $audioOk = $true
} catch {}
$procInfo = @{}
function Get-ProcInfo([uint32]$procId) {
  if ($procInfo.ContainsKey($procId)) { return $procInfo[$procId] }
  $info = @{ name = ''; desc = ''; path = '' }
  try {
    $p = Get-Process -Id $procId -ErrorAction Stop
    $info.name = $p.ProcessName
    try { $info.desc = $p.Description } catch {}
    try { $info.path = $p.Path } catch {}
  } catch {}
  $procInfo[$procId] = $info
  return $info
}
$lastAudio = ''
$lastAudioAt = [DateTime]::MinValue
function Poll-Audio {
  if (-not $audioOk) { return }
  $list = @()
  try { $snap = [IlhaAudio.Sessions]::Snapshot() } catch { return }
  # Junta as sessões de um mesmo processo (um app pode ter várias, em vários dispositivos).
  $byPid = @{}
  foreach ($e in $snap) {
    $k = [uint32]$e.Pid
    if (-not $byPid.ContainsKey($k)) { $byPid[$k] = @{ peak = 0.0; muted = $true; active = $false } }
    $a = $byPid[$k]
    if ($e.Peak -gt $a.peak) { $a.peak = [double]$e.Peak }
    if (-not $e.Muted) { $a.muted = $false }
    if ($e.State -eq 1) { $a.active = $true }
  }
  foreach ($k in $byPid.Keys) {
    $a = $byPid[$k]
    # Só interessa quem está fazendo som agora, ou quem foi silenciado (para poder reativar).
    if ($a.peak -lt 0.002 -and -not $a.muted) { continue }
    if (-not $a.active -and -not $a.muted) { continue }
    $info = Get-ProcInfo $k
    $list += [ordered]@{ pid = $k; name = $info.name; desc = $info.desc; path = $info.path; peak = [math]::Round($a.peak, 3); muted = $a.muted }
  }
  $json = ConvertTo-Json -InputObject @($list) -Compress -Depth 3
  $now = [DateTime]::UtcNow
  if ($json -eq $script:lastAudio -and ($now - $script:lastAudioAt).TotalSeconds -lt 3) { return }
  $script:lastAudio = $json; $script:lastAudioAt = $now
  $out.WriteLine('{"type":"audio","data":' + $json + '}'); $out.Flush()
}

# ---------- Convivência com os outros apps (tela cheia e faixa reservada no topo) ----------
$deskOk = $false
try {
  Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'desk.cs')))
  $deskOk = $true
} catch {}
$ownHwnd = [int64]0
$lastFs = $null
$lastFsAt = [DateTime]::MinValue
function Poll-Fullscreen {
  if (-not $deskOk) { return }
  $now = [DateTime]::UtcNow
  if (($now - $script:lastFsAt).TotalMilliseconds -lt 400) { return }
  $script:lastFsAt = $now
  $fs = $false
  try { $fs = [IlhaDesk.Desk]::Fullscreen($script:ownHwnd) } catch {}
  # Fora de tela cheia, garante que a ilha continua por cima das outras janelas.
  if (-not $fs -and $script:ownHwnd -ne 0) { try { [void][IlhaDesk.Desk]::KeepTop($script:ownHwnd) } catch {} }
  if ($fs -ne $script:lastFs) {
    $script:lastFs = $fs
    # Junto vai o nome do app da frente (ex.: GTA5, chrome), para a ilha saber se foi jogo ou vídeo.
    $app = ''
    if ($fs) { try { $fpid = [IlhaDesk.Desk]::ForegroundPid(); if ($fpid) { $app = (Get-Process -Id $fpid -ErrorAction Stop).ProcessName } } catch {} }
    $out.WriteLine('{"type":"fs","data":' + $(if ($fs) { 'true' } else { 'false' }) + ',"app":' + (ConvertTo-Json -InputObject ([string]$app) -Compress) + '}'); $out.Flush()
  }
}
# Copiou algo: avisa só que mudou (o app lê o texto, se for texto). Barato: um número do Windows.
$lastClip = $null
$lastClipAt = [DateTime]::MinValue
function Poll-Clip {
  if (-not $deskOk) { return }
  $now = [DateTime]::UtcNow
  if (($now - $script:lastClipAt).TotalMilliseconds -lt 300) { return }
  $script:lastClipAt = $now
  try { $seq = [IlhaDesk.Desk]::ClipSeq() } catch { return }
  if ($script:lastClip -ne $null -and $seq -ne $script:lastClip) { $out.WriteLine('{"type":"clip"}'); $out.Flush() }
  $script:lastClip = $seq
}
# Fones e controles sem fio (bt.cs): quem está conectado e a bateria, a cada 15 s.
$btOk = $false
try { Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'bt.cs'))); $btOk = $true } catch {}
$lastBt = $null
$lastBtAt = [DateTime]::UtcNow.AddSeconds(-10)
function Poll-Bt {
  if (-not $btOk) { return }
  $now = [DateTime]::UtcNow
  if (($now - $script:lastBtAt).TotalSeconds -lt 15) { return }
  $script:lastBtAt = $now
  $s = ''
  try { $s = [IlhaBt.Bt]::Scan() } catch { return }
  if ($s -ne $script:lastBt) { $script:lastBt = $s; $out.WriteLine('{"type":"bt","data":' + (ConvertTo-Json -InputObject $s -Compress) + '}'); $out.Flush() }
}
# Chamar pelo nome (wake.cs): só é carregado quando a pessoa liga essa opção.
$wakeOk = $false
$wakeOn = $false
function Poll-Wake {
  if (-not $script:wakeOn) { return }
  try {
    $w = [IlhaWake.Wake]::Take()
    if ($w) { $out.WriteLine('{"type":"wake","data":"' + ($w -replace '"', '') + '"}'); $out.Flush() }
  } catch {}
}
function Close-Bridge {
  if ($deskOk) { try { [IlhaDesk.Desk]::RemoveBar() } catch {} }
  exit 0
}

function Run-Command([string]$line) {
  $parts = $line.Trim() -split ' '
  if ($line.Trim() -eq 'fsreset') { $script:lastFs = $null; $script:lastFsAt = [DateTime]::MinValue; return } # reavalia a tela cheia e avisa de novo
  if ($parts.Count -lt 2) { return }
  if ($parts[0] -eq 'focus') { if ($deskOk -and $parts[1] -match '^[0-9]+$') { try { $null = [IlhaDesk.Desk]::Focus([int64]$parts[1]) } catch {} }; return }
  if ($parts[0] -eq 'own') { if ($parts[1] -match '^[0-9]+$') { $script:ownHwnd = [int64]$parts[1] }; return }
  if ($parts[0] -eq 'bar') {
    if (-not $deskOk) { return }
    if ($parts[1] -eq 'off') { try { [IlhaDesk.Desk]::RemoveBar() } catch {}; return }
    if ($parts.Count -ge 5 -and ($parts[1..4] -join ' ') -match '^[0-9]+ [0-9]+ -?[0-9]+ -?[0-9]+$') {
      try { $null = [IlhaDesk.Desk]::SetBar([int64]$parts[1], [int]$parts[2], [int]$parts[3], [int]$parts[4]) } catch {}
    }
    return
  }
  if ($parts[0] -eq 'wake') {
    if ($parts[1] -eq 'off') { $script:wakeOn = $false; if ($script:wakeOk) { try { [IlhaWake.Wake]::Stop() } catch {} }; return }
    if ($parts[1] -eq 'on' -and $parts.Count -ge 4) {
      if (-not $script:wakeOk) {
        try {
          Add-Type -AssemblyName System.Speech
          Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'wake.cs'))) -ReferencedAssemblies System.Speech
          $script:wakeOk = $true
        } catch { $out.WriteLine('{"type":"wakeStatus","data":"error"}'); $out.Flush(); return }
      }
      $words = [Uri]::UnescapeDataString($parts[2]); $distract = [Uri]::UnescapeDataString($parts[3])
      $r = 'error'
      try { $r = [IlhaWake.Wake]::Start($words, $distract, 0.75) } catch {}
      $script:wakeOn = ($r -ne 'none' -and -not $r.StartsWith('error'))
      $out.WriteLine('{"type":"wakeStatus","data":"' + ($r -replace '[\\"]', '') + '"}'); $out.Flush()
    }
    return
  }
  $parts = $line.Trim() -split ' ', 3
  if ($parts[0] -eq 'mute') {
    if (-not $audioOk) { return }
    $pids = @($parts[1] -split ',' | Where-Object { $_ -match '^[0-9]+$' } | ForEach-Object { [uint32]$_ })
    if ($pids.Count) { try { $null = [IlhaAudio.Sessions]::SetMute([uint32[]]$pids, $parts[2] -eq '1') } catch {} }
    $script:lastAudio = ''
    return
  }
  $cmd = $parts[0]; $id = [Uri]::UnescapeDataString($parts[1])
  $s = Find-Session $id
  if ($null -eq $s) { return }
  switch ($cmd) {
    'play' { $op = $s.TryPlayAsync() }
    'pause' { $op = $s.TryPauseAsync() }
    'toggle' { $op = $s.TryTogglePlayPauseAsync() }
    'next' { $op = $s.TrySkipNextAsync() }
    'prev' { $op = $s.TrySkipPreviousAsync() }
    'seek' {
      $sec = [double]::Parse($parts[2], [Globalization.CultureInfo]::InvariantCulture)
      if ($sec -lt 0) { $sec = 0 }
      $op = $s.TryChangePlaybackPositionAsync([int64]($sec * 10000000))
    }
    default { return }
  }
  try { $null = Await $op ([bool]) 2000 } catch {}
}

# Entrada padrão lida sem travar o laço: a leitura assíncrona serve também de "espera".
$stdin = [Console]::OpenStandardInput()
$buf = New-Object byte[] 8192
$pending = ''
$readTask = $stdin.ReadAsync($buf, 0, $buf.Length)
$lastJson = ''
$lastBeat = [DateTime]::MinValue

while ($true) {
  $snap = Snapshot
  $json = ($snap | ConvertTo-Json -Compress -Depth 5)
  # A capa vai uma vez por faixa, numa linha separada, para não repetir base64 a cada mudança.
  foreach ($id in @($meta.Keys)) {
    $m = $meta[$id]
    if (-not $m.sent) { $m.sent = $true; Emit @{ type = 'art'; id = $id; rev = $m.rev; data = $m.thumb } }
  }
  $now = [DateTime]::UtcNow
  if ($json -ne $lastJson -or ($now - $lastBeat).TotalSeconds -ge 5) {
    $out.WriteLine('{"type":"state","data":' + $json + '}'); $out.Flush()
    $lastJson = $json; $lastBeat = $now
  }

  # Espera até 350 ms por um comando; se chegar, executa e relê o estado na hora.
  # Enquanto espera, lê o nível de som dos apps a cada ~170 ms (leve e ainda imperceptível).
  $deadline = [DateTime]::UtcNow.AddMilliseconds(350)
  while ($true) {
    $left = [int]($deadline - [DateTime]::UtcNow).TotalMilliseconds
    if ($left -le 0) { break }
    Poll-Audio
    Poll-Fullscreen
    Poll-Clip
    Poll-Bt
    Poll-Wake
    if ($readTask.Wait([math]::Min($left, 170))) {
      $n = $readTask.Result
      if ($n -le 0) { Close-Bridge }   # o app fechou: a ponte fecha junto (e libera a faixa do topo)
      $pending += [Text.Encoding]::UTF8.GetString($buf, 0, $n)
      $readTask = $stdin.ReadAsync($buf, 0, $buf.Length)
      $ran = $false
      while ($pending.Contains("`n")) {
        $i = $pending.IndexOf("`n")
        $line = $pending.Substring(0, $i).Trim()
        $pending = $pending.Substring($i + 1)
        if ($line) { Run-Command $line; $ran = $true }
      }
      if ($ran) { Start-Sleep -Milliseconds 120; break }
    }
  }
}
