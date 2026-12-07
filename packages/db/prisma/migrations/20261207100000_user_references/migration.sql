-- AlterTable
ALTER TABLE "video_templates" ADD COLUMN "trending" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "user_references" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_references_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_references_asset_id_key" ON "user_references"("asset_id");

-- CreateIndex
CREATE INDEX "user_references_user_id_created_at_idx" ON "user_references"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "user_references" ADD CONSTRAINT "user_references_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_references" ADD CONSTRAINT "user_references_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
