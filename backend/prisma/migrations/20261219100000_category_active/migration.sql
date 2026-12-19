-- Categories can be hidden (inactive) instead of deleted.
ALTER TABLE "categories" ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true;
