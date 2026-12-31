-- Sign-in for administrators of the platform (R-B): their passwords, setup links and sessions, apart from those of
-- business users. See docs/architecture/platform-super-admin-database-design.md.
--
-- Prisma runs this file in one transaction. It changes no existing table.

-- CreateEnum
CREATE TYPE "PlatformSetupPurpose" AS ENUM ('CREATE', 'RESET');

-- CreateTable
CREATE TABLE "platform_credentials" (
    "administrator_id" UUID NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_credentials_pkey" PRIMARY KEY ("administrator_id")
);

-- CreateTable
CREATE TABLE "platform_setup_tokens" (
    "administrator_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "purpose" "PlatformSetupPurpose" NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_setup_tokens_pkey" PRIMARY KEY ("administrator_id")
);

-- CreateTable
CREATE TABLE "platform_sessions" (
    "id" UUID NOT NULL,
    "administrator_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "idle_expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_refresh_tokens" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_setup_tokens_token_hash_key" ON "platform_setup_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "platform_sessions_administrator_id_expires_at_idx" ON "platform_sessions"("administrator_id", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "platform_refresh_tokens_token_hash_key" ON "platform_refresh_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "platform_refresh_tokens_session_id_idx" ON "platform_refresh_tokens"("session_id");

-- AddForeignKey
ALTER TABLE "platform_credentials" ADD CONSTRAINT "platform_credentials_administrator_id_fkey" FOREIGN KEY ("administrator_id") REFERENCES "platform_administrators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "platform_setup_tokens" ADD CONSTRAINT "platform_setup_tokens_administrator_id_fkey" FOREIGN KEY ("administrator_id") REFERENCES "platform_administrators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "platform_sessions" ADD CONSTRAINT "platform_sessions_administrator_id_fkey" FOREIGN KEY ("administrator_id") REFERENCES "platform_administrators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "platform_refresh_tokens" ADD CONSTRAINT "platform_refresh_tokens_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "platform_sessions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Rules Prisma cannot express.

-- Backstops against storing a password or a token instead of its hash.
ALTER TABLE "platform_credentials"
  ADD CONSTRAINT "platform_credentials_password_hash_check" CHECK ("password_hash" LIKE '$argon2id$%'),
  ADD CONSTRAINT "platform_credentials_failed_attempts_check" CHECK ("failed_attempts" >= 0);
ALTER TABLE "platform_refresh_tokens"
  ADD CONSTRAINT "platform_refresh_tokens_token_hash_check" CHECK ("token_hash" ~ '^[0-9a-f]{64}$');
ALTER TABLE "platform_setup_tokens"
  ADD CONSTRAINT "platform_setup_tokens_token_hash_check" CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "platform_setup_tokens_expiry_check" CHECK (
    "expires_at" > "created_at" AND "expires_at" - "created_at" <= interval '30 minutes');

-- So that the limit above cannot be moved by a creation time in the future. A link is replaced, never edited, because
-- the platform role has no UPDATE on the table.
CREATE TRIGGER "platform_setup_tokens_time" BEFORE INSERT ON "platform_setup_tokens"
  FOR EACH ROW EXECUTE FUNCTION public.set_database_time();

-- Only for the platform. The business connection gets nothing, so it can neither read a hash nor open a session.
-- Deletable: credentials and links at a reset, and expired sessions with their tokens.
GRANT SELECT, INSERT, DELETE, UPDATE ("password_hash", "failed_attempts", "locked_until", "updated_at")
  ON "platform_credentials" TO shop_erp_platform;
GRANT SELECT, INSERT, DELETE ON "platform_setup_tokens" TO shop_erp_platform;
GRANT SELECT, INSERT, DELETE, UPDATE ("idle_expires_at", "revoked_at") ON "platform_sessions" TO shop_erp_platform;
GRANT SELECT, INSERT, DELETE, UPDATE ("used_at") ON "platform_refresh_tokens" TO shop_erp_platform;
