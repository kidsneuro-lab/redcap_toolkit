import { validateApiUrl } from './api.js';
import { projectName } from './projects.js';

// Small DOM helpers. They use the document only when called, so importing this module touches no DOM.
export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
export function button(text, action, className = 'btn') {
  const node = element('button', text, className);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}
export function option(text, value) {
  const node = element('option', text);
  node.value = value;
  return node;
}
// The reason a saved project cannot be chosen in a Tool, or '' when it can.
export function projectBlock(project, apiUrls) {
  try { validateApiUrl(project.apiUrl, apiUrls); } catch { return 'API URL not permitted'; }
  return project.token ? '' : 'token needed';
}
// A Tool's project option. A project can be chosen only once its token has been entered this session, and only at a permitted API URL.
export function projectOption(project, apiUrls) {
  const reason = projectBlock(project, apiUrls), node = option(reason ? `${projectName(project)} (${reason})` : projectName(project), project.id);
  node.disabled = !!reason;
  return node;
}
// A hint under a Tool's project select while any permitted project still needs a session token, with a button that opens Projects.
export function tokenHint(prefix, openProjects) {
  const node = element('div', undefined, 'form-hint mt-2'), text = element('span'), action = button('Open Projects', () => openProjects(), 'btn btn-sm btn-outline-warning ms-2');
  node.id = `${prefix}-token-hint`; action.id = `${prefix}-open-projects`;
  node.append(text, action);
  function update(projects, apiUrls) {
    const missing = projects.filter(project => projectBlock(project, apiUrls) === 'token needed').length;
    text.textContent = `${missing} ${missing === 1 ? 'project needs' : 'projects need'} a token this session. Enter tokens in Projects.`;
    node.hidden = !missing;
  }
  return { node, button: action, update };
}
export function notice(target, message, error = false) {
  target.textContent = message;
  target.className = `alert ${error ? 'alert-danger' : 'alert-info'} text-pre-wrap text-break d-print-none`;
  target.hidden = !message;
}
export function download(blob, name) {
  const url = URL.createObjectURL(blob), link = element('a');
  link.href = url; link.download = name;
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
