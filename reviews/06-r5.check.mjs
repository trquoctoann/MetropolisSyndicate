import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { WebSessionStore } from '../node/web-session.ts'
import { startWebServer } from '../node/web-server.ts'

const client = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8')

function table(store, count, finish = false) {
  const seats = ['Alice', 'Bob', 'Clara', 'Devon', 'Erin', 'Frank'].slice(0, count)
    .map((name, i) => ({ id: 'p' + (i + 1), name, kind: 'human' }))
  const { gameId } = store.createSession({ seed: 'r5-table-' + count, seats, hotseatPrivacy: true })
  const view = () => store.getViewerPayload(gameId, 'p1')
  function advance() {
    for (const { id } of seats) store.setReady(gameId, id, true)
    const r = store.advanceStage(gameId)
    assert.equal(r.ok, true, JSON.stringify(r.error))
  }
  for (let i = 0; i < count; i++) advance()
  assert.equal(view().clock.stage, 'phase2_negotiation')
  if (finish) {
    const tileIndex = view().publicState.tiles.find(t => t.ownerCEO === 'p1').index
    const build = store.submitPlayerCommand(gameId, 'p1', {
      type: 'submit_construction', playerId: 'p1', tileIndex, action: 'build', buildingType: 'I'
    })
    assert.equal(build.ok, true)
    for (let i = 0; i < 60 && view().clock.stage !== 'game_over'; i++) advance()
    assert.equal(view().clock.stage, 'game_over')
  }
  return gameId
}

// Use the complete client including its boot sequence. Only the DOM, download
// destination and wall clock are simulated. The session store and HTTP routes are real.
async function play(counts, run) {
  const store = new WebSessionStore({ nowFn: () => 0 })
  const ids = counts.map(([count, finish]) => table(store, count, finish))
  const server = await startWebServer({ store, port: 0, host: '127.0.0.1' })
  const nodes = new Map(), files = [], requests = [], gates = []
  let next, blob, roster = Promise.withResolvers()
  function element(id) {
    const classes = new Set()
    return {
      events: {}, style: {}, dataset: {}, children: [], value: '', disabled: false,
      set innerHTML(s) {
        this.html = s
        this.children = []
        if (id === 'active-sessions-list') roster.resolve()
      },
      get innerHTML() { return this.html ?? '' },
      classList: {
        add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c),
        toggle: (c, yes = !classes.has(c)) => yes ? classes.add(c) : classes.delete(c)
      },
      insertBefore() {}, remove() {}, querySelectorAll() { return [] },
      appendChild(child) { this.children.push(child) },
      replaceChildren(...children) { this.children = children },
      addEventListener(type, listener) { this.events[type] = listener },
      click() { if (id === 'a') files.push({ name: this.download, blob }) }
    }
  }
  function el(id) {
    if (!nodes.has(id)) nodes.set(id, element(id))
    return nodes.get(id)
  }
  for (const id of ['game-view', 'privacy-curtain', 'replay-modal']) el(id).classList.add('hidden')
  const visible = id => !el(id).classList.contains('hidden')
  const click = (id, dataset = {}) => el(id).events.click({ target: { closest: () => ({ dataset }) } })
  async function lobby(id = 'btn-back-lobby') {
    roster = Promise.withResolvers()
    await click(id)
    await roster.promise
    assert.ok(visible('setup-view'))
  }
  async function open(gameId, viewer = 'p1') {
    assert.ok(el('active-sessions-list').innerHTML.includes(gameId))
    el('.session-seat-select[data-game-id="' + gameId + '"]').value = viewer
    await click('active-sessions-list', { gameId })
  }
  function delay() {
    const gate = { start: Promise.withResolvers(), end: Promise.withResolvers() }
    gates.push(gate)
    next = gate
    return { started: gate.start.promise, finish: gate.end.resolve }
  }
  const context = {
    document: { getElementById: el, querySelector: el, querySelectorAll: () => [], createElement: element },
    CSS: { escape: s => s }, Blob, setTimeout() {}, setInterval() {},
    URL: { createObjectURL(b) { blob = b; return 'blob:review' }, revokeObjectURL() {} },
    async fetch(path, opts) {
      const gate = next
      next = null
      requests.push(path)
      const response = await fetch(server.url + path, opts)
      if (gate) {
        gate.start.resolve()
        await gate.end.promise
      }
      return response
    }
  }
  try {
    vm.runInNewContext(client, context)
    await roster.promise
    const reveal = () => click('btn-reveal-curtain')
    await run({ ids, store, el, open, click, lobby, reveal, delay, files, visible, requests })
  } finally {
    for (const gate of gates) gate.end.resolve()
    await server.close()
  }
}

for (const first of ['cancelled', 'current']) {
  test('W6-R2e · overlapping re-entry, ' + first + ' desk completes first', { timeout: 15000 }, () =>
    play([[4], [6]], async ({ ids: [a, b], open, click, el, lobby, reveal, delay, visible, requests, store }) => {
      await open(a, 'p2')
      assert.match(el('curtain-player-name').textContent, /Bob/)
      const old = delay()
      const leave = reveal()
      await old.started
      await lobby('btn-cancel-curtain')
      await open(b, 'p6')
      assert.match(el('curtain-player-name').textContent, /Frank/)
      const current = delay()
      const enter = reveal()
      await current.started
      if (first === 'cancelled') {
        old.finish()
        await leave
      }
      assert.ok(visible('privacy-curtain'))
      assert.equal(el('btn-reveal-curtain').disabled, true)
      // Deliver extra activations already queued before the button became disabled.
      await Promise.all([reveal(), reveal(), reveal()])
      assert.equal(requests.filter(p => p.includes('/view?')).length, 2)
      assert.ok(visible('privacy-curtain'))
      current.finish()
      await enter
      if (first === 'current') {
        old.finish()
        await leave
      }
      assert.equal(visible('privacy-curtain'), false)
      assert.ok(visible('game-view'))
      assert.equal(el('hud-game-id').textContent, b)
      assert.ok(el('viewer-private-strip').innerHTML.length)
      await click('btn-toggle-ready')
      const ready = id => store.getViewerPayload(id, 'p1').seats.filter(s => s.ready).map(s => s.id)
      assert.deepEqual(ready(a), [])
      assert.deepEqual(ready(b), ['p6'])
    }))
}

async function checkExport(ui, id) {
  const { click, el, files, store, visible } = ui
  const expected = store.exportAndVerifyReplay(id)
  assert.equal(expected.verified, true)
  assert.equal(expected.bundle.commands.filter(c => c.type === 'settle_year').length, 12)
  assert.ok(visible('replay-modal'))
  assert.ok(el('replay-modal-title').textContent.endsWith(id))
  assert.equal(el('replay-json-textarea').value, expected.bundleJson)
  const before = files.length
  await click('btn-download-replay')
  assert.equal(files.length, before + 1)
  assert.equal(files.at(-1).name, id + '-replay.json')
  assert.deepEqual(Buffer.from(await files.at(-1).blob.arrayBuffer()), Buffer.from(expected.bundleJson))
  return expected.bundleJson
}

test('W6-R2f · a late five-seat export cannot replace a newer six-seat export', { timeout: 15000 }, () =>
  play([[5, true], [6, true]], async ui => {
    const { ids: [a, b], open, click, lobby, delay, store } = ui
    await open(a)
    const gate = delay()
    const old = click('btn-export-replay')
    await gate.started
    await lobby()
    await open(b)
    await click('btn-export-replay')
    gate.finish()
    await old
    const json = await checkExport(ui, b)
    assert.notEqual(json, store.exportAndVerifyReplay(a).bundleJson)
  }))

test('W6-R2f · closing the newer dialog prevents an earlier export from reopening it', { timeout: 15000 }, () =>
  play([[4, true]], async ui => {
    const { ids: [id], open, click, delay, visible } = ui
    await open(id)
    const gate = delay()
    const old = click('btn-export-replay')
    await gate.started
    await click('btn-export-replay')
    await checkExport(ui, id)
    await click('btn-close-replay-modal')
    gate.finish()
    await old
    assert.equal(visible('replay-modal'), false)
  }))

test('AC17 · verified UI export, import and re-export preserve bytes and change the table label', { timeout: 15000 }, () =>
  play([[5, true]], async ui => {
    const { ids: [a], open, click, lobby, el, visible } = ui
    await open(a)
    await click('btn-export-replay')
    const json = await checkExport(ui, a)
    await click('btn-close-replay-modal')
    await lobby()
    await click('btn-open-import')
    el('replay-json-textarea').value = json
    await click('btn-import-replay-confirm')
    assert.ok(visible('game-view'))
    const b = el('hud-game-id').textContent
    assert.notEqual(b, a)
    await click('btn-export-replay')
    assert.equal(await checkExport(ui, b), json)
  }))
