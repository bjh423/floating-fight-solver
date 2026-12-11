// 둥실둥실 파이트 자동 플레이 도우미 (윈도우 전용)
//  - 게임 창을 캡처하고, 그 창 안만 클릭한다. 판단(인식·계산)은 브라우저 화면(index.html + auto.js)이 한다.
//  - 게임 메모리·파일·통신은 건드리지 않는다.
//  - F8 = 언제든 긴급 정지 (도우미가 직접 감시하므로 화면이 멈춰도 동작)
// 빌드: build.bat (윈도우에 기본으로 들어 있는 .NET Framework 컴파일러 사용 → C# 5 문법만)
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class Helper
{
    const int PORT = 47831; // 고정: 브라우저 저장소(판 영역·학습)가 주소별로 나뉘기 때문
    const string PAGE_TITLE = "둥실둥실 파이트 승리 수 탐색기";
    static string root, token;
    static readonly object inputLock = new object();
    // 자동 조작 상태
    static volatile bool armed;
    static volatile string stopReason = "";
    static IntPtr target = IntPtr.Zero, page = IntPtr.Zero;
    static uint targetPid; static string targetTitle = "";
    static long lastSeen;   // 마지막으로 화면(브라우저)이 말을 건 시각
    static Stopwatch clock = Stopwatch.StartNew();

    class ApiError : Exception { public int Code; public ApiError(int code, string msg) : base(msg) { Code = code; } }

    [STAThread]
    static int Main(string[] args)
    {
        try { SetProcessDpiAwareness(2); } catch { try { SetProcessDPIAware(); } catch { } }
        bool noBrowser = Array.IndexOf(args, "--no-browser") >= 0; // 개발·테스트용
        bool first;
        using (new Mutex(true, "FloatFightAutoPlay", out first))
        {
            if (!first) { if (!noBrowser) OpenBrowser(); return 0; } // 이미 실행 중이면 화면만 다시 연다
            string dir = AppDomain.CurrentDomain.BaseDirectory;
            root = File.Exists(Path.Combine(dir, "index.html")) ? dir : Path.GetFullPath(Path.Combine(dir, ".."));
            if (!File.Exists(Path.Combine(root, "index.html")) || !File.Exists(Path.Combine(root, "autoplay", "auto.js")))
            { Say("프로그램 파일(index.html 등)을 찾지 못했습니다. 압축을 모두 푼 뒤 실행해 주세요."); return 1; }
            byte[] rnd = new byte[24];
            using (var g = RandomNumberGenerator.Create()) g.GetBytes(rnd);
            token = BitConverter.ToString(rnd).Replace("-", "");

            var http = new HttpListener();
            http.Prefixes.Add("http://localhost:" + PORT + "/"); // localhost 전용 → 다른 PC에서는 접속 불가
            try { http.Start(); }
            catch (Exception e) { Say("시작하지 못했습니다 (포트 " + PORT + "): " + e.Message); return 1; }

            lastSeen = clock.ElapsedMilliseconds;
            var key = new Thread(WatchStopKey); key.IsBackground = true; key.Start();
            var srv = new Thread(delegate() { while (true) { try { var c = http.GetContext(); ThreadPool.QueueUserWorkItem(delegate { Handle(c); }); } catch { if (!http.IsListening) return; } } });
            srv.IsBackground = true; srv.Start();
            if (!noBrowser && !OpenBrowser()) { Say("엣지 또는 크롬을 찾지 못했습니다."); return 1; }

            // 화면이 60초 넘게 조용하면(창을 닫으면) 스스로 종료
            while (clock.ElapsedMilliseconds - Interlocked.Read(ref lastSeen) < 60000) Thread.Sleep(500);
            armed = false;
            http.Stop();
            HideNotify();
        }
        return 0;
    }

    static void Say(string s) { MessageBox.Show(s, "둥실둥실 자동 플레이"); }

    static bool OpenBrowser()
    {
        string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
               local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string[] c = { pf86 + @"\Microsoft\Edge\Application\msedge.exe", pf + @"\Microsoft\Edge\Application\msedge.exe",
                       pf + @"\Google\Chrome\Application\chrome.exe", pf86 + @"\Google\Chrome\Application\chrome.exe", local + @"\Google\Chrome\Application\chrome.exe" };
        string profile = Path.Combine(local, "FloatFightAutoPlay");
        foreach (string exe in c)
        {
            if (!File.Exists(exe)) continue;
            var p = new ProcessStartInfo(exe);
            p.UseShellExecute = false;
            // 게임 뒤에 가려져도 느려지지 않게 하는 옵션들 + 평소 쓰는 브라우저와 분리된 프로필
            p.Arguments = "--app=http://localhost:" + PORT + "/ --user-data-dir=\"" + profile + "\" --window-size=1100,900 --no-first-run --no-default-browser-check"
                + " --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding";
            try { Process.Start(p); return true; } catch { }
        }
        return false;
    }

    static void WatchStopKey()
    {
        GetAsyncKeyState(0x77);
        while (true)
        {
            if (GetAsyncKeyState(0x77) != 0) Stop("F8을 눌러 멈췄습니다."); // VK_F8
            // 화면이 10초 넘게 소식이 없으면 조작 권한을 거둔다
            if (armed && clock.ElapsedMilliseconds - Interlocked.Read(ref lastSeen) > 10000) Stop("화면과 연결이 끊겨 멈췄습니다.");
            Thread.Sleep(20);
        }
    }
    static void Stop(string why) { if (armed) stopReason = why; armed = false; }

    // ───────── HTTP ─────────
    static void Handle(HttpListenerContext c)
    {
        var q = c.Request; var s = c.Response;
        try
        {
            s.Headers["X-Frame-Options"] = "DENY";
            s.Headers["X-Content-Type-Options"] = "nosniff";
            s.Headers["Cache-Control"] = "no-store";
            // 다른 이름으로 들어온 접속(DNS 리바인딩) 차단
            if (q.UserHostName != "localhost:" + PORT || !IPAddress.IsLoopback(q.RemoteEndPoint.Address)) throw new ApiError(403, "허용되지 않은 접속");
            string path = q.Url.AbsolutePath;
            if (path.StartsWith("/api/"))
            {
                // 토큰은 이 프로그램이 내려준 화면만 안다 → 다른 웹사이트는 조작할 수 없음
                if (q.HttpMethod != "POST" || q.Headers["X-Token"] != token) throw new ApiError(403, "허용되지 않은 접속");
                Interlocked.Exchange(ref lastSeen, clock.ElapsedMilliseconds);
                Api(path.Substring(5), q, s);
            }
            else if (q.HttpMethod != "GET") throw new ApiError(405, "GET만 가능");
            else Static(path, s);
        }
        catch (ApiError e) { try { Text(s, e.Code, "text/plain", e.Message); } catch { } }
        catch (Exception e) { try { Text(s, 500, "text/plain", e.Message); } catch { } }
        finally { try { s.Close(); } catch { } }
    }

    static void Static(string path, HttpListenerResponse s)
    {
        if (path == "/" || path == "/index.html")
        {
            string html = File.ReadAllText(Path.Combine(root, "index.html"), Encoding.UTF8);
            string add = "<script>window.FLOAT_AUTO_TOKEN='" + token + "';</script><script src=\"/autoplay/auto-core.js\"></script><script src=\"/autoplay/auto.js\"></script>";
            int i = html.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);
            Text(s, 200, "text/html", i < 0 ? html + add : html.Insert(i, add));
            return;
        }
        // 정해진 파일만 내려준다
        switch (path)
        {
            case "/engine.js": case "/recognize.js": case "/report.js": case "/autoplay/auto-core.js": case "/autoplay/auto.js":
                Text(s, 200, "text/javascript", File.ReadAllText(Path.Combine(root, path.Substring(1).Replace('/', '\\')), Encoding.UTF8)); return;
        }
        throw new ApiError(404, "없음");
    }

    static void Api(string name, HttpListenerRequest q, HttpListenerResponse s)
    {
        switch (name)
        {
            case "windows": Text(s, 200, "application/json", Windows()); return;
            case "state": Text(s, 200, "application/json", "{\"armed\":" + (armed ? "true" : "false") + ",\"stop\":" + Json(stopReason) + "}"); return;
            case "sleep": Thread.Sleep(Math.Max(0, Math.Min(2000, (int)Num(q, "ms")))); Text(s, 200, "text/plain", "ok"); return;
            case "stop": Stop("멈췄습니다."); Text(s, 200, "text/plain", "ok"); return;
            case "arm":
            {
                IntPtr h = new IntPtr(long.Parse(q.QueryString["hwnd"] ?? "0", CultureInfo.InvariantCulture));
                if (!IsCandidate(h)) throw new ApiError(404, "게임 창을 찾지 못했습니다.");
                GetWindowThreadProcessId(h, out targetPid); targetTitle = Title(h);
                target = h; stopReason = ""; armed = true;
                IntPtr was = GetForegroundWindow();
                if (Title(was) == PAGE_TITLE) page = was;
                lock (inputLock) Focus(h, true);
                Thread.Sleep(200); // 화면이 다시 그려질 시간
                Text(s, 200, "text/plain", "ok"); return;
            }
            // 캡처가 끝난 뒤 이 프로그램 화면으로 되돌린다
            case "back":
                armed = false;
                if (IsWindow(page) && Title(page) == PAGE_TITLE) lock (inputLock) Focus(page, false);
                Text(s, 200, "text/plain", "ok"); return;
            case "capture": Capture(s); return;
            case "park": lock (inputLock) MoveTo(new double[] { 0.06, 0.6 }); Text(s, 200, "text/plain", "ok"); return;
            case "open": OpenForm(Utf8(q, "url")); Text(s, 200, "text/plain", "ok"); return;
            case "notify": Notify(Utf8(q, "title"), Utf8(q, "text")); Text(s, 200, "text/plain", "ok"); return;
            case "debug": SaveDebug(Utf8(q, "tag"), Utf8(q, "text")); Text(s, 200, "text/plain", "ok"); return;
            case "tap": lock (inputLock) Tap(Pt(q, "x", "y")); Text(s, 200, "text/plain", "ok"); return;
            case "drag": lock (inputLock) Drag(Pt(q, "x", "y"), Pt(q, "x2", "y2")); Text(s, 200, "text/plain", "ok"); return;
        }
        throw new ApiError(404, "없음");
    }

    // 한글 값: QueryString은 윈도우 기본 글자표(CP949)로 풀어 깨지므로 직접 UTF-8로 푼다
    static string Utf8(HttpListenerRequest q, string k)
    {
        int i = q.RawUrl.IndexOf('?');
        if (i >= 0) foreach (string kv in q.RawUrl.Substring(i + 1).Split('&'))
            if (kv.StartsWith(k + "=")) return Uri.UnescapeDataString(kv.Substring(k.Length + 1).Replace('+', ' '));
        return "";
    }
    static double Num(HttpListenerRequest q, string k)
    {
        double d;
        if (!double.TryParse(q.QueryString[k], NumberStyles.Float, CultureInfo.InvariantCulture, out d) || double.IsNaN(d) || double.IsInfinity(d)) throw new ApiError(400, "잘못된 값: " + k);
        return d;
    }
    static void Text(HttpListenerResponse s, int code, string type, string body)
    {
        byte[] b = Encoding.UTF8.GetBytes(body);
        s.StatusCode = code; s.ContentType = type + "; charset=utf-8"; s.ContentLength64 = b.Length;
        s.OutputStream.Write(b, 0, b.Length);
    }
    static string Json(string t)
    {
        var b = new StringBuilder("\"");
        foreach (char ch in t) { if (ch == '"' || ch == '\\') b.Append('\\').Append(ch); else if (ch < ' ') b.Append(' '); else b.Append(ch); }
        return b.Append('"').ToString();
    }

    // ───────── 창 ─────────
    static string Title(IntPtr h) { var b = new StringBuilder(512); GetWindowText(h, b, 512); return b.ToString(); }
    static bool IsCandidate(IntPtr h)
    {
        if (h == IntPtr.Zero || !IsWindow(h) || !IsWindowVisible(h)) return false;
        string t = Title(h);
        if (t.Length == 0 || t == PAGE_TITLE || t == "Program Manager") return false;
        if ((GetWindowLong(h, -20) & 0x80) != 0) return false; // 도구 창
        int cloaked; if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return false;
        return true;
    }
    static string Windows()
    {
        var list = new List<string>();
        EnumWindows(delegate(IntPtr h, IntPtr l) {
            if (IsCandidate(h)) list.Add("{\"hwnd\":\"" + h.ToInt64() + "\",\"title\":" + Json(Title(h)) + "}");
            return true;
        }, IntPtr.Zero);
        return "[" + string.Join(",", list.ToArray()) + "]";
    }
    /// 창을 맨 앞으로 꺼낸다. 윈도우는 뒤에서 도는 프로그램의 SetForegroundWindow를 거절하므로,
    /// 안 되면 사람이 하듯 창의 제목줄을 마우스로 한 번 누른다.
    /// 주의: Alt 키를 대신 누르거나 AttachThreadInput을 쓰지 말 것
    ///  — 다른 프로그램(탐색기 등)의 키 입력 상태와 얽혀 시작 메뉴·Win+Shift+S가 먹통이 될 수 있다
    static bool Focus(IntPtr h, bool clickInside)
    {
        if (IsIconic(h)) { ShowWindow(h, 9); Thread.Sleep(300); }
        if (GetForegroundWindow() == h) return true;
        SetForegroundWindow(h);
        if (WaitFront(h, 300)) return true;
        // 다른 창에 가려져 있으면 누를 수 없으므로 겹친 순서만 맨 위로 (포커스와 무관하게 허용됨)
        if ((GetWindowLong(h, -20) & 8) == 0)
        {
            const uint F = 0x4013; // 위치·크기 그대로, 활성화 안 함, 비동기
            SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, F);
            SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, F);
            Thread.Sleep(150);
        }
        for (int i = 0; i < 25 && (GetAsyncKeyState(1) & 0x8000) != 0; i++) Thread.Sleep(20); // 사용자가 누르고 있으면 뗄 때까지
        POINT old; bool had = GetCursorPos(out old);
        bool ok = false;
        // 사용자가 마우스를 움직이는 중이면 빗나갈 수 있으므로 몇 번 되풀이한다
        for (int tries = 0; tries < 4 && !ok; tries++)
        {
            POINT p, now;
            if ((GetAsyncKeyState(1) & 0x8000) != 0) return false; // 사용자가 끌고 있으면 건드리지 않는다
            if (!FrontSpot(h, clickInside, out p)) { Thread.Sleep(120); continue; }
            if (!SetCursorPos(p.x, p.y)) { Thread.Sleep(120); continue; }
            Thread.Sleep(30);
            if (!GetCursorPos(out now) || Math.Abs(now.x - p.x) > 2 || Math.Abs(now.y - p.y) > 2) SetCursorPos(p.x, p.y);
            if (GetAncestor(WindowFromPoint(p), 2) != h) continue;
            if ((clickInside && !armed) || (GetAsyncKeyState(1) & 0x8000) != 0) break; // 그사이 F8
            mouse_event(2, 0, 0, 0, UIntPtr.Zero);
            try { Thread.Sleep(40); } finally { mouse_event(4, 0, 0, 0, UIntPtr.Zero); }
            ok = WaitFront(h, 500);
        }
        if (had) SetCursorPos(old.x, old.y);
        return ok;
    }
    static bool WaitFront(IntPtr h, int ms)
    {
        for (int t = 0; t < ms; t += 30) { if (GetForegroundWindow() == h) return true; Thread.Sleep(30); }
        return GetForegroundWindow() == h;
    }
    /// 눌러도 안전한 자리: 제목줄(HTCAPTION). 제목줄이 없는 창이면 게임 왼쪽 바다
    static bool FrontSpot(IntPtr h, bool clickInside, out POINT p)
    {
        p = new POINT();
        RECT w;
        if (!GetWindowRect(h, out w)) return false;
        int width = w.right - w.left;
        for (int dy = 8; dy <= 26; dy += 6)
            for (int k = 2; k <= 12; k++)
            {
                p.x = w.left + width * k / 20; p.y = w.top + dy;
                if (GetAncestor(WindowFromPoint(p), 2) != h) continue;
                IntPtr hit;
                if (SendMessageTimeout(h, 0x84, IntPtr.Zero, new IntPtr((p.y << 16) | (p.x & 0xFFFF)), 2, 200, out hit) != IntPtr.Zero && hit.ToInt64() == 2) return true;
            }
        if (!clickInside || (GetWindowLong(h, -16) & 0xC00000) == 0xC00000) return false; // 제목줄이 있는데 못 눌렀으면 안쪽은 건드리지 않는다
        RECT r; POINT o = new POINT();
        if (!GetClientRect(h, out r) || !ClientToScreen(h, ref o)) return false;
        p.x = o.x + (int)(r.right * 0.06); p.y = o.y + (int)(r.bottom * 0.6);
        return GetAncestor(WindowFromPoint(p), 2) == h;
    }
    /// 조작·캡처 직전 확인. 게임 창이 맨 앞이 아니면 아무것도 하지 않는다
    static Rectangle Ready()
    {
        if (!armed) throw new ApiError(423, stopReason.Length > 0 ? stopReason : "정지 상태입니다.");
        IntPtr h = target;
        if (!IsWindow(h)) { Stop("게임 창이 닫혔습니다."); throw new ApiError(423, stopReason); }
        if (GetForegroundWindow() != h) throw new ApiError(409, "게임 창이 맨 앞에 있지 않습니다.");
        uint pid; GetWindowThreadProcessId(h, out pid);
        if (pid != targetPid) { Stop("게임 창이 바뀌었습니다."); throw new ApiError(423, stopReason); }
        if (Title(h) != targetTitle) throw new ApiError(409, "창 제목이 바뀌었습니다 (다른 탭?).");
        RECT r; POINT p = new POINT();
        if (!GetClientRect(h, out r) || !ClientToScreen(h, ref p) || r.right < 200 || r.bottom < 120) throw new ApiError(409, "게임 창이 너무 작거나 최소화됐습니다.");
        return new Rectangle(p.x, p.y, r.right, r.bottom);
    }
    static void Capture(HttpListenerResponse s)
    {
        Rectangle r = Ready();
        using (var bmp = new Bitmap(r.Width, r.Height, PixelFormat.Format24bppRgb))
        {
            using (var g = Graphics.FromImage(bmp)) g.CopyFromScreen(r.X, r.Y, 0, 0, r.Size);
            Ready(); // 캡처하는 사이 다른 창이 앞으로 왔다면 버린다
            using (var ms = new MemoryStream())
            {
                bmp.Save(ms, ImageFormat.Png);
                byte[] b = ms.ToArray();
                lastShot = b;
                s.StatusCode = 200; s.ContentType = "image/png"; s.ContentLength64 = b.Length;
                s.OutputStream.Write(b, 0, b.Length);
            }
        }
    }

    // 실패했을 때의 화면을 남긴다 (이 PC에만 저장, 최근 40장)
    static volatile byte[] lastShot;
    static void SaveDebug(string tag, string text)
    {
        byte[] b = lastShot;
        if (tag != "preset" && tag != "read" && tag != "select" && tag != "move") throw new ApiError(400, "잘못된 값");
        string dir = Path.Combine(root, "autoplay", "debug");
        Directory.CreateDirectory(dir);
        string name = DateTime.Now.ToString("yyyyMMdd-HHmmss-fff") + "-" + tag;
        if (b != null) File.WriteAllBytes(Path.Combine(dir, name + ".png"), b);
        string log = Path.Combine(dir, "log.txt");
        if (File.Exists(log) && new FileInfo(log).Length > 200000) File.Delete(log);
        File.AppendAllText(log, name + "  " + text.Replace('\r', ' ').Replace('\n', ' ') + "\r\n", Encoding.UTF8);
        string[] old = Directory.GetFiles(dir, "*.png");
        Array.Sort(old);
        for (int i = 0; i < old.Length - 40; i++) File.Delete(old[i]);
    }

    // 오류 제보 구글 폼을 평소 쓰는 브라우저로 연다 (다른 주소는 열지 않는다)
    static void OpenForm(string url)
    {
        if (!System.Text.RegularExpressions.Regex.IsMatch(url, @"\Ahttps://(forms\.gle/[\w-]+|docs\.google\.com/forms/d/e/[\w-]+/viewform(\?usp=[\w-]+)?)\z"))
            throw new ApiError(400, "열 수 없는 주소입니다.");
        System.Diagnostics.Process.Start(url);
    }

    // ───────── 윈도우 알림 ─────────
    // 소리는 화면(브라우저)에서 따로 켜고 끄므로 알림은 소리 없이(NIIF_NOSOUND) 띄운다
    static readonly object noteLock = new object();
    static NativeWindow noteWin; static bool noteOn;
    static NOTIFYICONDATA NoteData(uint flags)
    {
        var d = new NOTIFYICONDATA();
        d.cbSize = Marshal.SizeOf(typeof(NOTIFYICONDATA)); d.hWnd = noteWin.Handle; d.uID = 1; d.uFlags = flags;
        d.hIcon = SystemIcons.Information.Handle; d.szTip = "둥실둥실 자동 플레이"; d.szInfo = ""; d.szInfoTitle = "";
        return d;
    }
    static void NoteThread()
    {
        noteWin = new NativeWindow();
        noteWin.CreateHandle(new CreateParams());
        lock (noteLock) Monitor.PulseAll(noteLock);
        Application.Run();
    }
    static void Notify(string title, string text)
    {
        if (title.Length > 60) title = title.Substring(0, 60);
        if (text.Length > 200) text = text.Substring(0, 200);
        lock (noteLock)
        {
            if (noteWin == null)
            {
                var t = new Thread(NoteThread); t.IsBackground = true; t.SetApartmentState(ApartmentState.STA); t.Start();
                Monitor.Wait(noteLock, 2000);
            }
            if (noteWin == null || noteWin.Handle == IntPtr.Zero) throw new ApiError(500, "윈도우 알림을 띄우지 못했습니다.");
            if (!noteOn) { var a = NoteData(2 | 4); noteOn = Shell_NotifyIcon(0, ref a); }
            var d = NoteData(2 | 4 | 0x10);
            d.szInfoTitle = title.Length > 0 ? title : "알림"; d.szInfo = text.Length > 0 ? text : " "; d.dwInfoFlags = 2 | 0x10;
            if (!Shell_NotifyIcon(1, ref d))
            {
                // 탐색기가 다시 시작되면 아이콘이 사라지므로 다시 넣고 한 번 더
                var a = NoteData(2 | 4); noteOn = Shell_NotifyIcon(0, ref a);
                if (noteOn && Shell_NotifyIcon(1, ref d)) return;
                noteOn = false; throw new ApiError(500, "윈도우 알림을 띄우지 못했습니다."); }
        }
    }
    static void HideNotify() { lock (noteLock) if (noteOn) { var d = NoteData(0); Shell_NotifyIcon(2, ref d); noteOn = false; } }

    // ───────── 마우스 ─────────
    // 좌표는 게임 창 안쪽 비율(0~1)
    static double[] Pt(HttpListenerRequest q, string kx, string ky)
    {
        double x = Num(q, kx), y = Num(q, ky);
        if (x < 0.005 || x > 0.995 || y < 0.005 || y > 0.995) throw new ApiError(400, "창 밖 좌표입니다.");
        return new double[] { x, y };
    }
    static void MoveTo(double[] f)
    {
        Rectangle r = Ready();
        var p = new POINT { x = r.X + (int)(f[0] * r.Width), y = r.Y + (int)(f[1] * r.Height) };
        // 그 자리에 다른 창(알림 등)이 떠 있으면 누르지 않는다
        if (GetAncestor(WindowFromPoint(p), 2) != target) throw new ApiError(409, "누를 자리를 다른 창이 가리고 있습니다.");
        POINT now;
        if (!SetCursorPos(p.x, p.y) || !GetCursorPos(out now) || Math.Abs(now.x - p.x) > 3 || Math.Abs(now.y - p.y) > 3) throw new ApiError(409, "마우스를 옮기지 못했습니다.");
    }
    static void Tap(double[] a)
    {
        MoveTo(a); Thread.Sleep(90);
        MoveTo(a); // 누르기 직전에 한 번 더 확인 (F8·창 전환)
        mouse_event(2, 0, 0, 0, UIntPtr.Zero);
        try { Thread.Sleep(70); } finally { mouse_event(4, 0, 0, 0, UIntPtr.Zero); }
    }
    static void Drag(double[] a, double[] b)
    {
        MoveTo(a); Thread.Sleep(90);
        MoveTo(a);
        mouse_event(2, 0, 0, 0, UIntPtr.Zero);
        try
        {
            Thread.Sleep(180);
            const int N = 24;
            for (int i = 1; i <= N; i++) { double t = (double)i / N; MoveTo(new double[] { a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t }); Thread.Sleep(16); }
            Thread.Sleep(150);
            MoveTo(b); // 그사이 사용자가 마우스를 건드렸어도 놓는 자리는 정확하게
        }
        finally { mouse_event(4, 0, 0, 0, UIntPtr.Zero); } // 무슨 일이 있어도 버튼은 뗀다
    }

    // ───────── Win32 ─────────
    struct RECT { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct NOTIFYICONDATA
    {
        public int cbSize; public IntPtr hWnd; public uint uID, uFlags, uCallbackMessage; public IntPtr hIcon;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string szTip;
        public uint dwState, dwStateMask;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string szInfo;
        public uint uVersion;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string szInfoTitle;
        public uint dwInfoFlags; public Guid guidItem; public IntPtr hBalloonIcon;
    }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, EntryPoint = "Shell_NotifyIconW")] static extern bool Shell_NotifyIcon(uint m, ref NOTIFYICONDATA d);
    struct POINT { public int x, y; }
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("shcore.dll")] static extern int SetProcessDpiAwareness(int v);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder b, int n);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int n);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int n);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint f);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint ms, out IntPtr res);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int k);
}
