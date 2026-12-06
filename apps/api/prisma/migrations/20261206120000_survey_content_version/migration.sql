-- Content version of a survey: a new random value whenever something the flow engine reads
-- changes (blocks, questions, screening rules, or the survey's language, translations and
-- assignments). The API caches a survey's flow until it changes (src/survey-flow/load.ts).
-- Random values, so a deleted and re-imported survey never repeats an earlier version.

-- AlterTable
ALTER TABLE "Survey" ADD COLUMN "contentVersion" UUID NOT NULL DEFAULT gen_random_uuid();

CREATE FUNCTION survey_flow_fields_changed() RETURNS trigger AS $$
BEGIN
  IF NEW."language" IS DISTINCT FROM OLD."language"
    OR NEW."translations" IS DISTINCT FROM OLD."translations"
    OR NEW."assignments" IS DISTINCT FROM OLD."assignments" THEN
    NEW."contentVersion" := gen_random_uuid();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER survey_content_version
  BEFORE UPDATE ON "Survey"
  FOR EACH ROW EXECUTE FUNCTION survey_flow_fields_changed();

-- Blocks and questions carry their survey's id.
CREATE FUNCTION survey_child_changed() RETURNS trigger AS $$
BEGIN
  UPDATE "Survey" SET "contentVersion" = gen_random_uuid()
  WHERE "id" IN (NEW."surveyId", OLD."surveyId");
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER block_content_version
  AFTER INSERT OR UPDATE OR DELETE ON "Block"
  FOR EACH ROW EXECUTE FUNCTION survey_child_changed();

CREATE TRIGGER question_content_version
  AFTER INSERT OR UPDATE OR DELETE ON "Question"
  FOR EACH ROW EXECUTE FUNCTION survey_child_changed();

-- Screening rules reach their survey through the question.
CREATE FUNCTION screening_rule_changed() RETURNS trigger AS $$
BEGIN
  UPDATE "Survey" SET "contentVersion" = gen_random_uuid()
  WHERE "id" IN (
    SELECT "surveyId" FROM "Question" WHERE "id" IN (NEW."questionId", OLD."questionId")
  );
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER screening_rule_content_version
  AFTER INSERT OR UPDATE OR DELETE ON "ScreeningRule"
  FOR EACH ROW EXECUTE FUNCTION screening_rule_changed();
