@echo off
rem Starts the Agentville engine if it is not running, then opens Agentville Code.
cd /d "%~dp0..\.."
call vp env exec --node 26.15.1 -- node scripts\agentville\windows.ts start
if errorlevel 1 pause
