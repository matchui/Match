// Takes the personal details out of a recorded replay, on the phone, before anything is sent. docs/REPLAY.md
//
// It is written as a bundle so that both phones run this one file in the engine they have (packages/jsx/replay/embed.mjs
// copies it into MatchRedactor.swift and MatchRedactor.kt; no dollar sign may appear in it, which Kotlin would read).
//
// Every value is masked: text, numbers, yes and no, dates, links. It does not try to tell which ones are harmless. What
// stays is the shape: which fields there are, how long a list or a text is, and the same text in two places. The person
// can choose to send the values too (`state`); then only what is named like a password is masked.
(function () {
  "use strict";
  var END = "(?![^])";
  var WORD = new RegExp("^[@A-Za-z_][A-Za-z0-9_.:@-]{0,63}" + END);
  // The whole text has to be a date. Words after one are words.
  var DATE = new RegExp("^\\d{4}-\\d\\d-\\d\\d([T ]\\d\\d:\\d\\d(:\\d\\d([.,]\\d{1,9})?)?(Z|[+-]\\d\\d:?\\d\\d)?)?" + END);
  var LINK = new RegExp("^[a-z][a-z0-9+.-]{1,15}:[^\\s]+" + END, "i");
  var SECRET = new Set("password passwd passcode passphrase pwd secret token otp pin cvv cvc iban ssn cookie jwt apikey credential credentials authorization bearer".split(" "));
  // What JavaScript engines say when something throws.
  var ERRORS = new Set(("TypeError ReferenceError RangeError SyntaxError InternalError Error Cannot cannot read reading properties property of undefined null is not a an function object "
    + "evaluating the bundle ran for more than out memory stack overflow call Maximum size exceeded constructor iterable defined unexpected token in JSON at position set setting invalid value has no to convert symbol number string anonymous eval").split(" "));
  // One letter for each script, so that a line breaks and measures as it did.
  var SCRIPTS = [[/\p{Script=Thai}/u, "\u0e01"], [/\p{Script=Han}/u, "\u5b57"], [/\p{Script=Hiragana}/u, "\u3042"],
    [/\p{Script=Katakana}/u, "\u30a2"], [/\p{Script=Hangul}/u, "\uac00"], [/\p{Script=Arabic}/u, "\u0639"], [/\p{Script=Hebrew}/u, "\u05d0"],
    [/\p{Script=Devanagari}/u, "\u0915"], [/\p{Script=Cyrillic}/u, "\u0445"], [/\p{Script=Greek}/u, "\u03c7"]];

  function words(name) {
    return String(name).replace(/([a-z0-9])([A-Z])/g, function (m, a, b) { return a + "_" + b; }).toLowerCase().split(/[^a-z0-9]+/);
  }
  /** apiKey, api_key and api-key are one name. */
  function secret(name) {
    var w = words(name);
    return w.some(function (x, i) { return SECRET.has(x) || SECRET.has(x + (w[i + 1] || "")); });
  }
  function hidden(v) { return typeof v === "string" ? (v ? "********" : "") : typeof v === "number" ? 0 : null; }

  /** As long, in the same script, with nothing in it. */
  function shape(s) {
    var out = "";
    for (var ch of s) {
      if (ch >= "0" && ch <= "9") out += "0";
      else if (ch >= "a" && ch <= "z") out += "x";
      else if (ch >= "A" && ch <= "Z") out += "X";
      else if (ch <= "\u007f") out += ch;
      else if (/\p{L}/u.test(ch)) {
        var hit = SCRIPTS.find(function (r) { return r[0].test(ch); });
        out += hit ? hit[1] : ch.toLowerCase() === ch ? "x" : "X";
      }
      else if (/\p{Extended_Pictographic}/u.test(ch)) out += "\ud83d\ude42";
      else if (/\p{N}/u.test(ch)) out += "0";
      else if (/\p{P}|\s/u.test(ch)) out += ch;
      // marks, joiners and the rest go: without their letter they mean nothing
    }
    return out;
  }

  /** The n-th mask of one shape: counts in its letters and digits, from the end. */
  function nth(s, n) {
    var a = s.split("");
    for (var i = a.length - 1; i >= 0 && n > 0; i--) {
      var set = a[i] === "x" ? "xabcdefghijklmnopqrstuvwyz" : a[i] === "X" ? "XABCDEFGHIJKLMNOPQRSTUVWYZ" : a[i] === "0" ? "0123456789" : "";
      if (!set) continue;
      a[i] = set[n % set.length];
      n = Math.floor(n / set.length);
    }
    return a.join("") + (n > 0 ? "~" + n : "");
  }

  /** Everything masked. */
  function masker(code) {
    var said = new Set();    // words the screen's code has in quotes: "place.found", "@row"
    var names = new Set();   // every name in it: the fields it reads
    code.replace(/"([^"\\\n]{1,64})"|'([^'\\\n]{1,64})'/g, function (m, a, b) { var s = a || b; if (WORD.test(s)) said.add(s); return m; });
    (code.match(/[A-Za-z_][A-Za-z0-9_]*/g) || []).forEach(function (w) { names.add(w); });
    var masks = new Map();   // what was -> what stands for it; the same everywhere in one replay
    var used = new Set();
    var turns = new Map();

    function fresh(was, make, family) {
      var n = turns.get(family) || 0, out;
      do out = make(n++); while (used.has(out));
      turns.set(family, n);
      used.add(out);
      masks.set(was, out);
      return out;
    }
    /** Text the screen was given: a row that is tapped later is found by it. */
    function string(s) {
      if (s === "") return s;
      if (masks.has(s)) return masks.get(s);
      if (DATE.test(s)) return "2000-01-01" + s.slice(10).replace(/\d/g, "0");
      if (/^\d{0,2}(?![^])/.test(s)) return shape(s);                                // a digit of a code: not even which ones are the same
      if (LINK.test(s)) return fresh(s, function (n) { return "https://example.com/" + n; }, "link");
      var f = shape(s);
      return fresh(s, function (n) { return nth(f, n); }, "s" + f);
    }
    function known(w) { return names.has(w) && !/\d/.test(w); }

    function value(v, name) {
      if (v === null) return v;
      if (name !== undefined && secret(name)) return hidden(v);
      if (typeof v === "string") return string(v);
      if (typeof v === "number") return 0;
      if (typeof v === "boolean") return false;
      if (Array.isArray(v)) return v.map(function (x) { return value(x, name); });
      var out = {};
      Object.keys(v).forEach(function (k) { out[known(k) || said.has(k) ? k : string(k)] = value(v[k], k); });
      return out;
    }

    /** What the app put together, such as an action named after a row ("@row-<id>") or an error: values from the facts are
     *  masked as they were there, and only words of the screen's own code stay. Never for what a person wrote. */
    function pieces(s, also) {
      var found = [];
      masks.forEach(function (mask, was) { if (was.length >= 3 && s.indexOf(was) >= 0) found.push([was, mask]); });
      found.sort(function (a, b) { return b[0].length - a[0].length; });
      function rest(t, i) {
        if (i < found.length) return t.split(found[i][0]).map(function (p) { return rest(p, i + 1); }).join(found[i][1]);
        return t.replace(/[A-Za-z0-9_\u0080-\uffff]+/g, function (w) { return known(w) || (also && also.has(w)) ? w : shape(w); });
      }
      return rest(s, 0);
    }

    return {
      value: value,
      event: function (e) {
        var out = value(e);
        if (e && typeof e.e === "string" && (said.has(e.e) || e.e === "@reply")) out.e = e.e;
        if (e && e.e === "@reply") { out.id = /^[a-z]{0,3}\d{1,9}(?![^])/.test(e.id) ? e.id : null; out.ok = e.ok === true; }   // which request it answers
        return out;
      },
      action: function (a) { return pieces(a); },
      arg: function (s) { return masks.has(s) ? masks.get(s) : shape(s); },
      message: function (m) { return pieces(m, ERRORS); },
    };
  }

  /** The values as they were, because the person chose to send them; a password is still a password. */
  function open() {
    function value(v, name) {
      if (v === null) return v;
      if (name !== undefined && secret(name)) return hidden(v);
      if (typeof v !== "object") return v;
      if (Array.isArray(v)) return v.map(function (x) { return value(x, name); });
      var out = {};
      Object.keys(v).forEach(function (k) { out[k] = value(v[k], k); });
      return out;
    }
    function same(s) { return s; }
    return { value: value, event: function (e) { return value(e); }, action: same, arg: same, message: same };
  }

  function step(s, m) {
    switch (s[0]) {
      case "config":
        var v = JSON.parse(s[2]);
        if (s[1] === "env" || s[1] === "viewport" || s[1] === "locale") return ["config", s[1], v];   // the phone's screen and language
        if (s[1] === "host" && v && typeof v === "object") {                                          // what the app can do; only the subject is anyone's
          if (v.subject !== undefined) v.subject = m.value(v.subject);
          return ["config", "host", v];
        }
        return ["config", s[1], m.value(v, s[1])];
      case "facts": return ["facts", m.value(JSON.parse(s[1]))];
      case "event": return ["event", m.event(JSON.parse(s[1]))];
      case "tap":
        var arg = s[2] || "", action = m.action(s[1]), o;
        if (secret(s[1])) return ["tap", action.replace(/\d/g, "0"), hidden(arg)];   // "@pin-4" says it too
        if (/^[[{"]/.test(arg)) {
          try { o = { v: JSON.parse(arg) }; } catch (e) { o = null; }
          if (o) return ["tap", action, JSON.stringify(m.value(o.v))];
        }
        return ["tap", action, m.arg(arg)];
      case "advance": return ["advance", s[1]];
    }
    return null;
  }

  function fingerprint(code) {
    var h = 2166136261;
    for (var i = 0; i < code.length; i++) { h ^= code.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(16);
  }

  /** `{id, part, code, steps, cut, error, state}` as recorded -> the replay as it may be sent. Only `state: true` sends values. */
  function redact(tape) {
    var masked = tape.state !== true;
    var m = masked ? masker(tape.code) : open();
    var steps = [], lost = false;
    tape.steps.forEach(function (s) {
      try { var out = step(s, m); if (out) steps.push(out); } catch (e) { lost = true; }   // never the original instead
    });
    var built = /^\/\*match-built:(\d+)\*\//.exec(tape.code);
    return { v: 1, masked: masked, screen: tape.id, part: tape.part || "", built: built ? Number(built[1]) : 0, bundle: fingerprint(tape.code),
      cut: !!tape.cut || lost, error: tape.error ? m.message(String(tape.error).slice(0, 600)) : null, steps: steps };
  }

  globalThis.__matchBundle = { id: "match_redactor", createSession: function () {
    var none = function () { return false; };
    return { screenJson: function (tape) { return tape ? JSON.stringify(redact(JSON.parse(tape))) : "null"; },
      update: none, tap: none, setConfig: none, event: none, commandsJson: function () { return "[]"; } };
  } };
})();
