# 使用 MinGW-w64 构建不分配控制台的经典菜单启动器（Win10 经典右键菜单）。
# 只有修改 launcher/launcher.cpp 后才需要重跑；平时直接使用 native/dsh-launch.exe。
param([string]$Compiler = 'g++.exe')
$ErrorActionPreference = 'Stop'
$project = Split-Path $PSScriptRoot -Parent
& $Compiler '-std=c++17' '-Os' '-s' '-static' '-municode' '-mwindows' '-Wall' '-Wextra' (Join-Path $project 'launcher/launcher.cpp') '-o' (Join-Path $project 'native/dsh-launch.exe') '-lshell32'
if ($LASTEXITCODE -ne 0) { throw "Launcher build failed: $LASTEXITCODE" }
