@echo off
rem Builds FloatAutoPlay.exe with the C# compiler that ships with Windows.
cd /d "%~dp0"
"%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize /target:winexe /platform:x64 /out:FloatAutoPlay.exe /r:System.Windows.Forms.dll /r:System.Drawing.dll Helper.cs
