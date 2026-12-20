# Choosing state structures and starting situations

This reference follows [designing state](<../SKILL.md#designing-state>). Use the card's actual names and mechanics rather than an example's categories. A value only the panel needs can often be computed by the panel from what it already reads.

## When does a past result belong in state?

Ask whether a later decision or scene needs the exact result after the source values change. Today's roster follows from current assignments. The [weekly example](<examples/jieling.md#why-each-variable-exists>) also records each room's roster at settlement, even for rooms that could not meet. After a graduation or transfer, current assignments can no longer tell the narrator who was in that room last week.

## Stable addresses, people and inventory

Root names and paths are shared addresses for the updater, macros, rules and panels. Keep them stable while maintaining a card; renaming a definition field does not migrate an existing chat's values.

Choose an object keyed by a stable name or id when the model needs to find a person or item by identity. Choose an array when order or duplicate entries matter. JSON current-state macros contain array values, not annotated indices; a model that must edit an array needs to locate its current index. Removing an array element shifts later indices, including operations later in the same batch.

In JSON Schema, a dictionary's `additionalProperties` can be the schema for each member. Its containing object can start as `{}`. Fixed objects use `properties`, `required` and, when appropriate, `additionalProperties:false`; declaring `properties` alone does not require those fields. The [camp definition](<examples/camp/definition.json>) includes a dynamic `camp.people` dictionary and an ordered `camp.inventory` array.

Decide how a person enters the collection. The schema checks the final object, including required fields, after initialization and calculations. It supplies no defaults.

- **Ordinary collection:** the camp updater can `set` a complete person, then edit individual fields. `set` replaces the value at its path, including any omitted children, and needs an existing parent.
- **Admission with costs or other consequences:** let one action handle them together. In the [integrated card](<../../../../card-workspace/skill/frontend/examples/jieling.md>), admission takes the applicant's details from the form, sets the next fee date from the current day, removes the application and collects the fees.
- **Members with their own behavior:** an `each` or `items` scope with `use` gives each member that behavior. The action uses `create` for a new entry, supplies its individual facts and can leave [shared starting values](<scopes.md#what-does-a-new-object-start-with>) to `init`. A scope used only to select existing entries needs no `use`.

The following batch works with the camp definition:

```json
[
  {"op":"set","path":["camp","people","Lv.3"],"value":{"present":true,"mood":0}},
  {"op":"inc","path":["camp","people","Lv.3","mood"],"delta":2},
  {"op":"set","path":["camp","inventory","0"],"value":"map"}
]
```

Every path segment is a string: `"0"` indexes an array, while `"00"` can be an object key. `"Lv.3"` above is one literal key, not two levels. Array writes can address an existing index or the current length to append; they do not create gaps. `remove` deletes the field or the indexed element, not an element found by its value.

Permissions follow literal subtree prefixes. Setting `direct:true` at `["camp","people"]` covers dynamically named descendants, subject to any more specific restrictions. `"*"` is a literal key here, not a wildcard. Replacing a parent is also checked for changes to protected children. For repeated behavior or protected fields on every entry, use [local rules and targets](<scopes.md>). A function computing an aggregate can still read a whole collection.

For whole-register checks, the executable [member rules example](<examples/member-rules.ts>) shows three independent choices: a constraint compares retained members' identities with `before`; a correction function clamps each member's mood separately; a `max(current,before)` correction makes reputation rise only. New members are accepted with their complete schema. Prefer a local correction on the mood field if each member is independent; declare local access for future members as well.

Submission paths and macro paths have different notation. The member above is addressed by `{{xbgetvar::camp.people["Lv.3"].mood}}`; an array item uses `{{xbgetvar::camp.inventory[0]}}`. Whole-root `{{xbgetvar::camp}}` avoids reconstructing a path for every field. Verify the actual expansion after initialization, including keys with punctuation. Native `{{getvar::name}}` addresses a native variable by name, not a nested path.

## Limits, gradual changes and free text

Choose the consequence of an invalid value before choosing a constraint:

| Gameplay intention | Definition choice | Result |
| --- | --- | --- |
| Reject an invalid final number or finite choice | JSON Schema bounds/types/`enum`, or a cross-field `constraint` | The whole submission fails; chat values stay unchanged |
| Cap a valid change at a fixed or changing limit | A `correct` rule, such as `min(current, maximum)` | The corrected value and its source appear in the result |
| Calculate a value such as maximum health | A `derive` rule | Inputs change its dependencies; the rule computes the result |
| Keep a base price, travel duration or other value fixed | A `derive` rule with a `literal` value, as in the camp's maximum stamina | Actions and direct edits cannot change it; the literal is defined only in the rule, not repeated in `initial` |
| Limit how fast a relationship can change | Decide whether this is advice, a per-action limit or a per-batch rule, then express that choice | An absolute range alone does not limit one turn's change |

Use `enum` for genuinely finite choices such as a fixed quest stage or participation tier. Open-ended names such as locations and nicknames need free text: an unlisted value would reject the batch. Give such fields a naming convention in `access[].update` and let the panel display unfamiliar values, rather than silently substituting a known location. For hierarchical locations, a panel can locate recognized segments and display an unfamiliar trailing segment literally.

For gradual narrative values, explain the evidence and typical change size in `update`. If the gameplay needs an enforced limit, an action's parameter schema can bound one submitted amount, or a constraint/correction can compare a field with `before`. `before` means the start of this entire batch, not the value before each operation; multiple actions in one batch are not multiple turns. A correction must reach a stable result. `inc` adds no implicit step limit, and a direct assignment is not an increment. Test the chosen rule with both assignments and increments instead of assuming the same limit applies to both.

<a id="alternate-openings"></a>
## Alternate greetings and initial state

Start by listing each greeting's location, equipment, resources, people and active objectives. Put their common starting values in `initial` in `variables/definition.json`; optional `openings` entries contain only each greeting's differences.

The list follows native greeting swipe order. With a filled main greeting, `openings[0]` pairs with `message/0.md` (the main greeting), `openings[1]` with `message/1.md` (the first alternate), and so on. If the main greeting is empty, SillyTavern omits it, so `openings[0]` pairs with the first greeting actually displayed. Keep these entries together with their greetings when reordering the card. Greeting text is the story, not the selector; the selected swipe's position chooses its values.

For card tasks that select matching worldbook entries, read `window.LWB_StateV3.openingIndex()` at scan time. It returns the zero-based greeting position used for initialization and is undefined without an assistant greeting. Deleting an earlier candidate renumbers the visible swipe slots. Variable 3.0 keeps the original position of each surviving greeting when it observes that deletion.

Fields inside objects inherit the common values unless that opening supplies a replacement. Arrays, scalar values and `null` replace the whole value at that field. An empty entry `{}`, an absent entry or no `openings` list uses `initial` unchanged. All openings use the same `schema`, permissions, actions, calculations, triggers and constraints. Their top-level roots must already exist in `initial`.

For example, this fragment belongs inside an existing definition, not a complete rule package:

```json
{
  "initial": {
    "hero": { "place": "营地", "coins": 30, "items": ["背包"] }
  },
  "openings": [
    {},
    { "hero": { "place": "港口", "coins": 80, "items": ["船票"] } }
  ]
}
```

The main greeting starts at the camp with 30 coins and a backpack; the first alternate starts at the port with 80 coins and a ticket. An opening that changes only `hero.place` retains the other `hero` fields. A different inventory supplies the complete list of items.

Use `checkDraft(draft, [], {opening: 1})` or `tryDefinition(bundle, [], {opening: 1})` to start a trial at the first alternate. Without `opening`, trials start at the main greeting. An explicit `state` is the trial's starting point; `opening` selects starting values only when `state` is omitted. `checkDraft(draft, [], {checkOnly: true})` checks the main start and every configured opening. Play a route from each intended start by passing each result's state to the next trial.

Opening values are initialized by 3.0; a panel reads the current state on mount. First enabling a card with `openings` requires a chat containing only its greeting. Revisiting a recorded opening restores its progress without repeating rewards. A progressed chat is not initialized again when reopened.

Acceptance: start each greeting directly in an isolated fresh chat, switch A → B → A before the first player turn, confirm the intended starting values and no duplicated reward, then play a turn and save/reopen. Check the panel and both models' actual request data, not just the greeting prose.

Sources: `definition/compile.ts`, `definition/openings.ts`, `definition/example.ts`, `engine/data.ts`, `engine/input.ts`, `engine/settle.ts`, `engine/validation.ts`, `runtime/service.ts`, `runtime/api.ts`, `runtime/host.ts` and `index.ts`, relative to `modules/variables/state3/`.
