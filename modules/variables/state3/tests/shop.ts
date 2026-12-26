import type { Action, Bundle, Expression, Json } from '../types.js';

const object = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
export const literal = (literal: Json): Expression => ({ literal });
export const field = (key: string) => ({ get: [key] });
const action = (id: string, key: string, value: Expression, requires = literal(true)): Action => ({
    id, title: id, description: id, parameters: object({}), conversions: [], requires, effects: [{ path: [key], value }],
});
export function shop(): Bundle {
    const integer = { type: 'integer' };
    const filter = action('filter', 'minimum', { param: ['age'] });
    filter.parameters = object({ age: { ...integer, maximum: 60 } });
    filter.conversions = [{ path: ['age'], value: { op: 'multiply', args: [{ param: ['age'] }, literal(10)] } }];
    return { functions: {}, definition: {
        format: 1, name: 'shop', updates: ['after'], access: [], views: {}, functions: {}, rules: [], constraints: [],
        initial: { open: true, editing: false, minimum: 20, pending: 1, day: 0 },
        schema: object({ open: { type: 'boolean' }, editing: { type: 'boolean' }, minimum: integer, pending: integer, day: integer }),
        actions: [filter, action('receive', 'pending', literal(2), field('open')), action('close', 'open', literal(false)),
            action('reply', 'pending', literal(0)), action('advance', 'day', literal(1))],
    } };
}

// The original card pattern: one router checks every event, effects replace the
// entire shop, and a plain false carries no information about the internal branch.
export function salon(): Bundle {
    const number = { type: 'integer' };
    const state = object({ open: { type: 'boolean' }, minimum: number, pending: number, day: number });
    const actions = ['reply', 'filter', 'advance', 'receive'].map(id => {
        const check = { call: 'salon', args: [literal(id)] };
        const args: Expression[] = [literal(id), literal('apply')];
        const item = action(id, 'salon', { call: 'salon', args }, { op: 'eq', args: [check, literal(true)] });
        if (id === 'filter') {
            item.parameters = object({ age: number });
            args.push({ param: ['age'] });
        }
        return item;
    });
    return { definition: {
        format: 1, name: 'Salon', updates: ['after'], access: [], views: {}, rules: [], constraints: [],
        initial: { salon: { open: true, minimum: 20, pending: 1, day: 0 } }, schema: object({ salon: state }),
        functions: { salon: { reads: [['salon']], description: 'Only accept new requests during business hours.' } },
        actions,
    }, functions: { salon: `([event, apply, age], {get}) => {
        const shop = get(["salon"]);
        if (!apply) return event !== "receive" || shop.open;
        if (event === "reply") return {...shop, pending: 0};
        if (event === "filter") return {...shop, minimum: age, open: false};
        if (event === "advance") return {...shop, day: shop.day + 1};
        return {...shop, pending: 2};
    }` } };
}
