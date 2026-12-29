PRAGMA foreign_keys = ON;

ALTER TABLE interpretation_attempts ADD COLUMN invalid_class TEXT
  CHECK(invalid_class IS NULL OR invalid_class IN (
    'empty','finish_length','fenced','not_json','key_mismatch','enum_invalid','length_exceeded','other'
  ));
ALTER TABLE interpretation_attempts ADD COLUMN invalid_detail TEXT
  CHECK(invalid_detail IS NULL OR invalid_detail IN (
    'V_OBJECT','V_KEYS','V_VERSION','V_KIND','V_LANGUAGE','V_SUMMARY',
    'V_CAPABILITY_TYPE','V_CLARIFICATION','V_CONFIDENCE','V_FLAGS'
  ));
ALTER TABLE interpretation_attempts ADD COLUMN invalid_sub TEXT
  CHECK(invalid_sub IS NULL OR invalid_sub IN (
    'unclosed','text_outside','multiple_fences','non_json_inside','empty_inside',
    'empty','no_brace','parse_error','text_before_json','text_after_json',
    'multiple_objects','not_object','reasoning_only','other_unknown'
  ));
ALTER TABLE interpretation_attempts ADD COLUMN duration_ms INTEGER
  CHECK(duration_ms IS NULL OR (typeof(duration_ms)='integer' AND duration_ms BETWEEN 0 AND 600000));
