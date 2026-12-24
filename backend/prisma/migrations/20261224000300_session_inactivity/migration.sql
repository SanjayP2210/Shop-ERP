-- A session now also ends when it is not used. Sessions that are already open keep the end they
-- were given at sign-in.
ALTER TABLE "sessions" ADD COLUMN "idle_expires_at" TIMESTAMPTZ(3);
UPDATE "sessions" SET "idle_expires_at" = "expires_at";
ALTER TABLE "sessions" ALTER COLUMN "idle_expires_at" SET NOT NULL;
