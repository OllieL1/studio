-- CreateTable
CREATE TABLE "ProjectEpic" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "startsOn" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ProjectPlanEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "startsOn" TEXT NOT NULL,
    "endsOn" TEXT NOT NULL,
    "epicId" TEXT,
    "taskId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProjectPlanEntry_epicId_fkey" FOREIGN KEY ("epicId") REFERENCES "ProjectEpic" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ProjectPlanEntry_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "ProjectEpic_number_key" ON "ProjectEpic"("number");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectPlanEntry_taskId_key" ON "ProjectPlanEntry"("taskId");

-- CreateIndex
CREATE INDEX "ProjectPlanEntry_epicId_idx" ON "ProjectPlanEntry"("epicId");

