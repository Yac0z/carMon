<#
  run-dev.ps1 - carMon end-to-end dev stack (Expo Go, plaintext MQTT)

  Starts, in order:
    1. dev broker      ws://<ip>:9001/mqtt   (TCP 1883, simulator OFF)
    2. PC gateway      USB CDC -> MQTT       (auto-detects the F746 0483:5740)
    3. Expo Metro      exp://<ip>:8081       (--go, QR in this window)

  Usage (from the carMon folder):
    powershell -ExecutionPolicy Bypass -File scripts\run-dev.ps1
    powershell -ExecutionPolicy Bypass -File scripts\run-dev.ps1 -Ip 192.168.1.50
    powershell -ExecutionPolicy Bypass -File scripts\run-dev.ps1 -Port COM11

  Stop: close the broker/gateway windows and press Ctrl+C in the Metro window.
#>
param(
  [string]$Ip = '',
  [string]$Port = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not $Ip) {
  # Prefer the Wi-Fi/hotspot adapter; ignore virtual switches and link-local.
  $candidates = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object {
      $_.IPAddress -notlike '127.*' -and
      $_.IPAddress -notlike '169.254.*' -and
      $_.InterfaceAlias -notmatch 'VMware|vEthernet|Loopback|Bluetooth|VirtualBox|Ethernet 2'
    }
  $Ip = ($candidates | Where-Object { $_.InterfaceAlias -eq 'Wi-Fi' } | Select-Object -First 1).IPAddress
  if (-not $Ip) { $Ip = ($candidates | Select-Object -First 1).IPAddress }
}
if (-not $Ip) { throw 'Could not detect a LAN IPv4 address. Pass -Ip <your-pc-ip>.' }

Write-Host ''
Write-Host '=== carMon dev stack ===' -ForegroundColor Cyan
Write-Host "PC IP        : $Ip"
Write-Host "Broker (app) : ws://${Ip}:9001/mqtt"
Write-Host "Metro (phone): exp://${Ip}:8081"
Write-Host "Car ID       : car-001"
Write-Host ''

# Free the ports from a previous run (only carMon processes, nothing else).
Get-CimInstance Win32_Process | Where-Object {
  $_.CommandLine -and ($_.CommandLine -match 'scripts[\\/]dev-broker\.mjs|gateway[\\/]carmon_gateway\.py|expo[\\/]bin[\\/]cli')
} | ForEach-Object {
  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}
Start-Sleep -Seconds 2

$broker = "Set-Location '$root'; node scripts/dev-broker.mjs --no-sim --plaintext"
Start-Process powershell -ArgumentList '-NoExit', '-Command', $broker
Start-Sleep -Seconds 3

$gatewayArgs = "--no-tls --mqtt-port 1883"
if ($Port) { $gatewayArgs = "--port $Port $gatewayArgs" }
$gateway = "Set-Location '$root'; python gateway/carmon_gateway.py $gatewayArgs"
Start-Process powershell -ArgumentList '-NoExit', '-Command', $gateway

# Wait until the broker accepts WebSocket connections before Metro starts.
$deadline = (Get-Date).AddSeconds(20)
do {
  Start-Sleep -Milliseconds 500
  $up = Test-NetConnection 127.0.0.1 -Port 9001 -InformationLevel Quiet -WarningAction SilentlyContinue
} while (-not $up -and (Get-Date) -lt $deadline)
if (-not $up) { throw 'Broker did not open port 9001. Check the broker window for errors.' }

Write-Host 'Broker + gateway are up. Starting Metro...' -ForegroundColor Green
Write-Host ''
Write-Host 'On the phone (same Wi-Fi/hotspot):' -ForegroundColor Yellow
Write-Host "  1. Expo Go -> exp://${Ip}:8081"
Write-Host "  2. Settings -> Broker URL: ws://${Ip}:9001/mqtt  (Car ID: car-001)"
Write-Host ''

# Runs in THIS window so the QR code stays visible and Metro keeps running.
$env:EXPO_PUBLIC_MQTT_URL = "ws://${Ip}:9001/mqtt"
$env:EXPO_PUBLIC_MQTT_CAR_ID = 'car-001'
npx expo start --go --port 8081
