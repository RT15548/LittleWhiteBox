export const runtimeGenerators = [
    'scripts/build-server-plugin.mjs',
    'scripts/build-novelai-vendor.mjs',
    'scripts/build-agent-core-node.mjs',
];
export const generators = [
    'modules/xiaobai-os/brand/mascot/build.mjs',
    ...runtimeGenerators,
    'scripts/build-state3-tool.mjs',
    'scripts/build-sha256-vendor.mjs',
    'scripts/build-material-symbols-names.mjs',
    'scripts/build-assistant-jsapi-manifest.mjs',
];
export const checks = [
    ['node', ['scripts/typecheck.mjs']],
];

// dist is replaced as a directory. Outside it, only these generator-owned
// files can be installed, even when the input comes from a downloaded build.
export const generated = Object.freeze({
    portrait: 'modules/xiaobai-os/brand/mascot/portrait.svg',
    mark: 'modules/xiaobai-os/brand/mascot/mark.svg',
    identity: 'shared/server-plugin/identity.js',
    serverPackage: 'server-plugin/littlewhitebox-server/package.json',
    msgpack: 'libs/msgpack.mjs',
    msgpackLicense: 'libs/msgpack.LICENSE.txt',
    parser: 'modules/draw/server/providers/novelai/vendor/novel-v5-parser.cjs',
    parserLicense: 'modules/draw/server/providers/novelai/vendor/THIRD_PARTY_LICENSES.txt',
    runtimeBuild: 'shared/server-plugin/runtime-build.js',
    sha256: 'libs/js-sha256.mjs',
    sha256License: 'libs/js-sha256.LICENSE.txt',
    symbolNames: 'modules/tavern/shared/material-symbols-names.ts',
    jsapi: 'modules/assistant/st-jsapi-manifest.json',
    assistantIndex: 'modules/assistant/assistant-file-manifest.json',
});
