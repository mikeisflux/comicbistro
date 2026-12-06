# File size

No file of code may be longer than 1,500 lines.

- Before finishing any change, check the length of every file you touched (`wc -l`).
- If a file is over 1,500 lines, or your change would take it over, break it into smaller files that are linked together (imports/exports for TypeScript and CSS, a router mounted from the parent for Express routes, a file in `prisma/schema/` for the database schema). Split along real seams (one feature, one resource, one group of models per file), not at an arbitrary line.
- Splitting must not change behavior: keep the same exports, routes and names, and run the type check and the relevant tests afterwards.
- This covers source code, styles and the schema. It does not cover generated files, lock files, images, data files, or the read-only `reference/` folder.

Files close to the limit today, to split before adding much more: `server/src/routes/admin/pod.ts`, `server/src/routes/pod.ts`.
