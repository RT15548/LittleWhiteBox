# A complete card: 解铃会

A playable card built around variable 3.0: the story carries the people, the panel under the latest reply carries the decisions. Read it to see how a game's decisions become actions, derived values, prepared dice and a once-only reward. Its panel is deliberately plain; for presentation, read ReadSkill builtin-card-frontend.

The [jieling folder](<jieling/>) is a whole character card in the CardFiles layout: card fields, two openings, a linked worldbook, three regex scripts and a variable 3.0 package with functions and a prepare script. Reading it installs nothing. To build a card from it, write each file to the same relative path under the root returned by CardFiles open, then save them. The executable acceptance test is `modules/variables/state3/tests/jieling-example.test.ts`.

## The game, from the player's seat

The player runs 解铃会, a peer-support center where adults whose fetish has started to cost them something real meet in small rooms each week. The season is twelve weeks. Only two staff are authored recurring characters: psychologist 沈知微 and receptionist 唐圆, both adult women. Their profiles live in [description.md](<jieling/description.md>). Prospective members emerge through the story's appointments and interviews, and enter the register when both sides agree to admission. The main opening leaves time to meet the staff; the alternative begins with tight funds and attention from the neighbours.

Every week the player faces the same three questions, and none of them has a clean answer:

- **Who to admit.** Applicants arrive in the story. Each one brings 500 yuan and a person: an arrest, a marriage at risk, a sharp tongue. Turning someone away costs nothing but a place.
- **Who sits with whom.** A room only meets with three members, holds four, and the mix decides what happens. Complementary members understand each other quickly but can cross boundaries in private. Mirrored members hear their own excuses in each other. Conflicting members may fight or achieve a breakthrough. These relations follow the people admitted during play.
- **When to spend.** Rent is 2000 a week. Sessions pay 300 per member who attends. Hushing up an incident costs 600, and an incident left open keeps raising the outside world's attention until the center is shut down.

Members graduate when they can live with their fetish without it running their life. Graduates leave, which is the point of the center and also the end of their fees. The story is where these people live: interviews, sessions and the week's consequences are narrated; the panel under the latest reply is where the player decides.

## Two ways to start

[The main greeting](<jieling/message/0.md>) starts with the keys and a blank register: 6000 yuan and no outside attention. [The alternative](<jieling/message/1.md>) starts with a rent reminder: 2400 yuan and exposure 10 because the recruitment notice has attracted neighbourhood attention. Both start with an empty member register, empty rooms, no incidents and two prospective interviews. At the initial reputation this first intake is smaller than the minimum room size; the center pays the first week's rent while building its membership.

Both use the same staff and gameplay rules. In [the definition](<jieling/variables/definition.json>), `initial` holds their shared starting data, `openings[0]` is `{}`, and `openings[1]` supplies only the different funds and exposure. Rooms and pair relations are derived as people join and receive assignments. The player chooses with the greeting arrows; the panel reads the selected opening's variables. Read [alternate openings](<../state-design.md#alternate-openings>) when adapting this to another card.

## Why each variable exists

The register keeps interview facts for later scenes, the center's accounts drive decisions, and the weekly report preserves results the current roster cannot reconstruct.

| Field | Why it is stored | Who changes it |
| --- | --- | --- |
| `week` | The season ends after week 12. | `endweek` |
| `funds` | Rent can fail; every choice to spend is weighed against it. | `endweek`, `admit`, `handle`, the first-graduate trigger |
| `reputation` | Decides how many applicants arrive next week, so good weeks compound. | `endweek`, `first-graduate`, range correction |
| `exposure` | The second way to lose; open incidents make it grow. | `endweek`, `report`, `handle`, range correction |
| `waiting` | Remaining interviews are spent during the week, even if reputation stays the same. | `new-interviews` refreshes it; `admit` and `decline` use it |
| `members.*.wants / is / hates` | The matching rule reads them to relate every pair in a room. | Set once by `admit` |
| `members.*.control` | Progress toward graduation; the panel shows it as the bar. | `admit`, `endweek` |
| `members.*.room` | The player's assignment; rooms are derived from it. | `init`, `assign`, `leave`, `endweek` |
| `members.*.status` | Graduates and leavers stay in the register for the story but stop counting. | `init`, `endweek`, `leave` |
| `members.*.age / job / kink` | Interview facts used to portray the person in later scenes. | `admit` |
| `members.*.attitude` | How willing the member is to take part in peer support; distinct from eligibility, seating and self-control. | `admit`, `attitude` |
| `incidents` | Week, members, kind and open status identify the incident to handle; each open incident raises exposure until handled. | `endweek`, `report`, `handle` |
| `lastWeek` | The room rosters and outcomes when the week closed remain accurate after members move or leave. | `endweek` |
| `flags.firstGraduate` | The donation happens once. | `first-graduate` |

`roster` is a scope over `members`, not another register. `admit` uses `application` to package the interview answers and `create` to add the member under one key, even when the name contains dots. The local `init` supplies an empty room assignment and `在读`. Later actions select the member by that key.

`rooms` and `phase` are derived values. `room_report` reads current assignments and member traits to produce each room's roster, `open` flag and pair relations. Changing a member's assignment updates both the panel and the next week's calculation without a second write to a room list.

## Who owns each change

- **Player decisions:** the panel submits `assign`, `handle` or `endweek` through `apply` without a `stage`. For a typed decision, the `before` updater can submit the same action. Each decision takes one route.
- **Story events:** the `after` updater can `admit` an accepted applicant, `decline` one turned away, change a member's `attitude`, record a departure with `leave` or `report` an incident outside the weekly sessions. Narrating a session incident already in `lastWeek` creates no new report.
- **Weekly settlement:** `endweek` passes `club` and the prepared dice to `close_week`. The function reads each room's roster, `open` flag and pair relations to calculate sessions, departures, graduations, incidents, rent and changes to standing. The action writes the result. Shared corrections keep reputation and exposure in range.
- **Follow-on effects:** the `first-graduate` action trigger grants the donation and reputation bonus together with the claim flag. The `new-interviews` batch trigger sees the final reputation, including that bonus, and refreshes `waiting` when the week changes.

`prepare.js` supplies one set of dice per batch. A parameter conversion passes them to `endweek`. The same state and dice give the same result. Regenerating prose reuses the recorded before outcome. Explicitly recomputing the update starts a new preparation and can change the week's outcome.

This card allows no direct edits. The [worldbook entry](<jieling/world_book/解铃会/经营状态.md>) shows the RP model current values through `xbgetvar` and their meanings through `xbvardesc`. The updater receives its own guide with the current state, rules and actions available in its stage.

## What each file does

| Path | Role |
| --- | --- |
| `card.json`, `description.md`, `scenario.md` | Identity, premise and tone. `world` links the primary book. |
| `message/0.md`, `message/1.md` | Two openings with the staff: receiving the keys, or preparing interviews under financial and neighbourhood pressure. Both end with the panel marker `【解铃会】`. |
| `world_book/解铃会/经营状态.md` | Constant entry: current values via `xbgetvar`, meanings via `xbvardesc`, and how to narrate a settled week. |
| `world_book/解铃会/回复格式.md` | Constant entry at depth 0: every reply ends with the marker. |
| `world_book/解铃会/面谈.md`, `互助室.md` | Keyword entries for interviews and sessions. |
| `regex/解铃会：最新一楼.md` | Display regex, `maxDepth: 0`: the latest marker becomes the panel, an HTML code block. |
| `regex/解铃会：旧楼文字.md` | Display regex, `minDepth: 1`: older markers become one line. A panel already on screen stays until the chat is reopened; it reads the same state and settles the same way. |
| `regex/解铃会：不进提示词.md` | Prompt-only regex that removes the marker from the model's context. |
| `variables/definition.json` | State, rules, actions, trigger, view and script declarations. |
| `variables/functions/*.js` | Pure functions: the room report, the week, and small register/list helpers. |
| `variables/scripts/prepare.js` | The week's dice. |

## How the panel behaves

The panel reads `club` on mount and every 500 ms, and submits only when the player presses a button.

- **Rooms** show members, participation attitudes, control bars, whether the room can meet and every pair's relation, so the player sees the consequence of an assignment before closing the week.
- **Success** shows the settled week from `lastWeek`, or each actual field difference from `changes`.
- **Refusal** names the shortfall — room full, not enough money, already handled, season over — read from the rejected condition; the state is unchanged and details are expandable.
- **Pending** disables every action until the settlement finishes, so a double click submits once.
- **Unsaved** results offer save-only retry; the action is not repeated.
- **Outside changes** (undo, swipe, the update model) replace the displayed values and clear old feedback.
- **Ending** replaces the controls with the season's result.
- **Lifetime**: a chat change marks the panel outdated; `pagehide` clears its timer and listeners.

Its script passes through SillyTavern's code-block text processing, so it writes no literal underscore, asterisk, `$` followed by a digit, or double braces, and keeps double quotes paired on each line. The host API name is written as `host['LWB\u005fStateV3']` for that reason, and action ids avoid underscores.

## Adapting it

Start from the player's repeated decision and what makes it hard. Choose [when a result must be known](<../../SKILL.md#when-each-result-becomes-known>) for the new card. Here, prose needs a settled week before describing it, while the updater can recognize a new admission only after the interview. Test both paths in an isolated chat and check that a recap of the week adds neither another rent payment nor a duplicate incident. See [acceptance](<../card-side.md#acceptance>).
