---
name: builtin-state3
description: Write variable 3.0 rules, model tools and stage scripts in the current card workspace; test, simulate and save the complete package to the card.
---

# Variable 3.0 rule authoring

## What variables are for

Prose models forget numbers, invent outcomes and let the player have whatever they ask for. Variables give a card the parts of a game that must hold: money that runs out, a room that needs three people, a deadline that arrives, a consequence that lands three turns later. A card without such decisions needs no variables.

## What did the author ask for?

Start with the author's own words. In the card workspace, also read the relevant decisions in `design.md` (Read, scope `local`, under the card root when present). CardFlow separates confirmed decisions from proposals and open questions. Apply explicit revisions to the affected decisions and keep the others. Ask only when two plausible answers change play and the author hasn't decided. Continue with the parts that are settled.

Before writing rules or reviewing a draft, describe the requested behavior in plain terms. For an edit, focus on the change and the behavior it must preserve.

For ongoing work, read the relevant part of `work.md` under the same root. Resume at the recorded failure or next change after checking the current files. Save a short update with CardFiles when a finding changes the plan or a playable part has been checked: implementation locations, evidence, remaining issues and the next step. The [CardFlow workflow](<../../../card-workspace/skill/SKILL.md#按方案施工>) covers continuing across sessions.

1. **The player's experience.** Who the player is, what they decide again and again, and why that decision is hard. A good decision trades one thing against another; a button that only adds a number is not a decision.
2. **The mechanics.** For each event, name who acts on whom, when it counts, what must change together, what stays intact and what happens on refusal or repetition. Include costs, rewards and win/loss conditions where relevant. “Pay three coins for a ticket” and “show three coins and keep them” both add a ticket. Only the first spends coins.
3. **The state.** For each fact a later rule, choice or scene needs, where it comes from and when it can change.
4. **Ownership and display.** Who submits each event, which rule or action produces each consequence, and what the player sees before and after deciding.

Use those decisions to predict the outcome of each [trial](<#test-the-players-requirements>). The draft supplies the paths and action names. The author supplies the meaning: a parameter may select someone, establish eligibility or set a value. A missing effect in the draft can still be a required outcome.

## Choose a starting example

Each example is a complete project. Choose by who owns the player's operations rather than mixing their files. Reading an example installs nothing.

| Card shape | Example |
| --- | --- |
| Ordinary chat: before actions, prose, then after observations; read-only panel | [雾港证物审理](<references/examples/wugang.md>) |
| A custom interface owns the player's operations | [Integrated 解铃会](<../../../card-workspace/skill/frontend/examples/jieling.md>) |
| Derived rooms, prepared dice, a once-only reward, a weekly panel | [Weekly 解铃会 mechanics](<references/examples/jieling.md>) |
| One panel button: submission, actual differences, save-only retry | [Camp definition](<references/examples/camp/definition.json>) and [panel](<references/examples/camp/panel.html.txt>) |
| One rule for the player and every present and future teammate | [Party definition](<references/examples/party/variables/definition.json>) |

## The card's files

- `variables/definition.json` is the definition object. Required fields and expression shapes are in [the current format](<../definition/format.ts>); a complete equipment example is in [the starter definition](<../definition/example.ts>).
- `variables/functions/<name>.js` contains one synchronous JavaScript function expression, e.g. `([n]) => n + 1` or `function add([n]) { return n + 1; }`. Do not use `async`, generators, bare values or a call that returns a function. `definition.functions[name]` holds its `reads` and `description`. Names contain letters, digits, underscores or hyphens.
- `variables/tools/<name>.js` and `variables/scripts/{prepare,calculate,committed}.js` contain [extension sources](<references/extensions.md>), declared in `definition.extensions`.
- Worldbooks, greetings and display regex are ordinary CardFiles files; ReadSkill builtin-card-files covers their layout and prompt organization.

CardFiles open returns the card's local workspace root and preserves existing edits; `st.state3.openDraft()` returns the same root. Read related files before changing them and edit them with the local Read, Write and apply_patch tools.

Saving any variable file through CardFiles save writes the complete definition/functions/tools/scripts package. To remove an entry, remove its declaration and workspace file, then save. CardFiles refresh of a variable file reloads the complete package, replacing local edits. Draft text can be incomplete; updates, previews and descriptions use the rules saved on the card. Saving rules leaves chat values unchanged and executes no action.

Current values live in SillyTavern's native chat variables, one top-level `initial` key per native variable; the original variable panel reads and edits the same values. The variables mode (1.0, 2.0 or 3.0) is a player setting, and a 3.0 definition runs while it is 3.0.

## Designing state

### Where each value comes from

- **At the start:** `initial` holds common starting facts and names the roots the card manages. `openings` supplies each greeting's differences; see [alternate openings](<references/state-design.md#alternate-openings>).
- **When an object enters play:** the creator supplies what is known about this person or item. A shared [local `init`](<references/scopes.md#what-does-a-new-object-start-with>) can fill missing values once; a complete object needs none.
- **As play continues:** each fact has one source; a stored copy drifts as soon as one action forgets it, and both models read the disagreement as fact. A `derive` rule computes a result from current state, such as a room roster from each person's assignment. A `correct` rule adjusts an independently changing value, such as health above its current maximum. A calculation used only inside one action can stay in that action.

Store outcomes that later rules, choices or narration use: permissions, deadlines, counts, relationships, or the [settled result of a past event](<references/state-design.md#when-does-a-past-result-belong-in-state>). The plot summary records the story; add a prose recap field only at the author's request.

For each resource, capacity and currency, list what adds to it and what removes it. A consumable that can never be replenished, a slot that never frees, money with nothing to buy: players and the story will reach for the missing direction. Provide an action for it, or say in the relevant description that the story cannot do it.

[State design](<references/state-design.md>) covers people and inventory structures, paths, limits, finite choices and alternate greetings. [Local rules and targets](<references/scopes.md>) covers one behavior shared by several entries and actions that select an entry, so no function needs to look up or replace a whole register to change one field; keep fixed paths for singletons.

### Who submits an event and what settles it

Each occurrence is submitted by exactly one route: the updater, a button or a task. A button and typed text can offer the same action. A later passage describing the button's result is a recap, while a separate event may legitimately change the same field again.

- A **direct edit** records an independent fact established by the story.
- An **action** checks a decision and applies its costs and consequences together.
- A **trigger** applies a separate consequence when its condition becomes true.

Each consequence takes effect in one place, including with [tools and scripts](<references/extensions.md#choose-the-position-by-its-job>). When the card's `sell` action grants coins, the sale is that action, not the action plus an `inc` of the same income.

`access[].direct` governs direct edits, and `stages` limits what a stage can submit; neither recognizes two submissions as the same event. For a once-only outcome, check a lasting fact in `requires` or the trigger's `when` and update it with the outcome.

### What does the updater need to supply?

Design actions that a small update model can call reliably every turn. Resolve complexity when authoring the rules so the updater can recognize an event and submit it without knowing how the action works internally.

Shape each action around an event the player would name. One call supplies only the facts and choices the rules cannot determine from state. The card's rules and the engine handle calculations, validation, permission checks, linked changes and bookkeeping.

Write only the fields that event owns. Replacing a whole record to change one preference can reset a mode or undo an earlier action in the same batch. Name the events allowed to change each phase, switch or ownership flag.

For each parameter, ask what two possible events it distinguishes given the same state and other inputs. Keep the distinction when it matters to play. If the rules already determine the answer, compute it there. In the [equipment starter](<../definition/example.ts>), `unequip` needs no parameters: the rules check the slot, lower the health limit and cap current health.

### When each result becomes known

The required `updates` array declares `before`, `after`, or both. Decide with the author which outcomes prose must already know and which need the completed reply.

- `before` resolves the player's new message automatically before prose generation, so a combat turn, check or exploration outcome is narrated as it actually settled.
- `after` runs against the completed AI reply, through the reply's update button or the player's automatic-update choice.
- With both enabled, every action and every `direct: true` access entry declares `stages`; a single-stage card inherits its stage. Calculations, corrections, constraints and triggers have no `stages` and run in both.

A stage requests the update model when it offers a direct edit, an action or a custom tool. Otherwise it runs locally with an empty submission, including calculations and scripts. Tool rounds and retries can add paid requests ([model turns](<references/extensions.md#model-turns-and-testing>)); explain this cost when recommending a stage. A deterministic button submits its action directly and needs no model stage.

A before result is written to native variables and saved on the player's message before prose is assembled, with executed action ids and parameters as used, including conversions. Stop, prose failure, regeneration and reopening reuse it. Edited player text keeps its previous result and offers recomputation, which replaces it. Undo keeps an undone marker so regeneration does not reapply it. 剧情规划 (the plot planner) previews do not settle; adopting a plan settles its final text.

The after updater receives the recorded before outcome and current state; even when an action is offered in both stages, `after` needs evidence of a new occurrence in the reply.

A failed action precondition can be narrated as failure. Request, submission and execution errors stop prose and offer retry or explicit skip. Local execution failures retry the same submission up to three times without another model request; an unconfirmed save retries persistence alone, and “重试结算” reuses it while message, state and rules are current. A prepare or calculate error needs code repair. A committed script error is reported after publication; the settlement stands.

## Writing the definition

Definition format is `1`. Paths are string-segment arrays such as `["hero", "health"]`. JSON Schema describes the final structure: it inserts no defaults, removes no unknown fields and coerces nothing. All submitted changes settle together, and chat values change only if the whole batch passes the schema and constraints.

| Part | What it does |
| --- | --- |
| `access` | `direct: true` permits direct edits to a subtree, `false` blocks them; restrictions on ancestors and descendants apply. Actions use their own effects regardless. |
| `actions` | Parameter schema, `conversions`, condition `requires` and `effects`. Every effect reads the values from before that action. Actions run in submitted order, with associated calculations between them. |
| `rules` | `kind: "derive"` or `"correct"`, an output `path`, a `value` expression and a description. Derived outputs are protected from actions and direct edits. A correction must reach a stable result. Cycles and overlapping outputs are rejected. |
| `triggers` | `id`, `description`, `when`, `effects` and optional `timing`: `batch` (default) observes the completed batch, `action` observes each action after its calculations. Evaluated in definition order; effects read the state before that trigger; the same trigger can run again until stable. A cycle or unbounded chain rejects the batch. |
| `constraints` | Whole-state checks; a violation rejects the batch. |
| `scopes`, `locals` | Behavior for fixed objects, dictionary entries or list entries, including `init`; see [local rules and targets](<references/scopes.md>). |
| `extensions` | Model tools and the prepare, calculate and committed scripts; see [extensions](<references/extensions.md>). |

Expressions are `{literal}`, `{get}` for current state, `{before}` for the batch start, `{param}` for action parameters, `{during}` for the [active action or a participant](<references/scopes.md#how-does-a-shared-rule-recognize-a-participant>), `{op,args}` for the operators in the format, and `{call,args}` for a declared function. `{prepared}` is available only inside actions ([preparation](<references/extensions.md#preparation-and-calculation>)). `requires` and `when` pass only on exactly `true`; a truthy number or string does not.

### Input

Input is an array of `{op:"set",path,value}`, `{op:"remove",path}`, `{op:"inc",path,delta}` or `{action,params}`. Related changes belong in one array; if any part fails, the chat stays unchanged.

`inc` adds a signed finite `delta` to the number at its path when that item executes, including earlier edits in the batch. Counters start in `initial`; a missing field is created by an allowed `set` or action first. The final schema decides integer and range requirements.

`reason` is recommended for numeric or judgement changes: one short sentence citing the passage, as in `{"op":"inc","path":["hero","coins"],"delta":5,"reason":"Sold an item elsewhere."}`. `old` helps only when a comparison with the prior value explains a change. Both annotate the live result; they do not execute, validate or enter saved history. A routine action needs neither: `{"action":"unequip","params":{}}`.

### Custom functions

A function suits a calculation the expression format cannot state clearly, even for one action. It receives `(input, {get, before})`, where `input` is the evaluated `args` array, and returns synchronous JSON. The calling expression decides the use: a condition tests the result, an effect writes it, a rule derives from it.

Prefer native comparisons joined by `and` or `or` in `requires`: a refusal identifies the comparison and actual values. When a check needs JavaScript, give it one responsibility and describe when it refuses. Share a predicate across actions that ask the same question; keep unrelated event branches in their own actions.

Inside `requires`, a function used as a predicate can return `deny(code, message)` from the failing branch. It returns `false`. Give each reason a stable nonblank code (up to 64 characters) and a short, player-safe explanation (up to 512 characters) in the card's language. The player and the correction model receive that explanation. A plain `false` leaves the internal reason unknown. For example, with `reads: [["hero","health"]]`: `([limit], {get, deny}) => get(["hero","health"]) >= limit || deny("low-health", "生命不足")`.

Every state subtree a function reads is declared in `reads`; `get(path)` and `before(path)` allow that path and its descendants, not undeclared ancestors. Missing fields read as undefined, and returning undefined is not JSON. Functions run in an isolated, bounded engine without host access or randomness; those belong in prepare, whose facts actions pass as arguments.

For a function named `health_bonus` with `reads: [["hero", "baseHealth"]]`, this expression adds an explicit bonus to the declared base health:

```javascript
(input, {get}) => get(['hero', 'baseHealth']) + input[0]
```

## What the two models and the player receive

The RP model writes the story. Worldbook macros give it state and meaning:

- `{{xbgetvar::path}}` expands to the current value: a scalar as is (`{{xbgetvar::hero.health}}`), an object or array as compact JSON (`{{xbgetvar::hero}}`).
- `{{xbvardesc::view}}` expands to that view's meanings: card name, section descriptions, selected fields, the descriptions of rules, actions, triggers and constraints touching those fields, and enabled stage scripts. It has no current values. `{{xbvardesc}}` supplies every view in `views`.

A story depending on inventory, people, time or progress shows those roots with both. For the equipment starter, one character-after constant entry is:

```
The hero's current state, root path hero:
<hero>
{{xbgetvar::hero}}
</hero>

What these fields mean:
{{xbvardesc::character}}
```

Worldbook conditions can select narrower subpaths when a scene does not use the whole root. Macros expand before the host applies its worldbook budget. Saving or importing rules cancels a running update and refreshes the description macros of an enabled chat.

A before result reaches prose when an action executed, a value changed, or an action was rejected for an unmet precondition. It covers only the resolved part of the player's message; the rest remains for prose. A result with neither actions nor changes, and skipped or undone results, add nothing. The RP model and the after updater read the same recorded outcome.

The update model receives the assembled chat context with the target passage marked, the starting state, structure, and a guide listing the stage's actions, fields linked to actions by effect path, rules with output paths, triggers with timing, constraints, functions and enabled scripts. Expressions, conditions and effects stay with the engine, so any judgement a model needs is in a description. It submits one batch.

Each description has one reader and one job:

| Text | Reader | Content |
| --- | --- | --- |
| `access[].description` | both models | What the field means. |
| `access[].update` | updater, for fields its stage can touch | Evidence for a change, such as a completed journey rather than a proposed destination; it can name the action. |
| Action `description` | both models | The event, its conditions and consequences; how it differs from other actions on the same field. |
| Rule, trigger, constraint descriptions | both models | What follows from state and which outcomes are legal, including a consequence computed by a function they call. |
| Function `description` | updater; failure messages | What the function computes or checks. `xbvardesc` does not list functions. |
| View `description` | RP model through `xbvardesc` | Introduction to the selected fields. |
| Worldbook prose and card fields | both models | Setting, characters and tone. |

Every consequence a player can notice belongs in some description; one that exists only in code still happens, and the RP model can narrate the opposite. Rates, thresholds and costs reach the RP model through `xbvardesc`; restating them in prose creates a copy that keeps its old value when the rule changes. Submission instructions stay out of the RP model's context. A story behavior that changes managed state needs an allowed field or action before players can use it.

Players see names. Each action's required `title`, such as “购买”, names it in results and failure messages; its `id` is what code and the updater submit. Schema `title` names a field or parameter in failures; unnamed fields show their path. A parameter `description` gives range, format and an example, useful beside panel inputs.

A panel reads native roots for display through the shared [refresh guidance](<../../../card-workspace/skill/references/xiaobaix-capabilities.md#state-panel-refresh>) and submits through [card-side settlement](<references/card-side.md>). Sending ordinary player text follows the [message-button guidance](<../../../card-workspace/skill/references/xiaobaix-capabilities.md#message-buttons>).

## Investigate a recorded update

When given a failure ID, start with that [recorded update](<references/api.md#recorded-failures>). Check each request in the summary. A JSON parsing failure happened before rule evaluation: explain the syntax fault and whether it recurred. For a decoded batch, use `replayFailure` to distinguish a reproduction with matching rules from a trial with changed rules.

Trace the failing operation to earlier writes, corrections and triggers. Distinguish a valid refusal from an input mistake, missing preparation, rule defect or engine failure. Function declarations give permissions; check actual reads and the source version you tested. Explain the evidence and proposed fix to the player. Wait for approval before editing. Recheck the same attempts with `verifyFailure` and independent intended outcomes, including unaffected values. Trials leave live progress untouched. Keep private state and submitted text out of saved notes and cases.

## From design to a playable card

The [API reference](<references/api.md>) lists `st.state3` trials, saving, enabling, import, undo and settings. On the 「制作规则」 page the author describes gameplay through “助手制卡”; “检查规则” shows opening variables or errors; “存入角色卡” saves; “编辑规则源码” holds manual editing and “保存草稿”; “规则包分享” imports and exports packages.

1. Read the related card files. Work out the [expected behavior](<#what-did-the-author-ask-for>) and the trials that will distinguish it before editing.
2. Write the definition and connect RP views through worldbook macros, using the card-files skill for layout and activation. Match each greeting to its starting values. A 3.0 definition initializes its own state; a loop task is needed only for actual host automation or a persistent custom UI.
3. Check the fresh draft with `checkDraft(draft, [], {checkOnly:true})`. [Review the findings](<references/api.md#reading-rule-checks>) even when `ok` is true. If the files changed since a check or handoff, check the new draft before using the findings.
4. [Run the trials](<references/api.md#verifying-gameplay>) with `verifyDraft`. Save reusable routes and reproductions in [checks/](<references/api.md#reusing-trials>). Trace the first mismatch to the draft or the trial. For an incomplete step, resolve the missing evidence. Keep the original expectations when fixing rules; change a mistaken expectation only against its source. Rerun the affected routes together on a fresh draft.
5. Save the rule package and changed worldbook files and inspect each save result. In an authorized isolated chat, inspect `previewRequest` and play a key turn along the handoff below.
6. Test the panel's submission and refresh, each opening, save/reopen and undo/swipe without repeated gameplay or host effects. With before enabled, regenerate and reopen to check reuse, and edit/recompute to check replacement; after bookkeeping must not repeat events settled before prose.

### Test the player's requirements

Go back to each clause in the original request and the confirmed decisions. **If the draft skipped this part, reversed it or did only half, which step would fail?** Where the answer is unclear, change the starting facts or add a check. A single [short sequence](<references/examples/assessment.md>) can distinguish several mistakes.

- Test the batch the updater could submit from one passage, whether the player typed it or used a panel. Put the events together in story order, including a change made in passing. If three or four events fit the turn, check that whole turn in one `input`.
- Turn promises that apply after every batch into [invariants](<references/api.md#checking-action-combinations>). Include phase and switch values that must survive unrelated actions. Check the intended change separately when an exception applies.
- For actions in the same stage, explore pairs around shared fields, time advances, phase changes, creation and cleanup. Start from states on both sides of the transition. Review differences against the player's rules: closing a shop may legitimately prevent a later order. Make important combinations explicit cases with the intended result or refusal, then rerun them after repairs.
- Check linked outcomes at the same step, including the intended recipient and what must stay unchanged. For a transfer, a conserved total alone would also pass if nobody moved any money.
- Cross a boundary in both directions. Hold the input fixed and change the relevant starting fact: adding 10 and setting 10 agree at 0, but differ at 7. For repeatable outcomes, try the same event again from the result. Use routes from the relevant openings to establish reachability.
- For a refusal, isolate the failed condition or parameter limit, check that reason and follow with a legal move from the unchanged state. For “only”, “never” and “once”, start from the protected outcome and trace every way to change it: actions, direct edits, tasks and controls. If spending requires authority, try each payment route with the same affordable purchase or payment, changing only authority. Check the payer, recipient and related goods or records on both paths.

- For a button-only reward, start each branch from the same eligible, unclaimed state. Submit a claim separately with `stage: 'before'` and `stage: 'after'` where configured. Both must fail for the intended reason. An omitted `stage` allows all actions. Test the card route, then repeat from the paid state and check for exactly one payout. Label simulated `prepared` inputs. Verify the actual button, preparation and refresh in an authorized isolated chat.
- For timed events that should be independent of wait length, compare one wait with several waits whose durations add up to the same total. Check event times, order and final balances. For a recovery rule, play through depletion, exit, return and a permitted recovery.

### The story-to-state handoff

For each managed fact this work affects, trace what the RP model receives → what can happen in this passage → what evidence lets the updater submit a change → what the engine settles → what the next RP request presents as fact. Compare the greeting, worldbook instructions, output format and definition along that route.

- **Timing:** if a person enters state only after first appearing in prose, the output format allows that appearance while their entry is absent.
- **Meaning:** name the evidence that turns a proposal into an agreement, an intention into a completed action, an attempt into a success. Collection names, field descriptions, opening values and update guidance use the same distinction.
- **Knowledge:** required information the passage leaves unknown needs a representation the schema allows. Initial values need an author-defined basis. Keep setting facts distinct from what each character has learned, following the [card's knowledge scope](<../../../card-workspace/skill/references/prompt-organization.md#give-rules-and-knowledge-an-explicit-scope>).
- **Coverage:** separate conditions the definition enforces from judgements left to the updater; a valid submission can still record the wrong story fact.
- **Can the updater construct the action?** From the stage's request alone, identify the action, variant, exact nested keys, ID sources, units and required values. Compare that input with what the rule consumes, including functions. Put missing input details in the parameter schema and explain when to use each variant. Test the reconstructed input. In an authorized preview, check what actually reaches the updater, including the offered tool format.
- **Could the call be simpler?** Walk through a routine turn from the passage to the submission. If the updater must navigate unrelated options, rebuild a stored object or coordinate several writes for one event, simplify the [action inputs](<#what-does-the-updater-need-to-supply>) and rerun the same gameplay trials.
- **Mixed events:** mix a recap and a proposal into a turn with several completed events. Check which events were submitted together, what changed and what the next reply receives.

Review these relationships in the card text before live trials. In the isolated turn, inspect the actual inputs, reply, submission, settled state and the next RP request. Compare a passage that establishes a transition with one that leaves it pending, and repeat the route after a correction.

## What to report

Match the author's original requirements to the actual steps on the final draft. For each, give the route, expected result and observed changes or refusal. Count distinct scenarios from that version only. A full pass requires every claimed scenario to pass on that version. When only a subset was rerun, name it and say what remains unchecked. Mark a missing check, skipped step or unresolved decision as open and say why. Flag unexpected changes for review against the design.

Separate basic checks (structure, source syntax and initialization), gameplay trials and observed behavior in the live chat. Say what changed and whether saving succeeded. Keep failed diagnostics visible while repairing, and leave unrelated card files and chat data unchanged.
