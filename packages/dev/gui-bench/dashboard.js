// Startup and idle workload only. build.sh prepends the upstream NSH data module.
// Return Match wire nodes directly over JavaScriptCore, as a compiled screen does.
const ink = '#111827', muted = '#6b7280', white = '#ffffff', blue = '#4f46e5'
const text = (v, sz = 14, color = ink, style = {}) => ({ t: 'text', v, sz, color, ml: 1, ...style })
const stack = (c, style = {}) => ({ t: 'stack', c, ...style })
const row = (c, style = {}) => ({ t: 'row', c, va: 'center', ...style })
const block = (w, h, bg, r = 0) => stack([], { w, h, bg, r })
const pill = (label, bg, color) => stack([text(label, 12, color, { wt: 'semibold' })], { bg, px: 10, h: 22, r: 11, align: 'center' })
const card = { bg: white, r: 12, pad: 16 }
function ordersHead() {
  return row(COLUMNS.map((label, i) => text(label, 12, muted, {
    wt: 'semibold', ...[{ w: 116 }, { w: 300 }, { w: 160 }, { flex: 1 }, { w: 120, align: 'trailing' }][i],
  })), { h: 44, fill: true, px: 24, bg: '#f9fafb' })
}
function orderRow(o) {
  const status = STATUSES[o.status]
  return row([
    text(o.numberText, 14, muted, { w: 116 }),
    row([stack([text(o.initials, 11, white)], { w: 28, h: 28, align: 'center', bg: o.avatar, r: 14 }),
      text(o.customer)], { gap: 12, w: 300 }),
    row([pill(status.label, status.background, status.color)], { w: 160 }),
    stack([stack([block(1.2 * o.progress, 6, blue, 3)], { bg: '#e5e7eb', r: 3, w: 120, align: 'leading' })], { flex: 1, align: 'leading' }),
    text(o.amount, 14, ink, { w: 120, align: 'trailing', wt: 'semibold' }),
  ], { id: String(o.id), h: 52, px: 24, fill: true, bg: white })
}
function summary() {
  const metrics = KPIS.map(k => stack([
    text(k.label, 13, muted), row([text(k.value, 22), pill(k.delta, k.up ? '#dcfce7' : '#fee2e2', k.up ? '#166534' : '#991b1b')], { gap: 8 }),
    row(k.spark.map(h => block(9, h, '#c7d2fe', 2)), { gap: 4, va: 'bottom' }),
  ], { ...card, gap: 6, flex: 1 }))
  const chart = stack([
    row([text(texts.chartTitle, 18), ...SEGMENTS.map(s => pill(s, '#f3f4f6', ink))], { gap: 12 }),
    row(Array.from({ length: CHART_BARS }, (_, i) => block(16, barHeight(0, i), blue, 3)), { h: 228, gap: 9, va: 'bottom' }),
  ], { ...card, flex: 1, h: 320, gap: 12 })
  const filters = stack([text(texts.filtersTitle, 18),
    ...STATUSES.map(s => row([block(16, 16, blue, 4), text(s.label)], { gap: 10 })),
    text(texts.compareLabel), row([text(texts.resetLabel), pill(texts.applyLabel, blue, white)], { gap: 24 }),
  ], { ...card, w: 260, h: 320, gap: 20 })
  return stack([row(metrics, { gap: 16 }), row([chart, filters], { gap: 16 })], { gap: 16, h: 480 })
}
function sidebar() {
  return stack([row([block(28, 28, '#6366f1', 8), text(texts.appName, 18, white)], { gap: 8, h: 64 }),
    ...NAV_ITEMS.map((name, i) => row([block(18, 18, '#818cf8', 4), text(name, 14, white),
      ...(i === BADGE_ITEM ? [pill(String(BADGE_COUNT), '#ef4444', white)] : [])], { h: 44, gap: 12 })),
    stack([]), text(texts.userName, 14, white), text(texts.userRole, 12, '#9ca3af'),
  ], { h: 800, fill: true, pad: 16, bg: ink })
}
function topbar() {
  return row([text(NAV_ITEMS[0], 20), stack([]),
    stack([text(texts.searchPlaceholder, 14, muted)], { w: 280, h: 38, px: 12, bg: '#f9fafb', r: 6 }),
    text(texts.liveLabel), block(36, 20, '#d1d5db', 10), pill(texts.exportLabel, blue, white),
  ], { h: 64, px: 24, gap: 16, fill: true, bg: white })
}
globalThis.__matchBundle = {
  id: 'dashboard',
  createSession() {
    let data, start, end
    return {
      update(json) {
        const f = JSON.parse(json)
        if (f.start !== undefined) { start = f.start; end = f.end }
        else data = f.list ? { indices: listOrder(f.rows, false) } : {
          orders: Array.from({ length: f.rows }, (_, i) => order(i)),
          messages: Array.from({ length: f.rows }, (_, i) => message(i)),
        }
        return true
      },
      screenObject(part) {
        let body
        switch (part) {
          case 'sidebar': body = [sidebar()]; break
          case 'header': body = [data.indices ? ordersHead() : topbar()]; break
          case 'summary': body = [summary(), ordersHead()]; break
          case 'rows':
            body = []
            for (let i = start; i < end; i++) {
              body.push(orderRow(data.indices ? order(data.indices[i]) : data.orders[i]))
            }
            break
          default: throw Error('unknown part ' + part)
        }
        return { v: 1, lead: null, peek: [], body, foot: [] }
      },
    }
  },
}
