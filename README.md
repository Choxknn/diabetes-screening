# ScreenCare — Diabetes Screening Registration System

ระบบเว็บลงทะเบียนออกหน่วยตรวจคัดกรองเบาหวาน รองรับติดตั้งแบบ PWA, ลงทะเบียนผู้รับบริการ, บันทึกผลตรวจ, ประวัติย้อนหลัง และออกแบบเอกสารพิมพ์

## Architecture

- Static PWA hosted on GitHub Pages.
- Supabase Auth + PostgreSQL + Row Level Security.
- Private Supabase Storage bucket for templates and attachments.
- Supabase Edge Function `patient-identity` handles national-ID lookup and registration.
- Offline application shell and encrypted local queue for registrations created while offline.

## Production status

The repository contains the first connected application release. Before using real patient data, finish the owner provisioning and verify the Auth redirect URLs below. OCR uses on-device processing and must always be manually verified; no card photo is uploaded by the OCR flow.

## First administrator setup

1. Open the Supabase project: https://supabase.com/dashboard/project/vkopknizlgwaoprowleu
2. Go to **Authentication → Users** and create the first staff account with an email you control.
3. Open **SQL Editor** and run `supabase/bootstrap-owner.sql` after replacing `REPLACE_WITH_YOUR_ADMIN_EMAIL` with that email.
4. In **Authentication → URL Configuration**, add these URLs to Site URL / Redirect URLs:
   - `https://choxknn.github.io/diabetes-screening/`
   - `http://localhost:4173/` (local preview only; optional)
5. Sign in to ScreenCare. New accounts are inactive by default until an owner activates them and assigns a role.

## GitHub Pages

A GitHub Actions workflow deploys the static site on pushes to `main`. Open **Settings → Pages** and confirm that the source is **GitHub Actions** if GitHub has not enabled Pages automatically.

Site URL: https://choxknn.github.io/diabetes-screening/

## Security notes

- `config.js` contains only the Supabase publishable key. This key is intentionally public.
- Never add a service-role key, database password, encryption key, or OCR data to this repository.
- The national-ID encryption key is stored in Supabase Vault and accessed only by the Edge Function.
- The browser receives only the last four digits from normal patient table queries.
- Clinical documents are stored in a private bucket.
- New profiles are inactive by default. Do not grant access before verifying staff identity and role.
- The offline queue is encrypted with a non-extractable Web Crypto key stored in the browser's IndexedDB. Use only trusted, encrypted devices; clear offline data when a device is lost or retired.
- Do not use this initial release for live clinical service until a privacy/security review, role tests, backup/restore test, printer calibration, and field testing are complete.

## Local preview

Serve the folder over HTTP (camera and service workers require a secure context; localhost is allowed):

```bash
python3 -m http.server 4173
```

Then open http://localhost:4173/

## Main modules

- `app.js`: UI, authentication, registration, screening, template editor, printing and offline sync.
- `sw.js`: static shell cache only; never caches clinical API responses.
- `supabase/bootstrap-owner.sql`: one-time first-owner activation.
