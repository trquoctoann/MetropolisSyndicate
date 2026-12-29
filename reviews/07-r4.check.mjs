import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { WebSessionStore } from '../node/web-session.ts';
import { startWebServer } from '../node/web-server.ts';
import assert from 'node:assert/strict';
import test from 'node:test';

const ids = ['a17', 'b9', 'c4', 'd87', 'e2', 'f5'];
const names = ['Ada', 'Bao', 'Chi', 'Dion', 'Eli', 'Fern'];
const roles = ['builder', 'banker', 'media_mogul', 'infrastructure_king', 'politician', 'shark'];
const script = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');

async function withTable(count, run) {
  const people = ids.slice(0, count);
  const players = people.map((id, i) => ({ id, name: names[i] }));
  const store = new WebSessionStore({ nowFn: () => 0 });
  const { gameId } = store.createSession({
    seed: 'r4-client', seats: players.map(p => ({ ...p, kind: 'human' })), hotseatPrivacy: true,
    modules: { rolesEnabled: true, objectivesEnabled: false, eventsEnabled: false },
  });
  const server = await startWebServer({ store, port: 0, host: '127.0.0.1' });
  try {
    const api = async (path, data) => {
      const res = await fetch(server.url + '/api/games/' + gameId + path, data ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      } : {});
      const body = await res.json();
      assert.equal(res.status, 200, JSON.stringify(body.error));
      return body.view;
    };
    const get = id => api('/view?viewer=' + id);
    const send = command => api('/command', { viewerId: command.playerId ?? command.proposerId, command });
    let pub = (await get(people[0])).publicState;
    for (const tileIndex of [1, 2, 5, 6, 3, 7].slice(0, count)) {
      pub = (await send({
        type: 'year0_draft_land', playerId: pub.draftOrder[pub.draftCursor], tileIndex,
      })).publicState;
    }
    for (const playerId of pub.roleDraftOrder) {
      pub = (await send({ type: 'year0_select_role', playerId, role: roles[people.indexOf(playerId)] })).publicState;
    }
    assert.equal(pub.phase, 'phase2_negotiation');
    function step() {
      for (const id of people) store.setReady(gameId, id, true);
      const result = store.advanceStage(gameId);
      assert.ok(result.ok, JSON.stringify(result.error));
      return result;
    }
    const replay = () => assert.equal(store.exportAndVerifyReplay(gameId).verified, true);
    await run({ get, send, pub, people, step, replay, url: server.url });
  } finally {
    await server.close();
  }
}

// Reflect the submitted form's input values and selected options on each DOM replacement.
// The real delegated change listener and submit handler run against a local HTTP table.
function desk(view, url) {
  const nodes = new Map();
  const requests = [];
  function readForm(html) {
    for (const id of nodes.keys()) if (id.startsWith('misc-')) nodes.delete(id);
    for (const [, id, attrs] of html.matchAll(/<input id="(misc-[^"]+)"([^>]*)>/g)) {
      el(id).checked = /\bchecked\b/.test(attrs);
      el(id).value = attrs.match(/value="([^"]*)"/)?.[1] ?? '';
    }
    for (const [, id, options] of html.matchAll(/<select id="(misc-[^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
      const items = [...options.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
      el(id).value = (items.find(item => item[2].includes('selected')) ?? items[0])?.[1] ?? '';
    }
  }
  function el(id) {
    if (!nodes.has(id)) nodes.set(id, {
      id, events: {}, value: '', style: {}, children: [], dataset: {},
      set innerHTML(html) {
        this.html = html;
        if (id === 'advanced-contracts-panel') readForm(html);
      },
      get innerHTML() { return this.html ?? ''; },
      classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
      addEventListener(type, listener) { this.events[type] = listener; },
      appendChild(child) { this.children.push(child); }, querySelectorAll: () => [],
      remove() {}, insertBefore() {}, replaceChildren() {},
    });
    return nodes.get(id);
  }
  const context = {
    view, document: { getElementById: el, querySelector: el, querySelectorAll: () => [], createElement: el },
    setTimeout() {}, setInterval() {}, CSS: { escape: s => s },
    async fetch(path, opts) {
      if (path.includes('/view?viewer=')) return fetch(url + path, opts);
      if (!path.endsWith('/command')) return { json: async () => ({ sessions: [] }) };
      requests.push(JSON.parse(opts.body).command);
      const res = await fetch(url + path, opts);
      assert.equal(res.status, 200, 'HTTP response for ' + requests.at(-1).type);
      return res;
    },
  };
  vm.runInNewContext(script + '\napplyViewPayload(view); globalThis.act = handleDeskAction;' +
    'globalThis.openSeat = openSeatWithPrivacyCheck;', context);
  function change(id, value, commit = true) {
    const target = el(id);
    if (typeof value === 'boolean') target.checked = value;
    else target.value = String(value);
    const listeners = el('.desk-column').events;
    listeners.input({ target });
    if (commit) listeners.change({ target });
  }
  async function submit(action, extra = {}) {
    const count = requests.length;
    await context.act({ dataset: { action, ...extra } });
    return requests[count];
  }
  async function handoff(viewerId) {
    await context.openSeat({
      gameId: view.gameId, viewerId, viewerName: names[ids.indexOf(viewerId)], hotseatPrivacy: true,
      phase: 'phase2_negotiation', seatKind: 'human',
    });
    assert.equal(el('advanced-contracts-panel').innerHTML, '');
    await el('btn-reveal-curtain').events.click();
    assert.ok(el('advanced-contracts-panel').innerHTML.includes('misc-kind'));
  }
  return { el, change, submit, handoff };
}

const propose = 'propose-misc-contract';
const forms = {
  R: ['revenue_sharing', 'ownRevenueSharingOffers', 'ownRevenueSharingContracts', 'revshare'],
  W: ['wager', 'ownWagerOffers', 'ownWagers', 'wager'],
  P: ['political_pledge', 'ownPoliticalPledgeOffers', 'ownPoliticalPledges', 'pledge'],
};

async function accept(view, url, key) {
  const [type, offers, , action] = forms[key];
  const d = desk(view, url);
  const [{ id: offerId }] = view.privateState[offers];
  const html = d.el('advanced-contracts-panel').innerHTML;
  assert.ok(html.includes('data-action="accept-' + action + '" data-offer-id="' + offerId + '"'));
  assert.deepEqual(await d.submit('accept-' + action, { offerId }), {
    type: 'accept_' + type, playerId: view.viewerId, offerId,
  });
  return offerId;
}

function checkTerms(record, terms) {
  for (const [key, expected] of Object.entries(terms)) assert.deepEqual(record[key], expected, key);
}

const orders = ['RWP', 'RPW', 'WRP', 'WPR', 'PRW', 'PWR'];
for (const [i, order] of orders.entries()) {
  const count = 4 + i % 3;
  test('W7-R8c | ' + count + ' seats, send ' + order + ', sign in reverse and settle', () =>
    withTable(count, async ({ people, get, pub, url, step }) => {
      const sender = people.at(-1);
      const dest = { R: people[(i + 1) % 3], W: people[(i + 2) % 3], P: people[i % 3] };
      const tileIndex = pub.tiles.find(t => t.ownerCEO === sender).index;
      const stake = 781 + i;
      const terms = {
        R: { payerId: sender, recipientId: dest.R, tileIndex, sharePct: 17, upfrontPayment: 63, endYear: 3 },
        W: { proposerId: sender, counterpartyId: dest.W, stake, targetYear: 1,
          condition: { kind: 'city_revenue_gte', threshold: 99999 }, proposerWinsIfTrue: false },
        P: { promisorId: dest.P, beneficiaryId: sender, consideration: 37, breachPenaltyCash: 81,
          targetYear: 1, commitment: { kind: 'not_file_covert_against', targetPlayerId: dest.R } },
      };
      const d = desk(await get(sender), url);
      const choose = key => d.change('misc-kind', forms[key][0]);
      for (const key of 'RWP') {
        choose(key);
        d.change('misc-counterparty', dest[key]);
        d.change('misc-year', key === 'R' ? 3 : 1);
        d.change('misc-param-c', { R: 63, W: 'city_revenue_gte', P: 'not_file_covert_against' }[key]);
        d.change('misc-param-a', { R: tileIndex, W: stake, P: 37 }[key]);
        d.change('misc-param-b', { R: 17, W: 99999, P: 81 }[key], false);
        if (key === 'W') d.change('misc-direction', 'false');
        if (key === 'P') d.change('misc-target', dest.R, false);
      }

      for (const key of order) {
        choose(key);
        assert.equal(d.el('misc-counterparty').value, dest[key]);
        const cmd = await d.submit(propose);
        assert.deepEqual(cmd, {
          type: 'propose_' + forms[key][0], proposerId: sender, counterpartyId: dest[key], ...terms[key],
        });
      }
      const cashBefore = {};
      for (const id of people) {
        const p = (await get(id)).privateState;
        cashBefore[id] = p.cash;
        assert.equal(p.lockedCash, 0);
        for (const key of order) {
          const inbox = p[forms[key][1]];
          const party = id === sender || id === dest[key];
          assert.equal(inbox.length, Number(party), id + ' inbox ' + key);
          if (party) checkTerms(inbox[0], terms[key]);
        }
      }

      const signed = {};
      for (const key of [...order].reverse()) signed[key] = await accept(await get(dest[key]), url, key);
      const delta = { [sender]: 63 - 37, [dest.R]: -63, [dest.P]: 37 };
      for (const id of people) {
        const p = (await get(id)).privateState;
        const lock = id === sender || id === dest.W ? stake : 0;
        const cash = cashBefore[id] + (delta[id] ?? 0);
        assert.deepEqual([p.cash, p.lockedCash, p.freeCash], [cash, lock, cash - lock], id);
        for (const key of order) {
          const contracts = p[forms[key][2]];
          const party = id === sender || id === dest[key];
          assert.equal(contracts.length, Number(party), id + ' agreements ' + key);
          if (party) checkTerms(contracts[0], { offerId: signed[key], status: 'active', ...terms[key] });
        }
      }
      assert.equal(step().executedCommand, 'settle_year');
      for (const id of people) {
        const p = (await get(id)).privateState;
        assert.equal(p.lockedCash, 0);
        const net = id === sender ? stake : id === dest.W ? -stake : 0;
        assert.equal(p.cash, cashBefore[id] + (delta[id] ?? 0) + net, id);
        if (id === sender) {
          checkTerms(p.ownWagers[0], { status: 'settled', winnerId: sender });
          assert.equal(p.ownPoliticalPledges[0].status, 'fulfilled');
          assert.equal(p.ownRevenueSharingContracts[0].totalPaid, 0);
        }
      }
    }));
}

test('W7-R8c | a hotseat round trip restores fresh drafts for both viewers', () =>
  withTable(6, async ({ get, url }) => {
    const d = desk(await get(ids[5]), url);
    for (const [i, key] of [...'RWP'].entries()) {
      d.change('misc-kind', forms[key][0]);
      d.change('misc-counterparty', ids[i + 1]);
      d.change('misc-year', 9);
      d.change('misc-param-a', [6, 471, 43][i]);
      if (key === 'P') d.change('misc-target', ids[3]);
    }
    for (const viewerId of [ids[4], ids[5]]) {
      await d.handoff(viewerId);
      const fresh = desk(await get(viewerId), url);
      for (const key of 'PWR') {
        for (const client of [d, fresh]) client.change('misc-kind', forms[key][0]);
        for (const field of ['counterparty', 'year', 'param-a', 'param-b', 'param-c', 'target']) {
          assert.equal(d.el('misc-' + field).value, fresh.el('misc-' + field).value, key + ' ' + field);
        }
      }
    }
  }));

for (const [kind, property] of [
  ['vote_election_for', 'candidateId'], ['not_file_covert_against', 'targetPlayerId'],
]) {
  for (const self of [true, false]) {
    test('W7-R8d | ' + kind + ' rejects invalid edits, then honors explicit ' + (self ? 'sender' : 'third party'), () =>
      withTable(5, async ({ people, get, url, step, send, replay }) => {
        const [witness, promisor, other, sender] = people;
        const target = self ? sender : other;
        const election = kind === 'vote_election_for';
        const commitment = { kind, [property]: target };
        const d = desk(await get(sender), url);
        d.change('misc-kind', 'political_pledge');
        d.change('misc-counterparty', promisor);
        d.change('misc-year', election ? 4 : 1);
        d.change('misc-param-a', 31);
        d.change('misc-param-b', 79);
        d.change('misc-param-c', 'issue_decree');
        d.change('misc-target', 'inspection');
        d.change('misc-param-c', kind);
        assert.equal(d.el('misc-target').value, '');
        assert.equal(await d.submit(propose), undefined);
        for (const invalid of ['', '   ', 'p1', names[2], other.toUpperCase(), 'inspection']) {
          d.change('misc-target', other);
          d.change('misc-target', invalid, false);
          d.change('misc-kind', 'wager');
          d.change('misc-kind', 'political_pledge');
          const stack = d.el('toast-stack').children;
          const before = stack.length;
          assert.equal(await d.submit(propose), undefined, invalid);
          assert.equal(stack.length, before + 1);
          assert.match(stack.at(-1).textContent, /player ID/i);
        }
        for (const id of people) assert.equal((await get(id)).privateState.ownPoliticalPledgeOffers.length, 0);

        d.change('misc-target', target, false);
        d.change('misc-kind', 'revenue_sharing');
        d.change('misc-kind', 'political_pledge');
        assert.equal(d.el('misc-target').value, target);
        const cmd = await d.submit(propose);
        checkTerms(cmd, { commitment, promisorId: promisor, beneficiaryId: sender, breachPenaltyCash: 79 });
        const incoming = await get(promisor);
        assert.deepEqual(incoming.privateState.ownPoliticalPledgeOffers.map(o => o.commitment), [commitment]);
        const offerId = await accept(incoming, url, 'P');
        const read = async () => (await get(promisor)).privateState.ownPoliticalPledges[0];
        checkTerms(await read(), { offerId, commitment, status: 'active' });

        if (election) {
          // Deliberately vote for someone else only when the sender was explicitly named.
          let stage;
          for (let i = 0; i < 12 && stage !== 'phase1_election'; i++) stage = step().stage;
          assert.equal(stage, 'phase1_election');
          assert.equal((await get(promisor)).publicState.year, 4);
          await send({ type: 'submit_election_bid', playerId: promisor, candidateId: other, campaignSpend: 0 });
          assert.equal(step().executedCommand, 'resolve_election');
        }
        let result;
        for (let i = 0; i < 8 && result?.executedCommand !== 'settle_year'; i++) result = step();
        assert.equal(result.executedCommand, 'settle_year');
        const broken = election && self;
        const pledge = await read();
        checkTerms(pledge, { commitment, status: broken ? 'broken' : 'fulfilled' });
        const visible = (await get(witness)).publicState.disclosedBreachedPledges;
        assert.deepEqual(visible, broken ? [{
          pledgeId: pledge.id, year: 4, promisorId: promisor, beneficiaryId: sender,
          commitment, creditPenalty: 50, cashPenalty: 79,
        }] : []);
        for (let i = 0; i < 64 && result.stage !== 'game_over'; i++) result = step();
        assert.equal(result.stage, 'game_over');
        replay();
      }));
  }
}
