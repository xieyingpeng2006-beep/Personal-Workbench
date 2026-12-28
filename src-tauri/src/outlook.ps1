$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
try {
    $r = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine())) | ConvertFrom-Json
    if ($r.provider -eq 'windows') {
        Add-Type -AssemblyName System.Runtime.WindowsRuntime
        $manager = [Windows.ApplicationModel.Appointments.AppointmentManager,Windows.ApplicationModel.Appointments,ContentType=WindowsRuntime]
        $entryType = [Windows.ApplicationModel.Appointments.Appointment,Windows.ApplicationModel.Appointments,ContentType=WindowsRuntime]
        $calendarType = [Windows.ApplicationModel.Appointments.AppointmentCalendar,Windows.ApplicationModel.Appointments,ContentType=WindowsRuntime]
        $storeType = [Windows.ApplicationModel.Appointments.AppointmentStore,Windows.ApplicationModel.Appointments,ContentType=WindowsRuntime]
        function Wait-CalendarResult($operation, [Type]$type) {
            $method = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
                $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
            } | Select-Object -First 1
            $task = $method.MakeGenericMethod($type).Invoke($null,@($operation))
            return $task.GetAwaiter().GetResult()
        }
        function Wait-CalendarWrite($operation) {
            $task = [System.WindowsRuntimeSystemExtensions]::AsTask($operation)
            $null = $task.GetAwaiter().GetResult()
        }
        $access = if ($r.op -in @('add','delete')) { 'AllCalendarsReadWrite' } else { 'AllCalendarsReadOnly' }
        $store = Wait-CalendarResult ($manager::RequestStoreAsync($access)) $storeType
        if (!$store) { throw 'No access' }
        if ($r.op -eq 'list') {
            $available = Wait-CalendarResult ($store.FindAppointmentCalendarsAsync()) ([Collections.Generic.IReadOnlyList[object]].GetGenericTypeDefinition().MakeGenericType($calendarType))
            $calendars = @(foreach ($cal in $available) {
                if (!$cal.IsHidden) { @{id=$cal.LocalId; name=$cal.DisplayName; readonly=($cal.OtherAppWriteAccess.ToString() -ne 'Limited')} }
            })
            $result = @{calendars=$calendars}
        } else {
            $cal = Wait-CalendarResult ($store.GetAppointmentCalendarAsync($r.calendar)) $calendarType
            if (!$cal -or $cal.IsHidden) { throw 'Unavailable' }                                                                                                                                        
            if ($r.op -eq 'open') {
                $item = Wait-CalendarResult ($cal.GetAppointmentAsync([string]$r.id)) $entryType
                if (!$item -or $item.Subject -cne $r.title -or $item.StartTime.LocalDateTime.ToString('s') -cne $r.start) { throw 'Changed' }
                if ($item.Recurrence) {
                    $occStart = [datetime]::ParseExact([string]$r.start,'s',[Globalization.CultureInfo]::InvariantCulture)
                    Wait-CalendarWrite ($store.ShowAppointmentDetailsAsync([string]$r.id, [DateTimeOffset]$occStart))
                } else {
                    Wait-CalendarWrite ($store.ShowAppointmentDetailsAsync([string]$r.id))
                }
                $result = @{ok=$true}
                [Console]::WriteLine(($result | ConvertTo-Json -Depth 5 -Compress))
                return
            }
            $day = [datetime]::ParseExact($r.date,'yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture)
            if ($r.op -eq 'read') {
                $from = [DateTimeOffset]$day
                $until = [DateTimeOffset]$day.AddDays(1)
                $entries = Wait-CalendarResult ($cal.FindAppointmentsAsync($from,($until-$from))) ([Collections.Generic.IReadOnlyList[object]].GetGenericTypeDefinition().MakeGenericType($entryType))
                $rows = @(foreach ($i in ($entries | Select-Object -First 101)) {
                    @{id=$i.LocalId; title=$i.Subject; start=$i.StartTime.LocalDateTime.ToString('s'); end=$i.StartTime.LocalDateTime.Add($i.Duration).ToString('s'); allDay=$i.AllDay; version=$i.Duration.Ticks.ToString(); removable=($cal.OtherAppWriteAccess.ToString() -eq 'Limited' -and !$i.HasInvitees -and !$i.Recurrence -and !$i.OriginalStartTime -and !$i.Organizer)}
                })
                $result = @{events=$rows}
            } else {
                if ($cal.OtherAppWriteAccess.ToString() -ne 'Limited') { throw 'Read only' }
                if ($r.op -eq 'add') {
                    $time = [datetime]::ParseExact($r.time,'HH:mm',[Globalization.CultureInfo]::InvariantCulture)
                    $item = [Activator]::CreateInstance($entryType)
                    $item.Subject = $r.title
                    $item.StartTime = [DateTimeOffset]$day.Add($time.TimeOfDay)
                    $item.Duration = [TimeSpan]::FromMinutes($r.duration)
                    if ($r.allDay) { $item.AllDay = $true }
                    Wait-CalendarWrite ($cal.SaveAppointmentAsync($item))
                } else {
                    $item = Wait-CalendarResult ($cal.GetAppointmentAsync($r.id)) $entryType
                    if (!$item -or $item.Organizer -or $item.Recurrence -or $item.HasInvitees -or $item.OriginalStartTime -or $item.Subject -cne $r.title -or $item.StartTime.LocalDateTime.ToString('s') -cne $r.start -or $item.Duration.Ticks.ToString() -cne $r.version) { throw 'Changed' }
                    Wait-CalendarWrite ($cal.DeleteAppointmentAsync($item.LocalId))
                }
                $result = @{ok=$true}
            }
        }
        [Console]::WriteLine(($result | ConvertTo-Json -Depth 5 -Compress))
        return
    }
    try {
        $application = New-Object -ComObject Outlook.Application
    } catch {
        [Console]::WriteLine('{"failed":true,"code":"not_installed"}')
        return
    }
    $namespace = $application.GetNamespace('MAPI')
    $folders = @()
    foreach ($store in $namespace.Stores) {
        try {
            $folder = $store.GetDefaultFolder(9)
            $folders += [pscustomobject]@{ id=$folder.EntryID; name=$store.DisplayName + ' / ' + $folder.Name; folder=$folder }
        } catch { continue }
    }
    if ($r.op -eq 'list') {
        $result = @{calendars=@($folders | Select-Object id,name)}
    } else {
        $cal = ($folders | Where-Object { $_.id -ceq $r.calendar } | Select-Object -First 1).folder
        if (!$cal) { throw 'Disconnected' }
        if ($r.op -eq 'open') {
            $openItem = $namespace.GetItemFromID([string]$r.id,$cal.StoreID)
            if ($openItem.Parent.EntryID -cne $cal.EntryID -or $openItem.Class -ne 26 -or $openItem.Subject -cne $r.title) { throw 'Changed' }
            if ($openItem.IsRecurring) {
                $occStart = [datetime]::ParseExact([string]$r.start,'s',[Globalization.CultureInfo]::InvariantCulture)
                $openItem = $openItem.GetRecurrencePattern().GetOccurrence($occStart)
                if ($openItem.Subject -cne $r.title -or $openItem.Start.ToString('s') -cne $r.start) { throw 'Changed' }
            } elseif ($openItem.Start.ToString('s') -cne $r.start) {
                throw 'Changed'
            }
            $openItem.Display()
            $result = @{ok=$true}
            [Console]::WriteLine(($result | ConvertTo-Json -Depth 5 -Compress))
            return
        }
        $day = [datetime]::ParseExact($r.date,'yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture)
        if ($r.op -eq 'add') {
            $time = [datetime]::ParseExact($r.time,'HH:mm',[Globalization.CultureInfo]::InvariantCulture)
            $item = $cal.Items.Add(1)
            $item.Subject = [string]$r.title
            $item.Start = $day.Add($time.TimeOfDay)
            $item.Duration = [int]$r.duration
            if ($r.allDay) { $item.AllDayEvent = $true }
            $item.ReminderSet = $false
            $item.Save()
            $result = @{ok=$true}
        } elseif ($r.op -eq 'delete') {
            $item = $namespace.GetItemFromID([string]$r.id,$cal.StoreID)
            if ($item.Parent.EntryID -cne $cal.EntryID -or $item.Class -ne 26 -or $item.IsRecurring -or $item.MeetingStatus -ne 0 -or $item.Subject -cne $r.title -or $item.Start.ToString('s') -cne $r.start -or $item.LastModificationTime.Ticks.ToString() -cne $r.version) { throw 'Changed' }
            $item.Delete()
            $result = @{ok=$true}
        } else {
            $items = $cal.Items
            $items.Sort('[Start]')
            $items.IncludeRecurrences = $true
            $start = $day.ToString('g')
            $end = $day.AddDays(1).ToString('g')
            $filtered = $items.Restrict("[Start] < '$end' AND [End] > '$start'")
            $rows = @()
            foreach ($i in $filtered) {
                if ($rows.Count -ge 101) { break }
                $rows += @{ id=$i.EntryID; title=$i.Subject; start=$i.Start.ToString('s'); end=$i.End.ToString('s'); allDay=$i.AllDayEvent; version=$i.LastModificationTime.Ticks.ToString(); removable=(!$i.IsRecurring -and $i.MeetingStatus -eq 0) }
            }
            $result = @{events=$rows}
        }
    }
    [Console]::WriteLine(($result | ConvertTo-Json -Depth 5 -Compress))
} catch {
    $msg = [string]$_.Exception.Message
    $code = switch ($msg) {
        'No access' { 'no_access' }
        'Read only' { 'read_only' }
        'Changed' { 'changed' }
        'Disconnected' { 'disconnected' }
        'Unavailable' { 'unavailable' }
        default { 'unavailable' }
    }
    [Console]::WriteLine((@{failed=$true;code=$code} | ConvertTo-Json -Compress))
}
