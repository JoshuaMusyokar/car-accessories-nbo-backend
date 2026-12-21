-- Trigram matching for the GIN search indexes declared in schema.prisma (fast ILIKE '%q%').
CREATE EXTENSION IF NOT EXISTS pg_trgm;
