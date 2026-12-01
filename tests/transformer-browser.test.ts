import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DouzeroNetwork } from '../src/game/douzero-network.ts';
import { newGame, applyAction, nextRound } from '../src/game/engine.ts';
import { dmcHistory, type DmcPublicMove } from '../src/game/dmc-history.ts';
import { dmcAction, dmcActions, dmcState } from '../src/game/dmc.ts';
import { observe } from '../src/game/ai.ts';
import type { Event } from '../src/game/types.ts';
import { chooseDouzeroActionFromModel, DEFAULT_DOUZERO_MODEL_URL } from '../src/game/douzero-browser.ts';
test('Top5 browser scores match PyTorch with empty, partial and full history', () => {
  const bytes = readFileSync(new URL('../src/game/models/history-transformer-hand-top5-average.bin', import.meta.url));
  const model = new DouzeroNetwork(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const cases = JSON.parse(readFileSync(new URL('./fixtures/tfhand-top5-parity.json', import.meta.url), 'utf8'));
  for (const c of cases) {
    const actual = model.score(c.history, c.state, c.actions);
    actual.forEach((score, i) => assert.ok(Math.abs(score-c.scores[i]) < 0.00003, `${score} vs ${c.scores[i]}`));
    assert.equal(actual.indexOf(Math.max(...actual)), c.scores.indexOf(Math.max(...c.scores)));
  }
});

test('released margin policy matches PyTorch scores and changes the move in a tournament position', () => {
  const bytes = readFileSync(DEFAULT_DOUZERO_MODEL_URL);
  const model = new DouzeroNetwork(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const inputs = JSON.parse(readFileSync(new URL('./fixtures/tfhand-top5-parity.json', import.meta.url), 'utf8'));
  const expected = JSON.parse(readFileSync(new URL('./fixtures/margin-top5-72h-scores.json', import.meta.url), 'utf8'));
  const root = expected.at(-1);
  let state = newGame(root.seed);
  const events: Event[] = [];
  let moves: DmcPublicMove[] = [];
  for (const index of root.indices) {
    if (state.phase === 'roundEnd') {
      state = nextRound(state);
      events.push({ type: 'next' });
      moves = [];
    }
    const obs = observe(state, events, 0.75);
    const move = dmcActions(obs)[index];
    moves.push({ actor: state.current, action: dmcAction(obs, move) });
    events.push(move);
    state = applyAction(state, move);
  }
  const obs = observe(state, events, 0.75);
  const history = dmcHistory(moves, state.current);
  const actions = dmcActions(obs);
  inputs.push({ history, state: dmcState(obs, { ownSeals: 0, opponentSeals: 0, round: 0 }),
    actions: actions.map(a => dmcAction(obs, a)) });
  assert.equal(inputs.length, expected.length);
  for (const [i, c] of inputs.entries()) {
    for (const margin of [false, true]) {
      const scores = model.score(c.history, c.state, c.actions, margin);
      const reference = margin ? expected[i].adjusted : expected[i].raw;
      scores.forEach((score, j) => assert.ok(Math.abs(score - reference[j]) < 0.00004));
      assert.equal(scores.indexOf(Math.max(...scores)), reference.indexOf(Math.max(...reference)));
    }
  }
  const pick = root.adjusted.indexOf(Math.max(...root.adjusted));
  assert.notEqual(pick, root.raw.indexOf(Math.max(...root.raw)));
  assert.deepEqual(chooseDouzeroActionFromModel(model, obs, history), actions[pick]);
});
