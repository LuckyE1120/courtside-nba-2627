import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {transpileModule,ModuleKind} from 'typescript';

const compiled=transpileModule(readFileSync(new URL('../lib/standings.ts',import.meta.url),'utf8'),{compilerOptions:{module:ModuleKind.CommonJS}}).outputText;
function loadModule(){
  const module={exports:{}};
  new Function('require','module','exports',compiled)(()=>({SITE_BASE:'/courtside-nba-2627'}),module,module.exports);
  return module.exports;
}
const {parseStandings,streakLabel}=loadModule();
const generatedAt='2026-12-03T05:00:00Z';
const stat=(name,value)=>({name,value,displayValue:String(value)});
function fixture(){
  return {season:{year:2027},children:['East','West'].map((name,c)=>({name:`${name}ern Conference`,abbreviation:name,standings:{entries:Array.from({length:15},(_,index)=>({
    team:{id:String(c*15+index+1),abbreviation:c===0&&index===0?'NYK':`T${c*15+index+1}`,displayName:`Team ${c*15+index+1}`},
    stats:[stat('wins',12),stat('losses',8),stat('winPercent',.6),stat('playoffSeed',index+1),stat('gamesBehind',index),{name:'Home',summary:'7-3'},{name:'Road',summary:'5-5'},{name:'Last Ten Games',summary:'6-4'},{name:'streak',displayValue:'W2'},stat('avgPointsFor',113.2),stat('avgPointsAgainst',109.1),stat('differential',4.1)],
  }))}}))};
}

test('uses conference seeds for tied records and preserves published order without seeds',()=>{
  const raw=fixture();raw.children[0].standings.entries.reverse();
  const seeded=parseStandings(raw,generatedAt,'live');
  assert.equal(seeded.conferences.east[0].id,'1');
  assert.equal(seeded.conferences.east[0].abbr,'NY');
  assert.equal(seeded.conferences.east[0].home,'7-3');
  assert.equal(seeded.conferences.east[0].lastTen,'6-4');
  assert.equal(seeded.conferences.west.length,15);
  raw.children[0].standings.entries.forEach(entry=>entry.stats=entry.stats.filter(item=>item.name!=='playoffSeed'));
  const unseeded=parseStandings(raw,generatedAt,'snapshot');
  assert.equal(unseeded.conferences.east[0].id,'15');
  assert.equal(unseeded.conferences.east[0].rank,1);
});

test('rejects wrong season, incomplete, duplicate and corrupt rankings',()=>{
  const wrong=fixture();wrong.season.year=2026;assert.throws(()=>parseStandings(wrong,generatedAt,'live'));
  const missing=fixture();missing.children[0].standings.entries.pop();assert.throws(()=>parseStandings(missing,generatedAt,'live'));
  const duplicate=fixture();duplicate.children[1].standings.entries[0].team.id='1';assert.throws(()=>parseStandings(duplicate,generatedAt,'live'));
  const invalid=fixture();invalid.children[0].standings.entries[0].stats.find(item=>item.name==='wins').value=-1;assert.throws(()=>parseStandings(invalid,generatedAt,'live'));
  const seed=fixture();seed.children[0].standings.entries[1].stats.find(item=>item.name==='playoffSeed').value=1;assert.throws(()=>parseStandings(seed,generatedAt,'live'));
  const preseason=fixture();preseason.children[0].standings.seasonType=1;assert.throws(()=>parseStandings(preseason,generatedAt,'live'));
  assert.throws(()=>parseStandings(fixture(),'not a time','live'));
});

test('translates winning and losing streaks without inventing missing values',()=>{
  assert.equal(streakLabel('W 3'),'3 连胜');
  assert.equal(streakLabel('L2'),'2 连败');
  assert.equal(streakLabel('—'),'—');
});

test('uses a validated snapshot when live request fails and retains it across reloads',async()=>{
  const originalFetch=globalThis.fetch,originalStorage=globalThis.localStorage;
  const store=new Map();let liveRequests=0,snapshotRequests=0;
  try{
    globalThis.localStorage={getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,value)};
    globalThis.fetch=async url=>{
      if(String(url).startsWith('https://')){liveRequests++;throw new Error('upstream timeout')}
      snapshotRequests++;
      return {ok:true,json:async()=>({season:2027,seasonType:2,source:'ESPN',generatedAt,data:fixture()})};
    };
    const api=loadModule();
    const result=await api.getStandings();
    assert.equal(result.source,'snapshot');assert.equal(result.updatedAt,generatedAt);
    await api.getStandings();assert.equal(liveRequests,1);assert.equal(snapshotRequests,1);
    globalThis.fetch=async()=>{throw new Error('offline')};
    const reloaded=await loadModule().getStandings();
    assert.equal(reloaded.source,'saved');assert.equal(reloaded.conferences.east.length,15);
    store.clear();
    await assert.rejects(()=>loadModule().getStandings(),/暂时无法获取球队排名/);
  }finally{globalThis.fetch=originalFetch;if(originalStorage===undefined)delete globalThis.localStorage;else globalThis.localStorage=originalStorage}
});

test('an older published snapshot does not replace a newer saved live ranking',async()=>{
  const originalFetch=globalThis.fetch,originalStorage=globalThis.localStorage;
  const store=new Map();
  try{
    globalThis.localStorage={getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,value)};
    const newer='2026-12-03T06:00:00Z';
    store.set('courtside-standings-2026-27',JSON.stringify({season:2027,seasonType:2,source:'ESPN',generatedAt:newer,data:fixture()}));
    globalThis.fetch=async()=>({ok:true,json:async()=>({season:2027,seasonType:2,source:'ESPN',generatedAt,data:fixture()})});
    const result=await loadModule().getStandingsSnapshot();
    assert.equal(result.source,'saved');
    assert.equal(result.updatedAt,newer);
    assert.equal(JSON.parse(store.get('courtside-standings-2026-27')).generatedAt,newer);
  }finally{globalThis.fetch=originalFetch;if(originalStorage===undefined)delete globalThis.localStorage;else globalThis.localStorage=originalStorage}
});
