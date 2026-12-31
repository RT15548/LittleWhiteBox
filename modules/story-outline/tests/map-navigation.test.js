import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { createMapView } from '../outline-map-view.js';

// Wrong destination: the drawer, sheet and travel confirmation must use
// the selected scene's identity, independently of its title and map pin.
test('previewing rooms keeps the player in place and routes trips and placement to the selected map', t => {
    const html = readFileSync(new URL('../story-outline.html', import.meta.url), 'utf8');
    const { document } = parseHTML(html);
    globalThis.document = document;
    t.after(() => { delete globalThis.document; });
    const trips = [], placements = [];
    let pin, mobile = false;
    const view = createMapView({
        isMobile: () => mobile, openSheet: () => document.getElementById('mob-pop').classList.add('act'),
        focus: name => { pin = name; },
        travel: destination => trips.push(destination),
        place: scene => placements.push(scene.id),
    });
    const maps = {
        outdoor: { nodes: [
            { id: 'a', name: 'school', position: 'north', distant: 1 },
            { id: 'b', name: 'clinic', position: 'west', distant: 2 },
        ] },
        indoor: [
            { id: 'first', siteId: 'a', role: 'room', inside: { name: 'office', description: 'desk' } },
            { id: 'second', siteId: 'b', role: 'room', inside: { name: 'office', description: 'medicine' } },
            { id: 'third', siteId: null, role: null, inside: { name: 'studio', description: 'canvas' } },
        ],
    };
    view.update(maps, 'first');
    assert.equal(pin, 'a');
    view.preview('b');
    document.querySelector('#scene-choices button[aria-pressed="false"]').click();
    assert.equal(pin, 'b');
    assert.deepEqual(trips, []);
    document.getElementById('btn-goto').click();
    assert.deepEqual(trips, [{ siteId: 'b', id: 'second' }]);
    const updated = structuredClone(maps);
    updated.outdoor.nodes[1].name = 'hospital';
    updated.outdoor.nodes.push({ id: 'c', name: 'clinic' });
    view.update(updated, 'first');
    assert.equal(pin, 'b');
    document.getElementById('btn-goto').click();
    assert.deepEqual(trips[1], trips[0]);
    mobile = true;
    view.preview('third');
    assert.equal(pin, undefined);
    document.getElementById('btn-place-map').click();
    assert.deepEqual(placements, ['third']);
    view.preview();
    assert.equal(pin, 'a');
    view.preview('c');
    assert.equal(pin, undefined);
    document.getElementById('btn-place-map').click();
    assert.deepEqual(placements, ['third', 'c']);
    assert.equal(trips.length, 2);
});
