'use client';
import { useState, useEffect, useMemo, useRef } from 'react';
import { US_REGION_LABELS, projectIN } from '../lib/regions';
import HowItWorks from './HowItWorks';
import { getRegion, buildContext, analyse, analyseRoute, comparePlans, allocate, routeRisks, planFacts, cutOf, feasibilityChecks, ACTION_LABEL } from '../lib/engine';

// ALL NETWORK AND ORDER DATA IS SAMPLE DATA (invented for this demo) unless real operational data is loaded from Supabase.
// Saved scenarios are illustrative approximations, not official records.
const OPT_KEYS = ['div', 'cap', 'pri', 'prm'];
const NONE = { div: false, cap: false, pri: false, prm: false };
const col = u => u > 1 ? 'var(--bad)' : u > .85 ? 'var(--warn)' : 'var(--ok)';
const MEANING = { 'Rip Current Statement': 'Dangerous currents for swimmers at beaches. Does not affect trucks or lanes.', 'Flood Watch': 'Flooding is possible but has not started. Some roads could be affected later.', 'Flood Warning': 'Flooding is happening, usually along rivers. A few local roads may close.', 'Coastal Flood Advisory': 'Minor flooding near the coast at high tide. Low impact on trucking.', 'Coastal Flood Statement': 'Update on minor coastal flooding. Low impact on trucking.', 'High Surf Advisory': 'Large waves at beaches. Does not affect trucks or lanes.', 'Tropical Cyclone Local Statement': 'Local impacts expected from a tropical storm or hurricane. Check whether coastal lanes could be hit.' };
const SEVERE = /hurricane|tropical|tornado|storm surge|high wind|extreme wind|blizzard|ice storm|winter storm/i;
const tm = iso => iso ? new Date(iso).toLocaleString('en-IN', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '';
const store = { get: k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } } };

function LiveBox({ live, Rg, us, region = 'all', gap, word }) {
  if (!live) return <p className="note">Loading current conditions...</p>;
  if (live.error) return <p className="note">{live.error} Pick a saved scenario instead.</p>;
  const ids = Object.keys(live.nodes), N = Rg.NM, metric = Rg.units === 'metric';
  const gu = g => metric ? `${Math.round(g * 1.609)} km/h` : `${Math.round(g)} mph`;
  const gid = ids.reduce((a, b) => live.nodes[b].gust > live.nodes[a].gust ? b : a), rid = ids.reduce((a, b) => live.nodes[b].rain > live.nodes[a].rain ? b : a);
  const g = live.nodes[gid].gust, rn = live.nodes[rid].rain, hit = ids.filter(i => cutOf(live.nodes[i]) > 0);
  const lvl = hit.length ? (gap > 0 ? 'Disruptive' : 'Watch') : g >= 20 ? 'Breezy' : 'Calm', color = gap > 0 ? 'var(--bad)' : hit.length || g >= 20 ? 'var(--warn)' : 'var(--ok)';
  const sev = (live.alerts || []).filter(a => SEVERE.test(a.event));
  return (<div className="verdict" style={{ borderLeft: '5px solid ' + color }}>
    <b>Live weather right now: {lvl}</b>
    <div className="note" style={{ color: 'var(--ink)' }}>{hit.length ? `Weather is cutting capacity at: ${hit.map(i => N[i]).join(', ')}.${gap > 0 ? '' : ' Today\'s volume still fits, so no action is needed yet.'}` : `No hub is hit hard enough to lose capacity. The windiest hub is ${N[gid]} at ${gu(g)} gusts (capacity only starts dropping above ${metric ? '56 km/h' : '35 mph'}). The wettest is ${N[rid]} at ${rn.toFixed(1)} mm of rain per hour (heavy rain starts at about 2).`}</div>
    <div className="note" style={{ color: 'var(--ink)', marginTop: 6 }}><b>Network impact:</b> {gap > 0 ? 'Yes. Look at the map and the numbers below.' : hit.length || sev.length ? 'Capacity is reduced but nothing overflows yet. See the early warning below.' : `None. The network runs normally, so overflow is 0.`}</div>
    {us ? <><div className="note" style={{ marginTop: 6 }}><b>Official US alerts ({US_REGION_LABELS[region] || 'selected region'})</b> (National Weather Service, as of {new Date(live.fetchedAt).toLocaleTimeString()}):</div>
      {live.alerts.length ? <ul className="why">{live.alerts.map(a => <li key={a.event}><b>{a.event}{a.count > 1 ? ' (x' + a.count + ')' : ''}:</b> {MEANING[a.event] || 'See weather.gov for details.'} <i>{SEVERE.test(a.event) ? 'Could disrupt lanes.' : 'Not a trucking threat.'}</i></li>)}</ul> : <div className="note">No active alerts.</div>}
      <div className="note">Alerts are shown for context. The model uses weather readings only.</div></>
      : <>{live.flags?.length ? <ul className="why" style={{ marginTop: 6 }}>{live.flags.map((f, i) => <li key={i}><b>{N[f.hub]}:</b> {f.type} ({f.detail})</li>)}</ul> : null}
        <div className="note" style={{ marginTop: 6 }}>Conditions from Open-Meteo as of {tm(live.fetchedAt)}. {metric ? 'Risk flags come from the readings (gusts, rain, visibility). Official IMD warnings are not included.' : 'Official German weather alerts are not included.'}</div></>}
  </div>);
}

function Forecast({ Rg, lanes, hubs }) {
  const ids = Object.keys(Rg.P), [hub, setHub] = useState(null), [gr, setGr] = useState(3);
  const h = ids.includes(hub) ? hub : ids.includes('ATL') ? 'ATL' : ids.includes('DEL') ? 'DEL' : ids[0];
  const inc = lanes.filter(l => l.a === h || l.b === h), hs = (hubs || []).find(x => x.id === h);
  // Start from the same load the map shows: sort-centre load vs its current capacity (India); lane load vs capacity otherwise.
  const base = hs ? hs.load / Math.max(1, hs.eff) : inc.reduce((s, l) => s + l.v, 0) / inc.reduce((s, l) => s + l.c, 0);
  const pts = Array.from({ length: 14 }, (_, d) => base * Math.pow(1 + gr / 100, d)); // steady compound growth
  const br = pts.findIndex(v => v > 1), W = 700, H = 150, pad = 28, yMin = Math.max(0, Math.floor(Math.min(...pts, 1) * 10) / 10 - .1), yMax = Math.max(1.1, Math.ceil(Math.max(...pts, 1) * 10) / 10 + .1), x = d => pad + d * (W - 2 * pad) / 13, y = v => H - 24 - (v - yMin) * (H - 44) / (yMax - yMin);
  const word = Rg.id === 'in' ? 'parcels' : 'packages';
  return (<section className="card"><h2>Look ahead: capacity forecast for the next 14 days</h2>
    <div className="row"><label className="note">Hub: <select value={h} onChange={e => setHub(e.target.value)}>{ids.map(i => <option key={i} value={i}>{Rg.NM[i]}</option>)}</select></label>
      <label className="note" style={{ flex: 1, minWidth: 200 }}>Assumed demand growth (peak season): {gr}% per day, compounding<input type="range" min="0" max="5" step=".5" value={gr} onChange={e => setGr(+e.target.value)} style={{ width: '100%' }} /></label></div>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Forecast load versus capacity for 14 days">
      <line x1={pad} x2={W - pad} y1={y(1)} y2={y(1)} strokeDasharray="5 4" style={{ stroke: 'var(--bad)' }} /><text className="lbl" x={W - pad} y={y(1) - 5} textAnchor="end" style={{ fill: 'var(--bad)' }}>100% of capacity</text>
      <polyline fill="none" strokeWidth="3" style={{ stroke: 'var(--ok)' }} points={pts.map((v, d) => x(d) + ',' + y(v)).join(' ')} />
      {pts.map((v, d) => <g key={d}><circle cx={x(d)} cy={y(v)} r={v > 1 ? 5 : 3} style={{ fill: v > 1 ? 'var(--bad)' : 'var(--ok)' }}><title>{`Day ${d + 1}: ${Math.round(v * 100)}% of capacity`}</title></circle>{d % 2 === 0 && <text x={x(d)} y={H - 6} fontSize="11" textAnchor="middle" style={{ fill: 'var(--mute)' }}>D{d + 1}</text>}</g>)}
    </svg>
    <p className="verdict">{base >= 1 ? "Already over capacity today." : br >= 0 ? `${Rg.NM[h]} is forecast to pass 100% of capacity on day ${br + 1}. That gives the planner about ${br} days to add capacity or shift volume before ${word} are at risk.` : `${Rg.NM[h]} stays under capacity for the next 14 days at this growth rate.`}</p>
    <p className="note">Simulated: starts from {Rg.NM[h]}'s current load ({Math.round(base * 100)}% of {hs ? 'sort-centre ' : ''}capacity, the same figure as the map) and grows by the same {gr}% every day, compounding. No weekday pattern is modelled. It is a simple growth rule, not a trained forecast.</p></section>);
}

function Evidence({ items }) {
  if (!items?.length) return null;
  const seen = new Set(), list = items.filter(e => { const k = e.metric + e.source; if (seen.has(k)) return false; seen.add(k); return true; });
  return <details className="note" style={{ marginTop: 6 }}><summary>Sources for these numbers ({list.length})</summary><ul className="why">{list.map((e, i) => <li key={i}><b>{e.metric}</b>{e.value ? `: ${e.value}` : ''} — {e.source}{e.at ? `, ${tm(e.at)}` : ''}</li>)}</ul></details>;
}

function resetEveryPromisePlan(Rg, an) {
  const C = Rg.costs;
  const risk = Math.max(0, Math.round(an.atRisk || 0));
  const totalItemAmount = (an.items || []).reduce((sum, item) => sum + item.amount, 0);
  const criticalShare = totalItemAmount > 0
    ? (an.items || []).reduce((sum, item) => sum + item.amount * (item.cs || 0), 0) / totalItemAmount
    : C.critShare;
  const critical = Math.min(risk, Math.max(0, Math.round(risk * criticalShare)));
  const credits = risk * C.credit;
  const trust = (risk + critical) * C.trust;
  return {
    sel: { div: false, cap: false, pri: false, prm: true },
    div: 0, temp: 0, shift: 0, prm: risk, prmCrit: critical,
    late: 0, lateCrit: 0, onTime: 0, poolCap: 0,
    cost: { transport: 0, temporary: 0, credits, total: credits },
    shadow: { trust, late: 0 }, objective: credits + trust,
    policyLabel: 'Reset all estimated at-risk parcels',
    assumption: 'Forced baseline: assumes every estimated at-risk parcel receives a revised promise; not an optimiser output.'
  };
}

const HOW_STEPS = [
  { title: 'Pick a disruption', text: 'Choose a saved scenario such as the Agra corridor closure, monsoon rain or a sort-centre overload, or use Live now for today\'s weather and TomTom traffic.', where: 'Region & scenario panel, on the right.' },
  { title: 'Choose a shipment', text: 'Set the origin, destination and parcels per day. The map highlights the planned route, closed roads, weather cuts and lanes over capacity.', where: 'Your shipment, under the map.' },
  { title: 'See what is at risk', text: 'Network Watch counts how many parcels will miss their delivery promise if nothing is done, and why: no lane capacity, a hub over capacity, or road delay.', where: 'Step 2 Quantify.' },
  { title: 'Compare recovery plans', text: 'Switch responses on or off: divert parcels, add temporary trucks or a sort shift, prioritise SLA-critical parcels, or give a new promise date. Or press Recommend a plan and the optimiser compares all 16 combinations and picks the lowest total cost.', where: 'Step 3 Optimise.' },
  { title: 'Check the recommendation', text: 'Read the route changes, the line-by-line cost, the feasibility checklist and the alternatives, so you can see exactly why this plan won.', where: 'Step 4 Recommend.' },
  { title: 'Ask the copilot, then approve', text: 'Ask questions in English or Hinglish, like \u201cAgra corridor mein kitne parcels late honge?\u201d. The copilot can propose a plan, but only the manager can approve or reject it. Approval records the decision only.', where: 'Step 5 Explain and approve.' },
];
export default function Home() {
  const [rg, setRg] = useState('in'), [usRegion, setUsRegion] = useState('all'), [sid, setSid] = useState('agra'), [liveD, setLiveD] = useState({}), [k, setK] = useState(100);
  const [sel, setSel] = useState(NONE), [ex, setEx] = useState(null), [rec, setRec] = useState(null);
  const [data, setData] = useState(null), [traffic, setTraffic] = useState(null), [useTraffic, setUseTraffic] = useState(true), [od, setOd] = useState(null);
  const [from, setFrom] = useState('DEL'), [to, setTo] = useState('LKO'), [settings, setSettings] = useState({ windowH: 12, slackH: 6 });
  const [scope, setScope] = useState('route'), [shipVol, setShipVol] = useState(1000);
  const [chat, setChat] = useState([]), [q, setQ] = useState(''), [asking, setAsking] = useState(false), [proposal, setProposal] = useState(null);
  const [decisions, setDecisions] = useState({ stored: false, items: [] }), [approver, setApprover] = useState(''), [note, setNote] = useState(''), [saving, setSaving] = useState(false), [saveMsg, setSaveMsg] = useState(null);
  const chatEnd = useRef(null);
  const india = rg === 'in';

  // Operational data (Supabase or sample) and decision history, once.
  useEffect(() => {
    fetch('/api/data').then(r => r.json()).then(setData).catch(() => setData({ source: 'sample', reason: 'Data service unavailable, using built-in sample data.' }));
    fetch('/api/decisions').then(r => r.json()).catch(() => ({ stored: false, items: [] })).then(d => setDecisions({ ...d, local: store.get('nw-decisions') || [] }));
  }, []);
  // Live traffic: the selected route's legs first, then every lane. TomTom rate-limits bursts, so lanes it
  // skipped are requested again (up to 3 rounds). Results are merged, so the page never loses lanes it has.
  const trafficRun = useRef(0);
  const loadTraffic = async (firstKeys = []) => {
    const run = ++trafficRun.current;
    setTraffic(t => ({ ...(t || {}), loading: true }));
    const merge = j => setTraffic(t => j.live ? { ...j, lanes: { ...((t && t.lanes) || {}), ...j.lanes }, loading: true } : (t?.live ? t : { ...j, loading: true }));
    const get = async q => { const ac = new AbortController(), timer = setTimeout(() => ac.abort(), 26000); try { const j = await (await fetch('/api/traffic' + q, { signal: ac.signal })).json(); clearTimeout(timer); if (run === trafficRun.current) merge(j); return j; } catch (e) { clearTimeout(timer); return { live: false, reason: e?.name === 'AbortError' ? 'TomTom did not respond in time. Travel times are estimated at 45 km/h; press Refresh to try again.' : 'Live traffic is unavailable right now. Travel times are estimated at 45 km/h.' }; } };
    if (firstKeys.length) {
      // If the first request already failed or timed out, the full request would fail the same way: stop here instead of waiting again.
      const j0 = await get('?lanes=' + firstKeys.join(','));
      if (!j0.live) { if (run === trafficRun.current) setTraffic(t => ({ ...(t || j0), loading: false, failed: [], live: false, reason: j0.reason })); return; }
    }
    let j = await get('');
    for (let round = 0; round < 3 && j.live && j.failed?.length && run === trafficRun.current; round++) { await new Promise(r => setTimeout(r, 1500)); j = await get('?lanes=' + j.failed.join(',')); }
    if (run === trafficRun.current) setTraffic(t => ({ ...(t || j), loading: false, failed: j.failed || [], ...(t?.live ? {} : { live: !!j.live, reason: j.reason }) }));
  };

  const overrides = india && data?.source === 'supabase' ? data.overrides : null;
  const Rg = useMemo(() => getRegion(rg, { usRegion, overrides }), [rg, usRegion, overrides]);
  const liveKey = rg === 'us' ? `us:${usRegion}` : rg, live = liveD[liveKey];
  const loadLive = () => {
    const set = v => setLiveD(d => ({ ...d, [liveKey]: v })), fail = () => set({ error: 'Live weather is unavailable right now.' });
    if (india) { fetch('/api/weather?country=in').then(r => r.json()).then(j => { if (j.error || !j.nodes) throw 0; set(j); }).catch(fail); return; }
    const ids = Object.keys(Rg.C);
    const om = fetch(`https://api.open-meteo.com/v1/forecast?latitude=${ids.map(i => Rg.C[i][0]).join(',')}&longitude=${ids.map(i => Rg.C[i][1]).join(',')}&current=wind_gusts_10m,precipitation,snowfall&wind_speed_unit=mph`).then(r => r.json());
    const al = rg === 'us' ? fetch(`/api/weather?region=${encodeURIComponent(usRegion)}`).then(r => r.json()).then(j => j.alerts || []).catch(() => []) : Promise.resolve([]);
    Promise.all([om, al]).then(([j, alerts]) => { if (!Array.isArray(j) && j.error) throw 0; const a = Array.isArray(j) ? j : [j], nodes = {}; ids.forEach((id, i) => { const c = a[i]?.current || {}; nodes[id] = { gust: c.wind_gusts_10m ?? 0, rain: c.precipitation ?? 0, snow: c.snowfall ?? 0 }; }); set({ nodes, alerts, fetchedAt: new Date().toISOString() }); }).catch(fail);
  };
  useEffect(() => { if (sid === 'live' && !liveD[liveKey]) loadLive(); }, [sid, liveKey]);
  useEffect(() => { if (india && from && to) { setOd(null); fetch(`/api/traffic?from=${from}&to=${to}`).then(r => r.json()).then(setOd).catch(() => setOd(null)); } }, [india, from, to]);
  useEffect(() => setEx(null), [sid, rg, k, sel]);
  useEffect(() => setRec(null), [sid, rg, k]);
  useEffect(() => { const box = chatEnd.current?.parentElement; if (chat.length && box) box.scrollTop = box.scrollHeight; }, [chat]); // scroll the chat box only, never the page

  const scenario = sid === 'live' ? null : Rg.SC[sid];
  const wx = sid === 'live' ? live?.nodes : scenario?.wx;
  const intensity = sid === 'live' ? 100 : k; // Live mode always uses actual readings.
  const trafficLanes = india && useTraffic && traffic?.live ? traffic.lanes : {};
  const orders = india && data?.orders && Object.keys(data.orders).length ? data.orders : null;
  const ctxArgs = { wx, scenario, traffic: trafficLanes, settings: india ? settings : {} };
  const baseOrders = useMemo(() => buildContext(Rg, {}).orders, [Rg]);
  const mergedOrders = orders ? { ...baseOrders, ...orders } : baseOrders;
  const an = useMemo(() => analyse(Rg, buildContext(Rg, { ...ctxArgs, intensity, orders: mergedOrders, sel })), [Rg, wx, scenario, intensity, trafficLanes, settings, sel, mergedOrders]);
  // Shipment view: the selected origin -> destination drives Quantify / Optimise / Recommend / copilot.
  const ra = useMemo(() => india ? analyseRoute(an, from, to, shipVol) : null, [an, from, to, shipVol, india]);
  const routeView = india && scope === 'route' && !!ra;
  const V = routeView ? ra : an;
  const cmp = useMemo(() => comparePlans(Rg, V), [V]);
  const plan = V.plan, N = Rg.NM, C = Rg.costs, cur = C.cur, word = india ? 'parcels' : 'packages';
  const f = n => Math.round(n).toLocaleString(india ? 'en-IN' : 'en-US'), money = n => cur + f(n), money2 = n => cur + Number(n || 0).toLocaleString(india ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const nsel = Object.values(sel).filter(Boolean).length, atRisk = V.atRisk, t = Math.max(1, atRisk);
  const w = V.lanes.filter(l => l.over > 0).sort((a, b) => b.over - a.over).slice(0, 4), uc = V.sol.total ? V.sol.cost / V.sol.total : 0;
  const route = { best: ra?.planned || null, alts: ra?.alts || [] };
  const risks = route.best ? routeRisks(an, route.best, wx) : [];
  const legKeys = (route.best?.legs || []).map(x => x.lane.key).join(',');
  useEffect(() => { if (india) loadTraffic(legKeys ? legKeys.split(',') : []); }, [india]);
  useEffect(() => { if (india && traffic?.live && legKeys && legKeys.split(',').some(k => !traffic.lanes?.[k]) && !traffic.loading) loadTraffic(legKeys.split(',')); }, [legKeys]);

  const tog = key => setSel(s => ({ ...s, [key]: !s[key] }));
  const pick = x => { setRg(x); setSid(x === 'us' ? 'ian' : x === 'de' ? 'snow' : 'agra'); if (x === 'us') setUsRegion('all'); setSel(NONE); setRec(null); setK(100); setProposal(null); setSaveMsg('Pending approval cleared because the region changed.'); };
  const pickUSRegion = x => { const next = getRegion('us', { usRegion: x }), preferred = { all: 'ian', west: 'west', midwest: 'blizzard', northeast: 'blizzard', southeast: 'ian', plains: 'plains' }[x]; setUsRegion(x); setSid(c => c === 'live' ? 'live' : (next.SC[preferred] ? preferred : Object.keys(next.SC)[0] || 'live')); setSel(NONE); setRec(null); setK(100); setProposal(null); setSaveMsg('Pending approval cleared because the region changed.'); };

  // Option descriptions from the current analysis.
  const lanePool = C.laneTemp.share * V.items.filter(i => i.kind === 'lane' && i.tempOK).reduce((s, i) => s + i.lost, 0);
  const ltUse = plan.timing.laneTemp.usableShare, shUse = plan.timing.shift?.usableShare;
  const shiftHubs = V.items.filter(i => i.kind === 'hub');
  const tooSlow = Object.entries(V.sol.byLane).filter(([, v]) => v.tooSlow);
  const critPct = Math.round(100 * V.items.reduce((s, i) => s + i.amount * i.cs, 0) / Math.max(1, atRisk));
  const desc = {
    div: `${V.sol.total >= 1 ? `Cheapest detours through lanes${V.hubs.length ? ' and hubs' : ''} that still have room: up to ${f(V.sol.total)} ${word}/day at about ${cur}${uc.toFixed(2)} each.` : `No usable detour right now${V.laneGap > 0 ? ': the lanes around the damaged ones have no spare room' : ': no lane is over capacity'}.`}${atRisk > 0 && V.sol.total >= 1 && V.sol.total < V.gap * .25 ? ' Little room because most nearby lanes are also damaged.' : ''}${tooSlow.length ? ` Detours for ${tooSlow.map(([k]) => k.split('-').map(x => N[x]).join('–')).join(', ')} are too slow to keep the promise.` : ''}`,
    cap: india ? `Market trucks: ${lanePool < 1 ? 'no damaged lane needs them' : `up to ${f(lanePool * ltUse)} ${word}/day`} at ${cur}${C.laneTemp.cost} each, ready in ${C.laneTemp.activationH} h (helps ${Math.round(ltUse * 100)}% of the ${settings.windowH} h window)${V.items.some(i => i.viaBypass) ? '; on a closed road they run the bypass' : ''}. ${C.shift ? `Extra sort shift: ${shiftHubs.length ? `up to ${f(shiftHubs.reduce((s, i) => s + (i.shiftCap ?? C.shift.capByHub?.[i.hub] ?? C.shift.share * Rg.H[i.hub].cap) * shUse, 0))} at ${shiftHubs.map(i => N[i.hub]).join(', ')}` : 'no hub needs one'}, ${cur}${C.shift.cost} each, ready in ${C.shift.activationH} h.` : ''}` : `Recovers up to ${f(lanePool)} packages/day. $1.60 each. Takes hours to stand up.`,
    pri: `SLA-critical ${word} (about ${critPct || Math.round(C.critShare * 100)}% of those at risk) get the scarce capacity first; the rest are rescheduled or late. Free.`,
    prm: `Gives a new date to the ${word} nothing else can carry, before customers are let down. ${cur}${C.credit} credit each${india ? `, plus an assumed ${cur}${C.trust} trust cost (double for SLA-critical)` : ''}.`
  };
  const OPTS = [['div', 'Divert volume to unaffected lanes'], ['cap', india ? 'Add temporary capacity (market trucks, extra sort shift)' : 'Add temporary capacity'], ['pri', `Prioritise SLA-critical ${word}`], ['prm', 'Adjust delivery promises (+1 day)']];
  const selText = s => OPT_KEYS.filter(x => s[x]).map(x => ACTION_LABEL[x]).join(' + ') || 'Do nothing';
  const best = cmp.best, nextAlt = cmp.ranked[1];
  const diversionOnly = useMemo(() => allocate(Rg, V, { div: true, cap: false, pri: false, prm: false }), [Rg, V]);
  const resetBaseline = useMemo(() => resetEveryPromisePlan(Rg, V), [Rg, V]);
  const feasibility = useMemo(() => feasibilityChecks(V, best), [V, best]);
  const scenarioBenchmarks = useMemo(() => Object.entries(Rg.SC || {}).map(([id, sc]) => {
    const scenarioAn = analyse(Rg, buildContext(Rg, { wx: sc.wx, scenario: sc, intensity: 100, orders: mergedOrders, settings: india ? settings : {} }));
    const plans = comparePlans(Rg, scenarioAn);
    const divert = allocate(Rg, scenarioAn, { div: true, cap: false, pri: false, prm: false });
    const reset = resetEveryPromisePlan(Rg, scenarioAn);
    return { id, name: sc.name, optimizer: plans.best, noAction: plans.doNothing, diversionOnly: divert, reset };
  }), [Rg, mergedOrders, settings, india]);
  const avg = key => scenarioBenchmarks.length ? scenarioBenchmarks.reduce((sum, row) => sum + (row[key]?.objective || 0), 0) / scenarioBenchmarks.length : 0;
  const avgLate = key => scenarioBenchmarks.length ? scenarioBenchmarks.reduce((sum, row) => sum + (row[key]?.late || 0), 0) / scenarioBenchmarks.length : 0;
  const recommend = () => { setSel(best.sel); setRec(!atRisk ? 'Nothing to fix: every lane and hub is within capacity.' : `The optimiser compared all 16 combinations and picked: ${selText(best.sel)}. It keeps ${f(best.onTime)} on time, gives ${f(best.prm)} a new date and leaves ${f(best.late)} late, for ${money(best.cost.total)} per day. Operational fixes come before promise changes because each revised promise carries an assumed ${cur}${C.trust} trust cost on top of the ${cur}${C.credit} credit. You can switch any response on or off to override this.`); };

  // Early warning when nothing overflows (original feature).
  const calm = atRisk < .5, anyCut = Object.values(an.ctx.cuts).some(v => v > 0);
  const viewOf = a => routeView ? analyseRoute(a, from, to, shipVol) : a;
  let worse = null; if (calm && anyCut) for (let x = 1.1; x <= 3.01; x += .1) { if (viewOf(analyse(Rg, buildContext(Rg, { ...ctxArgs, intensity: intensity * x, orders: mergedOrders }))).gap > 0) { worse = x; break; } }
  const sx = worse ? Math.min(3, worse + .5) : null;
  const stAn = sx ? viewOf(analyse(Rg, buildContext(Rg, { ...ctxArgs, intensity: intensity * sx, orders: mergedOrders }))) : null, st = stAn ? comparePlans(Rg, stAn).best : null;
  const tight = [...V.lanes].filter(l => l.eff > 0).sort((a, b) => b.v / b.eff - a.v / a.eff).slice(0, 3);

  // Sources (shown on screen and sent to the copilot).
  const dataSource = india && data?.source === 'supabase' ? { source: data.sample ? 'Supabase (rows marked as sample data)' : 'Supabase operational data', at: data.fetchedAt } : { source: 'Built-in sample data', at: null };
  const wxSource = sid === 'live' && live?.fetchedAt ? { source: 'Open-Meteo live', at: live.fetchedAt } : null;
  const trafficSource = india && useTraffic && traffic?.live ? { source: traffic.source, at: traffic.at, live: true } : { live: false };
  const scName = sid === 'live' ? 'Live conditions' : scenario?.name;
  const facts = { scenario: scName, intensityPercent: intensity, ...planFacts(V, plan) };

  const template = () => !atRisk ? `Under "${scName}", every lane and hub stays within capacity, so no ${word} are at risk.` : `Under "${scName}"${routeView ? `, for ${f(shipVol)} ${word}/day from ${N[from]} to ${N[to]} (${route.best.hubs.map(h => N[h]).join(" → ")})` : ""}, about ${f(V.gap)} ${word} a day no longer fit${w.length ? `, mainly on ${w.slice(0, 2).map(l => `${N[l.a]}–${N[l.b]}`).join(' and ')}` : ''}${V.hubGap ? `, with ${f(V.hubGap)} more than ${V.hubs.filter(h => h.over > 0).map(h => N[h.id]).join(', ')} can sort` : ''}.${V.etaRisk ? ` Road delays push another ${f(V.etaRisk)} past their promise.` : ''} ${nsel ? `Your plan (${selText(sel).toLowerCase()}) keeps ${f(plan.onTime)} on time, gives ${f(plan.prm)} a new date and leaves ${f(plan.late)} late, at ${money(plan.cost.total)} per day.` : `You have not chosen a response yet, so all of them would be late.`} ${sel.prm ? 'Revising promises is cheap but spends customer trust.' : plan.late > 0 ? 'No option here is free: you trade cost against late parcels and customer trust.' : 'Everything is protected, but check what that costs.'} This is a simulation with sample data.`;
  const explain = async () => { setEx({ loading: true }); try { const res = await fetch('/api/explain', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(facts) }); const j = await res.json(); if (res.ok && j.text) return setEx({ text: j.text, source: 'Gemini AI' }); throw 0; } catch (e) { setEx({ text: template(), source: 'Rules-based summary (uses the displayed model estimates)' }); } };

  const copilotState = () => ({
    region: rg, usRegion, scenarioId: sid, intensity, wx: sid === 'live' ? live?.nodes : undefined, wxSource,
    traffic: Object.fromEntries(Object.entries(trafficLanes || {}).map(([key, v]) => [key, { travelMin: v.travelMin, freeMin: v.freeMin, source: v.source, at: v.at, live: v.live }])),
    trafficSource, orders, overrides, dataSource, sel, settings: india ? settings : {}, route: { from, to }, scope: routeView ? 'route' : 'network', shipVol
  });
  const ask = async (text) => {
    const question = (text ?? q).trim(); if (!question || asking) return;
    setQ(''); setAsking(true); const hist = chat.slice(-6).map(m => ({ role: m.role, text: m.text }));
    setChat(c => [...c, { role: 'user', text: question }]);
    try {
      const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 30000);
      const r = await fetch('/api/copilot', { signal: ac.signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, history: hist, state: copilotState() }) });
      clearTimeout(tm); const j = await r.json(); if (!r.ok) throw new Error(j.error || 'failed');
      setChat(c => [...c, { role: 'assistant', text: j.text, evidence: j.evidence, mode: j.mode, note: j.note }]);
      if (j.proposal?.route && (j.proposal.route.from !== from || j.proposal.route.to !== to)) { setFrom(j.proposal.route.from); setTo(j.proposal.route.to); setScope('route'); }
      if (j.proposal) { setProposal({ ...j.proposal, from: 'copilot' }); setSaveMsg(null); }
    } catch (e) { setChat(c => [...c, { role: 'assistant', text: e.name === 'AbortError' ? 'The copilot took too long to answer. Please try again; the numbers on this page are still current.' : 'The copilot is unavailable right now. The numbers on this page are still current.', mode: 'error' }]); }
    setAsking(false);
  };
  const proposeCurrent = (s, why) => { const p = allocate(Rg, V, s); setProposal({ sel: s, reason: why, facts: { scenario: scName, ...planFacts(V, p) }, from: 'optimiser' }); setSaveMsg(null); };
  const decide = async (decision) => {
    if (!proposal) return; setSaving(true);
    const p = allocate(Rg, V, proposal.sel), pf = { scenario: scName, ...planFacts(V, p) };
    const payload = { decision, approver: approver || 'Manager', note, scenario: scName, route: india ? { from, to } : null, facts: pf, alternatives: cmp.ranked.slice(0, 4).map(x => ({ actions: selText(x.sel), cost: Math.round(x.cost.total), onTime: Math.round(x.onTime), revised: Math.round(x.prm), late: Math.round(x.late) })), sources: { data: dataSource, weather: wxSource || { source: 'Saved scenario (illustrative)' }, traffic: trafficSource } };
    let res; try { res = await (await fetch('/api/decisions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })).json(); } catch { res = { stored: false, reason: 'Decision service unavailable.' }; }
    const entry = { decision, approver: payload.approver, note, decided_at: res.at || new Date().toISOString(), plan: { scenario: scName, actions: pf.actions, incremental_cost: pf.incrementalCostPerDay, on_time: pf.onTime, revised_promise: pf.revisedPromise, still_late: pf.stillLate, currency: cur }, stored: !!res.stored };
    if (res.stored) setDecisions(d => ({ ...d, stored: true, items: [entry, ...(d.items || [])] }));
    else { const local = [entry, ...(store.get('nw-decisions') || [])].slice(0, 20); store.set('nw-decisions', local); setDecisions(d => ({ ...d, local })); }
    setSaveMsg(res.stored ? `Decision recorded in Supabase (${tm(entry.decided_at)}). No real route, staffing or promise was changed.` : `${res.reason || 'Not saved to the database.'} Kept in this browser only. No real route, staffing or promise was changed.`);
    setProposal(null); setNote(''); setSaving(false);
  };

  const hint = { fontSize: '13px', margin: '0 0 8px' };
  const P = Rg.P, proj = ([la, lo]) => projectIN(la, lo);
  const geom = key => india && traffic?.live && trafficLanes[key]?.geometry?.length > 1 ? trafficLanes[key].geometry.map(proj) : null;
  const routeKeys = new Set(route.best?.legs.map(x => x.lane.key) || []);
  const divPaths = sel.div ? V.sol.plans.filter(p => p.units >= 1).slice(0, 6) : [];
  const wxRows = india && route.best ? route.best.hubs : Object.keys(P);
  const metric = Rg.units === 'metric';

  return (<main>
    <header className="top">
      <div><h1>Network Watch</h1>
        <p className="sub">When weather, road traffic or a sort-centre overload hits the network, which {word} miss their promise, and what should the manager do?</p>
        <HowItWorks steps={HOW_STEPS} accent="#0f766e" /></div>
      <div className="status" aria-label="Data sources">
        {india && <span className={`pill ${data?.source === 'supabase' ? 'ok' : ''}`} title={data?.source === 'supabase' ? (data.sample ? 'Supabase contains sample rows' : 'Operational data loaded from Supabase') : 'Using built-in sample network data for this prototype'}><i />Data: {data?.source === 'supabase' ? (data.sample ? 'Supabase (sample rows)' : 'Supabase') : 'built-in sample'}</span>}
        {india && <span className={`pill ${traffic?.live ? (traffic.failed?.length ? 'warn' : 'ok') : ''}`} title={traffic?.reason || ''}><i />Traffic: {traffic?.live ? `TomTom live, ${Object.keys(traffic.lanes || {}).length}/${Rg.L.length} lanes${traffic.loading ? '…' : ''}` : traffic?.loading ? 'loading…' : 'estimated'}</span>}
        <span className={`pill ${sid === 'live' && live?.fetchedAt ? 'ok' : ''}`}><i />Weather: {sid === 'live' ? (live?.fetchedAt ? `live, ${tm(live.fetchedAt)}` : 'loading…') : 'saved scenario'}</span>
      </div>
    </header>
    <details className="disclose"><summary><b>{india && data?.source === 'supabase' && !data.sample ? 'Operational data from Supabase.' : 'Sample data.'}</b> All outcomes are model estimates, not actual delayed-order counts.</summary>
      <p className="note">{india && data?.source === 'supabase' && !data.sample ? 'Hubs, lanes and orders come from Supabase where present; anything missing falls back to sample values.' : 'The networks (hubs, lanes, volumes, costs) and order profiles are invented for this demo.'} Saved scenarios are illustrative; "Live now" uses real current weather{india ? ' and live traffic comes from TomTom when available' : ''}. The model is rule-based, not machine learning.{india && data?.reason ? ` Data note: ${data.reason}` : ''}</p></details>

    <nav className="flow" aria-label="Plan steps">
      {[
        ['detect', '1 Detect', india && route.best ? `${N[from]} → ${N[to]} · ${scName}` : scName],
        ['quantify', '2 Quantify', atRisk > .5 ? `${f(atRisk)} ${word}/day at risk` : 'Nothing at risk'],
        ['optimise', '3 Optimise', nsel ? selText(sel) : 'Pick responses or Recommend'],
        ['recommend', '4 Recommend', atRisk > .5 ? `${selText(best.sel)} · ${money(best.cost.total)}/day` : 'Do nothing'],
        ['approve', '5 Approve', proposal ? 'Waiting for your approval' : (decisions.items?.length || decisions.local?.length) ? 'No pending approval · history available' : 'Ask the copilot or send a plan']
      ].map(([id, t, d]) => <a key={id} href={'#' + id} className={id === 'quantify' && atRisk > .5 ? 'hot' : id === 'approve' && proposal ? 'wait' : ''}><b>{t}</b><span>{d}</span></a>)}
    </nav>

    <div className="grid">
       <section className="card" id="detect"><h2>1. Detect — {Rg.name}: lane load{india ? ', closures and route' : ' under weather'}</h2>
        <svg viewBox={Rg.vb} role="img" aria-label="Map of hubs and lanes colored by utilization">
          {an.lanes.map(l => {
            const g = geom(l.key), u = l.v / Math.max(1, l.eff), sw = l.c / 1400 + 1;
            const style = { stroke: l.roadClosed ? 'var(--bad)' : col(u), fill: 'none' }, dash = l.roadClosed ? '6 6' : undefined;
            const title = <title>{l.roadClosed ? `${N[l.a]} to ${N[l.b]}: ROAD CLOSED (simulated). No travel time; ${f(l.v)} ${word} normally use this lane and it has 0 capacity.` : `${N[l.a]} to ${N[l.b]}: ${f(l.v)} ${word} vs ${f(l.eff)} capacity${india ? `, ${Math.round(l.travelMin)} min (${l.traffic.source})` : ''}`}</title>;
            return g ? <polyline key={l.key} points={g.map(p => p.join(',')).join(' ')} strokeLinecap="round" strokeLinejoin="round" strokeWidth={sw} strokeDasharray={dash} style={style}>{title}</polyline>
              : <line key={l.key} x1={P[l.a][0]} y1={P[l.a][1]} x2={P[l.b][0]} y2={P[l.b][1]} strokeLinecap="round" strokeWidth={sw} strokeDasharray={dash} style={style}>{title}</line>;
          })}
          {route.best?.legs.map(({ lane: l }) => { const g = geom(l.key) || [P[l.a], P[l.b]], ratio = l.travelMin / Math.max(1, l.freeMin); return <polyline key={'r' + l.key} points={g.map(p => p.join(',')).join(' ')} fill="none" strokeWidth={l.c / 1400 + 6} strokeOpacity=".35" strokeLinecap="round" style={{ stroke: ratio > 1.3 ? 'var(--bad)' : ratio > 1.1 ? 'var(--warn)' : 'var(--ink)' }}><title>{l.roadClosed ? `Your planned route: ${N[l.a]}–${N[l.b]} is closed (simulated)` : `Your route: ${N[l.a]}–${N[l.b]}, ${Math.round(l.travelMin)} min, delay ${Math.round(l.delayMin)} min`}</title></polyline>; })}
          {divPaths.map((p, i) => <polyline key={'d' + i} points={[p.from, ...p.via, p.to].map(h => P[h].join(',')).join(' ')} fill="none" strokeWidth="2.5" strokeDasharray="2 5" strokeLinecap="round" style={{ stroke: 'var(--ink)' }}><title>{`Diversion: ${f(p.units)} ${word} ${N[p.from]}→${N[p.to]} via ${p.via.map(x => N[x]).join(', ')}`}</title></polyline>)}
          {Object.entries(P).map(([id, [x, y]]) => { const c = an.ctx.cuts[id], hs = an.hubs.find(h => h.id === id); return <g key={id}><circle cx={x} cy={y} r={hs && hs.over > 0 ? 12 : 9} strokeWidth="3" style={{ fill: hs && hs.over > 0 ? 'var(--bad)' : 'var(--panel)', stroke: c > .5 ? 'var(--bad)' : c > .15 ? 'var(--warn)' : 'var(--ok)' }}><title>{`${N[id]}${hs ? `: sorting ${f(hs.load)} of ${f(hs.eff)} capacity` : ''}`}</title></circle><text className="lbl" x={x + 14} y={india && id === 'MRT' ? y - 10 : india && id === 'DEL' ? y + 12 : y + 4} style={Rg.vb === "0 0 900 600" || india ? { fontSize: 14 } : undefined}>{N[id]}</text></g>; })}
        </svg>
        <div className="legend">Teal: under 85% of remaining capacity. Amber: 85-100%. Red: over capacity. Line width: original capacity. Hub ring: weather cut.{india ? ' Filled red hub: sort centre over capacity. Red dashed lane: road closed (simulated). Shaded band: your route (darker amber/red = more traffic delay). Dotted: diversions in your plan.' : ''}{india && traffic?.live ? ' Lanes follow real road geometry from TomTom.' : ''}</div>
        {india && <>
          <h2 style={{ marginTop: 12 }}>Your shipment</h2>
          <div className="row" style={{ alignItems: 'center' }}>
            <label className="note">From <select value={from} onChange={e => { setFrom(e.target.value); setProposal(null); setSaveMsg('Pending approval cleared because the shipment route changed.'); }}>{Object.keys(P).map(i => <option key={i} value={i}>{N[i]}</option>)}</select></label>
            <label className="note">To <select value={to} onChange={e => { setTo(e.target.value); setProposal(null); setSaveMsg('Pending approval cleared because the shipment route changed.'); }}>{Object.keys(P).map(i => <option key={i} value={i}>{N[i]}</option>)}</select></label>
            <button className="chip" onClick={() => { const a = from; setFrom(to); setTo(a); setProposal(null); setSaveMsg('Pending approval cleared because the shipment route changed.'); }}>Swap</button>
            <label className="note">Parcels / day <input type="number" min="1" max="50000" step="50" value={shipVol} onChange={e => { setShipVol(Math.max(1, Math.min(50000, +e.target.value || 1))); setProposal(null); setSaveMsg('Pending approval cleared because shipment volume changed.'); }} style={{ width: 90, font: 'inherit', padding: '4px 6px', border: '1px solid var(--line)', borderRadius: 6, background: 'var(--bg)', color: 'var(--ink)' }} /></label>
          </div>
          {from === to ? <p className="verdict">Pick two different hubs.</p> : route.best ? <div className="verdict" style={{ borderLeft: `5px solid ${ra.atRisk > .5 ? 'var(--bad)' : risks.length ? 'var(--warn)' : 'var(--ok)'}` }}>
            <b>Planned route: {route.best.hubs.map(h => N[h]).join(' → ')}</b>
            <div className="note" style={{ color: 'var(--ink)' }}>{route.best.legs.some(x => x.lane.roadClosed) ? `${f(route.best.km)} km, ${(route.best.freeMinutes / 60).toFixed(1)} h on a normal day. Closed today (simulated): ${route.best.legs.filter(x => x.lane.roadClosed).map(x => `${N[x.from]} → ${N[x.to]}`).join(', ')}, so this route cannot be used as planned.` : `${(route.best.minutes / 60).toFixed(1)} h for ${f(route.best.km)} km today (${(route.best.freeMinutes / 60).toFixed(1)} h on a normal day${route.best.legs.some(x => x.lane.traffic.live) ? ', TomTom' : ', estimated'}).`}</div>
            <div className="note" style={{ color: 'var(--ink)', marginTop: 4 }}><b>{ra.atRisk > .5 ? `Disruption on this route: about ${f(ra.atRisk)} of your ${f(shipVol)} parcels/day are at risk` : 'No disruption on this route right now'}</b>{ra.atRisk > .5 ? ` — ${[ra.laneGap > .5 && `${f(ra.laneGap)} lose lane capacity on ${N[ra.worstLeg.a]}–${N[ra.worstLeg.b]} (${ra.worstLeg.reason === 'weather' ? 'weather' : ra.worstLeg.reason})`, ra.hubGap > .5 && `${f(ra.hubGap)} more cannot be sorted at ${N[ra.worstHub.id]}`, ra.etaRisk > .5 && `${f(ra.etaRisk)} miss their promise because of ${Math.round(ra.delayMin)} min of road delay`].filter(Boolean).join('; ')}. The plan below is for this shipment.` : '.'}</div>
            {risks.length ? <ul className="why" style={{ marginTop: 6 }}>{risks.map((r, i) => <li key={i} style={{ color: r.level === 'bad' ? 'var(--bad)' : 'var(--ink)' }}>{r.text}</li>)}</ul> : <div className="note">No weather, traffic or capacity risk on the legs of this route.</div>}
            {route.alts.length > 0 && <div className="note" style={{ marginTop: 6 }}><b>Alternatives today:</b> {route.alts.slice(0, 3).map(a => `${a.hubs.map(h => N[h]).join(' → ')} (${(a.minutes / 60).toFixed(1)} h${a.timeOK ? '' : ', too slow for the promise'}${ra.atRisk > .5 && a.room0 < ra.atRisk ? (a.room0 < 1 ? ', no spare room' : `, room for only ${f(a.room0)} ${word}/day`) : ''})`).join(' · ')}</div>}
          </div> : <p className="verdict">No route between {N[from]} and {N[to]}.</p>}
          {route.best && <div className="tscroll"><table><thead><tr><th>Leg</th><th>Travel</th><th>Delay</th><th>Weather cut</th><th>Capacity used</th><th>Source</th></tr></thead><tbody>{route.best.legs.map(({ from: a, to: b, lane: l }) => <tr key={l.key}><td>{N[a]} → {N[b]}</td><td>{l.roadClosed ? 'closed' : `${Math.round(l.travelMin)} min`}</td><td>{l.roadClosed ? '—' : `${Math.round(l.delayMin)} min`}</td><td>{Math.round(l.wcut * 100)}%</td><td style={{ color: l.roadClosed ? 'var(--bad)' : col(l.v / Math.max(1, l.eff)) }}>{l.roadClosed ? '—' : `${Math.round(l.v / Math.max(1, l.eff) * 100)}%`}</td><td>{l.roadClosed ? 'Simulated closure' : l.traffic.live ? `TomTom ${tm(l.traffic.at)}` : 'Estimate'}</td></tr>)}</tbody></table></div>}
          {od?.live && od.routes?.length > 0 && <p className="note" style={{ marginTop: 6 }}><b>Direct road options, door to door (TomTom, {tm(od.at)}):</b> {od.routes.map((r, i) => `${i ? `Alternative ${i}` : 'Fastest'}: ${Math.round(r.km)} km, ${(r.travelMin / 60).toFixed(1)} h (+${Math.round(r.delayMin)} min traffic)${r.events.length ? ', ' + r.events.map(e => `${e.count} ${e.type.toLowerCase().replace(/_/g, ' ')}`).join(', ') : ''}`).join(' · ')}. Shown for context; the plan uses the hub-to-hub legs above.</p>}
          <div className="row" style={{ marginTop: 8, alignItems: 'center' }}>
            <button className="chip" onClick={() => loadTraffic(legKeys ? legKeys.split(',') : [])} disabled={traffic?.loading}>{traffic?.loading ? 'Loading traffic...' : 'Refresh live traffic'}</button>
            <label className="note"><input type="checkbox" checked={useTraffic} onChange={e => setUseTraffic(e.target.checked)} disabled={!traffic?.live} /> Apply live traffic to the analysis</label>
          </div>
          <p className="note">{traffic?.live ? `Live traffic for ${Object.keys(traffic.lanes || {}).length} of ${Rg.L.length} lanes from TomTom (${tm(traffic.at)})${traffic.loading ? ', loading the rest...' : traffic.failed?.length ? `; ${traffic.failed.length} lanes hit the TomTom rate limit and use estimates — press Refresh to retry` : ''}. Road delay changes ETAs and detour costs; it does not change sort or line-haul capacity.` : (traffic?.loading ? 'Loading live traffic from TomTom (can take up to 30 seconds)...' : traffic?.reason || 'Live traffic has not loaded yet. Travel times are estimated at 45 km/h; press Refresh to try again.')}</p>
        </>}
      </section>

      <section className="card"><h2>{india ? 'Region & scenario' : '1. Country, US region & weather'}</h2>
        <label className="note">Region: <select value={rg} onChange={e => pick(e.target.value)} style={{ font: 'inherit', marginLeft: 4, marginBottom: 8 }}><option value="in">North India</option></select></label>
        {rg === 'us' && <label className="note" style={{ display: 'block', marginBottom: 8 }}>US region: <select value={usRegion} onChange={e => pickUSRegion(e.target.value)} style={{ font: 'inherit', marginLeft: 4, marginBottom: 4 }}>{Object.entries(US_REGION_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select><span style={{ display: 'block', fontSize: 12, marginTop: 2 }}>Regional views filter hubs and lanes; boundary hubs may appear in more than one view.</span></label>}
        <p className="note" style={hint}>{Rg.hint}</p>
        <div className="row">{[...Object.entries(Rg.SC).map(([id, s]) => [id, s.name]), ['live', 'Live now']].map(([id, n]) => <button key={id} className="chip" aria-pressed={sid === id} onClick={() => { setSid(id); setProposal(null); setSaveMsg('Pending approval cleared because the scenario changed.'); }}>{n}</button>)}</div>
        {sid === 'live' ? <><LiveBox live={live} Rg={Rg} us={rg === 'us'} region={usRegion} gap={an.gap} word={word} />{live && !live.error && <button className="chip" onClick={() => { setLiveD(d => ({ ...d, [liveKey]: null })); setTimeout(loadLive, 0); }}>Refresh live weather</button>}</> : <p className="note">{scenario?.note}</p>}
        <label className="note">{sid === 'live' ? 'Live weather intensity: actual readings (not adjustable)' : `Saved-scenario intensity: ${k}%`}<input type="range" min="0" max="100" value={k} disabled={sid === 'live'} onChange={e => setK(+e.target.value)} style={{ width: '100%', opacity: sid === 'live' ? .55 : 1 }} /></label>
        {india && <div className="row" style={{ marginTop: 6 }}>
          <label className="note" style={{ flex: 1, minWidth: 150 }}>Hours left in today's dispatch window: {settings.windowH} h<input type="range" min="4" max="24" value={settings.windowH} onChange={e => setSettings(s => ({ ...s, windowH: +e.target.value }))} style={{ width: '100%' }} /></label>
          <label className="note" style={{ flex: 1, minWidth: 150 }}>Extra hours a detour may add: {settings.slackH} h<input type="range" min="1" max="12" value={settings.slackH} onChange={e => setSettings(s => ({ ...s, slackH: +e.target.value }))} style={{ width: '100%' }} /></label>
        </div>}

        <h2 id="quantify" style={{ marginTop: 8 }}>2. Quantify — Your selection{routeView ? `: ${N[from]} → ${N[to]}, ${f(shipVol)} parcels/day` : india ? ': whole network' : ''}</h2>
        {india && <div className="row" role="group" aria-label="Analysis scope"><button className="chip" aria-pressed={scope === 'route'} onClick={() => { setScope('route'); setSel(NONE); setRec(null); setProposal(null); setSaveMsg('Pending approval cleared because the analysis scope changed.'); }}>Your shipment</button><button className="chip" aria-pressed={scope === 'network'} onClick={() => { setScope('network'); setSel(NONE); setRec(null); setProposal(null); setSaveMsg('Pending approval cleared because the analysis scope changed.'); }}>Whole network</button></div>}
        <div className="stats" aria-live="polite" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))' }}>{[[routeView ? 'No capacity / day' : 'Over capacity / day', f(V.gap)], ...(india ? [['Past promise from road delay', f(V.etaRisk)]] : []), ['Physically recovered', f(plan.onTime)], ['Given a new date', f(plan.prm)], ['Still late', f(plan.late)], ['Plan cost / day', money(plan.cost.total)]].map(([a, b]) => <div key={a}><small>{a}</small><span className="big">{b}</span></div>)}</div>
        {india && V.riskAccountingNote && <p className="note">Risk-counting note: {V.riskAccountingNote}</p>}
        <div className="bar" aria-hidden="true">{[[plan.div, 'var(--ok)'], [plan.temp + plan.shift, 'var(--mute)'], [plan.prm, 'var(--warn)'], [plan.late, 'var(--bad)']].map(([v, c], i) => <i key={i} style={{ width: v / t * 100 + '%', background: c }} />)}</div>
        <p className="note">{routeView ? `Your shipment takes its share of the worst bottleneck on its route (lane or sort centre), plus road delay checked against the promise slack in the order data. All figures are estimates.` : `${word[0].toUpperCase() + word.slice(1)} are counted per lane${india ? ' and per hub' : ''}, so one that crosses two damaged lanes is counted twice. Treat totals as an upper bound.${india ? ' All figures are estimates.' : ''}`}</p>
        <p className="verdict" aria-live="polite">{sid === 'live' && !wx ? (live?.error ? 'Live weather could not be loaded, so this page cannot judge live conditions. Pick a saved scenario or refresh later.' : 'Loading live weather...') : !atRisk ? 'No overflow with these conditions. Try another scenario or raise intensity.' : nsel ? `With your plan: ${f(plan.onTime)} ${word} physically recovered, ${f(plan.prm)} given a revised promise, and ${f(plan.late)} late after the revised plan${plan.lateCrit >= .5 ? ` (${f(plan.lateCrit)} SLA-critical)` : ''}. Against the original promise, estimated exposure was ${f(atRisk)} ${word}. Operating cost: ${money(plan.cost.total)} per day.` : `Doing nothing: ${f(atRisk)} ${word} per day miss their promise. Pick a response below.`}</p>
        {calm && <div className="verdict" style={{ borderLeft: '5px solid var(--warn)' }}><b>Early warning: nothing to fix right now</b>
          <div className="note" style={{ color: 'var(--ink)' }}>{anyCut ? (worse ? `Weather is cutting capacity, but today's volume still fits. Overflow would start if conditions got about ${Math.round((worse - 1) * 100)}% worse.` : 'Weather is cutting capacity, but volume still fits even if conditions got much worse.') : 'Weather is not reducing capacity anywhere, so there is nothing for the planner to do.'}</div>
          <div className="note">Closest to capacity: {tight.map(l => `${N[l.a]} to ${N[l.b]} (${Math.round(l.v / Math.max(1, l.eff) * 100)}% used, room for ${f(l.spare)} more)`).join('; ')}.</div>
          {st && stAn.atRisk > 0 && <div className="note" style={{ color: 'var(--ink)' }}>If conditions got about {Math.round((sx - 1) * 100)}% worse: about {f(stAn.gap)} {word}/day over capacity. Suggested response: {selText(st.sel).toLowerCase()}, costing about {money(st.cost.total)} per day.</div>}
          <div className="note" style={{ marginTop: 6 }}>To see the responses in action, try a saved scenario:</div>
          <div className="row" style={{ marginTop: 4 }}>{Object.entries(Rg.SC).filter(([id]) => id !== 'calm').map(([id, sc]) => <button key={id} className="chip" onClick={() => { setSid(id); setProposal(null); setSaveMsg('Pending approval cleared because the scenario changed.'); }}>{sc.name}</button>)}</div></div>}

        <h2 id="optimise">3. Optimise — choose your response</h2>
        <button type="button" className="chip" onClick={recommend} style={{ marginBottom: 8, fontWeight: 700 }}>Recommend a plan</button>
        {rec && <p className="verdict">{rec}</p>}
        {OPTS.map(([key, n]) => <button key={key} className="opt" aria-pressed={sel[key]} onClick={() => tog(key)}><b>{n}</b><span>{desc[key]}</span></button>)}
        {sel.div && V.sol.plans.length > 0 && <><h2>Reroutes the solver chose</h2><ul className="why">{V.sol.plans.slice(0, 4).map((p, i) => <li key={i}>{N[p.from]} to {N[p.to]} via {p.via.map(x => N[x]).join(' and ')}: {f(p.units)} {word} at {cur}{p.unit.toFixed(2)} each{india ? `, ${(p.minutes / 60).toFixed(1)} h vs ${(p.directMin / 60).toFixed(1)} h direct` : ''}.</li>)}{(V.altNotes || []).map((n, i) => <li key={'n' + i} className="note"><i>Why not the faster detour?</i> {n}</li>)}</ul></>}
        <h2 style={{ marginTop: 12 }}>{routeView ? 'Why this route is at risk' : `Why these lanes${india ? ' and hubs' : ''}`}</h2><ul className="why">{w.length || V.hubs.some(h => h.over > 0) || V.etaRisk > .5 ? <>{w.map(l => <li key={l.key}>{N[l.a]} to {N[l.b]}: {l.roadClosed ? 'road closed (simulated)' : `capacity down ${Math.round((1 - l.eff / l.c) * 100)}% (${f(l.c)} to ${f(l.eff)})`}, volume {f(l.v)}{l.v > l.v0 + .5 ? ` (surge from ${f(l.v0)})` : ''}, short by {f(l.over)}.</li>)}{V.hubs.filter(h => h.over > 0).map(h => <li key={h.id}>{N[h.id]} sort centre: {f(h.load)} to sort vs capacity {f(h.eff)} (normally {f(h.cap)}), short by {f(h.over)}.</li>)}{V.etaRisk > .5 && <li>Road delay: about {f(V.etaRisk)} {word} {routeView ? `on this route (${Math.round(V.delayMin)} min of delay)` : `on ${V.items.filter(i => i.kind === 'eta').map(i => i.key.split('-').map(x => N[x]).join('–')).join(', ')}`} would arrive after their promise (estimate from order slack).</li>}</> : <li>{routeView ? 'Every leg and hub on this route is within capacity and on time.' : `All lanes${india ? ' and hubs' : ''} within capacity.`}</li>}</ul>
      </section>
    </div>

    <section className="card" id="recommend" style={{ borderLeft: '5px solid var(--ok)' }}><h2>4. Recommended plan{routeView ? ` for ${N[from]} → ${N[to]} (${f(shipVol)} parcels/day)` : india ? ' for the whole network' : ''}</h2>
      {!atRisk ? <p className="verdict">{routeView ? `Nothing to fix for ${N[from]} → ${N[to]}: weather, traffic and capacity on every leg are fine. Do nothing.` : 'Nothing to fix: every lane and hub is within capacity. Do nothing.'}</p> : <>
        <p className="verdict" style={{ fontSize: 17 }}>{selText(best.sel)}</p>
        <table><tbody>
          <tr><th>Route changes</th><td>{routeView ? `Planned: ${route.best.hubs.map(h => N[h]).join(' → ')}. ` : ''}{[...V.lanes.filter(l => l.roadClosed).map(l => `${N[l.a]}–${N[l.b]} closed`), ...V.lanes.filter(l => !l.roadClosed && l.over > 0).slice(0, 4).map(l => `${N[l.a]}–${N[l.b]} reduced to ${f(l.eff)}/day`)].join('; ') || 'No lane closed or reduced'}.{best.sel.div && best.div > .5 ? ` Divert ${f(best.div)}: ${V.sol.plans.slice(0, 3).map(p => `${N[p.from]}→${N[p.to]} via ${p.via.map(x => N[x]).join(', ')}${routeView ? ` (${(p.minutes / 60).toFixed(1)} h)` : ''}`).join('; ')}.${(V.altNotes || []).length ? ' ' + V.altNotes.join(' ') : ''}` : ' No diversion.'}</td></tr>
          <tr><th>Incremental operating cost</th><td><b>{money(best.cost.total)} / day</b>: transport {money(best.cost.transport)}, temporary capacity {money(best.cost.temporary)}, promise credits {money(best.cost.credits)}. Assumed trust and late penalties are separate: {money(best.shadow.trust + best.shadow.late)}. Total modelled objective: <b>{money(best.objective)} / day</b>.</td></tr>
          <tr><th>Delivery impact</th><td>{f(best.onTime)} physically recovered, {f(best.prm)} given a revised promise, {f(best.late)} late after the revised plan{best.lateCrit >= .5 ? ` (${f(best.lateCrit)} SLA-critical)` : ''}. Doing nothing: {f(cmp.doNothing.late)} late against the original promise ({f(cmp.doNothing.lateCrit)} SLA-critical).</td></tr>
          <tr><th>Capacity impact</th><td>Restored {f(best.temp + best.shift)} {word}/day with temporary capacity{best.temp > .5 && india ? ` (market trucks ready in ${C.laneTemp.activationH} h)` : ''}{best.shift > .5 ? ` (sort shift ready in ${C.shift.activationH} h)` : ''}; diverted {f(best.div)}. Remaining bottlenecks: {[...V.lanes.filter(l => l.over > 0).slice(0, 3).map(l => `${N[l.a]}–${N[l.b]}`), ...V.hubs.filter(h => h.over > 0).map(h => N[h.id] + ' hub')].join(', ') || 'none'}; {f(Math.max(0, V.atRisk - best.onTime))} {word} still need a new date or will be late.</td></tr>
          <tr><th>Why this plan</th><td>Lowest total modelled cost of the 16 combinations{nextAlt ? `: ${money(nextAlt.objective - best.objective)} per day better than the next option (${selText(nextAlt.sel)}), once the assumed trust cost of revised promises and the cost of late ${word} are counted` : ''}. {best.sel.pri ? 'SLA-critical parcels get capacity first. ' : ''}{best.sel.prm && best.prm > .5 ? `Promise changes are used only for the ${f(best.prm)} that no physical fix can carry in time.` : ''}</td></tr>
        </tbody></table>
        <h3 style={{ margin: '14px 0 6px', fontSize: 14 }}>Line-by-line cost breakdown</h3>
        <div style={{ overflowX: 'auto' }}><table><thead><tr><th>Cost item</th><th>Quantity</th><th>Unit cost</th><th>Calculation</th><th>Cost / day</th><th>Basis</th></tr></thead><tbody>
          <tr><td>Rerouted parcels</td><td>{f(best.div)}</td><td>{money2(best.div > 0 ? best.cost.transport / best.div : 0)} / parcel</td><td>{f(best.div)} × {money2(best.div > 0 ? best.cost.transport / best.div : 0)}</td><td>{money(best.cost.transport)}</td><td>Assumption: modelled path cost from distance, handling and travel time</td></tr>
          <tr><td>Temporary transport capacity</td><td>{f(best.temp)}</td><td>{money(C.laneTemp.cost)} / parcel</td><td>{f(best.temp)} × {money(C.laneTemp.cost)}</td><td>{money(best.temp * C.laneTemp.cost)}</td><td>Assumption: configured temporary-capacity unit cost</td></tr>
          <tr><td>Extra sorting shift</td><td>{f(best.shift)}</td><td>{money(C.shift?.cost || 0)} / parcel</td><td>{f(best.shift)} × {money(C.shift?.cost || 0)}</td><td>{money(best.shift * (C.shift?.cost || 0))}</td><td>{C.shift ? 'Assumption: configured shift cost; staffing availability is not verified' : 'Not configured for this region'}</td></tr>
          <tr><td>Promise credits</td><td>{f(best.prm)}</td><td>{money(C.credit)} / revised parcel</td><td>{f(best.prm)} × {money(C.credit)}</td><td>{money(best.cost.credits)}</td><td>Assumption: configured customer credit</td></tr>
          <tr><td>Customer-trust penalty</td><td>{Math.round(best.prm) + Math.round(best.prmCrit)} weighted parcel units</td><td>{money(C.trust)} / unit</td><td>({Math.round(best.prm)} + {Math.round(best.prmCrit)}) × {money(C.trust)}</td><td>{money(best.shadow.trust)}</td><td>Assumption: proxy penalty, not measured revenue or trust loss</td></tr>
          <tr><td>Late-parcel penalty</td><td>{f(best.late - best.lateCrit)} standard + {f(best.lateCrit)} SLA-critical</td><td>{money(C.lateStd)} / standard; {money(C.lateCrit)} / critical</td><td>({f(best.late - best.lateCrit)} × {money(C.lateStd)}) + ({f(best.lateCrit)} × {money(C.lateCrit)})</td><td>{money(best.shadow.late)}</td><td>Assumption: proxy penalty, not measured actual loss</td></tr>
          <tr><th colSpan={4}>Total modelled objective</th><th>{money(best.objective)} / day</th><td>Operating cost + assumed trust + assumed late penalties</td></tr>
        </tbody></table></div>
        <p className="note">All unit costs and penalties are illustrative assumptions, not any real carrier's rates. Transport unit cost is the average modelled path cost for the parcels diverted in this plan.</p>
        <h3 style={{ margin: '14px 0 6px', fontSize: 14 }}>Feasibility checklist for this recommendation</h3>
        {feasibility.some(c => c.pass === false) && <p className="note" style={{ color: 'var(--bad)', fontWeight: 600 }}>Warning: at least one check below fails. This is still the lowest-cost option, but review the failed check before approving.</p>}
        <div style={{ overflowX: 'auto' }}><table><thead><tr><th>Check</th><th>Status</th><th>What this means</th></tr></thead><tbody>{feasibility.map((check, i) => <tr key={i}><td>{check.label}</td><td><b style={{ color: check.pass === null ? 'var(--muted)' : check.pass ? 'var(--ok)' : 'var(--bad)' }}>{check.pass === null ? 'N/A' : check.pass ? 'PASS' : 'FAIL'}</b></td><td>{check.detail}</td></tr>)}</tbody></table></div>
        <p className="note">These checks validate constraints represented in the prototype only. They do not verify live truck/driver availability, actual rosters, or operational execution.</p>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="chip" onClick={() => setSel(best.sel)}>Apply to my selection</button>
          <button className="chip" style={{ fontWeight: 700 }} onClick={() => proposeCurrent(best.sel, 'Lowest total modelled cost')}>Send for approval</button>
          {nsel > 0 && JSON.stringify(sel) !== JSON.stringify(best.sel) && <button className="chip" onClick={() => proposeCurrent(sel, 'Manager-selected plan')}>Send my selection for approval</button>}
        </div>
        <h2 style={{ marginTop: 12 }}>Alternatives</h2>
        <div style={{ overflowX: 'auto' }}><table><thead><tr><th>Plan</th><th>Physically recovered</th><th>Revised promise</th><th>Late after plan (SLA-critical)</th><th>Cost / day</th><th>Total modelled</th><th></th></tr></thead>
          <tbody>{[...cmp.ranked.slice(0, 6), ...(cmp.ranked.slice(0, 6).includes(cmp.doNothing) ? [] : [cmp.doNothing])].map((p, i) => <tr key={i} style={p === best ? { fontWeight: 700 } : undefined}><td>{p === best ? '★ ' : ''}{selText(p.sel)}</td><td>{f(p.onTime)}</td><td>{f(p.prm)}</td><td>{f(p.late)} ({f(p.lateCrit)})</td><td>{money(p.cost.total)}</td><td>{money(p.objective)}</td><td><button className="chip" style={{ padding: '2px 8px' }} onClick={() => setSel(p.sel)}>Use</button></td></tr>)}</tbody></table></div>
        <p className="note">Total modelled = operating cost + assumed trust cost of revised promises + assumed late-parcel penalties. The allocation is a min-cost flow over the risk buckets in this model; diversion paths use a greedy reroute approximation. All cost parameters are assumptions.</p>
      </>}
      <h3 style={{ margin: '14px 0 6px', fontSize: 14 }}>Baseline comparison — current scenario</h3>
      <p className="note">These are modelled policy comparisons on the same invented network and assumptions, not evidence of real-world performance. A baseline may be cheaper than the best of the 16 intervention combinations; if so, that is a useful finding, not a result to hide.</p>
      <div style={{ overflowX: 'auto' }}><table><thead><tr><th>Policy</th><th>Physically recovered</th><th>Revised promise</th><th>Late after plan</th><th>Operating cost / day</th><th>Total modelled cost / day</th></tr></thead><tbody>
        {[{ label: 'Network Watch optimiser (best of 16)', p: best }, { label: 'Do nothing', p: cmp.doNothing }, { label: 'Diversion only (no temporary capacity or promise changes)', p: diversionOnly }, { label: 'Reset every estimated at-risk parcel', p: resetBaseline }].map((row, i) => <tr key={i}><td>{row.label}</td><td>{f(row.p.onTime)}</td><td>{f(row.p.prm)}</td><td>{f(row.p.late)}</td><td>{money(row.p.cost.total)}</td><td>{money(row.p.objective)}</td></tr>)}
      </tbody></table></div>
      <h3 style={{ margin: '14px 0 6px', fontSize: 14 }}>Across saved scenarios — unweighted averages</h3>
      <div style={{ overflowX: 'auto' }}><table><thead><tr><th>Policy</th><th>Average late parcels / day</th><th>Average total modelled cost / day</th></tr></thead><tbody>
        {[['Network Watch optimiser', 'optimizer'], ['Do nothing', 'noAction'], ['Diversion only', 'diversionOnly'], ['Reset all estimated at-risk parcels', 'reset']].map(([label, key]) => <tr key={key}><td>{label}</td><td>{f(avgLate(key))}</td><td>{money(avg(key))}</td></tr>)}
      </tbody></table></div>
      <p className="note">Averages give each saved scenario equal weight, regardless of volume. These comparisons only show how policies behave inside the current synthetic model. To test whether Network Watch is actually better, use historical shipment-level volumes and promised/actual delivery times, lane and hub capacities, observed disruption windows, real intervention costs, and the actions managers actually took.</p>
    </section>

    <section className="card" id="approve"><h2>5. Explain and approve</h2>
      <button className="go" type="button" onClick={explain} disabled={ex?.loading} style={{ font: 'inherit', fontWeight: 700, background: 'var(--sel)', color: 'var(--selt)', border: 0, borderRadius: 6, padding: '10px 16px', cursor: 'pointer', width: '100%' }}>{ex?.loading ? 'Writing...' : 'Explain my current plan'}</button>
      {ex?.text && <div className="verdict"><div>{ex.text}</div><div className="note">Source: {ex.source}. Written only from the numbers above.</div></div>}

      <h2 style={{ marginTop: 14 }}>Operations copilot</h2>
      <p className="note" style={hint}>Ask in English or Hinglish; the AI copilot replies in your language (if the AI is busy, a rule-based answer is shown in English). Answers come from the same data and optimiser as this page, with sources. The copilot can propose a plan; only you can approve it.</p>
      <p className="verdict" style={{ fontWeight: 400, margin: '0 0 8px' }}><b>Answering for:</b> {routeView ? `${N[from]} → ${N[to]}, ${f(shipVol)} parcels/day (planned ${route.best.hubs.map(h => N[h]).join(' → ')})` : `the whole ${Rg.name} network`} · {scName}{india ? ` · traffic ${trafficSource.live ? 'live' : 'estimated'}` : ''} · {atRisk > .5 ? `${f(atRisk)} ${word}/day at risk` : 'nothing at risk'}</p>
      <div className="row">{(routeView ? [
        `Why is ${N[from]} → ${N[to]} at risk?`,
        'What is the lowest-cost feasible recovery plan?',
        'How much extra will rerouting cost?',
        'How many parcels will miss their delivery promise if we do nothing?',
        `What if we add an extra shift instead of diverting all the parcels?`,
        `${N[from].split(' ')[0]} se ${N[to].split(' ')[0]} ka route kaisa hai?`,
        ...(ra?.worstHub ? [`Why is ${N[ra.worstHub.id]} backing up tonight?`] : [])
      ] : ['Why is Lucknow backing up tonight?', 'Which lanes between Jaipur and Delhi are at risk?', 'What is the lowest-cost feasible recovery plan?', 'How much extra will rerouting cost?', 'How many parcels will miss their delivery promise if we do nothing?', 'What if we add an extra shift instead of diverting all the parcels?']).map(s => <button key={s} className="chip" style={{ fontSize: 13 }} onClick={() => ask(s)} disabled={asking}>{s}</button>)}</div>
      <div style={{ maxHeight: 420, overflowY: 'auto' }}>{chat.map((m, i) => <div key={i} className="verdict" style={{ fontWeight: m.role === 'user' ? 700 : 400, borderLeft: m.role === 'user' ? '5px solid var(--line)' : '5px solid var(--ok)', whiteSpace: 'pre-wrap' }}>
        {m.text}{m.role === 'assistant' && m.mode && <div className="note" style={{ marginTop: 4 }}>{m.mode === 'gemini' ? 'Gemini, grounded in tool results' : m.mode === 'rules' ? (m.note || 'Rule-based answer') : ''}</div>}<Evidence items={m.evidence} /></div>)}<div ref={chatEnd} /></div>
      <form className="row" onSubmit={e => { e.preventDefault(); ask(); }}><input value={q} onChange={e => setQ(e.target.value)} placeholder="e.g. Agra corridor mein kitne parcels late honge?" aria-label="Ask the copilot" style={{ flex: 1, minWidth: 200, font: 'inherit', padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 6, background: 'var(--bg)', color: 'var(--ink)' }} /><button className="chip" type="submit" disabled={asking || !q.trim()} style={{ fontWeight: 700 }}>{asking ? 'Thinking...' : 'Ask'}</button></form>

      {proposal && <div className="verdict" style={{ borderLeft: '5px solid var(--warn)' }}>
        <b>Waiting for approval: {selText(proposal.sel)}</b>
        <div className="note" style={{ color: 'var(--ink)' }}>{(() => { const p = allocate(Rg, V, proposal.sel); return `${f(p.onTime)} physically recovered, ${f(p.prm)} rescheduled, ${f(p.late)} late after the revised plan, ${money(p.cost.total)} per day under current conditions.`; })()} Proposed by the {proposal.from}{proposal.reason ? `: ${proposal.reason}` : ''}.</div>
        <div className="row" style={{ marginTop: 8 }}>
          <input value={approver} onChange={e => setApprover(e.target.value)} placeholder="Your name" aria-label="Approver name" style={{ font: 'inherit', padding: '6px 8px', border: '1px solid var(--line)', borderRadius: 6, background: 'var(--panel)', color: 'var(--ink)' }} />
          <input value={note} onChange={e => setNote(e.target.value)} placeholder="Note (optional)" aria-label="Decision note" style={{ flex: 1, minWidth: 160, font: 'inherit', padding: '6px 8px', border: '1px solid var(--line)', borderRadius: 6, background: 'var(--panel)', color: 'var(--ink)' }} />
          <button className="chip" style={{ fontWeight: 700 }} disabled={saving} onClick={() => decide('approved')}>Approve</button>
          <button className="chip" disabled={saving} onClick={() => decide('rejected')}>Reject</button>
        </div>
        <div className="note">Approval records the decision only. It does not change any real route, staffing or delivery promise.</div>
      </div>}
      {saveMsg && <p className="note" style={{ color: 'var(--ink)' }}>{saveMsg}</p>}
      <h2 style={{ marginTop: 12 }}>Decision history</h2>
      {(() => { const items = [...(decisions.items || []).map(d => ({ ...d, stored: true })), ...(decisions.local || [])].sort((a, b) => new Date(b.decided_at) - new Date(a.decided_at)).slice(0, 10); return items.length ? <ul className="why">{items.map((d, i) => <li key={i}><b>{d.decision}</b> by {d.approver} on {tm(d.decided_at)}: {(d.plan?.actions || []).join(' + ') || 'Do nothing'}{d.plan?.scenario ? ` (${d.plan.scenario})` : ''}{d.plan?.incremental_cost != null ? `, ${d.plan.currency || ''}${Number(d.plan.incremental_cost).toLocaleString('en-IN')}/day` : ''}{d.note ? ` — "${d.note}"` : ''} <i>{d.stored ? 'Supabase' : 'this browser only'}</i></li>)}</ul> : <p className="note">No decisions yet.{decisions.reason ? ` ${decisions.reason}` : ''}</p>; })()}
    </section>

    <Forecast Rg={Rg} lanes={an.lanes} hubs={an.hubs} />
    <section className="card"><details open={!india}><summary><h2 style={{ display: 'inline' }}>{india && route.best ? `Weather on your route (${route.best.hubs.map(h => N[h]).join(' → ')})` : 'Weather at each hub'}</h2></summary>
      {wx ? <table style={{ marginTop: 8 }}><thead><tr><th>Hub</th><th>Gust ({metric ? 'km/h' : 'mph'})</th><th>Rain (mm/h)</th>{metric ? <th>Visibility (m)</th> : <th>Snow (cm/h)</th>}<th>Capacity cut</th></tr></thead><tbody>{wxRows.map(id => <tr key={id}><td>{N[id]}</td><td>{wx[id] ? Math.round(wx[id].gust * (metric ? 1.609 : 1)) : (sid === 'live' ? 'no data' : 'calm')}</td><td>{wx[id] ? (+(wx[id].rain || 0)).toFixed(1) : '—'}</td>{metric ? <td>{wx[id]?.vis != null ? Math.round(wx[id].vis) : '—'}</td> : <td>{wx[id] ? (+(wx[id].snow || 0)).toFixed(1) : '—'}</td>}<td>{Math.round(an.ctx.cuts[id] * 100)}%</td></tr>)}</tbody></table> : <p className="note">No weather data loaded.</p>}
      {india && route.best && wx && <details style={{ marginTop: 8 }}><summary className="note">All North India hubs</summary><table><tbody>{Object.keys(P).filter(id => !wxRows.includes(id)).map(id => <tr key={id}><td>{N[id]}</td><td>{wx[id] ? `${Math.round(wx[id].gust * 1.609)} km/h` : '—'}</td><td>{wx[id] ? `${(+(wx[id].rain || 0)).toFixed(1)} mm/h` : '—'}</td><td>{wx[id]?.vis != null ? `${Math.round(wx[id].vis)} m` : '—'}</td><td>{Math.round(an.ctx.cuts[id] * 100)}%</td></tr>)}</tbody></table></details>}
      <p className="note">Rule: gusts above {metric ? '56 km/h (35 mph)' : '35 mph'} start cutting a hub's capacity (full cut at {metric ? '145 km/h' : '90 mph'}). Heavy rain cuts up to 50%{metric ? ', fog or dust below 1,000 m visibility up to 50%' : ' and heavy snow up to 60%'}. A lane loses exactly the cut shown for its worse end (never more than 95%){india ? '; a sort centre loses half of its own weather cut' : ''}. {sid === 'live' && live?.fetchedAt ? `Readings: Open-Meteo, ${tm(live.fetchedAt)}.` : 'Readings: saved scenario (illustrative).'}</p>
    </details></section>
  </main>);
}
