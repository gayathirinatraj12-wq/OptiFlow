/**
 * CPU-only entry points with no database or network imports, safe to load in worker threads.
 */
export { solvePlan, type PlanSolverInput, type PlanSolverOutput } from './services/solver.js';
export { executeBenchmark, type BenchmarkJobInput } from './services/benchmark-exec.js';
