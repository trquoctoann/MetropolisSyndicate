// Legal prefixes before a sale. The Y7 case uses the same AP adjustment as the R2 and R3 controls.
import {e, open, act, settle, bundle, commands, snapshots, y7} from './10-r1-arena.mjs';
import assert from 'node:assert/strict';

const prefix=commands.slice(0,y7.commandLog.length).filter((c,i)=>!(
  snapshots[i].year===7 && c.playerId==='p1' && c.type==='submit_construction'));
const base7=e.replayFromBundle({...bundle,commands:prefix}).finalState;

export function sale(year, shareAmount, {repayment=0,order=true,incoming=false}={}) {
  let s=year===1?open(1):base7;
  const tileIndex=year===1?11:3;
  const cashPrice=year===1?200:5;
  if (repayment) s=act(s,{type:'bank_repay',playerId:'p1',amount:repayment});
  if (order) s=act(s,{type:'submit_construction',playerId:'p1',tileIndex,
    ...(year===1?{action:'build',buildingType:'C'}:{action:'upgrade'})});
  const proposal={type:'propose_direct_trade',proposerId:incoming?'p2':'p1',counterpartyId:incoming?'p1':'p2',
    buyerId:'p2',sellerId:'p1',tileIndex,shareAmount,cashPrice};
  const offered=act(s,proposal);
  const acceptance={type:'accept_direct_trade',playerId:proposal.counterpartyId,offerId:offered.directTradeOffers.at(-1).id};
  const signed=act(offered,acceptance);
  const settled=settle(signed);
  const ledger=settled.ledger.slice(s.ledger.length).filter(x=>x.playerId==='p1');
  const deltas=kind=>ledger.filter(x=>x.kind===kind).map(x=>x.cashDelta);
  assert.deepEqual(deltas('direct_trade_receipt'),[cashPrice]);
  const previewState=incoming?offered:s;
  const previewCommands=incoming?acceptance:[proposal,acceptance];
  return {previewState,previewCommands,proposal,acceptance,signed,settled,deltas};
}
