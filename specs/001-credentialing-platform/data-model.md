# Data Model

All IDs are UUIDs and timestamps are UTC. Fields are required unless marked `?`. Every tenant table has `tenant_id`, RLS enabled and forced, composite foreign keys including `tenant_id`, and a `(tenant_id, ...)` index.

| Table | Fields beyond id and tenant_id | Constraints |
|-------|--------------------------------|-------------|
| tenants (no tenant_id) | slug, name, plan, region, status, branding_json, quotas_json, join_token_hash?, created_at | slug unique; status `pending`, `active`, `suspended`, `archived`; plan `free`, `pro`, `enterprise` |
| users | email, name, password_hash?, role, status, email_verified_at?, totp_secret?, last_login? | tenant_id null only for `super_admin`; role `learner`, `instructor`, `tenant_admin`, `super_admin`; status `invited`, `active`, `deactivated`, `deleted` |
| sessions | user_id, family_id, token_hash, device, impersonator_id?, expires_at, revoked_at? | rotating; reuse revokes the family |
| account_tokens | user_id, purpose, token_hash, expires_at, used_at? | purpose `verify_email`, `reset_password`, `setup`; single use |
| invitations | email, role, token_hash, expires_at, accepted_at? | expires in 7 days; single use |
| programs | title, description, pass_score, validity_months?, time_limit_min?, max_attempts, attempt_window_days, cooldown_hours, issuance_mode, questions_per_attempt, status, version | pass_score 0-100; issuance_mode `auto`, `manual` (default `auto`); status `draft`, `published`, `archived` |
| modules | program_id, title, order, content | unique (program_id, order) |
| documents | program_id, module_id?, file_key, mime, status, error?, uploaded_by | status `uploaded`, `processing`, `ready`, `failed`; max 25 MB |
| document_chunks | document_id, content, embedding, position | HNSW index |
| questions | program_id, module_id, type, body, options_json?, answer_json, rubric?, explanation, difficulty, topic_tags, source_chunk_ids, source_excerpt?, status, recert, approved_by?, approved_at?, flags_json, ai_meta_json?, version | type `single`, `multiple`, `true_false`, `short`; difficulty `easy`, `medium`, `hard`; status `draft`, `approved`, `rejected`, `archived` |
| enrollments | user_id, program_id, program_version, status, progress_json, enrolled_at, due_at? | status `active`, `passed`, `withdrawn`; unique (user_id, program_id, program_version) |
| attempts | enrollment_id, kind, status, questions_snapshot_json, answers_json, grading_json?, reviewed_by?, score?, passed?, issuance_state, started_at, deadline_at?, submitted_at? | kind `standard`, `recert`; status `in_progress`, `pending_review`, `finalized`; issuance_state `none`, `awaiting_admin`, `held_quota`, `issued` (default `none`); grading_json holds per-answer score, AI confidence, and topic results |
| credentials | public_id, user_id, program_id, attempt_id, holder_name?, status, issued_at, expires_at?, revoked_at?, revoke_reason?, file_key?, file_hash?, key_version, template_version, previous_credential_id? | public_id unique; unique (tenant_id, attempt_id) where status <> `revoked`; status `valid`, `expired`, `revoked`; revoked is terminal |
| cohorts, cohort_members | name; cohort_id, user_id | unique (cohort_id, user_id) |
| jobs | type, status, payload_json, attempts, error?, created_at, finished_at? | status `queued`, `running`, `completed`, `failed`; max 3 attempts |
| batches, batch_items | status, bundle_key?; batch_id, attempt_id, credential_id?, status, error? | unique (batch_id, attempt_id) |
| reports, report_schedules | filters_json, format, status, file_key?, insight_id?; filters_json, cadence, next_run_at | format `pdf`, `csv`; cadence `weekly`, `monthly` |
| tutor_plans | attempt_id, plan_json, next_module_id?, ai_meta_json | 3-5 passages when answers are wrong; otherwise 0 |
| insights | filters_json, stats_json, body, status, approved_by? | status `draft`, `approved` |
| ai_usage | feature, model, input_tokens, output_tokens, cost, latency_ms, created_at | append-only |
| usage_counters | metric, period, used | metric `learners`, `credentials`, `storage_bytes`, `ai_tokens`; unique (tenant_id, metric, period); changed only by atomic reservation or release |
| notifications | user_id, type, payload_json, read_at?, created_at | |
| privacy_requests | user_id, type, status, file_key?, created_at | type `export`, `deletion` |
| verification_logs | credential_id?, result, ip_hash, user_agent, created_at | tenant_id nullable; inserted only by the lookup function |
| audit_logs | actor_id?, action, target_type, target_id?, metadata_json, ip_hash?, created_at | tenant_id nullable; update and delete denied to every role; only the retention function removes rows past 7 years |
| signing_keys, feature_flags (no tenant_id) | version, state; key, enabled | key state `active`, `verify_only`, `retired`; secret is in the environment, never the database |

**Transitions**: question `draft -> approved|rejected`, `approved -> archived`; editing an approved question creates a new draft version. Credential `valid -> expired|revoked`, `expired -> revoked`.
