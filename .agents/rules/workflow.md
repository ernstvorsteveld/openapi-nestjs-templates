# Workflow Rules

## Development Order

1. **Spec first**: Complete and get explicit user approval for `.kiro/specs/<capability-name>/` (`sdd.md`, `orchestration.md`) before writing tests or code.
2. **Red**: Write failing inbound-boundary tests (`testing.md`) and pass static critique (`orchestration.md`).
3. **Green -> Refactor -> Verify**: Implement minimal code, refactor without weakening tests, pass static critique and runtime verification, then check off `[x]` in `tasks.md` (`orchestration.md`).

## Change Control

- **Dependencies**: Never add, remove, or change plugin/library versions without explaining why and getting explicit approval.
- **Strict scope**: Do only what is asked; never invent unsolicited features/details without asking. Keep specs, files, and responses concise.
