# Cedarline Data Directory

Place the provided Cedarline dataset files here:

- `documents/` — Company Markdown documents (e.g., `Client_Onboarding_Checklist_v3.md`, `Vendor_Z_Payment_Terms.md`, etc.)
- `manifest.csv` — Document metadata (`doc_id,file_name,title,owner,status,last_modified,last_reviewed,access_group`)
- `users.csv` — Seeded users (`user_id,name,title,role,email,access_groups`)

> Note: The API reads from `DATA_DIR` (defaulting to `<repo-root>/data`).
