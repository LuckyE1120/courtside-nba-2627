import {SITE_BASE} from './paths';

export const STANDINGS_SEASON = 2027;
export const STANDINGS_URL = 'https://site.api.espn.com/apis/v2/sports/basketball/nba/standings?season=2027&seasontype=2&type=0&level=2';
export type Conference = 'east'|'west';
export type StandingTeam = {
  id:string; abbr:string; english:string; rank:number;
  wins:number; losses:number; winPercent:number;
  gamesBehind:number|null; home:string; away:string; lastTen:string; streak:string;
  pointsFor:number|null; pointsAgainst:number|null; differential:number|null;
};
export type Standings = {
  season:number; updatedAt:string; source:'live'|'snapshot'|'saved';
  conferences:Record<Conference,StandingTeam[]>;
};
type Raw = Record<string,unknown>;
type Snapshot = {season:number;seasonType:number;generatedAt:string;source:string;data:unknown};

const aliases:Record<string,string> = {GSW:'GS',NOP:'NO',NYK:'NY',SAS:'SA',UTA:'UTAH',WAS:'WSH'};
const STORAGE_KEY = 'courtside-standings-2026-27';
const CACHE_MS = 5*60_000;
const object = (value:unknown):Raw => value&&typeof value==='object'&&!Array.isArray(value)?value as Raw:{};
const key = (value:unknown) => String(value??'').toLowerCase().replace(/[^a-z0-9]/g,'');
function numeric(value:unknown):number|null {
  if(value===null||value===undefined||value==='')return null;
  const result=Number(value);
  return Number.isFinite(result)?result:null;
}

export function parseStandings(raw:unknown,updatedAt:string,source:Standings['source']):Standings {
  const root=object(raw),season=object(root.season);
  if(season.year!==undefined&&Number(season.year)!==STANDINGS_SEASON)throw new Error('排名数据不属于 2026–27 赛季。');
  if(!Number.isFinite(Date.parse(updatedAt)))throw new Error('排名更新时间无效。');
  const conferences:Record<Conference,StandingTeam[]>={east:[],west:[]};
  const teamIds=new Set<string>();
  const children=Array.isArray(root.children)?root.children:[];
  for(const childValue of children){
    const child=object(childValue);
    const label=[child.abbreviation,child.shortName,child.name,child.displayName].map(key);
    const conference:Conference|null=label.some(value=>['east','eastern','easternconference'].includes(value))?'east':label.some(value=>['west','western','westernconference'].includes(value))?'west':null;
    if(!conference)continue;
    if(conferences[conference].length)throw new Error('排名数据中分区重复。');
    const group=object(child.standings);
    if(group.season!==undefined&&Number(group.season)!==STANDINGS_SEASON||group.seasonType!==undefined&&Number(group.seasonType)!==2)throw new Error('排名数据不属于当前常规赛。');
    const entries=group.entries;
    if(!Array.isArray(entries)||entries.length!==15)throw new Error('球队排名数据不完整，请稍后重试。');
    let seeded=0;
    const parsed=entries.map((entryValue,index):StandingTeam=>{
      const entry=object(entryValue),team=object(entry.team),stats=new Map<string,Raw>();
      for(const statValue of Array.isArray(entry.stats)?entry.stats:[]){
        const stat=object(statValue);
        for(const name of [stat.name,stat.abbreviation,stat.shortDisplayName,stat.displayName])if(name)stats.set(key(name),stat);
      }
      const stat=(...names:string[])=>names.map(name=>stats.get(key(name))).find(Boolean);
      const value=(...names:string[])=>{const found=stat(...names);return numeric(found?.value??found?.displayValue)};
      const display=(...names:string[])=>{const found=stat(...names);return String(found?.summary??found?.displayValue??'—')};
      const id=String(team.id??''),abbr=String(team.abbreviation??'').toUpperCase();
      const wins=value('wins'),losses=value('losses'),winPercent=value('winPercent','winPercentage','pct');
      if(!id||!abbr||teamIds.has(id)||wins===null||losses===null||!Number.isInteger(wins)||!Number.isInteger(losses)||wins<0||losses<0||winPercent===null||winPercent<0||winPercent>1)throw new Error('球队战绩数据异常，请稍后重试。');
      teamIds.add(id);
      const seed=value('playoffSeed','conferenceRank');
      if(seed!==null){if(!Number.isInteger(seed)||seed<1||seed>15)throw new Error('分区排名数据异常。');seeded++}
      return {id,abbr:aliases[abbr]||abbr,english:String(team.displayName??team.name??abbr),rank:seed??index+1,wins,losses,winPercent,
        gamesBehind:value('gamesBehind','gb'),home:display('Home','homeRecord'),away:display('Road','awayRecord'),lastTen:display('Last Ten Games','lastTen','L10'),streak:display('streak'),
        pointsFor:value('avgPointsFor'),pointsAgainst:value('avgPointsAgainst'),differential:value('differential')};
    });
    // ESPN's playoff seeds include its tied-record ordering; otherwise retain its published entry order.
    if(seeded===15){if(new Set(parsed.map(team=>team.rank)).size!==15)throw new Error('分区排名重复。');parsed.sort((a,b)=>a.rank-b.rank)}
    else parsed.forEach((team,index)=>{team.rank=index+1});
    conferences[conference]=parsed;
  }
  if(conferences.east.length!==15||conferences.west.length!==15||teamIds.size!==30)throw new Error('球队排名数据不完整，请稍后重试。');
  return {season:STANDINGS_SEASON,updatedAt,source,conferences};
}

function parseSnapshot(value:unknown,source:'snapshot'|'saved'):Standings {
  const snapshot=object(value);
  if(snapshot.season!==STANDINGS_SEASON||snapshot.seasonType!==2||snapshot.source!=='ESPN')throw new Error('排名缓存不属于当前赛季。');
  return parseStandings(snapshot.data,String(snapshot.generatedAt??''),source);
}
function saveSnapshot(snapshot:Snapshot){
  try{
    const existing=savedStandings();
    if(existing&&Date.parse(existing.updatedAt)>Date.parse(snapshot.generatedAt))return;
    localStorage.setItem(STORAGE_KEY,JSON.stringify(snapshot));
  }catch{}
}
function savedStandings():Standings|null {
  try{const saved=localStorage.getItem(STORAGE_KEY);return saved?parseSnapshot(JSON.parse(saved),'saved'):null}catch{return null}
}
let snapshotRequest:Promise<Standings|null>|null=null,snapshotRequestedAt=0;
export function getStandingsSnapshot(force=false):Promise<Standings|null> {
  if(force||!snapshotRequest||Date.now()-snapshotRequestedAt>=CACHE_MS){
    snapshotRequestedAt=Date.now();
    snapshotRequest=fetch(`${SITE_BASE}/standings-2026-27.json`,{cache:'no-cache',signal:AbortSignal.timeout(8000)})
      .then(async response=>{if(!response.ok)throw new Error('排名缓存暂不可用');const snapshot=await response.json();const standings=parseSnapshot(snapshot,'snapshot'),saved=savedStandings();if(saved&&Date.parse(saved.updatedAt)>Date.parse(standings.updatedAt))return saved;saveSnapshot(snapshot);return standings})
      .catch(()=>{snapshotRequest=null;return savedStandings()});
  }
  return snapshotRequest;
}
let standingsRequest:Promise<Standings>|null=null,requestedAt=0;
export function getStandings(force=false):Promise<Standings> {
  if(force||!standingsRequest||Date.now()-requestedAt>=CACHE_MS){
    requestedAt=Date.now();
    standingsRequest=fetch(STANDINGS_URL,{signal:AbortSignal.timeout(8000),cache:'no-cache'})
      .then(async response=>{
        if(!response.ok)throw new Error('排名数据源暂不可用');
        const raw=await response.json(),updatedAt=new Date().toISOString();
        const standings=parseStandings(raw,updatedAt,'live');
        saveSnapshot({season:STANDINGS_SEASON,seasonType:2,generatedAt:updatedAt,source:'ESPN',data:raw});
        return standings;
      })
      .catch(async()=>{const snapshot=await getStandingsSnapshot();if(snapshot)return snapshot;standingsRequest=null;throw new Error('暂时无法获取球队排名，请检查网络后重试。')});
  }
  return standingsRequest;
}

export function streakLabel(streak:string):string {
  const result=/^([WL])\s*(\d+)$/i.exec(streak.trim());
  return result?`${result[2]} 连${result[1].toUpperCase()==='W'?'胜':'败'}`:streak;
}
