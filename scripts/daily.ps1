# Job diário do CareerAI Agent: descobre vagas pelas APIs públicas, aplica os guardrails
# e grava o resumo do dia em data\logs\. Nada é enviado: candidatura continua com você.
#
# Agendar uma vez (PowerShell, na pasta do projeto; roda todo dia às 07:41):
#   schtasks /Create /SC DAILY /ST 07:41 /TN "CareerAI diario" /TR "powershell -NoProfile -ExecutionPolicy Bypass -File `"$PWD\scripts\daily.ps1`""
# Rodar agora:     schtasks /Run /TN "CareerAI diario"
# Remover:         schtasks /Delete /TN "CareerAI diario" /F

$ErrorActionPreference = "Continue"
Set-Location (Join-Path $PSScriptRoot "..")
New-Item -ItemType Directory -Force -Path "data\logs" | Out-Null
$log = "data\logs\daily-$(Get-Date -Format yyyy-MM-dd).log"

"=== $(Get-Date -Format s) discover ===" | Out-File -Append -Encoding utf8 $log
pnpm career discover *>> $log
"=== $(Get-Date -Format s) digest ===" | Out-File -Append -Encoding utf8 $log
pnpm career digest --days 1 *>> $log
