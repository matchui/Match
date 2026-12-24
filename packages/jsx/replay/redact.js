// Takes the personal details out of a recorded replay, on the phone, before anything is sent. docs/REPLAY.md
//
// It is written as a bundle so that both phones run this one file in the engine they have (packages/jsx/replay/embed.mjs
// copies it into MatchRedactor.swift and MatchRedactor.kt; no dollar sign may appear in it, which Kotlin would read).
//
// What a value was is replaced, what a screen depends on is kept: empty or not, how long, which script, how many
// digits, the same value in two places, and the words the screen's own code compares with. Anything it cannot
// recognise as harmless is masked, so a field nobody thought about is covered too.
(function () {
  "use strict";
  var END = "(?![^])";
  function re(s, flags) { return new RegExp("^(?:" + s + ")" + END, flags || ""); }
  var WORD = re("[@A-Za-z_][A-Za-z0-9_.:@-]{0,63}");
  var DATE = /^(\d{4})-(\d\d)-(\d\d)(?=T|\s|(?![^]))/;
  var LINK = /^[a-z][a-z0-9+.-]{1,15}:/i;
  var SECRET = { password: 1, passwd: 1, passcode: 1, pwd: 1, secret: 1, token: 1, otp: 1, pin: 1, cvv: 1, cvc: 1, iban: 1, ssn: 1, cookie: 1, jwt: 1, apikey: 1 };
  var WEEK = 7 * 86400;
  // A number is taken for a time only when its name says so and it lies between 2015 and 2035. A phone number or an
  // identity number may have as many digits.
  var TIMES = { at: 1, ms: 1, time: 1, timestamp: 1, ts: 1, date: 1, day: 1, since: 1, until: 1, start: 1, started: 1, end: 1, ended: 1, from: 1, to: 1, expires: 1, expiry: 1, created: 1, updated: 1, seen: 1, due: 1, now: 1 };
  // What JavaScript engines say when something throws.
  var ERRORS = new Set(("TypeError ReferenceError RangeError SyntaxError InternalError Error Cannot cannot read reading properties property of undefined null is not a an function object "
    + "evaluating the bundle ran for more than out memory stack overflow call Maximum size exceeded constructor iterable defined unexpected token in JSON at position set setting invalid value has no to convert symbol number string anonymous eval").split(" "));
  function words(name) {
    return String(name).replace(/([a-z0-9])([A-Z])/g, function (m, a, b) { return a + "_" + b; }).toLowerCase().split(/[^a-z0-9]+/);
  }
  // One letter for each script, so that a line breaks and measures as it did.
  var SCRIPTS = [[/\p{Script=Thai}/u, "\u0e01"], [/\p{Script=Han}/u, "\u5b57"], [/\p{Script=Hiragana}/u, "\u3042"],
    [/\p{Script=Katakana}/u, "\u30a2"], [/\p{Script=Hangul}/u, "\uac00"], [/\p{Script=Arabic}/u, "\u0639"], [/\p{Script=Hebrew}/u, "\u05d0"],
    [/\p{Script=Devanagari}/u, "\u0915"], [/\p{Script=Cyrillic}/u, "\u0445"], [/\p{Script=Greek}/u, "\u03c7"]];

  function redactor(code, keep, weeks) {
    var said = new Set();    // words the screen's code has in quotes: "recording", "share.sheet"
    var names = new Set();   // every name in it: the fields it reads
    code.replace(/"([^"\\\n]{1,64})"|'([^'\\\n]{1,64})'/g, function (m, a, b) { var s = a || b; if (WORD.test(s)) said.add(s); return m; });
    (code.match(/[A-Za-z_][A-Za-z0-9_]*/g) || []).forEach(function (w) { names.add(w); });
    var kept = new Set(keep || []);
    var masks = new Map();   // what was -> what stands for it; the same everywhere in one replay
    var used = new Set();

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

    var turns = new Map();
    function fresh(was, make, family) {
      var key = typeof was + ":" + was;
      if (masks.has(key)) return masks.get(key);
      var n = turns.get(family) || 0, out;
      do out = make(n++); while (used.has(typeof out + ":" + out) || said.has(out));
      turns.set(family, n);
      used.add(typeof out + ":" + out);
      masks.set(key, out);
      return out;
    }

    /** A date moves by the same whole number of weeks as every other: weekdays and distances stay. */
    function date(m, s) {
      var t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
      return isNaN(t) ? null : new Date(t - weeks * WEEK * 1000).toISOString().slice(0, 10) + s.slice(10).replace(/\d/g, "0");
    }

    function string(s) {
      if (s === "" || said.has(s) || s === "true" || s === "false" || s === "null") return s;
      if (/^[+-]?\d+(\.\d+)?(?![^])/.test(s) && String(Number(s)) === s) return String(number(Number(s)));
      var d = DATE.exec(s);
      if (d) {
        // A date far from today is a birthday, not a moment in the app.
        var moved = +d[1] >= 2015 && +d[1] <= 2035 ? date(d, s) : null;
        return moved || fresh(s, function (n) { return new Date(n * 86400000).toISOString().slice(0, 10) + s.slice(10).replace(/\d/g, "0"); }, "date");
      }
      if (LINK.test(s) && !/\s/.test(s)) {
        return fresh(s, function (n) { return "https://example.com/" + n; }, "link");
      }
      var f = shape(s);
      return fresh(s, function (n) { return nth(f, n); }, "s" + f);
    }

    function number(n, name) {
      if (!isFinite(n)) return n;
      var a = Math.abs(n), whole = Math.floor(a) === a;
      if (whole && a <= 20) return n;                                    // counts, places in a list, states
      if (name !== undefined && words(name).some(function (w) { return TIMES[w] === 1; })) {
        if (a >= 1.42e9 && a < 2.06e9) return Math.floor(n) - weeks * WEEK;
        if (a >= 1.42e12 && a < 2.06e12) return Math.floor(n) - weeks * WEEK * 1000;
      }
      if (a >= 1e15) return 1e15;
      // As many digits before the point as it had, and as many after it, up to six.
      var text = String(Number(a.toFixed(6)));
      if (text.indexOf("e") >= 0) return 0;
      var dot = text.indexOf("."), digits = dot < 0 ? text.length : dot, places = dot < 0 ? 0 : text.length - dot - 1;
      var step = Math.pow(10, -places), low = a < 1 ? 0 : Math.pow(10, digits - 1);
      return fresh(n, function (i) { return (n < 0 ? -1 : 1) * Number((low + (i + 1) * step).toFixed(places)); }, "n" + (n < 0) + digits + "." + places);
    }

    function secret(name) { return words(name).some(function (w) { return SECRET[w] === 1; }); }

    function value(v, name) {
      if (v === null || typeof v === "boolean") return v;
      if (name !== undefined && secret(name)) return typeof v === "string" ? (v ? "********" : "") : typeof v === "number" ? 0 : null;
      if (typeof v === "string" || typeof v === "number") {
        if (name !== undefined && kept.has(name)) return v;
        return typeof v === "string" ? string(v) : number(v, name);
      }
      if (Array.isArray(v)) return v.map(function (x) { return value(x, name); });
      var out = {};
      Object.keys(v).forEach(function (k) { out[names.has(k) || said.has(k) ? k : string(k)] = value(v[k], k); });
      return out;
    }

    /** What was, longest first, of the values that are part of `s`. */
    function inside(s) {
      var found = [];
      masks.forEach(function (mask, key) {
        var was = key.slice(key.indexOf(":") + 1);
        if (was.length >= 3 && s.indexOf(was) >= 0) found.push([was, String(mask)]);
      });
      return found.sort(function (a, b) { return b[0].length - a[0].length; });
    }

    /** Text the screen made of several pieces, such as an action named after a row ("@row-<id>"): each piece is masked
     *  as it was elsewhere, and the names in the screen's own code stay. Never for what a person wrote. */
    function pieces(s, also) {
      if (s === "" || said.has(s)) return s;
      var found = inside(s);
      function rest(t, i) {
        if (i < found.length) return t.split(found[i][0]).map(function (p) { return rest(p, i + 1); }).join(found[i][1]);
        return t.replace(/[A-Za-z0-9_\u0080-\uffff]+/g, function (w) {
          return names.has(w) || (also && also.has(w)) || /^\d\d?(?![^])/.test(w) || (also && /^\d+(?![^])/.test(w) && +w < 1e5) ? w : string(w);
        });
      }
      return rest(s, 0);
    }

    function json(text, name) {
      var v;
      try { v = JSON.parse(text); } catch (e) { return undefined; }
      return { v: value(v, name) };
    }

    function config(key, text) {
      if (key === "env" || key === "viewport" || key === "locale") return JSON.parse(text);   // the phone's screen and language
      var v = JSON.parse(text);
      if (key === "host" && v && typeof v === "object") {                              // what the app can do; only the subject is anyone's
        if (v.subject !== undefined) v.subject = value(v.subject);
        return v;
      }
      return value(v, key);
    }

    function step(s) {
      switch (s[0]) {
        case "config": return ["config", s[1], config(s[1], s[2])];
        case "facts": return ["facts", value(JSON.parse(s[1]))];
        case "event":
          var e = JSON.parse(s[1]), id = e && e.id, out = value(e);
          if (e && e.e === "@reply") out.id = id;                                      // the number of a request, which the answer has to match
          return ["event", out];
        case "tap":
          var arg = s[2] || "", action = pieces(s[1]);
          if (secret(s[1])) return ["tap", action, arg ? "********" : ""];
          if (/^[[{"]/.test(arg)) { var o = json(arg); if (o) return ["tap", action, JSON.stringify(o.v)]; }
          // An argument is a value the screen gave the row, or what a person typed. Only the first may be made of pieces.
          return ["tap", action, !/\s/.test(arg) && !masks.has("string:" + arg) && inside(arg).length && arg.length < 200 ? pieces(arg) : string(arg)];
        case "advance": return ["advance", s[1]];
      }
      return null;
    }

    return { step: step, message: function (m) { return m ? pieces(String(m).slice(0, 600), ERRORS) : null; } };
  }

  function fingerprint(code) {
    var h = 2166136261;
    for (var i = 0; i < code.length; i++) { h ^= code.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(16);
  }

  /** `{id, part, code, steps, cut, error, keep, weeks}` as recorded -> the replay as it may be sent. */
  function redact(tape) {
    var r = redactor(tape.code, tape.keep, tape.weeks);
    var steps = [], lost = false;
    tape.steps.forEach(function (s) {
      try { var out = r.step(s); if (out) steps.push(out); } catch (e) { lost = true; }   // never the original instead
    });
    var built = /^\/\*match-built:(\d+)\*\//.exec(tape.code);
    return { v: 1, screen: tape.id, part: tape.part || "", built: built ? Number(built[1]) : 0, bundle: fingerprint(tape.code),
      cut: !!tape.cut || lost, error: r.message(tape.error), steps: steps };
  }

  globalThis.__matchBundle = { id: "match_redactor", createSession: function () {
    var none = function () { return false; };
    return { screenJson: function (tape) { return tape ? JSON.stringify(redact(JSON.parse(tape))) : "null"; },
      update: none, tap: none, setConfig: none, event: none, commandsJson: function () { return "[]"; } };
  } };
})();
