import { recordBlocks, recordTables, recordImportTables } from './record.js';
import { fetchExport } from './api.js';
import { validateIdentity } from './identity.js';
import { demoSnapshots } from './demo.js';
import { element, option, projectOption, tokenHint } from './dom.js';

// The demo project is offered in the Project select only while it is loaded. It is never added to the project list.
const demoId = 'demo', demoLabel = 'Example project DEV (demo, synthetic)';
// There is no form element, so the record ID can never be submitted into a URL, even if this script fails.
const template = `<div class="page-header mt-0 mb-4"><div class="row g-3 align-items-center"><div class="col"><div class="page-pretitle">REDCap record</div><h1 class="page-title">Record viewer</h1><p class="text-secondary mb-0 mt-1">See how one existing record was entered, across all instruments, so new data can follow the same conventions. REDCap logs each lookup.</p></div><div class="col-auto"><button id="record-demo" class="btn" type="button">Explore demo</button></div></div></div>
<section class="card" aria-label="Project and record"><div class="card-body">
  <div class="row g-3"><div class="col-md-6"><label class="form-label" for="record-project">Project</label><select id="record-project" class="form-select"><option value="">Select a project</option></select></div></div>
  <div id="record-project-status" class="mt-3" role="status"></div>
  <div id="record-controls" class="mt-3" hidden>
    <div class="row g-3 align-items-end mb-3"><div class="col-md-6"><label class="form-label" for="record-id">Record ID</label><div class="input-group"><input id="record-id" class="form-control" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore><button id="record-view" class="btn btn-primary" type="button">View record</button></div></div>
      <div class="col-md-6"><label class="form-check mb-1"><input id="record-hide-empty" class="form-check-input" type="checkbox" checked><span class="form-check-label">Hide empty fields</span></label><label class="form-check mb-2"><input id="record-show-identifiers" class="form-check-input" type="checkbox"><span class="form-check-label">Show identifiers</span></label>
        <div class="btn-group" role="group" aria-label="Layout"><input id="record-layout-blocks" class="btn-check" type="radio" name="record-layout" checked><label class="btn btn-sm" for="record-layout-blocks">Blocks</label><input id="record-layout-table" class="btn-check" type="radio" name="record-layout"><label class="btn btn-sm" for="record-layout-table">Table</label></div>
        <div id="record-values" class="btn-group ms-2" role="group" aria-label="Values" hidden><input id="record-values-labels" class="btn-check" type="radio" name="record-values" checked><label class="btn btn-sm" for="record-values-labels">Raw and labels</label><input id="record-values-raw" class="btn-check" type="radio" name="record-values"><label class="btn btn-sm" for="record-values-raw">Raw only</label></div></div></div>
    <p class="text-secondary small mb-0">Values are shown as the API exports them: raw codes with their labels, and dates as YYYY-MM-DD whatever the field's display format. API imports use this date format by default.</p>
    <div id="record-status" class="mt-3" role="status"></div>
    <div id="record-blocks"></div>
  </div>
</div></section>`;

const statusColours = { 0: 'red', 1: 'yellow', 2: 'green' };

function mount(container, toolkit) {
  container.innerHTML = template;
  // Every visited Tool stays mounted in one document, so this Tool's element ids carry a prefix that keeps them, and label targets, unique.
  const $ = id => container.querySelector(`#record-${id}`);
  // Record data is held only here, while it is shown. It is never written to storage, the URL or a download.
  let snapshot = null, config = null, rows = null, demo = false, loads = 0, lookups = 0, loaded = '';
  // The fields unticked in Columns. They are field names, never record values, and are cleared with the project or on leaving the Tool.
  // Which Columns lists are open, so that rebuilding the record after a change does not close them.
  const deselected = new Set(), openColumns = new Set(), filters = new Map();

  const hint = tokenHint('record', () => toolkit.showProjects());
  $('project').parentNode.append(hint.node);
  function renderProjects() {
    const current = $('project').value;
    $('project').replaceChildren(option('Select a project', ''));
    if (demo) $('project').append(option(demoLabel, demoId));
    const projects = toolkit.projects(), options = projects.map(project => projectOption(project, toolkit.apiUrls));
    $('project').append(...options);
    // A removed project, or one that can no longer be chosen, leaves the select on "Select a project".
    $('project').value = current === demoId && demo || options.some(node => node.value === current && !node.disabled) ? current : '';
    hint.update(projects, toolkit.apiUrls);
  }
  function status(id, text, className = 'text-secondary small') {
    $(id).textContent = text;
    $(id).className = `mt-3 ${className}`;
  }
  // Forgets the shown record and drops any lookup still in flight. Identifiers are hidden again for the next record.
  function clearRecord() {
    lookups++; rows = null;
    $('show-identifiers').checked = false;
    $('blocks').replaceChildren(); status('status', '');
  }
  // A value's content, the same in a block and a table cell. A masked value is never put in the page, so it cannot be copied or read by assistive technology.
  function valueContent(cell, field, value) {
    if (value.absent) return cell.append(element('span', "Not exported with this token's rights", 'text-secondary'));
    if (value.empty) return cell.append(element('span', 'Empty', 'text-secondary'));
    if (field.identifier && !$('show-identifiers').checked) return cell.append(element('span', '•••', 'text-secondary'));
    for (const { value: code, label } of value.values) {
      const line = element('div');
      line.append(element('code', code));
      if (label) line.append(` ${label}`);
      cell.append(line);
    }
  }
  function valueCell(field) {
    const cell = element('td', undefined, 'text-pre-wrap text-break');
    if (field.identifier) cell.append(element('span', 'Identifier', 'badge bg-orange-lt me-2'));
    valueContent(cell, field, field);
    if (field.validation && !field.absent && !field.empty && !(field.identifier && !$('show-identifiers').checked)) cell.append(element('div', field.validation, 'text-secondary small'));
    return cell;
  }
  const inside = (node, ancestor) => { for (; node; node = node.parentNode) if (node === ancestor) return true; return false; };
  const statusBadge = status => element('span', `${status.label} (${status.code})`, `badge bg-${statusColours[status.code] ?? 'secondary'}-lt`);
  function tableOf(titles, rows) {
    const table = element('table', undefined, 'table table-sm table-vcenter mb-0'), head = element('tr'), thead = element('thead'), body = element('tbody');
    head.append(...titles);
    thead.append(head); body.append(...rows); table.append(thead, body);
    return table;
  }
  // An instrument's Columns menu lists every data field, including those hidden as empty, so a field can be chosen before its value is seen.
  // Filter matches any part of a field name or label, ignoring case. All and None act on the fields it lists.
  // It is a native details element shown as a drop-down, which closes on Escape, when focus moves to something outside it or on a press outside it.
  function columnsControl(instrument) {
    const details = element('details', undefined, 'record-columns mb-2'), summary = element('summary', 'Columns', 'btn btn-sm dropdown-toggle'), menu = element('div', undefined, 'dropdown-menu show record-columns-menu');
    const tools = element('div', undefined, 'record-columns-tools d-flex flex-wrap gap-2 align-items-center p-2'), list = element('div', undefined, 'px-3 pb-2');
    details.id = `record-columns-${instrument}`; details.open = openColumns.has(instrument);
    details.addEventListener('toggle', () => { if (details.isConnected !== false) { if (details.open) openColumns.add(instrument); else openColumns.delete(instrument); } });
    const close = () => { details.open = false; openColumns.delete(instrument); };
    details.addEventListener('keydown', event => { if (event.key === 'Escape' && details.open) { event.preventDefault(); close(); summary.focus(); } });
    // Safari does not focus a clicked checkbox, so focus going nowhere is left to the press handler. A rebuilt record replaces this menu,
    // which must not close its replacement.
    details.addEventListener('focusout', event => { if (details.isConnected !== false && event.relatedTarget && !inside(event.relatedTarget, details)) close(); });
    const filter = element('input', undefined, 'form-control form-control-sm w-auto');
    Object.assign(filter, { id: `record-columns-${instrument}-filter`, type: 'search', value: filters.get(instrument) ?? '', spellcheck: false, autocomplete: 'off' });
    filter.setAttribute('aria-label', 'Filter columns'); filter.setAttribute('placeholder', 'Filter');
    const entries = snapshot.metadata.filter(field => field.form_name === instrument && field.field_type !== 'descriptive').map(field => {
      const label = element('label', undefined, 'form-check mb-1'), input = element('input', undefined, 'form-check-input'), text = element('span', undefined, 'form-check-label');
      input.type = 'checkbox'; input.id = `record-column-${field.field_name}`; input.checked = !deselected.has(field.field_name);
      input.addEventListener('change', () => { if (input.checked) deselected.delete(field.field_name); else deselected.add(field.field_name); renderRecord(); });
      text.append(element('code', field.field_name), ` ${field.field_label}`);
      label.append(input, text);
      return { field, label };
    });
    const applyFilter = () => {
      const query = filter.value.trim().toLowerCase();
      for (const { field, label } of entries) label.hidden = Boolean(query) && !`${field.field_name}\n${field.field_label}`.toLowerCase().includes(query);
    };
    filter.addEventListener('input', () => { filters.set(instrument, filter.value); applyFilter(); });
    const choose = (id, text, keep) => {
      const button = element('button', text, 'btn btn-sm');
      Object.assign(button, { id: `record-columns-${instrument}-${id}`, type: 'button' });
      button.addEventListener('click', () => {
        for (const { field, label } of entries) if (!label.hidden) { if (keep) deselected.delete(field.field_name); else deselected.add(field.field_name); }
        renderRecord();
      });
      return button;
    };
    tools.append(filter, choose('all', 'All', true), choose('none', 'None', false));
    list.append(...entries.map(entry => entry.label));
    applyFilter();
    menu.append(tools, list);
    details.append(summary, menu);
    return details;
  }
  function renderBlocks() {
    const controlled = new Set();
    return recordBlocks(snapshot, rows, { hideEmpty: $('hide-empty').checked, deselected }).map(block => {
      const section = element('section', undefined, 'mt-4'), heading = element('h2', block.label, 'h3 mb-2');
      if (block.instance) heading.append(element('span', `Instance ${block.instance}`, 'badge bg-blue-lt ms-2'));
      if (block.status) { const badge = statusBadge(block.status); badge.className += ' ms-2'; heading.append(badge); }
      section.append(heading);
      // A repeating instrument has one Columns control, on its first instance.
      if (!controlled.has(block.instrument)) { controlled.add(block.instrument); section.append(columnsControl(block.instrument)); }
      if (!block.fields.length) { section.append(element('p', 'No values in this instrument.', 'text-secondary small mb-0')); return section; }
      const wrapper = element('div', undefined, 'table-responsive');
      wrapper.append(tableOf(['Variable', 'Field label', 'Value'].map(title => element('th', title)), block.fields.map(field => {
        const tr = element('tr'), name = element('td');
        name.append(element('code', field.name));
        tr.append(name, element('td', field.label, 'text-pre-wrap text-break'), valueCell(field));
        return tr;
      })));
      section.append(wrapper);
      return section;
    });
  }
  // One table per instrument. It scrolls inside its own container, so the page never widens, and its header row stays in view.
  function renderTables() {
    return recordTables(snapshot, rows, { hideEmpty: $('hide-empty').checked, deselected }).map(table => {
      const section = element('section', undefined, 'mt-4');
      section.append(element('h2', table.label, 'h3 mb-2'), columnsControl(table.instrument));
      if (!table.columns.length || !table.rows.length) { section.append(element('p', 'No values in this instrument.', 'text-secondary small mb-0')); return section; }
      const titles = table.columns.map(column => {
        const th = element('th', undefined, 'text-wrap');
        th.append(element('code', column.name), element('div', column.label, 'fw-normal text-pre-wrap'));
        if (column.validation) th.append(element('div', column.validation, 'fw-normal text-secondary'));
        if (column.identifier) th.append(element('span', 'Identifier', 'badge bg-orange-lt'));
        return th;
      });
      if (table.repeating) titles.unshift(element('th', 'Instance'));
      titles.push(element('th', 'Status'));
      const wrapper = element('div', undefined, 'record-table-scroll');
      wrapper.append(tableOf(titles, table.rows.map(row => {
        const tr = element('tr');
        if (table.repeating) tr.append(element('td', row.instance));
        tr.append(...row.cells.map((value, index) => { const cell = element('td', undefined, 'text-pre-wrap'); valueContent(cell, table.columns[index], value); return cell; }));
        const status = element('td');
        if (row.status) status.append(statusBadge(row.status));
        tr.append(status);
        return tr;
      })));
      section.append(wrapper);
      return section;
    });
  }
  // Raw only: REDCap import columns, as Upload template names them, with each cell the exact exported value and empty cells blank.
  function renderImportTables() {
    return recordImportTables(snapshot, rows, { hideEmpty: $('hide-empty').checked, deselected }).map(table => {
      const section = element('section', undefined, 'mt-4');
      section.append(element('h2', table.label, 'h3 mb-2'), columnsControl(table.instrument));
      if (!table.rows.length) { section.append(element('p', 'No values in this instrument.', 'text-secondary small mb-0')); return section; }
      const titles = table.columns.map(column => { const th = element('th'); th.append(element('code', column.name)); return th; });
      const wrapper = element('div', undefined, 'record-table-scroll');
      wrapper.append(tableOf(titles, table.rows.map(row => {
        const tr = element('tr');
        tr.append(...row.cells.map((cell, index) => {
          const td = element('td', undefined, 'text-pre-wrap');
          if (cell.absent) td.append(element('span', "Not exported with this token's rights", 'text-secondary'));
          else if (cell.value && table.columns[index].identifier && !$('show-identifiers').checked) td.append(element('span', '•••', 'text-secondary'));
          else td.textContent = cell.value;
          return td;
        }));
        return tr;
      })));
      section.append(wrapper);
      return section;
    });
  }
  function renderRecord() {
    $('values').hidden = !$('layout-table').checked;
    if (!rows) return;
    let sections;
    try { sections = !$('layout-table').checked ? renderBlocks() : $('values-raw').checked ? renderImportTables() : renderTables(); } catch (error) {
      rows = null; $('blocks').replaceChildren();
      return status('status', `${error.message} No record has been shown.`, 'alert alert-danger text-pre-wrap text-break mb-0');
    }
    // Rebuilding replaces the focused control, so focus returns to its replacement for keyboard users.
    const focused = document.activeElement?.id;
    $('blocks').replaceChildren(...sections);
    if (focused) container.querySelector(`#${focused}`)?.focus();
  }
  // Project Info must pass the identity check before the remaining exports are requested.
  async function chooseProject() {
    if ($('project').value === demoId) return;
    const chosen = toolkit.projects().find(project => project.id === $('project').value), load = ++loads;
    loaded = JSON.stringify(chosen ?? null);
    snapshot = null; config = null; demo = false; deselected.clear(); openColumns.clear(); filters.clear(); toolkit.notice('');
    renderProjects(); clearRecord(); $('id').value = '';
    $('controls').hidden = true; status('project-status', '');
    if (!chosen) return;
    if (!chosen.token) return status('project-status', 'Enter an API token for this project in Projects. Tokens are required again after a page reload.', 'alert alert-warning mb-0');
    status('project-status', 'Checking project identity, then reading metadata…');
    try {
      const request = section => fetchExport(chosen, section, { proxy: toolkit.proxy(), allowed: toolkit.apiUrls });
      const project = await request('project');
      const issues = validateIdentity(chosen, project);
      if (issues.length) throw new Error(issues.join(' '));
      const [instruments, repeating, metadata, fieldNames] = await Promise.all(['instruments', 'repeating', 'metadata', 'fieldNames'].map(request));
      // A later project choice wins over a slower earlier one.
      if (load !== loads) return;
      snapshot = { project, instruments, repeating, metadata, fieldNames }; config = chosen;
      $('controls').hidden = false;
      status('project-status', 'Project identity verified · metadata read. Enter a record ID.', 'text-success small');
    } catch (error) {
      if (load === loads) status('project-status', `${error.message} No record can be viewed.`, 'alert alert-danger text-pre-wrap text-break mb-0');
    }
  }
  // Only the typed record ID is requested. The demo looks it up in its one synthetic record instead.
  async function viewRecord() {
    const id = $('id').value.trim();
    clearRecord();
    if (!snapshot) return;
    if (!id) return status('status', 'Enter a record ID.', 'alert alert-warning mb-0');
    const lookup = lookups;
    status('status', 'Reading the record…');
    try {
      const found = demo ? snapshot.record.filter(row => row[snapshot.metadata[0].field_name] === id) : await fetchExport(config, 'record', { record: id, proxy: toolkit.proxy(), allowed: toolkit.apiUrls });
      // A new lookup, project or leaving the Tool wins over a slower earlier lookup.
      if (lookup !== lookups) return;
      // REDCap returns nothing both for a record that does not exist and for one outside the token's Data Access Group.
      if (!found.length) return status('status', 'No record with this ID is available to this token.', 'alert alert-info mb-0');
      rows = found;
      status('status', `Record ${id} · read ${new Date().toLocaleString('en-AU')}.`, 'text-success small');
      renderRecord();
    } catch (error) {
      if (lookup === lookups) status('status', `${error.message} No record has been shown.`, 'alert alert-danger text-pre-wrap text-break mb-0');
    }
  }
  // A press outside an open Columns menu closes it, as a drop-down menu does.
  document.addEventListener('pointerdown', event => {
    for (const instrument of [...openColumns]) {
      const details = container.querySelector(`#record-columns-${instrument}`);
      if (details && !inside(event.target, details)) { details.open = false; openColumns.delete(instrument); }
    }
  });
  $('project').addEventListener('change', chooseProject);
  // The demo skips the identity check and every export, and shows its synthetic record straight away.
  $('demo').addEventListener('click', () => {
    loads++; demo = true; snapshot = demoSnapshots().left; config = null; deselected.clear(); openColumns.clear(); filters.clear();
    renderProjects(); $('project').value = demoId;
    $('controls').hidden = false;
    status('project-status', `${demoLabel} · synthetic data, no identity check.`);
    toolkit.notice('Demo data only. No connection to REDCap has been made.');
    $('id').value = snapshot.record[0][snapshot.metadata[0].field_name];
    return viewRecord();
  });
  $('view').addEventListener('click', viewRecord);
  $('id').addEventListener('keydown', event => { if (event.key === 'Enter') return viewRecord(); });
  $('hide-empty').addEventListener('change', renderRecord);
  $('show-identifiers').addEventListener('change', renderRecord);
  for (const option of ['layout-blocks', 'layout-table', 'values-labels', 'values-raw']) $(option).addEventListener('change', renderRecord);
  // Reload when the chosen project's details or token change, for example once a missing token is entered. A removed project resets the Tool.
  toolkit.onProjectsChange(projects => {
    renderProjects();
    if (demo || !loaded || loaded === 'null') return;
    const chosen = projects.find(project => project.id === JSON.parse(loaded).id);
    if (JSON.stringify(chosen ?? null) !== loaded) return chooseProject();
  });
  renderProjects();
  // Leaving the Tool forgets the record and its ID and returns to Blocks. The project and its metadata stay loaded.
  return { leave() { clearRecord(); $('id').value = ''; $('layout-blocks').checked = true; $('layout-table').checked = false; $('values-labels').checked = true; $('values-raw').checked = false; $('values').hidden = true; deselected.clear(); openColumns.clear(); filters.clear(); } };
}

export default { id: 'record', title: 'Record viewer', mount };
