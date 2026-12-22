# kashif AI

- Start with PROGRESS.md, docs/PROJECT-GOAL.md, the active DEV01 card, and its R10, API02 and DB01 references. Use the latest approved decisions and check Git status before edits. Keep one execution register in PROGRESS.md.
- Start each new task from the reviewed local main branch on its own codex/ branch. Commit each development cycle separately, including tests, implementation and review notes. After the project lead reviews and accepts a completed task, merge that task locally into main before starting the next. Never push without separate permission. Preserve the first generation and external references read-only.
- Include a failing behavioral test first, then implement the slice, rerun its checks, document the tools and evidence, and flag any untested scope. Explain service boundaries and invariants in code. Keep the UI English LTR and status updates concise in Arabic.
- Use the locked dependencies and commands in README.md and tests/D01.1.md. Run destructive migration rehearsals only on the dedicated disposable test project. Never commit local secrets, volumes, dependencies, customer evidence or machine-specific caches.
