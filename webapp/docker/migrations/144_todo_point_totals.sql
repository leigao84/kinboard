-- migrations/144_todo_point_totals.sql — each child's points, added up by the
-- database (#908).
--
-- The task list, the family members and the creatures show a child's total.
-- Every screen used to read every award the family ever earned to add them up
-- itself, again after each task: a few thousand rows a year, for a handful of
-- numbers.
--
-- A view that runs with the reader's rights (security_invoker), so the row
-- policies of todo_point_awards decide what it adds up, exactly as before.
-- Read-only: the awards stay where they are written.
--
-- Additive and idempotent: replacing the view with itself changes nothing.

CREATE OR REPLACE VIEW public.todo_point_totals
WITH (security_invoker = true) AS
  SELECT family_id, person_id, sum(points)::BIGINT AS points
    FROM public.todo_point_awards
   GROUP BY family_id, person_id;

REVOKE ALL ON public.todo_point_totals FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.todo_point_totals FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.todo_point_totals FROM authenticated;
    GRANT SELECT ON public.todo_point_totals TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON public.todo_point_totals FROM service_role;
    GRANT SELECT ON public.todo_point_totals TO service_role;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
