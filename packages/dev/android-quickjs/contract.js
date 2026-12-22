// The screen Main.kt's contract tests drive: each part is one question. ES2019 and not "use strict", so that the mode
// the host compiles in shows.
(function () {
  var facts = {}, log = [], commands = [], timer = -1
  function emit(c) { commands.push({ c: c }) }
  function deep(n) { return n ? 1 + deep(n - 1) : 0 }
  var session = {
    setConfig: function (k, v) { if (k === 'throw') throw new Error('config ' + v); log.push(k + '=' + v); return true },
    update: function (json) { facts = JSON.parse(json); return true },
    screenJson: function (part) {
      switch (part) {
        case '': return JSON.stringify(facts)
        case 'emoji': return '🥾 山 ไทย é \u2028|'
        case 'echo': return facts.text
        case 'length': return String(facts.text.length)
        case 'surrogate': return '\ud83e'
        case 'log': return log.join(',')
        case 'strict': return String((function () { return this === undefined })())
        case 'number': return 7
        case 'throw': return namedFunction()
        case 'throwString': throw 'just words 🥾'
        case 'throwNull': throw null
        case 'throwEvil': throw { get message() { throw new Error('no') }, get stack() { throw new Error('no') } }
        case 'forever': return (function f() { return f() + 1 })()
        case 'deep': return String(deep(200))
        case 'depth': var n = 0; try { (function f() { n++; f() })() } catch (e) {} return String(n)
        case 'depthMap': var m = 0; try { (function f() { m++; [1].map(f) })() } catch (e) {} return String(m)
        case 'big': return new Array(200001).join('ab🥾')
      }
      return 'part ' + part
    },
    tap: function (action, arg) {
      switch (action) {
        case 'true': return true
        case 'one': return 1
        case 'nothing': return
        case 'arg': log.push(arg); return true
        case 'emit': emit(arg); return true
        case 'timer': timer = JSON.parse(arg); return true
        case 'throw': throw new TypeError('tap ' + arg)
        case 'then':
          Promise.resolve(1).then(function (v) { log.push('a' + v); return Promise.resolve(2) }).then(function (v) { log.push('b' + v); emit('later') })
          log.push('sync')
          return true
        case 'all':
          Promise.all([1, Promise.resolve(2), new Promise(function (r) { r(3) })]).then(function (l) { log.push(l.join('+')) })
          Promise.race([new Promise(function () {}), Promise.resolve('race')]).then(function (v) { log.push(v) })
          Promise.allSettled([Promise.reject(new Error('x')), 1]).then(function (l) { log.push(l[0].status + '/' + l[1].status) })
          return true
        case 'reject':
          Promise.reject(new Error('lost'))
          Promise.resolve().then(function () { throw new Error('in then') }).catch(function (e) { log.push('caught ' + e.message) }).finally(function () { log.push('finally') })
          return true
        case 'thenThrow':
          Promise.resolve().then(function () { log.push('ran') })
          throw new Error('after queueing')
        case 'endless': (function again() { facts.turns = (facts.turns || 0) + 1; Promise.resolve().then(again) })(); return true
        case 'await':
          ;(async function () {
            log.push('start')
            log.push('got ' + await Promise.resolve('🥾'))
            try { await Promise.reject(new Error('no')) } catch (e) { log.push('caught ' + e.message) }
            for await (var x of [Promise.resolve(1), 2]) log.push('of' + x)
            emit('awaited')
          })()
          return true
      }
      return false
    },
    event: function (json) {
      var e = JSON.parse(json)
      if (e.wait) { var done; new Promise(function (r) { done = r }).then(function (v) { log.push('reply ' + v) }); session.reply = done; return false }
      if (e.reply) { session.reply(e.reply); return true }
      return e.answer
    },
    advance: function (ms) { log.push(typeof ms + ms); return ms > 10 },
    nextTimerMs: function () { return timer },
    commandsJson: function () { var out = JSON.stringify(commands); commands = []; return out },
  }
  function namedFunction() { throw new Error('screen 🥾 broke') }
  globalThis.__matchBundle = { id: 'contract', theme: { light: { tint: '#0a0' }, name: 'ธีม 🎨' }, createSession: function () { return session } }
})()
