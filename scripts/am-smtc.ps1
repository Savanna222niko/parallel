param(
  [switch]$Watch,
  [string]$Cmd = ''
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await($op, $type) {
  $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  $t.Wait(-1) | Out-Null
  return $t.Result
}

[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
$mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])

function GetAmSession {
  foreach ($s in $mgr.GetSessions()) {
    if ($s.SourceAppUserModelId -like '*AppleMusic*') { return $s }
  }
  return $null
}

if ($Cmd) {
  $s = GetAmSession
  if (-not $s) { Write-Output '{"ok":false,"error":"no-session"}'; exit }
  $ok = $false
  switch -Regex ($Cmd) {
    '^toggle$' { $ok = Await ($s.TryTogglePlayPauseAsync()) ([bool]) }
    '^pause$' { $ok = Await ($s.TryPauseAsync()) ([bool]) }
    '^play$' { $ok = Await ($s.TryPlayAsync()) ([bool]) }
    '^next$' { $ok = Await ($s.TrySkipNextAsync()) ([bool]) }
    '^prev$' { $ok = Await ($s.TrySkipPreviousAsync()) ([bool]) }
    default { Write-Output '{"ok":false,"error":"bad-cmd"}'; exit }
  }
  Write-Output ('{"ok":' + [bool]$ok + '}')
  exit
}

while ($true) {
  $s = GetAmSession
  if (-not $s) {
    Write-Output '{"app":false}'
  } else {
    $status = $s.GetPlaybackInfo().PlaybackStatus.ToString()
    $props = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
    $tl = $s.GetTimelineProperties()
    $obj = [ordered]@{
      app     = $true
      playing = ($status -eq 'Playing')
      status  = $status
      title   = $props.Title
      artist  = $props.Artist
      album   = $props.AlbumTitle
      pos     = [math]::Round($tl.Position.TotalSeconds, 1)
      dur     = [math]::Round($tl.EndTime.TotalSeconds, 1)
    }
    Write-Output ($obj | ConvertTo-Json -Compress)
  }
  Start-Sleep -Milliseconds 900
}


