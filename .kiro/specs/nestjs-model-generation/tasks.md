# Implementation Plan: NestJS Model Generation

Execute slices in order via `.agents/skills/spec-orchestrator/SKILL.md` and `.agents/rules/testing.md`. The Orchestrator marks `- [x]` only after `review.md` and `verification.md` both report `PASS`.

- [x] 1. Project and test harness infrastructure setup

  - [x] 1.1 (`Test Author`) Set up the real **Model Generator** test harness and project configuration: create `package.json` with the 7 approved `devDependencies` (`@openapitools/openapi-generator-cli`, `typescript`, `class-validator`, `class-transformer`, `reflect-metadata`, `vitest`, `@types/node`) and test scripts, `tsconfig.json` (`strict: true`, `strictNullChecks: true`, `experimentalDecorators: true`, `emitDecoratorMetadata: true`), `vitest.config.ts`, an empty `templates/` directory (so `-t templates` falls back to upstream `typescript-nestjs-server` defaults during Red), a base OpenAPI 3.0 fixture at `test/fixtures/openapi-models.yaml`, and `test/support/model-generator.harness.ts` invoking real `openapi-generator-cli generate -g typescript-nestjs-server -t templates` (supporting both `stringEnums=false` and `stringEnums=true` in isolated temp directories), compiling emitted **Generated Models** with real `tsc`, loading compiled modules with `reflect-metadata`, and cleaning up temp directories in `afterAll`

    - _Requirements: 1.1, 1.2_

- [x] 2. Exported class generation, strict decorator allow-list, and scalar primitive types

  - [x] 2.1 (`Test Author` — Red) Add object schemas for scalar primitives (`string` including non-date formats `email`, `uuid`, `uri`, `password` and value constraints `minLength`, `maxLength`, `pattern`; `integer` including `int32`/`int64`/unformatted and `minimum`/`maximum`; `number` including `float`/`double`/unformatted; `boolean`) to `test/fixtures/openapi-models.yaml` and write failing inbound behavioral tests in `test/model-generation.spec.ts` verifying: exported TypeScript classes (`export class`, never `export interface`) compile cleanly under strict `tsc` (`1.1`); only allow-listed **Type-Level Decorators** from `class-validator`/`class-transformer` are emitted with zero `@nestjs/swagger` or **Value-Constraint Decorators** (`1.2`); and real `plainToInstance` + `validate` accept valid values and reject invalid types for `string` (`1.3`), `integer` (`1.4`), `number` (`1.5`), and `boolean` (`1.6`)

    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6_

  - [x] 2.2 (`Implementer` — Green/Refactor) Create minimal **Custom Templates** (`templates/model.mustache`, `templates/modelGeneric.mustache`, `templates/modelPropertyType.mustache`, `templates/modelPropertyDecorators.mustache`) to emit `export class` **Generated Models** with the fixed `class-validator`/`class-transformer` named import block on `hasVars` object models (omitting decorator imports on non-class/empty models), preserve upstream JSDoc/`readonly`/property quoting, and emit mutually exclusive scalar primitive **Type-Level Decorators** (`@IsString()`, `@IsInt()`, `@IsNumber()`, `@IsBoolean()`) to make slice 2 tests pass, then refactor without weakening tests

    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6_

- [x] 3. Date/date-time, inline and `$ref` enums, and Nested Model References

  - [x] 3.1 (`Test Author` — Red) Extend `test/fixtures/openapi-models.yaml` with `string` (`format: date` and `format: date-time`), inline `enum`, `$ref` `enum`, and **Nested Model Reference** (`$ref` to object schema) schemas, and add failing inbound behavioral tests in `test/model-generation.spec.ts` verifying: `date`/`date-time` properties are typed `Date`, transform valid ISO strings into `instanceof Date` passing validation, and fail validation on invalid date strings (`1.7`); inline and `$ref` `enum` properties pass declared values and fail undeclared values in both `stringEnums=false` (preserving `Model.EnumName` namespace compatibility) and `stringEnums=true` modes (`1.8`); and **Nested Model Reference** properties transform valid plain objects into `instanceof NestedClass`, validate nested decorators, and reject primitives, arrays, and invalid nested objects (`1.9`)

    - _Requirements: 1.7, 1.8, 1.9_

  - [x] 3.2 (`Implementer` — Green/Refactor) Add `templates/modelGenericEnumsPre.mustache` and `templates/modelGenericEnums.mustache` (initializing inline enum definitions before the class declaration in both `stringEnums=false` and `stringEnums=true` modes while preserving post-class namespace re-exports) and extend `templates/modelGeneric.mustache`, `templates/modelPropertyType.mustache`, and `templates/modelPropertyDecorators.mustache` with `Date` typing (`@Type(() => Date)`, `@IsDate()`), inline/`$ref` `@IsEnum(...)`, and **Nested Model Reference** decorators (`@ValidateNested()`, `@IsObject()`, `@Type(() => {{{dataType}}})`) following strict branch precedence (`isEnum` -> `isEnumRef` -> `isDate`/`isDateTime` -> `isModel` -> primitives) to make slice 3 tests pass, then refactor without weakening tests

    - _Requirements: 1.7, 1.8, 1.9_

- [x] 4. Array properties (primitives, enums, `date`/`date-time`, and Nested Model References)

  - [x] 4.1 (`Test Author` — Red) Extend `test/fixtures/openapi-models.yaml` with `array` properties for non-enum primitives (`string` excluding `date`/`date-time`, `integer`, `number`, `boolean`), inline and `$ref` `enum` items, `date`/`date-time` items, and **Nested Model Reference** items, and add failing inbound behavioral tests in `test/model-generation.spec.ts` verifying: primitive and enum arrays (in both `stringEnums=false` and `stringEnums=true` modes) accept arrays of valid elements and reject non-arrays or arrays containing invalid elements (`1.10`); and `date`/`date-time` (`Array<Date>`) and **Nested Model Reference** arrays transform every element into `instanceof Date` or `instanceof NestedClass` respectively, accept valid arrays, and reject non-arrays or arrays with invalid date strings, non-objects, or invalid nested objects (`1.11`)

    - _Requirements: 1.10, 1.11_

  - [x] 4.2 (`Implementer` — Green/Refactor) Extend `templates/modelGenericEnumsPre.mustache`, `templates/modelGenericEnums.mustache`, `templates/modelPropertyType.mustache`, and `templates/modelPropertyDecorators.mustache` to support array-item inline enum discovery, `Array<Date>` and outer `{{{datatypeWithEnum}}}` typing, and `{{#isArray}}` context-scoped element decorators (`@IsArray()`, `@IsString({ each: true })`, `@IsInt({ each: true })`, `@IsNumber({}, { each: true })`, `@IsBoolean({ each: true })`, `@IsEnum(..., { each: true })`, `@Type(() => Date)` + `@IsDate({ each: true })`, and `@ValidateNested({ each: true })` + `@IsObject({ each: true })` + `@Type(() => {{{dataType}}})`) to make slice 4 tests pass, then refactor without weakening tests

    - _Requirements: 1.10, 1.11_

- [x] 5. Required × Nullable 2×2 matrix and validation error property targeting

  - [x] 5.1 (`Test Author` — Red) Extend `test/fixtures/openapi-models.yaml` with schemas covering all four cells of the **Required Property** / **Optional Property** × **Nullable Property** matrix across scalar, `date`/`date-time`, `enum`, **Nested Model Reference**, and `array` properties, and add failing inbound behavioral tests in `test/model-generation.spec.ts` verifying: Required + Non-Nullable emits `prop!: T;` rejecting `undefined` and `null` (`1.12`); Optional + Non-Nullable emits `prop?: T;` accepting `undefined` and rejecting `null` (`1.13`); Required + Nullable emits `prop!: T | null;` accepting `null` (without instantiating `Date`/nested classes) and rejecting `undefined` (`1.14`); Optional + Nullable emits `prop?: T | null;` accepting `undefined`, `null`, and valid values while rejecting invalid non-null values (`1.15`); and invalid scalar values, invalid array elements, and invalid nested model properties fail `class-validator` validation with `ValidationError` entries targeting the exact invalid `property` and nested `children` (`1.16`)

    - _Requirements: 1.12, 1.13, 1.14, 1.15, 1.16_

  - [x] 5.2 (`Implementer` — Green/Refactor) Implement the complete Required × Nullable TypeScript declarations (`!`, `?`, `| null`) and guard decorators (none for `1.12`, `@ValidateIf((_, value) => value !== undefined)` for `1.13`, `@ValidateIf((_, value) => value !== null)` for `1.14`, `@IsOptional()` for `1.15`) in `templates/modelGeneric.mustache`, `templates/modelPropertyType.mustache`, and `templates/modelPropertyDecorators.mustache` uniformly across all OpenAPI schema types to make slice 5 tests pass, then refactor without weakening tests

    - _Requirements: 1.12, 1.13, 1.14, 1.15, 1.16_

- [x] 6. Automated template/output architecture verification and full suite pass

  - [x] 6.1 (`Test Author`) Write `test/template-architecture.spec.ts` enforcing all four architecture gates from `design.md`: (1) minimal template override surface (only the 6 authorized model `.mustache` files exist under `templates/`), (2) decorator allow-list enforcement across all templates and generated model files (`1.2`, zero `@nestjs/swagger` or **Value-Constraint Decorators**), (3) strict `tsc` compilation gate (`1.1`, `strict: true`, `strictNullChecks: true`, `experimentalDecorators: true`, `emitDecoratorMetadata: true` with zero diagnostics in both `stringEnums=false` and `stringEnums=true`), and (4) `testing.md` convention enforcement (zero mocking calls such as `vi.mock`, `vi.spyOn`, `jest.mock`, `sinon` and zero fixed-sleep delays in `test/`)

    - _Requirements: 1.1, 1.2_

  - [x] 6.2 (`Implementer` & `Runtime Tester/Verifier`) Resolve any template or output hygiene issues surfaced by `test/template-architecture.spec.ts` without weakening tests, and run the complete test suite (`test/model-generation.spec.ts` and `test/template-architecture.spec.ts`) verifying all EARS criteria `1.1`–`1.16` pass with zero skipped or disabled tests

    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11, 1.12, 1.13, 1.14, 1.15, 1.16_
