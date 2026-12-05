<#
  AG^House - Chong cache trinh duyet (cache busting)

  GitHub Pages cho trinh duyet giu file JS/CSS ~10 phut. Neu trang HTML moi nhung JS cu,
  tinh nang moi se loi am tham. Script nay gan "?v=<thoi diem>" vao moi duong dan
  assets/*.js va assets/*.css trong cac file HTML -> moi lan cap nhat, trinh duyet buoc tai ban moi.

  CHAY TRUOC MOI LAN COMMIT/PUSH co thay doi JS/CSS:
    powershell -ExecutionPolicy Bypass -File tools\bump-asset-version.ps1

  File script chi dung ky tu ASCII (PowerShell 5.1 doc file khong BOM theo ANSI).
#>
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$stamp = (Get-Date).ToString('yyyyMMddHHmm')
$utf8 = New-Object System.Text.UTF8Encoding($false)
$re = '(assets/[\w./-]+\.(?:js|css))(\?v=[\w.]+)?(?=["''])'
$files = @(Get-ChildItem $root -Filter *.html) + @(Get-ChildItem (Join-Path $root 'pages') -Filter *.html)
$changed = 0
foreach ($f in $files) {
  $text = [IO.File]::ReadAllText($f.FullName, $utf8)
  $new = [regex]::Replace($text, $re, ('$1?v=' + $stamp))
  if ($new -ne $text) { [IO.File]::WriteAllText($f.FullName, $new, $utf8); $changed++ }
}
Write-Host "Asset version v=$stamp - cap nhat $changed / $($files.Count) file HTML"
