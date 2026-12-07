# Packs the project (and, unless -NoData, your contacts/campaigns/demo kits) into
# wa-outreach.tar.gz in the project folder, ready to upload to the server with scp.
# The WhatsApp login is NOT included: you link WhatsApp again on the server.
#
#   powershell -ExecutionPolicy Bypass -File deploy\pack.ps1
#   powershell -ExecutionPolicy Bypass -File deploy\pack.ps1 -NoData
param([switch]$NoData)
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root 'wa-outreach.tar.gz'
$backup = Join-Path $root 'data-backup'
if (Test-Path $backup) { Remove-Item $backup -Recurse -Force }

try {
  if (-not $NoData) {
    $data = Join-Path $env:USERPROFILE '.wa-sales-data'
    if (Test-Path (Join-Path $data 'db.sqlite')) {
      New-Item -ItemType Directory $backup | Out-Null
      node (Join-Path $PSScriptRoot 'backup-db.mjs') (Join-Path $data 'db.sqlite') (Join-Path $backup 'db.sqlite')
      if ($LASTEXITCODE -ne 0) { throw 'Could not copy the database' }
      if (Test-Path (Join-Path $data 'uploads')) { Copy-Item (Join-Path $data 'uploads') (Join-Path $backup 'uploads') -Recurse }
      Write-Host 'Included your data (contacts, campaigns, demo kits, screenshots).'
    } else {
      Write-Host 'No local data found, packing the code only.'
    }
  }

  if (Test-Path $out) { Remove-Item $out -Force }
  tar -czf $out --exclude=node_modules --exclude=web/dist --exclude=.git --exclude=wa-outreach.tar.gz --exclude=deploy/.env -C $root .
  if ($LASTEXITCODE -ne 0) { throw 'tar failed' }
  $mb = [math]::Round((Get-Item $out).Length / 1MB, 1)
  Write-Host ""
  Write-Host "Ready: $out ($mb MB)"
  Write-Host 'Upload it:  scp -i <your-key> wa-outreach.tar.gz ubuntu@<server-ip>:~'
} finally {
  # The copy contains your private data; don't leave it lying in the project folder.
  if (Test-Path $backup) { Remove-Item $backup -Recurse -Force }
}
