-- Custom SQL migration file, put your code below! --
-- pgvector must exist before the chunk table's vector(384) column is created.
CREATE EXTENSION IF NOT EXISTS vector;
