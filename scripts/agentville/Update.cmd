@echo off
rem Closes Agentville Code, updates and rebuilds it from this checkout, and opens it again.
cd /d "%~dp0..\.."
call vp env exec --node 26.15.1 -- node scripts\agentville\windows.ts update
if errorlevel 1 pause
