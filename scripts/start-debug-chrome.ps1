# Launches Chrome with remote debugging enabled, pointed at a COPY of the real profile, not the live one.
# The copy lives in INTENT_AGENT_CHROME_PROFILE, or in %LOCALAPPDATA%\intent-agent\chrome-debug-profile.
#
# Chrome refuses to open the DevTools debug port on the OS-default profile
# path even when --user-data-dir explicitly names it ("DevTools remote
# debugging requires a non-default data directory"). Pointing at a copy
# is the workaround; it carries over cookies/logins but not live state.
#
# Re-sync the copy first if you want current logins:
#   robocopy "$env:LOCALAPPDATA\Google\Chrome\User Data" $dir /E /XD Cache "Code Cache" GPUCache CacheStorage GrShaderCache ShaderCache component_crx_cache Crashpad "Service Worker"

$dir = if ($env:INTENT_AGENT_CHROME_PROFILE) { $env:INTENT_AGENT_CHROME_PROFILE } else { "$env:LOCALAPPDATA\intent-agent\chrome-debug-profile" }

Get-Process chrome -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2

& "C:\Program Files\Google\Chrome\Application\chrome.exe" `
  --remote-debugging-port=9222 `
  --user-data-dir="$dir" `
  --disable-backgrounding-occluded-windows `
  --disable-renderer-backgrounding `
  --disable-background-timer-throttling `
  --disable-extensions
# --disable-extensions: extension content scripts made every navigation ~18x slower (1.6s vs 90ms)
# with the copied everyday profile. Logins are cookies and still work. Drop the flag if the agent
# needs an extension (e.g. a password manager).
