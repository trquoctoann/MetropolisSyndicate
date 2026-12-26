// Metropolis Syndicate v2.2.1. Independent arithmetic checks with no project imports.
// Tested on Node.js 26 with node --test docs/reference/boundaries.reference.ts
import test from 'node:test'
import assert from 'node:assert/strict'

function floorRatio(a: number, b: number): number {
  assert.ok(Number.isSafeInteger(a) && a >= 0 && Number.isSafeInteger(b) && b > 0)
  return Number(BigInt(a) / BigInt(b))
}

function ceilRatio(a: number, b: number): number {
  return floorRatio(a + b - 1, b)
}

function book(land: number, attraction: number, currentPrice: number): number {
  const numerator = land * (20 + attraction) + 14 * currentPrice
  assert.equal(numerator % 20, 0, 'Recheck list prices after configuration changes')
  return numerator / 20
}

// Scale both inputs equally to preserve the ratio without rounding capacity first.
function utilizationHeat(actual: number, design: number): number {
  if (design === 0) return 0
  return floorRatio(Math.max(0, 140 * actual - 91 * design), 5 * design)
}

test('Book value across 560 combinations of current prices and attraction', () => {
  const drift: number[][] = []
  let total = 0
  for (const land of [300,400,500,600]) {
    for (let a = -5; a <= 8; a++) {
      for (const cost of [0,150,200,250,300,350,400,500,550,800]) {
        const value = book(land, a, cost)
        const floatValue = land * (1 + 0.05 * a) + 0.70 * cost
        assert.equal(value, land + (land/20)*a + 7*(cost/10))
        if (Math.floor(floatValue) !== value) drift.push([land, a, cost, Math.floor(floatValue), value])
        total++
      }
    }
  }
  assert.equal(total, 560)
  assert.deepEqual(drift, [[400,3,0,459,460],[400,3,350,704,705]])
  assert.equal(350*0.05,17.5)
})

test('Utilization below, at and above the Heat threshold', () => {
  assert.deepEqual([[0,0],[685,1000],[24,35],[686,1000],[1,1]]
    .map(([r,d]) => utilizationHeat(r,d)), [0,0,1,1,9])
  assert.equal(Math.floor(28 * (24/35 - .65)),0)
})

test('Four players in Overheating at H = 89. One point changes the state in step 10a', () => {
  // Q1 has R2 on 1 and 2, C2 on 6 and 7. Q2 has R2 on 9 and 10, I3 on 14 and 15.
  // All hubs are unsold. No other active tiles, events, policies or contracts.
  const dR1 = 240*105*90, dC1 = 340*120*90
  const dR2 = 240*105*100, dI2 = 440*110*100
  const d = 2*(dR1+dC1+dR2+dI2)
  const gfNum = 4, gfDen = 2*4
  const store = floorRatio(dC1*gfNum,10000*gfDen)
  const q1Demand = floorRatio((450+2*420)*110,100)
  assert.ok(q1Demand >= 2*store)
  const q1 = 2*(floorRatio(dR1,10000)+store)
  assert.ok(4+2*6 >= 2*7)
  const sold = 4, produced = 2*10
  const plant = floorRatio(dI2*(40*produced+60*sold),10000*100*produced)
  const q2 = 2*(floorRatio(dR2,10000)+plant)
  assert.deepEqual([q1,q2,d/10000],[818,1006,2660])
  const actual = q1 + q2
  assert.equal(actual*35,24*2660)
  const raw = 89 + floorRatio(6*900,160*4) - 8
  const correct = raw + utilizationHeat(actual*10000,d)
  const naive = raw + Math.floor(28 * Math.max(0, actual/(d/10000) - 0.65))
  assert.deepEqual([actual,correct,naive],[1824,90,89])
})

test('Antitrust depends on tile revenues even when the total stays at 514', () => {
  // Boom in Q2 with R1 on 9, I1 on 11 and C1 on 13. No hubs, adjacency effects or contracts.
  const r = floorRatio(120*110,100), i = floorRatio(140*115,100), c = floorRatio(170*130,100)
  const spot = ceilRatio(c*15,100)
  const city = r+i+c
  assert.deepEqual([r,i,c,spot,city],[132,161,221,34,514])
  assert.equal(r+(i+spot)+(c-spot),city)
  assert.ok(100*i < 35*city && 100*(i+spot) >= 35*city)
})

test('Only R/I/C count toward administration and pay the fee rounded per tile', () => {
  const tiles = ['R','R','C','C','I','P','hub','land']
  const m = tiles.filter(x => ['R','I','C'].includes(x)).length
  const rate = Math.min(30,Math.max(0,m-4)*3)
  assert.deepEqual([m,rate,ceilRatio(187*rate,100),ceilRatio(195*rate,100)],[5,3,6,6])
})

test('Net debt at phase 2 close offsets repayments against borrowing across players', () => {
  const opening = [400,200,0,0], locked = [100,200,500,0]
  const sum = (v: number[]) => v.reduce((a,b) => a+b,0)
  const l = Math.max(0,sum(locked)-sum(opening))
  const afterRescue = [...locked]
  afterRescue[3] += 180
  assert.equal(l,200)
  assert.equal(sum(afterRescue)-sum(opening),380)
})

function bonus(start: number, locked: number, beforeInterest: number, checkBoth: boolean) {
  // Credit 835 in Boom with no perks. Interest rate is 8.30%.
  const interest = ceilRatio(locked*830,10000)
  const paid = interest > 0 && beforeInterest >= interest
  return start >= 400 && (!checkBoth || locked >= 400) && paid ? 15 : 0
}

test('Compare the original credit rule with the proposed two-balance check', () => {
  assert.deepEqual([0,1,399,400].map(x => bonus(400,x,100,false)),[0,15,15,15])
  assert.deepEqual([0,1,399,400].map(x => bonus(400,x,100,true)),[0,0,0,15])
  assert.equal(bonus(0,400,100,true),0)
  assert.equal(bonus(400,400,33,true),0)
  assert.equal(bonus(400,400,34,true),15)
})

test('In year 12 keeping $1 of debt can earn 949 extra points under the original rule', () => {
  // Guardian of Justice, at least $200 of interest paid, no successful audit.
  // Start phase 2 with $500 and zero tax. Omit identical terms on both sides.
  function score(locked: number, checkBoth: boolean) {
    const cash = 500-(400-locked)
    const credit = 835+bonus(400,locked,cash,checkBoth)
    return cash-ceilRatio(locked*830,10000)-locked+(credit === 850 ? 950 : 0)
  }
  assert.equal(score(1,false)-score(0,false),949)
  assert.equal(score(1,true)-score(0,true),-1)
})

test('Rescue borrowing uses the state after 10a, including entry to and exit from recession', () => {
  const draw = (cash:number, bustAfter10a:boolean, ban:number, room:number) =>
    bustAfter10a || ban > 0 ? 0 : Math.min(Math.max(0,-cash),Math.max(0,room))
  assert.equal(draw(-80,true,0,100),0)
  assert.equal(draw(-80,false,0,100),80)
  assert.equal(draw(-80,false,1,100),0)
  assert.equal(draw(420,true,0,100),0)
})
