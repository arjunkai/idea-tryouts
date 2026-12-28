@echo off
rem Idea Tryouts: double-click to start it and open its window.
rem Closing the window closes the app, two minutes later and after any round in progress.
rem The server writes to app.log in the data folder. Settings, General puts this in the Start menu.
rem Options go through to scripts\start.mjs, for example: "Idea Tryouts.cmd" --mock
cd /d "%~dp0"
rem --hidden: the shortcut and the taskbar pin run this with no window, so nothing may wait for a key here.
set "HIDDEN="
if /i "%~1"=="--hidden" set "HIDDEN=1"
rem No path in brackets below: "Downloads\idea-tryouts (1)" would end the block (2026-12-27).
if not exist scripts\start.mjs goto zipped
rem A download brings its own Node; a copy of the source uses the one that is installed.
if exist node\node.exe goto own
rem Looked for by cmd itself: the "where" command cost a fifth of a second of every start.
for %%I in (node.exe) do if not "%%~$PATH:I"=="" goto run
if defined HIDDEN (powershell -NoProfile -Command "Add-Type -AssemblyName PresentationFramework; [void][System.Windows.MessageBox]::Show('Idea Tryouts needs Node.js 24 or later, from https://nodejs.org', 'Idea Tryouts')") else (echo Idea Tryouts needs Node.js 24 or later, from https://nodejs.org & pause)
exit /b 1
:zipped
rem Pressed inside the zip, Windows takes out this one file alone.
echo.
echo   Unzip it first: right-click the file you downloaded and press Extract All.
echo   Then open Idea Tryouts in the folder that makes.
echo.
if not defined HIDDEN pause
exit /b 1
:own
node\node.exe scripts\start.mjs --app %*
goto ended
:run
node scripts\start.mjs --app %*
:ended
if errorlevel 1 if not defined HIDDEN pause
