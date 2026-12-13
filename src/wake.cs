// Chamar o bichinho pelo nome: o reconhecimento de voz do próprio Windows (funciona sem internet)
// fica atento só ao nome dele. Nada é gravado nem enviado: quando ele ouve o nome, a Ilha começa a
// ouvir de verdade (aí sim, o pedido vai para o Gemini).
// Para não confundir qualquer palavra com o nome, a gramática tem também palavras "distração":
// se o Windows achar que você disse uma delas, nada acontece.
using System;
using System.Collections.Concurrent;
using System.Globalization;
using System.Speech.Recognition;

namespace IlhaWake {
  public static class Wake {
    static SpeechRecognitionEngine eng;
    static readonly ConcurrentQueue<string> heard = new ConcurrentQueue<string>();
    static bool running;
    static double minConf = 0.6;
    static string[] wakeWords = new string[0];

    public static string Start(string words, string distract, double conf) {
      try {
        minConf = conf;
        wakeWords = words.ToLowerInvariant().Split('|');
        if (eng == null) {
          RecognizerInfo pick = null;
          foreach (var r in SpeechRecognitionEngine.InstalledRecognizers()) if (r.Culture.Name == "pt-BR") pick = r;
          if (pick == null) foreach (var r in SpeechRecognitionEngine.InstalledRecognizers()) { pick = r; break; }
          if (pick == null) return "none";
          eng = new SpeechRecognitionEngine(pick);
          eng.SetInputToDefaultAudioDevice();
          eng.SpeechRecognized += (s, e) => {
            if (e.Result == null) return;
            string t = e.Result.Text.ToLowerInvariant();
            if (Array.IndexOf(wakeWords, t) < 0) return; // foi uma palavra "distração"
            if (e.Result.Confidence < minConf) return;
            heard.Enqueue(t + "|" + e.Result.Confidence.ToString("0.00", CultureInfo.InvariantCulture));
          };
        }
        if (running) { eng.RecognizeAsyncCancel(); running = false; System.Threading.Thread.Sleep(80); }
        eng.UnloadAllGrammars();
        var all = new Choices();
        foreach (var w in words.Split('|')) if (w.Length > 0) all.Add(w);
        foreach (var w in distract.Split('|')) if (w.Length > 0) all.Add(w);
        var gb = new GrammarBuilder(all);
        gb.Culture = eng.RecognizerInfo.Culture;
        eng.LoadGrammar(new Grammar(gb));
        eng.RecognizeAsync(RecognizeMode.Multiple);
        running = true;
        return eng.RecognizerInfo.Culture.Name;
      } catch (Exception ex) {
        return "error:" + ex.Message.Replace('\n', ' ').Replace('"', '\'');
      }
    }

    public static void Stop() {
      try { if (eng != null && running) { eng.RecognizeAsyncCancel(); running = false; } } catch { }
    }

    public static string Take() {
      string s;
      return heard.TryDequeue(out s) ? s : null;
    }

    // Só para testes: reconhece um arquivo .wav em vez do microfone.
    public static string TestFile(string wav, string words, string distract) {
      try {
        RecognizerInfo pick = null;
        foreach (var r in SpeechRecognitionEngine.InstalledRecognizers()) if (r.Culture.Name == "pt-BR") pick = r;
        if (pick == null) foreach (var r in SpeechRecognitionEngine.InstalledRecognizers()) { pick = r; break; }
        using (var e2 = new SpeechRecognitionEngine(pick)) {
          var all = new Choices();
          foreach (var w in words.Split('|')) if (w.Length > 0) all.Add(w);
          foreach (var w in distract.Split('|')) if (w.Length > 0) all.Add(w);
          var gb = new GrammarBuilder(all); gb.Culture = pick.Culture;
          e2.LoadGrammar(new Grammar(gb));
          e2.SetInputToWaveFile(wav);
          var res = e2.Recognize();
          return res == null ? "(nada)" : res.Text + "|" + res.Confidence.ToString("0.00", CultureInfo.InvariantCulture);
        }
      } catch (Exception ex) { return "error:" + ex.Message; }
    }
  }
}
