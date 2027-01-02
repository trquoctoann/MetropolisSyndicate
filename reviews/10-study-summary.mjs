// Read the paired simulator's JSON output. No game state is modified.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const g = JSON.parse(readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/, ''));
const orig=g.filter(x=>x.rate===8);
const alt=g.filter(x=>x.rate===7);
const sum=a=>a.reduce((x,y)=>x+y,0);
const mean=a=>sum(a)/a.length;
const med=a=>{
  const b=[...a].sort((x,y)=>x-y);
  return (b[Math.floor((b.length-1)/2)]+b[Math.floor(b.length/2)])/2;
};
const group=(a,key,fn)=>Object.fromEntries(Object.entries(Object.groupBy(a,key)).map(([k,v])=>[k,fn(v)]));
const counts=(a,key)=>group(a,key,rows=>rows.length);
const pct=(a,b)=>+(100*a/b).toFixed(2);
const king=s=>s.bySeat.find(p=>p.role==='infrastructure_king');
assert.equal(g.length,144);
assert.equal(new Set(orig.map(z=>z.seed)).size,72);
assert.ok(g.every(s=>s.replay));
for(const [i,s] of orig.entries()) {
  assert.equal(s.seed,alt[i].seed);
  assert.ok(s.bySeat.every(p=>alt[i].bySeat.some(a=>a.id===p.id&&p.role===a.role&&p.strategy===a.strategy)));
  assert.ok(s.years.every(y=>y.idle+y.spent===3*s.n));
}
// Eligibility proxy only. Previous close, developed plots controlled by owner-CEOs,
// without cash tests, commitments or endogenous changes. Use only reconciled budgets.
const ceiling=s=>Math.min(250,Math.floor(s.years[8].budget/12));
const opens=s=>s.reconciled && ceiling(s)>=150;
function summarize(a,b) {
  const first=a.flatMap(s=>s.years.slice(0,9));
  const late=a.flatMap(s=>s.years.slice(9));
  const total=k=>sum(late.map(y=>y[k]));
  const idle=rows=>pct(sum(rows.map(y=>y.idle)),sum(rows.map(y=>y.spent+y.idle)));
  const sizes=a.map(z=>z.n);
  const diff=b.map((s,i)=>s.margin-a[i].margin);
  const kd=a.flatMap((s,i)=>king(s)?[king(b[i]).score-king(s).score]:[]);
  const countWins=z=>z.filter(s=>king(s)?.rank===1).length;
  const live=a.filter(opens);
  const single=a.filter(s=>s.reconciled && s.years[8].budget>=900 && !opens(s));
  const fallback=single.flatMap(s=>s.coverage);
  assert.ok(live.every(s=>s.years[8].budget>=1800));
  const coverage=live.flatMap(s=>s.coverage);
  const lots=coverage.flatMap(x=>x.lots);
  return {
    games:a.length, lateAP:total('idle')+total('spent'), unused:total('idle'),
    earlyIdlePct:idle(first), lateIdlePct:idle(late),
    lateLabels:['builds','bids','defense','strike','other'].map(total),
    finalYearIdlePct:idle(late.filter(y=>y.y===12)),
    owned28at8:a.filter(z=>z.years[7].owned===28).length,
    owned26at8:a.filter(z=>z.years[7].owned>=26).length,
    maxedAtEnd:med(a.map(z=>z.maxed)),
    noBuild11or12:a.filter(z=>z.years.slice(10).every(y=>y.builds===0)).length,
    budget9:med(a.map(z=>z.years[8].budget)),budget12:med(a.map(z=>z.budget)),
    spendable:live.length,fullCeiling:live.filter(z=>ceiling(z)===250).length,
    seatYears:3*sum(live.map(z=>z.n)),onePlus:sum(coverage.map(x=>x.any)),both:sum(coverage.map(x=>x.both)),
    lots:lots.length,contestedPotential:lots.filter(x=>x>=2).length,
    onePackage:single.length, citywideSlots:fallback.length,citywideCompetitive:fallback.filter(x=>x.any>=2).length,
    citywideSeatYears:3*sum(single.map(s=>s.n)),citywideEligible:sum(fallback.map(x=>x.any)),
    belowMinimum:a.length-live.length-single.length,halfUnused:a.filter(s=>sum(s.years.slice(9).map(y=>y.idle))>=4.5*s.n).length,
    kingSeats:kd.length,wins8:countWins(a),wins7:countWins(b),kingDelta:med(kd),
    kingDeltaSigns:counts(kd,Math.sign),changedWinner:b.filter((s,i)=>s.bySeat[0].id!==a[i].bySeat[0].id).length,
    medianWinningGaps:[a,b].map(z=>med(z.map(s=>s.margin))),medianGapChange:med(diff),
    gapChangeSigns:counts(diff,Math.sign),altLateIdlePct:idle(b.flatMap(s=>s.years.slice(9))),
    lateSeatCount:sum(sizes), noEvents:a.filter(s=>!s.eventCount).length,
    supply:a.filter(s=>s.supply).length,chapters:sum(a.map(s=>s.bankruptcies)),liquidations:sum(a.map(s=>s.liquidations))
  };
}
for(const n of [4,5,6,0]){
  const f=z=>!n||z.n===n;
  console.log(n||'all',JSON.stringify(summarize(orig.filter(f),alt.filter(f))));
}
const seats=orig.flatMap(z=>z.bySeat);
console.log('Roles',group(seats,p=>p.role,ps=>[ps.length,ps.filter(p=>p.rank===1).length]));
console.log('King strategies',counts(seats.filter(p=>p.role==='infrastructure_king'),p=>p.strategy));
console.log('Policies',group(orig.flatMap(x=>x.policies),z=>z.price,
  ps=>[ps.length,sum(ps.map(p=>p.net)),counts(ps,p=>p.status)]));
console.log('Event mean',mean(orig.map(s=>s.eventCount)));
console.log('AP by year',orig[0].years.map((y,i)=>[i+1,...['idle','builds','bids'].map(k=>sum(orig.map(s=>s.years[i][k]))) ]));
