import { describe, expect, it } from 'vitest';
import { createRun, evalCond, findableClues, type GameEvent, type Snapshot } from '../sim';
import { IMPACT_CRITICAL, IMPACT_HIGH, STAKEHOLDER_LINES, answerFor, cases, type CaseFile } from './index';

/**
 * Every line the game can show, at every tick of a set of scripted runs, held
 * against what the city is doing at that tick. A line is shown when:
 * - a clue's `when` holds (a look or a hint could show its text now);
 * - a question is asked (its answer for this tick, as answerFor picks it from `answer`, `answersBefore` and `answerBefore`);
 * - an event in the log is said (timeline messages, consequences, outcomes, acknowledgements, the nudge);
 * - customer impact is past an escalation threshold (the stakeholder's escalation for it);
 * - a building's log rule holds (each of its lines can be drawn).
 * The notebook only repeats a clue with the time it was found, so it is checked when found.
 */

interface Ctx {
  c: CaseFile;
  snap: Snapshot;
  /** the city's error rate for each of the last 60 ticks, this one included */
  recentErr: number[];
  log: readonly GameEvent[];
  /** the same case a few ticks before any trouble */
  healthy: Snapshot;
}

interface Rule {
  name: string;
  match: RegExp;
  holds(x: Ctx): boolean;
}

const deployed = (x: Ctx, target?: string) => x.log.some((e) => e.type === 'deploy' && (target === undefined || e.target === target));
const node = (x: Ctx, id: string) => x.snap.nodes[id]!;
const below = (x: Ctx, id: string) => node(x, id).arrivals < x.healthy.nodes[id]!.arrivals;
const errNow = (x: Ctx) => x.snap.impact.errorRate;
const share = (x: Ctx) => x.snap.impact.failed / x.c.lose.maxFailedRequests;

/** Machine-checked claims. A line that matches a rule must make that rule hold at the tick it is shown. */
const RULES: Rule[] = [
  { name: 'trouble words need recent errors', match: /\bdown\b|\berrors\b|timing out|still failing/i, holds: (x) => x.recentErr.some((e) => e >= 0.01) },
  { name: '"most people" needs most requests failing', match: /most people/i, holds: (x) => errNow(x) > 0.5 },
  { name: 'nothing shipped only before any deploy', match: /nothing has shipped/i, holds: (x) => !deployed(x) },
  { name: 'nothing gone out only before any deploy', match: /nothing has gone out/i, holds: (x) => !deployed(x) },
  { name: 'only the orders deploy so far', match: /just a small orders deploy/i, holds: (x) => deployed(x, 'orders') && !deployed(x, 'filter') },
  { name: 'two changes, orders first', match: /two changes went out|two things this afternoon/i, holds: (x) => {
    const at = (t: string) => x.log.find((e) => e.type === 'deploy' && e.target === t)?.tick;
    const o = at('orders');
    const f = at('filter');
    return o !== undefined && f !== undefined && o < f && x.snap.changes.filter((ch) => !ch.byPlayer).length === 2;
  } },
  { name: 'customer impact past half way', match: /past half way/i, holds: (x) => share(x) >= IMPACT_HIGH },
  { name: 'customer impact over 80 percent', match: /over 80 percent/i, holds: (x) => share(x) >= IMPACT_CRITICAL },
  { name: 'no orders deploy only before it', match: /no orders deploy/i, holds: (x) => !deployed(x, 'orders') },
  { name: 'out of CPU only while the edge is full', match: /out of CPU|CPU is pinned|spending their CPU/i, holds: (x) => node(x, 'edge').saturation > 0.95 },
  { name: 'normal CPU only while the edge has room', match: /CPU looks normal/i, holds: (x) => node(x, 'edge').saturation < 0.8 },
  { name: 'behind the edge, fewer requests', match: /behind the edge/i, holds: (x) => ['web', 'api', 'cache', 'accounts', 'orders', 'db'].every((id) => below(x, id)) },
  { name: 'orders sees fewer requests', match: /orders .*fewer requests/i, holds: (x) => below(x, 'orders') },
  { name: 'orders not failing', match: /orders service is not failing/i, holds: (x) => node(x, 'orders').errorRate < 0.01 },
  { name: 'the database is quieter', match: /quieter/i, holds: (x) => below(x, 'db') },
  { name: 'the database is not in trouble', match: /It looks normal/i, holds: (x) => node(x, 'db').errorRate < 0.01 && node(x, 'db').saturation < 0.8 },
  { name: 'nothing broken needs no errors', match: /Nothing is broken|All quiet/i, holds: (x) => errNow(x) < 0.01 },
  { name: 'the filter is off', match: /filter is off/i, holds: (x) => x.snap.params.filter?.enabled === false },
  { name: 'rolled back rules', match: /rolled back everywhere|yesterday's rules/i, holds: (x) => x.snap.flags.filter?.rules === undefined },
  { name: 'rules update out today', match: /\ba rules update for the filter|pushed a rules update|Rules update 412 went out/i, holds: (x) => deployed(x, 'filter') },
  { name: 'a third of visitors turned away', match: /a third of visitors/i, holds: (x) => { const g = node(x, 'gate'); return g.dropped / g.arrivals > 0.3 && g.dropped / g.arrivals < 0.37; } },
  { name: 'no block at the gate', match: /no block at the gate/i, holds: (x) => x.snap.flags.gate?.blocked === undefined },
  { name: 'the api, doubled and not busy', match: /twice the servers/i, holds: (x) => x.snap.params.api!.instances === 8 && node(x, 'api').saturation < 0.8 },
  { name: 'the edge serves less after a restart', match: /edge serves less/i, holds: (x) => x.snap.params.edge!.capacityMul < 1 },
  { name: 'orders short-handed', match: /orders service restarted/i, holds: (x) => x.snap.params.orders!.capacityMul < 1 },
  { name: 'the wording fixes', match: /wording fixes|wording on the order page|orders deploy and then/i, holds: (x) => deployed(x, 'orders') },
  { name: 'a small orders deploy, just before the rules', match: /small orders deploy, and just after it/i, holds: (x) => {
    const at = (t: string) => x.log.find((e) => e.type === 'deploy' && e.target === t)?.tick;
    const o = at('orders');
    const f = at('filter');
    return o !== undefined && f !== undefined && f > o && f - o <= 30;
  } },
  { name: 'the site is back', match: /back for customers|going through again/i, holds: (x) => errNow(x) < 0.01 },
  // building logs
  { name: 'the edge is busy on request checks', match: /worker busy for 4000 ms/i, holds: (x) => node(x, 'edge').saturation > 0.95 && x.snap.flags.filter?.rules === '412' && x.snap.params.filter?.enabled === true },
  { name: 'the edge turns visitors away', match: /request queue full, turning visitors away/i, holds: (x) => node(x, 'edge').dropped > 0 },
  { name: 'services behind the edge are healthy', match: /upstream services healthy/i, holds: (x) => ['web', 'api', 'cache', 'accounts', 'orders', 'db'].every((id) => node(x, id).errorRate < 0.01 && node(x, id).saturation < 0.95) },
  { name: 'request checks within budget', match: /request checks within budget/i, holds: (x) => node(x, 'edge').saturation < 0.95 },
  { name: 'the gate block is on', match: /block list active/i, holds: (x) => x.snap.flags.gate?.blocked === true },
  { name: 'orders has a backlog', match: /orders running at capacity, requests waiting/i, holds: (x) => node(x, 'orders').saturation > 0.95 && node(x, 'orders').queue > 0 },
  { name: 'orders processing normally', match: /orders processing normally/i, holds: (x) => node(x, 'orders').errorRate < 0.01 && node(x, 'orders').saturation < 0.95 },
  { name: 'the shop drops orders', match: /order queue is full, dropping orders/i, holds: (x) => (x.snap.nodes.shop?.dropped ?? 0) > 0 },
  { name: 'the shop handler is slower', match: /handler is slower than before/i, holds: (x) => x.snap.flags.shop?.build === 'v2' },
  { name: 'the ledger is quiet', match: /ledger is quiet/i, holds: (x) => (x.snap.nodes.ledger?.saturation ?? 1) < 0.5 },
  // the tutorial
  { name: 'a new shop build', match: /put out a new shop build|shop got a new build|new shop build today/i, holds: (x) => deployed(x, 'shop') },
  { name: 'orders started to fail', match: /before the orders started to fail/i, holds: (x) => x.recentErr.some((e) => e >= 0.01) },
  { name: 'a build about to go out', match: /about to go out/i, holds: (x) => !deployed(x, 'shop') },
  // wide-removal
  { name: 'the removal command has run', match: /removal command Owen ran|I got one of the inputs wrong|One input to the removal command was wrong|^The index and placement\.|servers the command took also ran/i, holds: (x) => deployed(x, 'billing') },
  { name: 'nothing taken before the command', match: /^Nothing yet\.|Nothing has been taken/i, holds: (x) => !deployed(x, 'billing') },
  { name: 'billing is slow', match: /Billing has been slow|usage reports running slow|for the slowness/i, holds: (x) => x.healthy.nodes.billing!.latencyMs > 300 },
  { name: 'the index turns away most lookups', match: /index (?:has lost most of its servers and )?turns away most lookups|index is not answering most lookups/i, holds: (x) => node(x, 'index').errorRate > 0.5 },
  { name: 'the index has lost its servers', match: /index has lost most of its servers|most index servers are gone/i, holds: (x) => x.snap.flags.index?.down === true },
  { name: 'the index turns lookups away', match: /turning lookups away/i, holds: (x) => x.snap.flags.index?.down === true && node(x, 'index').dropped > 0 },
  { name: 'the index answers', match: /lookups answered normally/i, holds: (x) => x.snap.flags.index?.down === undefined && node(x, 'index').errorRate < 0.01 },
  { name: 'placement has lost its servers', match: /most placement servers are gone/i, holds: (x) => x.snap.flags.placement?.down === true },
  { name: 'placement turns writes away', match: /turning writes away/i, holds: (x) => x.snap.flags.placement?.down === true && node(x, 'placement').dropped > 0 },
  { name: 'placement places writes', match: /new writes placed normally/i, holds: (x) => x.snap.flags.placement?.down === undefined && node(x, 'placement').errorRate < 0.01 },
  { name: 'reads back, writes not', match: /Reading (?:from storage )?works again/i, holds: (x) => node(x, 'index').errorRate < 0.01 && x.snap.flags.index?.down === undefined && x.snap.flags.placement?.down === true && node(x, 'placement').errorRate > 0.01 },
  { name: 'writes failing at placement', match: /some writes failing at placement/i, holds: (x) => node(x, 'index').errorRate < 0.01 && node(x, 'placement').errorRate > 0.01 },
  { name: 'storage is failing', match: /while storage is failing|storage is (?:still )?failing/i, holds: (x) => node(x, 'storage').errorRate > 0.01 },
  { name: 'the admin page fails only while reads fail', match: /admin page will not load/i, holds: (x) => x.snap.flags.index?.down === true && node(x, 'storage').errorRate > 0.01 },
  { name: 'storage failing for most customers', match: /Storage is still failing for most|Customers say storage is failing/i, holds: (x) => node(x, 'storage').errorRate > 0.5 },
  { name: 'reads fail only while the index is down', match: /could not read a visitor's page|could not fetch a machine image|could not load function code/i, holds: (x) => x.snap.flags.index?.down === true && node(x, 'storage').errorRate > 0.01 },
  { name: 'writes turned away at placement', match: /storage turned the write away/i, holds: (x) => node(x, 'placement').dropped > 0 },
  { name: 'storage is answering', match: /storage is answering|requests answered normally/i, holds: (x) => node(x, 'storage').errorRate < 0.01 },
  { name: 'most customers', match: /most customers/i, holds: (x) => errNow(x) > 0.5 },
  { name: 'the services built on storage are fine in themselves', match: /room to spare\. Their errors come from/i, holds: (x) => ['console', 'launcher', 'functions'].every((id) => x.snap.params[id]!.enabled && node(x, id).saturation < 0.8 && node(x, id).errorRate > 0.01) },
  { name: 'the services built on storage answer', match: /They are answering normally/i, holds: (x) => ['console', 'launcher', 'functions'].every((id) => node(x, id).errorRate < 0.01) },
  { name: 'a building has room to spare', match: /(\w+) workers free, room to spare/i, holds: (x) => {
    // which building's log said it is not in the text's rule; all three are judged
    return ['console', 'launcher', 'functions'].every((id) => !x.snap.params[id]!.enabled || node(x, id).saturation < 0.8);
  } },
  { name: 'nothing failing', match: /I see nothing failing/i, holds: (x) => errNow(x) < 0.01 },
  { name: 'some requests failing', match: /Some requests are failing/i, holds: (x) => errNow(x) >= 0.01 },
  { name: 'servers taken by the command', match: /^The command ran again and took still more/i, holds: (x) => x.snap.flags.billing?.removed === true && x.snap.flags.index?.down === true && x.snap.flags.placement?.down === true },
  { name: 'removal command done', match: /removal command finished/i, holds: (x) => x.snap.flags.billing?.removed === true },
  { name: 'the servers are back', match: /servers the removal command took are back/i, holds: (x) => x.snap.flags.billing?.removed === undefined },
  { name: 'the index is up', match: /full restart of the index is done|The index is back up/i, holds: (x) => x.snap.flags.index?.down === undefined },
  { name: 'placement is up', match: /Placement has restarted/i, holds: (x) => x.snap.flags.placement?.down === undefined },
  { name: 'the index restart did not take', match: /index restart did not take/i, holds: (x) => x.snap.flags.index?.down === true && x.snap.flags.billing?.removed === true },
  { name: 'the index was not back as placement started', match: /the index was not back when placement started up/i, holds: (x) => x.log.some((e) => e.type === 'action_failed' && e.actionId === 'restart_placement') },
  { name: 'the front door restarting', match: /storage front door is restarting/i, holds: (x) => x.snap.params.storage!.enabled === false },
  { name: 'the console restarting', match: /console is restarting/i, holds: (x) => x.snap.params.console!.enabled === false },
  { name: 'the launcher doubled and not busy', match: /launcher runs on double the servers/i, holds: (x) => x.snap.params.launcher!.instances === 4 && node(x, 'launcher').saturation < 0.8 },
  { name: 'nobody has restarted the index in full', match: /^Not here, not for years|restarted the index in full for years/i, holds: (x) => x.snap.flags.index?.restarted !== 'full' },
  { name: 'the player restarted the index in full', match: /Today, by us/i, holds: (x) => x.snap.flags.index?.restarted === 'full' },
];

/**
 * Lines no rule above can judge by itself, read by hand against every state the
 * runs below reach. Each is listed with why it holds; a new line fails this test
 * until it is given a rule or added here.
 */
const READ_BY_HAND: Record<string, string> = {
  // edge-rule
  'Volume is normal. Same sources as yesterday. No sign of an attack.': 'the case has no attack; arrivals at the gate are constant',
  'Traffic volume is normal and comes from the usual places. This does not look like an attack.': 'as above',
  'No network changes from my team today. I checked.': 'nothing in the case changes the network; the gate block is the player\'s',
  'Nobody on the network team changed anything today.': 'as above',
  'Customers say the site is down. Are we being attacked? What do I tell them?': 'gated on most requests failing; rule "trouble words" checks it too',
  'I have not heard anything new in a while, and customers keep asking. Can you give me something to post?': 'makes no claim about the city',
  'Thanks, that is clear. I will post it as it is.': 'acknowledgement',
  'Oh good, that is easy to explain. Sending it out now.': 'acknowledgement',
  'Customer impact is past half way and the complaints keep coming. Where are we?': 'rule "past half way"; complaints come only while requests fail, and the share grows only then',
  'Customer impact is over 80 percent. Much more of this and there is no saving today. Please get it fixed.': 'rule "over 80 percent"; the run is lost at 100 percent',
  // tutorial
  'I have not touched the ledger today. I would leave it alone.': 'nothing in the case changes the ledger but the player\'s restart',
  'Restarting the ledger dropped the orders it was writing. Nothing improved.': 'the restart switches the ledger off: whatever it was writing fails, and nothing gets better',
  'Thanks. I will pass that on to the customers who wrote in.': 'acknowledgement',
  'Great, that is what they want to hear. Sending it now.': 'acknowledgement',
  'Customers are asking about their orders. What should I tell them?': 'makes no claim about the city',
  'Customer impact is past half way. More customers are writing in about failed orders.': 'rule "past half way"; the share grows only while orders fail',
  'Customer impact is over 80 percent. We cannot take much more of this.': 'rule "over 80 percent"; the run is lost at 100 percent',
  // wide-removal
  'Good, that is easy to explain. Sending it out now.': 'acknowledgement',
  'I cannot tell yet. Give me a moment.': 'makes no claim about the city',
  'Placement asks the index before it puts new data anywhere, so it cannot work without the index.': 'how the case is built: a placement restart does not take while the index is down',
  'Placement asks the index before it puts new data anywhere. Without the index, placement cannot do its job.': 'as above',
  'showing the last saved status: all services normal': 'nothing in the case ever saves another status, so the last one saved is the healthy one from before the trouble',
};

type Script = [label: string, acts: [tick: number, id: string][]];

const SCRIPTS: Record<string, Script[]> = {
  // the orders deploy goes out at 68, the rules update at 80 and the fault shows at 82; nothing can be done before 82
  'edge-rule': [
    ['left alone: healthy, then the fault until the city is lost', []],
    ['filter off as early as allowed, as the fault shows', [[82, 'filter_off']]],
    ['filter off 100 ticks into the fault', [[182, 'filter_off']]],
    ['filter off at 320', [[320, 'filter_off']]],
    ['filter off 900 ticks into the fault, past half way', [[982, 'filter_off']]],
    ['rollback as early as allowed, as the fault shows', [[82, 'rollback_rules']]],
    ['rollback at 320', [[320, 'rollback_rules']]],
    ['rollback 600 ticks into the fault', [[682, 'rollback_rules']]],
    ['filter off, then the rollback as well', [[90, 'filter_off'], [100, 'rollback_rules']]],
    ['restart the edge in the fault', [[140, 'restart_edge']]],
    ['block the sources in the fault', [[140, 'block_sources']]],
    ['block, then lift it, in the fault', [[140, 'block_sources'], [240, 'unblock_sources']]],
    ['lift a block that was never there', [[140, 'unblock_sources']]],
    ['roll back orders as early as allowed', [[82, 'rollback_orders']]],
    ['roll back orders in the fault', [[140, 'rollback_orders']]],
    ['double the api in the fault', [[140, 'scale_api']]],
    ['recovered, then restart the edge', [[82, 'filter_off'], [200, 'restart_edge']]],
    ['recovered, then block the sources', [[82, 'filter_off'], [200, 'block_sources']]],
    ['recovered, then roll back orders', [[82, 'filter_off'], [200, 'rollback_orders']]],
    ['recovered, then double the api', [[82, 'filter_off'], [200, 'scale_api']]],
    ['recovered, then lift a block that was never there', [[82, 'filter_off'], [200, 'unblock_sources']]],
    ['rolled back, then block the sources', [[82, 'rollback_rules'], [400, 'block_sources']]],
    ['rolled back, then restart the edge', [[82, 'rollback_rules'], [400, 'restart_edge']]],
  ],
  // the command runs at 80 and nothing can be done before it; the full index restart takes 400 ticks, the fast one 120, placement 80
  'wide-removal': [
    ['left alone: healthy, then the outage until the city is lost', []],
    ['servers put back, and nothing more', [[120, 'restore_capacity']]],
    ['the clean order, promptly', [[120, 'restore_capacity'], [145, 'restart_index'], [550, 'restart_placement']]],
    ['the clean order, with placement left for a while once the index is back', [[120, 'restore_capacity'], [145, 'restart_index'], [800, 'restart_placement']]],
    ['placement first: it does not take, then the clean order', [[120, 'restart_placement'], [205, 'restore_capacity'], [230, 'restart_index'], [635, 'restart_placement']]],
    ['placement during the index restart: it does not take', [[120, 'restore_capacity'], [145, 'restart_index'], [300, 'restart_placement'], [550, 'restart_placement']]],
    ['the index before the servers are back: it falls over, then the clean order', [[120, 'restart_index'], [525, 'restore_capacity'], [550, 'restart_index'], [955, 'restart_placement']]],
    ['the fast restart', [[120, 'restore_capacity'], [145, 'restart_index_fast'], [270, 'restart_placement']]],
    ['the fast restart before the servers are back', [[80, 'restart_index_fast'], [300, 'restore_capacity']]],
    ['the clean order, late', [[920, 'restore_capacity'], [945, 'restart_index'], [1350, 'restart_placement']]],
    ['the command run again in the outage', [[140, 'rerun_removal']]],
    ['the front door restarted in the outage', [[140, 'restart_storage']]],
    ['the console restarted in the outage', [[140, 'restart_console']]],
    ['the launcher doubled in the outage', [[140, 'scale_launcher']]],
    ['the command run again after the servers are back, then the index restarted', [[120, 'restore_capacity'], [150, 'rerun_removal'], [200, 'restart_index']]],
    ['the front door restarted with reads back', [[120, 'restore_capacity'], [145, 'restart_index'], [560, 'restart_storage'], [700, 'restart_placement']]],
    ['the console restarted with reads back', [[120, 'restore_capacity'], [145, 'restart_index'], [560, 'restart_console'], [700, 'restart_placement']]],
    ['recovered, then the command run again', [[120, 'restore_capacity'], [145, 'restart_index'], [550, 'restart_placement'], [680, 'rerun_removal']]],
    ['recovered, then the front door restarted', [[120, 'restore_capacity'], [145, 'restart_index'], [550, 'restart_placement'], [680, 'restart_storage']]],
    ['recovered, then the console restarted', [[120, 'restore_capacity'], [145, 'restart_index'], [550, 'restart_placement'], [680, 'restart_console']]],
    ['recovered, then the launcher doubled', [[120, 'restore_capacity'], [145, 'restart_index'], [550, 'restart_placement'], [680, 'scale_launcher']]],
    ['recovered, then the servers put back again', [[120, 'restore_capacity'], [145, 'restart_index'], [550, 'restart_placement'], [680, 'restore_capacity']]],
    ['placement landing on the same tick as the index restart: it does not take', [[120, 'restore_capacity'], [145, 'restart_index'], [465, 'restart_placement'], [600, 'restart_placement']]],
    ['recovered fast, then the console restarted as the boss would write again', [[120, 'restore_capacity'], [145, 'restart_index_fast'], [270, 'restart_placement'], [545, 'restart_console']]],
    ['the fast restart, then a full restart as well before placement', [[120, 'restore_capacity'], [145, 'restart_index_fast'], [200, 'restart_index'], [620, 'restart_placement']]],
  ],
  tutorial: [
    ['left alone', []],
    ['rollback as early as allowed', [[12, 'rollback']]],
    ['rollback at 30', [[30, 'rollback']]],
    ['restart the ledger in the fault', [[20, 'restart']]],
    ['rolled back, then restart the ledger', [[12, 'rollback'], [24, 'restart']]],
  ],
};

interface Shown {
  tick: number;
  source: string;
  text: string;
}

/** Plays the acts (each at its tick) to the end, and returns every line that could be shown, with its context. */
function play(c: CaseFile, acts: [number, string][]): { shown: Shown[]; checks: { s: Shown; x: Ctx }[] } {
  const healthyRun = createRun(c);
  const firstTrouble = Math.min(...c.timeline.filter((e) => e.kind !== 'message').map((e) => e.at));
  const healthy = healthyRun.step(firstTrouble - 2);
  const run = createRun(c);
  const errs: number[] = [];
  const checks: { s: Shown; x: Ctx }[] = [];
  const shown: Shown[] = [];
  const later: Shown[] = [];
  const consequence = (id: string) => c.actions.find((a) => a.id === id)?.consequenceKey;
  let faulted = false;
  for (;;) {
    const snap = run.snapshot;
    errs.push(snap.impact.errorRate);
    const x: Ctx = { c, snap, recentErr: errs.slice(-60), log: [...run.log], healthy };
    // a consequence describes the action's effect, which shows from the tick after it lands
    for (const s of later.splice(0)) checks.push({ s, x });
    const say = (source: string, text: string | undefined, judgeNextTick = false) => {
      if (text === undefined) return;
      const s = { tick: snap.tick, source, text };
      shown.push(s);
      if (judgeNextTick && snap.status === 'running') later.push(s);
      else checks.push({ s, x });
    };
    // a clue is shown exactly when a look or a hint could find it now
    if (snap.status === 'running') {
      for (const clue of c.clues) {
        if (findableClues(c, clue.route, snap, []).some((f) => f.id === clue.id)) say(`clue ${clue.id}`, clue.text);
      }
    }
    for (const m of c.cast) for (const q of m.questions) say(`ask ${m.id}:${q.id}`, answerFor(c, m.id, q.id, snap));
    // a building's log draws its lines from every rule whose when holds now
    for (const [id, rules] of Object.entries(c.signals.logs)) {
      for (const r of rules) if (evalCond(r.when, snap)) for (const l of r.lines) say(`log ${id}`, l.replace(/^(INFO|WARN|ERROR) /, ''));
    }
    for (const e of run.log.filter((e) => e.tick === snap.tick)) {
      if (e.type === 'message') say(`message ${e.lineKey}`, c.lines[e.lineKey]);
      if (e.type === 'action_landed') {
        const k = consequence(e.actionId);
        if (k) say(`consequence ${k}`, c.lines[k], true);
      }
      // an action that did not take: its line describes the city as the failure left it
      if (e.type === 'action_failed') {
        const k = c.actions.find((a) => a.id === e.actionId)?.failKey;
        if (k) say(`failed ${k}`, c.lines[k], true);
      }
      if (e.type === 'won') say('outcome_won', c.lines.outcome_won);
      if (e.type === 'lost') say('outcome_lost', c.lines.outcome_lost);
      if (e.type === 'fault' || e.type === 'deploy') faulted = true;
    }
    // the nudge and the acknowledgements can come at any tick once the trouble has begun
    const anyTime = STAKEHOLDER_LINES.filter((k) => !['outcome_won', 'outcome_lost', 'impact_rising', 'impact_critical'].includes(k));
    if (faulted && snap.status === 'running') for (const k of anyTime) say(k, c.lines[k]);
    // an escalation is said on the first tick past its threshold; judged at every tick past it, while the run goes on
    const sh = snap.impact.failed / c.lose.maxFailedRequests;
    if (snap.status === 'running' && sh >= IMPACT_HIGH) say('impact_rising', c.lines.impact_rising);
    if (snap.status === 'running' && sh >= IMPACT_CRITICAL) say('impact_critical', c.lines.impact_critical);
    if (snap.status !== 'running') break;
    for (const [at, id] of acts) if (at === snap.tick) expect(run.act(id), `${id} at ${at}`).toEqual({ ok: true });
    run.step();
  }
  return { shown, checks };
}

describe.each(Object.keys(SCRIPTS))('every line in %s is true when it can be shown', (caseId) => {
  const c = cases[caseId]!;
  const runs = SCRIPTS[caseId]!.map(([label, acts]) => ({ label, ...play(c, acts) }));

  it('breaks no rule in any scripted run', () => {
    const broken: string[] = [];
    for (const { label, checks } of runs) {
      const seen = new Set<string>();
      for (const { s, x } of checks) {
        for (const r of RULES) {
          if (!r.match.test(s.text) || r.holds(x)) continue;
          const key = `${label} | ${s.source} | ${r.name}`;
          if (!seen.has(key)) broken.push(`${key} (first at tick ${s.tick}): "${s.text}"`);
          seen.add(key);
        }
      }
    }
    expect(broken).toEqual([]);
  }, 30_000);

  it('every line shown is either judged by a rule or was read by hand', () => {
    const lines = new Set(runs.flatMap((r) => r.shown.map((s) => s.text)));
    const unjudged = [...lines].filter((t) => !RULES.some((r) => r.match.test(t)) && !Object.hasOwn(READ_BY_HAND, t));
    expect(unjudged).toEqual([]);
  });

  it('the runs reach the states they are meant to', () => {
    const outcome = (label: string) => runs.find((r) => r.label === label)!.shown.find((s) => s.source.startsWith('outcome'))?.source;
    if (caseId === 'edge-rule') {
      expect(outcome('left alone: healthy, then the fault until the city is lost')).toBe('outcome_lost');
      expect(outcome('filter off as early as allowed, as the fault shows')).toBe('outcome_won');
      expect(outcome('filter off 100 ticks into the fault')).toBe('outcome_won');
      expect(outcome('rollback as early as allowed, as the fault shows')).toBe('outcome_won');
      expect(outcome('rollback 600 ticks into the fault')).toBe('outcome_won');
      expect(outcome('filter off 900 ticks into the fault, past half way')).toBe('outcome_won');
      expect(outcome('rolled back, then block the sources')).toBe('outcome_lost');
      // the escalations are reached: both when left alone, the first on the way to a late fix
      const said = (label: string) => new Set(runs.find((r) => r.label === label)!.shown.map((s) => s.source));
      expect([...said('left alone: healthy, then the fault until the city is lost')]).toEqual(expect.arrayContaining(['impact_rising', 'impact_critical']));
      expect([...said('filter off 900 ticks into the fault, past half way')]).toContain('impact_rising');
      expect([...said('filter off 100 ticks into the fault')]).not.toContain('impact_rising');
      // the window between the two deploys is played through: both before-answers and the orders answer are judged there
      const between = runs[0]!.shown.filter((s) => s.tick >= 68 && s.tick < 80).map((s) => s.text);
      const devlead = c.cast.find((m) => m.id === 'devlead')!;
      const shipped = devlead.questions.find((q) => q.id === 'shipped')!;
      expect(between).toContain(shipped.answersBefore![0]!.text);
      expect(between).not.toContain(shipped.answerBefore);
      // and the first state, before any deploy
      expect(runs[0]!.shown.filter((s) => s.tick < 68).map((s) => s.text)).toContain(shipped.answerBefore);
      expect(between).toContain(devlead.questions.find((q) => q.id === 'orders')!.answer);
    } else if (caseId === 'wide-removal') {
      const said = (label: string) => runs.find((r) => r.label === label)!.shown;
      expect(outcome('left alone: healthy, then the outage until the city is lost')).toBe('outcome_lost');
      expect(outcome('servers put back, and nothing more')).toBe('outcome_lost');
      for (const won of ['the clean order, promptly', 'the clean order, with placement left for a while once the index is back',
        'placement first: it does not take, then the clean order', 'placement during the index restart: it does not take',
        'the index before the servers are back: it falls over, then the clean order', 'the fast restart', 'the clean order, late']) {
        expect(outcome(won), won).toBe('outcome_won');
      }
      // each state is reached: before the command, the outage, reads back and writes not, both failures, and the escalations
      const left = said('left alone: healthy, then the outage until the city is lost');
      expect(left.filter((s) => s.tick < 80).map((s) => s.text)).toContain('Nothing yet. Billing has been slow today, so I am working through its playbook.');
      expect(left.map((s) => s.source)).toEqual(expect.arrayContaining(['impact_rising', 'impact_critical', 'message boss_green', 'message boss_still_down']));
      expect(said('the clean order, with placement left for a while once the index is back').map((s) => s.source)).toContain('clue reads_back');
      expect(said('placement during the index restart: it does not take').map((s) => s.source)).toContain('failed placement_failed');
      expect(said('the index before the servers are back: it falls over, then the clean order').map((s) => s.source)).toContain('failed index_fell');
      expect(said('the command run again after the servers are back, then the index restarted').map((s) => s.source)).toContain('failed index_fell');
      expect(said('the fast restart, then a full restart as well before placement').map((s) => s.text)).toContain('Today, by us. Before that, not for years.');
      expect(said('the clean order, late').map((s) => s.source)).toContain('impact_critical');
      // reads back, writes not: the write failures are said, the read failures are not
      const between = said('the clean order, with placement left for a while once the index is back').filter((s) => s.tick > 560 && s.tick < 800).map((s) => s.text);
      expect(between).toContain("could not save a visitor's change: storage turned the write away");
      expect(between).toContain("could not save a function's result: storage turned the write away");
      for (const read of ["could not read a visitor's page from storage", 'could not fetch a machine image from storage', 'could not load function code from storage']) {
        expect(between).not.toContain(read);
      }
      // placement landing with the index: the full restart is done and the placement line says the index was not back when it started
      const same = said('placement landing on the same tick as the index restart: it does not take');
      expect(same.filter((s) => s.tick === 545).map((s) => s.source)).toEqual(expect.arrayContaining(['consequence restart_index_done', 'failed placement_failed']));
      // the city failing with storage fine: the boss does not say storage is failing
      const consoleDown = said('recovered fast, then the console restarted as the boss would write again');
      expect(consoleDown.map((s) => s.source)).not.toContain('message boss_still_down');
    } else {
      expect(outcome('left alone')).toBe('outcome_lost');
      expect(outcome('rollback as early as allowed')).toBe('outcome_won');
    }
  });
});
