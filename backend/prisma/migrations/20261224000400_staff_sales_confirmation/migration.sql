-- Staff may edit draft sales and confirm sales (OQ-03, decided on 2026-12-24). The seed does not touch
-- the permissions a role already has, so existing staff roles get these two here, once. A business that
-- takes them away afterwards keeps that choice.
DO $$
DECLARE
  business uuid;
BEGIN
  FOR business IN SELECT "id" FROM "businesses" LOOP
    -- Row-Level Security applies to the schema owner too. The filters also hold for a superuser.
    PERFORM set_config('app.tenant_id', business::text, true);
    INSERT INTO "role_permissions" ("id", "tenant_id", "role_id", "permission_id")
      SELECT gen_random_uuid(), r."tenant_id", r."id", p."id"
      FROM "roles" r CROSS JOIN "permissions" p
      WHERE r."tenant_id" = business AND r."code" = 'STAFF'
        AND p."code" IN ('sales:update', 'sales:confirm')
        -- The seed gives a role its defaults only while it is empty, so an empty one is left to it.
        AND EXISTS (SELECT FROM "role_permissions" e WHERE e."tenant_id" = business AND e."role_id" = r."id")
      ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$$;
