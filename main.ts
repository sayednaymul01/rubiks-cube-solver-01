// Rubik's Cube solver: one program answers every instance of a set.
// Each instance is /input/<id>/cube.txt, a 54-letter facelet string; the
// answer is /output/<id>/solution.txt, moves separated by white space in
// the half-turn metric. The solver is a two-phase search (see src/): it
// budgets a fixed number of search nodes per cube, never the wall clock,
// so two runs of the same program write the same bytes. It never reads
// anything outside /input and its own files, and never deletes anything:
// it only creates the output directories and writes solution files.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fromFacelets } from './src/cubie.ts';
import { buildMoveTables, buildPruneTables } from './src/coord.ts';
import { Budget, solveCube, solutionText, type Tables } from './src/search.ts';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// One wall budget of 60 seconds covers the whole set of 10 cubes, so the
// search is capped in nodes, not seconds: the cap below is set so the
// run finishes well inside the wall on one CPU, with rollover from easy
// cubes to hard ones.
const TOTAL_NODES = 60000000;
const BASE_NODES_PER_CUBE = 5000000;
// Every cube still to come is guaranteed at least this many nodes, so
// an early cube can never starve the later ones by burning its whole
// allowance plus the rollover.
const MIN_NODES_PER_CUBE = 3000000;

const ids = readdirSync(I).sort();
const moveTables = buildMoveTables();
const tables: Tables = { mt: moveTables, pt: buildPruneTables(moveTables) };

let remaining = TOTAL_NODES;
let rollover = 0;
for (let i = 0; i < ids.length; i++) {
  const id = ids[i];
  // Nodes that must stay untouched for the cubes still to come, so an
  // early cube can never starve the later ones by burning its whole
  // allowance plus the rollover.
  const reserve = (ids.length - i - 1) * MIN_NODES_PER_CUBE;
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const state = fromFacelets(text);
  mkdirSync(join(O, id), { recursive: true });
  if (state === null) {
    // Not a cube: nothing valid to answer with; leave an empty solution.
    writeFileSync(join(O, id, 'solution.txt'), '\n');
    continue;
  }
  // Each cube gets its base share plus whatever earlier cubes did not
  // spend, capped so the reserve for later cubes stays untouched; a
  // cube that finds nothing on its share gets one retry from the same
  // unreserved remainder.
  const allowance = Math.max(0, Math.min(BASE_NODES_PER_CUBE + rollover, remaining - reserve));
  const budget = new Budget(allowance);
  let moves = solveCube(tables, state, budget);
  remaining -= budget.spent;
  rollover = allowance - budget.spent;
  if (moves === null && remaining - reserve > 0) {
    const retryAllowance = Math.min(remaining - reserve, 20000000);
    const retryBudget = new Budget(retryAllowance);
    moves = solveCube(tables, state, retryBudget);
    remaining -= retryBudget.spent;
    rollover = retryAllowance - retryBudget.spent;
  }
  if (moves === null) {
    // No solution inside the budget: an empty answer scores 0 on this
    // cube but keeps the other nine. (The two-phase search is complete,
    // so this only happens when the budget binds.)
    writeFileSync(join(O, id, 'solution.txt'), '\n');
    continue;
  }
  writeFileSync(join(O, id, 'solution.txt'), solutionText(moves) + '\n');
}

