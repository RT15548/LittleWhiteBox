# Local rules and targets

Start from the [working definition](<examples/party/variables/definition.json>) for “one health rule for the player and all present and future teammates”. Test its [ordered submission](<examples/party/story.json>) unchanged: 林.秋 arrives at 100/100, takes 20 damage, loses the amulet and caps at 60/60, equips it again and stays at 60/100. 甲 and the player keep their own health. Replace the last action with a second unequip to verify complete rejection. Try creating someone at zero, and try an invalid string in a numeric field.

## Where does behavior apply?

- Keep the usual root definition. Optional `scopes` names a fixed object (`at`), a dictionary's entries (`each`), or a list's entries (`items`). Its path is relative to the containing object and begins inside a managed initial root. A name alone enables selection; it grants no authority. Use a stable dictionary key for identity across sorting or renaming.
- `use` takes a local object or the name of a reusable behavior in root `locals`. Each behavior may have `init`, `access`, `rules`, `constraints`, `actions`, `triggers` and nested `scopes`. Use unique rule/action IDs across the card. No cycles. Use JSON Schema to describe the final data shape. Share structure separately with `$ref`.
- Inside a behavior `{"get":["hp"]}` reads this entry. `{"get":{"of":"parent","path":["discount"]}}` reads its enclosing scope (not necessarily the immediate JSON parent); `"of":"root"` reads global state. `before` uses the **same address at batch start**, even after list movement. A correction may read its own exact field. Two regular calculations cannot own overlapping outputs. Direct grants are independent of actions; denials win.

## What does a new object start with?

`initial` and the selected opening supply starting objects. During play an action can [create a member](<#add-and-remove>). Inside its `use` behavior, `init` fills a missing path once, relative to that object. A fixed `at` scope applies to an object that already exists. Existing progress, an ordinary replacement, a trial continued from `state` and a rule edit do not start that object over.

Choose the path by what the creator can supply. These are alternative local behaviors for an ordinary `profile` field:

**One complete profile.** If `profile` is absent, give the member this whole object. A supplied `profile`, even `{"hp":0}`, is already a value. It stays as supplied and must satisfy the final schema.

```json
{"init":[{"path":["profile"],"value":{"literal":{"hp":70,"luck":12}}}]}
```

**Independent starting values.** When the creator can specify either stat, supply the parent object (`"profile":{}` for neither) and initialize the leaves. With `"profile":{"hp":0}` the resulting profile is `{"hp":0,"luck":12}`. Writing a leaf requires its parent. The whole-object and leaf declarations overlap, so choose one layout.

If `create` takes the member directly from an action parameter, require `profile` in that member's parameter schema and leave `hp` and `luck` optional there. Parameters are checked before creation. The state schema can require both stats because it checks the initialized result.

```json
{"init":[{"path":["profile","hp"],"value":{"literal":70}},{"path":["profile","luck"],"value":{"literal":12}}]}
```

An explicit `0`, `false`, empty string or allowed `null` takes precedence over `init`. The value expression can also read other fields or call a pure function returning an object. The engine orders the calculations by their dependencies; a cycle needed to supply a missing value rejects the batch.

In the party example, `maxHealth` follows the amulet through `derive`. `init` reads that limit for a new member whose `health` is missing. A `correct` rule on the same `health` path caps both supplied and initialized values. Raising the limit later leaves current health alone. This pairing of `init` and `correct` on the same path is the exception to the rule against overlapping calculation outputs.

## Who does this action affect?

Declare a required, top-level property of the action parameter object. A target can have a title, description and explicit enum. Keep IDs in the action's allowed scopes; do not list an evolving roster in an enum.

| Goal | Property definition | Example submitted value |
| --- | --- | --- |
| One member | `"who":{"target":["team"]}` | `"林.秋"` (one literal key) |
| One list item | `"item":{"target":["slots"]}` | `0` (zero-based integer) |
| Player or member | `"who":{"target":["player","team"]}` | `{"scope":"player"}` or `{"scope":"team","key":"林.秋"}` |
| Goods in one shop | `"shop":{"target":["shops"]},"item":{"target":["goods"],"under":"shop"}` | `"shop":"A","item":"tea"` |

Use `{"get":{"of":"who","path":["hp"]}}` in a precondition and `{"path":{"of":"who","path":["hp"]},"value":...}` in its effect. `"path":[]` on a selected entry denotes the entry itself, for instance as a function argument. A local action is registered only once: declare its own target as `self` and list only scopes using that behavior. A single fixed instance needs no selector. Reserve `root` and `parent` for context.

For a transfer, declare `from` and `to` independently, require sufficient quantity, and subtract/add using the corresponding references. All effects read the same pre-action values. Overlapping target writes reject the action. The next action binds afresh after calculations and action triggers. Batch triggers run at the end. Store each person's reward flag on that person.

For a state-selected member, use `{"get":{"of":{"in":"team","key":{"get":["current"]}},"path":["hp"]}}`. Select a root collection by a `get`, `param` or `literal` key. Alternatively fill a required target by an explicit conversion from root state before action validation. Conversions cannot depend on targets still being selected. Pass selected fields to pure functions as arguments. Array paths in function `reads` stay root-relative; bound references such as `{"of":"self","path":["hp"]}` resolve to concrete paths before the function runs.

## How does a shared rule recognize a participant?

For a `give` action with declared targets `from` and `to`, use `{"during":"give"}` to test the action and `{"during":"give","role":"to"}` to test whether this entry is the recipient. Inside a child scope, `{"during":"give","role":"to","of":"parent"}` tests the enclosing object. Roles follow the selected object through list movement and expire on removal. An entry may play both roles. The model supplies the usual action parameters.

Conversions run before selection. Once targets are bound, the action condition, effects, associated calculations and action triggers can test participation. All associated calculations can read converted `param` values, including after a trigger writes. Triggers read participation directly and parameter-dependent results through derived fields. Their own `param` is empty. Before the next input, participation becomes false and calculations run without action parameters. Pass the result of a participation test to a function as an argument.

## Add and remove

Each creation admits one entry. When a new shop owns a managed goods collection, create the shop with the collection empty or absent, then create its goods with separate actions targeting that shop in the same submission. A failed admission rolls back the entire submission. Removing a shop removes its contents together.

For `each` or `items` with `use`, only action effects can add or remove entries. A dictionary creation is `{"create":{"in":"team","key":{"param":["id"]}},"value":{"param":["member"]}}`. Restrict the supplied object in the action schema; omit derived outputs. For lists omit `key` to append. For a nested collection specify `"under":"shop"` inside `create`. Remove with `{"remove":{"of":"who"}}`. Do not combine a list splice and another write into that list in one action. A later action can select the shifted item or recreate a removed key. Ordinary set replaces its target, including all omitted descendants.

See [membership](<examples/jieling.md>) for selecting and writing fields while retaining whole-week algorithms, and [evidence](<examples/wugang.md>) for passing a single selected record into an examination function.
