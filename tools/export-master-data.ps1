<#
  AG^House - Export master data from Excel to assets/master-raw.js

  Doc cac file Excel van hanh (DOANH THU *.xlsx, Bill_*.xlsx) trong thu muc nguon,
  chi lay cac sheet can thiet, ghi gia tri tho (Value2) ra assets/master-raw.js.
  Viec chuan hoa + kiem tra du lieu nam o assets/master-import.js (chay trong trinh duyet).

  Yeu cau: Windows + Microsoft Excel (dung COM). Mo file o che do chi doc.

  Cach chay (tu thu muc goc repo):
    powershell -ExecutionPolicy Bypass -File tools\export-master-data.ps1
    powershell -ExecutionPolicy Bypass -File tools\export-master-data.ps1 -Source "D:\MyVibecoding\tailieuthamkhao"

  Ca nam (nhieu thang, thu muc con theo toa/thang): chi doc file *_verify.xlsx va Bill_*.xlsx, giu moi thang tu -Since.
  Ket qua ghi NGOAI repo (repo cong khai), dung cho tools\migrate-excel-to-postgres.ps1 -Raw:
    powershell -ExecutionPolicy Bypass -File tools\export-master-data.ps1 -History -Source "D:\...\excel mau"

  File script chi dung ky tu ASCII (PowerShell 5.1 doc file khong BOM theo ANSI).
#>
param(
  [string]$Source = 'D:\MyVibecoding\tailieuthamkhao',
  [string]$Output,
  [switch]$History,
  [string]$Since = '2026-01'
)
if (-not $Output) {
  $repo = Split-Path -Parent $PSScriptRoot
  $Output = if ($History) { Join-Path (Split-Path -Parent $repo) 'aghouse_backup\master-raw-history.js' } else { Join-Path $repo 'assets\master-raw.js' }
}

$ErrorActionPreference = 'Stop'
$inv = [Globalization.CultureInfo]::InvariantCulture

function ConvertTo-JsString([string]$s) {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('"')
  foreach ($ch in $s.ToCharArray()) {
    $c = [int]$ch
    if ($ch -eq '"') { [void]$sb.Append('\"') }
    elseif ($ch -eq '\') { [void]$sb.Append('\\') }
    elseif ($c -lt 32 -or $c -gt 126) { [void]$sb.Append('\u' + $c.ToString('x4')) }
    else { [void]$sb.Append($ch) }
  }
  [void]$sb.Append('"')
  return $sb.ToString()
}

function ConvertTo-JsValue($v) {
  if ($null -eq $v) { return 'null' }
  if ($v -is [double] -or $v -is [int] -or $v -is [decimal]) {
    $d = [double]$v
    if ([double]::IsNaN($d) -or [double]::IsInfinity($d)) { return 'null' }
    return $d.ToString('R', $inv)
  }
  if ($v -is [bool]) { if ($v) { return 'true' } else { return 'false' } }
  $s = [string]$v
  if ($s.Trim() -eq '') { return 'null' }
  return (ConvertTo-JsString $s)
}

# Doc vung du lieu cua sheet -> mang dong (moi dong: so dong Excel + mang o)
function Read-Sheet($ws, [int]$maxRows, [int]$maxCols, [scriptblock]$rowFilter) {
  $ur = $ws.UsedRange
  $r0 = $ur.Row; $c0 = $ur.Column
  $nr = [Math]::Min($ur.Rows.Count, $maxRows - $r0 + 1)
  $nc = [Math]::Min($ur.Columns.Count + $c0 - 1, $maxCols)
  if ($nr -le 0) { return @() }
  # Doc tu cot A de chi so cot on dinh (A=0)
  $rng = $ws.Range($ws.Cells($r0, 1), $ws.Cells($r0 + $nr - 1, $nc))
  $vals = $rng.Value2
  $rows = New-Object System.Collections.ArrayList
  if (-not ($vals -is [array])) { return @() }
  for ($r = 1; $r -le $vals.GetLength(0); $r++) {
    $cells = New-Object object[] $nc
    $any = $false
    for ($c = 1; $c -le $nc; $c++) {
      $v = $vals[$r, $c]
      $cells[$c - 1] = $v
      if ($null -ne $v -and ([string]$v).Trim() -ne '') { $any = $true }
    }
    if (-not $any) { continue }
    $excelRow = $r + $r0 - 1
    if ($rowFilter -and -not (& $rowFilter $excelRow $cells)) { continue }
    [void]$rows.Add(@{ r = $excelRow; c = $cells })
  }
  return $rows
}

function Format-Rows($rows) {
  $parts = foreach ($row in $rows) {
    $cells = $row.c
    # cat cac o trong o cuoi dong
    $last = $cells.Length - 1
    while ($last -ge 0 -and ($null -eq $cells[$last] -or ([string]$cells[$last]).Trim() -eq '')) { $last-- }
    $vals = @()
    for ($i = 0; $i -le $last; $i++) { $vals += (ConvertTo-JsValue $cells[$i]) }
    '{"r":' + $row.r + ',"c":[' + ($vals -join ',') + ']}'
  }
  return '[' + ($parts -join ",`n") + ']'
}

if (-not (Test-Path $Source)) { throw "Khong tim thay thu muc nguon: $Source" }

$Source = (Get-Item -LiteralPath $Source).FullName
$files = Get-ChildItem -LiteralPath $Source -Filter *.xlsx -Recurse:$History | Where-Object {
  $_.Name -notlike '~$*' -and $_.Name -notlike 'AGHouse_*' -and
  (-not $History -or (($_.Name -like '*_verify.xlsx' -or $_.Name -like 'Bill_*') -and $_.Directory.Name -ne 'ChuanhoaCSDL'))
} | Sort-Object FullName
if (-not $files) { throw "Khong co file .xlsx nao trong $Source" }

$xl = New-Object -ComObject Excel.Application
$xl.Visible = $false; $xl.DisplayAlerts = $false; $xl.AskToUpdateLinks = $false
$fileJson = @()
try {
  foreach ($f in $files) {
    Write-Host "Doc: $($f.Name)"
    $wb = $xl.Workbooks.Open($f.FullName, 0, $true)
    $sheetJson = @()
    foreach ($ws in $wb.Worksheets) {
      $name = $ws.Name.Trim()
      $kind = $null; $rows = $null
      if ($name -eq 'DOANH THU') {
        $kind = 'monthly_revenue'; $rows = Read-Sheet $ws 80 40 $null
      } elseif ($name -eq 'THONG TIN CAN HO') {
        $kind = 'building_info'; $rows = Read-Sheet $ws 40 12 $null
      } elseif ($name -eq 'PHIEU THU TIEN') {
        # Chi can phieu dau tien lam mau (tieu de, ten khoan, han thanh toan, tai khoan, chan phieu)
        $kind = 'receipt_template'; $rows = Read-Sheet $ws 27 10 $null
      } elseif ($name -like 'Chi Ti*' -or $name -like 'Doanh thu*') {
        $kind = $(if ($name -like 'Chi Ti*') { 'contract_tracking' } else { 'revenue_history' })
        # Tim thang bill moi nhat (cot B, dang yyyy-MM) roi chi giu dong tieu de + thang do
        $all = Read-Sheet $ws 5000 60 $null
        $months = @($all | ForEach-Object { [string]$_.c[1] } | Where-Object { $_ -match '^\d{4}-\d{2}$' } | Sort-Object -Unique)
        $latest = if ($months.Count) { $months[-1] } else { '' }
        $rows = @($all | Where-Object { $_.r -le 5 -or ([string]$_.c[1]) -eq $latest -or ($History -and ([string]$_.c[1]) -match '^\d{4}-\d{2}$' -and ([string]$_.c[1]) -ge $Since) })
      } elseif ($name -match '^Ho.+ in') {
        $kind = 'invoice_template'; $rows = Read-Sheet $ws 30 12 $null
      }
      if ($kind) {
        $sheetJson += '{"name":' + (ConvertTo-JsString $name) + ',"kind":"' + $kind + '","rows":' + (Format-Rows $rows) + '}'
        Write-Host ("   + {0} [{1}] {2} dong" -f $name, $kind, @($rows).Count)
      }
    }
    $wb.Close($false)
    $rel = $f.FullName.Substring($Source.TrimEnd('\').Length + 1).Replace('\', '/')
    $fileJson += '{"file":' + (ConvertTo-JsString $f.Name) + ',"path":' + (ConvertTo-JsString $rel) + ',"modified":"' + $f.LastWriteTime.ToString('s') + '","sheets":[' + ($sheetJson -join ",`n") + ']}'
  }
} finally {
  $xl.Quit()
  [void][Runtime.InteropServices.Marshal]::ReleaseComObject($xl)
}

$stamp = (Get-Date).ToString('s')
$js = @"
/* AUTO-GENERATED by tools/export-master-data.ps1 - DO NOT EDIT.
   Nguon: $($Source -replace '\\','/')
   Chua du lieu that (ten, SDT khach thue). Can nhac truoc khi public len GitHub Pages. */
window.AG_MASTER_RAW = {"exported_at":"$stamp","source":$(ConvertTo-JsString $Source),"files":[
$($fileJson -join ",`n")
]};
"@
[IO.File]::WriteAllText($Output, $js, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "Da ghi: $Output ($([Math]::Round((Get-Item $Output).Length / 1KB)) KB)"
