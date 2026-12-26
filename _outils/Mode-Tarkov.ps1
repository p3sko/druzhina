# Frees RAM before a Tarkov session on a 16 GB PC: stops WSL (Linux subsystem), nothing else.
# Run: right-click -> "Run with PowerShell", BEFORE starting the game.
# ZERO CONTACT: it neither lists the running programs nor starts the launcher (zero_contact.py checks it).
wsl --shutdown
$os = Get-CimInstance Win32_OperatingSystem
Write-Host ("WSL arrete. RAM libre : {0:N1} Go sur {1:N1} Go" -f ($os.FreePhysicalMemory / 1MB), ($os.TotalVisibleMemorySize / 1MB))
Read-Host "Entree pour fermer, puis lance le jeu toi-meme"
