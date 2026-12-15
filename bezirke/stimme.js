// Vorlesen mit einer guten Stimme. Dieselbe Datei liegt in karten/ und bezirke/ (bei Änderungen beide anpassen).
//
// Warum nicht einfach die erste Stimme der Sprache: iOS meldet zu jeder Sprache neben der normalen Stimme
// (Englisch: Daniel) auch alte Roboterstimmen (Eloquence: Eddy, Flo, Grandma, Grandpa, Reed, Rocko, Sandy,
// Shelley) und Spaßstimmen (Albert, Bubbles, Zarvox …), oft ganz vorne in der Liste. Die schließen wir aus
// und nehmen unter den übrigen die beste. Gibt es keine gute, bleibt die Standardstimme der Sprache.
// Am iPhone geladene „Premium“-Stimmen gibt Safari an Web-Apps nicht weiter, nur die vorinstallierten.
"use strict";
const Stimme = (() => {
  const da = typeof speechSynthesis !== "undefined";
  // Kurzname (vor der Klammer, klein) oder Ende der Kennung; Kennungen der Spaßstimmen heißen teils anders
  const SCHLECHT = new Set(["eddy", "flo", "grandma", "grandpa", "reed", "rocko", "sandy", "shelley",
    "albert", "bad news", "badnews", "bahh", "bells", "boing", "bubbles", "cellos", "good news", "goodnews",
    "jester", "hysterical", "organ", "pipe organ", "pipeorgan", "superstar", "princess", "trinoids", "whisper",
    "wobble", "deranged", "zarvox", "fred", "junior", "kathy", "ralph", "agnes", "bruce", "vicki", "victoria"]);
  // Bekannt gute Stimmen, die besseren zuerst (nur zum Entscheiden zwischen sonst gleich guten)
  const GUT = {
    en: ["serena", "kate", "daniel", "jamie", "oliver", "stephanie", "arthur", "martha",
      "ava", "samantha", "allison", "susan", "zoe", "evan", "nathan", "tom", "alex", "karen", "moira", "tessa"],
    de: ["anna", "helena", "petra", "markus", "yannick", "martin"],
    fr: ["audrey", "aurélie", "thomas", "amélie", "marie"],
    es: ["mónica", "monica", "marisol", "jorge", "paulina"],
    it: ["federica", "alice", "emma", "luca"],
  };
  const sprache = l => (l || "").replace(/_/g, "-").toLowerCase();

  // Punkte für eine Stimme; -1 = kommt nicht in Frage
  function punkte(v, lang) {
    const want = sprache(lang), vl = sprache(v.lang), basis = want.split("-")[0];
    if (!basis || vl.split("-")[0] !== basis) return -1;
    const name = (v.name || "").toLowerCase(), uri = (v.voiceURI || "").toLowerCase(), beides = name + " " + uri;
    const kurz = name.split(" (")[0].trim(), ende = uri.split(".").pop();
    if (uri.includes("eloquence") || SCHLECHT.has(kurz) || (uri.includes("speech.synthesis.voice.") && SCHLECHT.has(ende))) return -1;
    let p = 10;
    if (vl === want) p += 100;                                  // genau die Sprache (en-GB vor en-US)
    if (/premium/.test(beides)) p += 40;                        // nur wenn der Browser sie meldet
    else if (/enhanced|erweitert|natural|neural/.test(beides)) p += 30;
    else if (/super-?compact/.test(uri)) p -= 5;
    if (/google/.test(name)) p += 20;                           // Chrome/Android: klingen gut
    const gut = GUT[basis] || [], i = gut.indexOf(kurz);
    if (i >= 0) p += 10 - i / 10;
    return p;
  }

  let merk = {};
  function waehle(lang) {
    if (!da) return null;
    if (lang in merk) return merk[lang];
    const alle = speechSynthesis.getVoices() || [];
    let best = null, bp = -1;
    for (const v of alle) { const p = punkte(v, lang); if (p > bp) { best = v; bp = p; } }
    if (alle.length) merk[lang] = best;                         // leere Liste: iOS lädt noch, nicht merken
    return best;
  }

  function sprich(text, lang, rate = 0.9) {
    if (!da || !text) return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const v = waehle(lang);
      u.lang = v ? v.lang : lang; if (v) u.voice = v;
      u.rate = rate;
      speechSynthesis.speak(u);
    } catch (e) {}
  }

  if (da) {
    try { speechSynthesis.getVoices(); } catch (e) {}           // iOS lädt die Stimmen erst beim ersten Aufruf
    try { speechSynthesis.addEventListener("voiceschanged", () => { merk = {}; }); } catch (e) {}
  }
  return { sprich, waehle, punkte };
})();
