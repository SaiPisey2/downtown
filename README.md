# Downtown — the city is your production system

Downtown is a browser game about being on call. A production system is drawn as a small city at night: visitors come in through the gate as streams of light, buildings are services, roads are the calls between them. Something breaks and the city starts to go dark. You look at graphs and logs, ask your teammates, keep your boss told, and pick the fix. Trouble starts within the first half minute, and most cases take two to seven minutes. There is no account and no server; the whole game runs in your browser.

![A case from start to fix: the edge turns red, clues are found, the filter is switched off and traffic comes back](assets/demo.gif)

## Play

In your browser: <https://saipisey2.github.io/downtown/>. It needs a desktop browser at least 900 px wide.

Or run it locally:

```
git clone https://github.com/SaiPisey2/downtown.git
cd downtown && npm ci
npm run dev
```

then open the address it prints (http://127.0.0.1:5173).

## How a case plays

The first time, Play opens a short tutorial, which you can skip; after that it opens the list of cases. Each card says how long most runs take, and Start opens that case's briefing.

1. Inspect: click a building to see its graphs, logs and recent changes; the change log covers the whole city.
2. Ask: each teammate has a few questions they can answer, and what they know changes as the incident unfolds.
3. Act: actions sit on each building's Actions tab, say what they risk, and take time to land.
4. Update the boss: she asks what to tell customers, and presses harder as customer impact passes half way and then 80 percent; honest updates count, spin earns nothing.
5. Debrief: a score in five parts, a timeline of your run, what really happened, and a link that replays your run.

| Looking into a failing building | The debrief |
| --- | --- |
| ![The Edge building selected, its graphs showing saturation at 100 percent, and a clue found](assets/play.png) | ![The debrief: outcome, score in five parts, and the timeline of the run](assets/debrief.png) |

## The cases

- "The rule that ate the city" retells Cloudflare's public write-up of its outage on 2 July 2019: <https://blog.cloudflare.com/details-of-the-cloudflare-outage-on-july-2-2019/>. Find the change that broke the city and switch it off.
- "The command that took too much" retells Amazon Web Services' public write-up of its storage disruption on 28 February 2017: <https://aws.amazon.com/message/41926/>. The cause shows within seconds; the puzzle is bringing storage back in the right order, through a long restart, without the shortcuts.

![The second case: storage and everything on it turns red, the servers go back, the index restarts in full, then placement, and traffic returns](assets/demo-removal.gif)

![The case list: one card per case, with how long most runs take](assets/select.png)

Both are told in this project's own words. The cities, the people, the numbers and the layouts are invented for play; only the shape of each story follows the real incident.

## Live characters (optional)

In Settings you can give the game your own key for Anthropic or for an OpenAI-compatible endpoint. Teammates then answer anything you type, and a reviewer comments on your run at the end. The key stays in the browser tab and is sent only to the provider you chose. Every answer costs you money with that provider. The game is complete without it: every character has written lines.

## Without 3D

Where the browser has no WebGL2, or when the address ends in `?flat=1`, the city is drawn as a flat board of tiles and roads with the same information. The game is desktop only for now; a window narrower than 900 pixels shows a notice instead.

## How it is built

- `src/sim/` is a pure, deterministic simulation of requests flowing through services. It imports nothing from the browser, so the same inputs always give the same run; replays and share links rely on that.
- `src/cases/` holds the case files in YAML, with a schema and checks that run when they load.
- `src/scene/` draws the city with three.js through react-three-fiber. The scene is a function of the simulation state; it never decides anything itself.
- `src/cast/` gives the characters their lines: scripted by default, or a live model when the player has set one up.
- `src/game/` holds the game state, the clock and the share links; `src/ui/` the screens and panels.

## Writing a case

A case is one YAML file. In brief:

- Time in a case file is counted in ticks, the simulation's steps. A case plays `ticksPerSecond` ticks each real second (4 in both cases here), and everything the player sees is real time: an action with `delayTicks: 80` reads "Takes 20 s to land", and the clock reads 1:00 at tick 240. Write any duration in the case's text in real seconds too (ticks divided by `ticksPerSecond`); a test refuses figures of time it cannot check. Rates work the same way: `baseRps` and `rpsPerInstance` count requests per tick, and the graphs show them per real second, so `baseRps: 2000` at 4 ticks a second reads 8,000 rps.

- `nodes`, `edges` and `layout`: the services, the calls between them and where each building stands.
- `timeline`: what happens and when — deploys, faults, messages from the boss. A deploy can carry a `tag`, `command` or `change`, so the change log and the debrief call it that instead of a deploy; it changes only the words shown.
- `actions`: what the player can do on each building, how long it takes and what it changes. An action can also have `failsWhen`, a condition, and `failKey`, a line. The condition is judged when the action lands, not when it is started (on the city as it stood the tick before, like every condition), so an action started early still takes if the condition has stopped holding by the time it lands. If it holds then, the action does not take: nothing it would change is changed, the first teammate says the `failKey` line, the player sees "Did not take" and the action can be tried again.
- `clues`: each fact the player can find, where it is found (a graph, a log, the change log or a question) and when it becomes true.
- `cast`: teammates with their questions and answers (a question can answer differently while its clue is not yet true: `answerBefore`, with `answersBefore` for more than one earlier state), and the stakeholder, whose fixed lines (the nudge, the acknowledgements, the outcome and the two escalations, `impact_rising` and `impact_critical`) the loader checks for.
- `updates`, `win`, `lose`, `scoring` and `debrief`: what the boss can be told, how the run ends and how it is scored and explained. In `scoring`, `cleanFixAction` is the fix that removes the cause and `shortcutActions` the fast ones that do not: a won run where a shortcut landed before the clean fix loses `shortcutPenalty`, and the clean fix's own delay is added to the recovery par only when it landed first. `shortcutName` and `shortcutSays` name that penalty on the debrief and the card when the default ("Fast fix left a risk open") is not true for the case.
- `card`: how the case is offered in the list of cases, a one-line `teaser` that gives nothing away and `minutes`, the range of real minutes most runs take. Measure it from the case's bot runs, and test it there; a case without a card (the tutorial) is not listed.

The rule that keeps a case fair: every fact a character can reveal is a listed clue, and a question that tells a fact names the clue it reveals. The loader checks that clues and questions point at each other and refuses a case where they do not. `src/cases/tutorial.yaml` is the small example to start from.

## Development

Node 22.

- `npm run dev` — the game at http://127.0.0.1:5173
- `npm test` — unit tests
- `npm run e2e` — end-to-end tests in the Google Chrome installed on your machine
- `npm run check` — build, size budget, unit tests and end-to-end tests, as CI runs them

## Licence

The code is under the MIT licence. The case text in `src/cases/` and the art the code generates are under CC BY 4.0. See [LICENSE](LICENSE).
