import test from 'node:test';
import assert from 'node:assert/strict';
import { installDocument } from './dom.js';
import { demoSnapshots } from '../src/demo.js';
import recordView from '../src/record-view.js';

// The fake DOM keeps each node's own text, so a node's text is gathered from its descendants.
const text = node => [node.textContent, ...[...node.descendants()].map(child => child.textContent)].join('');
const project = (id, title) => ({ id, projectId: id, title, tags: [], apiUrl: 'https://demo.invalid/api/', token: `${id}-synthetic-secret` });

// Mounts the Tool with a fake toolkit. Synthetic REDCap exports are served through a stubbed fetch; `projectId` overrides the exported project ID.
// The record export serves the demo rows whose record ID matches the requested one, as REDCap does.
function mountTool(projects, { projectId, exports = {} } = {}) {
  const document = installDocument();
  const container = document.createElement('div');
  const { left } = demoSnapshots();
  const calls = { notices: [], shown: [] }, requests = [];
  let hold = null;
  globalThis.fetch = async (url, { body }) => {
    const config = projects.find(item => item.token === body.get('token')), section = body.get('content');
    requests.push(section === 'record' ? `record:${body.get('records[0]')}` : section);
    if (section === 'record' && hold) await hold;
    const served = { project: { ...left.project, project_id: projectId ?? config.projectId, project_title: config.title }, instrument: left.instruments, repeatingFormsEvents: left.repeating, metadata: left.metadata, exportFieldNames: left.fieldNames, record: left.record.filter(row => row.record_id === body.get('records[0]')), ...exports };
    return Response.json(served[section]);
  };
  const changes = [];
  const toolkit = {
    projects: () => projects.map(item => ({ ...item })),
    onProjectsChange: listener => changes.push(listener),
    proxy: () => false,
    apiUrls: null,
    notice: (message, error = false) => calls.notices.push({ message, error }),
    showProjects: (...args) => calls.shown.push(args),
    setBusy: () => {}
  };
  const mounted = recordView.mount(container, toolkit);
  const $ = id => { const node = container.querySelector(`#record-${id}`); assert.ok(node, `Unknown element: ${id}`); return node; };
  const choose = async id => { $('project').value = id; await $('project').dispatch('change'); };
  const lookup = async id => { $('id').value = id; await $('view').click(); };
  // Each block or table is a section with an h2 heading. A block's rows hold Variable, Field label and Value; a table's head holds its columns.
  const find = (node, tag) => [...node.descendants()].find(child => child.tagName === tag);
  const blocks = () => $('blocks').children.map(section => ({ heading: text(find(section, 'H2')), rows: find(section, 'TBODY')?.children.map(row => row.children.map(text)) ?? [] }));
  const tables = () => $('blocks').children.map(section => ({ heading: text(find(section, 'H2')), columns: find(section, 'THEAD')?.children[0].children.map(text) ?? [], rows: find(section, 'TBODY')?.children.map(row => row.children.map(text)) ?? [] }));
  const values = async name => { for (const option of ['labels', 'raw']) $(`values-${option}`).checked = option === name; await $(`values-${name}`).dispatch('change'); };
  const layout = async name => { for (const option of ['blocks', 'table']) $(`layout-${option}`).checked = option === name; await $(`layout-${name}`).dispatch('change'); };
  const changeProjects = next => { projects = next; for (const listener of changes) listener(toolkit.projects()); };
  const projectOption = id => $('project').children.find(node => node.value === id);
  const holdRecords = () => { let release; hold = new Promise(resolve => { release = resolve; }); return () => { hold = null; release(); }; };
  return { $, projectOption, choose, lookup, blocks, tables, layout, values, calls, requests, document, container, mounted, changeProjects, holdRecords };
}

test('Record viewer checks identity, reads Instruments, Repeating Instruments, Metadata and Export Field Names, and requests a record only when one is entered', async () => {
  assert.equal(recordView.id, 'record');
  assert.equal(recordView.title, 'Record viewer');
  const ui = mountTool([project('one', 'Example project DEV')]);
  await ui.choose('one');
  assert.equal(ui.requests[0], 'project');
  assert.deepEqual(ui.requests.slice(1).sort(), ['exportFieldNames', 'instrument', 'metadata', 'repeatingFormsEvents']);
  assert.equal(ui.$('controls').hidden, false);
  await ui.lookup('  SYN-001 ');
  assert.deepEqual(ui.requests.slice(5), ['record:SYN-001']);
  assert.deepEqual(ui.blocks().map(block => block.heading), ['EnrolmentComplete (2)', 'Sample collectionInstance 1Complete (2)', 'Sample collectionInstance 2Unverified (1)']);
  assert.match(ui.$('status').textContent, /^Record SYN-001 · read /);
});

test('a project ID mismatch stops before any other export, and a blank record ID makes no request', async () => {
  const mismatch = mountTool([project('one', 'Example project DEV')], { projectId: 'other' });
  await mismatch.choose('one');
  assert.deepEqual(mismatch.requests, ['project']);
  assert.equal(mismatch.$('controls').hidden, true);
  assert.match(mismatch.$('project-status').textContent, /No record can be viewed/);
  const ui = mountTool([project('one', 'Example project DEV')]);
  await ui.choose('one');
  await ui.lookup('   ');
  assert.equal(ui.requests.filter(request => request.startsWith('record')).length, 0);
  assert.match(ui.$('status').textContent, /Enter a record ID/);
});

test('a project without a session token, if chosen anyway, requests nothing and does not open Projects', async () => {
  const ui = mountTool([{ ...project('one', 'Example project DEV'), token: '' }]);
  await ui.choose('one');
  assert.deepEqual(ui.requests, []);
  assert.equal(ui.calls.shown.length, 0);
  assert.match(ui.$('project-status').textContent, /Enter an API token/);
});

test('an empty record export gives one neutral message, and a malformed one an error, with no record shown', async () => {
  const ui = mountTool([project('one', 'Example project DEV')]);
  await ui.choose('one');
  await ui.lookup('SYN-404');
  assert.equal(ui.$('status').textContent, 'No record with this ID is available to this token.');
  assert.deepEqual(ui.blocks(), []);
  const malformed = mountTool([project('one', 'Example project DEV')], { exports: { record: { record_id: 'SYN-001' } } });
  await malformed.choose('one');
  await malformed.lookup('SYN-001');
  assert.deepEqual(malformed.blocks(), []);
  assert.match(malformed.$('status').textContent, /No record has been shown/);
});

test('coded values show the raw code with its label, validated text its type, and empty fields are hidden at first', async () => {
  const ui = mountTool([project('one', 'Example project DEV')]);
  await ui.choose('one');
  await ui.lookup('SYN-001');
  const [, first, second] = ui.blocks();
  const row = (block, name) => block.rows.find(cells => cells[0] === name);
  assert.equal(row(first, 'freezer_events')[2], '1 Thawed2 Relabelled');
  assert.equal(row(first, 'collected')[2], '2026-03-04date_ymd');
  assert.equal(row(second, 'lab_code'), undefined);
  ui.$('hide-empty').checked = false;
  await ui.$('hide-empty').dispatch('change');
  assert.equal(row(ui.blocks()[2], 'lab_code')[2], 'Empty');
  assert.equal(row(ui.blocks()[0], 'consent')[2], '1 Yes');
});

test('identifier values are kept out of the page until Show identifiers, which resets for each lookup', async () => {
  const ui = mountTool([project('one', 'Example project DEV')]);
  await ui.choose('one');
  await ui.lookup('SYN-001');
  const initials = () => ui.blocks()[0].rows.find(cells => cells[0] === 'initials')[2];
  assert.equal(initials(), 'Identifier•••');
  assert.ok(!text(ui.container).includes('ZZ'));
  ui.$('show-identifiers').checked = true;
  await ui.$('show-identifiers').dispatch('change');
  assert.equal(initials(), 'IdentifierZZ');
  await ui.lookup('SYN-001');
  assert.equal(ui.$('show-identifiers').checked, false);
  assert.equal(initials(), 'Identifier•••');
});

test('a field the token cannot export is labelled as such, not as empty', async () => {
  const { left } = demoSnapshots();
  const record = left.record.map(({ initials, ...row }) => row);
  const ui = mountTool([project('one', 'Example project DEV')], { exports: { record } });
  await ui.choose('one');
  await ui.lookup('SYN-001');
  assert.equal(ui.blocks()[0].rows.find(cells => cells[0] === 'initials')[2], "IdentifierNot exported with this token's rights");
});

test('leaving the Tool, choosing another project or a new lookup forgets the shown record', async () => {
  const ui = mountTool([project('one', 'Example project DEV'), project('two', 'Example project DEV two')]);
  await ui.choose('one');
  await ui.lookup('SYN-001');
  ui.mounted.leave();
  assert.deepEqual([ui.blocks(), ui.$('id').value, ui.$('status').textContent], [[], '', '']);
  assert.equal(ui.$('controls').hidden, false);
  await ui.lookup('SYN-001');
  await ui.choose('two');
  assert.deepEqual([ui.blocks(), ui.$('id').value], [[], '']);
  await ui.lookup('SYN-001');
  await ui.lookup('SYN-404');
  assert.deepEqual(ui.blocks(), []);
});

test('a slower lookup does not reappear after the Tool is left', async () => {
  const ui = mountTool([project('one', 'Example project DEV')]);
  await ui.choose('one');
  const release = ui.holdRecords();
  ui.$('id').value = 'SYN-001';
  const pending = ui.$('view').click();
  ui.mounted.leave();
  release();
  await pending;
  assert.deepEqual(ui.blocks(), []);
  assert.equal(ui.$('status').textContent, '');
});

test('the record ID input is never inside a form, and lookups make no download', async () => {
  const ui = mountTool([project('one', 'Example project DEV')]);
  assert.ok(![...ui.container.descendants()].some(node => node.tagName === 'FORM'));
  await ui.choose('one');
  ui.$('id').value = 'SYN-001';
  await ui.$('id').dispatch('keydown', { key: 'Enter' });
  assert.equal(ui.blocks().length, 3);
  assert.deepEqual(ui.document.downloads, []);
});

test('Explore demo shows the synthetic record without any connection, and other IDs are not available', async () => {
  const ui = mountTool([]);
  await ui.$('demo').click();
  assert.deepEqual(ui.requests, []);
  assert.deepEqual(ui.calls.notices.at(-1), { message: 'Demo data only. No connection to REDCap has been made.', error: false });
  assert.equal(ui.$('id').value, 'SYN-001');
  assert.equal(ui.blocks().length, 3);
  await ui.lookup('SYN-002');
  assert.equal(ui.$('status').textContent, 'No record with this ID is available to this token.');
  assert.deepEqual(ui.requests, []);
});

test('a project without a session token is disabled until its token is entered in Projects, and the demo entry stays enabled', async () => {
  const ui = mountTool([{ ...project('one', 'Example project DEV'), token: '' }, project('two', 'Second')]);
  assert.equal(ui.projectOption('one').disabled, true);
  assert.match(ui.projectOption('one').textContent, /\(token needed\)$/);
  assert.equal(ui.projectOption('two').disabled, false);
  assert.match(ui.$('token-hint').children[0].textContent, /^1 project needs a token this session\./);
  assert.equal(ui.$('token-hint').hidden, false);
  await ui.$('open-projects').click();
  assert.equal(ui.calls.shown.length, 1);
  ui.changeProjects([project('one', 'Example project DEV'), project('two', 'Second')]);
  assert.equal(ui.projectOption('one').disabled, false);
  assert.equal(ui.$('token-hint').hidden, true);
  await ui.$('demo').click();
  assert.equal(ui.projectOption('demo').disabled, false);
});

test('removing the selected project in Projects resets the select and forgets the shown record and its ID', async () => {
  const ui = mountTool([project('one', 'Example project DEV')]);
  await ui.choose('one');
  await ui.lookup('SYN-001');
  assert.equal(ui.blocks().length, 3);
  ui.changeProjects([]);
  await new Promise(resolve => setTimeout(resolve));
  assert.equal(ui.$('project').value, '');
  assert.equal(ui.$('controls').hidden, true);
  assert.deepEqual(ui.blocks(), []);
  assert.equal(ui.$('id').value, '');
});

test('Table layout shows one table per instrument, with a row per instance and field names and labels as columns, and lasts across lookups', async () => {
  const ui = mountTool([project('one', 'Example project DEV')]);
  await ui.choose('one');
  await ui.lookup('SYN-001');
  assert.equal(ui.$('layout-blocks').checked, true);
  await ui.layout('table');
  const [enrolment, sample] = ui.tables();
  assert.deepEqual([enrolment.heading, sample.heading], ['Enrolment', 'Sample collection']);
  // A non-repeating instrument has no Instance column. The identifier badge and validation type are in the header.
  assert.deepEqual(enrolment.columns, ['record_idRecord ID', 'consentConsent obtained?', 'initialsParticipant initialsIdentifier', 'Status']);
  assert.deepEqual(enrolment.rows, [['SYN-001', '1 Yes', '•••', 'Complete (2)']]);
  assert.deepEqual(sample.columns.slice(0, 3), ['Instance', 'sample_idSample ID', 'collectedDate collecteddate_ymd']);
  assert.deepEqual(sample.rows.map(row => [row[0], row[1], row[3], row.at(-1)]), [['1', 'SYN-S-01', '1 Thawed2 Relabelled', 'Complete (2)'], ['2', 'SYN-S-02', '-9 Not recorded', 'Unverified (1)']]);
  await ui.lookup('SYN-001');
  assert.equal(ui.tables()[1].rows.length, 2);
  assert.equal(ui.$('layout-table').checked, true);
});

test('leaving the Tool returns the layout to Blocks and ticks every column again', async () => {
  const ui = mountTool([project('one', 'Example project DEV')]);
  await ui.choose('one');
  await ui.lookup('SYN-001');
  await ui.layout('table');
  ui.$('column-consent').checked = false;
  await ui.$('column-consent').dispatch('change');
  ui.mounted.leave();
  assert.deepEqual([ui.$('layout-blocks').checked, ui.$('layout-table').checked], [true, false]);
  await ui.lookup('SYN-001');
  assert.equal(ui.blocks().length, 3);
  assert.deepEqual(ui.blocks()[0].rows.map(row => row[0]), ['record_id', 'consent', 'initials']);
});

test('a field unticked in Columns is hidden in both layouts and stays hidden across lookups until another project is chosen', async () => {
  const ui = mountTool([project('one', 'Example project DEV'), project('two', 'Example project PROD')]);
  await ui.choose('one');
  await ui.lookup('SYN-001');
  const untick = async name => { ui.$(`column-${name}`).checked = false; await ui.$(`column-${name}`).dispatch('change'); };
  assert.equal(ui.$('column-consent').checked, true);
  await untick('consent');
  assert.deepEqual(ui.blocks()[0].rows.map(row => row[0]), ['record_id', 'initials']);
  await ui.layout('table');
  assert.deepEqual(ui.tables()[0].columns, ['record_idRecord ID', 'initialsParticipant initialsIdentifier', 'Status']);
  await ui.lookup('SYN-001');
  assert.equal(ui.$('column-consent').checked, false);
  assert.equal(ui.tables()[0].columns.length, 3);
  await ui.choose('two');
  await ui.lookup('SYN-001');
  assert.equal(ui.$('column-consent').checked, true);
  assert.equal(ui.tables()[0].columns.length, 4);
});

test('toggling a column keeps its Columns list open and keyboard focus on the same checkbox', async () => {
  const ui = mountTool([project('one', 'Example project DEV')]);
  await ui.choose('one');
  await ui.lookup('SYN-001');
  ui.$('columns-sample').open = true;
  await ui.$('columns-sample').dispatch('toggle');
  ui.$('column-collected').focus();
  ui.$('column-collected').checked = false;
  await ui.$('column-collected').dispatch('change');
  assert.equal(ui.$('columns-sample').open, true);
  assert.equal(ui.$('columns-enrolment').open, false);
  assert.equal(ui.document.activeElement, ui.$('column-collected'));
});

test('Filter narrows a Columns list by field name or label, and All and None act on the fields it lists', async () => {
  const ui = mountTool([project('one', 'Example project DEV')]);
  await ui.choose('one');
  await ui.lookup('SYN-001');
  await ui.layout('table');
  const listed = () => ['sample_id', 'collected', 'freezer_events', 'days_to_process', 'gel_image', 'quality_band', 'lab_code', 'rna_quality'].filter(name => !ui.$(`column-${name}`).parentNode.hidden);
  const filter = async text => { ui.$('columns-sample-filter').value = text; await ui.$('columns-sample-filter').dispatch('input'); };
  await filter('QUALITY');
  assert.deepEqual(listed(), ['quality_band', 'rna_quality']);
  await ui.$('columns-sample-none').click();
  assert.deepEqual(ui.tables()[1].columns.map(column => column.split(/(?=[A-Z])/)[0]), ['Instance', 'sample_id', 'collected', 'freezer_events', 'days_to_process', 'gel_image', 'lab_code', 'Status']);
  // The filter is kept when the record is rebuilt.
  assert.deepEqual([ui.$('columns-sample-filter').value, listed()], ['QUALITY', ['quality_band', 'rna_quality']]);
  await filter('date');
  assert.deepEqual(listed(), ['collected']);
  await ui.$('columns-sample-none').click();
  await filter('');
  await ui.$('columns-sample-all').click();
  assert.equal(ui.tables()[1].columns.length, 10);
});

test('a Columns menu closes on Escape, returning focus to its button, when focus moves outside it or on a press outside it, but not inside', async () => {
  const ui = mountTool([project('one', 'Example project DEV')]);
  await ui.choose('one');
  await ui.lookup('SYN-001');
  const menu = ui.$('columns-sample'), button = menu.children[0];
  const open = async () => { menu.open = true; await menu.dispatch('toggle'); };
  await open();
  await menu.dispatch('focusout', { relatedTarget: ui.$('column-collected') });
  assert.equal(menu.open, true);
  await menu.dispatch('keydown', { key: 'Escape' });
  assert.equal(menu.open, false);
  assert.equal(ui.document.activeElement, button);
  await open();
  await menu.dispatch('focusout', { relatedTarget: ui.$('id') });
  assert.equal(menu.open, false);
  // Safari does not focus a clicked checkbox, so focus going nowhere does not close the menu. A press outside it does.
  await open();
  await menu.dispatch('focusout', { relatedTarget: null });
  assert.equal(menu.open, true);
  await ui.document.dispatch('pointerdown', { target: ui.$('column-collected') });
  assert.equal(menu.open, true);
  await ui.document.dispatch('pointerdown', { target: ui.$('id') });
  assert.equal(menu.open, false);
});

test('Raw only, offered in Table layout, shows import columns with exact exported values, blank empty cells and masked identifiers', async () => {
  const ui = mountTool([project('one', 'Example project DEV')], { exports: { record: (() => {
    const rows = structuredClone(demoSnapshots().left.record);
    delete rows[2].rna_quality;
    return rows;
  })() } });
  await ui.choose('one');
  await ui.lookup('SYN-001');
  assert.equal(ui.$('values').hidden, true);
  await ui.layout('table');
  assert.deepEqual([ui.$('values').hidden, ui.$('values-labels').checked], [false, true]);
  await ui.values('raw');
  const [enrolment, sample] = ui.tables();
  assert.deepEqual(enrolment.columns, ['record_id', 'consent', 'initials', 'enrolment_complete']);
  assert.deepEqual(enrolment.rows, [['SYN-001', '1', '•••', '2']]);
  assert.deepEqual(sample.columns, ['record_id', 'redcap_repeat_instrument', 'redcap_repeat_instance', 'sample_id', 'collected', 'freezer_events___1', 'freezer_events___2', 'freezer_events____9', 'lab_code', 'rna_quality', 'sample_complete']);
  assert.deepEqual(sample.rows[1], ['SYN-001', 'sample', '2', 'SYN-S-02', '2026-04-15', '0', '0', '1', '', "Not exported with this token's rights", '1']);
  ui.$('show-identifiers').checked = true;
  await ui.$('show-identifiers').dispatch('change');
  assert.equal(ui.tables()[0].rows[0][2], 'ZZ');
  await ui.layout('blocks');
  assert.equal(ui.$('values').hidden, true);
  assert.equal(ui.blocks()[0].rows[1].join('|'), 'consent|Consent obtained?|1 Yes');
});

test('Raw only lasts across lookups and returns to Raw and labels on leaving the Tool', async () => {
  const ui = mountTool([project('one', 'Example project DEV')]);
  await ui.choose('one');
  await ui.lookup('SYN-001');
  await ui.layout('table');
  await ui.values('raw');
  await ui.lookup('SYN-001');
  assert.equal(ui.tables()[0].columns[0], 'record_id');
  ui.mounted.leave();
  assert.deepEqual([ui.$('values-labels').checked, ui.$('values-raw').checked, ui.$('values').hidden], [true, false, true]);
});
