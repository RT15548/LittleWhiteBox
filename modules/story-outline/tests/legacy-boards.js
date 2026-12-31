// Frozen write formats, independent of the current board constructor.
// 3.4.0: handleGenerateWorld writes the world reply before the frame's
// SAVE_ALL_DATA. A scene switch could also save a map with no name.
export const firstWrite340 = {
    playerLocation: '家', stage: 0, deviationScore: 0, simulationTarget: 5,
    dataChecked: { outdoor: true, indoor: true },
    outlineData: {
        playerLocation: '学校',
        world: { news: [] },
        maps: {
            outdoor: { nodes: [{ name: '家', type: 'home' }, { name: '学校' }] },
            inside: { name: '校门口', description: '升旗台' },
        },
    },
};

export const visit340 = {
    playerLocation: '医院', stage: 1, deviationScore: 5, simulationTarget: 3,
    dataChecked: { outdoor: true, indoor: true },
    outlineData: {
        outdoor: { nodes: [{ name: '医院', position: 'east', distant: 2 }] },
        indoor: { 医院: { description: '药房', nodes: [{ name: '药柜' }] } },
        contacts: null, strangers: null,
    },
};

// 3.4.0: sceneSwitch required local_map, but neither a title nor prose.
// The map renderer accepted numeric distances through multiplication.
export const sparse340 = {
    playerLocation: '医院', stage: 1, deviationScore: 5, simulationTarget: 4,
    dataChecked: { outdoor: true, indoor: true, sceneSetup: true, contacts: true },
    outlineData: {
        outdoor: { nodes: [{ name: '医院', position: 'east', distant: '2' }] },
        indoor: {
            医院: { nodes: [{ name: '药柜', info: '有锁' }, { info: '抽屉夹层' }] },
            小径: { name: '小径', description: '竹林' },
            台阶: '石阶上有脚印',
        },
        sceneSetup: { sideStory: { Facade: '找钥匙' } },
        contacts: [{ name: '护士', waitingAt: '医院' }], strangers: [],
    },
};

// 3.4.7: EDIT_DATA accepts a single map. Arrive spreads this object and
// adds the later trips by destination, not by the map title.
export const mixed347 = {
    playerLocation: '学校', stage: 4, deviationScore: 7, simulationTarget: 3,
    dataChecked: { outdoor: true, indoor: true },
    outlineData: {
        outdoor: { nodes: [
            { name: '学校', position: 'north', distant: 2 },
            { name: '医院', position: 'west', distant: 1 },
        ] },
        indoor: {
            name: '阁楼', description: '天窗', nodes: [{ name: '箱子' }],
            医院: { name: '大厅', description: '挂号处' },
            密道: { name: '密道', description: '铁门' },
            学校: { name: '校门口', description: '升旗台' },
        },
        sceneSetup: { sideStory: { Facade: '值班' } },
        contacts: [{ name: '护士', location: '医院', waitingAt: '医院' }],
        strangers: [], cardWaitingAt: '医院',
    },
};
