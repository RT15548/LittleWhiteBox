# Testing a decision with two outcomes

The author asks: “Each assessment sets health to the submitted value. At exactly 40 add ten points every time; otherwise keep the score.” The [example draft](<assessment/variables/definition.json>) uses `assess(hp)`, `hero.health` and `score`.

Predict both results before reading the formula. Starting at 40 and submitting 40 would hide a missing health update. Start with points already earned, move into the winning value, repeat it, then leave it. Check both fields after each assessment so a later write cannot hide a missed one.

Run this against that draft in the workspace. The supplied state tests a continuation; a route from an opening would also be needed to establish how the player reaches it.

```js
const draft = await st.state3.openDraft();
const equals = (path, value) => ({op:'eq', args:[{get:path}, {literal:value}]});
const assess = (hp, points) => ({
    stage:'after', input:[{action:'assess', params:{hp}}],
    expect:{success:[equals(['hero','health'], hp), equals(['score'], points)]}
});
const report = await st.state3.verifyDraft(draft, {cases:[{
    name:'Enter 40, repeat, leave',
    state:{hero:{health:40}, score:7},
    steps:[assess(39, 7), assess(40, 17), assess(40, 27), assess(41, 27)]
}]});
return {ok:report.ok, version:report.version, warnings:report.warnings, diagnostics:report.diagnostics,
    cases:report.cases.map(c => ({name:c.name, status:c.status, diagnostics:c.diagnostics,
        steps:c.steps.map(({status, checks, skipped}) => ({status, checks, skipped}))}))};
```

Example finding: “On the second assessment the score rose from 7 to 17, but health stayed at 39 instead of reaching 40. The repeat and exit steps were skipped.” Fix the missing update, reopen the draft and rerun the same sequence.

If the author only asked to **use** the number for scoring and leave health untouched, the health check would compare with `before`. The input alone cannot decide which behavior the author wants.
