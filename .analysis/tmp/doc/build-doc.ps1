$ErrorActionPreference = 'Stop'
$docDir = 'D:\document\DSH Memory Macro-Regulation System\.analysis\tmp\doc'
$src    = 'D:\dsh-home\profiles\desktop\node_modules\meow-memory\lib\prompts\zh'
$out    = 'D:\document\DSH Memory Macro-Regulation System\.analysis\deep\04-prompts.md'

$chunks = @(
  '00_head.md', '01_loader.md', '02_templates.md', '03_placeholders.md',
  '04_langs.md', '05_intent.md', '06_issues.md', '07_appendix.md'
)

$sb = [System.Text.StringBuilder]::new()
$slotsDone = @()

foreach ($c in $chunks) {
  $path = Join-Path $docDir $c
  if (-not (Test-Path $path)) { throw "missing chunk: $path" }
  foreach ($l in [IO.File]::ReadAllLines($path)) {
    if ($l -match '^@@SLOT:([a-z\-]+)@@\s*$') {
      $slot = $Matches[1]
      $body = [IO.File]::ReadAllText((Join-Path $src "$slot.md"))
      $body = $body -replace "`r`n", "`n"
      $body = $body.TrimEnd()          # 与 loader 的 /\s+$/ 对齐
      $sb.Append('```markdown').Append("`n") | Out-Null
      $sb.Append($body).Append("`n")   | Out-Null
      $sb.Append('```').Append("`n")   | Out-Null
      $slotsDone += $slot
    } else {
      $sb.Append($l).Append("`n") | Out-Null
    }
  }
}

if ($slotsDone.Count -ne 11) { throw "expected 11 slots, got $($slotsDone.Count): $($slotsDone -join ',')" }
$missing = @('system-guide','reflect','dream-header','dream-atomic','dream-topic','dream-project-summary','welcome-guide','first-create-notice','external-memory-notice','labels','tools') |
  Where-Object { $_ -notin $slotsDone }
if ($missing) { throw "slots missing: $($missing -join ',')" }

$dir = Split-Path $out -Parent
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
[IO.File]::WriteAllText($out, $sb.ToString(), (New-Object System.Text.UTF8Encoding($false)))

$txt = [IO.File]::ReadAllText($out)
$lines = ($txt.TrimEnd() -split "`n").Count
"OUT  : $out"
"lines: $lines"
"chars: $($txt.Length)"
"bytes: $((Get-Item $out).Length)"
"slots: $($slotsDone.Count) -> $($slotsDone -join ', ')"
"CRLF : $(([regex]::Matches($txt, "`r`n")).Count)"
