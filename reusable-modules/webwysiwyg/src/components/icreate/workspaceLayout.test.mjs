import assert from 'node:assert/strict';
import { DEFAULT_WORKSPACE_SETTINGS, normalizeWorkspaceSettings, workspaceVisibility } from './workspaceLayout.js';

let checks = 0;
function test(name, fn) { fn(); checks++; console.log(`PASS ${name}`); }

test('missing, malformed and non-object preferences safely use the new workspace defaults', () => {
  for (const value of [undefined, null, false, 1, [], '', '{broken', 'null', 'true', '123', '[]']) {
    assert.deepEqual(normalizeWorkspaceSettings(value), DEFAULT_WORKSPACE_SETTINGS);
  }
  assert.ok(Object.isFrozen(DEFAULT_WORKSPACE_SETTINGS));
  const first = normalizeWorkspaceSettings(); first.grid = true;
  assert.equal(normalizeWorkspaceSettings().grid, false);
});

test('old left width migrates while old media width, bottom height and independent language are discarded', () => {
  const legacy = { leftWidth: 212, rightWidth: 214, inspectorHeight: 600, grid: true, led: false, language: 'en-US', unknown: 'retained in project, not preferences' };
  const expected = { ...DEFAULT_WORKSPACE_SETTINGS, resourceWidth: 212, grid: true, led: false };
  assert.deepEqual(normalizeWorkspaceSettings(legacy), expected);
  assert.deepEqual(normalizeWorkspaceSettings(JSON.stringify(legacy)), expected);
  assert.deepEqual(Object.keys(normalizeWorkspaceSettings(legacy)), Object.keys(DEFAULT_WORKSPACE_SETTINGS));
});

test('new width fields take precedence and round/clamp finite numeric widths at the supported bounds', () => {
  for (const [input, resourceWidth, inspectorWidth] of [
    [-Number.MAX_VALUE, 200, 280], [0, 200, 280], [220.6, 221, 280],
    [320.4, 320, 320], [Number.MAX_VALUE, 360, 440]
  ]) {
    assert.deepEqual(normalizeWorkspaceSettings({ resourceWidth: input, inspectorWidth: input }), { ...DEFAULT_WORKSPACE_SETTINGS, resourceWidth, inspectorWidth });
  }
  assert.equal(normalizeWorkspaceSettings({ leftWidth: 330, resourceWidth: 245 }).resourceWidth, 245);
  assert.equal(normalizeWorkspaceSettings({ leftWidth: 999 }).resourceWidth, 360);
  assert.equal(normalizeWorkspaceSettings({ leftWidth: -999 }).resourceWidth, 200);
  assert.equal(normalizeWorkspaceSettings({ leftWidth: 330, resourceWidth: '245' }).resourceWidth, 240);
});

test('invalid numeric preferences and non-boolean flags never leak into layout settings', () => {
  for (const invalid of [NaN, Infinity, -Infinity, '300', {}, [], null, true]) {
    assert.deepEqual(normalizeWorkspaceSettings({ resourceWidth: invalid, inspectorWidth: invalid }), DEFAULT_WORKSPACE_SETTINGS);
  }
  assert.deepEqual(normalizeWorkspaceSettings({ resourcesOpen: false, inspectorOpen: false, grid: true, led: false }), { ...DEFAULT_WORKSPACE_SETTINGS, resourcesOpen: false, inspectorOpen: false, grid: true });
  assert.deepEqual(normalizeWorkspaceSettings({ resourcesOpen: 'false', inspectorOpen: 0, grid: 1, led: 'true' }), DEFAULT_WORKSPACE_SETTINGS);
  assert.deepEqual(normalizeWorkspaceSettings(Object.create({ resourcesOpen: false, grid: true, leftWidth: 350 })), DEFAULT_WORKSPACE_SETTINGS);
  const hostile = { get resourceWidth() { throw new Error('unreadable'); } };
  assert.deepEqual(normalizeWorkspaceSettings(hostile), DEFAULT_WORKSPACE_SETTINGS);
});

test('breakpoints and drawer visibility follow exact 820/1180 boundaries', () => {
  const prefs = normalizeWorkspaceSettings();
  for (const [width, compact, mobile, resources, inspector] of [
    [1440, false, false, true, true], [1180, false, false, true, true],
    [1179, true, false, true, false], [820, true, false, true, false], [819, true, true, false, false]
  ]) {
    assert.deepEqual(workspaceVisibility(prefs, { width }), { compact, mobile, resources, inspector, resourcesOverlay: mobile, inspectorOverlay: compact });
  }
  assert.deepEqual(workspaceVisibility(prefs, { width: 819, drawer: 'resources' }), { compact: true, mobile: true, resources: true, inspector: false, resourcesOverlay: true, inspectorOverlay: true });
  assert.equal(workspaceVisibility(prefs, { width: 819, drawer: 'inspector' }).inspector, true);
  assert.equal(workspaceVisibility(prefs, { width: 819, drawer: 'invalid' }).resources, false);
  assert.equal(workspaceVisibility(prefs, { width: 900, drawer: 'inspector' }).resources, true);
  assert.equal(workspaceVisibility(prefs, { width: 900, drawer: 'inspector' }).inspector, true);
});

test('focus mode hides both panes and exiting restores every saved open/closed combination without mutation', () => {
  for (const resourcesOpen of [true, false]) for (const inspectorOpen of [true, false]) {
    const source = Object.freeze({ ...DEFAULT_WORKSPACE_SETTINGS, resourcesOpen, inspectorOpen }), baseline = JSON.stringify(source);
    for (const width of [1440, 900, 600]) for (const drawer of [null, 'resources', 'inspector']) {
      const before = workspaceVisibility(source, { width, drawer });
      const focused = workspaceVisibility(source, { width, drawer, focusMode: true });
      assert.equal(focused.resources, false); assert.equal(focused.inspector, false);
      assert.deepEqual(workspaceVisibility(source, { width, drawer, focusMode: false }), before);
      assert.equal(JSON.stringify(source), baseline);
    }
    assert.equal(workspaceVisibility(source, { width: 600, drawer: 'resources' }).resources, resourcesOpen);
    assert.equal(workspaceVisibility(source, { width: 600, drawer: 'inspector' }).inspector, inspectorOpen);
  }
});

test('invalid viewport widths use 1440 and normalization is non-mutating and idempotent', () => {
  const desktop = workspaceVisibility(DEFAULT_WORKSPACE_SETTINGS, { width: 1440 });
  for (const width of [undefined, null, NaN, Infinity, -Infinity, -1, 0, '600', {}]) assert.deepEqual(workspaceVisibility(DEFAULT_WORKSPACE_SETTINGS, { width }), desktop);
  assert.deepEqual(workspaceVisibility(undefined, null), desktop);
  const source = Object.freeze({ version: 1, leftWidth: 310, inspectorWidth: 399.5, grid: true, led: false, extra: Object.freeze({ name: '用户数据' }) });
  const original = JSON.stringify(source), normalized = normalizeWorkspaceSettings(source);
  assert.equal(JSON.stringify(source), original);
  assert.deepEqual(normalizeWorkspaceSettings(normalized), normalized);
  assert.deepEqual(normalizeWorkspaceSettings(JSON.stringify(normalized)), normalized);
});

console.log(`${checks} XStudio workspace layout checks passed.`);
