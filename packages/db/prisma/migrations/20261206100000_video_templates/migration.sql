-- CreateTable
CREATE TABLE "video_templates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" VARCHAR(64) NOT NULL,
    "title_ru" VARCHAR(128) NOT NULL,
    "description_ru" VARCHAR(500),
    "category" VARCHAR(32) NOT NULL,
    "effect_scene" VARCHAR(64) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "video_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "video_templates_slug_key" ON "video_templates"("slug");

-- CreateIndex
CREATE INDEX "video_templates_enabled_sort_order_idx" ON "video_templates"("enabled", "sort_order");
