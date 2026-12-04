-- The imported workplan, replaced by the project's Plan tab (#36). Ollie agreed
-- the 23 tasks by name. Any that has been worked on by the time this runs is
-- kept: done, part ticked, studied, in a meeting's prep, or with notes, files
-- or issues. Children are deleted by hand in case foreign keys are off.
CREATE TEMP TABLE "_old_workplan" ("id" TEXT PRIMARY KEY);
INSERT INTO "_old_workplan" ("id") VALUES
  ('cmvml5d33003dkipceyfd8mx6'),
  ('cmvml5cw6002fkipcioe4xzay'),
  ('cmvml5d42003kkipcaejyy04v'),
  ('cmvml5cx5002kkipcm1xbpi38'),
  ('cmvml5d51003pkipcy4q0oufb'),
  ('cmvml5cy4002okipc7d61uh40'),
  ('cmvml5d60003ukipcpa1wd29i'),
  ('cmvml5cz3002tkipc7ayvrwwe'),
  ('cmvml5d6z003xkipcc9beu872'),
  ('cmvml5dg10051kipco939zrbu'),
  ('cmvml5d0x002zkipcxywt27ns'),
  ('cmvml5d840042kipcp2xandoj'),
  ('cmvml5dgy0053kipc3gn36kx1'),
  ('cmvml5dhw0055kipcjtkk4phe'),
  ('cmvml5d930046kipco5pn2k47'),
  ('cmvml5d250039kipcxm3fyt4w'),
  ('cmvml5da1004bkipcdxvj0tbw'),
  ('cmvml5diu0057kipcuw7t7mgg'),
  ('cmvml5db0004fkipc6ycivb53'),
  ('cmvml5dcv004kkipctz0k48r4'),
  ('cmvml5de0004qkipc5ncsvqv5'),
  ('cmvml5djv0059kipc7aen1v94'),
  ('cmvml5dez004ukipcuju8q1zz');

DELETE FROM "_old_workplan" WHERE "id" IN (SELECT "id" FROM "Task" WHERE "doneAt" IS NOT NULL OR "notesMd" IS NOT NULL)
  OR "id" IN (SELECT "taskId" FROM "TaskItem" WHERE "doneAt" IS NOT NULL)
  OR "id" IN (SELECT "taskId" FROM "SessionTask")
  OR "id" IN (SELECT "taskId" FROM "MeetingPrep")
  OR "id" IN (SELECT "taskId" FROM "Attachment" WHERE "taskId" IS NOT NULL)
  OR "id" IN (SELECT "taskId" FROM "TaskIssue")
  OR "id" IN (SELECT "taskId" FROM "Note" WHERE "taskId" IS NOT NULL);

DELETE FROM "TaskItem" WHERE "taskId" IN (SELECT "id" FROM "_old_workplan");
DELETE FROM "TaskDependency" WHERE "dependentId" IN (SELECT "id" FROM "_old_workplan")
  OR "prerequisiteId" IN (SELECT "id" FROM "_old_workplan");
DELETE FROM "Task" WHERE "id" IN (SELECT "id" FROM "_old_workplan");

DROP TABLE "_old_workplan";
