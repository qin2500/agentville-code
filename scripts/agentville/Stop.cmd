@echo off
rem Closes Agentville Code, then stops the engine Start.cmd started.
cd /d "%~dp0..\.."
call vp env exec --node 26.15.1 -- node scripts\agentville\windows.ts stop
if errorlevel 1 pause
