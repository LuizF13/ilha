# Ponte de mídia da Ilha.
# Lê o controle de mídia do Windows (o mesmo das teclas de volume/mídia) e manda o estado
# como uma linha JSON por mudança. Recebe comandos, um por linha, pela entrada padrão:
#   play <id> | pause <id> | toggle <id> | next <id> | prev <id> | seek <id> <segundos>
# <id> é o SourceAppUserModelId da sessão (ex.: Spotify.exe, chrome, MSEdge).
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

function Run-Command([string]$line) {
  $parts = $line.Trim() -split ' ', 3
  if ($parts.Count -lt 2) { return }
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
  $deadline = [DateTime]::UtcNow.AddMilliseconds(350)
  while ($true) {
    $left = [int]($deadline - [DateTime]::UtcNow).TotalMilliseconds
    if ($left -le 0) { break }
    if ($readTask.Wait($left)) {
      $n = $readTask.Result
      if ($n -le 0) { exit 0 }   # o app fechou: a ponte fecha junto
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
