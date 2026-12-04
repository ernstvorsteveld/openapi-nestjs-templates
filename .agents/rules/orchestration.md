# Orchestration Rules (Spec-Driven Orchestrator-Worker Workflow)

Execute capabilities via `.agents/skills/spec-orchestrator/SKILL.md` (role/access matrix, state machine, guardrails):

1. **Orchestrator-Worker**: Main session = **Orchestrator** (state, `safety.md` scoping, dispatch, retries, approvals); never authors specs/tests/code (only `[x]` in `tasks.md`). Delegate to 7 isolated workers (`Specifier`, `Architect`, `Technical Lead`, `Critic/Validator`, `Test Author`, `Implementer`, `Runtime Tester/Verifier`).
2. **Evaluator-Optimizer**: Gate every generative step with `Critic/Validator` (`review.md` `PASS`) and Phase 4 slices with `Runtime Tester/Verifier` (`verification.md` `PASS`); max **3 iterations** before escalating.
3. **Blackboard Handoff**: Workers share **zero chat history**; communicate solely via `.kiro/specs/<capability-name>/` (`requirements.md`, `design.md`, `tasks.md`, `review.md`, `verification.md`), `docs/glossary.md`, `<openapi-spec>`, and workspace files.
4. **Safety Scoping**: Workers inherit `safety.md`. Orchestrator gets user permission for exact files/commands before each phase/slice; workers stay in scope or escalate.
