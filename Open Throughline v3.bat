@echo off
title Throughline v3 launcher
cd /d "%~dp0"

echo Starting the Throughline v3 dev server...
echo.
echo A server window will open next to this one. Keep IT open while you use
echo the app; closing that window stops the server. Your phone's Wi-Fi
echo address is printed in that window too, right under the localhost one
echo (open that address on your phone, same Wi-Fi, to test on mobile).
echo.

start "Throughline v3 server (closing this window stops it)" cmd /k node server.js

REM Give the server a moment to actually start listening before pointing a
REM browser at it, so the very first load is not a "can't connect" race.
timeout /t 2 /nobreak >nul

start "" "http://localhost:5175/index.html"

echo.
echo Done. This launcher window can be closed now; the server window
echo (the other one that just opened) is what keeps Throughline running.
