// Sessões de áudio do Windows (Core Audio): quais apps estão emitindo som, o nível (pico) de cada um
// e silenciar/reativar só um app. Compilado pelo PowerShell da ponte de mídia (Add-Type).
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace IlhaAudio {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom { }

  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
    [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
  }
  [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection {
    [PreserveSig] int GetCount(out int count);
    [PreserveSig] int Item(int index, out IMMDevice device);
  }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
  }
  [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 {
    [PreserveSig] int GetAudioSessionControl(IntPtr guid, int flags, out IntPtr ctl);
    [PreserveSig] int GetSimpleAudioVolume(IntPtr guid, int flags, out IntPtr vol);
    [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator e);
  }
  [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator {
    [PreserveSig] int GetCount(out int count);
    [PreserveSig] int GetSession(int index, out IAudioSessionControl2 session);
  }
  [ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    // IAudioSessionControl
    [PreserveSig] int GetState(out int state);
    [PreserveSig] int GetDisplayName(out IntPtr name);
    [PreserveSig] int SetDisplayName(IntPtr v, IntPtr ctx);
    [PreserveSig] int GetIconPath(out IntPtr path);
    [PreserveSig] int SetIconPath(IntPtr v, IntPtr ctx);
    [PreserveSig] int GetGroupingParam(out Guid g);
    [PreserveSig] int SetGroupingParam(IntPtr g, IntPtr ctx);
    [PreserveSig] int RegisterAudioSessionNotification(IntPtr n);
    [PreserveSig] int UnregisterAudioSessionNotification(IntPtr n);
    // IAudioSessionControl2
    [PreserveSig] int GetSessionIdentifier(out IntPtr id);
    [PreserveSig] int GetSessionInstanceIdentifier(out IntPtr id);
    [PreserveSig] int GetProcessId(out uint pid);
    [PreserveSig] int IsSystemSoundsSession();
    [PreserveSig] int SetDuckingPreference(bool optOut);
  }
  [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioMeterInformation {
    [PreserveSig] int GetPeakValue(out float peak);
  }
  [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISimpleAudioVolume {
    [PreserveSig] int SetMasterVolume(float level, ref Guid ctx);
    [PreserveSig] int GetMasterVolume(out float level);
    [PreserveSig] int SetMute(bool mute, ref Guid ctx);
    [PreserveSig] int GetMute(out bool mute);
  }

  public class Entry {
    public uint Pid;
    public float Peak;
    public bool Muted;
    public int State; // 0 inativa, 1 ativa, 2 expirada
  }

  public static class Sessions {
    static IMMDeviceEnumerator enumerator;

    static List<IAudioSessionControl2> All() {
      var list = new List<IAudioSessionControl2>();
      if (enumerator == null) enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
      IMMDeviceCollection devices;
      if (enumerator.EnumAudioEndpoints(0 /* eRender */, 1 /* ACTIVE */, out devices) != 0) return list;
      int n; devices.GetCount(out n);
      Guid iid = typeof(IAudioSessionManager2).GUID;
      for (int i = 0; i < n; i++) {
        IMMDevice dev;
        if (devices.Item(i, out dev) != 0) continue;
        object o;
        if (dev.Activate(ref iid, 23 /* CLSCTX_ALL */, IntPtr.Zero, out o) != 0) continue;
        var mgr = (IAudioSessionManager2)o;
        IAudioSessionEnumerator e;
        if (mgr.GetSessionEnumerator(out e) != 0) continue;
        int c; e.GetCount(out c);
        for (int j = 0; j < c; j++) {
          IAudioSessionControl2 s;
          if (e.GetSession(j, out s) == 0 && s != null) list.Add(s);
        }
      }
      return list;
    }

    // Uma linha por sessão de app (a sessão de sons do sistema fica de fora).
    public static List<Entry> Snapshot() {
      var result = new List<Entry>();
      foreach (var s in All()) {
        try {
          if (s.IsSystemSoundsSession() == 0) continue; // S_OK = sons do sistema
          uint pid; s.GetProcessId(out pid);
          if (pid == 0) continue;
          int state; s.GetState(out state);
          float peak = 0;
          var meter = s as IAudioMeterInformation;
          if (meter != null) meter.GetPeakValue(out peak);
          bool muted = false;
          var vol = s as ISimpleAudioVolume;
          if (vol != null) vol.GetMute(out muted);
          result.Add(new Entry { Pid = pid, Peak = peak, Muted = muted, State = state });
        } catch { }
      }
      return result;
    }

    // Silencia (ou reativa) todas as sessões dos processos informados.
    public static int SetMute(uint[] pids, bool mute) {
      var set = new HashSet<uint>(pids);
      int changed = 0;
      Guid ctx = Guid.Empty;
      foreach (var s in All()) {
        try {
          uint pid; s.GetProcessId(out pid);
          if (!set.Contains(pid)) continue;
          var vol = s as ISimpleAudioVolume;
          if (vol != null && vol.SetMute(mute, ref ctx) == 0) changed++;
        } catch { }
      }
      return changed;
    }
  }
}
