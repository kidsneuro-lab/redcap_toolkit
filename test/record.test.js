import test from 'node:test';
import assert from 'node:assert/strict';
import { demoSnapshots } from '../src/demo.js';
import { recordBlocks, recordTables, recordImportTables } from '../src/record.js';

const { left: snapshot } = demoSnapshots();
const all = { hideEmpty: false };
const field = (blocks, block, name) => blocks[block].fields.find(row => row.name === name);

test('a record shows one block per instrument in Instruments order and one per repeating instance, with its status', () => {
  const blocks = recordBlocks(snapshot, snapshot.record, all);
  assert.deepEqual(blocks.map(block => [block.label, block.instance, block.status]), [
    ['Enrolment', '', { code: '2', label: 'Complete' }],
    ['Sample collection', '1', { code: '2', label: 'Complete' }],
    ['Sample collection', '2', { code: '1', label: 'Unverified' }]
  ]);
  // Fields keep Metadata order. The descriptive field holds no data and is left out.
  assert.deepEqual(blocks[1].fields.map(row => row.name), ['sample_id', 'collected', 'freezer_events', 'days_to_process', 'gel_image', 'quality_band', 'lab_code', 'rna_quality']);
});

test('instances are ordered numerically and a status that was not exported or is blank is shown as none', () => {
  const rows = structuredClone(snapshot.record);
  rows[1].redcap_repeat_instance = 10;
  delete rows[0].enrolment_complete;
  rows[2].sample_complete = '';
  const blocks = recordBlocks(snapshot, rows, all);
  assert.deepEqual(blocks.map(block => [block.instance, block.status]), [['', null], ['2', null], ['10', { code: '2', label: 'Complete' }]]);
});

test('coded values keep their raw code with its label, and checkboxes give their ticked codes through the field names export', () => {
  const blocks = recordBlocks(snapshot, snapshot.record, all);
  assert.deepEqual(field(blocks, 0, 'consent').values, [{ value: '1', label: 'Yes' }]);
  assert.deepEqual(field(blocks, 1, 'freezer_events').values, [{ value: '1', label: 'Thawed' }, { value: '2', label: 'Relabelled' }]);
  assert.deepEqual(field(blocks, 2, 'freezer_events').values, [{ value: '-9', label: 'Not recorded' }]);
  // Text values carry no label, even when they look like a code.
  assert.deepEqual(field(blocks, 1, 'rna_quality').values, [{ value: '8.1', label: '' }]);
});

test('validated text fields carry their validation type, and file fields are read although the field names export omits them', () => {
  const blocks = recordBlocks(snapshot, snapshot.record, all);
  assert.equal(field(blocks, 1, 'collected').validation, 'date_ymd');
  assert.deepEqual(field(blocks, 1, 'collected').values, [{ value: '2026-03-04', label: '' }]);
  assert.equal(field(blocks, 1, 'sample_id').validation, '');
  assert.deepEqual(field(blocks, 1, 'gel_image').values, [{ value: '[document]', label: '' }]);
});

test('a field missing from the export is not exported, which is distinct from an empty value', () => {
  const rows = structuredClone(snapshot.record);
  delete rows[0].initials;
  for (const name of ['freezer_events___1', 'freezer_events___2', 'freezer_events____9']) delete rows[2][name];
  const blocks = recordBlocks(snapshot, rows, all);
  assert.deepEqual([field(blocks, 0, 'initials').absent, field(blocks, 0, 'initials').empty], [true, false]);
  assert.deepEqual([field(blocks, 2, 'freezer_events').absent, field(blocks, 2, 'freezer_events').empty], [true, false]);
  assert.deepEqual([field(blocks, 2, 'lab_code').absent, field(blocks, 2, 'lab_code').empty], [false, true]);
  // An unticked checkbox is empty, not absent.
  const unticked = structuredClone(snapshot.record);
  unticked[2].freezer_events____9 = '0';
  const checkbox = field(recordBlocks(snapshot, unticked, all), 2, 'freezer_events');
  assert.deepEqual([checkbox.absent, checkbox.empty], [false, true]);
});

test('hiding empty fields keeps the record ID, values and fields that were not exported', () => {
  const rows = structuredClone(snapshot.record);
  rows[0].record_id = '';
  delete rows[2].lab_code;
  const blocks = recordBlocks(snapshot, rows, { hideEmpty: true });
  assert.deepEqual(blocks[0].fields.map(row => row.name), ['record_id', 'consent', 'initials']);
  assert.deepEqual(blocks[2].fields.map(row => row.name), ['sample_id', 'collected', 'freezer_events', 'days_to_process', 'quality_band', 'lab_code', 'rna_quality']);
});

test('identifier fields are flagged for masking', () => {
  const blocks = recordBlocks(snapshot, snapshot.record, all);
  assert.deepEqual(blocks[0].fields.filter(row => row.identifier).map(row => row.name), ['initials']);
});

test('a checkbox missing from the field names export stops the record rather than showing it unticked', () => {
  const incomplete = { ...snapshot, fieldNames: snapshot.fieldNames.filter(row => row.original_field_name !== 'freezer_events') };
  assert.throws(() => recordBlocks(incomplete, snapshot.record, all), /no column for freezer_events/);
});

test('a record table per instrument has a row per repeating instance, with its status, and fields in Metadata order as columns', () => {
  const tables = recordTables(snapshot, snapshot.record, all);
  assert.deepEqual(tables.map(table => [table.label, table.repeating, table.rows.map(row => [row.instance, row.status])]), [
    ['Enrolment', false, [['', { code: '2', label: 'Complete' }]]],
    ['Sample collection', true, [['1', { code: '2', label: 'Complete' }], ['2', { code: '1', label: 'Unverified' }]]]
  ]);
  // The descriptive field holds no data and is not a column.
  assert.deepEqual(tables[1].columns.map(column => column.name), ['sample_id', 'collected', 'freezer_events', 'days_to_process', 'gel_image', 'quality_band', 'lab_code', 'rna_quality']);
  assert.deepEqual(tables[1].columns[1], { name: 'collected', label: 'Date collected', type: 'text', identifier: false, validation: 'date_ymd' });
  // Each row has one cell per column, with the same values as the record's blocks.
  assert.deepEqual(tables[1].rows.map(row => row.cells[2].values.map(value => value.label)), [['Thawed', 'Relabelled'], ['Not recorded']]);
  assert.deepEqual([tables[0].columns[2].identifier, tables[0].rows[0].cells[2].values], [true, [{ value: 'ZZ', label: '' }]]);
});

test('hiding empty fields hides a table column only when it is empty in every row, and keeps the record ID and columns that were not exported', () => {
  const rows = structuredClone(snapshot.record);
  rows[0].record_id = '';
  rows[0].consent = '';
  rows[1].rna_quality = '';
  rows[2].rna_quality = '';
  delete rows[1].days_to_process;
  delete rows[2].days_to_process;
  const tables = recordTables(snapshot, rows, { hideEmpty: true });
  assert.deepEqual(tables[0].columns.map(column => column.name), ['record_id', 'initials']);
  // lab_code and gel_image are empty in instance 2 only, so they stay to keep the instances aligned.
  assert.deepEqual(tables[1].columns.map(column => column.name), ['sample_id', 'collected', 'freezer_events', 'days_to_process', 'gel_image', 'quality_band', 'lab_code']);
  assert.deepEqual(tables[1].rows.map(row => row.cells.length), [7, 7]);
  assert.deepEqual(tables[1].rows[1].cells[6], { absent: false, empty: true, values: [] });
});

test('deselected fields are left out of both blocks and tables, whether or not empty fields are hidden', () => {
  const deselected = new Set(['record_id', 'collected', 'freezer_events']);
  for (const hideEmpty of [false, true]) {
    const blocks = recordBlocks(snapshot, snapshot.record, { hideEmpty, deselected });
    assert.deepEqual(blocks[0].fields.map(row => row.name), ['consent', 'initials']);
    const tables = recordTables(snapshot, snapshot.record, { hideEmpty, deselected });
    assert.deepEqual(tables[1].columns.map(column => column.name).slice(0, 3), ['sample_id', 'days_to_process', 'gel_image']);
    assert.deepEqual(tables[1].rows[0].cells[1].values, [{ value: '12', label: '' }]);
  }
});

test('raw-only tables follow Upload template columns, with record ID first, repeat columns, checkbox choice columns and status, and exact exported values', () => {
  const tables = recordImportTables(snapshot, snapshot.record, all);
  const view = table => [table.label, table.columns.map(column => column.name), table.rows.map(row => row.cells.map(cell => cell.value))];
  assert.deepEqual(view(tables[0]), ['Enrolment', ['record_id', 'consent', 'initials', 'enrolment_complete'], [['SYN-001', '1', 'ZZ', '2']]]);
  // Calculated, @CALCTEXT and file fields cannot be imported and are left out. @READONLY lab_code stays.
  assert.deepEqual(view(tables[1]), ['Sample collection',
    ['record_id', 'redcap_repeat_instrument', 'redcap_repeat_instance', 'sample_id', 'collected', 'freezer_events___1', 'freezer_events___2', 'freezer_events____9', 'lab_code', 'rna_quality', 'sample_complete'],
    [['SYN-001', 'sample', '1', 'SYN-S-01', '2026-03-04', '1', '1', '0', 'LAB-07', '8.1', '2'], ['SYN-001', 'sample', '2', 'SYN-S-02', '2026-04-15', '0', '0', '1', '', '6.4', '1']]]);
  assert.deepEqual(tables[0].columns.map(column => column.identifier), [false, false, true, false]);
});

test('a repeating instrument with no instances keeps its repeat columns in raw-only tables, from the repeating export', () => {
  const tables = recordImportTables(snapshot, [snapshot.record[0]], all);
  assert.deepEqual(tables[1].columns.slice(0, 3).map(column => column.name), ['record_id', 'redcap_repeat_instrument', 'redcap_repeat_instance']);
  assert.deepEqual(tables[1].rows.map(row => row.cells.slice(0, 4).map(cell => cell.value)), [['SYN-001', '', '', '']]);
});

test('raw-only tables hide a field\'s columns together only when it is empty in every row, with unticked 0 as empty, and always keep record ID and status', () => {
  const rows = structuredClone(snapshot.record);
  for (const row of rows) Object.assign(row, { record_id: '', rna_quality: '', freezer_events___1: '0', freezer_events___2: '0', freezer_events____9: '0', sample_complete: '' });
  const tables = recordImportTables(snapshot, rows, { hideEmpty: true, deselected: new Set(['record_id', 'collected']) });
  assert.deepEqual(tables[1].columns.map(column => column.name), ['record_id', 'redcap_repeat_instrument', 'redcap_repeat_instance', 'sample_id', 'lab_code', 'sample_complete']);
  assert.deepEqual(tables[1].rows.map(row => row.cells.length), [6, 6]);
  // A field with a value in any row keeps all its columns.
  rows[2].freezer_events____9 = '1';
  const ticked = recordImportTables(snapshot, rows, { hideEmpty: true });
  assert.deepEqual(ticked[1].columns.filter(column => column.field === 'freezer_events').map(column => column.name), ['freezer_events___1', 'freezer_events___2', 'freezer_events____9']);
});
