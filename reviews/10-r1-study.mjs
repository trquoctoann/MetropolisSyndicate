// Recount actual late actions and seat-level use in the submitted standard ON cohort.
// A missing bid alone cannot demonstrate that the bot reached an abstention decision.
import assert from 'node:assert/strict';
import { ALL_BOT_STRATEGIES, runSimulatedGame } from '../sim/index.ts';
import { buildWave10Config } from '../engine/index.ts';

const config = buildWave10Config({modules: {municipalTendersEnabled: true}});
for (const n of [4,5,6]) {
  const totals = {
    seats: 24*n, activeSeats: 0, seatsBidding: 0, eligible: 0, bids: 0,
    noBid: 0, allApBeforeTender: 0, onlySecurityBesidesTender: 0,
    covert: 0, security: 0, awards: 0, contested: 0, example: null,
  };
  for (let i=0; i<24; i++) {
    const seed = 'w10-diagnostic-' + n + '-' + String(i).padStart(2,'0');
    const seats = Array.from({length:n}, (_,j)=>({
      playerId:'p'+(j+1), name:'B'+j, strategy:ALL_BOT_STRATEGIES[(i+j)%6],
    }));
    const { finalState: s } = runSimulatedGame({seed, config, seats, verifyInvariants:true, verifyReplay:false});
    assert.equal(s.phase,'game_over');
    const {packages,bids,status} = s.municipalTenders;
    const spent = s.ledger.filter(e=>e.kind==='ap_spent' && e.year>=10);
    totals.covert += spent.filter(e=>e.step==='phase2_covert_action').length;
    totals.security += spent.filter(e=>e.detail.kind==='security').length;
    totals.activeSeats += status==='active' ? n : 0;
    totals.seatsBidding += new Set(bids.map(b=>b.playerId)).size;
    totals.bids += bids.length;
    totals.awards += packages.filter(p=>p.status==='awarded').length;
    totals.contested += packages.filter(p=>p.status==='awarded' && p.validBidCount>=2).length;
    for (const year of [10,11,12]) {
      const eligible = new Set(packages.filter(p=>p.year===year).flatMap(p=>p.eligiblePlayerIds));
      for (const id of eligible) {
        totals.eligible++;
        const entries = spent.filter(e=>e.year===year && e.playerId===id && e.step!=='phase2_submit_tender');
        if (entries.length && entries.every(e=>e.detail.kind==='security')) totals.onlySecurityBesidesTender++;
        if (bids.some(b=>b.year===year && b.playerId===id)) continue;
        totals.noBid++;
        // In R1 the bot schedules construction and antitrust before evaluating tenders.
        if (entries.length===3 && entries.every(e=>e.step==='phase2_submit_construction' || e.detail.kind==='antitrust')) {
          totals.allApBeforeTender++;
          totals.example ??= {seed,year,id,actions:entries.map(e=>e.detail.action??e.detail.kind)};
        }
      }
    }
  }
  assert.equal(totals.bids + totals.noBid, totals.eligible);
  console.log(JSON.stringify({n,...totals}));
}
