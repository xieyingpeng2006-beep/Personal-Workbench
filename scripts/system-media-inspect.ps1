# Read-only SMTC inspection. Run with Windows PowerShell (powershell.exe).
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime] | Out-Null
$smtcTaskMethod = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
function Await-SmtcOperation($Operation, $ResultType) {
    $operationTask = $smtcTaskMethod.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    $operationTask.Wait()
    return $operationTask.Result
}
$smtcManager = Await-SmtcOperation ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$smtcResults = @()
foreach ($smtcSession in $smtcManager.GetSessions()) {
    if ($smtcSession.SourceAppUserModelId -notmatch 'workbench|personal') { continue }
    $smtcProperties = Await-SmtcOperation ($smtcSession.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType=WindowsRuntime])
    $smtcImageSize = 0
    if ($smtcProperties.Thumbnail) {
        $smtcStream = Await-SmtcOperation ($smtcProperties.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType=WindowsRuntime])
        $smtcDotnetStream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead([Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]$smtcStream)
        $smtcImageSize = $smtcDotnetStream.Length
        $smtcDotnetStream.Dispose()
    }
    $smtcResults += [PSCustomObject]@{ AppId=$smtcSession.SourceAppUserModelId; Title=$smtcProperties.Title; Artist=$smtcProperties.Artist; Status=$smtcSession.GetPlaybackInfo().PlaybackStatus.ToString(); ThumbnailBytes=$smtcImageSize }
}
ConvertTo-Json -InputObject $smtcResults -Compress
