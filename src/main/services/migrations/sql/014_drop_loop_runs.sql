-- Ouro loop builder removed. Drop the run + iteration tables left behind on
-- installs that previously ran migration 007; their indexes go with them.
-- Iterations first (FK to loop_runs). IF EXISTS keeps this a no-op on fresh DBs.

DROP TABLE IF EXISTS loop_iterations;
DROP TABLE IF EXISTS loop_runs;
