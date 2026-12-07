-- CreateTable
CREATE TABLE "FplEntry" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'singleton',
    "entryId" INTEGER NOT NULL
);

-- CreateTable
CREATE TABLE "FplCache" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "body" TEXT NOT NULL,
    "fetchedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "FplPlanMove" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "gw" INTEGER NOT NULL,
    "outId" INTEGER NOT NULL,
    "inId" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "FplPlanMove_gw_idx" ON "FplPlanMove"("gw");
