# Specs

```
specs/
├── product.md              # vision, users, scope, glossary (project-wide)
├── architecture.md         # cross-cutting design shared by all features
├── plan.md                 # build order: milestones across features' tasks
├── _templates/             # copy these to start a feature
│   ├── requirements.md
│   ├── design.md
│   └── tasks.md
└── features/
    └── 001-some-feature/
        ├── requirements.md # WHAT and WHY      — approved first
        ├── design.md       # HOW               — approved second
        └── tasks.md        # STEPS + tests     — executed last
```

## Phases and status

Each spec file has a `Status:` line: `Draft` → `In review` → `Approved` → (`Superseded`).
A phase starts only when the previous one is `Approved`.

## Writing acceptance criteria (EARS)

Use one of these patterns so every criterion is unambiguous and testable:

| Pattern       | Template                                                        |
|---------------|-----------------------------------------------------------------|
| Ubiquitous    | The system SHALL `<response>`.                                  |
| Event-driven  | WHEN `<trigger>`, the system SHALL `<response>`.                |
| State-driven  | WHILE `<state>`, the system SHALL `<response>`.                 |
| Unwanted      | IF `<unwanted condition>`, THEN the system SHALL `<response>`.  |
| Optional      | WHERE `<feature is enabled>`, the system SHALL `<response>`.    |

Avoid vague words (*fast, easy, user-friendly, robust*) — replace them with numbers or
observable behaviour.

## Traceability

`R2.3` = requirement 2, acceptance criterion 3. Design sections, tasks and tests all cite
these IDs, so you can answer "what proves R2.3?" and "why does this code exist?".
