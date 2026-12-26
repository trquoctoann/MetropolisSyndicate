// Metropolis Syndicate v2.2.1. Standalone checks for Node.js 26 with no dependencies.
// node --test --test-reporter=spec docs/reference/options.reference.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'

type Credit = 'start_only' | 'both_ends'
type Revenue = 'pre_fee' | 'post_fee'
type Ratio = Readonly<{n: bigint, d: bigint}>
function ratio(n: bigint, d = 1n): Ratio {
  if (d <= 0n) throw new RangeError('The denominator must be positive')
  let a = n < 0n ? -n : n, b = d
  while (b !== 0n) [a,b] = [b, a % b]
  return {n:n/a, d:d/a}
}
function plus(a: Ratio, b: Ratio): Ratio {
  return ratio(a.n*b.d + b.n*a.d, a.d*b.d)
}
function eligible(owned: Ratio, total: bigint) {
  return total > 0n && 100n*owned.n >= 35n*total*owned.d
}
function ceil(n: bigint, d: bigint) {
  if (n < 0n || d <= 0n) throw new RangeError('Expected a nonnegative expense and a positive denominator')
  return (n+d-1n)/d
}
function year12(locked: bigint, mode: Credit) {
  // Cash $500, debt $400, credit 835, rate 8.3%, zero tax and at least $200 of prior interest.
  // Guardian of Justice with no successful audit.
  const opening = 400n
  const interest = ceil(locked*830n,10000n)
  const after = 500n-(opening-locked)-interest
  const award = opening>=400n && (mode==='start_only' || locked>=400n)
      && interest>0n && after>=0n
  const score = after-locked+(award ? 950n : 0n)
  return {interest, award, score}
}

test('Checking both balances removes the advantage of keeping $1 in debt', () => {
  const delta = (m:Credit) => year12(1n,m).score-year12(0n,m).score
  assert.equal(delta('start_only'),949n)
  assert.equal(delta('both_ends'),-1n)
})

test('Both $399 and $400 cost $34 in interest. The objective creates a 950-point gap', () => {
  const read = (v:bigint) => year12(v,'both_ends')
  for (const v of [398n,399n,400n]) assert.equal(read(v).interest,34n)
  assert.equal(read(400n).score-read(399n).score,950n)
  assert.equal(read(400n).score-read(0n).score,916n)
})

// Boom in Q2. Only R on 9, I on 11, C on 13 and the hub on 12 are active.
// One store and one factory with no imports, contracts, perks or events.
// Levels 1–3 only. R1 gives enough for 7 labor. I1 and NPCs can supply 7 goods.
const min = (a:bigint,b:bigint) => a<b ? a : b
function board(rLevel:number,iLevel:number,cLevel:number,activeHub=true) {
  const a=rLevel-1,b=iLevel-1,c=cLevel-1
  const r=[120n,240n,400n][a]*110n/100n
  const g=[3n,6n,10n][b], need=[2n,4n,7n][c]
  const sold=min(g,need+4n)
  const i=[140n,270n,440n][b]*115n*(40n*g+60n*sold)/(10000n*g)
  const capacity=[170n,340n,580n][c]*130n*(activeHub ? 110n:100n)/10000n
  const demand=(500n+[200n,420n,700n][a])*125n*(100n-3n*BigInt(iLevel))/10000n
  const store=min(capacity,demand)
  const fee=ceil(store*15n,100n)
  // Split between local factories and NPCs by Hamilton. Local supply wins equal remainders.
  const local=(2n*fee*min(g,need)+need)/(2n*need)
  const npc=fee-local
  const hub=activeHub ? (r+i+local+store-fee)*6n/100n : 0n
  return {r,i,store,fee,local,npc,hub}
}
type Board = ReturnType<typeof board>
// A sole factory owner can hold optional hub shares. Vary the measure independently of the market.
function assess(board:Board,basis:Revenue,includeHubs:boolean,hubShares=0n) {
  const {r,i,store,fee,local,hub}=board
  const industrial = i + (basis==='post_fee' ? local : 0n)
  const commercial = store - (basis==='post_fee' ? fee : 0n)
  const transit = includeHubs ? hub : 0n
  const total = r+industrial+commercial+transit
  const owned = plus(ratio(industrial),ratio(transit*hubShares,10000n))
  return {total,owned,canSue:eligible(owned,total)}
}
test('An inactive hub reproduces the old result. Activation also affects the store', () => {
  assert.deepEqual(board(1,1,1,false),{r:132n,i:161n,store:221n,fee:34n,local:34n,npc:0n,hub:0n})
  assert.deepEqual(board(1,1,1,true),{r:132n,i:161n,store:243n,fee:37n,local:37n,npc:0n,hub:32n})
})

test('Keep the same board with an active hub and vary only the revenue measure', () => {
  const b=board(1,1,1)
  const all=([false,true] as const).flatMap(h=>
    (['pre_fee','post_fee'] as const).map(m=>assess(b,m,h)))
  assert.deepEqual(all.map(x=>[x.owned.n,x.total,x.canSue]),[
    [161n,536n,false],[198n,536n,true],[161n,568n,false],[198n,568n,false]])
})

test('249/10,000 and 250/10,000 hub shares both display 35.00% but yield different decisions', () => {
  const b=board(1,1,1)
  const low=assess(b,'post_fee',true,249n)
  const at=assess(b,'post_fee',true,250n)
  assert.deepEqual(low.owned,ratio(1987968n,10000n))
  assert.deepEqual(at.owned,ratio(1988n,10n))
  for (const row of [low,at])
    assert.equal((100*Number(row.owned.n)/Number(row.owned.d*row.total)).toFixed(2),'35.00')
  assert.equal(low.canSue,false)
  assert.equal(at.canSue,true)
  assert.equal(eligible(ratio(0n),0n),false)
  for (let s=0n;s<=10000n;s++)
    assert.equal(assess(b,'post_fee',true,s).canSue,s>=250n)
})

test('Compare 27 building-level combinations for a sole factory owner with no hub shares', () => {
  let n=0
  const counts=[0,0,0,0]
  for(let r=1;r<=3;r++)for(let i=1;i<=3;i++)for(let c=1;c<=3;c++){
    const b=board(r,i,c)
    assert.equal(b.fee,b.local+b.npc)
    const four=([false,true] as const).flatMap(h=>
      (['pre_fee','post_fee'] as const).map(m=>assess(b,m,h)))
    assert.equal(four[0].total-four[1].total,b.npc)
    assert.equal(four[2].total-four[0].total,b.hub)
    assert.equal(four[3].total-four[1].total,b.hub)
    for (const [k,row] of four.entries()) counts[k]+=Number(row.canSue)
    n++
  }
  assert.equal(n,27)
  assert.deepEqual(counts,[8,14,6,11])
})

test('Keep the aggregate fraction exact until conversion for display', () => {
  const d=100000000000000000n
  const below=ratio(35n*d-1n,d)
  assert.equal(eligible(below,100n),false)
  assert.equal(eligible(plus(below,ratio(1n,d)),100n),true)
  const wire=JSON.stringify({n:below.n.toString(),d:below.d.toString()})
  const parsed=JSON.parse(wire)
  assert.deepEqual(ratio(BigInt(parsed.n),BigInt(parsed.d)),below)
})
