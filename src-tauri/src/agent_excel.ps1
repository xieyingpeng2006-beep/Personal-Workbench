$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

function Release-Com($value) {
    if ($null -ne $value -and [Runtime.InteropServices.Marshal]::IsComObject($value)) {
        [void][Runtime.InteropServices.Marshal]::ReleaseComObject($value)
    }
}

function Read-VbaAnchors($zip) {
    $anchors = @{}
    $settings = [Xml.XmlReaderSettings]::new()
    $settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit
    $settings.XmlResolver = $null
    $settings.MaxCharactersInDocument = 5MB
    foreach ($entry in $zip.Entries) {
        $name = $entry.FullName
        if ($name -notmatch '^(?:\[Content_Types\]\.xml|xl/(?:_rels/workbook\.xml\.rels|workbook\.xml|(?:worksheets|chartsheets)/[^/]+\.xml))$') { continue }
        $stream = $entry.Open()
        try {
            $reader = [Xml.XmlReader]::Create($stream, $settings)
            try {
                $facts = @()
                $sheetPart = $name -match '^xl/(?:worksheets|chartsheets)/'
                while ($reader.Read()) {
                    if ($reader.NodeType -ne [Xml.XmlNodeType]::Element) { continue }
                    if ($sheetPart -and $reader.Depth -eq 1) {
                        if ($reader.LocalName -eq 'sheetPr') { $facts += 'codeName:' + $reader.GetAttribute('codeName') }
                        break # sheetPr, if present, is the first child.
                    }
                    switch ($reader.LocalName) {
                        'workbookPr' { $facts += 'codeName:' + $reader.GetAttribute('codeName') }
                        'sheet' {
                            $facts += @($reader.GetAttribute('name'), $reader.GetAttribute('sheetId'),
                                $reader.GetAttribute('id', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships')) -join '|'
                        }
                        'Relationship' {
                            if ($reader.GetAttribute('Type') -match '/(?:worksheet|chartsheet|vbaProject)$') {
                                $facts += @($reader.GetAttribute('Id'), $reader.GetAttribute('Type'),
                                    $reader.GetAttribute('Target'), $reader.GetAttribute('TargetMode')) -join '|'
                            }
                        }
                        { $_ -eq 'Default' -or $_ -eq 'Override' } {
                            if ($reader.GetAttribute('ContentType') -match 'vba') {
                                $facts += @($reader.GetAttribute('Extension'), $reader.GetAttribute('PartName'), $reader.GetAttribute('ContentType')) -join '|'
                            }
                        }
                    }
                }
                $anchors[$name] = ($facts | Sort-Object) -join [char]10
            } finally { $reader.Dispose() }
        } finally { $stream.Dispose() }
    }
    return $anchors
}

function Check-WorkbookPackage([string] $path, [bool] $keepVba = $false) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($path)
    $hash = [Security.Cryptography.SHA256]::Create()
    $vba = @{}
    $totalVba = 0
    try {
        $manifest = $zip.GetEntry('[Content_Types].xml')
        if ($null -eq $manifest -or $manifest.Length -gt 1MB) { throw 'Unsupported workbook package.' }
        $reader = [IO.StreamReader]::new($manifest.Open())
        try { $types = $reader.ReadToEnd() } finally { $reader.Dispose() }
        if ($types -match 'macroSheet|intlMacroSheet') { throw 'Excel 4.0 macro sheets are not supported.' }
        foreach ($entry in $zip.Entries) {
            if ($entry.FullName -match '^xl/(connections\.xml$|queryTables/|macrosheets/)') {
                throw 'Workbooks using external data connections or Excel 4.0 macros are not supported.'
            }
            if ($entry.FullName -match '^_xmlsignatures/') { throw 'Digitally signed workbook packages are not supported.' }
            if ($entry.FullName -match '^xl/externalLinks/[^/]+\.xml$') {
                if ($entry.Length -gt 1MB) { throw 'External links are too large to verify.' }
                $reader = [IO.StreamReader]::new($entry.Open())
                try {
                    if ($reader.ReadToEnd() -match '<(?:\w+:)?(?:ddeLink|oleLink)\b') { throw 'DDE and OLE links are not supported.' }
                } finally { $reader.Dispose() }
            }
            if ($entry.FullName -match '^xl/(vbaProject[^/]*\.bin$|vbaData\.xml$|_rels/vbaProject\.bin\.rels$)') {
                $totalVba += $entry.Length
                if ($entry.Length -gt 32MB -or $totalVba -gt 48MB -or $vba.ContainsKey($entry.FullName)) {
                    throw 'VBA project parts cannot be safely verified.'
                }
                $part = $entry.Open()
                try {
                    $bytes = $null
                    if ($keepVba) {
                        $buffer = [IO.MemoryStream]::new()
                        try {
                            $part.CopyTo($buffer)
                            $bytes = $buffer.ToArray()
                            $digest = $hash.ComputeHash($bytes)
                        } finally { $buffer.Dispose() }
                    } else { $digest = $hash.ComputeHash($part) }
                    $vba[$entry.FullName] = @{ digest = [Convert]::ToBase64String($digest); bytes = $bytes }
                }
                finally { $part.Dispose() }
            }
        }
        $anchors = if ($vba.Count -gt 0) { Read-VbaAnchors $zip } else { @{} }
        return @{ parts = $vba; anchors = $anchors }
    } finally { $hash.Dispose(); $zip.Dispose() }
}

function Preserve-Vba([string] $path, $before) {
    $after = Check-WorkbookPackage $path
    if ($before.parts.Count -ne $after.parts.Count) { throw 'Excel removed or added VBA project parts.' }
    $changed = @()
    foreach ($key in $before.parts.Keys) {
        if (-not $after.parts.ContainsKey($key)) { throw 'Excel changed the VBA package layout.' }
        if ($before.parts[$key].digest -cne $after.parts[$key].digest) { $changed += $key }
    }
    if ($before.anchors.Count -ne $after.anchors.Count) { throw 'Excel changed the workbook VBA bindings.' }
    foreach ($key in $before.anchors.Keys) {
        if (-not $after.anchors.ContainsKey($key) -or $before.anchors[$key] -cne $after.anchors[$key]) {
            throw 'Excel changed the workbook VBA bindings.'
        }
    }
    if ($changed.Count -eq 0) { return }
    # Excel can update VBA caches even when only a cell value changes.
    # Preserve original project and signature bytes once bindings are proven unchanged.
    $zip = [IO.Compression.ZipFile]::Open($path, [IO.Compression.ZipArchiveMode]::Update)
    try {
        foreach ($key in $changed) {
            $entry = $zip.GetEntry($key)
            if ($null -eq $entry) { throw 'VBA package entry could not be verified.' }
            $entry.Delete()
            $part = $zip.CreateEntry($key).Open()
            try {
                $bytes = $before.parts[$key].bytes
                $part.Write($bytes, 0, $bytes.Length)
            } finally { $part.Dispose() }
        }
    } finally { $zip.Dispose() }
    $verified = Check-WorkbookPackage $path
    foreach ($key in $before.parts.Keys) {
        if ($before.parts[$key].digest -cne $verified.parts[$key].digest) {
            throw 'Original VBA bytes could not be preserved.'
        }
    }
}

function Describe-Cell($range) {
    if ($range.HasFormula) { return [ordered]@{ kind = 'formula'; value = ([string]$range.Formula) } }
    $value = $range.Value2
    if ($null -eq $value) { return [ordered]@{ kind = 'empty'; value = $null } }
    if ($value -is [string]) { return [ordered]@{ kind = 'text'; value = $value } }
    if ($value -is [bool]) { return [ordered]@{ kind = 'boolean'; value = $value } }
    if ($value -is [double]) { return [ordered]@{ kind = 'number'; value = $value } }
    return [ordered]@{ kind = 'other'; value = ([string]$range.Text) }
}

$excel = $books = $book = $sheets = $null
$reply = $null
$vbaBefore = $null
$ownsExcel = $false
try {
    $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
    $vbaBefore = Check-WorkbookPackage $request.path ([bool]$request.save)
    try { $excel = New-Object -ComObject Excel.Application } catch { throw 'Microsoft Excel desktop could not be started.' }
    $books = $excel.Workbooks
    if ($books.Count -ne 0) { throw 'Excel could not start a clean editing instance.' }
    $ownsExcel = $true
    $excel.Visible = $false
    $excel.DisplayAlerts = $false
    $excel.EnableEvents = $false
    $excel.AutomationSecurity = 3
    $missing = [Type]::Missing
    # Disable link updates. Only ordinary unencrypted OOXML was accepted by the package check.
    $book = $books.Open([string]$request.path, 0, (-not $request.save), $missing, '', '', $true)
    if ($book.FileFormat -ne $request.format) { throw 'Workbook contents do not match the .xlsx or .xlsm extension.' }
    if ($request.save -and $book.ReadOnly) { throw 'Excel opened the working copy read-only.' }
    $sheets = $book.Worksheets
    $sheetNames = @()
    if ($request.edits.Count -eq 0) {
        if ($sheets.Count -gt 200) { throw 'This workbook has more than 200 worksheets. Specify the worksheet name directly.' }
        for ($index = 1; $index -le $sheets.Count; $index++) {
            $sheet = $sheets.Item($index)
            try { $sheetNames += [string]$sheet.Name } finally { Release-Com $sheet }
        }
    }
    $changes = @()
    foreach ($edit in $request.edits) {
        $sheet = $range = $null
        try {
            $sheet = $sheets.Item([string]$edit.sheet)
            if ($sheet.Name -ine $edit.sheet) { throw 'Worksheet name does not match.' }
            $range = $sheet.Range([string]$edit.cell)
            if ($range.MergeCells -or $range.HasArray -or $range.HasSpill -eq $true) {
                throw ('Cannot change a merged, array or spilled cell: ' + $sheet.Name + '!' + $edit.cell)
            }
            if ($sheet.ProtectContents -and $range.Locked) {
                throw ('Protected cell: ' + $sheet.Name + '!' + $edit.cell)
            }
            $before = Describe-Cell $range
            $after = $edit.content
            if ($request.save) {
                switch ($after.kind) {
                    'empty'   { [void]$range.ClearContents() }
                    'text'    { $range.Value2 = "'" + [string]$after.value }
                    'number'  { $range.Value2 = [double]$after.value }
                    'boolean' { $range.Value2 = [bool]$after.value }
                    default   { throw 'Unsupported cell edit.' }
                }
                $actual = Describe-Cell $range
                if ($actual.kind -cne $after.kind -or $actual.value -cne $after.value) {
                    throw ('Excel did not confirm the requested contents at ' + $sheet.Name + '!' + $edit.cell)
                }
            }
            if ($before.value -is [string] -and $before.value.Length -gt 2000) {
                $before.value = $before.value.Substring(0, 2000) + [char]0x2026
            }
            $changes += [ordered]@{ sheet = $sheet.Name; cell = $edit.cell; before = $before; after = $after }
        } catch { throw ('[' + $edit.sheet + '!' + $edit.cell + '] ' + $_.Exception.Message) }
        finally {
            Release-Com $range
            Release-Com $sheet
        }
    }
    if ($request.save) {
        $book.Save()
        if (-not $book.Saved) { throw 'Excel did not confirm the save.' }
    }
    $reply = @{ ok = $true; changes = @($changes); sheets = @($sheetNames) }
} catch {
    $reply = @{ ok = $false; error = $_.Exception.Message }
} finally {
    Release-Com $sheets
    if ($null -ne $book) {
        try { $book.Close($false) } catch { }
        Release-Com $book
    }
    Release-Com $books
    if ($null -ne $excel) {
        if ($ownsExcel) { try { $excel.Quit() } catch { } }
        Release-Com $excel
    }
}
if ($reply.ok -and $request.save) {
    try { Preserve-Vba $request.path $vbaBefore }
    catch { $reply = @{ ok = $false; error = $_.Exception.Message } }
}
[Console]::Out.WriteLine((ConvertTo-Json -InputObject $reply -Depth 12 -Compress))
