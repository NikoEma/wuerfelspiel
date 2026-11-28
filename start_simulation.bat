@echo off
cd /d "%~dp0simulation"
echo ========================================
echo  WUERFELSPIEL BALANCE-SIMULATION
echo  ca. 25.000 Partien mit dem echten Spielcode
echo  Bitte warten (unter 1 Minute)
echo ========================================
if not exist node_modules (
  echo Installiere Simulations-Abhaengigkeiten...
  call npm install
)
node rules_test.js
node run.js ..\public\index.html 250 > ..\simulation_ergebnis.txt 2>&1
echo Fertig! Ergebnis wird geoeffnet...
start "" "..\simulation_ergebnis.txt"
