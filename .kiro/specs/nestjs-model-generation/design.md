# Design Document: NestJS Model Generation

## Overview

This capability provides **Custom Templates** (`templates/`) supplied via OpenAPI Generator's `-t` option for the `typescript-nestjs-server` generator so that OpenAPI object schemas are emitted as exported TypeScript classes (`Generated Model`s) decorated with **Type-Level Decorators** from `class-validator` and `class-transformer`.

Scope is strictly limited to approved Requirement 1 (`1.1`–`1.16`). **Value-Constraint Decorators** (`minLength`, `maxLength`, `minimum`, `maximum`, `pattern`, and non-date string formats such as `email`, `uuid`, or `uri`) and `@nestjs/swagger` decorators are excluded.

## Architecture & Layer Mapping

This repository is a standalone OpenAPI Generator **Custom Templates** package rather than a runtime backend service. It has no HTTP server, database, message broker, or mutating command pipeline.

### Domain Core (`domain`)

- **Domain Model (`domain.model`)**: `N/A` (no runtime domain model layer in this template repository; OpenAPI schemas are transformed directly by OpenAPI Generator's `TypeScriptNestjsServerCodegen` using Mustache templates).

- **Domain Services (`domain.services`)**: `N/A`.

### Ports (`ports`)

- **Inbound Ports (`ports.in`)**: `N/A` as TypeScript application interfaces. The capability's behavioral inbound boundary is executing the real **Model Generator** (`openapi-generator-cli generate -g typescript-nestjs-server -t templates`) on an **OpenAPI Specification**, compiling the emitted **Generated Models** with real `tsc`, and running `plainToInstance` (`class-transformer`) + `validate` (`class-validator`).

- **Outbound Ports (`ports.out`)**: `N/A`.

### Application Services (`application`)

- **Inbound Use-Case / Query Services**: `N/A`.

- **Async Command Handlers**: `N/A` (no runtime command-handling pipeline).

### Adapters (`adapters`)

- **Driving Adapters (`adapters.in`)**: `N/A` (no runtime HTTP API or `<openapi-spec>` for a deployed service; OpenAPI fixtures exist solely under `test/fixtures/` to test the **Model Generator**).

- **Driven Adapters (`adapters.out`)**: `N/A`.

### Custom Template Architecture (`templates/`)

OpenAPI Generator resolves files in `-t templates/` first and falls back to embedded `typescript-nestjs-server` templates for all non-overridden files (`modelEnum.mustache`, `modelAlias.mustache`, `modelOneOf.mustache`, `modelTaggedUnion.mustache`, `models.mustache`, `api.service.mustache`, `tsconfig.mustache`, etc.).

Only model-class templates and helper partials are overridden:

```text
templates/
├── model.mustache                   # Conditional decorator imports + upstream dispatch (1.1, 1.2)
├── modelGeneric.mustache            # Exported class declaration + typed properties (1.1, 1.12–1.15)
├── modelGenericEnumsPre.mustache    # Pre-class inline enum definitions (1.8, 1.10)
├── modelGenericEnums.mustache       # Post-class namespace re-exports preserving upstream API (1.8, 1.10)
├── modelPropertyDecorators.mustache # Required/nullable guards + type/enum/nested/array decorators (1.2–1.15)
└── modelPropertyType.mustache       # Property TS type (Date, Array<Date>, enum types, | null) (1.1, 1.7, 1.11, 1.14–1.15)
```

#### 1. `templates/model.mustache`

- Preserves upstream `{{#tsImports}}import { {{classname}} } from './{{filename}}';{{/tsImports}}` value imports (required at runtime by `@Type(() => TargetModel)` and `@IsEnum(RefEnum)`).

- Preserves upstream dispatch for `isEnum` (`modelEnum`), `isAlias` (`modelAlias`), `taggedUnions` (`modelTaggedUnion`), and `oneOf` (`modelOneOf`) with zero decorator imports added to non-class model files.

- For object schemas routed to `modelGeneric` with `{{#hasVars}}`, emits named imports solely from `class-validator` and `class-transformer`:

```ts
import {
    IsArray,
    IsBoolean,
    IsDate,
    IsEnum,
    IsInt,
    IsNumber,
    IsObject,
    IsOptional,
    IsString,
    ValidateIf,
    ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
```

- Rationale for fixed named import block on `hasVars` class models: pure Mustache cannot deduplicate per-decorator imports across `{{#vars}}` loops without risking `TS2300` duplicate identifiers, while namespace imports would break idiomatic `@IsString()` / `@Type()` syntax. Non-class files (`modelEnum`, `modelAlias`, `modelOneOf`, `modelTaggedUnion`) and empty models (`hasVars = false`) omit decorator imports completely.

#### 2. `templates/modelGeneric.mustache` & `templates/modelPropertyType.mustache`

- Emits `{{>modelGenericEnumsPre}}` before the class declaration, then `export class {{classname}}{{#parent}} extends {{{parent}}}{{/parent}} { ... }`, followed by `{{>modelGenericEnums}}` (`1.1`).

- For each property in `{{#vars}}`:
  - Emits JSDoc comments (`description`, `deprecated`) preserved from upstream.
  - Emits decorators via `{{>modelPropertyDecorators}}`.
  - Emits property modifier & name:
    - Preserves `{{#isReadOnly}}readonly {{/isReadOnly}}` and upstream `modelPropertyNamingOriginal` / `hasSanitizedName` quoting.
    - Required properties (`1.12`, `1.14`) use definite assignment assertion (`!`) so classes compile cleanly under `strictPropertyInitialization: true` without making the property optional.
    - Optional properties (`1.13`, `1.15`) use `?`.
  - Emits property TypeScript type via `{{>modelPropertyType}}`:
    - Scalar `isDate` or `isDateTime` (`1.7`): `Date` (mutually exclusive `{{#isDate}}Date{{/isDate}}{{^isDate}}{{#isDateTime}}Date{{/isDateTime}}...`).
    - Array with `items.isDate` or `items.isDateTime` (`1.11`): `Array<Date>` (checked via dotted paths `{{#items.isDate}}` / `{{^items.isDate}}{{#items.isDateTime}}` while remaining in outer `var` context).
    - All other arrays (`1.10`, `1.11`) and all other scalars (`1.3`–`1.6`, `1.8`, `1.9`): emit outer `var`'s `{{{datatypeWithEnum}}}` directly (never `items.datatypeWithEnum`, so arrays of inline enums preserve qualified types such as `Array<Order.TagsEnum>` or `Array<OrderTags>`).
    - Nullable suffix (`1.14`, `1.15`): appends ` | null` when `{{#isNullable}}`.

#### 3. Inline Enum Initialization Order (`modelGenericEnumsPre.mustache` & `modelGenericEnums.mustache`)

In TypeScript with `experimentalDecorators: true`, class property decorators execute immediately after `class Foo {}` and **before** any trailing `export namespace Foo { ... }` or `export enum FooStatusEnum { ... }` block. Referencing `Foo.StatusEnum` directly inside `@IsEnum(Foo.StatusEnum)` when the namespace follows the class evaluates to `undefined` at runtime, and TypeScript forbids placing `export namespace Foo` prior to `export class Foo` (`TS2434`).

In upstream `TypeScriptNestjsServerCodegen`, `stringEnums=false` (default) sets `enumSuffix = "Enum"` and `classEnumSeparator = "."` (`datatypeWithEnum` is `{{classname}}.{{enumName}}`, e.g., `Order.StatusEnum`), whereas `stringEnums=true` sets `enumSuffix = ""` and `classEnumSeparator = ""` (`datatypeWithEnum` is `{{classname}}{{enumName}}`, e.g., `OrderStatus`, though older/customized setups may still reference `{{classname}}.{{enumName}}`).

To satisfy `1.8` and `1.10` in both `stringEnums=false` (default) and `stringEnums=true` modes while guaranteeing strict `tsc` compilation and upstream TypeScript API compatibility:

- **Inline enum discovery (`modelGenericEnumsPre.mustache` & `modelGenericEnums.mustache`)**:
  - For each `var` in `{{#vars}}`, checks `{{#isEnum}}...{{/isEnum}}{{^isEnum}}{{#isArray}}{{#items}}{{#isEnum}}...{{/isEnum}}{{/items}}{{/isArray}}{{/isEnum}}` so both scalar inline enums and array-item inline enums are discovered (reading `enumName` and `allowableValues` from `var` when `var.isEnum` is true, or from `items` when only `items.isEnum` is true) without emitting duplicate definitions.

- **`stringEnums=false` (default)**:
  - `modelGenericEnumsPre.mustache` declares a module-scoped `const {{classname}}{{enumName}}Values = { ... } as const;` before `export class {{classname}}`.
  - Property decorator references `@IsEnum({{classname}}{{enumName}}Values)` (scalar) or `@IsEnum({{classname}}{{enumName}}Values, { each: true })` (array).
  - `modelGenericEnums.mustache` emits `export namespace {{classname}} { export const {{enumName}} = {{classname}}{{enumName}}Values; export type {{enumName}} = (typeof {{enumName}})[keyof typeof {{enumName}}]; }` after the class so external consumers continue using `Order.StatusEnum`.

- **`stringEnums=true`**:
  - `modelGenericEnumsPre.mustache` emits `export enum {{classname}}{{enumName}} { ... }` before `export class {{classname}}` for both scalar and array-item inline enums.
  - Property decorator always references `@IsEnum({{classname}}{{enumName}})` (scalar) or `@IsEnum({{classname}}{{enumName}}, { each: true })` (array)—never `@IsEnum({{{datatypeWithEnum}}})` for inline enums—guaranteeing the decorator argument always binds to the already-initialized pre-class enum.
  - `modelGenericEnums.mustache` still emits `export namespace {{classname}} { export const {{enumName}} = {{classname}}{{enumName}}; export type {{enumName}} = {{classname}}{{enumName}}; }` after the class so both top-level `OrderStatus` and namespace-qualified `Order.Status` compile cleanly and preserve upstream API compatibility.

- **`$ref` enums (`isEnumRef=true`)**:
  - Imported at top of file via `tsImports` (`import { Status } from './status';`) and initialized before class decorators execute; decorated with `@IsEnum({{{datatypeWithEnum}}})` (scalar, on `var`) or `@IsEnum({{{datatypeWithEnum}}}, { each: true })` (array, evaluated inside `{{#items}}`).

#### 4. Required × Nullable Matrix (`1.12`–`1.15`)

`class-validator`'s `@IsOptional()` skips validation for **both** `undefined` and `null`, so it cannot be used for Optional + Non-Nullable properties (`1.13`). Each cell of the 2×2 matrix emits an exact guard and TypeScript signature:

| Requirement | OpenAPI Flags | TypeScript Declaration | Guard Decorator | `undefined` | `null` | Valid Value | Invalid Non-Null |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `1.12` | `required: true`, `isNullable: false` | `prop!: T;` | *(none)* | Reject | Reject | Pass | Reject |
| `1.13` | `required: false`, `isNullable: false` | `prop?: T;` | `@ValidateIf((_, value) => value !== undefined)` | Pass | Reject | Pass | Reject |
| `1.14` | `required: true`, `isNullable: true` | `prop!: T \| null;` | `@ValidateIf((_, value) => value !== null)` | Reject | Pass | Pass | Reject |
| `1.15` | `required: false`, `isNullable: true` | `prop?: T \| null;` | `@IsOptional()` | Pass | Pass | Pass | Reject |

All emitted type decorators (`@IsString`, `@IsInt`, `@IsNumber`, `@IsBoolean`, `@IsDate`, `@IsEnum`, `@IsObject`, `@IsArray`) reject both `undefined` and `null` whenever active, ensuring `1.12`–`1.15` behave uniformly across every OpenAPI schema type.

#### 5. Type-Level Decorator Mapping (`templates/modelPropertyDecorators.mustache`)

Strict evaluation order, Mustache context scoping, and mutual-exclusion rules guarantee at most one type decorator group is emitted per property:

- **Top-level split**: `{{#isArray}}` is evaluated exclusively from `{{^isArray}}`.

- **Array context scoping (`{{#isArray}}`)**: Always emits `@IsArray()`, then checks outer `{{#isEnum}}` for array-of-inline-enum (using outer `{{enumName}}` with model `{{classname}}`). Inside `{{^isEnum}}{{#items}}...{{/items}}{{/isEnum}}`, all element-level flags and template variables (`{{isEnum}}`, `{{enumName}}`, `{{isEnumRef}}`, `{{{datatypeWithEnum}}}`, `{{isDate}}`, `{{isDateTime}}`, `{{isModel}}`, `{{{dataType}}}`, primitive flags) are evaluated strictly in the `items` context so `{{{datatypeWithEnum}}}` resolves to the element enum name (e.g., `OrderStatus`, never `Array<OrderStatus>`), `{{{dataType}}}` resolves to the element model class (e.g., `Address`, never `Array<Address>`), and `{{enumName}}` resolves from `items` whenever outer `var.isEnum` is false.

- **Branch precedence (inside both `{{^isArray}}` and `{{#isArray}}` -> `{{#items}}`)**: `isEnum` -> `isEnumRef` -> `isDate`/`isDateTime` -> `isModel` -> primitives (`string` / `integer` / `number` / `boolean`), each guarded by negated `{{^...}}` sections of all higher-precedence branches.

- **Mutually exclusive `{{^...}}` chaining for multi-flag OR groups**: OpenAPI Generator can set multiple flags on the same property (for example, `isString=true` and `isEmail=true` for `format: email`). Every multi-flag OR group MUST use nested `{{^...}}` guards so at most one decorator is emitted:
  - Date / Date-Time: `{{#isDate}}...{{/isDate}}{{^isDate}}{{#isDateTime}}...{{/isDateTime}}{{/isDate}}`
  - String (including non-date formats): `{{#isString}}...{{/isString}}{{^isString}}{{#isEmail}}...{{/isEmail}}{{^isEmail}}{{#isUuid}}...{{/isUuid}}{{^isUuid}}{{#isUri}}...{{/isUri}}{{^isUri}}{{#isPassword}}...{{/isPassword}}{{/isUri}}{{/isUuid}}{{/isEmail}}{{/isString}}`
  - Integer: `{{#isInteger}}...{{/isInteger}}{{^isInteger}}{{#isLong}}...{{/isLong}}{{/isInteger}}`
  - Number: `{{^isInteger}}{{^isLong}}{{#isNumber}}...{{/isNumber}}{{^isNumber}}{{#isFloat}}...{{/isFloat}}{{^isFloat}}{{#isDouble}}...{{/isDouble}}{{/isFloat}}{{/isNumber}}{{/isLong}}{{/isInteger}}`

| Requirement | OpenAPI Schema Property | Mustache Scope & Mutually Exclusive Flags | Emitted Type-Level Decorators |
| :--- | :--- | :--- | :--- |
| `1.3` | `type: string` (excl. `enum`, `date`, `date-time`; incl. `email`, `uuid`, `uri`, `password`, and string value constraints) | `{{^isArray}}` (`var`): `!isEnum`, `!isEnumRef`, `!isDate`, `!isDateTime`, `!isModel`, chained `isString` \| `isEmail` \| `isUuid` \| `isUri` \| `isPassword` | `@IsString()` |
| `1.4` | `type: integer` (`int32`, `int64`, unformatted; excl. `enum`) | `{{^isArray}}` (`var`): `!isEnum`, `!isEnumRef`, `!isDate`, `!isDateTime`, `!isModel`, chained `isInteger` \| `isLong` | `@IsInt()` |
| `1.5` | `type: number` (`float`, `double`, unformatted; excl. `enum`) | `{{^isArray}}` (`var`): `!isEnum`, `!isEnumRef`, `!isDate`, `!isDateTime`, `!isModel`, `!isInteger`, `!isLong`, chained `isNumber` \| `isFloat` \| `isDouble` | `@IsNumber()` |
| `1.6` | `type: boolean` | `{{^isArray}}` (`var`): `!isEnum`, `!isEnumRef`, `!isDate`, `!isDateTime`, `!isModel`, `isBoolean` | `@IsBoolean()` |
| `1.7` | `type: string`, `format: date` \| `date-time` | `{{^isArray}}` (`var`): `!isEnum`, `!isEnumRef`, chained `isDate` \| `isDateTime` | `@Type(() => Date)` and `@IsDate()` |
| `1.8` | Inline `enum` | `{{^isArray}}` (`var`): `isEnum` | `@IsEnum({{classname}}{{enumName}}Values)` *(default)* or `@IsEnum({{classname}}{{enumName}})` *(`stringEnums=true`)* |
| `1.8` | `$ref` `enum` | `{{^isArray}}` (`var`): `!isEnum`, `isEnumRef` | `@IsEnum({{{datatypeWithEnum}}})` |
| `1.9` | **Nested Model Reference** (`$ref` to object schema) | `{{^isArray}}` (`var`): `!isEnum`, `!isEnumRef`, `!isDate`, `!isDateTime`, `isModel` | `@ValidateNested()`, `@IsObject()`, `@Type(() => {{{dataType}}})` |
| `1.10` | `type: array` of `string` (excl. `date`/`date-time`) | `{{#isArray}}` -> `{{^isEnum}}{{#items}}`: `!isEnum`, `!isEnumRef`, `!isDate`, `!isDateTime`, `!isModel`, chained `isString` \| `isEmail` \| `isUuid` \| `isUri` \| `isPassword` | `@IsArray()`, `@IsString({ each: true })` |
| `1.10` | `type: array` of `integer` | `{{#isArray}}` -> `{{^isEnum}}{{#items}}`: `!isEnum`, `!isEnumRef`, `!isDate`, `!isDateTime`, `!isModel`, chained `isInteger` \| `isLong` | `@IsArray()`, `@IsInt({ each: true })` |
| `1.10` | `type: array` of `number` | `{{#isArray}}` -> `{{^isEnum}}{{#items}}`: `!isEnum`, `!isEnumRef`, `!isDate`, `!isDateTime`, `!isModel`, `!isInteger`, `!isLong`, chained `isNumber` \| `isFloat` \| `isDouble` | `@IsArray()`, `@IsNumber({}, { each: true })` |
| `1.10` | `type: array` of `boolean` | `{{#isArray}}` -> `{{^isEnum}}{{#items}}`: `!isEnum`, `!isEnumRef`, `!isDate`, `!isDateTime`, `!isModel`, `isBoolean` | `@IsArray()`, `@IsBoolean({ each: true })` |
| `1.10` | `type: array` of inline `enum` | `{{#isArray}}`: outer `{{#isEnum}}` *(uses `var.enumName`)* OR `{{^isEnum}}{{#items}}{{#isEnum}}` *(uses `items.enumName`)* | `@IsArray()`, `@IsEnum({{classname}}{{enumName}}Values, { each: true })` *(default)* or `@IsEnum({{classname}}{{enumName}}, { each: true })` *(`stringEnums=true`)* |
| `1.10` | `type: array` of `$ref` `enum` | `{{#isArray}}` -> `{{^isEnum}}{{#items}}`: `!isEnum`, `isEnumRef` *(uses `items.datatypeWithEnum`)* | `@IsArray()`, `@IsEnum({{{datatypeWithEnum}}}, { each: true })` |
| `1.11` | `type: array` of `date` \| `date-time` | `{{#isArray}}` -> `{{^isEnum}}{{#items}}`: `!isEnum`, `!isEnumRef`, chained `isDate` \| `isDateTime` | `@IsArray()`, `@Type(() => Date)`, `@IsDate({ each: true })` |
| `1.11` | `type: array` of **Nested Model Reference** | `{{#isArray}}` -> `{{^isEnum}}{{#items}}`: `!isEnum`, `!isEnumRef`, `!isDate`, `!isDateTime`, `isModel` *(uses `items.dataType`)* | `@IsArray()`, `@ValidateNested({ each: true })`, `@IsObject({ each: true })`, `@Type(() => {{{dataType}}})` |

Notes on key decorator details:

- **Why `@IsObject()` accompanies `@ValidateNested()` (`1.9`, `1.11`, `1.12`–`1.16`)**: `@ValidateNested()` alone can accept empty arrays (`[]`) or skip `null`/`undefined` depending on configuration. Pairing `@IsObject()` (and `@IsObject({ each: true })` on arrays) enforces OpenAPI `type: object` strictly, rejecting `undefined`, `null`, primitives, and non-object elements.

- **Why `@IsNumber({}, { each: true })` passes `{}` as first argument (`1.10`)**: `class-validator`'s `@IsNumber(options?: IsNumberOptions, validationOptions?: ValidationOptions)` takes `ValidationOptions` (`{ each: true }`) as its second parameter.

- **Why `isEmail`/`isUuid`/`isUri`/`isPassword` map to `@IsString()` (`1.2`, `1.3`)**: OpenAPI Generator's `DefaultCodegen` sets `isUuid=true` / `isUri=true` / `isPassword=true` with `isString=false` on those string formats. Checking those flags in the string branch guarantees `@IsString()` is still emitted while strictly omitting `@IsEmail`, `@IsUUID`, and `@IsUrl`.

### Proposed Dependencies (Pending Explicit User Approval)

No runtime dependencies are added to `templates/`. The following `devDependencies` are proposed in `package.json` to execute real OpenAPI generation, TypeScript compilation, and behavioral/architecture tests (runtime prerequisites: `Node.js >= 20`, `Java >= 11` for `@openapitools/openapi-generator-cli`):

| Package | Version | Scope | Reason |
| :--- | :--- | :--- | :--- |
| `@openapitools/openapi-generator-cli` | `^2.20.0` | `devDependencies` | Runs the real `typescript-nestjs-server` **Model Generator** with `-t templates` in tests (zero mocking). |
| `typescript` | `^5.8.0` | `devDependencies` | Compiles **Generated Models** with real `tsc` (`strict`, `experimentalDecorators`, `emitDecoratorMetadata`) and type-checks tests. |
| `class-validator` | `^0.14.1` | `devDependencies` | Runtime validation library imported by **Generated Models** and exercised in behavioral tests (`1.3`–`1.16`). |
| `class-transformer` | `^0.5.1` | `devDependencies` | Runtime transformation library (`plainToInstance`, `@Type`) imported by **Generated Models** (`1.7`, `1.9`, `1.11`, `1.16`). |
| `reflect-metadata` | `^0.2.2` | `devDependencies` | Reflection metadata polyfill required at runtime by `class-transformer` and `class-validator`. |
| `vitest` | `^3.1.0` | `devDependencies` | Test runner for behavioral generation/validation tests and template architecture tests. |
| `@types/node` | `^22.0.0` | `devDependencies` | Node.js TypeScript definitions (`fs`, `path`, `child_process`, `os`) for the generation test harness. |

## Error Handling & Invariants

| Requirement | Condition | Expected Output / Validation Result |
| :--- | :--- | :--- |
| `1.1` | OpenAPI object schema processed | Emits `export class <Name>` (not `export interface`) with typed properties compiling cleanly under `tsc` (`strict: true`, `experimentalDecorators: true`, `emitDecoratorMetadata: true`). |
| `1.2` | OpenAPI schema contains `minLength`, `maxLength`, `minimum`, `maximum`, `pattern`, `email`, `uuid`, or `uri` | Emits only `class-validator` / `class-transformer` **Type-Level Decorators**; zero `@nestjs/swagger` imports/decorators and zero **Value-Constraint Decorators**. |
| `1.3` | Non-string passed to `string` property (excl. `enum`/`date`/`date-time`) | `validate()` returns `ValidationError` on property (`isString` constraint); string passes. |
| `1.4` | Float (e.g. `1.5`) or non-number passed to `integer` property | `validate()` returns `ValidationError` on property (`isInt` constraint); integer passes. |
| `1.5` | Non-number (e.g. `"42"`, `true`) passed to `number` property | `validate()` returns `ValidationError` on property (`isNumber` constraint); integer and decimal numbers pass. |
| `1.6` | Non-boolean (e.g. `"true"`, `1`) passed to `boolean` property | `validate()` returns `ValidationError` on property (`isBoolean` constraint); `true`/`false` pass. |
| `1.7` | Valid ISO `date`/`date-time` string vs invalid date string (`"not-a-date"`, `""`) | Valid ISO string transforms via `@Type(() => Date)` into `instanceof Date` and passes `@IsDate()`; invalid date string transforms to `Invalid Date` and fails `validate()` (`isDate` constraint). |
| `1.8` | Undeclared value passed to inline or `$ref` `enum` property | `validate()` returns `ValidationError` on property (`isEnum` constraint); declared enum value passes. |
| `1.9` | Plain object vs primitive/array/invalid nested payload passed to **Nested Model Reference** | Valid plain object transforms into `instanceof NestedClass` and passes; primitive/array fails `@IsObject()`; invalid nested field fails `@ValidateNested()` with nested `children` error. |
| `1.10` | Non-array or array with invalid primitive/`enum` element | Non-array fails `@IsArray()`; array containing invalid element fails element-level validator (`each: true`) on array property. |
| `1.11` | Non-array or array with invalid date string / invalid nested object | Non-array fails `@IsArray()`; valid elements transform to `Date` or `NestedClass` instances and pass; invalid date or nested object fails `@IsDate({ each: true })` / `@IsObject({ each: true })` / `@ValidateNested({ each: true })`. |
| `1.12` | Required + Non-Nullable property receives `undefined` or `null` | `validate()` fails with `ValidationError` targeting the property; valid value passes. |
| `1.13` | Optional + Non-Nullable property receives `undefined` vs `null` | `undefined` (omitted) passes; `null` fails `validate()` targeting the property; valid value passes. |
| `1.14` | Required + Nullable property receives `null` vs `undefined` | `null` passes (preserved by `class-transformer` without instantiating `Date`/nested class); `undefined` (omitted) fails `validate()` targeting the property. |
| `1.15` | Optional + Nullable property receives `undefined`, `null`, valid value, or invalid non-null value | `undefined`, `null`, and valid value pass; invalid non-null value fails `validate()` targeting the property. |
| `1.16` | Any transformed **Generated Model** instance has a property type mismatch (scalar, array element, or nested model property) | `validate()` returns non-empty `ValidationError[]` containing an entry whose `property` matches the invalid top-level property (and `children` matching the invalid nested property for nested references). |

## Testing Strategy

### Repository Test Layout

```text
test/
├── fixtures/
│   └── openapi-models.yaml             # Real OpenAPI 3.0 fixture covering every schema shape in 1.1–1.16
├── support/
│   └── model-generator.harness.ts      # Invokes real openapi-generator-cli + real tsc + dynamic module loader
├── model-generation.spec.ts            # Inbound behavioral tests mapped 1-to-1 to EARS 1.1–1.16
└── template-architecture.spec.ts       # Automated static/architecture checks on templates & generated output
```

### Inbound Boundary Tests (Default)

- **Model Generator Behavioral Suite (`test/model-generation.spec.ts`)**:
  - Maps **1-to-1** to every approved EARS criterion (`1.1` through `1.16`).
  - Uses `test/support/model-generator.harness.ts` (`beforeAll` generates once into an isolated temp directory per generator config—default `stringEnums=false` and `stringEnums=true`—compiles with real `tsc`, and cleans up in `afterAll`).
  - Asserts:
    - Generated source files emit `export class` (never `export interface`) with exact TypeScript property modifiers (`!`, `?`, `| null`, `Date`, `Array<Date>`) (`1.1`, `1.7`, `1.11`, `1.12`–`1.15`).
    - Generated source files contain zero `@nestjs/swagger` imports/decorators and zero **Value-Constraint Decorators** even when fixture schemas declare `minLength`, `maxLength`, `minimum`, `maximum`, `pattern`, `email`, `uuid`, and `uri` (`1.2`).
    - Real `plainToInstance(GeneratedModel, plainPayload)` + `await validate(instance)` passes valid payloads and produces `ValidationError` targeting the exact invalid property for invalid payloads across every scalar type (`1.3`–`1.8`), **Nested Model Reference** (`1.9`), arrays of primitives/enums/dates/nested models (`1.10`, `1.11`), all four cells of the required/nullable matrix (`1.12`–`1.15`), and nested/array type mismatches (`1.16`).
    - Transformed `date`/`date-time` properties are `instanceof Date` (`1.7`, `1.11`) and transformed nested properties are `instanceof NestedClass` (`1.9`, `1.11`).
    - Inline and `$ref` enums pass/fail validation in both `stringEnums=false` (default) and `stringEnums=true` modes (`1.8`, `1.10`).

- **Complex Pure Domain Unit Tests**: `None` (no standalone runtime `domain` layer; all behavior is verified through real generation, compilation, transformation, and validation).

- **HTTP APIs (`adapters.in.rest`)**: `N/A` (no runtime HTTP server).

### Real Wiring & External Systems

- **Zero Code Mocking**: No mocking libraries or fake template renderers. Every test runs real `@openapitools/openapi-generator-cli` (`-g typescript-nestjs-server -t templates`), real `tsc`, real `class-transformer`, real `class-validator`, and real `reflect-metadata`.

- **Standard Infrastructure Containers**: `None` (no database or message broker).

- **External HTTP APIs**: `None`.

### Architecture Tests (`test/template-architecture.spec.ts`)

Automated checks run on every test execution confirming:

1. **Minimal Template Override Surface**: Only authorized model Mustache templates exist under `templates/` (no unintended overrides of service/module/controller templates).

2. **Decorator Allow-List Enforcement (`1.2`)**: Static inspection of all templates and generated model files confirms only the allow-listed **Type-Level Decorators** from `class-validator` and `class-transformer` are imported/emitted (zero `@nestjs/swagger` or **Value-Constraint Decorators**).

3. **Strict Compilation Gate (`1.1`)**: Real `tsc --noEmit` / emit compilation of generated models under `strict: true`, `strictNullChecks: true`, `experimentalDecorators: true`, and `emitDecoratorMetadata: true` succeeds with zero diagnostics.

4. **Test Convention Enforcement (`testing.md`)**: Test files under `test/` contain zero mocking framework calls (`vi.mock`, `vi.spyOn`, `jest.mock`, `sinon`) and zero fixed-sleep delays.
