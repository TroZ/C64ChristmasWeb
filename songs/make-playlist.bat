@echo off
rem Builds playlist.json / playlist.js from the music in this folder (Windows).
rem Double-click this file after adding or removing songs.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0make-playlist.ps1"
pause
