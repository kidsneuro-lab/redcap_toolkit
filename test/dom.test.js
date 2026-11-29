import test from 'node:test';
import assert from 'node:assert/strict';
import { installDocument } from './dom.js';
import { projectOption, tokenHint } from '../src/dom.js';

const project = (extras = {}) => ({ id: 'one', projectId: '12', title: 'First', tags: ['DEV'], apiUrl: 'https://demo.invalid/api/', token: '', ...extras });

test('a project without a session token is a disabled option marked token needed', () => {
  installDocument();
  const node = projectOption(project(), null);
  assert.equal(node.value, 'one');
  assert.equal(node.textContent, 'First (PID 12) · DEV (token needed)');
  assert.equal(node.disabled, true);
});

test('a project whose API URL is not permitted is disabled with that reason, even with a token', () => {
  installDocument();
  const node = projectOption(project({ apiUrl: 'https://evil.example.net/api/', token: 'secret' }), ['https://demo.invalid/api/']);
  assert.equal(node.textContent, 'First (PID 12) · DEV (API URL not permitted)');
  assert.equal(node.disabled, true);
});

test('a permitted project with a session token is an enabled option with its plain name', () => {
  installDocument();
  const node = projectOption(project({ token: 'secret' }), ['https://demo.invalid/api/']);
  assert.equal(node.textContent, 'First (PID 12) · DEV');
  assert.equal(node.disabled, false);
});

test('the token hint counts permitted projects without a token and its button opens Projects', async () => {
  installDocument();
  const opened = [], hint = tokenHint('tool', () => opened.push(true));
  const projects = [project({ id: 'a' }), project({ id: 'b' }), project({ id: 'c', token: 'secret' }), project({ id: 'd', apiUrl: 'https://evil.example.net/api/' })];
  hint.update(projects, ['https://demo.invalid/api/']);
  assert.equal(hint.node.hidden, false);
  assert.equal(hint.node.id, 'tool-token-hint');
  assert.equal(hint.node.children[0].textContent, '2 projects need a token this session. Enter tokens in Projects.');
  await hint.button.click();
  assert.equal(opened.length, 1);
});

test('the token hint uses the singular for one project and hides once every permitted project has a token', () => {
  installDocument();
  const hint = tokenHint('tool', () => {}), waiting = project({ id: 'a' });
  hint.update([waiting, project({ id: 'b', token: 'secret' })], null);
  assert.equal(hint.node.children[0].textContent, '1 project needs a token this session. Enter tokens in Projects.');
  waiting.token = 'secret';
  hint.update([waiting, project({ id: 'd', apiUrl: 'https://evil.example.net/api/' })], ['https://demo.invalid/api/']);
  assert.equal(hint.node.hidden, true);
});
