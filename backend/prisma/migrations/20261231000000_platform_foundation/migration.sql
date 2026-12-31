-- Foundation of Platform Super Admin (R-A): the registry of platform administrators, the platform audit log, owner
-- invitations, the lifecycle of a business, and the database role of the platform with its grants and guards.
-- See docs/architecture/platform-super-admin-database-design.md.
--
-- Nothing signs in as the platform yet, and nothing issues or redeems an invitation.
--
-- Prisma runs this file in one transaction, so a failure changes no table. Without BEGIN and COMMIT here, because these
-- would replace the message of a failure by "current transaction is aborted".
--
-- 1. The platform role      4. New tables                 7. Guards on the platform role
-- 2. Businesses             5. CHECK constraints          8. Grants
-- 3. Users and memberships  6. Rules for every role       9. Row-Level Security for the platform role

-- ============================================================================
-- 1. The platform role
-- ============================================================================

-- Group role without login or password, like shop_erp_app. On a server whose schema owner may not create roles, an
-- operator has created it before (docs/deployment/staging-runbook.md).
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'shop_erp_platform') THEN
    IF NOT (SELECT rolsuper OR rolcreaterole FROM pg_roles WHERE rolname = current_user) THEN
      RAISE EXCEPTION 'The database role shop_erp_platform is missing. Nothing was changed'
        USING HINT = 'See "Add the platform roles" in docs/deployment/staging-runbook.md';
    END IF;
    CREATE ROLE shop_erp_platform NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
EXCEPTION WHEN duplicate_object OR unique_violation THEN
  NULL; -- Created meanwhile by a migration of another database on this server.
END
$$;

-- ============================================================================
-- 2. Businesses
-- ============================================================================

-- CreateEnum
CREATE TYPE "BusinessStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'SUSPENDED');

-- The existing values are kept.
ALTER TABLE "businesses" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "businesses" ALTER COLUMN "status" TYPE "BusinessStatus" USING ("status"::text::"BusinessStatus");
ALTER TABLE "businesses" ALTER COLUMN "status" SET DEFAULT 'ACTIVE';
ALTER TABLE "businesses" ADD COLUMN "status_before_suspension" "BusinessStatus";

-- Every existing business is in use, so it counts as activated. Filled here, before the triggers below exist.
ALTER TABLE "businesses" ADD COLUMN "first_activated_at" TIMESTAMPTZ(3);
UPDATE "businesses" SET "first_activated_at" = "created_at";
ALTER TABLE "businesses" ALTER COLUMN "first_activated_at" SET DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "businesses_status_created_at_idx" ON "businesses"("status", "created_at");

-- ============================================================================
-- 3. Users and memberships
-- ============================================================================

-- AlterTable
ALTER TABLE "users" ADD COLUMN "email_verified_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "business_memberships" ADD COLUMN "disabled_by_platform_at" TIMESTAMPTZ(3);

-- ============================================================================
-- 4. New tables
-- ============================================================================

-- CreateEnum
CREATE TYPE "PlatformRole" AS ENUM ('PLATFORM_SUPER_ADMIN');

-- CreateEnum
CREATE TYPE "PlatformAdministratorStatus" AS ENUM ('PENDING', 'ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "PlatformAuditActorType" AS ENUM ('ADMINISTRATOR', 'OPERATOR', 'ANONYMOUS');

-- CreateEnum
CREATE TYPE "PlatformAuditOutcome" AS ENUM ('SUCCESS', 'FAILURE', 'DENIED');

-- CreateEnum
CREATE TYPE "InvitationDelivery" AS ENUM ('EMAIL', 'MANUAL');

-- CreateTable
CREATE TABLE "platform_administrators" (
    "id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "role" "PlatformRole" NOT NULL DEFAULT 'PLATFORM_SUPER_ADMIN',
    "status" "PlatformAdministratorStatus" NOT NULL DEFAULT 'PENDING',
    "setup_completed_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_administrators_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_audit_logs" (
    "id" UUID NOT NULL,
    "actor_type" "PlatformAuditActorType" NOT NULL,
    "administrator_id" UUID,
    "operator_name" VARCHAR(200),
    "action" VARCHAR(100) NOT NULL,
    "entity_type" VARCHAR(100) NOT NULL,
    "entity_id" UUID,
    "business_id" UUID,
    "outcome" "PlatformAuditOutcome" NOT NULL,
    "reason" TEXT,
    "before" JSONB,
    "after" JSONB,
    "request_id" VARCHAR(100),
    "ip_address" INET,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "owner_invitations" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "delivery" "InvitationDelivery" NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "owner_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_administrators_email_key" ON "platform_administrators"("email");

-- CreateIndex
CREATE INDEX "platform_administrators_status_idx" ON "platform_administrators"("status");

-- CreateIndex
CREATE INDEX "platform_audit_logs_created_at_idx" ON "platform_audit_logs"("created_at");

-- CreateIndex
CREATE INDEX "platform_audit_logs_business_id_created_at_idx" ON "platform_audit_logs"("business_id", "created_at");

-- CreateIndex
CREATE INDEX "platform_audit_logs_administrator_id_created_at_idx" ON "platform_audit_logs"("administrator_id", "created_at");

-- CreateIndex
CREATE INDEX "platform_audit_logs_action_created_at_idx" ON "platform_audit_logs"("action", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "owner_invitations_token_hash_key" ON "owner_invitations"("token_hash");

-- CreateIndex
CREATE INDEX "owner_invitations_business_id_user_id_idx" ON "owner_invitations"("business_id", "user_id");

-- One live invitation per business. An expired one still counts, until it is revoked.
CREATE UNIQUE INDEX "owner_invitations_live_key" ON "owner_invitations" ("business_id")
  WHERE "consumed_at" IS NULL AND "revoked_at" IS NULL;

-- AddForeignKey
ALTER TABLE "platform_administrators" ADD CONSTRAINT "platform_administrators_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "platform_administrators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "platform_audit_logs" ADD CONSTRAINT "platform_audit_logs_administrator_id_fkey" FOREIGN KEY ("administrator_id") REFERENCES "platform_administrators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "platform_audit_logs" ADD CONSTRAINT "platform_audit_logs_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "owner_invitations" ADD CONSTRAINT "owner_invitations_business_id_user_id_fkey" FOREIGN KEY ("business_id", "user_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "owner_invitations" ADD CONSTRAINT "owner_invitations_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "platform_administrators"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ============================================================================
-- 5. CHECK constraints
-- ============================================================================

ALTER TABLE "businesses" ADD CONSTRAINT "businesses_status_before_suspension_check" CHECK (
  ("status" = 'SUSPENDED') = ("status_before_suspension" IS NOT NULL)
  AND "status_before_suspension" IS DISTINCT FROM 'SUSPENDED');

ALTER TABLE "business_memberships" ADD CONSTRAINT "business_memberships_disabled_by_platform_check"
  CHECK ("disabled_by_platform_at" IS NULL OR "status" = 'INACTIVE');

ALTER TABLE "platform_administrators"
  ADD CONSTRAINT "platform_administrators_email_lower_check" CHECK ("email" = lower("email"));

ALTER TABLE "platform_audit_logs"
  ADD CONSTRAINT "platform_audit_logs_administrator_check"
    CHECK (("actor_type" = 'ADMINISTRATOR') = ("administrator_id" IS NOT NULL)),
  ADD CONSTRAINT "platform_audit_logs_operator_check"
    CHECK (("actor_type" = 'OPERATOR') = ("operator_name" IS NOT NULL)),
  ADD CONSTRAINT "platform_audit_logs_action_check" CHECK ("action" LIKE 'platform.%');

ALTER TABLE "owner_invitations"
  -- A backstop against storing the token instead of its hash.
  ADD CONSTRAINT "owner_invitations_token_hash_check" CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "owner_invitations_expiry_check" CHECK (
    "expires_at" > "created_at" AND "expires_at" - "created_at"
      <= CASE "delivery" WHEN 'MANUAL' THEN interval '1 hour' ELSE interval '24 hours' END),
  ADD CONSTRAINT "owner_invitations_one_mark_check" CHECK (num_nonnulls("consumed_at", "revoked_at") <= 1);

-- ============================================================================
-- 6. Rules for every role
-- ============================================================================

-- The functions below run with the rights of the caller. Their names are qualified and their search path is fixed, so
-- that no temporary table or other schema of the caller can stand in for a table that they check.

-- Whether the current role has the rights of a group role. Not for a superuser, who would count as a member of all.
CREATE FUNCTION public.acts_as(group_role name) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NOT rolsuper AND pg_has_role(oid, group_role, 'USAGE') FROM pg_catalog.pg_roles WHERE rolname = current_user
$$;

-- Locks a business, and refuses if an owner has activated it. FOR NO KEY UPDATE conflicts with itself, unlike the lock
-- that a foreign key takes. The second statement sees what was committed while the first one waited, for which the
-- function must be VOLATILE. Other isolation levels are refused: they would show the callers an old state of other
-- tables, such as that an account has no password.
CREATE FUNCTION public.lock_unactivated_business(business uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'a business is prepared and activated in a READ COMMITTED transaction' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM public.businesses WHERE id = business FOR NO KEY UPDATE;
  IF NOT EXISTS (SELECT FROM public.businesses WHERE id = business AND first_activated_at IS NULL) THEN
    RAISE EXCEPTION 'business % does not exist or was activated by its owner', business USING ERRCODE = 'check_violation';
  END IF;
END
$$;

CREATE FUNCTION public.guard_business() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'SUSPENDED' THEN
      RAISE EXCEPTION 'a new business cannot be suspended' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.first_activated_at IS DISTINCT FROM OLD.first_activated_at THEN
    IF OLD.first_activated_at IS NOT NULL THEN
      RAISE EXCEPTION 'the first activation of business % is permanent', OLD.id USING ERRCODE = 'check_violation';
    END IF;
    -- Otherwise activate_business could miss an invitation or membership that was committed during the wait for the lock.
    IF current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION 'a business is activated in a READ COMMITTED transaction' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'a % business cannot be activated by its owner', NEW.status USING ERRCODE = 'check_violation';
    END IF;
    NEW.first_activated_at := clock_timestamp();
  END IF;

  IF NEW.status = 'SUSPENDED' AND OLD.status <> 'SUSPENDED' THEN
    IF NEW.status_before_suspension IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'a suspension must record the status before it (%)', OLD.status USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.status <> 'SUSPENDED' AND OLD.status = 'SUSPENDED' THEN
    IF NEW.status <> OLD.status_before_suspension THEN
      RAISE EXCEPTION 'lifting a suspension returns to the status before it (%)', OLD.status_before_suspension
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.status_before_suspension IS DISTINCT FROM OLD.status_before_suspension THEN
    RAISE EXCEPTION 'the status before a suspension cannot be changed' USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.status <> OLD.status AND 'SUSPENDED' IN (NEW.status, OLD.status) AND public.acts_as('shop_erp_app') THEN
    RAISE EXCEPTION 'only the platform suspends a business or lifts a suspension' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "businesses_guard" BEFORE INSERT OR UPDATE ON "businesses"
  FOR EACH ROW EXECUTE FUNCTION public.guard_business();

-- The first activation. Whoever redeemed the invitation is the only member left, and nothing that the platform prepared
-- can be used after it. The statement holds the lock on the business that every insert of the platform waits for.
CREATE FUNCTION public.activate_business() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  redeemers uuid[] := ARRAY(
    SELECT user_id FROM public.owner_invitations WHERE business_id = NEW.id AND consumed_at IS NOT NULL);
BEGIN
  IF cardinality(redeemers) <> 1 THEN
    RAISE EXCEPTION 'business % needs exactly one redeemed invitation, and has %', NEW.id, cardinality(redeemers)
      USING ERRCODE = 'check_violation';
  END IF;
  -- Row-Level Security applies to roles. Without the tenant it hides them, and the activation is refused.
  IF NOT EXISTS (
    SELECT FROM public.business_memberships m JOIN public.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE m.tenant_id = NEW.id AND m.user_id = redeemers[1] AND m.status = 'ACTIVE'
      AND r.code = 'BUSINESS_OWNER' AND r.status = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'business % is activated only by an active owner, with its tenant set', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE public.owner_invitations SET revoked_at = clock_timestamp()
    WHERE business_id = NEW.id AND consumed_at IS NULL AND revoked_at IS NULL;
  UPDATE public.business_memberships
    SET status = 'INACTIVE', disabled_by_platform_at = NULL, updated_at = clock_timestamp()
    WHERE tenant_id = NEW.id AND user_id <> redeemers[1]
      AND (status <> 'INACTIVE' OR disabled_by_platform_at IS NOT NULL);
  RETURN NULL;
END
$$;
CREATE TRIGGER "businesses_first_activation" AFTER UPDATE ON "businesses"
  FOR EACH ROW WHEN (OLD."first_activated_at" IS NULL AND NEW."first_activated_at" IS NOT NULL)
  EXECUTE FUNCTION public.activate_business();

CREATE FUNCTION public.guard_owner_invitation() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  marks constant text[] := '{consumed_at,revoked_at}';
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF num_nonnulls(NEW.consumed_at, NEW.revoked_at) > 0 THEN
      RAISE EXCEPTION 'a new invitation is neither used nor revoked' USING ERRCODE = 'check_violation';
    END IF;
    IF public.acts_as('shop_erp_platform') THEN
      PERFORM public.lock_unactivated_business(NEW.business_id);
      IF EXISTS (SELECT FROM public.user_credentials WHERE user_id = NEW.user_id) THEN
        RAISE EXCEPTION 'an account that has a password cannot be invited' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- After the wait for the lock. The expiry is measured from here.
    NEW.created_at := clock_timestamp();
    RETURN NEW;
  END IF;

  IF to_jsonb(NEW) - marks IS DISTINCT FROM to_jsonb(OLD) - marks THEN
    RAISE EXCEPTION 'an invitation cannot be edited' USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD.consumed_at IS NOT NULL AND NEW.consumed_at IS DISTINCT FROM OLD.consumed_at)
     OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) THEN
    RAISE EXCEPTION 'a used or revoked invitation stays so' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.consumed_at IS NULL AND NEW.consumed_at IS NOT NULL THEN
    PERFORM public.lock_unactivated_business(NEW.business_id);
    IF OLD.revoked_at IS NOT NULL OR OLD.expires_at <= clock_timestamp() THEN
      RAISE EXCEPTION 'the invitation was revoked or has expired' USING ERRCODE = 'check_violation';
    END IF;
    NEW.consumed_at := clock_timestamp();
  END IF;
  IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
    NEW.revoked_at := clock_timestamp();
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "owner_invitations_guard" BEFORE INSERT OR UPDATE ON "owner_invitations"
  FOR EACH ROW EXECUTE FUNCTION public.guard_owner_invitation();

CREATE FUNCTION public.guard_setup_completed() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.setup_completed_at IS NOT DISTINCT FROM OLD.setup_completed_at THEN
      RETURN NEW;
    ELSIF NEW.setup_completed_at IS NULL THEN
      RAISE EXCEPTION 'the completed setup of an administrator is never cleared' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.setup_completed_at IS NOT NULL THEN
    NEW.setup_completed_at := clock_timestamp();
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "platform_administrators_setup" BEFORE INSERT OR UPDATE ON "platform_administrators"
  FOR EACH ROW EXECUTE FUNCTION public.guard_setup_completed();

CREATE FUNCTION public.set_database_time() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  NEW.created_at := clock_timestamp();
  RETURN NEW;
END
$$;
CREATE TRIGGER "platform_audit_logs_time" BEFORE INSERT ON "platform_audit_logs"
  FOR EACH ROW EXECUTE FUNCTION public.set_database_time();

CREATE FUNCTION public.refuse_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END
$$;
CREATE TRIGGER "platform_audit_logs_append_only" BEFORE UPDATE OR DELETE OR TRUNCATE ON "platform_audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_change();

-- ============================================================================
-- 7. Guards on the platform role
-- ============================================================================

-- They hold with any tenant setting, and without one.

CREATE FUNCTION public.guard_platform_membership() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.lock_unactivated_business(NEW.tenant_id);
    IF NEW.status <> 'ACTIVE' OR NEW.disabled_by_platform_at IS NOT NULL
       OR EXISTS (SELECT FROM public.user_credentials WHERE user_id = NEW.user_id) THEN
      RAISE EXCEPTION 'the platform adds only active members whose account has no password' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  PERFORM 1 FROM public.businesses WHERE id = NEW.tenant_id FOR NO KEY UPDATE;
  IF (OLD.status = 'ACTIVE' AND NEW.status = 'INACTIVE' AND NEW.disabled_by_platform_at IS NOT NULL)
     OR (OLD.status = 'INACTIVE' AND OLD.disabled_by_platform_at IS NOT NULL
         AND NEW.status = 'ACTIVE' AND NEW.disabled_by_platform_at IS NULL) THEN
    IF NEW.disabled_by_platform_at IS NOT NULL THEN
      NEW.disabled_by_platform_at := clock_timestamp();
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'the platform only disables a member, or enables one that it disabled' USING ERRCODE = 'check_violation';
END
$$;
CREATE TRIGGER "business_memberships_platform_guard" BEFORE INSERT OR UPDATE ON "business_memberships"
  FOR EACH ROW WHEN (public.acts_as('shop_erp_platform')) EXECUTE FUNCTION public.guard_platform_membership();

-- Only the platform sets the mark. Whatever status the business gives a member, also the same one again, clears it.
CREATE FUNCTION public.clear_platform_mark() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  NEW.disabled_by_platform_at := NULL;
  RETURN NEW;
END
$$;
CREATE TRIGGER "business_memberships_platform_mark"
  BEFORE INSERT OR UPDATE OF "status", "disabled_by_platform_at" ON "business_memberships"
  FOR EACH ROW WHEN (NOT public.acts_as('shop_erp_platform')) EXECUTE FUNCTION public.clear_platform_mark();

-- Row-Level Security already refuses these inserts for an activated business. This also covers one that is being
-- activated at the same moment.
CREATE FUNCTION public.guard_platform_configuration() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.lock_unactivated_business(NEW.tenant_id);
  RETURN NEW;
END
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['roles', 'role_permissions', 'payment_methods', 'payment_method_accounts',
    'expense_categories', 'financial_accounts']
  LOOP
    EXECUTE format($sql$
      CREATE TRIGGER %I BEFORE INSERT ON %I FOR EACH ROW WHEN (public.acts_as('shop_erp_platform'))
        EXECUTE FUNCTION public.guard_platform_configuration()
      $sql$, t || '_platform_guard', t);
  END LOOP;
END
$$;

CREATE TRIGGER "audit_logs_platform_time" BEFORE INSERT ON "audit_logs"
  FOR EACH ROW WHEN (public.acts_as('shop_erp_platform')) EXECUTE FUNCTION public.set_database_time();

-- ============================================================================
-- 8. Grants
-- ============================================================================

-- What is not listed here is refused. The test "platform role" compares all of it with an exact list.
GRANT USAGE ON SCHEMA public TO shop_erp_platform;

GRANT SELECT, INSERT, UPDATE ("name", "status", "setup_completed_at", "updated_at")
  ON "platform_administrators" TO shop_erp_platform;
GRANT SELECT, INSERT ON "platform_audit_logs" TO shop_erp_platform;
-- Not token_hash.
GRANT
  SELECT ("id", "business_id", "user_id", "delivery", "expires_at", "created_at", "created_by_id", "consumed_at", "revoked_at"),
  INSERT, UPDATE ("revoked_at")
  ON "owner_invitations" TO shop_erp_platform;

GRANT SELECT, INSERT, UPDATE ("status", "status_before_suspension", "updated_at") ON "businesses" TO shop_erp_platform;
GRANT SELECT, INSERT ON "users" TO shop_erp_platform;
GRANT SELECT, INSERT, UPDATE ("status", "disabled_by_platform_at", "updated_at")
  ON "business_memberships" TO shop_erp_platform;
-- Whether an account has a password, never the hash.
GRANT SELECT ("user_id") ON "user_credentials" TO shop_erp_platform;

-- The configuration of a new business.
GRANT SELECT ON "permissions" TO shop_erp_platform;
GRANT SELECT, INSERT ON "roles", "role_permissions", "payment_methods", "payment_method_accounts", "expense_categories"
  TO shop_erp_platform;
-- Not the details of a bank account.
GRANT INSERT, SELECT ("id", "tenant_id", "kind") ON "financial_accounts" TO shop_erp_platform;
GRANT INSERT ON "audit_logs" TO shop_erp_platform;

-- For redeeming an invitation. The application gets nothing on the other platform tables.
GRANT SELECT, UPDATE ("consumed_at", "revoked_at") ON "owner_invitations" TO shop_erp_app;

-- Only the platform and the schema owner create businesses and accounts (NF-04). The application never did, and none of
-- the guards on the platform role would apply to it. It still reads and updates both.
REVOKE INSERT ON "businesses", "users" FROM shop_erp_app;

-- ============================================================================
-- 9. Row-Level Security for the platform role
-- ============================================================================

-- Restrictive, so they apply in addition to "tenant_isolation".
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['role_permissions', 'payment_methods', 'payment_method_accounts', 'expense_categories',
    'financial_accounts']
  LOOP
    EXECUTE format($sql$
      CREATE POLICY "platform_unactivated_only" ON %1$I AS RESTRICTIVE FOR ALL TO shop_erp_platform
        USING (EXISTS (SELECT FROM public.businesses b WHERE b.id = %1$I.tenant_id AND b.first_activated_at IS NULL))
        WITH CHECK (EXISTS (SELECT FROM public.businesses b WHERE b.id = %1$I.tenant_id AND b.first_activated_at IS NULL))
      $sql$, t);
  END LOOP;
END
$$;

CREATE POLICY "platform_unactivated_only" ON "roles" AS RESTRICTIVE FOR INSERT TO shop_erp_platform
  WITH CHECK (EXISTS (SELECT FROM public.businesses b WHERE b.id = "roles".tenant_id AND b.first_activated_at IS NULL));

-- Never under the name of a member.
CREATE POLICY "platform_actions_only" ON "audit_logs" AS RESTRICTIVE FOR INSERT TO shop_erp_platform
  WITH CHECK ("user_id" IS NULL AND "action" LIKE 'platform.%');

-- And only the platform writes such an entry: it says that the platform acted (D-4).
CREATE POLICY "no_platform_actions" ON "audit_logs" AS RESTRICTIVE FOR INSERT TO shop_erp_app
  WITH CHECK ("action" NOT LIKE 'platform.%');
