# reflow.ps1 —— 把分段 .md 里的散文行按段落合并成自然行（不改任何文字），
# 跳过 ``` 围栏内、标题(#)、表格(|)、列表(- / 数字.)、引用(>)、加粗独立段等结构行。
$Files = Get-ChildItem 'D:\document\DSH Memory Macro-Regulation System\.analysis\tmp\doc\0*.md' | Sort-Object Name | ForEach-Object { $_.FullName }

function Is-Prose([string]$l) {
  if ($l -eq '') { return $false }
  if ($l -match '^#{1,6}\s') { return $false }
  if ($l -match '^\|') { return $false }
  if ($l -match '^>') { return $false }
  if ($l -match '^[-*+]\s') { return $false }
  if ($l -match '^\d+\.\s') { return $false }
  if ($l -match '^```') { return $false }
  if ($l -match '^\s{2,}\S') { return $false }   # 缩进块（清单续行）
  return $true
}

foreach ($f in $Files) {
  $lines = [IO.File]::ReadAllLines($f)
  $out = New-Object System.Collections.Generic.List[string]
  $inFence = $false
  $prevProse = $false
  foreach ($l in $lines) {
    if ($l -match '^```') { $inFence = -not $inFence; $out.Add($l); $prevProse = $false; continue }
    if ($inFence) { $out.Add($l); $prevProse = $false; continue }
    if ((Is-Prose $l) -and $prevProse) {
      $prev = $out[$out.Count - 1]
      $a = $prev[$prev.Length - 1]
      $b = $l[0]
      $needSpace = ($a -lt [char]0x2E80) -and ($b -lt [char]0x2E80) -and ($a -notmatch '[\s（【《`"]') 
      $out[$out.Count - 1] = $prev + $(if ($needSpace) { ' ' } else { '' }) + $l.TrimStart()
      continue
    }
    $out.Add($l)
    $prevProse = Is-Prose $l
  }
  [IO.File]::WriteAllText($f, (($out -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding($false)))
  $t = [IO.File]::ReadAllText($f).TrimEnd()
  '{0,-20}{1,5} lines {2,7} chars' -f (Split-Path $f -Leaf), (($t -split "`n").Count), $t.Length
}
