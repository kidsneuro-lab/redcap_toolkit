// Record viewer rules. Pure: no DOM, storage or network.
import { choices } from './dictionary.js';
import { templateColumns } from './template.js';

const statuses = { 0: 'Incomplete', 1: 'Unverified', 2: 'Complete' };
const coded = new Set(['radio', 'dropdown', 'checkbox', 'yesno', 'truefalse']);

// One field's value in one exported row. A field whose columns are all missing from the row was not exported with the token's rights,
// which is kept distinct from an empty value. Only a checkbox has several columns, named by the field names export.
function fieldValue(row, field, fieldNames) {
  const checkbox = field.field_type === 'checkbox';
  const columns = checkbox ? fieldNames.filter(column => column.original_field_name === field.field_name) : [{ export_field_name: field.field_name }];
  // An incomplete export must not make a ticked choice look unticked.
  if (!columns.length) throw new Error(`The field names export has no column for ${field.field_name}.`);
  const present = columns.filter(column => Object.hasOwn(row, column.export_field_name));
  if (!present.length) return { absent: true, empty: false, values: [] };
  const labels = new Map(choices(field).map(choice => [choice.code, choice.label]));
  // A ticked checkbox choice exports '1'. The checkbox's value is the ticked codes.
  const values = checkbox ? present.filter(column => row[column.export_field_name] === '1').map(column => column.choice_value) : [row[field.field_name]].filter(value => value !== '' && value !== null);
  return { absent: false, empty: !values.length, values: values.map(value => ({ value: String(value), label: coded.has(field.field_type) ? labels.get(String(value)) ?? '' : '' })) };
}

// One instrument's exported rows: one per repeating instance in instance order, or its one base row. A repeating instrument with no instances
// has no rows of its own, so the base row stands in with its empty fields.
function instrumentRows(name, rows) {
  const base = rows.find(row => !row.redcap_repeat_instrument);
  const repeats = rows.filter(row => row.redcap_repeat_instrument === name).sort((a, b) => Number(a.redcap_repeat_instance) - Number(b.redcap_repeat_instance));
  return { repeating: repeats.length > 0, sources: repeats.length ? repeats : base ? [base] : [] };
}

function rowStatus(row, name) {
  const status = row[`${name}_complete`];
  return status === undefined || status === '' ? null : { code: String(status), label: statuses[status] ?? '' };
}

// An instrument's data fields in Metadata order, without those the person deselected. Descriptive fields hold no data and are left out.
function instrumentFields(metadata, name, deselected) {
  return metadata.filter(field => field.form_name === name && field.field_type !== 'descriptive' && !deselected.has(field.field_name));
}

function column(field) {
  return { name: field.field_name, label: field.field_label, type: field.field_type, identifier: field.identifier === 'y', validation: field.field_type === 'text' ? field.text_validation_type_or_show_slider_number || '' : '' };
}

// The record's values, one block per instrument in Instruments order and one per repeating instance, with fields in Metadata order.
// The record ID, the first Metadata field, is never hidden as empty.
export function recordBlocks({ instruments, metadata, fieldNames }, rows, { hideEmpty, deselected = new Set() }) {
  const recordId = metadata[0].field_name;
  return instruments.flatMap(({ instrument_name: name, instrument_label: label }) => {
    const { repeating, sources } = instrumentRows(name, rows);
    return sources.map(row => {
      const fields = instrumentFields(metadata, name, deselected).map(field => ({ ...column(field), ...fieldValue(row, field, fieldNames) })).filter(field => !hideEmpty || !field.empty || field.name === recordId);
      return { instrument: name, label, instance: repeating ? String(row.redcap_repeat_instance) : '', status: rowStatus(row, name), fields };
    });
  });
}

// The record's values as one table per instrument in Instruments order: a row per repeating instance, or one row, and a column per field
// in Metadata order. Cells have the same values as the record's blocks.
// A column is hidden as empty only when it is empty in every row, so the instances stay aligned.
export function recordTables({ instruments, metadata, fieldNames }, rows, { hideEmpty, deselected = new Set() }) {
  const recordId = metadata[0].field_name;
  return instruments.map(({ instrument_name: name, instrument_label: label }) => {
    const { repeating, sources } = instrumentRows(name, rows);
    const fields = instrumentFields(metadata, name, deselected).filter(field => !hideEmpty || field.field_name === recordId || sources.some(row => !fieldValue(row, field, fieldNames).empty));
    return {
      instrument: name, label, repeating, columns: fields.map(column),
      rows: sources.map(row => ({ instance: repeating ? String(row.redcap_repeat_instance) : '', status: rowStatus(row, name), cells: fields.map(field => fieldValue(row, field, fieldNames)) }))
    };
  });
}

// The record's values as REDCap import columns, one table per instrument: Upload template's columns, in its order, with each cell the exact
// exported string. The record ID and status columns are always kept, and fields REDCap cannot import are left out.
export function recordImportTables(snapshot, rows, { hideEmpty, deselected = new Set() }) {
  const { instruments, metadata, fieldNames } = snapshot;
  const fieldsByName = new Map(metadata.map(field => [field.field_name, field]));
  const owner = new Map(fieldNames.map(row => [row.export_field_name, row.original_field_name]));
  return instruments.map(({ instrument_name: name, instrument_label: label }) => {
    const { sources } = instrumentRows(name, rows);
    const selected = [...instrumentFields(metadata, name, deselected).map(field => field.field_name), `${name}_complete`];
    const columns = templateColumns(snapshot, name, selected).map(column => {
      const field = fieldsByName.get(owner.get(column) ?? column);
      return { name: column, field: field?.field_name ?? '', identifier: field?.identifier === 'y' };
    });
    const cell = (row, column) => Object.hasOwn(row, column.name) ? { absent: false, value: String(row[column.name] ?? '') } : { absent: true, value: '' };
    // A field is empty when none of its columns has a value in any row. An unticked checkbox choice exports '0', which is empty.
    // A column that was not exported is kept, as it is not known to be empty.
    const filled = column => sources.some(row => {
      const { absent, value } = cell(row, column);
      return absent || (value !== '' && !(fieldsByName.get(column.field).field_type === 'checkbox' && value === '0'));
    });
    const kept = new Set(columns.filter(column => !column.field || column.field === metadata[0].field_name || filled(column)).map(column => column.field));
    const shown = hideEmpty ? columns.filter(column => !column.field || kept.has(column.field)) : columns;
    return { instrument: name, label, columns: shown, rows: sources.map(row => ({ cells: shown.map(column => cell(row, column)) })) };
  });
}
