# 도우미(FloatAutoPlay.exe) 시험: 작은 시험 창을 띄워 캡처·클릭·드래그·F8을 확인한다 (몇 초간 마우스가 움직임)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type 'using System;using System.Runtime.InteropServices;public class K{[DllImport("user32.dll")]public static extern void keybd_event(byte a,byte b,uint c,UIntPtr d);}'
$exe = Start-Process "$PSScriptRoot\..\autoplay\FloatAutoPlay.exe" '--no-browser' -PassThru
$cur = [Windows.Forms.Cursor]::Position
Start-Sleep 1
$B = 'http://localhost:47831'
$html = (New-Object Net.WebClient).DownloadString($B)
if ($html -notmatch "FLOAT_AUTO_TOKEN='(\w+)'") { throw 'no token' }
$T = $Matches[1]
$win = Start-Job { Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $f = New-Object Windows.Forms.Form; $f.Text = 'FLOAT-TEST'; $f.ClientSize = '640,360'; $f.BackColor = 'Red'; $f.StartPosition = 'CenterScreen'
  $f.Add_MouseDown({ [Console]::Out.Flush(); $script:log += "D$($_.X),$($_.Y) " }); $f.Add_MouseUp({ $script:log += "U$($_.X),$($_.Y) " })
  $t = New-Object Windows.Forms.Timer; $t.Interval = 14000; $t.Add_Tick({ $f.Close() }); $t.Start()
  $null = $f.ShowDialog(); $script:log }
function Call($p, $tok = $T, $m = 'POST', $h = @{}) {
  $r = [Net.HttpWebRequest]::Create("$B$p"); $r.Method = $m; $r.ContentLength = 0; if ($tok) { $r.Headers['X-Token'] = $tok }; if ($h.Host) { $r.Host = $h.Host }
  if ($m -eq 'GET') { $r = [Net.HttpWebRequest]::Create("$B$p"); if ($h.Host) { $r.Host = $h.Host } }
  try { $x = $r.GetResponse() } catch [Net.WebException] { $x = $_.Exception.Response }
  $ms = New-Object IO.MemoryStream; $x.GetResponseStream().CopyTo($ms); $c = [int]$x.StatusCode; $x.Close()
  ,@($c, $ms.ToArray())
}
Start-Sleep 3
'nontoken ' + (Call '/api/state' 'x')[0]; 'get ' + (Call '/api/state' $T 'GET')[0]; 'badhost ' + (Call '/' $T 'GET' @{Host='evil.example'})[0]; 'badfile ' + (Call '/autoplay/Helper.cs' $T 'GET')[0]; 'traverse ' + (Call '/..%2fREADME.md' $T 'GET')[0]
'tap-unarmed ' + (Call '/api/tap?x=.5&y=.5')[0]
$list = [Text.Encoding]::UTF8.GetString((Call '/api/windows')[1]) | ConvertFrom-Json
$h = ($list | ? { $_.title -eq 'FLOAT-TEST' }).hwnd
"arm " + (Call "/api/arm?hwnd=$h")[0]
$cap = Call '/api/capture'; 'capture ' + $cap[0]
if ($cap[0] -eq 200) { $bmp = New-Object Drawing.Bitmap (New-Object IO.MemoryStream (,$cap[1])); "size $($bmp.Width)x$($bmp.Height) px $($bmp.GetPixel(20,20))" }
else { [Text.Encoding]::UTF8.GetString($cap[1]) }
'tap ' + (Call '/api/tap?x=.5&y=.5')[0]; 'drag ' + (Call '/api/drag?x=.1&y=.1&x2=.9&y2=.9')[0]; 'outside ' + (Call '/api/tap?x=1.2&y=.5')[0]
[K]::keybd_event(0x77,0,0,[UIntPtr]::Zero); [K]::keybd_event(0x77,0,2,[UIntPtr]::Zero); Start-Sleep -Milliseconds 150
'after-F8 tap ' + (Call '/api/tap?x=.5&y=.5')[0]
[Windows.Forms.Cursor]::Position = $cur
'window saw: ' + (Receive-Job (Wait-Job $win))
Stop-Process $exe
