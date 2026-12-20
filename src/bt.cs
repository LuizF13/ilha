// Aparelhos sem fio: quais estão conectados agora e quanto de bateria têm.
//  - Fones e caixinhas Bluetooth: o Windows guarda a bateria (quando o aparelho informa) nas
//    propriedades do dispositivo. Lemos direto do Gerenciador de Dispositivos (CfgMgr32), sem
//    abrir nada e sem mexer em nada.
//  - Controles (Xbox e compatíveis): pelo XInput, que diz se a bateria está cheia, média, baixa ou vazia.
// Scan() devolve uma linha por aparelho conectado: "id|nome|tipo|bateria(0-100 ou -1)|nível XInput(-1 a 3)".
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

namespace IlhaBt {
  public static class Bt {
    [StructLayout(LayoutKind.Sequential)] struct DEVPROPKEY { public Guid fmtid; public uint pid; }

    [DllImport("CfgMgr32.dll", CharSet = CharSet.Unicode)] static extern int CM_Get_Device_ID_List_SizeW(out uint len, string filter, uint flags);
    [DllImport("CfgMgr32.dll", CharSet = CharSet.Unicode)] static extern int CM_Get_Device_ID_ListW(string filter, char[] buf, uint len, uint flags);
    [DllImport("CfgMgr32.dll", CharSet = CharSet.Unicode)] static extern int CM_Locate_DevNodeW(out uint inst, string id, uint flags);
    [DllImport("CfgMgr32.dll", CharSet = CharSet.Unicode)] static extern int CM_Get_DevNode_PropertyW(uint inst, ref DEVPROPKEY key, out uint type, byte[] buf, ref uint size, uint flags);

    [StructLayout(LayoutKind.Sequential)] struct XGAMEPAD { public ushort b; public byte lt, rt; public short lx, ly, rx, ry; }
    [StructLayout(LayoutKind.Sequential)] struct XSTATE { public uint packet; public XGAMEPAD pad; }
    [StructLayout(LayoutKind.Sequential)] struct XBATTERY { public byte type, level; }
    [DllImport("xinput1_4.dll")] static extern uint XInputGetState(uint i, out XSTATE s);
    [DllImport("xinput1_4.dll")] static extern uint XInputGetBatteryInformation(uint i, byte devType, out XBATTERY b);

    const uint FILTER_ENUMERATOR = 0x1;
    const uint LOCATE_PHANTOM = 0x1;
    static DEVPROPKEY Key(string g, uint pid) { var k = new DEVPROPKEY(); k.fmtid = new Guid(g); k.pid = pid; return k; }
    static DEVPROPKEY K_BATTERY = Key("104EA319-6EE2-4701-BD47-8DDBF425BBE5", 2);
    static DEVPROPKEY K_CONNECTED = Key("83DA6326-97A6-4088-9453-A1923F573B29", 15);
    static DEVPROPKEY K_FRIENDLY = Key("A45C254E-DF1C-4EFD-8020-67D146A850E0", 14);
    static DEVPROPKEY K_DESC = Key("A45C254E-DF1C-4EFD-8020-67D146A850E0", 2);

    static byte[] Prop(uint inst, DEVPROPKEY key, out uint type) {
      uint size = 0; type = 0;
      CM_Get_DevNode_PropertyW(inst, ref key, out type, null, ref size, 0);
      if (size == 0 || size > 4096) return null;
      byte[] buf = new byte[size];
      if (CM_Get_DevNode_PropertyW(inst, ref key, out type, buf, ref size, 0) != 0) return null;
      return buf;
    }
    static string Str(uint inst, DEVPROPKEY key) {
      uint t; byte[] b = Prop(inst, key, out t);
      if (b == null) return null;
      return Encoding.Unicode.GetString(b).TrimEnd('\0');
    }
    static List<string> Ids(string enumerator) {
      var list = new List<string>();
      uint len;
      if (CM_Get_Device_ID_List_SizeW(out len, enumerator, FILTER_ENUMERATOR) != 0 || len == 0) return list;
      char[] buf = new char[len];
      if (CM_Get_Device_ID_ListW(enumerator, buf, len, FILTER_ENUMERATOR) != 0) return list;
      foreach (string s in new string(buf).Split('\0')) if (s.Length > 0) list.Add(s);
      return list;
    }
    // O endereço do aparelho (12 dígitos hexadecimais) aparece no id de todos os "pedaços" dele.
    static string Mac(string id) {
      int i = id.IndexOf("DEV_", StringComparison.OrdinalIgnoreCase);
      if (i >= 0 && id.Length >= i + 16) return id.Substring(i + 4, 12).ToUpperInvariant();
      var parts = id.Split('&', '\\', '_');
      foreach (string p in parts) if (p.Length == 12 && IsHex(p)) return p.ToUpperInvariant();
      return null;
    }
    static bool IsHex(string s) { foreach (char c in s) if (!Uri.IsHexDigit(c)) return false; return true; }

    public static string Scan() {
      var sb = new StringBuilder();
      var battery = new Dictionary<string, int>();
      var devs = new List<string[]>();
      foreach (string en in new[] { "BTHENUM", "BTHLE", "BTHLEDEVICE" }) {
        foreach (string id in Ids(en)) {
          uint inst;
          if (CM_Locate_DevNodeW(out inst, id, LOCATE_PHANTOM) != 0) continue;
          string mac = Mac(id);
          if (mac == null) continue;
          uint t; byte[] b = Prop(inst, K_BATTERY, out t);
          if (b != null && b.Length >= 1 && b[0] <= 100) { int v; if (!battery.TryGetValue(mac, out v) || b[0] > 0) battery[mac] = b[0]; }
          if (id.IndexOf("\\DEV_", StringComparison.OrdinalIgnoreCase) < 0) continue; // só o aparelho em si
          byte[] c = Prop(inst, K_CONNECTED, out t);
          bool on = c != null && c.Length >= 1 && c[0] != 0;
          if (!on) continue;
          string name = Str(inst, K_FRIENDLY) ?? Str(inst, K_DESC) ?? "";
          devs.Add(new[] { mac, name.Replace("|", " ") });
        }
      }
      var seen = new HashSet<string>();
      foreach (var d in devs) {
        if (!seen.Add(d[0])) continue;
        int bat; if (!battery.TryGetValue(d[0], out bat)) bat = -1;
        string kind = System.Text.RegularExpressions.Regex.IsMatch(d[1], "controller|controle|gamepad|xbox|dualsense|dualshock|joy", System.Text.RegularExpressions.RegexOptions.IgnoreCase) ? "pad" : "audio";
        sb.Append(d[0]).Append('|').Append(d[1]).Append('|').Append(kind).Append('|').Append(bat).Append("|-1\n");
      }
      // Controles pelo XInput (sem fio): nível da bateria em 4 passos.
      try {
        for (uint i = 0; i < 4; i++) {
          XSTATE s;
          if (XInputGetState(i, out s) != 0) continue;
          XBATTERY xb;
          if (XInputGetBatteryInformation(i, 0, out xb) != 0) continue;
          if (xb.type == 0 || xb.type == 1) continue; // desconectado ou com fio: não tem o que avisar
          int lvl = xb.type == 0xFF ? -1 : xb.level;
          sb.Append("XINPUT").Append(i).Append("|Controle|pad|-1|").Append(lvl).Append('\n');
        }
      } catch { }
      return sb.ToString();
    }
  }
}
