# Local debug builds only. No device, install, network backend or release tasks.
[CmdletBinding()]
param([switch]$ShellOnly)

$ErrorActionPreference = 'Stop'
$npm = if ($env:OS -eq 'Windows_NT') { 'npm.cmd' } else { 'npm' }
function Invoke-DmsStep {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Debug step failed ($Program). Stop and discard any unverified APK." }
}

Push-Location (Join-Path $PSScriptRoot '..')
$previousMode = $env:DMS_ANDROID_TARGET
$previousOrigin = $env:CAPACITOR_SERVER_URL
try {
    $branch = git branch --show-current
    if ($LASTEXITCODE -ne 0 -or $branch -cne 'feat/offline-first-egress-optimization') {
        throw 'Use the existing offline feature branch.'
    }
    $nodeVersion = node --version
    if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v24\.') { throw 'Node.js 24 is required.' }
    if (($null -ne $previousMode -and $previousMode -cne 'offline') -or
        ($null -ne $previousOrigin -and $previousOrigin -cne 'https://offline.invalid')) {
        throw 'Conflicting Android target. Start from a clean shell.'
    }
    foreach ($file in @('.env', '.env.local', '.env.production', '.env.production.local')) {
        if (Test-Path -LiteralPath $file) { throw 'Use a clean test checkout without environment files.' }
    }
    $env:DMS_ANDROID_TARGET = 'offline'
    $env:CAPACITOR_SERVER_URL = 'https://offline.invalid'
    Invoke-DmsStep 'node' @('--input-type=module', '-e', "import {androidTarget} from './scripts/android-target.mjs'; androidTarget()")
    if (-not (Test-Path 'node_modules')) {
        Invoke-DmsStep $npm @('ci', '--no-audit', '--no-fund')
    }
    Invoke-DmsStep $npm @('run', 'build:offline-shell')
    if (Test-Path 'android') {
        Invoke-DmsStep $npm @('run', 'android:sync')
    } else {
        Invoke-DmsStep $npm @('run', 'android:add')
    }
    Invoke-DmsStep 'node' @('--test', 'scripts/test-android-shell.mjs')
    if (-not $ShellOnly) {
        Invoke-DmsStep $npm @('run', 'android:debug')
    }
} finally {
    $env:DMS_ANDROID_TARGET = $previousMode
    $env:CAPACITOR_SERVER_URL = $previousOrigin
    Pop-Location
}
