-- The company was renamed to Veloft Private Limited (the app is now Veloft One).
-- Only the old default name is replaced; a name already changed in Settings is kept.
UPDATE "CompanySettings" SET "name" = 'Veloft Private Limited' WHERE "name" = 'Metech Solutions';
UPDATE "CompanySettings" SET "legalName" = 'Veloft Private Limited' WHERE "legalName" ILIKE 'Metech%';
ALTER TABLE "CompanySettings" ALTER COLUMN "name" SET DEFAULT 'Veloft Private Limited';
