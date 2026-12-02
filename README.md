# Rubik's Cube Solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/nunfixx/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/nunfixx/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

A two-phase (Kociemba) Rubik's Cube solver written from scratch in `main.ts`
(Node 22, built-ins only). It builds its move tables and pruning tables at
startup, then solves each cube with the best of six node-budgeted searches
(three whole-cube orientations × the cube and its inverse), verifying every
solution by replay before writing it out.
