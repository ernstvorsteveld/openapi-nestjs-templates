---
name: spec-orchestrator
description: >-
  Execution runbook for `.agents/rules/orchestration.md`. Use whenever orchestrating spec phases,
  static reviews, TDD slices, or runtime verification across isolated workers under
  `.kiro/specs/<capability-name>/`.
---

# Spec-Driven Orchestrator-Worker Execution Runbook

Tool-agnostic protocol for `.agents/rules/orchestration.md`. Spec authoring rules live in `.agents/skills/kiro-sdd/SKILL.md`. Templates: [review-template.md](./resources/review-template.md) (`review.md`) and [verification-template.md](./resources/verification-template.md) (`verification.md`).

## Roles, Responsibilities & Access

*(All workers may read `docs/glossary.md` and `project.md`. All spec/blackboard paths live under `.kiro/specs/<capability-name>/`.)*

| Role | Responsibility | May Read | May Write | Commands |
| :--- | :--- | :--- | :--- | :--- |
| **`Orchestrator`** | State, `safety.md` gates, dispatch, retries, user approvals | All workspace/spec files | `tasks.md` (`[x]` only) | None (delegates) |
| **`Specifier`** | Problem-space requirements & glossary | User goal, `requirements.md`, `review.md` | `requirements.md`, `docs/glossary.md` | None |
| **`Architect`** | DDD/Hexagonal design & OpenAPI spec | Approved `requirements.md`, `design.md`, `<openapi-spec>`, workspace, `review.md` | `design.md`, `<openapi-spec>` | None |
| **`Technical Lead`** | Ordered outside-in TDD task plan | Approved `requirements.md`, `design.md`, `<openapi-spec>`, `tasks.md`, `review.md` | `tasks.md` | None |
| **`Critic/Validator`** | Adversarial static audit | Target specs/tests/code, `.agents/rules/*`, skills | `review.md` | None |
| **`Test Author`** | Red inbound tests, harness & port contracts | Approved specs, `review.md`, `verification.md` | Inbound tests, harness, task-scoped `ports` | Approved codegen only *(REST)* |
| **`Implementer`** | Green/Refactor code & HTTP examples | Approved specs, Red tests, `review.md`, `verification.md` | Prod code (`domain`/`application`/`ports`/`adapters`/root), `<http-examples-doc>` | Approved build/test commands |
| **`Runtime Tester/Verifier`** | Independent test/arch execution & EARS coverage | Approved specs, source/test files, `review.md` | `verification.md` | Approved test/arch commands |

## Strict Handoff Contract

Pass each isolated worker **only**:
1. Its table row + guardrail/done bullet + relevant rule/skill paths.
2. Scope: `<capability-name>`, phase or `tasks.md` ID(s), iteration (`1/3`–`3/3`).
3. Exact file paths to read/write and user-approved `safety.md` permission scope.

Never pass chat transcripts, prior worker reasoning, or opinions—all state lives on disk.

## Orchestrator State Machine

### 0. Permission Gate (Before Each Phase or Slice)
State exact files (including `review.md`/`verification.md`) and commands; get explicit user permission under `safety.md`. Workers escalate if anything extra is needed.

### 1. Spec Gate Pipeline (Phases 1–3, Including Updates)
Run in order: `Specifier` (`requirements.md`) -> `Architect` (`design.md`, `<openapi-spec>`) -> `Technical Lead` (`tasks.md`):
1. **Generate/Revise**: Dispatch phase Generator with upstream specs + user goal (or `review.md` on iter 2–3).
2. **Critique**: Dispatch `Critic/Validator` (`review.md` `PASS | FAIL`).
3. **Gate**: `FAIL` & iter `< 3` -> loop to step 1; `FAIL` at `3/3` -> escalate; `PASS` -> present for user approval (user revisions reset to `1/3` and re-run Generator -> Critic).

### 2. TDD Slice Pipeline (`tasks.md` in Order)
1. **Red**: `Test Author` writes task-scoped port/harness contracts + failing inbound tests -> `Critic/Validator` (`review.md`, max 3). *(Optional approved Red failure check.)*
2. **Green/Refactor**: `Implementer` writes minimal prod code (+ `<http-examples-doc>`) & refactors without altering tests (flags test/spec defects to Orchestrator) -> `Critic/Validator` (`review.md`, max 3).
3. **Verify**: `Runtime Tester/Verifier` runs approved test/arch suites -> `verification.md` (`PASS | FAIL`). On `FAIL`, route by owner (`Implementer` | `Test Author`) and re-run affected static critique + verification (max 3).
4. **Check Off**: Orchestrator marks `[x]` in `tasks.md` only when both `review.md` and `verification.md` report `PASS`.

## Worker Guardrails & Done Criteria

- **`Specifier`**: Problem space only (no architecture/frameworks/unsolicited scope). **Done**: EARS criteria + stable IDs (`kiro-sdd`), glossary table updated, defects resolved.
- **`Architect`**: Escalate requirement gaps; no unapproved deps. **Done**: cycle-free design (`kiro-sdd`, `ddd.md`, `architecture.md`, `command-handling.md`, `testing.md`, `openapi-rest`), defects resolved.
- **`Technical Lead`**: Escalate spec conflicts. **Done**: ordered outside-in TDD slices covering every EARS ID (`kiro-sdd`), defects resolved.
- **`Critic/Validator`**: Adversarial static audit only. **Done**: `PASS | FAIL`; blocking defects cite file/line, rule/EARS ID, owner (`Specifier`|`Architect`|`Technical Lead`|`Test Author`|`Implementer`), and fix criteria.
- **`Test Author`**: Obey `testing.md` (no mocks/fakes, no direct domain behavior calls in `ports.in` tests, no fixed sleeps). **Done**: failing tests mapped 1-to-1 to EARS IDs, defects resolved.
- **`Implementer`**: Never weaken/skip/comment/delete approved tests (report conflicts); no unapproved deps. **Done**: minimal refactored code per `ddd.md`/`architecture.md`/`command-handling.md`/`openapi-rest`, defects resolved.
- **`Runtime Tester/Verifier`**: Never pass if any relevant test fails, is skipped/disabled, or violates `testing.md`. **Done**: command results, EARS coverage matrix, arch check, `PASS | FAIL` with defect owner (`Implementer`|`Test Author`).

## Escalation (`3/3` Still `FAIL`)

Halt and report to user: (1) phase/task ID (`3/3`), (2) links to `review.md`/`verification.md` with blocking defects, (3) concrete resolution options.
