// Convivência com os outros apps:
//  - Fullscreen(): diz se o app da frente está em tela cheia (jogo, vídeo em tela cheia, apresentação).
//  - SetBar()/RemoveBar(): reserva uma faixa no topo da tela (como a barra de tarefas faz embaixo),
//    para as janelas maximizadas começarem abaixo da ilha em vez de ficarem por baixo dela.
using System;
using System.Runtime.InteropServices;
using System.Text;

namespace IlhaDesk {
  public static class Desk {
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct APPBARDATA {
      public int cbSize; public IntPtr hWnd; public uint uCallbackMessage; public uint uEdge; public RECT rc; public IntPtr lParam;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)] struct MONITORINFO {
      public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags;
    }

    [DllImport("shell32.dll")] static extern uint SHAppBarMessage(uint msg, ref APPBARDATA data);
    [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Auto)] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO mi);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterWindowMessage(string s);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll", EntryPoint = "GetWindowThreadProcessId")] static extern uint ThreadOf(IntPtr h, IntPtr pid);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);

    const uint ABM_NEW = 0, ABM_REMOVE = 1, ABM_QUERYPOS = 2, ABM_SETPOS = 3, ABE_TOP = 1;
    static IntPtr bar = IntPtr.Zero;
    static bool dpi = false;
    static void Dpi() { if (!dpi) { try { SetProcessDPIAware(); } catch { } dpi = true; } }

    // O app da frente ocupa o monitor inteiro? (Área de trabalho e barra de tarefas não contam.)
    [DllImport("user32.dll", EntryPoint = "GetWindowThreadProcessId")] static extern uint PidOf(IntPtr h, out uint pid);
    // Id do processo da janela da frente (para saber se a tela cheia é um jogo ou um vídeo).
    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
    // Muda toda vez que alguém copia algo (texto, imagem, arquivo). Só o número: não lê o conteúdo.
    public static uint ClipSeq() { return GetClipboardSequenceNumber(); }
    public static uint ForegroundPid() {
      uint pid = 0;
      try { PidOf(GetForegroundWindow(), out pid); } catch {}
      return pid;
    }

    public static bool Fullscreen(long ownHwnd) {
      Dpi();
      try {
        int st;
        if (SHQueryUserNotificationState(out st) == 0 && (st == 3 || st == 4)) return true; // jogo D3D em tela cheia / apresentação
        IntPtr fg = GetForegroundWindow();
        if (fg == IntPtr.Zero || fg.ToInt64() == ownHwnd || !IsWindowVisible(fg)) return false;
        var cls = new StringBuilder(128);
        GetClassName(fg, cls, 128);
        string c = cls.ToString();
        if (c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd") return false;
        RECT r;
        if (!GetWindowRect(fg, out r)) return false;
        IntPtr mon = MonitorFromWindow(fg, 2 /* MONITOR_DEFAULTTONEAREST */);
        var mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        if (!GetMonitorInfo(mon, ref mi)) return false;
        // Só vale para o monitor principal (onde a ilha fica).
        if ((mi.dwFlags & 1) == 0) return false;
        return r.Left <= mi.rcMonitor.Left && r.Top <= mi.rcMonitor.Top && r.Right >= mi.rcMonitor.Right && r.Bottom >= mi.rcMonitor.Bottom;
      } catch { return false; }
    }

    // Reserva a faixa do topo (altura em pixels de tela) na largura toda do monitor principal.
    public static bool SetBar(long hwnd, int height, int left, int right) {
      Dpi();
      var d = new APPBARDATA();
      d.cbSize = Marshal.SizeOf(typeof(APPBARDATA));
      d.hWnd = new IntPtr(hwnd);
      if (bar == IntPtr.Zero || bar != d.hWnd) {
        if (bar != IntPtr.Zero) RemoveBar();
        d.uCallbackMessage = RegisterWindowMessage("IlhaAppBar");
        if (SHAppBarMessage(ABM_NEW, ref d) == 0) return false;
        bar = d.hWnd;
      }
      d.uEdge = ABE_TOP;
      d.rc.Left = left; d.rc.Right = right; d.rc.Top = 0; d.rc.Bottom = height;
      SHAppBarMessage(ABM_QUERYPOS, ref d);
      d.rc.Bottom = d.rc.Top + height;
      SHAppBarMessage(ABM_SETPOS, ref d);
      return true;
    }

    // Entrega o teclado para a janela da ilha (só quando você clica para digitar nela).
    // O Windows costuma recusar "roubar" o foco; ligar a fila de entrada à da janela da frente por um
    // instante é o jeito aceito de conseguir.
    public static bool Focus(long hwnd) {
      IntPtr h = new IntPtr(hwnd);
      IntPtr fg = GetForegroundWindow();
      if (fg == h) return true;
      uint fgThread = ThreadOf(fg, IntPtr.Zero);
      uint target = ThreadOf(h, IntPtr.Zero);
      uint me = GetCurrentThreadId();
      bool a1 = fgThread != 0 && AttachThreadInput(me, fgThread, true);
      bool a2 = fgThread != 0 && target != fgThread && AttachThreadInput(target, fgThread, true);
      BringWindowToTop(h);
      SetForegroundWindow(h);
      if (a2) AttachThreadInput(target, fgThread, false);
      if (a1) AttachThreadInput(me, fgThread, false);
      return GetForegroundWindow() == h;
    }

    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    // A ilha tem que ficar por cima de tudo. Às vezes o Windows a empurra para trás (ao trocar o foco,
    // ao devolver o teclado); se alguma janela comum estiver acima dela, põe de volta no topo, sem roubar o foco.
    public static bool KeepTop(long hwnd) {
      IntPtr h = new IntPtr(hwnd);
      if (!IsWindowVisible(h)) return false;
      bool covered = false;
      IntPtr w = GetWindow(h, 3); // a janela logo acima
      for (int i = 0; w != IntPtr.Zero && i < 400; i++) {
        if (IsWindowVisible(w) && (GetWindowLong(w, -20) & 0x8) == 0) { covered = true; break; }
        w = GetWindow(w, 3);
      }
      if (!covered && (GetWindowLong(h, -20) & 0x8) != 0) return false;
      // SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOOWNERZORDER
      SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x1 | 0x2 | 0x10 | 0x200);
      return true;
    }

    public static void RemoveBar() {
      if (bar == IntPtr.Zero) return;
      var d = new APPBARDATA();
      d.cbSize = Marshal.SizeOf(typeof(APPBARDATA));
      d.hWnd = bar;
      SHAppBarMessage(ABM_REMOVE, ref d);
      bar = IntPtr.Zero;
    }
  }
}
